import {
  FILTERS_EXPORT_FORMAT, FILTERS_EXPORT_VERSION, FILTERS_IMPORT_MAX_ROWS, ITEM_CATEGORIES, ITEM_CATEGORY_LABELS, ITEM_CONDITIONS, ITEM_CONDITION_LABELS,
  botSearchExport, botSettingsExport, radarCriteria, trackFilterExport,
  type BotSearchExport, type BotSettingsExport, type FilterImportPreviewRow, type FilterImportStatus, type FilterTarget, type ItemCategory, type ItemCondition,
  type RadarCriteria, type RadarSourceKind, type TrackFilterExport,
} from "@selio/contracts";
import { parseCsv, toCsv } from "./csv";
import { coerceRate } from "./migration";
import { centsToDecimalString, parseEuroInput } from "./money";
import { sanitizeUntrustedText } from "./untrusted";

/**
 * Export et import des filtres (recherches de Selio Bot, filtres suivis de Selio Track), fonctions pures
 * partagées par le serveur et la démonstration. Un fichier importé est une donnée NON FIABLE : chaque ligne
 * est relue, nettoyée (caractères de contrôle, longueurs), bornée et validée ; rien n'est exécuté, aucune
 * adresse n'est ouverte. Une adresse de recherche Vinted est convertie par la fonction fournie
 * (`parseSearchUrl` de @selio/connectors), qui ne fait aucune requête.
 *
 * Formats reconnus :
 * - l'export JSON de Selio (`format: "selio.filters"`), complet et réimportable ;
 * - un CSV (séparateur ; , ou tabulation) avec des colonnes comme nom, url, mots-clés, marques, tailles,
 *   catégories, états, prix min / max (en-têtes français ou anglais, sans accents ni casse) ;
 * - un JSON générique : tableau d'objets aux mêmes clés (ou objet contenant un tel tableau).
 */

/** Critères relus dans une adresse Vinted (forme de `ParsedSearchUrl`). */
export interface SearchUrlCriteria {
  keywords: string[];
  maxPriceCents: number | null;
  /** `price_from` de l'adresse (absent des anciens lecteurs). */
  minPriceCents?: number | null;
  ignored: string[];
  /** Identifiants Vinted gardés tels quels (absent des anciens lecteurs). */
  vintedParams?: string;
  kept?: string[];
}
export type SearchUrlParser = (url: string) => SearchUrlCriteria | null;

/** Ligne lue et normalisée (avant comparaison avec les filtres existants). */
export interface FilterRowDraft {
  line: number;
  /** Fichier d'origine dans une archive (migration), sinon null. */
  origin: string | null;
  target: FilterTarget;
  name: string;
  enabled: boolean;
  criteria: RadarCriteria;
  /** Réglages propres à Selio Bot (facultatifs : valeurs par défaut du serveur sinon). */
  bot: { budgetCents?: number; targetMarginRate?: number; targetMarginCents?: number; source?: RadarSourceKind };
  errors: string[];
  warnings: string[];
}

export interface ParsedFiltersFile {
  format: "selio" | "json" | "csv" | "unknown";
  rows: FilterRowDraft[];
  /** Paramètres du bot (export JSON de Selio seulement), déjà validés. */
  settings: BotSettingsExport | null;
  warnings: string[];
  truncated: boolean;
}

export interface ParseFiltersOptions {
  /** Cible des lignes sans colonne « cible » (défaut : Selio Bot). */
  target?: FilterTarget;
  parseUrl?: SearchUrlParser;
  origin?: string | null;
  maxRows?: number;
}

// ---------------------------------------------------------------- textes et clés

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[‘’‛ʼ`´]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
/** Clé d'en-tête : minuscules, sans accents, mots reliés par « _ ». */
export const headerKey = (s: string) => fold(s).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
const clean = (s: string, max: number) => sanitizeUntrustedText(s, max * 4).replace(/\s+/g, " ").trim();

/**
 * Clé de doublon d'un jeu de critères : marques et mots-clés pliés (casse, accents, apostrophes), tailles
 * en majuscules, listes dédoublonnées et triées, prix maximum. Même règle que l'empreinte de Selio Track.
 */
export function filterCriteriaKey(c: Partial<RadarCriteria>): string {
  const uniq = (xs: readonly string[]) => [...new Set(xs.filter(Boolean))].sort();
  return JSON.stringify({
    b: uniq((c.brands ?? []).map(fold)),
    c: uniq([...(c.categories ?? [])]),
    s: uniq((c.sizes ?? []).map((s) => s.replace(/\s+/g, " ").trim().toUpperCase())),
    e: uniq([...(c.conditions ?? [])]),
    k: uniq((c.keywords ?? []).map(fold)),
    p: c.maxPriceCents ?? 5000,
    // Critères ajoutés après coup : seulement quand ils sont réglés (les anciennes clés restent identiques).
    ...(c.minPriceCents ? { m: c.minPriceCents } : {}),
    ...(c.keywordMatch && c.keywordMatch !== "search" ? { km: c.keywordMatch } : {}),
    ...((c.excludedKeywords ?? []).length ? { xk: uniq((c.excludedKeywords ?? []).map(fold)) } : {}),
    ...((c.excludedBrands ?? []).length ? { xb: uniq((c.excludedBrands ?? []).map(fold)) } : {}),
  });
}

/** Résumé lisible des critères (aperçu de l'import, export CSV). */
export function filterSummary(c: Partial<RadarCriteria>): string {
  const parts = [
    ...(c.keywords ?? []).map((k) => `« ${k} »`),
    ...(c.brands ?? []),
    ...(c.sizes ?? []).map((s) => `T. ${s}`),
    ...(c.categories ?? []).map((x) => ITEM_CATEGORY_LABELS[x] ?? x),
    ...(c.conditions ?? []).map((x) => ITEM_CONDITION_LABELS[x] ?? x),
  ];
  if (c.minPriceCents) parts.push(`≥ ${centsToDecimalString(c.minPriceCents)} €`);
  if (typeof c.maxPriceCents === "number") parts.push(`≤ ${centsToDecimalString(c.maxPriceCents)} €`);
  if (c.keywordMatch === "title") parts.push("mots-clés dans le titre");
  if (c.keywordMatch === "word") parts.push("mots entiers dans le titre");
  for (const k of c.excludedKeywords ?? []) parts.push(`sans « ${k} »`);
  for (const b of c.excludedBrands ?? []) parts.push(`sauf ${b}`);
  return parts.join(" · ").slice(0, 300);
}

// ---------------------------------------------------------------- colonnes reconnues

type Column = "target" | "name" | "url" | "keywords" | "brands" | "sizes" | "categories" | "conditions" | "maxPrice" | "minPrice" | "keywordMatch" | "excludedKeywords" | "excludedBrands" | "enabled" | "budget" | "marginRate" | "marginEur" | "source" | "origin";

const ALIASES: Record<Column, readonly string[]> = {
  target: ["cible", "target", "module", "produit"],
  name: ["nom", "name", "titre", "title", "label", "libelle", "nom_du_filtre", "nom_filtre", "nom_de_la_recherche", "nom_recherche", "filter_name", "search_name", "alert_name", "filtre"],
  url: ["url", "lien", "link", "url_vinted", "vinted_url", "lien_vinted", "search_url", "url_recherche", "lien_recherche", "catalog_url", "adresse"],
  keywords: ["mots_cles", "mot_cle", "mots_cle", "keywords", "keyword", "query", "requete", "recherche", "search", "search_text", "q", "terms"],
  brands: ["marques", "marque", "brand", "brands", "brand_name", "brand_names"],
  sizes: ["tailles", "taille", "size", "sizes"],
  categories: ["categories", "categorie", "category", "rayon"],
  conditions: ["etats", "etat", "condition", "conditions", "etat_article"],
  maxPrice: ["prix_max", "prix_maximum", "prix_maxi", "max_price", "price_max", "maxprice", "price_to", "budget_max", "prix_max_eur", "prix"],
  minPrice: ["prix_min", "prix_minimum", "prix_mini", "min_price", "price_min", "minprice", "price_from"],
  keywordMatch: ["keywordmatch", "keyword_match", "correspondance_mots_cles", "mots_cles_dans"],
  excludedKeywords: ["excludedkeywords", "excluded_keywords", "mots_interdits", "mots_exclus", "banwords", "exclure"],
  excludedBrands: ["excludedbrands", "excluded_brands", "marques_exclues", "marques_ecartees"],
  enabled: ["actif", "active", "enabled", "statut", "status", "on", "suivi"],
  budget: ["budget", "budget_eur", "budget_recherche"],
  marginRate: ["marge_cible_pct", "marge_pct", "marge_cible", "target_margin", "margin_rate", "marge_min_pct", "marge_cible_%"],
  marginEur: ["marge_cible_eur", "marge_eur", "marge_min_eur", "target_margin_eur", "margin_eur"],
  source: ["source"],
  origin: ["origine", "origin"],
};
const COLUMN_OF = new Map<string, Column>(Object.entries(ALIASES).flatMap(([col, names]) => names.map((n) => [headerKey(n), col as Column] as const)));
/** Colonnes qui suffisent à reconnaître un fichier de filtres. */
const FILTER_SIGNAL: ReadonlySet<Column> = new Set(["url", "keywords", "brands", "sizes", "maxPrice", "categories"]);

const CATEGORY_WORDS: Record<string, ItemCategory> = {
  femme: "women", femmes: "women", woman: "women", women: "women",
  homme: "men", hommes: "men", man: "men", men: "men",
  enfant: "kids", enfants: "kids", kid: "kids", kids: "kids", bebe: "kids",
  chaussure: "shoes", chaussures: "shoes", shoe: "shoes", shoes: "shoes",
  sac: "bags", sacs: "bags", bag: "bags", bags: "bags",
  accessoire: "accessories", accessoires: "accessories", accessory: "accessories", accessories: "accessories",
  maison: "home", home: "home", deco: "home",
  electronique: "electronics", electronics: "electronics", high_tech: "electronics",
  autre: "other", autres: "other", other: "other",
};
for (const c of ITEM_CATEGORIES) CATEGORY_WORDS[headerKey(ITEM_CATEGORY_LABELS[c])] = c;

const CONDITION_WORDS: Record<string, ItemCondition> = {
  neuf_avec_etiquette: "new_with_tags", new_with_tags: "new_with_tags", neuf_avec_etiquettes: "new_with_tags",
  neuf_sans_etiquette: "new_without_tags", new_without_tags: "new_without_tags", neuf: "new_without_tags",
  tres_bon_etat: "very_good", very_good: "very_good", tres_bon: "very_good",
  bon_etat: "good", good: "good", bon: "good",
  satisfaisant: "satisfactory", satisfactory: "satisfactory", etat_satisfaisant: "satisfactory",
};
for (const c of ITEM_CONDITIONS) CONDITION_WORDS[headerKey(ITEM_CONDITION_LABELS[c])] = c;

const TRUE_WORDS = new Set(["oui", "yes", "true", "1", "actif", "active", "on", "enabled", "suivi", "vrai", "x"]);
const FALSE_WORDS = new Set(["non", "no", "false", "0", "inactif", "inactive", "off", "pause", "en_pause", "disabled", "faux", "arrete"]);

// ---------------------------------------------------------------- normalisation d'une ligne

/** Champs bruts d'un filtre (CSV, JSON générique ou export Selio), avant validation. */
interface RawFilter {
  target?: unknown;
  name?: unknown;
  url?: unknown;
  keywords?: unknown;
  brands?: unknown;
  sizes?: unknown;
  categories?: unknown;
  conditions?: unknown;
  /** Prix en euros (CSV, JSON générique) ou en centimes (`maxPriceCents`, export Selio). */
  maxPrice?: unknown;
  maxPriceCents?: unknown;
  minPrice?: unknown;
  minPriceCents?: unknown;
  keywordMatch?: unknown;
  excludedKeywords?: unknown;
  excludedBrands?: unknown;
  enabled?: unknown;
  budget?: unknown;
  budgetCents?: unknown;
  marginRate?: unknown;
  marginEur?: unknown;
  marginCents?: unknown;
  source?: unknown;
  origin?: unknown;
}

const asText = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : typeof v === "boolean" ? String(v) : "");
function asList(v: unknown): string[] {
  if (Array.isArray(v)) return v.slice(0, 200).flatMap((x) => asList(x));
  const s = asText(v);
  return s ? s.split(/[|,;\n]/).map((x) => x.trim()).filter(Boolean) : [];
}
const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "") || (Array.isArray(v) && v.length === 0);

function boundedList(values: string[], maxItems: number, maxLength: number, label: string, warnings: string[]): string[] {
  const out: string[] = [];
  let cut = false;
  for (const raw of values) {
    let v = clean(raw, maxLength);
    if (!v) continue;
    if (v.length > maxLength) {
      v = v.slice(0, maxLength).trim();
      cut = true;
    }
    if (!out.some((x) => fold(x) === fold(v))) out.push(v);
  }
  if (out.length > maxItems) warnings.push(`${label} : ${maxItems} au plus, ${out.length - maxItems} ignoré(s).`);
  if (cut) warnings.push(`${label} : valeur raccourcie à ${maxLength} caractères.`);
  return out.slice(0, maxItems);
}

function euroCents(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) : null;
  const s = asText(v).replace(/eur(os?)?/i, "");
  const c = parseEuroInput(s);
  return c !== null && c >= 0 ? c : null;
}
const centsValue = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 1_000_000_000 ? v : null);

function parseTarget(v: unknown, fallback: FilterTarget): FilterTarget {
  const k = headerKey(asText(v));
  if (!k) return fallback;
  if (/track/.test(k)) return "track";
  if (/(bot|radar|achat)/.test(k)) return "bot";
  return fallback;
}

function parseEnabled(v: unknown, warnings: string[]): boolean {
  if (typeof v === "boolean") return v;
  if (isBlank(v)) return true;
  const k = headerKey(asText(v));
  if (TRUE_WORDS.has(k)) return true;
  if (FALSE_WORDS.has(k)) return false;
  warnings.push(`Activation « ${asText(v).slice(0, 20)} » illisible : filtre actif.`);
  return true;
}

function buildRow(raw: RawFilter, line: number, opts: ParseFiltersOptions): FilterRowDraft {
  const errors: string[] = [];
  const warnings: string[] = [];
  const target = parseTarget(raw.target, opts.target ?? "bot");
  let keywords = boundedList(asList(raw.keywords), 10, 60, "Mots-clés", warnings);
  const brands = boundedList(asList(raw.brands), 20, 80, "Marques", warnings);
  const sizes = boundedList(asList(raw.sizes), 20, 40, "Tailles", warnings);
  const categories: ItemCategory[] = [];
  for (const c of asList(raw.categories)) {
    const k = headerKey(c);
    const cat = (ITEM_CATEGORIES as readonly string[]).includes(c) ? (c as ItemCategory) : CATEGORY_WORDS[k];
    if (!cat) warnings.push(`Catégorie « ${clean(c, 40)} » inconnue : ignorée.`);
    else if (!categories.includes(cat)) categories.push(cat);
  }
  const conditions: ItemCondition[] = [];
  for (const c of asList(raw.conditions)) {
    const k = headerKey(c);
    const cond = (ITEM_CONDITIONS as readonly string[]).includes(c) ? (c as ItemCondition) : CONDITION_WORDS[k];
    if (!cond) warnings.push(`État « ${clean(c, 40)} » inconnu : ignoré.`);
    else if (!conditions.includes(cond)) conditions.push(cond);
  }
  let maxPriceCents = raw.maxPriceCents !== undefined ? centsValue(raw.maxPriceCents) : isBlank(raw.maxPrice) ? null : euroCents(raw.maxPrice);
  if (maxPriceCents === null && (!isBlank(raw.maxPrice) || (raw.maxPriceCents !== undefined && raw.maxPriceCents !== null))) warnings.push("Prix maximum illisible : ignoré.");

  let minPriceCents = raw.minPriceCents !== undefined && raw.minPriceCents !== null ? centsValue(raw.minPriceCents) : isBlank(raw.minPrice) ? null : euroCents(raw.minPrice);
  if (minPriceCents === null && (!isBlank(raw.minPrice) || (raw.minPriceCents !== undefined && raw.minPriceCents !== null))) warnings.push("Prix minimum illisible : ignoré.");
  const excludedKeywords = boundedList(asList(raw.excludedKeywords), 30, 60, "Mots interdits", warnings);
  const excludedBrands = boundedList(asList(raw.excludedBrands), 20, 80, "Marques écartées", warnings);
  const km = asText(raw.keywordMatch);
  const keywordMatch: RadarCriteria["keywordMatch"] = km === "title" || km === "word" ? km : "search";

  // Adresse d'une recherche Vinted : mots-clés, prix minimum / maximum, et identifiants Vinted gardés tels quels.
  let vintedParams = "";
  const url = clean(asText(raw.url), 2000);
  if (url) {
    const parsed = opts.parseUrl ? opts.parseUrl(url) : null;
    if (!parsed) warnings.push("Adresse ignorée : ce n'est pas une page de recherche Vinted (https://www.vinted.fr/catalog?…).");
    else {
      if (keywords.length === 0) keywords = boundedList(parsed.keywords, 10, 60, "Mots-clés", warnings);
      if (maxPriceCents === null && parsed.maxPriceCents !== null) maxPriceCents = parsed.maxPriceCents;
      if (minPriceCents === null && typeof parsed.minPriceCents === "number" && parsed.minPriceCents > 0) minPriceCents = parsed.minPriceCents;
      if (parsed.ignored.length) warnings.push(`Non repris depuis l'adresse Vinted : ${parsed.ignored.join(", ")}. À compléter à la main si besoin.`);
      if (parsed.vintedParams) vintedParams = parsed.vintedParams;
    }
  }
  if (maxPriceCents === null) {
    maxPriceCents = 5000;
    warnings.push("Prix maximum absent : 50 € par défaut.");
  }

  let name = clean(asText(raw.name), 120);
  if (name.length > 120) {
    name = name.slice(0, 120).trim();
    warnings.push("Nom raccourci à 120 caractères.");
  }
  // Sans nom (liens V-Tools, fichiers sans colonne « nom ») : un nom lisible tiré des critères, jamais « Filtre 1234 »
  // (retour d'Elias : des milliers de filtres importés doivent rester reconnaissables d'un coup d'œil).
  if (!name) name = autoFilterName({ brands, keywords, sizes, categories, maxPriceCents, vintedParams }) || `Filtre importé ${line}`;

  const enabled = parseEnabled(raw.enabled, warnings);
  if (keywords.length === 0 && brands.length === 0 && sizes.length === 0 && categories.length === 0 && conditions.length === 0 && !vintedParams) {
    errors.push("Aucun critère reconnu (mots-clés, marques, tailles, catégories, états ou adresse de recherche Vinted).");
  }
  const extra = { minPriceCents: minPriceCents ?? 0, keywordMatch, excludedKeywords, excludedBrands, vintedParams };
  const crit = radarCriteria.safeParse({ keywords, brands, sizes, categories, conditions, maxPriceCents, ...extra });
  if (!crit.success) errors.push("Critères invalides.");
  const criteria: RadarCriteria = crit.success ? crit.data : { keywords, brands, sizes, categories, conditions, maxPriceCents, ...extra };
  if (criteria.minPriceCents > 0 && criteria.maxPriceCents > 0 && criteria.minPriceCents > criteria.maxPriceCents) errors.push("Le prix minimum dépasse le prix maximum.");

  const bot: FilterRowDraft["bot"] = {};
  if (target === "bot") {
    const budget = raw.budgetCents !== undefined ? centsValue(raw.budgetCents) : isBlank(raw.budget) ? undefined : euroCents(raw.budget);
    if (budget === null) warnings.push("Budget illisible : valeur par défaut.");
    else if (budget !== undefined) bot.budgetCents = budget;
    if (!isBlank(raw.marginRate)) {
      const r = coerceRate(raw.marginRate);
      if (r === null) warnings.push("Marge cible (%) illisible : valeur par défaut.");
      else bot.targetMarginRate = r;
    }
    const marginCents = raw.marginCents !== undefined ? centsValue(raw.marginCents) : isBlank(raw.marginEur) ? undefined : euroCents(raw.marginEur);
    if (marginCents === null) warnings.push("Marge cible (€) illisible : valeur par défaut.");
    else if (marginCents !== undefined) bot.targetMarginCents = marginCents;
    const src = headerKey(asText(raw.source));
    if (src === "cloud" || src === "en_direct" || src === "direct") bot.source = "cloud";
    else if (src === "demo" || src === "simulateur") bot.source = "demo";
  }
  const origin = opts.origin ?? (asText(raw.origin) ? clean(asText(raw.origin), 200) : null);
  return { line, origin, target, name, enabled, criteria, bot, errors, warnings };
}

// ---------------------------------------------------------------- lecture d'un fichier

function rawFromRecord(rec: Record<string, unknown>): { raw: RawFilter; signal: boolean } {
  const raw: RawFilter = {};
  let signal = false;
  for (const [k, v] of Object.entries(rec)) {
    const col = COLUMN_OF.get(headerKey(k));
    if (!col) continue;
    if (col === "maxPrice") raw.maxPrice = v;
    else if (col === "marginEur") raw.marginEur = v;
    else (raw as Record<string, unknown>)[col] = v;
    if (FILTER_SIGNAL.has(col) && !isBlank(v)) signal = true;
  }
  return { raw, signal };
}

const ARRAY_KEYS = ["filters", "filtres", "searches", "recherches", "saved_searches", "alerts", "alertes", "items", "data", "results"];

function selioRows(file: Record<string, unknown>, opts: ParseFiltersOptions, maxRows: number): { rows: FilterRowDraft[]; settings: BotSettingsExport | null; warnings: string[]; truncated: boolean } {
  const rows: FilterRowDraft[] = [];
  const warnings: string[] = [];
  let truncated = false;
  const bot = (file.bot && typeof file.bot === "object" ? file.bot : {}) as { searches?: unknown; settings?: unknown };
  const track = (file.track && typeof file.track === "object" ? file.track : {}) as { filters?: unknown };
  const sections: [FilterTarget, unknown[]][] = [["bot", Array.isArray(bot.searches) ? bot.searches : []], ["track", Array.isArray(track.filters) ? track.filters : []]];
  let n = 0;
  for (const [target, list] of sections) {
    for (const item of list) {
      n++;
      if (rows.length >= maxRows) {
        truncated = true;
        break;
      }
      const o = (item && typeof item === "object" && !Array.isArray(item) ? item : {}) as Record<string, unknown>;
      const c = (o.criteria && typeof o.criteria === "object" ? o.criteria : {}) as Record<string, unknown>;
      rows.push(buildRow({
        target, name: o.name, enabled: o.enabled, keywords: c.keywords, brands: c.brands, sizes: c.sizes, categories: c.categories, conditions: c.conditions,
        maxPriceCents: c.maxPriceCents, minPriceCents: c.minPriceCents, keywordMatch: c.keywordMatch, excludedKeywords: c.excludedKeywords, excludedBrands: c.excludedBrands, budgetCents: o.budgetCents, marginRate: o.targetMarginRate, marginCents: o.targetMarginCents, source: o.source, origin: o.origin,
      }, n, { ...opts, target }));
    }
  }
  let settings: BotSettingsExport | null = null;
  if (bot.settings !== undefined) {
    const s = botSettingsExport.safeParse(bot.settings);
    if (s.success) settings = s.data;
    else warnings.push("Paramètres du bot illisibles dans le fichier : ignorés.");
  }
  return { rows, settings, warnings, truncated };
}

const VINTED_LINK = /https?:\/\/(?:www\.)?vinted\.[a-z.]{2,10}\/(?:catalog|vetements)[^\s"'<>]*/i;

/**
 * Liens de recherche Vinted collés (migration depuis V-Tools ou un autre bot, qui ne fournissent pas d'export).
 * Un lien par ligne : le texte avant le lien (« Nike TN : https://… ») devient le nom. Plusieurs liens sur une
 * ligne, ou une page entière copiée (Cmd+A, Cmd+C) ou enregistrée en HTML : chaque lien est repris, le texte du
 * lien HTML devient le nom. Doublons écartés. Null si le texte ne contient aucun lien Vinted.
 */
function linkListRows(text: string, opts: ParseFiltersOptions, maxRows: number): ParsedFiltersFile | null {
  const links: { url: string; name: string }[] = [];
  const seen = new Set<string>();
  const add = (rawUrl: string, rawName: string) => {
    const url = rawUrl.replace(/&amp;/g, "&").replace(/[),.;]+$/, "");
    if (!VINTED_LINK.test(url) || seen.has(url)) return;
    seen.add(url);
    links.push({ url, name: rawName.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&[a-z#0-9]+;/gi, " ").replace(/\s+/g, " ").replace(/[\s:;,|\-–—\t]+$/, "").replace(/^[\s\d.)\-–—•*]+/, "").trim().slice(0, 80) });
  };
  for (const a of text.matchAll(/<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]{0,400}?)<\/a>/gi)) add(a[1]!, VINTED_LINK.test(a[2]!) ? "" : a[2]!);
  let ignored = 0;
  if (links.length === 0) {
    const all = new RegExp(VINTED_LINK.source, "gi");
    for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      const ms = [...line.matchAll(all)];
      if (ms.length === 0) ignored++;
      ms.forEach((m, k) => add(m[0], k === 0 && ms.length === 1 ? line.slice(0, m.index) : ""));
    }
  }
  if (links.length === 0) return null;
  const rows = links.slice(0, maxRows).map(({ url, name }, i) => buildRow({ url, ...(name ? { name } : {}) }, i + 1, opts));
  const warnings = ignored > 0 ? [`${ignored} ligne(s) sans lien de recherche Vinted ignorée(s).`] : [];
  return { format: "csv", rows, settings: null, warnings, truncated: links.length > maxRows };
}

/**
 * Lit un fichier de filtres (export Selio, CSV, JSON générique) ligne par ligne. Ne lance jamais : un
 * fichier illisible rend `format: "unknown"` avec une explication.
 */
export function parseFiltersFile(content: string, opts: ParseFiltersOptions = {}): ParsedFiltersFile {
  const maxRows = opts.maxRows ?? FILTERS_IMPORT_MAX_ROWS;
  const text = content.replace(/^﻿/, "");
  const trimmed = text.trim();
  if (!trimmed) return { format: "unknown", rows: [], settings: null, warnings: ["Fichier vide."], truncated: false };
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    let data: unknown;
    try {
      data = JSON.parse(trimmed);
    } catch {
      return { format: "unknown", rows: [], settings: null, warnings: ["JSON illisible."], truncated: false };
    }
    if (data && typeof data === "object" && !Array.isArray(data) && (data as { format?: unknown }).format === FILTERS_EXPORT_FORMAT) {
      const version = (data as { version?: unknown }).version;
      if (typeof version === "number" && version > FILTERS_EXPORT_VERSION) return { format: "unknown", rows: [], settings: null, warnings: ["Export d'une version plus récente de Selio : mettez la page à jour."], truncated: false };
      const r = selioRows(data as Record<string, unknown>, opts, maxRows);
      return { format: "selio", ...r };
    }
    let list: unknown[] | null = Array.isArray(data) ? data : null;
    if (!list && data && typeof data === "object") {
      const o = data as Record<string, unknown>;
      for (const [k, v] of Object.entries(o)) if (ARRAY_KEYS.includes(headerKey(k)) && Array.isArray(v)) { list = v; break; }
      if (!list && rawFromRecord(o).signal) list = [o];
    }
    if (!list) return { format: "unknown", rows: [], settings: null, warnings: ["Aucun filtre reconnu dans ce JSON."], truncated: false };
    const records = list.filter((x): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x));
    const mapped = records.map((r) => rawFromRecord(r));
    if (!mapped.some((m) => m.signal)) return { format: "unknown", rows: [], settings: null, warnings: ["Aucun filtre reconnu dans ce JSON."], truncated: false };
    const rows = mapped.slice(0, maxRows).map((m, i) => buildRow(m.raw, i + 1, opts));
    return { format: "json", rows, settings: null, warnings: [], truncated: mapped.length > maxRows };
  }
  if (trimmed.startsWith("<")) return linkListRows(text, opts, maxRows) ?? { format: "unknown", rows: [], settings: null, warnings: ["Aucun lien de recherche Vinted dans cette page."], truncated: false };
  const table = parseCsv(text.slice(0, 4_000_000));
  const header = (table[0] ?? []).map((h) => COLUMN_OF.get(headerKey(h)) ?? null);
  if (!header.some((c) => c !== null && FILTER_SIGNAL.has(c))) {
    const links = linkListRows(text, opts, maxRows);
    if (links) return links;
  }
  if (!header.some((c) => c !== null && FILTER_SIGNAL.has(c))) return { format: "unknown", rows: [], settings: null, warnings: ["Aucune colonne de filtre reconnue (nom, url, mots-clés, marques, tailles, prix max…)."], truncated: false };
  const unknownCols = (table[0] ?? []).filter((_, j) => header[j] === null).map((h) => clean(h, 40)).filter(Boolean);
  const body = table.slice(1);
  const rows: FilterRowDraft[] = [];
  for (let i = 0; i < body.length && rows.length < maxRows; i++) {
    const raw: RawFilter = {};
    body[i]!.forEach((cell, j) => {
      const col = header[j];
      if (col) (raw as Record<string, unknown>)[col] = cell;
    });
    rows.push(buildRow(raw, i + 2, opts));
  }
  return { format: "csv", rows, settings: null, warnings: unknownCols.length ? [`Colonnes ignorées : ${unknownCols.slice(0, 10).join(", ")}.`] : [], truncated: body.length > maxRows };
}

// ---------------------------------------------------------------- comparaison avec l'existant

export interface ClassifyContext {
  /** Clés (`filterCriteriaKey`) des recherches Selio Bot existantes. */
  botKeys: ReadonlySet<string>;
  /** Clés des filtres Track existants, calculées par `trackKeyOf` (empreinte du serveur). */
  trackKeys: ReadonlySet<string>;
  trackKeyOf: (c: RadarCriteria) => string;
  track: { available: boolean; remaining: number; unavailableMessage: string; quotaMessage: string };
}

export interface ClassifiedRow extends FilterImportPreviewRow {
  draft: FilterRowDraft;
}

/** Statut de chaque ligne : prête, doublon (existant ou plus haut dans le fichier), erreur, hors limite de l'offre. */
export function classifyFilterRows(rows: readonly FilterRowDraft[], ctx: ClassifyContext): ClassifiedRow[] {
  const seen = { bot: new Map<string, number>(), track: new Map<string, number>() };
  let trackLeft = ctx.track.remaining;
  return rows.map((r) => {
    const errors = [...r.errors];
    let status: FilterImportStatus = errors.length ? "error" : "ready";
    if (status === "ready" && r.target === "track" && !ctx.track.available) {
      status = "error";
      errors.push(ctx.track.unavailableMessage);
    }
    if (status === "ready") {
      const key = r.target === "track" ? ctx.trackKeyOf(r.criteria) : filterCriteriaKey(r.criteria);
      const existing = r.target === "track" ? ctx.trackKeys : ctx.botKeys;
      const earlier = seen[r.target].get(key);
      if (existing.has(key)) {
        status = "duplicate";
        errors.push(r.target === "track" ? "Un filtre Track avec les mêmes critères est déjà suivi." : "Une recherche avec les mêmes critères existe déjà.");
      } else if (earlier !== undefined) {
        status = "duplicate";
        errors.push(`Mêmes critères que la ligne ${earlier} du fichier.`);
      } else seen[r.target].set(key, r.line);
    }
    if (status === "ready" && r.target === "track") {
      if (trackLeft <= 0) {
        status = "over_quota";
        errors.push(ctx.track.quotaMessage);
      } else trackLeft--;
    }
    return { line: r.line, target: r.target, name: r.name, status, summary: filterSummary(r.criteria), errors, warnings: r.origin ? [`Fichier ${r.origin}`, ...r.warnings] : r.warnings, draft: r };
  });
}

/** Champs des paramètres du bot qu'un import appliquerait (libellés lisibles). */
export function botSettingsFields(s: BotSettingsExport | null): string[] {
  if (!s) return [];
  const labels: Record<string, string> = {
    alertsEnabled: "Alertes sur le téléphone", alertMinScore: "Note minimale des alertes", quietHours: "Heures calmes", maxPagesPerMinute: "Pages lues par minute",
    threshold: "Achat automatique : note minimale", dailyCapCents: "Achat automatique : plafond par jour", maxItemCents: "Achat automatique : prix maximum par article", cancelWindowMinutes: "Achat automatique : délai d'annulation",
  };
  return [...Object.keys(s.radar ?? {}), ...Object.keys(s.autoBuy ?? {})].map((k) => labels[k] ?? k);
}

// ---------------------------------------------------------------- export

export type ExportableSearch = BotSearchExport;
export type ExportableTrackFilter = TrackFilterExport;

/** Fichier JSON complet et réimportable (identifiants internes, compte Achat et priorité exclus). */
export function buildFiltersExport(input: { exportedAt: string; searches?: readonly Partial<ExportableSearch>[] | null; trackFilters?: readonly Partial<ExportableTrackFilter>[] | null; settings?: BotSettingsExport | null }) {
  const out: { format: typeof FILTERS_EXPORT_FORMAT; version: number; exportedAt: string; bot?: { searches: BotSearchExport[]; settings?: BotSettingsExport }; track?: { filters: TrackFilterExport[] } } = {
    format: FILTERS_EXPORT_FORMAT, version: FILTERS_EXPORT_VERSION, exportedAt: input.exportedAt,
  };
  if (input.searches) {
    out.bot = { searches: input.searches.map((s) => botSearchExport.parse({ name: s.name, enabled: s.enabled, criteria: s.criteria, budgetCents: s.budgetCents, targetMarginRate: s.targetMarginRate, targetMarginCents: s.targetMarginCents, source: s.source })) };
    if (input.settings) out.bot.settings = botSettingsExport.parse(input.settings);
  }
  if (input.trackFilters) out.track = { filters: input.trackFilters.map((f) => trackFilterExport.parse({ name: f.name, enabled: f.enabled, criteria: f.criteria })) };
  return out;
}

/** Taux écrit « 40 % » (toujours avec « % » : relu sans ambiguïté par `coerceRate`, même pour 1 %). */
const percentText = (rate: number) => `${String(Math.round(rate * 1000) / 10).replace(".", ",")} %`;

/** En-têtes du CSV d'export (relus tels quels par l'import). */
export const FILTERS_CSV_HEADERS = ["cible", "nom", "actif", "mots_cles", "marques", "tailles", "categories", "etats", "prix_max", "budget", "marge_cible_pct", "marge_cible_eur", "source", "url_vinted"] as const;

/**
 * CSV pour un tableur : une ligne par filtre, listes séparées par « | », montants en euros (virgule).
 * Formules neutralisées par `toCsv` (=, +, -, @). `searchUrl` : adresse Vinted indicative (`buildSearchUrl`).
 */
export function filtersToCsv(input: { searches?: readonly Partial<ExportableSearch>[] | null; trackFilters?: readonly Partial<ExportableTrackFilter>[] | null }, opts: { searchUrl?: (c: RadarCriteria) => string } = {}): string {
  const rows: (string | number | null)[][] = [[...FILTERS_CSV_HEADERS]];
  const url = (c: RadarCriteria) => {
    try {
      return opts.searchUrl ? opts.searchUrl(c) : "";
    } catch {
      return "";
    }
  };
  const common = (target: FilterTarget, name: string, enabled: boolean, c: RadarCriteria) => [target, name, enabled ? "oui" : "non", c.keywords.join(" | "), c.brands.join(" | "), c.sizes.join(" | "), c.categories.join(" | "), c.conditions.join(" | "), centsToDecimalString(c.maxPriceCents)];
  for (const s of input.searches ?? []) {
    const e = botSearchExport.parse({ name: s.name, enabled: s.enabled, criteria: s.criteria, budgetCents: s.budgetCents, targetMarginRate: s.targetMarginRate, targetMarginCents: s.targetMarginCents, source: s.source });
    rows.push([...common("bot", e.name, e.enabled, e.criteria), centsToDecimalString(e.budgetCents), percentText(e.targetMarginRate), centsToDecimalString(e.targetMarginCents), e.source, url(e.criteria)]);
  }
  for (const f of input.trackFilters ?? []) {
    const e = trackFilterExport.parse({ name: f.name, enabled: f.enabled, criteria: f.criteria });
    rows.push([...common("track", e.name, e.enabled, e.criteria), "", "", "", "", url(e.criteria)]);
  }
  return toCsv(rows);
}

/** Lignes prêtes → JSON générique réimportable (charge utile de confirmation après une archive ZIP). */
export function rowsToImportPayload(rows: readonly FilterRowDraft[]): string {
  return JSON.stringify(rows.filter((r) => r.errors.length === 0).map((r) => ({
    nom: r.name, actif: r.enabled, mots_cles: r.criteria.keywords, marques: r.criteria.brands, tailles: r.criteria.sizes, categories: r.criteria.categories, etats: r.criteria.conditions,
    prix_max: r.criteria.maxPriceCents / 100,
    ...(r.criteria.minPriceCents ? { prix_min: r.criteria.minPriceCents / 100 } : {}),
    ...(r.criteria.keywordMatch !== "search" ? { keywordMatch: r.criteria.keywordMatch } : {}),
    ...(r.criteria.excludedKeywords.length ? { excludedKeywords: r.criteria.excludedKeywords } : {}),
    ...(r.criteria.excludedBrands.length ? { excludedBrands: r.criteria.excludedBrands } : {}),
    ...(r.bot.budgetCents !== undefined ? { budget: r.bot.budgetCents / 100 } : {}),
    ...(r.bot.targetMarginRate !== undefined ? { marge_cible_pct: percentText(r.bot.targetMarginRate) } : {}),
    ...(r.bot.targetMarginCents !== undefined ? { marge_cible_eur: r.bot.targetMarginCents / 100 } : {}),
    ...(r.origin ? { origine: r.origin } : {}),
  })));
}

const AUTO_CATEGORY_WORDS: Record<string, string> = { women: "Femme", men: "Homme", kids: "Enfant", shoes: "Chaussures", bags: "Sacs", accessories: "Accessoires", home: "Maison", electronics: "High-tech", other: "" };
const VINTED_PARAM_WORDS: Record<string, string> = { "brand_ids[]": "marques", "size_ids[]": "tailles", "status_ids[]": "états", "catalog[]": "catégories", "color_ids[]": "couleurs", "material_ids[]": "matières" };

/** Nom automatique d'un filtre importé : « Nike TN · Homme · T. 42 · ≤ 40 € » ; filtres Vinted seuls : « Recherche Vinted (marques, tailles) · ≤ 40 € ». */
export function autoFilterName(c: { brands: string[]; keywords: string[]; sizes: string[]; categories: string[]; maxPriceCents: number | null; vintedParams?: string }): string {
  const what = [...c.brands.slice(0, 2), c.keywords.slice(0, 3).join(" ")].filter((x) => x && x.trim()).join(" ");
  const kinds = [...new Set([...new URLSearchParams(c.vintedParams ?? "").keys()].map((k) => VINTED_PARAM_WORDS[k]).filter(Boolean))];
  const parts = [
    what || (kinds.length ? `Recherche Vinted (${kinds.join(", ")})` : ""),
    c.categories[0] ? AUTO_CATEGORY_WORDS[c.categories[0]] ?? "" : "",
    c.sizes[0] ? `T. ${c.sizes.slice(0, 2).join("/")}` : "",
    c.maxPriceCents && c.maxPriceCents > 0 ? `≤ ${Math.round(c.maxPriceCents / 100)} €` : "",
  ].filter(Boolean);
  return parts.join(" · ").slice(0, 120);
}
