/**
 * Client minimal de l'API OFFICIELLE Etsy Open API v3 (synchronisation du stock multi-canal, D67).
 *
 * Seuls les appels nécessaires au retrait d'une annonce vendue ailleurs sont écrits :
 * - OAuth 2.0 avec PKCE (autorisation du vendeur, échange du code, rafraîchissement du jeton) ;
 * - `GET /v3/application/users/me` (identifiant de la boutique du vendeur) ;
 * - `PATCH /v3/application/shops/{shop_id}/listings/{listing_id}` avec `state=inactive` (annonce désactivée,
 *   jamais supprimée : le vendeur peut la réactiver lui-même sur Etsy).
 *
 * Aucun appel n'est fait sans clé d'application (ETSY_API_KEY, côté serveur uniquement) ET sans jetons OAuth du
 * vendeur (chiffrés en base avec SecretBox). `fetch` est injectable : les tests n'appellent jamais Etsy.
 * Écrit d'après la documentation publique d'Etsy (developers.etsy.com) ; NON VÉRIFIÉ sur un vrai compte : à
 * valider avec l'application Etsy de Selio une fois créée (docs/CONNECTORS.md, « Multi-canal »).
 */

export const ETSY_API_BASE = "https://openapi.etsy.com/v3";
export const ETSY_AUTHORIZE_URL = "https://www.etsy.com/oauth/connect";
export const ETSY_TOKEN_URL = "https://api.etsy.com/v3/public/oauth/token";
/** Droits demandés : lire et modifier les annonces de la boutique (rien d'autre). */
export const ETSY_SCOPES = ["listings_r", "listings_w"] as const;

export type EtsyFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }) => Promise<{ status: number; text(): Promise<string> }>;

/** Application Etsy de Selio (clé et secret partagé fournis par Etsy, variables d'environnement du serveur). */
export interface EtsyAppConfig {
  /** ETSY_API_KEY : « keystring » de l'application (sert aussi de client_id OAuth). */
  apiKey: string;
  /** ETSY_SHARED_SECRET : secret partagé ; s'il est fourni, l'en-tête x-api-key vaut « keystring:secret ». */
  sharedSecret?: string | null;
  /** ETSY_REDIRECT_URI : adresse de retour enregistrée dans l'application Etsy (…/api/channels/etsy/callback). */
  redirectUri?: string | null;
}

/** Jetons OAuth d'un vendeur (stockés chiffrés, jamais renvoyés au navigateur). */
export interface EtsyTokens {
  accessToken: string;
  refreshToken: string;
  /** Date d'expiration du jeton d'accès (ISO). */
  expiresAt: string;
}

export type EtsyErrorCode = "unauthorized" | "forbidden" | "not_found" | "rate_limited" | "invalid" | "network" | "error";

export type EtsyResult<T> = { ok: true; data: T } | { ok: false; code: EtsyErrorCode; status: number | null; message: string };

/** Lit la configuration de l'application Etsy dans l'environnement ; null sans clé (aucun appel possible). */
export function etsyConfigFromEnv(env: Record<string, string | undefined>): EtsyAppConfig | null {
  const apiKey = env.ETSY_API_KEY?.trim();
  if (!apiKey) return null;
  return { apiKey, sharedSecret: env.ETSY_SHARED_SECRET?.trim() || null, redirectUri: env.ETSY_REDIRECT_URI?.trim() || null };
}

/** Jetons lus depuis le secret déchiffré d'une connexion (JSON) ; null s'ils sont absents ou illisibles. */
export function parseEtsyTokens(secret: string | null | undefined): EtsyTokens | null {
  if (!secret) return null;
  try {
    const v = JSON.parse(secret) as Partial<EtsyTokens>;
    if (typeof v.accessToken === "string" && v.accessToken && typeof v.refreshToken === "string" && v.refreshToken && typeof v.expiresAt === "string") return { accessToken: v.accessToken, refreshToken: v.refreshToken, expiresAt: v.expiresAt };
  } catch {
    // secret d'un autre format : considéré comme absent
  }
  return null;
}

function codeOf(status: number): EtsyErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  if (status === 400 || status === 422) return "invalid";
  return "error";
}

export class EtsyClient {
  private readonly fetchImpl: EtsyFetch;

  constructor(private readonly app: EtsyAppConfig, opts: { fetch?: EtsyFetch } = {}) {
    this.fetchImpl = opts.fetch ?? (globalThis.fetch as unknown as EtsyFetch);
  }

  private get apiKeyHeader(): string {
    return this.app.sharedSecret ? `${this.app.apiKey}:${this.app.sharedSecret}` : this.app.apiKey;
  }

  /** Adresse d'autorisation où le vendeur accepte de relier sa boutique (PKCE S256, `state` anti-CSRF). */
  authorizeUrl(input: { state: string; codeChallenge: string }): string | null {
    if (!this.app.redirectUri) return null;
    const q = new URLSearchParams({
      response_type: "code", redirect_uri: this.app.redirectUri, scope: ETSY_SCOPES.join(" "), client_id: this.app.apiKey,
      state: input.state, code_challenge: input.codeChallenge, code_challenge_method: "S256",
    });
    return `${ETSY_AUTHORIZE_URL}?${q.toString()}`;
  }

  private async tokenRequest(body: Record<string, string>, now: Date): Promise<EtsyResult<EtsyTokens>> {
    const res = await this.call(ETSY_TOKEN_URL, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body).toString() });
    if (!res.ok) return res;
    const v = res.data as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
    if (typeof v.access_token !== "string" || typeof v.refresh_token !== "string") return { ok: false, code: "error", status: 200, message: "Réponse d'Etsy inattendue (jetons absents)." };
    const ttl = typeof v.expires_in === "number" && v.expires_in > 0 ? v.expires_in : 3600;
    return { ok: true, data: { accessToken: v.access_token, refreshToken: v.refresh_token, expiresAt: new Date(now.getTime() + ttl * 1000).toISOString() } };
  }

  exchangeCode(input: { code: string; codeVerifier: string; now: Date }): Promise<EtsyResult<EtsyTokens>> {
    return this.tokenRequest({ grant_type: "authorization_code", client_id: this.app.apiKey, redirect_uri: this.app.redirectUri ?? "", code: input.code, code_verifier: input.codeVerifier }, input.now);
  }

  refresh(refreshToken: string, now: Date): Promise<EtsyResult<EtsyTokens>> {
    return this.tokenRequest({ grant_type: "refresh_token", client_id: this.app.apiKey, refresh_token: refreshToken }, now);
  }

  /** Identifiants du vendeur relié (utilisateur et boutique). */
  async me(tokens: Pick<EtsyTokens, "accessToken">): Promise<EtsyResult<{ userId: string; shopId: string | null }>> {
    const res = await this.call(`${ETSY_API_BASE}/application/users/me`, { method: "GET", headers: this.authHeaders(tokens) });
    if (!res.ok) return res;
    const v = res.data as { user_id?: unknown; shop_id?: unknown };
    return { ok: true, data: { userId: String(v.user_id ?? ""), shopId: v.shop_id === undefined || v.shop_id === null ? null : String(v.shop_id) } };
  }

  /** Désactive une annonce (`state=inactive`) : elle n'est plus visible ni achetable, le vendeur peut la réactiver. */
  async deactivateListing(input: { tokens: Pick<EtsyTokens, "accessToken">; shopId: string; listingId: string }): Promise<EtsyResult<{ state: string }>> {
    if (!/^\d{1,20}$/.test(input.shopId) || !/^\d{1,20}$/.test(input.listingId)) return { ok: false, code: "invalid", status: null, message: "Boutique ou annonce Etsy invalide." };
    const res = await this.call(`${ETSY_API_BASE}/application/shops/${input.shopId}/listings/${input.listingId}`, {
      method: "PATCH",
      headers: { ...this.authHeaders(input.tokens), "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ state: "inactive" }).toString(),
    });
    if (!res.ok) return res;
    const state = (res.data as { state?: unknown }).state;
    return { ok: true, data: { state: typeof state === "string" ? state : "inactive" } };
  }

  private authHeaders(tokens: Pick<EtsyTokens, "accessToken">): Record<string, string> {
    return { "x-api-key": this.apiKeyHeader, authorization: `Bearer ${tokens.accessToken}`, accept: "application/json" };
  }

  /** Appel HTTP borné (15 s) ; le corps d'une erreur n'est jamais recopié (il peut contenir n'importe quoi). */
  private async call(url: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<EtsyResult<unknown>> {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 15_000) : null;
    try {
      const res = await this.fetchImpl(url, { ...init, ...(ctrl ? { signal: ctrl.signal } : {}) });
      const text = await res.text().catch(() => "");
      if (res.status < 200 || res.status >= 300) return { ok: false, code: codeOf(res.status), status: res.status, message: `Etsy a répondu ${res.status}.` };
      try {
        return { ok: true, data: text ? (JSON.parse(text) as unknown) : {} };
      } catch {
        return { ok: true, data: {} };
      }
    } catch {
      return { ok: false, code: "network", status: null, message: "Etsy injoignable (réseau ou délai dépassé)." };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
