import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { quotasForPlan, stockAutopilotSettings, type StockAutopilotSettings } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { EmailMessage } from "@selio/email";
import type { OrgContext, Services } from "../context";
import * as dressing from "./dressing";
import * as followUp from "./follow-up-emails";
import * as stock from "./stock-autopilot";

/**
 * Gestion de stock intelligente et e-mails de suivi sur PostgreSQL : décisions du jour (par type d'article),
 * actions lourdes « en attente » tant que le serveur ne les ouvre pas, idempotence, rapprochement avec les tâches,
 * journal filtrable, Dressing, résumé du jour, alertes de réglage (une par sujet et par 7 jours), planning des
 * republications. Ignoré si la base n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_STOCK_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_stock";
const APP_URL = process.env.TEST_STOCK_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_stock";
const T0 = new Date("2026-11-27T09:00:00.000Z"); // vendredi, 10 h à Paris

let available = true;
let owner: PgPool;
let services: Services;
let clock = new Date(T0);
let sent: EmailMessage[] = [];
let heavy = false;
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
    get config() { return { cloudHeavyActions: heavy }; },
  } as Services;
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

beforeEach(() => {
  clock = new Date(T0);
  sent = [];
  heavy = false;
});

const daysAgo = (d: number) => new Date(clock.getTime() - d * 86_400_000).toISOString();

async function setupOrg(): Promise<OrgContext> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const u = await repos.users.create(tx, { email: `stock${n}-${Date.now()}@test.local`, displayName: `Owner ${n}`, passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: `Org Stock ${n}`, slug: `org-stock-${n}-${Date.now()}`, settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { userId: u.id, orgId: o.id };
  });
  await services.db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "pro", status: "active", quotas: quotasForPlan("pro") }));
  await services.db.withOrg(ids.orgId, (tx) => repos.connections.create(tx, { id: `conn-stock-${n}-${Date.now()}`, provider: "vinted", label: "Vinted", status: "connected", usage: "sale" }));
  return { services, orgId: ids.orgId, userId: ids.userId, role: "owner", isOperator: false, ip: "203.0.113.9" };
}

const quiet = { views: 20, favorites: 0, offers: 0, updatedAt: null };
async function addItem(ctx: OrgContext, over: Record<string, unknown>) {
  return services.db.withOrg(ctx.orgId, (tx) => repos.items.create(tx, { title: "Pull en laine Zara", category: "women", condition: "very_good", status: "listed", listedPriceCents: 3000, floorPriceCents: 2000, listingStats: quiet, listedAt: daysAgo(10), externalRef: String(Math.floor(Math.random() * 1e9)), ...over } as never));
}
const settings = (over: Partial<StockAutopilotSettings> = {}) => stockAutopilotSettings.parse({ enabled: true, ...over });
const events = (ctx: OrgContext, q = {}) => stock.listEvents(ctx, q);

describe("gestion de stock intelligente (PostgreSQL)", () => {
  it("décisions par type d'article, en attente tant que les actions lourdes sont fermées, sans toucher au prix du stock", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    const pull = await addItem(ctx, { title: "Pull en laine Zara", listedAt: daysAgo(4) });
    const doudoune = await addItem(ctx, { title: "Doudoune Moncler", listedAt: daysAgo(10), listedPriceCents: 20000, floorPriceCents: 15000 });
    const jogging = await addItem(ctx, { title: "Jogging Nike", listedAt: daysAgo(20), listedPriceCents: 3000, floorPriceCents: 2500 });
    const overview = await stock.updateSettings(ctx, { settings: settings({ byType: [{ type: "pull", audience: null, republishAfterDays: 3, dropAfterDays: null, dropRate: null, raise: null }, { type: "doudoune", audience: null, republishAfterDays: 14, dropAfterDays: null, dropRate: null, raise: null }] }), republishAfterDays: 7 });
    expect(overview.heavyActionsEnabled).toBe(false);
    expect(overview.types.find((t) => t.type === "doudoune")).toMatchObject({ republishAfterDays: 14, custom: true, listed: 1, due: 0 });

    const page = await events(ctx, { kind: "republish" });
    const ids = page.items.map((e) => e.itemId).sort();
    expect(ids).toEqual([jogging.id, pull.id].sort());
    expect(page.items.every((e) => e.status === "waiting" && e.jobId && e.scheduledFor)).toBe(true);
    expect(page.items[0]!.reason).toContain("action lourde");
    // Prix gérés par l'IA (décision du 11 décembre 2026, qui remplace celle du 4) : baisses décidées par Selio, en
    // attente d'un exécuteur comme les republications.
    const drops = await events(ctx, { kind: "price_drop" });
    expect(drops.total).toBeGreaterThan(0);
    expect(drops.items.every((e) => e.status === "waiting" || e.status === "skipped")).toBe(true);
    expect(overview.settings.priceDrop.enabled).toBe(false);
    // Tâche de même forme que les actions manuelles de l'extension : en attente d'un exécuteur, jamais prise par le worker.
    const job = await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, page.items[0]!.jobId!));
    expect(job).toMatchObject({ kind: "automation.evaluate", runsIn: "browser", status: "queued" });
    expect((await services.db.withOrg(ctx.orgId, (tx) => repos.items.byId(tx, jogging.id))).listedPriceCents).toBe(3000);
    expect(doudoune.id).toBeTruthy();

    // Idempotence : un second passage le même jour ne recrée rien.
    const again = await stock.runNow(ctx);
    expect(again.created).toBe(0);
    expect((await events(ctx, { kind: "republish" })).total).toBe(2);

    // Le Dressing suit les délais par type : doudoune (14 j) pas encore à republier, pull (3 j) oui.
    const d = await dressing.getDressing(ctx, { filter: "due" });
    expect(d.listings.map((l) => l.item.id).sort()).toEqual([jogging.id, pull.id].sort());
  });

  it("actions lourdes ouvertes : republications prévues, aucune baisse de prix (même allumée dans un ancien réglage) ; annonce vendue → annulée", async () => {
    if (!available) return;
    heavy = true;
    const ctx = await setupOrg();
    await addItem(ctx, { title: "Jogging Adidas", listedAt: daysAgo(20), listedPriceCents: 4000, floorPriceCents: 3000 });
    const b = await addItem(ctx, { title: "Jean Levi's", listedAt: daysAgo(20), listedPriceCents: 4000, floorPriceCents: 3000 });
    await stock.updateSettings(ctx, { settings: settings({ priceDrop: { ...settings().priceDrop, enabled: true }, byType: [{ type: "jean", audience: null, republishAfterDays: 7, dropAfterDays: 3, dropRate: 0.1, raise: null }] }) });
    // Prix gérés par l'IA : réglages fixes (−5 %), la règle « jean : −10 % après 3 jours » est ignorée.
    const dropEvents = (await events(ctx, { kind: "price_drop" })).items;
    expect(dropEvents.length).toBe(2);
    expect(dropEvents.every((e) => e.toCents === 3800)).toBe(true);
    const reps = (await events(ctx, { kind: "republish" })).items;
    expect(reps.length).toBe(2);
    expect(reps.every((e) => e.status === "planned")).toBe(true);
    const saved = await services.db.withOrg(ctx.orgId, (tx) => repos.orgs.byId(tx, ctx.orgId));
    expect(saved.settings.stockAutopilot.priceDrop.enabled).toBe(false);
    expect(saved.settings.stockAutopilot.byType[0]).toMatchObject({ dropAfterDays: null, dropRate: null });
    await services.db.withOrg(ctx.orgId, (tx) => repos.items.update(tx, b.id, { status: "sold" } as never));
    clock = new Date(T0.getTime() + 86_400_000);
    const r = await stock.runForOrg(services, ctx.orgId, { trigger: "daily" });
    expect(r.cancelled).toBeGreaterThanOrEqual(1);
    expect((await events(ctx, { kind: "republish" })).items.find((e) => e.itemId === b.id)?.status).toBe("cancelled");
  });

  it("gestion coupée : décisions ouvertes annulées, tâches annulées ; rôle sans gestion refusé", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    await addItem(ctx, { title: "Jogging Puma", listedAt: daysAgo(10) });
    await stock.updateSettings(ctx, { settings: settings() });
    const open = (await events(ctx, { status: "waiting" })).items;
    expect(open.length).toBeGreaterThan(0);
    await stock.updateSettings(ctx, { settings: settings({ enabled: false }) });
    expect((await events(ctx, { status: "waiting" })).total).toBe(0);
    const job = await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, open[0]!.jobId!));
    expect(job.status).toBe("cancelled");
    await expect(stock.updateSettings({ ...ctx, role: "viewer" }, { settings: settings() })).rejects.toBeTruthy();
    expect((await events(ctx, { kind: "settings" })).total).toBe(2);
  });
});

describe("e-mails de suivi (PostgreSQL)", () => {
  it("résumé du jour envoyé seulement s'il s'est passé quelque chose, une fois par jour, et coupé par la préférence", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    clock = new Date("2026-11-27T19:30:00.000Z"); // 20 h 30 à Paris
    expect((await followUp.followUpTick(services, ctx.orgId)).digest).toBe(false);
    expect(sent).toHaveLength(0);
    const it = await addItem(ctx, { title: "Jogging Nike" });
    await services.db.withOrg(ctx.orgId, (tx) => repos.stockEvents.add(tx, { kind: "republish", status: "done", itemId: it.id, title: "Republication : Jogging Nike", executedAt: clock.toISOString() }));
    expect((await followUp.followUpTick(services, ctx.orgId)).digest).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.subject).toBe("Selio — Votre journée : 1 republication");
    expect(sent[0]!.text).toContain("la gestion de stock intelligente a republié 1 annonce");
    expect(sent[0]!.text).toContain("https://selio.example/app/settings/notifications");
    expect((await followUp.followUpTick(services, ctx.orgId)).digest).toBe(false);
    expect(sent).toHaveLength(1);
    // Préférence coupée : rien le lendemain.
    await services.db.withGlobal(async (tx) => { const o = await repos.orgs.byId(tx, ctx.orgId); await repos.orgs.update(tx, ctx.orgId, { settings: { ...o.settings, notifications: { ...o.settings.notifications, dailyDigestEmail: false } } }); });
    clock = new Date("2026-11-28T19:30:00.000Z");
    await services.db.withOrg(ctx.orgId, (tx) => repos.stockEvents.add(tx, { kind: "republish", status: "done", itemId: it.id, title: "Republication", executedAt: clock.toISOString() }));
    expect((await followUp.followUpTick(services, ctx.orgId)).digest).toBe(false);
  });

  it("récap de la semaine : le lundi dès 9 h, une fois par semaine, avec la moyenne des 3 semaines d'avant", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    sent.length = 0;
    clock = new Date("2026-11-30T07:30:00.000Z"); // lundi 8 h 30 à Paris : trop tôt
    expect((await followUp.followUpTick(services, ctx.orgId)).weekly).toBeUndefined();
    clock = new Date("2026-11-30T08:30:00.000Z"); // lundi 9 h 30
    const it = await addItem(ctx, { title: "Doudoune" });
    await services.db.withOrg(ctx.orgId, (tx) => repos.stockEvents.add(tx, { kind: "republish", status: "done", itemId: it.id, title: "Republication : Doudoune", executedAt: new Date(clock.getTime() - 86_400_000).toISOString() }));
    expect((await followUp.followUpTick(services, ctx.orgId)).weekly).toBe(true);
    const recap = sent.find((m) => m.subject.includes("Votre semaine sur Selio"));
    expect(recap?.text).toContain("Annonces republiées : 1 (moyenne 0)");
    expect((await followUp.followUpTick(services, ctx.orgId)).weekly).toBe(false);
    clock = new Date("2026-12-01T08:30:00.000Z"); // mardi : rien
    expect((await followUp.followUpTick(services, ctx.orgId)).weekly).toBeUndefined();
  });

  it("alerte de réglage manquant : une par sujet et par 7 jours au plus", async () => {
    if (!available) return;
    const ctx = await setupOrg();
    await addItem(ctx, { title: "Pull", floorPriceCents: null, listedAt: daysAgo(1) });
    // Gestion activée mais rien de choisi (republication et hausse coupées) : une alerte. Plus d'alerte « prix
    // planchers » : elle ne servait qu'à la baisse de prix automatique, retirée.
    await stock.updateSettings(ctx, { settings: settings({ priceAi: false, republish: { ...settings().republish, enabled: false }, priceRaise: { ...settings().priceRaise, enabled: false } }) });
    clock = new Date("2026-11-27T10:30:00.000Z"); // 11 h 30 à Paris
    expect((await followUp.followUpTick(services, ctx.orgId)).alerts).toBe(1);
    expect(sent.map((m) => m.subject)).toEqual(["Selio — Attention, vous n'avez pas réglé les actions de la gestion de stock"]);
    clock = new Date("2026-11-30T10:30:00.000Z");
    expect((await followUp.followUpTick(services, ctx.orgId)).alerts).toBe(0);
    clock = new Date("2026-12-04T10:30:00.000Z");
    expect((await followUp.followUpTick(services, ctx.orgId)).alerts).toBe(1);
  });

  it("prix à la republication (D88/D89) : même prix quand l'encoche est désactivée ; décidé par l'IA par défaut, jamais sous le plancher ; tâche remise à l'extension", async () => {
    if (!available) return;
    heavy = true;
    const ctx = await setupOrg();
    const old = await addItem(ctx, { title: "Jogging Nike", listedAt: daysAgo(50), listedPriceCents: 4000, floorPriceCents: 3700 });
    await stock.updateSettings(ctx, { settings: settings({ republish: { ...settings().republish, aiPrice: false } }) });
    const same = (await events(ctx, { kind: "republish" })).items.find((e) => e.itemId === old.id)!;
    expect(same).toMatchObject({ status: "planned", toCents: 4000 });
    expect(same.reason).toMatch(/Même prix/);
    const job = await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, same.jobId!));
    expect(job.payload).toMatchObject({ extAuto: true, cloudKind: "publish_listing", republishOf: old.externalRef, listingAction: "republish" });
    expect(job.payload.priceCents).toBeUndefined();
    // Prix décidé par l'IA (simulateur : 50 jours en ligne, peu de favoris → 10 %), plancher de 37 € respecté.
    const ctx2 = await setupOrg();
    const dormant = await addItem(ctx2, { title: "Jogging Puma", listedAt: daysAgo(50), listedPriceCents: 4000, floorPriceCents: 3700 });
    // D89 : activé par défaut, sans rien régler.
    expect(settings().republish.aiPrice).toBe(true);
    await stock.updateSettings(ctx2, { settings: settings() });
    const ai = (await events(ctx2, { kind: "republish" })).items.find((e) => e.itemId === dormant.id)!;
    expect(ai.toCents).toBe(3700);
    expect(ai.reason).toMatch(/L'IA baisse le prix de \d+ %/);
    const aiJob = await services.db.withOrg(ctx2.orgId, (tx) => repos.jobs.byId(tx, ai.jobId!));
    expect(aiJob.payload.priceCents).toBe(3700);
    const saved = await services.db.withOrg(ctx2.orgId, (tx) => repos.items.byId(tx, dormant.id));
    expect(saved.attributes.aiPricing).toMatchObject({ priceCents: 4000 });
  });

  it("planning des republications : « prévues » puis « toutes faites » ; rien quand elles sont en attente", async () => {
    if (!available) return;
    heavy = true;
    const ctx = await setupOrg();
    await addItem(ctx, { title: "Jogging Nike", listedAt: daysAgo(10) });
    await addItem(ctx, { title: "Jogging Puma", listedAt: daysAgo(9) });
    await stock.updateSettings(ctx, { settings: settings({ priceDrop: { ...settings().priceDrop, enabled: false } }) });
    const planned = (await events(ctx, { kind: "republish" })).items;
    expect(planned).toHaveLength(2);
    expect(planned.every((e) => e.status === "planned")).toBe(true);
    const r = await followUp.followUpTick(services, ctx.orgId);
    expect(r.planned).toBe(true);
    expect(sent.map((m) => m.subject)).toContainEqual(expect.stringMatching(/^Selio — 2 republications prévues aujourd'hui à partir de (7|12|18|20) h$/));
    expect((await followUp.followUpTick(services, ctx.orgId)).planned).toBe(false);
    for (const e of planned) await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.update(tx, e.jobId!, { status: "succeeded", finishedAt: clock.toISOString() }));
    await stock.runForOrg(services, ctx.orgId, { trigger: "manual" });
    expect((await followUp.followUpTick(services, ctx.orgId)).done).toBe(true);
    expect(sent.at(-1)!.subject).toBe("Selio — Republications terminées : 2 annonces remises en avant");
    expect((await events(ctx, { kind: "republish", status: "done" })).total).toBe(2);
  });
});
