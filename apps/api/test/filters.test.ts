import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, hashPassword, repos, type PgPool } from "@selio/db";
import { quotasForPlan } from "@selio/contracts";
import { NoopEmailProvider } from "@selio/email";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";

/**
 * Export / import des filtres, actions groupées et archive ZIP de migration par l'API, sur une base dédiée
 * selio_test_api_filters (créée si besoin). Archives fabriquées en mémoire ; aucun appel réseau, rien vers
 * Vinted ni vers un autre outil. Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_FILTERS_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_filters";
const APP_URL = process.env.TEST_API_FILTERS_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_filters";

let available = true;
let owner: PgPool;
let built: BuiltServer;
const cookies: Record<string, string> = {};
let orgId = "";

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

const cookieOf = (res: { headers: Record<string, unknown> }) => String((Array.isArray(res.headers["set-cookie"]) ? res.headers["set-cookie"][0] : res.headers["set-cookie"]) ?? "").split(";")[0] ?? "";

async function call(method: "GET" | "POST", url: string, payload?: unknown, who = "owner") {
  const res = await built.app.inject({ method, url, payload: payload as never, headers: { cookie: cookies[who] ?? "" } });
  let json: unknown = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { json = res.body; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.statusCode, json: json as any, text: res.body, headers: res.headers };
}

async function member(who: string, role: "operator" | "viewer") {
  const inv = await built.app.inject({ method: "POST", url: "/api/org/members", payload: { email: `${who}@filtres.test`, role }, headers: { cookie: cookies.owner ?? "" } });
  expect(inv.statusCode, inv.body).toBe(201);
  const { hash, salt } = await hashPassword(`${who}-mdp-solide-1`);
  await built.services.db.withGlobal((tx) => repos.users.setPassword(tx, JSON.parse(inv.body).user.id, hash, salt));
  const login = await built.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@filtres.test`, password: `${who}-mdp-solide-1` } });
  cookies[who] = cookieOf(login);
}

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits, invoice_counters cascade");
    await owner.query("truncate track_filter_reads");
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, SECRETS_ENCRYPTION_KEY: SecretBox.generateKey(), NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", OPERATOR_EMAILS: "", PUBLIC_WEB_URL: "https://app.selio.test" });
  built = await buildServer(env, { email: new NoopEmailProvider(), payments: null }, { priceModelRefreshMs: 0 });
  await built.app.ready();
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "titulaire@filtres.test", password: "motdepasse-B1", displayName: "Titulaire", orgName: "Boutique Filtres" } });
  cookies.owner = cookieOf(r);
  orgId = JSON.parse(r.body).org.id;
  await built.services.db.withOrg(orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "pro", status: "active", quotas: quotasForPlan("pro") }));
  await member("executeur", "operator");
  await member("lecteur", "viewer");
});

afterAll(async () => {
  if (built) await built.app.close();
  await owner?.end();
});

describe("Filtres : export, import, actions groupées (API)", () => {
  it("import CSV avec aperçu puis confirmation ; export JSON et CSV téléchargeables ; audit", async () => {
    if (!available) return;
    const csv = "cible;nom;url;taille\nbot;Nike;https://www.vinted.fr/catalog?search_text=nike&price_to=30;42\nbot;;;\ntrack;Pull;https://www.vinted.fr/catalog?search_text=pull;M\n";
    const preview = await call("POST", "/api/filters/import/preview", { fileName: "mes-filtres.csv", content: csv });
    expect(preview.status, preview.text).toBe(200);
    expect(preview.json.counts).toMatchObject({ total: 3, ready: 2, errors: 1 });
    expect(preview.json.rows[1].errors[0]).toMatch(/Aucun critère/);
    expect((await call("GET", "/api/radar/searches")).json).toHaveLength(0);
    const done = await call("POST", "/api/filters/import", { fileName: "mes-filtres.csv", content: csv });
    expect(done.status, done.text).toBe(201);
    expect(done.json.created).toEqual({ bot: 1, track: 1 });
    expect((await call("GET", "/api/radar/searches")).json[0]).toMatchObject({ name: "Nike", criteria: { keywords: ["nike"], sizes: ["42"], maxPriceCents: 3000 } });

    const json = await call("GET", "/api/filters/export?scope=all&format=json");
    expect(json.status).toBe(200);
    expect(String(json.headers["content-disposition"])).toMatch(/attachment; filename="selio-filtres-\d{4}-\d{2}-\d{2}\.json"/);
    expect(json.json).toMatchObject({ format: "selio.filters", version: 1, bot: { searches: [{ name: "Nike" }] }, track: { filters: [{ name: "Pull" }] } });
    const csvOut = await call("GET", "/api/filters/export?scope=track&format=csv");
    expect(String(csvOut.headers["content-type"])).toMatch(/text\/csv/);
    expect(csvOut.text).toContain("track;Pull;oui");
    const audit = (await call("GET", "/api/audit?limit=50")).json.map((a: { action: string }) => a.action);
    expect(audit).toEqual(expect.arrayContaining(["filters.imported", "filters.exported"]));
  });

  it("actions groupées : l'exécuteur peut, le lecteur non ; Track refuse au-delà du quota de l'offre (Pro : 5)", async () => {
    if (!available) return;
    const ids = (await call("GET", "/api/radar/searches")).json.map((s: { id: string }) => s.id);
    const dup = await call("POST", "/api/radar/searches/bulk", { action: "duplicate", ids }, "executeur");
    expect(dup.status, dup.text).toBe(200);
    expect(dup.json.done).toBe(1);
    expect((await call("POST", "/api/radar/searches/bulk", { action: "disable", ids }, "lecteur")).status).toBe(403);
    expect((await call("POST", "/api/radar/searches/bulk", { action: "explode", ids })).status).toBe(400);
    const csv = "cible;mots_cles\n" + Array.from({ length: 6 }, (_, i) => `track;k${i}`).join("\n");
    const imp = await call("POST", "/api/filters/import", { content: csv });
    expect(imp.json.created.track).toBe(4);
    expect(imp.json.messages[0]).toMatch(/Limite de votre offre atteinte \(Pro : 5 filtres Track suivis\)/);
    const tracks = (await call("GET", "/api/track/filters")).json.map((f: { id: string }) => f.id);
    expect((await call("POST", "/api/track/filters/bulk", { action: "disable", ids: tracks })).json.done).toBe(5);
    expect((await call("POST", "/api/track/filters/bulk", { action: "duplicate", ids: tracks })).status).toBe(400);
  });

  it("archive ZIP de migration : fichiers classés, réglages et filtres prêts à confirmer ; faux ZIP refusé ; trop lourd refusé", async () => {
    if (!available) return;
    const zip = zipSync({
      "VTools/alertes.json": strToU8(JSON.stringify({ alerts: [{ title: "Sézane robe", url: "https://www.vinted.fr/catalog?search_text=robe%20s%C3%A9zane&price_to=40" }] })),
      "VTools/reglages.csv": strToU8("Réglage;Valeur\nRemise max;15 %\n"),
      "VTools/logo.png": new Uint8Array([0x89, 0x50]),
    });
    const r = await call("POST", "/api/migration/zip", { fileName: "vtools.zip", contentBase64: Buffer.from(zip).toString("base64"), declaredSource: "vtools" });
    expect(r.status, r.text).toBe(201);
    expect(r.json.files.map((f: { kind: string }) => f.kind).sort()).toEqual(["filters", "image", "settings"]);
    expect(r.json.settings.mapping.fields[0]).toMatchObject({ target: "marginRules.maxDiscountRate" });
    expect(r.json.filters.preview.counts.ready).toBe(1);
    const applied = await call("POST", "/api/filters/import", { fileName: "vtools.zip", content: r.json.filters.payload });
    expect(applied.json.created.bot).toBe(1);
    const bad = await call("POST", "/api/migration/zip", { fileName: "faux.zip", contentBase64: Buffer.from("MZ pas une archive du tout").toString("base64") });
    expect(bad.status).toBe(400);
    expect(bad.json.error?.code ?? bad.json.code).toBe("zip_refused");
    const huge = await call("POST", "/api/migration/zip", { contentBase64: "A".repeat(12 * 1024 * 1024) });
    expect([400, 413]).toContain(huge.status);
    expect((await call("POST", "/api/migration/zip", { contentBase64: Buffer.from(zip).toString("base64") }, "executeur")).status).toBe(403);
  });
});
