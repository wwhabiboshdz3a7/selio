import { z } from "zod";
import { id, isoDate } from "./common";
import { cloudInboxSnapshot, cloudPauseReason, cloudRunCode } from "./cloud";

/**
 * Automatisation complète par l'extension (D64) : tant que le Chrome du vendeur est ouvert, l'extension lit
 * la messagerie Vinted et envoie les réponses automatiques depuis le navigateur du vendeur, dans un onglet
 * en arrière-plan qu'elle ouvre puis referme. Toute la décision (heures actives, pause, coupe-circuit,
 * plafond horaire, délai humain, plafond du jour) est prise PAR LE SERVEUR (`GET /api/ext/auto/next`) :
 * l'extension ne fait qu'exécuter l'action rendue, puis en rend compte (`POST /api/ext/auto/report`).
 * Interrupteur « Automatisation complète dans ce navigateur » désactivé par défaut ; activable seulement
 * avec l'accord courant (même texte que Selio Cloud).
 */

/** L'extension est « vue récemment » (tâches routées vers le navigateur) si son dernier contact date de moins de N minutes. */
export const EXTENSION_AUTO_SEEN_MINUTES = 30;
/** Hôtes Vinted où le script de l'extension est présent (manifeste) : l'automatisation complète n'agit que là. */
export const EXTENSION_AUTO_HOSTS = ["www.vinted.fr", "www.vinted.be", "www.vinted.com"] as const;

/**
 * Identifiant de navigateur (tiré au hasard par l'extension, gardé dans son stockage local) : l'interrupteur
 * est activé POUR CE NAVIGATEUR. Le serveur ne remet les actions qu'à ce navigateur-là (jamais au Chrome
 * d'un autre poste relié à la même organisation, qui peut être connecté à un autre compte Vinted).
 */
export const extensionDeviceId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/);

export const extensionAuto = z.object({
  id,
  orgId: id,
  connectionId: id,
  enabled: z.boolean().default(false),
  enabledAt: isoDate.nullable().default(null),
  enabledBy: z.string().nullable().default(null),
  /** Navigateur qui a activé l'interrupteur (seul à recevoir les actions). */
  deviceId: z.string().nullable().default(null),
  pausedReason: cloudPauseReason.nullable().default(null),
  pausedAt: isoDate.nullable().default(null),
  warningsCount: z.number().int().min(0).default(0),
  lastSeenAt: isoDate.nullable().default(null),
  lastActionAt: isoDate.nullable().default(null),
  nextActionAt: isoDate.nullable().default(null),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type ExtensionAuto = z.infer<typeof extensionAuto>;

/** Automatisations qui parlent aux acheteurs, montrées en vert ou en rouge dans l'extension. */
export const EXTENSION_AUTOMATIONS = ["favorites", "replies", "negotiation"] as const;
export const extensionAutomationStatus = z.object({
  key: z.enum(EXTENSION_AUTOMATIONS),
  on: z.boolean(),
  /** Pourquoi c'est rouge, et quoi faire ; null si c'est vert. */
  reason: z.string().max(200).nullable(),
  /** « sync » : le bouton Synchroniser suffit ; « setting » : réglage coupé dans Selio ; « browser » : interrupteur de l'extension. */
  fix: z.enum(["sync", "setting", "browser"]).nullable(),
});
export type ExtensionAutomationStatus = z.infer<typeof extensionAutomationStatus>;

/** État vu par les options et le popup de l'extension. */
export const extensionAutoState = z.object({
  consentCurrent: z.boolean(),
  consentVersion: z.string(),
  /** Minutes entre deux lectures de la messagerie (CLOUD_INBOX_SYNC_MINUTES). */
  intervalMinutes: z.number().int().min(0),
  connections: z.array(
    z.object({
      connectionId: id,
      label: z.string(),
      enabled: z.boolean(),
      pausedReason: cloudPauseReason.nullable(),
      pausedLabel: z.string().nullable(),
      lastSeenAt: isoDate.nullable(),
      lastActionAt: isoDate.nullable(),
      /** Compte déjà actif dans Selio Cloud : le Cloud passe en premier. */
      cloudActive: z.boolean(),
      /** Activée dans CE navigateur (l'identifiant de navigateur de la demande) ; sinon, dans un autre. */
      onThisDevice: z.boolean().default(false),
    }),
  ),
  /** État des automatisations pour ce navigateur (absent : serveur plus ancien). */
  automations: z.array(extensionAutomationStatus).optional(),
});
export type ExtensionAutoState = z.infer<typeof extensionAutoState>;

export const extensionAutoSetInput = z.object({ connectionId: id, enabled: z.boolean(), deviceId: extensionDeviceId.optional() }).strict();
export const extensionAutoResumeInput = z.object({ connectionId: id, acknowledge: z.boolean().default(false) }).strict();

const retry = z.number().min(0.5).max(240);

/**
 * Compte Vinted attendu dans le navigateur : le script de page vérifie le membre connecté AVANT de lire ou
 * d'envoyer (autre compte → code « wrong_account », rien n'est lu ni envoyé, le compte n'est pas mis en pause).
 */
export const extensionExpectedMember = z.object({ memberId: z.string().regex(/^\d{1,20}$/).nullable(), handle: z.string().trim().min(1).max(100).nullable() });
export type ExtensionExpectedMember = z.infer<typeof extensionExpectedMember>;

/**
 * Annonce à publier sur Vinted par l'extension (page « Vendre ») : textes, prix, et les libellés à choisir dans les
 * listes de Vinted (marque, taille, état, catégorie, couleurs). Photos : data URL, ou adresse servie par l'API Selio
 * (relative ou absolue) que le service worker télécharge avec son jeton ; 20 au plus, la première en couverture.
 */
export const extensionPublishListing = z.object({
  itemId: id,
  title: z.string().trim().min(1).max(200),
  description: z.string().max(5000),
  priceCents: z.number().int().min(100).max(10_000_000),
  brand: z.string().max(80).nullable(),
  size: z.string().max(40).nullable(),
  condition: z.string().max(40).nullable(),
  category: z.string().max(40).nullable(),
  colors: z.array(z.string().max(30)).max(3),
  photoUrls: z.array(z.string().min(1).max(4_000_000)).min(1).max(20),
  /** Republication : ancienne annonce Vinted, encore en ligne. L'extension y lit catégorie, marque, taille, état… exacts. */
  sourceRef: z.string().regex(/^\d{1,20}$/).optional(),
});
export type ExtensionPublishListing = z.infer<typeof extensionPublishListing>;

/** Favori lu dans les notifications Vinted du vendeur (« … a ajouté votre article à ses favoris »). */
export const extensionFavorite = z.object({
  buyerHandle: z.string().trim().min(1).max(80),
  buyerMemberId: z.string().regex(/^\d{1,20}$/).nullable(),
  itemExternalRef: z.string().regex(/^\d{1,20}$/).nullable(),
  itemTitle: z.string().max(200).nullable(),
  at: isoDate.nullable(),
});
export type ExtensionFavorite = z.infer<typeof extensionFavorite>;

/**
 * Offre Vinted qui accompagne une réponse de négociation (réglage « Envoyer les contre-offres comme offres Vinted ») :
 * accepter l'offre de l'acheteur, ou lui en envoyer une. `text` : message à envoyer quand l'offre est passée (celui de
 * l'action, sinon : « faites l'offre »). Faite avant le message ; montant revérifié dans la conversation.
 */
export const extensionSendOffer = z.object({ kind: z.enum(["accept", "counter"]), cents: z.number().int().min(100).max(10_000_000), text: z.string().trim().min(1).max(2000) });
export type ExtensionSendOffer = z.infer<typeof extensionSendOffer>;

/** Réponse de `GET /api/ext/auto/next` : attendre, lire la messagerie, ou envoyer un message préparé. */
/** Actions encore dues après celle-ci (barre de progression de la fenêtre Selio). */
const remaining = z.number().int().min(0).max(100_000).optional();
export const extensionAutoNext = z.discriminatedUnion("action", [
  z.object({ action: z.literal("wait"), reason: z.string().max(60), retryInMinutes: retry }),
  z.object({ action: z.literal("sync_inbox"), jobId: id, inboxUrl: z.string().url().max(300), maxConversations: z.number().int().min(1).max(20), readFavorites: z.boolean().optional(), member: extensionExpectedMember, retryInMinutes: retry, remaining }),
  /** Premier message à un membre qui a mis un article en favori : la conversation est ouverte, puis le message envoyé. */
  z.object({ action: z.literal("first_message"), jobId: id, inboxUrl: z.string().url().max(300), receiverId: z.string().regex(/^\d{1,20}$/), itemRef: z.string().regex(/^\d{1,20}$/), text: z.string().trim().min(1).max(2000), member: extensionExpectedMember, retryInMinutes: retry, remaining }),
  z.object({ action: z.literal("send"), jobId: id, conversationUrl: z.string().url().max(300), text: z.string().trim().min(1).max(2000), offer: extensionSendOffer.optional(), member: extensionExpectedMember, retryInMinutes: retry, remaining }),
  /** Changement de prix d'une annonce du vendeur (« Hausse de prix », « Baisse de prix ») : page de modification, prix, enregistrement. */
  z.object({ action: z.literal("edit_price"), jobId: id, editUrl: z.string().url().max(300), priceCents: z.number().int().min(100).max(10_000_000), member: extensionExpectedMember, retryInMinutes: retry, remaining }),
  /** Publication d'une annonce (et première moitié d'une republication) : page « Vendre », photos, champs, « Ajouter ». */
  z.object({ action: z.literal("publish"), jobId: id, sellUrl: z.string().url().max(300), listing: extensionPublishListing, member: extensionExpectedMember, retryInMinutes: retry, remaining }),
  /** Suppression d'une annonce du vendeur (seconde moitié d'une republication) : page de l'annonce, « Supprimer », confirmation. */
  z.object({ action: z.literal("delete_listing"), jobId: id, itemUrl: z.string().url().max(300), member: extensionExpectedMember, retryInMinutes: retry, remaining }),
]);
export type ExtensionAutoNext = z.infer<typeof extensionAutoNext>;

/** Compte rendu de l'extension (`POST /api/ext/auto/report`). Jamais de texte de la page hors messages lus. */
export const extensionAutoReport = z
  .object({
    jobId: id,
    code: cloudRunCode,
    /** « none » : rien n'a été cliqué ; « unknown » : le clic a eu lieu sans confirmation (jamais renvoyé). */
    sideEffects: z.enum(["none", "unknown"]).default("none"),
    durationMs: z.number().int().min(0).max(3_600_000).optional(),
    inbox: cloudInboxSnapshot.optional(),
    /** Membre Vinted connecté vu par l'extension (identifiant, pseudo) : relevé quand le compte n'en a pas encore. */
    seenMember: extensionExpectedMember.optional(),
    /** Publication réussie : numéro de la nouvelle annonce Vinted (lu dans l'adresse de la page après « Ajouter »). */
    publishedRef: z.string().regex(/^\d{1,20}$/).optional(),
    /** Favoris lus pendant la lecture de la messagerie (`readFavorites`). */
    favorites: z.array(extensionFavorite).max(50).optional(),
    /** L'offre jointe à l'envoi (`offer`) est passée sur Vinted : le message envoyé est celui de l'offre. */
    offerDone: z.boolean().optional(),
    /** Lecture refusée : réponse de Vinted (code HTTP), 0 sans réponse. Affichée au vendeur, au lieu d'un échec muet. */
    vintedStatus: z.number().int().min(0).max(599).optional(),
  })
  .strict();
export type ExtensionAutoReport = z.infer<typeof extensionAutoReport>;
