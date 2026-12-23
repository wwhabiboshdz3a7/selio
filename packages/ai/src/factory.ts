import { loadAIConfig, type AIConfig } from "./config";
import { MockAIProvider } from "./providers/mock";
import { OllamaProvider } from "./providers/ollama";
import { OpenAICompatibleProvider } from "./providers/openai-compatible";
import { AIService, type AILogger, type QuotaGuard } from "./service";
import { AIError, type AIProvider, type GenerateOptions, type GenerateRequest, type GenerateResult, type HealthResult, type StructuredRequest, type StructuredResult } from "./types";

export interface ProviderDeps {
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
  /** Ticket à usage unique pour la fonction de relais Netlify (AI_VISION_PROVIDER=relay), rangé dans Redis par l'appelant. */
  issueRelayTicket?: () => Promise<string>;
}

export function createProvider(config: AIConfig, deps: ProviderDeps = {}): AIProvider {
  const base = baseProvider(config, deps);
  if (config.AI_VISION_PROVIDER === "same" || config.AI_PROVIDER === "openai" || config.AI_PROVIDER === "mock") return base;
  const main = config.OPENAI_VISION_MODEL ?? (config.AI_VISION_PROVIDER === "relay" ? "gemini-flash-latest" : config.OPENAI_MODEL);
  const second = config.OPENAI_VISION_FALLBACK_MODEL && config.OPENAI_VISION_FALLBACK_MODEL !== main ? config.OPENAI_VISION_FALLBACK_MODEL : null;
  if (config.AI_VISION_PROVIDER === "relay") {
    if (!deps.issueRelayTicket) return base;
    const relay = (model: string) => new RelayVisionProvider({ url: config.AI_VISION_RELAY_URL, model, issueTicket: deps.issueRelayTicket!, timeoutMs: Math.min(config.AI_TIMEOUT_MS, 30_000), maxOutputTokens: config.AI_MAX_OUTPUT_TOKENS, fetchImpl: deps.fetchImpl });
    return new VisionSplitProvider(base, [relay(main), ...(second ? [relay(second)] : [])], Date.now, { testRelay: config.AI_VISION_TEST_RELAY });
  }
  if (!config.OPENAI_API_KEY) return base;
  const online = (model: string) => new OpenAICompatibleProvider({
    baseUrl: config.OPENAI_BASE_URL,
    apiKey: config.OPENAI_API_KEY!,
    model,
    visionModel: model,
    timeoutMs: config.AI_TIMEOUT_MS,
    maxOutputTokens: config.AI_MAX_OUTPUT_TOKENS,
    fetchImpl: deps.fetchImpl,
  });
  return new VisionSplitProvider(base, [online(main), ...(second ? [online(second)] : [])], Date.now, { testRelay: config.AI_VISION_TEST_RELAY });
}

/**
 * Photos en ligne, reste sur la machine : une requête avec images va aux fournisseurs de vision, dans l'ordre ;
 * toutes les autres (texte, flux, embeddings, OCR) au fournisseur de base. Continuité : un fournisseur en ligne
 * qui a atteint son quota (429), en panne (5xx) ou trop lent est mis de côté une minute et le suivant prend le
 * relais ; en dernier recours, la photo va au modèle local (plus lent, mais Studio ne s'arrête pas).
 * La santé est celle de la base, complétée par celle de la vision (« degraded », jamais « unavailable »).
 */
export class VisionSplitProvider implements AIProvider {
  readonly name: string;
  readonly model: string;
  readonly canSeeImages = true;
  readonly ocrModel: string | null;
  readonly stream?: AIProvider["stream"];
  readonly embed?: AIProvider["embed"];
  readonly ocr?: AIProvider["ocr"];
  private readonly resting = new Map<AIProvider, number>();
  constructor(private readonly base: AIProvider, private readonly visions: AIProvider[], private readonly now: () => number = Date.now, private readonly opts: { testRelay?: boolean; retryMs?: number } = {}) {
    this.name = `${base.name}+${visions[0]?.name ?? "vision"}`;
    this.model = base.model;
    this.ocrModel = base.ocrModel ?? null;
    if (base.stream) this.stream = base.stream.bind(base);
    if (base.embed) this.embed = base.embed.bind(base);
    if (base.ocr) this.ocr = base.ocr.bind(base);
  }
  private async route<R>(req: { images?: string[] }, call: (p: AIProvider) => Promise<R>, signal?: AbortSignal): Promise<R> {
    if (!req.images?.some((i) => i.length > 0)) return call(this.base);
    const gone = new Set<AIProvider>();
    // Deux tours : une surcharge de Google dure quelques secondes, alors que le modèle local met plusieurs minutes par photo.
    for (const round of [0, 1]) {
     if (round === 1) {
      if (gone.size === this.visions.length) break;
      await new Promise((r) => setTimeout(r, this.opts.retryMs ?? 4_000));
      if (signal?.aborted) throw new AIError("cancelled", "Demande abandonnée", false);
     }
     for (const [i, p] of this.visions.entries()) {
      if (gone.has(p) || (round === 0 && (this.resting.get(p) ?? 0) > this.now())) continue;
      try {
        if (i === 0 && this.opts.testRelay) throw new AIError("rate_limited", "Essai du relais : quota simulé sur le premier modèle", true);
        return await call(p);
      } catch (err) {
        const code = err instanceof AIError ? err.code : null;
        // Studio ne s'arrête jamais sur une panne de l'IA en ligne (quota, clé, modèle retiré, réponse coupée…) : modèle
        // suivant, puis modèle local. Seul l'abandon par l'appelant s'arrête là.
        if (code === null || code === "cancelled") throw err;
        // Réponse illisible : propre à cette photo, le modèle n'est pas mis de côté.
        if (code !== "invalid_output") this.resting.set(p, this.now() + 60_000);
        // Clé refusée ou modèle retiré : inutile de redemander.
        if (code === "config" || code === "model_missing") gone.add(p);
      }
     }
    }
    return call(this.base);
  }
  generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult> {
    return this.route(req, (p) => p.generate(req, opts), opts?.signal);
  }
  generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>> {
    return this.route(req, (p) => p.generateStructured(req, opts), opts?.signal);
  }
  async health(opts?: GenerateOptions): Promise<HealthResult> {
    const vision = this.visions[0];
    const [b, v] = await Promise.all([this.base.health(opts), vision ? vision.health(opts).catch(() => null) : Promise.resolve(null)]);
    if (!b.ok || v?.ok) return b;
    return { ...b, status: b.status === "healthy" ? "degraded" : b.status, message: `${b.message} Photos (IA en ligne) : ${v?.message ?? "injoignable"}` };
  }
}

/**
 * Photos envoyées à la fonction Netlify `/fn/vision` (format OpenAI) : un ticket à usage unique par requête tient
 * lieu de clé ; la fonction le fait vérifier par l'API Selio, puis appelle Gemini avec les clés gardées sur Netlify.
 * Santé : simple lecture de la fonction (aucune requête à Gemini, aucun quota consommé).
 */
export class RelayVisionProvider implements AIProvider {
  readonly name = "gemini-netlify";
  readonly model: string;
  readonly canSeeImages = true;
  private readonly fetchImpl: typeof fetch;
  constructor(private readonly o: { url: string; model: string; issueTicket: () => Promise<string>; timeoutMs: number; maxOutputTokens: number; fetchImpl?: typeof fetch }) {
    this.model = o.model;
    this.fetchImpl = o.fetchImpl ?? globalThis.fetch;
  }
  private async online(): Promise<OpenAICompatibleProvider> {
    let ticket: string;
    try {
      ticket = await this.o.issueTicket();
    } catch (err) {
      throw new AIError("unavailable", "Relais des photos : ticket impossible à créer (Redis)", true, err);
    }
    return new OpenAICompatibleProvider({ baseUrl: this.o.url, apiKey: ticket, model: this.o.model, visionModel: this.o.model, label: this.name, timeoutMs: this.o.timeoutMs, maxOutputTokens: this.o.maxOutputTokens, fetchImpl: this.fetchImpl });
  }
  async generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult> {
    return (await this.online()).generate(req, opts);
  }
  async generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>> {
    return (await this.online()).generateStructured(req, opts);
  }
  async health(): Promise<HealthResult> {
    const started = Date.now();
    const done = (ok: boolean, message: string): HealthResult => ({ ok, status: ok ? "healthy" : "unavailable", message, latencyMs: Date.now() - started, model: this.model, provider: this.name });
    try {
      const res = await this.fetchImpl(this.o.url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      const body = (await res.json().catch(() => null)) as { configured?: boolean; keys?: number } | null;
      if (!res.ok || !body) return done(false, `Relais des photos (Netlify) injoignable (${res.status})`);
      return body.configured ? done(true, `Relais des photos (Netlify) prêt : ${body.keys ?? 1} clé(s)`) : done(false, "Relais des photos (Netlify) : aucune clé Gemini réglée sur Netlify");
    } catch {
      return done(false, "Relais des photos (Netlify) injoignable");
    }
  }
}

function baseProvider(config: AIConfig, deps: ProviderDeps): AIProvider {
  switch (config.AI_PROVIDER) {
    case "ollama":
      return new OllamaProvider({
        baseUrl: config.OLLAMA_BASE_URL,
        model: config.OLLAMA_MODEL,
        visionModel: config.OLLAMA_VISION_MODEL,
        embedModel: config.OLLAMA_EMBED_MODEL,
        ocrModel: config.OLLAMA_OCR_MODEL,
        timeoutMs: config.AI_TIMEOUT_MS,
        contextLimit: config.AI_CONTEXT_LIMIT,
        maxOutputTokens: config.AI_MAX_OUTPUT_TOKENS,
        chatModel: config.OLLAMA_CHAT_MODEL,
        keepAlive: config.OLLAMA_KEEP_ALIVE,
        keepAliveByRole: { text: config.OLLAMA_KEEP_ALIVE_TEXT, chat: config.OLLAMA_KEEP_ALIVE_CHAT, vision: config.OLLAMA_KEEP_ALIVE_VISION, embed: config.OLLAMA_KEEP_ALIVE_EMBED },
        think: config.OLLAMA_THINK,
        fetchImpl: deps.fetchImpl,
        headers: { ...(config.OLLAMA_AUTH_HEADER ? { authorization: config.OLLAMA_AUTH_HEADER } : {}), ...(deps.headers ?? {}) },
      });
    case "openai":
      return new OpenAICompatibleProvider({
        baseUrl: config.OPENAI_BASE_URL,
        apiKey: config.OPENAI_API_KEY ?? "",
        model: config.OPENAI_MODEL,
        visionModel: config.OPENAI_VISION_MODEL,
        embedModel: config.OPENAI_EMBED_MODEL,
        timeoutMs: config.AI_TIMEOUT_MS,
        maxOutputTokens: config.AI_MAX_OUTPUT_TOKENS,
        fetchImpl: deps.fetchImpl,
      });
    case "mock":
    default:
      return new MockAIProvider();
  }
}

export function createAIService(opts: { env?: Record<string, string | undefined>; config?: AIConfig; quota?: QuotaGuard; allowFallback: boolean; fetchImpl?: typeof fetch; logger?: AILogger; issueRelayTicket?: () => Promise<string> }): AIService {
  const config = opts.config ?? loadAIConfig(opts.env);
  const provider = createProvider(config, { fetchImpl: opts.fetchImpl, issueRelayTicket: opts.issueRelayTicket });
  return new AIService({
    provider,
    concurrency: config.AI_MAX_CONCURRENCY,
    maxPending: config.AI_QUEUE_MAX_PENDING,
    circuitFailures: config.AI_CIRCUIT_FAILURES,
    circuitCooldownMs: config.AI_CIRCUIT_COOLDOWN_MS,
    timeoutMs: config.AI_TIMEOUT_MS,
    quota: opts.quota,
    allowFallback: opts.allowFallback,
    chat: { contextLimit: config.AI_CHAT_CONTEXT_LIMIT, maxOutputTokens: config.AI_CHAT_MAX_OUTPUT_TOKENS },
    logger: opts.logger,
  });
}
