import { ROLES, inviteInput, type InviteOutcome, orgSettings as orgSettingsSchema, orgUpdate, type Membership, type Organization, type Role, type User } from "@selio/contracts";
import { repos, hashPassword, hashSecret, newSecret } from "@selio/db";
import { PLAN_QUOTAS } from "@selio/demo-data";
import { can, canAssignRole } from "@selio/domain";
import { invitationEmail } from "@selio/email";
import { AppError, operatorRoleOf, requireAction, sendEmail, validationError, webLink, withOrg, type OrgContext } from "../context";
import type { Session } from "../types";
import { INVITE_TTL_DAYS, TOKEN_BYTES } from "./auth";
import { betaStatusFor } from "./beta";

export async function getSession(ctx: OrgContext): Promise<Session> {
  const base = await ctx.services.db.withGlobal(async (tx) => {
    const stored = await repos.users.byId(tx, ctx.userId);
    // Rôle d'opérateur recalculé depuis la configuration (Selio Admin) : `isOperator` reste vrai pour les deux rôles.
    const operatorRole = operatorRoleOf(ctx);
    const user = { ...stored, isOperator: operatorRole !== null, operatorRole };
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const memberships = await repos.memberships.forUser(tx, ctx.userId);
    return { mode: "connected" as const, user, org, role: ctx.role, memberships };
  });
  // Bêta : badge, rappels J-7 / J-1, écran de bienvenue et écran de blocage (null pour un compte sans bêta).
  return { ...base, beta: await betaStatusFor(ctx.services, ctx.orgId) };
}

export async function updateOrg(ctx: OrgContext, raw: unknown): Promise<Organization> {
  requireAction(ctx, "org.update");
  const parsed = orgUpdate.safeParse(raw);
  if (!parsed.success) throw validationError("Paramètres invalides", parsed.error, { name: "Nom de l'organisation" });
  return ctx.services.db.withGlobal(async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const input = parsed.data.settings ?? {};
    const merged = orgSettingsSchema.parse({
      ...org.settings, ...input,
      margin: { ...org.settings.margin, ...(input.margin ?? {}) },
      ai: { ...org.settings.ai, ...(input.ai ?? {}) },
      notifications: { ...org.settings.notifications, ...(input.notifications ?? {}) },
      buyerFees: { ...org.settings.buyerFees, ...(input.buyerFees ?? {}) },
      autoBuy: { ...org.settings.autoBuy, ...(input.autoBuy ?? {}) },
      dressing: { ...org.settings.dressing, ...(input.dressing ?? {}) },
      studio: { ...org.settings.studio, ...(input.studio ?? {}) },
      // Limites de Vinted : jamais écrites par les réglages. Une mesure ne s'enregistre que par
      // `negotiation.recordLimits` (date fixée par le serveur, audit) : un patch ne peut pas faire passer
      // des valeurs pour « mesurées ».
      automation: { ...org.settings.automation, ...(input.automation ?? {}), vintedLimits: org.settings.automation.vintedLimits },
      retentionDays: { ...org.settings.retentionDays, ...(input.retentionDays ?? {}) },
      onboarding: { ...org.settings.onboarding, ...(input.onboarding ?? {}) },
      pricing: { ...org.settings.pricing, ...(input.pricing ?? {}) },
    });
    const updated = await repos.orgs.update(tx, ctx.orgId, { name: parsed.data.name?.trim() || org.name, settings: merged });
    // Accord retiré : les ventes déjà versées dans la base de références en sont retirées tout de suite.
    if (org.settings.pricing.shareSales && !merged.pricing.shareSales) await repos.priceReferences.deleteContributed(tx, ctx.orgId);
    await tx.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
    await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "org.updated", targetType: "organization", targetId: ctx.orgId, meta: { fields: Object.keys(input) }, ip: ctx.ip });
    // Trace de l'accord au partage des ventes (donné ou retiré, par qui et quand).
    if (org.settings.pricing.shareSales !== merged.pricing.shareSales) {
      await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: merged.pricing.shareSales ? "pricing.share_sales_enabled" : "pricing.share_sales_disabled", targetType: "organization", targetId: ctx.orgId, ip: ctx.ip });
    }
    return updated;
  });
}

export async function completeOnboardingStep(ctx: OrgContext, step: string): Promise<Organization> {
  const org = await ctx.services.db.withGlobal((tx) => repos.orgs.byId(tx, ctx.orgId));
  const steps = new Set(org.settings.onboarding.completedSteps);
  steps.add(step.slice(0, 40));
  return updateOrg(ctx, { settings: { onboarding: { completedSteps: [...steps], dismissed: org.settings.onboarding.dismissed } } });
}

export async function listMembers(ctx: OrgContext): Promise<(Membership & { user: User })[]> {
  return ctx.services.db.withGlobal((tx) => repos.memberships.listOrg(tx, ctx.orgId));
}

/**
 * Invite une personne dans l'organisation : compte créé si besoin (mot de passe
 * aléatoire inconnu de tous), jeton d'invitation à usage unique (7 jours) et email
 * avec le lien `/invitation?token=…` où elle définit son mot de passe.
 *
 * L'email part APRÈS la transaction, jamais dedans : un aller-retour SMTP (jusqu'à
 * plusieurs secondes, bien plus si le serveur ne répond pas) ne doit pas retenir une
 * connexion du pool PostgreSQL (10 au total, partagées avec la résolution des sessions
 * de toute l'API). Si l'envoi échoue, une seconde transaction défait ce qui a été créé
 * (jeton invalidé, appartenance retirée, compte créé pour l'occasion supprimé) et
 * l'appelant reçoit 503 : l'invitation peut être refaite.
 */
export async function inviteMember(ctx: OrgContext, raw: unknown): Promise<Membership & { user: User; invite: InviteOutcome }> {
  requireAction(ctx, "members.manage");
  const parsed = inviteInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Invitation invalide", 400, parsed.error.flatten());
  // Rôles d'équipe (§5.15) : administrateur, exécuteur, contributeur photos, lecture seule. Le titulaire ne
  // s'attribue jamais par invitation ; un administrateur ne peut pas le donner du tout (403), le titulaire le
  // transmet par un changement de rôle d'un membre existant.
  if (!canAssignRole(ctx.role, parsed.data.role)) throw new AppError("forbidden", "Un administrateur ne peut pas inviter un titulaire.", 403);
  if (parsed.data.role === "owner") throw new AppError("validation", "Le rôle titulaire ne s'attribue pas par invitation.", 400);
  const quotas = (await withOrg(ctx, (tx) => repos.subscriptions.get(tx)))?.quotas ?? PLAN_QUOTAS.free;
  const token = newSecret(TOKEN_BYTES);
  // 1) Transaction courte : compte, appartenance, jeton, audit. Validée avant tout réseau.
  const created = await ctx.services.db.withGlobal(async (tx) => {
    if ((await repos.memberships.countOrg(tx, ctx.orgId)) >= quotas.members) throw new AppError("quota_exceeded", `Quota de membres atteint (${quotas.members}).`, 402);
    let user = await repos.users.byEmail(tx, parsed.data.email);
    const existingAccount = user !== null;
    if (!user) {
      const { hash, salt } = await hashPassword(newSecret(24));
      const made = await repos.users.create(tx, { email: parsed.data.email, displayName: parsed.data.email.split("@")[0]!, passwordHash: hash, passwordSalt: salt });
      user = { ...made, passwordHash: hash, passwordSalt: salt };
    }
    if (await repos.memberships.get(tx, ctx.orgId, user.id)) throw new AppError("conflict", "Cet utilisateur est déjà membre.", 409);
    const m = await repos.memberships.create(tx, { orgId: ctx.orgId, userId: user.id, role: parsed.data.role });
    const now = ctx.services.now();
    await repos.invites.invalidateForUser(tx, ctx.orgId, user.id, now.toISOString());
    const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000).toISOString();
    const invite = await repos.invites.create(tx, { orgId: ctx.orgId, userId: user.id, tokenHash: hashSecret(token), expiresAt });
    const inviter = await repos.users.byId(tx, ctx.userId);
    const org = await repos.orgs.byId(tx, ctx.orgId);
    await tx.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
    await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.invited", targetType: "membership", targetId: m.id, meta: { role: m.role, inviteId: invite.id, existingAccount }, ip: ctx.ip });
    return { m, user: await repos.users.byId(tx, user.id), inviteId: invite.id, existingAccount, expiresAt, orgName: org.name, inviterName: inviter.displayName };
  });
  // 2) Hors transaction : l'aller-retour SMTP n'immobilise aucune connexion du pool.
  const link = webLink(ctx.services, "/invitation", { token });
  const rendered = invitationEmail({ orgName: created.orgName, inviterName: created.inviterName, link, expiresInDays: INVITE_TTL_DAYS, existingAccount: created.existingAccount });
  const outcome = await sendEmail(ctx.services, { to: created.user.email, ...rendered });
  if (!outcome.sent && ctx.services.email) {
    // 3) Compensation : sans email, le lien n'arrivera jamais ; on défait pour que l'invitation puisse être refaite.
    await ctx.services.db.withGlobal(async (tx) => {
      await repos.invites.invalidateForUser(tx, ctx.orgId, created.user.id, ctx.services.now().toISOString());
      await repos.memberships.delete(tx, created.m.id);
      // Compte créé pour cette invitation seulement : supprimé (cascade sur sessions, jetons) ; un compte existant est intact.
      if (!created.existingAccount) await repos.users.delete(tx, created.user.id);
      await tx.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
      await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.invite_failed", targetType: "membership", targetId: created.m.id, meta: { role: created.m.role, inviteId: created.inviteId, reason: "email_unavailable" }, ip: ctx.ip });
    });
    throw new AppError("email_unavailable", "L'email d'invitation n'a pas pu être envoyé ; réessayez dans quelques minutes.", 503);
  }
  // Lien à copier (l'email peut ne pas partir : fournisseur « noop ») : seulement pour un compte créé pour cette
  // invitation. Pour un compte existant, le lien permettrait de choisir le mot de passe de quelqu'un d'autre : la
  // personne est déjà membre, elle se connecte avec son propre mot de passe et choisit l'organisation.
  const invite: InviteOutcome = {
    link: created.existingAccount ? null : link,
    expiresAt: created.existingAccount ? null : created.expiresAt,
    existingAccount: created.existingAccount,
    emailDelivered: outcome.sent && ctx.services.email?.delivers !== false,
  };
  return { ...created.m, user: created.user, invite };
}

export async function updateMemberRole(ctx: OrgContext, membershipId: string, role: Role): Promise<void> {
  requireAction(ctx, "members.manage");
  if (!(ROLES as readonly string[]).includes(role)) throw new AppError("validation", "Rôle inconnu.", 400);
  await ctx.services.db.withGlobal(async (tx) => {
    const m = await repos.memberships.byId(tx, membershipId);
    if (m.orgId !== ctx.orgId) throw new AppError("not_found", "Membre introuvable", 404);
    if (m.userId === ctx.userId && role !== "owner") throw new AppError("validation", "Impossible de rétrograder votre propre rôle.", 400);
    if ((role === "owner" || m.role === "owner") && ctx.role !== "owner") throw new AppError("forbidden", "Seul un titulaire peut nommer ou changer un titulaire.", 403);
    await repos.memberships.setRole(tx, membershipId, role);
    await tx.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
    // Rôle qui ne voit plus Radar : ses appareils ne reçoivent plus les alertes.
    if (!can(role, "radar.read")) await repos.pushSubscriptions.removeForUser(tx, ctx.orgId, m.userId);
    await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.role_changed", targetType: "membership", targetId: membershipId, meta: { role }, ip: ctx.ip });
  });
}

export async function removeMember(ctx: OrgContext, membershipId: string): Promise<void> {
  requireAction(ctx, "members.manage");
  await ctx.services.db.withGlobal(async (tx) => {
    const m = await repos.memberships.byId(tx, membershipId);
    if (m.orgId !== ctx.orgId) throw new AppError("not_found", "Membre introuvable", 404);
    if (m.userId === ctx.userId) throw new AppError("validation", "Vous ne pouvez pas vous retirer vous-même.", 400);
    if (m.role === "owner" && ctx.role !== "owner") throw new AppError("forbidden", "Seul un titulaire peut retirer un titulaire.", 403);
    await repos.memberships.delete(tx, membershipId);
    await repos.sessions.deleteForUser(tx, m.userId);
    await tx.query("select set_config('app.org_id', $1, true)", [ctx.orgId]);
    // Ses téléphones ne reçoivent plus aucune alerte de l'organisation (affaires, paiements, pauses).
    const devices = await repos.pushSubscriptions.removeForUser(tx, ctx.orgId, m.userId);
    await repos.audit.add(tx, { orgId: ctx.orgId, actorUserId: ctx.userId, action: "member.removed", targetType: "membership", targetId: membershipId, meta: { pushDevicesRemoved: devices }, ip: ctx.ip });
  });
}

export async function deleteOrganization(ctx: OrgContext, confirmName: string): Promise<void> {
  requireAction(ctx, "data.delete");
  await ctx.services.db.withGlobal(async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    if (confirmName !== org.name) throw new AppError("validation", "Le nom saisi ne correspond pas.", 400);
    const members = await repos.memberships.listOrg(tx, ctx.orgId);
    await repos.orgs.delete(tx, ctx.orgId);
    // Comptes qui n'appartiennent plus à aucune organisation (le titulaire, et les membres qui n'avaient que
    // celle-ci) : supprimés avec elle (sessions, jetons et préférences en cascade). Sans cela, l'adresse restait
    // prise (« Un compte existe déjà ») alors que le compte ne pouvait plus se connecter à rien.
    for (const m of members) {
      if ((await repos.memberships.forUser(tx, m.userId)).length === 0) await repos.users.delete(tx, m.userId);
    }
  });
}

export async function exportAllData(ctx: OrgContext): Promise<Record<string, unknown>> {
  requireAction(ctx, "data.export");
  return withOrg(ctx, async (tx) => {
    const data = {
      exportedAt: ctx.services.now().toISOString(),
      mode: "connected",
      items: await repos.items.all(tx),
      customers: (await repos.customers.list(tx, { pageSize: 200 })).items,
      conversations: await tx.query("select * from conversations where org_id = $1", [ctx.orgId]),
      messages: await tx.query("select * from messages where org_id = $1", [ctx.orgId]),
      orders: await repos.orders.all(tx),
      rules: await repos.rules.list(tx),
      jobs: (await repos.jobs.list(tx, { pageSize: 200 })).items,
      searches: await repos.searches.list(tx),
      opportunities: await repos.opportunities.list(tx, {}),
      connections: (await repos.connections.list(tx)).map(({ hasSecret: _h, ...c }) => c),
      audit: await repos.audit.list(tx, 500),
    };
    await repos.usage.record(tx, "export.csv", { kind: "full_export" });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "data.exported", ip: ctx.ip });
    return data;
  });
}
