import { REAL_TEST_MESSAGE_TEXT, type ItemCategory, type ItemCondition, type ListingGenerationOutput } from "@selio/contracts";
import { repos, type Tx } from "@selio/db";
import { isWithinSchedule } from "@selio/domain";
import { providerCanSeeImages } from "@selio/ai";
import { sendEmail, type OrgContext, type Services } from "../context";
import * as cloud from "./cloud";
import { queuePublishTx } from "./extension-listing";
import { runRuleTx } from "./automation";
import { estimate } from "./pricing";
import { checkStudioPhoto, studioVisionOf } from "./studio";
import { pauseTrackForSignal, trackReadBlocker } from "./track";
import { REAL_TEST_PHOTOS } from "./real-tests-assets";
import {
  VINTED_SIGNALS, cloudCodeLabel, errorText, maskSecrets, type CatalogProbeResult, type CloudProbeResult, type DryRunMeasure, type ExtensionReport, type HttpCheck, type PaymentSummary,
  type RealTestProbes, type ScenarioProbes, type ScenarioReplies, type ScenarioState, type StudioMeasure, type VintedAccountInfo, type VintedSignal,
} from "./real-tests";
import type { CloudExecutor } from "./cloud";
import type { RealTestRunView } from "@selio/contracts";

/**
 * Sondes réelles des tests de Selio Admin : base, IA, Studio, prix, e-mail, Vinted (Cloud, extension, catalogue),
 * automatisations (essai à blanc annulé). Ce qui n'existe que dans le worker (HTTP, Redis, disque, stockage,
 * navigateur, réglages du paiement) arrive par `RealTestWorkerDeps`.
 */

/** Lecture brute d'une page du catalogue par le lecteur du worker (RadarReader de @selio/cloud, page publique). */
export interface CatalogRead {
  outcome: "ok" | "blocked" | "page_changed" | "timeout" | "error" | "unavailable" | "not_logged_in";
  seen: number;
  items: number;
  /** Références des annonces lues (jamais enregistrées : servent à retrouver l'annonce du scénario). */
  refs: string[];
  adapterVersion: string;
  missing: string[];
  warnings: number;
  signal: VintedSignal | null;
  durationMs: number;
  launched: boolean;
  message: string;
}

export interface RealTestWorkerDeps {
  fetch?: typeof fetch;
  /** Adresse de l'API vue du worker (PUBLIC_API_URL). */
  apiUrl: string;
  /** Adresse publique du site (PUBLIC_WEB_URL) : relais Netlify → PC. */
  publicWebUrl: string | null;
  redisPing: (() => Promise<number>) | null;
  latestMigration: string;
  disk: () => Promise<{ kind: "local"; freeBytes: number; totalBytes: number } | { kind: "s3" } | null>;
  storage: { kind: "local" | "s3"; put(key: string, data: Uint8Array, contentType: string): Promise<void>; read(key: string): Promise<Uint8Array>; delete(key: string): Promise<void> } | null;
  payment: PaymentSummary;
  groq: { apiKey: string; model: string; baseUrl: string } | null;
  /** Exécuteur de Selio Cloud (null : Cloud désactivé sur ce worker). */
  executor: CloudExecutor | null;
  /** Lecteur du catalogue (null : lecture en direct fermée, avec la raison). */
  catalog: { read(url: string, signal: AbortSignal): Promise<CatalogRead> } | { closed: string };
  /** Adresse de la page catalogue pour une recherche (domaine de la liste fermée). */
  searchUrl: (searchText: string) => string;
  heavyActions: boolean;
  /** Attentes des étapes Vinted (ms) : file du Cloud ou de l'extension. */
  waits?: { cloudMs?: number; extensionMs?: number; pollMs?: number };
}

const systemCtx = (services: Services, orgId: string, userId = "system"): OrgContext => ({ services, orgId, userId, role: "owner", isOperator: true, ip: null });

async function timed<T>(fn: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const t0 = Date.now();
  const value = await fn();
  return { value, ms: Date.now() - t0 };
}

async function httpCheck(f: typeof fetch, url: string, timeoutMs = 15_000): Promise<HttpCheck> {
  const t0 = Date.now();
  try {
    const res = await f(url, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    const b = body && typeof body === "object" ? (body as { ok?: unknown; version?: unknown }) : null;
    return { ok: res.status >= 200 && res.status < 300 && b?.ok !== false, statusCode: res.status, latencyMs: Date.now() - t0, version: typeof b?.version === "string" ? b.version.slice(0, 20) : null };
  } catch (err) {
    return { ok: false, statusCode: null, latencyMs: Date.now() - t0, error: err instanceof Error && err.name === "TimeoutError" ? "délai dépassé" : errorText(err) };
  }
}

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  const t = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
});

/**
 * Attend le résultat d'une tâche (Cloud ou extension) : ligne du journal (`cloud_actions`) liée à la tâche, sinon
 * état de la tâche. `kick` relance un passage du Cloud tout de suite (le passage habituel continue chaque minute).
 */
async function waitForJob(services: Services, orgId: string, jobId: string, waitMs: number, pollMs: number, signal: AbortSignal, kick?: () => Promise<void>): Promise<CloudProbeResult & { jobStatus?: string }> {
  const t0 = Date.now();
  if (kick) await kick().catch(() => undefined);
  for (;;) {
    const s = await services.db.withOrg(orgId, async (tx) => ({ job: await repos.jobs.byId(tx, jobId).catch(() => null), action: await repos.cloudActions.byJob(tx, jobId) }));
    const a = s.action;
    const d = (a?.detail ?? {}) as Record<string, unknown>;
    const ms = typeof d.durationMs === "number" ? d.durationMs : null;
    if (a?.status === "done") return { kind: "done", ms, detail: d };
    if (a?.status === "paused") {
      const code = String(d.code ?? "");
      if ((VINTED_SIGNALS as readonly string[]).includes(code)) return { kind: "signal", signal: code as VintedSignal, ms };
      return { kind: "failed", code, message: cloudCodeLabel(code), ms };
    }
    if (a?.status === "failed") return { kind: "failed", code: String(d.code ?? d.reason ?? "error"), message: cloudCodeLabel(String(d.code ?? d.reason ?? "error")), ms };
    if (a?.status === "skipped") return { kind: "dropped", reason: cloudCodeLabel(String(d.reason ?? "skipped")) };
    if (s.job && (s.job.status === "skipped" || s.job.status === "cancelled")) return { kind: "dropped", reason: cloudCodeLabel(String((s.job.result as Record<string, unknown> | null)?.reason ?? s.job.error ?? s.job.status)).slice(0, 160) };
    if (s.job && s.job.status === "failed") return { kind: "failed", code: "error", message: maskSecrets(s.job.error ?? "échec", 160), ms };
    if (s.job && s.job.status === "succeeded" && !a) return { kind: "done", ms: null, detail: {} };
    const waited = Date.now() - t0;
    if (waited >= waitMs || signal.aborted) return { kind: "waiting", reason: "la tâche attend son tour (rythme humain, heures actives ou navigateur fermé)", waitedMs: waited };
    await sleep(Math.min(pollMs, waitMs - waited), signal);
    if (kick && waited > 60_000 && waited % (2 * 60_000) < pollMs) await kick().catch(() => undefined);
  }
}

const PENDING_SYNC = "select id from jobs where org_id = $1 and runs_in = 'cloud' and status in ('queued', 'running') and payload->>'cloudKind' = 'sync_inbox' and payload->>'cloudAccountId' = $2 order by created_at desc limit 1";

/** Conditions du Cloud avant une action sur un compte (sans rien ouvrir) : raison d'ignorer, ou le compte. */
async function cloudPrecheck(services: Services, orgId: string, connectionId: string, executor: CloudExecutor | null): Promise<CloudProbeResult | { accountId: string }> {
  if (!executor) return { kind: "skipped", reason: "Selio Cloud n'est pas lancé sur ce worker (CLOUD_ENABLED=false ou Chromium absent).", hint: "Voir docs/CLOUD.md §7 (journal du worker « Cloud activé »)." };
  const now = services.now();
  const d = await services.db.withOrg(orgId, async (tx) => ({
    account: await repos.cloudAccounts.byConnection(tx, connectionId),
    org: await repos.orgs.byId(tx, orgId),
    consent: await cloud.hasValidConsent(tx),
    paused: (await repos.automationState.get(tx)).globalPaused,
  }));
  const a = d.account;
  if (!a || a.status === "stopped") return { kind: "skipped", reason: "Aucun compte Selio Cloud actif pour ce compte Vinted.", hint: "Selio Cloud › Comptes : activer le compte, puis « Se connecter »." };
  if (a.status === "paused") {
    if (a.pausedReason && (VINTED_SIGNALS as readonly string[]).includes(a.pausedReason)) return { kind: "paused_before", signal: a.pausedReason as VintedSignal };
    return { kind: "skipped", reason: `Compte Selio Cloud en pause (${a.pausedReason ?? "pause"}) : rien n'est lu.`, hint: "Reprenez le compte dans Selio Cloud › Comptes." };
  }
  if (!a.hasSession || a.status === "needs_login") return { kind: "skipped", reason: "Aucune session Vinted enregistrée pour ce compte : connexion à faire.", hint: "Selio Cloud › Comptes › « Se connecter » (fenêtre sécurisée)." };
  if (!d.consent) return { kind: "skipped", reason: "Accord Selio Cloud manquant ou périmé sur l'organisation de test.", hint: "Selio Cloud › Accord." };
  if (d.paused) return { kind: "skipped", reason: "Arrêt global des automatisations activé sur l'organisation de test." };
  if (await cloud.machinePausedUntil(services, now)) return { kind: "skipped", reason: "Selio Cloud est suspendu sur la machine après un signal de Vinted (coupe-circuit de 60 min)." };
  const hours = cloud.cloudActiveHours(d.org.settings.timezone, services.config?.cloudActiveHours);
  if (!isWithinSchedule(hours, now)) return { kind: "skipped", reason: `Hors des heures actives du Cloud (${hours.startHour} h – ${hours.endHour} h) : rien n'est fait sur Vinted.`, hint: "Relancez la batterie pendant les heures actives." };
  return { accountId: a.id };
}

/** Automatisation complète de l'extension utilisable pour une publication (activée, liée, vue récemment, pas en pause). */
async function extensionReady(services: Services, orgId: string, connectionId: string): Promise<string | null> {
  const auto = await services.db.withOrg(orgId, (tx) => repos.extensionAutos.byConnection(tx, connectionId));
  if (!auto?.enabled) return "l'automatisation complète de l'extension n'est pas activée sur ce compte (Options de l'extension). Selio Cloud ne publie pas d'annonce : aucun autre exécuteur.";
  if (!auto.deviceId) return "l'automatisation complète n'est liée à aucun navigateur : réactivez-la dans les Options de l'extension.";
  if (auto.pausedReason) return `l'automatisation de l'extension est en pause (${auto.pausedReason}).`;
  if (!auto.lastSeenAt || services.now().getTime() - new Date(auto.lastSeenAt).getTime() > 30 * 60_000) return "l'extension n'a pas été vue depuis 30 min : ouvrez Chrome sur Vinted avec le compte de test.";
  return null;
}

/** Studio sur des photos : contrôle, tri, étiquette, mètre ruban, rédaction (mêmes appels que la préparation). */
async function studioPipeline(services: Services, orgId: string, photos: { id: string; data: Uint8Array; contentType: string; role?: string }[], signal: AbortSignal): Promise<(StudioMeasure & { draft: ListingGenerationOutput }) | { skipped: string; hint?: string }> {
  const vision = studioVisionOf(services);
  if (!vision || !vision.canSeeImages) return { skipped: "Aucun modèle de vision configuré (OLLAMA_VISION_MODEL) : Studio ne lit pas les photos.", hint: "deploy/ai-models.env : OLLAMA_VISION_MODEL=qwen3-vl:8b, puis ollama pull qwen3-vl:8b." };
  const stages: StudioMeasure["stages"] = [];
  const t0 = Date.now();
  const check = await timed(async () => Promise.all(photos.map((p) => checkStudioPhoto(services, p.id, p.data, p.contentType))));
  stages.push({ key: "check", label: "contrôle", ms: check.ms });
  const images = check.value.map((c) => c.base64);
  const sort = await timed(() => vision.sortPhotos(orgId, { images: images.slice(0, 6) }, { signal }));
  stages.push({ key: "sort", label: "tri", ms: sort.ms });
  const roles = photos.map((p) => p.role);
  const labelIdx = roles.indexOf("label") >= 0 ? roles.indexOf("label") : Math.min(1, images.length - 1);
  const tapeIdx = roles.indexOf("tape") >= 0 ? roles.indexOf("tape") : images.length - 1;
  const [label, tape] = await Promise.all([
    timed(() => vision.readLabel(orgId, { images: [images[labelIdx]!] }, { signal })),
    timed(() => vision.readMeasurements(orgId, { images: [images[tapeIdx]!], garmentKind: "bottom" }, { signal })),
  ]);
  stages.push({ key: "label", label: "étiquette", ms: label.ms }, { key: "tape", label: "mètre ruban", ms: tape.ms });
  const gen = await timed(() => services.ai.generateListing(orgId, { images: images.slice(0, 6), fileNames: photos.map((p) => `${p.id}.jpg`), hints: {} }, { signal, allowFallback: false }));
  stages.push({ key: "write", label: "rédaction", ms: gen.ms });
  const l = (label.value.data ?? {}) as { brand?: unknown; size?: unknown };
  const t = (tape.value.data ?? {}) as { measurements?: unknown };
  const provider = services.ai.provider as { visionModel?: string | null; model: string };
  return {
    model: { vision: provider.visionModel ?? null, text: gen.value.model },
    stages,
    totalMs: Date.now() - t0,
    brandRead: typeof l.brand === "string" && l.brand.length > 0,
    sizeRead: typeof l.size === "string" && l.size.length > 0,
    measurementsRead: Array.isArray(t.measurements) ? t.measurements.length : 0,
    titleLength: gen.value.data.title.length,
    confidence: gen.value.data.confidence,
    warnings: gen.value.warnings.length,
    draft: gen.value.data,
  };
}

function dataUrlBytes(url: string): { data: Uint8Array; contentType: string } {
  const comma = url.indexOf(",");
  return { data: new Uint8Array(Buffer.from(url.slice(comma + 1), "base64")), contentType: url.slice(5, url.indexOf(";")) || "image/jpeg" };
}

/** Essai à blanc des règles : chaque règle active évaluée dans une transaction ANNULÉE (rien n'est enregistré ni envoyé). */
class DryRunRollback extends Error {
  constructor(readonly measure: DryRunMeasure) {
    super("essai à blanc");
  }
}

export async function automationDryRun(services: Services, orgId: string): Promise<DryRunMeasure> {
  // Services sans aucun canal sortant : ni e-mail, ni notification, ni Cloud, ni Etsy.
  const dry: Services = { ...services, email: undefined, push: undefined, cloud: undefined, channels: { etsy: null } };
  const ctx = systemCtx(dry, orgId);
  const startedAt = new Date(services.now().getTime() - 1000).toISOString();
  try {
    await services.db.withOrg(orgId, async (tx) => {
      const rules = (await repos.rules.list(tx)).filter((r) => r.enabled);
      const globalPaused = (await repos.automationState.get(tx)).globalPaused;
      let evaluated = 0;
      let skippedReasons = 0;
      if (!globalPaused) {
        for (const rule of rules) {
          const r = await runRuleTx(ctx, tx, rule);
          evaluated += r.evaluated;
          skippedReasons += r.skipped.reduce((n, x) => n + x.count, 0);
        }
      }
      const jobs = await tx.query<{ status: string; runsIn: string }>("select status, runs_in from jobs where org_id = $1 and created_at >= $2 and rule_id is not null", [orgId, startedAt]);
      throw new DryRunRollback({
        rules: rules.length, evaluated, wouldCreate: jobs.length,
        wouldSendNow: jobs.filter((j) => j.status === "queued" || j.status === "succeeded").length,
        awaitingApproval: jobs.filter((j) => j.status === "awaiting_approval").length,
        viaCloud: jobs.filter((j) => j.runsIn === "cloud").length,
        viaExtension: jobs.filter((j) => j.runsIn === "browser").length,
        viaServer: jobs.filter((j) => j.runsIn === "server").length,
        skippedReasons, globalPaused,
      });
    });
  } catch (err) {
    if (err instanceof DryRunRollback) return err.measure;
    throw err;
  }
  throw new Error("essai à blanc : aucun résultat");
}

async function connectionInfo(services: Services, run: RealTestRunView): Promise<VintedAccountInfo> {
  const teams = [...new Set([...(run.orgId ? [run.orgId] : []), ...(run.options.clientOrgId ? [run.options.clientOrgId] : []), ...(services.config?.realTestsOrgIds ?? [])])];
  for (const orgId of teams) {
    const c = await services.db.withOrg(orgId, (tx) => repos.connections.byId(tx, run.connectionId!).catch(() => null));
    if (c && c.provider === "vinted") {
      const host = typeof c.config.vintedHost === "string" ? c.config.vintedHost : "www.vinted.fr";
      return { connectionId: c.id, orgId, label: c.label, usage: c.usage, team: true, host };
    }
  }
  return { connectionId: run.connectionId!, orgId: "", label: "", usage: "sale", team: false, host: "www.vinted.fr" };
}

function catalogResult(r: CatalogRead): CatalogProbeResult {
  if (r.outcome === "ok") return { kind: "ok", ms: r.durationMs, items: r.items, seen: r.seen, adapterVersion: r.adapterVersion, warnings: r.warnings };
  if (r.outcome === "page_changed") return { kind: "page_changed", ms: r.durationMs, adapterVersion: r.adapterVersion, missing: r.missing.slice(0, 10).map((m) => maskSecrets(m, 40)), warnings: r.warnings };
  return { kind: "failed", code: r.outcome, ms: r.durationMs, adapterVersion: r.adapterVersion, message: r.outcome === "unavailable" ? "aucun navigateur libre (rien n'a touché Vinted)." : maskSecrets(r.message || r.outcome, 160) };
}

/**
 * Sondes réelles d'une batterie. `operatorEmail` : destinataire de l'e-mail de test (l'opérateur qui a lancé).
 */
export function serviceProbes(services: Services, run: RealTestRunView, deps: RealTestWorkerDeps, extra: { operatorEmail: string | null; scenario: ScenarioState | null }): RealTestProbes {
  const f = deps.fetch ?? fetch;
  const provider = services.ai.provider;
  const waits = { cloudMs: deps.waits?.cloudMs ?? 8 * 60_000, extensionMs: deps.waits?.extensionMs ?? 10 * 60_000, pollMs: deps.waits?.pollMs ?? 5_000 };
  const operatorOrg = run.orgId ?? "";
  let accountPromise: Promise<VintedAccountInfo> | null = null;
  const account = () => (accountPromise ??= connectionInfo(services, run));
  const kickCloud = (orgId: string) => async () => {
    if (deps.executor) await cloud.runDueCloudJobs(services, orgId, deps.executor);
  };

  const readCatalog = async (searchText: string, signal: AbortSignal): Promise<CatalogProbeResult & { refs?: string[] }> => {
    if ("closed" in deps.catalog) return { kind: "skipped", reason: deps.catalog.closed };
    const blocker = await trackReadBlocker(services);
    if (blocker) return { kind: "skipped", reason: blocker };
    let url: string;
    try {
      url = deps.searchUrl(searchText);
    } catch {
      return { kind: "skipped", reason: "Recherche de test refusée (domaine Vinted hors liste)." };
    }
    const r = await deps.catalog.read(url, signal);
    if (r.outcome === "blocked" && r.signal) {
      const p = await pauseTrackForSignal(services, r.signal);
      return { kind: "signal", signal: r.signal, ms: r.durationMs, adapterVersion: r.adapterVersion, pausedUntil: p.pausedUntil, circuitUntil: p.circuitUntil };
    }
    return { ...catalogResult(r), refs: r.refs };
  };

  const vintedProbes: RealTestProbes["vinted"] = run.connectionId ? {
    account,
    async cloudSync(signal) {
      const a = await account();
      const pre = await cloudPrecheck(services, a.orgId, a.connectionId, deps.executor);
      if (!("accountId" in pre)) return pre;
      const jobId = await services.db.withOrg(a.orgId, async (tx: Tx) => {
        const pending = await tx.maybeOne<{ id: string }>(PENDING_SYNC, [a.orgId, pre.accountId]);
        if (pending) return pending.id;
        const nowIso = services.now().toISOString();
        const job = await repos.jobs.create(tx, {
          kind: "connector.sync", status: "queued", dedupeKey: `realtest.sync_inbox:${run.id}`, ruleId: null, runsIn: "cloud", maxAttempts: 1,
          payload: { cloudAccountId: pre.accountId, cloudKind: "sync_inbox", connectionId: a.connectionId, realTest: true }, scheduledFor: nowIso, createdAt: nowIso,
        });
        return job.id;
      });
      return waitForJob(services, a.orgId, jobId, waits.cloudMs, waits.pollMs, signal, kickCloud(a.orgId));
    },
    catalog: readCatalog,
    async extension(): Promise<ExtensionReport> {
      const a = await account();
      return services.db.withOrg(a.orgId, async (tx) => {
        const c = await repos.connections.byId(tx, a.connectionId);
        const cfg = c.config as Record<string, unknown>;
        const auto = await repos.extensionAutos.byConnection(tx, a.connectionId);
        const tokens = (await repos.tokens.list(tx)).filter((t) => !t.revokedAt && !t.scopes.includes("mcp") && new Date(t.expiresAt).getTime() > services.now().getTime());
        const lastUsed = tokens.map((t) => t.lastUsedAt).filter((x): x is string => !!x).sort().pop() ?? null;
        return {
          lastSeenAt: typeof cfg.extensionLastSeenAt === "string" ? cfg.extensionLastSeenAt : null,
          linkedByExtensionAt: typeof cfg.linkedByExtensionAt === "string" ? cfg.linkedByExtensionAt : null,
          memberDetected: typeof cfg.vintedMemberId === "string" && cfg.vintedMemberId.length > 0,
          tokenLastUsedAt: lastUsed,
          activeTokens: tokens.length,
          fullAuto: auto ? { enabled: auto.enabled, deviceBound: auto.enabled && !!auto.deviceId, lastSeenAt: auto.lastSeenAt, pausedReason: auto.pausedReason } : null,
        };
      });
    },
    async sendTestMessage(ref, signal) {
      const a = await account();
      if (!a.team) return { kind: "skipped", reason: "Compte hors équipe : refusé." };
      const pre = await cloudPrecheck(services, a.orgId, a.connectionId, deps.executor);
      if (!("accountId" in pre)) return pre;
      const conv = await services.db.withOrg(a.orgId, (tx) => tx.maybeOne<{ id: string; customerId: string }>("select id, customer_id from conversations where org_id = $1 and connection_id = $2 and external_ref = $3 limit 1", [a.orgId, a.connectionId, ref]));
      if (!conv) return { kind: "skipped", reason: "Conversation inconnue de Selio sur ce compte : la messagerie ne l'a pas encore lue.", hint: "Attendez une lecture de la messagerie (ou ouvrez la conversation avec l'extension), puis relancez." };
      const jobId = await services.db.withOrg(a.orgId, async (tx) => {
        const nowIso = services.now().toISOString();
        return (await repos.jobs.create(tx, {
          kind: "automation.send_message", status: "queued", dedupeKey: `realtest.message:${run.id}`, ruleId: null, runsIn: "cloud", maxAttempts: 1,
          payload: { conversationId: conv.id, customerId: conv.customerId, cloudAccountId: pre.accountId, cloudKind: "reply", connectionId: a.connectionId, body: REAL_TEST_MESSAGE_TEXT, ruleName: "Tests réels (message de test)", realTest: true },
          scheduledFor: nowIso, createdAt: nowIso,
        })).id;
      });
      return waitForJob(services, a.orgId, jobId, waits.extensionMs, waits.pollMs, signal, kickCloud(a.orgId));
    },
    async republish(ref, signal) {
      const a = await account();
      if (!a.team) return { kind: "skipped", reason: "Compte hors équipe : refusé." };
      if (!deps.heavyActions) return { kind: "skipped", reason: "Actions lourdes fermées (CLOUD_HEAVY_ACTIONS=false)." };
      const why = await extensionReady(services, a.orgId, a.connectionId);
      if (why) return { kind: "skipped", reason: `Republication impossible : ${why}` };
      const item = await services.db.withOrg(a.orgId, (tx) => tx.maybeOne<{ id: string }>("select id from inventory_items where org_id = $1 and connection_id = $2 and external_ref = $3 and status not in ('sold', 'archived') limit 1", [a.orgId, a.connectionId, ref]));
      if (!item) return { kind: "skipped", reason: "Annonce inconnue de Selio sur ce compte (ou vendue) : rien n'est republié.", hint: "Enregistrez l'annonce dans Selio (sauvegarde du dressing par l'extension), puis relancez." };
      const job = await services.db.withOrg(a.orgId, (tx) => queuePublishTx(tx, item.id, a.connectionId, services.now().toISOString(), ref));
      return waitForJob(services, a.orgId, job.id, waits.extensionMs, waits.pollMs, signal);
    },
  } : null;

  const sc = extra.scenario;
  const scenarioProbes: ScenarioProbes | null = sc && sc.itemId && sc.orgId && run.connectionId ? {
    async generate(signal) {
      const item = await services.db.withOrg(sc.orgId!, (tx) => repos.items.byId(tx, sc.itemId!).catch(() => null));
      if (!item) return { skipped: "Article de test introuvable (supprimé entre-temps)." };
      const photos = item.photos.filter((p) => p.url.startsWith("data:image/")).slice(0, 8).map((p) => ({ id: p.id.replace(/[^A-Za-z0-9_-]/g, "") || "photo", ...dataUrlBytes(p.url) }));
      if (photos.length === 0) return { skipped: "Aucune photo lisible sur l'article de test." };
      const r = await studioPipeline(services, sc.orgId!, photos, signal);
      if ("skipped" in r) return r;
      const category: ItemCategory = r.draft.category;
      const condition: ItemCondition = r.draft.condition;
      const price = await timed(() => estimate(systemCtx(services, sc.orgId!), { title: r.draft.title, brand: r.draft.brand, category, size: r.draft.size, condition, photoCount: photos.length }));
      const priceCents = Math.max(500, Math.round((price.value.p50 ?? 1500) / 100) * 100);
      await services.db.withOrg(sc.orgId!, (tx) => repos.items.update(tx, sc.itemId!, {
        title: `Test Selio – ${r.draft.title}`.slice(0, 100), description: r.draft.description, brand: r.draft.brand, size: r.draft.size, category, condition,
        listedPriceCents: priceCents, attributes: { ...(item.attributes ?? {}), colors: r.draft.colors },
      }));
      const { draft: _draft, ...measure } = r;
      return { ...measure, priceCents, priceMs: price.ms, comparables: price.value.comparableCount };
    },
    async publish(signal) {
      const a = await account();
      if (!a.team) return { kind: "skipped", reason: "Compte hors équipe : refusé." };
      if (!deps.heavyActions) return { kind: "failed", code: "heavy_disabled", message: "publication impossible : actions lourdes fermées (CLOUD_HEAVY_ACTIONS=false).", ms: null };
      const why = await extensionReady(services, a.orgId, a.connectionId);
      if (why) return { kind: "failed", code: "no_executor", message: `publication impossible : ${why}`, ms: null };
      const job = await services.db.withOrg(a.orgId, (tx) => queuePublishTx(tx, sc.itemId!, a.connectionId, services.now().toISOString()));
      const r = await waitForJob(services, a.orgId, job.id, waits.extensionMs, waits.pollMs, signal);
      if (r.kind !== "done") return r;
      const item = await services.db.withOrg(a.orgId, (tx) => repos.items.byId(tx, sc.itemId!));
      return { ...r, externalRef: item.externalRef && /^\d{1,20}$/.test(item.externalRef) ? item.externalRef : null };
    },
    async editPrice(signal) {
      const a = await account();
      if (!a.team) return { kind: "skipped", reason: "Compte hors équipe : refusé." };
      if (!sc.externalRef) return { kind: "failed", code: "no_ref", message: "numéro de l'annonce publiée inconnu : modification impossible.", ms: null };
      const why = await extensionReady(services, a.orgId, a.connectionId);
      if (why) return { kind: "failed", code: "no_executor", message: `modification impossible : ${why}`, ms: null };
      const item = await services.db.withOrg(a.orgId, (tx) => repos.items.byId(tx, sc.itemId!));
      const fromCents = item.listedPriceCents ?? 1500;
      const toCents = fromCents + 100;
      const nowIso = services.now().toISOString();
      // Modification de prix de TEST (D96) : faite même si VINTED_PRICE_CHANGES_OPEN était refermé (marque `realTestEdit`).
      const job = await services.db.withOrg(a.orgId, (tx) => repos.jobs.create(tx, {
        kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1, dedupeKey: `realtest.edit_price:${run.id}`,
        payload: { extAuto: true, connectionId: a.connectionId, cloudKind: "edit_price", heavy: true, itemId: sc.itemId, externalRef: sc.externalRef, targetPriceCents: toCents, realTestEdit: true, ruleName: "Tests réels (modification de test)" },
        result: { awaitingBrowser: true, note: "Modification de test faite par l'extension." }, scheduledFor: nowIso, createdAt: nowIso,
      }));
      const r = await waitForJob(services, a.orgId, job.id, waits.extensionMs, waits.pollMs, signal);
      if (r.kind === "done") await services.db.withOrg(a.orgId, (tx) => repos.items.update(tx, sc.itemId!, { listedPriceCents: toCents }));
      return { ...r, fromCents, toCents };
    },
    async replies(): Promise<ScenarioReplies> {
      const a = await account();
      return services.db.withOrg(a.orgId, async (tx) => {
        const since = sc.startedAt ?? run.createdAt;
        const conv = sc.replyConversationRef ? await tx.maybeOne<{ id: string }>("select id from conversations where org_id = $1 and connection_id = $2 and external_ref = $3", [a.orgId, a.connectionId, sc.replyConversationRef]) : null;
        const convFilter = conv ? "and j.payload->>'conversationId' = $3" : "and c.connection_id = $3";
        const jobs = await tx.query<{ status: string; runsIn: string }>(`select j.status, j.runs_in from jobs j join conversations c on c.id = j.payload->>'conversationId' and c.org_id = j.org_id where j.org_id = $1 and j.created_at >= $2 and j.rule_id is not null and j.kind = 'automation.send_message' ${convFilter}`, [a.orgId, since, conv ? conv.id : a.connectionId]);
        const reads = await tx.count("select count(*) from cloud_actions a left join cloud_accounts ca on ca.id = a.account_id where a.org_id = $1 and a.kind = 'sync_inbox' and a.status = 'done' and a.created_at >= $2 and coalesce(a.connection_id, ca.connection_id) = $3", [a.orgId, since, a.connectionId]);
        const conversations = await tx.count("select count(*) from conversations where org_id = $1 and connection_id = $2 and last_message_at >= $3", [a.orgId, a.connectionId, since]);
        return {
          conversations, jobsCreated: jobs.length,
          sent: jobs.filter((j) => j.status === "succeeded").length,
          queued: jobs.filter((j) => j.status === "queued" || j.status === "running").length,
          awaitingApproval: jobs.filter((j) => j.status === "awaiting_approval").length,
          skipped: jobs.filter((j) => j.status === "skipped" || j.status === "cancelled" || j.status === "failed").length,
          inboxReads: reads,
          conversationKnown: sc.replyConversationRef ? conv !== null : null,
        };
      });
    },
    async catalog(signal) {
      const item = await services.db.withOrg(sc.orgId!, (tx) => repos.items.byId(tx, sc.itemId!).catch(() => null));
      const words = (item?.brand ? [item.brand] : []).concat((item?.title ?? "").replace(/^Test Selio – /, "").split(/\s+/).slice(0, 3)).join(" ").slice(0, 60).trim() || "jean";
      const r = await readCatalog(words, signal);
      if (r.kind !== "ok") return r;
      return { ...r, found: sc.externalRef ? (r.refs ?? []).includes(sc.externalRef) : null, refs: undefined };
    },
    async cleanup(signal) {
      const a = await account();
      if (!a.team) return { kind: "skipped", reason: "Compte hors équipe : refusé." };
      const archive = () => services.db.withOrg(a.orgId, (tx) => repos.items.update(tx, sc.itemId!, { status: "archived", archivedAt: services.now().toISOString() }).catch(() => null));
      if (!sc.published || !sc.externalRef) {
        await archive();
        return { kind: "skipped", reason: "Aucune annonce publiée à supprimer : article de test archivé dans Selio." };
      }
      const why = await extensionReady(services, a.orgId, a.connectionId);
      if (why) return { kind: "failed", code: "no_executor", message: `suppression impossible : ${why} Supprimez l'annonce de test à la main.`, ms: null };
      const nowIso = services.now().toISOString();
      const job = await services.db.withOrg(a.orgId, (tx) => repos.jobs.create(tx, {
        kind: "automation.evaluate", status: "queued", ruleId: null, runsIn: "browser", maxAttempts: 1, dedupeKey: `realtest.delete_listing:${run.id}`,
        payload: { extAuto: true, connectionId: a.connectionId, cloudKind: "delete_listing", heavy: true, itemId: sc.itemId, externalRef: sc.externalRef, ruleName: "Tests réels (suppression de l'annonce de test)" },
        result: { awaitingBrowser: true }, scheduledFor: nowIso, createdAt: nowIso,
      }));
      const r = await waitForJob(services, a.orgId, job.id, waits.extensionMs, waits.pollMs, signal);
      if (r.kind === "done") await archive();
      return r;
    },
  } : null;

  return {
    apiHealth: () => httpCheck(f, `${deps.apiUrl.replace(/\/+$/, "")}/api/health`),
    async relayHealth() {
      const base = deps.publicWebUrl;
      if (!base || /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)/i.test(base)) return null;
      return httpCheck(f, `${base.replace(/\/+$/, "")}/api/health`, 20_000);
    },
    async dbLatency() {
      const r = await timed(() => services.db.withGlobal((tx) => tx.query("select 1")));
      return r.ms;
    },
    redisPing: deps.redisPing,
    workerPickupMs: run.startedAt ? Math.max(0, new Date(run.startedAt).getTime() - new Date(run.createdAt).getTime()) : null,
    async migrations() {
      const rows = await services.db.withGlobal((tx) => tx.query<{ name: string }>("select name from schema_migrations order by name desc"));
      return { applied: rows[0]?.name ?? null, expected: deps.latestMigration, count: rows.length };
    },
    disk: deps.disk,
    aiHealth: () => provider.health(),
    async aiText(prompt, signal) {
      let stats: { tokensPerSecond: number | null; loadMs: number | null; outputTokens: number; firstTokenMs: number | null } | null = null;
      const r = await timed(() => provider.generate({ system: "Tu es l'assistant d'un vendeur sur Vinted. Réponds en français, en une phrase.", prompt, maxOutputTokens: 60, temperature: 0.2, kind: "real_test" }, { signal, timeoutMs: 120_000, onStats: (s) => { stats = { tokensPerSecond: s.tokensPerSecond, loadMs: s.loadMs, outputTokens: s.outputTokens, firstTokenMs: s.firstTokenMs }; } }));
      const st = stats as { tokensPerSecond: number | null; loadMs: number | null; outputTokens: number; firstTokenMs: number | null } | null;
      return { ms: r.ms, model: r.value.model, outputTokens: st?.outputTokens ?? r.value.usage.outputTokens, tokensPerSecond: st?.tokensPerSecond ?? (r.value.usage.outputTokens > 0 && r.ms > 0 ? (r.value.usage.outputTokens / r.ms) * 1000 : null), loadMs: st?.loadMs ?? null, firstTokenMs: st?.firstTokenMs ?? null };
    },
    aiVision: providerCanSeeImages(provider) ? async (signal) => {
      const label = REAL_TEST_PHOTOS.find((p) => p.role === "label")!;
      let loadMs: number | null = null;
      let tps: number | null = null;
      const r = await timed(() => provider.generate({ system: "Tu lis des étiquettes de vêtements. Réponds en une ligne.", prompt: "Quelle marque et quelle taille lis-tu sur cette étiquette ?", images: [label.base64], maxOutputTokens: 40, temperature: 0, kind: "real_test_vision" }, { signal, timeoutMs: 180_000, onStats: (s) => { loadMs = s.loadMs; tps = s.tokensPerSecond; } }));
      return { ms: r.ms, model: r.value.model, loadMs, tokensPerSecond: tps };
    } : null,
    aiEmbed: provider.embed ? async (texts, signal) => {
      const r = await timed(() => provider.embed!(texts, { signal, timeoutMs: 60_000 }));
      return { ms: r.ms, model: r.value.model, dims: r.value.dimensions };
    } : null,
    groq: deps.groq ? async (signal) => {
      const { groqWebSearch } = await import("@selio/domain");
      const r = await timed(() => groqWebSearch({ apiKey: deps.groq!.apiKey, question: "Prix moyen d'un jean Levi's 501 d'occasion en France ?", models: [deps.groq!.model], baseUrl: deps.groq!.baseUrl, fetch: f, signal }));
      return { ms: r.ms, model: deps.groq!.model };
    } : null,
    async studio(signal) {
      const r = await studioPipeline(services, operatorOrg, REAL_TEST_PHOTOS.map((p) => ({ id: p.id, data: new Uint8Array(Buffer.from(p.base64, "base64")), contentType: p.contentType, role: p.role })), signal);
      if ("skipped" in r) return r;
      const { draft: _draft, ...measure } = r;
      return measure;
    },
    async price(signal) {
      void signal;
      const r = await timed(() => estimate(systemCtx(services, operatorOrg), { title: "Jean Levi's 501 W32 L32", brand: "Levi's", category: "men", size: "W32", condition: "very_good", photoCount: 4 }));
      return { ms: r.ms, comparableCount: r.value.comparableCount, method: r.value.method, hasPrice: r.value.p50 !== null, modelVersion: r.value.modelVersion ?? null, demo: r.value.demo };
    },
    storage: deps.storage ? async () => {
      const s = deps.storage!;
      const photo = REAL_TEST_PHOTOS[0]!;
      const data = new Uint8Array(Buffer.from(photo.base64, "base64"));
      const key = `org/${operatorOrg}/studio-photo/tests-reels-${run.id.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 24)}.jpg`;
      const put = await timed(() => s.put(key, data, photo.contentType));
      const read = await timed(() => s.read(key));
      const del = await timed(() => s.delete(key));
      const back = read.value;
      return { kind: s.kind, putMs: put.ms, readMs: read.ms, deleteMs: del.ms, bytes: data.length, match: back.length === data.length && Buffer.from(back).equals(Buffer.from(data)) };
    } : null,
    email: services.email && services.email.delivers !== false && extra.operatorEmail ? async () => {
      const r = await timed(() => sendEmail(services, {
        to: extra.operatorEmail!,
        subject: "Selio : e-mail de test (tests réels)",
        text: "Bonjour,\n\nCet e-mail vient de la batterie « Tests réels » de Selio Admin : l'envoi d'e-mails fonctionne.\n\nL'équipe Selio",
        html: "<p>Bonjour,</p><p>Cet e-mail vient de la batterie « Tests réels » de Selio Admin : l'envoi d'e-mails fonctionne.</p><p>L'équipe Selio</p>",
      }));
      if (!r.value.sent) throw new Error(`envoi refusé (${maskSecrets(r.value.error ?? "erreur", 120)})`);
      return { ms: r.ms };
    } : null,
    payment: () => deps.payment,
    vinted: vintedProbes,
    automationDryRun: async () => {
      const orgId = run.connectionId ? (await account()).orgId || operatorOrg : operatorOrg;
      return automationDryRun(services, orgId);
    },
    scenario: scenarioProbes,
  };
}

