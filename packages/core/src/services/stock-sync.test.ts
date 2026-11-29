import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { CLOUD_CONSENT_VERSION, quotasForPlan, type CloudAccount } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { EmailMessage } from "@selio/email";
import type { OrgContext, Services } from "../context";
import * as cloud from "./cloud";
import * as items from "./items";
import * as orders from "./orders";
import * as customers from "./customers";
import * as sync from "./stock-sync";

/**
 * Synchronisation du stock multi-canal (D67) sur PostgreSQL : vente sur une plateforme → annonces des autres « à
 * retirer » (Cloud qui attend ou part, API Etsy simulée, tâches manuelles), idempotence, jamais de remise en ligne,
 * journal et email. Ignoré si la base n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core";
const APP_URL = process.env.TEST_CORE_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core";
const T0 = new Date("2026-11-27T10:00:00.000Z"); // vendredi, 11 h à Paris

let available = true;
let owner: PgPool;
let services: Services;
let etsy: sync.FakeEtsyApi;
let clock = new Date(T0);
let sent: EmailMessage[] = [];
let seq = 0;

async function ensureDatabase(): Promise<void> {
  const url = new URL(OWNER_URL);
  const dbName = url.pathname.replace(/^\//, "");
  url.pathname = "/postgres";
  const admin = createPool(url.toString(), { max: 1 });
  try {
    const exists = await admin.query("select 1 from pg_database where datname = $1", [dbName]);
    if (exists.rowCount === 0) await admin.query(`create database "${dbName.replace(/"/g, "")}"`);
  } finally {
    await admin.end();
  }
}

beforeAll(async () => {
  try {
    await ensureDatabase();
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
    now: () => new Date(clock),
    allowAiFallback: false,
    version: "test",
    email: { send: async (m) => { sent.push(m); return { id: `mail-${sent.length}` }; } },
    publicWebUrl: "https://selio.example",
    config: { cloudInboxSyncMinutes: 0 },
  };
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

beforeEach(async () => {
  clock = new Date(T0);
  sent = [];
  etsy = new sync.FakeEtsyApi();
  if (services) {
    services.config = { cloudInboxSyncMinutes: 0 };
    services.channels = { etsy };
    if (available) await cloud.clearCircuit(services);
  }
});

async function setupOrg(): Promise<OrgContext> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const u = await repos.users.create(tx, { email: `stock${n}-${Date.now()}@test.local`, displayName: `Owner ${n}`, passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: `Org Stock ${n}`, slug: `org-stock-${n}-${Date.now()}`, settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { userId: u.id, orgId: o.id };
  });
  await services.db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "agence", status: "active", quotas: quotasForPlan("agence") }));
  return { services, orgId: ids.orgId, userId: ids.userId, role: "owner", isOperator: false, ip: "203.0.113.9" };
}

async function addConnection(ctx: OrgContext, provider: "vinted" | "etsy" | "leboncoin" | "demo", extra: { shopId?: string; tokens?: boolean } = {}): Promise<string> {
  const id = `conn-${provider}-${++seq}-${Date.now()}`;
  await services.db.withOrg(ctx.orgId, (tx) => repos.connections.create(tx, {
    id, provider, label: `${provider} test`, status: "connected", usage: "sale", config: extra.shopId ? { shopId: extra.shopId } : {},
    secretCiphertext: extra.tokens ? services.secrets.encrypt(JSON.stringify({ accessToken: "u.access", refreshToken: "u.refresh", expiresAt: new Date(T0.getTime() + 3_600_000).toISOString() }), id) : null,
  }));
  return id;
}

const vintedState = () => ({ cookies: [{ name: "_vinted_fr_session", value: "secret-cookie", domain: ".vinted.fr", path: "/", expires: -1, httpOnly: true, secure: true, sameSite: "Lax" }], origins: [] });

async function activeCloud(ctx: OrgContext, connectionId: string, heavy = true): Promise<CloudAccount> {
  await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
  const account = await cloud.enableAccount(ctx, connectionId);
  const ticket = await cloud.startLogin(ctx, account.id);
  const done = await cloud.completeLogin(services, ticket.loginSessionId, vintedState());
  if (!heavy) return done;
  services.config = { ...services.config, cloudHeavyActions: true };
  return cloud.updateSettings(ctx, done.id, { levels: ["light", "heavy"] });
}

/** Article en vente sur Vinted, Etsy et Leboncoin. */
async function crossListed(ctx: OrgContext, conns: { vinted: string; etsy: string; lbc: string }) {
  const item = await items.createItem(ctx, { title: "Veste en jean Levi's", listedPriceCents: 4500, status: "listed" });
  const v = await sync.addItemListing(ctx, item.id, { connectionId: conns.vinted, externalRef: "123456", url: "https://www.vinted.fr/items/123456-veste" });
  const e = await sync.addItemListing(ctx, item.id, { connectionId: conns.etsy, url: "https://www.etsy.com/fr/listing/987654/veste" });
  const l = await sync.addItemListing(ctx, item.id, { connectionId: conns.lbc, url: "https://www.leboncoin.fr/ad/vetements/2700000001" });
  return { item, v, e, l };
}

const listingsOf = (ctx: OrgContext, itemId: string) => sync.listItemListings(ctx, itemId);

describe("synchronisation du stock (PostgreSQL)", () => {
  it("vendu sur Vinted (commande) : Etsy retiré par l'API, Leboncoin en tâche manuelle, journal, email ; rejouer ne change rien", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const conns = { vinted: await addConnection(ctx, "vinted"), etsy: await addConnection(ctx, "etsy", { shopId: "424242", tokens: true }), lbc: await addConnection(ctx, "leboncoin") };
    const { item, v, e, l } = await crossListed(ctx, conns);
    // La commande vient du compte Vinted de l'article (connection_id de l'article).
    await items.updateItem(ctx, item.id, { connectionId: conns.vinted });
    const customer = await customers.createCustomer(ctx, { displayName: "Léa", handle: "lea_v", provider: "vinted" });
    await orders.createOrder(ctx, { itemId: item.id, customerId: customer.id, salePriceCents: 4200, status: "paid" });

    let after = await listingsOf(ctx, item.id);
    expect(after.find((x) => x.id === v.id)).toMatchObject({ status: "sold" });
    // Vinted sans Cloud : l'article n'a pas d'autre annonce Vinted ; Etsy en file pour l'API, Leboncoin manuel.
    expect(after.find((x) => x.id === e.id)).toMatchObject({ status: "pending_removal", removalMode: "api", removalState: "queued" });
    expect(after.find((x) => x.id === l.id)).toMatchObject({ status: "pending_removal", removalMode: "manual", removalState: "manual", removalReason: "manual_channel" });

    const d = await sync.dispatchRemovals(services, ctx.orgId);
    expect(d).toMatchObject({ apiDone: 1, apiFailed: 0 });
    expect(etsy.deactivated).toEqual([{ shopId: "424242", listingId: "987654", accessToken: "u.access" }]);
    after = await listingsOf(ctx, item.id);
    expect(after.find((x) => x.id === e.id)).toMatchObject({ status: "removed", removalState: "done" });

    // Email une seule fois, avec le lien Leboncoin.
    expect(await sync.notifyPendingManual(services, ctx.orgId)).toBe(1);
    expect(sent[0]!.subject ?? "").toContain("annonce");
    expect(sent[0]!.text ?? "").toContain("https://www.leboncoin.fr/ad/vetements/2700000001");
    expect(await sync.notifyPendingManual(services, ctx.orgId)).toBe(0);

    // Idempotence : la même vente rejouée (commande en double, « Vendu sur Vinted ») ne crée rien.
    const again = await sync.markSoldOn(ctx, item.id, { listingId: v.id });
    expect(again.sync.event).toBeNull();
    const ov = await sync.overview(ctx);
    expect(ov.recent.filter((x) => x.itemId === item.id)).toHaveLength(1);
    expect(ov.recent[0]).toMatchObject({ source: "order", soldChannel: "vinted", removals: { cloud: 0, api: 1, manual: 1 } });
    expect(ov.manualCount).toBe(1);
    expect(etsy.deactivated).toHaveLength(1);

    // Journal et audit « Synchronisation du stock ».
    const audit = await services.db.withOrg(ctx.orgId, (tx) => repos.audit.list(tx, 200));
    expect(audit.filter((a) => a.action === "stock.synced")).toHaveLength(1);
    expect(audit.some((a) => a.action === "activity.stock.synced")).toBe(true);

    // Le vendeur confirme le retrait manuel ; l'annonce ne peut pas être remise en ligne (article vendu).
    await sync.updateItemListing(ctx, l.id, { status: "removed" });
    await expect(sync.updateItemListing(ctx, l.id, { status: "active" })).rejects.toMatchObject({ code: "conflict" });
    expect((await sync.overview(ctx)).manualCount).toBe(0);
  });

  it("vendu sur Leboncoin (« Vendu sur … ») : l'annonce Vinted attend tant que les actions lourdes sont fermées, puis part par Selio Cloud", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const conns = { vinted: await addConnection(ctx, "vinted"), etsy: await addConnection(ctx, "etsy"), lbc: await addConnection(ctx, "leboncoin") };
    const account = await activeCloud(ctx, conns.vinted, false);
    const { item, v, e } = await crossListed(ctx, conns);
    const r = await sync.markSoldOn(ctx, item.id, { channel: "leboncoin" });
    expect(r.item.status).toBe("sold");
    let after = await listingsOf(ctx, item.id);
    expect(after.find((x) => x.id === v.id)).toMatchObject({ status: "pending_removal", removalMode: "cloud", removalState: "waiting", removalReason: "heavy_disabled", removalJobId: null });
    // Etsy sans jetons : tâche manuelle.
    expect(after.find((x) => x.id === e.id)).toMatchObject({ removalState: "manual", removalReason: "etsy_not_configured" });

    // Rien ne part tant que c'est fermé.
    expect((await sync.dispatchRemovals(services, ctx.orgId)).queuedCloud).toBe(0);

    // Actions lourdes ouvertes et autorisées sur le compte : la tâche Cloud est créée au passage suivant.
    services.config = { ...services.config, cloudHeavyActions: true };
    await cloud.updateSettings(ctx, account.id, { levels: ["light", "heavy"] });
    expect((await sync.dispatchRemovals(services, ctx.orgId)).queuedCloud).toBe(1);
    after = await listingsOf(ctx, item.id);
    const queued = after.find((x) => x.id === v.id)!;
    expect(queued).toMatchObject({ removalState: "queued", removalReason: null });
    expect(queued.removalJobId).toBeTruthy();
    // Un second passage ne crée pas de seconde tâche.
    expect((await sync.dispatchRemovals(services, ctx.orgId)).queuedCloud).toBe(0);

    // Exécution par le Cloud (exécuteur factice) : action « hide_listing » lourde sur l'adresse de l'annonce.
    const executor = new cloud.FakeCloudExecutor();
    const run = await cloud.runDueCloudJobs(services, ctx.orgId, executor, { rng: () => 0 });
    expect(run.done).toBe(1);
    expect(executor.calls[0]!.action).toMatchObject({ kind: "hide_listing", level: "heavy", itemUrl: "https://www.vinted.fr/items/123456-veste" });
    after = await listingsOf(ctx, item.id);
    expect(after.find((x) => x.id === v.id)).toMatchObject({ status: "removed", removalState: "done" });
  });

  it("tâche Cloud écartée (actions lourdes refermées entre-temps) : l'annonce repasse en attente, jamais perdue ; échec → à retirer à la main", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const vinted = await addConnection(ctx, "vinted");
    const lbc = await addConnection(ctx, "leboncoin");
    await activeCloud(ctx, vinted, true);
    const item = await items.createItem(ctx, { title: "Sac cuir", listedPriceCents: 3000, status: "listed" });
    const v = await sync.addItemListing(ctx, item.id, { connectionId: vinted, url: "https://www.vinted.fr/items/777" });
    await sync.addItemListing(ctx, item.id, { connectionId: lbc });
    await sync.markSoldOn(ctx, item.id, { connectionId: lbc });
    expect((await listingsOf(ctx, item.id)).find((x) => x.id === v.id)).toMatchObject({ removalState: "queued" });

    services.config = { ...services.config, cloudHeavyActions: false };
    await cloud.runDueCloudJobs(services, ctx.orgId, new cloud.FakeCloudExecutor(), { rng: () => 0 });
    expect((await listingsOf(ctx, item.id)).find((x) => x.id === v.id)).toMatchObject({ status: "pending_removal", removalState: "waiting", removalReason: "heavy_disabled", removalJobId: null });

    // Réouvert : nouvelle tâche ; le bouton n'est pas trouvé → échec, à vérifier et retirer à la main.
    services.config = { ...services.config, cloudHeavyActions: true };
    await sync.dispatchRemovals(services, ctx.orgId);
    clock = new Date(clock.getTime() + 30 * 60_000);
    const executor = new cloud.FakeCloudExecutor().enqueue({ ok: false, code: "selector_missing", message: "bouton", sideEffects: "none" });
    await cloud.runDueCloudJobs(services, ctx.orgId, executor, { rng: () => 0 });
    expect((await listingsOf(ctx, item.id)).find((x) => x.id === v.id)).toMatchObject({ status: "pending_removal", removalState: "failed", removalReason: "cloud_failed" });
    expect((await sync.overview(ctx)).manualCount).toBe(1);
  });

  it("annonces : refus d'un lien non https, d'un doublon ; article déjà vendu → la nouvelle annonce est aussitôt à retirer ; remise en ligne seulement à la main", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const lbc = await addConnection(ctx, "leboncoin");
    const item = await items.createItem(ctx, { title: "Robe", listedPriceCents: 2000, status: "in_stock" });
    await expect(sync.addItemListing(ctx, item.id, { channel: "ebay", url: "http://ebay.fr/itm/1" })).rejects.toMatchObject({ code: "validation" });
    const first = await sync.addItemListing(ctx, item.id, { connectionId: lbc, url: "https://www.leboncoin.fr/ad/1" });
    expect((await items.getItem(ctx, item.id)).status).toBe("listed");
    await expect(sync.addItemListing(ctx, item.id, { connectionId: lbc })).rejects.toMatchObject({ code: "conflict" });
    // Retirée par le vendeur (non vendue) : il peut la remettre en ligne lui-même.
    await sync.updateItemListing(ctx, first.id, { status: "removed" });
    expect(await sync.updateItemListing(ctx, first.id, { status: "active" })).toMatchObject({ status: "active" });

    await sync.markSoldOn(ctx, item.id, { channel: "vestiaire" });
    expect((await listingsOf(ctx, item.id))[0]).toMatchObject({ status: "pending_removal", removalState: "manual" });
    const late = await sync.addItemListing(ctx, item.id, { channel: "ebay", url: "https://www.ebay.fr/itm/1" });
    expect(late).toMatchObject({ status: "pending_removal", removalState: "manual", removalReason: "manual_channel" });
    // Une annonce à retirer ne se supprime pas avant confirmation du retrait.
    await expect(sync.deleteItemListing(ctx, late.id)).rejects.toMatchObject({ code: "conflict" });
    // Lecture seule : aucune modification.
    await expect(sync.markSoldOn({ ...ctx, role: "viewer" }, item.id, { channel: "ebay" })).rejects.toBeTruthy();
    const map = await sync.itemChannels(ctx, [item.id]);
    expect(map[item.id]?.map((x) => x.channel).sort()).toEqual(["ebay", "leboncoin"]);
  });

  it("Etsy : jeton expiré rafraîchi puis rechiffré ; refus d'Etsy → échec lisible, jamais « retiré » ; isolation RLS", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const etsyConn = await addConnection(ctx, "etsy", { shopId: "55", tokens: true });
    const lbc = await addConnection(ctx, "leboncoin");
    const a = await items.createItem(ctx, { title: "Pull", listedPriceCents: 2000, status: "listed" });
    const ea = await sync.addItemListing(ctx, a.id, { connectionId: etsyConn, externalRef: "111" });
    await sync.addItemListing(ctx, a.id, { connectionId: lbc });
    clock = new Date(T0.getTime() + 2 * 3_600_000); // jeton expiré
    await sync.markSoldOn(ctx, a.id, { connectionId: lbc });
    await sync.dispatchRemovals(services, ctx.orgId);
    expect(etsy.refreshed).toEqual(["u.refresh"]);
    expect(etsy.deactivated[0]).toMatchObject({ listingId: "111", accessToken: "u.access-1" });
    expect((await listingsOf(ctx, a.id)).find((x) => x.id === ea.id)).toMatchObject({ status: "removed" });

    const b = await items.createItem(ctx, { title: "Jupe", listedPriceCents: 2000, status: "listed" });
    const eb = await sync.addItemListing(ctx, b.id, { connectionId: etsyConn, externalRef: "222" });
    await sync.addItemListing(ctx, b.id, { connectionId: lbc });
    etsy.enqueue({ ok: false, code: "forbidden", status: 403, message: "Etsy a répondu 403." });
    await sync.markSoldOn(ctx, b.id, { connectionId: lbc });
    expect(await sync.dispatchRemovals(services, ctx.orgId)).toMatchObject({ apiFailed: 1 });
    expect((await listingsOf(ctx, b.id)).find((x) => x.id === eb.id)).toMatchObject({ status: "pending_removal", removalState: "failed", removalReason: "api_error" });

    // Une autre organisation ne voit rien.
    const other = await setupOrg();
    expect((await sync.overview(other)).pending).toHaveLength(0);
    await expect(sync.listItemListings(other, b.id)).rejects.toBeTruthy();
  });

  it("Etsy : liaison OAuth (PKCE) — state vérifié, jetons chiffrés, boutique lue ; un state modifié est refusé", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const id = await addConnection(ctx, "etsy");
    const { url } = await sync.etsyConnectStart(ctx, id);
    const state = new URL(url).searchParams.get("state")!;
    await expect(sync.etsyConnectCallback(ctx, { code: "abc", state: `${state}x` })).rejects.toMatchObject({ code: "validation" });
    const c = await sync.etsyConnectCallback(ctx, { code: "abc", state });
    expect(c).toMatchObject({ status: "connected", config: { shopId: "424242" }, hasSecret: true });
    const blob = await services.db.withOrg(ctx.orgId, (tx) => repos.connections.secret(tx, id));
    expect(blob!.toString("utf8")).not.toContain("u.access-abc");
    expect(JSON.parse(services.secrets.decrypt(blob!, id))).toMatchObject({ accessToken: "u.access-abc", refreshToken: "u.refresh-abc" });
    // Le state ne sert qu'une fois.
    await expect(sync.etsyConnectCallback(ctx, { code: "abc", state })).rejects.toMatchObject({ code: "validation" });
  });
});
