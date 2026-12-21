import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MockAIProvider, AIService } from "@selio/ai";
import { BOT_AUTO_BUY_LOCKED_TEXT, BOT_IDS, quotasForPlan, type Role } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { OrgContext, Services } from "../context";
import * as automation from "./automation";
import * as bot from "./bot";
import * as radar from "./radar";
import { responseStats } from "./response-stats";

/**
 * Selio Bot sur PostgreSQL, base dédiée selio_test_core_bot (créée si besoin) : synthèse des bots à partir
 * des règles, des journaux et des verrous existants, « Tout arrêter » et « Reprendre » réservés au titulaire
 * et à l'administrateur, audit `bot.*`, coupe-circuit respecté par la file serveur, le planificateur des
 * règles et Radar Auto. Aucun appel réseau, rien n'est envoyé vers Vinted. Ignoré si la base n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_BOT_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core_bot";
const APP_URL = process.env.TEST_CORE_BOT_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core_bot";

let available = true;
let owner: PgPool;
let db: Db;
let services: Services;
let ctx: OrgContext;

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

const as = (role: Role): OrgContext => ({ ...ctx, role });
const schedule = { days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24, timezone: "UTC" };
const limits = { maxPerDay: 50, maxPerCustomerPerDay: 2, minMinutesBetweenActions: 0 };

beforeAll(async () => {
  try {
    await ensureDatabase();
    owner = createPool(OWNER_URL, { max: 2 });
    await runMigrations(owner, MIGRATIONS_DIR);
    await owner.query("truncate users, organizations, rate_limits cascade");
  } catch {
    available = false;
    return;
  }
  db = new Db(createPool(APP_URL, { max: 4 }));
  services = { db, ai: new AIService({ provider: new MockAIProvider(), concurrency: 2, maxPending: 20, circuitFailures: 1000, circuitCooldownMs: 1000, timeoutMs: 5000, allowFallback: false }), secrets: new SecretBox(SecretBox.generateKey()), now: () => new Date(), allowAiFallback: false, version: "test" };
  const ids = await db.withGlobal(async (tx) => {
    const user = await repos.users.create(tx, { email: "bot@test.local", displayName: "Titulaire Bot", passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: "Boutique Bot", slug: "boutique-bot", settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: user.id, role: "owner" });
    return { userId: user.id, orgId: o.id };
  });
  await db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "pro", status: "active", provider: "none", quotas: quotasForPlan("pro") }));
  ctx = { services, orgId: ids.orgId, userId: ids.userId, role: "owner", isOperator: false, ip: "203.0.113.30" };
});

afterAll(async () => {
  await db?.close();
  await owner?.end();
});

/** Tâche serveur en file, échue (règle « remise en avant », sans article : exécution sans effet). */
async function queuedServerJob(): Promise<string> {
  return db.withOrg(ctx.orgId, async (tx) => {
    const rule = (await repos.rules.list(tx)).find((r) => r.kind === "relist_stale") ?? (await repos.rules.create(tx, { name: "Remise en avant", kind: "relist_stale", enabled: true, requiresApproval: false, runsIn: "server", schedule, limits, config: {} }));
    const job = await repos.jobs.create(tx, { kind: "automation.evaluate", status: "queued", dedupeKey: `bot-test-${Math.random()}`, ruleId: rule.id, payload: { ruleName: "Remise en avant" }, runsIn: "server", scheduledFor: new Date(Date.now() - 60_000).toISOString() });
    return job.id;
  });
}

describe("Selio Bot (cœur, PostgreSQL)", () => {
  it("synthèse : sept bots à partir des règles existantes, verrous de Radar Auto fermés, Cloud indisponible en Pro", async () => {
    if (!available) return;
    await db.withOrg(ctx.orgId, async (tx) => {
      await repos.rules.create(tx, { name: "Négo", kind: "auto_negotiate", enabled: true, requiresApproval: true, runsIn: "browser", schedule, limits, config: {} });
      await repos.rules.create(tx, { name: "Relance 24 h", kind: "follow_up_24h", enabled: true, requiresApproval: true, runsIn: "server", schedule, limits, config: {} });
    });
    const s = await bot.summary(ctx, { cloudServerEnabled: false });
    expect(s.bots.map((b) => b.id)).toEqual([...BOT_IDS]);
    expect(s.stopped).toBe(false);
    expect(s.canManage).toBe(true);
    expect(s.plan).toBe("pro");
    expect(s.actionsPerDay).toBe(quotasForPlan("pro").automationActionsPerDay);
    expect(s.cloud).toMatchObject({ available: false, serverEnabled: false, ready: false, activeAccounts: 0 });
    const byId = Object.fromEntries(s.bots.map((b) => [b.id, b]));
    expect(byId.negotiation).toMatchObject({ state: "on", place: "extension", rulesEnabled: 1 });
    expect(byId.follow_up).toMatchObject({ state: "on", place: "server" });
    expect(byId.favorites!.state).toBe("soon");
    expect(byId.auto_buy).toMatchObject({ state: "locked", stateDetail: BOT_AUTO_BUY_LOCKED_TEXT });
    expect(s.autoBuy).toMatchObject({ serverEnabled: false, realPurchase: false, orgEnabled: false, active: false });
  });

  it("dernières actions : lues dans le journal des tâches, rangées par bot", async () => {
    if (!available) return;
    const jobId = await queuedServerJob();
    expect(await automation.processDueJobs(ctx)).toBeGreaterThanOrEqual(1);
    expect((await db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, jobId))).status).toBe("succeeded");
    const s = await bot.summary(ctx);
    const republish = s.bots.find((b) => b.id === "republish")!;
    expect(republish.recent[0]).toMatchObject({ status: "done", source: "job" });
    expect(republish.recent[0]!.label).toMatch(/Remise en avant/);
  });

  it("rôles : l'exécuteur voit l'état mais ne peut ni arrêter ni reprendre ; le contributeur photos ne voit rien", async () => {
    if (!available) return;
    const seen = await bot.summary(as("operator"));
    expect(seen.canManage).toBe(false);
    await expect(bot.stopAll(as("operator"))).rejects.toMatchObject({ status: 403 });
    await expect(bot.resumeAll(as("viewer"))).rejects.toMatchObject({ status: 403 });
    await expect(bot.summary(as("photographer"))).rejects.toMatchObject({ status: 403 });
  });

  it("« Tout arrêter » (administrateur) : audit, file serveur gelée, aucune règle ne crée de tâche, Radar Auto refusé ; puis reprise", async () => {
    if (!available) return;
    const stopped = await bot.stopAll(as("admin"));
    expect(stopped.stopped).toBe(true);
    expect(stopped.stoppedAt).not.toBeNull();
    expect(stopped.bots.find((b) => b.id === "negotiation")!.state).toBe("stopped");
    expect(stopped.bots.find((b) => b.id === "auto_buy")!.state).toBe("stopped");

    const jobId = await queuedServerJob();
    expect(await automation.processDueJobs(ctx)).toBe(0);
    expect((await db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, jobId))).status).toBe("queued");
    const rule = (await automation.listRules(ctx)).find((r) => r.kind === "auto_negotiate")!;
    const run = await db.withOrg(ctx.orgId, (tx) => automation.runRuleTx(ctx, tx, rule));
    expect(run.created).toBe(0);
    expect((await radar.autoStatus(ctx)).reasons).toContain("Arrêt global des automatisations.");

    const resumed = await bot.resumeAll(ctx);
    expect(resumed.stopped).toBe(false);
    expect(await automation.processDueJobs(ctx)).toBeGreaterThanOrEqual(1);
    expect((await db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, jobId))).status).toBe("succeeded");
    const actions = (await db.withOrg(ctx.orgId, (tx) => repos.audit.list(tx, 50))).map((a) => a.action);
    expect(actions).toContain("bot.stopped");
    expect(actions).toContain("bot.resumed");
    // Journal d'activité de Selio Manager (`recordActivity`) : « … a tout arrêté dans Selio Bot ».
    expect(actions).toContain("activity.bot.action");
  });
});

describe("Analyse des réponses (PostgreSQL)", () => {
  it("compte les messages aux favoris et les réponses de négociation envoyés, puis les réponses et achats qui suivent", async () => {
    if (!available) return;
    const before = await responseStats(ctx);
    expect(before.map((s) => s.kind)).toEqual(["favorites", "negotiation"]);
    const fav0 = before.find((s) => s.kind === "favorites")!.sent;
    await db.withOrg(ctx.orgId, async (tx) => {
      const customer = await repos.customers.create(tx, { displayName: "Acheteuse", handle: "acheteuse-stats", provider: "vinted" } as never);
      const conv = await repos.conversations.create(tx, { customerId: customer.id } as never);
      const job = await repos.jobs.create(tx, { kind: "automation.send_message", status: "queued", dedupeKey: `ext.favorites:stats:${Math.random()}`, payload: { conversationId: conv.id, customerId: customer.id }, runsIn: "browser" });
      await repos.jobs.update(tx, job.id, { status: "succeeded", finishedAt: new Date(Date.now() - 3_600_000).toISOString() });
      await repos.messages.create(tx, { conversationId: conv.id, direction: "inbound", source: "buyer", status: "received", body: "Merci, je prends !" } as never);
    });
    const after = (await responseStats(ctx)).find((s) => s.kind === "favorites")!;
    expect(after.sent).toBe(fav0 + 1);
    expect(after.replied).toBeGreaterThanOrEqual(1);
    await expect(responseStats({ ...ctx, role: "photo_contributor" as Role })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("négociation : conversations vendues, raisons quand ça n'a pas marché, délai médian jusqu'à la vente", async () => {
    if (!available) return;
    const base = (await responseStats(ctx)).find((s) => s.kind === "negotiation")!.outcomes!;
    await db.withOrg(ctx.orgId, async (tx) => {
      const rule = (await repos.rules.list(tx)).find((r) => r.kind === "auto_negotiate") ?? (await repos.rules.create(tx, { name: "Négo stats", kind: "auto_negotiate", enabled: false, requiresApproval: true, runsIn: "browser", schedule, limits, config: {} }));
      const hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
      const nego = async (handle: string, decision: string, opts: { reply?: boolean; soldAfterHours?: number; reason?: string }) => {
        const customer = await repos.customers.create(tx, { displayName: handle, handle, provider: "vinted" } as never);
        const conv = await repos.conversations.create(tx, { customerId: customer.id } as never);
        const job = await repos.jobs.create(tx, { kind: "automation.send_message", status: "queued", ruleId: rule.id, dedupeKey: `nego-stats:${handle}:${Math.random()}`, payload: { conversationId: conv.id, customerId: customer.id, decision, reasons: [opts.reason ?? "ok"] }, runsIn: "browser" } as never);
        await repos.jobs.update(tx, job.id, { status: decision === "escalate" ? "awaiting_approval" : "succeeded", finishedAt: hours(10) });
        if (opts.reply) await repos.messages.create(tx, { conversationId: conv.id, direction: "inbound", source: "buyer", status: "received", body: "Hmm" } as never);
        if (opts.soldAfterHours !== undefined) {
          const item = await repos.items.create(tx, { title: `Article ${handle}`, status: "sold", listedPriceCents: 2000 } as never);
          const order = await repos.orders.create(tx, { itemId: item.id, customerId: customer.id, dedupeKey: `nego-stats-order:${handle}:${Math.random()}`, status: "completed", salePriceCents: 1800 } as never);
          await tx.query("update orders set created_at = now() + ($2 || ' hours')::interval where id = $1", [order.id, String(opts.soldAfterHours)]);
        }
      };
      await nego("vendu-2h", "counter", { reply: true, soldAfterHours: 2 });
      await nego("silence", "counter", {});
      await nego("repond", "accept", { reply: true });
      await nego("vendeur", "escalate", { reason: "Offre sous le plancher" });
    });
    const o = (await responseStats(ctx)).find((s) => s.kind === "negotiation")!.outcomes!;
    expect(o.conversations - base.conversations).toBe(4);
    expect(o.sold - base.sold).toBe(1);
    expect(o.countered - base.countered).toBe(2);
    expect(o.accepted - base.accepted).toBe(1);
    expect(o.handedToSeller - base.handedToSeller).toBe(1);
    expect(o.missed.no_reply - base.missed.no_reply).toBe(1);
    expect(o.missed.replied_no_sale - base.missed.replied_no_sale).toBe(1);
    expect(o.missed.handed_to_seller - base.missed.handed_to_seller).toBe(1);
    expect(o.topHandoffReasons).toContainEqual(expect.objectContaining({ reason: "Offre sous le plancher" }));
    expect(o.medianHoursToSale).not.toBeNull();
  });
});

describe("Commandes liées au compte Vinted (PostgreSQL)", () => {
  it("filtre par compte : celui de la commande, sinon celui de l'article", async () => {
    if (!available) return;
    const { listOrders } = await import("./orders");
    const ids = await db.withOrg(ctx.orgId, async (tx) => {
      const n = Math.random().toString(36).slice(2, 8);
      const a = await repos.connections.create(tx, { id: `vinted-a-${n}`, provider: "vinted", label: "Compte A", status: "connected", transport: "extension", capabilities: [] } as never);
      const b = await repos.connections.create(tx, { id: `vinted-b-${n}`, provider: "vinted", label: "Compte B", status: "connected", transport: "extension", capabilities: [] } as never);
      const customer = await repos.customers.create(tx, { displayName: "Acheteuse comptes", handle: `cpt-${n}`, provider: "vinted" } as never);
      const itemA = await repos.items.create(tx, { title: `Robe A ${n}`, status: "sold", listedPriceCents: 2000, connectionId: a.id } as never);
      const itemB = await repos.items.create(tx, { title: `Robe B ${n}`, status: "sold", listedPriceCents: 2000, connectionId: b.id } as never);
      const itemNone = await repos.items.create(tx, { title: `Robe C ${n}`, status: "sold", listedPriceCents: 2000 } as never);
      const oA = await repos.orders.create(tx, { itemId: itemA.id, customerId: customer.id, dedupeKey: `cpt-a-${n}`, status: "completed", salePriceCents: 2000 } as never);
      const oB = await repos.orders.create(tx, { itemId: itemB.id, customerId: customer.id, dedupeKey: `cpt-b-${n}`, status: "completed", salePriceCents: 2000 } as never);
      // Commande rattachée au compte B alors que l'article n'a pas de compte.
      const oC = await repos.orders.create(tx, { itemId: itemNone.id, customerId: customer.id, connectionId: b.id, dedupeKey: `cpt-c-${n}`, status: "completed", salePriceCents: 2000 } as never);
      return { a: a.id, b: b.id, oA: oA.id, oB: oB.id, oC: oC.id };
    });
    const onA = await listOrders(ctx, { connectionId: ids.a });
    expect(onA.items.map((o) => o.id)).toEqual([ids.oA]);
    const onB = await listOrders(ctx, { connectionId: ids.b });
    expect(onB.items.map((o) => o.id).sort()).toEqual([ids.oB, ids.oC].sort());
  });
});

describe("Remise de négociation décidée par l'IA (D88, PostgreSQL)", () => {
  it("la remise maximale vient de l'analyse de l'IA (gardée sur l'article) ; désactivée : 0 %", async () => {
    if (!available) return;
    const { negotiationRulesTx } = await import("./price-advice");
    const item = await db.withOrg(ctx.orgId, (tx) => repos.items.create(tx, { title: "Veste Carhartt", category: "men", condition: "good", status: "listed", listedPriceCents: 4000, floorPriceCents: 2000, listedAt: new Date(Date.now() - 60 * 86_400_000).toISOString() } as never));
    const aiMode = (o: Awaited<ReturnType<typeof repos.orgs.byId>>) => ({ ...o, settings: { ...o.settings, automation: { ...o.settings.automation, negotiation: { ...o.settings.automation.negotiation, discountMode: "ai" as const } } } });
    // Paliers réglés par le vendeur (par défaut) : remise de la tranche de prix (40 € → tranche « 20 à 49,99 € » : 20 %).
    const manual = await db.withOrg(ctx.orgId, async (tx) => negotiationRulesTx(ctx, tx, await repos.orgs.byId(tx, ctx.orgId), item));
    expect(manual).toMatchObject({ advice: null, unavailable: false, rules: { maxDiscountRate: 0.2, counterSteps: [0.6, 0.75, 1] } });
    const on = await db.withOrg(ctx.orgId, async (tx) => negotiationRulesTx(ctx, tx, aiMode(await repos.orgs.byId(tx, ctx.orgId)), item));
    expect(on.unavailable).toBe(false);
    expect(on.advice?.negotiationMaxPercent).toBeGreaterThan(0);
    expect(on.rules.maxDiscountRate).toBeCloseTo(on.advice!.negotiationMaxPercent / 100);
    const stored = await db.withOrg(ctx.orgId, (tx) => repos.items.byId(tx, item.id));
    expect(stored.attributes.aiPricing?.negotiationMaxPercent).toBe(on.advice!.negotiationMaxPercent);
    const off = await db.withOrg(ctx.orgId, async (tx) => {
      const org = await repos.orgs.byId(tx, ctx.orgId);
      const disabled = { ...org, settings: { ...org.settings, automation: { ...org.settings.automation, negotiation: { ...org.settings.automation.negotiation, aiDiscount: false } } } };
      return negotiationRulesTx(ctx, tx, disabled, stored);
    });
    expect(off.rules.maxDiscountRate).toBe(0);
  });
});
