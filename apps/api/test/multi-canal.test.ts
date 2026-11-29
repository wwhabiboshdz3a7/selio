import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, repos, type PgPool } from "@selio/db";
import { quotasForPlan } from "@selio/contracts";
import { FakeEtsyApi } from "@selio/core";
import { NoopEmailProvider } from "@selio/email";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";

/**
 * Multi-canal et synchronisation du stock (D67) par l'API : comptes par plateforme, annonces liées, « Vendu sur … »,
 * signalement de l'extension, retrait Etsy (API simulée), tableau des retraits, liaison Etsy. Base dédiée
 * selio_test_api_multicanal (créée si besoin). Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_MULTICANAL_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_multicanal";
const APP_URL = process.env.TEST_API_MULTICANAL_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_multicanal";

let available = true;
let owner: PgPool;
let built: BuiltServer;
const cookies: Record<string, string> = {};
let orgId = "";
const etsy = new FakeEtsyApi();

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

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first ?? "").split(";")[0] ?? "";
}

async function call(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown, who = "owner", headers: Record<string, string> = {}) {
  const res = await built.app.inject({ method, url, payload: body as object | undefined, headers: { cookie: cookies[who] ?? "", ...headers } });
  let json: unknown = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { json = res.body; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.statusCode, json: json as any, text: res.body };
}

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits cascade");
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, SECRETS_ENCRYPTION_KEY: SecretBox.generateKey(), NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", PUBLIC_WEB_URL: "https://app.selio.test" });
  built = await buildServer(env, { email: new NoopEmailProvider(), payments: null, channels: { etsy } }, { priceModelRefreshMs: 0 });
  await built.app.ready();
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "ines@multicanal.test", password: "motdepasse-A1", displayName: "Inès Martin", orgName: "Boutique Multi" } });
  expect(r.statusCode).toBe(201);
  cookies.owner = cookieOf(r);
  orgId = JSON.parse(r.body).org.id;
  await built.services.db.withOrg(orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "agence", status: "active", quotas: quotasForPlan("agence") }));
});

afterAll(async () => {
  if (built) await built.app.close();
  await owner?.end();
});

describe("multi-canal par l'API", () => {
  it("comptes par plateforme, annonces liées, « Vendu sur … », retraits (Etsy par l'API simulée, Leboncoin à la main), extension", async () => {
    if (!available) return;
    const vinted = await call("POST", "/api/connections", { provider: "vinted", label: "Vinted", usage: "sale", config: { displayHandle: "ines" } });
    expect(vinted.status, vinted.text).toBe(201);
    const lbc = await call("POST", "/api/connections", { provider: "leboncoin", label: "Leboncoin" });
    expect(lbc.json).toMatchObject({ provider: "leboncoin", transport: "manual", status: "ready", usage: "sale" });
    expect((await call("POST", "/api/connections", { provider: "leboncoin", label: "LBC achat", usage: "purchase" })).status).toBe(400);
    expect((await call("POST", "/api/connections", { provider: "etsy", label: "Etsy", secret: "colle-moi" })).status).toBe(400);
    const etsyConn = await call("POST", "/api/connections", { provider: "etsy", label: "Etsy" });
    expect(etsyConn.json).toMatchObject({ provider: "etsy", status: "not_configured" });

    // Liaison Etsy : adresse d'autorisation, puis retour d'Etsy avec le state.
    const auth = await call("POST", `/api/connections/${etsyConn.json.id}/etsy/authorize`);
    expect(auth.status, auth.text).toBe(200);
    const state = new URL(auth.json.url).searchParams.get("state")!;
    const back = await call("GET", `/api/channels/etsy/callback?code=c0de&state=${encodeURIComponent(state)}`);
    expect(back.status).toBe(302);
    const accounts = await call("GET", "/api/connections");
    expect(accounts.json.find((c: { id: string }) => c.id === etsyConn.json.id)).toMatchObject({ status: "connected", config: { shopId: "424242" }, hasSecret: true });
    expect(JSON.stringify(accounts.json)).not.toContain("u.access");

    const item = await call("POST", "/api/items", { title: "Sac en cuir", listedPriceCents: 6000, status: "in_stock" });
    const id = item.json.id;
    const v = await call("POST", `/api/items/${id}/listings`, { connectionId: vinted.json.id, externalRef: "5550001", url: "https://www.vinted.fr/items/5550001-sac" });
    expect(v.status, v.text).toBe(201);
    expect((await call("POST", `/api/items/${id}/listings`, { connectionId: etsyConn.json.id, url: "https://www.etsy.com/listing/31337/sac" })).status).toBe(201);
    expect((await call("POST", `/api/items/${id}/listings`, { connectionId: lbc.json.id, url: "https://www.leboncoin.fr/ad/accessoires/1" })).status).toBe(201);
    expect((await call("POST", `/api/items/${id}/listings`, { channel: "ebay", url: "http://ebay.fr/itm/1" })).status).toBe(400);
    const channels = await call("GET", `/api/item-listings/channels?ids=${id}`);
    expect(channels.json[id].map((x: { channel: string }) => x.channel)).toEqual(["vinted", "etsy", "leboncoin"]);
    const counts = await call("GET", "/api/item-listings/counts");
    expect(counts.json.find((c: { connectionId: string }) => c.connectionId === lbc.json.id)).toMatchObject({ active: 1, total: 1 });

    // Vendu sur Vinted, signalé par l'extension (référence de l'annonce).
    const tok = await call("POST", "/api/extension-tokens", { label: "Chrome" });
    const bearer = { authorization: `Bearer ${tok.json.secret}` };
    expect((await call("POST", "/api/ext/sold", { externalRef: "pas-un-numero" }, "none", bearer)).status).toBe(400);
    const sold = await call("POST", "/api/ext/sold", { externalRef: "5550001" }, "none", bearer);
    expect(sold.status, sold.text).toBe(200);
    expect(sold.json).toMatchObject({ known: true, itemId: id, removals: { cloud: 0, api: 1, manual: 1 }, alreadySynced: false });
    expect((await call("POST", "/api/ext/sold", { externalRef: "5550001" }, "none", bearer)).json).toMatchObject({ alreadySynced: true });

    // Le passage (ici déclenché à la main) désactive l'annonce Etsy par l'API (simulée) ; Leboncoin reste à faire.
    const d = await call("POST", "/api/stock-sync/dispatch");
    expect(d.json).toMatchObject({ apiDone: 1 });
    expect(etsy.deactivated.map((x) => x.listingId)).toEqual(["31337"]);
    const ov = await call("GET", "/api/stock-sync");
    expect(ov.json).toMatchObject({ manualCount: 1, heavyActionsEnabled: false, etsyApiConfigured: true });
    expect(ov.json.pending[0]).toMatchObject({ channel: "leboncoin", itemTitle: "Sac en cuir", removalState: "manual" });

    // « C'est fait », puis aucune remise en ligne d'un article vendu.
    const lid = ov.json.pending[0].id;
    expect((await call("PATCH", `/api/item-listings/${lid}`, { status: "removed" })).json).toMatchObject({ status: "removed" });
    expect((await call("PATCH", `/api/item-listings/${lid}`, { status: "active" })).status).toBe(409);
    expect((await call("GET", "/api/stock-sync")).json.manualCount).toBe(0);
    expect((await call("POST", `/api/items/${id}/sold-on`, { channel: "vinted" })).json.sync.event).toBeNull();

    // Journal d'activité : « Synchronisation du stock ».
    const act = await call("GET", "/api/activity?category=stock");
    expect(JSON.stringify(act.json)).toContain("Synchronisation du stock");
  });
});
