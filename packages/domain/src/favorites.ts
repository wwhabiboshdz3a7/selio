import {
  FAVORITES_CADENCE_MINUTES_MIN, FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, VINTED_OFFER_MAX_DISCOUNT_RATE, stockRuleLabel,
  type AutomationSettings, type InventoryItem, type StockArticleType,
} from "@selio/contracts";
import { articleTypeOf, audienceOf } from "./stock-autopilot";
import { roundOffer } from "./negotiation-journey";
import { pacedDelay, type PacingState } from "./pacing";

/**
 * Messages aux favoris (D66) : fonctions pures, partagées par le cœur, les écrans et l'aide.
 *
 * Quand un membre met un article en favori, Vinted prévient le vendeur, qui peut lui écrire ou lui
 * « Faire une offre » (vinted.fr/help/267). Selio regarde les nouveaux favoris toutes les 5 minutes
 * (réglable, 3 au moins ; doublé quand le rythme du compte est ajusté après un avertissement de Vinted) et
 * décide, favori par favori :
 * - jamais de message si une conversation existe déjà sur CET article avec CET acheteur ;
 * - au plus 2 messages par acheteur sur 24 h glissantes (1 si « une seule fois par acheteur ») ;
 * - l'offre jointe ne descend jamais à plus de 40 % sous le prix affiché (règle de Vinted,
 *   vinted.fr/help/258) ni sous le plancher de l'article ; arrondie aux 50 centimes inférieurs, puis
 *   relevée si l'arrondi passe sous une de ces bornes. Une offre qui n'est plus une remise n'est pas jointe.
 */

export type FavoritesSettings = AutomationSettings["favorites"];

/** Cadence de détection des favoris d'un compte (minutes), au rythme du compte. */
export function favoritesCadenceMinutes(settings: Pick<FavoritesSettings, "cadenceMinutes">, pacing?: Pick<PacingState, "factor"> | null): number {
  const base = Math.max(FAVORITES_CADENCE_MINUTES_MIN, Math.round(settings.cadenceMinutes));
  return pacedDelay(base, pacing);
}

/** Messages permis par acheteur sur 24 h : 2 au plus, 1 avec « une seule fois par acheteur ». */
export function favoritesMaxPerBuyer(settings: Pick<FavoritesSettings, "maxMessagesPerBuyerPer24h" | "onlyOncePerBuyer">): number {
  const max = Math.min(FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, Math.max(1, Math.floor(settings.maxMessagesPerBuyerPer24h)));
  return settings.onlyOncePerBuyer ? 1 : max;
}

/**
 * Prix proposé avec le message : prix affiché moins la remise réglée, jamais plus de 40 % sous le prix
 * affiché, jamais sous le plancher. Null : pas d'offre (remise nulle, prix inconnu, ou plus de remise
 * possible au-dessus du plancher).
 */
export function favoriteOfferCents(listedCents: number | null, offerRate: number, floorCents: number | null = null): number | null {
  if (listedCents === null || !Number.isFinite(listedCents) || listedCents <= 0) return null;
  const rate = Math.min(Math.max(0, Number.isFinite(offerRate) ? offerRate : 0), VINTED_OFFER_MAX_DISCOUNT_RATE);
  if (rate === 0) return null;
  const vintedMin = Math.ceil(listedCents * (1 - VINTED_OFFER_MAX_DISCOUNT_RATE));
  const min = Math.max(vintedMin, floorCents !== null && Number.isFinite(floorCents) ? Math.ceil(floorCents) : 0);
  const offer = Math.max(roundOffer(listedCents * (1 - rate)), min);
  return offer < listedCents ? offer : null;
}

/** Réglage effectif pour un article : règle exacte (type et public), puis règle du type, puis réglage général. */
export interface FavoriteRule {
  enabled: boolean;
  offerRate: number;
  message: string;
  /** « Jean · Femme » quand une règle par type s'applique, sinon null. */
  ruleLabel: string | null;
}

export function favoriteRuleFor(settings: Pick<FavoritesSettings, "offerRate" | "message" | "byType">, item: Pick<InventoryItem, "title" | "category"> | null): FavoriteRule {
  const general: FavoriteRule = { enabled: true, offerRate: settings.offerRate, message: settings.message, ruleLabel: null };
  if (!item || !settings.byType?.length) return general;
  const type = articleTypeOf(item);
  const audience = audienceOf(item);
  const rule = settings.byType.find((r) => r.type === type && r.audience === audience) ?? settings.byType.find((r) => r.type === type && r.audience === null);
  if (!rule) return general;
  return { enabled: rule.enabled, offerRate: rule.offerRate ?? settings.offerRate, message: rule.message ?? settings.message, ruleLabel: stockRuleLabel(rule.type, rule.audience) };
}

export type FavoriteDecisionCode =
  | "disabled"
  | "type_off"
  | "conversation_exists"
  | "buyer_limit"
  | "item_unavailable"
  | "wait"
  | "send";

export interface FavoriteDecision {
  send: boolean;
  code: FavoriteDecisionCode;
  reason: string;
  /** Offre jointe au message (null : message seul). */
  offerCents: number | null;
  /** Quand écrire (délai après le favori vu) ; null si rien n'est envoyé. */
  sendAt: string | null;
}

export interface FavoriteContext {
  settings: FavoritesSettings;
  /** Date à laquelle Selio a vu le favori. */
  seenAt: Date | string;
  now: Date;
  /** Une conversation existe déjà sur cet article avec cet acheteur (quelle qu'en soit l'origine). */
  conversationExists: boolean;
  /** Messages aux favoris déjà envoyés à cet acheteur sur les 24 dernières heures. */
  messagesToBuyerLast24h: number;
  /** Messages aux favoris déjà envoyés à cet acheteur, depuis toujours (« une seule fois par acheteur »). */
  messagesToBuyerEver?: number;
  /** L'article est encore en vente. */
  itemAvailable: boolean;
  listedPriceCents: number | null;
  floorPriceCents?: number | null;
  /** L'article (titre et catégorie) : règles par type d'article. */
  item?: Pick<InventoryItem, "title" | "category"> | null;
}

/** Décide d'écrire ou non à un acheteur qui a mis un article en favori. Voir l'en-tête du module. */
export function decideFavoriteMessage(ctx: FavoriteContext): FavoriteDecision {
  const none = (code: FavoriteDecisionCode, reason: string): FavoriteDecision => ({ send: false, code, reason, offerCents: null, sendAt: null });
  const s = ctx.settings;
  if (!s.enabled) return none("disabled", "Messages aux favoris désactivés.");
  if (!ctx.itemAvailable) return none("item_unavailable", "Article vendu, réservé ou retiré : aucun message.");
  const rule = favoriteRuleFor(s, ctx.item ?? null);
  if (!rule.enabled) return none("type_off", `Pas de message aux favoris pour « ${rule.ruleLabel} » (règle par type d'article).`);
  if (ctx.conversationExists) return none("conversation_exists", "Une conversation existe déjà sur cet article avec cet acheteur : aucun message aux favoris.");
  const max = favoritesMaxPerBuyer(s);
  if (s.onlyOncePerBuyer && (ctx.messagesToBuyerEver ?? ctx.messagesToBuyerLast24h) >= 1) return none("buyer_limit", "Cet acheteur a déjà reçu un message aux favoris (une seule fois par acheteur).");
  if (ctx.messagesToBuyerLast24h >= max) return none("buyer_limit", `Déjà ${ctx.messagesToBuyerLast24h} message(s) à cet acheteur sur 24 h : ${max} au plus.`);
  const seen = new Date(ctx.seenAt).getTime();
  const sendAt = new Date((Number.isFinite(seen) ? seen : ctx.now.getTime()) + Math.max(0, s.delayMinutes) * 60_000);
  const offerCents = favoriteOfferCents(ctx.listedPriceCents, rule.offerRate, ctx.floorPriceCents ?? null);
  if (sendAt.getTime() > ctx.now.getTime()) return { send: false, code: "wait", reason: `Message prévu ${s.delayMinutes} min après le favori.`, offerCents, sendAt: sendAt.toISOString() };
  return { send: true, code: "send", reason: offerCents === null ? "Message sans offre." : "Message avec une offre.", offerCents, sendAt: sendAt.toISOString() };
}

/**
 * Réponses types des messages aux favoris, par type d'article : un point de départ prêt à l'emploi (le vendeur le
 * modifie). Variables : {prenom}, {article}, {prix}. Jamais « dernier prix » ni promesse : le prix vient des réglages.
 */
export const FAVORITE_MESSAGE_PRESETS: Partial<Record<StockArticleType, string>> = {
  doudoune: "Bonjour {prenom} ! Votre doudoune « {article} » est prête pour l'hiver : je vous la laisse à {prix}, envoi rapide et bien protégée.",
  manteau: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous le laisse à {prix}, envoyé soigneusement plié dès demain.",
  veste: "Bonjour {prenom} ! Bon choix, « {article} » se porte toute l'année : je vous la fais à {prix}, envoi rapide.",
  pull: "Bonjour {prenom} ! « {article} » est tout doux et en très bon état : je vous le laisse à {prix}.",
  sweat: "Bonjour {prenom} ! « {article} » vous tente ? Je vous le fais à {prix}, envoi rapide.",
  tshirt: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous le laisse à {prix}, et je peux faire un lot si un autre article vous intéresse.",
  chemise: "Bonjour {prenom} ! « {article} » est repassée et prête à partir : je vous la fais à {prix}.",
  robe: "Bonjour {prenom} ! « {article} » vous va sûrement très bien : je vous la laisse à {prix}, envoi rapide.",
  jupe: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous la fais à {prix}, envoi rapide.",
  jean: "Bonjour {prenom} ! « {article} » : mesures exactes dans l'annonce si vous hésitez sur la taille. Je vous le laisse à {prix}.",
  jogging: "Bonjour {prenom} ! « {article} » vous intéresse ? Je vous le fais à {prix}, envoi rapide.",
  pantalon: "Bonjour {prenom} ! « {article} » : mesures dans l'annonce si besoin. Je vous le laisse à {prix}.",
  short: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous le fais à {prix}, envoi rapide.",
  chaussures: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous les laisse à {prix}, envoyées dans une boîte bien protégée.",
  sac: "Bonjour {prenom} ! « {article} » vous fait de l'œil ? Je vous le laisse à {prix}, emballé avec soin.",
  accessoire: "Bonjour {prenom} ! « {article} » vous plaît ? Je vous le fais à {prix}, et je peux l'ajouter à un lot.",
};

/** Réponse type d'un type d'article, sinon un message générique. */
export function favoriteMessagePreset(type: StockArticleType): string {
  return FAVORITE_MESSAGE_PRESETS[type] ?? "Bonjour {prenom} ! « {article} » vous plaît ? Je vous le laisse à {prix}, envoi rapide.";
}
