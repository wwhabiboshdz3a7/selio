import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, hashPassword, repos, type PgPool } from "@selio/db";
import { AUTO_PAIR_TOKEN_LABEL, quotasForPlan } from "@selio/contracts";
import { NoopEmailProvider } from "@selio/email";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";
import { pairingRequestAllowed } from "../src/routes/ext-tools";

/**
 * Extension 0.3.0 par l'API, sur une base dédiée selio_test_api_ext (créée si besoin) : association automatique
 * (jeton créé par la session du site, jamais par un jeton, refusé à un autre site), auto-révocation, compte Vinted
 * relié en un clic (quota de l'offre, catégorie « Vente », pas de doublon), relance des favoris par la file de
 * l'automatisation complète, transferts, dressing, actions manuelles d'annonce (en attente d'activation).
 * Aucun appel réseau, rien vers Vinted. Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_API_EXT_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_ext";
const APP_URL = process.env.TEST_API_EXT_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_ext";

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
  const inv = await built.app.inject({ method: "POST", url: "/api/org/members", payload: { email: `${who}@ext.test`, role }, headers: { cookie: cookies.owner ?? "" } });
  expect(inv.statusCode, inv.body).toBe(201);
  const { hash, salt } = await hashPassword(`${who}-mdp-solide-1`);
  await built.services.db.withGlobal((tx) => repos.users.setPassword(tx, JSON.parse(inv.body).user.id, hash, salt));
  const login = await built.app.inject({ method: "POST", url: "/api/auth/login", payload: { email: `${who}@ext.test`, password: `${who}-mdp-solide-1` } });
  expect(login.statusCode).toBe(200);
  cookies[who] = cookieOf(login);
}

const pair = (who = "owner", headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) => call("POST", "/api/extension-tokens/auto", { who, body: {}, headers });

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
  const r = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email: "titulaire@ext.test", password: "motdepasse-E1", displayName: "Titulaire", orgName: "Boutique Ext" } });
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

describe("association automatique (jeton remis par le site)", () => {
  it("contrôle CSRF : refus d'une requête venue d'un autre site ou sans JSON", () => {
    expect(pairingRequestAllowed({ headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" } })).toBe(true);
    expect(pairingRequestAllowed({ headers: { "content-type": "application/json; charset=utf-8" } })).toBe(true);
    expect(pairingRequestAllowed({ headers: { "sec-fetch-site": "cross-site", "content-type": "application/json" } })).toBe(false);
    expect(pairingRequestAllowed({ headers: { "sec-fetch-site": "same-site", "content-type": "text/plain" } })).toBe(false);
  });

  it("session du site → jeton (non mis en cache), portées limitées, ping avec l'organisation ; sans session ou par un autre site : refusé", async () => {
    if (!available) return;
    expect((await pair("personne")).status).toBe(401);
    expect((await pair("owner", { "sec-fetch-site": "cross-site" })).status).toBe(403);
    const ok = await pair();
    expect(ok.status, ok.text).toBe(201);
    expect(ok.headers["cache-control"]).toBe("no-store");
    expect(ok.json.secret).toMatch(/^slx_[a-z0-9]{4,8}\./);
    const ping = await call("GET", "/api/ext/ping", { bearer: ok.json.secret });
    expect(ping.status).toBe(200);
    expect(ping.json).toMatchObject({ orgId, orgName: "Boutique Ext" });
    expect(ping.json.scopes).toEqual(["capture:items", "read:rules", "draft:messages", "sync:conversations"]);
    // Un jeton d'extension ne peut pas en créer un autre.
    expect((await call("POST", "/api/extension-tokens/auto", { bearer: ok.json.secret, body: {}, headers: { "sec-fetch-site": "same-origin" } })).status).toBe(401);
    const list = (await call("GET", "/api/extension-tokens", { who: "owner" })).json as { id: string; label: string }[];
    expect(list.find((t) => t.id === ok.json.tokenId)?.label).toBe(AUTO_PAIR_TOKEN_LABEL);
    // Le contributeur photos n'a pas le droit de relier une extension.
    expect((await pair("photos")).status).toBe(403);
  });

  it("jeton d'association resté inutilisé : révoqué au jeton suivant ; jeton utilisé : gardé ; auto-révocation par l'extension", async () => {
    if (!available) return;
    const unused = await pair();
    const used = await pair();
    expect((await call("GET", "/api/ext/ping", { bearer: used.json.secret })).status).toBe(200);
    // Vieillis de 5 minutes : le jeton inutilisé est révoqué au prochain, l'autre (utilisé) reste.
    await owner.query("update extension_tokens set created_at = now() - interval '5 minutes' where id = any($1)", [[unused.json.tokenId, used.json.tokenId]]);
    const next = await pair();
    expect(next.status).toBe(201);
    expect((await call("GET", "/api/ext/ping", { bearer: unused.json.secret })).status).toBe(401);
    expect((await call("GET", "/api/ext/ping", { bearer: used.json.secret })).status).toBe(200);
    expect((await call("POST", "/api/ext/token/revoke", { bearer: used.json.secret, body: {} })).status).toBe(204);
    expect((await call("GET", "/api/ext/ping", { bearer: used.json.secret })).status).toBe(401);
  });
});

describe("outils sur Vinted", () => {
  let token = "";
  let connectionId = "";
  beforeAll(async () => {
    if (!available) return;
    token = (await pair()).json.secret;
  });

  it("compte Vinted relié en un clic : créé (Vente, connecté), repris ensuite sans doublon, quota de l'offre respecté", async () => {
    if (!available) return;
    expect((await call("POST", "/api/ext/vinted-accounts/link", { bearer: token, body: { memberId: "abc", handle: "x", host: "www.vinted.fr" } })).status).toBe(400);
    const created = await call("POST", "/api/ext/vinted-accounts/link", { bearer: token, body: { memberId: "123456", handle: "ma_boutique", host: "www.vinted.fr" } });
    expect(created.status, created.text).toBe(200);
    expect(created.json).toMatchObject({ outcome: "created", account: { handle: "ma_boutique", memberId: "123456", usage: "sale", status: "connected" } });
    connectionId = created.json.account.connectionId;
    const again = await call("POST", "/api/ext/vinted-accounts/link", { bearer: token, body: { memberId: "123456", handle: "ma_boutique", host: "www.vinted.fr" } });
    expect(again.json.outcome).toBe("already");
    expect((await call("GET", "/api/ext/vinted-accounts", { bearer: token })).json).toHaveLength(1);
    // Catégorie modifiable ensuite dans Selio (route existante).
    expect((await call("GET", "/api/connections", { who: "owner" })).json.filter((c: { provider: string }) => c.provider === "vinted")).toHaveLength(1);
    const second = await call("POST", "/api/ext/vinted-accounts/link", { bearer: token, body: { memberId: "777", handle: "achats_perso", host: "www.vinted.be" } });
    expect(second.json.outcome).toBe("created");
    const over = await call("POST", "/api/ext/vinted-accounts/link", { bearer: token, body: { memberId: "888", handle: "troisieme", host: "www.vinted.fr" } });
    expect(over.status).toBe(402);
    expect(over.json.error.code).toBe("quota_exceeded");
  });

  it("relance des favoris : sans conversation → texte à coller ; avec conversation et automatisation complète → mise en file (serveur), une seule fois", async () => {
    if (!available) return;
    const body = { connectionId, buyerHandle: "acheteuse", buyerMemberId: "42", itemExternalRef: null, itemTitle: "Veste en jean" };
    const none = await call("POST", "/api/ext/favorites/relance", { bearer: token, body });
    expect(none.status, none.text).toBe(200);
    expect(none.json.status).toBe("no_conversation");
    expect(none.json.text).toContain("Veste en jean");
    // Conversation Vinted connue (lue par l'extension), automatisation complète coupée.
    const draft = await call("POST", "/api/ext/draft", { bearer: token, body: { conversationRef: "5551", buyerHandle: "acheteuse", messages: [{ direction: "inbound", body: "Bonjour, toujours dispo ?" }], url: "https://www.vinted.fr/inbox/5551", adapterVersion: "vinted-dom-v1" } });
    expect(draft.status, draft.text).toBe(200);
    expect((await call("POST", "/api/ext/favorites/relance", { bearer: token, body })).json.status).toBe("auto_off");
    await built.services.db.withOrg(orgId, (tx) => repos.extensionAutos.upsert(tx, connectionId, { enabled: true }));
    const queued = await call("POST", "/api/ext/favorites/relance", { bearer: token, body });
    expect(queued.json.status).toBe("queued");
    const jobs = await built.services.db.withOrg(orgId, (tx) => tx.query<{ runsIn: string; status: string; payload: Record<string, unknown> }>("select runs_in, status, payload from jobs where org_id = $1 and dedupe_key like 'ext.favorites:%'", [orgId]));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ runsIn: "browser", status: "queued" });
    expect(jobs[0]!.payload).toMatchObject({ extAuto: true, connectionId, cloudKind: "reply", ruleName: "Messages aux favoris" });
    // 2 relances au plus par acheteur sur 24 h (règles des favoris, D66) : la deuxième part, la troisième non.
    expect((await call("POST", "/api/ext/favorites/relance", { bearer: token, body })).json.status).toBe("queued");
    expect((await call("POST", "/api/ext/favorites/relance", { bearer: token, body })).json.status).toBe("already_sent");
  });

  it("favoris en lot : un membre qui aime deux articles reçoit UN message de lot (prix du lot, une seule livraison)", async () => {
    if (!available) return;
    for (const [ref, title, price] of [["7001", "Pull Ralph Lauren", 3000], ["7002", "Chemise Ralph Lauren", 2000]] as const) {
      const r = await call("POST", "/api/ext/listing-sync", { bearer: token, body: { externalRef: ref, url: `https://www.vinted.fr/items/${ref}-x`, title, description: "Très bon état", priceCents: price, brand: "Ralph Lauren", size: "M", condition: "very_good", connectionId } });
      expect(r.status, r.text).toBe(200);
    }
    const draft = await call("POST", "/api/ext/draft", { bearer: token, body: { conversationRef: "5552", buyerHandle: "fan_lot", messages: [{ direction: "inbound", body: "Bonjour !" }], url: "https://www.vinted.fr/inbox/5552", adapterVersion: "vinted-dom-v1" } });
    expect(draft.status, draft.text).toBe(200);
    const first = await call("POST", "/api/ext/favorites/relance", { bearer: token, body: { connectionId, buyerHandle: "fan_lot", buyerMemberId: "43", itemExternalRef: "7001", itemTitle: "Pull Ralph Lauren" } });
    expect(first.json.status, first.text).toBe("queued");
    const second = await call("POST", "/api/ext/favorites/relance", { bearer: token, body: { connectionId, buyerHandle: "fan_lot", buyerMemberId: "43", itemExternalRef: "7002", itemTitle: "Chemise Ralph Lauren" } });
    expect(second.json.status).toBe("queued");
    expect(second.json.message).toContain("un seul message de lot");
    const jobs = await built.services.db.withOrg(orgId, (tx) => tx.query<{ payload: Record<string, unknown> }>("select payload from jobs where org_id = $1 and dedupe_key like 'ext.favorites:%:fan_lot:%'", [orgId]));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.payload.body).toContain("« Pull Ralph Lauren » et « Chemise Ralph Lauren »");
    expect(jobs[0]!.payload.body).toContain("les 2");
    expect(jobs[0]!.payload.offerCents).toBeUndefined();
    expect((jobs[0]!.payload.lotItems as unknown[]).length).toBe(2);
  });

  it("sélecteur de compte : favoris hors des comptes choisis → refusé, sans rien mettre en file", async () => {
    if (!available) return;
    await built.services.db.withGlobal(async (tx) => { const o = await repos.orgs.byId(tx, orgId); await repos.orgs.update(tx, orgId, { settings: { ...o.settings, automation: { ...o.settings.automation, scopes: { ...o.settings.automation.scopes, favorites: ["autre-compte"] } } } }); });
    const r = await call("POST", "/api/ext/favorites/relance", { bearer: token, body: { connectionId, buyerHandle: "hors_scope", buyerMemberId: "44", itemExternalRef: null, itemTitle: "Pull" } });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("account_not_in_scope");
    await built.services.db.withGlobal(async (tx) => { const o = await repos.orgs.byId(tx, orgId); await repos.orgs.update(tx, orgId, { settings: { ...o.settings, automation: { ...o.settings.automation, scopes: { ...o.settings.automation.scopes, favorites: [] } } } }); });
  });

  it("transfert : créé, sans doublon pour la même annonce, listé, clôturé", async () => {
    if (!available) return;
    const item = { sourceConnectionId: connectionId, sourceMemberId: "123456", externalRef: "999", url: "https://www.vinted.fr/items/999-veste", title: "Veste en jean", description: "Très bon état", priceCents: 3500, brand: "Levi's", size: "M", condition: "very_good", photoUrls: ["https://images.example.invalid/1.jpg"] };
    const c = await call("POST", "/api/ext/transfers", { bearer: token, body: item });
    expect(c.status, c.text).toBe(201);
    expect((await call("POST", "/api/ext/transfers", { bearer: token, body: item })).status).toBe(200);
    expect((await call("POST", "/api/ext/transfers", { bearer: token, body: { ...item, photoUrls: ["http://x.invalid/a.jpg"] } })).status).toBe(400);
    // Compte de destination choisi : jamais le compte de l'annonce, jamais un compte inconnu.
    expect((await call("POST", "/api/ext/transfers", { bearer: token, body: { ...item, targetConnectionId: connectionId } })).status).toBe(400);
    expect((await call("POST", "/api/ext/transfers", { bearer: token, body: { ...item, targetConnectionId: "inconnu" } })).status).toBe(400);
    const list = await call("GET", "/api/ext/transfers", { bearer: token });
    expect(list.json).toHaveLength(1);
    expect(list.json[0]).toMatchObject({ targetConnectionId: null });
    const done = await call("POST", `/api/ext/transfers/${c.json.transfer.id}/close`, { bearer: token, body: { outcome: "done", targetMemberId: "777" } });
    expect(done.json).toMatchObject({ status: "done", targetMemberId: "777" });
    expect((await call("GET", "/api/ext/transfers", { bearer: token })).json).toHaveLength(0);
  });

  it("dressing et actions d'annonce : enregistrer la page dans le stock, infos par annonce, action lourde en attente d'activation", async () => {
    if (!available) return;
    const sync = await call("POST", "/api/ext/listing-sync", { bearer: token, body: { externalRef: "4242", url: "https://www.vinted.fr/items/4242-pull", title: "Pull en laine", description: "Chaud", priceCents: 2500, brand: null, size: "L", condition: "good", connectionId } });
    expect(sync.status, sync.text).toBe(200);
    expect(sync.json.created).toBe(true);
    const upd = await call("POST", "/api/ext/listing-sync", { bearer: token, body: { externalRef: "4242", url: "https://www.vinted.fr/items/4242-pull", title: "Pull en laine mérinos", description: "Chaud", priceCents: 2800, brand: null, size: "L", condition: "good", connectionId: null } });
    expect(upd.json).toMatchObject({ created: false, item: { title: "Pull en laine mérinos", listedPriceCents: 2800 } });
    // Liens d'annonce : une page Vinted en https seulement (jamais « javascript: », un autre site ni http).
    for (const url of ["javascript:alert(1)", "https://vinted.fr.evil.com/items/4243", "http://www.vinted.fr/items/4243", "https://www.vinted.lol/items/4243"]) {
      const bad = await call("POST", "/api/ext/listing-sync", { bearer: token, body: { externalRef: "4243", url, title: "Piège", description: "", priceCents: 1000, brand: null, size: null, condition: "good", connectionId: null } });
      expect(bad.status, url).toBe(400);
      const autoSave = await call("POST", "/api/ext/listings/auto-save", { bearer: token, body: { connectionId: null, listings: [{ externalRef: "4243", url, title: "Piège", priceCents: 1000 }] } });
      expect(autoSave.status, url).toBe(400);
    }
    // Compte annoncé par l'extension qui n'est pas un compte de l'organisation : l'article est créé sans compte.
    const foreign = await call("POST", "/api/ext/listing-sync", { bearer: token, body: { externalRef: "4244", url: "https://www.vinted.fr/items/4244-jupe", title: "Jupe", description: "", priceCents: 1500, brand: null, size: null, condition: "good", connectionId: "compte-inconnu" } });
    expect(foreign.status, foreign.text).toBe(200);
    expect(foreign.json.item.connectionId).toBeNull();
    const info = await call("POST", "/api/ext/dressing", { bearer: token, body: { externalRefs: ["4242", "1"] } });
    expect(info.status).toBe(200);
    expect(info.json).toHaveLength(1);
    expect(info.json[0]).toMatchObject({ externalRef: "4242", title: "Pull en laine mérinos" });
    expect(typeof info.json[0].daysInStock).toBe("number");
    const down = await call("POST", "/api/ext/listing-actions", { bearer: token, body: { externalRef: "4242", action: "price_down", percent: 10 } });
    // Changements de prix sur Vinted rouverts (D97) : planifiés, faits par l'extension (25 € − 10 %).
    expect(down.status, down.text).toBe(201);
    expect(down.json).toMatchObject({ state: "planned", targetPriceCents: 2520 });
    const later = new Date(Date.now() + 86_400_000).toISOString();
    const plan = await call("POST", "/api/ext/listing-actions", { bearer: token, body: { externalRef: "4242", action: "republish", runAt: later } });
    expect(plan.json.scheduledFor).toBe(later);
    expect((await call("POST", "/api/ext/listing-actions", { bearer: token, body: { externalRef: "1", action: "republish" } })).status).toBe(404);
    // Le prix dans Selio ne bouge qu'une fois l'action faite sur Vinted.
    expect((await call("POST", "/api/ext/dressing", { bearer: token, body: { externalRefs: ["4242"] } })).json[0].title).toBe("Pull en laine mérinos");
    // Portée manquante / sans jeton.
    expect((await call("POST", "/api/ext/dressing", { who: "owner", body: { externalRefs: ["4242"] } })).status).toBe(401);
  });
});
