import type { FastifyInstance } from "fastify";
import { help } from "@selio/core";
import { readTask, startTask, wantsBackground } from "../lib/background-tasks";

/**
 * Assistant d'aide. Décision (docs/DECISIONS.md, D16) : la route exige une session.
 * La vitrine publique ne l'appelle pas : elle répond par recherche locale sur la même FAQ
 * (packages/domain/help), sans IA anonyme (coût, abus, file Ollama partagée avec les
 * organisations). Débit limité à 10 questions par minute et par adresse.
 * Avec `?background=1` (site derrière le relais de Netlify, coupé à 26 s) : réponse rédigée en arrière-plan,
 * lue ensuite par GET /api/help/tasks/:id, qui renvoie aussi le texte déjà écrit (`partial`) tant qu'elle tourne.
 */
export default async function helpRoutes(app: FastifyInstance) {
  app.post("/api/help/ask", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    if (wantsBackground(req.query)) {
      reply.status(202);
      // La réponse s'écrit au fil de l'eau : le site lit le texte partiel à chaque passage sur /api/help/tasks/:id.
      return startTask(ctx, (progress) => help.askHelp(ctx, req.body, undefined, progress));
    }
    const controller = new AbortController();
    req.raw.on("close", () => { if (req.raw.destroyed) controller.abort(); });
    return help.askHelp(ctx, req.body, controller.signal);
  });

  app.get<{ Params: { id: string } }>("/api/help/tasks/:id", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => readTask(app.requireCtx(req), req.params.id));
}
