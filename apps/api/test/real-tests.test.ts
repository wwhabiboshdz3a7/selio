import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Queue } from "bullmq";
import IORedis from "ioredis";
import { createPool, runMigrations, MIGRATIONS_DIR, SecretBox, LATEST_MIGRATION, type PgPool } from "@selio/db";
import { FakeCloudExecutor, realTestProbes, realTests, type RealTestWorkerDeps } from "@selio/core";
import { loadEnv } from "../src/config";
import { buildServer, type BuiltServer } from "../src/server";

/**
 * Selio Admin › Tests réels (API + base + sondes réelles du cœur) sur une base dédiée selio_test_api_real_tests.
 * Le worker est remplacé par un appel direct à `runBattery` avec des dépendances factices (HTTP, Redis, stockage,
 * navigateur) : aucune page Vinted, aucun service extérieur. Ignoré sans PostgreSQL ou sans Redis.
 */
const OWNER_URL = process.env.TEST_API_REAL_TESTS_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_api_real_tests";
const APP_URL = process.env.TEST_API_REAL_TESTS_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_api_real_tests";
const REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://127.0.0.1:6379";
const ENCRYPTION_KEY = SecretBox.generateKey();

let available = true;
let owner: PgPool;
let built: BuiltServer;
const cookies: Record<string, string> = {};
const orgs: Record<string, string> = {};
let teamConnection = "";
let clientConnection = "";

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
const inject = (who: string, method: "GET" | "POST", url: string, payload?: unknown) => built.app.inject({ method, url, headers: { cookie: cookies[who]! }, ...(payload !== undefined ? { payload: payload as object } : {}) });

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 1 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, payment_events, rate_limits, real_test_runs cascade");
    const r = new IORedis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
    await r.connect();
    await r.ping();
    r.disconnect();
  } catch {
    available = false;
    return;
  }
  const env = loadEnv({ DATABASE_URL: APP_URL, REDIS_URL, SECRETS_ENCRYPTION_KEY: ENCRYPTION_KEY, NODE_ENV: "test", LOG_LEVEL: "error", AI_PROVIDER: "mock", ALLOW_AI_FALLBACK: "false", OPERATOR_EMAILS: "ops@real.test", OPERATOR_BUSINESS_EMAILS: "biz@real.test", PUBLIC_WEB_URL: "https://app.selio.test", CLOUD_HEAVY_ACTIONS: "true" });
  built = await buildServer(env, {}, { priceModelRefreshMs: 0 });
  await built.app.ready();
  for (const [who, email] of [["ops", "ops@real.test"], ["biz", "biz@real.test"], ["client", "client@real.test"]] as const) {
    const res = await built.app.inject({ method: "POST", url: "/api/auth/register", payload: { email, password: "motdepasse-R1", displayName: who, orgName: `Boutique ${who}` } });
    expect(res.statusCode).toBe(201);
    cookies[who] = cookieOf(res);
    orgs[who] = (await owner.query("select m.org_id from memberships m join users u on u.id = m.user_id where u.email = $1", [email])).rows[0].org_id;
  }
  teamConnection = (await owner.query("insert into marketplace_connections (org_id, provider, label, status, config) values ($1, 'vinted', 'Compte test équipe', 'connected', $2) returning id", [orgs.ops, JSON.stringify({ extensionLastSeenAt: new Date().toISOString(), vintedMemberId: "123456" })])).rows[0].id;
  clientConnection = (await owner.query("insert into marketplace_connections (org_id, provider, label, status) values ($1, 'vinted', 'Compte client', 'connected') returning id", [orgs.client])).rows[0].id;
});

afterAll(async () => {
  if (built) {
    const q = new Queue("selio-maintenance", { connection: new IORedis(REDIS_URL, { maxRetriesPerRequest: null }) });
    for (const j of await q.getJobs(["waiting", "delayed"])) if (j?.name === "realtests.run") await j.remove().catch(() => undefined);
    await q.close();
    await built.app.close();
  }
  await owner?.end();
});

function fakeDeps(over: Partial<RealTestWorkerDeps> = {}): RealTestWorkerDeps {
  const files = new Map<string, Uint8Array>();
  return {
    fetch: (async () => new Response(JSON.stringify({ ok: true, version: "0.1.0" }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch,
    apiUrl: "http://127.0.0.1:8787",
    publicWebUrl: "https://app.selio.test",
    redisPing: async () => 1,
    latestMigration: LATEST_MIGRATION,
    disk: async () => ({ kind: "local", freeBytes: 100 * 1024 ** 3, totalBytes: 400 * 1024 ** 3 }),
    storage: { kind: "local", put: async (k, d) => { files.set(k, d); }, read: async (k) => files.get(k)!, delete: async (k) => { files.delete(k); } },
    payment: { configured: false, mode: null, webhookSecret: false, liveAllowed: false, paymentMode: "simulated" },
    groq: null,
    executor: new FakeCloudExecutor(),
    catalog: { closed: "Lecture en direct de Track fermée (TRACK_LIVE_ENABLED=false) : aucune page lue." },
    searchUrl: () => "https://www.vinted.fr/catalog?search_text=jean",
    heavyActions: true,
    waits: { cloudMs: 500, extensionMs: 500, pollMs: 50 },
    ...over,
  };
}

describe("Selio Admin › Tests réels (API)", () => {
  it("réservé à l'opérateur technique : 401 sans session, 403 client et opérateur business", async () => {
    if (!available) return;
    expect((await built.app.inject({ method: "GET", url: "/api/admin/real-tests" })).statusCode).toBe(401);
    expect((await inject("client", "GET", "/api/admin/real-tests")).statusCode).toBe(403);
    expect((await inject("biz", "GET", "/api/admin/real-tests")).statusCode).toBe(403);
    expect((await inject("biz", "POST", "/api/admin/real-tests", {})).statusCode).toBe(403);
    const r = await inject("ops", "GET", "/api/admin/real-tests");
    expect(r.statusCode).toBe(200);
    const body = JSON.parse(r.body);
    expect(body.accounts.map((a: { connectionId: string }) => a.connectionId)).toEqual([teamConnection]);
    expect(body.config).toMatchObject({ heavyActions: true, maxMinutes: 25 });
  });

  it("refuse un compte hors équipe, une action réelle sans case cochée", async () => {
    if (!available) return;
    expect((await inject("ops", "POST", "/api/admin/real-tests", { connectionId: clientConnection })).statusCode).toBe(403);
    const noConsent = await inject("ops", "POST", "/api/admin/real-tests", { connectionId: teamConnection, sendMessage: { conversationRef: "123" } });
    expect(noConsent.statusCode).toBe(400);
    expect(noConsent.body).toContain("J'autorise des actions réelles");
    expect((await owner.query("select count(*)::int as n from real_test_runs")).rows[0].n).toBe(0);
  });

  it("lance, verrouille (une seule à la fois), exécute la batterie réelle puis la rend sans secret", async () => {
    if (!available) return;
    const res = await inject("ops", "POST", "/api/admin/real-tests", { connectionId: teamConnection, searchText: "jean levis" });
    expect(res.statusCode).toBe(202);
    const run = JSON.parse(res.body);
    expect(run.status).toBe("queued");
    expect((await inject("ops", "POST", "/api/admin/real-tests", {})).statusCode).toBe(409);
    // La tâche est bien dans la file du worker.
    const q = new Queue("selio-maintenance", { connection: new IORedis(REDIS_URL, { maxRetriesPerRequest: null }) });
    expect(await q.getJob(`realtests-${run.id}`)).toBeTruthy();
    await q.close();
    // Audit de lancement dans l'organisation de l'opérateur.
    expect((await owner.query("select count(*)::int as n from audit_logs where action = 'admin.real_tests.started' and org_id = $1", [orgs.ops])).rows[0].n).toBe(1);

    const services = built.services;
    const out = await realTests.runBattery(services, run.id, { flags: { heavyActions: true }, probes: (r, scenario) => realTestProbes(services, r, fakeDeps(), { operatorEmail: "ops@real.test", scenario }) });
    expect(out?.status).toBe("done");
    const got = await inject("ops", "GET", `/api/admin/real-tests/${run.id}`);
    expect(got.statusCode).toBe(200);
    const detail = JSON.parse(got.body);
    const byKey = Object.fromEntries(detail.steps.map((s: { key: string }) => [s.key, s]));
    expect(byKey["infra.db"].status).toBe("ok");
    expect(byKey["infra.migrations"]).toMatchObject({ status: "ok", metrics: { applied: LATEST_MIGRATION } });
    expect(byKey["infra.api"].status).toBe("ok");
    expect(byKey["ia.models"].status).toBe("fail"); // IA simulée : jamais « OK »
    expect(byKey["stockage.roundtrip"].status).toBe("ok");
    expect(byKey["vinted.cloud_inbox"]).toMatchObject({ status: "skipped", message: expect.stringContaining("Selio Cloud") });
    expect(byKey["vinted.catalog"]).toMatchObject({ status: "skipped", message: expect.stringContaining("TRACK_LIVE_ENABLED") });
    expect(byKey["vinted.extension"]).toMatchObject({ status: "ok", hint: expect.stringContaining("À faire à la main") });
    expect(byKey["vinted.extension"].metrics.memberDetected).toBe(true);
    expect(byKey["automatisations.dry_run"].status).toBe("skipped");
    expect(byKey["paiement.config"].status).toBe("warning");
    expect(detail.summary.total).toBe(detail.steps.length);
    expect(detail.status).toBe("done");
    expect(got.body).not.toContain(ENCRYPTION_KEY);
    expect(got.body).not.toContain("ops@real.test");
    expect((await owner.query("select count(*)::int as n from audit_logs where action = 'admin.real_tests.finished'")).rows[0].n).toBe(1);
    // Nouvelle batterie possible une fois la précédente terminée.
    const again = await inject("ops", "POST", "/api/admin/real-tests", {});
    expect(again.statusCode).toBe(202);
    const cancelled = await inject("ops", "POST", `/api/admin/real-tests/${JSON.parse(again.body).id}/cancel`);
    expect(cancelled.statusCode).toBe(200);
    expect(JSON.parse(cancelled.body).status).toBe("interrupted");
  });

  it("essai à blanc des règles : rien n'est enregistré ni envoyé", async () => {
    if (!available) return;
    await owner.query("insert into automation_rules (org_id, name, kind, enabled, config) values ($1, 'Réponse test', 'reply_on_new_message', true, '{}')", [orgs.ops]);
    const before = (await owner.query("select count(*)::int as n from jobs where org_id = $1", [orgs.ops])).rows[0].n;
    const { realTestsAutomationDryRun } = await import("@selio/core");
    const r = await realTestsAutomationDryRun(built.services, orgs.ops!);
    expect(r.rules).toBe(1);
    expect((await owner.query("select count(*)::int as n from jobs where org_id = $1", [orgs.ops])).rows[0].n).toBe(before);
  });

  it("scénario complet : article de test créé avec les photos ; sans extension, la publication échoue avec la raison", async () => {
    if (!available) return;
    const res = await inject("ops", "POST", "/api/admin/real-tests", { connectionId: teamConnection, scenario: { photos: [PNG, PNG, PNG], editDelayMinutes: 1, authorized: true } });
    expect(res.statusCode).toBe(202);
    const run = JSON.parse(res.body);
    const item = (await owner.query("select id, jsonb_array_length(photos) as n from inventory_items where org_id = $1 and tags ? 'test-selio'", [orgs.ops])).rows[0];
    expect(item.n).toBe(3);
    const services = built.services;
    const out = await realTests.runBattery(services, run.id, { flags: { heavyActions: true }, probes: (r, scenario) => realTestProbes(services, r, fakeDeps(), { operatorEmail: null, scenario }) });
    expect(out?.resumeAt).toBeNull();
    const detail = JSON.parse((await inject("ops", "GET", `/api/admin/real-tests/${run.id}`)).body);
    const byKey = Object.fromEntries(detail.steps.map((s: { key: string }) => [s.key, s]));
    expect(byKey["scenario.publish"].status).not.toBe("ok");
    expect(["scenario.edit", "scenario.catalog"].every((k) => byKey[k].status === "skipped")).toBe(true);
    expect(JSON.stringify(detail)).not.toContain("base64");
  });
  it("scénario complet : publication réussie → batterie « en cours » avec reprise prévue, rien avant l'heure, seconde phase après", async () => {
    if (!available) return;
    const services = built.services;
    // Lancement direct par le cœur (le plafond HTTP de 6 lancements par 10 min est atteint par les tests précédents).
    const opsUser = (await owner.query("select id from users where email = 'ops@real.test'")).rows[0].id;
    const ctx = { services, orgId: orgs.ops!, userId: opsUser, role: "owner" as const, isOperator: true, operatorRole: "tech" as const, ip: null };
    const run = await realTests.launch(ctx, { connectionId: teamConnection, scenario: { photos: [PNG, PNG, PNG], editDelayMinutes: 30, authorized: true } }, { enqueue: async () => undefined });
    const calls: string[] = [];
    // Exécuteurs simulés (aucune page Vinted) : la publication réussit, puis la modification, la lecture et la suppression.
    const scenarioFakes = {
      generate: async () => ({ model: { vision: "v", text: "t" }, stages: [{ key: "write", label: "rédaction", ms: 10 }], totalMs: 20, brandRead: true, sizeRead: true, measurementsRead: 0, titleLength: 20, confidence: 0.8, warnings: 0, priceCents: 2000, priceMs: 5, comparables: 3 }),
      publish: async () => { calls.push("publish"); return { kind: "done" as const, ms: 1000, detail: {}, externalRef: "987654" }; },
      editPrice: async () => { calls.push("edit"); return { kind: "done" as const, ms: 1000, detail: {}, fromCents: 2000, toCents: 2100 }; },
      replies: async () => ({ conversations: 1, jobsCreated: 1, sent: 1, queued: 0, awaitingApproval: 0, skipped: 0, inboxReads: 1, conversationKnown: null }),
      catalog: async () => ({ kind: "ok" as const, ms: 100, items: 5, seen: 6, adapterVersion: "v", warnings: 0, found: true }),
      cleanup: async () => { calls.push("cleanup"); return { kind: "done" as const, ms: 1000, detail: {} }; },
    };
    const opts = { flags: { heavyActions: true }, probes: (r: Parameters<typeof realTestProbes>[1], scenario: Parameters<typeof realTestProbes>[3]["scenario"]) => ({ ...realTestProbes(services, r, fakeDeps(), { operatorEmail: null, scenario }), scenario: scenarioFakes }) };
    const first = await realTests.runBattery(services, run.id, opts);
    expect(first?.status).toBe("running");
    expect(first?.resumeAt).toBeTruthy();
    expect(new Date(first!.resumeAt!).getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
    let detail = JSON.parse((await inject("ops", "GET", `/api/admin/real-tests/${run.id}`)).body);
    expect(detail.status).toBe("running");
    expect(detail.resumeAt).toBeTruthy();
    expect(detail.steps.find((s: { key: string }) => s.key === "scenario.publish").status).toBe("ok");
    expect(detail.steps.find((s: { key: string }) => s.key === "scenario.edit").status).toBe("pending");
    // Une autre batterie reste refusée pendant l'attente (verrou).
    await expect(realTests.launch(ctx, {}, { enqueue: async () => undefined })).rejects.toMatchObject({ status: 409 });
    // Reprise demandée trop tôt : rien n'est fait.
    expect(await realTests.resumeBattery(services, run.id, opts)).toBeNull();
    expect(calls).toEqual(["publish"]);
    // L'heure de reprise est passée : seconde phase, puis bilan.
    await owner.query("update real_test_runs set resume_at = now() - interval '1 minute' where id = $1", [run.id]);
    const second = await realTests.resumeBattery(services, run.id, opts);
    expect(second?.status).toBe("done");
    expect(calls).toEqual(["publish", "edit", "cleanup"]);
    detail = JSON.parse((await inject("ops", "GET", `/api/admin/real-tests/${run.id}`)).body);
    expect(detail.status).toBe("done");
    expect(detail.resumeAt).toBeNull();
    const byKey = Object.fromEntries(detail.steps.map((s: { key: string }) => [s.key, s]));
    expect(byKey["scenario.edit"]).toMatchObject({ status: "warning", message: expect.stringContaining("Description : non disponible") });
    expect(byKey["scenario.cleanup"].status).toBe("ok");
    expect(detail.steps.every((s: { status: string }) => s.status !== "pending" && s.status !== "running")).toBe(true);
  });
});
