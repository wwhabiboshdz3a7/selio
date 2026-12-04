import type { FastifyInstance } from "fastify";
import { connections, mcp } from "@selio/core";

/**
 * Connecteur MCP (transport HTTP « streamable », sans état) : POST /api/mcp avec `Authorization: Bearer <jeton>`
 * (jeton « Connecteur IA » créé dans Paramètres). Réponse JSON ; 202 pour les seules notifications. Pas de flux SSE :
 * GET et DELETE répondent 405, comme le prévoit la spécification pour un serveur sans session.
 * Jetons du connecteur : créés et listés avec la session du site (cookie), jamais par le connecteur lui-même.
 */
export default async function mcpRoutes(app: FastifyInstance) {
  app.post("/api/mcp", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } }, bodyLimit: 256 * 1024 }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    const out = await mcp.handleMcp(ctx, req.body);
    if (out === null) { reply.status(202); return ""; }
    reply.header("content-type", "application/json; charset=utf-8");
    return out;
  });
  const notAllowed = async (_req: unknown, reply: { status: (n: number) => { header: (k: string, v: string) => unknown } }) => { reply.status(405).header("allow", "POST"); return ""; };
  app.get("/api/mcp", notAllowed);
  app.delete("/api/mcp", notAllowed);
  app.post("/api/mcp-tokens", { config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req, reply) => {
    reply.status(201);
    return connections.createMcpToken(app.requireCtx(req), String(((req.body ?? {}) as { label?: string })?.label ?? ""));
  });
}
