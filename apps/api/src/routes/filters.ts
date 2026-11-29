import type { FastifyInstance, FastifyRequest } from "fastify";
import { FILTERS_IMPORT_MAX_BYTES } from "@selio/contracts";
import { filtersIo, radar, track } from "@selio/core";

/**
 * Export / import des filtres (Selio Bot : recherches et paramètres du bot ; Selio Track : filtres suivis) et
 * actions groupées. Tout passe par le cœur : droits du rôle, RLS de l'organisation, quotas de l'offre (Track),
 * audit (`filters.exported`, `filters.imported`, `radar.searches_bulk`, `track.filters_bulk`). L'aperçu ne crée
 * rien ; la confirmation relit le fichier.
 */
const IMPORT_BODY_LIMIT = FILTERS_IMPORT_MAX_BYTES + 512 * 1024;

const perUser = (prefix: string, max: number, timeWindow: string) => ({
  rateLimit: { max, timeWindow, keyGenerator: (req: FastifyRequest) => (req.orgCtx ? `${prefix}:${req.orgCtx.userId}` : `${prefix}-ip:${req.ip}`) },
});

export default async function filtersRoutes(app: FastifyInstance) {
  // ?scope=bot|track|all&format=json|csv : fichier à télécharger.
  app.get<{ Querystring: { scope?: string; format?: string } }>("/api/filters/export", { config: perUser("filters-export", 20, "1 minute") }, async (req, reply) => {
    const file = await filtersIo.exportFilters(app.requireCtx(req), { scope: req.query.scope, format: req.query.format });
    reply.header("content-type", file.contentType);
    reply.header("content-disposition", `attachment; filename="${file.fileName}"`);
    reply.header("cache-control", "no-store");
    return file.body;
  });
  app.post("/api/filters/import/preview", { bodyLimit: IMPORT_BODY_LIMIT, config: perUser("filters-preview", 20, "1 minute") }, async (req) => filtersIo.previewImport(app.requireCtx(req), req.body));
  app.post("/api/filters/import", { bodyLimit: IMPORT_BODY_LIMIT, config: perUser("filters-import", 10, "1 minute") }, async (req, reply) => {
    const res = await filtersIo.importFilters(app.requireCtx(req), req.body);
    reply.status(201);
    return res;
  });
  // Actions groupées : { action: enable|disable|delete|duplicate, ids: [...] } (1 000 au plus).
  app.post("/api/radar/searches/bulk", { config: perUser("filters-bulk", 30, "1 minute") }, async (req) => radar.bulkSearches(app.requireCtx(req), req.body ?? {}));
  app.post("/api/track/filters/bulk", { config: perUser("filters-bulk", 30, "1 minute") }, async (req) => track.bulkFilters(app.requireCtx(req), req.body ?? {}));
}
