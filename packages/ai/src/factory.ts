import { loadAIConfig, type AIConfig } from "./config";
import { MockAIProvider } from "./providers/mock";
import { OllamaProvider } from "./providers/ollama";
import { OpenAICompatibleProvider } from "./providers/openai-compatible";
import { AIService, type AILogger, type QuotaGuard } from "./service";
import { AIError, type AIProvider, type GenerateOptions, type GenerateRequest, type GenerateResult, type HealthResult, type StructuredRequest, type StructuredResult } from "./types";

export function createProvider(config: AIConfig, deps: { fetchImpl?: typeof fetch; headers?: Record<string, string> } = {}): AIProvider {
  const base = baseProvider(config, deps);
  if (config.AI_VISION_PROVIDER !== "openai" || config.AI_PROVIDER === "openai" || config.AI_PROVIDER === "mock") return base;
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
  const main = config.OPENAI_VISION_MODEL ?? config.OPENAI_MODEL;
  const fallback = config.OPENAI_VISION_FALLBACK_MODEL && config.OPENAI_VISION_FALLBACK_MODEL !== main ? [online(config.OPENAI_VISION_FALLBACK_MODEL)] : [];
  return new VisionSplitProvider(base, [online(main), ...fallback], Date.now, { testRelay: config.AI_VISION_TEST_RELAY });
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
  constructor(private readonly base: AIProvider, private readonly visions: AIProvider[], private readonly now: () => number = Date.now, private readonly opts: { testRelay?: boolean } = {}) {
    this.name = `${base.name}+${visions[0]?.name ?? "vision"}`;
    this.model = base.model;
    this.ocrModel = base.ocrModel ?? null;
    if (base.stream) this.stream = base.stream.bind(base);
    if (base.embed) this.embed = base.embed.bind(base);
    if (base.ocr) this.ocr = base.ocr.bind(base);
  }
  private async route<R>(req: { images?: string[] }, call: (p: AIProvider) => Promise<R>): Promise<R> {
    if (!req.images?.some((i) => i.length > 0)) return call(this.base);
    for (const [i, p] of this.visions.entries()) {
      if ((this.resting.get(p) ?? 0) > this.now()) continue;
      try {
        if (i === 0 && this.opts.testRelay) throw new AIError("rate_limited", "Essai du relais : quota simulé sur le premier modèle", true);
        return await call(p);
      } catch (err) {
        const code = err instanceof AIError ? err.code : null;
        const passOn = code === "rate_limited" || code === "timeout" || code === "unavailable" || (code === "http" && (err as AIError).retryable);
        if (!passOn) throw err;
        this.resting.set(p, this.now() + 60_000);
      }
    }
    return call(this.base);
  }
  generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult> {
    return this.route(req, (p) => p.generate(req, opts));
  }
  generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>> {
    return this.route(req, (p) => p.generateStructured(req, opts));
  }
  async health(opts?: GenerateOptions): Promise<HealthResult> {
    const vision = this.visions[0];
    const [b, v] = await Promise.all([this.base.health(opts), vision ? vision.health(opts).catch(() => null) : Promise.resolve(null)]);
    if (!b.ok || v?.ok) return b;
    return { ...b, status: b.status === "healthy" ? "degraded" : b.status, message: `${b.message} Photos (IA en ligne) : ${v?.message ?? "injoignable"}` };
  }
}

function baseProvider(config: AIConfig, deps: { fetchImpl?: typeof fetch; headers?: Record<string, string> }): AIProvider {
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

export function createAIService(opts: { env?: Record<string, string | undefined>; config?: AIConfig; quota?: QuotaGuard; allowFallback: boolean; fetchImpl?: typeof fetch; logger?: AILogger }): AIService {
  const config = opts.config ?? loadAIConfig(opts.env);
  const provider = createProvider(config, { fetchImpl: opts.fetchImpl });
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
