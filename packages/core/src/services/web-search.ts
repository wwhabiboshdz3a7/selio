import { webSearchInput, type WebSearchAnswer } from "@selio/contracts";
import { repos } from "@selio/db";
import { groqWebSearch } from "@selio/domain";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { localDayStart } from "./alerts";

/**
 * Recherche sur internet de l'assistant (questions de marché). Seule la QUESTION part chez Groq.
 *
 * Deux façons de la faire tourner, même quota (WEB_SEARCH_DAILY_LIMIT par organisation et par jour, 3 par défaut) :
 * - clé sur le serveur (GROQ_API_KEY dans deploy/.env) : `webSearch` fait tout ;
 * - clé sur Netlify (GROQ_API_KEY dans les variables de Netlify, JAMAIS en VITE_) : la fonction Netlify appelle
 *   `reserveWebSearch` (session et quota vérifiés par l'API), interroge Groq, puis `releaseWebSearch` en cas d'échec.
 */
const TIMEOUT_MS = 25_000;

function limitOf(ctx: OrgContext): number {
  return ctx.services.webSearch?.dailyLimit ?? 3;
}

/** Réserve une place du quota du jour (verrou de compteur : deux recherches simultanées ne dépassent jamais). */
export async function reserveWebSearch(ctx: OrgContext, raw: unknown): Promise<{ reservationId: string; question: string; remaining: number; limit: number }> {
  requireAction(ctx, "ai.use");
  const parsed = webSearchInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Question invalide", 400);
  const limit = limitOf(ctx);
  const now = ctx.services.now();
  return withOrg(ctx, async (tx) => {
    await repos.usage.lock(tx, "web.search");
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const used = await repos.usage.sumKindSince(tx, "web.search", localDayStart(now, org.settings.timezone).toISOString());
    if (used >= limit) throw new AppError("quota_exceeded", `Vous avez utilisé vos ${limit} recherches sur internet du jour : de nouvelles demain.`, 429, { limit });
    const reservationId = await repos.usage.record(tx, "web.search", { userId: ctx.userId }, 1, nowIso(ctx));
    return { reservationId, question: parsed.data.question, remaining: Math.max(0, limit - used - 1), limit };
  });
}

/** Rend une place réservée (Groq a échoué) : la recherche n'est pas décomptée. */
export async function releaseWebSearch(ctx: OrgContext, reservationId: unknown): Promise<{ released: boolean }> {
  requireAction(ctx, "ai.use");
  if (typeof reservationId !== "string" || !reservationId) throw new AppError("validation", "Réservation invalide", 400);
  const released = await withOrg(ctx, async (tx) => {
    const own = await tx.maybeOne<{ id: string }>("select id from usage_events where org_id = $1 and id = $2 and kind = 'web.search' and meta->>'userId' = $3", [tx.orgId, reservationId, ctx.userId]);
    return own ? repos.usage.remove(tx, reservationId) : false;
  });
  return { released };
}

/** Recherche complète quand la clé est sur le serveur (GROQ_API_KEY dans deploy/.env). */
export async function webSearch(ctx: OrgContext, raw: unknown): Promise<WebSearchAnswer> {
  const cfg = ctx.services.webSearch;
  if (!cfg?.apiKey) throw new AppError("web_search_unavailable", "La recherche sur internet n'est pas encore activée sur ce serveur.", 503);
  const r = await reserveWebSearch(ctx, raw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const out = await groqWebSearch({ apiKey: cfg.apiKey, question: r.question, models: [cfg.model, ...(cfg.fallbackModels ?? [])], baseUrl: cfg.baseUrl, fetch: cfg.fetch, signal: controller.signal });
    return { answer: out.answer, sources: out.sources, remaining: r.remaining, limit: r.limit, simulated: false };
  } catch {
    await releaseWebSearch(ctx, r.reservationId).catch(() => undefined);
    throw new AppError("web_search_failed", "La recherche sur internet n'a pas abouti (service indisponible ou trop lent). Réessayez dans un instant : elle n'a pas été décomptée.", 502);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Recherches restantes aujourd'hui. `via` : « api » (clé sur le serveur) ou « netlify » (la fonction Netlify dira
 * elle-même si sa clé est en place).
 */
export async function webSearchStatus(ctx: OrgContext): Promise<{ enabled: boolean; via: "api" | "netlify"; remaining: number; limit: number }> {
  requireAction(ctx, "org.read");
  const limit = limitOf(ctx);
  const used = await withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    return repos.usage.sumKindSince(tx, "web.search", localDayStart(ctx.services.now(), org.settings.timezone).toISOString());
  });
  const apiKey = Boolean(ctx.services.webSearch?.apiKey);
  return { enabled: apiKey, via: apiKey ? "api" : "netlify", remaining: Math.max(0, limit - used), limit };
}
