/**
 * Relais des photos de Selio Studio vers Gemini, clés gardées sur Netlify (jamais sur la machine, jamais dans Git).
 *
 * Clés : Netlify › Site configuration › Environment variables, SANS préfixe VITE_ (une variable VITE_ serait copiée
 * dans le site envoyé aux navigateurs). Au choix :
 *   GEMINI_API_KEY, puis toute variable dont le nom contient GEMINI (GEMINI_API_KEY_2, GEMINI_KEY_3…),
 *   ou GEMINI_API_KEYS = clés séparées par des virgules. Portée « Functions » obligatoire sur Netlify.
 * Les clés sont essayées dans l'ordre : clé refusée (401/403), quota atteint (429) ou panne (5xx) → clé suivante.
 *
 * - GET : { configured, keys, names, ignored } (nombre et NOMS des variables, jamais leur valeur).
 * - POST /fn/vision/chat/completions (format OpenAI) : « Authorization: Bearer <ticket> ». Le ticket, à usage
 *   unique et valable 2 minutes, est créé par la machine Selio et vérifié ici auprès de l'API Selio
 *   (/api/ai-relay/verify) : personne d'autre ne peut se servir de ces clés. Seuls les modèles « gemini-… » passent.
 */
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const error = (status: number, message: string) => json(status, { error: { message } });
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MAX_BODY = 5_500_000;

export function geminiKeys(env: Record<string, string | undefined>): string[] {
  return geminiKeyEntries(env).map((e) => e.key);
}

/**
 * Clés trouvées : GEMINI_API_KEY d'abord, puis toute variable dont le nom contient « GEMINI » (GEMINI_API_KEY_2,
 * GEMINI_KEY_1, CLE_GEMINI_3…) dans l'ordre des noms, puis GEMINI_API_KEYS (liste séparée par des virgules).
 * Une valeur qui n'a pas la forme d'une clé Google est ignorée. Le nom sert au diagnostic, jamais la valeur.
 */
export function geminiKeyEntries(env: Record<string, string | undefined>): { name: string; key: string }[] {
  const out: { name: string; key: string }[] = [];
  const add = (name: string, v: string | undefined) => {
    // Tout texte sans espace de 20 à 200 caractères visibles (les clés récentes de Google contiennent des points).
    const k = v?.replace(/\s+/g, "").replace(/^["']|["']$/g, "");
    if (k && /^[\x21-\x7e]{20,200}$/.test(k) && !out.some((e) => e.key === k)) out.push({ name, key: k });
  };
  add("GEMINI_API_KEY", env.GEMINI_API_KEY);
  const names = Object.keys(env).filter((n) => /GEMINI/i.test(n) && n !== "GEMINI_API_KEY" && n !== "GEMINI_API_KEYS").sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  for (const n of names) add(n, env[n]);
  for (const k of (env.GEMINI_API_KEYS ?? "").split(",")) add("GEMINI_API_KEYS", k);
  return out;
}

export default async (req: Request): Promise<Response> => {
  const entries = geminiKeyEntries(process.env);
  const keys = entries.map((e) => e.key);
  if (req.method === "GET") {
    // Diagnostic : noms des variables lues (jamais les valeurs) et noms qui contiennent GEMINI sans valeur valable.
    const ignored = Object.keys(process.env).filter((n) => /GEMINI/i.test(n) && !entries.some((e) => e.name === n));
    return json(200, { configured: keys.length > 0, keys: keys.length, names: [...new Set(entries.map((e) => e.name))], ignored });
  }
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
