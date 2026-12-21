import { z } from "zod";
import { id, isoDate } from "./common";
import type { InventoryItem } from "./inventory";

/**
 * Gestion de stock intelligente : le pilote automatique du stock en ligne.
 *
 * - Republication : une annonce en ligne depuis N jours (réglage « Republier après » du Dressing
 *   intelligent, éventuellement par type d'article) est remise en tête des nouveautés, selon l'une des
 *   8 recettes de republication ou un calendrier manuel.
 * - Baisse de prix : après N jours sans activité (aucune offre, peu de favoris), le prix baisse d'un pas,
 *   jamais sous le prix plancher.
 * - Hausse de prix : beaucoup de favoris ou de vues et aucune offre → le prix monte d'un pas, plafonné.
 *
 * Les baisses et hausses s'appuient sur les ventes comparables relevées sur Vinted par Selio Track et
 * notre modèle de prix (jamais sur « tout Vinted »). Republier ou changer un prix SUR VINTED est une
 * « action lourde » : elle n'a lieu que si le serveur l'autorise (CLOUD_HEAVY_ACTIONS, fermé par défaut) ;
 * sinon la décision attend, avec un statut clair, dans le journal.
 */

// ---------------------------------------------------------------- types d'article

/** Types d'article réglables un par un (détectés d'après le titre, puis la catégorie de l'article). */
export const STOCK_ARTICLE_TYPES = [
  "doudoune", "manteau", "veste", "pull", "sweat", "tshirt", "chemise", "robe", "jupe",
  "jean", "jogging", "pantalon", "short", "chaussures", "sac", "accessoire", "maison", "high_tech", "autre",
] as const;
export const stockArticleType = z.enum(STOCK_ARTICLE_TYPES);
export type StockArticleType = z.infer<typeof stockArticleType>;

export const STOCK_ARTICLE_TYPE_LABELS: Record<StockArticleType, string> = {
  doudoune: "Doudoune",
  manteau: "Manteau",
  veste: "Veste",
  pull: "Pull, gilet",
  sweat: "Sweat",
  tshirt: "T-shirt, top",
  chemise: "Chemise",
  robe: "Robe",
  jupe: "Jupe",
  jean: "Jean",
  jogging: "Jogging",
  pantalon: "Pantalon",
  short: "Short",
  chaussures: "Chaussures",
  sac: "Sac",
  accessoire: "Accessoire",
  maison: "Maison",
  high_tech: "High-tech",
  autre: "Autre",
};

/**
 * Public d'un article (homme ou femme, d'après la catégorie de l'article) : une règle peut viser « Jean homme »
 * et « Jean femme » séparément. null : tous les publics.
 */
export const STOCK_AUDIENCES = ["men", "women"] as const;
export const stockAudience = z.enum(STOCK_AUDIENCES);
export type StockAudience = z.infer<typeof stockAudience>;
export const STOCK_AUDIENCE_LABELS: Record<StockAudience, string> = { men: "Homme", women: "Femme" };

/** « Jean · Femme », « Doudoune » (tous publics). */
export function stockRuleLabel(type: StockArticleType, audience: StockAudience | null | undefined): string {
  return audience ? `${STOCK_ARTICLE_TYPE_LABELS[type]} · ${STOCK_AUDIENCE_LABELS[audience]}` : STOCK_ARTICLE_TYPE_LABELS[type];
}

/** Réglage propre à un type d'article (et éventuellement à un public) : une valeur nulle reprend le réglage général. */
export const stockTypeRule = z.object({
  type: stockArticleType,
  /** Homme ou femme ; null : tous les publics de ce type. */
  audience: stockAudience.nullable().default(null),
  /** Republier après N jours en ligne. */
  republishAfterDays: z.number().int().min(1).max(90).nullable().default(null),
  /** Baisser après N jours sans activité. */
  dropAfterDays: z.number().int().min(1).max(180).nullable().default(null),
  /** Pas de baisse (0,05 = −5 %). */
  dropRate: z.number().min(0.01).max(0.3).nullable().default(null),
  /** Hausse autorisée pour ce type (null : réglage général). */
  raise: z.boolean().nullable().default(null),
});
export type StockTypeRule = z.infer<typeof stockTypeRule>;

// ---------------------------------------------------------------- recettes de republication

/**
 * « moments_journee » (D83) : la seule recette proposée à l'écran, les 4 meilleurs moments de la journée, tous les
 * jours. Les autres restent lisibles (anciens réglages) et sont ramenées à « moments_journee » à la lecture.
 */
export const REPUBLISH_RECIPE_IDS = ["moments_journee", "soiree_semaine", "dimanche_soir", "pause_dejeuner", "favoris_dabord", "douceur", "week_end", "relance_petit_prix", "vos_heures"] as const;
export const republishRecipeId = z.enum(REPUBLISH_RECIPE_IDS);
export type RepublishRecipeId = z.infer<typeof republishRecipeId>;

/**
 * Recettes accessibles par offre : 2 en Starter, 4 en Pro, 8 en Agence (« à confirmer »). PAS appliqué
 * pendant la bêta : les 8 recettes sont ouvertes à tous (`REPUBLISH_RECIPES_ENFORCED` faux).
 */
export const REPUBLISH_RECIPES_BY_PLAN = { free: 2, starter: 2, pro: 4, agence: 8 } as const;
export const REPUBLISH_RECIPES_ENFORCED = false;

export const REPUBLISH_MODES = ["recipe", "manual"] as const;
export const MANUAL_FREQUENCIES = ["every_n_days", "weekly"] as const;

// ---------------------------------------------------------------- réglages

export const stockAutopilotSettings = z.object({
  /** Interrupteur général : désactivé par défaut. */
  enabled: z.boolean().default(false),
  /**
   * Prix gérés par l'IA (décision du 11 décembre 2026) : hausses et baisses décidées par Selio avec des réglages
   * fixes (`AI_PRICE_RULES`), au plus une fois tous les 3 à 5 jours par annonce. Vrai par défaut ; faux = aucun
   * changement de prix automatique (le vendeur change ses prix à la main, depuis Vinted).
   */
  priceAi: z.boolean().default(true),
  republish: z.object({
    enabled: z.boolean().default(true),
    mode: z.enum(REPUBLISH_MODES).default("recipe"),
    recipeId: republishRecipeId.default("moments_journee"),
    /**
     * Prix à la republication (D88, activé par défaut depuis D89) : vrai, l'IA analyse chaque article et décide la
     * baisse (0 à 30 %, jamais sous le plancher) ; faux, l'annonce est toujours republiée au même prix.
     */
    aiPrice: z.boolean().default(true),
    /** Calendrier manuel (mode « manual ») : tous les N jours, ou chaque semaine tel jour, à telle heure. */
    manual: z.object({
      frequency: z.enum(MANUAL_FREQUENCIES).default("weekly"),
      everyDays: z.number().int().min(1).max(30).default(7),
      /** 0 = dimanche … 6 = samedi. */
      weekday: z.number().int().min(0).max(6).default(0),
      hour: z.number().int().min(6).max(22).default(19),
      maxPerDay: z.number().int().min(1).max(20).default(8),
    }).default({}),
  }).default({}),
  priceDrop: z.object({
    enabled: z.boolean().default(true),
    /** Jours sans activité (aucune offre, moins de `maxFavorites` favoris) avant une baisse. */
    afterDays: z.number().int().min(1).max(180).default(14),
    /** Pas de baisse : 0,05 = −5 %. */
    rate: z.number().min(0.01).max(0.3).default(0.05),
    /** Au-delà de ce nombre de favoris, l'annonce « vit » : pas de baisse. */
    maxFavorites: z.number().int().min(0).max(100).default(2),
  }).default({}),
  priceRaise: z.object({
    enabled: z.boolean().default(false),
    /** Favoris à partir desquels l'annonce est très demandée (sans offre). */
    minFavorites: z.number().int().min(1).max(500).default(8),
    /** Ou vues à partir desquelles elle l'est. */
    minViews: z.number().int().min(10).max(100_000).default(150),
    /** Jours en ligne minimum avant une hausse. */
    minDaysOnline: z.number().int().min(1).max(60).default(3),
    /** Pas de hausse : 0,05 = +5 %. */
    rate: z.number().min(0.01).max(0.2).default(0.05),
    /** Hausse totale au plus, depuis le prix d'avant la première hausse : 0,15 = +15 %. */
    maxTotalRate: z.number().min(0.01).max(0.5).default(0.15),
    /** Jours entre deux hausses d'une même annonce. */
    everyDays: z.number().int().min(1).max(60).default(7),
  }).default({}),
  /** Réglages par type d'article (tableau « Type d'article | Republier après | Baisse | Hausse »). */
  byType: z.array(stockTypeRule).max(STOCK_ARTICLE_TYPES.length * 3).refine((l) => new Set(l.map((r) => `${r.type}:${r.audience ?? ""}`)).size === l.length, "Catégorie en double").default([]),
});
export type StockAutopilotSettings = z.infer<typeof stockAutopilotSettings>;
export const STOCK_AUTOPILOT_DEFAULTS: StockAutopilotSettings = stockAutopilotSettings.parse({});

/** Modification des réglages (PATCH /api/stock-autopilot) : réglages complets + délai général de republication du Dressing. */
export const stockAutopilotUpdate = z.object({
  settings: stockAutopilotSettings,
  republishAfterDays: z.number().int().min(1).max(90).optional(),
});
export type StockAutopilotUpdate = z.input<typeof stockAutopilotUpdate>;

// ---------------------------------------------------------------- journal

export const STOCK_EVENT_KINDS = ["republish", "price_drop", "price_raise", "settings", "run"] as const;
export const stockEventKind = z.enum(STOCK_EVENT_KINDS);
export type StockEventKind = z.infer<typeof stockEventKind>;
export const STOCK_EVENT_KIND_LABELS: Record<StockEventKind, string> = {
  republish: "Republication",
  price_drop: "Baisse de prix",
  price_raise: "Hausse de prix",
  settings: "Réglages",
  run: "Passage",
};

/**
 * planned : prévue (tâche créée, heure fixée) ; waiting : décidée mais en attente (action lourde non ouverte,
 * aucun compte capable de l'exécuter) ; done : faite ; skipped : écartée (plancher, plafond…) ; failed : échec ;
 * cancelled : annulée (annonce vendue, retirée, gestion coupée).
 */
export const STOCK_EVENT_STATUSES = ["planned", "waiting", "done", "skipped", "failed", "cancelled"] as const;
export const stockEventStatus = z.enum(STOCK_EVENT_STATUSES);
export type StockEventStatus = z.infer<typeof stockEventStatus>;
export const STOCK_EVENT_STATUS_LABELS: Record<StockEventStatus, string> = {
  planned: "Prévue",
  waiting: "En attente",
  done: "Faite",
  skipped: "Écartée",
  failed: "Échec",
  cancelled: "Annulée",
};

export const stockEvent = z.object({
  id,
  orgId: id,
  itemId: id.nullable().default(null),
  kind: stockEventKind,
  status: stockEventStatus,
  title: z.string().max(300),
  reason: z.string().max(1000).default(""),
  fromCents: z.number().int().nullable().default(null),
  toCents: z.number().int().nullable().default(null),
  scheduledFor: isoDate.nullable().default(null),
  executedAt: isoDate.nullable().default(null),
  jobId: id.nullable().default(null),
  dedupeKey: z.string().max(200).nullable().default(null),
  detail: z.record(z.unknown()).default({}),
  createdAt: isoDate,
  updatedAt: isoDate,
});
export type StockEvent = z.infer<typeof stockEvent>;

export const stockEventQuery = z.object({
  kind: stockEventKind.optional(),
  status: stockEventStatus.optional(),
  itemId: id.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type StockEventQuery = z.input<typeof stockEventQuery>;

/** Texte de transparence affiché partout où une baisse ou une hausse est proposée (règle d'honnêteté). */
export const STOCK_PRICE_DATA_NOTICE = "Les baisses et les hausses s'appuient sur les ventes comparables relevées sur Vinted par Selio Track et notre modèle de prix, ainsi que sur les statistiques de vos annonces (vues, favoris, offres). Jamais sous votre prix plancher.";

/**
 * Changements de prix sur Vinted par pourcentage (hausse de +5 % de la gestion de stock, « Hausse » / « Baisse » de
 * l'extension) : OUVERTS (« ouvrir toutes les vannes », décision d'Ibrahim du 13 décembre 2026, D97, qui rouvre ce que
 * D87 avait fermé). Faits par l'extension dans le Chrome du vendeur, jamais sous le prix plancher. Refermer : `false`.
 */
export const VINTED_PRICE_CHANGES_OPEN: boolean = true;
/**
 * Retrait automatique sur Vinted d'une annonce vendue sur un autre canal (Selio Cloud, « masquer l'annonce ») :
 * OUVERT (D97, rouvre ce que D89 avait fermé), seulement avec les actions lourdes ouvertes (CLOUD_HEAVY_ACTIONS).
 * Refermer : `false`.
 */
export const SOLD_ELSEWHERE_AUTO_REMOVAL_OPEN: boolean = true;
export const VINTED_PRICE_CHANGES_CLOSED_TEXT = "Selio ne change pas les prix sur Vinted (décision du 5 décembre) : changez-le vous-même sur Vinted si besoin. La republication, elle, est ouverte.";

/** Statut d'attente d'une action lourde (republication ou prix sur Vinted) quand le serveur ne l'autorise pas. */
export const STOCK_HEAVY_WAITING = "En attente : republier ou changer un prix sur Vinted est une action lourde, pas encore ouverte sur le serveur. Rien n'est fait sur Vinted tant qu'elle n'est pas ouverte ; vous pouvez le faire à la main depuis le Dressing intelligent.";

// ---------------------------------------------------------------- vue d'ensemble

export interface StockMissingSetting {
  /** Clé stable (déduplication des alertes : une par sujet et par 7 jours). */
  key: "floor_prices" | "no_thresholds" | "no_vinted_account" | "no_executor" | "no_market_data" | "nothing_enabled";
  title: string;
  detail: string;
  /** Lien relatif dans l'application. */
  to: string;
  /** Nombre d'articles concernés, s'il y a lieu. */
  count?: number;
}

/** Une recette telle qu'affichée : réglages, et si elle est appuyée par nos données ou un réglage recommandé. */
export interface RepublishRecipeView {
  id: RepublishRecipeId;
  name: string;
  summary: string;
  windowsLabel: string;
  spacingMinutes: number;
  maxPerDay: number;
  orderLabel: string;
  priceAdjustRate: number;
  refreshTitle: boolean;
  rotatePhotos: boolean;
  /** « data » : « Les meilleurs réglages selon nos données » ; « recommended » : « Réglages recommandés ». */
  evidence: "data" | "recommended";
  evidenceNote: string;
  /** Offre minimale une fois les recettes réparties par offre (non appliqué pendant la bêta). */
  planHint: string;
}

/** Ligne du tableau « Type d'article | Republier après | Baisse | Hausse » (réglage effectif et annonces concernées). */
export interface StockTypeRow {
  type: StockArticleType;
  /** Homme ou femme (catégorie de l'article) ; null : article sans public (sac, maison…). */
  audience: StockAudience | null;
  label: string;
  /** Annonces en ligne de ce type. */
  listed: number;
  /** Annonces de ce type à republier aujourd'hui. */
  due: number;
  republishAfterDays: number;
  dropAfterDays: number;
  dropRate: number;
  raise: boolean;
  /** Réglé spécialement pour ce type (sinon : réglages généraux). */
  custom: boolean;
}

/** GET /api/stock-autopilot : réglages, état et ce qui alimente l'écran. */
export interface StockAutopilotOverview {
  settings: StockAutopilotSettings;
  /** Délai général « Republier après » (partagé avec le Dressing intelligent). */
  republishAfterDays: number;
  /** Actions lourdes (republier, changer un prix sur Vinted) autorisées par le serveur. */
  heavyActionsEnabled: boolean;
  types: StockTypeRow[];
  missing: StockMissingSetting[];
  recipes: RepublishRecipeView[];
  /** Annonce de l'utilisateur pour l'aperçu avant / après (null : carte « Exemple » neutre). */
  sampleItem: InventoryItem | null;
  counts: { listed: number; toRepublish: number; planned: number; waiting: number; doneLast7Days: number };
  lastRunAt: string | null;
  priceNotice: string;
}

export interface StockRunSummary {
  evaluated: number;
  created: number;
  planned: number;
  waiting: number;
  skipped: number;
  cancelled: number;
  reconciled: number;
}

/**
 * Bêta : aucune limite visible pour l'IA ni les automatisations. Si un plafond technique interne est atteint
 * (anti-abus), l'utilisateur lit seulement ce message neutre ; le code d'erreur reste « quota_exceeded ».
 */
export const AI_BUSY_MESSAGE = "Réessayez dans un instant : l'assistant est très demandé.";
