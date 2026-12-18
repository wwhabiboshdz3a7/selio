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

export type ExtensionBridgeStatus = "unknown" | "absent" | "detected" | "pairing" | "paired" | "permission_required" | "error" | "demo";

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

/** Message clair quand Selio ne peut pas créer le jeton de liaison. */
export function pairingErrorMessage(e: unknown): string {
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : null;
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : null;
  if (code === "unavailable" || status === 0 || (status !== null && status >= 500)) return "Le serveur Selio ne répond pas. Réessayez dans quelques minutes.";
  if (status === 401) return "Votre session a expiré. Reconnectez-vous à Selio, puis rechargez cette page.";
  if (status === 403) return "Votre rôle ne permet pas de relier l'extension. Demandez-le au titulaire du compte.";
  if (status === 404) return "Le serveur Selio n'est pas à jour. Réessayez plus tard ou utilisez le jeton de secours ci-dessous.";
  if (status === 429) return "Trop d'essais en peu de temps. Patientez une heure ou utilisez le jeton de secours ci-dessous.";
  return e instanceof Error && e.message ? e.message : "Impossible de relier l'extension.";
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
      else set({ status: "error", message: typeof d.message === "string" ? d.message : "L'extension n'a pas pu se relier." });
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
  // Extension installée pendant que cette page est ouverte : elle injecte son script ici, on continue donc d'appeler
  // toutes les 3 s pendant 15 min au plus, sans rechargement.
  let polls = 0;
  const poll = win.setInterval(() => {
    polls += 1;
    if (polls > 300) return win.clearInterval(poll);
    if (state.status === "absent" || state.status === "unknown") ping();
  }, 3000);
  current = {
    retry: () => {
      attemptedOrg = null;
      if (state.status === "error") set({ status: "detected", message: null });
      ping();
    },
    activate: () => {
      activateRequest = randomId(win);
      post({ type: "activate", requestId: activateRequest });
    },
  };
  return () => {
    stopped = true;
    win.removeEventListener("message", onMessage);
    for (const t of [...timers, absent]) win.clearTimeout(t);
    win.clearInterval(poll);
  };
}
