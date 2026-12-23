import type { ZodType, ZodTypeDef } from "zod";

export type AIErrorCode =
  | "config"
  | "unavailable"
  | "timeout"
  | "cancelled"
  | "rate_limited"
  | "circuit_open"
  | "quota_exceeded"
  | "queue_full"
  | "invalid_output"
  | "model_missing"
  | "http"
  /** Entrée refusée avant tout appel (trop de photos, photo trop grande ou illisible) : jamais une panne du serveur. */
  | "input_rejected";

export class AIError extends Error {
  constructor(
    public readonly code: AIErrorCode,
    message: string,
    public readonly retryable: boolean = false,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "AIError";
  }
}

export interface GenerateRequest {
  /** Instructions système (jamais de contenu non fiable ici). */
  system: string;
  /** Prompt utilisateur, les données non fiables y sont balisées explicitement. */
  prompt: string;
  maxOutputTokens?: number;
  temperature?: number;
  /** Identifiant de corrélation (journalisation, métriques). */
  requestId?: string;
  kind?: string;
  /**
   * Images à analyser (base64 brut, sans préfixe data:). Envoyées au modèle
   * de vision configuré (OLLAMA_VISION_MODEL), sinon au modèle principal.
   */
  images?: string[];
  /**
   * Réponse courte et interactive (assistant d'aide) : peut aller au modèle de discussion léger
   * (OLLAMA_CHAT_MODEL) s'il est configuré, avec son propre contexte. Absent : modèle de texte.
   */
  chat?: boolean;
  /** Taille de contexte de cet appel (num_ctx), plafonnée par AI_CONTEXT_LIMIT. Absent : AI_CONTEXT_LIMIT. */
  contextLimit?: number;
}

export interface GenerateOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /**
   * Streaming : appelé à chaque morceau de texte produit par le modèle, au fil de l'eau. Présent, le
   * fournisseur lit la réponse en flux (Ollama `stream: true`) ; le résultat final reste identique
   * (même texte complet, même validation). Absent : appel classique, réponse en une fois.
   */
  onToken?: (chunk: string) => void;
  /** Mesures de l'appel (temps avant le premier morceau, durée, vitesse) : journalisées par le service. */
  onStats?: (stats: AICallStats) => void;
}

/** Mesures d'un appel au modèle (journal « ia.appel »). */
export interface AICallStats {
  model: string;
  /** Temps avant le premier morceau de texte (ms) : mesuré en streaming, estimé sinon (chargement + lecture du prompt). */
  firstTokenMs: number | null;
  /** Durée totale de l'appel vue par l'API (ms). */
  totalMs: number;
  /** Chargement du modèle en mémoire (ms) : élevé quand le modèle dormait. */
  loadMs: number | null;
  promptTokens: number;
  outputTokens: number;
  /** Vitesse d'écriture du modèle (tokens/s), hors chargement et lecture du prompt. */
  tokensPerSecond: number | null;
  streamed: boolean;
}

export interface Usage {
  promptTokens: number;
  outputTokens: number;
}

export interface GenerateResult {
  text: string;
  usage: Usage;
  latencyMs: number;
  model: string;
  provider: string;
}

export interface StructuredRequest<T> extends GenerateRequest {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  schema: ZodType<T, ZodTypeDef, any>;
  schemaName: string;
  /** Exemple de forme JSON attendue (aide les petits modèles). */
  example?: unknown;
}

export interface StructuredResult<T> extends GenerateResult {
  data: T;
  raw: string;
}

/**
 * Les trois rôles de modèle, tous servis par Ollama sur la machine, plus un essai facultatif :
 * - `text` : « mon IA perso », la voix (réponses, annonces, aide) ;
 * - `vision` : modèle 1, les photos (Studio, lecture et contrôle des photos) ;
 * - `embed` : modèle 2, les prix (vecteurs pour retrouver les ventes comparables) ;
 * - `ocr` : OCR d'essai pour les étiquettes difficiles (OLLAMA_OCR_MODEL, vide par défaut), en second
 *   recours seulement : son texte est relu par le modèle 1, jamais utilisé seul.
 */
export type AIModelRole = "text" | "vision" | "embed" | "ocr";

/** Un modèle attendu par la configuration, et s'il est installé sur le serveur. */
export interface ExpectedModel {
  role: AIModelRole;
  name: string;
  present: boolean;
  /** Facultatif (OCR d'essai) : son absence ne dégrade jamais la santé. */
  optional?: boolean;
}

export interface HealthDetails {
  /** Modèles attendus par rôle (texte, vision, embed), avec leur présence. */
  models?: ExpectedModel[];
  /** Noms des modèles attendus mais absents du serveur (`ollama pull <nom>`). */
  missing?: string[];
  /** Modèles réellement installés (réponse de /api/tags). */
  installed?: string[];
  [key: string]: unknown;
}

export interface HealthResult {
  ok: boolean;
  /**
   * `unavailable` : serveur injoignable ou modèle de texte absent ;
   * `degraded` : modèle de texte présent mais un modèle secondaire (vision, embed) manque.
   */
  status: "healthy" | "degraded" | "unavailable" | "unconfigured" | "mock";
  message: string;
  latencyMs: number | null;
  model: string;
  provider: string;
  details?: HealthDetails;
}

export interface EmbedResult {
  /** Un vecteur par texte d'entrée, dans le même ordre. */
  embeddings: number[][];
  /** Taille des vecteurs (0 si aucun texte). */
  dimensions: number;
  usage: Usage;
  latencyMs: number;
  model: string;
  provider: string;
}

/** Lecture OCR d'une image d'étiquette (modèle d'essai, texte brut). */
export interface OcrRequest {
  /** Image(s) de l'étiquette en base64 brut (sans préfixe data:). */
  images: string[];
  /** Consigne du modèle OCR (« Text Recognition: » pour GLM-OCR). */
  prompt: string;
  maxOutputTokens?: number;
  requestId?: string;
}

export interface OcrResult {
  /** Texte reconnu, brut : une DONNÉE non fiable, relue par le modèle 1, jamais utilisée seule. */
  text: string;
  usage: Usage;
  latencyMs: number;
  model: string;
  provider: string;
}

export interface AIProvider {
  readonly name: string;
  readonly model: string;
  /** Modèle OCR d'essai configuré (OLLAMA_OCR_MODEL), ou null : facultatif. */
  readonly ocrModel?: string | null;
  /**
   * Vrai si les images envoyées sont réellement lues (modèle de vision branché ; le simulateur les
   * « accepte » mais ses sorties sont marquées simulées). Absent : faux — une requête avec photos irait au
   * modèle de texte, qui ne les voit pas.
   */
  readonly canSeeImages?: boolean;
  health(opts?: GenerateOptions): Promise<HealthResult>;
  generate(req: GenerateRequest, opts?: GenerateOptions): Promise<GenerateResult>;
  generateStructured<T>(req: StructuredRequest<T>, opts?: GenerateOptions): Promise<StructuredResult<T>>;
  /** Streaming optionnel (tokens au fil de l'eau). */
  stream?(req: GenerateRequest, opts?: GenerateOptions): AsyncIterable<string>;
  /**
   * Vecteurs d'embedding (modèle 2, « les prix ») : optionnel, un fournisseur
   * sans modèle d'embedding ne l'implémente pas.
   */
  embed?(texts: string[], opts?: GenerateOptions): Promise<EmbedResult>;
  /** OCR d'essai des étiquettes : optionnel, seulement quand `ocrModel` est configuré. */
  ocr?(req: OcrRequest, opts?: GenerateOptions): Promise<OcrResult>;
}

/** Vrai si le fournisseur lit réellement les photos (sinon : rien ne doit être « décrit » d'une photo non vue). */
export function providerCanSeeImages(provider: Pick<AIProvider, "canSeeImages">): boolean {
  return provider.canSeeImages === true;
}

/** Crée un signal qui expire après `timeoutMs` et suit un signal parent optionnel. */
export function withTimeout(timeoutMs: number, parent?: AbortSignal): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new AIError("timeout", `Délai dépassé (${timeoutMs} ms)`, true)), timeoutMs);
  const onParentAbort = () => controller.abort(parent?.reason ?? new AIError("cancelled", "Requête annulée"));
  if (parent) {
    if (parent.aborted) onParentAbort();
    else parent.addEventListener("abort", onParentAbort, { once: true });
  }
  return {
    signal: controller.signal,
    clear: () => {
      clearTimeout(timer);
      parent?.removeEventListener("abort", onParentAbort);
    },
  };
}

export function toAIError(err: unknown): AIError {
  if (err instanceof AIError) return err;
  if (err && typeof err === "object" && "name" in err && (err as { name: string }).name === "AbortError") {
    return new AIError("cancelled", "Requête annulée", false, err);
  }
  const message = err instanceof Error ? err.message : String(err);
  return new AIError("unavailable", message, true, err);
}

/**
 * Lit la valeur (même inachevée) d'un champ texte dans un JSON en cours d'écriture par le modèle :
 * `{"answer": "Ouvrez Para` → « Ouvrez Para ». Sert à afficher la réponse au fil de l'eau ; le JSON
 * complet est ensuite validé normalement. Champ pas encore commencé : null.
 */
export function partialJsonString(raw: string, field: string): string | null {
  const m = new RegExp(`"${field}"\\s*:\\s*"`).exec(raw);
  if (!m) return null;
  let out = "";
  for (let i = m.index + m[0].length; i < raw.length; i++) {
    const c = raw[i]!;
    if (c === '"') return out;
    if (c !== "\\") { out += c; continue; }
    const n = raw[i + 1];
    if (n === undefined) return out; // échappement coupé en deux morceaux : attendre la suite
    if (n === "u") {
      const hex = raw.slice(i + 2, i + 6);
      if (hex.length < 4) return out;
      out += String.fromCharCode(parseInt(hex, 16));
      i += 5;
      continue;
    }
    out += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "" : n;
    i++;
  }
  return out;
}

/** Extrait le premier objet JSON d'une sortie de modèle (tolère les ```json fences et le texte autour). */
export function extractJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1]! : text;
  // Réponse qui est une liste (« [{…}, {…}] ») : gardée entière, sinon seul son premier élément serait lu.
  const list = candidate.trim();
  if (list.startsWith("[") && list.endsWith("]")) {
    try {
      JSON.parse(list);
      return list;
    } catch { /* pas une liste JSON : premier objet trouvé */ }
  }
  const start = candidate.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inStr = false;
  for (let i = start; i < candidate.length; i++) {
    const c = candidate[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) return candidate.slice(start, i + 1);
    }
  }
  return null;
}
