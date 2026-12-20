import { describe, expect, it } from "vitest";
import { buildSearchUrl, parseSearchUrl } from "./v1-catalog";

describe("Adresse d'une recherche Vinted → critères Selio (parseSearchUrl)", () => {
  it("relit ce que buildSearchUrl écrit : mots-clés, prix minimum et maximum", () => {
    const url = buildSearchUrl({ keywords: ["jean 501"], brands: ["Levi's"], maxPriceCents: 3500 });
    expect(parseSearchUrl(url)).toEqual({ host: "www.vinted.fr", keywords: ["jean 501 Levi's"], maxPriceCents: 3500, minPriceCents: null, ignored: [], vintedParams: "", kept: [] });
    const withMin = buildSearchUrl({ keywords: ["jean"], minPriceCents: 1000, maxPriceCents: 3500 });
    expect(withMin).toContain("price_from=10");
    expect(parseSearchUrl(withMin)).toMatchObject({ minPriceCents: 1000, maxPriceCents: 3500 });
  });

  it("accepte les autres domaines Vinted et les chemins de catégorie, liste les identifiants non repris", () => {
    const r = parseSearchUrl("https://www.vinted.be/catalog/2050-vetements?search_text=robe%20s%C3%A9zane&price_from=5&price_to=42,5&brand_ids[]=53&size_ids[]=207&status_ids[]=6&order=newest_first");
    expect(r).toMatchObject({ host: "www.vinted.be", keywords: ["robe sézane"], maxPriceCents: 4250, minPriceCents: 500 });
    expect(r!.ignored).not.toContain("prix minimum");
    expect(r!.kept).toEqual(expect.arrayContaining(["marques", "tailles", "états"]));
    expect(r!.vintedParams).toMatch(/brand_ids%5B%5D=\d+/);
    // Renvoyés tels quels : la recherche reconstruite garde marques, tailles et états.
    const again = new URL(buildSearchUrl({ keywords: r!.keywords, maxPriceCents: 5000, vintedParams: r!.vintedParams }));
    expect(again.searchParams.getAll("brand_ids[]").length).toBeGreaterThan(0);
  });

  it("refuse tout ce qui n'est pas une page catalogue Vinted en https", () => {
    for (const bad of [
      "http://www.vinted.fr/catalog?search_text=x",
      "https://vinted.fr.evil.example/catalog?search_text=x",
      "https://www.vinted.fr/items/123-jean",
      "https://user:pass@www.vinted.fr/catalog?search_text=x",
      "https://www.vinted.fr:8443/catalog?search_text=x",
      "javascript:alert(1)",
      "pas une adresse",
    ]) expect(parseSearchUrl(bad), bad).toBeNull();
  });

  it("borne les mots-clés (10 de 60 caractères au plus) et ignore un prix absurde", () => {
    const long = Array.from({ length: 20 }, (_, i) => `mot${i}`).join(" ") + " " + "x".repeat(80);
    const r = parseSearchUrl(`https://www.vinted.fr/catalog?search_text=${encodeURIComponent(long)}&price_to=-3`);
    expect(r!.keywords).toHaveLength(10);
    expect(r!.keywords.every((k) => k.length <= 60)).toBe(true);
    expect(r!.maxPriceCents).toBeNull();
  });
});
