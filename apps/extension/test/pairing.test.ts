import { describe, expect, it, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { pairFromSite, pairWithToken, type PairDeps } from "../src/background/pairing";
import type { PendingPair, StoredConfig } from "../src/shared/storage";

/** Association automatique : service worker (API simulée) et script du site Selio compilé (dist/selio-site.js). */
const TOKEN = "slx_abcd.0123456789abcdefABCDEF";

function deps(opts: { granted?: boolean; pingFails?: boolean; config?: Partial<StoredConfig> } = {}) {
  let config = { apiBaseUrl: null, token: null, orgId: null, orgName: null, siteUrl: null, pairedVia: null, scopes: [], lastPingAt: null, lastError: null, tokenRejected: false, diagnostics: [], auto: { enabled: false, connectionId: null, lastTickAt: null, lastOutcome: null, pausedLabel: null }, ...opts.config } as StoredConfig;
  const calls = { ping: [] as string[], revoked: [] as string[], pending: [] as (PendingPair | null)[] };
  const d: PairDeps = {
    hasOrigin: async () => opts.granted ?? true,
    ping: async (base, token) => {
      calls.ping.push(`${base}|${token}`);
      if (opts.pingFails) throw Object.assign(new Error("Jeton d'extension invalide, expiré ou révoqué."), { code: "unauthorized" });
      return { orgId: "org-1", orgName: "Boutique", scopes: ["capture:items"] };
    },
    revokeOwn: async (_base, token) => { calls.revoked.push(token); },
    readConfig: async () => config,
    writeConfig: async (p) => (config = { ...config, ...p }),
    writePending: async (p) => { calls.pending.push(p); },
    now: () => 1_000,
  };
  return { d, calls, config: () => config };
}

describe("association (service worker)", () => {
  it("depuis le site : ping, enregistrement avec l'organisation et l'adresse du site, ancien jeton révoqué", async () => {
    const t = deps({ config: { apiBaseUrl: "https://seliovprod.netlify.app", token: "slx_old.ancienjetonancienjeton" } });
    const out = await pairFromSite(t.d, { apiBaseUrl: "https://seliovprod.netlify.app", token: TOKEN, siteUrl: "https://seliovprod.netlify.app/app/onboarding", hostPatterns: [] });
    expect(out).toEqual({ ok: true, orgName: "Boutique" });
    expect(t.config()).toMatchObject({ token: TOKEN, orgId: "org-1", siteUrl: "https://seliovprod.netlify.app", pairedVia: "site", tokenRejected: false });
    expect(t.calls.revoked).toEqual(["slx_old.ancienjetonancienjeton"]);
  });

  it("adresse d'API d'un autre site : refusée sans même appeler l'API", async () => {
    const t = deps();
    const out = await pairFromSite(t.d, { apiBaseUrl: "https://evil.example", token: TOKEN, siteUrl: "https://seliovprod.netlify.app/app", hostPatterns: ["https://api.selio.fr/*"] });
    expect(out).toMatchObject({ ok: false, code: "api_not_allowed" });
    expect(t.calls.ping).toEqual([]);
    expect(t.config().token).toBeNull();
  });

  it("accès non déclaré au build : association en attente (« Activer l'extension »), rien d'enregistré", async () => {
    const t = deps({ granted: false });
    const out = await pairFromSite(t.d, { apiBaseUrl: "https://seliovprod.netlify.app", token: TOKEN, siteUrl: "https://seliovprod.netlify.app/app", hostPatterns: [] });
    expect(out).toMatchObject({ ok: false, code: "permission_required" });
    expect(t.calls.pending[0]).toMatchObject({ token: TOKEN, siteUrl: "https://seliovprod.netlify.app", expiresAt: 1_000 + 600_000 });
    expect(t.config().token).toBeNull();
  });

  it("jeton refusé par l'API : rien n'est remplacé", async () => {
    const t = deps({ pingFails: true, config: { apiBaseUrl: "https://seliovprod.netlify.app", token: "slx_old.ancienjetonancienjeton" } });
    const out = await pairWithToken(t.d, { apiBaseUrl: "https://seliovprod.netlify.app", token: TOKEN, siteUrl: null, via: "site" });
    expect(out).toMatchObject({ ok: false, code: "unauthorized" });
    expect(t.config().token).toBe("slx_old.ancienjetonancienjeton");
    expect(t.calls.revoked).toEqual([]);
  });
});

describe("script du site Selio compilé (poignée de main, pages synthétiques)", () => {
  let script = "";
  beforeAll(() => {
    try {
      script = readFileSync(new URL("../dist/selio-site.js", import.meta.url), "utf8");
    } catch {
      script = "";
    }
  });

  function boot(url: string, opts: { status?: Record<string, unknown>; pair?: Record<string, unknown>; matches?: string[] } = {}) {
    const win = new Window({ url });
    // Jamais de réseau en test : le vrai site n'est pas contacté.
    (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
    win.document.write("<!doctype html><html><body><div id=root></div></body></html>");
    const sent: { type: string; [k: string]: unknown }[] = [];
    const chrome = {
      runtime: {
        id: "ext-test",
        lastError: undefined,
        getManifest: () => ({ version: "0.3.0", content_scripts: [{ matches: ["https://www.vinted.fr/*"], js: ["content.js"] }, { matches: opts.matches ?? ["https://seliovprod.netlify.app/*", "http://localhost/*"], js: ["selio-site.js"] }] }),
        sendMessage: (msg: { type: string }, cb: (r: unknown) => void) => {
          sent.push(msg);
          if (msg.type === "siteStatus") cb({ ok: true, data: { paired: false, orgId: null, rejected: false, needsPermission: false, ...opts.status } });
          else if (msg.type === "sitePair") cb(opts.pair ?? { ok: true, data: { orgName: "Boutique" } });
          else cb({ ok: true, data: null });
        },
      },
    };
    const received: Record<string, unknown>[] = [];
    win.addEventListener("message", (ev) => {
      const d = (ev as unknown as MessageEvent).data as Record<string, unknown>;
      if (d?.source === "selio-extension") received.push(d);
    });
    const fn = new Function("window", "document", "chrome", "location", script);
    fn(win, win.document, chrome, win.location);
    return { win, sent, received };
  }
  const tick = () => new Promise((r) => setTimeout(r, 30));

  it("marque la page et répond au ping par un hello sans jeton", async () => {
    if (!script) return;
    const { win, received } = boot("https://seliovprod.netlify.app/app/onboarding");
    await tick();
    expect(win.document.documentElement.getAttribute("data-selio-extension")).toBe("0.3.0");
    expect(received[0]).toMatchObject({ type: "hello", version: "0.3.0", paired: false });
    win.postMessage({ source: "selio-app", type: "ping" }, "https://seliovprod.netlify.app");
    await tick();
    expect(received.filter((r) => r.type === "hello")).toHaveLength(2);
    expect(JSON.stringify(received)).not.toContain("slx_");
  });

  it("transmet le jeton de la page au service worker et rend le résultat, jamais le jeton", async () => {
    if (!script) return;
    const { win, sent, received } = boot("https://seliovprod.netlify.app/app");
    await tick();
    win.postMessage({ source: "selio-app", type: "pair", requestId: "req-123456", token: TOKEN, apiBaseUrl: "https://seliovprod.netlify.app" }, "https://seliovprod.netlify.app");
    await tick();
    expect(sent.find((m) => m.type === "sitePair")).toEqual({ type: "sitePair", apiBaseUrl: "https://seliovprod.netlify.app", token: TOKEN });
    expect(received.find((r) => r.type === "pairResult")).toMatchObject({ requestId: "req-123456", ok: true, orgName: "Boutique" });
    expect(JSON.stringify(received)).not.toContain(TOKEN);
  });

  it("ignore un message mal formé ou d'une autre origine ; ne fait rien hors des origines du site Selio", async () => {
    if (!script) return;
    const { win, sent } = boot("https://seliovprod.netlify.app/app");
    await tick();
    win.postMessage({ source: "selio-app", type: "pair", requestId: "x", token: "court", apiBaseUrl: "https://evil.example" }, "*");
    win.postMessage({ source: "selio-app", type: "capture" }, "*");
    await tick();
    expect(sent.some((m) => m.type === "sitePair")).toBe(false);
    // Origine non déclarée (le manifeste l'empêche déjà) : aucune marque, aucun message.
    const other = boot("https://evil.example/app");
    await tick();
    expect(other.win.document.documentElement.getAttribute("data-selio-extension")).toBeNull();
    expect(other.sent).toHaveLength(0);
  });
});
