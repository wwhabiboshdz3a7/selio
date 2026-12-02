import { describe, expect, it } from "vitest";
import { priceCheck } from "./DraftCard";

describe("Studio : avis sur le prix de vente", () => {
  it("compare au prix du marché : trop haut au-delà de +25 %, trop bas sous -20 %, sinon bon prix", () => {
    expect(priceCheck(4000, 3000)?.tone).toBe("high");
    expect(priceCheck(2000, 3000)?.tone).toBe("low");
    expect(priceCheck(3200, 3000)).toMatchObject({ tone: "ok", text: expect.stringContaining("30,00") });
    expect(priceCheck(null, 3000)).toBeNull();
    expect(priceCheck(3000, null)).toBeNull();
  });
});
