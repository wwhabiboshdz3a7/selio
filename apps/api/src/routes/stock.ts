import type { FastifyInstance } from "fastify";
import { stockAutopilot } from "@selio/core";

/**
 * Gestion de stock intelligente : réglages et état (GET, PATCH), journal filtrable (GET events), passage à la demande
 * (POST run). Écriture réservée au rôle « automations.write » ; le passage ne fait rien sur Vinted tant que les actions
 * lourdes ne sont pas ouvertes par le serveur (les décisions restent « En attente »).
 */
export default async function stockRoutes(app: FastifyInstance) {
  app.get("/api/stock-autopilot", async (req) => stockAutopilot.getOverview(app.requireCtx(req)));
  app.patch("/api/stock-autopilot", async (req) => stockAutopilot.updateSettings(app.requireCtx(req), req.body));
  app.get("/api/stock-autopilot/events", async (req) => stockAutopilot.listEvents(app.requireCtx(req), req.query));
  app.post("/api/stock-autopilot/run", { config: { doubleSubmit: true } }, async (req) => stockAutopilot.runNow(app.requireCtx(req)));
}
