import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  SALES_CHANNEL_LABELS, channelOfProvider, itemListingCreate, itemListingUpdate, markSoldOnInput, needsSellerAction,
  type ConnectionListingCount, type InventoryItem, type ItemChannelsMap, type ItemListing, type MarketplaceConnection, type SaleSource, type SalesChannel, type StockSyncEvent, type StockSyncOverview,
} from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { canReactivateListing, etsyListingId, needsDispatch, planRemoval, planSaleSync, type CloudAccountView, type RemovalEnv, type RemovalPlan } from "@selio/domain";
import { parseEtsyTokens, type EtsyResult, type EtsyTokens } from "@selio/connectors";
import { alertEmail } from "@selio/email";
import { AppError, nowIso, requireAction, sendEmail, webLink, withOrg, type OrgContext, type Services } from "../context";
import { recordActivityTx } from "./activity";
import { updateItemTx } from "./items";
import { SOLD_ELSEWHERE_AUTO_REMOVAL_OPEN } from "@selio/contracts";

/**
 * Synchronisation du stock multi-canal (D67) : « réservé sur Abritel, dates bloquées sur le site perso ».
 *
 * Quand un article est vendu sur une plateforme (commande, signalement de l'extension, « Vendu sur … » ou statut
 * « vendu » posé à la main), ses autres annonces en ligne passent « à retirer » DANS LA MÊME TRANSACTION que la
 * vente, puis :
 * - Vinted : tâche Cloud « masquer l'annonce » (action lourde) si le compte Cloud est actif, que les actions lourdes
 *   sont ouvertes et que le compte les autorise ; sinon la demande ATTEND avec sa raison (le worker la réexamine) ;
 * - Etsy : appel de l'API officielle (`state=inactive`) par le worker, si l'application et la boutique sont reliées ;
 * - Leboncoin, Vestiaire Collective, eBay (et tout ce qui ne peut pas être automatisé) : tâche « À retirer
 *   manuellement » avec le lien, montrée dans le Manager et envoyée par email.
 * Idempotent (une vente = une ligne `stock_sync_events`, clé `sale:<article>:<date de vente>`), audité, inscrit au
 * journal « Synchronisation du stock ». Rien n'est jamais remis en vente automatiquement.
 */

// ---------------------------------------------------------------- API Etsy (interface + faux pour les tests)

/** Ce que le service attend de l'API Etsy (implémenté par `EtsyClient` de @selio/connectors). */
export interface EtsyApi {
  authorizeUrl(input: { state: string; codeChallenge: string }): string | null;
  exchangeCode(input: { code: string; codeVerifier: string; now: Date }): Promise<EtsyResult<EtsyTokens>>;
  refresh(refreshToken: string, now: Date): Promise<EtsyResult<EtsyTokens>>;
  me(tokens: Pick<EtsyTokens, "accessToken">): Promise<EtsyResult<{ userId: string; shopId: string | null }>>;
  deactivateListing(input: { tokens: Pick<EtsyTokens, "accessToken">; shopId: string; listingId: string }): Promise<EtsyResult<{ state: string }>>;
}

/** Faux Etsy des tests : enregistre les appels, rend les réponses mises en file (succès par défaut). */
export class FakeEtsyApi implements EtsyApi {
  readonly deactivated: { shopId: string; listingId: string; accessToken: string }[] = [];
  readonly refreshed: string[] = [];
  private readonly queue: EtsyResult<{ state: string }>[] = [];
  enqueue(...r: EtsyResult<{ state: string }>[]): this {
    this.queue.push(...r);
    return this;
  }
  authorizeUrl(input: { state: string; codeChallenge: string }): string {
    return `https://www.etsy.com/oauth/connect?state=${encodeURIComponent(input.state)}&code_challenge=${encodeURIComponent(input.codeChallenge)}`;
  }
  async exchangeCode(input: { code: string; now: Date }): Promise<EtsyResult<EtsyTokens>> {
    return { ok: true, data: { accessToken: `u.access-${input.code}`, refreshToken: `u.refresh-${input.code}`, expiresAt: new Date(input.now.getTime() + 3_600_000).toISOString() } };
  }
  async refresh(refreshToken: string, now: Date): Promise<EtsyResult<EtsyTokens>> {
    this.refreshed.push(refreshToken);
    return { ok: true, data: { accessToken: `u.access-${this.refreshed.length}`, refreshToken: `${refreshToken}+`, expiresAt: new Date(now.getTime() + 3_600_000).toISOString() } };
  }
  async me(): Promise<EtsyResult<{ userId: string; shopId: string | null }>> {
    return { ok: true, data: { userId: "1", shopId: "424242" } };
  }
  async deactivateListing(input: { tokens: Pick<EtsyTokens, "accessToken">; shopId: string; listingId: string }): Promise<EtsyResult<{ state: string }>> {
    this.deactivated.push({ shopId: input.shopId, listingId: input.listingId, accessToken: input.tokens.accessToken });
    return this.queue.shift() ?? { ok: true, data: { state: "inactive" } };
  }
}

// ---------------------------------------------------------------- environnement du retrait

const isMember = (ctx: Pick<OrgContext, "userId">) => ctx.userId !== "system";
const actorOf = (ctx: Pick<OrgContext, "userId">): string | null => (isMember(ctx) ? ctx.userId : null);

function etsyReadyFor(services: Services, c: MarketplaceConnection | undefined): boolean {
  return Boolean(services.channels?.etsy) && !!c && c.provider === "etsy" && c.hasSecret && c.status !== "disconnected" && typeof c.config.shopId === "string" && /^\d{1,20}$/.test(c.config.shopId);
}

/** État réel des accès, relu dans la transaction : actions lourdes, comptes Cloud, Etsy, simulateur. */
async function removalEnvTx(services: Services, tx: Tx): Promise<RemovalEnv & { connections: Map<string, MarketplaceConnection> }> {
  const connections = new Map((await repos.connections.list(tx)).map((c) => [c.id, c]));
  const accounts = new Map<string, CloudAccountView & { id: string }>();
  for (const a of await repos.cloudAccounts.list(tx)) accounts.set(a.connectionId, { id: a.id, status: a.status, allowsHeavy: a.settings.levels.includes("heavy") });
  return {
    connections,
    // Retrait automatique d'une annonce vendue ailleurs : rouvert (D97 ; fermé par D89 du 5 au 13 décembre), avec les actions lourdes.
    heavyActionsEnabled: services.config?.cloudHeavyActions === true && SOLD_ELSEWHERE_AUTO_REMOVAL_OPEN,
    // Compte Perso : jamais utilisé par le Cloud → retrait manuel.
    cloudAccountFor: (id) => (connections.get(id)?.usage === "personal" ? null : accounts.get(id) ?? null),
    etsyReady: (id) => etsyReadyFor(services, connections.get(id)),
    isSimulated: (id) => connections.get(id)?.provider === "demo",
  };
}

/** Met en file la tâche Cloud « masquer l'annonce » (action lourde) et l'attache à l'annonce. */
async function enqueueHideJobTx(tx: Tx, listing: ItemListing, cloudAccountId: string, now: string): Promise<string> {
  const job = await repos.jobs.create(tx, {
    kind: "stock.remove_listing", status: "queued", dedupeKey: `stock.hide:${listing.id}:${now}:${randomBytes(4).toString("hex")}`, ruleId: null, runsIn: "cloud", maxAttempts: 1,
    payload: { cloudAccountId, cloudKind: "hide_listing", connectionId: listing.connectionId, itemListingId: listing.id, itemId: listing.itemId },
    scheduledFor: now, createdAt: now,
  });
  return job.id;
}

/** Applique une décision de retrait à une annonce (et met en file la tâche Cloud si elle peut partir). */
async function applyRemovalTx(tx: Tx, listing: ItemListing, plan: RemovalPlan, env: RemovalEnv & { connections: Map<string, MarketplaceConnection> }, now: string, extra: Partial<ItemListing> = {}): Promise<ItemListing> {
  let jobId: string | null = listing.removalJobId;
  if (plan.action === "enqueue_cloud" && listing.connectionId) {
    const account = (await repos.cloudAccounts.byConnection(tx, listing.connectionId))!;
    jobId = await enqueueHideJobTx(tx, listing, account.id, now);
  }
  const simulated = plan.state === "done";
  return repos.itemListings.update(tx, listing.id, {
    status: simulated ? "removed" : "pending_removal", removalMode: plan.mode, removalState: plan.state, removalReason: plan.reason, removalJobId: jobId,
    removalRequestedAt: listing.removalRequestedAt ?? now, ...(simulated ? { removedAt: now } : {}), ...extra,
  });
}

// ---------------------------------------------------------------- la vente

export interface SaleHint {
  source: SaleSource;
  listingId?: string | null;
  connectionId?: string | null;
  channel?: SalesChannel | null;
}

export interface SyncResult {
  /** Null : cette vente était déjà synchronisée (rejouée) — rien n'a changé. */
  event: StockSyncEvent | null;
  removals: { cloud: number; api: number; manual: number };
  doubleSale: boolean;
}

/**
 * Synchronise le stock après la vente d'un article (dans la transaction de la vente). Idempotent : une même vente
 * (même date de vente) ne produit qu'un événement et ne change les annonces qu'une fois.
 */
export async function syncAfterSaleTx(ctx: OrgContext, tx: Tx, item: InventoryItem, hint: SaleHint): Promise<SyncResult> {
  const now = nowIso(ctx);
  const listings = await repos.itemListings.lockForItem(tx, item.id);
  const plan = planSaleSync(listings, hint);
  const removals = { cloud: 0, api: 0, manual: 0 };
  const event = await repos.stockSyncEvents.addOnce(tx, { itemId: item.id, source: hint.source, soldChannel: plan.soldChannel, soldListingId: plan.soldListingId, removals, dedupeKey: `sale:${item.id}:${item.soldAt ?? now}` });
  if (!event) return { event: null, removals, doubleSale: false };
  if (plan.soldListingId) {
    const sold = listings.find((l) => l.id === plan.soldListingId)!;
    if (sold.status === "active") await repos.itemListings.update(tx, sold.id, { status: "sold", soldAt: now, syncEventId: event.id });
  }
  const env = await removalEnvTx(ctx.services, tx);
  for (const id of plan.toRemove) {
    const listing = listings.find((l) => l.id === id)!;
    const decision = planRemoval({ ...listing, status: "pending_removal" }, env);
    await applyRemovalTx(tx, listing, decision, env, now, { syncEventId: event.id, removalRequestedAt: now });
    if (decision.state !== "done") removals[decision.mode]++;
  }
  await repos.stockSyncEvents.setRemovals(tx, event.id, removals);
  const total = removals.cloud + removals.api + removals.manual;
  await repos.audit.add(tx, {
    actorUserId: actorOf(ctx), action: "stock.synced", targetType: "inventory_item", targetId: item.id,
    meta: { eventId: event.id, source: hint.source, soldChannel: plan.soldChannel, soldListingId: plan.soldListingId, removals, doubleSale: plan.doubleSale }, ip: ctx.ip,
  });
  const where = plan.soldChannel ? SALES_CHANNEL_LABELS[plan.soldChannel] : null;
  await recordActivityTx(tx, {
    verb: "stock.synced", actor: isMember(ctx) ? "member" : "selio", actorUserId: actorOf(ctx), status: plan.doubleSale ? "failed" : total && removals.manual ? "pending" : "done",
    summary: plan.doubleSale
      ? `a détecté une vente en double de « ${item.title} »${where ? ` (sur ${where})` : ""} : l'article était déjà vendu ailleurs, vérifiez les deux commandes`
      : `Synchronisation du stock : « ${item.title} » vendu${where ? ` sur ${where}` : ""}, ${total} annonce${total > 1 ? "s" : ""} à retirer ailleurs${removals.manual ? ` (dont ${removals.manual} à la main)` : ""}`,
    targetType: "item", targetId: item.id, itemId: item.id, itemTitle: item.title,
  });
  return { event, removals, doubleSale: plan.doubleSale };
}

/** « Vendu sur … » : l'article passe « vendu » et ses autres annonces « à retirer ». */
export async function markSoldOn(ctx: OrgContext, itemId: string, raw: unknown): Promise<{ item: InventoryItem; sync: SyncResult }> {
  requireAction(ctx, "items.write");
  const parsed = markSoldOnInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Vente invalide : indiquez où l'article a été vendu.", 400, parsed.error.flatten());
  return withOrg(ctx, async (tx) => markSoldOnTx(ctx, tx, itemId, { source: "manual", ...parsed.data }));
}

export async function markSoldOnTx(ctx: OrgContext, tx: Tx, itemId: string, hint: SaleHint): Promise<{ item: InventoryItem; sync: SyncResult }> {
  const before = await repos.items.byId(tx, itemId);
  if (hint.listingId) {
    const l = await repos.itemListings.byId(tx, hint.listingId);
    if (l.itemId !== itemId) throw new AppError("validation", "Cette annonce n'appartient pas à l'article.", 400);
  }
  if (before.status === "sold") {
    // Déjà vendu : la synchronisation est rejouée (idempotente), rien ne change si elle a déjà eu lieu.
    return { item: before, sync: await syncAfterSaleTx(ctx, tx, before, hint) };
  }
  if (before.status === "archived") throw new AppError("conflict", "Article archivé : restaurez-le avant de l'indiquer vendu.", 409);
  let captured: SyncResult | null = null;
  const item = await updateItemTx(ctx, tx, itemId, { status: "sold" }, { sale: hint, onSync: (r) => { captured = r; } });
  return { item, sync: captured ?? { event: null, removals: { cloud: 0, api: 0, manual: 0 }, doubleSale: false } };
}

/** Extension : annonce vue « vendue » sur Vinted (référence externe) → l'article est vendu et synchronisé. */
export async function reportSoldByExternalRef(ctx: OrgContext, input: { externalRef: string }): Promise<{ itemId: string | null; sync: SyncResult | null }> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, async (tx) => {
    const row = await tx.maybeOne<{ id: string; itemId: string | null }>(
      "select l.id, l.item_id from item_listings l where l.org_id = $1 and l.external_ref = $2 and l.channel = 'vinted' order by l.created_at limit 1",
      [ctx.orgId, input.externalRef],
    );
    const itemId = row?.itemId ?? (await tx.maybeOne<{ id: string }>("select id from inventory_items where org_id = $1 and external_ref = $2", [ctx.orgId, input.externalRef]))?.id ?? null;
    if (!itemId) return { itemId: null, sync: null };
    const r = await markSoldOnTx(ctx, tx, itemId, { source: "extension", listingId: row?.id ?? null, channel: "vinted" });
    return { itemId, sync: r.sync };
  });
}

// ---------------------------------------------------------------- annonces liées (fiche article)

export async function listItemListings(ctx: OrgContext, itemId: string): Promise<ItemListing[]> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, async (tx) => {
    await repos.items.byId(tx, itemId);
    return repos.itemListings.forItem(tx, itemId);
  });
}

/** Lie une annonce existante d'une plateforme à l'article. Jamais une publication : Selio ne met rien en ligne. */
export async function addItemListing(ctx: OrgContext, itemId: string, raw: unknown): Promise<ItemListing> {
  requireAction(ctx, "items.write");
  const parsed = itemListingCreate.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Annonce invalide (lien en https, compte ou plateforme).", 400, parsed.error.flatten());
  const input = parsed.data;
  return withOrg(ctx, async (tx) => {
    const item = await repos.items.byId(tx, itemId);
    const connection = input.connectionId ? await repos.connections.byId(tx, input.connectionId) : null;
    const channel = connection ? channelOfProvider(connection.provider) : input.channel!;
    if (connection && input.channel && input.channel !== channel) throw new AppError("validation", `Ce compte est un compte ${SALES_CHANNEL_LABELS[channel]}.`, 400);
    const existing = await repos.itemListings.forItem(tx, itemId);
    if (existing.some((l) => (connection ? l.connectionId === connection.id : l.connectionId === null && l.channel === channel))) throw new AppError("conflict", "Cette annonce est déjà liée à l'article.", 409);
    const now = nowIso(ctx);
    let listing = await repos.itemListings.create(tx, { itemId, connectionId: connection?.id ?? null, channel, externalRef: input.externalRef ?? null, url: input.url ?? null });
    if (item.status === "sold") {
      // Article déjà vendu : l'annonce liée est aussitôt « à retirer » (comme des dates déjà réservées).
      const env = await removalEnvTx(ctx.services, tx);
      listing = await applyRemovalTx(tx, listing, planRemoval({ ...listing, status: "pending_removal" }, env), env, now, { removalRequestedAt: now });
    } else if (item.status === "in_stock") {
      await updateItemTx(ctx, tx, itemId, { status: "listed" });
    }
    await repos.audit.add(tx, { actorUserId: actorOf(ctx), action: "listing.linked", targetType: "item_listing", targetId: listing.id, meta: { itemId, channel, connectionId: listing.connectionId }, ip: ctx.ip });
    return listing;
  });
}

/**
 * Le vendeur confirme un retrait (« C'est fait ») ou remet une annonce en ligne lui-même (jamais si l'article est
 * vendu), ou corrige le lien et la référence (un retrait en attente faute de lien est alors réexaminé).
 */
export async function updateItemListing(ctx: OrgContext, listingId: string, raw: unknown): Promise<ItemListing> {
  requireAction(ctx, "items.write");
  const parsed = itemListingUpdate.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", "Modification de l'annonce invalide.", 400, parsed.error.flatten());
  const input = parsed.data;
  return withOrg(ctx, async (tx) => {
    const before = await repos.itemListings.byId(tx, listingId);
    const item = await repos.items.byId(tx, before.itemId);
    const now = nowIso(ctx);
    let patch: Partial<ItemListing> = {};
    if (input.externalRef !== undefined) patch.externalRef = input.externalRef;
    if (input.url !== undefined) patch.url = input.url;
    if (input.status === "removed" && before.status !== "removed") {
      patch = { ...patch, status: "removed", removedAt: now, ...(before.status === "pending_removal" ? { removalState: "done" as const } : {}) };
    }
    if (input.status === "active" && before.status !== "active") {
      if (!canReactivateListing(item.status)) throw new AppError("conflict", "Article vendu : son annonce ne peut pas être remise en ligne.", 409);
      if (before.status === "sold" || before.status === "pending_removal") throw new AppError("conflict", "Cette annonce attend d'être retirée : confirmez d'abord le retrait.", 409);
      patch = { ...patch, status: "active", removedAt: null, removalMode: null, removalState: null, removalReason: null, removalJobId: null, removalRequestedAt: null, syncEventId: null };
    }
    let listing = await repos.itemListings.update(tx, listingId, patch);
    // Lien corrigé sur une annonce qui attendait (manuelle faute de lien) : nouvelle décision.
    if (listing.status === "pending_removal" && (input.url !== undefined || input.externalRef !== undefined) && (listing.removalReason === "no_url" || listing.removalReason === "etsy_no_listing_id")) {
      const env = await removalEnvTx(ctx.services, tx);
      listing = await applyRemovalTx(tx, listing, planRemoval(listing, env), env, now);
    }
    await repos.audit.add(tx, { actorUserId: actorOf(ctx), action: input.status === "removed" ? "listing.removed" : input.status === "active" ? "listing.reactivated" : "listing.updated", targetType: "item_listing", targetId: listingId, meta: { itemId: before.itemId, channel: before.channel, from: before.status, to: listing.status }, ip: ctx.ip });
    return listing;
  });
}

export async function deleteItemListing(ctx: OrgContext, listingId: string): Promise<void> {
  requireAction(ctx, "items.write");
  return withOrg(ctx, async (tx) => {
    const l = await repos.itemListings.byId(tx, listingId);
    if (l.status === "pending_removal") throw new AppError("conflict", "Cette annonce doit encore être retirée de la plateforme : confirmez d'abord le retrait.", 409);
    await repos.itemListings.delete(tx, listingId);
    await repos.audit.add(tx, { actorUserId: actorOf(ctx), action: "listing.unlinked", targetType: "item_listing", targetId: listingId, meta: { itemId: l.itemId, channel: l.channel }, ip: ctx.ip });
  });
}

/** « En vente sur : Vinted, Etsy » pour une page du stock. */
export async function itemChannels(ctx: OrgContext, itemIds: string[]): Promise<ItemChannelsMap> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, async (tx) => {
    const out: ItemChannelsMap = {};
    for (const l of await repos.itemListings.forItems(tx, itemIds.slice(0, 200))) (out[l.itemId] ??= []).push({ channel: l.channel, status: l.status });
    return out;
  });
}

export async function listingCounts(ctx: OrgContext): Promise<ConnectionListingCount[]> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, (tx) => repos.itemListings.countsByConnection(tx));
}

export async function overview(ctx: OrgContext): Promise<StockSyncOverview> {
  requireAction(ctx, "items.read");
  return withOrg(ctx, async (tx) => {
    const pending = await repos.itemListings.pending(tx);
    return {
      pending,
      manualCount: pending.filter(needsSellerAction).length,
      recent: await repos.stockSyncEvents.recent(tx, 15),
      heavyActionsEnabled: ctx.services.config?.cloudHeavyActions === true && SOLD_ELSEWHERE_AUTO_REMOVAL_OPEN,
      etsyApiConfigured: Boolean(ctx.services.channels?.etsy),
    };
  });
}

// ---------------------------------------------------------------- worker : retraits en attente, Etsy, notifications

export interface DispatchSummary {
  examined: number;
  queuedCloud: number;
  apiDone: number;
  apiFailed: number;
  manual: number;
}

/** Réexamine les annonces en attente (une condition a pu se lever) et appelle l'API Etsy pour celles qui le peuvent. */
export async function dispatchRemovals(services: Services, orgId: string): Promise<DispatchSummary> {
  const summary: DispatchSummary = { examined: 0, queuedCloud: 0, apiDone: 0, apiFailed: 0, manual: 0 };
  const now = () => services.now().toISOString();
  const candidates = await services.db.withOrg(orgId, (tx) => repos.itemListings.toDispatch(tx));
  const apiCalls: ItemListing[] = [];
  for (const c of candidates) {
    summary.examined++;
    await services.db.withOrg(orgId, async (tx) => {
      const listing = await repos.itemListings.byId(tx, c.id).catch(() => null);
      if (!listing || !needsDispatch(listing)) return;
      const env = await removalEnvTx(services, tx);
      const decision = planRemoval(listing, env);
      if (decision.action === "call_api") {
        if (listing.removalState !== "queued" || listing.removalMode !== "api") await repos.itemListings.update(tx, listing.id, { removalMode: "api", removalState: "queued", removalReason: null });
        apiCalls.push(listing);
        return;
      }
      if (decision.mode === listing.removalMode && decision.state === listing.removalState && decision.reason === listing.removalReason && decision.action === "none") return;
      await applyRemovalTx(tx, listing, decision, env, now());
      if (decision.action === "enqueue_cloud") summary.queuedCloud++;
      if (decision.state === "manual") summary.manual++;
    });
  }
  for (const listing of apiCalls) {
    const ok = await removeOnEtsy(services, orgId, listing);
    if (ok) summary.apiDone++;
    else summary.apiFailed++;
  }
  return summary;
}

/** Désactive l'annonce Etsy (jeton rafraîchi si besoin). Vrai si Etsy a confirmé. Jamais d'appel sans configuration. */
async function removeOnEtsy(services: Services, orgId: string, listing: ItemListing): Promise<boolean> {
  const etsy = services.channels?.etsy;
  const listingId = etsyListingId(listing);
  const setFailed = (reason: "api_error" | "etsy_not_configured" | "etsy_no_listing_id", detail?: string) =>
    services.db.withOrg(orgId, async (tx) => {
      const fresh = await repos.itemListings.byId(tx, listing.id).catch(() => null);
      if (!fresh || fresh.status !== "pending_removal") return;
      await repos.itemListings.update(tx, listing.id, { removalMode: reason === "api_error" ? "api" : "manual", removalState: reason === "api_error" ? "failed" : "manual", removalReason: reason });
      await repos.audit.add(tx, { actorUserId: null, action: "listing.removal_failed", targetType: "item_listing", targetId: listing.id, meta: { channel: "etsy", reason, ...(detail ? { detail } : {}) } });
    });
  if (!etsy || !listing.connectionId) { await setFailed("etsy_not_configured"); return false; }
  if (!listingId) { await setFailed("etsy_no_listing_id"); return false; }
  const conn = await services.db.withOrg(orgId, async (tx) => {
    const c = await repos.connections.byId(tx, listing.connectionId!).catch(() => null);
    const blob = c?.hasSecret ? await repos.connections.secret(tx, c.id) : null;
    return c ? { c, secret: blob ? services.secrets.decrypt(blob, c.id) : null } : null;
  });
  const shopId = typeof conn?.c.config.shopId === "string" ? conn.c.config.shopId : null;
  let tokens = parseEtsyTokens(conn?.secret);
  if (!conn || !tokens || !shopId) { await setFailed("etsy_not_configured"); return false; }
  // Jeton d'accès expiré (ou presque) : rafraîchi, puis réenregistré chiffré.
  if (new Date(tokens.expiresAt).getTime() - services.now().getTime() < 120_000) {
    const r = await etsy.refresh(tokens.refreshToken, services.now());
    if (!r.ok) {
      await services.db.withOrg(orgId, (tx) => repos.connections.update(tx, conn.c.id, { status: "expired", lastError: "Jeton Etsy refusé : reliez à nouveau votre boutique." }));
      await setFailed("api_error", r.code);
      return false;
    }
    tokens = r.data;
    const keep = mergeSecret(conn.secret, tokens);
    await services.db.withOrg(orgId, (tx) => repos.connections.update(tx, conn.c.id, { secretCiphertext: services.secrets.encrypt(keep, conn.c.id) }));
  }
  const res = await etsy.deactivateListing({ tokens, shopId, listingId });
  if (!res.ok) {
    if (res.code === "unauthorized") await services.db.withOrg(orgId, (tx) => repos.connections.update(tx, conn.c.id, { status: "expired", lastError: "Etsy refuse l'accès : reliez à nouveau votre boutique." }));
    await setFailed("api_error", res.code);
    return false;
  }
  const at = services.now().toISOString();
  await services.db.withOrg(orgId, async (tx) => {
    const fresh = await repos.itemListings.byId(tx, listing.id).catch(() => null);
    if (!fresh || fresh.status !== "pending_removal") return;
    await repos.itemListings.update(tx, listing.id, { status: "removed", removalState: "done", removalReason: null, removedAt: at });
    await repos.audit.add(tx, { actorUserId: null, action: "listing.removed", targetType: "item_listing", targetId: listing.id, meta: { channel: "etsy", automatic: true, state: res.data.state } });
  });
  return true;
}

function mergeSecret(previous: string | null, tokens: EtsyTokens): string {
  let base: Record<string, unknown> = {};
  try {
    base = previous ? (JSON.parse(previous) as Record<string, unknown>) : {};
  } catch {
    base = {};
  }
  return JSON.stringify({ ...base, ...tokens });
}

/** Email aux titulaires : annonces à retirer à la main après une vente (une seule fois par vente, réglage « stockSync »). */
export async function notifyPendingManual(services: Services, orgId: string): Promise<number> {
  const data = await services.db.withOrg(orgId, async (tx) => {
    const events = await repos.stockSyncEvents.unnotified(tx);
    if (events.length === 0) return null;
    const org = await repos.orgs.byId(tx, orgId);
    const pending = (await repos.itemListings.pending(tx)).filter((l) => needsSellerAction(l) && l.syncEventId && events.some((e) => e.id === l.syncEventId));
    return { events, pending, enabled: org.settings.notifications.stockSync !== false };
  });
  if (!data) return 0;
  let sent = 0;
  if (data.enabled && data.pending.length > 0) {
    const lines = data.pending.slice(0, 20).map((l) => `• « ${l.itemTitle} » sur ${SALES_CHANNEL_LABELS[l.channel]}${l.url ? ` : ${l.url}` : ""}`);
    const rendered = alertEmail({
      title: `Selio : ${data.pending.length} annonce${data.pending.length > 1 ? "s" : ""} à retirer`,
      body: `Un article a été vendu sur une plateforme : retirez-le des autres pour ne pas le vendre deux fois.\n\n${lines.join("\n")}${data.pending.length > 20 ? `\n… et ${data.pending.length - 20} autre(s).` : ""}\n\nUne fois fait, cochez « C'est fait » dans Selio.`,
      link: webLink(services, "/app/stock-sync"),
      linkLabel: "Voir les annonces à retirer",
    });
    const members = await services.db.withGlobal((tx) => repos.memberships.listOrg(tx, orgId));
    const owners = members.filter((m) => m.role === "owner").map((m) => m.user.email);
    for (const to of owners.length ? owners : members.slice(0, 1).map((m) => m.user.email)) {
      await sendEmail(services, { to, ...rendered });
      sent++;
    }
  }
  await services.db.withOrg(orgId, (tx) => repos.stockSyncEvents.markNotified(tx, data.events.map((e) => e.id), services.now().toISOString()));
  return sent;
}

// ---------------------------------------------------------------- Selio Cloud : retour de la tâche « masquer »

/** Tâche Cloud écartée (actions lourdes refermées, niveau refusé…) : l'annonce repasse « en attente », raison donnée. */
export async function releaseListingAfterSkipTx(tx: Tx, listingId: string, reason: string): Promise<void> {
  const l = await repos.itemListings.byId(tx, listingId).catch(() => null);
  if (!l || l.status !== "pending_removal" || l.removalState !== "queued") return;
  const r = reason === "heavy_disabled" ? "heavy_disabled" : reason === "level_not_allowed" ? "level_not_allowed" : reason === "listing_obsolete" ? null : "cloud_not_active";
  if (r === null) return;
  await repos.itemListings.update(tx, listingId, { removalState: "waiting", removalReason: r, removalJobId: null });
}

/** Résultat d'une tâche « masquer l'annonce » : fait, remis en file, ou échec (à vérifier par le vendeur). */
export async function settleListingAfterCloudTx(tx: Tx, listingId: string, outcome: "done" | "requeued" | "failed", at: string): Promise<void> {
  const l = await repos.itemListings.byId(tx, listingId).catch(() => null);
  if (!l || l.status !== "pending_removal") return;
  if (outcome === "requeued") return;
  if (outcome === "done") await repos.itemListings.update(tx, listingId, { status: "removed", removalState: "done", removalReason: null, removedAt: at });
  else await repos.itemListings.update(tx, listingId, { removalState: "failed", removalReason: "cloud_failed" });
}

// ---------------------------------------------------------------- Etsy : relier la boutique (OAuth 2.0 + PKCE)

const b64url = (b: Buffer) => b.toString("base64url");
const ETSY_STATE_TTL_MS = 15 * 60_000;

/** Démarre la liaison d'une boutique Etsy : adresse d'autorisation d'Etsy (le vérificateur PKCE reste chiffré en base). */
export async function etsyConnectStart(ctx: OrgContext, connectionId: string): Promise<{ url: string }> {
  requireAction(ctx, "connections.manage");
  const etsy = ctx.services.channels?.etsy;
  if (!etsy) throw new AppError("connector_unavailable", "API Etsy non configurée sur le serveur (application Etsy de Selio à créer) : les retraits Etsy restent des tâches manuelles.", 409);
  return withOrg(ctx, async (tx) => {
    const c = await repos.connections.byId(tx, connectionId);
    if (c.provider !== "etsy") throw new AppError("validation", "Ce compte n'est pas un compte Etsy.", 400);
    const verifier = b64url(randomBytes(48));
    const state = `${c.id}.${b64url(randomBytes(18))}`;
    const url = etsy.authorizeUrl({ state, codeChallenge: b64url(createHash("sha256").update(verifier).digest()) });
    if (!url) throw new AppError("connector_unavailable", "Adresse de retour Etsy (ETSY_REDIRECT_URI) non configurée sur le serveur.", 409);
    const blob = c.hasSecret ? await repos.connections.secret(tx, c.id) : null;
    let base: Record<string, unknown> = {};
    try { base = blob ? (JSON.parse(ctx.services.secrets.decrypt(blob, c.id)) as Record<string, unknown>) : {}; } catch { base = {}; }
    const secret = JSON.stringify({ ...base, pending: { state, verifier, at: nowIso(ctx) } });
    await repos.connections.update(tx, c.id, { secretCiphertext: ctx.services.secrets.encrypt(secret, c.id) });
    await repos.audit.add(tx, { actorUserId: actorOf(ctx), action: "connection.etsy_authorize", targetType: "marketplace_connection", targetId: c.id, ip: ctx.ip });
    return { url };
  });
}

/** Retour d'Etsy : `state` vérifié (temps constant, 15 min), code échangé, boutique lue, jetons chiffrés. */
export async function etsyConnectCallback(ctx: OrgContext, input: { code: string; state: string }): Promise<MarketplaceConnection> {
  requireAction(ctx, "connections.manage");
  const etsy = ctx.services.channels?.etsy;
  if (!etsy) throw new AppError("connector_unavailable", "API Etsy non configurée sur le serveur.", 409);
  const connectionId = input.state.split(".")[0] ?? "";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(connectionId) || !/^[A-Za-z0-9_.-]{1,200}$/.test(input.state) || !input.code || input.code.length > 2000) throw new AppError("validation", "Retour d'Etsy invalide.", 400);
  const pending = await withOrg(ctx, async (tx) => {
    const c = await repos.connections.byId(tx, connectionId);
    const blob = c.hasSecret ? await repos.connections.secret(tx, c.id) : null;
    let base: Record<string, unknown> = {};
    try { base = blob ? (JSON.parse(ctx.services.secrets.decrypt(blob, c.id)) as Record<string, unknown>) : {}; } catch { base = {}; }
    return { c, base, p: base.pending as { state?: string; verifier?: string; at?: string } | undefined };
  });
  const p = pending.p;
  const same = !!p?.state && p.state.length === input.state.length && timingSafeEqual(Buffer.from(p.state), Buffer.from(input.state));
  if (!p || !same || !p.verifier || !p.at || ctx.services.now().getTime() - new Date(p.at).getTime() > ETSY_STATE_TTL_MS) throw new AppError("validation", "Liaison Etsy expirée ou invalide : recommencez depuis Selio.", 400);
  const tokens = await etsy.exchangeCode({ code: input.code, codeVerifier: p.verifier, now: ctx.services.now() });
  if (!tokens.ok) throw new AppError("connector_unavailable", `Etsy a refusé la liaison (${tokens.code}).`, 502);
  const me = await etsy.me(tokens.data);
  const shopId = me.ok ? me.data.shopId : null;
  return withOrg(ctx, async (tx) => {
    const { pending: _drop, ...rest } = pending.base;
    const c = await repos.connections.update(tx, connectionId, {
      secretCiphertext: ctx.services.secrets.encrypt(JSON.stringify({ ...rest, ...tokens.data }), connectionId),
      config: { ...pending.c.config, ...(shopId ? { shopId } : {}) },
      status: shopId ? "connected" : "degraded", lastError: shopId ? null : "Boutique Etsy introuvable sur ce compte.", lastTestAt: nowIso(ctx),
    });
    await repos.audit.add(tx, { actorUserId: actorOf(ctx), action: "connection.etsy_linked", targetType: "marketplace_connection", targetId: connectionId, meta: { shop: Boolean(shopId) }, ip: ctx.ip });
    return c;
  });
}
