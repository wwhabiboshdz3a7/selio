import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, hashPassword, repos, type PgPool } from "@selio/db";
import { quotasForPlan } from "@selio/contracts";
import { NoopEmailProvider } from "@selio/email";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";

/**
 * Connecteur MCP par l'API, sur une base dédiée selio_test_api_mcp : jeton « mcp » créé par la session du site, protocole
 * (initialize, tools/list, tools/call, notifications), droits du rôle et montants masqués, cloisonnement avec les jetons
 * de l'extension. Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_MCP_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_mcp";
const APP_URL = process.env.TEST_API_MCP_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_mcp";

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

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers["set-cookie"];
  const first = Array.isArray(raw) ? raw[0] : raw;
  return String(first ?? "").split(";")[0] ?? "";
}

type Method = "GET" | "POST" | "DELETE";
async function call(method: Method, url: string, opts: { who?: string; bearer?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.who) headers.cookie = cookies[opts.who] ?? "";
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await built.app.inject({ method, url, headers, ...(opts.body !== undefined ? { payload: opts.body as Record<string, unknown> } : {}) });
  let json: unknown = null;
  try { json = res.body ? JSON.parse(res.body) : null; } catch { json = res.body; }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.statusCode, json: json as any, text: res.body, headers: res.headers };
}

async function member(who: string, role: "admin" | "operator" | "photographer") {
  const inv = await built.app.inject({ method: "POST", url: "/api/org/members", payload: { email: `${who}@mcp.test`, role }, headers: { cookie: cookies.owner ?? "" } });
  expect(inv.statusCode, inv.body).toBe(201);
  const { hash, salt } = await hashPassword(`${who}-mdp-solide-1`);
  await built.services.db.withGlobal((tx) => repos.users.setPassword(tx, JSON.parse(inv.body).user.id, hash, salt));
  const login = await built.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@mcp.test`, password: `${who}-mdp-solide-1` } });
  expect(login.statusCode).toBe(200);
  cookies[who] = cookieOf(login);
}


beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits, invoice_counters cascade");
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, SECRETS_ENCRYPTION_KEY: SecretBox.generateKey(), NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", OPERATOR_EMAILS: "", PUBLIC_WEB_URL: "https://app.selio.test" });
  built = await buildServer(env, { email: new NoopEmailProvider(), payments: null }, { priceModelRefreshMs: 0 });
  await built.app.ready();
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "titulaire@mcp.test", password: "motdepasse-E1", displayName: "Titulaire", orgName: "Boutique MCP" } });
  expect(r.statusCode).toBe(201);
  cookies.owner = cookieOf(r);
  orgId = JSON.parse(r.body).org.id;
  await built.services.db.withOrg(orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "pro", status: "active", quotas: { ...quotasForPlan("pro"), connections: 2 } }));
  await member("executeur", "operator");
  await member("photos", "photographer");
});

afterAll(async () => {
  if (built) await built.app.close();
  await owner?.end();
});

const rpc = (bearer: string, method: string, params?: Record<string, unknown>, id: number | null = 1) =>
  call("POST", "/api/mcp", { bearer, body: { jsonrpc: "2.0", ...(id === null ? {} : { id }), method, ...(params ? { params } : {}) } });
const tool = async (bearer: string, name: string, args: Record<string, unknown> = {}) => (await rpc(bearer, "tools/call", { name, arguments: args })).json.result;

describe("connecteur MCP", () => {
  it("jeton créé par la session ; protocole : initialize, tools/list, notifications (202), méthode inconnue", async () => {
    if (!available) return;
    expect((await call("POST", "/api/mcp-tokens", { body: { label: "Claude" } })).status).toBe(401);
    const created = await call("POST", "/api/mcp-tokens", { who: "owner", body: { label: "Claude" } });
    expect(created.status, created.text).toBe(201);
    expect(created.json.token.scopes).toEqual(["mcp"]);
    const tok = created.json.secret as string;
    const init = await rpc(tok, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.status).toBe(200);
    expect(init.json.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "selio" }, capabilities: { tools: {} } });
    expect((await rpc(tok, "notifications/initialized", undefined, null)).status).toBe(202);
    const list = await rpc(tok, "tools/list");
    const names = list.json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(["resume_boutique", "lister_articles", "ajouter_regle_stock", "creer_brouillon_annonce"]));
    expect(list.json.result.tools.find((t: { name: string }) => t.name === "creer_brouillon_annonce").annotations.readOnlyHint).toBe(false);
    expect((await rpc(tok, "inconnue")).json.error.code).toBe(-32601);
    expect((await call("GET", "/api/mcp", { bearer: tok })).status).toBe(405);
  });

  it("outils : brouillon créé, listé ; règle de stock ; paramètres invalides rendus en erreur lisible", async () => {
    if (!available) return;
    const tok = (await call("POST", "/api/mcp-tokens", { who: "owner", body: { label: "Cursor" } })).json.secret as string;
    const draft = await tool(tok, "creer_brouillon_annonce", { titre: "Jean Levi's 501 W32", prix_euros: 25, categorie: "men" });
    expect(draft.isError).toBe(false);
    const listed = await tool(tok, "lister_articles", { recherche: "Levi's" });
    expect(listed.structuredContent.articles[0]).toMatchObject({ titre: "Jean Levi's 501 W32", statut: "in_stock", prix_affiche: "25,00 €" });
    const rule = await tool(tok, "ajouter_regle_stock", { type: "jean", public: "homme", republier_apres_jours: 14 });
    expect(rule.structuredContent).toMatchObject({ ok: true, regle: "Jean · Homme", republier_apres_jours: 14 });
    const rules = await tool(tok, "regles_stock");
    expect(rules.isError).toBe(false);
    const bad = await tool(tok, "ajouter_regle_stock", { type: "fusee", republier_apres_jours: 14 });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toMatch(/Paramètres invalides/);
  });

  it("droits du rôle : l'exécuteur ne voit pas les prix d'achat ; jetons cloisonnés avec l'extension", async () => {
    if (!available) return;
    const tok = (await call("POST", "/api/mcp-tokens", { who: "executeur", body: { label: "Claude" } })).json.secret as string;
    const listed = await tool(tok, "lister_articles", {});
    expect(listed.structuredContent.articles.length).toBeGreaterThan(0);
    expect(listed.structuredContent.articles.every((a: { prix_achat: unknown }) => a.prix_achat === null)).toBe(true);
    const summary = await tool(tok, "resume_boutique", {});
    expect(summary.structuredContent.chiffre_affaires).toBeNull();
    // Un jeton du connecteur ne sert pas à l'extension, et inversement.
    expect((await call("GET", "/api/ext/ping", { bearer: tok })).status).toBe(401);
    const ext = await call("POST", "/api/extension-tokens", { who: "owner", body: { label: "Extension" } });
    expect(ext.status, ext.text).toBe(201);
    expect((await rpc(ext.json.secret, "tools/list")).status).toBe(401);
    expect((await call("POST", "/api/mcp", { body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401);
  });
});
