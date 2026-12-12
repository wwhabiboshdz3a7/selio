/** Stockage local de l'extension (jamais accessible aux pages web). */
export interface StoredConfig {
  apiBaseUrl: string | null;
  token: string | null;
  /** Organisation du jeton (association automatique : réassocier si la personne change d'organisation). */
  orgId: string | null;
  orgName: string | null;
  /** Site Selio qui a remis le jeton (association automatique) : liens « Ouvrir dans Selio ». */
  siteUrl: string | null;
  /** « site » : association automatique ; « manual » : jeton collé dans les options (section « Avancé »). */
  pairedVia: "site" | "manual" | null;
  scopes: string[];
  lastPingAt: string | null;
  lastError: string | null;
  /** Le dernier appel a été refusé (401) : le jeton est révoqué ou expiré. */
  tokenRejected: boolean;
  diagnostics: { url: string; pageKind: string; adapterVersion: string; ok: boolean; missing: string[]; warnings: string[]; at: string }[];
  /**
   * Automatisation complète (D64), désactivée par défaut. Miroir local de l'interrupteur enregistré sur le
   * serveur (qui seul décide d'agir) et du dernier réveil (affiché dans le popup). Aucun texte de message.
   */
  auto: { enabled: boolean; connectionId: string | null; lastTickAt: string | null; lastOutcome: string | null; pausedLabel: string | null };
  /** Dernière liste des comptes Vinted reliés reçue de Selio (pastille verte ou rouge du bouton sur Vinted). */
  vintedAccounts: { connectionId: string; label: string; handle: string | null; memberId: string | null; usage: string; status: string }[];
}

const AUTO_DEFAULTS: StoredConfig["auto"] = { enabled: false, connectionId: null, lastTickAt: null, lastOutcome: null, pausedLabel: null };
const DEFAULTS: StoredConfig = { apiBaseUrl: null, token: null, orgId: null, orgName: null, siteUrl: null, pairedVia: null, scopes: [], lastPingAt: null, lastError: null, tokenRejected: false, diagnostics: [], auto: AUTO_DEFAULTS, vintedAccounts: [] };

export async function readConfig(): Promise<StoredConfig> {
  const raw = await chrome.storage.local.get("selio");
  const stored = (raw.selio as Partial<StoredConfig> | undefined) ?? {};
  return { ...DEFAULTS, ...stored, auto: { ...AUTO_DEFAULTS, ...(stored.auto ?? {}) } };
}

export async function writeConfig(patch: Partial<StoredConfig>): Promise<StoredConfig> {
  const current = await readConfig();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ selio: next });
  return next;
}

/**
 * Identifiant de CE navigateur (automatisation complète) : tiré au hasard une fois, gardé dans le stockage local
 * de l'extension, hors de la configuration (il survit à une dissociation). Le serveur ne remet les actions qu'au
 * navigateur qui a activé l'interrupteur.
 */
const DEVICE_KEY = "selioDevice";
export async function getDeviceId(): Promise<string> {
  const raw = (await chrome.storage.local.get(DEVICE_KEY))[DEVICE_KEY];
  if (typeof raw === "string" && /^[A-Za-z0-9_-]{16,64}$/.test(raw)) return raw;
  const id = crypto.randomUUID().replace(/-/g, "");
  await chrome.storage.local.set({ [DEVICE_KEY]: id });
  return id;
}

export async function clearConfig(): Promise<void> {
  await chrome.storage.local.remove("selio");
}

/**
 * Association en attente de l'autorisation du navigateur (adresse d'API non déclarée au build). Gardée dans
 * `chrome.storage.session` : en mémoire seulement (jamais sur le disque), inaccessible aux scripts de page
 * (niveau d'accès par défaut), effacée à la fermeture du navigateur, et valable 10 minutes.
 */
export interface PendingPair {
  apiBaseUrl: string;
  token: string;
  siteUrl: string;
  expiresAt: number;
}
const PENDING_KEY = "selioPendingPair";
export const PENDING_PAIR_TTL_MS = 10 * 60_000;

export async function readPendingPair(now = Date.now()): Promise<PendingPair | null> {
  const raw = (await chrome.storage.session.get(PENDING_KEY))[PENDING_KEY] as PendingPair | undefined;
  if (!raw || raw.expiresAt < now) return null;
  return raw;
}

export async function writePendingPair(p: PendingPair | null): Promise<void> {
  if (p) await chrome.storage.session.set({ [PENDING_KEY]: p });
  else await chrome.storage.session.remove(PENDING_KEY);
}
