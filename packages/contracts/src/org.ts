import { z } from "zod";
import { currency, email, id, isoDate, nameText, nonNegCents, rate, role, slug } from "./common";
import { RADAR_ALERT_MIN_SCORE_DEFAULT, RADAR_DEFAULT_MAX_PAGES_PER_MINUTE } from "./radar";
import { FAVORITES_CADENCE_MINUTES_DEFAULT, FAVORITES_CADENCE_MINUTES_MAX, FAVORITES_CADENCE_MINUTES_MIN, FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, VINTED_OFFER_VALIDITY_HOURS } from "./vinted-rules";
import { STOCK_ARTICLE_TYPES, stockArticleType, stockAudience, stockAutopilotSettings } from "./stock-autopilot";

/**
 * Rôles d'opérateur Selio (Selio Admin), tirés de la configuration du serveur à chaque requête :
 * « tech » (OPERATOR_EMAILS, et l'ancien drapeau `users.is_operator`) peut tout ; « business »
 * (OPERATOR_BUSINESS_EMAILS) pilote la croissance, les comptes et les offres commerciales.
 */
export const OPERATOR_ROLES = ["tech", "business"] as const;
export const operatorRole = z.enum(OPERATOR_ROLES);
export type OperatorRole = z.infer<typeof operatorRole>;

export const user = z.object({
  id,
  email,
  displayName: z.string().trim().min(1).max(80),
  /** Vrai pour les deux rôles d'opérateur (compatibilité) ; le détail est dans `operatorRole`. */
  isOperator: z.boolean().default(false),
  /** Rôle d'opérateur recalculé par le serveur (null : client). Absent des listes de membres. */
  operatorRole: operatorRole.nullable().optional(),
  createdAt: isoDate,
});
export type User = z.infer<typeof user>;

export const marginRules = z.object({
  /** Marge minimale (taux sur prix de vente) pour accepter une offre sans validation. */
  minMarginRate: rate.default(0.25),
  /** Marge minimale absolue (centimes). */
  minMarginCents: nonNegCents.default(500),
  /** Remise maximale par rapport au prix affiché. */
  maxDiscountRate: rate.default(0.2),
  /** Pas de contre-proposition (taux du prix affiché). */
  counterStepRate: rate.default(0.05),
  /** Nombre de contre-propositions max par acheteur et par article. */
  maxRoundsPerCustomer: z.number().int().min(0).max(10).default(2),
  /** Frais plateforme vendeur par défaut (0 sur Vinted : la protection acheteur est payée par l'acheteur). */
  defaultPlatformFeeRate: rate.default(0),
  /** Coût d'expédition moyen à charge vendeur par défaut (0 : port payé par l'acheteur). */
  defaultShippingCostCents: nonNegCents.default(0),
});
export type MarginRules = z.infer<typeof marginRules>;

export const aiSettings = z.object({
  enabled: z.boolean().default(true),
  tone: z.enum(["neutral", "friendly", "concise"]).default("friendly"),
  language: z.enum(["fr"]).default("fr"),
  /** Validation humaine avant envoi d'un brouillon IA. */
  requireApproval: z.boolean().default(true),
  signature: z.string().max(120).default(""),
  /** Quota mensuel de requêtes IA (0 = illimité, borné par le plan côté serveur). */
  monthlyRequestQuota: z.number().int().min(0).max(100000).default(500),
});
export type AiSettings = z.infer<typeof aiSettings>;

/**
 * Frais payés par l'acheteur en plus du prix et du port (ex. « Protection
 * acheteurs » sur Vinted : part fixe + pourcentage du prix). Valeurs
 * modifiables : elles servent à calculer le coût réel d'un achat.
 */
export const buyerFees = z.object({
  fixedCents: nonNegCents.max(10_000).default(70),
  rate: rate.default(0.05),
});
export type BuyerFees = z.infer<typeof buyerFees>;

/**
 * Achat automatique (Radar Auto) : au-dessus du seuil de score, l'application achète
 * seule, dans la limite d'un prix maximum par article et d'un plafond journalier, puis
 * laisse un délai pour annuler. Désactivé par défaut, et derrière un second verrou côté
 * serveur (RADAR_AUTO_ENABLED, réservé aux comptes de l'équipe pour les tests).
 */
export const autoBuySettings = z.object({
  enabled: z.boolean().default(false),
  /** Score minimal (sur 100) pour déclencher un achat automatique. */
  threshold: z.number().int().min(50).max(100).default(85),
  /** Plafond de dépense par jour (port et frais inclus). */
  dailyCapCents: nonNegCents.default(15_000),
  /** Prix maximal par article (port et frais inclus). */
  maxItemCents: nonNegCents.default(6_000),
  /** Délai pendant lequel l'achat automatique peut être annulé. */
  cancelWindowMinutes: z.number().int().min(0).max(1440).default(30),
  /** Compte « Achat » utilisé (null = le premier compte Achat actif). Jamais un compte Perso. */
  connectionId: id.nullable().default(null),
  /**
   * MultiCop (D82) : plusieurs comptes Achat utilisés à tour de rôle (le compte prêt qui a acheté le moins récemment).
   * Vide : le seul compte `connectionId` (ou le premier compte Achat actif).
   */
  connectionIds: z.array(id).max(25).default([]),
  /**
   * Traçabilité : date et auteur de la dernière activation (absents tant que jamais activé). Fixés
   * par le serveur (`radar.updateRadarSettings`), jamais par le client. Facultatifs dans le type pour
   * que les réglages enregistrés avant ce champ restent lisibles tels quels.
   */
  enabledAt: isoDate.nullable().optional(),
  enabledBy: id.nullable().optional(),
  /**
   * Arrêt automatique de Radar Auto par Selio (réglage remis à « désactivé ») après un achat à l'issue
   * incertaine (« Payer » cliqué sans confirmation, validation 3-D Secure expirée) : date et raison. Le
   * client vérifie dans Vinted puis réactive lui-même (acquittement). Fixés par le serveur seulement.
   */
  suspendedAt: isoDate.nullable().optional(),
  suspendedReason: z.string().max(300).nullable().optional(),
});
export type AutoBuySettings = z.infer<typeof autoBuySettings>;

const hour = z.number().int().min(0).max(23);

/**
 * Heures calmes (fuseau de l'organisation) : aucune notification Radar entre `from` et `to`
 * (par exemple 22 → 8) ; les alertes sont envoyées à la fin de la plage. La lecture continue.
 */
export const radarQuietHours = z.object({ from: hour, to: hour });
export type RadarQuietHours = z.infer<typeof radarQuietHours>;

/** Réglages de Selio Radar : alertes sur le téléphone (PWA) et plafond de lecture. */
export const radarSettings = z.object({
  /** Alertes push des nouvelles affaires. */
  alertsEnabled: z.boolean().default(true),
  /** Note minimale d'une affaire pour déclencher une alerte (75 = seuil « À valider »). */
  alertMinScore: z.number().int().min(0).max(100).default(RADAR_ALERT_MIN_SCORE_DEFAULT),
  /** Heures calmes des alertes (null : aucune). */
  quietHours: radarQuietHours.nullable().default(null),
  /** Pages lues en direct par minute, au plus, pour toute l'organisation. */
  maxPagesPerMinute: z.number().int().min(1).max(60).default(RADAR_DEFAULT_MAX_PAGES_PER_MINUTE),
});
export type RadarSettings = z.infer<typeof radarSettings>;

/**
 * Mise à jour des réglages Radar et Radar Auto (`radar.updateRadarSettings`) : champs facultatifs,
 * sans valeur par défaut (une mise à jour partielle ne remet rien à zéro). La traçabilité de
 * l'activation (`enabledAt`, `enabledBy`) est fixée par le serveur, jamais saisie.
 */
export const radarSettingsUpdate = z.object({
  radar: radarSettings.partial().optional(),
  autoBuy: autoBuySettings.omit({ enabledAt: true, enabledBy: true, suspendedAt: true, suspendedReason: true }).partial().optional(),
});
export type RadarSettingsUpdate = z.infer<typeof radarSettingsUpdate>;

/** Dressing intelligent : à partir de quand une annonce est à republier. */
/**
 * Règles de classement des photos (Selio Studio, retour d'Ibrahim §8), par type d'article : quelle photo en
 * couverture (face, dos, détail) et le style de couverture voulu (pliée, à plat, portée, sur cintre). Le rôle de
 * couverture est appliqué tout seul à l'ordre des photos de l'annonce ; le style sert de consigne de prise de vue.
 */
export const STUDIO_COVER_STYLES = ["any", "folded", "flat", "worn", "hanger"] as const;
export const STUDIO_COVER_STYLE_LABELS: Record<(typeof STUDIO_COVER_STYLES)[number], string> = { any: "Peu importe", folded: "Pliée", flat: "À plat", worn: "Portée", hanger: "Sur cintre" };
export const STUDIO_COVER_ROLES = ["front", "back", "detail"] as const;
export const studioPhotoRule = z.object({
  type: stockArticleType,
  coverRole: z.enum(STUDIO_COVER_ROLES).default("front"),
  coverStyle: z.enum(STUDIO_COVER_STYLES).default("any"),
});
export type StudioPhotoRule = z.infer<typeof studioPhotoRule>;
export const studioSettings = z.object({
  photoRules: z.array(studioPhotoRule).max(40).refine((l) => new Set(l.map((r) => r.type)).size === l.length, "Type d'article en double").default([]),
});

export const dressingSettings = z.object({
  republishAfterDays: z.number().int().min(1).max(90).default(7),
  /**
   * Sauvegarde automatique (retour d'Ibrahim) : les annonces vues sur son dressing Vinted entrent seules dans le stock
   * Selio, sans clic. Désactivée : rien n'est enregistré sans « Enregistrer » sur l'annonce.
   */
  autoSave: z.boolean().default(true),
});
export type DressingSettings = z.infer<typeof dressingSettings>;

/** Tranche de prix : jusqu'à `upToCents` (null = au-delà), marge de négociation accordée. */
export const priceBand = z.object({
  upToCents: nonNegCents.nullable(),
  /** Marge de négociation : remise maximale accordée sur le prix affiché. */
  marginRate: rate,
});
export type PriceBand = z.infer<typeof priceBand>;

const message = (fallback: string) => z.string().trim().max(600).default(fallback);

/**
 * Lots (négociation sur plusieurs articles, §5.12) : plafond de remise sur le total affiché du lot et
 * nombre minimal d'articles. Le plancher du lot vaut « total affiché × (1 − remise maximale de lot) »,
 * **jamais sous la somme des planchers réels** des articles (`evaluateBundleOffer`, @selio/domain) :
 * la remise de lot ne crée jamais une vente à perte. Mêmes paliers et même approbation que l'article
 * seul ; l'IA rédige, cette politique décide (D07). À ne pas confondre avec `lot` ci-dessous (la remise
 * proposée spontanément à un acheteur qui ajoute un deuxième article) : ici, c'est la borne de ce que la
 * politique accepte quand un acheteur fait une offre sur un lot.
 */
export const bundleOfferPolicy = z.object({
  enabled: z.boolean().default(true),
  /** Remise maximale sur le total affiché du lot (toujours bornée par la somme des planchers réels). */
  maxDiscountRate: rate.default(0.25),
  /** En dessous, ce n'est pas un lot : chaque article se négocie seul. */
  minItems: z.number().int().min(2).max(20).default(2),
});
export type BundleOfferPolicy = z.infer<typeof bundleOfferPolicy>;

/**
 * Négociation automatique, réglée étape par étape (Automatisation ›
 * Négociation automatique) : marge par tranche de prix, paliers de
 * réduction, lots, baisses de prix, messages et délais.
 */
export const negotiationAutomation = z.object({
  enabled: z.boolean().default(true),
  /**
   * Remise décidée par l'IA (D88) : vrai (par défaut), l'IA analyse l'article et fixe la remise maximale acceptable
   * (0 à 40 %, jamais sous le plancher) ; faux, Selio ne baisse jamais : il propose le prix affiché.
   * Les tranches et paliers ci-dessous ne sont plus réglés à la main ; ils restent pour les anciens comptes.
   */
  aiDiscount: z.boolean().default(true),
  /**
   * Qui fixe les paliers (retour d'Elias du 21 décembre 2026 : « des paliers pas définis par l'IA, un peu d'humain ») :
   * « manual » (par défaut) = remise maximale par tranche de prix (`bands`) et paliers de contre-offre (`steps`)
   * réglés par le vendeur ; « ai » = remise décidée par l'IA article par article (D88). L'IA rédige les messages
   * dans les deux cas. `aiDiscount` faux : aucune remise, quel que soit le mode.
   */
  discountMode: z.enum(["manual", "ai"]).default("manual"),
  bands: z.array(priceBand).min(1).max(8).default([
    { upToCents: 999, marginRate: 0.1 },
    { upToCents: 1999, marginRate: 0.15 },
    { upToCents: 4999, marginRate: 0.2 },
    { upToCents: null, marginRate: 0.25 },
  ]),
  /** Paliers : part de la marge accordée à chaque contre-offre (0,6 → 60 %). Le dernier vaut 1. */
  steps: z.array(z.number().min(0.05).max(1)).min(1).max(5).default([0.6, 0.75, 1]),
  lot: z.object({
    enabled: z.boolean().default(true),
    twoItemsRate: rate.default(0.1),
    threePlusRate: rate.default(0.15),
  }).default({}),
  /** Offre d'un acheteur sur un lot : bornes de la politique (`evaluateBundleOffer`). */
  bundle: bundleOfferPolicy.default({}),
  priceDrops: z.object({
    enabled: z.boolean().default(false),
    afterDays: z.number().int().min(1).max(90).default(10),
    rate: rate.default(0.05),
    /** Jamais en dessous de cette part du prix initial. */
    floorRate: rate.default(0.7),
  }).default({}),
  messages: z.object({
    greeting: message("Bonjour {prenom}, merci pour votre intérêt pour « {article} » !"),
    /** Contre-offre au-dessus du plancher : formule neutre (jamais « meilleur prix » quand le plancher est plus bas). */
    counter: message("Je peux vous le faire à {prix}. Si cela vous convient, faites l'offre à ce montant."),
    /** Offre finale, au prix plancher : seul gabarit qui parle de « dernier prix » ; l'état dépend de l'article, on n'en parle pas. */
    final: message("Je peux aller jusqu'à {prix}, c'est mon dernier prix pour cet article. Si cela vous convient, faites l'offre à ce montant."),
    afterFinal: message("Si vous changez d'avis, l'offre à {prix} reste valable jusqu'à ce soir."),
    accepted: message("Parfait, c'est d'accord pour {prix} ! Je prépare le colis dès votre achat."),
    fallback: message("Je comprends, ce prix est trop bas pour moi. Ajoutez l'article en favori : je vous préviendrai en cas de baisse."),
    /** Lot : contre-offre au-dessus du plancher du lot (formule neutre, D20). Variables : {prenom}, {prix}, {prix_initial}, {nb_articles}. */
    bundleCounter: message("Pour le lot de {nb_articles} articles, je peux vous le faire à {prix}. Si cela vous convient, faites l'offre à ce montant."),
    /** Lot : offre finale, au plancher du lot : seul gabarit de lot qui parle de « dernier prix ». */
    bundleFinal: message("Pour le lot de {nb_articles} articles, je peux aller jusqu'à {prix}, c'est mon dernier prix pour ce lot. Si cela vous convient, faites l'offre à ce montant."),
    bundleAccepted: message("Parfait, c'est d'accord pour le lot de {nb_articles} articles à {prix} ! Je prépare le colis dès votre achat."),
    /**
     * Relance après 24 h sans réponse (`follow_up_24h`) : courte, polie, sans pression, sans prix ni
     * chiffre (la validation de l'IA refuse tout chiffre dans une relance). Variables : {prenom}, {article}.
     */
    followUp: message("Bonjour {prenom}, je me permets un petit message : « {article} » est toujours disponible. Si vous avez une question, je suis là."),
  }).default({}),
  timing: z.object({
    minDelayMinutes: z.number().int().min(0).max(240).default(2),
    maxDelayMinutes: z.number().int().min(0).max(480).default(15),
    activeFrom: z.number().int().min(0).max(23).default(8),
    activeTo: z.number().int().min(1).max(24).default(22),
    /** Envoyer la contre-offre comme offre Vinted (bouton « Acheter à ce prix »), pas seulement en message. */
    sendOffers: z.boolean().default(true),
    offerValidityHours: z.number().int().min(1).max(72).default(VINTED_OFFER_VALIDITY_HOURS),
  }).default({}),
});
export type NegotiationAutomation = z.infer<typeof negotiationAutomation>;

/**
 * Situation personnalisée déclenchée par des mots-clés (§5.12). Les mots-clés sont comparés au message
 * de l'acheteur après normalisation (accents, casse, ponctuation) ; le message reste une DONNÉE non
 * fiable : il n'est jamais interprété, seulement comparé. La réponse est un gabarit, ou une rédaction
 * par mon IA perso cadrée par `guidance` (une consigne du vendeur, transmise comme réglage, jamais
 * comme texte libre). `decisionOverride: "escalate"` transmet la conversation au vendeur quelle que
 * soit la décision de prix (ex. « défaut », « remboursement »).
 */
export const SITUATION_MATCH_MODES = ["any", "all"] as const;
export const situationMatchMode = z.enum(SITUATION_MATCH_MODES);
export type SituationMatchMode = z.infer<typeof situationMatchMode>;
export const SITUATION_RESPONSE_KINDS = ["template", "ai"] as const;
export const situationResponseKind = z.enum(SITUATION_RESPONSE_KINDS);
export type SituationResponseKind = z.infer<typeof situationResponseKind>;
export const SITUATION_DECISION_OVERRIDES = ["escalate"] as const;
export const situationDecisionOverride = z.enum(SITUATION_DECISION_OVERRIDES);
export type SituationDecisionOverride = z.infer<typeof situationDecisionOverride>;

export const keywordSituation = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  /** Mots ou expressions (2 à 60 caractères), normalisés à la comparaison. */
  keywords: z.array(z.string().trim().min(2).max(60)).min(1).max(20),
  matchMode: situationMatchMode.default("any"),
  response: z.object({
    kind: situationResponseKind.default("template"),
    /** Gabarit (variables {prenom}, {article}, {prix}) quand `kind` vaut « template ». */
    template: z.string().trim().max(600).optional(),
    tone: z.enum(["neutral", "friendly", "concise"]).optional(),
    /** Consigne du vendeur pour mon IA perso (ton, contenu), 300 caractères au plus. Jamais une décision de prix. */
    guidance: z.string().trim().max(300).optional(),
  }).default({}),
  decisionOverride: situationDecisionOverride.nullable().default(null),
  enabled: z.boolean().default(true),
});
export type KeywordSituation = z.infer<typeof keywordSituation>;
export type KeywordSituationInput = z.input<typeof keywordSituation>;

/**
 * Limites de Vinted sur la messagerie (contre-offres par conversation, durée d'une offre, délai entre
 * deux messages). Vinted ne publie aucune de ces trois valeurs (D66) : les valeurs par défaut sont
 * choisies par Selio (`source: "default_conservative"`, nom technique gardé) : 3 contre-offres, une offre
 * de 24 h (repère de sites tiers), 60 s entre deux messages ; origines dans `VINTED_RULE_SOURCES`
 * (vinted-rules.ts). Une mesure sur un vrai compte s'enregistre avec sa date (`source: "measured"`,
 * `measuredAt`) et passe avant ; protocole : `packages/domain/src/negotiation-limits.ts`, docs/NEGOCIATION.md.
 */
export const VINTED_LIMIT_SOURCES = ["default_conservative", "measured"] as const;
export const vintedLimitSource = z.enum(VINTED_LIMIT_SOURCES);
export type VintedLimitSource = z.infer<typeof vintedLimitSource>;

/** Les trois valeurs mesurables, avec leurs bornes (sans valeur par défaut : une mesure se saisit en entier). */
const vintedLimitValues = {
  /** Contre-offres qu'un vendeur peut envoyer dans une même conversation. */
  maxCounterOffersPerConversation: z.number().int().min(1).max(20),
  /** Durée pendant laquelle une offre envoyée reste valable (heures). */
  offerDurationHours: z.number().int().min(1).max(168),
  /** Délai minimal entre deux messages sortants dans une conversation (secondes). */
  minDelayBetweenMessagesSeconds: z.number().int().min(0).max(3600),
};

export const vintedLimits = z.object({
  /** Choisie par Selio : 3 contre-offres (aucun nombre officiel). */
  maxCounterOffersPerConversation: vintedLimitValues.maxCounterOffersPerConversation.default(3),
  /** 24 h : aucune durée officielle, repère de sites tiers (`VINTED_OFFER_VALIDITY_HOURS`). */
  offerDurationHours: vintedLimitValues.offerDurationHours.default(VINTED_OFFER_VALIDITY_HOURS),
  /** Choisi par Selio : 60 s (aucun délai officiel). */
  minDelayBetweenMessagesSeconds: vintedLimitValues.minDelayBetweenMessagesSeconds.default(60),
  /** Date de la dernière mesure sur un vrai compte (null : jamais mesuré). */
  measuredAt: isoDate.nullable().default(null),
  source: vintedLimitSource.default("default_conservative"),
});
export type VintedLimits = z.infer<typeof vintedLimits>;
/** Valeurs par défaut de Selio, tant qu'aucune mesure n'est enregistrée. */
export const VINTED_LIMITS_DEFAULTS: VintedLimits = vintedLimits.parse({});

/** Enregistrement d'une mesure (écran « Limites Vinted ») : les trois valeurs, obligatoires ; la source et la date sont fixées par le serveur. */
export const vintedLimitsMeasurementInput = z.object(vintedLimitValues);
export type VintedLimitsMeasurementInput = z.infer<typeof vintedLimitsMeasurementInput>;

/** Onglet Automatisation : messages, négociation, après-vente et stock automatique. */
/**
 * Messages aux favoris par type d'article (comme les règles de stock : type, homme ou femme) : message et remise
 * propres, ou aucun message pour ce type. Champ vide = réglage général. Résolution : `favoriteRuleFor` (@selio/domain).
 */
export const favoriteTypeRule = z.object({
  type: stockArticleType,
  audience: stockAudience.nullable().default(null),
  /** false : aucun message aux favoris pour ce type. */
  enabled: z.boolean().default(true),
  offerRate: rate.nullable().default(null),
  message: z.string().trim().min(1).max(600).nullable().default(null),
});
export type FavoriteTypeRule = z.infer<typeof favoriteTypeRule>;

export const automationSettings = z.object({
  /**
   * Messages aux favoris. Selio regarde les nouveaux favoris toutes les `cadenceMinutes` (5 par défaut,
   * 3 au moins), écrit `delayMinutes` après les avoir vus (0 : tout de suite), au plus
   * `maxMessagesPerBuyerPer24h` messages par acheteur sur 24 h (2 au plus), jamais quand une conversation
   * existe déjà sur cet article avec cet acheteur. L'offre ne descend jamais à plus de 40 % sous le prix
   * affiché (règle de Vinted) ni sous le plancher de l'article (`decideFavoriteMessage`, @selio/domain).
   * Valeurs et sources : vinted-rules.ts.
   */
  favorites: z.object({
    enabled: z.boolean().default(true),
    cadenceMinutes: z.number().int().min(FAVORITES_CADENCE_MINUTES_MIN).max(FAVORITES_CADENCE_MINUTES_MAX).default(FAVORITES_CADENCE_MINUTES_DEFAULT),
    delayMinutes: z.number().int().min(0).max(1440).default(0),
    /** Remise proposée avec le message (0 = message seul) ; jamais plus de 40 % à l'envoi. */
    offerRate: rate.default(0.1),
    message: message("Bonjour {prenom} ! J'ai vu que « {article} » vous plaît : je peux vous le laisser à {prix}, livraison rapide."),
    /** Un seul message par acheteur, quel que soit le nombre d'articles mis en favori. */
    onlyOncePerBuyer: z.boolean().default(false),
    maxMessagesPerBuyerPer24h: z.number().int().min(1).max(FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H).default(FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H),
    /**
     * Message de LOT : un acheteur qui aime plusieurs articles (message pas encore parti) reçoit UN message pour
     * tous, avec un prix de lot (somme des prix remisés, moins `extraRate`) et une seule livraison.
     */
    lot: z.object({
      enabled: z.boolean().default(true),
      extraRate: z.number().min(0).max(0.3).default(0.05),
      message: message("Bonjour {prenom} ! Je vois que vous aimez {articles} : je vous fais les {nombre} à {prix}, en une seule livraison (un seul port à payer)."),
    }).default({}),
    /** Règles par type d'article (doudoune femme, jean homme…) : une seule par type et public. */
    byType: z.array(favoriteTypeRule).max(STOCK_ARTICLE_TYPES.length * 3).default([])
      .refine((rules) => new Set(rules.map((r) => `${r.type}:${r.audience ?? ""}`)).size === rules.length, { message: "Une seule règle par type d'article et par public." }),
  }).default({}),
  autoReply: z.object({
    enabled: z.boolean().default(true),
    /** Réponses IA envoyées seules (sinon : brouillon à valider). */
    sendWithoutApproval: z.boolean().default(false),
    topics: z.object({
      availability: z.boolean().default(true),
      size: z.boolean().default(true),
      condition: z.boolean().default(true),
      shipping: z.boolean().default(true),
      bundle: z.boolean().default(true),
      photos: z.boolean().default(false),
    }).default({}),
    awayMessage: message("Merci pour votre message ! Je vous réponds dès demain matin."),
    /** Situations personnalisées par mots-clés (vide par défaut ; `SUGGESTED_KEYWORD_SITUATIONS` propose des exemples). */
    situations: z.array(keywordSituation).max(50).default([]),
  }).default({}),
  negotiation: negotiationAutomation.default({}),
  /**
   * Comptes concernés, par fonction (sélecteur de compte commun) : liste vide = tous les comptes Vinted connectés ;
   * sinon seuls les comptes cochés (`inAccountScope`, @selio/domain). Les comptes Perso ne le sont jamais.
   */
  scopes: z.object({
    favorites: z.array(id).max(50).default([]),
    negotiation: z.array(id).max(50).default([]),
    followUps: z.array(id).max(50).default([]),
    /** Gestion de stock intelligente (Agent A) : comptes dont les annonces sont suivies. */
    stock: z.array(id).max(50).default([]),
    /** Réponse automatique (réponses types et situations) : comptes sur lesquels Selio répond. */
    replies: z.array(id).max(50).default([]),
  }).default({}),
  /** Limites de Vinted : valeurs par défaut de Selio tant qu'aucune mesure n'est enregistrée. */
  vintedLimits: vintedLimits.default({}),
  afterSale: z.object({
    autoLabels: z.boolean().default(true),
    autoPrint: z.boolean().default(false),
    printer: z.string().trim().max(80).default(""),
    soldMessage: z.object({ enabled: z.boolean().default(true), text: message("Merci pour votre achat ! Je prépare votre colis, je vous l'envoie très vite.") }).default({}),
    completedMessage: z.object({ enabled: z.boolean().default(true), text: message("Merci d'avoir validé la commande, j'espère que l'article vous plaît ! À bientôt, abonnez-vous si vous voulez : j'en mettrai d'autres.") }).default({}),
    pickupReminder: z.object({ enabled: z.boolean().default(true), afterHours: z.number().int().min(1).max(168).default(24), text: message("Bonjour {prenom}, votre colis vous attend au point relais depuis hier : pensez à le récupérer !") }).default({}),
  }).default({}),
  /**
   * Stock auto : « Remettre en ligne les articles vendus ? » Quand un article COCHÉ (`itemIds`) se vend, Selio crée
   * aussitôt un nouvel article identique et le fait publier sur le même compte Vinted (`relistSoldTx`, @selio/core) ;
   * le nouvel article prend la place du vendu dans la liste, pour la vente suivante.
   */
  stock: z.object({
    enabled: z.boolean().default(false),
    /** Ancien réglage, sans effet (Selio ne suit pas de quantité) : conservé pour lire les réglages enregistrés. */
    onlyWithStock: z.boolean().default(true),
    /** Délai avant la publication du nouvel article (0 = tout de suite). */
    delayMinutes: z.number().int().min(0).max(1440).default(0),
    /** Comptes concernés (vide = tous les comptes Vinted connectés). */
    connectionIds: z.array(id).max(50).default([]),
    /** Articles à remettre en ligne dès qu'ils sont vendus. */
    itemIds: z.array(id).max(500).default([]),
  }).default({}),
});
export type AutomationSettings = z.infer<typeof automationSettings>;

export const notificationSettings = z.object({
  emailDigest: z.boolean().default(false),
  newMessage: z.boolean().default(true),
  automationFailure: z.boolean().default(true),
  connectionExpired: z.boolean().default(true),
  /** Vente sur une plateforme : annonces à retirer à la main sur les autres (synchronisation du stock, D67). */
  stockSync: z.boolean().default(true),
  /** Commande retournée ou remboursée : notification sur les appareils abonnés et email aux titulaires. */
  orderReturn: z.boolean().default(true),
  /** Vente (commande créée) : notification sur les appareils abonnés. */
  sale: z.boolean().default(true),
  /** Annonce publiée sur Vinted par l'extension (première publication, pas les republications). */
  listingPublished: z.boolean().default(true),
  /** Récap de la semaine (lundi matin) : notification sur les appareils abonnés et e-mail aux titulaires. */
  weeklyRecap: z.boolean().default(true),
  /**
   * E-mails de suivi (bêta), activés par défaut, désactivables ici : résumé du jour (envoyé seulement s'il
   * s'est passé quelque chose), alertes de réglage manquant (une par sujet et par 7 jours au plus),
   * planning des republications (prévues, puis toutes faites).
   */
  dailyDigestEmail: z.boolean().default(true),
  settingsAlertEmail: z.boolean().default(true),
  republicationEmail: z.boolean().default(true),
});

/**
 * Estimation des prix : partage des ventes de l'organisation avec la base de références commune.
 * DÉSACTIVÉ par défaut (accord explicite de l'organisation, à faire valider juridiquement, partie 7) :
 * activé, les ventes payées sont versées chaque nuit dans la base SANS donnée personnelle et servent
 * seulement à l'entraînement agrégé du modèle de prix (jamais montrées une à une à une autre
 * organisation) ; désactivé, les ventes déjà versées sont retirées de la base.
 */
export const pricingSettings = z.object({
  shareSales: z.boolean().default(false),
});
export type PricingSettings = z.infer<typeof pricingSettings>;

/**
 * Seuils de déclaration (§5.14) : à partir de 2026, les plateformes transmettent à l'administration
 * les vendeurs qui dépassent, sur l'année, 30 ventes OU 2 000 € encaissés. Selio informe quand on s'en
 * approche ; ce n'est jamais un conseil fiscal (« renseignez-vous auprès de l'administration »).
 * Paramétrables au cas où les seuils changent ; `year` : année d'entrée en vigueur des valeurs par défaut.
 */
export const DECLARATION_THRESHOLDS_2026 = { salesCount: 30, revenueCents: 200_000, year: 2026 } as const;
export const declarationThresholds = z.object({
  /** Alerte affichée dans les analyses et le tableau de bord. */
  enabled: z.boolean().default(true),
  salesCount: z.number().int().min(1).max(100_000).default(DECLARATION_THRESHOLDS_2026.salesCount),
  revenueCents: nonNegCents.min(100).default(DECLARATION_THRESHOLDS_2026.revenueCents),
  /** Part du seuil à partir de laquelle on prévient (0,8 = 80 %). */
  approachingRate: rate.min(0.1).max(0.99).default(0.8),
});
export type DeclarationThresholds = z.infer<typeof declarationThresholds>;

/**
 * Lots intelligents (§5.14) : propositions de lots à partir des signaux (même acheteur intéressé par
 * plusieurs articles, même marque et taille, articles anciens). Les remises de lot restent celles de
 * `automation.negotiation.lot` et ne descendent jamais sous le plancher de lot (somme des planchers).
 */
export const bundleSettings = z.object({
  enabled: z.boolean().default(true),
  /** Articles au plus dans une proposition. */
  maxItems: z.number().int().min(2).max(6).default(4),
  /** Un article est « ancien » au-delà de ce nombre de jours en ligne (sinon en stock). */
  staleAfterDays: z.number().int().min(7).max(365).default(60),
  /** Nombre d'articles d'un même acheteur à partir duquel on propose un lot. */
  sameBuyerMinItems: z.number().int().min(2).max(6).default(2),
  /** Propositions au plus par passage. */
  maxSuggestions: z.number().int().min(1).max(50).default(10),
});
export type BundleSettings = z.infer<typeof bundleSettings>;

export const orgSettings = z.object({
  currency: currency.default("EUR"),
  timezone: z.string().min(1).max(64).default("Europe/Paris"),
  locale: z.enum(["fr-FR"]).default("fr-FR"),
  margin: marginRules.default({}),
  ai: aiSettings.default({}),
  notifications: notificationSettings.default({}),
  buyerFees: buyerFees.default({}),
  autoBuy: autoBuySettings.default({}),
  radar: radarSettings.default({}),
  dressing: dressingSettings.default({}),
  studio: studioSettings.default({}),
  /** Gestion de stock intelligente (republication, baisse et hausse de prix), coupée par défaut. */
  stockAutopilot: stockAutopilotSettings.default({}),
  automation: automationSettings.default({}),
  pricing: pricingSettings.default({}),
  thresholds: declarationThresholds.default({}),
  bundles: bundleSettings.default({}),
  retentionDays: z.object({
    messages: z.number().int().min(30).max(3650).default(730),
    auditLogs: z.number().int().min(90).max(3650).default(365),
    aiRequests: z.number().int().min(7).max(730).default(90),
  }).default({}),
  onboarding: z.object({
    completedSteps: z.array(z.string().max(40)).default([]),
    dismissed: z.boolean().default(false),
  }).default({}),
});
export type OrgSettings = z.infer<typeof orgSettings>;

export const organization = z.object({
  id,
  name: z.string().trim().min(1).max(120),
  slug,
  settings: orgSettings.default({}),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Organization = z.infer<typeof organization>;

export const membership = z.object({
  id,
  orgId: id,
  userId: id,
  role,
  createdAt: isoDate,
});
export type Membership = z.infer<typeof membership>;

export const PLANS = ["free", "starter", "pro", "agence"] as const;
export const plan = z.enum(PLANS);
export type Plan = z.infer<typeof plan>;

/** Plans payants (ceux qu'un paiement peut ouvrir) ; « free » est l'accès de base sans abonnement. */
export const PAID_PLANS = ["starter", "pro", "agence"] as const;
export const paidPlan = z.enum(PAID_PLANS);
export type PaidPlan = z.infer<typeof paidPlan>;

/** Relance après 24 h sans réponse : absente, proposée (brouillon) ou automatique (via le Cloud). */
export const FOLLOW_UP_24H_MODES = ["none", "suggested", "auto"] as const;
export const followUp24hMode = z.enum(FOLLOW_UP_24H_MODES);
export type FollowUp24hMode = z.infer<typeof followUp24hMode>;

const quota = z.number().int().min(0);

/**
 * Quotas d'un plan. Les champs par filiale (Studio, Track, Cloud, relance) sont arrivés après
 * les premiers abonnements : ils sont optionnels à la lecture, avec 0 / false / « none » par
 * défaut, pour que le JSON `quotas` déjà en base reste lisible par le schéma. `quotasForPlan`
 * donne le jeu complet ; `resolveQuotas` remplace un ancien JSON par les quotas du plan.
 */
export const planQuotas = z.object({
  items: quota,
  aiRequestsPerMonth: quota,
  automationActionsPerDay: quota,
  connections: quota,
  members: quota,
  /** Selio Studio : annonces générées par mois (0 = Studio non inclus). */
  studioListingsPerMonth: quota.default(0),
  /** Selio Studio : photos portées par mois. */
  wornPhotosPerMonth: quota.default(0),
  /** Selio Track : filtres suivis en permanence. */
  trackFiltersFollowed: quota.default(0),
  /** Selio Track : scans de niche par mois. */
  trackScansPerMonth: quota.default(0),
  /** Selio Track : recherches par photo par mois. */
  trackPhotoSearchesPerMonth: quota.default(0),
  /** Selio Track : profondeur d'historique, en mois. */
  trackHistoryMonths: quota.default(0),
  /** Selio Cloud compris dans l'offre (sinon en option). */
  cloudIncluded: z.boolean().default(false),
  followUp24h: followUp24hMode.default("none"),
});
export type PlanQuotas = z.infer<typeof planQuotas>;
/** Forme acceptée en entrée (anciens JSON sans les champs par filiale). */
export type PlanQuotasInput = z.input<typeof planQuotas>;

/** Quotas par plan (partagés web, API, worker). */
export const PLAN_QUOTAS: Record<Plan, PlanQuotas> = {
  free: { items: 50, aiRequestsPerMonth: 50, automationActionsPerDay: 10, connections: 1, members: 1, studioListingsPerMonth: 0, wornPhotosPerMonth: 0, trackFiltersFollowed: 0, trackScansPerMonth: 0, trackPhotoSearchesPerMonth: 0, trackHistoryMonths: 0, cloudIncluded: false, followUp24h: "none" },
  starter: { items: 500, aiRequestsPerMonth: 300, automationActionsPerDay: 100, connections: 1, members: 1, studioListingsPerMonth: 0, wornPhotosPerMonth: 0, trackFiltersFollowed: 0, trackScansPerMonth: 0, trackPhotoSearchesPerMonth: 0, trackHistoryMonths: 0, cloudIncluded: false, followUp24h: "none" },
  pro: { items: 5000, aiRequestsPerMonth: 1500, automationActionsPerDay: 500, connections: 3, members: 3, studioListingsPerMonth: 20, wornPhotosPerMonth: 10, trackFiltersFollowed: 5, trackScansPerMonth: 10, trackPhotoSearchesPerMonth: 30, trackHistoryMonths: 3, cloudIncluded: false, followUp24h: "suggested" },
  agence: { items: 20000, aiRequestsPerMonth: 5000, automationActionsPerDay: 2000, connections: 10, members: 10, studioListingsPerMonth: 60, wornPhotosPerMonth: 30, trackFiltersFollowed: 25, trackScansPerMonth: 50, trackPhotoSearchesPerMonth: 150, trackHistoryMonths: 12, cloudIncluded: true, followUp24h: "auto" },
};

export function isPlan(value: unknown): value is Plan {
  return typeof value === "string" && (PLANS as readonly string[]).includes(value);
}

/** Jeu complet de quotas d'un plan (copie) ; un plan inconnu reçoit l'accès de base. */
export function quotasForPlan(plan: Plan | string): PlanQuotas {
  return { ...PLAN_QUOTAS[isPlan(plan) ? plan : "free"] };
}

/** Complète un JSON de quotas (ancien abonnement) avec les valeurs par défaut des champs manquants. */
export function completeQuotas(raw: PlanQuotasInput): PlanQuotas {
  return planQuotas.parse(raw);
}

/**
 * Un JSON de quotas est « ancien » s'il date d'avant les offres 1/3/10 (semaine 1) : il n'a pas
 * les champs par filiale. Ses valeurs (3 000 réponses, 5 comptes, 10 membres pour l'ancien Pro)
 * ne correspondent plus à aucune offre et ne valent pas « sur mesure » : on repart du plan.
 */
export function isLegacyQuotas(raw: unknown): boolean {
  return typeof raw === "object" && raw !== null && !("studioListingsPerMonth" in raw);
}

/**
 * Quotas effectifs d'un abonnement : le JSON stocké s'il est complet (devis sur mesure compris),
 * ceux du plan s'il est ancien ou illisible. La migration 0008 réécrit les anciens JSON en base ;
 * cette fonction protège aussi les lignes qu'elle n'aurait pas vues (fixtures, insertions directes).
 */
export function resolveQuotas(plan: Plan | string, raw: unknown): PlanQuotas {
  if (isLegacyQuotas(raw)) return quotasForPlan(plan);
  const parsed = planQuotas.safeParse(raw);
  return parsed.success ? parsed.data : quotasForPlan(plan);
}

export const SUBSCRIPTION_STATUSES = ["none", "trialing", "active", "past_due", "canceled", "incomplete"] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

/**
 * Fournisseurs de paiement : « none » (aucun paiement réel, essai ou accès de base) et Stripe. Revolut a été
 * retiré : la migration 0033 ramène ses lignes à « none » (carte oubliée, à ressaisir chez Stripe).
 */
export const SUBSCRIPTION_PROVIDERS = ["none", "stripe"] as const;
export const subscriptionProvider = z.enum(SUBSCRIPTION_PROVIDERS);
export type SubscriptionProvider = z.infer<typeof subscriptionProvider>;

/** Périodicité de l'abonnement : au mois, ou à l'année (10 mois payés sur 12). */
export const BILLING_CYCLES = ["monthly", "yearly"] as const;
export const billingCycle = z.enum(BILLING_CYCLES);
export type BillingCycle = z.infer<typeof billingCycle>;

/**
 * Essai gratuit : un seul choix, 14 jours, avec toutes les fonctions et limites du plan Pro.
 * La carte est enregistrée dès le début (`subscription.cardOnFile`) et rien n'est débité
 * avant la fin de l'essai. Les anciennes durées (7 et 30 jours, offre Découverte) ne sont
 * plus proposées : un client web pas encore mis à jour qui les envoie est ramené à 14 jours.
 */
export const TRIAL_DAYS = 14;
export const TRIAL_DAYS_OPTIONS = [TRIAL_DAYS] as const;
export type TrialDays = (typeof TRIAL_DAYS_OPTIONS)[number];
export const DEFAULT_TRIAL_DAYS: TrialDays = TRIAL_DAYS;
export const TRIAL_PLAN: Plan = "pro";
/** Anciennes durées encore tolérées en entrée (ramenées à 14). */
export const LEGACY_TRIAL_DAYS = [7, 30] as const;
export const trialDays = z.preprocess(
  (v) => ((LEGACY_TRIAL_DAYS as readonly number[]).includes(v as number) ? TRIAL_DAYS : v),
  z.literal(TRIAL_DAYS),
);

export const subscription = z.object({
  id,
  orgId: id,
  plan: plan.default("free"),
  status: z.enum(SUBSCRIPTION_STATUSES).default("none"),
  provider: subscriptionProvider.default("none"),
  externalRef: z.string().max(120).nullable().default(null),
  currentPeriodEnd: isoDate.nullable().default(null),
  quotas: planQuotas,
  /** Carte enregistrée chez le fournisseur de paiement (demandée dès l'essai, rien débité avant la fin). */
  cardOnFile: z.boolean().default(false),
  /** Résiliation demandée : l'abonnement s'arrête à la fin de la période en cours. */
  cancelAtPeriodEnd: z.boolean().default(false),
  /** Mode test de Stripe (clé sk_test_…) tant que le passage en réel n'est pas volontaire. */
  testMode: z.boolean().default(true),
  /** Identifiant du moyen de paiement enregistré chez Stripe (`pm_…`) ; jamais le numéro de carte. */
  paymentMethodId: z.string().max(120).nullable().default(null),
  /** Identifiant du client chez Stripe (`cus_…`, créé au premier paiement Stripe). Jamais une donnée de carte. */
  stripeCustomerId: z.string().max(120).nullable().default(null),
  cycle: billingCycle.default("monthly"),
  /** Offre choisie pour le prochain renouvellement (changement d'offre, ou offre retenue pendant l'essai). */
  pendingPlan: plan.nullable().default(null),
  /** Débits échoués sur l'échéance en cours (0 quand le dernier débit a réussi). */
  chargeAttempts: z.number().int().min(0).default(0),
  /** Prochaine tentative de débit après un échec (J+1, J+3, J+7 après l'échéance). */
  nextChargeAt: isoDate.nullable().default(null),
  /** Motif du dernier échec de débit, sans donnée de carte. */
  lastChargeError: z.string().max(500).nullable().default(null),
  /** Après le retour à l'accès de base : les données sont conservées jusqu'à cette date. */
  dataRetentionUntil: isoDate.nullable().default(null),
  /**
   * Accès offert par l'équipe Selio (Selio Admin) : plan payant actif sans débit jusqu'à cette date
   * (GRANT_NO_END : sans fin, réservé à l'équipe Selio). Absent ou null : pas d'accès offert.
   */
  grantedUntil: isoDate.nullable().optional(),
  /**
   * Paiement simulé (Stripe pas encore configuré, ou PAYMENT_MODE=simulated) : date à laquelle le client a
   * confirmé son offre SANS carte. Aucune commande, aucun débit. Quand Stripe sera configuré, la même
   * organisation verra « Enregistrer votre carte » avant la fin de son essai (aucune migration manuelle).
   */
  simulatedCheckoutAt: isoDate.nullable().optional(),
  /**
   * Essai terminé alors que le paiement n'était pas encore activé : accès de base, « en attente du paiement »,
   * depuis cette date. Effacé dès qu'un paiement, une prolongation d'essai ou un accès offert reprend la main.
   */
  awaitingPaymentSince: isoDate.nullable().optional(),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type Subscription = z.infer<typeof subscription>;

/**
 * Compteurs d'utilisation. Les compteurs par filiale (Studio, Track, Cloud) sont remis à zéro
 * le 1er du mois (UTC), comme les requêtes IA.
 */
export const USAGE_EVENT_KINDS = [
  "ai.request",
  "automation.action",
  "connector.sync",
  "export.csv",
  "extension.capture",
  "studio.listing",
  "studio.worn_photo",
  "track.scan",
  /** Recherche sur internet de l'assistant (Groq, quota par jour). */
  "web.search",
  "track.photo_search",
  /**
   * Empreinte de filtre Track retirée (filtre supprimé, ou critères changés) : sert au rythme des
   * lectures (une empreinte retirée garde sa place 2 h), jamais facturé.
   */
  "track.filter_change",
  "cloud.action",
] as const;
export const usageEventKind = z.enum(USAGE_EVENT_KINDS);
export type UsageEventKind = z.infer<typeof usageEventKind>;

export const usageEvent = z.object({
  id,
  orgId: id,
  kind: usageEventKind,
  quantity: z.number().int().min(1).default(1),
  meta: z.record(z.unknown()).default({}),
  createdAt: isoDate,
});
export type UsageEvent = z.infer<typeof usageEvent>;

export const auditLog = z.object({
  id,
  orgId: id.nullable().default(null),
  actorUserId: id.nullable().default(null),
  action: z.string().min(1).max(80),
  targetType: z.string().max(40).nullable().default(null),
  targetId: id.nullable().default(null),
  meta: z.record(z.unknown()).default({}),
  ip: z.string().max(64).nullable().default(null),
  createdAt: isoDate,
});
export type AuditLog = z.infer<typeof auditLog>;

/** Longueurs maximales des noms saisis (mêmes bornes que la base et que l'affichage). */
export const DISPLAY_NAME_MAX = 80;
export const ORG_NAME_MAX = 120;

export const registerInput = z.object({
  email,
  password: z.string().min(10).max(200),
  /** Nom affiché (80 caractères) et nom de l'organisation (120) : au moins un caractère visible, sans caractère de contrôle. */
  displayName: nameText(DISPLAY_NAME_MAX),
  orgName: nameText(ORG_NAME_MAX),
  /** Durée de l'essai : 14 jours (seul choix ; 7 et 30 envoyés par d'anciens clients sont ramenés à 14). */
  trialDays: trialDays.default(DEFAULT_TRIAL_DAYS),
  /**
   * Code de parrainage saisi (facultatif, forme libre : « ab3-k7q »). Jamais bloquant : un code vide, mal
   * formé, inconnu ou désactivé est ignoré avec un message (`referral.applyCodeAtSignup`).
   */
  referralCode: z.string().trim().max(32).optional(),
});
export const loginInput = z.object({ email, password: z.string().min(1).max(200) });

export const orgUpdate = z.object({
  name: nameText(ORG_NAME_MAX).optional(),
  settings: orgSettings.partial().optional(),
});
/**
 * Invitation d'un membre : tous les rôles d'équipe sauf le titulaire, qui ne s'attribue pas par invitation
 * (un administrateur ne peut jamais l'attribuer ; le titulaire nomme un autre titulaire par changement de rôle).
 */
export const inviteInput = z.object({ email, role });

/**
 * Réponse d'une invitation (POST /api/org/members) : le membre, et le lien d'invitation à copier quand le
 * compte vient d'être créé pour l'occasion (l'email peut ne pas partir : fournisseur « noop »). Pour une
 * personne qui a DÉJÀ un compte Selio, aucun lien n'est rendu (il permettrait de choisir son mot de passe) :
 * elle est ajoutée tout de suite et retrouve l'organisation dans son sélecteur à sa prochaine connexion.
 */
export interface InviteOutcome {
  /** Lien `/invitation?token=…` (7 jours, usage unique) ; null pour un compte existant. */
  link: string | null;
  expiresAt: string | null;
  existingAccount: boolean;
  /** Vrai seulement si un email est réellement parti (SMTP) ; faux en « noop ». */
  emailDelivered: boolean;
}
