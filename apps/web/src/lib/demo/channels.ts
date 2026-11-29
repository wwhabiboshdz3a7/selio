import {
  channelOfProvider, itemListingCreate, itemListingUpdate, markSoldOnInput, needsSellerAction,
  type ConnectionListingCount, type InventoryItem, type ItemChannelsMap, type ItemListing, type MarketplaceConnection, type SaleSource, type SalesChannel, type StockSyncEvent, type StockSyncOverview,
} from "@selio/contracts";
import { canReactivateListing, newId, planRemoval, planSaleSync, type RemovalEnv } from "@selio/domain";
import type { DemoState } from "@selio/demo-data";
import { DataError } from "../data/types";

/**
 * Multi-canal en démonstration (D67) : mêmes règles que le serveur (`planSaleSync`, `planRemoval` de
 * @selio/domain). Aucun appel à une plateforme : sans Selio Cloud actif ni API Etsy en démonstration, chaque
 * retrait est une tâche manuelle (le simulateur, lui, est marqué « simulé »).
 */
export type DemoChannelsHolder = DemoState & { listings?: ItemListing[]; stockEvents?: StockSyncEvent[] };

export const demoListings = (s: DemoChannelsHolder): ItemListing[] => (s.listings ??= []);
const events = (s: DemoChannelsHolder): StockSyncEvent[] => (s.stockEvents ??= []);

function env(connections: MarketplaceConnection[]): RemovalEnv {
  return {
    heavyActionsEnabled: false,
    cloudAccountFor: () => null,
    etsyReady: () => false,
    isSimulated: (id) => connections.find((c) => c.id === id)?.provider === "demo",
  };
}

function applyRemoval(s: DemoChannelsHolder, l: ItemListing, now: string, eventId: string | null): void {
  const d = planRemoval({ ...l, status: "pending_removal" }, env(s.connections));
  Object.assign(l, {
    status: d.state === "done" ? "removed" : "pending_removal", removalMode: d.mode, removalState: d.state, removalReason: d.reason, removalRequestedAt: now,
    removedAt: d.state === "done" ? now : null, syncEventId: eventId, updatedAt: now,
  });
}

/** Synchronise le stock après la vente (appelé quand un article passe « vendu »). Idempotent. */
export function demoSyncAfterSale(s: DemoChannelsHolder, item: InventoryItem, hint: { source: SaleSource; listingId?: string | null; connectionId?: string | null; channel?: SalesChannel | null }, now: string): StockSyncEvent | null {
  const dedupeKey = `sale:${item.id}:${item.soldAt ?? now}`;
  if (events(s).some((e) => e.dedupeKey === dedupeKey)) return null;
  const mine = demoListings(s).filter((l) => l.itemId === item.id);
  const plan = planSaleSync(mine, hint);
  const event: StockSyncEvent = { id: newId(), orgId: s.org.id, itemId: item.id, source: hint.source, soldChannel: plan.soldChannel, soldListingId: plan.soldListingId, removals: { cloud: 0, api: 0, manual: 0 }, dedupeKey, createdAt: now };
  const sold = mine.find((l) => l.id === plan.soldListingId);
  if (sold && sold.status === "active") Object.assign(sold, { status: "sold", soldAt: now, syncEventId: event.id, updatedAt: now });
  for (const id of plan.toRemove) {
    const l = mine.find((x) => x.id === id)!;
    applyRemoval(s, l, now, event.id);
    if (l.removalState !== "done" && l.removalMode) event.removals[l.removalMode]++;
  }
  events(s).unshift(event);
  if (events(s).length > 200) events(s).length = 200;
  return event;
}

export function demoAddListing(s: DemoChannelsHolder, item: InventoryItem, raw: unknown, now: string): ItemListing {
  const parsed = itemListingCreate.safeParse(raw);
  if (!parsed.success) throw new DataError("validation", "Annonce invalide (lien en https, compte ou plateforme).", 400, parsed.error.flatten());
  const input = parsed.data;
  const connection = input.connectionId ? s.connections.find((c) => c.id === input.connectionId) : null;
  if (input.connectionId && !connection) throw new DataError("not_found", "Compte introuvable", 404);
  const channel = connection ? channelOfProvider(connection.provider) : input.channel!;
  if (demoListings(s).some((l) => l.itemId === item.id && (connection ? l.connectionId === connection.id : l.connectionId === null && l.channel === channel))) throw new DataError("conflict", "Cette annonce est déjà liée à l'article.", 409);
  const l: ItemListing = {
    id: newId(), orgId: s.org.id, itemId: item.id, connectionId: connection?.id ?? null, channel, externalRef: input.externalRef ?? null, url: input.url ?? null, status: "active",
    removalMode: null, removalState: null, removalReason: null, removalJobId: null, syncEventId: null, removalRequestedAt: null, removedAt: null, soldAt: null, createdAt: now, updatedAt: now,
  };
  demoListings(s).push(l);
  if (item.status === "sold") applyRemoval(s, l, now, null);
  return l;
}

export function demoUpdateListing(s: DemoChannelsHolder, id: string, raw: unknown, itemStatus: (itemId: string) => string, now: string): ItemListing {
  const parsed = itemListingUpdate.safeParse(raw);
  if (!parsed.success) throw new DataError("validation", "Modification de l'annonce invalide.", 400, parsed.error.flatten());
  const l = demoListings(s).find((x) => x.id === id);
  if (!l) throw new DataError("not_found", "Annonce introuvable", 404);
  const input = parsed.data;
  if (input.externalRef !== undefined) l.externalRef = input.externalRef;
  if (input.url !== undefined) l.url = input.url;
  if (input.status === "removed" && l.status !== "removed") Object.assign(l, { status: "removed", removedAt: now, ...(l.status === "pending_removal" ? { removalState: "done" } : {}) });
  if (input.status === "active" && l.status !== "active") {
    if (!canReactivateListing(itemStatus(l.itemId))) throw new DataError("conflict", "Article vendu : son annonce ne peut pas être remise en ligne.", 409);
    if (l.status === "sold" || l.status === "pending_removal") throw new DataError("conflict", "Cette annonce attend d'être retirée : confirmez d'abord le retrait.", 409);
    Object.assign(l, { status: "active", removedAt: null, removalMode: null, removalState: null, removalReason: null, removalJobId: null, removalRequestedAt: null, syncEventId: null });
  }
  l.updatedAt = now;
  return l;
}

export function demoDeleteListing(s: DemoChannelsHolder, id: string): void {
  const l = demoListings(s).find((x) => x.id === id);
  if (!l) throw new DataError("not_found", "Annonce introuvable", 404);
  if (l.status === "pending_removal") throw new DataError("conflict", "Cette annonce doit encore être retirée de la plateforme : confirmez d'abord le retrait.", 409);
  s.listings = demoListings(s).filter((x) => x.id !== id);
}

export function parseSoldOn(raw: unknown) {
  const parsed = markSoldOnInput.safeParse(raw);
  if (!parsed.success) throw new DataError("validation", "Vente invalide : indiquez où l'article a été vendu.", 400, parsed.error.flatten());
  return parsed.data;
}

export function demoItemChannels(s: DemoChannelsHolder, ids: string[]): ItemChannelsMap {
  const out: ItemChannelsMap = {};
  const wanted = new Set(ids);
  for (const l of demoListings(s)) if (wanted.has(l.itemId)) (out[l.itemId] ??= []).push({ channel: l.channel, status: l.status });
  return out;
}

export function demoListingCounts(s: DemoChannelsHolder): ConnectionListingCount[] {
  const map = new Map<string, ConnectionListingCount>();
  for (const l of demoListings(s)) {
    if (!l.connectionId) continue;
    const c = map.get(l.connectionId) ?? { connectionId: l.connectionId, active: 0, pendingRemoval: 0, total: 0 };
    c.total++;
    if (l.status === "active") c.active++;
    if (l.status === "pending_removal") c.pendingRemoval++;
    map.set(l.connectionId, c);
  }
  return [...map.values()];
}

export function demoStockSync(s: DemoChannelsHolder): StockSyncOverview {
  const title = (id: string) => s.items.find((i) => i.id === id)?.title ?? "Article supprimé";
  const label = (id: string | null) => (id ? s.connections.find((c) => c.id === id)?.label ?? null : null);
  const pending = demoListings(s).filter((l) => l.status === "pending_removal").map((l) => ({ ...l, itemTitle: title(l.itemId), connectionLabel: label(l.connectionId) }));
  return {
    pending,
    manualCount: pending.filter(needsSellerAction).length,
    recent: events(s).slice(0, 15).map((e) => ({ ...e, itemTitle: title(e.itemId) })),
    heavyActionsEnabled: false,
    etsyApiConfigured: false,
  };
}
