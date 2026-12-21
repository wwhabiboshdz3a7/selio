import { describe, expect, it } from "vitest";
import { CATEGORY_TREE, VINTED_BRANDS, suggestBrands } from "./vinted-catalog";

describe("marques et catégories comme sur Vinted", () => {
  it("Z → marques en Z, ZA → en ZA, ZAR → Zara seule ; sans accent ni majuscule ; déjà choisies écartées", () => {
    expect(suggestBrands("z")).toEqual(["Zadig & Voltaire", "Zara"]);
    expect(suggestBrands("ZAR")).toEqual(["Zara"]);
    expect(suggestBrands("sez")[0]).toBe("Sézane");
    expect(suggestBrands("nik", 8, ["Nike"])).not.toContain("Nike");
    expect(suggestBrands("")).toEqual([]);
    // Commence par d'abord, contient ensuite.
    expect(suggestBrands("face")).toContain("The North Face");
  });
  it("liste sans doublon ; Homme contient les joggings", () => {
    expect(new Set(VINTED_BRANDS).size).toBe(VINTED_BRANDS.length);
    expect(CATEGORY_TREE.men!.map((c) => c.label)).toContain("Joggings");
  });
});
