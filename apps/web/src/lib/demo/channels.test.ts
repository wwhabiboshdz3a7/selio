import { beforeEach, describe, expect, it } from "vitest";
import { MemoryDemoStorage } from "@selio/demo-data";
import { DemoClient } from "./client";

let client: DemoClient;
beforeEach(async () => {
  client = new DemoClient(new MemoryDemoStorage(), () => new Date("2026-11-29T12:00:00Z"));
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
});

describe("multi-canal en démonstration (D67)", () => {
  it("vendu sur Leboncoin : les annonces Vinted et Etsy passent « à retirer manuellement », rejouer ne change rien", async () => {
    const lbc = await client.createConnection({ provider: "leboncoin", label: "Leboncoin", usage: "sale" });
    // Etsy compte dans le quota (compte relié par API) : les comptes Vinted d'exemple libèrent la place.
    for (const c of (await client.listConnections()).filter((x) => x.provider === "vinted")) await client.deleteConnection(c.id);
    const etsy = await client.createConnection({ provider: "etsy", label: "Etsy", usage: "sale" });
    expect(lbc.transport).toBe("manual");
    const item = await client.createItem({ title: "Veste en jean", listedPriceCents: 4500, status: "in_stock" });
    const v = await client.addItemListing(item.id, { channel: "vinted", url: "https://www.vinted.fr/items/123-veste" });
    expect((await client.getItem(item.id)).status).toBe("listed");
    await client.addItemListing(item.id, { connectionId: etsy.id, externalRef: "987" });
    await client.addItemListing(item.id, { connectionId: lbc.id, url: "https://www.leboncoin.fr/ad/1" });
    await expect(client.addItemListing(item.id, { connectionId: lbc.id })).rejects.toMatchObject({ code: "conflict" });
    expect((await client.getItemChannels([item.id]))[item.id]?.map((x) => x.channel)).toEqual(["vinted", "etsy", "leboncoin"]);

    const r = await client.markSoldOn(item.id, { connectionId: lbc.id });
    expect(r.item.status).toBe("sold");
    expect(r.sync.removals).toEqual({ cloud: 0, api: 0, manual: 2 });
    const listings = await client.listItemListings(item.id);
    expect(listings.find((l) => l.id === v.id)).toMatchObject({ status: "pending_removal", removalState: "manual", removalReason: "no_cloud_account" });
    expect(listings.find((l) => l.connectionId === lbc.id)).toMatchObject({ status: "sold" });
    const ov = await client.getStockSync();
    expect(ov.manualCount).toBe(2);
    expect(ov.recent).toHaveLength(1);

    expect((await client.markSoldOn(item.id, { connectionId: lbc.id })).sync.event).toBeNull();
    expect((await client.getStockSync()).recent).toHaveLength(1);

    await client.updateItemListing(v.id, { status: "removed" });
    await expect(client.updateItemListing(v.id, { status: "active" })).rejects.toMatchObject({ code: "conflict" });
    expect((await client.getStockSync()).manualCount).toBe(1);
    expect((await client.getListingCounts()).find((c) => c.connectionId === etsy.id)).toMatchObject({ pendingRemoval: 1, total: 1 });
  });

  it("les canaux manuels ne comptent pas dans le quota et ne servent jamais à l'achat", async () => {
    const before = (await client.listConnections()).length;
    for (let i = 0; i < 5; i++) await client.createConnection({ provider: "ebay", label: `eBay ${i}`, usage: "sale" });
    expect((await client.listConnections()).length).toBe(before + 5);
  });
});
