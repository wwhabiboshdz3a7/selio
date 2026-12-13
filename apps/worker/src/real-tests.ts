import { mkdir, statfs, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { Queue } from "bullmq";
import { buildSearchUrl } from "@selio/connectors/vinted-adapter";
import { loadPaymentConfig, resolvePaymentMode } from "@selio/connectors";
import { LATEST_MIGRATION, repos } from "@selio/db";
import { realTestProbes, realTests, type CloudExecutor, type RealTestCatalogRead, type RealTestPaymentSummary, type RealTestWorkerDeps, type Services } from "@selio/core";
import type { RadarReadResult, RadarReader as BrowserRadarReader } from "@selio/cloud";
import { StorageObjectStore, type StorageClient } from "@selio/storage";
import type { PageRateLimiter } from "./radar";
import type { TaskLogger } from "./tasks";

/**
 * Tests réels de Selio Admin côté worker : tâche « realtests.run » (batterie lancée par l'API) et « realtests.resume »
 * (seconde phase du scénario complet, différée). La batterie tourne hors de la file (une à la fois) : la file
 * de maintenance n'est jamais bloquée, le Cloud et Track continuent leurs passages pendant ce temps.
 */

export const REAL_TESTS_RUN_JOB = "realtests.run";
export const REAL_TESTS_RESUME_JOB = "realtests.resume";

/** Signal de Vinted d'une lecture du catalogue (lecteur de @selio/cloud). */
const SIGNALS = new Set(["captcha", "warning", "blocked", "rate_limited"]);

/** Résultat du lecteur → lecture brute des tests réels (aucun titre, aucun pseudo : des comptes et des références). */
export function toCatalogRead(r: RadarReadResult): RealTestCatalogRead {
  const code = r.blocked?.code ?? null;
  const outcome = r.outcome === "ok" || r.outcome === "blocked" || r.outcome === "page_changed" || r.outcome === "timeout" || r.outcome === "unavailable" || r.outcome === "not_logged_in" ? r.outcome : "error";
  return {
    outcome,
    seen: r.seenCount,
    items: r.items.length,
    refs: r.items.map((i) => i.externalRef).filter((x): x is string => typeof x === "string"),
    adapterVersion: r.adapterVersion,
    missing: r.missing,
    warnings: r.warnings.length,
    signal: code && SIGNALS.has(code) ? (code as RealTestCatalogRead["signal"]) : null,
    durationMs: r.durationMs,
    launched: r.launched,
    message: r.message,
  };
}

/** Une place dans les plafonds de pages (Track et machine), en attendant au plus `maxWaitMs`. */
async function takePage(limiters: PageRateLimiter[], maxWaitMs: number, signal: AbortSignal): Promise<boolean> {
  const t0 = Date.now();
  for (;;) {
    const now = new Date();
    const wait = Math.max(...limiters.map((l) => l.msUntilFree(now)));
    if (wait === 0) {
      for (const l of limiters) l.tryTake(now);
      return true;
    }
    if (Date.now() - t0 + wait > maxWaitMs || signal.aborted) return false;
    await new Promise((r) => setTimeout(r, Math.min(wait, 5_000)));
  }
}

export interface RealTestsWorkerEnv {
  PUBLIC_API_URL: string;
  PUBLIC_WEB_URL: string;
  TRACK_LIVE_ENABLED: boolean;
  CLOUD_HEAVY_ACTIONS: boolean;
}

export interface RealTestsDepsInput {
  env: RealTestsWorkerEnv;
  processEnv: Record<string, string | undefined>;
  redisPing: () => Promise<number>;
  storage: StorageClient | null;
  executor: CloudExecutor | null;
  /** Lecteur des pages publiques (null : navigateur du Cloud indisponible). */
  reader: Pick<BrowserRadarReader, "readSearch"> | null;
  limiters: PageRateLimiter[];
}

export function paymentSummary(env: Record<string, string | undefined>): RealTestPaymentSummary {
  try {
    const cfg = loadPaymentConfig(env);
    const mode = resolvePaymentMode(env, cfg);
    return { configured: cfg !== null, mode: cfg ? (cfg.mode === "live" ? "live" : "test") : null, webhookSecret: !!cfg?.webhookSecret, liveAllowed: !!cfg?.liveAllowed, paymentMode: mode === "simulated" ? "simulated" : "stripe" };
  } catch (err) {
    return { configured: false, mode: null, webhookSecret: false, liveAllowed: false, paymentMode: "simulated", error: err instanceof Error ? err.message : "configuration illisible" };
  }
}

export function realTestsDeps(input: RealTestsDepsInput): RealTestWorkerDeps {
  const { env, processEnv } = input;
  const storageDir = processEnv.STORAGE_LOCAL_DIR?.trim() || null;
  const storage = input.storage;
  const store = storage ? new StorageObjectStore(storage) : null;
  const groqKey = processEnv.GROQ_API_KEY?.trim();
  const reader = input.reader;
  return {
    apiUrl: env.PUBLIC_API_URL,
    publicWebUrl: env.PUBLIC_WEB_URL,
    redisPing: input.redisPing,
    latestMigration: LATEST_MIGRATION,
    disk: async () => {
      if (!storage) return null;
      if (!storage.isLocal || !storageDir) return { kind: "s3" };
      const s = await statfs(storageDir);
      return { kind: "local", freeBytes: Number(s.bavail) * Number(s.bsize), totalBytes: Number(s.blocks) * Number(s.bsize) };
    },
    storage: storage && store ? {
      kind: storage.isLocal ? "local" : "s3",
      put: async (key, data, contentType) => {
        if (storage.isLocal) {
          const path = storage.localPath(key);
          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, data);
          return;
        }
        const up = storage.presignUpload({ key, contentType, contentLength: data.length });
        const res = await fetch(up.url, { method: "PUT", headers: up.headers, body: Buffer.from(data), redirect: "error", signal: AbortSignal.timeout(15_000) });
        await res.body?.cancel().catch(() => undefined);
        if (!res.ok) throw new Error(`stockage : envoi refusé (HTTP ${res.status})`);
      },
      read: async (key) => (await store.read(key)).data,
      delete: (key) => store.delete(key),
    } : null,
    payment: paymentSummary(processEnv),
    groq: groqKey ? { apiKey: groqKey, model: processEnv.WEB_SEARCH_MODEL?.trim() || "openai/gpt-oss-120b", baseUrl: processEnv.WEB_SEARCH_BASE_URL?.trim() || "https://api.groq.com/openai/v1" } : null,
    executor: input.executor,
    catalog: !env.TRACK_LIVE_ENABLED
      ? { closed: "Lecture en direct de Track fermée (TRACK_LIVE_ENABLED=false) : aucune page lue." }
      : !reader
        ? { closed: "Navigateur du Cloud indisponible sur ce worker (CLOUD_ENABLED=false ou Chromium absent) : aucune page lue." }
        : {
            read: async (url, signal) => {
              if (!(await takePage(input.limiters, 60_000, signal))) {
                return { outcome: "unavailable", seen: 0, items: 0, refs: [], adapterVersion: "", missing: [], warnings: 0, signal: null, durationMs: 0, launched: false, message: "plafond de pages par minute atteint" };
              }
              return toCatalogRead(await reader.readSearch({ session: null, publicPage: true, url }));
            },
          },
    searchUrl: (text) => buildSearchUrl({ keywords: [text], maxPriceCents: 100_000 }, { host: "www.vinted.fr" }),
    heavyActions: env.CLOUD_HEAVY_ACTIONS,
  };
}

/**
 * Exécuteur des batteries dans le worker : au plus une à la fois dans ce processus (la base en garantit une seule
 * au total), arrêt propre (les étapes restantes sont ignorées), reprise différée du scénario complet.
 */
export class RealTestsRunner {
  private current: Promise<unknown> | null = null;
  private readonly abort = new AbortController();

  constructor(
    private readonly services: Services,
    private readonly deps: () => RealTestWorkerDeps,
    private readonly log: TaskLogger,
    private readonly queue: Pick<Queue, "add"> | null,
  ) {}

  private options(services: Services) {
    return {
      flags: { heavyActions: this.deps().heavyActions },
      signal: this.abort.signal,
      probes: (run: Parameters<typeof realTestProbes>[1], scenario: Parameters<typeof realTestProbes>[3]["scenario"]) => {
        const deps = this.deps();
        return realTestProbes(services, run, deps, { operatorEmail: run.requestedBy ? operatorEmails.get(run.id) ?? null : null, scenario });
      },
    };
  }

  private start(kind: "run" | "resume", runId: string): { started: boolean } {
    if (this.abort.signal.aborted) return { started: false };
    // Une batterie se termine encore dans ce processus : celle-ci démarre juste après (la base n'en laisse qu'une active).
    if (this.current) {
      void this.current.then(() => this.start(kind, runId));
      return { started: false };
    }
    const task = (async () => {
      const run = await this.services.db.withGlobal((tx) => repos.realTests.byId(tx, runId));
      if (run?.requestedBy) {
        const user = await this.services.db.withGlobal((tx) => repos.users.byId(tx, run.requestedBy!)).catch(() => null);
        if (user) operatorEmails.set(runId, user.email);
      }
      const res = kind === "run" ? await realTests.runBattery(this.services, runId, this.options(this.services)) : await realTests.resumeBattery(this.services, runId, this.options(this.services));
      operatorEmails.delete(runId);
      if (res?.resumeAt && this.queue) {
        const delay = Math.max(0, new Date(res.resumeAt).getTime() - Date.now());
        await this.queue.add(REAL_TESTS_RESUME_JOB, { runId }, { jobId: `realtests-resume-${runId}`, delay, attempts: 1, removeOnComplete: true, removeOnFail: true });
      }
      this.log.info({ runId, kind, status: res?.status ?? "ignorée", ok: res?.summary.ok, warning: res?.summary.warning, fail: res?.summary.fail, skipped: res?.summary.skipped, resumeAt: res?.resumeAt ?? null }, "tests réels : batterie");
    })()
      .catch((err: unknown) => this.log.error({ runId, error: err instanceof Error ? err.name : "Error" }, "tests réels : batterie en échec"))
      .finally(() => {
        this.current = null;
      });
    this.current = task;
    return { started: true };
  }

  trigger(runId: string) {
    return this.start("run", runId);
  }

  resume(runId: string) {
    return this.start("resume", runId);
  }

  stop(): void {
    this.abort.abort();
  }

  async drain(timeoutMs: number): Promise<void> {
    if (!this.current) return;
    await Promise.race([this.current, new Promise((r) => setTimeout(r, timeoutMs))]);
  }
}

/** Adresse de l'opérateur d'une batterie en cours (destinataire de l'e-mail de test), en mémoire seulement. */
const operatorEmails = new Map<string, string>();
