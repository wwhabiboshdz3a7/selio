/**
 * Relais des photos de Selio Studio vers Gemini, clés gardées sur Netlify (jamais sur la machine, jamais dans Git).
 *
 * Clés : Netlify › Site configuration › Environment variables, SANS préfixe VITE_ (une variable VITE_ serait copiée
 * dans le site envoyé aux navigateurs). Au choix :
 *   GEMINI_API_KEY, puis GEMINI_API_KEY_2, GEMINI_API_KEY_3… (autant que voulu),
 *   ou GEMINI_API_KEYS = clés séparées par des virgules.
 * Les clés sont essayées dans l'ordre : clé refusée (401/403), quota atteint (429) ou panne (5xx) → clé suivante.
 *
 * - GET : { configured, keys } (nombre de clés, jamais leur valeur) — santé vue depuis /admin.
 * - POST /fn/vision/chat/completions (format OpenAI) : « Authorization: Bearer <ticket> ». Le ticket, à usage
 *   unique et valable 2 minutes, est créé par la machine Selio et vérifié ici auprès de l'API Selio
 *   (/api/ai-relay/verify) : personne d'autre ne peut se servir de ces clés. Seuls les modèles « gemini-… » passent.
 */
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const error = (status: number, message: string) => json(status, { error: { message } });
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MAX_BODY = 5_500_000;

export function geminiKeys(env: Record<string, string | undefined>): string[] {
  const out: string[] = [];
  const add = (v: string | undefined) => {
    const k = v?.trim();
    if (k && /^[A-Za-z0-9_-]{20,100}$/.test(k) && !out.includes(k)) out.push(k);
  };
  add(env.GEMINI_API_KEY);
  for (let i = 2; i <= 20; i++) add(env[`GEMINI_API_KEY_${i}`]);
  for (const k of (env.GEMINI_API_KEYS ?? "").split(",")) add(k);
  return out;
}

export default async (req: Request): Promise<Response> => {
  const keys = geminiKeys(process.env);
  if (req.method === "GET") return json(200, { configured: keys.length > 0, keys: keys.length });
  if (req.method !== "POST") return error(405, "Méthode non autorisée.");
  if (keys.length === 0) return error(503, "Aucune clé Gemini réglée sur Netlify.");

  const ticket = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  if (!ticket) return error(400, "Ticket absent.");
  const raw = await req.text();
  if (raw.length > MAX_BODY) return error(413, "Requête trop lourde.");
  let body: { model?: unknown };
  try {
    body = JSON.parse(raw) as { model?: unknown };
  } catch {
    return error(400, "Requête illisible.");
  }
  if (typeof body.model !== "string" || !/^gemini-[a-z0-9.-]{1,60}$/.test(body.model)) return error(400, "Modèle non autorisé.");

  // Ticket vérifié (et consommé) par l'API Selio, sur le relais /api du site lui-même.
  const site = process.env.URL?.trim();
  const origin = site && /^https:\/\/[^/]+$/.test(site) ? site : new URL(req.url).origin;
  const check = await fetch(`${origin}/api/ai-relay/verify`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticket }) }).catch(() => null);
  // 503 (et non 403) : la machine passe alors au modèle suivant, puis au modèle local, au lieu de s'arrêter.
  if (!check?.ok) return error(503, "Ticket refusé par l'API Selio.");

  // Netlify coupe vers 26 s : 24 s au total pour toutes les clés.
  const deadline = Date.now() + 24_000;
  let last: Response | null = null;
  for (const key of keys) {
    const left = deadline - Date.now();
    if (left < 2_000) break;
    const res = await fetch(GEMINI, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: raw, signal: AbortSignal.timeout(left) }).catch(() => null);
    if (res?.ok) return new Response(await res.text(), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store" } });
    const status = res?.status ?? 504;
    // Toutes les clés refusées : 502 (la machine passe au relais suivant) plutôt que 401/403 (arrêt net).
    last = error(status === 401 || status === 403 ? 502 : status, `Gemini : erreur ${status}`);
    if (!(status === 401 || status === 403 || status === 429 || status >= 500)) return last;
  }
  return last ?? error(504, "Gemini trop lent.");
};

export const config = { path: ["/fn/vision", "/fn/vision/chat/completions"] };
