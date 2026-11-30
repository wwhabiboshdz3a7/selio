import { describe, expect, it } from "vitest";
import { filterCatalogItems, matchesCatalogCriteria, textHasPhrase } from "./v1-catalog";

const card = (title: string, over: Partial<{ brand: string | null; size: string | null; priceCents: number }> = {}) => ({ title, brand: "Levi's", size: "W32", condition: null, priceCents: 2500, ...over });

describe("filtres de précision (titre, mots interdits, marques écartées, prix minimum)", () => {
  it("mot entier ou expression, sans tenir compte des accents, de la casse ni de la ponctuation", () => {
    expect(textHasPhrase("Jean Levi's 501 bleu", "501", true)).toBe(true);
    expect(textHasPhrase("Jean Levi's 5010 bleu", "501", true)).toBe(false);
    expect(textHasPhrase("Jeans Levi's", "jean", true)).toBe(false);
    expect(textHasPhrase("Jeans Levi's", "jean", false)).toBe(true);
    expect(textHasPhrase("Robe SÉZANE fleurie", "sezane", true)).toBe(true);
    expect(textHasPhrase("Levi’s 501", "levis", true)).toBe(true);
    expect(textHasPhrase("Doudoune The North Face", "north face", true)).toBe(true);
    expect(textHasPhrase("Doudoune North-Face", "north face", true)).toBe(true);
  });

  it("« search » (défaut) : les mots-clés ne sont pas vérifiés sur la carte (comportement d'origine)", () => {
    expect(matchesCatalogCriteria(card("Veste en jean"), { keywords: ["501"] })).toBe(true);
  });

  it("« title » / « word » : chaque mot-clé doit figurer dans le titre", () => {
    expect(matchesCatalogCriteria(card("Jean Levi's 501"), { keywords: ["501", "jean"], keywordMatch: "word" })).toBe(true);
    expect(matchesCatalogCriteria(card("Jean Levi's 5010"), { keywords: ["501"], keywordMatch: "word" })).toBe(false);
    expect(matchesCatalogCriteria(card("Jean Levi's 5010"), { keywords: ["501"], keywordMatch: "title" })).toBe(true);
    expect(matchesCatalogCriteria(card("Jean Levi's 501"), { keywords: ["501", "noir"], keywordMatch: "title" })).toBe(false);
    expect(matchesCatalogCriteria(card(""), { keywords: ["501"], keywordMatch: "title" })).toBe(false);
  });

  it("mots interdits (mot entier) et marques écartées", () => {
    const c = { excludedKeywords: ["lot", "abîmé"], excludedBrands: ["Zara"] };
    expect(matchesCatalogCriteria(card("Lot de 3 jeans"), c)).toBe(false);
    expect(matchesCatalogCriteria(card("Jean légèrement ABIME"), c)).toBe(false);
    expect(matchesCatalogCriteria(card("Jean slotted"), c)).toBe(true);
    expect(matchesCatalogCriteria(card("Jean", { brand: "ZARA" }), c)).toBe(false);
    expect(matchesCatalogCriteria(card("Jean", { brand: null }), c)).toBe(true);
  });

  it("prix minimum et maximum", () => {
    const c = { minPriceCents: 1000, maxPriceCents: 3000 };
    expect(filterCatalogItems([card("a", { priceCents: 999 }), card("b", { priceCents: 1000 }), card("c", { priceCents: 3000 }), card("d", { priceCents: 3001 })], c).map((i) => i.title)).toEqual(["b", "c"]);
  });
});
