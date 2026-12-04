import { afterEach, describe, expect, it, vi } from "vitest";
import { getExtensionBridgeState, resetExtensionBridge, startExtensionBridge } from "./extension-bridge";

/**
 * Association automatique côté application : le faux script de l'extension répond comme selio-site.js (hello,
 * pairResult). Le jeton n'est remis qu'à la même origine, jamais gardé dans le stockage du site.
 */
const ORIGIN = window.location.origin;
type Posted = { data: Record<string, unknown>; target: string };

function fakeExtension(hello: Record<string, unknown>, pairOk = true) {
  const posted: Posted[] = [];
  const original = window.postMessage.bind(window);
  const spy = vi.spyOn(window, "postMessage").mockImplementation(((data: Record<string, unknown>, target: string) => {
    posted.push({ data, target });
    if (data.source !== "selio-app") return original(data, target);
    const reply = (msg: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { source: "selio-extension", ...msg }, origin: ORIGIN, source: window }));
    if (data.type === "ping") setTimeout(() => reply({ type: "hello", version: "0.3.0", paired: false, orgId: null, rejected: false, needsPermission: false, ...hello }), 1);
    if (data.type === "pair") setTimeout(() => reply(pairOk ? { type: "pairResult", requestId: data.requestId, ok: true, code: null, message: null, orgName: "Boutique" } : { type: "pairResult", requestId: data.requestId, ok: false, code: "permission_required", message: "x", orgName: null }), 1);
  }) as typeof window.postMessage);
  return { posted, spy };
}
const wait = () => new Promise((r) => setTimeout(r, 20));

afterEach(() => {
  vi.restoreAllMocks();
  resetExtensionBridge();
  localStorage.clear();
  sessionStorage.clear();
});

describe("association automatique de l'extension", () => {
  it("extension non reliée, personne connectée : un jeton est demandé puis remis à la même origine seulement, jamais gardé", async () => {
    const { posted } = fakeExtension({});
    const issueToken = vi.fn(async () => ({ secret: "slx_abcd.0123456789abcdefABCDEF" }));
    const stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    // Attente du résultat (et non d'un délai fixe : 20 ms ne suffisaient pas toujours sur la machine de CI).
    await vi.waitFor(() => expect(getExtensionBridgeState().status).toBe("paired"), { timeout: 2000 });
    expect(issueToken).toHaveBeenCalledTimes(1);
    const pair = posted.find((p) => p.data.type === "pair")!;
    expect(pair.target).toBe(ORIGIN);
    expect(pair.data).toMatchObject({ source: "selio-app", token: "slx_abcd.0123456789abcdefABCDEF", apiBaseUrl: ORIGIN });
    expect(getExtensionBridgeState()).toMatchObject({ status: "paired", orgName: "Boutique", version: "0.3.0" });
    expect(JSON.stringify({ ...localStorage })).not.toContain("slx_");
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("slx_");
    // Aucun message n'est jamais posté vers « * ».
    expect(posted.every((p) => p.target === ORIGIN)).toBe(true);
    stop();
  });

  it("déjà reliée à cette organisation : aucun jeton ; autre organisation ou jeton refusé : nouvelle association", async () => {
    fakeExtension({ paired: true, orgId: "org-1" });
    // Compteur à part : vi.restoreAllMocks() remet à zéro l'historique des appels.
    let calls = 0;
    const issueToken = async () => { calls++; return { secret: "slx_abcd.0123456789abcdefABCDEF" }; };
    let stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    await wait();
    expect(calls).toBe(0);
    expect(getExtensionBridgeState().status).toBe("paired");
    stop();
    vi.restoreAllMocks();
    resetExtensionBridge();
    fakeExtension({ paired: true, orgId: "org-2" });
    stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    await wait();
    expect(calls).toBe(1);
    stop();
    vi.restoreAllMocks();
    resetExtensionBridge();
    fakeExtension({ paired: true, orgId: "org-1", rejected: true });
    stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    await wait();
    expect(calls).toBe(2);
    stop();
  });

  it("démonstration, personne non connectée ou rôle sans droit : jamais de jeton", async () => {
    let calls = 0;
    const issueToken = async () => { calls++; return { secret: "slx_abcd.0123456789abcdefABCDEF" }; };
    for (const opts of [{ session: { orgId: "o", canPair: true }, demo: true }, { session: null, demo: false }, { session: { orgId: "o", canPair: false }, demo: false }]) {
      fakeExtension({});
      const stop = startExtensionBridge({ win: window, issueToken, apiBaseUrl: "", ...opts });
      await wait();
      stop();
      vi.restoreAllMocks();
      resetExtensionBridge();
    }
    expect(calls).toBe(0);
  });

  it("un faux « hello » d'une autre origine ou d'une autre fenêtre est ignoré", async () => {
    const issueToken = vi.fn(async () => ({ secret: "slx_abcd.0123456789abcdefABCDEF" }));
    const stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "", pingDelaysMs: [5] });
    window.dispatchEvent(new MessageEvent("message", { data: { source: "selio-extension", type: "hello", version: "9", paired: false }, origin: "https://evil.example", source: window }));
    window.dispatchEvent(new MessageEvent("message", { data: { source: "selio-extension", type: "hello", version: "9", paired: false }, origin: ORIGIN, source: null }));
    await wait();
    expect(issueToken).not.toHaveBeenCalled();
    stop();
  });

  it("autorisation du navigateur nécessaire : état « à activer »", async () => {
    fakeExtension({}, false);
    const stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken: async () => ({ secret: "slx_abcd.0123456789abcdefABCDEF" }), apiBaseUrl: "" });
    await wait();
    expect(getExtensionBridgeState().status).toBe("permission_required");
    stop();
  });
});
