import { describe, expect, it } from "vitest";
import { priceVerdict, quickPrice } from "./price";
import { mapLimit } from "./speed";

describe("Studio : prix de vente comparé à la fourchette du marché", () => {
  it("dans la fourchette → publiable ; au-dessus → trop haut ; en dessous → trop bas", () => {
    expect(priceVerdict(2500, 2000, 3000)?.tone).toBe("in");
    expect(priceVerdict(2000, 2000, 3000)?.tone).toBe("in");
    expect(priceVerdict(3100, 2000, 3000)).toMatchObject({ tone: "high", title: "Prix trop haut" });
    expect(priceVerdict(1500, 2000, 3000)).toMatchObject({ tone: "low", title: "Prix trop bas" });
    expect(priceVerdict(null, 2000, 3000)).toBeNull();
    expect(priceVerdict(2500, null, 3000)).toBeNull();
  });

  it("mode rapide : prix hors fourchette → gardé en stock avec la raison", () => {
    expect(quickPrice(null, 2400, 2000, 3000)).toEqual({ priceCents: 2400, publish: true, reason: null });
    expect(quickPrice(2600, 2400, 2000, 3000)).toEqual({ priceCents: 2600, publish: true, reason: null });
    expect(quickPrice(5000, 2400, 2000, 3000)).toMatchObject({ publish: false, reason: expect.stringContaining("Prix trop haut") });
  });

  it("mapLimit garde l'ordre et respecte la limite", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapLimit([30, 10, 20, 5], 2, async (ms, i) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, ms));
      running--;
      return i;
    });
    expect(out).toEqual([0, 1, 2, 3]);
    expect(peak).toBe(2);
  });
});
