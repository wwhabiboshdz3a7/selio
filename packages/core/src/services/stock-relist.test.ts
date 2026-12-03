import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { quotasForPlan } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { OrgContext, Services } from "../context";
import * as items from "./items";
import * as org from "./org";
import { RELIST_TAG } from "./stock-relist";

/**
 * Stock auto, « Remettre en ligne les articles vendus ? » sur PostgreSQL : un article coché qui se vend donne un
 * nouvel article identique et une tâche « publier sur Vinted » ; un article non coché ne donne rien.
 */
const OWNER_URL = process.env.TEST_CORE_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core";
const APP_URL = process.env.TEST_CORE_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core";
const T0 = new Date("2026-12-03T10:00:00.000Z");

let available = true;
let owner: PgPool;
let services: Services;
let seq = 0;

beforeAll(async () => {
  try {
    const url = new URL(OWNER_URL);
    const dbName = url.pathname.replace(/^\//, "");
    url.pathname = "/postgres";
    const admin = createPool(url.toString(), { max: 1 });
    try {
      const exists = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
      if (exists.rowCount === 0) await admin.query(`create database "${dbName.replace(/"/g, "")}"`);
    } finally { await admin.end(); }
    owner = createPool(OWNER_URL, { max: 2 });
    await runMigrations(owner, MIGRATIONS_DIR);
  } catch {
    available = false;
    return;
  }
  services = {
    db: new Db(createPool(APP_URL, { max: 4 })),
    ai: createAIService({ env: { AI_PROVIDER: "mock" }, allowFallback: false }),
    secrets: new SecretBox(SecretBox.generateKey()),
    now: () => new Date(T0),
    allowAiFallback: false,
    version: "test",
    email: { send: async () => ({ id: "mail" }) },
    publicWebUrl: "https://selio.example",
    config: { cloudInboxSyncMinutes: 0 },
  };
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

async function setup(): Promise<{ ctx: OrgContext; conn: string }> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const u = await repos.users.create(tx, { email: `relist${n}-${Date.now()}@test.local`, displayName: `Owner ${n}`, passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: `Org Relist ${n}`, slug: `org-relist-${n}-${Date.now()}`, settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { userId: u.id, orgId: o.id };
  });
  await services.db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "agence", status: "active", quotas: quotasForPlan("agence") }));
  const ctx: OrgContext = { services, orgId: ids.orgId, userId: ids.userId, role: "owner", isOperator: false, ip: "203.0.113.9" };
  const conn = `conn-relist-${n}-${Date.now()}`;
  await services.db.withOrg(ctx.orgId, (tx) => repos.connections.create(tx, { id: conn, provider: "vinted", label: "Boutique", status: "connected", usage: "sale", config: {}, secretCiphertext: null }));
  return { ctx, conn };
}

const listed = (ctx: OrgContext, conn: string, title: string) =>
  items.createItem(ctx, { title, listedPriceCents: 2500, status: "listed", connectionId: conn, photos: [{ id: "p1", url: "https://img.example/a.jpg", alt: "", position: 0 }] });

async function setStock(ctx: OrgContext, stock: Record<string, unknown>) {
  const current = await services.db.withOrg(ctx.orgId, (tx) => repos.orgs.byId(tx, ctx.orgId));
  await org.updateOrg(ctx, { settings: { automation: { ...current.settings.automation, stock: { ...current.settings.automation.stock, ...stock } } } });
}

describe("remise en ligne des articles vendus (PostgreSQL)", () => {
  it("article coché vendu : nouvel article identique, publication en file, il remplace le vendu dans la liste", async () => {
    if (!available) return;
    const { ctx, conn } = await setup();
    const a = await listed(ctx, conn, "Jean Levi's 501 W30");
    const b = await listed(ctx, conn, "Pull Ralph Lauren M");
    await setStock(ctx, { enabled: true, itemIds: [a.id] });

    await items.updateItem(ctx, a.id, { status: "sold" });
    await items.updateItem(ctx, b.id, { status: "sold" });

    const all = (await items.listItems(ctx, { pageSize: 50 })).items;
    const copies = all.filter((i) => i.tags.includes(RELIST_TAG));
    expect(copies).toHaveLength(1);
    expect(copies[0]).toMatchObject({ title: "Jean Levi's 501 W30", listedPriceCents: 2500, connectionId: conn, status: "in_stock" });
    expect(copies[0]!.photos).toHaveLength(1);

    const jobs = await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.list(tx, { pageSize: 50 }));
    const publish = jobs.items.filter((j) => j.payload.cloudKind === "publish_listing");
    expect(publish).toHaveLength(1);
    expect(publish[0]!.payload).toMatchObject({ itemId: copies[0]!.id, connectionId: conn });

    const after = await services.db.withOrg(ctx.orgId, (tx) => repos.orgs.byId(tx, ctx.orgId));
    expect(after.settings.automation.stock.itemIds).toEqual([copies[0]!.id]);
  });

  it("compte hors des comptes concernés de la gestion de stock : rien n'est remis en ligne", async () => {
    if (!available) return;
    const { ctx, conn } = await setup();
    const a = await listed(ctx, conn, "Chemise Lacoste L");
    const current = await services.db.withOrg(ctx.orgId, (tx) => repos.orgs.byId(tx, ctx.orgId));
    const automation = current.settings.automation;
    await org.updateOrg(ctx, { settings: { automation: { ...automation, stock: { ...automation.stock, enabled: true, itemIds: [a.id] }, scopes: { ...automation.scopes, stock: ["autre-compte"] } } } });
    await items.updateItem(ctx, a.id, { status: "sold" });
    const all = (await items.listItems(ctx, { pageSize: 50 })).items;
    expect(all.filter((i) => i.tags.includes(RELIST_TAG))).toHaveLength(0);
  });

  it("interrupteur sur Non : rien n'est remis en ligne", async () => {
    if (!available) return;
    const { ctx, conn } = await setup();
    const a = await listed(ctx, conn, "Doudoune The North Face");
    await setStock(ctx, { enabled: false, itemIds: [a.id] });
    await items.updateItem(ctx, a.id, { status: "sold" });
    const all = (await items.listItems(ctx, { pageSize: 50 })).items;
    expect(all.filter((i) => i.tags.includes(RELIST_TAG))).toHaveLength(0);
  });
});
