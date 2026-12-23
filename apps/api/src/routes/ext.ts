import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { ITEM_CATEGORIES, TRACK_UNAVAILABLE_MESSAGE, itemCondition, quotasForPlan, type PriceEstimate } from "@selio/contracts";
import { repos } from "@selio/db";
import { AppError, connections, extensionAuto, items, messaging, pricing, requireAction, stockSync, withOrg } from "@selio/core";
import { checkPrice, suggestFloorPrice } from "@selio/domain";

/**
 * API de l'extension navigateur (jeton Bearer à portées limitées).
 * Aucun secret longue durée n'est renvoyé à la page ; l'extension ne reçoit
 * que les données nécessaires à l'écran courant.
 */
const capturedItem = z.object({
  title: z.string().trim().min(1).max(200),
  brand: z.string().max(80).nullable().optional(),
  size: z.string().max(40).nullable().optional(),
  condition: itemCondition.nullable().optional(),
  priceCents: z.number().int().min(0).nullable().optional(),
  description: z.string().max(2000).optional(),
  photoUrls: z.array(z.string().url().max(500)).max(12).optional(),
  externalRef: z.string().max(120).nullable().optional(),
  url: z.string().url().max(500),
  adapterVersion: z.string().max(40),
  purchasePriceCents: z.number().int().min(0).optional(),
});

const capturedConversation = z.object({
  conversationRef: z.string().max(120).nullable().optional(),
  buyerHandle: z.string().trim().min(1).max(80),
  itemTitle: z.string().max(200).nullable().optional(),
  itemExternalRef: z.string().max(120).nullable().optional(),
  messages: z.array(z.object({ direction: z.enum(["inbound", "outbound"]), body: z.string().max(2000), at: z.string().nullable().optional() })).max(30),
  url: z.string().url().max(500),
  adapterVersion: z.string().max(40),
});

/**
 * Article vu par l'extension sur une page d'annonce (panneau « comparables ») : caractéristiques seulement,
 * jamais de pseudo, de photo ni d'adresse ; rien n'est enregistré.
 */
const comparablesInput = z.object({
  title: z.string().trim().min(1).max(200),
  brand: z.string().trim().min(1).max(80).nullable().optional(),
  // Catégorie souvent absente de la page : sans elle, les comparables sont cherchés dans toutes les catégories.
  category: z.enum(ITEM_CATEGORIES).nullable().optional(),
  size: z.string().trim().min(1).max(40).nullable().optional(),
  condition: itemCondition.nullable().optional(),
  priceCents: z.number().int().min(0).max(10_000_000).nullable().optional(),
});

/** Prix affiché face à la fourchette estimée : sous P25, dans P25–P75, au-dessus de P75. */
export function pricePosition(priceCents: number | null | undefined, est: Pick<PriceEstimate, "p25" | "p75">): "below" | "within" | "above" | null {
  if (priceCents === null || priceCents === undefined || est.p25 === null || est.p75 === null) return null;
  return priceCents < est.p25 ? "below" : priceCents > est.p75 ? "above" : "within";
}

function requireScope(req: { extScopes: string[] | null }, scope: string) {
  if (!req.extScopes?.includes(scope)) throw new AppError("forbidden", `Portée « ${scope} » absente du jeton.`, 403);
}

export default async function extRoutes(app: FastifyInstance) {
  app.get("/api/ext/ping", async (req) => {
    const ctx = app.requireCtx(req);
    await connections.touchExtension(ctx);
    const org = await app.services.db.withGlobal((tx) => repos.orgs.byId(tx, ctx.orgId));
    return { ok: true, orgId: ctx.orgId, orgName: org.name, scopes: req.extScopes, margin: org.settings.margin, autoLabels: org.settings.automation.afterSale.autoLabels, serverTime: app.services.now().toISOString() };
  });

  app.post("/api/ext/capture", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    const parsed = capturedItem.safeParse(req.body);
    if (!parsed.success) throw new AppError("validation", "Capture invalide", 400, parsed.error.flatten());
    const c = parsed.data;
    const created = await withOrg(ctx, async (tx) => {
      if (c.externalRef) {
        const dup = await tx.maybeOne<{ id: string }>("select id from inventory_items where org_id = $1 and external_ref = $2", [ctx.orgId, c.externalRef]);
        if (dup) throw new AppError("conflict", "Cet article a déjà été capturé.", 409, { existingId: dup.id });
      }
      const item = await items.createItemTx(ctx, tx, {
        title: c.title, brand: c.brand ?? null, size: c.size ?? null, condition: c.condition ?? "good", description: c.description ?? "", listedPriceCents: c.priceCents ?? null, purchasePriceCents: c.purchasePriceCents ?? 0,
        photos: (c.photoUrls ?? []).map((url, i) => ({ id: `${i}`, url, alt: c.title, position: i })), externalRef: c.externalRef ?? null, externalUrl: c.url, status: "in_stock", tags: ["capture-extension"],
      }, "Capture via l'extension");
      await repos.usage.record(tx, "extension.capture", { adapterVersion: c.adapterVersion });
      return item;
    });
    reply.status(201);
    return created;
  });

  /**
   * Synchronisation du stock (D67) : l'extension a vu une annonce Vinted « vendue » (référence de l'annonce).
   * L'article passe « vendu » et ses annonces sur les autres plateformes « à retirer ». Idempotent.
   */
  app.post("/api/ext/sold", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    const body = z.object({ externalRef: z.string().trim().regex(/^\d{1,20}$/, "Référence d'annonce Vinted invalide") }).safeParse(req.body ?? {});
    if (!body.success) throw new AppError("validation", "Signalement de vente invalide", 400, body.error.flatten());
    const r = await stockSync.reportSoldByExternalRef(ctx, body.data);
    return { known: r.itemId !== null, itemId: r.itemId, removals: r.sync?.removals ?? null, alreadySynced: r.sync ? r.sync.event === null : null };
  });

  app.post("/api/ext/rules", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "read:rules");
    const body = z.object({ externalRef: z.string().max(120).nullable().optional(), listedPriceCents: z.number().int().min(0).nullable().optional(), offerCents: z.number().int().min(0).nullable().optional() }).parse(req.body ?? {});
    const org = await app.services.db.withGlobal((tx) => repos.orgs.byId(tx, ctx.orgId));
    const item = body.externalRef ? await withOrg(ctx, (tx) => tx.maybeOne<{ id: string; purchasePriceCents: number; purchaseFeesCents: number; listedPriceCents: number | null; floorPriceCents: number | null; title: string }>("select id, purchase_price_cents, purchase_fees_cents, listed_price_cents, floor_price_cents, title from inventory_items where org_id = $1 and external_ref = $2", [ctx.orgId, body.externalRef])) : null;
    const pricing = item ? { purchasePriceCents: item.purchasePriceCents, purchaseFeesCents: item.purchaseFeesCents, listedPriceCents: item.listedPriceCents ?? body.listedPriceCents ?? null, floorPriceCents: item.floorPriceCents } : null;
    return {
      known: Boolean(item),
      itemId: item?.id ?? null,
      title: item?.title ?? null,
      floorPriceCents: pricing ? (pricing.floorPriceCents ?? suggestFloorPrice(pricing, org.settings.margin)) : null,
      offerCheck: pricing && body.offerCents != null ? checkPrice(pricing, body.offerCents, org.settings.margin) : null,
      margin: org.settings.margin,
    };
  });

  app.post("/api/ext/draft", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "draft:messages");
    const parsed = capturedConversation.safeParse(req.body);
    if (!parsed.success) throw new AppError("validation", "Conversation invalide", 400, parsed.error.flatten());
    const c = parsed.data;
    const vinted = await withOrg(ctx, async (tx) => (await repos.connections.list(tx)).find((x) => x.provider === "vinted" && x.status !== "disconnected") ?? null);
    if (!vinted) throw new AppError("conflict", "Ajoutez d'abord une connexion Vinted dans Paramètres › Connexions.", 409);
    const conv = await withOrg(ctx, async (tx) => {
      let last = null;
      for (const m of c.messages.filter((x) => x.direction === "inbound")) last = await messaging.ingestInboundTx(ctx, tx, { connectionId: vinted.id, provider: "vinted", conversationRef: c.conversationRef ?? null, buyerHandle: c.buyerHandle, itemExternalRef: c.itemExternalRef ?? null, body: m.body, externalRef: c.conversationRef ? `${c.conversationRef}:${m.at ?? m.body.slice(0, 40)}` : null, at: m.at ?? undefined });
      return last;
    });
    if (!conv) throw new AppError("validation", "Aucun message acheteur dans la conversation.", 400);
    const suggestion = await messaging.suggestReply(ctx, conv.id);
    return { conversationId: conv.id, draftId: suggestion.draft.id, body: suggestion.suggestion.reply, evaluation: suggestion.evaluation, source: suggestion.source, validated: suggestion.validated, rejectionReason: suggestion.rejectionReason, requiresApproval: true };
  });

  /**
   * Comparables du panneau de l'extension (Selio Track, Pro et Agence) : estimation SANS explication par mon
   * IA perso (comparables et modèle de prix), et position du prix affiché. Jeton « capture:items ».
   */
  // 30 par minute et par membre (le panneau s'ouvre à chaque annonce consultée), quelle que soit l'adresse.
  const comparablesLimit = { max: 30, timeWindow: "1 minute", keyGenerator: (req: FastifyRequest) => (req.orgCtx ? `ext-comparables:${req.orgCtx.userId}` : `ext-comparables-ip:${req.ip}`) };
  app.post("/api/ext/comparables", { config: { rateLimit: comparablesLimit } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "capture:items");
    requireAction(ctx, "items.read");
    const parsed = comparablesInput.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError("validation", "Article invalide", 400, parsed.error.flatten());
    const c = parsed.data;
    const quotas = await withOrg(ctx, async (tx) => (await repos.subscriptions.get(tx))?.quotas ?? quotasForPlan("free"));
    if (quotas.trackFiltersFollowed <= 0) throw new AppError("track_unavailable", TRACK_UNAVAILABLE_MESSAGE, 402);
    const features = { title: c.title, brand: c.brand ?? null, size: c.size ?? null, condition: c.condition ?? null };
    let estimate: PriceEstimate;
    if (c.category) {
      estimate = await pricing.estimate(ctx, { ...features, category: c.category }, { explain: false });
    } else {
      const target = { ...features, category: null };
      const pools = await withOrg(ctx, (tx) => pricing.loadPoolsTx(tx, [target]));
      const [est] = await pricing.estimateMany(ctx, [target], pools);
      estimate = pricing.publicEstimate(est!);
    }
    return { ...estimate, priceCheck: { priceCents: c.priceCents ?? null, position: pricePosition(c.priceCents, estimate) } };
  });

  /**
   * Automatisation complète par l'extension (D64), jeton « sync:conversations ». Le serveur décide de tout
   * (heures actives, pause, coupe-circuit, plafonds, délai humain) ; l'extension exécute puis rend compte.
   * Journal du serveur : identifiants et codes seulement, jamais un texte de message. Identifiant du
   * navigateur (`?device=`) : seul celui qui a activé l'interrupteur reçoit les actions.
   */
  const deviceParam = (req: { query: unknown }) => ((req.query ?? {}) as Record<string, unknown>).device;
  app.get("/api/ext/auto/state", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionAuto.autoState(ctx, deviceParam(req));
  });
  app.post("/api/ext/auto/enable", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionAuto.setAuto(ctx, req.body ?? {});
  });
  app.post("/api/ext/auto/resume", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionAuto.resumeAuto(ctx, req.body ?? {}, deviceParam(req));
  });
  app.get("/api/ext/auto/next", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    return extensionAuto.nextAction(ctx, deviceParam(req), ((req.query ?? {}) as Record<string, unknown>).caps);
  });
  // Messagerie lue : quelques conversations (50 messages au plus chacune côté extension), 2 Mo au plus.
  app.post("/api/ext/auto/report", { bodyLimit: 2 * 1024 * 1024, config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    const r = await extensionAuto.reportAction(ctx, req.body ?? {});
    return { status: r.status, code: r.code, paused: r.paused, inbox: r.inbox ? { messagesIn: r.inbox.messagesIn, messagesOut: r.inbox.messagesOut, jobsCreated: r.inbox.jobsCreated, listSource: r.inbox.listSource } : null };
  });

  /** Tâches « navigateur » en attente pour cette organisation (exécution par l'extension, expérimental). */
  app.get("/api/ext/jobs", async (req) => {
    const ctx = app.requireCtx(req);
    requireScope(req, "sync:conversations");
    // « Tout arrêter » (Selio Bot) : l'extension ne reçoit plus aucune tâche jusqu'à la reprise.
    return withOrg(ctx, async (tx) => ((await repos.automationState.get(tx)).globalPaused ? [] : (await repos.jobs.list(tx, { status: "queued", pageSize: 20 })).items.filter((j) => j.runsIn === "browser")));
  });
}
