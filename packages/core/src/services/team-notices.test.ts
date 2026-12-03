import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { EmailMessage } from "@selio/email";
import { AppError, type OrgContext, type Services } from "../context";
import { ADVISOR_MAX_PER_HOUR, adminListAdvisorRequests, adminSetAdvisorHandled, requestAdvisor } from "./help";
import { createOrder, transition } from "./orders";
import { accountsHealth } from "./connections";
import { releaseWebSearch, reserveWebSearch, webSearch, webSearchStatus } from "./web-search";

/**
 * « Parler à un conseiller », sur une base dédiée selio_test_core_notices (créée si besoin) : demande enregistrée,
 * email à l'équipe (SUPPORT_EMAILS) avec le nom et l'adresse du client, limite par heure, lecture et suivi par
 * Selio Admin seulement. Ignoré si PostgreSQL n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_NOTICES_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core_notices";
const APP_URL = process.env.TEST_CORE_NOTICES_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core_notices";

let available = true;
let owner: PgPool;
let services: Services;
const clock = new Date("2026-12-02T10:00:00.000Z");
const sent: EmailMessage[] = [];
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
    await owner.query("truncate users, organizations, advisor_requests cascade");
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
    config: {},
    email: { send: async (m: EmailMessage) => { sent.push(m); return { id: `m${sent.length}` }; } },
    support: { emails: ["equipe@selio.test"], adminUrl: "https://admin.selio.test/" },
  } as Services;
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

async function client(): Promise<OrgContext> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const o = await repos.orgs.create(tx, { name: `Boutique ${n}`, slug: `boutique-conseil-${n}`, settings: {} });
    const u = await repos.users.create(tx, { email: `cliente${n}@conseil.test`, displayName: `Cliente ${n}`, passwordHash: "x", passwordSalt: "y" });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { orgId: o.id, userId: u.id };
  });
  return { services, ...ids, role: "owner", isOperator: false, ip: null };
}

async function expectStatus(p: Promise<unknown>, status: number): Promise<void> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
}

describe("parler à un conseiller", () => {
  it("demande enregistrée, email à l'équipe avec le nom et l'adresse du client, suivi dans Selio Admin", async () => {
    if (!available) return;
    const ctx = await client();
    sent.length = 0;
    const res = await requestAdvisor(ctx, { message: "  Mon extension ne publie pas mes annonces  ", page: "/app/accounts" });
    expect(res.notified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("equipe@selio.test");
    expect(sent[0]!.subject).toContain("demande un conseiller");
    expect(sent[0]!.text).toContain("Mon extension ne publie pas mes annonces");
    expect(sent[0]!.text).toContain(`cliente${seq}@conseil.test`);
    expect(sent[0]!.text).toContain("https://admin.selio.test/admin/conseiller");

    // Client : pas d'accès à la liste. Opérateur : la demande, puis traitée.
    await expectStatus(adminListAdvisorRequests(ctx), 403);
    const op: OrgContext = { ...ctx, isOperator: true, operatorRole: "business" };
    const open = await adminListAdvisorRequests(op, { open: true });
    expect(open[0]).toMatchObject({ id: res.id, message: "Mon extension ne publie pas mes annonces", page: "/app/accounts", notified: true, orgName: `Boutique ${seq}`, handledAt: null });
    const done = await adminSetAdvisorHandled(op, res.id, true);
    expect(done.handledAt).not.toBeNull();
    expect((await adminListAdvisorRequests(op, { open: true })).some((r) => r.id === res.id)).toBe(false);
  });

  it("sans email configuré : la demande reste enregistrée ; message vide refusé ; limite par heure", async () => {
    if (!available) return;
    const ctx = await client();
    const quiet: OrgContext = { ...ctx, services: { ...services, email: { delivers: false, send: async () => ({ id: "noop" }) } } as Services };
    sent.length = 0;
    const res = await requestAdvisor(quiet, { message: "Bonjour, une question" });
    expect(res.notified).toBe(false);
    expect(sent).toHaveLength(0);
    await expectStatus(requestAdvisor(ctx, { message: "  " }), 400);
    for (let i = 1; i < ADVISOR_MAX_PER_HOUR; i++) await requestAdvisor(quiet, { message: `Demande numéro ${i}` });
    await expectStatus(requestAdvisor(quiet, { message: "Une de trop" }), 429);
  });
});

describe("commandes et retours", () => {
  it("un retour prévient l'équipe : notification sur les appareils abonnés et email au titulaire ; article revenu en stock", async () => {
    if (!available) return;
    const ctx = await client();
    const pushed: { title: string; url: string }[] = [];
    const withPush: OrgContext = { ...ctx, services: { ...services, push: { send: async (_t: unknown, p: { title: string; url: string }) => { pushed.push(p); return { ok: true, statusCode: 201 }; } } } as unknown as Services };
    const ids = await services.db.withOrg(ctx.orgId, async (tx) => {
      const item = await repos.items.create(tx, { title: "Veste en jean Levi's", brand: "Levi's", category: "men", condition: "very_good", status: "listed", purchasePriceCents: 800, listedPriceCents: 2500, size: "M", attributes: { colors: [], material: null, generatedBy: null } });
      const customer = await repos.customers.create(tx, { displayName: "Léa", handle: `lea_retour_${seq}`, provider: "vinted" });
      await repos.pushSubscriptions.upsert(tx, { userId: ctx.userId, endpoint: `https://push.test/${seq}`, p256dh: "k", auth: "a", userAgent: null });
      return { item: item.id, customer: customer.id };
    });
    const { order } = await createOrder(withPush, { itemId: ids.item, customerId: ids.customer, salePriceCents: 2500, status: "paid" });
    await transition(withPush, order.id, { status: "shipped" });
    sent.length = 0;
    await transition(withPush, order.id, { status: "refunded", note: "Taille trop petite" });
    expect(sent.some((m) => m.subject.includes("Retour : « Veste en jean Levi's »") && m.text.includes("Taille trop petite") && m.text.includes("25,00 €"))).toBe(true);
    expect(sent[0]!.to).toBe(`cliente${seq}@conseil.test`);
    expect(pushed).toEqual([
      expect.objectContaining({ title: "Vendu : « Veste en jean Levi's »", url: `/app/orders/${order.id}` }),
      expect.objectContaining({ title: "Retour : « Veste en jean Levi's »", url: `/app/orders/${order.id}` }),
    ]);
    const item = await services.db.withOrg(ctx.orgId, (tx) => repos.items.byId(tx, ids.item));
    expect(item.status).toBe("in_stock");
  });
});

describe("état des comptes Vinted", () => {
  it("tout va bien sans signal ; signal récent de Vinted : rythme ralenti ; pause CAPTCHA : en pause", async () => {
    if (!available) return;
    const ctx = await client();
    const id = `vinted-etat-${seq}`;
    await services.db.withOrg(ctx.orgId, (tx) => repos.connections.create(tx, { id, provider: "vinted", label: "Boutique", status: "connected", usage: "sale" }));
    expect((await accountsHealth(ctx))[0]).toMatchObject({ connectionId: id, level: "ok" });
    await services.db.withOrg(ctx.orgId, (tx) => repos.pacingSignals.record(tx, { connectionId: id, reason: "warning", source: "browser", signaledAt: new Date(clock.getTime() - 3_600_000).toISOString() }));
    expect((await accountsHealth(ctx))[0]!.level).toBe("slowed");
    await services.db.withOrg(ctx.orgId, (tx) => repos.extensionAutos.upsert(tx, id, { enabled: true, pausedReason: "captcha" }));
    const h = (await accountsHealth(ctx))[0]!;
    expect(h.level).toBe("paused");
    expect(h.message).toContain("CAPTCHA");
  });
});

describe("recherche sur internet (Groq)", () => {
  it("réponse sourcée, quota de 3 par jour, échec non décompté, sans clé : indisponible", async () => {
    if (!available) return;
    const ctx = await client();
    const bodies: string[] = [];
    let fail = false;
    const fakeFetch = (async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      if (fail) return new Response("oups", { status: 500 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "Les doudounes The North Face se vendent bien en décembre.", executed_tools: [{ search_results: { results: [{ title: "Tendances", url: "https://exemple.fr/a" }, { title: "x", url: "javascript:alert(1)" }] } }] } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const w: OrgContext = { ...ctx, services: { ...services, webSearch: { apiKey: "k", model: "openai/gpt-oss-120b", fallbackModels: ["openai/gpt-oss-20b"], baseUrl: "https://groq.test/v1", dailyLimit: 3, fetch: fakeFetch } } as Services };
    await expect(webSearch(ctx, { question: "Quelles doudounes se vendent ?" })).rejects.toMatchObject({ status: 503 });
    const r = await webSearch(w, { question: "Quelles doudounes se vendent ?" });
    expect(r).toMatchObject({ answer: expect.stringContaining("North Face"), sources: [{ title: "Tendances", url: "https://exemple.fr/a" }], remaining: 2, limit: 3 });
    expect(JSON.parse(bodies[0]!).model).toBe("openai/gpt-oss-120b");
    expect(JSON.parse(bodies[0]!).tools).toEqual([{ type: "browser_search" }]);
    fail = true;
    await expect(webSearch(w, { question: "Encore une question ?" })).rejects.toMatchObject({ status: 502 });
    expect((await webSearchStatus(w)).remaining).toBe(2);
    fail = false;
    await webSearch(w, { question: "Deuxième question ?" });
    await webSearch(w, { question: "Troisième question ?" });
    await expect(webSearch(w, { question: "Quatrième question ?" })).rejects.toMatchObject({ status: 429 });
  });
});

describe("recherche sur internet : modèles de repli", () => {
  it("limite atteinte sur le premier modèle (429) : le suivant répond, sans outil web s'il n'en a pas", async () => {
    if (!available) return;
    const ctx = await client();
    const models: string[] = [];
    const fakeFetch = (async (_u: string, init: { body: string }) => {
      const b = JSON.parse(init.body) as { model: string; tools?: unknown };
      models.push(`${b.model}${b.tools ? "+web" : ""}`);
      if (b.model !== "qwen/qwen3.8-27b") return new Response("limite", { status: 429 });
      return new Response(JSON.stringify({ choices: [{ message: { content: "Réponse du modèle de repli." } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const w: OrgContext = { ...ctx, services: { ...services, webSearch: { apiKey: "k", model: "openai/gpt-oss-120b", fallbackModels: ["openai/gpt-oss-20b", "qwen/qwen3.8-27b"], baseUrl: "https://groq.test/v1", dailyLimit: 3, fetch: fakeFetch } } as Services };
    expect((await webSearch(w, { question: "Quelles marques se vendent ?" })).answer).toBe("Réponse du modèle de repli.");
    expect(models).toEqual(["openai/gpt-oss-120b+web", "openai/gpt-oss-20b+web", "qwen/qwen3.8-27b"]);
  });
});

describe("recherche sur internet : clé sur Netlify (réserver / rendre)", () => {
  it("réserve une place du quota, la rend en cas d'échec (seulement la sienne) ; statut « netlify » sans clé serveur", async () => {
    if (!available) return;
    const ctx = await client();
    const w: OrgContext = { ...ctx, services: { ...services, webSearch: { model: "openai/gpt-oss-120b", baseUrl: "https://groq.test/v1", dailyLimit: 3 } } as Services };
    expect(await webSearchStatus(w)).toMatchObject({ enabled: false, via: "netlify", remaining: 3, limit: 3 });
    const r = await reserveWebSearch(w, { question: "Quelles marques se vendent ?" });
    expect(r).toMatchObject({ remaining: 2, limit: 3 });
    const other = await client();
    expect((await releaseWebSearch({ ...other, services: w.services }, r.reservationId)).released).toBe(false);
    expect((await releaseWebSearch(w, r.reservationId)).released).toBe(true);
    expect((await webSearchStatus(w)).remaining).toBe(3);
    await expect(webSearch(w, { question: "Sans clé serveur ?" })).rejects.toMatchObject({ status: 503 });
  });
});

