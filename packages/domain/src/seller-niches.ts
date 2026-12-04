import type { StockArticleType } from "@selio/contracts";

/**
 * Analyse anonymisée des vendeurs concurrents (D79) : fonctions pures, sans aucune donnée d'identité.
 *
 * Règles imposées par l'avis transmis par Ibrahim (4 décembre 2026), reprises telles quelles :
 * - flux sans rétention : le lecteur ne passe ici QUE des observations déjà réduites (tranche de ventes, marque,
 *   type d'article, prix) ; aucun pseudo, identifiant, URL ni photo de vendeur n'entre dans ces fonctions ni n'en sort ;
 * - groupes d'au moins `SELLER_NICHE_MIN_SELLERS` vendeurs distincts (10 ; l'avis demande 5, idéalement 10) : en
 *   dessous, la niche n'est pas affichée du tout ;
 * - tranches larges de ventes (jamais un chiffre exact) ;
 * - niches larges : marque × type d'article, sans taille, couleur ni état.
 *
 * Distinguer les vendeurs sans les identifier : le lecteur fournit pour chaque observation une clé de comptage
 * ÉPHÉMÈRE (`countingKey`), valable pour un seul passage d'agrégation et jamais enregistrée (voir le cœur).
 */

export const SELLER_NICHE_MIN_SELLERS = 10;

/** Tranches de ventes affichées (bornes incluses ; la dernière est ouverte). */
export const SELLER_SALES_BANDS = [
  { id: "50_200", min: 50, max: 200, label: "50 à 200 ventes" },
  { id: "200_1000", min: 200, max: 1000, label: "200 à 1 000 ventes" },
  { id: "1000_plus", min: 1000, max: null, label: "Plus de 1 000 ventes" },
] as const;
export type SellerSalesBand = (typeof SELLER_SALES_BANDS)[number]["id"];

/** Tranche d'un vendeur d'après son nombre de ventes (ou d'évaluations) ; null sous 50 : petit vendeur, ignoré. */
export function salesBandOf(sales: number): SellerSalesBand | null {
  if (!Number.isFinite(sales) || sales < 50) return null;
  return SELLER_SALES_BANDS.find((b) => sales >= b.min && (b.max === null || sales < b.max))?.id ?? null;
}

/** Observation réduite, telle que le lecteur la transmet : rien qui identifie le vendeur. */
export interface SellerNicheObservation {
  /** Clé de comptage éphémère du passage (jamais enregistrée) : sert seulement à compter les vendeurs distincts. */
  countingKey: string;
  band: SellerSalesBand;
  brand: string;
  type: StockArticleType;
  priceCents: number | null;
}

export interface SellerNicheStat {
  band: SellerSalesBand;
  brand: string;
  type: StockArticleType;
  /** Nombre de vendeurs distincts, arrondi à la dizaine inférieure (« 10 vendeurs et plus », « 20 et plus »…). */
  sellersAtLeast: number;
  /** Annonces observées, arrondies à la dizaine inférieure. */
  listingsAtLeast: number;
  /** Prix médian des annonces, arrondi à l'euro. */
  medianPriceCents: number | null;
}

const normBrand = (b: string) => b.trim().replace(/\s+/g, " ");
const floor10 = (n: number) => Math.floor(n / 10) * 10;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  const v = s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  return Math.round(v / 100) * 100;
}

/**
 * Agrège les observations d'un passage en statistiques par niche (tranche × marque × type), puis ne garde que les
 * niches d'au moins `minSellers` vendeurs distincts. Les clés de comptage ne sortent jamais d'ici.
 */
export function aggregateSellerNiches(observations: readonly SellerNicheObservation[], minSellers = SELLER_NICHE_MIN_SELLERS): SellerNicheStat[] {
  const min = Math.max(SELLER_NICHE_MIN_SELLERS, Math.floor(minSellers));
  const groups = new Map<string, { band: SellerSalesBand; brand: string; type: StockArticleType; sellers: Set<string>; listings: number; prices: number[] }>();
  for (const o of observations) {
    const brand = normBrand(o.brand);
    if (!brand) continue;
    const key = `${o.band}|${brand.toLowerCase()}|${o.type}`;
    const g = groups.get(key) ?? { band: o.band, brand, type: o.type, sellers: new Set<string>(), listings: 0, prices: [] };
    g.sellers.add(o.countingKey);
    g.listings++;
    if (o.priceCents !== null && o.priceCents > 0) g.prices.push(o.priceCents);
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => g.sellers.size >= min)
    .map((g) => ({ band: g.band, brand: g.brand, type: g.type, sellersAtLeast: floor10(g.sellers.size), listingsAtLeast: floor10(g.listings), medianPriceCents: median(g.prices) }))
    .sort((a, b) => b.sellersAtLeast - a.sellersAtLeast || b.listingsAtLeast - a.listingsAtLeast || a.brand.localeCompare(b.brand, "fr"));
}
