/**
 * Règles de Vinted et valeurs par défaut de Selio pour les messages aux favoris et la négociation :
 * SOURCE UNIQUE (domaine, cœur, écrans, aide). Recherche du 28 novembre 2026 (docs/DECISIONS.md D66).
 *
 * Chaque valeur dit d'où elle vient :
 * - « vinted » : aide officielle de Vinted (vinted.fr/help/258 et /help/267) ;
 * - « concurrent » : pratique publique d'un outil concurrent (Bleam), reprise comme repère ;
 * - « selio » : valeur choisie par Selio, faute de règle officielle.
 * Les écrans montrent simplement la valeur appliquée ; l'origine est gardée ici et dans la documentation.
 */

export type VintedRuleOrigin = "vinted" | "concurrent" | "selio";

export interface VintedRuleSource {
  origin: VintedRuleOrigin;
  /** Adresse de la source (aucune pour une valeur choisie par Selio). */
  url: string | null;
  note: string;
}

/**
 * Une offre peut aller jusqu'à 40 % sous le prix d'origine (vinted.fr/help/258). Plafond DUR : aucune
 * offre ni contre-offre de Selio ne descend plus bas, quels que soient les réglages.
 */
export const VINTED_OFFER_MAX_DISCOUNT_RATE = 0.4;
/** Un acheteur peut faire 25 offres par jour ; aucune limite pour le vendeur (vinted.fr/help/258). */
export const VINTED_BUYER_OFFERS_PER_DAY = 25;
/**
 * Durée de validité d'une offre retenue par Selio : 24 h. Vinted ne publie pas de durée officielle ;
 * des sites tiers indiquent environ 24 h.
 */
export const VINTED_OFFER_VALIDITY_HOURS = 24;

/** Messages aux favoris : Selio regarde les nouveaux favoris toutes les 5 minutes (réglable, 3 au moins). */
export const FAVORITES_CADENCE_MINUTES_DEFAULT = 5;
export const FAVORITES_CADENCE_MINUTES_MIN = 3;
export const FAVORITES_CADENCE_MINUTES_MAX = 120;
/** Au plus 2 messages par acheteur sur 24 h glissantes (repère Bleam) ; jamais plus, quel que soit le réglage. */
export const FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H = 2;

/**
 * Rythme ajusté automatiquement (« auto-calibrage ») : après un avertissement de Vinted sur un compte
 * (CAPTCHA, avertissement, blocage, « trop de requêtes »), les délais de CE compte sont multipliés par 2
 * pendant 7 jours ; un nouveau signal les double encore (×4 au plus). Après 7 jours sans signal, le
 * rythme revient d'un cran vers les valeurs par défaut (÷2), jusqu'à ×1.
 */
export const PACING_SIGNAL_FACTOR = 2;
export const PACING_MAX_FACTOR = 4;
export const PACING_ADJUST_DAYS = 7;
/** Signaux relus pour calculer le rythme (au-delà, ils n'ont plus d'effet : ×4 redescend à ×1 en 14 jours). */
export const PACING_LOOKBACK_DAYS = 90;

/** Origine de chaque valeur (documentation, aide, revue). */
export const VINTED_RULE_SOURCES = {
  offerMaxDiscountRate: { origin: "vinted", url: "https://www.vinted.fr/help/258", note: "Une offre peut aller jusqu'à 40 % sous le prix d'origine ; les offres n'engagent pas." },
  buyerOffersPerDay: { origin: "vinted", url: "https://www.vinted.fr/help/258", note: "25 offres par jour pour un acheteur ; aucune limite pour un vendeur." },
  favoriteNotification: { origin: "vinted", url: "https://www.vinted.fr/help/267", note: "Le vendeur est prévenu d'une mise en favori et peut écrire au membre ou lui « Faire une offre »." },
  offerValidityHours: { origin: "selio", url: null, note: "Aucune durée officielle ; des sites tiers indiquent environ 24 h." },
  maxCounterOffersPerConversation: { origin: "selio", url: null, note: "Aucun nombre officiel de contre-offres par conversation : 3, choisi par Selio." },
  minDelayBetweenMessagesSeconds: { origin: "selio", url: null, note: "Aucun délai officiel entre deux messages : 60 s, choisi par Selio." },
  favoritesCadence: { origin: "concurrent", url: null, note: "Outil concurrent (adresse dans docs/DECISIONS.md D66) : notifications surveillées les notifications toutes les 3 minutes ; Selio regarde toutes les 5 minutes (3 au moins)." },
  favoritesPerBuyer: { origin: "concurrent", url: null, note: "Outil concurrent (adresse dans docs/DECISIONS.md D66) : 2 messages au plus par acheteur sur 24 h, aucun message si une conversation existe déjà sur l'article, pause automatique quand Vinted détecte trop d'envois." },
  pacing: { origin: "selio", url: null, note: "Délais doublés 7 jours après un avertissement de Vinted, puis retour progressif." },
} as const satisfies Record<string, VintedRuleSource>;
