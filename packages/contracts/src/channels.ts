import { z } from "zod";
import { id, isoDate, type Provider } from "./common";

/**
 * Multi-canal (D67) : un article du stock peut être en vente sur plusieurs plateformes à la fois. Quand il est
 * vendu sur l'une, ses autres annonces passent « à retirer » — comme une location réservée sur Abritel dont les
 * dates se bloquent sur le site perso. Ce fichier décrit les canaux, les annonces liées et l'état du retrait.
 * Rien n'est jamais remis en vente automatiquement.
 */

/** Canaux de vente reconnus (plateformes). Le simulateur de démonstration est rangé sous Vinted. */
export const SALES_CHANNELS = ["vinted", "leboncoin", "etsy", "vestiaire", "ebay"] as const;
export const salesChannel = z.enum(SALES_CHANNELS);
export type SalesChannel = z.infer<typeof salesChannel>;

export const SALES_CHANNEL_LABELS: Record<SalesChannel, string> = {
  vinted: "Vinted",
  leboncoin: "Leboncoin",
  etsy: "Etsy",
  vestiaire: "Vestiaire Collective",
  ebay: "eBay",
};

/**
 * Comment Selio retire l'annonce d'un canal quand l'article est vendu ailleurs :
 * - « cloud » : action lourde « masquer l'annonce » exécutée par Selio Cloud (CLOUD_HEAVY_ACTIONS et accord du
 *   compte requis ; sinon la demande attend, avec sa raison) ;
 * - « api » : API officielle (Etsy Open API v3), seulement si l'application et le compte Etsy sont configurés ;
 * - « manual » : aucune API ni automatisation autorisée → tâche « À retirer manuellement » avec le lien.
 */
export const REMOVAL_MODES = ["cloud", "api", "manual"] as const;
export type RemovalMode = (typeof REMOVAL_MODES)[number];

export const CHANNEL_REMOVAL_MODE: Record<SalesChannel, RemovalMode> = {
  vinted: "cloud",
  etsy: "api",
  leboncoin: "manual",
  vestiaire: "manual",
  ebay: "manual",
};

/** Résumé honnête de ce que Selio fait sur chaque canal (écran Comptes, aide, docs). */
export const SALES_CHANNEL_SYNC_NOTES: Record<SalesChannel, string> = {
  vinted: "Retrait par Selio Cloud (action lourde « masquer l'annonce », non vérifiée en réel, fermée tant que les actions lourdes ne sont pas ouvertes) ; sinon tâche manuelle.",
  etsy: "Retrait par l'API officielle Etsy quand l'application Etsy et votre boutique sont reliées ; sinon tâche manuelle.",
  leboncoin: "Aucune API publique pour les particuliers : tâche « À retirer manuellement » avec le lien.",
  vestiaire: "Aucune API publique pour les particuliers : tâche « À retirer manuellement » avec le lien.",
  ebay: "Canal manuel dans Selio (l'API eBay n'est pas branchée) : tâche « À retirer manuellement » avec le lien.",
};

/** Fournisseurs dont les comptes ne sont que des étiquettes (aucun appel, aucune session, hors quota de comptes). */
export const MANUAL_PROVIDERS = ["leboncoin", "vestiaire", "ebay"] as const satisfies readonly Provider[];

/** Canal d'un fournisseur de connexion. */
export function channelOfProvider(provider: Provider): SalesChannel {
  switch (provider) {
    case "vinted":
    case "vinted_pro":
    case "demo":
      return "vinted";
    case "etsy":
      return "etsy";
    case "leboncoin":
      return "leboncoin";
    case "vestiaire":
      return "vestiaire";
    case "ebay":
      return "ebay";
  }
}

export const isManualProvider = (p: Provider): boolean => (MANUAL_PROVIDERS as readonly Provider[]).includes(p);

/** État d'une annonce liée : en ligne, vendue sur ce canal, retirée, ou à retirer (vendue ailleurs). */
export const LISTING_STATUSES = ["active", "sold", "removed", "pending_removal"] as const;
export const listingStatus = z.enum(LISTING_STATUSES);
export type ListingStatus = z.infer<typeof listingStatus>;

export const LISTING_STATUS_LABELS: Record<ListingStatus, string> = {
  active: "En ligne",
  sold: "Vendue ici",
  removed: "Retirée",
  pending_removal: "À retirer",
};

/**
 * Avancement du retrait d'une annonce « à retirer » :
 * - waiting : en attente d'une condition (actions lourdes fermées, Cloud inactif, Etsy non relié…), raison donnée ;
 * - queued : tâche Cloud créée, en file ;
 * - manual : à faire par le vendeur (lien fourni) ;
 * - failed : la tentative automatique a échoué (résultat donné) → à vérifier puis à faire à la main ;
 * - done : retrait fait (par Selio, ou confirmé par le vendeur).
 */
export const REMOVAL_STATES = ["waiting", "queued", "manual", "failed", "done"] as const;
export type RemovalState = (typeof REMOVAL_STATES)[number];

export const REMOVAL_STATE_LABELS: Record<RemovalState, string> = {
  waiting: "En attente",
  queued: "En file (Selio Cloud)",
  manual: "À retirer manuellement",
  failed: "Échec : à retirer à la main",
  done: "Retrait fait",
};

/** Raisons d'attente ou d'échec, lisibles (jamais un détail technique ni un secret). */
export const REMOVAL_REASONS = [
  "heavy_disabled", "level_not_allowed", "no_cloud_account", "cloud_not_active", "no_url", "etsy_not_configured", "etsy_no_listing_id",
  "api_error", "cloud_failed", "manual_channel", "simulated",
] as const;
export type RemovalReason = (typeof REMOVAL_REASONS)[number];

export const REMOVAL_REASON_LABELS: Record<RemovalReason, string> = {
  heavy_disabled: "Les actions lourdes de Selio Cloud (masquer une annonce) ne sont pas encore ouvertes : la demande attend. Retirez l'annonce vous-même en attendant.",
  level_not_allowed: "Ce compte Cloud n'autorise que les actions légères : autorisez les actions lourdes dans Selio Cloud, ou retirez l'annonce vous-même.",
  no_cloud_account: "Selio Cloud n'est pas activé sur ce compte Vinted : retirez l'annonce vous-même sur Vinted.",
  cloud_not_active: "Le compte Selio Cloud est en pause ou doit être reconnecté : la demande attend sa reprise.",
  no_url: "Lien de l'annonce inconnu : retirez-la vous-même sur la plateforme.",
  etsy_not_configured: "Votre boutique Etsy n'est pas reliée par l'API officielle : retirez l'annonce vous-même sur Etsy.",
  etsy_no_listing_id: "Numéro d'annonce Etsy inconnu : retirez l'annonce vous-même sur Etsy.",
  api_error: "L'API de la plateforme a refusé ou n'a pas répondu : vérifiez puis retirez l'annonce vous-même.",
  cloud_failed: "Selio Cloud n'a pas pu masquer l'annonce (résultat incertain) : vérifiez sur Vinted.",
  manual_channel: "Pas d'API publique sur cette plateforme : retirez l'annonce vous-même.",
  simulated: "Simulateur de démonstration : aucun retrait réel.",
};

/** Source qui a signalé la vente. */
export const SALE_SOURCES = ["order", "extension", "manual", "item_status"] as const;
export type SaleSource = (typeof SALE_SOURCES)[number];

const listingUrl = z.string().trim().url().max(500).refine((u) => /^https:\/\//i.test(u), "Lien en https seulement");

export const itemListing = z.object({
  id,
  orgId: id,
  itemId: id,
  connectionId: id.nullable().default(null),
  channel: salesChannel,
  externalRef: z.string().max(120).nullable().default(null),
  url: z.string().max(500).nullable().default(null),
  status: listingStatus.default("active"),
  removalMode: z.enum(REMOVAL_MODES).nullable().default(null),
  removalState: z.enum(REMOVAL_STATES).nullable().default(null),
  removalReason: z.enum(REMOVAL_REASONS).nullable().default(null),
  removalJobId: id.nullable().default(null),
  /** Vente qui a déclenché le retrait (événement de synchronisation du stock). */
  syncEventId: id.nullable().default(null),
  removalRequestedAt: isoDate.nullable().default(null),
  removedAt: isoDate.nullable().default(null),
  soldAt: isoDate.nullable().default(null),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type ItemListing = z.infer<typeof itemListing>;

/** Annonce liée, enrichie pour l'affichage (titre de l'article, nom du compte). */
export interface ItemListingView extends ItemListing {
  itemTitle: string;
  connectionLabel: string | null;
}

/** Lier une annonce existante d'une plateforme à un article (jamais une publication automatique). */
export const itemListingCreate = z
  .object({
    connectionId: id.nullable().optional(),
    channel: salesChannel.optional(),
    externalRef: z.string().trim().min(1).max(120).nullable().optional(),
    url: listingUrl.nullable().optional(),
  })
  .strict()
  .refine((v) => v.connectionId || v.channel, "Choisissez un compte ou une plateforme");
export type ItemListingCreate = z.input<typeof itemListingCreate>;

/**
 * Décision du vendeur sur une annonce : « removed » = je l'ai retirée (ou confirmer un retrait manuel),
 * « active » = elle est de nouveau en ligne (seulement si l'article n'est pas vendu : jamais automatique).
 */
export const itemListingUpdate = z
  .object({
    status: z.enum(["active", "removed"]).optional(),
    externalRef: z.string().trim().min(1).max(120).nullable().optional(),
    url: listingUrl.nullable().optional(),
  })
  .strict()
  .refine((v) => v.status !== undefined || v.externalRef !== undefined || v.url !== undefined, "Aucune modification");
export type ItemListingUpdate = z.input<typeof itemListingUpdate>;

/** « Vendu sur … » : l'annonce (ou le compte, ou la plateforme) où la vente a eu lieu. */
export const markSoldOnInput = z
  .object({
    listingId: id.optional(),
    connectionId: id.optional(),
    channel: salesChannel.optional(),
  })
  .strict()
  .refine((v) => v.listingId || v.connectionId || v.channel, "Indiquez où l'article a été vendu");
export type MarkSoldOnInput = z.input<typeof markSoldOnInput>;

/** Entrée du journal « Synchronisation du stock ». */
export const stockSyncEvent = z.object({
  id,
  orgId: id,
  itemId: id,
  source: z.enum(SALE_SOURCES),
  soldChannel: salesChannel.nullable().default(null),
  soldListingId: id.nullable().default(null),
  /** Nombre d'annonces passées « à retirer » par cette vente, par mode. */
  removals: z.object({ cloud: z.number().int().min(0), api: z.number().int().min(0), manual: z.number().int().min(0) }).default({ cloud: 0, api: 0, manual: 0 }),
  dedupeKey: z.string().min(1).max(200),
  createdAt: isoDate,
});
export type StockSyncEvent = z.infer<typeof stockSyncEvent>;

/** Tableau de bord de la synchronisation : tâches à faire et dernières synchronisations. */
export interface StockSyncOverview {
  /** Annonces « à retirer » (toutes : en attente, en file, manuelles, en échec). */
  pending: ItemListingView[];
  /** Nombre d'annonces que le vendeur doit retirer lui-même (manuel, en attente ou en échec). */
  manualCount: number;
  recent: (StockSyncEvent & { itemTitle: string })[];
  /** Les actions lourdes de Selio Cloud sont-elles ouvertes sur le serveur ? */
  heavyActionsEnabled: boolean;
  /** API Etsy configurée côté serveur (clé de l'application) : sans elle, aucun appel à Etsy. */
  etsyApiConfigured: boolean;
}

/** Annonces liées par article (liste du stock : « En vente sur : Vinted, Etsy »). */
export type ItemChannelsMap = Record<string, { channel: SalesChannel; status: ListingStatus }[]>;

/** Nombre d'annonces liées par compte (écran Comptes). */
export interface ConnectionListingCount {
  connectionId: string;
  active: number;
  pendingRemoval: number;
  total: number;
}

/** Une annonce demande-t-elle une action du vendeur ? */
export function needsSellerAction(l: Pick<ItemListing, "status" | "removalState">): boolean {
  return l.status === "pending_removal" && (l.removalState === "manual" || l.removalState === "waiting" || l.removalState === "failed");
}
