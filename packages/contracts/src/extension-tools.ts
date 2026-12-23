import { z } from "zod";
import { id, isoDate, vintedUrl } from "./common";
import { itemCondition } from "./inventory";
import { displayHandle } from "./connections";
import { EXTENSION_AUTO_HOSTS } from "./extension-auto";

/**
 * Extension 0.3.0 : association automatique depuis le site Selio, compte Vinted relié en un clic, et outils
 * sur les pages Vinted (messages aux favoris, bordereaux, transfert d'article, dressing intelligent).
 *
 * Règles communes :
 * - le jeton n'est créé que par une session connectée sur le site Selio (cookie), puis remis à l'extension par
 *   la page du site ; il n'est jamais affiché ni gardé dans le stockage du site ;
 * - ce que l'extension lit sur Vinted (pseudo, numéro de membre, annonces) vient de la page déjà affichée :
 *   aucune requête vers Vinted, aucun cookie ;
 * - tout envoi sur Vinted passe par la file décidée par le serveur (automatisation complète) ou par un clic.
 */

/** Libellé des jetons créés par l'association automatique (reconnus pour le ménage des jetons jamais utilisés). */
export const AUTO_PAIR_TOKEN_LABEL = "Extension (association automatique)";
/** Un jeton d'association automatique jamais utilisé depuis plus de N minutes est révoqué au prochain jeton. */
export const AUTO_PAIR_STALE_MINUTES = 2;

/** Réponse de `POST /api/extension-tokens/auto` : le secret, remis à l'extension puis oublié par la page. */
export interface ExtensionPairingToken {
  secret: string;
  tokenId: string;
  expiresAt: string;
}

/** Numéro de membre Vinted (chiffres seulement). */
export const vintedMemberId = z.string().regex(/^\d{1,20}$/, "Numéro de membre Vinted invalide");
export const vintedExtensionHost = z.enum(EXTENSION_AUTO_HOSTS);

/** Compte Vinted connecté dans le navigateur, lu sur la page par l'extension. */
export const extensionVintedLinkInput = z
  .object({
    memberId: vintedMemberId.nullable(),
    handle: displayHandle.pipe(z.string().min(1).max(60)),
    host: vintedExtensionHost,
  })
  .strict();
export type ExtensionVintedLinkInput = z.infer<typeof extensionVintedLinkInput>;

/** Compte Vinted de l'organisation, tel que l'extension le voit (rien de plus). */
export interface ExtensionVintedAccount {
  connectionId: string;
  label: string;
  handle: string | null;
  memberId: string | null;
  host: string | null;
  usage: "sale" | "purchase" | "personal";
  status: string;
}

export interface ExtensionVintedLinkResult {
  outcome: "created" | "already" | "relinked";
  account: ExtensionVintedAccount;
}

/** « Relancer » un membre qui a mis un article en favori (bot « Messages aux favoris »). */
export const extensionFavoritesRelanceInput = z
  .object({
    connectionId: id,
    buyerHandle: displayHandle.pipe(z.string().min(1).max(60)),
    buyerMemberId: vintedMemberId.nullable(),
    itemExternalRef: z.string().regex(/^\d{1,20}$/).nullable(),
    itemTitle: z.string().trim().max(200).nullable(),
    /** L'extension sait ouvrir une conversation (3.4.0) : le membre peut être contacté même sans conversation existante. */
    canOpen: z.boolean().optional(),
  }).strict();
export type ExtensionFavoritesRelanceInput = z.infer<typeof extensionFavoritesRelanceInput>;

/**
 * Résultat d'une relance :
 * - `queued` : envoi mis dans la file de l'automatisation complète (le serveur décide du moment) ;
 * - `no_conversation` : aucune conversation Vinted connue avec ce membre ; le texte est rendu pour être collé à la main ;
 * - `already_sent` : ce membre a déjà été relancé pour cet article (réglage « une seule fois par membre ») ;
 * - `auto_off` : l'automatisation complète n'est pas activée pour ce compte (texte rendu pour un envoi à la main).
 */
export interface ExtensionFavoritesRelanceResult {
  status: "queued" | "no_conversation" | "already_sent" | "auto_off";
  message: string;
  text: string | null;
  scheduledFor: string | null;
}

/** Article capturé pour être transféré vers un autre compte Vinted. */
export const extensionTransferInput = z
  .object({
    sourceConnectionId: id.nullable(),
    sourceMemberId: vintedMemberId.nullable(),
    /** Compte Vinted de destination choisi au clic sur « Transposer » (null : n'importe quel autre compte). */
    targetConnectionId: id.nullable().default(null),
    externalRef: z.string().regex(/^\d{1,20}$/).nullable(),
    url: vintedUrl,
    title: z.string().trim().min(1).max(200),
    description: z.string().max(2000).default(""),
    priceCents: z.number().int().min(0).max(10_000_000).nullable(),
    brand: z.string().trim().max(80).nullable(),
    size: z.string().trim().max(40).nullable(),
    condition: itemCondition.nullable(),
    photoUrls: z.array(z.string().url().max(500).refine((u) => u.startsWith("https://"), "https seulement")).max(20),
  })
  .strict();
export type ExtensionTransferInput = z.infer<typeof extensionTransferInput>;

export const EXTENSION_TRANSFER_STATUSES = ["pending", "done", "cancelled"] as const;
export const extensionTransfer = z.object({
  id,
  orgId: id,
  createdBy: z.string().nullable().default(null),
  sourceConnectionId: z.string().nullable().default(null),
  sourceMemberId: z.string().nullable().default(null),
  targetMemberId: z.string().nullable().default(null),
  targetConnectionId: z.string().nullable().default(null),
  externalRef: z.string().nullable().default(null),
  url: z.string(),
  title: z.string(),
  description: z.string().default(""),
  priceCents: z.number().int().nullable().default(null),
  brand: z.string().nullable().default(null),
  size: z.string().nullable().default(null),
  condition: itemCondition.nullable().default(null),
  photoUrls: z.array(z.string()).default([]),
  status: z.enum(EXTENSION_TRANSFER_STATUSES).default("pending"),
  doneAt: isoDate.nullable().default(null),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type ExtensionTransfer = z.infer<typeof extensionTransfer>;

export const extensionTransferCloseInput = z
  .object({ outcome: z.enum(["done", "cancelled"]), targetMemberId: vintedMemberId.nullable().default(null) })
  .strict();

/** Dressing intelligent sur la page Vinted : références des annonces affichées (60 au plus). */
export const extensionDressingInput = z.object({ externalRefs: z.array(z.string().regex(/^\d{1,20}$/)).min(1).max(60) }).strict();

/** Ce que Selio sait d'une annonce affichée sur Vinted (null : inconnue de Selio). */
export interface ExtensionDressingEntry {
  externalRef: string;
  itemId: string;
  title: string;
  /** Marge projetée au prix affiché ; null pour un rôle sans finances ou sans prix. */
  marginCents: number | null;
  /** Jours depuis l'entrée en stock (création de l'article dans Selio). */
  daysInStock: number;
  /** Jours en ligne (null : jamais en ligne). */
  daysOnline: number | null;
  score: number | null;
  /** Action conseillée, en clair (« Republier », « Baisser le prix »…). */
  suggestedAction: string | null;
}
