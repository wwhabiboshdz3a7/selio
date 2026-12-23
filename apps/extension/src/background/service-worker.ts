import { LABELS_KEY, toBackground, type BackgroundResponse, type ExtensionStatus, type ToBackground } from "../shared/messages";
import { clearConfig, getDeviceId, readConfig, readPendingPair, writeConfig, writePendingPair, type StoredConfig } from "../shared/storage";
import { apiRequest, ExtApiError } from "../shared/api";
import { selioPatternsOf } from "../shared/site-bridge";
import { senderKind, type SenderKind } from "./sender";
import { pairFromSite, pairWithToken, type PairDeps } from "./pairing";
import { comparablesFailure, fetchComparables, isQuietComparablesError } from "./comparables";
import { CLOUD_RUN_CODE_LABELS, extensionAutoState, type ExtensionAutoState } from "@selio/contracts";
import { AUTO_ALARM, autoTick, chromeAutoDeps } from "./auto";
import { SELF_UPDATE_ALARM, chromeSelfUpdateDeps, reloadIfRebuilt } from "./self-update";
import { UPDATE_CHECK_ALARM, checkForUpdate } from "./update-check";

/**
 * Service worker : seul détenteur du jeton. Il valide l'expéditeur et le
 * contenu de chaque message, puis parle à l'API Selio. Les scripts de page
 * ne reçoivent que des données d'affichage, jamais le jeton.
 */

/** Adresse du site Selio fixée au build (zip servi par le site) ; sinon celle de l'association automatique. */
// Sans VITE_SELIO_SITE_URL (build du Chrome Web Store), le site est à la même adresse que l'API (Netlify relaie /api/*).
const BUILD_SITE_URL = (((import.meta.env.VITE_SELIO_SITE_URL as string | undefined) ?? "").trim() || (/^https:\/\//.test(((import.meta.env.VITE_DEFAULT_API_BASE_URL as string | undefined) ?? "").trim()) ? ((import.meta.env.VITE_DEFAULT_API_BASE_URL as string | undefined) ?? "").trim() : "")).replace(/\/+$/, "") || null;

async function status(): Promise<ExtensionStatus> {
  const c = await readConfig();
  return { paired: Boolean(c.token && c.apiBaseUrl), apiBaseUrl: c.apiBaseUrl, siteUrl: c.siteUrl ?? BUILD_SITE_URL, orgName: c.orgName, scopes: c.scopes, lastPingAt: c.lastPingAt, lastError: c.lastError, vintedAccounts: c.vintedAccounts.map((a) => ({ label: a.label, handle: a.handle })), version: chrome.runtime.getManifest().version };
}

/** Comptes Vinted gardés en local pour la pastille : champs attendus seulement, 50 au plus. */
function accountsCache(data: unknown): StoredConfig["vintedAccounts"] {
  if (!Array.isArray(data)) return [];
  const str = (v: unknown, max = 200) => (typeof v === "string" ? v.slice(0, max) : null);
  return data.flatMap((a: unknown) => {
    if (!a || typeof a !== "object") return [];
    const o = a as Record<string, unknown>;
    const connectionId = str(o.connectionId, 100);
    if (!connectionId) return [];
    return [{ connectionId, label: str(o.label) ?? "", handle: str(o.handle, 60), memberId: str(o.memberId, 20), usage: str(o.usage, 30) ?? "", status: str(o.status, 30) ?? "" }];
  }).slice(0, 50);
}

async function withToken<T>(fn: (base: string, token: string) => Promise<T>, opts: { quiet?: (e: ExtApiError) => boolean } = {}): Promise<T> {
  const c = await readConfig();
  if (!c.token || !c.apiBaseUrl) throw new ExtApiError("unpaired", "Extension non reliée : ouvrez Selio dans ce navigateur (connecté), elle se relie toute seule.", 401);
  try {
    const out = await fn(c.apiBaseUrl, c.token);
    await writeConfig({ lastPingAt: new Date().toISOString(), lastError: null, tokenRejected: false });
    return out;
  } catch (e) {
    if (e instanceof ExtApiError && e.status === 401) await writeConfig({ lastError: "Jeton refusé (révoqué ou expiré) : ouvrez Selio dans ce navigateur pour relier l'extension à nouveau.", tokenRejected: true });
    else if (e instanceof ExtApiError && !opts.quiet?.(e)) await writeConfig({ lastError: e.message });
    throw e;
  }
}

const api = <T>(method: "GET" | "POST", path: string, body?: unknown) => withToken((base, token) => apiRequest<T>(base, token, method, path, body));

/**
 * Photo d'un article en data URL, pour la page « Vendre » : téléchargée sur l'API Selio (adresse relative ou de la
 * même origine) avec le jeton de l'extension ; jamais ailleurs. 8 Mo au plus.
 */
async function fetchPhoto(url: string): Promise<string | null> {
  const c = await readConfig();
  if (!c.apiBaseUrl || !c.token) return null;
  let target: URL;
  try {
    target = new URL(url, c.apiBaseUrl);
  } catch {
    return null;
  }
  if (target.origin !== new URL(c.apiBaseUrl).origin) return null;
  const res = await fetch(target.toString(), { headers: { authorization: `Bearer ${c.token}` } });
  if (!res.ok) return null;
  const type = (res.headers.get("content-type") ?? "image/jpeg").split(";")[0]!.trim();
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0 || bytes.length > 8_000_000) return null;
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(bin)}`;
}

// ---------------------------------------------------------------- automatisation complète (D64)

/**
 * Miroir local de l'interrupteur (le serveur reste seul juge) ; réveil programmé ou annulé. Seul l'interrupteur
 * activé DANS CE NAVIGATEUR compte : activé depuis un autre poste, celui-ci ne fait rien.
 */
async function mirrorAuto(state: ExtensionAutoState): Promise<void> {
  const on = state.connections.find((c) => c.enabled && c.onThisDevice) ?? null;
  const c = await readConfig();
  await writeConfig({ auto: { ...c.auto, enabled: on !== null, connectionId: on?.connectionId ?? null, pausedLabel: on?.pausedLabel ?? null } });
  // Réveil déjà prévu : gardé. Lire l'état (voyants, chaque minute) ne doit jamais avancer ni repousser le prochain passage.
  if (on) { if (!(await chrome.alarms.get(AUTO_ALARM))) chrome.alarms.create(AUTO_ALARM, { delayInMinutes: 0.5 }); }
  else await chrome.alarms.clear(AUTO_ALARM);
}

async function refreshAutoState(): Promise<ExtensionAutoState> {
  const state = extensionAutoState.parse(await api("GET", `/api/ext/auto/state?device=${encodeURIComponent(await getDeviceId())}`));
  await mirrorAuto(state);
  return state;
}

let ticking = false;
async function onAutoAlarm(sync = false): Promise<void> {
  const c = await readConfig();
  if (!c.auto.enabled || !c.token || !c.apiBaseUrl || ticking) return;
  ticking = true;
  try {
    const deps = { ...chromeAutoDeps(chrome as unknown as Parameters<typeof chromeAutoDeps>[0], (method, path, body) => api(method, path, body), { deviceId: await getDeviceId(), windowHomeUrl: chrome.runtime.getURL("window.html") }), fetchPhoto, sync };
    const outcome = await autoTick(deps);
    // Autre compte Vinted connecté dans ce navigateur : message clair, rien n'a été lu ni envoyé (pas de pause).
    const label = outcome.kind === "wait" ? (outcome.reason === "other_device" ? "attente (activée dans un autre navigateur)" : `attente (${outcome.reason})`) : outcome.kind === "error" ? "erreur" : outcome.code === "wrong_account" ? CLOUD_RUN_CODE_LABELS.wrong_account : `${({ send: "envoi", sync_inbox: "lecture", edit_price: "prix", first_message: "message aux favoris", publish: "publication", delete_listing: "suppression" } as const)[outcome.kind]} : ${outcome.code}`;
    const fresh = await readConfig();
    await writeConfig({ auto: { ...fresh.auto, lastTickAt: new Date().toISOString(), lastOutcome: label, pausedLabel: outcome.kind === "wait" && outcome.reason === "paused" ? fresh.auto.pausedLabel ?? "en pause" : outcome.kind === "wait" ? fresh.auto.pausedLabel : null } });
  } finally {
    ticking = false;
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === AUTO_ALARM) void (async () => {
    // Nouveau build sur le disque (mise à jour automatique de la machine) : rechargement avant toute action.
    if (!ticking && (await reloadIfRebuilt(chromeSelfUpdateDeps(chrome)))) return;
    await onAutoAlarm();
  })();
  if (alarm.name === SELF_UPDATE_ALARM && !ticking) void reloadIfRebuilt(chromeSelfUpdateDeps(chrome));
});
/** Nouvelle version publiée sur le site : pastille sur l'icône et bandeau dans le popup (clé « update » du stockage local). */
async function runUpdateCheck(): Promise<void> {
  // Installée depuis le Chrome Web Store : Chrome la met à jour lui-même, aucun bandeau.
  if ("update_url" in chrome.runtime.getManifest()) {
    await chrome.storage.local.set({ update: null });
    await chrome.action.setBadgeText({ text: "" });
    return;
  }
  const c = await readConfig();
  const info = await checkForUpdate(c.siteUrl ?? BUILD_SITE_URL, chrome.runtime.getManifest().version);
  await chrome.storage.local.set({ update: info });
  await chrome.action.setBadgeText({ text: info ? "↑" : "" });
  if (info) await chrome.action.setBadgeBackgroundColor({ color: "#7c3aed" });
}
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === UPDATE_CHECK_ALARM) void runUpdateCheck();
});
void chrome.alarms.get(UPDATE_CHECK_ALARM).then((a) => {
  if (!a) chrome.alarms.create(UPDATE_CHECK_ALARM, { delayInMinutes: 1, periodInMinutes: 360 });
});
void runUpdateCheck();

/** Vérifie toutes les 5 min si l'extension a été reconstruite sur le disque (installation non empaquetée). */
function ensureSelfUpdateAlarm(): void {
  void chrome.alarms.get(SELF_UPDATE_ALARM).then((a) => {
    if (!a) chrome.alarms.create(SELF_UPDATE_ALARM, { periodInMinutes: 5 });
  });
}
ensureSelfUpdateAlarm();

/** Au démarrage du navigateur : réveil reprogrammé si l'automatisation complète est active. */
async function ensureAutoAlarm(): Promise<void> {
  const c = await readConfig();
  if (c.auto.enabled && !(await chrome.alarms.get(AUTO_ALARM))) chrome.alarms.create(AUTO_ALARM, { delayInMinutes: 1 });
}
chrome.runtime.onStartup.addListener(() => void ensureAutoAlarm());

// ---------------------------------------------------------------- association

const pairDeps: PairDeps = {
  hasOrigin: (origin) => chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false),
  ping: (base, token) => apiRequest<{ orgId?: string; orgName: string; scopes: string[] }>(base, token, "GET", "/api/ext/ping"),
  revokeOwn: (base, token) => apiRequest<void>(base, token, "POST", "/api/ext/token/revoke", {}).then(() => undefined),
  readConfig,
  writeConfig,
  writePending: writePendingPair,
  now: () => Date.now(),
};

/**
 * Qui peut envoyer quoi. Les pages de l'extension pilotent l'association manuelle, l'automatisation et les
 * diagnostics ; le script du site Selio ne fait QUE l'association automatique ; le script des pages Vinted ne
 * fait que lire la page et demander des données d'affichage (jamais le jeton).
 */
const ALLOWED: Record<ToBackground["type"], readonly SenderKind[]> = {
  status: ["extension", "vinted"],
  pair: ["extension"],
  unpair: ["extension"],
  getDiagnostics: ["extension"],
  autoState: ["extension"],
  autoSet: ["extension"],
  autoResume: ["extension"],
  completePendingPair: ["extension"],
  pendingPairInfo: ["extension"],
  siteStatus: ["selio"],
  sitePair: ["selio"],
  siteActivate: ["selio"],
  capture: ["vinted"],
  rules: ["vinted"],
  draft: ["vinted"],
  diagnostic: ["vinted"],
  comparables: ["vinted"],
  vintedAccounts: ["vinted", "extension"],
  linkState: ["vinted"],
  linkVintedAccount: ["vinted"],
  favoritesRelance: ["vinted"],
  transferCreate: ["vinted"],
  openLabels: ["vinted"],
  openApp: ["vinted"],
  openVinted: ["vinted"],
  automations: ["vinted"],
  autoSync: ["vinted"],
  openOptions: ["vinted"],
  orgPrefs: ["vinted"],
  transfersPending: ["vinted"],
  transferClose: ["vinted"],
  dressingInfo: ["vinted"],
  listingAction: ["vinted"],
  listingSync: ["vinted"],
  autoSaveListings: ["vinted"],
};

function manifestInfo() {
  const m = chrome.runtime.getManifest() as chrome.runtime.Manifest & { host_permissions?: string[] };
  return { selioPatterns: selioPatternsOf(m as { content_scripts?: { matches?: string[]; js?: string[] }[] }), hostPatterns: m.host_permissions ?? [], version: m.version };
}

async function handle(msg: unknown, sender: chrome.runtime.MessageSender): Promise<BackgroundResponse> {
  const parsed = toBackground.safeParse(msg);
  if (!parsed.success) return { ok: false, code: "invalid_message", message: "Message invalide" };
  const m = parsed.data;
  const info = manifestInfo();
  const kind = senderKind(sender, { id: chrome.runtime.id, baseUrl: chrome.runtime.getURL(""), selioPatterns: info.selioPatterns });
  if (!kind || !ALLOWED[m.type].includes(kind)) return { ok: false, code: "forbidden", message: "Expéditeur non autorisé" };
  try {
    switch (m.type) {
      case "status":
        return { ok: true, data: await status() };
      case "pair": {
        const origin = new URL(m.apiBaseUrl).origin;
        const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
        if (!granted) return { ok: false, code: "permission", message: `Autorisation refusée pour ${origin}. Sans elle, l'extension ne peut pas joindre l'API.` };
        const out = await pairWithToken(pairDeps, { apiBaseUrl: m.apiBaseUrl, token: m.token, siteUrl: null, via: "manual" });
        return out.ok ? { ok: true, data: await status() } : out;
      }
      case "unpair": {
        const c = await readConfig();
        if (c.token && c.apiBaseUrl) await pairDeps.revokeOwn(c.apiBaseUrl, c.token).catch(() => undefined);
        await chrome.alarms.clear(AUTO_ALARM);
        await clearConfig();
        await writePendingPair(null);
        return { ok: true, data: await status() };
      }
      case "siteStatus": {
        const c = await readConfig();
        const pending = await readPendingPair();
        return { ok: true, data: { version: info.version, paired: Boolean(c.token && c.apiBaseUrl), orgId: c.orgId, rejected: c.tokenRejected, needsPermission: pending !== null } };
      }
      case "sitePair": {
        const siteUrl = sender.url!;
        const out = await pairFromSite(pairDeps, { apiBaseUrl: m.apiBaseUrl, token: m.token, siteUrl, hostPatterns: info.hostPatterns });
        return out.ok ? { ok: true, data: { orgName: out.orgName } } : out;
      }
      case "siteActivate": {
        if (!(await readPendingPair())) return { ok: false, code: "nothing_pending", message: "Aucune association en attente : rechargez la page de Selio." };
        await chrome.tabs.create({ url: chrome.runtime.getURL("options.html#activer"), active: true });
        return { ok: true, data: null };
      }
      case "pendingPairInfo": {
        const p = await readPendingPair();
        return { ok: true, data: p ? { origin: new URL(p.apiBaseUrl).origin } : null };
      }
      case "completePendingPair": {
        const p = await readPendingPair();
        if (!p) return { ok: false, code: "nothing_pending", message: "Aucune association en attente : rouvrez Selio dans ce navigateur." };
        if (!(await pairDeps.hasOrigin(new URL(p.apiBaseUrl).origin))) return { ok: false, code: "permission", message: "Autorisation du navigateur non accordée." };
        const out = await pairWithToken(pairDeps, { apiBaseUrl: p.apiBaseUrl, token: p.token, siteUrl: p.siteUrl, via: "site" });
        return out.ok ? { ok: true, data: await status() } : out;
      }
      case "getDiagnostics":
        return { ok: true, data: (await readConfig()).diagnostics };
      case "autoState":
        return { ok: true, data: { server: await refreshAutoState(), local: (await readConfig()).auto } };
      case "autoSet": {
        // Réglage changé par le vendeur : prochain passage dans 30 s.
        await chrome.alarms.clear(AUTO_ALARM);
        const state = extensionAutoState.parse(await api("POST", `/api/ext/auto/enable?device=${encodeURIComponent(await getDeviceId())}`, { connectionId: m.connectionId, enabled: m.enabled, deviceId: await getDeviceId() }));
        await mirrorAuto(state);
        return { ok: true, data: { server: state, local: (await readConfig()).auto } };
      }
      case "autoResume": {
        // Réglage changé par le vendeur : prochain passage dans 30 s.
        await chrome.alarms.clear(AUTO_ALARM);
        const state = extensionAutoState.parse(await api("POST", `/api/ext/auto/resume?device=${encodeURIComponent(await getDeviceId())}`, { connectionId: m.connectionId, acknowledge: m.acknowledge }));
        await mirrorAuto(state);
        return { ok: true, data: { server: state, local: (await readConfig()).auto } };
      }
      case "diagnostic": {
        const c = await readConfig();
        await writeConfig({ diagnostics: [m.report, ...c.diagnostics].slice(0, 20) });
        return { ok: true, data: null };
      }
      case "capture":
        return { ok: true, data: await api("POST", "/api/ext/capture", { ...m.item, adapterVersion: m.adapterVersion, purchasePriceCents: m.purchasePriceCents ?? undefined }) };
      case "rules":
        return { ok: true, data: await api("POST", "/api/ext/rules", { externalRef: m.externalRef, listedPriceCents: m.listedPriceCents, offerCents: m.offerCents }) };
      case "comparables": {
        // Lecture seule : aucune action sur la page ni dans Selio ; erreurs normalisées pour le panneau.
        try {
          const data = await withToken((base, token) => fetchComparables(base, token, m.item), { quiet: isQuietComparablesError });
          return { ok: true, data };
        } catch (e) {
          return { ok: false, ...comparablesFailure(e) };
        }
      }
      case "draft": {
        if (!m.conversation.buyerHandle) return { ok: false, code: "validation", message: "Acheteur non identifié sur la page." };
        return { ok: true, data: await api("POST", "/api/ext/draft", { conversationRef: m.conversation.externalRef, buyerHandle: m.conversation.buyerHandle, itemTitle: m.conversation.itemTitle, itemExternalRef: m.itemExternalRef, messages: m.conversation.messages, url: m.conversation.url, adapterVersion: m.adapterVersion }) };
      }
      case "vintedAccounts": {
        const data = await api("GET", "/api/ext/vinted-accounts");
        await writeConfig({ vintedAccounts: accountsCache(data) });
        return { ok: true, data };
      }
      case "linkVintedAccount": {
        const data = await api("POST", "/api/ext/vinted-accounts/link", { memberId: m.memberId, handle: m.handle, host: m.host });
        const linked = accountsCache([(data as { account?: unknown } | null)?.account]);
        if (linked.length) await writeConfig({ vintedAccounts: [...linked, ...(await readConfig()).vintedAccounts.filter((a) => a.connectionId !== linked[0]!.connectionId)] });
        return { ok: true, data };
      }
      case "linkState": {
        const c = await readConfig();
        return { ok: true, data: { paired: Boolean(c.token && c.apiBaseUrl), accounts: c.vintedAccounts } };
      }
      case "favoritesRelance":
        return { ok: true, data: await api("POST", "/api/ext/favorites/relance", { connectionId: m.connectionId, buyerHandle: m.buyerHandle, buyerMemberId: m.buyerMemberId, itemExternalRef: m.itemExternalRef, itemTitle: m.itemTitle, canOpen: true }) };
      case "automations":
        return { ok: true, data: (await refreshAutoState()).automations ?? null };
      case "openOptions":
        await chrome.runtime.openOptionsPage();
        return { ok: true, data: null };
      case "autoSync": {
        const before = await refreshAutoState();
        const mine = before.connections.find((c) => c.enabled && c.onThisDevice);
        // Pause venue de Vinted : le clic du vendeur vaut reprise (la carte lui demande d'abord de regarder Vinted).
        if (mine?.pausedReason) await api("POST", `/api/ext/auto/resume?device=${encodeURIComponent(await getDeviceId())}`, { connectionId: mine.connectionId, acknowledge: true });
        if (mine) await onAutoAlarm(true);
        return { ok: true, data: (await refreshAutoState()).automations ?? null };
      }
      case "openVinted": {
        // Dans une autre fenêtre que celle de Selio : l'onglet du vendeur ne doit pas se mêler aux onglets de travail.
        const wins = (await chrome.windows.getAll({ windowTypes: ["normal"] })).filter((w) => w.id !== undefined && w.id !== sender.tab?.windowId);
        const own = wins.find((w) => w.focused) ?? wins[0];
        if (own?.id !== undefined) {
          await chrome.tabs.create({ url: `${m.origin}/`, active: true, windowId: own.id });
          await chrome.windows.update(own.id, { focused: true });
        } else await chrome.windows.create({ url: `${m.origin}/`, focused: true });
        return { ok: true, data: null };
      }
      case "openApp": {
        const c = await readConfig();
        const base = (c.siteUrl ?? BUILD_SITE_URL ?? c.apiBaseUrl ?? "").replace(/\/+$/, "");
        if (!/^https?:\/\//.test(base)) return { ok: false, code: "not_paired", message: "Adresse de Selio inconnue : reliez d'abord l'extension." };
        await chrome.tabs.create({ url: `${base}${m.path}`, active: true });
        return { ok: true, data: null };
      }
      case "openLabels": {
        // Une seule page Selio réunit les bordereaux en un PDF imprimé d'un coup (au lieu d'un onglet par bordereau).
        await chrome.storage.session.set({ [LABELS_KEY]: m.urls });
        await chrome.tabs.create({ url: chrome.runtime.getURL("labels.html"), active: true });
        return { ok: true, data: { opened: m.urls.length } };
      }
      case "orgPrefs": {
        const d = (await api("GET", "/api/ext/ping")) as { autoLabels?: unknown } | null;
        return { ok: true, data: { autoLabels: d?.autoLabels !== false } };
      }
      case "transferCreate":
        return { ok: true, data: await api("POST", "/api/ext/transfers", m.transfer) };
      case "transfersPending":
        return { ok: true, data: await api("GET", "/api/ext/transfers") };
      case "transferClose":
        return { ok: true, data: await api("POST", `/api/ext/transfers/${encodeURIComponent(m.id)}/close`, { outcome: m.outcome, targetMemberId: m.targetMemberId }) };
      case "dressingInfo":
        return { ok: true, data: await api("POST", "/api/ext/dressing", { externalRefs: m.externalRefs }) };
      case "listingAction":
        return { ok: true, data: await api("POST", "/api/ext/listing-actions", { externalRef: m.externalRef, action: m.action, percent: m.percent, runAt: m.runAt }) };
      case "listingSync":
        return { ok: true, data: await api("POST", "/api/ext/listing-sync", m.listing) };
      case "autoSaveListings":
        return { ok: true, data: await api("POST", "/api/ext/listings/auto-save", { connectionId: m.connectionId, listings: m.listings }) };
    }
  } catch (e) {
    if (e instanceof ExtApiError) return { ok: false, code: e.code, message: e.message };
    return { ok: false, code: "internal", message: e instanceof Error ? e.message : "Erreur inconnue" };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender).then(sendResponse, (e) => sendResponse({ ok: false, code: "internal", message: String(e) }));
  return true;
});

/**
 * Chrome n'injecte pas les scripts de contenu dans les onglets déjà ouverts au moment de l'installation ou d'une
 * mise à jour. Sans ça, l'onglet Selio resté ouvert (celui d'où l'on a cliqué « Ajouter à Chrome ») ne voyait
 * jamais l'extension : pas de liaison, pas de jeton. On y injecte donc le script du site Selio tout de suite.
 */
async function injectIntoOpenSelioTabs(): Promise<void> {
  const patterns = manifestInfo().selioPatterns;
  if (!patterns.length || !chrome.scripting) return;
  const tabs = await chrome.tabs.query({ url: [...patterns] }).catch(() => [] as chrome.tabs.Tab[]);
  for (const t of tabs) {
    if (t.id === undefined) continue;
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ["selio-site.js"] }).catch(() => undefined);
  }
}

chrome.runtime.onInstalled.addListener((details) => {
  void injectIntoOpenSelioTabs();
  // Plus de jeton à coller : à l'installation, Selio s'ouvre (adresse fixée au build) et l'extension s'y relie
  // seule si la personne est connectée. Sans adresse connue (build de développement) : la page d'options.
  if (details.reason === "install") {
    if (BUILD_SITE_URL && /^https:\/\//.test(BUILD_SITE_URL)) void chrome.tabs.create({ url: `${BUILD_SITE_URL}/app/onboarding`, active: true });
    else void chrome.runtime.openOptionsPage();
  }
  void ensureAutoAlarm();
});
