import {
  extensionDressingInput, extensionFavoritesRelanceInput, extensionTransferCloseInput, extensionTransferInput, extensionVintedLinkInput,
  type ExtensionDressingEntry, type ExtensionFavoritesRelanceInput, type ExtensionFavoritesRelanceResult, type ExtensionTransfer, type ExtensionVintedAccount, type ExtensionVintedLinkResult, type MarketplaceConnection,
} from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { can, inAccountScope, daysInStock, daysOnline, endToEndMargin, favoriteLotMessage, favoriteOfferCents, favoriteRuleFor, favoritesMaxPerBuyer, fillTemplate, isAutomatable, marginInputFromItem, scoreListing, suggestFloorPrice } from "@selio/domain";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { createConnection } from "./connections";

/**
 * Outils de l'extension 0.3.0 sur les pages Vinted (jeton d'extension) :
 * - compte Vinted relié en un clic (même règles que « Ajouter un compte Vinted » : quota de l'offre, catégorie
 *   « Vente » par défaut, modifiable ensuite) ;
 * - « Relancer » un membre qui a mis un article en favori : le texte du bot « Messages aux favoris » est rendu
 *   ici, puis l'envoi est mis dans la file de l'automatisation complète (`/api/ext/auto/next` décide du moment :
 *   heures actives, délai humain, plafonds). Aucun rythme n'est décidé par l'extension ;
 * - transferts d'article entre deux comptes (aucune photo copiée) ;
 * - dressing intelligent sur la page Vinted (marge, jours en stock, action conseillée).
 * Journal du serveur : identifiants et codes seulement.
 */

function accountView(c: MarketplaceConnection): ExtensionVintedAccount {
  const cfg = c.config as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v ? v : null);
  return { connectionId: c.id, label: c.label, handle: str(cfg.displayHandle), memberId: str(cfg.vintedMemberId), host: str(cfg.vintedHost), usage: c.usage, status: c.status };
}

const norm = (s: string | null | undefined) => (s ?? "").trim().replace(/^@+/, "").toLowerCase();

/** Le compte de l'organisation qui correspond au membre lu sur la page : numéro de membre d'abord, sinon pseudo. */
export function matchVintedAccount(list: readonly MarketplaceConnection[], who: { memberId: string | null; handle: string }): MarketplaceConnection | null {
  const vinted = list.filter((c) => c.provider === "vinted");
  if (who.memberId) {
    const byId = vinted.find((c) => (c.config as Record<string, unknown>).vintedMemberId === who.memberId);
    if (byId) return byId;
  }
  const h = norm(who.handle);
  return vinted.find((c) => {
    const cfg = c.config as Record<string, unknown>;
    // Un compte déjà lié à un autre numéro de membre n'est jamais repris par le seul pseudo.
    if (who.memberId && typeof cfg.vintedMemberId === "string" && cfg.vintedMemberId !== who.memberId) return false;
    return norm(typeof cfg.displayHandle === "string" ? cfg.displayHandle : null) === h || norm(c.label) === h;
  }) ?? null;
}

export function listVintedAccounts(ctx: OrgContext): Promise<ExtensionVintedAccount[]> {
  requireAction(ctx, "connections.read");
  return withOrg(ctx, async (tx) => (await repos.connections.list(tx)).filter((c) => c.provider === "vinted").map(accountView));
}

/** « Oui, me connecter » sur Vinted : crée le compte (quota de l'offre) ou reprend celui qui existe. */
export async function linkVintedAccount(ctx: OrgContext, raw: unknown): Promise<ExtensionVintedLinkResult> {
  requireAction(ctx, "connections.manage");
  const parsed = extensionVintedLinkInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Compte Vinted illisible sur la page.", 400, parsed.error.flatten());
  const who = parsed.data;
  const seen = { extensionLastSeenAt: nowIso(ctx), linkedByExtensionAt: nowIso(ctx) };
  const existing = await withOrg(ctx, async (tx) => {
    const found = matchVintedAccount(await repos.connections.list(tx), who);
    if (!found) return null;
    const config = { ...found.config, ...seen, displayHandle: (found.config as Record<string, unknown>).displayHandle ?? who.handle, vintedHost: who.host, ...(who.memberId ? { vintedMemberId: who.memberId } : {}) };
    const relinked = found.status === "disconnected";
    const c = await repos.connections.update(tx, found.id, { config, status: "connected", lastError: null });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: relinked ? "connection.relinked" : "connection.seen_by_extension", targetType: "marketplace_connection", targetId: c.id, meta: { via: "extension" }, ip: ctx.ip });
    return { outcome: relinked ? ("relinked" as const) : ("already" as const), account: accountView(c) };
  });
  if (existing) return existing;
  // Même chemin que « Ajouter un compte Vinted » : quota de l'offre, catégorie « Vente » par défaut, audit.
  const created = await createConnection(ctx, { provider: "vinted", label: who.handle, usage: "sale", config: { displayHandle: who.handle, vintedHost: who.host, ...(who.memberId ? { vintedMemberId: who.memberId } : {}) } });
  const c = await withOrg(ctx, (tx) => repos.connections.update(tx, created.id, { config: { ...created.config, ...seen }, status: "connected", lastError: null }));
  return { outcome: "created", account: accountView(c) };
}

const euros = (c: number) => (c / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });

/**
 * « Relancer » un membre qui a mis un article en favori. Le texte vient des réglages du bot (Automatisation ›
 * Favoris : message, remise, une seule fois par membre), le prix proposé ne descend jamais sous le plancher.
 * L'envoi n'est possible que dans une conversation Vinted déjà connue de Selio (Vinted n'offre pas d'écrire à un
 * membre hors conversation depuis Selio) et passe par la file de l'automatisation complète ; sinon le texte est
 * rendu pour être collé à la main.
 */
export async function favoritesRelance(ctx: OrgContext, raw: unknown): Promise<ExtensionFavoritesRelanceResult> {
  requireAction(ctx, "messages.send");
  const parsed = extensionFavoritesRelanceInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Relance invalide", 400, parsed.error.flatten());
  return withOrg(ctx, (tx) => favoritesRelanceTx(ctx, tx, parsed.data, false));
}

/**
 * `automatic` : favori lu par l'extension pendant une synchronisation. La même notification est relue à chaque passage :
 * jamais deux messages pour le même membre et le même article, et le plafond par membre vaut pour tous ses articles.
 */
export async function favoritesRelanceTx(ctx: OrgContext, tx: Tx, r: ExtensionFavoritesRelanceInput, automatic: boolean): Promise<ExtensionFavoritesRelanceResult> {
  const now = ctx.services.now();
  {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const fav = org.settings.automation.favorites;
    if (!fav.enabled) throw new AppError("favorites_off", "Le bot « Messages aux favoris » est arrêté : activez-le dans Selio › Automatisation › Favoris.", 409);
    if ((await repos.automationState.get(tx)).globalPaused) throw new AppError("global_pause", "Toutes les automatisations sont arrêtées (« Tout arrêter ») : rien ne part jusqu'à la reprise.", 409);
    const connection = await repos.connections.byId(tx, r.connectionId).catch(() => null);
    if (!connection || connection.provider !== "vinted" || connection.status === "disconnected") throw new AppError("validation", "Compte Vinted inconnu ou déconnecté.", 400);
    if (!isAutomatable(connection)) throw new AppError("validation", "Compte Perso : Selio n'y envoie jamais de message.", 400);
    if (!inAccountScope(org.settings.automation.scopes.favorites, connection.id)) throw new AppError("account_not_in_scope", "Ce compte n'est pas choisi pour les messages aux favoris (Automatisation › Messages aux favoris › Comptes concernés).", 409);

    const item = r.itemExternalRef ? (await repos.items.all(tx)).find((i) => i.externalRef === r.itemExternalRef) ?? null : null;
    const listed = item?.listedPriceCents ?? null;
    const floor = item ? item.floorPriceCents ?? suggestFloorPrice(item, org.settings.margin) : 0;
    // Règle par type d'article (doudoune femme, jean homme…), sinon le réglage général.
    const rule = favoriteRuleFor(fav, item);
    if (!rule.enabled) throw new AppError("favorites_type_off", `Pas de message aux favoris pour « ${rule.ruleLabel} » (Automatisation › Messages aux favoris › Par type d'article).`, 409);
    // Même calcul que partout ailleurs : jamais plus de 40 % sous le prix affiché (règle de Vinted), jamais sous le plancher.
    const offer = listed !== null ? favoriteOfferCents(listed, rule.offerRate, floor) ?? listed : null;
    const text = fillTemplate(rule.message, { prenom: r.buyerHandle, article: item?.title ?? r.itemTitle ?? "cet article", prix: offer !== null ? euros(offer) : "un petit prix" }).slice(0, 2000);

    // Règles des messages aux favoris (D66) : 2 messages au plus par acheteur sur 24 h, ou un seul si
    // « une seule fois par acheteur » est réglé. Chaque relance a sa propre clé (préfixe commun + rang).
    const keyPrefix = `ext.favorites:${connection.id}:${norm(r.buyerHandle)}:${r.itemExternalRef ?? "-"}`;
    const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
    const counts = await tx.maybeOne<{ ever: string | number; last24h: string | number }>(
      "select count(*) as ever, count(*) filter (where created_at >= $3) as last24h from jobs where org_id = $1 and (dedupe_key = $2 or dedupe_key like $2 || ':%')",
      [tx.orgId, keyPrefix, since],
    );
    const ever = Number(counts?.ever ?? 0);
    const last24h = Number(counts?.last24h ?? 0);
    if (automatic) {
      const member = await tx.maybeOne<{ sent: string | number; last24h: string | number }>(
        "select count(*) filter (where status not in ('queued', 'cancelled', 'skipped')) as sent, count(*) filter (where created_at >= $3 and status not in ('cancelled', 'skipped')) as last24h from jobs where org_id = $1 and dedupe_key like $2 || '%'",
        [tx.orgId, `ext.favorites:${connection.id}:${norm(r.buyerHandle)}:`, since],
      );
      if (ever >= 1 || (fav.onlyOncePerBuyer && Number(member?.sent ?? 0) >= 1) || Number(member?.last24h ?? 0) >= favoritesMaxPerBuyer(fav)) return { status: "already_sent" as const, message: "Déjà contacté.", text: null, scheduledFor: null };
    }
    if (fav.onlyOncePerBuyer && ever >= 1) return { status: "already_sent" as const, message: "Ce membre a déjà été relancé pour cet article (réglage « une seule fois par acheteur »).", text: null, scheduledFor: null };
    const max = favoritesMaxPerBuyer(fav);
    if (last24h >= max) return { status: "already_sent" as const, message: `Ce membre a déjà reçu ${last24h} relance(s) sur 24 h pour cet article : ${max} au plus.`, text: null, scheduledFor: null };
    const dedupeKey = ever === 0 ? keyPrefix : `${keyPrefix}:${ever + 1}`;

    const customer = await repos.customers.byHandle(tx, "vinted", r.buyerHandle);
    const conv = customer ? await repos.conversations.latestVintedFor(tx, customer.id, connection.id) : null;
    // Sans conversation : l'extension l'ouvre elle-même (membre et article connus), sinon le texte est rendu à copier.
    const canOpen = r.canOpen === true && r.buyerMemberId !== null && r.itemExternalRef !== null;
    if (!conv && !canOpen) return { status: "no_conversation" as const, message: "Aucune conversation Vinted connue avec ce membre : Selio ne peut pas lui écrire. Copiez le message et envoyez-le vous-même depuis l'annonce.", text, scheduledFor: null };
    const auto = await repos.extensionAutos.byConnection(tx, connection.id);
    if (!auto?.enabled) return { status: "auto_off" as const, message: "L'automatisation complète n'est pas activée pour ce compte (options de l'extension) : copiez le message et envoyez-le vous-même.", text, scheduledFor: null };

    // Lot : un message aux favoris pour ce membre attend encore de partir (autre article) → un SEUL message pour
    // tous ses articles aimés, prix du lot et une seule livraison, au lieu de deux messages.
    if (fav.lot.enabled && item && offer !== null) {
      const memberPrefix = `ext.favorites:${connection.id}:${norm(r.buyerHandle)}:`;
      const waiting = await tx.maybeOne<{ id: string }>(
        "select id from jobs where org_id = $1 and status = 'queued' and dedupe_key like $2 || '%' and dedupe_key not like $3 || '%' and created_at >= $4 order by created_at desc limit 1",
        [tx.orgId, memberPrefix, keyPrefix, since],
      );
      if (waiting) {
        const prev = await repos.jobs.byId(tx, waiting.id);
        const p = prev.payload as Record<string, unknown>;
        type LotItem = { ref: string | null; title: string; priceCents: number; floorCents: number };
        const lotItems: LotItem[] = Array.isArray(p.lotItems) ? (p.lotItems as LotItem[]) : typeof p.offerCents === "number" && typeof p.itemTitle === "string" ? [{ ref: (p.itemExternalRef as string | null) ?? null, title: p.itemTitle, priceCents: p.offerCents, floorCents: Number(p.floorCents ?? 0) }] : [];
        if (lotItems.length > 0 && lotItems.length < 5 && !lotItems.some((l) => l.ref === r.itemExternalRef)) {
          lotItems.push({ ref: r.itemExternalRef, title: item.title, priceCents: offer, floorCents: floor });
          const lot = favoriteLotMessage({ template: fav.lot.message, buyer: r.buyerHandle, items: lotItems, extraRate: fav.lot.extraRate, format: euros });
          const { offerCents: _single, ...rest } = p;
          await repos.jobs.update(tx, prev.id, { payload: { ...rest, body: lot.text.slice(0, 2000), lotItems, lotTotalCents: lot.totalCents, ruleName: "Messages aux favoris (lot)" } });
          await repos.audit.add(tx, { actorUserId: ctx.userId, action: "favorites.lot_merged", targetType: "job", targetId: prev.id, meta: { connectionId: connection.id, items: lotItems.length }, ip: ctx.ip });
          return { status: "queued" as const, message: `Regroupé : ce membre aime ${lotItems.length} de vos articles, il recevra un seul message de lot (${euros(lot.totalCents)}, une seule livraison).`, text: lot.text, scheduledFor: prev.scheduledFor ?? null };
        }
      }
    }

    const scheduledFor = new Date(now.getTime() + fav.delayMinutes * 60_000).toISOString();
    const job = await repos.jobs.create(tx, {
      kind: "automation.send_message", status: "queued", dedupeKey, ruleId: null, runsIn: "browser", maxAttempts: 1,
      payload: { extAuto: true, connectionId: connection.id, ...(conv ? { conversationId: conv.id, customerId: conv.customerId, cloudKind: "reply" } : { cloudKind: "first_message", receiverId: r.buyerMemberId, buyerHandle: r.buyerHandle }), body: text, ruleName: "Messages aux favoris", favorites: true, ...(offer !== null ? { offerCents: offer } : {}), itemTitle: item?.title ?? r.itemTitle ?? null, itemExternalRef: r.itemExternalRef, floorCents: floor },
      // Jamais exécutée par le worker : seule l'extension la prend (`/api/ext/auto/next`), au moment décidé par le serveur.
      result: { awaitingBrowser: true, note: "À envoyer par l'automatisation complète de l'extension." },
      scheduledFor, createdAt: nowIso(ctx),
    });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "favorites.relance_queued", targetType: "job", targetId: job.id, meta: { connectionId: connection.id, automatic, opens: !conv }, ip: ctx.ip });
    return { status: "queued" as const, message: "Relance mise en file : elle partira par l'automatisation complète, au rythme décidé par Selio (heures actives, délai entre deux actions, plafonds).", text, scheduledFor };
  }
}

// ---------------------------------------------------------------- transferts entre comptes

export function createTransfer(ctx: OrgContext, raw: unknown): Promise<{ transfer: ExtensionTransfer; existed: boolean }> {
  requireAction(ctx, "items.write");
  const parsed = extensionTransferInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Article à transférer invalide", 400, parsed.error.flatten());
  const t = parsed.data;
  return withOrg(ctx, async (tx) => {
    if (t.targetConnectionId) {
      const target = (await repos.connections.list(tx)).find((c) => c.id === t.targetConnectionId && c.provider === "vinted");
      if (!target) throw new AppError("validation", "Compte de destination inconnu.", 400);
      if (target.id === t.sourceConnectionId) throw new AppError("validation", "Choisissez un autre compte que celui de l'annonce.", 400);
    }
    if (t.externalRef) {
      const open = await repos.extensionTransfers.pendingByRef(tx, t.externalRef);
      // Même annonce déjà en attente : on garde la demande, avec le compte choisi cette fois-ci.
      if (open) return { transfer: open.targetConnectionId === t.targetConnectionId ? open : await repos.extensionTransfers.retarget(tx, open.id, t.targetConnectionId), existed: true };
    }
    const transfer = await repos.extensionTransfers.create(tx, { createdBy: ctx.userId, sourceConnectionId: t.sourceConnectionId, sourceMemberId: t.sourceMemberId, targetConnectionId: t.targetConnectionId, externalRef: t.externalRef, url: t.url, title: t.title, description: t.description, priceCents: t.priceCents, brand: t.brand, size: t.size, condition: t.condition, photoUrls: t.photoUrls });
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: "transfer.created", targetType: "extension_transfer", targetId: transfer.id, meta: { photos: t.photoUrls.length }, ip: ctx.ip });
    return { transfer, existed: false };
  });
}

export function pendingTransfers(ctx: OrgContext): Promise<ExtensionTransfer[]> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, (tx) => repos.extensionTransfers.pending(tx));
}

export function closeTransfer(ctx: OrgContext, id: string, raw: unknown): Promise<ExtensionTransfer> {
  requireAction(ctx, "items.write");
  const parsed = extensionTransferCloseInput.safeParse(raw ?? {});
  if (!parsed.success) throw new AppError("validation", "Clôture invalide", 400, parsed.error.flatten());
  return withOrg(ctx, async (tx) => {
    const closed = await repos.extensionTransfers.close(tx, id, { status: parsed.data.outcome, targetMemberId: parsed.data.targetMemberId, doneAt: nowIso(ctx) });
    if (!closed) throw new AppError("not_found", "Transfert introuvable ou déjà clôturé.", 404);
    await repos.audit.add(tx, { actorUserId: ctx.userId, action: `transfer.${parsed.data.outcome}`, targetType: "extension_transfer", targetId: id, ip: ctx.ip });
    return closed;
  });
}

// ---------------------------------------------------------------- dressing intelligent sur la page Vinted

/** Annonces affichées sur la page de dressing Vinted, vues par Selio (seulement celles qu'il connaît). */
export function dressingInfo(ctx: OrgContext, raw: unknown): Promise<ExtensionDressingEntry[]> {
  requireAction(ctx, "items.read");
  const parsed = extensionDressingInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Liste d'annonces invalide", 400, parsed.error.flatten());
  const refs = new Set(parsed.data.externalRefs);
  const now = ctx.services.now();
  const finances = can(ctx.role, "finances.read");
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const out: ExtensionDressingEntry[] = [];
    for (const item of await repos.items.all(tx)) {
      if (!item.externalRef || !refs.has(item.externalRef) || item.status === "sold" || item.status === "archived") continue;
      const online = item.status === "listed" || item.status === "reserved";
      const perf = online ? scoreListing(item, { now, rules: org.settings.margin, republishAfterDays: org.settings.dressing.republishAfterDays }) : null;
      const margin = finances && item.listedPriceCents !== null ? endToEndMargin(marginInputFromItem(item, null, null, org.settings.margin)).marginCents : null;
      out.push({
        externalRef: item.externalRef, itemId: item.id, title: item.title, marginCents: margin, daysInStock: daysInStock(item, now), daysOnline: online ? daysOnline(item, now) ?? null : null,
        score: perf?.score ?? null, suggestedAction: perf?.tips[0]?.label ?? (online ? null : "Pas encore en ligne dans Selio"),
      });
    }
    return out;
  });
}
