import { describe, expect, it } from "vitest";
import { STUDIO_MAX_PHOTOS, studioPhotoRule, type PhotoRole } from "@selio/contracts";
import { STUDIO_LOT_MAX_PHOTOS, nextLotChunk, orderPhotosByRule, photoRuleFor, splitLotArticles } from "./studio-rules";

describe("règles de classement des photos", () => {
  const roles: Record<string, PhotoRole> = { a: "label", b: "back", c: "front", d: "detail" };
  it("sans règle : face, dos, détail, étiquette ; avec règle « dos en couverture » : le dos d'abord", () => {
    expect(orderPhotosByRule(["a", "b", "c", "d"], (id) => roles[id], null)).toEqual(["c", "b", "d", "a"]);
    const rule = studioPhotoRule.parse({ type: "jean", coverRole: "back" });
    expect(orderPhotosByRule(["a", "b", "c", "d"], (id) => roles[id], rule)).toEqual(["b", "c", "d", "a"]);
  });
  it("règle trouvée d'après le titre de l'annonce", () => {
    const rules = [studioPhotoRule.parse({ type: "jean", coverRole: "detail", coverStyle: "folded" }), studioPhotoRule.parse({ type: "pull" })];
    expect(photoRuleFor(rules, { title: "Jean Levi's 501 bleu" })?.coverRole).toBe("detail");
    expect(photoRuleFor(rules, { title: "Robe d'été" })).toBeNull();
  });
});

describe("grand lot de photos (jusqu'à 400)", () => {
  it("découpe en parts de 12 au plus, en reportant le dernier article qui peut continuer", () => {
    expect(STUDIO_LOT_MAX_PHOTOS).toBe(400);
    const ids = Array.from({ length: 30 }, (_, i) => `p${i}`);
    const c1 = nextLotChunk(ids, []);
    expect(c1.ids).toHaveLength(STUDIO_MAX_PHOTOS);
    expect(c1.last).toBe(false);
    const s1 = splitLotArticles([{ photoIds: c1.ids.slice(0, 5) }, { photoIds: c1.ids.slice(5) }], c1.last);
    expect(s1.now).toHaveLength(1);
    expect(s1.carry).toEqual(c1.ids.slice(5));
    const c2 = nextLotChunk(c1.rest, s1.carry);
    expect(c2.ids.slice(0, 7)).toEqual(c1.ids.slice(5));
    expect(c2.ids).toHaveLength(STUDIO_MAX_PHOTOS);
    // Dernière part : tout est traité, rien n'est reporté.
    expect(splitLotArticles([{ photoIds: ["x"] }, { photoIds: ["y"] }], true)).toEqual({ now: [{ photoIds: ["x"] }, { photoIds: ["y"] }], carry: [] });
    // Un article qui remplit toute une part n'est jamais reporté (sinon la part suivante n'avancerait pas).
    expect(splitLotArticles([{ photoIds: c1.ids }], false).carry).toEqual([]);
  });
});
