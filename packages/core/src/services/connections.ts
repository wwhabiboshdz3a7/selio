import { randomBytes } from "node:crypto";
import { type AccountHealthView, AUTO_PAIR_STALE_MINUTES, AUTO_PAIR_TOKEN_LABEL, connectionCreate, connectionUpdate, type ConnectionTestResult, type ExtensionPairingToken, type ExtensionToken, type MarketplaceConnection } from "@selio/contracts";
import { repos, hashSecret, newSecret, secretsMatch } from "@selio/db";
import { accountHealth, monthStart, type AccountStats } from "@selio/domain";
import { describeConnectors, getConnector } from "@selio/connectors";
import { PLAN_QUOTAS } from "@selio/demo-data";
import { AppError, nowIso, requireAction, withOrg, type OrgContext, type Services } from "../context";
import { ingestInboundTx } from "./messaging";
import { stopForConnectionTx } from "./cloud";
import { pacingByConnectionTx } from "./pacing";

export const describe = () => describeConnectors();
export const listConnections = (ctx: OrgContext) => withOrg(ctx, (tx) => repos.connections.list(tx));

/**
 * Statut à la création : le simulateur est connecté d'emblée ; Vinted Pro (API officielle) reste « non
 * configuré » tant que l'accès n'est pas obtenu (statut d'accès « needs_access » rendu par le test) ; le reste
 * (extension) est « prêt » en attendant l'extension.
 */
function initialStatus(provider: MarketplaceConnection["provider"]): MarketplaceConnection["status"] {
  // Etsy : « non configuré » tant que la boutique n'est pas reliée (OAuth) ; canaux manuels : « prêt » (simple étiquette).
  return provider === "demo" ? "connected" : provider === "vinted_pro" || provider === "etsy" ? "not_configured" : "ready";
}

export function createConnection(ctx: OrgContext, raw: unknown): Promise<MarketplaceConnection> {
  requireAction(ctx, "connections.manage");
  const parsed = connectionCreate.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Connexion invalide", 400, parsed.error.flatten());
  return withOrg(ctx, async (tx) => {
    const quotas = (await repos.subscriptions.get(tx))?.quotas ?? PLAN_QUOTAS.free;
    // Autres plateformes que Vinted (D67) : comptes « Vente » seulement (achat et automatisations restent sur Vinted).
    if (!["vinted", "demo", "vinted_pro"].includes(parsed.data.provider) && parsed.data.usage && parsed.data.usage !== "sale") throw new AppError("validation", "Les comptes d'une autre plateforme que Vinted sont des comptes de vente.", 400);
    if (parsed.data.secret && parsed.data.provider === "etsy") throw new AppError("validation", "Une boutique Etsy se relie par « Relier à Etsy » (OAuth), jamais en collant un secret.", 400);
    if (!["demo", "leboncoin", "vestiaire", "ebay"].includes(parsed.data.provider) && (await repos.connections.count(tx)) >= quotas.connections) throw new AppError("quota_exceeded", `Quota de comptes connectés atteint (${quotas.connections}).`, 402);
    // Hors quota, le simulateur reste unique par organisation.
    if (parsed.data.provider === "demo" && (await repos.connections.list(tx)).some((c) => c.provider === "demo")) throw new AppError("conflict", "Le simulateur de démonstration est déjà ajouté.", 409);
    const desc = getConnector(parsed.data.provider).describe();
    const id = newSecret(12);
    const c = await repos.connections.create(tx, {
      id, provider: parsed.data.provider, label: parsed.data.label, usage: parsed.data.usage ?? "sale", status: initialStatus(parsed.data.provider), capabilities: desc.capabilities, config: parsed.data.config ?? {}, transport: desc.transport,
      secretCiphertext: parsed.data.secret ? ctx.services.secrets.encrypt(parsed.data.secret, id) : null,
    });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "connection.created", targetType: "marketplace_connection", targetId: c.id, meta: { provider: c.provider, usage: c.usage }, ip: ctx.ip });
    return c;
  });
}

/** Renomme un compte, change sa catégorie (vente, achat, perso) ou son pseudo Vinted affiché. */
export function updateConnection(ctx: OrgContext, id: string, raw: unknown): Promise<MarketplaceConnection> {
  requireAction(ctx, "connections.manage");
  const parsed = connectionUpdate.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Modification du compte invalide", 400, parsed.error.flatten());
  return withOrg(ctx, async (tx) => {
    const before = await repos.connections.byId(tx, id);
    const { label, usage, displayHandle } = parsed.data;
    if (usage !== undefined && usage !== "sale" && !["vinted", "demo", "vinted_pro"].includes(before.provider)) throw new AppError("validation", "Les comptes d'une autre plateforme que Vinted sont des comptes de vente.", 400);
    const c = await repos.connections.update(tx, id, {
      ...(label !== undefined ? { label } : {}),
      ...(usage !== undefined ? { usage } : {}),
      ...(displayHandle !== undefined ? { config: { ...before.config, displayHandle } } : {}),
    });
    const changes = Object.fromEntries(Object.entries({ label, usage, displayHandle }).filter(([, v]) => v !== undefined));
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "connection.updated", targetType: "marketplace_connection", targetId: id, meta: { ...changes, ...(usage !== undefined && usage !== before.usage ? { previousUsage: before.usage } : {}) }, ip: ctx.ip });
    return c;
  });
}

/** Chiffres utiles par compte (annonces en ligne, ventes du mois, achats, conversations ouvertes). */
/** État de chaque compte Vinted (signaux réels de Vinted, rythme, échecs ; voir `accountHealth`). */
export function accountsHealth(ctx: OrgContext): Promise<AccountHealthView[]> {
  requireAction(ctx, "org.read");
  const now = ctx.services.now();
  const d30 = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const d7 = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  return withOrg(ctx, async (tx) => {
    const connections = (await repos.connections.list(tx)).filter((c) => c.provider === "vinted" && c.status !== "disconnected");
    const signals = await repos.pacingSignals.since(tx, d30);
    const pacing = await pacingByConnectionTx(tx, now);
    const autos = new Map((await repos.extensionAutos.list(tx)).map((a) => [a.connectionId, a]));
    const clouds = new Map((await repos.cloudAccounts.list(tx)).map((a) => [a.connectionId, a]));
    const jobs = await tx.query<{ connectionId: string; status: string; n: number }>(
      "select payload->>'connectionId' as connection_id, status, count(*)::int as n from jobs where org_id = $1 and created_at >= $2 and status in ('done','failed') and payload ? 'connectionId' group by 1, 2",
      [tx.orgId, d7],
    );
    return connections.map((c) => {
      const auto = autos.get(c.id);
      const cloud = clouds.get(c.id);
      const p = pacing.get(c.id);
      const count = (status: string) => jobs.filter((j) => j.connectionId === c.id && j.status === status).reduce((s, j) => s + Number(j.n), 0);
      const pausedReason = auto?.enabled && auto.pausedReason ? auto.pausedReason : cloud?.pausedReason ?? null;
      return {
        connectionId: c.id,
        label: c.label,
        ...accountHealth({
          pausedReason,
          signals: signals.filter((s) => s.connectionId === c.id).map((s) => ({ reason: s.reason, at: s.signaledAt })),
          pacingFactor: p?.adjusted ? p.factor : 1,
          pacingUntil: p?.until ?? null,
          actionsDone: count("done"),
          actionsFailed: count("failed"),
        }),
      };
    });
  });
}

export const connectionStats = (ctx: OrgContext): Promise<AccountStats[]> => withOrg(ctx, (tx) => repos.connections.stats(tx, monthStart(ctx.services.now()).toISOString()));

export function testConnection(ctx: OrgContext, id: string): Promise<ConnectionTestResult> {
  requireAction(ctx, "connections.manage");
  return withOrg(ctx, async (tx) => {
    const c = await repos.connections.byId(tx, id);
    // Secret déchiffré côté serveur seulement (clé fournie par Vinted Pro…), jamais rendu au client.
    const blob = c.hasSecret ? await repos.connections.secret(tx, id) : null;
    const secret = blob ? ctx.services.secrets.decrypt(blob, c.id) : null;
    const res = await getConnector(c.provider).test({ orgId: ctx.orgId, connectionId: c.id, config: c.config, secret, now: ctx.services.now() });
    await repos.connections.update(tx, id, { status: c.status === "disconnected" ? "disconnected" : res.status, lastTestAt: res.testedAt, lastError: res.ok ? null : res.message, capabilities: res.capabilities });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "connection.tested", targetType: "marketplace_connection", targetId: id, meta: { status: res.status }, ip: ctx.ip });
    return res;
  });
}

export function syncConnection(ctx: OrgContext, id: string): Promise<{ conversations: number; items: number; orders: number; simulated: boolean }> {
  requireAction(ctx, "connections.manage");
  return withOrg(ctx, async (tx) => {
    const c = await repos.connections.byId(tx, id);
    if (c.status !== "connected" && c.status !== "degraded") throw new AppError("connector_unavailable", `La connexion est « ${c.status} » : synchronisation impossible.`, 409);
    const connector = getConnector(c.provider);
    if (!connector.readConversations) throw new AppError("connector_unavailable", "Ce connecteur ne permet pas la lecture des conversations côté serveur (elle passe par l'extension).", 409);
    const res = await connector.readConversations({ orgId: ctx.orgId, connectionId: c.id, config: c.config, now: ctx.services.now() });
    if (!res.ok) {
      await repos.connections.update(tx, id, { status: "degraded", lastError: res.message });
      throw new AppError("connector_unavailable", res.message, 502);
    }
    let conversations = 0;
    for (const ext of res.data) {
      for (const m of ext.messages) await ingestInboundTx(ctx, tx, { connectionId: c.id, provider: c.provider, conversationRef: ext.externalRef, buyerHandle: ext.buyerHandle, itemExternalRef: ext.itemExternalRef, body: m.body, externalRef: m.externalRef, at: m.at });
      conversations++;
    }
    await repos.connections.update(tx, id, { lastSyncAt: nowIso(ctx), lastError: null });
    await repos.usage.record(tx, "connector.sync", { connectionId: id });
    return { conversations, items: 0, orders: 0, simulated: res.simulated };
  });
}

export function disconnectConnection(ctx: OrgContext, id: string): Promise<MarketplaceConnection> {
  requireAction(ctx, "connections.manage");
  return withOrg(ctx, async (tx) => {
    const c = await repos.connections.update(tx, id, { status: "disconnected", secretCiphertext: null });
    // Selio Cloud : la session gardée pour ce compte est effacée dès la déconnexion.
    await stopForConnectionTx(tx, id, { actorUserId: ctx.userId, ip: ctx.ip, reason: "connection_revoked" });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "connection.revoked", targetType: "marketplace_connection", targetId: id, ip: ctx.ip });
    return c;
  });
}

export function deleteConnection(ctx: OrgContext, id: string): Promise<void> {
  requireAction(ctx, "connections.manage");
  return withOrg(ctx, async (tx) => {
    // Selio Cloud : arrêt et session effacée avant la suppression (qui emporte ensuite le compte Cloud).
    await stopForConnectionTx(tx, id, { actorUserId: ctx.userId, ip: ctx.ip, reason: "connection_deleted" });
    await repos.connections.delete(tx, id);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "connection.deleted", targetType: "marketplace_connection", targetId: id, ip: ctx.ip });
  });
}

/** Marque l'extension comme vue (statut de la connexion Vinted). */
export function touchExtension(ctx: OrgContext): Promise<void> {
  return withOrg(ctx, async (tx) => {
    for (const c of await repos.connections.list(tx)) {
      if (c.provider !== "vinted" || c.status === "disconnected") continue;
      await repos.connections.update(tx, c.id, { config: { ...c.config, extensionLastSeenAt: nowIso(ctx) }, status: "connected", lastError: null });
    }
  });
}

// ---- jetons d'extension ----
const TOKEN_SCOPES = ["capture:items", "read:rules", "draft:messages", "sync:conversations"] as const;

export const listTokens = (ctx: OrgContext) => withOrg(ctx, (tx) => repos.tokens.list(tx));

/**
 * Préfixe public d'un jeton (`slx_` + 6 caractères [a-z0-9]). Tiré en hexadécimal : l'ancien tirage (base64 dont on
 * retirait « - » et « _ ») laissait parfois moins de 4 caractères, et le jeton était alors refusé par l'extension et
 * par l'API (format `slx_[a-z0-9]{4,8}`), environ une fois sur six cents.
 */
export function tokenPrefix(): string {
  return `slx_${randomBytes(3).toString("hex")}`;
}

export function createToken(ctx: OrgContext, label: string): Promise<{ token: ExtensionToken; secret: string }> {
  requireAction(ctx, "tokens.manage");
  const prefix = tokenPrefix();
  const secretPart = newSecret(32);
  const secret = `${prefix}.${secretPart}`;
  return withOrg(ctx, async (tx) => {
    const token = await repos.tokens.create(tx, { userId: ctx.userId, label: (label || "Extension").slice(0, 80), prefix, secretHash: hashSecret(secretPart), scopes: [...TOKEN_SCOPES], expiresAt: new Date(ctx.services.now().getTime() + 90 * 86_400_000).toISOString() });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.created", targetType: "extension_token", targetId: token.id, meta: { label: token.label }, ip: ctx.ip });
    return { token, secret };
  });
}

/** Portée du connecteur MCP : un jeton qui la porte ne sert QUE sur /api/mcp (et jamais sur /api/ext). */
export const MCP_TOKEN_SCOPE = "mcp";

/**
 * Jeton du connecteur MCP (Claude Desktop, Claude Code, Cursor…) : personnel, affiché une seule fois, valable un an,
 * révocable. Il donne les droits du rôle de la personne, montants masqués compris, sur /api/mcp seulement.
 */
export function createMcpToken(ctx: OrgContext, label: string): Promise<{ token: ExtensionToken; secret: string }> {
  requireAction(ctx, "tokens.manage");
  const prefix = tokenPrefix();
  const secretPart = newSecret(32);
  return withOrg(ctx, async (tx) => {
    const token = await repos.tokens.create(tx, { userId: ctx.userId, label: (label || "Connecteur IA").slice(0, 80), prefix, secretHash: hashSecret(secretPart), scopes: [MCP_TOKEN_SCOPE], expiresAt: new Date(ctx.services.now().getTime() + 365 * 86_400_000).toISOString() });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.created", targetType: "mcp_token", targetId: token.id, meta: { label: token.label }, ip: ctx.ip });
    return { token, secret: `${prefix}.${secretPart}` };
  });
}

/**
 * Association automatique de l'extension (0.3.0) : jeton créé pour la personne connectée sur le site Selio
 * (session par cookie), remis par la page du site à l'extension, jamais affiché. Les jetons d'association
 * automatique de cette personne restés inutilisés (remise interrompue) sont révoqués au passage.
 */
export function issuePairingToken(ctx: OrgContext): Promise<ExtensionPairingToken> {
  requireAction(ctx, "tokens.manage");
  const prefix = tokenPrefix();
  const secretPart = newSecret(32);
  const now = ctx.services.now();
  return withOrg(ctx, async (tx) => {
    const staleBefore = now.getTime() - AUTO_PAIR_STALE_MINUTES * 60_000;
    for (const t of await repos.tokens.list(tx)) {
      if (t.userId !== ctx.userId || t.label !== AUTO_PAIR_TOKEN_LABEL || t.revokedAt || t.lastUsedAt) continue;
      if (new Date(t.createdAt).getTime() > staleBefore) continue;
      await repos.tokens.revoke(tx, t.id);
      await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.revoked", targetType: "extension_token", targetId: t.id, meta: { reason: "auto_pair_unused" }, ip: ctx.ip });
    }
    const token = await repos.tokens.create(tx, { userId: ctx.userId, label: AUTO_PAIR_TOKEN_LABEL, prefix, secretHash: hashSecret(secretPart), scopes: [...TOKEN_SCOPES], expiresAt: new Date(now.getTime() + 90 * 86_400_000).toISOString() });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.created", targetType: "extension_token", targetId: token.id, meta: { label: token.label, auto: true }, ip: ctx.ip });
    return { secret: `${prefix}.${secretPart}`, tokenId: token.id, expiresAt: token.expiresAt };
  });
}

/** L'extension révoque son propre jeton (dissociation, nouvelle association) : aucun autre droit n'est exigé. */
export function revokeOwnToken(ctx: OrgContext, tokenId: string): Promise<void> {
  return withOrg(ctx, async (tx) => {
    await repos.tokens.revoke(tx, tokenId);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.revoked", targetType: "extension_token", targetId: tokenId, meta: { reason: "extension_self" }, ip: ctx.ip });
  });
}

export function revokeToken(ctx: OrgContext, id: string): Promise<void> {
  requireAction(ctx, "tokens.manage");
  return withOrg(ctx, async (tx) => {
    await repos.tokens.revoke(tx, id);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "token.revoked", targetType: "extension_token", targetId: id, ip: ctx.ip });
  });
}

/** Authentifie un jeton d'extension `prefix.secret` ; renvoie l'organisation et l'utilisateur liés. */
export async function authenticateToken(services: Services, raw: string): Promise<{ orgId: string; userId: string; scopes: string[]; tokenId: string } | null> {
  const [prefix, secretPart] = raw.split(".");
  if (!prefix || !secretPart || !/^slx_[a-z0-9]{4,8}$/.test(prefix)) return null;
  const found = await services.db.withGlobal((tx) => repos.tokens.findByPrefix(tx, prefix));
  if (!found || found.revokedAt || new Date(found.expiresAt).getTime() < services.now().getTime()) return null;
  if (!secretsMatch(secretPart, found.secretHash)) return null;
  await services.db.withGlobal((tx) => repos.tokens.touch(tx, found.id));
  return { orgId: found.orgId, userId: found.userId, scopes: found.scopes, tokenId: found.id };
}
