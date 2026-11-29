import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AppError, stockSync } from "@selio/core";

/**
 * Multi-canal et synchronisation du stock (D67) : annonces d'un article sur chaque plateforme, « Vendu sur … »,
 * tableau des annonces à retirer, liaison d'une boutique Etsy par l'API officielle (OAuth 2.0 + PKCE).
 */
export default async function stockSyncRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string } }>("/api/items/:id/listings", async (req) => stockSync.listItemListings(app.requireCtx(req), req.params.id));
  app.post<{ Params: { id: string } }>("/api/items/:id/listings", async (req, reply) => { reply.status(201); return stockSync.addItemListing(app.requireCtx(req), req.params.id, req.body); });
  app.post<{ Params: { id: string } }>("/api/items/:id/sold-on", async (req) => {
    const ctx = app.requireCtx(req);
    const r = await stockSync.markSoldOn(ctx, req.params.id, req.body);
    // Retrait Etsy sans attendre le passage du worker (au mieux : une erreur ici ne change pas la vente enregistrée).
    if (r.sync.removals.api > 0) await stockSync.dispatchRemovals(app.services, ctx.orgId).catch((err) => req.log.warn({ error: err instanceof Error ? err.name : "erreur" }, "stock : retrait Etsy reporté au worker"));
    return r;
  });
  app.patch<{ Params: { id: string } }>("/api/item-listings/:id", async (req) => stockSync.updateItemListing(app.requireCtx(req), req.params.id, req.body));
  app.delete<{ Params: { id: string } }>("/api/item-listings/:id", async (req, reply) => { await stockSync.deleteItemListing(app.requireCtx(req), req.params.id); reply.status(204); });
  app.get("/api/item-listings/channels", async (req) => {
    const q = z.object({ ids: z.string().max(200 * 40).default("") }).parse(req.query ?? {});
    return stockSync.itemChannels(app.requireCtx(req), q.ids.split(",").map((s) => s.trim()).filter(Boolean));
  });
  app.get("/api/item-listings/counts", async (req) => stockSync.listingCounts(app.requireCtx(req)));
  app.get("/api/stock-sync", async (req) => stockSync.overview(app.requireCtx(req)));
  app.post("/api/stock-sync/dispatch", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    return stockSync.dispatchRemovals(app.services, ctx.orgId);
  });

  // Etsy : liaison de la boutique (le navigateur revient d'Etsy sur /api/channels/etsy/callback avec sa session).
  app.post<{ Params: { id: string } }>("/api/connections/:id/etsy/authorize", async (req) => stockSync.etsyConnectStart(app.requireCtx(req), req.params.id));
  app.get("/api/channels/etsy/callback", async (req, reply) => {
    const q = z.object({ code: z.string().max(2000).optional(), state: z.string().max(200).optional(), error: z.string().max(200).optional() }).parse(req.query ?? {});
    const web = (app.services.publicWebUrl ?? "").replace(/\/+$/, "");
    if (q.error || !q.code || !q.state) return reply.redirect(`${web}/app/accounts?etsy=refuse`);
    try {
      await stockSync.etsyConnectCallback(app.requireCtx(req), { code: q.code, state: q.state });
      return reply.redirect(`${web}/app/accounts?etsy=ok`);
    } catch (err) {
      req.log.warn({ code: err instanceof AppError ? err.code : "erreur" }, "etsy : liaison refusée");
      return reply.redirect(`${web}/app/accounts?etsy=erreur`);
    }
  });
}
