import { useSyncExternalStore } from "react";

/**
 * Association automatique de l'extension Selio (0.3.0), côté application.
 *
 * Le script de l'extension (déclaré pour l'origine de ce site seulement) marque la page et répond à `ping` par
 * `hello`. Si la personne est connectée et que l'extension n'est pas reliée à cette organisation (ou que son jeton
 * a été refusé), l'application demande un jeton à l'API (session par cookie) et le remet au script par
 * `window.postMessage` restreint à SA PROPRE origine. Le jeton n'est jamais affiché, jamais écrit dans le stockage du
 * site ; la variable qui le porte est abandonnée dès l'envoi. Une seule tentative par organisation et par page.
 * Même protocole que apps/extension/src/shared/site-bridge.ts.
 */
export const EXT_SOURCE = "selio-extension";
export const APP_SOURCE = "selio-app";
export const PRESENCE_ATTRIBUTE = "data-selio-extension";

export type ExtensionBridgeStatus = "unknown" | "absent" | "detected" | "pairing" | "paired" | "permission_required" | "error" | "outdated" | "demo";

export interface ExtensionBridgeState {
  status: ExtensionBridgeStatus;
  version: string | null;
  orgName: string | null;
  message: string | null;
}

export interface BridgeSession {
  orgId: string;
  /** Rôle autorisé à relier une extension (`tokens.manage`). */
  canPair: boolean;
}

export interface BridgeOptions {
  win: Window;
  session: BridgeSession | null;
  /** Mode démonstration : détection seulement, jamais de jeton. */
  demo: boolean;
  issueToken: () => Promise<{ secret: string }>;
  apiBaseUrl: string;
  /** Délais des relances du `ping` (le script de l'extension peut arriver après l'application). */
  pingDelaysMs?: number[];
}

/**
 * Version minimale de l'extension qui sait se relier depuis ce site. En dessous, l'application ne demande pas de
 * jeton et dit « Mettez à jour l'extension » au lieu d'échouer sans explication.
 */
export const MIN_EXTENSION_VERSION = "1.0.0";

/** Compare deux versions « a.b.c » ; négatif si a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Message clair pour un échec de création du jeton (côté API), selon le statut HTTP rendu. Le texte du serveur
 * n'est repris que pour un refus explicite (rôle, bêta terminée), jamais pour une erreur technique.
 */
export function pairingErrorMessage(e: unknown): string {
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : -1;
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "";
  const serverText = e instanceof Error && e.message ? e.message : "";
  if (status === 0 || code === "unavailable" || code === "network" || status >= 500) return "Le serveur Selio ne répond pas. Réessayez dans un instant ; si cela dure, prévenez l'équipe Selio.";
  if (status === 401) return "Votre session Selio a expiré : reconnectez-vous à Selio, puis rechargez cette page.";
  if (status === 402) return serverText || "Votre accès Selio est suspendu : choisissez un abonnement pour relier l'extension.";
  if (status === 403) return code === "forbidden" && /rôle|droit/i.test(serverText) ? serverText : "Votre rôle ne permet pas de relier l'extension : demandez-le au titulaire ou à un administrateur.";
  if (status === 404) return "Le serveur Selio n'est pas à jour (fonction de liaison absente). Prévenez l'équipe Selio ; en attendant, utilisez « Relier avec un jeton ».";
  if (status === 429) return "Trop de tentatives de liaison : patientez une heure, ou utilisez « Relier avec un jeton ».";
  return serverText || "Impossible de relier l'extension.";
}

/** Message clair pour un échec rendu par l'extension (code de son service worker). */
export function extensionErrorMessage(code: string | null, message: string | null): string {
  switch (code) {
    case "api_not_allowed":
      return "L'extension ne connaît pas l'adresse de ce site : mettez à jour l'extension (chrome://extensions › Mettre à jour).";
    case "network":
      return "L'extension ne joint pas le serveur Selio. Réessayez dans un instant ; si cela dure, prévenez l'équipe Selio.";
    case "unauthorized":
      return "Le serveur Selio a refusé le jeton créé pour l'extension. Cliquez « Réessayer ».";
    case "runtime":
    case "no_response":
      return "L'extension ne répond pas : rechargez cette page. Si cela continue, désactivez puis réactivez Selio dans chrome://extensions.";
    case "forbidden":
    case "invalid_message":
      return "Cette version de l'extension ne sait pas se relier depuis ce site : mettez-la à jour (chrome://extensions › Mettre à jour).";
    default:
      return message || "L'extension n'a pas pu se relier.";
  }
}

let state: ExtensionBridgeState = { status: "unknown", version: null, orgName: null, message: null };
const listeners = new Set<() => void>();
let current: { activate: () => void; retry: () => void } | null = null;

function set(patch: Partial<ExtensionBridgeState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function getExtensionBridgeState(): ExtensionBridgeState {
  return state;
}

export function useExtensionBridge(): ExtensionBridgeState & { activate: () => void; retry: () => void } {
  const s = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, getExtensionBridgeState, getExtensionBridgeState);
  return { ...s, activate: () => current?.activate(), retry: () => current?.retry() };
}

/** Remise à zéro (tests). */
export function resetExtensionBridge() {
  state = { status: "unknown", version: null, orgName: null, message: null };
  current = null;
  for (const l of listeners) l();
}

function randomId(win: Window): string {
  const bytes = new Uint8Array(12);
  win.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

interface Hello { paired: boolean; orgId: string | null; rejected: boolean; needsPermission: boolean; version: string }

/** Branche l'application sur l'extension ; rend la fonction qui débranche. */
export function startExtensionBridge(opts: BridgeOptions): () => void {
  const { win } = opts;
  const origin = win.location.origin;
  let attemptedOrg: string | null = null;
  let pendingRequest: string | null = null;
  let activateRequest: string | null = null;
  let stopped = false;
  const post = (msg: Record<string, unknown>) => win.postMessage({ source: APP_SOURCE, ...msg }, origin);
  const ping = () => post({ type: "ping" });

  const pair = async () => {
    if (!opts.session) return;
    attemptedOrg = opts.session.orgId;
    set({ status: "pairing", message: null });
    let secret: string | null;
    try {
      secret = (await opts.issueToken()).secret;
    } catch (e) {
      set({ status: "error", message: pairingErrorMessage(e) });
      return;
    }
    if (stopped) return;
    pendingRequest = randomId(win);
    post({ type: "pair", requestId: pendingRequest, token: secret, apiBaseUrl: opts.apiBaseUrl || origin });
    secret = null;
  };

  const onHello = (h: Hello) => {
    set({ version: h.version });
    if (opts.demo) return set({ status: "demo" });
    const s = opts.session;
    if (h.paired && !h.rejected && s && h.orgId === s.orgId) return set({ status: "paired", message: null });
    if (h.needsPermission) return set({ status: "permission_required" });
    if (!s) return set({ status: "detected" });
    if (compareVersions(h.version, MIN_EXTENSION_VERSION) < 0) return set({ status: "outdated", message: `Extension trop ancienne (version ${h.version}) : mettez-la à jour pour qu'elle se relie toute seule.` });
    if (!s.canPair) return set({ status: "detected", message: "Votre rôle ne permet pas de relier l'extension : demandez-le au titulaire ou à un administrateur." });
    if (state.status === "pairing" || attemptedOrg === s.orgId) return;
    void pair();
  };

  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== win || ev.origin !== origin) return;
    const d = ev.data as Record<string, unknown> | null;
    if (!d || d.source !== EXT_SOURCE) return;
    if (d.type === "hello" && typeof d.version === "string") onHello({ paired: d.paired === true, orgId: typeof d.orgId === "string" ? d.orgId : null, rejected: d.rejected === true, needsPermission: d.needsPermission === true, version: d.version });
    if (d.type === "pairResult" && d.requestId === activateRequest) {
      activateRequest = null;
      set({ message: d.ok === true ? "Cliquez « Activer l'extension » dans l'onglet de l'extension qui vient de s'ouvrir, puis acceptez l'autorisation du navigateur." : typeof d.message === "string" ? d.message : null });
      if (d.ok !== true && d.code === "nothing_pending") ping();
    }
    if (d.type === "pairResult" && d.requestId === pendingRequest) {
      pendingRequest = null;
      if (d.ok === true) set({ status: "paired", orgName: typeof d.orgName === "string" ? d.orgName : null, message: null });
      else if (d.code === "permission_required") set({ status: "permission_required", message: null });
      else set({ status: "error", message: extensionErrorMessage(typeof d.code === "string" ? d.code : null, typeof d.message === "string" ? d.message : null) });
    }
  };
  win.addEventListener("message", onMessage);
  const presence = win.document.documentElement.getAttribute(PRESENCE_ATTRIBUTE);
  if (presence && state.status === "unknown") set({ status: "detected", version: presence });
  ping();
  const timers = (opts.pingDelaysMs ?? [800, 2500]).map((ms) => win.setTimeout(() => {
    if (state.status === "unknown") ping();
  }, ms));
  const absent = win.setTimeout(() => {
    if (state.status === "unknown" && !win.document.documentElement.getAttribute(PRESENCE_ATTRIBUTE)) set({ status: "absent" });
  }, Math.max(...(opts.pingDelaysMs ?? [800, 2500])) + 500);
  current = {
    activate: () => {
      activateRequest = randomId(win);
      post({ type: "activate", requestId: activateRequest });
    },
    /** « Réessayer » après un échec : nouvelle tentative, puis nouvel état de l'extension. */
    retry: () => {
      attemptedOrg = null;
      set({ status: "unknown", message: null });
      ping();
      win.setTimeout(() => {
        if (!stopped && state.status === "unknown" && !win.document.documentElement.getAttribute(PRESENCE_ATTRIBUTE)) set({ status: "absent" });
      }, 3000);
    },
  };
  return () => {
    stopped = true;
    win.removeEventListener("message", onMessage);
    for (const t of [...timers, absent]) win.clearTimeout(t);
  };
}
