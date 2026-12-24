import { z } from "zod";
import { VINTED_CONVERSATION_REF, extensionExpectedMember, extensionSendOffer } from "@selio/contracts";
import { comparablesRequest } from "./comparables";

/**
 * Contrat de messages entre content script, popup/options et service worker.
 * Tout message est validé par schéma côté récepteur ; l'expéditeur est vérifié
 * (chrome.runtime.id, onglet d'un hôte pris en charge). Aucun secret ne transite
 * vers la page : seuls le service worker et les pages de l'extension voient le jeton.
 */
export const SUPPORTED_HOSTS = ["www.vinted.fr", "www.vinted.be", "www.vinted.com"];

export const capturedItem = z.object({
  externalRef: z.string().max(120).nullable(),
  url: z.string().url().max(500),
  title: z.string().min(1).max(200),
  brand: z.string().max(80).nullable(),
  size: z.string().max(40).nullable(),
  condition: z.enum(["new_with_tags", "new_without_tags", "very_good", "good", "satisfactory"]).nullable(),
  priceCents: z.number().int().min(0).nullable(),
  description: z.string().max(2000),
  photoUrls: z.array(z.string().url().max(500)).max(12),
  sellerHandle: z.string().max(80).nullable(),
});
export type CapturedItem = z.infer<typeof capturedItem>;

export const capturedConversation = z.object({
  externalRef: z.string().max(120).nullable(),
  url: z.string().url().max(500),
  buyerHandle: z.string().max(80).nullable(),
  itemTitle: z.string().max(200).nullable(),
  itemPriceCents: z.number().int().min(0).nullable(),
  messages: z.array(z.object({ direction: z.enum(["inbound", "outbound"]), body: z.string().max(2000), at: z.string().nullable() })).max(30),
  composerFound: z.boolean(),
});
export type CapturedConversation = z.infer<typeof capturedConversation>;

const memberId = z.string().regex(/^\d{1,20}$/);
const ref = z.string().regex(/^\d{1,20}$/);
const handle = z.string().min(1).max(60).regex(/^[^\s<>"'`/\\]+$/);
const conditionEnum = z.enum(["new_with_tags", "new_without_tags", "very_good", "good", "satisfactory"]);

/** Article capturé pour un transfert vers un autre compte (revalidé par l'API). */
export const transferItem = z.object({
  sourceConnectionId: z.string().min(1).max(64).nullable(),
  sourceMemberId: memberId.nullable(),
  targetConnectionId: z.string().min(1).max(64).nullable(),
  externalRef: ref.nullable(),
  url: z.string().url().max(500),
  title: z.string().min(1).max(200),
  description: z.string().max(2000),
  priceCents: z.number().int().min(0).max(10_000_000).nullable(),
  brand: z.string().max(80).nullable(),
  size: z.string().max(40).nullable(),
  condition: conditionEnum.nullable(),
  photoUrls: z.array(z.string().url().max(500)).max(20),
});
export type TransferItem = z.infer<typeof transferItem>;

/** Champs d'annonce lus sur sa propre page Vinted (« Enregistrer les modifications de l'annonce »). */
export const listingFields = z.object({
  externalRef: ref,
  url: z.string().url().max(500),
  title: z.string().min(1).max(200),
  description: z.string().max(2000),
  priceCents: z.number().int().min(0).max(10_000_000).nullable(),
  brand: z.string().max(80).nullable(),
  size: z.string().max(40).nullable(),
  condition: conditionEnum.nullable(),
  connectionId: z.string().min(1).max(64).nullable(),
});
export type ListingFields = z.infer<typeof listingFields>;

/** Lien de bordereau ouvrable : https, chez Vinted ou sur le stockage Amazon S3 qu'il utilise pour ses PDF. */
/** Liste des bordereaux à réunir, passée à la page « Bordereaux à imprimer » (stockage de session, effacé à la fermeture de Chrome). */
export const LABELS_KEY = "selio.labels";

/** Lien de bordereau : https seulement (lien donné par l'API de Vinted ; ses hébergeurs changent : S3, CloudFront, transporteurs). */
export function isLabelUrl(u: string): boolean {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Pages de Selio que l'extension peut ouvrir (liste fermée : jamais une adresse venue de la page). */
export const APP_PATHS = ["/app/dressing", "/app/gestion-stock", "/app/journal", "/app/automatisation/favoris", "/app/automatisation/negociation", "/app/automatisation/reponse", "/app/accounts"] as const;

export const toBackground = z.discriminatedUnion("type", [
  z.object({ type: z.literal("status") }),
  z.object({ type: z.literal("capture"), item: capturedItem, adapterVersion: z.string().max(40), purchasePriceCents: z.number().int().min(0).nullable() }),
  z.object({ type: z.literal("rules"), externalRef: z.string().max(120).nullable(), listedPriceCents: z.number().int().min(0).nullable(), offerCents: z.number().int().min(0).nullable() }),
  z.object({ type: z.literal("draft"), conversation: capturedConversation, itemExternalRef: z.string().max(120).nullable(), adapterVersion: z.string().max(40) }),
  /** Comparables Selio (Track) : les six champs de l'article seulement (schéma strict). */
  z.object({ type: z.literal("comparables"), item: comparablesRequest }),
  z.object({ type: z.literal("diagnostic"), report: z.object({ url: z.string().max(500), pageKind: z.string().max(20), adapterVersion: z.string().max(40), ok: z.boolean(), missing: z.array(z.string().max(40)), warnings: z.array(z.string().max(200)), at: z.string() }) }),
  z.object({ type: z.literal("pair"), apiBaseUrl: z.string().url().max(300).refine((u) => /^https?:\/\//i.test(u), "URL http(s) requise"), token: z.string().min(20).max(200) }),
  z.object({ type: z.literal("unpair") }),
  z.object({ type: z.literal("getDiagnostics") }),
  /** Automatisation complète (pages de l'extension seulement) : état, interrupteur, reprise après une pause. */
  z.object({ type: z.literal("autoState") }),
  z.object({ type: z.literal("autoSet"), connectionId: z.string().min(1).max(100), enabled: z.boolean() }),
  z.object({ type: z.literal("autoResume"), connectionId: z.string().min(1).max(100), acknowledge: z.boolean() }),
  /** Association automatique : seulement le script du site Selio (voir site-bridge.ts). */
  z.object({ type: z.literal("siteStatus") }),
  z.object({ type: z.literal("sitePair"), apiBaseUrl: z.string().url().max(300).refine((u) => /^https?:\/\//i.test(u), "URL http(s) requise"), token: z.string().min(20).max(200) }),
  z.object({ type: z.literal("siteActivate") }),
  /** Page d'options : autorisation accordée au clic, l'association en attente se termine. */
  z.object({ type: z.literal("completePendingPair") }),
  z.object({ type: z.literal("pendingPairInfo") }),
  /** Outils sur Vinted (script des pages Vinted). */
  z.object({ type: z.literal("vintedAccounts") }),
  /** Pastille du bouton Selio : dernière liste des comptes gardée en local (aucun appel réseau). */
  z.object({ type: z.literal("linkState") }),
  z.object({ type: z.literal("linkVintedAccount"), memberId: memberId.nullable(), handle: handle, host: z.enum(["www.vinted.fr", "www.vinted.be", "www.vinted.com"]) }),
  z.object({ type: z.literal("favoritesRelance"), connectionId: z.string().min(1).max(64), buyerHandle: handle, buyerMemberId: memberId.nullable(), itemExternalRef: ref.nullable(), itemTitle: z.string().max(200).nullable() }),
  z.object({ type: z.literal("transferCreate"), transfer: transferItem }),
  // Bordereaux : un onglet par lien, en arrière-plan (adresses https de Vinted ou de son stockage de bordereaux seulement).
  z.object({ type: z.literal("openVinted"), origin: z.string().max(60).refine((o) => isSupportedUrl(`${o}/`), "Adresse Vinted refusée") }),
  /** Voyants des automatisations ; « Synchroniser » : reprise si besoin, puis un passage tout de suite. */
  z.object({ type: z.literal("automations") }),
  z.object({ type: z.literal("autoSync") }),
  z.object({ type: z.literal("openOptions") }),
  z.object({ type: z.literal("openApp"), path: z.enum(APP_PATHS) }),
  z.object({ type: z.literal("openLabels"), urls: z.array(z.string().max(2000).refine((u) => isLabelUrl(u), "Lien de bordereau refusé")).min(1).max(30) }),
  z.object({ type: z.literal("orgPrefs") }),
  z.object({ type: z.literal("transfersPending") }),
  z.object({ type: z.literal("transferClose"), id: z.string().min(1).max(64), outcome: z.enum(["done", "cancelled"]), targetMemberId: memberId.nullable() }),
  z.object({ type: z.literal("dressingInfo"), externalRefs: z.array(ref).min(1).max(60) }),
  z.object({ type: z.literal("listingAction"), externalRef: ref, action: z.enum(["republish", "price_up", "price_down"]), percent: z.number().int().min(1).max(50), runAt: z.string().datetime().nullable() }),
  z.object({ type: z.literal("listingSync"), listing: listingFields }),
  /** Sauvegarde automatique : annonces lues sur les cartes de son dressing Vinted (titre, prix, lien). */
  z.object({ type: z.literal("autoSaveListings"), connectionId: z.string().min(1).max(64).nullable(), listings: z.array(z.object({ externalRef: ref, url: z.string().url().max(500), title: z.string().min(1).max(200), priceCents: z.number().int().min(0).max(10_000_000).nullable(), photoUrls: z.array(z.string().url().max(500)).max(12).optional() })).min(1).max(60) }),
]);
export type ToBackground = z.infer<typeof toBackground>;

export interface ExtensionStatus {
  paired: boolean;
  apiBaseUrl: string | null;
  /** Adresse du site Selio (liens « Ouvrir dans Selio ») : celle de l'association automatique, sinon celle du build. */
  siteUrl: string | null;
  orgName: string | null;
  scopes: string[];
  lastPingAt: string | null;
  lastError: string | null;
  /** Comptes Vinted reliés à l'organisation (copie locale, pour l'écran d'état). */
  vintedAccounts?: { label: string; handle: string | null }[];
  version?: string;
}

export type BackgroundResponse =
  | { ok: true; data: unknown }
  | { ok: false; code: string; message: string };

/**
 * Messages vers le content script : popup (onglet actif) et service worker (automatisation complète, dans
 * l'onglet en arrière-plan qu'il a ouvert lui-même) — lire la messagerie, lire une conversation, envoyer.
 */
export const toContent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("runDiagnostic") }),
  z.object({ type: z.literal("togglePanel") }),
  /** Clic sur l'icône Selio (popup) sur une page Vinted : le panneau s'ouvre sur la page. */
  z.object({ type: z.literal("openPanel") }),
  // Compte Vinted attendu : le script de page vérifie le membre connecté avant de lire ou d'envoyer.
  z.object({ type: z.literal("autoReadInbox"), max: z.number().int().min(1).max(20), favorites: z.boolean().optional(), member: extensionExpectedMember }),
  z.object({ type: z.literal("autoReadConversation"), ref: z.string().regex(VINTED_CONVERSATION_REF), member: extensionExpectedMember }),
  z.object({ type: z.literal("autoFirstMessage"), receiverId: z.string().regex(/^\d{1,20}$/), itemRef: z.string().regex(/^\d{1,20}$/), text: z.string().trim().min(1).max(2000), member: extensionExpectedMember }),
  z.object({ type: z.literal("autoSend"), text: z.string().trim().min(1).max(2000), offer: extensionSendOffer.optional(), member: extensionExpectedMember }),
  z.object({ type: z.literal("autoEditPrice"), priceCents: z.number().int().min(100).max(10_000_000), member: extensionExpectedMember }),
  // Publication d'une annonce sur la page « Vendre » (photos en data URL, déjà téléchargées par le service worker).
  z.object({
    type: z.literal("autoPublish"),
    listing: z.object({
      title: z.string().trim().min(1).max(200), description: z.string().max(5000), priceCents: z.number().int().min(100).max(10_000_000),
      brand: z.string().max(80).nullable(), size: z.string().max(40).nullable(), condition: z.string().max(40).nullable(), category: z.string().max(40).nullable(),
      colors: z.array(z.string().max(30)).max(3), sourceRef: z.string().regex(/^\d{1,20}$/).optional(), photos: z.array(z.string().max(8_000_000)).max(20),
    }),
    member: extensionExpectedMember,
  }),
  // Suppression de l'annonce affichée (republication : l'ancienne annonce).
  z.object({ type: z.literal("autoDeleteListing"), member: extensionExpectedMember }),
]);
export type ToContent = z.infer<typeof toContent>;

export function isSupportedUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return SUPPORTED_HOSTS.includes(new URL(url).hostname);
  } catch {
    return false;
  }
}
