/**
 * Relais des photos de Selio Studio vers Gemini, clés gardées sur Netlify (jamais sur la machine, jamais dans Git).
 *
 * Clés : Netlify › Site configuration › Environment variables, SANS préfixe VITE_ (une variable VITE_ serait copiée
 * dans le site envoyé aux navigateurs). Au choix :
 *   GEMINI_API_KEY, puis toute variable dont le nom contient GEMINI (GEMINI_API_KEY_2, GEMINI_KEY_3…),
 *   ou GEMINI_API_KEYS = clés séparées par des virgules. Portée « Functions » obligatoire sur Netlify.
 * Les clés sont essayées dans l'ordre : clé refusée (401/403), quota atteint (429) ou panne (5xx) → clé suivante.
 *
 * Modèles : celui demandé, puis les autres « Flash » que Google propose à ces clés (liste lue chez Google) : un modèle
 * retiré ou à court de quota n'arrête plus Studio, sans rien changer dans Selio.
 *
 * - GET : { configured, keys, names, ignored } (nombre et NOMS des variables, jamais leur valeur).
 * - GET ?test=1 : essai réel (état de chaque clé, modèles trouvés, une réponse de quelques mots), gardé 10 min en cache.
 * - POST /fn/vision/chat/completions (format OpenAI) : « Authorization: Bearer <ticket> ». Le ticket, à usage
 *   unique et valable 2 minutes, est créé par la machine Selio et vérifié ici auprès de l'API Selio
 *   (/api/ai-relay/verify) : personne d'autre ne peut se servir de ces clés. Seuls les modèles « gemini-… » passent.
 */
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const error = (status: number, message: string) => json(status, { error: { message } });
const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODELS = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000";
/** Carré rouge de 8 × 8 points (image de l'essai). */
const RED_DOT = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC";
const MAX_BODY = 5_500_000;

/**
 * Modèles « Flash » utilisables pour lire des photos, du meilleur au plus léger : version la plus récente d'abord, « Flash »
 * avant « Flash-Lite ». Écartés : images générées, voix, direct, robots, essais.
 */
export function flashModels(list: unknown): string[] {
  const models = (list && typeof list === "object" && Array.isArray((list as { models?: unknown }).models) ? (list as { models: unknown[] }).models : []) as { name?: unknown; supportedGenerationMethods?: unknown }[];
  const found = models.flatMap((m) => {
    const name = typeof m.name === "string" ? m.name.replace(/^models\//, "") : "";
    const v = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?(?:-\d{3})?$/.exec(name);
    return v && Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes("generateContent") ? [{ name, version: Number(v[1]), lite: Boolean(v[2]) }] : [];
  });
  const sorted = found.sort((a, b) => Number(a.lite) - Number(b.lite) || b.version - a.version || a.name.length - b.name.length).map((m) => m.name);
  return sorted;
}

/** Ordre d'essai : un « Flash », un « Lite », un « Flash »… Quand les gros modèles sont surchargés, les « Lite » répondent. */
export function tryOrder(models: string[]): string[] {
  const lite = models.filter((m) => m.includes("-lite")), full = models.filter((m) => !m.includes("-lite"));
  return Array.from({ length: Math.max(lite.length, full.length) }, (_, i) => [full[i], lite[i]]).flat().filter((m): m is string => m !== undefined);
}

/** Clés dans l'ordre, en commençant ailleurs à chaque demande : les demandes se répartissent entre toutes. */
export function spread(keys: string[], start = Math.floor(Math.random() * keys.length)): string[] {
  return [...keys.slice(start), ...keys.slice(0, start)];
}

let known: { at: number; models: string[] } | null = null;
async function listModels(key: string, timeoutMs: number): Promise<{ status: number; models: string[] }> {
  const res = await fetch(MODELS, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
  return { status: res?.status ?? 0, models: res?.ok ? flashModels(await res.json().catch(() => null)) : [] };
}

/** Essai réel, sans secret dans la réponse : par clé, l'état ; puis une réponse de quelques mots par le premier modèle qui marche. */
async function selfTest(entries: { name: string; key: string }[]): Promise<Record<string, unknown>> {
  const states = await Promise.all(entries.map(async (e) => ({ ...e, ...(await listModels(e.key, 8_000)) })));
  const good = states.find((s) => s.models.length > 0);
  // Lecture d'une image d'un point, comme Studio : chaque modèle avec la première clé, puis chaque clé avec un modèle « Lite ».
  const ask = async (model: string, key: string) => {
    const started = Date.now();
    const res = await fetch(GEMINI, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ model, max_tokens: 1000, reasoning_effort: "low", messages: [{ role: "user", content: [{ type: "text", text: "Réponds seulement par la couleur de l'image." }, { type: "image_url", image_url: { url: RED_DOT } }] }] }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
    const text = (await res?.text().catch(() => "")) ?? "";
    let answer = "", problem = "";
    try {
      const b = JSON.parse(text) as unknown;
      const o = (Array.isArray(b) ? b[0] : b) as { choices?: { message?: { content?: string } }[]; error?: { message?: string } };
      answer = o.choices?.[0]?.message?.content?.trim().slice(0, 40) ?? "";
      problem = o.error?.message?.slice(0, 160) ?? "";
    } catch { /* réponse illisible : l'état suffit */ }
    return { model, status: res?.status ?? 0, ms: Date.now() - started, ok: Boolean(res?.ok && answer), answer, problem };
  };
  const lite = good?.models.find((m) => m.includes("-lite")) ?? good?.models[0];
  const [tries, reads] = await Promise.all([
    good ? Promise.all(["gemini-flash-latest", ...good.models].map((m) => ask(m, good.key))) : [],
    lite ? Promise.all(states.map((s) => ask(lite, s.key))) : [],
  ]);
  return { keys: states.map((s, i) => ({ name: s.name, status: s.status, models: s.models.length, reads: reads[i]?.ok ?? false, readStatus: reads[i]?.status ?? 0, problem: reads[i]?.problem ?? "" })), models: good?.models ?? [], tries, working: tries.some((t) => t.ok) };
}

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
    if (new URL(req.url).searchParams.get("test") === "1") {
      // Gardé par le CDN : l'essai ne peut pas servir à vider le quota.
      return new Response(JSON.stringify(await selfTest(entries)), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store", "netlify-cdn-cache-control": "public, durable, s-maxage=600", "netlify-vary": "query=test" } });
    }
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

  // Netlify coupe vers 26 s : 24 s au total, tous essais compris.
  const deadline = Date.now() + 24_000;
  let last: Response = error(504, "Gemini trop lent.");
  const order = spread(keys);
  const refused = new Set<string>();
  const tried = new Set<string>();
  const queue = [body.model];
  while (queue.length > 0) {
    const model = queue.shift()!;
    if (tried.has(model)) continue;
    tried.add(model);
    let busy = 0;
    let request: Record<string, unknown> = { ...(body as Record<string, unknown>), model };
    for (const key of order) {
      if (refused.has(key)) continue;
      const call = () => {
        const left = deadline - Date.now();
        return left < 2_000 ? null : fetch(GEMINI, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify(request), signal: AbortSignal.timeout(Math.min(left, 14_000)) }).catch(() => null);
      };
      let res = await call();
      // Réglage de réflexion inconnu de ce modèle : même demande sans lui.
      if (res?.status === 400 && "reasoning_effort" in request) {
        const { reasoning_effort: _drop, ...rest } = request;
        request = rest;
        res = await call();
      }
      if (res?.ok) return new Response(await res.text(), { status: 200, headers: { "content-type": "application/json", "cache-control": "no-store", "x-selio-model": model } });
      if (deadline - Date.now() < 2_000) return last;
      const status = res?.status ?? 504;
      // Toutes les clés refusées : 502 (la machine passe au relais suivant) plutôt que 401/403 (arrêt net).
      last = error(status === 401 || status === 403 ? 502 : status, `Gemini (${model}) : erreur ${status}`);
      if (status === 401 || status === 403) refused.add(key);
      // Modèle retiré : changer de modèle. Surchargé : mesuré le 23/12/2026, un appel sur deux peut passer au même moment ;
      // jusqu'à trois clés, sauf si le modèle ne répond pas du tout (chaque attente mange le temps des suivants).
      else if (status === 404 || res === null) break;
      else if (status >= 500) { if (++busy >= 3) break; }
      else if (status !== 429) return last;
    }
    // Modèle retiré ou à court de quota sur toutes les clés : les autres modèles que Google propose à ces clés.
    if (queue.length === 0 && tried.size === 1) {
      if (!known || Date.now() - known.at > 3_600_000) {
        const key = order.find((k) => !refused.has(k));
        const found = key ? await listModels(key, Math.max(1_000, Math.min(4_000, deadline - Date.now()))) : null;
        if (found?.models.length) known = { at: Date.now(), models: found.models };
      }
      queue.push(...tryOrder(known?.models ?? []));
    }
  }
  return last;
};

export const config = { path: ["/fn/vision", "/fn/vision/chat/completions"] };
