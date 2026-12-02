import { describe, expect, it } from "vitest";
import type { ActivityEntry } from "@selio/contracts";
import { dailyReport, weeklyRecap } from "./daily-report";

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

describe("récap de la semaine", () => {
  const now = new Date("2026-12-02T12:00:00.000Z");
  const at = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  const e = (verb: string, daysAgo: number, automatic = true) => ({ id: `${verb}-${daysAgo}-${Math.random()}`, at: at(daysAgo), verb, status: "done", automatic }) as never;
  it("compare la semaine à la moyenne des 3 semaines d'avant, avec le taux d'offres acceptées", () => {
    const entries = [
      e("order.created", 1), e("order.created", 2), e("order.created", 3),
      e("order.created", 9), e("order.created", 16), e("order.created", 23),
      e("negotiation.accepted", 1), e("negotiation.refused", 2),
      e("message.sent", 10),
    ];
    const r = weeklyRecap(entries, now);
    const sales = r.lines.find((l) => l.key === "sales")!;
    expect(sales).toMatchObject({ count: 3, average: 1, trend: "up" });
    expect(r.lines.find((l) => l.key === "replies")).toMatchObject({ count: 0, trend: "down" });
    expect(r.acceptRate).toBe(0.5);
    expect(r.sentence).toContain("3 ventes");
    expect(r.weekKey).toBe("2026-11-30");
  });
  it("sans historique : pas de comparaison inventée", () => {
    const r = weeklyRecap([e("order.created", 1)], now);
    expect(r.lines[0]).toMatchObject({ count: 1, average: null, trend: null });
  });
});
