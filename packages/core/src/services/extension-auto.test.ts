import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createAIService } from "@selio/ai";
import { CLOUD_CONSENT_VERSION, quotasForPlan } from "@selio/contracts";
import { Db, MIGRATIONS_DIR, SecretBox, createPool, repos, runMigrations, type PgPool } from "@selio/db";
import type { EmailMessage } from "@selio/email";
import type { OrgContext, Services } from "../context";
import * as automation from "./automation";
import * as cloud from "./cloud";
import * as ext from "./extension-auto";
import * as messaging from "./messaging";
import { planListingAction, publishItems } from "./extension-listing";

/**
 * Automatisation complète par l'extension (D64) sur PostgreSQL : routage des tâches, décision de la prochaine
 * action par le serveur (toutes les barrières), comptes rendus (envoi confirmé, incertain, signal de Vinted).
 * Ignoré si la base n'est pas joignable.
 */
const OWNER_URL = process.env.TEST_CORE_DATABASE_URL ?? "postgres://selio:selio@127.0.0.1:5432/selio_test_core";
const APP_URL = process.env.TEST_CORE_DATABASE_URL_APP ?? "postgres://selio_app:selio_app@127.0.0.1:5432/selio_test_core";
const T0 = new Date("2026-11-27T09:00:00.000Z"); // vendredi, 10 h à Paris

let available = true;
let owner: PgPool;
let services: Services;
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
    config: { cloudInboxSyncMinutes: 10 },
  };
});

afterAll(async () => {
  await services?.db.close();
  await owner?.end();
});

beforeEach(async () => {
  clock = new Date(T0);
  sent = [];
  if (available && services) await cloud.clearCircuit(services);
});

const advance = (minutes: number) => { clock = new Date(clock.getTime() + minutes * 60_000); };
const rng0 = () => 0;
/** Identifiant de CE navigateur (l'interrupteur est activé pour lui seul). */
const DEV = "navigateur0123456789abcdef";
const OTHER_DEV = "autre0navigateur987654321";

async function setupOrg(): Promise<{ ctx: OrgContext; connectionId: string }> {
  const n = ++seq;
  const ids = await services.db.withGlobal(async (tx) => {
    const u = await repos.users.create(tx, { email: `ext-auto${n}-${Date.now()}@test.local`, displayName: `Owner ${n}`, passwordHash: "x", passwordSalt: "y" });
    const o = await repos.orgs.create(tx, { name: `Org Ext ${n}`, slug: `org-ext-${n}-${Date.now()}`, settings: {} });
    await repos.memberships.create(tx, { orgId: o.id, userId: u.id, role: "owner" });
    return { userId: u.id, orgId: o.id };
  });
  await services.db.withOrg(ids.orgId, (tx) => repos.subscriptions.upsert(tx, { plan: "pro", status: "active", quotas: quotasForPlan("pro") }));
  const ctx: OrgContext = { services, orgId: ids.orgId, userId: ids.userId, role: "owner", isOperator: false, ip: "203.0.113.8" };
  const connectionId = `conn-ext-${n}-${Date.now()}`;
  await services.db.withOrg(ids.orgId, (tx) => repos.connections.create(tx, { id: connectionId, provider: "vinted", label: "Vinted test", status: "connected", usage: "sale" }));
  return { ctx, connectionId };
}

const ALL_DAY = { days: [0, 1, 2, 3, 4, 5, 6], startHour: 0, endHour: 24, timezone: "UTC" };
// L'activation crée déjà la règle de réponse (plein automatique) : elle est réglée pour le test si elle existe.
const addReplyRule = (ctx: OrgContext, requiresApproval = false) =>
  services.db.withOrg(ctx.orgId, async (tx) => {
    const fields = { name: "Réponse auto", kind: "reply_on_new_message" as const, enabled: true, requiresApproval, runsIn: "browser" as const, schedule: ALL_DAY, limits: { maxPerDay: 10, maxPerCustomerPerDay: 3, minMinutesBetweenActions: 0 }, config: { template: "Bien reçu {{prenom}}, je regarde." } };
    const existing = (await repos.rules.list(tx)).find((r) => r.kind === "reply_on_new_message");
    return existing ? repos.rules.update(tx, existing.id, fields) : repos.rules.create(tx, fields);
  });
const jobOf = (ctx: OrgContext, id: string) => services.db.withOrg(ctx.orgId, (tx) => repos.jobs.byId(tx, id));
const inbox = (ref: string, body: string, at: string) => ({ listSource: "dom" as const, listed: 1, conversations: [{ ref, buyerHandle: "acheteur_ext", itemExternalRef: null, messages: [{ direction: "inbound" as const, body, at }] }] });

describe("automatisation complète par l'extension : routage (fonction pure)", () => {
  it("sans Cloud actif, réponses, négociation et situations partent vers le navigateur ; le Cloud passe avant ; les relances jamais", () => {
    for (const ruleKind of ["reply_on_new_message", "auto_negotiate", "keyword_situation"] as const) {
      expect(automation.decideRunsIn({ ruleKind, ruleRunsIn: "server", cloudAccount: null, extensionAuto: true })).toBe("browser");
      expect(automation.decideRunsIn({ ruleKind, ruleRunsIn: "server", cloudAccount: { status: "active", hasSession: true }, extensionAuto: true })).toBe("cloud");
    }
    expect(automation.decideRunsIn({ ruleKind: "follow_up_no_reply", ruleRunsIn: "server", cloudAccount: null, extensionAuto: true })).toBe("server");
    expect(automation.decideRunsIn({ ruleKind: "reply_on_new_message", ruleRunsIn: "server", cloudAccount: null, extensionAuto: false })).toBe("server");
  });
});

describe("automatisation complète par l'extension (PostgreSQL)", () => {
  it("interrupteur : refusé sans l'accord courant ; un seul compte à la fois ; coupé, les envois en file redeviennent à valider", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await expect(ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV })).rejects.toMatchObject({ code: "consent_required" });
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    const second = `conn-ext-b-${Date.now()}`;
    await services.db.withOrg(ctx.orgId, (tx) => repos.connections.create(tx, { id: second, provider: "vinted", label: "Vinted 2", status: "connected", usage: "sale" }));
    expect((await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV })).connections.find((c) => c.connectionId === connectionId)).toMatchObject({ enabled: true });
    const state = await ext.setAuto(ctx, { connectionId: second, enabled: true, deviceId: DEV });
    expect(state.connections.filter((c) => c.enabled).map((c) => c.connectionId)).toEqual([second]);
    // Lecture seule ou rôle sans gestion : refusé.
    await expect(ext.setAuto({ ...ctx, role: "viewer" }, { connectionId, enabled: true, deviceId: DEV })).rejects.toBeTruthy();
  });

  it("nouveau message d'acheteur : une notification sur les appareils abonnés, jamais pour un vieux message", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    await services.db.withOrg(ctx.orgId, (tx) => repos.pushSubscriptions.upsert(tx, { userId: ctx.userId, endpoint: "https://push.test/ext", p256dh: "k", auth: "a", userAgent: null }));
    const pushed: { title: string; url: string }[] = [];
    services.push = { send: async (_t: unknown, p: { title: string; url: string }) => { pushed.push(p); return { ok: true, statusCode: 201 }; } } as unknown as Services["push"];
    try {
      const first = await ext.nextAction(ctx, DEV);
      if (first.action !== "sync_inbox") throw new Error("lecture attendue");
      await ext.reportAction(ctx, { jobId: first.jobId, code: "ok", inbox: inbox("8701", "Il est encore dispo ?", "2026-11-26T08:00:00.000Z") }, { rng: rng0 });
      expect(pushed).toHaveLength(0);
      advance(60);
      let second = await ext.nextAction(ctx, DEV);
      // Réponse automatique au premier message d'abord (règle par défaut), puis la lecture suivante.
      for (let i = 0; i < 5 && second.action !== "sync_inbox"; i++) {
        if (second.action === "send") await ext.reportAction(ctx, { jobId: second.jobId, code: "ok", sideEffects: "unknown", durationMs: 1000 }, { rng: rng0 });
        advance(60);
        second = await ext.nextAction(ctx, DEV);
      }
      if (second.action !== "sync_inbox") throw new Error(`lecture attendue : ${JSON.stringify(second)}`);
      await ext.reportAction(ctx, { jobId: second.jobId, code: "ok", inbox: inbox("8702", "Bonjour, vous faites un prix ?", new Date(clock.getTime() - 60_000).toISOString()) }, { rng: rng0 });
      expect(pushed).toEqual([expect.objectContaining({ title: "Nouveau message de acheteur_ext", url: "/app/messages" })]);
    } finally {
      delete services.push;
    }
  });

  it("de bout en bout : lecture (navigateur), réponse en file pour l'extension, envoi confirmé, rythme humain, journal « navigateur » sans texte", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await addReplyRule(ctx);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "disabled" });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });

    const first = await ext.nextAction(ctx, DEV);
    expect(first).toMatchObject({ action: "sync_inbox", inboxUrl: "https://www.vinted.fr/inbox", maxConversations: 5 });
    if (first.action !== "sync_inbox") return;
    // Une seule action à la fois.
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "busy" });
    const report = await ext.reportAction(ctx, { jobId: first.jobId, code: "ok", inbox: inbox("8801", "Bonjour, il est encore dispo ?", "2026-11-27T08:55:00.000Z") }, { rng: rng0 });
    expect(report.inbox).toMatchObject({ messagesIn: 1, jobsCreated: 1 });
    const reply = (await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.list(tx, {}))).items.find((j) => j.kind === "automation.send_message")!;
    expect(reply).toMatchObject({ runsIn: "browser", status: "queued", payload: { extAuto: true, connectionId, cloudKind: "reply" } });

    // Délai humain : rien avant 3 min.
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "too_soon" });
    advance(4);
    const send = await ext.nextAction(ctx, DEV);
    // Plein automatique : validation IA coupée à l'activation, la réponse est rédigée par l'IA (fournisseur de test).
    expect(send).toMatchObject({ action: "send", jobId: reply.id, conversationUrl: "https://www.vinted.fr/inbox/8801", text: expect.stringMatching(/\S/) });
    if (send.action !== "send") return;
    await ext.reportAction(ctx, { jobId: send.jobId, code: "ok", sideEffects: "unknown", durationMs: 4200 }, { rng: rng0 });
    expect((await jobOf(ctx, reply.id)).status).toBe("succeeded");
    const actions = await services.db.withOrg(ctx.orgId, (tx) => repos.cloudActions.listAll(tx, {}));
    expect(actions.map((a) => [a.kind, a.source, a.status, a.connectionId])).toEqual([["reply", "browser", "done", connectionId], ["sync_inbox", "browser", "done", connectionId]]);
    expect(JSON.stringify(actions)).not.toMatch(/encore dispo|Bien reçu|acheteur_ext/);
    const conv = await services.db.withOrg(ctx.orgId, async (tx) => repos.messages.forConversation(tx, (await repos.conversations.byExternalRef(tx, "vinted", "8801"))!.id));
    expect(conv.map((m) => [m.direction, m.status])).toEqual([["inbound", "received"], ["outbound", "sent"]]);
    // Après l'envoi : délai humain, puis la lecture suivante n'arrive qu'après l'intervalle.
    advance(4);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "idle" });
    advance(4);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "sync_inbox" });
  });

  it("offre Vinted jointe à une réponse de négociation : décision de la politique, article seul, message non retouché", () => {
    const p = { body: "Faites l'offre", offerCents: 2050, decision: "accept" };
    expect(ext.vintedOfferFor(p, "Faites l'offre", "Léa")).toEqual({ kind: "accept", cents: 2050, text: "Bonjour Léa, c'est d'accord pour 20,50 € ! J'ai accepté votre offre, vous pouvez acheter l'article." });
    expect(ext.vintedOfferFor({ ...p, decision: "counter" }, "Faites l'offre", "")).toMatchObject({ kind: "counter", cents: 2050 });
    expect(ext.vintedOfferFor(p, "Finalement 25 €", "Léa")).toBeNull();
    expect(ext.vintedOfferFor({ ...p, bundle: { itemIds: [] } }, "Faites l'offre", "Léa")).toBeNull();
    expect(ext.vintedOfferFor({ ...p, decision: "refuse", offerCents: null }, "Faites l'offre", "Léa")).toBeNull();
  });

  it("messages aux favoris : automatiques, sans conversation existante, une seule fois ; vieux favoris et anciennes extensions laissés", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const fav = (handle: string, id: string, at: string) => ({ buyerHandle: handle, buyerMemberId: id, itemExternalRef: "555", itemTitle: "Jean Levis", at });
    const jobs = () => services.db.withOrg(ctx.orgId, (tx) => repos.jobs.list(tx, {})).then((l) => l.items.filter((j) => j.payload.favorites === true));
    const first = await ext.nextAction(ctx, DEV, "favorites");
    expect(first).toMatchObject({ action: "sync_inbox", readFavorites: true });
    if (first.action !== "sync_inbox") return;
    const recent = new Date(clock.getTime() + 60_000).toISOString();
    advance(2);
    const favorites = [fav("faustina", "5", recent), fav("ancienne", "6", new Date(clock.getTime() - 3 * 86_400_000).toISOString())];
    await ext.reportAction(ctx, { jobId: first.jobId, code: "ok", favorites }, { rng: rng0 });
    expect((await jobs()).map((j) => [j.payload.buyerHandle, j.payload.cloudKind, j.status])).toEqual([["faustina", "first_message", "queued"]]);
    advance(5);
    // Une ancienne extension ne reçoit jamais cette action.
    expect((await ext.nextAction(ctx, DEV)).action).not.toBe("first_message");
    const send = await ext.nextAction(ctx, DEV, "favorites");
    expect(send).toMatchObject({ action: "first_message", receiverId: "5", itemRef: "555", inboxUrl: "https://www.vinted.fr/inbox", text: expect.stringContaining("faustina") });
    if (send.action !== "first_message") return;
    await ext.reportAction(ctx, { jobId: send.jobId, code: "ok", sideEffects: "unknown" }, { rng: rng0 });
    expect((await jobs())[0]!.status).toBe("succeeded");
    // La même notification est relue au passage suivant : aucun second message.
    let next = await ext.nextAction(ctx, DEV, "favorites");
    for (let i = 0; i < 8 && next.action !== "sync_inbox"; i++) { advance(5); next = await ext.nextAction(ctx, DEV, "favorites"); }
    if (next.action !== "sync_inbox") throw new Error(`lecture attendue : ${JSON.stringify(next)}`);
    await ext.reportAction(ctx, { jobId: next.jobId, code: "ok", favorites }, { rng: rng0 });
    expect(await jobs()).toHaveLength(1);
  });

  it("conversation connue par son seul uuid : enregistrée, puis réponse envoyée à la bonne adresse", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await addReplyRule(ctx);
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const sync = await ext.nextAction(ctx, DEV);
    if (sync.action !== "sync_inbox") throw new Error("lecture attendue");
    expect((await ext.reportAction(ctx, { jobId: sync.jobId, code: "ok", inbox: inbox(uuid, "Bonjour, dispo ?", new Date(clock.getTime() - 60_000).toISOString()) }, { rng: rng0 })).inbox).toMatchObject({ messagesIn: 1, jobsCreated: 1 });
    advance(4);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "send", conversationUrl: `https://www.vinted.fr/inbox/${uuid}` });
  });

  it("voyants : vert quand ça tourne, rouge avec la raison et le remède sinon", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    const lights = async (device = DEV) => Object.fromEntries((await ext.autoState(ctx, device)).automations!.map((a) => [a.key, a.on ? "vert" : a.fix]));
    expect((await lights()).favorites).toBe("browser");
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    expect(await lights()).toEqual({ favorites: "vert", replies: "vert", negotiation: "vert" });
    expect((await lights("autre-navigateur-0123456789")).favorites).toBe("browser");
    const sync = await ext.nextAction(ctx, DEV);
    if (sync.action !== "sync_inbox") throw new Error("lecture attendue");
    await ext.reportAction(ctx, { jobId: sync.jobId, code: "not_logged_in" }, { rng: rng0 });
    expect((await lights()).favorites).toBe("sync");
    // Vinted reconnecté : le rythme normal ferait attendre 30 min, « Synchroniser » relit tout de suite ; puis tout est vert.
    advance(1);
    expect((await ext.nextAction(ctx, DEV, "favorites")).action).toBe("wait");
    // Lecture refusée : le code de Vinted est dit au vendeur.
    const refused = await ext.nextAction(ctx, DEV, "favorites,sync");
    if (refused.action !== "sync_inbox") throw new Error("lecture attendue");
    await ext.reportAction(ctx, { jobId: refused.jobId, code: "error", vintedStatus: 401 }, { rng: rng0 });
    expect((await ext.autoState(ctx, DEV)).automations![0]).toMatchObject({ on: false, reason: "Vinted a refusé la lecture des messages (code 401).", fix: "sync" });
    advance(1);
    const again = await ext.nextAction(ctx, DEV, "favorites,sync");
    if (again.action !== "sync_inbox") throw new Error(`lecture attendue : ${JSON.stringify(again)}`);
    await ext.reportAction(ctx, { jobId: again.jobId, code: "ok" }, { rng: rng0 });
    expect((await lights()).favorites).toBe("vert");
    // Lecture réussie : « Synchroniser » à répétition ne contourne pas le rythme.
    expect((await ext.nextAction(ctx, DEV, "favorites,sync")).action).toBe("wait");
    await services.db.withOrg(ctx.orgId, async (tx) => { const o = await repos.orgs.byId(tx, ctx.orgId); await repos.orgs.update(tx, ctx.orgId, { settings: { ...o.settings, automation: { ...o.settings.automation, favorites: { ...o.settings.automation.favorites, enabled: false } } } } as never); });
    expect((await lights()).favorites).toBe("setting");
  });

  it("à fond (EXTENSION_AUTO_FULL_SPEED) : envoi tout de suite après la lecture, aucune heure active, l'extension revient toutes les 30 s", async () => {
    if (!available) return;
    services.config = { ...services.config, extensionAutoFullSpeed: true };
    try {
      clock = new Date("2026-11-28T02:00:00.000Z"); // 3 h à Paris : hors des heures actives habituelles
      const { ctx, connectionId } = await setupOrg();
      await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
      await addReplyRule(ctx);
      await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
      const first = await ext.nextAction(ctx, DEV);
      expect(first).toMatchObject({ action: "sync_inbox", retryInMinutes: 0.5 });
      if (first.action !== "sync_inbox") return;
      await ext.reportAction(ctx, { jobId: first.jobId, code: "ok", inbox: inbox("8811", "Bonjour, il est encore dispo ?", "2026-11-28T01:55:00.000Z") }, { rng: rng0 });
      // Aucun délai humain : la réponse part immédiatement.
      const send = await ext.nextAction(ctx, DEV);
      expect(send).toMatchObject({ action: "send", conversationUrl: "https://www.vinted.fr/inbox/8811", retryInMinutes: 0.5 });
      if (send.action !== "send") return;
      await ext.reportAction(ctx, { jobId: send.jobId, code: "ok", sideEffects: "unknown", durationMs: 1000 }, { rng: rng0 });
      // Lecture suivante une minute après la précédente.
      expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "idle" });
      advance(1);
      expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "sync_inbox" });
    } finally {
      services.config = { cloudInboxSyncMinutes: 10 };
    }
  });

  it("« je réponds moi-même » : bot en pause dans la conversation → la réponse automatique n'est jamais envoyée", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await addReplyRule(ctx);
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const first = await ext.nextAction(ctx, DEV);
    if (first.action !== "sync_inbox") throw new Error("lecture attendue");
    await ext.reportAction(ctx, { jobId: first.jobId, code: "ok", inbox: inbox("8901", "Bonjour, toujours dispo ?", "2026-11-27T08:55:00.000Z") }, { rng: rng0 });
    const conv = await services.db.withOrg(ctx.orgId, async (tx) => (await repos.conversations.byExternalRef(tx, "vinted", "8901"))!);
    await messaging.setConversationBot(ctx, conv.id, true);
    advance(10);
    const next = await ext.nextAction(ctx, DEV);
    expect(next.action).not.toBe("send");
    const reply = (await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.list(tx, {}))).items.find((j) => j.kind === "automation.send_message")!;
    expect(reply).toMatchObject({ status: "skipped", result: expect.objectContaining({ reason: "bot_paused" }) });
  });

  it("barrières du serveur : arrêt global, heures actives, coupe-circuit, et extension absente depuis longtemps (routage normal)", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    await automation.setGlobalPause(ctx, true);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "global_pause" });
    await automation.setGlobalPause(ctx, false);
    clock = new Date("2026-11-28T02:00:00.000Z");
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "outside_active_hours" });
    clock = new Date(T0);
    await cloud.tripCircuit(services, "blocked", clock);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "machine_paused" });
    await cloud.clearCircuit(services);
    // Extension plus vue depuis 31 min : une nouvelle réponse suit le chemin habituel (validation, pas d'envoi automatique).
    await addReplyRule(ctx, true);
    await services.db.withOrg(ctx.orgId, (tx) => repos.extensionAutos.upsert(tx, connectionId, { lastSeenAt: new Date(clock.getTime() - 31 * 60_000).toISOString() }));
    const conv = await services.db.withOrg(ctx.orgId, async (tx) => {
      const customer = await repos.customers.create(tx, { displayName: "Paul", handle: `paul${seq}`, provider: "vinted" });
      const c = await repos.conversations.create(tx, { customerId: customer.id, connectionId, provider: "vinted", externalRef: "8811", unreadCount: 1 });
      await repos.messages.create(tx, { conversationId: c.id, direction: "inbound", source: "buyer", status: "received", body: "Bonjour" });
      return c;
    });
    const rules = await services.db.withOrg(ctx.orgId, (tx) => repos.rules.list(tx));
    await services.db.withOrg(ctx.orgId, (tx) => automation.runRuleTx(ctx, tx, rules.find((r) => r.kind === "reply_on_new_message")!));
    const job = (await services.db.withOrg(ctx.orgId, (tx) => repos.jobs.list(tx, {}))).items.find((j) => j.payload.conversationId === conv.id)!;
    expect(job).toMatchObject({ runsIn: "browser", status: "awaiting_approval" });
    expect(job.payload.extAuto).toBeUndefined();
  });

  it("CAPTCHA vu par l'extension : pause, email aux propriétaires ; reprise en un clic, ou toute seule après 20 min", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const sync = await ext.nextAction(ctx, DEV);
    if (sync.action !== "sync_inbox") throw new Error("lecture attendue");
    const r = await ext.reportAction(ctx, { jobId: sync.jobId, code: "captcha" });
    expect(r).toMatchObject({ paused: true, inbox: null });
    expect(sent.at(-1)?.subject).toMatch(/automatisation complète en pause/);
    advance(10);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "paused" });
    // Un second compte rendu de la même action est refusé (rien n'est rejoué).
    await expect(ext.reportAction(ctx, { jobId: sync.jobId, code: "ok" })).rejects.toMatchObject({ code: "conflict" });
    // Reprise en un clic, sans acquittement (décision du 1er décembre 2026).
    await ext.resumeAuto(ctx, { connectionId });
    const after = await ext.nextAction(ctx, DEV);
    expect(after).not.toMatchObject({ reason: "paused" });
    advance(30);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "sync_inbox" });
  });

  it("pause venue de Vinted levée toute seule après 20 min (le vendeur n'a rien à faire) ; pause du client jamais", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const sync = await ext.nextAction(ctx, DEV);
    if (sync.action !== "sync_inbox") throw new Error("lecture attendue");
    await ext.reportAction(ctx, { jobId: sync.jobId, code: "blocked" });
    advance(5);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "paused", retryInMinutes: 15 });
    advance(16);
    // Plus en pause : l'extension reprend (la messagerie est relue au rythme ralenti du compte après un signal).
    expect(await ext.nextAction(ctx, DEV)).not.toMatchObject({ reason: "paused" });
    expect((await ext.autoState(ctx, DEV)).connections.find((c) => c.connectionId === connectionId)).toMatchObject({ pausedReason: null });
    // Pause demandée par le client : seule une reprise de sa part la lève.
    await ctx.services.db.withOrg(ctx.orgId, (tx) => repos.extensionAutos.pauseForSignal(tx, connectionId, "client", clock.toISOString()));
    advance(120);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "paused" });
  });

  it("changements de prix sur Vinted rouverts (D97) : « baisse » planifiée jamais sous le plancher, remise à l'extension, prix relevé une fois fait", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    await services.db.withOrg(ctx.orgId, (tx) => repos.items.create(tx, { title: "Jean Levi's 501", status: "listed", listedPriceCents: 2500, floorPriceCents: 2100, externalRef: "778899", connectionId } as never));
    const down = await planListingAction(ctx, { externalRef: "778899", action: "price_down", percent: 20 });
    // 25 € − 20 % = 20 €, sous le plancher de 21 € : le plancher est gardé.
    expect(down).toMatchObject({ state: "planned", targetPriceCents: 2100 });
    // Une minute plus tard : la baisse, planifiée en premier, part en premier (sinon même heure, ordre au hasard).
    advance(1);
    const up = await planListingAction(ctx, { externalRef: "778899", action: "price_up", percent: 5 });
    expect(up.targetPriceCents).toBe(2630);
    const next = await ext.nextAction(ctx, DEV);
    expect(next).toMatchObject({ action: "edit_price", editUrl: expect.stringContaining("778899"), priceCents: 2100 });
    expect(await jobOf(ctx, down.jobId)).not.toMatchObject({ status: "cancelled" });
  });

  it("publication sur Vinted par l'extension : référence relevée, article « en vente » ; republication : copie publiée puis ancienne supprimée", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const photo = { id: "11111111-1111-4111-8111-111111111111", url: "data:image/jpeg;base64,/9j/4AAQ", alt: "", position: 0 };
    const item = await services.db.withOrg(ctx.orgId, (tx) => repos.items.create(tx, { title: "Jean Levi's 501", status: "in_stock", listedPriceCents: 2500, brand: "Levi's", condition: "very_good", category: "women", photos: [photo], connectionId } as never));
    const bare = await services.db.withOrg(ctx.orgId, (tx) => repos.items.create(tx, { title: "Sans photo", status: "in_stock", listedPriceCents: 1000, connectionId } as never));
    const queued = await publishItems(ctx, { itemIds: [item.id, bare.id] });
    expect(queued).toMatchObject({ queued: 1, refused: [{ itemId: bare.id, reason: "Ajoutez au moins une photo." }] });
    const next = await ext.nextAction(ctx, DEV);
    expect(next).toMatchObject({ action: "publish", sellUrl: "https://www.vinted.fr/items/new", listing: { itemId: item.id, title: "Jean Levi's 501", priceCents: 2500, brand: "Levi's", condition: "Très bon état", category: "Femmes", photoUrls: [photo.url] } });
    if (next.action !== "publish") throw new Error("publication attendue");
    await ext.reportAction(ctx, { jobId: next.jobId, code: "ok", sideEffects: "unknown", publishedRef: "4455667" });
    expect(await services.db.withOrg(ctx.orgId, (tx) => repos.items.byId(tx, item.id))).toMatchObject({ externalRef: "4455667", externalUrl: "https://www.vinted.fr/items/4455667", status: "listed" });
    // Déjà publié : « Publier » refusé, « Republier » publie la copie puis supprime l'ancienne.
    expect((await publishItems(ctx, { itemIds: [item.id] })).refused[0]!.reason).toMatch(/Déjà publié/);
    const planned = await planListingAction(ctx, { externalRef: "4455667", action: "republish" });
    expect(planned).toMatchObject({ state: "planned" });
    advance(10);
    const again = await ext.nextAction(ctx, DEV);
    expect(again).toMatchObject({ action: "publish" });
    if (again.action !== "publish") throw new Error("republication attendue");
    await ext.reportAction(ctx, { jobId: again.jobId, code: "ok", sideEffects: "unknown", publishedRef: "4455999" });
    expect(await services.db.withOrg(ctx.orgId, (tx) => repos.items.byId(tx, item.id))).toMatchObject({ externalRef: "4455999" });
    advance(10);
    const del = await ext.nextAction(ctx, DEV);
    expect(del).toMatchObject({ action: "delete_listing", itemUrl: "https://www.vinted.fr/items/4455667" });
  });

  it("envoi : clic sans confirmation → échec, jamais renvoyé ; rien cliqué → remis en file ; dernier message du vendeur → rien envoyé", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await addReplyRule(ctx);
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const sync = await ext.nextAction(ctx, DEV);
    if (sync.action !== "sync_inbox") throw new Error("lecture attendue");
    await ext.reportAction(ctx, { jobId: sync.jobId, code: "ok", inbox: { listSource: "dom", conversations: [
      { ref: "8901", buyerHandle: "a_test", itemExternalRef: null, messages: [{ direction: "inbound", body: "Salut", at: "2026-11-27T08:50:00.000Z" }] },
      { ref: "8902", buyerHandle: "b_test", itemExternalRef: null, messages: [{ direction: "inbound", body: "Hello", at: "2026-11-27T08:51:00.000Z" }] },
    ] } }, { rng: rng0 });
    advance(4);
    const s1 = await ext.nextAction(ctx, DEV);
    if (s1.action !== "send") throw new Error("envoi attendu");
    await ext.reportAction(ctx, { jobId: s1.jobId, code: "timeout", sideEffects: "unknown" }, { rng: rng0 });
    expect(await jobOf(ctx, s1.jobId)).toMatchObject({ status: "failed" });
    advance(4);
    const s2 = await ext.nextAction(ctx, DEV);
    if (s2.action !== "send") throw new Error("envoi attendu");
    expect(s2.jobId).not.toBe(s1.jobId);
    // Navigateur déconnecté de Vinted, rien cliqué : la tâche est remise en file, l'extension attend 30 min.
    await ext.reportAction(ctx, { jobId: s2.jobId, code: "not_logged_in", sideEffects: "none" }, { rng: rng0 });
    expect(await jobOf(ctx, s2.jobId)).toMatchObject({ status: "queued" });
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "too_soon" });
    // Le vendeur répond lui-même entre-temps : la réponse remise en file n'est jamais envoyée.
    const convId = (await jobOf(ctx, s2.jobId)).payload.conversationId as string;
    await services.db.withOrg(ctx.orgId, (tx) => repos.messages.create(tx, { conversationId: convId, direction: "outbound", source: "user", status: "sent", body: "Je réponds moi-même.", sentAt: clock.toISOString() }));
    advance(31);
    const next = await ext.nextAction(ctx, DEV);
    expect(next.action).not.toBe("send");
    expect(await jobOf(ctx, s2.jobId)).toMatchObject({ status: "skipped", result: { reason: "already_answered" } });
    expect(await jobOf(ctx, s1.jobId)).toMatchObject({ status: "failed" });
  });
});

describe("automatisation complète : un seul navigateur, le bon compte Vinted (PostgreSQL)", () => {
  it("activée pour CE navigateur : un autre navigateur de l'organisation n'obtient rien et ne compte pas comme vu ; l'activation sans navigateur est refusée", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await expect(ext.setAuto(ctx, { connectionId, enabled: true })).rejects.toMatchObject({ code: "validation" });
    const state = await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    expect(state.connections.find((c) => c.connectionId === connectionId)).toMatchObject({ enabled: true, onThisDevice: true });
    expect((await ext.autoState(ctx, OTHER_DEV)).connections.find((c) => c.connectionId === connectionId)).toMatchObject({ enabled: true, onThisDevice: false });
    advance(31);
    // Autre navigateur (autre poste, autre compte Vinted connecté) : jamais de lecture, jamais d'envoi.
    expect(await ext.nextAction(ctx, OTHER_DEV)).toMatchObject({ action: "wait", reason: "other_device" });
    expect(await ext.nextAction(ctx)).toMatchObject({ action: "wait", reason: "other_device" });
    // … et il ne fait pas passer l'extension pour « vue » (routage des tâches vers le navigateur).
    expect(await services.db.withOrg(ctx.orgId, (tx) => automation.extensionAutoConnectionsTx(tx, clock))).not.toContain(connectionId);
    const next = await ext.nextAction(ctx, DEV);
    // Le nom de la connexion n'est pas un pseudo Vinted : rien d'attendu tant que l'extension n'a pas relevé le compte.
    expect(next).toMatchObject({ action: "sync_inbox", member: { memberId: null, handle: null } });
    // Premier passage : le compte connecté sur Vinted est relevé, puis exigé aux actions suivantes.
    if (next.action !== "sync_inbox") throw new Error("sync attendu");
    await ext.reportAction(ctx, { jobId: next.jobId, code: "ok", seenMember: { memberId: "777", handle: "ma_boutique" } });
    advance(31);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ member: { memberId: "777", handle: "ma_boutique" } });
  });

  it("compte Vinted attendu remis avec l'action ; « wrong_account » : rien enregistré, lecture écartée, AUCUNE pause, nouvel essai dans 30 min", async () => {
    if (!available) return;
    const { ctx, connectionId } = await setupOrg();
    await services.db.withOrg(ctx.orgId, (tx) => repos.connections.update(tx, connectionId, { config: { vintedMemberId: "4242", displayHandle: "vendeuse_lea", vintedHost: "www.vinted.fr" } }));
    await cloud.acceptConsent(ctx, { version: CLOUD_CONSENT_VERSION, accepted: true });
    await ext.setAuto(ctx, { connectionId, enabled: true, deviceId: DEV });
    const sync = await ext.nextAction(ctx, DEV);
    expect(sync).toMatchObject({ action: "sync_inbox", member: { memberId: "4242", handle: "vendeuse_lea" } });
    if (sync.action !== "sync_inbox") return;
    const r = await ext.reportAction(ctx, { jobId: sync.jobId, code: "wrong_account", sideEffects: "none" }, { rng: rng0 });
    expect(r).toMatchObject({ paused: false, inbox: null });
    expect(await jobOf(ctx, sync.jobId)).toMatchObject({ status: "skipped", error: "Mauvais compte Vinted connecté dans ce navigateur" });
    const auto = await services.db.withOrg(ctx.orgId, (tx) => repos.extensionAutos.byConnection(tx, connectionId));
    expect(auto).toMatchObject({ pausedReason: null, warningsCount: 0 });
    expect(sent).toHaveLength(0);
    const actions = await services.db.withOrg(ctx.orgId, (tx) => repos.cloudActions.listAll(tx, {}));
    expect(actions[0]).toMatchObject({ kind: "sync_inbox", status: "skipped", detail: { code: "wrong_account" } });
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "wait", reason: "too_soon" });
    advance(31);
    expect(await ext.nextAction(ctx, DEV)).toMatchObject({ action: "sync_inbox" });
  });
});
