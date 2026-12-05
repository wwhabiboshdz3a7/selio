import type { FastifyInstance, FastifyRequest } from "fastify";
import { AppError, connections, extensionListing, extensionTools } from "@selio/core";

/**
 * Extension 0.3.0 (fichier séparé de ext.ts pour faciliter les fusions) :
 * - `POST /api/extension-tokens/auto` : SESSION du site Selio (cookie) → jeton d'extension remis par la page à
 *   l'extension (association automatique). Jamais par un jeton Bearer ; refusé à une requête d'un autre site ;
 * - routes `/api/ext/*` (jeton Bearer de l'extension, portées limitées) : compte Vinted en un clic, relance des
 *   favoris (file de l'automatisation complète), transferts, dressing intelligent, actions manuelles d'annonce,
 *   auto-révocation du jeton.
 */

function requireScope(req: { extScopes: string[] | null }, scope: string) {
  if (!req.extScopes) throw new AppError("unauthorized", "Jeton d'extension requis.", 401);
  if (!req.extScopes.includes(scope)) throw new AppError("forbidden", `Portée « ${scope} » absente du jeton.`, 403);
}

/**
 * Protection CSRF de la création du jeton (en plus du cookie SameSite=Lax, comme les autres routes) : une
 * requête qu'un AUTRE site fait faire au navigateur (`Sec-Fetch-Site: cross-site`) est refusée, et le corps
 * doit être du JSON (un formulaire HTML d'un autre site ne peut pas en envoyer sans pré-vol CORS).
 */
export function pairingRequestAllowed(req: Pick<FastifyRequest, "headers">): boolean {
  const site = String(req.headers["sec-fetch-site"] ?? "").toLowerCase();
  if (site === "cross-site") return false;
  const type = String(req.headers["content-type"] ?? "").toLowerCase();
  return type.startsWith("application/json");
}

export default async function extToolsRoutes(app: FastifyInstance) {
  app.post("/api/extension-tokens/auto", { config: { rateLimit: { max: 20, timeWindow: "1 hour", keyGenerator: (req: FastifyRequest) => (req.orgCtx ? `ext-pair:${req.orgCtx.userId}` : `ext-pair-ip:${req.ip}`) } } }, async (req, reply) => {
    if (req.extScopes) throw new AppError("forbidden", "Un jeton d'extension ne peut pas en créer un autre.", 403);
    if (!pairingRequestAllowed(req)) throw new AppError("forbidden", "Requête refusée : elle doit venir de l'application Selio.", 403);
    const ctx = app.requireCtx(req);
    const issued = await connections.issuePairingToken(ctx);
    reply.header("cache-control", "no-store");
    reply.status(201);
    return issued;
  });

  // Dissociation ou nouvelle association : l'extension révoque son propre jeton.
  app.post("/api/ext/token/revoke", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    if (!req.extTokenId) throw new AppError("unauthorized", "Jeton d'extension requis.", 401);
    await connections.revokeOwnToken(ctx, req.extTokenId);
    reply.status(204);
  });

  app.get("/api/ext/vinted-accounts", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionTools.listVintedAccounts(ctx);
  });
  app.post("/api/ext/vinted-accounts/link", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionTools.linkVintedAccount(ctx, req.body ?? {});
  });

  app.post("/api/ext/favorites/relance", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionTools.favoritesRelance(ctx, req.body ?? {});
  });

  app.post("/api/ext/transfers", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    const r = await extensionTools.createTransfer(ctx, req.body ?? {});
    reply.status(r.existed ? 200 : 201);
    return r;
  });
  app.get("/api/ext/transfers", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    return extensionTools.pendingTransfers(ctx);
  });
  app.post<{ Params: { id: string } }>("/api/ext/transfers/:id/close", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    return extensionTools.closeTransfer(ctx, req.params.id, req.body ?? {});
  });

  app.post("/api/ext/dressing", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    return extensionTools.dressingInfo(ctx, req.body ?? {});
  });

  // Actions manuelles sous chaque annonce de son dressing Vinted (republier, hausse, baisse, planifier).
  app.post("/api/ext/listing-actions", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    reply.status(201);
    return extensionListing.planListingAction(ctx, req.body ?? {});
  });
  // Sauvegarde automatique : annonces de son dressing Vinted encore inconnues → stock Selio (réglage du Dressing).
  app.post("/api/ext/listings/auto-save", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    return extensionListing.autoSaveListings(ctx, req.body ?? {});
  });
  // « Enregistrer les modifications de l'annonce » : champs lus sur la page Vinted → stock Selio.
  app.post("/api/ext/listing-sync", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    return extensionListing.syncListing(ctx, req.body ?? {});
  });
}
