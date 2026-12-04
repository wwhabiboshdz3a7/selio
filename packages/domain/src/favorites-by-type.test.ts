import { describe, expect, it } from "vitest";
import { orgSettings } from "@selio/contracts";
import { decideFavoriteMessage, favoriteRuleFor } from "./favorites";

const base = orgSettings.parse({}).automation.favorites;
const now = new Date("2026-12-04T12:00:00Z");
const ctx = (settings: typeof base, item: { title: string; category: "men" | "women" | "other" }) => decideFavoriteMessage({
  settings, item, seenAt: now, now, conversationExists: false, messagesToBuyerLast24h: 0, itemAvailable: true, listedPriceCents: 4000, floorPriceCents: null,
});

describe("messages aux favoris par type d'article", () => {
  const settings = {
    ...base,
    offerRate: 0.1,
    byType: [
      { type: "doudoune" as const, audience: "women" as const, enabled: true, offerRate: 0.2, message: "Doudoune : {prix} pour vous !" },
      { type: "jean" as const, audience: null, enabled: true, offerRate: null, message: null },
      { type: "tshirt" as const, audience: null, enabled: false, offerRate: null, message: null },
    ],
  };

  it("règle exacte (type et public), puis règle du type, puis réglage général", () => {
    expect(favoriteRuleFor(settings, { title: "Doudoune The North Face", category: "women" })).toMatchObject({ offerRate: 0.2, message: "Doudoune : {prix} pour vous !", ruleLabel: "Doudoune · Femme" });
    // Doudoune homme : pas de règle doudoune générique → réglage général.
    expect(favoriteRuleFor(settings, { title: "Doudoune The North Face", category: "men" })).toMatchObject({ offerRate: 0.1, ruleLabel: null });
    // Jean (règle sans valeurs) : remise et message généraux.
    expect(favoriteRuleFor(settings, { title: "Jean Levi's 501", category: "men" })).toMatchObject({ offerRate: 0.1, message: base.message, ruleLabel: expect.stringContaining("Jean") });
  });

  it("la remise du type est appliquée ; un type coupé n'écrit pas", () => {
    expect(ctx(settings, { title: "Doudoune The North Face", category: "women" })).toMatchObject({ send: true, offerCents: 3200 });
    expect(ctx(settings, { title: "Jean Levi's 501", category: "men" })).toMatchObject({ send: true, offerCents: 3600 });
    expect(ctx(settings, { title: "T-shirt Nike", category: "men" })).toMatchObject({ send: false, code: "type_off" });
  });

  it("« T-shirt » est un t-shirt, pas une chemise", async () => {
    const { articleTypeOf } = await import("./stock-autopilot");
    expect(articleTypeOf({ title: "T-shirt Nike", category: "men" })).toBe("tshirt");
    expect(articleTypeOf({ title: "Chemise Oxford Ralph Lauren", category: "men" })).toBe("chemise");
  });

  it("une seule règle par type et par public", () => {
    const dup = orgSettings.safeParse({ automation: { favorites: { byType: [{ type: "jean" }, { type: "jean" }] } } });
    expect(dup.success).toBe(false);
  });
});

describe("réponses types des favoris", () => {
  it("un message prêt par type, avec les variables et sans « dernier prix »", async () => {
    const { FAVORITE_MESSAGE_PRESETS, favoriteMessagePreset } = await import("./favorites");
    for (const text of Object.values(FAVORITE_MESSAGE_PRESETS)) {
      expect(text).toContain("{prix}");
      expect(text).not.toMatch(/dernier prix/i);
    }
    expect(favoriteMessagePreset("doudoune")).toMatch(/doudoune/);
    expect(favoriteMessagePreset("maison")).toContain("{article}");
  });
});
