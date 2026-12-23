import { stripStudioSimulatorHints } from "../prompts";
import { AIError, extractJson, toAIError, withTimeout, type AIProvider, type EmbedResult, type GenerateOptions, type GenerateRequest, type GenerateResult, type HealthResult, type StructuredRequest, type StructuredResult } from "../types";

/**
 * IA en ligne au format « OpenAI » (chat/completions) : Google Gemini (point d'accès compatible), Groq, OpenRouter,
 * Mistral, OpenAI… Utile quand la machine n'a pas de carte graphique (Ollama sur processeur : quelques mots par
 * seconde). Texte, sorties JSON et photos (images en data URL) ; embeddings seulement si un modèle est configuré.
 * La clé ne sort jamais du serveur.
 */
export interface OpenAICompatibleOptions {
  baseUrl: string;
  apiKey: string;
  model: string;
  /** Modèle pour les requêtes avec photos (par défaut : le même). */
  visionModel?: string;
  /** Modèle d'embedding (facultatif). */
  embedModel?: string;
  timeoutMs: number;
  maxOutputTokens: number;
  /** Nom affiché (« gemini », « groq »…) : déduit de l'adresse si absent. */
  label?: string;
  fetchImpl?: typeof fetch;
}

/** Place laissée à la réflexion de Gemini, en plus de la réponse demandée. */
export const GEMINI_THINKING_TOKENS = 3000;

interface ChatResponse {
  model?: string;
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string } | string;
}

export function providerLabel(baseUrl: string): string {
  const host = (() => {
    try {
      return new URL(baseUrl).hostname;
    } catch {
      return "";
    }
  })();
  if (host.includes("googleapis")) return "gemini";
  if (host.includes("groq")) return "groq";
  if (host.includes("openrouter")) return "openrouter";
  if (host.includes("mistral")) return "mistral";
  if (host.includes("openai")) return "openai";
  return "openai-compatible";
}

export class OpenAICompatibleProvider implements AIProvider {
  readonly name: string;
  readonly model: string;
  readonly visionModel: string;
  readonly canSeeImages = true;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: OpenAICompatibleOptions) {
    if (!opts.apiKey) throw new AIError("config", "Clé de l'IA en ligne absente (OPENAI_API_KEY)", false);
    this.name = opts.label ?? providerLabel(opts.baseUrl);
    this.model = opts.model;
    this.visionModel = opts.visionModel ?? opts.model;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  }

  private url(path: string): string {
    return `${this.opts.baseUrl.replace(/\/+$/, "")}${path}`;
  }

  private async post<T>(path: string, body: Record<string, unknown>, opts?: GenerateOptions): Promise<{ data: T; latencyMs: number }> {
    const started = Date.now();
    const t = withTimeout(opts?.timeoutMs ?? this.opts.timeoutMs, opts?.signal);
    try {
      const res = await this.fetchImpl(this.url(path), { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` }, body: JSON.stringify(body), signal: t.signal });
      if (res.status === 401 || res.status === 403) throw new AIError("config", `IA en ligne : clé refusée (${res.status})`, false);
      if (res.status === 404) throw new AIError("model_missing", `IA en ligne : modèle « ${String(body.model)} » introuvable`, false);
      if (res.status === 429) throw new AIError("rate_limited", "IA en ligne : quota atteint pour le moment (429)", true);
      if (!res.ok) throw new AIError("http", `IA en ligne : erreur ${res.status} ${(await res.text().catch(() => "")).slice(0, 200)}`, res.status >= 500);
      const data = (await res.json()) as T;
      return { data, latencyMs: Date.now() - started };
    } catch (err) {
      if (t.signal.aborted && t.signal.reason instanceof AIError) throw t.signal.reason;
      throw toAIError(err);
    } finally {
      t.clear();
    }
  }

  /** Messages au format chat : consigne système, puis texte et photos (data URL JPEG). */
  private messages(req: GenerateRequest, prompt: string): unknown[] {
    const images = req.images?.filter((i) => i.length > 0) ?? [];
    const content = images.length
      ? [{ type: "text", text: prompt }, ...images.map((b64) => ({ type: "image_url", image_url: { url: b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}` } }))]
      : prompt;
    return [...(req.system ? [{ role: "system", content: req.system }] : []), { role: "user", content }];
  }

  private body(req: GenerateRequest, prompt: string, json: boolean): Record<string, unknown> {
    const images = req.images?.filter((i) => i.length > 0) ?? [];
    const model = images.length ? this.visionModel : this.model;
    const wanted = Math.min(req.maxOutputTokens ?? this.opts.maxOutputTokens, this.opts.maxOutputTokens);
    // Les Gemini récents « réfléchissent » avant d'écrire, et cette réflexion compte dans max_tokens : avec 550 jetons la
    // réponse arrive vide ou coupée. Réflexion courte demandée, et place réservée pour elle.
    const gemini = /^gemini-/.test(model);
    return {
      model,
      messages: this.messages(req, prompt),
      temperature: req.temperature ?? 0.3,
      max_tokens: gemini ? wanted + GEMINI_THINKING_TOKENS : wanted,
      ...(gemini ? { reasoning_effort: "low" } : {}),
      ...(json ? { response_format: { type: "json_object" } } : {}),
    };
  }

  async health(opts?: GenerateOptions): Promise<HealthResult> {
    const started = Date.now();
    try {
      await this.generate({ system: "", prompt: "Réponds seulement : ok", maxOutputTokens: 5 }, { ...opts, timeoutMs: opts?.timeoutMs ?? 15_000 });
      return { ok: true, status: "healthy", message: `IA en ligne (${this.name}) joignable, modèle « ${this.model} »`, latencyMs: Date.now() - started, model: this.model, provider: this.name };
    } catch (err) {
      const e = toAIError(err);
      return { ok: false, status: "unavailable", message: `IA en ligne (${this.name}) : ${e.message}`, latencyMs: Date.now() - started, model: this.model, provider: this.name };
    }
  }

  async generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult> {
    const { data, latencyMs } = await this.post<ChatResponse>("/chat/completions", this.body(req, stripStudioSimulatorHints(req.prompt), false), opts);
    return {
      text: (data.choices?.[0]?.message?.content ?? "").trim(),
      usage: { promptTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 },
      latencyMs,
      model: data.model ?? this.model,
      provider: this.name,
    };
  }

  async generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>> {
    const prompt = `${stripStudioSimulatorHints(req.prompt)}\n\nRéponds UNIQUEMENT avec un objet JSON valide${req.example ? ` de la forme : ${JSON.stringify(req.example)}` : ""}.`;
    const body = this.body(req, prompt, true);
    const { data, latencyMs } = await this.post<ChatResponse>("/chat/completions", body, opts);
    const raw = (data.choices?.[0]?.message?.content ?? "").trim();
    let parsedJson: unknown;
    try {
      const json = extractJson(raw);
      parsedJson = json ? JSON.parse(json) : JSON.parse(raw);
    } catch {
      throw new AIError("invalid_output", "Le modèle n'a pas renvoyé de JSON exploitable", false, raw.slice(0, 300));
    }
    const parsed = req.schema.safeParse(parsedJson);
    if (!parsed.success) throw new AIError("invalid_output", `Sortie hors schéma ${req.schemaName} : ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, false, raw.slice(0, 300));
    return { data: parsed.data, raw, text: raw, usage: { promptTokens: data.usage?.prompt_tokens ?? 0, outputTokens: data.usage?.completion_tokens ?? 0 }, latencyMs, model: data.model ?? String(body.model), provider: this.name };
  }

  get embed(): ((texts: string[], opts?: GenerateOptions) => Promise<EmbedResult>) | undefined {
    const model = this.opts.embedModel;
    if (!model) return undefined;
    return async (texts, opts) => {
      const { data, latencyMs } = await this.post<{ data?: { embedding?: number[] }[]; usage?: { prompt_tokens?: number } }>("/embeddings", { model, input: texts }, opts);
      const embeddings = (data.data ?? []).map((d) => d.embedding ?? []);
      if (embeddings.length !== texts.length || embeddings.some((v) => v.length === 0)) throw new AIError("invalid_output", `IA en ligne : ${texts.length} vecteur(s) attendus`, false);
      return { embeddings, dimensions: embeddings[0]!.length, usage: { promptTokens: data.usage?.prompt_tokens ?? 0, outputTokens: 0 }, latencyMs, model, provider: this.name };
    };
  }
}
