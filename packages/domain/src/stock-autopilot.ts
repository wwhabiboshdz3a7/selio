import {
  REPUBLISH_RECIPES_BY_PLAN, stockRuleLabel,
  type InventoryItem, type RepublishRecipeId, type RepublishRecipeView, type StockArticleType, type StockAudience, type StockAutopilotSettings, type StockMissingSetting,
} from "@selio/contracts";
import { daysOnline } from "./online";
import { simplifyText } from "./studio";
import { localDayKey, localParts } from "./time";

/**
 * Gestion de stock intelligente : moteur pur et déterministe (aucune base, aucun réseau).
 *
 * - `articleTypeOf` : type d'article d'après le titre, puis la catégorie ;
 * - `effectiveRules` : réglage général, ou réglage du type d'article quand il est renseigné ;
 * - `evaluateStockItems` : décisions du jour (republier, baisser, monter), avec leur clé d'idempotence ;
 * - `planRepublications` : heures de republication selon une recette (créneaux, espacement, plafond du jour) ;
 * - `checkStockSettings` : réglages manquants (alertes « sans ce réglage, la gestion n'est pas optimale ») ;
 * - `buildDailyDigest` : résumé du jour par e-mail, ou null s'il ne s'est rien passé.
 *
 * Garde-fous fixes, quelle que soit la recette : 20 republications par jour au plus et 10 minutes au moins
 * entre deux, jamais sous le prix plancher, jamais de baisse sans plancher, jamais de hausse sans référence
 * de marché (ventes comparables relevées par Selio Track, modèle de prix).
 */

// ---------------------------------------------------------------- types d'article

const TYPE_KEYWORDS: { type: StockArticleType; kw: string[] }[] = [
  { type: "doudoune", kw: ["doudoune", "puffer", "down jacket"] },
  { type: "manteau", kw: ["manteau", "parka", "trench", "caban", "coat"] },
  { type: "veste", kw: ["veste", "blouson", "blazer", "jacket", "perfecto", "coupe vent"] },
  { type: "jogging", kw: ["jogging", "jogger", "survetement", "pantalon de survetement"] },
  { type: "sweat", kw: ["sweat", "hoodie", "sweatshirt", "polaire"] },
  { type: "pull", kw: ["pull", "gilet", "cardigan", "pullover", "maille", "col roule"] },
  // T-shirt avant chemise : « t-shirt » contient « shirt ».
  { type: "tshirt", kw: ["t shirt", "tshirt", "tee shirt", "tee", "top", "debardeur", "polo", "maillot", "crop top"] },
  { type: "chemise", kw: ["chemise", "chemisier", "blouse", "shirt"] },
  { type: "robe", kw: ["robe", "combinaison", "dress"] },
  { type: "jupe", kw: ["jupe", "skirt"] },
  { type: "jean", kw: ["jean", "jeans", "denim"] },
  { type: "short", kw: ["short", "bermuda"] },
  { type: "pantalon", kw: ["pantalon", "chino", "legging", "cargo", "trousers", "pants"] },
  { type: "chaussures", kw: ["chaussure", "basket", "sneaker", "bottine", "boots", "botte", "sandale", "escarpin", "mocassin", "derby", "espadrille"] },
  { type: "sac", kw: ["sac", "cabas", "pochette", "sacoche", "besace", "bag"] },
  { type: "accessoire", kw: ["ceinture", "echarpe", "foulard", "bonnet", "casquette", "chapeau", "lunettes", "montre", "bijou", "collier", "bracelet", "gants", "cravate"] },
];

/** Type d'article : mot entier du titre (singulier ou pluriel), sinon la catégorie de l'article. */
export function articleTypeOf(item: Pick<InventoryItem, "title" | "category">): StockArticleType {
  const text = ` ${simplifyText(item.title ?? "")} `;
  const has = (k: string) => {
    const w = simplifyText(k);
    return text.includes(` ${w} `) || text.includes(` ${w}s `) || text.includes(` ${w}x `);
  };
  for (const t of TYPE_KEYWORDS) if (t.kw.some(has)) return t.type;
  switch (item.category) {
    case "shoes": return "chaussures";
    case "bags": return "sac";
    case "accessories": return "accessoire";
    case "home": return "maison";
    case "electronics": return "high_tech";
    default: return "autre";
  }
}

/** Public d'un article d'après sa catégorie : homme, femme, ou aucun (enfant, maison, accessoires…). */
export function audienceOf(item: Pick<InventoryItem, "category">): StockAudience | null {
  return item.category === "men" ? "men" : item.category === "women" ? "women" : null;
}

/**
 * Délai de republication suggéré par type (republications préfaites) : les pièces de saison et très
 * recherchées tournent vite, les basiques plus lentement. Point de départ, à ajuster par le vendeur.
 */
export const SUGGESTED_REPUBLISH_DAYS: Record<StockArticleType, number> = {
  doudoune: 7, manteau: 7, veste: 10, pull: 10, sweat: 10, tshirt: 14, chemise: 14, robe: 10, jupe: 14,
  jean: 14, jogging: 14, pantalon: 14, short: 14, chaussures: 10, sac: 14, accessoire: 21, maison: 21, high_tech: 14, autre: 14,
};

export interface EffectiveStockRules {
  type: StockArticleType;
  republishAfterDays: number;
  dropAfterDays: number;
  dropRate: number;
  raise: boolean;
  /** Vrai si au moins une valeur vient du réglage du type d'article. */
  custom: boolean;
}

/**
 * Réglages appliqués à un type d'article et à un public : valeur de la règle « type + public » (Jean · Femme),
 * sinon de la règle du type pour tous les publics (Jean), sinon les réglages généraux. Champ par champ.
 */
export function effectiveRules(settings: StockAutopilotSettings, baseRepublishAfterDays: number, type: StockArticleType, audience: StockAudience | null = null): EffectiveStockRules {
  const exact = audience ? settings.byType.find((r) => r.type === type && r.audience === audience) : undefined;
  const generic = settings.byType.find((r) => r.type === type && !r.audience);
  const pick = <K extends "republishAfterDays" | "dropAfterDays" | "dropRate" | "raise">(k: K) => exact?.[k] ?? generic?.[k] ?? null;
  const used = [exact, generic].filter((t): t is NonNullable<typeof t> => !!t);
  return {
    type,
    republishAfterDays: pick("republishAfterDays") ?? baseRepublishAfterDays,
    dropAfterDays: pick("dropAfterDays") ?? settings.priceDrop.afterDays,
    dropRate: pick("dropRate") ?? settings.priceDrop.rate,
    raise: pick("raise") ?? settings.priceRaise.enabled,
    custom: used.some((t) => t.republishAfterDays !== null || t.dropAfterDays !== null || t.dropRate !== null || t.raise !== null),
  };
}

/**
 * Ligne de la vue « par catégorie » d'un article : sa règle « type + public » si elle existe, sinon la règle du type
 * pour tous les publics (anciennes règles, articles regroupés), sinon « type + public » (catégorie du dressing).
 */
export function ruleAudienceFor(settings: StockAutopilotSettings, type: StockArticleType, audience: StockAudience | null): StockAudience | null {
  if (!audience) return null;
  if (settings.byType.some((r) => r.type === type && r.audience === audience)) return audience;
  return settings.byType.some((r) => r.type === type && !r.audience) ? null : audience;
}

/** Délai de republication d'un article (utilisé par le Dressing intelligent : bloc « À republier »). */
export function republishAfterDaysFor(item: Pick<InventoryItem, "title" | "category">, settings: StockAutopilotSettings, baseRepublishAfterDays: number): number {
  return effectiveRules(settings, baseRepublishAfterDays, articleTypeOf(item), audienceOf(item)).republishAfterDays;
}

// ---------------------------------------------------------------- recettes de republication

export interface RecipeWindow {
  /** 0 = dimanche … 6 = samedi. */
  days: number[];
  startHour: number;
  endHour: number;
}
export type RecipeOrder = "oldest_first" | "most_favorites" | "most_views" | "lowest_score";

export interface RepublishRecipe {
  id: RepublishRecipeId;
  name: string;
  summary: string;
  windows: RecipeWindow[];
  spacingMinutes: number;
  maxPerDay: number;
  order: RecipeOrder;
  /** Petit ajustement de prix à la republication (−0,02 = −2 %), jamais sous le plancher. */
  priceAdjustRate: number;
  /** Titre et description réécrits (variante prête du Dressing). */
  refreshTitle: boolean;
  /** Ordre des photos changé (nouvelle couverture). */
  rotatePhotos: boolean;
}

/** Garde-fous fixes, toutes recettes confondues (le compte ne « chauffe » pas). */
export const REPUBLISH_SAFETY = { maxPerDay: 20, minSpacingMinutes: 10 } as const;
/** Ventes relevées à partir desquelles la recette « Vos heures de vente » est calculée sur vos données. */
export const SALES_HOURS_MIN_SALES = 20;

const WEEKDAYS = [1, 2, 3, 4, 5];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/** Nombre de moments de la journée proposés (créneaux de 2 heures, tous les jours, pas de logique week-end). */
export const DAY_MOMENTS_COUNT = 4;
/**
 * Moments recommandés tant que l'organisation n'a pas assez de ventes relevées : trajet du matin (7 h – 9 h), pause
 * déjeuner (12 h – 14 h), fin de journée (18 h – 20 h), soirée (20 h – 22 h). Heures de début.
 */
export const DEFAULT_DAY_MOMENTS = [7, 12, 18, 20] as const;

/**
 * Les 4 meilleurs moments de la journée d'après les ventes : les 4 créneaux de 2 heures (entre 7 h et 23 h), sans
 * chevauchement, où se font le plus de ventes, tous les jours. Null sous `SALES_HOURS_MIN_SALES` ventes.
 */
export function bestDayMoments(saleDates: readonly string[], timezone: string): { windows: RecipeWindow[]; sales: number } | null {
  const valid = saleDates.map((d) => new Date(d)).filter((d) => Number.isFinite(d.getTime()));
  if (valid.length < SALES_HOURS_MIN_SALES) return null;
  const byHour = new Array(24).fill(0) as number[];
  for (const d of valid) byHour[localParts(d, timezone).hour]!++;
  const starts: number[] = [];
  for (let k = 0; k < DAY_MOMENTS_COUNT; k++) {
    let best = -1, bestStart = -1;
    for (let h = 7; h <= 21; h++) {
      if (starts.some((s) => Math.abs(s - h) < 2)) continue;
      const n = byHour[h]! + byHour[h + 1]!;
      if (n > best) { best = n; bestStart = h; }
    }
    if (bestStart < 0) break;
    starts.push(bestStart);
  }
  return { windows: starts.sort((a, b) => a - b).map((h) => ({ days: ALL_DAYS, startHour: h, endHour: h + 2 })), sales: valid.length };
}

/**
 * Les 8 recettes. Les créneaux sont des réglages RECOMMANDÉS (soirées, pause déjeuner, week-end : heures où
 * l'on navigue le plus sur son téléphone), pas une mesure : seule « Vos heures de vente » est calculée sur des
 * données, celles des ventes de l'organisation, dès 20 ventes relevées.
 */
export const REPUBLISH_RECIPES: readonly RepublishRecipe[] = [
  { id: "moments_journee", name: "Les 4 meilleurs moments de la journée", summary: "Chaque jour, aux 4 moments où l'on achète le plus sur Vinted, une annonce toutes les 20 minutes, les plus anciennes d'abord. Nouveau titre et nouvelle couverture.", windows: DEFAULT_DAY_MOMENTS.map((h) => ({ days: ALL_DAYS, startHour: h, endHour: h + 2 })), spacingMinutes: 20, maxPerDay: 12, order: "oldest_first", priceAdjustRate: 0, refreshTitle: true, rotatePhotos: true },
  { id: "soiree_semaine", name: "Soirées de semaine", summary: "Le soir en semaine, une annonce toutes les 20 minutes, les plus anciennes d'abord. Nouveau titre et nouvelle couverture.", windows: [{ days: WEEKDAYS, startHour: 19, endHour: 22 }], spacingMinutes: 20, maxPerDay: 9, order: "oldest_first", priceAdjustRate: 0, refreshTitle: true, rotatePhotos: true },
  { id: "dimanche_soir", name: "Dimanche soir", summary: "Tout le lot le dimanche soir, une annonce toutes les 15 minutes.", windows: [{ days: [0], startHour: 18, endHour: 22 }], spacingMinutes: 15, maxPerDay: 15, order: "oldest_first", priceAdjustRate: 0, refreshTitle: true, rotatePhotos: true },
  { id: "pause_dejeuner", name: "Pause déjeuner", summary: "En semaine entre 12 h et 14 h, les annonces qui ont le plus de favoris d'abord.", windows: [{ days: WEEKDAYS, startHour: 12, endHour: 14 }], spacingMinutes: 15, maxPerDay: 6, order: "most_favorites", priceAdjustRate: 0, refreshTitle: false, rotatePhotos: true },
  { id: "favoris_dabord", name: "Favoris d'abord", summary: "Chaque soir, les annonces les plus mises en favori, avec −2 % (plancher respecté) pour déclencher une offre.", windows: [{ days: ALL_DAYS, startHour: 19, endHour: 21 }], spacingMinutes: 25, maxPerDay: 5, order: "most_favorites", priceAdjustRate: -0.02, refreshTitle: true, rotatePhotos: true },
  { id: "douceur", name: "En douceur", summary: "Pour un compte récent ou prudent : 4 annonces par jour au plus, 45 minutes entre deux.", windows: [{ days: ALL_DAYS, startHour: 18, endHour: 21 }], spacingMinutes: 45, maxPerDay: 4, order: "oldest_first", priceAdjustRate: 0, refreshTitle: false, rotatePhotos: true },
  { id: "week_end", name: "Week-end", summary: "Samedi et dimanche, le matin puis le soir ; les annonces les moins bien notées d'abord.", windows: [{ days: [6, 0], startHour: 10, endHour: 12 }, { days: [6, 0], startHour: 18, endHour: 21 }], spacingMinutes: 20, maxPerDay: 12, order: "lowest_score", priceAdjustRate: 0, refreshTitle: true, rotatePhotos: true },
  { id: "relance_petit_prix", name: "Relance avec petit prix", summary: "Mardi et jeudi soir, −5 % à la republication (jamais sous le plancher) pour les annonces qui dorment.", windows: [{ days: [2, 4], startHour: 19, endHour: 21 }], spacingMinutes: 30, maxPerDay: 4, order: "oldest_first", priceAdjustRate: -0.05, refreshTitle: true, rotatePhotos: true },
  { id: "vos_heures", name: "Vos heures de vente", summary: "Les créneaux où vos ventes se font, calculés sur vos ventes relevées par Selio ; à défaut, le soir.", windows: [{ days: ALL_DAYS, startHour: 19, endHour: 21 }], spacingMinutes: 20, maxPerDay: 6, order: "most_views", priceAdjustRate: 0, refreshTitle: true, rotatePhotos: true },
];

export function recipeById(id: RepublishRecipeId): RepublishRecipe {
  return REPUBLISH_RECIPES.find((r) => r.id === id) ?? REPUBLISH_RECIPES[0]!;
}

/**
 * Créneaux de vente de l'organisation (recette « Vos heures de vente ») : les 3 jours de la semaine et la plage
 * de 2 heures (entre 8 h et 23 h) où se font le plus de ventes. Null sous `SALES_HOURS_MIN_SALES` ventes.
 */
export function salesWindows(saleDates: readonly string[], timezone: string): { windows: RecipeWindow[]; sales: number } | null {
  const valid = saleDates.map((d) => new Date(d)).filter((d) => Number.isFinite(d.getTime()));
  if (valid.length < SALES_HOURS_MIN_SALES) return null;
  const byDay = new Array(7).fill(0) as number[];
  const byHour = new Array(24).fill(0) as number[];
  for (const d of valid) {
    const p = localParts(d, timezone);
    byDay[p.day]!++;
    byHour[p.hour]!++;
  }
  let bestStart = 19, best = -1;
  for (let h = 8; h <= 21; h++) {
    const n = byHour[h]! + byHour[h + 1]!;
    if (n > best) { best = n; bestStart = h; }
  }
  const days = [0, 1, 2, 3, 4, 5, 6].sort((a, b) => byDay[b]! - byDay[a]! || a - b).slice(0, 3).sort((a, b) => a - b);
  return { windows: [{ days, startHour: bestStart, endHour: bestStart + 2 }], sales: valid.length };
}

const DAY_SHORT = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];

/** « lun. à ven. 19 h – 22 h » ; « sam., dim. 10 h – 12 h ». */
export function windowsLabel(windows: readonly RecipeWindow[]): string {
  if (windows.length > 1 && windows.every((w) => w.days.length === 7)) return `Tous les jours : ${windows.map((w) => `${w.startHour} h – ${w.endHour} h`).join(", ")}`;
  return windows.map((w) => {
    const sorted = [...w.days].sort((a, b) => a - b);
    const days = sorted.length === 7 ? "tous les jours"
      : sorted.join(",") === "1,2,3,4,5" ? "lun. à ven."
      : [...w.days].map((d) => DAY_SHORT[d]).join(", ");
    return `${days} ${w.startHour} h – ${w.endHour} h`;
  }).join(" · ");
}

export const RECIPE_ORDER_LABELS: Record<RecipeOrder, string> = {
  oldest_first: "Les plus anciennes d'abord",
  most_favorites: "Le plus de favoris d'abord",
  most_views: "Les plus vues d'abord",
  lowest_score: "Les moins bien notées d'abord",
};

/** Recette applicable (créneaux de « Vos heures de vente » calculés si possible) et ce qui l'appuie. */
export function resolveRecipe(id: RepublishRecipeId, ctx: { saleDates?: readonly string[]; timezone: string }): { recipe: RepublishRecipe; evidence: "data" | "recommended"; evidenceNote: string } {
  const base = recipeById(id);
  if (base.id === "moments_journee") {
    const w = bestDayMoments(ctx.saleDates ?? [], ctx.timezone);
    if (w) return { recipe: { ...base, windows: w.windows }, evidence: "data", evidenceNote: `Calculé sur vos ${w.sales} ventes relevées par Selio : les 4 créneaux de la journée où elles se font le plus.` };
    return { recipe: base, evidence: "recommended", evidenceNote: `Moments recommandés (trajet du matin, pause déjeuner, fin de journée, soirée). Dès ${SALES_HOURS_MIN_SALES} ventes relevées, Selio les recalcule sur vos ventes.` };
  }
  if (base.id === "vos_heures") {
    const w = salesWindows(ctx.saleDates ?? [], ctx.timezone);
    if (w) return { recipe: { ...base, windows: w.windows }, evidence: "data", evidenceNote: `Calculé sur vos ${w.sales} ventes relevées par Selio (jours et heures où elles se font).` };
    return { recipe: base, evidence: "recommended", evidenceNote: `Pas encore assez de ventes relevées (${SALES_HOURS_MIN_SALES} au moins) : créneau du soir recommandé en attendant.` };
  }
  return { recipe: base, evidence: "recommended", evidenceNote: "Réglage recommandé par Selio (heures de forte affluence habituelles), pas encore mesuré sur vos annonces." };
}

const PLAN_ORDER: { plan: string; count: number }[] = [
  { plan: "Starter", count: REPUBLISH_RECIPES_BY_PLAN.starter },
  { plan: "Pro", count: REPUBLISH_RECIPES_BY_PLAN.pro },
  { plan: "Agence", count: REPUBLISH_RECIPES_BY_PLAN.agence },
];

export function recipeViews(ctx: { saleDates?: readonly string[]; timezone: string }): RepublishRecipeView[] {
  return REPUBLISH_RECIPES.map((r, i) => {
    const { recipe, evidence, evidenceNote } = resolveRecipe(r.id, ctx);
    const plan = PLAN_ORDER.find((p) => i < p.count)?.plan ?? "Agence";
    return {
      id: recipe.id, name: recipe.name, summary: recipe.summary, windowsLabel: windowsLabel(recipe.windows), spacingMinutes: recipe.spacingMinutes, maxPerDay: recipe.maxPerDay,
      orderLabel: RECIPE_ORDER_LABELS[recipe.order], priceAdjustRate: recipe.priceAdjustRate, refreshTitle: recipe.refreshTitle, rotatePhotos: recipe.rotatePhotos,
      evidence, evidenceNote, planHint: `Ouverte à tous pendant la bêta (ensuite : offre ${plan}, à confirmer)`,
    };
  });
}

// ---------------------------------------------------------------- heures locales

/** Instant d'une heure locale (fuseau IANA), `dayOffset` jours après le jour local de `now`. */
export function localInstant(now: Date, timezone: string, dayOffset: number, hour: number, minute = 0): Date {
  const p = localParts(now, timezone);
  let t = new Date(now.getTime() + ((dayOffset * 24 + hour - p.hour) * 60 + (minute - p.minute)) * 60_000);
  t.setUTCSeconds(0, 0);
  // Changement d'heure entre `now` et la cible : correction d'une heure au plus.
  const q = localParts(t, timezone);
  const diff = ((hour - q.hour + 36) % 24) - 12;
  if (diff !== 0) t = new Date(t.getTime() + diff * 3_600_000);
  return t;
}

export interface RepublishCandidate {
  itemId: string;
  daysOnline: number;
  favorites: number;
  views: number;
  score?: number;
}

export interface PlannedRepublication {
  itemId: string;
  at: string;
  /** Jour local (AAAA-MM-JJ) de la republication. */
  dayKey: string;
}

export interface RepublishPlan {
  windows: readonly RecipeWindow[];
  spacingMinutes: number;
  maxPerDay: number;
  order: RecipeOrder;
}

function sortCandidates(list: readonly RepublishCandidate[], order: RecipeOrder): RepublishCandidate[] {
  return [...list].sort((a, b) =>
    order === "most_favorites" ? b.favorites - a.favorites || b.daysOnline - a.daysOnline
    : order === "most_views" ? b.views - a.views || b.daysOnline - a.daysOnline
    : order === "lowest_score" ? (a.score ?? 50) - (b.score ?? 50) || b.daysOnline - a.daysOnline
    : b.daysOnline - a.daysOnline || a.itemId.localeCompare(b.itemId));
}

/**
 * Heures de republication du prochain jour qui a un créneau (aujourd'hui compris, dans les 7 jours) : créneaux de la
 * recette, espacement (10 min au moins), plafond du jour (20 au plus, moins ce qui est déjà prévu ce jour-là).
 * Les annonces qui ne tiennent pas dans le jour attendent le passage suivant.
 */
export function planRepublications(candidates: readonly RepublishCandidate[], plan: RepublishPlan, opts: { now: Date; timezone: string; alreadyPlanned?: (dayKey: string) => number }): PlannedRepublication[] {
  if (candidates.length === 0 || plan.windows.length === 0) return [];
  const spacing = Math.max(REPUBLISH_SAFETY.minSpacingMinutes, plan.spacingMinutes) * 60_000;
  const sorted = sortCandidates(candidates, plan.order);
  for (let offset = 0; offset < 8; offset++) {
    const weekday = localParts(localInstant(opts.now, opts.timezone, offset, 12), opts.timezone).day;
    const windows = plan.windows.filter((w) => w.days.includes(weekday)).sort((a, b) => a.startHour - b.startHour);
    if (windows.length === 0) continue;
    const dayKey = localDayKey(localInstant(opts.now, opts.timezone, offset, 12), opts.timezone);
    const room = Math.min(plan.maxPerDay, REPUBLISH_SAFETY.maxPerDay) - (opts.alreadyPlanned?.(dayKey) ?? 0);
    if (room <= 0) continue;
    const slots: number[] = [];
    for (const w of windows) {
      const start = localInstant(opts.now, opts.timezone, offset, w.startHour).getTime();
      const end = start + (Math.min(w.endHour, 24) - w.startHour) * 3_600_000;
      // Premier créneau : au début de la plage, ou 5 minutes après maintenant (arrondi à 5 minutes).
      const soon = Math.ceil((opts.now.getTime() + 5 * 60_000) / 300_000) * 300_000;
      for (let t = Math.max(start, soon); t < end && slots.length < room; t += spacing) {
        if (slots.length > 0 && t - slots[slots.length - 1]! < spacing) continue;
        slots.push(t);
      }
    }
    if (slots.length === 0) continue;
    return sorted.slice(0, slots.length).map((c, i) => ({ itemId: c.itemId, at: new Date(slots[i]!).toISOString(), dayKey }));
  }
  return [];
}

/** Calendrier manuel : tous les N jours ou chaque semaine, à une heure fixe (plage de 2 heures, 15 minutes entre deux). */
export function manualPlan(manual: StockAutopilotSettings["republish"]["manual"], opts: { now: Date; lastBatchAt: string | null }): RepublishPlan | null {
  const window = { startHour: manual.hour, endHour: Math.min(24, manual.hour + 2) };
  if (manual.frequency === "weekly") return { windows: [{ days: [manual.weekday], ...window }], spacingMinutes: 15, maxPerDay: manual.maxPerDay, order: "oldest_first" };
  if (opts.lastBatchAt && opts.now.getTime() - new Date(opts.lastBatchAt).getTime() < (manual.everyDays - 0.5) * 86_400_000) return null;
  return { windows: [{ days: ALL_DAYS, ...window }], spacingMinutes: 15, maxPerDay: manual.maxPerDay, order: "oldest_first" };
}

// ---------------------------------------------------------------- décisions du jour

export interface StockMarketRef {
  /** Fourchette des ventes comparables et du modèle de prix (P25, P50, P75), null si inconnue. */
  p25: number | null;
  p50: number | null;
  p75: number | null;
}

export interface StockItemHistory {
  lastDropAt: string | null;
  lastRaiseAt: string | null;
  /** Prix d'avant la première hausse décidée par la gestion (base du plafond de hausse). */
  raiseBaseCents: number | null;
  /** Une republication est déjà prévue ou en attente pour cette annonce. */
  republishPending: boolean;
}

export interface StockItemInput {
  item: InventoryItem;
  market: StockMarketRef | null;
  history: StockItemHistory;
  /** Note du Dressing (ordre « les moins bien notées d'abord »). */
  score?: number;
}

export type StockDecisionKind = "republish" | "price_drop" | "price_raise";

export interface StockDecision {
  kind: StockDecisionKind;
  /** « act » : à faire ; « skip » : la règle s'applique mais un garde-fou l'arrête (journalisé). */
  status: "act" | "skip";
  itemId: string;
  type: StockArticleType;
  audience: StockAudience | null;
  reason: string;
  fromCents: number | null;
  toCents: number | null;
  daysOnline: number;
  /** Clé d'idempotence : une décision par sorte, par annonce et par jour local. */
  dedupeKey: string;
}

const round10 = (c: number) => Math.round(c / 10) * 10;
const eur = (c: number) => (c / 100).toFixed(2).replace(".", ",") + " €";
const daysSince = (iso: string | null, now: Date) => (iso ? Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000) : Number.POSITIVE_INFINITY);

export function stockDedupeKey(kind: StockDecisionKind, itemId: string, dayKey: string): string {
  return `stock:${kind}:${itemId}:${dayKey}`;
}

/** Jamais deux changements de prix d'une même annonce à moins de 3 jours (l'algorithme de Vinted n'aime pas les prix qui bougent). */
export const AI_PRICE_MIN_DAYS_BETWEEN = 3;

/**
 * Réglages fixes des prix gérés par l'IA (retour d'Elias du 11 décembre 2026 : pas de règles de hausse ni de baisse à
 * régler, un prix ne change pas toutes les 10 minutes mais tous les 3 à 5 jours). Expertise Vinted :
 * - une annonce récente (moins de 3 jours) n'est jamais touchée : elle profite de sa mise en avant de nouveauté ;
 * - baisse de 5 % après 4 jours sans offre et avec au plus 2 favoris, jamais sous le plancher ni sous le bas du marché ;
 *   à chaque baisse, Vinted prévient les personnes qui ont mis l'annonce en favori (relance gratuite) ;
 * - hausse de 5 % si beaucoup de favoris (8) ou de vues (150) sans aucune offre, au plus une fois tous les 4 jours,
 *   +15 % au total et jamais au-dessus du haut de la fourchette du marché.
 */
export const AI_PRICE_RULES = {
  priceDrop: { enabled: true, afterDays: 4, rate: 0.05, maxFavorites: 2 },
  priceRaise: { enabled: true, minFavorites: 8, minViews: 150, minDaysOnline: 3, rate: 0.05, maxTotalRate: 0.15, everyDays: 4 },
} as const;

/** Réglages effectifs : prix gérés par l'IA (réglages fixes, règles de prix par catégorie ignorées), ou aucun changement de prix. */
export function withAiPricing(settings: StockAutopilotSettings): StockAutopilotSettings {
  const byType = settings.byType.map((t) => ({ ...t, dropAfterDays: null, dropRate: null, raise: null }));
  if (settings.priceAi === false) return { ...settings, byType, priceDrop: { ...settings.priceDrop, enabled: false }, priceRaise: { ...settings.priceRaise, enabled: false } };
  return { ...settings, byType, priceDrop: { ...AI_PRICE_RULES.priceDrop }, priceRaise: { ...AI_PRICE_RULES.priceRaise } };
}

/**
 * Décisions du jour pour les annonces en vente (« listed » ; une annonce réservée n'est jamais touchée).
 * - Republication : en ligne depuis au moins « Republier après » (du type d'article, sinon général).
 * - Baisse : sans activité (aucune offre, au plus `maxFavorites` favoris) depuis la mise en vente ou la dernière
 *   baisse ou hausse ; un pas de baisse, jamais sous le plancher ; aucune baisse sans plancher ; pas de baisse
 *   si le prix est déjà au niveau bas des ventes comparables (P25).
 * - Hausse : aucune offre, beaucoup de favoris ou de vues, en ligne depuis `minDaysOnline` jours, dernière
 *   hausse il y a `everyDays` jours au moins ; un pas de hausse plafonné à la fois par `maxTotalRate` (depuis le
 *   prix d'avant la première hausse) et par le haut de la fourchette du marché (P75) ; aucune hausse sans
 *   référence de marché.
 */
export function evaluateStockItems(inputs: readonly StockItemInput[], rawSettings: StockAutopilotSettings, opts: { now: Date; timezone: string; baseRepublishAfterDays: number }): StockDecision[] {
  if (!rawSettings.enabled) return [];
  const settings = withAiPricing(rawSettings);
  const dayKey = localDayKey(opts.now, opts.timezone);
  const out: StockDecision[] = [];
  for (const { item, market, history } of inputs) {
    if (item.status !== "listed") continue;
    const type = articleTypeOf(item);
    const audience = audienceOf(item);
    const rules = effectiveRules(settings, opts.baseRepublishAfterDays, type, audience);
    const days = daysOnline(item, opts.now) ?? 0;
    const { favorites, offers, views } = item.listingStats;
    const listed = item.listedPriceCents;
    const base = { itemId: item.id, type, audience, daysOnline: days };
    const typeLabel = stockRuleLabel(type, audience);

    if (settings.republish.enabled && !history.republishPending && days >= rules.republishAfterDays) {
      out.push({ ...base, kind: "republish", status: "act", reason: `En ligne depuis ${days} jours (${typeLabel} : republier après ${rules.republishAfterDays} jours).`, fromCents: listed, toCents: listed, dedupeKey: stockDedupeKey("republish", item.id, dayKey) });
    }

    if (listed === null) continue;

    if (settings.priceDrop.enabled) {
      const ref = [item.listedAt, history.lastDropAt, history.lastRaiseAt].filter((d): d is string => !!d).sort().pop() ?? null;
      const quiet = offers === 0 && favorites <= settings.priceDrop.maxFavorites;
      if (quiet && daysSince(ref, opts.now) >= rules.dropAfterDays && daysSince(ref, opts.now) !== Number.POSITIVE_INFINITY) {
        const key = stockDedupeKey("price_drop", item.id, dayKey);
        const why = `Aucune offre et ${favorites} favori(s) depuis ${daysSince(ref, opts.now)} jours (${typeLabel} : baisse après ${rules.dropAfterDays} jours sans activité).`;
        const floor = item.floorPriceCents;
        const next = floor === null ? null : Math.max(floor, round10(listed * (1 - rules.dropRate)));
        if (floor === null) out.push({ ...base, kind: "price_drop", status: "skip", reason: `${why} Pas de baisse : prix plancher manquant.`, fromCents: listed, toCents: null, dedupeKey: key });
        else if (market?.p25 != null && listed <= market.p25) out.push({ ...base, kind: "price_drop", status: "skip", reason: `${why} Pas de baisse : le prix (${eur(listed)}) est déjà au niveau bas des ventes comparables (${eur(market.p25)}).`, fromCents: listed, toCents: null, dedupeKey: key });
        else if (next === null || next >= listed) out.push({ ...base, kind: "price_drop", status: "skip", reason: `${why} Pas de baisse : déjà au prix plancher (${eur(floor)}).`, fromCents: listed, toCents: null, dedupeKey: key });
        else out.push({ ...base, kind: "price_drop", status: "act", reason: `${why} −${Math.round(rules.dropRate * 100)} %, plancher ${eur(floor)} respecté.`, fromCents: listed, toCents: next, dedupeKey: key });
      }
    }

    const r = settings.priceRaise;
    if (rules.raise && offers === 0 && days >= r.minDaysOnline && (favorites >= r.minFavorites || views >= r.minViews) && daysSince(history.lastRaiseAt, opts.now) >= r.everyDays && daysSince(history.lastDropAt ?? null, opts.now) >= AI_PRICE_MIN_DAYS_BETWEEN) {
      const key = stockDedupeKey("price_raise", item.id, dayKey);
      const why = `${favorites} favori(s) et ${views} vue(s) sans aucune offre.`;
      if (market?.p75 == null) {
        out.push({ ...base, kind: "price_raise", status: "skip", reason: `${why} Pas de hausse : aucune référence de marché (ventes comparables, modèle de prix) pour cet article.`, fromCents: listed, toCents: null, dedupeKey: key });
        continue;
      }
      const capTotal = round10((history.raiseBaseCents ?? listed) * (1 + r.maxTotalRate));
      const cap = Math.min(capTotal, market.p75);
      const next = Math.min(cap, round10(listed * (1 + r.rate)));
      if (next <= listed) out.push({ ...base, kind: "price_raise", status: "skip", reason: `${why} Pas de hausse : plafond atteint (${eur(cap)} : +${Math.round(r.maxTotalRate * 100)} % au plus, et haut de la fourchette du marché ${eur(market.p75)}).`, fromCents: listed, toCents: null, dedupeKey: key });
      else out.push({ ...base, kind: "price_raise", status: "act", reason: `${why} +${Math.round(((next - listed) / listed) * 100)} %, plafonné à ${eur(cap)}.`, fromCents: listed, toCents: next, dedupeKey: key });
    }
  }
  return out;
}

/** Prix d'une republication avec l'ajustement de la recette : arrondi à 10 centimes, jamais sous le plancher ni au-dessus du prix. */
export function recipePrice(listed: number | null, floor: number | null, rate: number): number | null {
  if (listed === null || rate === 0) return listed;
  return Math.min(listed, Math.max(floor ?? 0, round10(listed * (1 + rate))));
}

// ---------------------------------------------------------------- réglages manquants

export interface StockSettingsCheckInput {
  settings: StockAutopilotSettings;
  listed: readonly Pick<InventoryItem, "title" | "category" | "floorPriceCents" | "listedPriceCents">[];
  /** Comptes Vinted de vente (hors « Perso »). */
  sellingAccounts: number;
  /** Comptes capables d'agir sur Vinted (Selio Cloud actif, extension en automatisation complète). */
  executors: number;
  heavyActionsEnabled: boolean;
  /** Annonces en ligne avec une référence de marché. */
  withMarket: number;
}

/**
 * Réglages manquants (vérification déterministe) : seulement quand la gestion est activée. Sert à l'écran et aux
 * alertes par e-mail (une par sujet et par 7 jours au plus).
 */
export function checkStockSettings(input: StockSettingsCheckInput): StockMissingSetting[] {
  const s = withAiPricing(input.settings);
  if (!s.enabled) return [];
  const out: StockMissingSetting[] = [];
  if (!s.republish.enabled && !s.priceDrop.enabled && !s.priceRaise.enabled && !s.byType.some((t) => t.raise)) {
    out.push({ key: "nothing_enabled", title: "les actions de la gestion de stock", detail: "La gestion de stock intelligente est activée mais la republication est coupée : elle ne fait rien.", to: "/app/gestion-stock" });
  }
  if (input.sellingAccounts === 0) {
    out.push({ key: "no_vinted_account", title: "aucun compte Vinted de vente", detail: "La gestion est activée sans compte Vinted de vente relié : rien ne peut être republié ni suivi. Reliez votre compte dans « Comptes Vinted ».", to: "/app/accounts" });
  }
  const noFloor = s.priceDrop.enabled ? input.listed.filter((i) => i.listedPriceCents !== null && i.floorPriceCents === null).length : 0;
  if (noFloor > 0) {
    out.push({ key: "floor_prices", title: "les prix planchers", detail: `${noFloor} annonce(s) en ligne n'ont pas de prix plancher : sans ce réglage, la gestion ne baisse jamais leur prix (elle ne descend jamais sans savoir jusqu'où).`, to: "/app/items", count: noFloor });
  }
  if (s.byType.length === 0) {
    const byType = new Map<string, number>();
    for (const i of input.listed) { const t = articleTypeOf(i); byType.set(t, (byType.get(t) ?? 0) + 1); }
    const varied = [...byType.values()].filter((n) => n >= 3).length;
    if (varied >= 2) out.push({ key: "no_thresholds", title: "les délais par type d'article", detail: "Votre stock mélange plusieurs types d'articles (par exemple doudounes et t-shirts) qui ne se republient pas au même rythme : sans délais par type, le même délai s'applique à tous.", to: "/app/gestion-stock" });
  }
  if (s.republish.enabled && input.heavyActionsEnabled && input.executors === 0 && input.sellingAccounts > 0) {
    out.push({ key: "no_executor", title: "un compte pour republier", detail: "Aucun compte ne peut republier pour vous : les republications restent en attente. Activez l'automatisation complète de l'extension (navigateur ouvert) ou Selio Cloud sur votre compte de vente.", to: "/app/cloud" });
  }
  const raiseOn = s.priceRaise.enabled || s.byType.some((t) => t.raise);
  if (raiseOn && input.listed.length >= 5 && input.withMarket < input.listed.length / 2) {
    out.push({ key: "no_market_data", title: "des références de marché", detail: "Moins de la moitié de vos annonces ont une référence de marché (ventes comparables relevées par Selio Track, modèle de prix) : sans elle, aucune hausse n'est faite. Renseignez marque et catégorie, ou suivez vos niches dans Selio Track.", to: "/track" });
  }
  return out;
}

// ---------------------------------------------------------------- résumé du jour

export interface DailyDigestInput {
  orgName: string;
  /** « vendredi 27 novembre ». */
  dayLabel: string;
  stock: { republished: number; dropped: number; raised: number; waiting: number; planned: number };
  autoReplies: number;
  negotiations: number;
  followUps: number;
}

export interface DailyDigest {
  subject: string;
  title: string;
  lines: string[];
  /** Actions faites dans la journée (le résumé n'est envoyé que si ce nombre est positif). */
  total: number;
}

function n(count: number, one: string, many: string): string {
  return `${count} ${count > 1 ? many : one}`;
}

function listFr(parts: string[]): string {
  if (parts.length <= 1) return parts.join("");
  return `${parts.slice(0, -1).join(", ")} et ${parts[parts.length - 1]}`;
}

/** Résumé du jour (toutes les automatisations) ; null s'il ne s'est rien passé. */
export function buildDailyDigest(input: DailyDigestInput): DailyDigest | null {
  const { stock } = input;
  const total = stock.republished + stock.dropped + stock.raised + input.autoReplies + input.negotiations + input.followUps;
  if (total <= 0) return null;
  const lines: string[] = [];
  const stockParts = [
    stock.republished ? `republié ${n(stock.republished, "annonce", "annonces")}` : "",
    stock.dropped ? `baissé ${n(stock.dropped, "prix", "prix")}` : "",
    stock.raised ? `monté ${n(stock.raised, "prix", "prix")}` : "",
  ].filter(Boolean);
  if (stockParts.length) lines.push(`Aujourd'hui, la gestion de stock intelligente a ${listFr(stockParts)}.`);
  if (input.autoReplies) lines.push(`Réponses automatiques : ${input.autoReplies}.`);
  if (input.negotiations) lines.push(`Négociation : ${n(input.negotiations, "réponse envoyée", "réponses envoyées")}.`);
  if (input.followUps) lines.push(`Relances : ${input.followUps}.`);
  if (stock.planned) lines.push(`À venir : ${n(stock.planned, "republication prévue", "republications prévues")}.`);
  if (stock.waiting) lines.push(`En attente : ${n(stock.waiting, "action", "actions")} sur Vinted (republication ou prix), une action lourde pas encore ouverte ; le détail est dans le journal.`);
  const headline = [
    stock.republished ? n(stock.republished, "republication", "republications") : "",
    stock.dropped + stock.raised ? n(stock.dropped + stock.raised, "prix ajusté", "prix ajustés") : "",
    input.autoReplies + input.negotiations ? n(input.autoReplies + input.negotiations, "réponse", "réponses") : "",
    input.followUps ? n(input.followUps, "relance", "relances") : "",
  ].filter(Boolean);
  return { subject: `Votre journée : ${listFr(headline)}`, title: `Ce que Selio a fait pour « ${input.orgName} » le ${input.dayLabel}`, lines, total };
}

/**
 * Baisse de prix automatique RETIRÉE de la gestion de stock (décision d'Ibrahim, 4 décembre 2026) : un réglage
 * enregistré avant (baisse générale allumée, baisse propre à une catégorie) est neutralisé partout où il est lu.
 */
export function withoutPriceDrops(settings: StockAutopilotSettings): StockAutopilotSettings {
  return {
    ...settings,
    // D83 : plus de calendrier manuel ni de recette au choix : les 4 meilleurs moments de la journée.
    republish: { ...settings.republish, mode: "recipe", recipeId: "moments_journee" },
    priceDrop: { ...settings.priceDrop, enabled: false },
    byType: settings.byType.map((r) => ({ ...r, dropAfterDays: null, dropRate: null })),
  };
}
