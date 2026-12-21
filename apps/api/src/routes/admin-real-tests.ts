import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Queue } from "bullmq";
import { realTests } from "@selio/core";
import { REAL_TESTS_RUN_JOB } from "../queue";

/**
 * Selio Admin › Tests réels : batterie de vérifications de bout en bout, exécutée par le worker (file
 * « selio-maintenance », tâche « realtests.run »). Opérateur technique seulement (droit `admin.real_tests`, garde
 * dans @selio/core). Une batterie à la fois ; le corps du lancement peut porter les photos du scénario complet.
 */

const perUser = (prefix: string, max: number, timeWindow: string) => ({
  rateLimit: { max, timeWindow, keyGenerator: (req: FastifyRequest) => (req.orgCtx ? `${prefix}:${req.orgCtx.userId}` : `${prefix}-ip:${req.ip}`) },
});

type WithId = { Params: { id: string } };

export default async function adminRealTestsRoutes(app: FastifyInstance, opts: { maintenanceQueue: Pick<Queue, "add"> | null; flags: { heavyActions: boolean; trackLive: boolean; cloudEnabled: boolean } }) {
  app.get("/api/admin/real-tests", async (req, reply) => {
    reply.header("cache-control", "no-store");
    return realTests.overview(app.requireCtx(req), opts.flags);
  });
  // Comptes Vinted des clients (accord du client confirmé au lancement) : recherche par nom.
  app.get("/api/admin/real-tests/client-accounts", async (req, reply) => {
    reply.header("cache-control", "no-store");
    return realTests.listClientAccounts(app.requireCtx(req), String((req.query as { q?: unknown }).q ?? ""));
  });
  app.get<WithId>("/api/admin/real-tests/:id", async (req, reply) => {
    reply.header("cache-control", "no-store");
    return realTests.getRun(app.requireCtx(req), req.params.id);
  });
  // 8 photos réduites du scénario complet au plus (≈ 2 Mo chacune en data URL).
  app.post("/api/admin/real-tests", { bodyLimit: 20 * 1024 * 1024, config: perUser("admin-real-tests", 6, "10 minutes") }, async (req, reply) => {
    const run = await realTests.launch(app.requireCtx(req), req.body ?? {}, {
      enqueue: async (runId) => {
        if (!opts.maintenanceQueue) throw new Error("file absente");
        await opts.maintenanceQueue.add(REAL_TESTS_RUN_JOB, { runId }, { jobId: `realtests-${runId}`, attempts: 1, removeOnComplete: true, removeOnFail: true });
      },
    });
    reply.status(202);
    return run;
  });
  app.post<WithId>("/api/admin/real-tests/:id/cancel", { config: perUser("admin-real-tests-cancel", 20, "1 minute") }, async (req) => realTests.cancel(app.requireCtx(req), req.params.id));
}
