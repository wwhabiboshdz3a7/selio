import { describe, expect, it } from "vitest";
import { SELLER_NICHE_MIN_SELLERS, aggregateSellerNiches, salesBandOf, type SellerNicheObservation } from "./seller-niches";

const obs = (n: number, over: Partial<SellerNicheObservation> = {}): SellerNicheObservation[] =>
  Array.from({ length: n }, (_, i) => ({ countingKey: `k${i}`, band: "200_1000", brand: "Levi's", type: "jean", priceCents: 2000 + i * 100, ...over }));

describe("analyse anonymisée des vendeurs (D79)", () => {
  it("tranches larges, jamais un chiffre exact ; sous 50 ventes : ignoré", () => {
    expect(salesBandOf(12)).toBeNull();
    expect(salesBandOf(50)).toBe("50_200");
    expect(salesBandOf(450)).toBe("200_1000");
    expect(salesBandOf(5000)).toBe("1000_plus");
  });

  it("une niche s'affiche à partir de 10 vendeurs distincts, jamais en dessous", () => {
    expect(SELLER_NICHE_MIN_SELLERS).toBe(10);
    expect(aggregateSellerNiches(obs(9))).toEqual([]);
    // 30 annonces mais seulement 9 vendeurs : toujours rien.
    expect(aggregateSellerNiches([...obs(9), ...obs(9), ...obs(9), ...obs(3)])).toEqual([]);
    const [stat] = aggregateSellerNiches(obs(14));
    expect(stat).toMatchObject({ band: "200_1000", brand: "Levi's", type: "jean", sellersAtLeast: 10, listingsAtLeast: 10 });
  });

  it("un seuil plus bas que 10 n'est jamais accepté", () => {
    expect(aggregateSellerNiches(obs(6), 5)).toEqual([]);
  });

  it("aucune clé de comptage ni identifiant dans le résultat ; prix médian arrondi à l'euro", () => {
    const out = aggregateSellerNiches(obs(12));
    expect(JSON.stringify(out)).not.toMatch(/k\d/);
    expect(out[0]!.medianPriceCents! % 100).toBe(0);
  });
});
