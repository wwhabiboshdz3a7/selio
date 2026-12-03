import { webSearchInput, type WebSearchAnswer } from "@selio/contracts";
import { repos } from "@selio/db";
import { AppError, nowIso, requireAction, withOrg, type OrgContext } from "../context";
import { localDayStart } from "./alerts";

/**
 * Recherche sur internet de l'assistant (questions de recherche : « quelles marques se vendent en ce moment »,
 * « quel prix pour une doudoune Moncler »…). Groq, modèles gpt-oss avec l'outil « browser_search » : ils cherchent sur le web puis
 * répond. Seule la QUESTION part chez Groq (jamais de donnée de l'organisation ni de l'acheteur).
 *
 * Quota par organisation et par jour (WEB_SEARCH_DAILY_LIMIT, 3 par défaut) : la place est réservée AVANT l'appel
 * (verrou de compteur) et rendue si l'appel échoue. Sans clé : 503 clair, rien n'est compté.
 */
const SYSTEM = [
  "Tu es l'assistant de recherche de Selio, un outil pour les revendeurs de vêtements d'occasion sur Vinted, en France.",
  "Cherche sur internet des informations récentes et fiables pour répondre à la question.",
  "Réponds en français, en 6 phrases au plus, concrètement (marques, prix, tendances, conseils d'annonce).",
  "N'invente aucun chiffre : si tu ne trouves pas, dis-le. Ne donne jamais de conseil pour contourner les règles de Vinted.",
].join(" ");

const TIMEOUT_MS = 25_000;

export async function webSearch(ctx: OrgContext, raw: unknown): Promise<WebSearchAnswer> {
  requireAction(ctx, "ai.use");
  const parsed = webSearchInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Question invalide", 400);
  const cfg = ctx.services.webSearch;
  if (!cfg) throw new AppError("web_search_unavailable", "La recherche sur internet n'est pas encore activée sur ce serveur.", 503);
  const now = ctx.services.now();

  // Place de quota réservée d'abord (deux recherches simultanées ne dépassent jamais la limite).
  const reserved = await withOrg(ctx, async (tx) => {
    await repos.usage.lock(tx, "web.search");
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const used = await repos.usage.sumKindSince(tx, "web.search", localDayStart(now, org.settings.timezone).toISOString());
    if (used >= cfg.dailyLimit) throw new AppError("quota_exceeded", `Vous avez utilisé vos ${cfg.dailyLimit} recherches sur internet du jour : de nouvelles demain.`, 429, { limit: cfg.dailyLimit });
    const id = await repos.usage.record(tx, "web.search", { userId: ctx.userId }, 1, nowIso(ctx));
    return { id, used: used + 1 };
  });

  const doFetch = cfg.fetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Modèles essayés dans l'ordre : quand l'un a atteint sa limite chez Groq (429), le suivant prend le relais
    // (les quotas de chaque modèle s'additionnent). Les modèles gpt-oss cherchent sur le web avec l'outil intégré
    // « browser_search » ; les autres répondent sans recherche.
    const models = [cfg.model, ...(cfg.fallbackModels ?? [])].filter((m, i, all) => m && all.indexOf(m) === i);
    let res: Response | null = null;
    for (const model of models) {
      const web = /gpt-oss/.test(model) && !/safeguard/.test(model);
      res = await doFetch(`${cfg.baseUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: "system", content: SYSTEM }, { role: "user", content: parsed.data.question }], max_completion_tokens: 900, temperature: 0.3, ...(web ? { tools: [{ type: "browser_search" }], tool_choice: "auto" } : {}) }),
        signal: controller.signal,
      });
      if (res.status !== 429) break;
    }
    if (!res || !res.ok) throw new Error(`Groq : ${res?.status ?? "aucune réponse"}`);
    const data = (await res.json()) as { choices?: { message?: { content?: string; executed_tools?: { search_results?: { results?: { title?: string; url?: string }[] } }[] } }[] };
    const message = data.choices?.[0]?.message;
    const answer = (message?.content ?? "").trim();
    if (!answer) throw new Error("réponse vide");
    // Sources : résultats de recherche rendus par l'outil de recherche (seulement des adresses http(s)).
    const seen = new Set<string>();
    const sources = (message?.executed_tools ?? []).flatMap((t) => t.search_results?.results ?? [])
      .filter((r): r is { title?: string; url: string } => typeof r.url === "string" && /^https?:\/\//.test(r.url))
      .filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)))
      .slice(0, 5)
      .map((r) => ({ title: (r.title ?? new URL(r.url).hostname).slice(0, 160), url: r.url }));
    return { answer: answer.slice(0, 3000), sources, remaining: Math.max(0, cfg.dailyLimit - reserved.used), limit: cfg.dailyLimit, simulated: false };
  } catch (err) {
    // Échec : la place est rendue, le client peut réessayer.
    await withOrg(ctx, (tx) => repos.usage.remove(tx, reserved.id)).catch(() => undefined);
    if (err instanceof AppError) throw err;
    throw new AppError("web_search_failed", "La recherche sur internet n'a pas abouti (service indisponible ou trop lent). Réessayez dans un instant : elle n'a pas été décomptée.", 502);
  } finally {
    clearTimeout(timer);
  }
}

/** Recherches restantes aujourd'hui (affichage dans l'assistant). */
export async function webSearchStatus(ctx: OrgContext): Promise<{ enabled: boolean; remaining: number; limit: number }> {
  requireAction(ctx, "org.read");
  const cfg = ctx.services.webSearch;
  if (!cfg) return { enabled: false, remaining: 0, limit: 0 };
  const used = await withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    return repos.usage.sumKindSince(tx, "web.search", localDayStart(ctx.services.now(), org.settings.timezone).toISOString());
  });
  return { enabled: true, remaining: Math.max(0, cfg.dailyLimit - used), limit: cfg.dailyLimit };
}
