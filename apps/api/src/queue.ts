import { Queue, type QueueOptions } from "bullmq";
import IORedis from "ioredis";
import type { QueueStats } from "@selio/core";

/**
 * « selio-cloud-login » : fenêtres de connexion du Cloud, ouvertes par le worker (job ajouté au POST login).
 * « selio-radar » : reprise d'un achat Radar Auto après la validation 3-D Secure du client (le navigateur
 * tenu ouvert vit dans le worker ; job ajouté au POST /api/purchases/:id/resume).
 */
export const QUEUE_NAMES = ["selio-automation", "selio-sync", "selio-maintenance", "selio-cloud-login", "selio-radar"] as const;

/**
 * File de maintenance du worker et entraînement du modèle de prix demandé par un opérateur (même nom que le
 * planning hebdomadaire dans apps/worker/src/config.ts, à garder aligné).
 */
export const MAINTENANCE_QUEUE = "selio-maintenance";
export const PRICING_TRAIN_JOB = "pricing.train";
/** Tests réels de Selio Admin (même nom dans apps/worker/src/real-tests.ts, à garder aligné). */
export const REAL_TESTS_RUN_JOB = "realtests.run";

/** File et job de reprise 3-D Secure (mêmes noms dans apps/worker/src/radar.ts, à garder alignés). */
export const RADAR_QUEUE = "selio-radar";
export const RADAR_RESUME_JOB = "radar.resume";

export interface QueueHandle {
  connection: IORedis | null;
  queues: Map<string, Queue>;
  stats: () => Promise<QueueStats[]>;
  ping: () => Promise<number | null>;
  close: () => Promise<void>;
}

/** Connexion Redis optionnelle : sans REDIS_URL, l'API fonctionne en mode inline (pas de worker). */
export function createQueues(redisUrl: string | undefined, logger: { warn: (m: string) => void }): QueueHandle {
  if (!redisUrl) {
    return { connection: null, queues: new Map(), stats: async () => QUEUE_NAMES.map((name) => ({ name, waiting: 0, active: 0, failed: 0, completed: 0, paused: true })), ping: async () => null, close: async () => {} };
  }
  const connection = new IORedis(redisUrl, { maxRetriesPerRequest: null, lazyConnect: true, enableOfflineQueue: false });
  connection.on("error", (e) => logger.warn(`redis : ${e.message}`));
  const opts: QueueOptions = { connection };
  const queues = new Map(QUEUE_NAMES.map((n) => [n, new Queue(n, opts)]));
  return {
    connection,
    queues,
    stats: async () => {
      const out: QueueStats[] = [];
      for (const [name, q] of queues) {
        try {
          const c = await q.getJobCounts("waiting", "active", "failed", "completed", "delayed");
          out.push({ name, waiting: (c.waiting ?? 0) + (c.delayed ?? 0), active: c.active ?? 0, failed: c.failed ?? 0, completed: c.completed ?? 0, paused: await q.isPaused() });
        } catch {
          out.push({ name, waiting: 0, active: 0, failed: 0, completed: 0, paused: true });
        }
      }
      return out;
    },
    ping: async () => {
      const started = Date.now();
      if (connection.status === "wait") await connection.connect();
      await connection.ping();
      return Date.now() - started;
    },
    close: async () => {
      for (const q of queues.values()) await q.close();
      connection.disconnect();
    },
  };
}
