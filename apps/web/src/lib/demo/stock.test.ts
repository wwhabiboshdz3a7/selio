import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDemoStorage } from "@selio/demo-data";
import { STOCK_ARTICLE_TYPES, stockAutopilotSettings } from "@selio/contracts";
import { DemoClient } from "./client";

/** Gestion de stock intelligente dans la démonstration : mêmes règles que le serveur, rien n'est fait sur Vinted. */
let client: DemoClient;
const now = new Date("2026-11-27T09:00:00Z");
beforeEach(async () => {
  client = new DemoClient(new MemoryDemoStorage(), () => now);
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
});

describe("gestion de stock intelligente (démonstration)", () => {
  it("coupée par défaut ; 8 recettes ; activée, les décisions sont « en attente » et notées au journal", async () => {
    const o = await client.getStockAutopilot();
    expect(o.settings.enabled).toBe(false);
    expect(o.recipes).toHaveLength(8);
    expect(o.heavyActionsEnabled).toBe(false);
    const after = await client.updateStockAutopilot({ settings: stockAutopilotSettings.parse({ enabled: true }), republishAfterDays: 7 });
    expect(after.settings.enabled).toBe(true);
    const journal = await client.stockJournal({});
    expect(journal.items.some((e) => e.kind === "settings")).toBe(true);
    const decisions = journal.items.filter((e) => e.kind === "republish" || e.kind === "price_drop");
    expect(decisions.every((e) => e.status === "waiting")).toBe(true);
    // Second passage : jamais deux décisions ouvertes pour la même annonce et la même sorte (idempotence).
    await client.runStockAutopilot();
    const open = (await client.stockJournal({ status: "waiting", pageSize: 200 })).items.map((e) => `${e.kind}:${e.itemId}`);
    expect(new Set(open).size).toBe(open.length);
    // Coupée : les décisions ouvertes sont annulées.
    await client.updateStockAutopilot({ settings: stockAutopilotSettings.parse({ enabled: false }) });
    expect((await client.stockJournal({ status: "waiting" })).total).toBe(0);
  });

  it("le Dressing suit les délais par type d'article", async () => {
    const before = (await client.getDressing({ filter: "due" })).listings.length;
    await client.updateStockAutopilot({ settings: stockAutopilotSettings.parse({ byType: STOCK_ARTICLE_TYPES.map((type) => ({ type, republishAfterDays: 90 })) }) });
    const due = (await client.getDressing({ filter: "due" })).listings;
    expect(before).toBeGreaterThan(due.length);
    expect(due.every((l) => l.performance.daysOnline >= 90)).toBe(true);
  });
});
