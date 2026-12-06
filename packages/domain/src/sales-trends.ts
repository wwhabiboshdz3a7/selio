import type { TrackSalesFeedRow, TrackSalesTrend } from "@selio/contracts";

/** Badge d'une niche (voir TRACK_SALES_TRENDS) : « Très demandé » d'abord, puis « En hausse », puis « Nouveau ». */
export function salesTrend(row: { sold: number; previousSold: number }, rank: number): TrackSalesTrend | null {
  if (rank < 3 && row.sold >= 5) return "hot";
  if (row.previousSold > 0 && row.sold >= 3 && row.sold >= row.previousSold * 1.5) return "rising";
  if (row.previousSold === 0 && row.sold >= 2) return "new";
  return null;
}

/** Ajoute la période précédente et le badge à chaque niche (lignes déjà triées par ventes décroissantes). */
export function withSalesTrends(rows: readonly TrackSalesFeedRow[], previous: readonly { brand: string; category: string; sold: number }[]): TrackSalesFeedRow[] {
  const before = new Map(previous.map((p) => [`${p.brand}|${p.category}`, p.sold]));
  return rows.map((r, i) => {
    const previousSold = before.get(`${r.brand}|${r.category}`) ?? 0;
    return { ...r, previousSold, trend: salesTrend({ sold: r.sold, previousSold }, i) };
  });
}
