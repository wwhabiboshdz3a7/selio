import { GROQ_DEFAULT_MODELS, groqWebSearch } from "../../packages/domain/src/groq-search.ts";

/**
 * Recherche sur internet de l'assistant, clé Groq gardée sur Netlify.
 *
 * GROQ_API_KEY se règle dans Netlify › Site configuration › Environment variables, SANS préfixe VITE_ : une variable
 * VITE_ est copiée dans le site envoyé à chaque navigateur, la clé serait publique. Ici, elle ne quitte jamais le
 * serveur de Netlify.
 *
 * - GET  : { configured } — le site affiche « Internet (n/3) » ou « Internet : bientôt ».
 * - POST { question } : la session du client (cookie) est transmise à l'API Selio, qui vérifie la connexion et
 *   réserve une place du quota du jour ; puis Groq répond ; en cas d'échec, la place est rendue.
 * Facultatif : WEB_SEARCH_MODELS (modèles Groq séparés par des virgules, essayés dans l'ordre).
 */
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const error = (status: number, code: string, message: string) => json(status, { error: { code, message } });

export default async (req: Request): Promise<Response> => {
  const key = process.env.GROQ_API_KEY?.trim();
  if (req.method === "GET") return json(200, { configured: Boolean(key) });
  if (req.method !== "POST") return error(405, "method_not_allowed", "Méthode non autorisée.");
  if (!key) return error(503, "web_search_unavailable", "La recherche sur internet n'est pas encore activée.");

  let question = "";
  try { question = String(((await req.json()) as { question?: unknown }).question ?? ""); } catch { return error(400, "validation", "Question invalide."); }
  // Adresse de l'API : celle du site fixée par Netlify (variable URL), jamais déduite seule de la requête reçue, pour
  // que le cookie de session ne soit transmis qu'au relais /api du site lui-même.
  const site = process.env.URL?.trim();
  const origin = site && /^https:\/\/[^/]+$/.test(site) ? site : new URL(req.url).origin;
  const headers = { "content-type": "application/json", accept: "application/json", cookie: req.headers.get("cookie") ?? "" };

  // 1. Session et quota, vérifiés par l'API Selio (même chemin /api que le site).
  const reserve = await fetch(`${origin}/api/help/web/reserve`, { method: "POST", headers, body: JSON.stringify({ question }) });
  const reserved = (await reserve.json().catch(() => null)) as { reservationId?: string; question?: string; remaining?: number; limit?: number; error?: unknown } | null;
  if (!reserve.ok || !reserved?.reservationId) return json(reserve.status || 502, reserved ?? { error: { code: "reserve_failed", message: "Serveur Selio injoignable." } });

  // 2. Groq (25 s au plus : le relais de Netlify coupe vers 26 s).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const models = (process.env.WEB_SEARCH_MODELS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
    const out = await groqWebSearch({ apiKey: key, question: reserved.question ?? question, models: models.length ? models : GROQ_DEFAULT_MODELS, signal: controller.signal });
    return json(200, { answer: out.answer, sources: out.sources, remaining: reserved.remaining ?? 0, limit: reserved.limit ?? 3, simulated: false });
  } catch {
    // 3. Échec : la place est rendue, la recherche n'est pas décomptée.
    await fetch(`${origin}/api/help/web/release`, { method: "POST", headers, body: JSON.stringify({ reservationId: reserved.reservationId }) }).catch(() => undefined);
    return error(502, "web_search_failed", "La recherche sur internet n'a pas abouti (service indisponible ou trop lent). Réessayez dans un instant : elle n'a pas été décomptée.");
  } finally {
    clearTimeout(timer);
  }
};

export const config = { path: "/fn/web-search" };
