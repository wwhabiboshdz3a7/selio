import type { FastifyInstance } from "fastify";
import { help, webSearch } from "@selio/core";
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

  // « Parler à un conseiller » : demande enregistrée, email à l'équipe ; 5 par heure et par compte (contrôlé en base).
  app.post("/api/help/advisor", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    reply.status(201);
    return help.requestAdvisor(app.requireCtx(req), req.body);
  });
  // Recherche sur internet (Groq) : quota par organisation et par jour ; en arrière-plan derrière Netlify (26 s).
  // Clé Groq sur Netlify : la fonction Netlify réserve la place (session + quota), puis la rend si Groq échoue.
  app.post("/api/help/web/reserve", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => webSearch.reserveWebSearch(app.requireCtx(req), req.body));
  app.post<{ Body: { reservationId?: unknown } }>("/api/help/web/release", async (req) => webSearch.releaseWebSearch(app.requireCtx(req), req.body?.reservationId));
  app.get("/api/help/web/status", async (req) => webSearch.webSearchStatus(app.requireCtx(req)));
  app.post("/api/help/web", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    if (wantsBackground(req.query)) {
      reply.status(202);
      return startTask(ctx, () => webSearch.webSearch(ctx, req.body));
    }
    return webSearch.webSearch(ctx, req.body);
  });
  app.get<{ Querystring: { open?: string } }>("/api/admin/advisor-requests", async (req) => help.adminListAdvisorRequests(app.requireCtx(req), { open: req.query.open === "1" || req.query.open === "true" }));
  app.patch<{ Params: { id: string }; Body: { handled?: unknown } }>("/api/admin/advisor-requests/:id", async (req) => help.adminSetAdvisorHandled(app.requireCtx(req), req.params.id, req.body?.handled === true));

  app.get<{ Params: { id: string } }>("/api/help/tasks/:id", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req) => readTask(app.requireCtx(req), req.params.id));
}
