import { afterEach, describe, expect, it, vi } from "vitest";
import { DataError } from "./data/types";
import { compareVersions, extensionErrorMessage, getExtensionBridgeState, pairingErrorMessage, resetExtensionBridge, startExtensionBridge } from "./extension-bridge";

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
    if (data.type === "ping") setTimeout(() => reply({ type: "hello", version: "2.0.0", paired: false, orgId: null, rejected: false, needsPermission: false, ...hello }), 1);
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
    expect(getExtensionBridgeState()).toMatchObject({ status: "paired", orgName: "Boutique", version: "2.0.0" });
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

  it("extension trop ancienne : aucun jeton, « mettez-la à jour »", async () => {
    fakeExtension({ version: "0.3.7" });
    const issueToken = vi.fn(async () => ({ secret: "slx_abcd.0123456789abcdefABCDEF" }));
    const stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    await wait();
    expect(getExtensionBridgeState().status).toBe("outdated");
    expect(getExtensionBridgeState().message).toContain("mettez-la à jour");
    expect(issueToken).not.toHaveBeenCalled();
    stop();
  });

  it("échec de création du jeton : message clair selon le statut (route absente : serveur pas à jour)", async () => {
    fakeExtension({});
    const issueToken = vi.fn(async (): Promise<{ secret: string }> => { throw new DataError("not_found", "Route inconnue : POST /api/extension-tokens/auto", 404); });
    const stop = startExtensionBridge({ win: window, session: { orgId: "org-1", canPair: true }, demo: false, issueToken, apiBaseUrl: "" });
    await wait();
    expect(getExtensionBridgeState().status).toBe("error");
    expect(getExtensionBridgeState().message).toContain("n'est pas à jour");
    stop();
  });

  it("messages d'erreur : un message par cause, jamais de détail technique", () => {
    expect(pairingErrorMessage(new DataError("unavailable", "x", 0))).toContain("ne répond pas");
    expect(pairingErrorMessage(new DataError("unauthorized", "x", 401))).toContain("reconnectez-vous");
    expect(pairingErrorMessage(new DataError("rate_limited", "x", 429))).toContain("Trop de tentatives");
    expect(pairingErrorMessage(new DataError("internal", "stack trace", 500))).not.toContain("stack");
    expect(extensionErrorMessage("api_not_allowed", null)).toContain("mettez à jour l'extension");
    expect(extensionErrorMessage("forbidden", null)).toContain("mettez-la à jour");
    expect(compareVersions("1.2.0", "1.10.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0", "1.0.0")).toBeGreaterThan(0);
  });
});
