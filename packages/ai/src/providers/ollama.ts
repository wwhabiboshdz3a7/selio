import { stripStudioSimulatorHints } from "../prompts";
import { AIError, extractJson, toAIError, withTimeout, type AIProvider, type EmbedResult, type ExpectedModel, type GenerateOptions, type GenerateRequest, type GenerateResult, type HealthResult, type OcrRequest, type OcrResult, type StructuredRequest, type StructuredResult } from "../types";

/** Délai minimal d'un appel avec photos (chargement du modèle de vision compris). */
export const VISION_TIMEOUT_MS = 180_000;

export interface OllamaOptions {
  baseUrl: string;
  /** « Mon IA perso » : modèle de texte. */
  model: string;
  /** Modèle 1, « les photos » : utilisé quand la requête contient des images. */
  visionModel?: string;
  /** Modèle 2, « les prix » : utilisé par `embed()`. */
  embedModel?: string;
  /** OCR d'essai des étiquettes (facultatif) : utilisé par `ocr()`, en second recours seulement. */
  ocrModel?: string;
  timeoutMs: number;
  contextLimit: number;
  maxOutputTokens: number;
  /**
   * Modèle de discussion léger (OLLAMA_CHAT_MODEL, facultatif) : réponses courtes de l'assistant d'aide
   * (requêtes `chat: true`). Absent : le modèle de texte. Absent du serveur : repli sur le modèle de texte.
   */
  chatModel?: string;
  /** keep_alive envoyé à chaque appel (modèle gardé chargé) ; absent : réglage d'Ollama (5 min). */
  keepAlive?: string;
  /** keep_alive propre à un rôle (OLLAMA_KEEP_ALIVE_TEXT/_CHAT/_VISION/_EMBED) ; absent : `keepAlive`. */
  keepAliveByRole?: Partial<Record<"text" | "chat" | "vision" | "embed", string>>;
  /** Réflexion des modèles qui en ont une ; false par défaut (envoie think:false, retiré si le serveur le refuse). */
  think?: boolean;
  /** Injectable pour les tests (HTTP simulé). */
  fetchImpl?: typeof fetch;
  /** En-têtes additionnels (ex. jeton d'une passerelle authentifiée devant Ollama). */
  headers?: Record<string, string>;
}

interface OllamaGenerateResponse {
  response?: string;
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  /** Durées en nanosecondes (renvoyées avec la réponse finale). */
  total_duration?: number;
  load_duration?: number;
  prompt_eval_duration?: number;
  eval_duration?: number;
  model?: string;
  error?: string;
}

const NS_PER_MS = 1_000_000;

interface OllamaEmbedResponse {
  model?: string;
  embeddings?: unknown;
  prompt_eval_count?: number;
  error?: string;
}

/**
 * Un modèle est présent si son nom exact figure dans /api/tags ; sans étiquette
 * (« qwen3-vl »), Ollama résout « :latest ». Une autre étiquette (« :4b » pour
 * « :0.6b ») est un autre modèle : la génération répondrait 404.
 */
export function hasModel(installed: string[], expected: string): boolean {
  const want = expected.includes(":") ? expected : `${expected}:latest`;
  return installed.some((n) => n === expected || n === want);
}

/**
 * Provider Ollama côté serveur uniquement (jamais appelé depuis un navigateur).
 * Routage : les requêtes avec images vont au modèle de vision, `embed()` au
 * modèle d'embedding, tout le reste au modèle de texte (« mon IA perso »).
 * Utilise /api/generate avec `stream:false` et `format:"json"` pour les sorties structurées.
 */
export class OllamaProvider implements AIProvider {
  readonly name = "ollama";
  readonly model: string;
  readonly visionModel: string | null;
  readonly embedModel: string | null;
  readonly ocrModel: string | null;
  readonly chatModel: string | null;
  private readonly fetchImpl: typeof fetch;
  /** Faux après un « modèle introuvable » du modèle de discussion : l'aide repasse au modèle de texte. */
  private chatModelUsable = true;
  /** Faux après un refus du paramètre « think » par le serveur Ollama (version ancienne) : plus jamais envoyé. */
  private sendThink = true;

  constructor(private readonly opts: OllamaOptions) {
    this.model = opts.model;
    this.visionModel = opts.visionModel ?? null;
    this.embedModel = opts.embedModel ?? null;
    this.ocrModel = opts.ocrModel ?? null;
    this.chatModel = opts.chatModel && opts.chatModel !== opts.model ? opts.chatModel : null;
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    if (!this.fetchImpl) throw new AIError("config", "fetch indisponible dans cet environnement");
  }

  private url(path: string): string {
    return this.opts.baseUrl.replace(/\/+$/, "") + path;
  }

  private headers(): Record<string, string> {
    return { "content-type": "application/json", accept: "application/json", ...(this.opts.headers ?? {}) };
  }

  /** Vrai seulement si un modèle de vision est configuré (OLLAMA_VISION_MODEL) : sinon les photos ne sont pas lues. */
  get canSeeImages(): boolean {
    return this.visionModel !== null;
  }

  /**
   * Les modèles attendus par la configuration, dans l'ordre texte, vision, embed, puis l'OCR d'essai
   * (facultatif, seulement s'il est configuré : jamais compté comme manquant quand il ne l'est pas).
   */
  expectedModels(installed: string[] = []): ExpectedModel[] {
    const out: ExpectedModel[] = [{ role: "text", name: this.model, present: hasModel(installed, this.model) }];
    if (this.visionModel) out.push({ role: "vision", name: this.visionModel, present: hasModel(installed, this.visionModel) });
    if (this.embedModel) out.push({ role: "embed", name: this.embedModel, present: hasModel(installed, this.embedModel) });
    if (this.ocrModel) out.push({ role: "ocr", name: this.ocrModel, present: hasModel(installed, this.ocrModel), optional: true });
    return out;
  }

  async health(opts?: GenerateOptions): Promise<HealthResult> {
    const started = Date.now();
    const t = withTimeout(opts?.timeoutMs ?? Math.min(this.opts.timeoutMs, 10_000), opts?.signal);
    try {
      const res = await this.fetchImpl(this.url("/api/tags"), { headers: this.headers(), signal: t.signal });
      const latencyMs = Date.now() - started;
      if (!res.ok) return { ok: false, status: "unavailable", message: `Ollama a répondu ${res.status}`, latencyMs, model: this.model, provider: this.name };
      const body = (await res.json()) as { models?: { name: string }[] };
      const installed = (body.models ?? []).map((m) => m.name);
      const all = this.expectedModels(installed);
      // L'OCR d'essai est facultatif : absent, il est signalé à part et ne dégrade jamais la santé.
      const models = all.filter((m) => !m.optional);
      const optional = all.filter((m) => m.optional);
      const missing = models.filter((m) => !m.present).map((m) => m.name);
      const optionalMissing = optional.filter((m) => !m.present).map((m) => m.name);
      const details = { models: all, missing, installed, ...(optional.length > 0 ? { optionalMissing } : {}) };
      const pull = missing.map((m) => `ollama pull ${m}`).join(" ; ");
      const ocrNote = optionalMissing.length > 0 ? ` OCR d'essai « ${optionalMissing.join(" », « ")} » absent (facultatif, ollama pull ${optionalMissing.join(" ; ollama pull ")}) : les étiquettes sont lues sans second recours.` : "";
      if (!models[0]!.present) {
        return { ok: false, status: "unavailable", message: `Serveur joignable mais modèle de texte « ${this.model} » absent (${pull})`, latencyMs, model: this.model, provider: this.name, details };
      }
      if (missing.length > 0) {
        const roles = models.filter((m) => !m.present).map((m) => (m.role === "vision" ? "les photos ne seront pas lues" : "les prix comparables ne seront pas retrouvés"));
        return { ok: false, status: "degraded", message: `Modèle de texte présent, mais ${missing.length > 1 ? "modèles" : "modèle"} « ${missing.join(" », « ")} » absent${missing.length > 1 ? "s" : ""} (${pull}) : ${roles.join(", ")}${ocrNote ? `.${ocrNote}` : ""}`, latencyMs, model: this.model, provider: this.name, details };
      }
      const present = all.filter((m) => m.present);
      return { ok: true, status: "healthy", message: `Ollama joignable, ${present.length > 1 ? "modèles" : "modèle"} « ${present.map((m) => m.name).join(" », « ")} » présent${present.length > 1 ? "s" : ""}${ocrNote ? `.${ocrNote}` : ""}`, latencyMs, model: this.model, provider: this.name, details };
    } catch (err) {
      const e = toAIError(err);
      return { ok: false, status: "unavailable", message: e.code === "timeout" ? "Délai de connexion dépassé" : `Ollama injoignable : ${e.message}`, latencyMs: Date.now() - started, model: this.model, provider: this.name };
    } finally {
      t.clear();
    }
  }

  /** POST JSON vers Ollama avec délai, annulation et traduction des erreurs HTTP en AIError. */
  private async post<T extends { error?: string }>(path: string, body: Record<string, unknown>, opts?: GenerateOptions): Promise<{ data: T; latencyMs: number }> {
    const started = Date.now();
    // Photos (Studio, lancé en arrière-plan) : jusqu'à 3 min, le temps de charger le modèle de vision s'il dormait.
    const withImages = Array.isArray(body.images) && body.images.length > 0;
    const t = withTimeout(opts?.timeoutMs ?? (withImages ? Math.max(this.opts.timeoutMs, VISION_TIMEOUT_MS) : this.opts.timeoutMs), opts?.signal);
    try {
      const res = await this.fetchImpl(this.url(path), { method: "POST", headers: this.headers(), body: JSON.stringify(body), signal: t.signal });
      if (res.status === 404) {
        const text = await safeText(res);
        if (/model/i.test(text)) throw new AIError("model_missing", `Modèle « ${String(body.model ?? this.model)} » introuvable sur le serveur Ollama (ollama pull ${String(body.model ?? this.model)})`, false);
        throw new AIError("http", `Ollama 404 : ${text.slice(0, 200)}`, false);
      }
      if (res.status === 429) throw new AIError("rate_limited", "Ollama sature (429)", true);
      if (!res.ok) throw new AIError("http", `Ollama a répondu ${res.status} : ${(await safeText(res)).slice(0, 200)}`, res.status >= 500);
      if (body.stream === true && opts?.onToken) {
        const data = (await readNdjson(res, opts.onToken)) as T;
        if (data.error) throw new AIError("http", `Ollama : ${data.error}`, false);
        return { data, latencyMs: Date.now() - started };
      }
      const data = (await res.json()) as T;
      if (data.error) throw new AIError("http", `Ollama : ${data.error}`, false);
      return { data, latencyMs: Date.now() - started };
    } catch (err) {
      if (t.signal.aborted && t.signal.reason instanceof AIError) throw t.signal.reason;
      throw toAIError(err);
    } finally {
      t.clear();
    }
  }

  /** keep_alive du modèle appelé : réglage de son rôle, sinon le réglage général. */
  private keepAliveFor(model: string): string | undefined {
    const byRole = this.opts.keepAliveByRole ?? {};
    const role = model === this.chatModel ? "chat" : model === this.visionModel ? "vision" : model === this.embedModel ? "embed" : "text";
    return byRole[role] ?? this.opts.keepAlive;
  }

  /**
   * POST /api/generate. Avec `opts.onToken`, la réponse est lue en flux (`stream: true`) et chaque morceau
   * est transmis aussitôt ; le résultat renvoyé est le même qu'un appel classique (texte complet).
   */
  private async call(body: Record<string, unknown>, opts?: GenerateOptions): Promise<{ data: OllamaGenerateResponse; latencyMs: number }> {
    const model = String(body.model ?? this.model);
    const keepAlive = this.keepAliveFor(model);
    const streamed = Boolean(opts?.onToken);
    let firstTokenAt: number | null = null;
    const started = Date.now();
    const callOpts: GenerateOptions | undefined = streamed
      ? { ...opts, onToken: (chunk) => { if (firstTokenAt === null) firstTokenAt = Date.now(); opts!.onToken!(chunk); } }
      : opts;
    const base = { ...body, stream: streamed, ...(keepAlive ? { keep_alive: keepAlive } : {}) };
    const send = async (payload: Record<string, unknown>) => {
      if (!this.sendThink) return this.post<OllamaGenerateResponse>("/api/generate", payload, callOpts);
      try {
        return await this.post<OllamaGenerateResponse>("/api/generate", { ...payload, think: this.opts.think ?? false }, callOpts);
      } catch (err) {
        // Serveur ou modèle qui ne connaît pas « think » : renvoyé une fois sans, puis plus jamais envoyé.
        if (err instanceof AIError && /think/i.test(err.message)) {
          this.sendThink = false;
          return this.post<OllamaGenerateResponse>("/api/generate", payload, callOpts);
        }
        throw err;
      }
    };
    let result: { data: OllamaGenerateResponse; latencyMs: number };
    try {
      result = await send(base);
    } catch (err) {
      // Modèle de discussion absent du serveur : l'aide repasse au modèle de texte (une fois pour toutes).
      if (err instanceof AIError && err.code === "model_missing" && this.chatModel && model === this.chatModel && firstTokenAt === null) {
        this.chatModelUsable = false;
        const options = { ...(body.options as Record<string, unknown> | undefined), num_ctx: this.opts.contextLimit };
        return this.call({ ...body, model: this.model, options }, opts);
      }
      throw err;
    }
    const d = result.data;
    const evalMs = d.eval_duration ? d.eval_duration / NS_PER_MS : null;
    const loadMs = d.load_duration ? Math.round(d.load_duration / NS_PER_MS) : null;
    const estimatedFirst = d.load_duration !== undefined || d.prompt_eval_duration !== undefined ? Math.round(((d.load_duration ?? 0) + (d.prompt_eval_duration ?? 0)) / NS_PER_MS) : null;
    opts?.onStats?.({
      model: d.model ?? model,
      firstTokenMs: firstTokenAt !== null ? firstTokenAt - started : estimatedFirst,
      totalMs: result.latencyMs,
      loadMs,
      promptTokens: d.prompt_eval_count ?? 0,
      outputTokens: d.eval_count ?? 0,
      tokensPerSecond: evalMs && d.eval_count ? Math.round((d.eval_count / (evalMs / 1000)) * 10) / 10 : null,
      streamed,
    });
    return result;
  }

  /**
   * Options de génération. Le contexte réduit d'une requête (`contextLimit`) ne vaut que pour le modèle de
   * discussion à part : changer num_ctx d'un modèle déjà chargé oblige Ollama à le RECHARGER (plusieurs minutes
   * sur processeur), donc le modèle de texte, partagé avec les autres fonctions, garde toujours AI_CONTEXT_LIMIT.
   */
  private options(req: GenerateRequest, model?: string): Record<string, unknown> {
    const own = req.contextLimit !== undefined && this.chatModel !== null && model === this.chatModel;
    return {
      num_ctx: own ? Math.min(req.contextLimit!, this.opts.contextLimit) : this.opts.contextLimit,
      num_predict: Math.min(req.maxOutputTokens ?? this.opts.maxOutputTokens, this.opts.maxOutputTokens),
      temperature: req.temperature ?? 0.3,
    };
  }

  /**
   * Modèle et images à envoyer : le modèle de vision n'est utilisé que si la requête contient des photos ;
   * une requête `chat` va au modèle de discussion léger s'il est configuré (et présent).
   */
  private target(req: GenerateRequest): { model: string; images?: string[] } {
    const images = req.images?.filter((i) => i.length > 0) ?? [];
    if (images.length > 0 && this.visionModel) return { model: this.visionModel, images };
    if (req.chat && this.chatModel && this.chatModelUsable) return { model: this.chatModel };
    return { model: this.model };
  }

  async generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult> {
    const target = this.target(req);
    const { data, latencyMs } = await this.call({ ...target, system: req.system, prompt: stripStudioSimulatorHints(req.prompt), stream: false, options: this.options(req, target.model) }, opts);
    return {
      text: (data.response ?? "").trim(),
      usage: { promptTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 },
      latencyMs,
      model: data.model ?? this.model,
      provider: this.name,
    };
  }

  async generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>> {
    // Les indices du simulateur Studio ne partent jamais vers un vrai modèle : il ne doit lire que les photos.
    const prompt = `${stripStudioSimulatorHints(req.prompt)}\n\nRéponds UNIQUEMENT avec un objet JSON valide${req.example ? ` de la forme : ${JSON.stringify(req.example)}` : ""}.`;
    const target = this.target(req);
    const { data, latencyMs } = await this.call({ ...target, system: req.system, prompt, stream: false, format: "json", options: this.options(req, target.model) }, opts);
    const raw = (data.response ?? "").trim();
    const json = extractJson(raw);
    let parsedJson: unknown;
    try {
      parsedJson = json ? JSON.parse(json) : JSON.parse(raw);
    } catch {
      throw new AIError("invalid_output", "Le modèle n'a pas renvoyé de JSON exploitable", false, raw.slice(0, 300));
    }
    const parsed = req.schema.safeParse(parsedJson);
    if (!parsed.success) {
      throw new AIError("invalid_output", `Sortie hors schéma ${req.schemaName} : ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, false, raw.slice(0, 300));
    }
    return {
      data: parsed.data,
      raw,
      text: raw,
      usage: { promptTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 },
      latencyMs,
      model: data.model ?? target.model,
      provider: this.name,
    };
  }

  /**
   * Vecteurs d'embedding via POST /api/embed ({ model, input }) sur le modèle 2.
   * Un vecteur par texte, dans l'ordre ; les textes vides sont refusés (le
   * modèle renverrait un vecteur sans signification).
   */
  async embed(texts: string[], opts?: GenerateOptions): Promise<EmbedResult> {
    const model = this.embedModel;
    if (!model) throw new AIError("config", "Aucun modèle d'embedding configuré (OLLAMA_EMBED_MODEL)", false);
    if (texts.length === 0) return { embeddings: [], dimensions: 0, usage: { promptTokens: 0, outputTokens: 0 }, latencyMs: 0, model, provider: this.name };
    if (texts.some((t) => typeof t !== "string" || t.trim().length === 0)) throw new AIError("config", "Chaque texte à vectoriser doit être non vide", false);
    const { data, latencyMs } = await this.post<OllamaEmbedResponse>("/api/embed", { model, input: texts, ...(this.keepAliveFor(model) ? { keep_alive: this.keepAliveFor(model) } : {}) }, opts);
    const embeddings = data.embeddings;
    if (!Array.isArray(embeddings) || embeddings.length !== texts.length || !embeddings.every((v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number" && Number.isFinite(x)))) {
      throw new AIError("invalid_output", `Ollama n'a pas renvoyé ${texts.length} vecteur(s) numérique(s) pour « ${model} »`, false);
    }
    const vectors = embeddings as number[][];
    return {
      embeddings: vectors,
      dimensions: vectors[0]!.length,
      usage: { promptTokens: data.prompt_eval_count ?? 0, outputTokens: 0 },
      latencyMs,
      model: data.model ?? model,
      provider: this.name,
    };
  }

  /**
   * OCR d'essai des étiquettes difficiles (OLLAMA_OCR_MODEL, ex. GLM-OCR) via POST /api/generate avec
   * l'image : renvoie le texte brut reconnu. Facultatif et jamais utilisé seul : le service le donne au
   * modèle 1 comme une DONNÉE à relire sur la photo. Non configuré : AIError « config ».
   */
  async ocr(req: OcrRequest, opts?: GenerateOptions): Promise<OcrResult> {
    const model = this.ocrModel;
    if (!model) throw new AIError("config", "Aucun modèle OCR configuré (OLLAMA_OCR_MODEL, facultatif)", false);
    const images = req.images.filter((i) => i.length > 0);
    if (images.length === 0) throw new AIError("input_rejected", "Aucune image d'étiquette pour l'OCR", false);
    const { data, latencyMs } = await this.call(
      // Un modèle OCR ne reçoit que sa consigne : aucun indice [[…]] (ni du simulateur, ni de rôle).
      { model, prompt: req.prompt.replace(/\s*\[\[[a-zA-Z]+:[^\]]*\]\]/g, "").trim(), images, stream: false, options: { num_ctx: this.opts.contextLimit, num_predict: Math.min(req.maxOutputTokens ?? 300, this.opts.maxOutputTokens), temperature: 0 } },
      opts,
    );
    return { text: (data.response ?? "").trim(), usage: { promptTokens: data.prompt_eval_count ?? 0, outputTokens: data.eval_count ?? 0 }, latencyMs, model: data.model ?? model, provider: this.name };
  }

  /** Texte au fil de l'eau (même chemin que `generate`, réponse lue en flux). */
  async *stream(req: GenerateRequest, opts?: GenerateOptions): AsyncIterable<string> {
    const chunks: string[] = [];
    let wake: (() => void) | null = null;
    let finished = false;
    let failure: unknown = null;
    void this.generate(req, { ...opts, onToken: (c) => { chunks.push(c); wake?.(); } }).then(
      () => { finished = true; wake?.(); },
      (err: unknown) => { failure = err; finished = true; wake?.(); },
    );
    for (;;) {
      while (chunks.length > 0) yield chunks.shift()!;
      if (finished) break;
      await new Promise<void>((r) => { wake = r; });
      wake = null;
    }
    if (failure) throw toAIError(failure);
  }
}

/**
 * Lit une réponse NDJSON d'Ollama (`stream: true`) : transmet chaque morceau de texte, puis renvoie
 * l'équivalent d'une réponse non streamée (texte complet + compteurs et durées du dernier message).
 */
async function readNdjson(res: Response, onToken: (chunk: string) => void): Promise<OllamaGenerateResponse> {
  if (!res.body) throw new AIError("http", "Ollama n'a renvoyé aucun flux", true);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let text = "";
  let last: OllamaGenerateResponse = {};
  const handle = (line: string): boolean => {
    if (!line) return false;
    let chunk: OllamaGenerateResponse;
    try {
      chunk = JSON.parse(line) as OllamaGenerateResponse;
    } catch {
      throw new AIError("invalid_output", "Flux Ollama illisible", true, line.slice(0, 200));
    }
    if (chunk.error) throw new AIError("http", `Ollama : ${chunk.error}`, false);
    if (chunk.response) {
      text += chunk.response;
      onToken(chunk.response);
    }
    last = chunk;
    return chunk.done === true;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (handle(line)) {
        void reader.cancel().catch(() => undefined);
        return { ...last, response: text };
      }
    }
  }
  handle(buffer.trim());
  if (!last.done) throw new AIError("unavailable", "Le flux Ollama s'est interrompu avant la fin de la réponse", true);
  return { ...last, response: text };
}

async function safeText(res: Response): Promise<string> {
  try {
    return await res.text();
  } catch {
    return "";
  }
}
