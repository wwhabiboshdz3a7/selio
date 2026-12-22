import { z } from "zod";

export const aiConfigSchema = z.object({
  AI_PROVIDER: z.enum(["mock", "ollama", "openai"]).default("mock"),
  /**
   * Fournisseur des requêtes AVEC photos (Studio, lecture des étiquettes). « same » (défaut) : le même que
   * AI_PROVIDER. « openai » : les photos partent à l'IA en ligne (OPENAI_*, Gemini par défaut, offre gratuite),
   * le texte, les embeddings et l'OCR restent sur AI_PROVIDER (Ollama). Pour une machine sans carte graphique.
   */
  AI_VISION_PROVIDER: z.enum(["same", "openai", "relay"]).default("same"),
  /**
   * « relay » : les photos passent par la fonction Netlify du site (clés Gemini gardées sur Netlify, jamais sur la
   * machine), avec un ticket à usage unique vérifié par l'API. Adresse de la fonction (compatible OpenAI).
   */
  AI_VISION_RELAY_URL: z.string().url().default("https://seliovprod.netlify.app/fn/vision"),
  /**
   * Essai du relais (à remettre à false après l'essai) : le premier modèle de vision en ligne répond « quota atteint »
   * sans être appelé, pour vérifier en vrai que le modèle de secours puis le modèle local prennent le relais.
   */
  AI_VISION_TEST_RELAY: z.enum(["true", "false", "1", "0", ""]).default("false").transform((v) => v === "true" || v === "1"),
  /**
   * IA en ligne au format OpenAI (AI_PROVIDER=openai) : Google Gemini par défaut (point d'accès compatible ; noms « -latest » : Google y range toujours son modèle actuel, un nom numéroté finit retiré), ou Groq,
   * OpenRouter, Mistral… La clé reste dans deploy/.env.
   */
  OPENAI_BASE_URL: z.string().url().default("https://generativelanguage.googleapis.com/v1beta/openai"),
  OPENAI_API_KEY: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  OPENAI_MODEL: z.string().default("gemini-flash-latest").transform((v) => v.trim() || "gemini-flash-latest"),
  OPENAI_VISION_MODEL: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  /**
   * Avec AI_VISION_PROVIDER=openai ou relay : modèle de secours quand le premier a atteint son quota (quota gratuit distinct
   * par modèle chez Gemini). Vide : pas de second modèle. En dernier recours, les photos vont au modèle local.
   */
  OPENAI_VISION_FALLBACK_MODEL: z.string().default("gemini-flash-lite-latest").transform((v) => (v.trim() ? v.trim() : undefined)),
  OPENAI_EMBED_MODEL: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  OLLAMA_BASE_URL: z.string().url().default("http://127.0.0.1:11434"),
  /**
   * « Mon IA perso », la voix : modèle de texte (réponses aux acheteurs,
   * annonces, aide). Son nom est donné à part par Ibrahim ; la valeur par
   * défaut ne sert qu'au démarrage.
   */
  OLLAMA_MODEL: z.string().min(1).default("qwen2.5:7b-instruct"),
  /**
   * Modèle 1, « les photos » : modèle multimodal (Studio, lecture et contrôle
   * des photos). Absent de l'environnement : « qwen3-vl:8b ». Explicitement
   * vide : le générateur n'envoie que les indications textuelles au modèle
   * de texte, et l'écran le signale.
   */
  OLLAMA_VISION_MODEL: z.string().default("qwen3-vl:8b").transform((v) => (v.trim() ? v.trim() : undefined)),
  /**
   * Modèle 2, « les prix » : modèle d'embedding (vecteurs pour retrouver les
   * ventes comparables). Absent : « qwen3-embedding:0.6b ». Explicitement
   * vide : les embeddings sont désactivés (AIError « config »).
   */
  OLLAMA_EMBED_MODEL: z.string().default("qwen3-embedding:0.6b").transform((v) => (v.trim() ? v.trim() : undefined)),
  /**
   * OCR d'essai pour les étiquettes difficiles (ex. GLM-OCR) : facultatif, VIDE par défaut. Défini, il
   * sert seulement en second recours sur l'image de l'étiquette, et son texte est fourni en donnée au
   * modèle 1 pour relecture (jamais utilisé seul). Absent ou vide : la lecture des étiquettes s'en passe,
   * et la santé n'est jamais dégradée.
   */
  OLLAMA_OCR_MODEL: z.string().default("").transform((v) => (v.trim() ? v.trim() : undefined)),
  /**
   * Durée pendant laquelle Ollama garde un modèle chargé après un appel (« 30m » par défaut, « -1 » : toujours).
   * Sans elle, Ollama décharge au bout de 5 min et chaque génération Studio recharge le modèle (lent).
   */
  OLLAMA_KEEP_ALIVE: z.string().default("30m").transform((v) => v.trim() || "30m"),
  /**
   * « Réflexion » des modèles qui en ont une (qwen3, qwen3-vl…) : coupée par défaut (réponses bien plus rapides,
   * sorties JSON identiques). « true » la remet.
   */
  OLLAMA_THINK: z.string().optional().transform((v) => /^(1|true|yes|oui|on)$/i.test((v ?? "").trim())),
  /**
   * Modèle de discussion léger pour l'assistant d'aide (ex. « qwen2.5:1.5b ») : facultatif, VIDE par défaut
   * (l'aide utilise OLLAMA_MODEL). Absent du serveur : repli automatique sur OLLAMA_MODEL.
   */
  OLLAMA_CHAT_MODEL: z.string().default("").transform((v) => (v.trim() ? v.trim() : undefined)),
  /** Maintien en mémoire par rôle (« 24h », « 10m », « -1 »…) ; vide : OLLAMA_KEEP_ALIVE. */
  OLLAMA_KEEP_ALIVE_TEXT: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  OLLAMA_KEEP_ALIVE_CHAT: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  OLLAMA_KEEP_ALIVE_VISION: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  OLLAMA_KEEP_ALIVE_EMBED: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  /** En-tête d'autorisation d'une passerelle placée devant Ollama (ex. « Bearer … »). */
  OLLAMA_AUTH_HEADER: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(45_000),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(2),
  AI_CONTEXT_LIMIT: z.coerce.number().int().min(512).max(131_072).default(8192),
  AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(32).max(8192).default(700),
  /** Assistant d'aide : contexte (num_ctx) et longueur de réponse ; vides : AI_CONTEXT_LIMIT et la limite de l'aide (500). */
  AI_CHAT_CONTEXT_LIMIT: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.coerce.number().int().min(512).max(131_072).optional()),
  AI_CHAT_MAX_OUTPUT_TOKENS: z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.coerce.number().int().min(32).max(8192).optional()),
  AI_QUEUE_MAX_PENDING: z.coerce.number().int().min(1).max(10_000).default(100),
  AI_CIRCUIT_FAILURES: z.coerce.number().int().min(1).max(100).default(3),
  AI_CIRCUIT_COOLDOWN_MS: z.coerce.number().int().min(1000).max(3_600_000).default(60_000),
  /** Jeton d'accès à l'endpoint de santé IA (protégé). */
  AI_HEALTH_TOKEN: z.string().min(16).optional(),
});
export type AIConfig = z.infer<typeof aiConfigSchema>;

export function loadAIConfig(env: Record<string, string | undefined> = process.env): AIConfig {
  const parsed = aiConfigSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Configuration IA invalide : ${issues}`);
  }
  return parsed.data;
}
