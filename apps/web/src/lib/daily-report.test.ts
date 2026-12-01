import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@selio/contracts";
import { dailyReport } from "./daily-report";

const e = (verb: ActivityEntry["verb"], automatic = true, status: ActivityEntry["status"] = "done"): ActivityEntry => ({ id: Math.random().toString(36), at: "2026-12-01T10:00:00.000Z", category: "messages", verb, actor: { kind: automatic ? "selio" : "member", userId: null, name: "Selio" }, automatic, status, summary: "", link: null, itemId: null, itemTitle: null, counterpart: null, priceCents: null, purchaseCents: null });

describe("rapport du jour", () => {
  it("compte les actions faites et les dit en une phrase", () => {
    const r = dailyReport([e("automation.reply_sent"), e("automation.reply_sent"), e("negotiation.countered"), e("item.price_changed", false), e("studio.listing_written"), e("order.created"), e("automation.reply_sent", true, "failed")]);
    expect(r.total).toBe(6);
    expect(r.automatic).toBe(5);
    expect(r.sentence).toBe("Aujourd'hui : 2 réponses envoyées aux acheteurs, 1 offre traitée, 1 prix changé, 1 annonce rédigée par Studio et 1 vente. 5 actions faites automatiquement, sans clic de votre part.");
  });
  it("journée vide : une phrase claire", () => {
    expect(dailyReport([]).sentence).toMatch(/^Rien pour l'instant aujourd'hui/);
  });
});
