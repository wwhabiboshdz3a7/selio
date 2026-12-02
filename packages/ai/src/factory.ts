import { loadAIConfig, type AIConfig } from "./config";
import { MockAIProvider } from "./providers/mock";
import { OllamaProvider } from "./providers/ollama";
import { OpenAICompatibleProvider } from "./providers/openai-compatible";
import { AIService, type AILogger, type QuotaGuard } from "./service";
import type { AIProvider } from "./types";

export function createProvider(config: AIConfig, deps: { fetchImpl?: typeof fetch; headers?: Record<string, string> } = {}): AIProvider {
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
