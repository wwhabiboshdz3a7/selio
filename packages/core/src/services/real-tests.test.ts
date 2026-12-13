import { describe, expect, it } from "vitest";
import { realTestsLaunchInput, type RealTestStepStatus } from "@selio/contracts";
import {
  buildBattery, emptyScenarioState, launchFromStored, maskSecrets, runSteps, sanitizeMetrics, scenarioFromStored, scenarioToStored,
  type BatteryRun, type RealTestProbes, type RealTestStore, type ScenarioState,
} from "./real-tests";

/**
 * Tests réels de Selio Admin, partie sans base : déroulé des étapes avec des sondes factices (OK, échec, ignorée),
 * arrêt des étapes Vinted au premier signal, actions réelles refusées sans accord explicite ou hors équipe,
 * délai global, masquage des secrets. Le chemin complet (API, base, sondes réelles) est testé dans
 * apps/api/test/real-tests.test.ts.
 */

function memoryStore() {
  const rows = new Map<string, { status: RealTestStepStatus; message?: string | null; metrics?: unknown; hint?: string | null }>();
  const store: RealTestStore = {
    addSteps: async (_run, steps) => { for (const s of steps) rows.set(s.key, { status: "pending" }); },
    updateStep: async (_run, key, patch) => { rows.set(key, { ...(rows.get(key) ?? { status: "pending" }), ...patch }); },
  };
  return { store, rows };
}

function goodProbes(over: Partial<RealTestProbes> = {}, vintedOver: Partial<NonNullable<RealTestProbes["vinted"]>> = {}): RealTestProbes {
  const base: RealTestProbes = {
    apiHealth: async () => ({ ok: true, statusCode: 200, latencyMs: 12, version: "0.1.0" }),
    relayHealth: async () => ({ ok: true, statusCode: 200, latencyMs: 140 }),
    dbLatency: async () => 3,
    redisPing: async () => 1,
    workerPickupMs: 800,
    migrations: async () => ({ applied: "0040_tests_reels.sql", expected: "0040_tests_reels.sql", count: 41 }),
    disk: async () => ({ kind: "local", freeBytes: 200 * 1024 ** 3, totalBytes: 500 * 1024 ** 3 }),
    aiHealth: async () => ({ ok: true, status: "healthy", message: "ok", latencyMs: 5, model: "ministral-3:8b", provider: "ollama", details: { models: [{ role: "text", name: "ministral-3:8b", present: true }, { role: "vision", name: "qwen3-vl:8b", present: true }, { role: "embed", name: "qwen3-embedding:0.6b", present: true }] } }),
    aiText: async () => ({ ms: 900, model: "ministral-3:8b", tokensPerSecond: 42, loadMs: 50 }),
    aiVision: async () => ({ ms: 3200, model: "qwen3-vl:8b" }),
    aiEmbed: async () => ({ ms: 80, model: "qwen3-embedding:0.6b", dims: 1024 }),
    groq: null,
    studio: async () => ({ model: { vision: "qwen3-vl:8b", text: "ministral-3:8b" }, stages: [{ key: "sort", label: "tri", ms: 2000 }, { key: "write", label: "rédaction", ms: 4000 }], totalMs: 6500, brandRead: true, sizeRead: true, measurementsRead: 1, titleLength: 30, confidence: 0.8, warnings: 0 }),
    price: async () => ({ ms: 40, comparableCount: 12, method: "comparables", hasPrice: true, modelVersion: null, demo: false }),
    storage: async () => ({ kind: "local", putMs: 2, readMs: 1, deleteMs: 1, bytes: 8800, match: true }),
    email: null,
    payment: () => ({ configured: true, mode: "test", webhookSecret: true, liveAllowed: false, paymentMode: "stripe" }),
    vinted: {
      account: async () => ({ connectionId: "c1", orgId: "o1", label: "Compte test", usage: "sale", team: true, host: "www.vinted.fr" }),
      cloudSync: async () => ({ kind: "done", ms: 21000, detail: { listSource: "api", conversationsListed: 7, conversationsRead: 2, messagesIn: 3, messagesOut: 0 } }),
      catalog: async () => ({ kind: "ok", ms: 4000, items: 40, seen: 48, adapterVersion: "vinted-catalog-v2", warnings: 0 }),
      extension: async () => ({ lastSeenAt: new Date().toISOString(), linkedByExtensionAt: null, memberDetected: true, tokenLastUsedAt: null, activeTokens: 1, fullAuto: { enabled: true, deviceBound: true, lastSeenAt: null, pausedReason: null } }),
      sendTestMessage: async () => ({ kind: "done", ms: 9000, detail: {} }),
      republish: async () => ({ kind: "done", ms: 60000, detail: {} }),
      ...vintedOver,
    },
    automationDryRun: async () => ({ rules: 3, evaluated: 10, wouldCreate: 2, wouldSendNow: 1, awaitingApproval: 1, viaCloud: 1, viaExtension: 0, viaServer: 1, skippedReasons: 8, globalPaused: false }),
    scenario: null,
  };
  return { ...base, ...over };
}

const launch = (raw: Record<string, unknown> = {}) => realTestsLaunchInput.parse(raw);
const run = (over: Partial<BatteryRun> = {}): BatteryRun => ({ id: "r1", connectionId: "c1", options: launch(), scenario: null, ...over });

async function exec(r: BatteryRun, probes: RealTestProbes, opts: { heavy?: boolean; deadline?: number } = {}) {
  const { store, rows } = memoryStore();
  const steps = buildBattery(r, probes, { heavyActions: opts.heavy ?? true });
  await store.addSteps(r.id, steps.map((s, i) => ({ key: s.key, category: s.category, name: s.name, position: i })));
  const res = await runSteps(r.id, steps, store, { deadline: opts.deadline ?? Date.now() + 60_000 });
  return { res, rows, steps };
}

describe("tests réels : déroulé de la batterie", () => {
  it("tout configuré : chaque étape a un état terminé, les étapes facultatives non demandées sont ignorées avec la raison", async () => {
    const { res, rows } = await exec(run(), goodProbes());
    expect([...rows.values()].every((r) => ["ok", "warning", "fail", "skipped"].includes(r.status))).toBe(true);
    expect(rows.get("infra.api")?.status).toBe("ok");
    expect(rows.get("ia.text")?.status).toBe("ok");
    expect(rows.get("vinted.cloud_inbox")).toMatchObject({ status: "ok" });
    expect(rows.get("vinted.message")).toMatchObject({ status: "skipped", message: expect.stringContaining("Non demandé") });
    expect(rows.get("vinted.republish")).toMatchObject({ status: "skipped", message: expect.stringContaining("Non demandé") });
    expect(rows.get("scenario.generate")).toMatchObject({ status: "skipped", message: expect.stringContaining("non demandé") });
    expect(rows.get("ia.groq")).toMatchObject({ status: "skipped", message: expect.stringContaining("GROQ_API_KEY") });
    expect(rows.get("emails.test")).toMatchObject({ status: "skipped", message: expect.stringContaining("noop") });
    expect(res.summary.fail).toBe(0);
    expect(res.summary.total).toBe(rows.size);
    expect(rows.get("ia.text")?.metrics).toMatchObject({ p50Ms: 900, p95Ms: 900, tokensPerSecond: 42, model: "ministral-3:8b" });
  });

  it("prérequis absents : étapes ignorées avec la raison, jamais réussies par défaut", async () => {
    const { rows } = await exec(run({ connectionId: null }), goodProbes({ redisPing: null, aiVision: null, aiEmbed: null, storage: null, disk: async () => null, relayHealth: async () => null, vinted: null }));
    for (const k of ["infra.redis", "ia.vision", "ia.embed", "stockage.roundtrip", "infra.disk", "infra.relay", "vinted.cloud_inbox", "vinted.extension", "vinted.catalog"]) expect(rows.get(k)?.status, k).toBe("skipped");
    expect(rows.get("vinted.cloud_inbox")?.message).toContain("Aucun compte Vinted de test");
  });

  it("échecs : API en panne, migration manquante, sonde qui lève, délai d'étape dépassé", async () => {
    const { rows } = await exec(run(), goodProbes({
      apiHealth: async () => ({ ok: false, statusCode: 503, latencyMs: 30 }),
      migrations: async () => ({ applied: "0039_compte_meme_organisation.sql", expected: "0040_tests_reels.sql", count: 40 }),
      price: async () => { throw new Error("connexion refusée postgres://selio:secret@db:5432/selio"); },
      aiText: async () => { throw new Error("modèle absent"); },
    }));
    expect(rows.get("infra.api")).toMatchObject({ status: "fail" });
    expect(rows.get("infra.migrations")).toMatchObject({ status: "fail", hint: expect.stringContaining("migrate") });
    expect(rows.get("prix.estimate")?.status).toBe("fail");
    expect(rows.get("prix.estimate")?.message).not.toContain("secret");
    expect(rows.get("ia.text")?.status).toBe("fail");
  });

  it("un signal de Vinted arrête toutes les étapes Vinted suivantes (catalogue, message, republication, scénario)", async () => {
    const { res, rows } = await exec(
      run({ options: launch({ connectionId: "c1", sendMessage: { conversationRef: "123", authorized: true }, republish: { listingRef: "456", authorized: true } }) }),
      goodProbes({}, { cloudSync: async () => ({ kind: "signal", signal: "captcha", ms: 4000 }) }),
    );
    expect(rows.get("vinted.cloud_inbox")).toMatchObject({ status: "fail" });
    expect(res.vintedStop).toMatchObject({ signal: "captcha" });
    for (const k of ["vinted.catalog", "vinted.message", "vinted.republish"]) expect(rows.get(k)).toMatchObject({ status: "skipped", message: expect.stringContaining("signal de Vinted") });
    // Le rapport sur l'extension ne touche pas Vinted : il reste fait.
    expect(rows.get("vinted.extension")?.status).toBe("ok");
    // Les étapes hors Vinted continuent.
    expect(rows.get("automatisations.dry_run")?.status).toBe("ok");
  });

  it("compte en pause après un signal avant la batterie : étapes Vinted arrêtées aussi", async () => {
    const { rows } = await exec(run(), goodProbes({}, { cloudSync: async () => ({ kind: "paused_before", signal: "warning" }) }));
    expect(rows.get("vinted.cloud_inbox")?.status).toBe("warning");
    expect(rows.get("vinted.catalog")?.status).toBe("skipped");
  });

  it("actions réelles : refusées sans case cochée (schéma), sans autorisation gardée, et hors équipe", async () => {
    expect(realTestsLaunchInput.safeParse({ connectionId: "c1", sendMessage: { conversationRef: "123" } }).success).toBe(false);
    expect(realTestsLaunchInput.safeParse({ connectionId: "c1", sendMessage: { conversationRef: "123", authorized: false } }).success).toBe(false);
    expect(realTestsLaunchInput.safeParse({ connectionId: "c1", republish: { listingRef: "abc", authorized: true } }).success).toBe(false);
    expect(realTestsLaunchInput.safeParse({ connectionId: "c1", scenario: { photos: ["data:image/jpeg;base64,AAAA"], authorized: true } }).success).toBe(false);
    // Options gardées sans autorisation : aucune action réelle.
    expect(launchFromStored({ sendMessage: true, conversationRef: "123" }).sendMessage).toBeNull();
    expect(launchFromStored({ republish: true, listingRef: "9", republishAuthorized: true }).republish).toEqual({ listingRef: "9", authorized: true });
    let sent = 0;
    const { rows } = await exec(
      run({ options: launch({ connectionId: "c1", sendMessage: { conversationRef: "123", authorized: true }, republish: { listingRef: "456", authorized: true } }) }),
      goodProbes({}, { account: async () => ({ connectionId: "c1", orgId: "client", label: "Client", usage: "sale", team: false, host: "www.vinted.fr" }), sendTestMessage: async () => { sent++; return { kind: "done", ms: 1, detail: {} }; } }),
    );
    expect(sent).toBe(0);
    expect(rows.get("vinted.message")).toMatchObject({ status: "fail", message: expect.stringContaining("Refusé") });
    expect(rows.get("vinted.cloud_inbox")).toMatchObject({ status: "fail", message: expect.stringContaining("équipe") });
  });

  it("republication : ignorée si les actions lourdes sont fermées ; faite sinon", async () => {
    const opts = launch({ connectionId: "c1", republish: { listingRef: "456", authorized: true } });
    expect((await exec(run({ options: opts }), goodProbes(), { heavy: false })).rows.get("vinted.republish")).toMatchObject({ status: "skipped", message: expect.stringContaining("CLOUD_HEAVY_ACTIONS") });
    expect((await exec(run({ options: opts }), goodProbes(), { heavy: true })).rows.get("vinted.republish")?.status).toBe("ok");
  });

  it("délai global dépassé : les étapes restantes sont ignorées", async () => {
    const { res, rows } = await exec(run(), goodProbes(), { deadline: Date.now() - 1 });
    expect(res.timedOut).toBe(true);
    expect([...rows.values()].every((r) => r.status === "skipped")).toBe(true);
  });

  it("scénario complet : génération, publication (état mis à jour), puis étapes de la seconde phase marquées", async () => {
    const sc: ScenarioState = { ...emptyScenarioState(), itemId: "i1", orgId: "o1", startedAt: new Date().toISOString(), editDelayMinutes: 5 };
    const probes = goodProbes({
      scenario: {
        generate: async () => ({ model: { vision: "v", text: "t" }, stages: [{ key: "write", label: "rédaction", ms: 3000 }], totalMs: 9000, brandRead: true, sizeRead: false, measurementsRead: 0, titleLength: 25, confidence: 0.7, warnings: 0, priceCents: 2500, priceMs: 30, comparables: 4 }),
        publish: async () => ({ kind: "done", ms: 70_000, detail: {}, externalRef: "777" }),
        editPrice: async () => ({ kind: "done", ms: 20_000, detail: {}, fromCents: 2500, toCents: 2600 }),
        replies: async () => ({ conversations: 1, jobsCreated: 1, sent: 1, queued: 0, awaitingApproval: 0, skipped: 0, inboxReads: 2, conversationKnown: null }),
        catalog: async () => ({ kind: "ok", ms: 3000, items: 10, seen: 20, adapterVersion: "v2", warnings: 0, found: true }),
        cleanup: async () => ({ kind: "done", ms: 15_000, detail: {} }),
      },
    });
    const r = run({ scenario: sc });
    const steps = buildBattery(r, probes, { heavyActions: true });
    expect(steps.filter((s) => s.phase === 2).map((s) => s.key)).toEqual(["scenario.edit", "scenario.replies", "scenario.catalog", "scenario.cleanup"]);
    const { store, rows } = memoryStore();
    await runSteps(r.id, steps.filter((s) => s.phase !== 2), store, { deadline: Date.now() + 60_000 });
    expect(rows.get("scenario.publish")?.status).toBe("ok");
    expect(sc).toMatchObject({ generated: true, published: true, externalRef: "777" });
    const stored = scenarioFromStored(scenarioToStored(sc));
    expect(stored).toMatchObject({ published: true, externalRef: "777", editDelayMinutes: 5 });
    await runSteps(r.id, buildBattery({ ...r, scenario: stored }, probes, { heavyActions: true }).filter((s) => s.phase === 2), store, { deadline: Date.now() + 60_000 });
    expect(rows.get("scenario.edit")).toMatchObject({ status: "warning", message: expect.stringContaining("Description : non disponible") });
    expect(rows.get("scenario.catalog")?.status).toBe("ok");
    expect(rows.get("scenario.cleanup")?.status).toBe("ok");
  });

  it("scénario : annonce non publiée → étapes suivantes annulées ; aucun exécuteur → échec clair", async () => {
    const sc: ScenarioState = { ...emptyScenarioState(), itemId: "i1", orgId: "o1" };
    const probes = goodProbes({
      scenario: {
        generate: async () => ({ model: { vision: "v", text: "t" }, stages: [], totalMs: 1, brandRead: false, sizeRead: false, measurementsRead: 0, titleLength: 10, confidence: 0.5, warnings: 0, priceCents: 1000, priceMs: 1, comparables: 0 }),
        publish: async () => ({ kind: "failed", code: "no_executor", message: "publication impossible : l'automatisation complète de l'extension n'est pas activée", ms: null }),
        editPrice: async () => { throw new Error("ne doit pas être appelé"); },
        replies: async () => { throw new Error("ne doit pas être appelé"); },
        catalog: async () => { throw new Error("ne doit pas être appelé"); },
        cleanup: async () => ({ kind: "skipped", reason: "Aucune annonce publiée à supprimer : article de test archivé dans Selio." }),
      },
    });
    const { rows } = await exec(run({ scenario: sc }), probes);
    expect(rows.get("scenario.publish")).toMatchObject({ status: "fail", message: expect.stringContaining("extension") });
    for (const k of ["scenario.edit", "scenario.replies", "scenario.catalog"]) expect(rows.get(k)).toMatchObject({ status: "skipped", message: expect.stringContaining("non publiée") });
  });
});

describe("tests réels : rien de secret dans les résultats", () => {
  it("masque clés Stripe, secrets de webhook, jetons, adresses internes, paramètres signés et e-mails", () => {
    const t = maskSecrets("sk_live_abc123 whsec_xyz slx_ab12cd.SECRETPART Bearer eyJhbG redis://:pw@redis:6379 https://x/y?signature=abc&expires=12 ibrahim@selio.fr");
    for (const s of ["sk_live_abc123", "whsec_xyz", "SECRETPART", "eyJhbG", ":pw@", "signature=abc", "ibrahim@selio.fr"]) expect(t).not.toContain(s);
  });
  it("mesures : clés sûres, nombres arrondis, textes bornés et masqués", () => {
    const m = sanitizeMetrics({ ok: 1.23456, "bad key": 1, nan: Number.NaN, model: "qwen3-vl:8b", leak: "sk_test_123456", flag: true });
    expect(m).toEqual({ ok: 1.23, nan: null, model: "qwen3-vl:8b", leak: "[clé masquée]", flag: true });
  });
});
