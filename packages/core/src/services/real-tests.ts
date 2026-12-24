import { VINTED_CONVERSATION_REF,
  CLOUD_RUN_CODE_LABELS, CLOUD_SKIP_REASON_LABELS, REAL_TESTS_HISTORY, REAL_TESTS_MAX_MINUTES, realTestsLaunchInput, summarizeRealTestSteps,
  type CloudRunCode, type CloudSkipReason, type RealTestAccountView, type RealTestCategory, type RealTestMetrics, type RealTestRunView, type RealTestStepStatus, type RealTestStepView, type RealTestSummary, type RealTestsLaunch, type RealTestsOverview,
} from "@selio/contracts";
import type { HealthResult } from "@selio/ai";
import { repos } from "@selio/db";
import { AppError, requireOperatorCapability, validationError, type OrgContext, type Services, type ServicesConfig } from "../context";
import { createItemTx } from "./items";

/**
 * Selio Admin › Tests réels : une batterie de vérifications de bout en bout, lancée d'un clic par l'opérateur
 * technique et exécutée par le worker sur la machine de production.
 *
 * - API (`overview`, `launch`, `getRun`) : opérateur technique seulement (`admin.real_tests`). Une seule batterie à
 *   la fois (index unique partiel en base) ; une batterie restée en file ou en cours au-delà de
 *   REAL_TESTS_MAX_MINUTES + 5 min est close « interrompue » (worker arrêté). Journal d'audit à chaque batterie.
 * - Worker (`runBattery`) : étapes déclarées d'avance (progression visible étape par étape), exécutées une à une
 *   avec un délai par étape et un délai global. Une étape ne ment jamais : sans prérequis configuré elle est
 *   « ignorée » avec la raison, jamais réussie par défaut.
 * - Vinted : compte de test de l'ÉQUIPE seulement (organisation de l'opérateur ou REAL_TESTS_ORG_IDS) ; au premier
 *   signal de Vinted (CAPTCHA, avertissement, blocage, trop de requêtes), les étapes Vinted suivantes sont
 *   arrêtées et les règles habituelles s'appliquent (pause du compte, coupe-circuit de la machine). Les deux
 *   actions réelles (message de test, republication) sont facultatives et exigent chacune une case cochée.
 * - Rien de secret n'est enregistré : les messages et mesures passent par `sanitizeOutcome` (clés, jetons,
 *   adresses e-mail, URL signées masqués ; textes bornés ; mesures limitées à des nombres et à des noms courts).
 */

// ---------------------------------------------------------------- réglages

/** REAL_TESTS_ORG_IDS : organisations de test désignées (comptes Vinted de l'équipe), en plus de celle de l'opérateur. */
export function realTestsConfigFromEnv(env: Record<string, string | undefined> = process.env): Pick<ServicesConfig, "realTestsOrgIds"> {
  const ids = (env.REAL_TESTS_ORG_IDS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return ids.length ? { realTestsOrgIds: ids } : {};
}

/** Organisations dont les comptes Vinted sont « de l'équipe » pour une batterie lancée depuis `operatorOrgId`. */
export function teamOrgIds(services: Pick<Services, "config">, operatorOrgId: string): string[] {
  return [...new Set([operatorOrgId, ...(services.config?.realTestsOrgIds ?? [])])];
}

export const REAL_TESTS_MAX_MS = REAL_TESTS_MAX_MINUTES * 60_000;
/** Marge avant de considérer une batterie « en cours » comme abandonnée (worker arrêté pendant la batterie). */
const STALE_MARGIN_MS = 5 * 60_000;

// ---------------------------------------------------------------- masquage

const SECRET_PATTERNS: [RegExp, string][] = [
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+/g, "[clé masquée]"],
  [/\bwhsec_[A-Za-z0-9]+/g, "[secret masqué]"],
  [/\bslx_[a-z0-9]+\.[A-Za-z0-9_-]+/g, "[jeton masqué]"],
  [/\bgsk_[A-Za-z0-9]+/g, "[clé masquée]"],
  [/\bBearer\s+\S+/gi, "Bearer [masqué]"],
  [/\b(?:postgres(?:ql)?|redis|rediss|amqp|mongodb):\/\/\S+/gi, "[adresse interne masquée]"],
  [/([?&](?:signature|token|ticket|key|apikey|api_key|expires|X-Amz-[A-Za-z-]+)=)[^&\s]+/gi, "$1[masqué]"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[adresse masquée]"],
];

/** Texte sans secret, borné : clés et jetons connus, adresses internes, paramètres signés et e-mails masqués. */
export function maskSecrets(text: string, max = 400): string {
  let out = text;
  for (const [re, by] of SECRET_PATTERNS) out = out.replace(re, by);
  out = out.replace(/\s+/g, " ").trim();
  return out.length <= max ? out : `${out.slice(0, max - 1)}…`;
}

const METRIC_KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

/** Mesures enregistrables : 24 clés au plus, nombres finis (arrondis), booléens, textes courts masqués. */
export function sanitizeMetrics(raw: RealTestMetrics | undefined): RealTestMetrics {
  const out: RealTestMetrics = {};
  if (!raw) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (Object.keys(out).length >= 24) break;
    if (!METRIC_KEY.test(k)) continue;
    if (v === null || typeof v === "boolean") out[k] = v;
    else if (typeof v === "number") out[k] = Number.isFinite(v) ? Math.round(v * 100) / 100 : null;
    else if (typeof v === "string") out[k] = maskSecrets(v, 80);
  }
  return out;
}

// ---------------------------------------------------------------- étapes

export type StepResultStatus = Extract<RealTestStepStatus, "ok" | "warning" | "fail" | "skipped">;
export type VintedSignal = "captcha" | "warning" | "blocked" | "rate_limited";
export const VINTED_SIGNALS: readonly VintedSignal[] = ["captcha", "warning", "blocked", "rate_limited"];

export interface StepOutcome {
  status: StepResultStatus;
  message: string;
  metrics?: RealTestMetrics;
  hint?: string;
  /** Signal de Vinted vu pendant l'étape : les étapes Vinted suivantes sont arrêtées. */
  signal?: VintedSignal;
}

export interface StepContext {
  signal: AbortSignal;
}

export interface RealTestStepDef {
  key: string;
  category: RealTestCategory;
  name: string;
  /** Étape qui touche Vinted : arrêtée après un signal de Vinted. */
  vinted?: boolean;
  /** Scénario complet : étape faite après le délai de modification (seconde phase). */
  phase?: 2;
  timeoutMs: number;
  run: (c: StepContext) => Promise<StepOutcome>;
}

export const SIGNAL_LABELS: Record<VintedSignal, string> = { captcha: "CAPTCHA", warning: "avertissement", blocked: "blocage", rate_limited: "trop de requêtes" };

const ok = (message: string, metrics?: RealTestMetrics, hint?: string): StepOutcome => ({ status: "ok", message, ...(metrics ? { metrics } : {}), ...(hint ? { hint } : {}) });
const warn = (message: string, metrics?: RealTestMetrics, hint?: string): StepOutcome => ({ status: "warning", message, ...(metrics ? { metrics } : {}), ...(hint ? { hint } : {}) });
const fail = (message: string, metrics?: RealTestMetrics, hint?: string): StepOutcome => ({ status: "fail", message, ...(metrics ? { metrics } : {}), ...(hint ? { hint } : {}) });
const skip = (message: string, hint?: string, metrics?: RealTestMetrics): StepOutcome => ({ status: "skipped", message, ...(hint ? { hint } : {}), ...(metrics ? { metrics } : {}) });

export function sanitizeOutcome(o: StepOutcome): StepOutcome {
  return { status: o.status, message: maskSecrets(o.message || "—"), metrics: sanitizeMetrics(o.metrics), ...(o.hint ? { hint: maskSecrets(o.hint) } : {}), ...(o.signal ? { signal: o.signal } : {}) };
}

/** Message d'une exception sans secret (type et début du message). */
export function errorText(err: unknown): string {
  if (err instanceof AppError) return maskSecrets(err.message, 200);
  if (err instanceof Error) return maskSecrets(`${err.name === "Error" ? "" : `${err.name} : `}${err.message}`, 200);
  return "erreur inconnue";
}

// ---------------------------------------------------------------- orchestration

export interface RealTestStore {
  addSteps(runId: string, steps: { key: string; category: RealTestCategory; name: string; position: number }[]): Promise<void>;
  updateStep(runId: string, key: string, patch: { status: RealTestStepStatus; durationMs?: number | null; metrics?: RealTestMetrics; message?: string | null; hint?: string | null; startedAt?: string | null; finishedAt?: string | null }): Promise<void>;
}

export interface RunStepsOptions {
  now?: () => Date;
  /** Instant (ms) au-delà duquel plus aucune étape ne démarre. */
  deadline: number;
  /** Arrêt du worker : les étapes restantes sont ignorées. */
  signal?: AbortSignal;
  /** Signal de Vinted vu pendant une phase précédente (scénario complet). */
  initialVintedStop?: { step: string; signal: VintedSignal } | null;
}

export interface RunStepsResult {
  summary: RealTestSummary;
  outcomes: Record<string, StepOutcome>;
  vintedStop: { step: string; signal: VintedSignal } | null;
  timedOut: boolean;
  aborted: boolean;
}

class StepTimeout extends Error {
  constructor(ms: number) {
    super(`délai de l'étape dépassé (${Math.round(ms / 1000)} s)`);
    this.name = "StepTimeout";
  }
}

/** Exécute une étape avec son délai : un délai dépassé est un échec (l'étape est abandonnée, son signal annulé). */
async function runWithTimeout(step: RealTestStepDef, ms: number, parent?: AbortSignal): Promise<StepOutcome> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  parent?.addEventListener("abort", onAbort, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      step.run({ signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new StepTimeout(ms));
        }, Math.max(1, ms));
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
    parent?.removeEventListener("abort", onAbort);
  }
}

/**
 * Déroule les étapes dans l'ordre : chacune est enregistrée « en cours » puis avec son résultat (masqué). Délai
 * global dépassé ou worker arrêté : étapes restantes ignorées. Signal de Vinted : étapes Vinted suivantes ignorées.
 */
export async function runSteps(runId: string, steps: readonly RealTestStepDef[], store: RealTestStore, opts: RunStepsOptions): Promise<RunStepsResult> {
  const now = opts.now ?? (() => new Date());
  const outcomes: Record<string, StepOutcome> = {};
  let vintedStop: RunStepsResult["vintedStop"] = opts.initialVintedStop ?? null;
  let timedOut = false;
  let aborted = false;
  const statuses: { status: RealTestStepStatus }[] = [];
  for (const step of steps) {
    let outcome: StepOutcome;
    const startedAt = now();
    let durationMs: number | null = null;
    if (opts.signal?.aborted) {
      aborted = true;
      outcome = skip("Worker arrêté pendant la batterie : étape non lancée.", "Relancez la batterie une fois le worker redémarré.");
    } else if (startedAt.getTime() >= opts.deadline) {
      timedOut = true;
      outcome = skip(`Délai global de ${REAL_TESTS_MAX_MINUTES} min dépassé : étape non lancée.`, "Relancez la batterie ; si elle dépasse encore le délai, regardez l'étape la plus longue.");
    } else if (step.vinted && vintedStop) {
      outcome = skip(`Arrêt après un signal de Vinted (${SIGNAL_LABELS[vintedStop.signal]}) à l'étape « ${vintedStop.step} » : rien de plus n'est tenté sur Vinted.`, "Vérifiez le compte de test dans Vinted (navigateur habituel), puis reprenez-le dans Selio avant de relancer.");
    } else {
      await store.updateStep(runId, step.key, { status: "running", startedAt: startedAt.toISOString() });
      const t0 = Date.now();
      try {
        outcome = await runWithTimeout(step, Math.min(step.timeoutMs, opts.deadline - startedAt.getTime()), opts.signal);
      } catch (err) {
        outcome = err instanceof StepTimeout ? fail(`Pas de réponse : ${err.message}.`) : fail(`Erreur : ${errorText(err)}`);
      }
      durationMs = Date.now() - t0;
    }
    const clean = sanitizeOutcome(outcome);
    if (clean.signal && !vintedStop) vintedStop = { step: step.name, signal: clean.signal };
    outcomes[step.key] = clean;
    statuses.push({ status: clean.status });
    await store.updateStep(runId, step.key, { status: clean.status, durationMs, metrics: clean.metrics ?? {}, message: clean.message, hint: clean.hint ?? null, finishedAt: now().toISOString() });
  }
  return { summary: summarizeRealTestSteps(statuses), outcomes, vintedStop, timedOut, aborted };
}

// ---------------------------------------------------------------- sondes (interface)

export interface HttpCheck {
  ok: boolean;
  statusCode: number | null;
  latencyMs: number;
  version?: string | null;
  error?: string | null;
}

export interface AiCallMeasure {
  ms: number;
  model: string;
  outputTokens?: number | null;
  tokensPerSecond?: number | null;
  loadMs?: number | null;
  firstTokenMs?: number | null;
}

export interface StudioMeasure {
  model: { vision: string | null; text: string };
  stages: { key: string; label: string; ms: number }[];
  totalMs: number;
  brandRead: boolean;
  sizeRead: boolean;
  measurementsRead: number;
  titleLength: number;
  confidence: number | null;
  warnings: number;
}

export interface PriceMeasure {
  ms: number;
  comparableCount: number;
  method: string;
  hasPrice: boolean;
  modelVersion: string | null;
  demo: boolean;
}

export interface StorageMeasure {
  kind: "local" | "s3";
  putMs: number;
  readMs: number;
  deleteMs: number;
  bytes: number;
  match: boolean;
}

export interface PaymentSummary {
  /** Clé secrète Stripe renseignée (jamais sa valeur). */
  configured: boolean;
  mode: "test" | "live" | null;
  webhookSecret: boolean;
  liveAllowed: boolean;
  /** Mode effectif : Stripe, ou paiement simulé (aucune carte demandée). */
  paymentMode: "stripe" | "simulated";
  /** Configuration refusée au démarrage (message sans secret). */
  error?: string | null;
}

export type CloudProbeResult =
  | { kind: "skipped"; reason: string; hint?: string }
  | { kind: "paused_before"; signal: VintedSignal }
  | { kind: "done"; ms: number | null; detail: Record<string, unknown> }
  | { kind: "signal"; signal: VintedSignal; ms: number | null }
  | { kind: "failed"; code: string; message: string; ms: number | null }
  | { kind: "dropped"; reason: string }
  | { kind: "waiting"; reason: string; waitedMs: number };

export type CatalogProbeResult =
  | { kind: "skipped"; reason: string; hint?: string }
  | { kind: "ok"; ms: number; items: number; seen: number; adapterVersion: string; warnings: number }
  | { kind: "signal"; signal: VintedSignal; ms: number; adapterVersion: string; pausedUntil: string | null; circuitUntil: string | null }
  | { kind: "page_changed"; ms: number; adapterVersion: string; missing: string[]; warnings: number }
  | { kind: "failed"; code: string; ms: number; adapterVersion: string | null; message: string };

export interface ExtensionReport {
  lastSeenAt: string | null;
  linkedByExtensionAt: string | null;
  memberDetected: boolean;
  tokenLastUsedAt: string | null;
  activeTokens: number;
  fullAuto: { enabled: boolean; deviceBound: boolean; lastSeenAt: string | null; pausedReason: string | null } | null;
}

export interface VintedAccountInfo {
  connectionId: string;
  orgId: string;
  label: string;
  usage: "sale" | "purchase" | "personal";
  team: boolean;
  host: string;
}

export interface DryRunMeasure {
  rules: number;
  evaluated: number;
  wouldCreate: number;
  wouldSendNow: number;
  awaitingApproval: number;
  viaCloud: number;
  viaExtension: number;
  viaServer: number;
  skippedReasons: number;
  globalPaused: boolean;
}

/**
 * Tout ce que la batterie mesure, derrière une interface : le worker branche les vraies sondes
 * (`serviceProbes` + dépendances du worker), les tests des sondes factices.
 */
export interface RealTestProbes {
  apiHealth(): Promise<HttpCheck>;
  /** null : PUBLIC_WEB_URL absente ou locale (aucun relais à vérifier). */
  relayHealth(): Promise<HttpCheck | null>;
  dbLatency(): Promise<number>;
  redisPing: (() => Promise<number>) | null;
  /** Temps entre la demande (API) et la prise par le worker (ms). */
  workerPickupMs: number | null;
  migrations(): Promise<{ applied: string | null; expected: string; count: number }>;
  disk(): Promise<{ kind: "local"; freeBytes: number; totalBytes: number } | { kind: "s3" } | null>;
  aiHealth(): Promise<HealthResult>;
  aiText(prompt: string, signal: AbortSignal): Promise<AiCallMeasure>;
  aiVision: ((signal: AbortSignal) => Promise<AiCallMeasure>) | null;
  aiEmbed: ((texts: string[], signal: AbortSignal) => Promise<AiCallMeasure & { dims: number }>) | null;
  groq: ((signal: AbortSignal) => Promise<{ ms: number; model: string }>) | null;
  studio(signal: AbortSignal): Promise<StudioMeasure | { skipped: string; hint?: string }>;
  price(signal: AbortSignal): Promise<PriceMeasure>;
  storage: ((signal: AbortSignal) => Promise<StorageMeasure>) | null;
  /** null : aucun service d'e-mail réel (fournisseur « noop »). */
  email: ((signal: AbortSignal) => Promise<{ ms: number }>) | null;
  payment(): PaymentSummary;
  vinted: {
    account(): Promise<VintedAccountInfo>;
    cloudSync(signal: AbortSignal): Promise<CloudProbeResult>;
    catalog(searchText: string, signal: AbortSignal): Promise<CatalogProbeResult>;
    extension(): Promise<ExtensionReport>;
    sendTestMessage(conversationRef: string, signal: AbortSignal): Promise<CloudProbeResult>;
    republish(listingRef: string, signal: AbortSignal): Promise<CloudProbeResult>;
  } | null;
  automationDryRun(signal: AbortSignal): Promise<DryRunMeasure>;
  /** Scénario complet (null : non demandé ou sans compte de test). */
  scenario: ScenarioProbes | null;
}

/** État du scénario complet, gardé en base entre les deux phases (aucune photo, aucun texte). */
export interface ScenarioState {
  itemId: string | null;
  orgId: string | null;
  startedAt: string | null;
  generated: boolean;
  published: boolean;
  externalRef: string | null;
  editDelayMinutes: number;
  replyConversationRef: string | null;
  cleanup: boolean;
  vintedStop: { step: string; signal: VintedSignal } | null;
}

export interface ScenarioReplies {
  conversations: number;
  jobsCreated: number;
  sent: number;
  queued: number;
  awaitingApproval: number;
  skipped: number;
  inboxReads: number;
  conversationKnown: boolean | null;
}

export interface ScenarioProbes {
  /** Studio sur les photos de l'opérateur, puis prix estimé ; l'article de test est mis à jour (brouillon). */
  generate(signal: AbortSignal): Promise<(StudioMeasure & { priceCents: number; priceMs: number; comparables: number }) | { skipped: string; hint?: string }>;
  publish(signal: AbortSignal): Promise<CloudProbeResult & { externalRef?: string | null }>;
  editPrice(signal: AbortSignal): Promise<CloudProbeResult & { fromCents?: number; toCents?: number }>;
  replies(): Promise<ScenarioReplies>;
  catalog(signal: AbortSignal): Promise<CatalogProbeResult & { found?: boolean | null }>;
  cleanup(signal: AbortSignal): Promise<CloudProbeResult>;
}

// ---------------------------------------------------------------- la batterie

const pct = (sorted: readonly number[], p: number) => sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]!;
const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;
const sec = (ms: number) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`;

export const TEXT_PROMPTS = [
  "Réponds en une phrase courte : un acheteur demande si le jean est toujours disponible.",
  "Réponds en une phrase courte : un acheteur demande les mesures d'un pull taille M.",
  "Réponds en une phrase courte : un acheteur propose 20 € pour un article affiché 25 €.",
  "Réponds en une phrase courte : un acheteur demande quand le colis partira.",
  "Réponds en une phrase courte : un acheteur demande un lot de deux articles.",
] as const;

export const EMBED_TITLES = ["Jean Levi's 501 W32 L32", "Pull Ralph Lauren bleu marine M", "Baskets Nike Air Force 1 42", "Veste en jean Carhartt L", "Robe midi Sézane verte 38", "Sac Longchamp Pliage noir", "Doudoune The North Face S", "Polo Lacoste blanc L"];

export interface BatteryRun {
  id: string;
  connectionId: string | null;
  options: RealTestsLaunch;
  /** Scénario complet demandé (avec son état, partagé et mis à jour par les étapes). */
  scenario: ScenarioState | null;
}

export function emptyScenarioState(): ScenarioState {
  return { itemId: null, orgId: null, startedAt: null, generated: false, published: false, externalRef: null, editDelayMinutes: 60, replyConversationRef: null, cleanup: true, vintedStop: null };
}

/** État gardé en base → état du scénario (valeurs bornées, jamais de texte). */
export function scenarioFromStored(raw: unknown): ScenarioState | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (r.enabled !== true) return null;
  const ref = (v: unknown) => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);
  const stop = r.vintedStop as { step?: unknown; signal?: unknown } | null | undefined;
  return {
    itemId: typeof r.itemId === "string" ? r.itemId : null,
    orgId: typeof r.orgId === "string" ? r.orgId : null,
    startedAt: typeof r.startedAt === "string" ? r.startedAt : null,
    generated: r.generated === true,
    published: r.published === true,
    externalRef: ref(r.externalRef),
    editDelayMinutes: typeof r.editDelayMinutes === "number" && r.editDelayMinutes >= 1 && r.editDelayMinutes <= 240 ? Math.round(r.editDelayMinutes) : 60,
    replyConversationRef: ref(r.replyConversationRef),
    cleanup: r.cleanup !== false,
    vintedStop: stop && typeof stop.step === "string" && VINTED_SIGNALS.includes(stop.signal as VintedSignal) ? { step: stop.step, signal: stop.signal as VintedSignal } : null,
  };
}

export function scenarioToStored(s: ScenarioState): Record<string, unknown> {
  return { enabled: true, ...s };
}

export interface BatteryFlags {
  heavyActions: boolean;
}

const VINTED_HINT_MANUAL = "À faire à la main : ouvrez Vinted dans Chrome avec le compte de test, vérifiez la pastille verte du bouton Selio, cliquez le bouton Selio, puis relancez la batterie pour voir l'extension « vue à l'instant ».";

function cloudOutcome(r: CloudProbeResult, what: { done: (d: Record<string, unknown>, ms: number | null) => StepOutcome; label: string }): StepOutcome {
  switch (r.kind) {
    case "skipped": return skip(r.reason, r.hint);
    case "paused_before": return { ...warn(`Compte en pause après un signal de Vinted (${SIGNAL_LABELS[r.signal]}) : étapes Vinted arrêtées.`, { signal: r.signal }, "Vérifiez le compte dans Vinted, puis reprenez-le dans Selio Cloud (« J'ai vérifié mon compte »)."), signal: r.signal };
    case "done": return what.done(r.detail, r.ms);
    case "signal": return { ...fail(`Vinted a affiché un ${SIGNAL_LABELS[r.signal]} pendant ${what.label} : compte mis en pause, rien n'est retenté.`, { signal: r.signal, ms: r.ms }, "Vérifiez le compte dans Vinted, puis reprenez-le dans Selio Cloud. Après un blocage ou « trop de requêtes », le Cloud de la machine est arrêté 60 min."), signal: r.signal };
    case "failed": return fail(`${what.label} en échec : ${r.message}`, { code: r.code, ms: r.ms });
    case "dropped": return skip(`${what.label} : ${r.reason}`);
    case "waiting": return warn(`${what.label} pas encore faite après ${sec(r.waitedMs)} : ${r.reason}`, { waitedMs: r.waitedMs }, "La tâche reste en file : Selio Cloud la fera au prochain créneau permis (rythme humain). Voyez le résultat dans Selio Cloud › Journal.");
  }
}

/**
 * Les étapes de la batterie, dans l'ordre d'affichage. Les étapes facultatives (message de test, republication)
 * sont toujours listées : « ignorées » quand elles n'ont pas été demandées ou autorisées.
 */
export function buildBattery(run: BatteryRun, probes: RealTestProbes, flags: BatteryFlags): RealTestStepDef[] {
  const steps: RealTestStepDef[] = [];
  const add = (s: RealTestStepDef) => steps.push(s);
  let account: VintedAccountInfo | null = null;
  const vinted = probes.vinted;

  // ------------------------------------------------ Infrastructure
  add({ key: "infra.api", category: "infrastructure", name: "API en ligne", timeoutMs: 20_000, run: async () => {
    const h = await probes.apiHealth();
    const m = { latencyMs: h.latencyMs, httpStatus: h.statusCode, version: h.version ?? null };
    if (h.ok) return ok(`L'API répond en ${h.latencyMs} ms.`, m);
    return fail(`L'API ne répond pas correctement (${h.statusCode ?? "aucune réponse"}${h.error ? ` : ${h.error}` : ""}).`, m, "Regardez le journal du conteneur api (docker compose logs api).");
  } });
  add({ key: "infra.db", category: "infrastructure", name: "Base de données", timeoutMs: 15_000, run: async () => {
    const ms = await probes.dbLatency();
    return ms > 500 ? warn(`La base répond, mais lentement (${ms} ms).`, { latencyMs: ms }) : ok(`La base répond en ${ms} ms.`, { latencyMs: ms });
  } });
  add({ key: "infra.redis", category: "infrastructure", name: "Redis (files de tâches)", timeoutMs: 15_000, run: async () => {
    if (!probes.redisPing) return skip("Redis n'est pas branché sur ce worker.");
    const ms = await probes.redisPing();
    return ms > 200 ? warn(`Redis répond, mais lentement (${ms} ms).`, { latencyMs: ms }) : ok(`Redis répond en ${ms} ms.`, { latencyMs: ms });
  } });
  add({ key: "infra.worker", category: "infrastructure", name: "Worker (aller-retour d'une tâche)", timeoutMs: 5_000, run: async () => {
    const ms = probes.workerPickupMs;
    if (ms === null) return skip("Heure de la demande inconnue.");
    if (ms > 60_000) return warn(`Le worker a pris la batterie après ${sec(ms)} : il était occupé.`, { pickupMs: ms }, "Regardez la file « selio-maintenance » dans Selio Admin › Supervision.");
    return ok(`Le worker a pris la batterie en ${sec(ms)}.`, { pickupMs: ms });
  } });
  add({ key: "infra.migrations", category: "infrastructure", name: "Migrations de la base à jour", timeoutMs: 15_000, run: async () => {
    const m = await probes.migrations();
    const metrics = { applied: m.applied, expected: m.expected, count: m.count };
    if (m.applied === m.expected) return ok(`Dernière migration appliquée : ${m.expected}.`, metrics);
    if (m.applied && m.applied > m.expected) return warn(`La base est plus récente que ce worker (${m.applied}) : le worker n'est pas à jour.`, metrics, "Reconstruisez le worker (docker compose up -d --build worker).");
    return fail(`Migration manquante : la base s'arrête à ${m.applied ?? "aucune"}, ce code attend ${m.expected}.`, metrics, "Lancez les migrations : docker compose -f docker-compose.prod.yml run --rm migrate.");
  } });
  add({ key: "infra.disk", category: "infrastructure", name: "Espace disque des photos", timeoutMs: 15_000, run: async () => {
    const d = await probes.disk();
    if (!d) return skip("Aucun stockage de photos configuré (STORAGE_LOCAL_DIR ou STORAGE_ENDPOINT).", "Tutoriel 10 de docs/TUTORIELS.md.");
    if (d.kind === "s3") return skip("Photos stockées sur S3 : pas de disque local à surveiller.");
    const free = gb(d.freeBytes);
    const share = d.totalBytes > 0 ? Math.round((d.freeBytes / d.totalBytes) * 100) : 0;
    const metrics = { freeGb: free, totalGb: gb(d.totalBytes), freePercent: share };
    if (free < 2 || share < 5) return fail(`Presque plus de place pour les photos : ${free} Go libres (${share} %).`, metrics, "Libérez de la place sur le disque du PC (Docker Desktop › Clean up, anciennes images).");
    if (free < 10 || share < 15) return warn(`Peu de place pour les photos : ${free} Go libres (${share} %).`, metrics);
    return ok(`${free} Go libres pour les photos (${share} %).`, metrics);
  } });
  add({ key: "infra.relay", category: "infrastructure", name: "Site public → PC (relais Netlify)", timeoutMs: 25_000, run: async () => {
    const h = await probes.relayHealth();
    if (!h) return skip("PUBLIC_WEB_URL n'est pas l'adresse publique du site : relais non vérifié.", "Mettez PUBLIC_WEB_URL=https://seliovprod.netlify.app dans deploy/.env.");
    const m = { latencyMs: h.latencyMs, httpStatus: h.statusCode };
    if (h.ok) return ok(`Le site public joint l'API du PC en ${h.latencyMs} ms (Netlify → Tailscale → PC).`, m);
    return fail(`Le site public ne joint pas l'API (${h.statusCode ?? "aucune réponse"}${h.error ? ` : ${h.error}` : ""}).`, m, "Vérifiez Tailscale Funnel sur le PC (tailscale funnel status) et la règle /api/* de netlify.toml.");
  } });

  // ------------------------------------------------ IA
  let textModel = "";
  add({ key: "ia.models", category: "ia", name: "Modèles d'IA installés", timeoutMs: 30_000, run: async () => {
    const h = await probes.aiHealth();
    textModel = h.model;
    if (h.status === "mock") return fail("L'IA est simulée (AI_PROVIDER=mock) : aucune mesure réelle possible.", { provider: h.provider }, "Mettez AI_PROVIDER=ollama dans deploy/.env.");
    const models = h.details?.models ?? [];
    const metrics: RealTestMetrics = { provider: h.provider, latencyMs: h.latencyMs };
    for (const m of models) metrics[`model_${m.role}`] = `${m.name}${m.present ? "" : " (absent)"}`;
    const missing = models.filter((m) => !m.present && !m.optional).map((m) => m.name);
    if (!h.ok) return fail(`IA indisponible : ${h.message}`, metrics, missing.length ? `Installez les modèles : ${missing.map((n) => `ollama pull ${n}`).join(" ; ")}.` : "Vérifiez qu'Ollama tourne sur le PC (ollama list).");
    if (missing.length) return warn(`Modèle(s) absent(s) : ${missing.join(", ")}.`, metrics, `Sur le PC : ${missing.map((n) => `ollama pull ${n}`).join(" ; ")}.`);
    return ok(`${models.filter((m) => m.present).length} modèle(s) présents : ${models.filter((m) => m.present).map((m) => m.name).join(", ")}.`, metrics);
  } });
  add({ key: "ia.text", category: "ia", name: `Mon IA perso : ${TEXT_PROMPTS.length} réponses courtes`, timeoutMs: 5 * 60_000, run: async (c) => {
    const lat: number[] = [];
    const speeds: number[] = [];
    let model = textModel;
    let loadMs: number | null = null;
    let errors = 0;
    for (const p of TEXT_PROMPTS) {
      if (c.signal.aborted) break;
      try {
        const r = await probes.aiText(p, c.signal);
        lat.push(r.ms);
        model = r.model || model;
        if (typeof r.tokensPerSecond === "number" && r.tokensPerSecond > 0) speeds.push(r.tokensPerSecond);
        if (loadMs === null && typeof r.loadMs === "number") loadMs = r.loadMs;
      } catch {
        errors++;
      }
    }
    if (lat.length === 0) return fail("Aucune réponse du modèle de texte.", { errors, model }, "Vérifiez OLLAMA_MODEL et ollama list sur le PC.");
    const sorted = [...lat].sort((a, b) => a - b);
    const tps = speeds.length ? [...speeds].sort((a, b) => a - b)[Math.floor(speeds.length / 2)]! : null;
    const metrics = { model, calls: lat.length, errors, p50Ms: pct(sorted, 50), p95Ms: pct(sorted, 95), tokensPerSecond: tps, firstLoadMs: loadMs };
    const text = `${lat.length} réponses : médiane ${sec(pct(sorted, 50))}, p95 ${sec(pct(sorted, 95))}${tps ? `, ${Math.round(tps)} jetons/s` : ""} (${model}).`;
    if (errors > 0) return warn(`${text} ${errors} échec(s).`, metrics);
    if (pct(sorted, 95) > 30_000) return warn(`${text} Lent pour répondre aux acheteurs.`, metrics, "Vérifiez que le modèle tient en mémoire de la carte graphique (ollama ps).");
    return ok(text, metrics);
  } });
  add({ key: "ia.vision", category: "ia", name: "Modèle photos : lecture d'une étiquette", timeoutMs: 3 * 60_000, run: async (c) => {
    if (!probes.aiVision) return skip("Aucun modèle de vision configuré (OLLAMA_VISION_MODEL).", "Mettez OLLAMA_VISION_MODEL=qwen3-vl:8b dans deploy/ai-models.env puis ollama pull qwen3-vl:8b.");
    const r = await probes.aiVision(c.signal);
    const metrics = { model: r.model, ms: r.ms, loadMs: r.loadMs ?? null, tokensPerSecond: r.tokensPerSecond ?? null };
    return r.ms > 60_000 ? warn(`Photo lue en ${sec(r.ms)} (${r.model}) : lent.`, metrics) : ok(`Photo lue en ${sec(r.ms)} (${r.model}).`, metrics);
  } });
  add({ key: "ia.embed", category: "ia", name: `Modèle prix : ${EMBED_TITLES.length} titres en vecteurs`, timeoutMs: 2 * 60_000, run: async (c) => {
    if (!probes.aiEmbed) return skip("Aucun modèle d'embeddings configuré (OLLAMA_EMBED_MODEL).", "Mettez OLLAMA_EMBED_MODEL=qwen3-embedding:0.6b puis ollama pull qwen3-embedding:0.6b.");
    const r = await probes.aiEmbed(EMBED_TITLES, c.signal);
    return ok(`${EMBED_TITLES.length} titres en ${r.ms} ms (${r.dims} dimensions, ${r.model}).`, { model: r.model, ms: r.ms, dims: r.dims });
  } });
  add({ key: "ia.groq", category: "ia", name: "Assistant : recherche sur internet (Groq)", timeoutMs: 60_000, run: async (c) => {
    if (!probes.groq) return skip("GROQ_API_KEY n'est pas renseignée : la recherche sur internet de l'assistant est coupée.");
    const r = await probes.groq(c.signal);
    return ok(`Réponse de Groq en ${sec(r.ms)} (${r.model}).`, { model: r.model, ms: r.ms });
  } });

  // ------------------------------------------------ Studio, prix
  add({ key: "studio.listing", category: "studio", name: "Annonce complète depuis 3 photos d'essai", timeoutMs: 6 * 60_000, run: async (c) => {
    const r = await probes.studio(c.signal);
    if ("skipped" in r) return skip(r.skipped, r.hint);
    const metrics: RealTestMetrics = { totalMs: r.totalMs, visionModel: r.model.vision, textModel: r.model.text, brandRead: r.brandRead, sizeRead: r.sizeRead, measurementsRead: r.measurementsRead, titleLength: r.titleLength, confidence: r.confidence, warnings: r.warnings };
    for (const s of r.stages) metrics[`${s.key}Ms`] = s.ms;
    const stages = r.stages.map((s) => `${s.label} ${sec(s.ms)}`).join(" · ");
    const text = `Annonce rédigée en ${sec(r.totalMs)} (${stages}).`;
    if (r.titleLength === 0) return fail(`${text} Titre vide.`, metrics);
    if (r.totalMs > 120_000) return warn(`${text} Long pour un vendeur qui attend.`, metrics);
    return ok(text, metrics);
  } });
  add({ key: "prix.estimate", category: "prix", name: "Estimation d'un prix (jean Levi's 501)", timeoutMs: 90_000, run: async (c) => {
    const r = await probes.price(c.signal);
    const metrics = { ms: r.ms, comparables: r.comparableCount, method: r.method, modelVersion: r.modelVersion, demo: r.demo };
    if (!r.hasPrice) return warn(`Aucun prix proposé en ${r.ms} ms : pas assez de références (${r.comparableCount} comparable(s)).`, metrics, "Normal au début : la base de références grossit avec Track et les ventes.");
    return ok(`Prix estimé en ${r.ms} ms avec ${r.comparableCount} comparable(s) (méthode ${r.method}${r.demo ? ", données de démonstration" : ""}).`, metrics);
  } });

  // ------------------------------------------------ Stockage, e-mails, paiement
  add({ key: "stockage.roundtrip", category: "stockage", name: "Photo d'essai : envoi, relecture, suppression", timeoutMs: 60_000, run: async (c) => {
    if (!probes.storage) return skip("Aucun stockage de photos configuré (STORAGE_LOCAL_DIR ou STORAGE_ENDPOINT).", "Tutoriel 10 de docs/TUTORIELS.md.");
    const r = await probes.storage(c.signal);
    const metrics = { kind: r.kind, putMs: r.putMs, readMs: r.readMs, deleteMs: r.deleteMs, bytes: r.bytes };
    if (!r.match) return fail("La photo relue ne correspond pas à la photo envoyée.", metrics);
    return ok(`Stockage ${r.kind === "local" ? "local" : "S3"} : envoi ${r.putMs} ms, relecture ${r.readMs} ms, suppression ${r.deleteMs} ms.`, metrics);
  } });
  add({ key: "emails.test", category: "emails", name: "E-mail de test à l'opérateur", timeoutMs: 60_000, run: async (c) => {
    if (!probes.email) return skip("Aucun service d'e-mail réel (EMAIL_PROVIDER=noop) : rien n'est envoyé.", "Tutoriel 1 de docs/TUTORIELS.md (Gmail).");
    const r = await probes.email(c.signal);
    return ok(`E-mail de test envoyé en ${r.ms} ms à l'adresse de l'opérateur : vérifiez qu'il est arrivé.`, { ms: r.ms });
  } });
  add({ key: "paiement.config", category: "paiement", name: "Paiement Stripe : configuration", timeoutMs: 5_000, run: async () => {
    const p = probes.payment();
    const metrics = { configured: p.configured, mode: p.mode, webhookSecret: p.webhookSecret, liveAllowed: p.liveAllowed, paymentMode: p.paymentMode };
    if (p.error) return fail(`Configuration refusée : ${p.error}`, metrics);
    if (!p.configured) return warn("Stripe n'est pas configuré : paiement simulé (aucune carte demandée, rien n'est débité).", metrics, "Tutoriel 23 de docs/TUTORIELS.md quand le compte Stripe est prêt.");
    if (!p.webhookSecret) return fail(`Clé Stripe en mode ${p.mode === "live" ? "réel" : "test"}, mais STRIPE_WEBHOOK_SECRET manque : les paiements ne seraient pas confirmés.`, metrics, "Copiez le secret du webhook (whsec_…) dans deploy/.env.");
    if (p.paymentMode === "simulated") return warn(`Clé Stripe présente (mode ${p.mode === "live" ? "réel" : "test"}), mais PAYMENT_MODE=simulated : aucune carte demandée.`, metrics);
    return ok(`Stripe configuré en mode ${p.mode === "live" ? "réel" : "test"}, secret du webhook présent. Aucun débit ni écriture faits par ce test.`, metrics);
  } });

  // ------------------------------------------------ Vinted réel
  const noAccount = "Aucun compte Vinted de test choisi : étape ignorée.";
  const requireAccount = async (): Promise<VintedAccountInfo | StepOutcome> => {
    if (!vinted || !run.connectionId) return skip(noAccount, "Choisissez un compte de test de l'équipe en haut de la page.");
    account ??= await vinted.account();
    if (!account.team) return fail("Ce compte n'appartient pas à l'équipe : aucune action Vinted n'est faite.", undefined, "Choisissez un compte de l'organisation de l'opérateur ou d'une organisation de test désignée (REAL_TESTS_ORG_IDS).");
    return account;
  };
  const isOutcome = (v: VintedAccountInfo | StepOutcome): v is StepOutcome => "status" in v;
  add({ key: "vinted.cloud_inbox", category: "vinted", vinted: true, name: "Selio Cloud : lecture réelle de la messagerie", timeoutMs: 10 * 60_000, run: async (c) => {
    const a = await requireAccount();
    if (isOutcome(a)) return a;
    if (a.usage === "personal") return skip("Compte « Perso » : jamais utilisé par les automatisations.");
    const r = await vinted!.cloudSync(c.signal);
    return cloudOutcome(r, {
      label: "la lecture de la messagerie",
      done: (d, ms) => {
        const metrics = { ms, listSource: (d.listSource as string | undefined) ?? null, conversationsListed: num(d.conversationsListed), conversationsRead: num(d.conversationsRead), messagesIn: num(d.messagesIn), messagesOut: num(d.messagesOut) };
        if (d.listSource === "none") return warn(`Messagerie ouverte en ${ms !== null ? sec(ms) : "?"}, mais aucune conversation reconnue : l'adaptateur de la messagerie est peut-être à revoir.`, metrics, "Le diagnostic de structure est dans le journal du worker (cloud.inbox.unrecognised).");
        return ok(`Messagerie lue en ${ms !== null ? sec(ms) : "?"} : ${num(d.conversationsListed) ?? 0} conversation(s) listée(s), ${num(d.conversationsRead) ?? 0} ouverte(s), ${num(d.messagesIn) ?? 0} nouveau(x) message(s).`, metrics);
      },
    });
  } });
  add({ key: "vinted.catalog", category: "vinted", vinted: true, name: "Track / Bot : lecture réelle d'une recherche du catalogue", timeoutMs: 3 * 60_000, run: async (c) => {
    if (!vinted) return skip("Lecture du catalogue impossible sans les sondes du worker.");
    const r = await vinted.catalog(run.options.searchText, c.signal);
    switch (r.kind) {
      case "skipped": return skip(r.reason, r.hint);
      case "ok": {
        const metrics = { ms: r.ms, items: r.items, seen: r.seen, adapterVersion: r.adapterVersion, warnings: r.warnings };
        if (r.seen === 0) return warn(`Page lue en ${sec(r.ms)}, mais aucune annonce reconnue (adaptateur ${r.adapterVersion}).`, metrics, "Essayez une recherche plus large ; si rien ne revient, l'adaptateur du catalogue est à revoir.");
        return ok(`${r.seen} annonce(s) lues en ${sec(r.ms)} (adaptateur ${r.adapterVersion}).`, metrics);
      }
      case "signal": return { ...fail(`Vinted a affiché un ${SIGNAL_LABELS[r.signal]} sur la page du catalogue : Track mis en pause${r.circuitUntil ? ", Cloud de la machine arrêté 60 min" : ""}, rien n'est retenté.`, { signal: r.signal, ms: r.ms, adapterVersion: r.adapterVersion }, "Attendez la fin de la pause avant toute nouvelle lecture ; ne relancez pas la batterie tout de suite."), signal: r.signal };
      case "page_changed": return fail(`Page du catalogue non reconnue (adaptateur ${r.adapterVersion}) : ${r.missing.length} élément(s) de structure introuvable(s)${r.missing.length ? ` (${r.missing.slice(0, 4).join(", ")})` : ""}.`, { ms: r.ms, adapterVersion: r.adapterVersion, missing: r.missing.length, warnings: r.warnings }, "Vinted a sans doute changé sa page : l'adaptateur du catalogue est à mettre à jour (packages/connectors, nouvelle version).");
      case "failed": return fail(`Lecture du catalogue en échec : ${r.message}`, { code: r.code, ms: r.ms, adapterVersion: r.adapterVersion });
    }
  } });
  add({ key: "vinted.extension", category: "vinted", name: "Extension Chrome : dernier contact et compte détecté", timeoutMs: 15_000, run: async () => {
    const a = await requireAccount();
    if (isOutcome(a)) return a;
    const e = await vinted!.extension();
    const ageH = e.lastSeenAt ? (Date.now() - new Date(e.lastSeenAt).getTime()) / 3_600_000 : null;
    const metrics: RealTestMetrics = {
      lastSeenHoursAgo: ageH === null ? null : Math.round(ageH * 10) / 10, memberDetected: e.memberDetected, activeTokens: e.activeTokens,
      tokenLastUsedAt: e.tokenLastUsedAt, fullAutoEnabled: e.fullAuto?.enabled ?? false, deviceBound: e.fullAuto?.deviceBound ?? false, fullAutoPaused: e.fullAuto?.pausedReason ?? null,
    };
    const parts = [
      e.lastSeenAt ? `extension vue il y a ${ageH! < 1 ? "moins d'une heure" : `${Math.round(ageH!)} h`}` : "extension jamais vue sur ce compte",
      e.memberDetected ? "compte Vinted détecté" : "compte Vinted pas encore détecté",
      e.fullAuto?.enabled ? (e.fullAuto.deviceBound ? "automatisation complète liée à un navigateur" : "automatisation complète sans navigateur lié") : "automatisation complète coupée",
    ];
    const text = `${parts.join(" · ")}. Le serveur ne pilote pas de navigateur : la partie manuelle reste à faire.`;
    if (e.fullAuto?.pausedReason) return warn(`${text} Automatisation de l'extension en pause (${e.fullAuto.pausedReason}).`, metrics, VINTED_HINT_MANUAL);
    if (!e.lastSeenAt || ageH! > 24 || !e.memberDetected) return warn(text, metrics, VINTED_HINT_MANUAL);
    return ok(text, metrics, VINTED_HINT_MANUAL);
  } });
  add({ key: "vinted.message", category: "vinted", vinted: true, name: "Facultatif : envoi d'un message de test", timeoutMs: 11 * 60_000, run: async (c) => {
    const opt = run.options.sendMessage;
    if (!opt) return skip("Non demandé (case non cochée) : aucun message envoyé.");
    if (opt.authorized !== true) return skip("Refusé : l'autorisation explicite « action réelle » n'a pas été donnée.");
    const a = await requireAccount();
    if (isOutcome(a)) return a.status === "fail" ? { ...a, message: `Refusé : ${a.message}` } : a;
    const r = await vinted!.sendTestMessage(opt.conversationRef, c.signal);
    return cloudOutcome(r, { label: "l'envoi du message de test", done: (_d, ms) => ok(`Message de test envoyé et retrouvé dans la conversation${ms !== null ? ` en ${sec(ms)}` : ""}.`, { ms }) });
  } });
  add({ key: "vinted.republish", category: "vinted", vinted: true, name: "Facultatif : republication d'une annonce", timeoutMs: 11 * 60_000, run: async (c) => {
    const opt = run.options.republish;
    if (!opt) return skip("Non demandé (case non cochée) : aucune annonce republiée.");
    if (opt.authorized !== true) return skip("Refusé : l'autorisation explicite « action réelle » n'a pas été donnée.");
    if (!flags.heavyActions) return skip("Actions lourdes fermées sur le serveur (CLOUD_HEAVY_ACTIONS=false) : rien n'est republié.");
    const a = await requireAccount();
    if (isOutcome(a)) return a.status === "fail" ? { ...a, message: `Refusé : ${a.message}` } : a;
    const r = await vinted!.republish(opt.listingRef, c.signal);
    return cloudOutcome(r, { label: "la republication", done: (_d, ms) => ok(`Annonce republiée par l'extension${ms !== null ? ` en ${sec(ms)}` : ""}.`, { ms }, "Vérifiez la nouvelle annonce dans le dressing Vinted du compte de test.") });
  } });

  // ------------------------------------------------ Automatisations
  add({ key: "automatisations.dry_run", category: "automatisations", name: "Règles d'automatisation : essai à blanc", timeoutMs: 4 * 60_000, run: async (c) => {
    const r = await probes.automationDryRun(c.signal);
    const metrics = { rules: r.rules, evaluated: r.evaluated, wouldCreate: r.wouldCreate, wouldSendNow: r.wouldSendNow, awaitingApproval: r.awaitingApproval, viaCloud: r.viaCloud, viaExtension: r.viaExtension, viaServer: r.viaServer, globalPaused: r.globalPaused };
    if (r.rules === 0) return skip("Aucune règle active sur l'organisation de test : rien à évaluer.", "Activez au moins une règle dans Selio Manager › Automatisations.");
    const text = `${r.rules} règle(s) active(s), ${r.evaluated} élément(s) évalué(s) : ${r.wouldSendNow} message(s) partiraient, ${r.awaitingApproval} attendraient une validation. Rien n'a été envoyé ni enregistré.`;
    if (r.globalPaused) return warn(`${text} Arrêt global des automatisations activé.`, metrics);
    return ok(text, metrics);
  } });

  // ------------------------------------------------ Scénario complet (facultatif)
  const sc = run.scenario;
  const scenario = probes.scenario;
  const notAsked = "Scénario complet non demandé (case non cochée).";
  const scenarioGate = async (): Promise<StepOutcome | null> => {
    if (!sc) return skip(notAsked);
    if (!scenario) return skip("Scénario complet impossible : aucun compte de test de l'équipe choisi.");
    const a = await requireAccount();
    if (isOutcome(a)) return a.status === "fail" ? { ...a, message: `Refusé : ${a.message}` } : a;
    return null;
  };
  const needsPublished = (): StepOutcome | null => (sc && !sc.published ? skip("Annonce de test non publiée : étape annulée.") : null);
  add({ key: "scenario.generate", category: "scenario", name: "Scénario : annonce générée depuis vos photos", timeoutMs: 8 * 60_000, run: async (c) => {
    const gate = await scenarioGate();
    if (gate) return gate;
    const r = await scenario!.generate(c.signal);
    if ("skipped" in r) return skip(r.skipped, r.hint);
    sc!.generated = true;
    const metrics: RealTestMetrics = { totalMs: r.totalMs, priceMs: r.priceMs, priceCents: r.priceCents, comparables: r.comparables, visionModel: r.model.vision, textModel: r.model.text, brandRead: r.brandRead, sizeRead: r.sizeRead, titleLength: r.titleLength };
    for (const st of r.stages) metrics[`${st.key}Ms`] = st.ms;
    return ok(`Annonce rédigée en ${sec(r.totalMs)} (${r.stages.map((st) => `${st.label} ${sec(st.ms)}`).join(" · ")}), prix ${(r.priceCents / 100).toFixed(2).replace(".", ",")} € en ${r.priceMs} ms.`, metrics, "L'article de test est dans Selio Manager › Stock (brouillon « Test Selio »).");
  } });
  add({ key: "scenario.publish", category: "scenario", vinted: true, name: "Scénario : publication sur Vinted", timeoutMs: 12 * 60_000, run: async (c) => {
    const gate = await scenarioGate();
    if (gate) return gate;
    if (!sc!.generated) return skip("Annonce non générée : rien à publier.");
    const r = await scenario!.publish(c.signal);
    if (r.kind === "done") {
      sc!.published = true;
      sc!.externalRef = r.externalRef ?? null;
    }
    return cloudOutcome(r, { label: "la publication", done: (_d, ms) => ok(`Annonce publiée sur Vinted par l'extension${ms !== null ? ` en ${sec(ms)}` : ""}${r.externalRef ? ` (annonce n° ${r.externalRef})` : ""}. Modification prévue dans ${sc!.editDelayMinutes} min.`, { ms, published: true }) });
  } });
  add({ key: "scenario.edit", category: "scenario", vinted: true, phase: 2, name: "Scénario : modification du prix et de la description", timeoutMs: 12 * 60_000, run: async (c) => {
    const gate = (await scenarioGate()) ?? needsPublished();
    if (gate) return gate;
    const r = await scenario!.editPrice(c.signal);
    const descr = "Description : non disponible (l'extension ne sait modifier que le prix sur la page de modification de Vinted ; changez-la à la main si besoin).";
    if (r.kind === "done") return warn(`Prix modifié sur Vinted${r.fromCents && r.toCents ? ` (${(r.fromCents / 100).toFixed(2).replace(".", ",")} € → ${(r.toCents / 100).toFixed(2).replace(".", ",")} €)` : ""}${r.ms !== null ? ` en ${sec(r.ms)}` : ""}. ${descr}`, { ms: r.ms, fromCents: r.fromCents ?? null, toCents: r.toCents ?? null, descriptionEdited: false });
    return cloudOutcome(r, { label: "la modification du prix", done: () => ok("Prix modifié.") });
  } });
  add({ key: "scenario.replies", category: "scenario", vinted: true, phase: 2, name: "Scénario : réponses automatiques aux messages", timeoutMs: 10 * 60_000, run: async (c) => {
    const gate = (await scenarioGate()) ?? needsPublished();
    if (gate) return gate;
    // Une lecture de la messagerie d'abord (Selio Cloud, lecture seule) : le message écrit par le second compte de
    // l'équipe arrive dans Selio et les règles en automatisation complète peuvent y répondre. Sans Cloud, on compte
    // ce que l'extension et les passages habituels ont déjà lu.
    let inboxSync = "non faite";
    if (vinted) {
      const sync = await vinted.cloudSync(c.signal);
      if (sync.kind === "signal" || sync.kind === "paused_before") return cloudOutcome(sync, { label: "la lecture de la messagerie", done: () => ok("") });
      inboxSync = sync.kind === "done" ? "faite" : sync.kind === "skipped" ? "ignorée (Cloud indisponible)" : "pas encore faite";
    }
    const r = await scenario!.replies();
    const metrics = { ...r, inboxSync } as unknown as RealTestMetrics;
    const manual = "Partie manuelle : depuis un second compte Vinted de l'équipe, écrivez à l'annonce de test (« Bonjour, toujours disponible ? »), puis relancez une batterie ; ou indiquez une conversation de test au lancement.";
    if (r.conversationKnown === false) return warn("La conversation de test indiquée est inconnue de Selio : la messagerie du compte n'a pas encore été lue.", metrics, manual);
    if (r.jobsCreated === 0) return warn(`Aucune réponse automatique depuis le début du scénario (${r.inboxReads} lecture(s) de la messagerie, ${r.conversations} conversation(s)).`, metrics, manual);
    return ok(`${r.jobsCreated} réponse(s) préparée(s) par les règles : ${r.sent} envoyée(s), ${r.queued} en file, ${r.awaitingApproval} à valider (${r.inboxReads} lecture(s) de la messagerie). Textes non enregistrés ici.`, metrics);
  } });
  add({ key: "scenario.catalog", category: "scenario", vinted: true, phase: 2, name: "Scénario : Track et Bot retrouvent l'annonce", timeoutMs: 3 * 60_000, run: async (c) => {
    const gate = (await scenarioGate()) ?? needsPublished();
    if (gate) return gate;
    const r = await scenario!.catalog(c.signal);
    if (r.kind === "ok") {
      const metrics = { ms: r.ms, items: r.items, seen: r.seen, adapterVersion: r.adapterVersion, found: r.found ?? null };
      const where = r.found === true ? "l'annonce de test est dans les résultats" : r.found === false ? "l'annonce de test n'apparaît pas (encore) dans la première page" : "présence de l'annonce non vérifiable";
      return (r.found === false ? warn : ok)(`${r.seen} annonce(s) lues en ${sec(r.ms)} : ${where}.`, metrics);
    }
    if (r.kind === "skipped") return skip(r.reason, r.hint);
    if (r.kind === "signal") return { ...fail(`Vinted a affiché un ${SIGNAL_LABELS[r.signal]} sur le catalogue : Track mis en pause, rien n'est retenté.`, { signal: r.signal, ms: r.ms }), signal: r.signal };
    if (r.kind === "page_changed") return fail(`Page du catalogue non reconnue (adaptateur ${r.adapterVersion}).`, { ms: r.ms, missing: r.missing.length });
    return fail(`Lecture du catalogue en échec : ${r.message}`, { code: r.code, ms: r.ms });
  } });
  add({ key: "scenario.cleanup", category: "scenario", vinted: true, phase: 2, name: "Scénario : suppression de l'annonce de test", timeoutMs: 12 * 60_000, run: async (c) => {
    if (!sc) return skip(notAsked);
    if (!sc.cleanup) return skip("Suppression non demandée : supprimez l'annonce de test à la main sur Vinted.", "Vinted › votre dressing › l'annonce « Test Selio » › Supprimer.");
    const gate = await scenarioGate();
    if (gate) return gate;
    const r = await scenario!.cleanup(c.signal);
    return cloudOutcome(r, { label: "la suppression", done: (_d, ms) => ok(`Annonce de test supprimée sur Vinted${ms !== null ? ` en ${sec(ms)}` : ""} et article archivé dans Selio.`, { ms }) });
  } });
  return steps;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Libellé lisible d'un code du Cloud (code d'exécution ou raison d'une tâche écartée). */
export function cloudCodeLabel(code: string): string {
  return CLOUD_RUN_CODE_LABELS[code as CloudRunCode] ?? CLOUD_SKIP_REASON_LABELS[code as CloudSkipReason] ?? code;
}

// ---------------------------------------------------------------- exécution d'une batterie (worker)

export function dbStore(services: Services): RealTestStore {
  return {
    addSteps: (runId, steps) => services.db.withGlobal(async (tx) => {
      await repos.realTests.addSteps(tx, runId, steps);
    }),
    updateStep: (runId, key, patch) => services.db.withGlobal((tx) => repos.realTests.updateStep(tx, runId, key, patch)),
  };
}

export interface RunBatteryOptions {
  /** Sondes construites pour cette batterie (le worker : `serviceProbes`). */
  probes: (run: RealTestRunView, scenario: ScenarioState | null) => RealTestProbes;
  flags: BatteryFlags;
  signal?: AbortSignal;
  /** Durée maximale d'une phase (ms) ; REAL_TESTS_MAX_MS par défaut. */
  maxMs?: number;
}

export interface RunBatteryResult {
  status: RealTestRunView["status"];
  summary: RealTestSummary;
  /** Scénario complet : seconde phase prévue à cette heure (le worker met une tâche différée). */
  resumeAt: string | null;
}

async function loadBattery(services: Services, run: RealTestRunView, opts: RunBatteryOptions): Promise<{ battery: RealTestStepDef[]; scenario: ScenarioState | null }> {
  const stored = await services.db.withGlobal((tx) => repos.realTests.state(tx, run.id));
  const scenario = scenarioFromStored(stored?.state?.scenario);
  const battery = buildBattery({ id: run.id, connectionId: run.connectionId, options: launchFromStored(stored?.options ?? {}), scenario }, opts.probes(run, scenario), opts.flags);
  return { battery, scenario };
}

async function finishRun(services: Services, run: RealTestRunView, res: RunStepsResult, scenario: ScenarioState | null): Promise<RunBatteryResult> {
  const steps = await services.db.withGlobal((tx) => repos.realTests.steps(tx, run.id));
  const summary = summarizeRealTestSteps(steps);
  const status = res.aborted ? "interrupted" : "done";
  if (scenario) await services.db.withGlobal((tx) => repos.realTests.setState(tx, run.id, { scenario: scenarioToStored({ ...scenario, vintedStop: res.vintedStop }) }));
  await services.db.withGlobal((tx) => repos.realTests.finish(tx, run.id, { status, summary, error: res.aborted ? "Worker arrêté pendant la batterie." : res.timedOut ? `Délai global de ${REAL_TESTS_MAX_MINUTES} min dépassé.` : null, at: services.now().toISOString() }));
  if (run.orgId) {
    await services.db.withOrg(run.orgId, (tx) => repos.audit.add(tx, { actorUserId: run.requestedBy, action: "admin.real_tests.finished", targetType: "real_test_run", targetId: run.id, meta: { ok: summary.ok, warning: summary.warning, fail: summary.fail, skipped: summary.skipped, vintedStopped: res.vintedStop?.signal ?? null, status } })).catch(() => undefined);
  }
  return { status, summary, resumeAt: null };
}

/**
 * Exécute la batterie `runId` (worker). Rien si elle n'est plus « en file » (déjà prise, interrompue). Enregistre
 * toutes les étapes d'avance, déroule la première phase, puis : bilan et audit ; ou, si le scénario complet a publié
 * son annonce, reprise prévue après le délai de modification (la batterie reste « en cours »).
 */
export async function runBattery(services: Services, runId: string, opts: RunBatteryOptions): Promise<RunBatteryResult | null> {
  const startedAt = services.now();
  const run = await services.db.withGlobal((tx) => repos.realTests.start(tx, runId, startedAt.toISOString()));
  if (!run) return null;
  const store = dbStore(services);
  try {
    const { battery, scenario } = await loadBattery(services, run, opts);
    await store.addSteps(run.id, battery.map((s, i) => ({ key: s.key, category: s.category, name: s.name, position: i })));
    const deadline = startedAt.getTime() + (opts.maxMs ?? REAL_TESTS_MAX_MS);
    const res = await runSteps(run.id, battery.filter((s) => s.phase !== 2), store, { now: () => services.now(), deadline, signal: opts.signal });
    if (scenario?.published && !res.aborted && !res.vintedStop) {
      const resumeAt = new Date(services.now().getTime() + scenario.editDelayMinutes * 60_000).toISOString();
      await services.db.withGlobal(async (tx) => {
        await repos.realTests.setState(tx, run.id, { scenario: scenarioToStored(scenario) });
        await repos.realTests.scheduleResume(tx, run.id, resumeAt);
      });
      const steps = await services.db.withGlobal((tx) => repos.realTests.steps(tx, run.id));
      return { status: "running", summary: summarizeRealTestSteps(steps), resumeAt };
    }
    // Pas de seconde phase (scénario non demandé, non publié, ou arrêté par Vinted) : ses étapes sont closes tout de suite.
    const rest = await runSteps(run.id, battery.filter((s) => s.phase === 2), store, { now: () => services.now(), deadline: Math.max(deadline, services.now().getTime() + 15 * 60_000), signal: opts.signal, initialVintedStop: res.vintedStop });
    return await finishRun(services, run, { ...rest, timedOut: res.timedOut || rest.timedOut, aborted: res.aborted || rest.aborted }, scenario);
  } catch (err) {
    await services.db.withGlobal((tx) => repos.realTests.finish(tx, run.id, { status: "failed", summary: null, error: errorText(err), at: services.now().toISOString() })).catch(() => undefined);
    throw err;
  }
}

/** Seconde phase du scénario complet (après le délai) : modification, réponses, Track / Bot, suppression, bilan. */
export async function resumeBattery(services: Services, runId: string, opts: RunBatteryOptions): Promise<RunBatteryResult | null> {
  const now = services.now();
  const run = await services.db.withGlobal((tx) => repos.realTests.takeResume(tx, runId, now.toISOString()));
  if (!run) return null;
  try {
    const { battery, scenario } = await loadBattery(services, run, opts);
    const res = await runSteps(run.id, battery.filter((s) => s.phase === 2), dbStore(services), { now: () => services.now(), deadline: now.getTime() + (opts.maxMs ?? REAL_TESTS_MAX_MS), signal: opts.signal, initialVintedStop: scenario?.vintedStop ?? null });
    return await finishRun(services, run, res, scenario);
  } catch (err) {
    await services.db.withGlobal((tx) => repos.realTests.finish(tx, run.id, { status: "failed", summary: null, error: errorText(err), at: services.now().toISOString() })).catch(() => undefined);
    throw err;
  }
}

/**
 * Options gardées en base → options de la batterie. Le message de test et la republication portent leur
 * référence Vinted (un numéro) et l'autorisation donnée au lancement ; aucun texte.
 */
export function launchFromStored(raw: Record<string, unknown>): RealTestsLaunch {
  const searchText = typeof raw.searchText === "string" && raw.searchText.trim().length >= 2 ? raw.searchText.trim().slice(0, 60) : "jean levis 501";
  const ref = (v: unknown) => (typeof v === "string" && /^\d{1,20}$/.test(v) ? v : null);
  const msgRef = typeof raw.conversationRef === "string" && VINTED_CONVERSATION_REF.test(raw.conversationRef) ? raw.conversationRef : null;
  const listRef = ref(raw.listingRef);
  return {
    connectionId: null,
    clientOrgId: typeof raw.clientOrgId === "string" ? raw.clientOrgId : null,
    searchText,
    sendMessage: raw.sendMessage === true && raw.sendMessageAuthorized === true && msgRef ? { conversationRef: msgRef, authorized: true } : null,
    republish: raw.republish === true && raw.republishAuthorized === true && listRef ? { listingRef: listRef, authorized: true } : null,
    // Les photos du scénario ne sont jamais gardées avec la batterie : elles sont sur l'article de test.
    scenario: null,
  };
}

// ---------------------------------------------------------------- API (Selio Admin)

function requireRealTests(ctx: OrgContext): void {
  requireOperatorCapability(ctx, "admin.real_tests");
}

/** Comptes Vinted proposés : organisation de l'opérateur, puis organisations de test désignées. */
export async function listTeamAccounts(ctx: OrgContext, orgIds: readonly string[] = teamOrgIds(ctx.services, ctx.orgId), client = false): Promise<RealTestAccountView[]> {
  const out: RealTestAccountView[] = [];
  for (const orgId of orgIds) {
    const org = await ctx.services.db.withGlobal((tx) => tx.maybeOne<{ id: string; name: string }>("select id, name from organizations where id = $1", [orgId]));
    if (!org) continue;
    const rows = await ctx.services.db.withOrg(orgId, async (tx) => {
      const connections = (await repos.connections.list(tx)).filter((c) => c.provider === "vinted" && c.status !== "disconnected");
      const cloud = new Map((await repos.cloudAccounts.list(tx)).map((a) => [a.connectionId, a]));
      const autos = new Map((await repos.extensionAutos.list(tx)).map((a) => [a.connectionId, a]));
      return connections.map((c): RealTestAccountView => {
        const a = cloud.get(c.id);
        const e = autos.get(c.id);
        const seen = (c.config as Record<string, unknown>).extensionLastSeenAt;
        return {
          connectionId: c.id, label: c.label, orgId, orgName: org.name, usage: c.usage, ownOrg: orgId === ctx.orgId, ...(client ? { client: true } : {}),
          cloud: a ? { status: a.status, hasSession: a.hasSession } : null,
          extension: { lastSeenAt: typeof seen === "string" ? seen : null, fullAuto: e?.enabled ?? false, deviceBound: !!e?.enabled && !!e.deviceId },
        };
      });
    });
    out.push(...rows);
  }
  return out;
}

/**
 * Comptes Vinted des CLIENTS (organisations hors équipe), pour tester sur le compte d'un client qui a donné son accord :
 * recherche sur le nom de l'organisation ou du compte, 30 comptes au plus. Réservé aux opérateurs techniques.
 */
export async function listClientAccounts(ctx: OrgContext, query: string): Promise<RealTestAccountView[]> {
  requireRealTests(ctx);
  const team = new Set(teamOrgIds(ctx.services, ctx.orgId));
  const q = query.trim().toLowerCase().slice(0, 60);
  const orgs = await ctx.services.db.withGlobal((tx) => tx.query<{ id: string; name: string }>("select id, name from organizations order by created_at desc limit 500"));
  const clientOrgs = orgs.filter((o) => !team.has(o.id));
  const accounts = await listTeamAccounts(ctx, clientOrgs.map((o) => o.id), true);
  return accounts.filter((a) => !q || a.orgName.toLowerCase().includes(q) || a.label.toLowerCase().includes(q)).slice(0, 30);
}

/** Ferme les batteries abandonnées (worker arrêté pendant la batterie). */
async function interruptStale(services: Services): Promise<void> {
  const now = services.now();
  await services.db.withGlobal((tx) => repos.realTests.interruptStale(tx, new Date(now.getTime() - REAL_TESTS_MAX_MS - STALE_MARGIN_MS).toISOString(), now.toISOString()));
}

export async function overview(ctx: OrgContext, flags: { heavyActions: boolean; trackLive: boolean; cloudEnabled: boolean }): Promise<RealTestsOverview> {
  requireRealTests(ctx);
  await interruptStale(ctx.services);
  const [accounts, runs, active] = await Promise.all([
    listTeamAccounts(ctx),
    ctx.services.db.withGlobal((tx) => repos.realTests.list(tx, REAL_TESTS_HISTORY)),
    ctx.services.db.withGlobal((tx) => repos.realTests.active(tx)),
  ]);
  return {
    accounts,
    config: { ...flags, designatedOrgs: ctx.services.config?.realTestsOrgIds?.length ?? 0, maxMinutes: REAL_TESTS_MAX_MINUTES },
    active,
    runs,
  };
}

export async function getRun(ctx: OrgContext, id: string): Promise<RealTestRunView & { steps: RealTestStepView[] }> {
  requireRealTests(ctx);
  const run = await ctx.services.db.withGlobal(async (tx) => {
    const r = await repos.realTests.byId(tx, id);
    return r ? { ...r, steps: await repos.realTests.steps(tx, id) } : null;
  });
  if (!run) throw new AppError("not_found", "Batterie de tests introuvable.", 404);
  return run;
}

export interface LaunchDeps {
  /** Met la batterie dans la file du worker ; lève si Redis est injoignable. */
  enqueue: (runId: string) => Promise<void>;
}

/**
 * Lance une batterie : compte de test de l'équipe seulement, actions réelles seulement avec leur case cochée,
 * une seule batterie à la fois (409 sinon). Audit dans l'organisation de l'opérateur.
 */
export async function launch(ctx: OrgContext, raw: unknown, deps: LaunchDeps): Promise<RealTestRunView> {
  requireRealTests(ctx);
  const parsed = realTestsLaunchInput.safeParse(raw ?? {});
  if (!parsed.success) throw validationError("Lancement refusé", parsed.error);
  const input = parsed.data;
  let found: RealTestAccountView | null = null;
  if (input.connectionId && input.clientOrgId) {
    // Compte d'un client : accord confirmé obligatoire, organisation hors équipe.
    if (input.clientConsent !== true) throw new AppError("validation", "Cochez l'accord du client pour tester sur son compte.", 400);
    if (teamOrgIds(ctx.services, ctx.orgId).includes(input.clientOrgId)) throw new AppError("validation", "Ce compte est un compte de l'équipe : choisissez-le dans la liste des comptes de test.", 400);
    const accounts = await listTeamAccounts(ctx, [input.clientOrgId], true);
    found = accounts.find((a) => a.connectionId === input.connectionId) ?? null;
    if (!found) throw new AppError("not_found", "Compte du client introuvable.", 404);
    if ((input.scenario || input.sendMessage || input.republish) && found.usage === "personal") throw new AppError("validation", "Compte « Perso » : jamais utilisé pour une action réelle.", 400);
  } else if (input.connectionId) {
    const accounts = await listTeamAccounts(ctx);
    found = accounts.find((a) => a.connectionId === input.connectionId) ?? null;
    if (!found) throw new AppError("forbidden", "Ce compte Vinted n'appartient pas à l'équipe (organisation de l'opérateur ou organisation de test désignée) : aucun test n'est lancé dessus.", 403);
    if ((input.scenario || input.sendMessage || input.republish) && found.usage === "personal") throw new AppError("validation", "Compte « Perso » : jamais utilisé pour une action réelle. Choisissez un compte Vente de l'équipe.", 400);
  } else if (input.sendMessage || input.republish || input.scenario) {
    throw new AppError("validation", "Choisissez le compte Vinted de test pour une action réelle.", 400);
  }
  const label = found?.label ?? null;
  await interruptStale(ctx.services);
  const nowIso = ctx.services.now().toISOString();
  const stored = {
    searchText: input.searchText,
    sendMessage: input.sendMessage !== null,
    republish: input.republish !== null,
    ...(input.sendMessage ? { conversationRef: input.sendMessage.conversationRef, sendMessageAuthorized: true } : {}),
    ...(input.republish ? { listingRef: input.republish.listingRef, republishAuthorized: true } : {}),
    ...(input.scenario ? { scenario: true, editDelayMinutes: input.scenario.editDelayMinutes, cleanup: input.scenario.cleanup } : {}),
    ...(input.clientOrgId && found ? { clientOrgId: input.clientOrgId } : {}),
  };
  // Scénario complet : l'article de test est créé tout de suite dans l'organisation du compte de test, avec les
  // photos de l'opérateur (mêmes contrôles que toute photo d'article) ; la batterie ne garde que son identifiant.
  let scenarioState: ScenarioState | null = null;
  if (input.scenario && found) {
    const itemCtx: OrgContext = { ...ctx, orgId: found.orgId, role: "owner" };
    const item = await ctx.services.db.withOrg(found.orgId, (tx) => createItemTx(itemCtx, tx, {
      title: "Test Selio (scénario, à supprimer)", description: "", status: "in_stock", connectionId: found!.connectionId,
      photos: input.scenario!.photos.map((url, i) => ({ id: `essai-${i + 1}`, url, alt: `Photo ${i + 1}`, position: i })),
      tags: ["test-selio"],
    }, "Tests réels : article du scénario complet"));
    scenarioState = { ...emptyScenarioState(), itemId: item.id, orgId: found.orgId, startedAt: nowIso, editDelayMinutes: input.scenario.editDelayMinutes, replyConversationRef: input.scenario.replyConversationRef, cleanup: input.scenario.cleanup };
  }
  let run: RealTestRunView;
  try {
    run = await ctx.services.db.withGlobal((tx) => repos.realTests.createRun(tx, { orgId: ctx.orgId, requestedBy: ctx.userId, connectionId: input.connectionId, connectionLabel: label, options: stored as never, ...(scenarioState ? { state: { scenario: scenarioToStored(scenarioState) } } : {}), createdAt: nowIso }));
  } catch (err) {
    if ((err as { code?: string }).code === "conflict") throw new AppError("real_tests_running", "Une batterie est déjà en cours : attendez sa fin avant d'en lancer une autre.", 409);
    throw err;
  }
  await ctx.services.db.withOrg(ctx.orgId, (tx) => repos.audit.add(tx, { actorUserId: ctx.userId, action: "admin.real_tests.started", targetType: "real_test_run", targetId: run.id, meta: { account: input.connectionId !== null, clientAccount: input.clientOrgId !== null, clientConsent: input.clientConsent === true, sendMessage: input.sendMessage !== null, republish: input.republish !== null, scenario: input.scenario !== null }, ip: ctx.ip }));
  try {
    await deps.enqueue(run.id);
  } catch (err) {
    await ctx.services.db.withGlobal((tx) => repos.realTests.finish(tx, run.id, { status: "failed", summary: null, error: "Le worker est injoignable (file de tâches indisponible).", at: ctx.services.now().toISOString() }));
    throw err instanceof AppError ? err : new AppError("worker_unavailable", "Le worker est injoignable (Redis) : la batterie n'a pas pu être lancée.", 503);
  }
  return run;
}

/** Arrêt d'une batterie par l'opérateur (scénario en attente de reprise compris) : étapes restantes ignorées. */
export async function cancel(ctx: OrgContext, id: string): Promise<RealTestRunView> {
  requireRealTests(ctx);
  const done = await ctx.services.db.withGlobal((tx) => repos.realTests.cancel(tx, id, ctx.services.now().toISOString()));
  if (!done) throw new AppError("conflict", "Cette batterie n'est plus en cours.", 409);
  await ctx.services.db.withOrg(ctx.orgId, (tx) => repos.audit.add(tx, { actorUserId: ctx.userId, action: "admin.real_tests.cancelled", targetType: "real_test_run", targetId: id, ip: ctx.ip }));
  return (await ctx.services.db.withGlobal((tx) => repos.realTests.byId(tx, id)))!;
}
