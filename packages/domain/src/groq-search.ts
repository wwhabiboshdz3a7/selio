/**
 * Appel de recherche sur internet chez Groq, SANS AUCUNE dépendance : partagé par l'API (core/web-search) et par la
 * fonction Netlify (netlify/functions/web-search.mts), qui garde GROQ_API_KEY côté serveur Netlify.
 *
 * Modèles essayés dans l'ordre : quand l'un a atteint sa limite chez Groq (429), le suivant prend le relais (les
 * quotas s'additionnent). Les modèles gpt-oss cherchent sur le web avec l'outil intégré « browser_search ».
 */
export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";
export const GROQ_DEFAULT_MODELS = ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "qwen/qwen3.8-27b", "allam-2-7b"];

export const WEB_SEARCH_SYSTEM = [
  "Tu es l'assistant de recherche de Selio, un outil pour les revendeurs de vêtements d'occasion sur Vinted, en France.",
  "Cherche sur internet des informations récentes et fiables pour répondre à la question.",
  "Réponds en français, en 6 phrases au plus, concrètement (marques, prix, tendances, conseils d'annonce).",
  "N'invente aucun chiffre : si tu ne trouves pas, dis-le. Ne donne jamais de conseil pour contourner les règles de Vinted.",
].join(" ");

export interface GroqSearchResult { answer: string; sources: { title: string; url: string }[]; model: string }

export async function groqWebSearch(input: { apiKey: string; question: string; models?: string[]; baseUrl?: string; fetch?: typeof fetch; signal?: AbortSignal }): Promise<GroqSearchResult> {
  const doFetch = input.fetch ?? fetch;
  const models = (input.models?.length ? input.models : GROQ_DEFAULT_MODELS).filter((m, i, all) => m && all.indexOf(m) === i);
  let res: Response | null = null;
  let used = "";
  for (const model of models) {
    const web = /gpt-oss/.test(model) && !/safeguard/.test(model);
    used = model;
    res = await doFetch(`${(input.baseUrl ?? GROQ_BASE_URL).replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${input.apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: "system", content: WEB_SEARCH_SYSTEM }, { role: "user", content: input.question }], max_completion_tokens: 900, temperature: 0.3, ...(web ? { tools: [{ type: "browser_search" }], tool_choice: "auto" } : {}) }),
      signal: input.signal,
    });
    if (res.status !== 429) break;
  }
  if (!res || !res.ok) throw new Error(`Groq : ${res?.status ?? "aucune réponse"}`);
  const data = (await res.json()) as { choices?: { message?: { content?: string; executed_tools?: { search_results?: { results?: { title?: string; url?: string }[] } }[] } }[] };
  const message = data.choices?.[0]?.message;
  const answer = (message?.content ?? "").trim();
  if (!answer) throw new Error("réponse vide");
  const seen = new Set<string>();
  const sources = (message?.executed_tools ?? []).flatMap((t) => t.search_results?.results ?? [])
    .filter((r): r is { title?: string; url: string } => typeof r.url === "string" && /^https?:\/\//.test(r.url))
    .filter((r) => (seen.has(r.url) ? false : (seen.add(r.url), true)))
    .slice(0, 5)
    .map((r) => ({ title: (r.title ?? new URL(r.url).hostname).slice(0, 160), url: r.url }));
  return { answer: answer.slice(0, 3000), sources, model: used };
}
