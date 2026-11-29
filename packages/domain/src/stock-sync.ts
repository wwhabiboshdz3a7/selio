import { CHANNEL_REMOVAL_MODE, isVintedHost, type ItemListing, type RemovalMode, type RemovalReason, type RemovalState, type SalesChannel } from "@selio/contracts";

/**
 * Synchronisation du stock multi-canal (D67) — moteur de décision PUR (aucune base, aucun réseau).
 *
 * Principe « Abritel » : un article vendu sur une plateforme est retiré des autres. Règles tenues ici :
 * - seules les annonces « en ligne » (active) passent « à retirer » ; une annonce déjà retirée, vendue ou à
 *   retirer n'est jamais touchée (rejouer la même vente ne change rien : idempotence) ;
 * - aucune décision ne remet jamais une annonce « en ligne » (jamais de remise en vente automatique) ;
 * - le mode de retrait dépend du canal et de ce qui est réellement configuré : Selio Cloud pour Vinted (action
 *   lourde, qui ATTEND si elle est fermée), API officielle pour Etsy (si reliée), tâche manuelle sinon.
 */

export type SyncListing = Pick<ItemListing, "id" | "channel" | "connectionId" | "status" | "url" | "externalRef" | "removalState" | "removalMode">;

export interface SaleSignal {
  /** Annonce précise où la vente a eu lieu (prioritaire). */
  listingId?: string | null;
  /** Compte où la vente a eu lieu (commande synchronisée, capture de l'extension). */
  connectionId?: string | null;
  /** Plateforme (« Vendu sur Leboncoin » sans annonce liée). */
  channel?: SalesChannel | null;
}

export interface SaleSyncPlan {
  /** Annonce marquée vendue (null : vente hors annonce liée, par exemple « Vendu » sans précision). */
  soldListingId: string | null;
  /** Canal de la vente, s'il est connu. */
  soldChannel: SalesChannel | null;
  /** Annonces en ligne à passer « à retirer ». */
  toRemove: string[];
  /**
   * Vente en double : l'annonce désignée était déjà « à retirer » ou « retirée » (l'article était déjà vendu
   * ailleurs). Rien n'est remis en ligne ; le vendeur est prévenu (deux acheteurs pour un article).
   */
  doubleSale: boolean;
}

/** Désigne l'annonce vendue et celles à retirer. Ne remet jamais rien « en ligne ». */
export function planSaleSync(listings: readonly SyncListing[], sale: SaleSignal): SaleSyncPlan {
  const byId = sale.listingId ? listings.find((l) => l.id === sale.listingId) ?? null : null;
  const live = (l: SyncListing) => l.status === "active";
  const sold =
    byId ??
    (sale.connectionId ? listings.find((l) => l.connectionId === sale.connectionId && live(l)) ?? listings.find((l) => l.connectionId === sale.connectionId && l.status === "sold") ?? null : null) ??
    (sale.channel ? listings.find((l) => l.channel === sale.channel && live(l)) ?? listings.find((l) => l.channel === sale.channel && l.status === "sold") ?? null : null);
  const soldChannel = sold?.channel ?? sale.channel ?? null;
  const doubleSale = sold !== null && (sold.status === "pending_removal" || sold.status === "removed");
  const toRemove = listings.filter((l) => l.id !== sold?.id && live(l)).map((l) => l.id);
  return { soldListingId: sold && sold.status !== "removed" ? sold.id : null, soldChannel, toRemove, doubleSale };
}

/** Compte Selio Cloud du compte Vinted (null : le Cloud n'est pas activé sur ce compte). */
export interface CloudAccountView {
  status: "active" | "paused" | "needs_login" | "stopped";
  /** Le client autorise les actions lourdes sur ce compte (réglage du compte Cloud). */
  allowsHeavy: boolean;
}

export interface RemovalEnv {
  /** CLOUD_HEAVY_ACTIONS côté serveur. */
  heavyActionsEnabled: boolean;
  cloudAccountFor: (connectionId: string) => CloudAccountView | null;
  /** Clé de l'application Etsy côté serveur ET jetons OAuth + boutique sur ce compte. */
  etsyReady: (connectionId: string) => boolean;
  /** Compte du simulateur de démonstration : aucun retrait réel. */
  isSimulated: (connectionId: string) => boolean;
}

export interface RemovalPlan {
  mode: RemovalMode;
  state: RemovalState;
  reason: RemovalReason | null;
  /** Ce que le système doit faire maintenant. */
  action: "none" | "enqueue_cloud" | "call_api";
}

/** Adresse d'une annonce Vinted utilisable par le Cloud : https, domaine Vinted officiel, page /items/<n>. */
export function vintedItemUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" || u.username || u.password || !isVintedHost(u.hostname)) return null;
  if (!/^\/items\/\d{1,20}(-[^/]*)?\/?$/.test(u.pathname)) return null;
  return `${u.origin}${u.pathname}`;
}

/** Numéro d'annonce Etsy (référence externe, ou lu dans l'adresse etsy.com/listing/<n>). */
export function etsyListingId(listing: Pick<SyncListing, "externalRef" | "url">): string | null {
  if (listing.externalRef && /^\d{1,20}$/.test(listing.externalRef)) return listing.externalRef;
  const m = listing.url?.match(/^https:\/\/(?:www\.)?etsy\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?listing\/(\d{1,20})(?:[/?#]|$)/i);
  return m?.[1] ?? null;
}

/**
 * Comment retirer une annonce « à retirer », selon le canal et l'état réel des accès. Rejouée par le worker
 * tant que l'annonce attend (« waiting ») : dès que la condition est levée, la tâche part.
 */
export function planRemoval(listing: SyncListing, env: RemovalEnv): RemovalPlan {
  const mode = CHANNEL_REMOVAL_MODE[listing.channel];
  const manual = (reason: RemovalReason): RemovalPlan => ({ mode: "manual", state: "manual", reason, action: "none" });
  if (listing.connectionId && env.isSimulated(listing.connectionId)) return { mode, state: "done", reason: "simulated", action: "none" };
  if (mode === "cloud") {
    if (!listing.connectionId) return manual("no_cloud_account");
    if (!vintedItemUrl(listing.url)) return manual("no_url");
    const account = env.cloudAccountFor(listing.connectionId);
    if (!account || account.status === "stopped") return manual("no_cloud_account");
    const wait = (reason: RemovalReason): RemovalPlan => ({ mode: "cloud", state: "waiting", reason, action: "none" });
    if (account.status !== "active") return wait("cloud_not_active");
    if (!env.heavyActionsEnabled) return wait("heavy_disabled");
    if (!account.allowsHeavy) return wait("level_not_allowed");
    return { mode: "cloud", state: "queued", reason: null, action: "enqueue_cloud" };
  }
  if (mode === "api") {
    if (!listing.connectionId || !env.etsyReady(listing.connectionId)) return manual("etsy_not_configured");
    if (!etsyListingId(listing)) return manual("etsy_no_listing_id");
    return { mode: "api", state: "queued", reason: null, action: "call_api" };
  }
  return manual("manual_channel");
}

/** Annonces que le worker doit réexaminer : à retirer, en attente d'une condition (jamais une tâche déjà en file Cloud). */
export function needsDispatch(l: Pick<SyncListing, "status" | "removalState" | "removalMode">): boolean {
  if (l.status !== "pending_removal") return false;
  return l.removalState === "waiting" || (l.removalState === "queued" && l.removalMode === "api");
}

/**
 * Le vendeur peut-il remettre une annonce « en ligne » ? Seulement à la main, et jamais si l'article est vendu :
 * Selio ne remet rien en vente de lui-même.
 */
export function canReactivateListing(itemStatus: string): boolean {
  return itemStatus !== "sold" && itemStatus !== "archived";
}
