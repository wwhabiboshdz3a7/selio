import { describe, expect, it } from "vitest";
import { EtsyClient, etsyConfigFromEnv, parseEtsyTokens, type EtsyFetch } from "./client";
import { EtsyConnector } from "./connector";
import { ManualChannelConnector } from "../manual/connector";

interface Call { url: string; method?: string; headers?: Record<string, string>; body?: string }

function fakeFetch(responses: { status: number; body: unknown }[]): { fetch: EtsyFetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: EtsyFetch = async (url, init) => {
    calls.push({ url, method: init?.method, headers: init?.headers, body: init?.body });
    const r = responses.shift() ?? { status: 500, body: {} };
    return { status: r.status, text: async () => JSON.stringify(r.body) };
  };
  return { fetch, calls };
}

const now = new Date("2026-11-29T10:00:00Z");

describe("Etsy — configuration", () => {
  it("sans ETSY_API_KEY : aucune configuration, donc aucun appel possible", () => {
    expect(etsyConfigFromEnv({})).toBeNull();
    expect(etsyConfigFromEnv({ ETSY_API_KEY: " k ", ETSY_SHARED_SECRET: "s", ETSY_REDIRECT_URI: "https://app.selio.fr/api/channels/etsy/callback" })).toEqual({ apiKey: "k", sharedSecret: "s", redirectUri: "https://app.selio.fr/api/channels/etsy/callback" });
  });

  it("parseEtsyTokens : JSON complet seulement", () => {
    expect(parseEtsyTokens(null)).toBeNull();
    expect(parseEtsyTokens("pas du json")).toBeNull();
    expect(parseEtsyTokens(JSON.stringify({ accessToken: "a" }))).toBeNull();
    expect(parseEtsyTokens(JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: now.toISOString() }))).toEqual({ accessToken: "a", refreshToken: "r", expiresAt: now.toISOString() });
  });
});

describe("EtsyClient (HTTP simulé, jamais d'appel réel)", () => {
  const app = { apiKey: "keystring", sharedSecret: "secret", redirectUri: "https://app.selio.fr/api/channels/etsy/callback" };

  it("adresse d'autorisation : PKCE S256, droits listings_r et listings_w", () => {
    const u = new URL(new EtsyClient(app).authorizeUrl({ state: "st", codeChallenge: "ch" })!);
    expect(u.origin + u.pathname).toBe("https://www.etsy.com/oauth/connect");
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ client_id: "keystring", scope: "listings_r listings_w", state: "st", code_challenge: "ch", code_challenge_method: "S256", response_type: "code" });
    expect(new EtsyClient({ apiKey: "k" }).authorizeUrl({ state: "s", codeChallenge: "c" })).toBeNull();
  });

  it("désactive une annonce par PATCH state=inactive, avec la clé et le jeton du vendeur", async () => {
    const { fetch, calls } = fakeFetch([{ status: 200, body: { listing_id: 55, state: "inactive" } }]);
    const r = await new EtsyClient(app, { fetch }).deactivateListing({ tokens: { accessToken: "u.tok" }, shopId: "123", listingId: "55" });
    expect(r).toEqual({ ok: true, data: { state: "inactive" } });
    expect(calls[0]).toMatchObject({ url: "https://openapi.etsy.com/v3/application/shops/123/listings/55", method: "PATCH", body: "state=inactive" });
    expect(calls[0]!.headers).toMatchObject({ "x-api-key": "keystring:secret", authorization: "Bearer u.tok" });
  });

  it("erreurs typées, sans recopier le corps de la réponse", async () => {
    const { fetch } = fakeFetch([{ status: 401, body: { error: "jeton expiré <script>" } }, { status: 429, body: {} }]);
    const c = new EtsyClient(app, { fetch });
    const a = await c.deactivateListing({ tokens: { accessToken: "x" }, shopId: "1", listingId: "2" });
    expect(a).toMatchObject({ ok: false, code: "unauthorized", status: 401 });
    expect(JSON.stringify(a)).not.toContain("script");
    expect(await c.deactivateListing({ tokens: { accessToken: "x" }, shopId: "1", listingId: "2" })).toMatchObject({ ok: false, code: "rate_limited" });
  });

  it("refuse une boutique ou une annonce non numérique sans appeler Etsy", async () => {
    const { fetch, calls } = fakeFetch([]);
    expect(await new EtsyClient(app, { fetch }).deactivateListing({ tokens: { accessToken: "x" }, shopId: "../1", listingId: "2" })).toMatchObject({ ok: false, code: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("échange du code et rafraîchissement : jetons et expiration", async () => {
    const { fetch, calls } = fakeFetch([{ status: 200, body: { access_token: "u.a", refresh_token: "u.r", expires_in: 3600 } }, { status: 200, body: { access_token: "u.a2", refresh_token: "u.r2", expires_in: 3600 } }]);
    const c = new EtsyClient(app, { fetch });
    expect(await c.exchangeCode({ code: "cd", codeVerifier: "v", now })).toEqual({ ok: true, data: { accessToken: "u.a", refreshToken: "u.r", expiresAt: "2026-11-29T11:00:00.000Z" } });
    expect(calls[0]!.url).toBe("https://api.etsy.com/v3/public/oauth/token");
    expect(new URLSearchParams(calls[0]!.body)).toEqual(new URLSearchParams({ grant_type: "authorization_code", client_id: "keystring", redirect_uri: app.redirectUri, code: "cd", code_verifier: "v" }));
    expect((await c.refresh("u.r", now)).ok).toBe(true);
    expect(new URLSearchParams(calls[1]!.body).get("grant_type")).toBe("refresh_token");
  });
});

describe("Connecteurs multi-canal", () => {
  it("Etsy : test sans appel réseau, état selon la configuration", async () => {
    const c = new EtsyConnector();
    expect((await c.test({ orgId: "o", connectionId: "c", config: {}, secret: null, now })).status).toBe("not_configured");
    const secret = JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: now.toISOString() });
    expect((await c.test({ orgId: "o", connectionId: "c", config: {}, secret, now })).status).toBe("degraded");
    expect((await c.test({ orgId: "o", connectionId: "c", config: { shopId: "77" }, secret, now })).status).toBe("connected");
  });

  it("canaux manuels : transport manuel, toutes les capacités indisponibles, jamais « connecté »", async () => {
    for (const p of ["leboncoin", "vestiaire", "ebay"] as const) {
      const c = new ManualChannelConnector(p);
      const d = c.describe();
      expect(d.transport).toBe("manual");
      expect(d.capabilities.every((x) => x.state === "unavailable")).toBe(true);
      expect((await c.test({ orgId: "o", connectionId: "c", config: {}, now })).status).toBe("ready");
    }
  });
});
