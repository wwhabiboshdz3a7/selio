import { describe, expect, it } from "vitest";
import { salesTrend, withSalesTrends } from "./sales-trends";

describe("badges de tendance du flux des ventes", () => {
  it("« Très demandé » (top 3, 5 ventes), « En hausse » (+50 %, 3 ventes), « Nouveau » (rien avant, 2 ventes)", () => {
    expect(salesTrend({ sold: 8, previousSold: 8 }, 0)).toBe("hot");
    expect(salesTrend({ sold: 4, previousSold: 4 }, 1)).toBeNull();
    expect(salesTrend({ sold: 6, previousSold: 4 }, 5)).toBe("rising");
    expect(salesTrend({ sold: 5, previousSold: 4 }, 5)).toBeNull();
    expect(salesTrend({ sold: 2, previousSold: 0 }, 9)).toBe("new");
    expect(salesTrend({ sold: 1, previousSold: 0 }, 9)).toBeNull();
  });
  it("ajoute la période précédente et le badge, niche par niche", () => {
    const rows = [
      { brand: "Nike", category: "shoes" as const, sold: 9, estimatedShare: 0.5, medianPriceCents: 4000, lastSoldAt: null },
      { brand: "Levi's", category: "men" as const, sold: 3, estimatedShare: 0.5, medianPriceCents: 2500, lastSoldAt: null },
    ];
    const out = withSalesTrends(rows, [{ brand: "Nike", category: "shoes", sold: 9 }, { brand: "Levi's", category: "men", sold: 1 }]);
    expect(out.map((r) => [r.previousSold, r.trend])).toEqual([[9, "hot"], [1, "rising"]]);
  });
});
