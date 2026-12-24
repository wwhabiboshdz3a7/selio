import { extensionAutoNext, type CloudInboxConversation, type CloudRunCode, type ExtensionFavorite, type ExtensionAutoNext } from "@selio/contracts";
import { isSupportedUrl, type ToContent } from "../shared/messages";

/**
 * Automatisation complète dans le navigateur du vendeur (D64) — partie « service worker ». À chaque réveil
 * (`chrome.alarms`, aucun processus permanent) :
 * 1. demander au serveur la prochaine action (`GET /api/ext/auto/next`) : c'est lui qui décide (heures
 *    actives, pause, coupe-circuit, plafonds, délai humain) ;
 * 2. l'exécuter dans un onglet INACTIF que l'extension ouvre elle-même sur Vinted, par son content script
 *    (lecture de la page ou envoi), sans jamais lire un cookie ni appeler Vinted depuis le service worker ;
 * 3. en rendre compte (`POST /api/ext/auto/report`), refermer l'onglet, et se réveiller au délai donné.
 * Une action à la fois ; au premier signal de Vinted, arrêt et compte rendu (le serveur met en pause).
 */

export const AUTO_ALARM = "selio-auto";

import { AUTO_PROGRESS_KEY, type AutoProgress } from "../shared/progress";
export { AUTO_PROGRESS_KEY, type AutoProgress };
const ACTION_LABELS: Record<string, string> = { first_message: "Message aux favoris", sync_inbox: "Lecture de la messagerie", send: "Envoi d'une réponse", edit_price: "Changement de prix", publish: "Publication d'une annonce", delete_listing: "Retrait d'une annonce" };
/** Série en cours : nombre d'actions faites et durée moyenne (mesurée). */
const series = { done: 0, avgMs: 45_000 };

export interface AutoDeps {
  /** Identifiant de ce navigateur : le serveur ne remet les actions qu'au navigateur qui a activé l'interrupteur. */
  deviceId: string;
  /** Passage demandé par le bouton « Synchroniser ». */
  sync?: boolean;
  /** Appel à l'API Selio avec le jeton de l'extension (lève une erreur si l'API refuse). */
  api<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T>;
  /** Ouvre un onglet INACTIF sur l'adresse et attend son chargement ; null si impossible (aucune fenêtre…). */
  openTab(url: string): Promise<number | null>;
  /** Navigue dans l'onglet ouvert par l'extension et attend le chargement. */
  navigate(tabId: number, url: string): Promise<boolean>;
  /** Question au content script de l'onglet (null : pas de réponse). */
  ask<T>(tabId: number, msg: ToContent): Promise<T | null>;
  closeTab(tabId: number): Promise<void>;
  /** Laisse l'onglet ouvert et le met au premier plan (publication à terminer par le vendeur). */
  handOver?(tabId: number): Promise<void>;
  /** Photo de l'article en data URL (data URL rendue telle quelle ; sinon téléchargée sur l'API Selio avec le jeton). */
  fetchPhoto?(url: string): Promise<string | null>;
  /** Progression affichée dans la fenêtre Selio (barre et temps estimé) ; null : plus rien en cours. */
  progress?(p: AutoProgress | null): Promise<void>;
  /** Prochain réveil, en minutes. */
  schedule(minutes: number): void;
  now(): number;
}

export type AutoTickOutcome = { kind: "wait"; reason: string } | { kind: "sync_inbox" | "send" | "first_message" | "edit_price" | "publish" | "delete_listing"; code: CloudRunCode } | { kind: "error"; message: string };

type Failure = { ok: false; code: CloudRunCode; sideEffects?: "none" | "unknown"; vintedStatus?: number };
type InboxAnswer = { ok: true; listSource: "api" | "dom" | "none"; listed: number; chosen: string[]; favorites?: ExtensionFavorite[]; diagnostic?: Record<string, string | number>; seenMember?: { memberId: string | null; handle: string | null } } | Failure;
type ConversationAnswer = { ok: true; conversation: CloudInboxConversation } | Failure;
type SendAnswer = { ok: true; code: "ok"; offerDone?: boolean } | Failure;
type PublishAnswer = { ok: true; code: "ok"; publishedRef: string | null } | (Failure & { handOver?: boolean });

/** Adresse d'une page Vinted que l'extension accepte d'ouvrir : https, domaine pris en charge, messagerie, conversation ou modification d'annonce. */
export function autoTargetAllowed(url: string, kind: "inbox" | "conversation" | "edit" | "sell" | "item"): boolean {
  if (!isSupportedUrl(url)) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.search || u.hash) return false;
  if (kind === "edit") return /^\/items\/\d{1,20}\/edit$/.test(u.pathname);
  if (kind === "sell") return /^\/items\/new$/.test(u.pathname);
  if (kind === "item") return /^\/items\/\d{1,20}$/.test(u.pathname);
  return kind === "inbox" ? /^\/inbox\/?$/.test(u.pathname) : /^\/inbox\/(?:\d{1,20}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(u.pathname);
}

async function report(deps: AutoDeps, body: Record<string, unknown>): Promise<void> {
  await deps.api("POST", "/api/ext/auto/report", body);
}

/** Lecture de la messagerie : liste, puis chaque conversation retenue, dans le même onglet, sans aucun clic. */
async function syncInbox(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "sync_inbox" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, extra: Record<string, unknown> = {}) => report(deps, { jobId: next.jobId, code, sideEffects: "none", durationMs: Math.max(0, Math.round(deps.now() - started)), ...extra }).then(() => code);
  if (!autoTargetAllowed(next.inboxUrl, "inbox")) return done("error");
  const tabId = await deps.openTab(next.inboxUrl);
  if (tabId === null) return done("unavailable");
  try {
    const list = await deps.ask<InboxAnswer>(tabId, { type: "autoReadInbox", max: next.maxConversations, ...(next.readFavorites ? { favorites: true } : {}), member: next.member });
    if (!list) return done("error");
    const refused = (f: Failure) => (f.vintedStatus !== undefined ? { vintedStatus: f.vintedStatus } : {});
    if (!list.ok) return done(list.code, refused(list));
    const conversations: CloudInboxConversation[] = [];
    let failed: Failure | null = null;
    const origin = new URL(next.inboxUrl).origin;
    for (const ref of list.chosen.slice(0, next.maxConversations)) {
      const url = `${origin}/inbox/${ref}`;
      if (!autoTargetAllowed(url, "conversation") || !(await deps.navigate(tabId, url))) {
        failed ??= { ok: false, code: "timeout" };
        continue;
      }
      const read = await deps.ask<ConversationAnswer>(tabId, { type: "autoReadConversation", ref, member: next.member });
      if (!read) {
        failed ??= { ok: false, code: "error" };
        continue;
      }
      // Premier signal de Vinted (ou autre compte connecté) : arrêt immédiat, rien de plus n'est ouvert ni rendu.
      if (!read.ok) {
        if (read.code === "selector_missing") {
          failed = read;
          continue;
        }
        return done(read.code, refused(read));
      }
      conversations.push(read.conversation);
    }
    // Des conversations à lire, aucune lisible : un échec à montrer, pas « 0 message ».
    if (failed && conversations.length === 0) return done(failed.code, refused(failed));
    return done("ok", { inbox: { conversations, listSource: list.listSource, listed: list.listed, ...(list.diagnostic ? { diagnostic: list.diagnostic } : {}) }, ...(list.favorites?.length ? { favorites: list.favorites } : {}), ...(list.seenMember ? { seenMember: list.seenMember } : {}) });
  } finally {
    await deps.closeTab(tabId).catch(() => {});
  }
}

/** Envoi d'un message préparé et décidé par le serveur, dans l'onglet de la conversation. */
async function send(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "send" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, sideEffects: "none" | "unknown", offerDone = false) => report(deps, { jobId: next.jobId, code, sideEffects, durationMs: Math.max(0, Math.round(deps.now() - started)), ...(offerDone ? { offerDone } : {}) }).then(() => code);
  if (!autoTargetAllowed(next.conversationUrl, "conversation")) return done("error", "none");
  const tabId = await deps.openTab(next.conversationUrl);
  if (tabId === null) return done("unavailable", "none");
  try {
    const res = await deps.ask<SendAnswer>(tabId, { type: "autoSend", text: next.text, ...(next.offer ? { offer: next.offer } : {}), member: next.member });
    // Pas de réponse du script : on ne sait pas si le clic a eu lieu, jamais renvoyé.
    if (!res) return done("error", "unknown");
    return res.ok ? done("ok", "unknown", res.offerDone === true) : done(res.code, res.sideEffects ?? "unknown");
  } finally {
    await deps.closeTab(tabId).catch(() => {});
  }
}

/** Premier message à un membre qui a mis un article en favori, depuis la messagerie. */
async function firstMessage(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "first_message" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, sideEffects: "none" | "unknown") => report(deps, { jobId: next.jobId, code, sideEffects, durationMs: Math.max(0, Math.round(deps.now() - started)) }).then(() => code);
  if (!autoTargetAllowed(next.inboxUrl, "inbox")) return done("error", "none");
  const tabId = await deps.openTab(next.inboxUrl);
  if (tabId === null) return done("unavailable", "none");
  try {
    const res = await deps.ask<SendAnswer>(tabId, { type: "autoFirstMessage", receiverId: next.receiverId, itemRef: next.itemRef, text: next.text, member: next.member });
    if (!res) return done("error", "unknown");
    return res.ok ? done("ok", "unknown") : done(res.code, res.sideEffects ?? "unknown");
  } finally {
    await deps.closeTab(tabId).catch(() => {});
  }
}

/** Changement de prix d'une annonce du vendeur, dans l'onglet de sa page de modification. */
async function editPriceAction(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "edit_price" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, sideEffects: "none" | "unknown") => report(deps, { jobId: next.jobId, code, sideEffects, durationMs: Math.max(0, Math.round(deps.now() - started)) }).then(() => code);
  if (!autoTargetAllowed(next.editUrl, "edit")) return done("error", "none");
  const tabId = await deps.openTab(next.editUrl);
  if (tabId === null) return done("unavailable", "none");
  try {
    const res = await deps.ask<SendAnswer>(tabId, { type: "autoEditPrice", priceCents: next.priceCents, member: next.member });
    if (!res) return done("error", "unknown");
    return res.ok ? done("ok", "unknown") : done(res.code, res.sideEffects ?? "unknown");
  } finally {
    await deps.closeTab(tabId).catch(() => {});
  }
}

/**
 * Publication d'une annonce : photos téléchargées ici (data URL), page « Vendre » remplie par le script de la page,
 * « Ajouter ». Champ que la page ne sait pas remplir : l'onglet est laissé ouvert au premier plan pour que le vendeur
 * termine (rien n'est republié ensuite).
 */
async function publishAction(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "publish" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, sideEffects: "none" | "unknown", extra: Record<string, unknown> = {}) => report(deps, { jobId: next.jobId, code, sideEffects, durationMs: Math.max(0, Math.round(deps.now() - started)), ...extra }).then(() => code);
  if (!autoTargetAllowed(next.sellUrl, "sell")) return done("error", "none");
  const photos: string[] = [];
  for (const url of next.listing.photoUrls.slice(0, 20)) {
    const data = url.startsWith("data:image/") ? url : deps.fetchPhoto ? await deps.fetchPhoto(url).catch(() => null) : null;
    if (data) photos.push(data);
  }
  if (photos.length === 0) return done("error", "none");
  const tabId = await deps.openTab(next.sellUrl);
  if (tabId === null) return done("unavailable", "none");
  let handOver = false;
  try {
    const { photoUrls: _urls, itemId: _id, ...fields } = next.listing;
    const res = await deps.ask<PublishAnswer>(tabId, { type: "autoPublish", listing: { ...fields, photos }, member: next.member });
    if (!res) return done("error", "unknown");
    if (res.ok) return done("ok", "unknown", res.publishedRef ? { publishedRef: res.publishedRef } : {});
    handOver = res.handOver === true && Boolean(deps.handOver);
    return done(res.code, res.sideEffects ?? "unknown");
  } finally {
    if (handOver) await deps.handOver!(tabId).catch(() => {});
    else await deps.closeTab(tabId).catch(() => {});
  }
}

/** Suppression d'une annonce du vendeur (ancienne annonce d'une republication). */
async function deleteAction(deps: AutoDeps, next: Extract<ExtensionAutoNext, { action: "delete_listing" }>, started: number): Promise<CloudRunCode> {
  const done = (code: CloudRunCode, sideEffects: "none" | "unknown") => report(deps, { jobId: next.jobId, code, sideEffects, durationMs: Math.max(0, Math.round(deps.now() - started)) }).then(() => code);
  if (!autoTargetAllowed(next.itemUrl, "item")) return done("error", "none");
  const tabId = await deps.openTab(next.itemUrl);
  if (tabId === null) return done("unavailable", "none");
  try {
    const res = await deps.ask<SendAnswer>(tabId, { type: "autoDeleteListing", member: next.member });
    if (!res) return done("error", "unknown");
    return res.ok ? done("ok", "unknown") : done(res.code, res.sideEffects ?? "unknown");
  } finally {
    await deps.closeTab(tabId).catch(() => {});
  }
}

/** Un réveil : une action au plus, puis le prochain réveil au délai donné par le serveur. */
export async function autoTick(deps: AutoDeps): Promise<AutoTickOutcome> {
  let next: ExtensionAutoNext;
  try {
    const parsed = extensionAutoNext.safeParse(await deps.api("GET", `/api/ext/auto/next?device=${encodeURIComponent(deps.deviceId)}&caps=favorites${deps.sync ? ",sync" : ""}`));
    if (!parsed.success) {
      deps.schedule(15);
      return { kind: "error", message: "Réponse du serveur illisible." };
    }
    next = parsed.data;
  } catch (e) {
    deps.schedule(10);
    return { kind: "error", message: e instanceof Error ? e.message : "Serveur injoignable." };
  }
  if (next.action === "wait") {
    series.done = 0;
    await deps.progress?.(null).catch(() => {});
    deps.schedule(next.retryInMinutes);
    return { kind: "wait", reason: next.reason };
  }
  const started = deps.now();
  series.done += 1;
  await deps.progress?.({ label: ACTION_LABELS[next.action] ?? "Action Selio", done: series.done, remaining: typeof next.remaining === "number" ? next.remaining : null, avgMs: series.avgMs, at: started }).catch(() => {});
  try {
    const code = next.action === "sync_inbox" ? await syncInbox(deps, next, started) : next.action === "first_message" ? await firstMessage(deps, next, started) : next.action === "edit_price" ? await editPriceAction(deps, next, started) : next.action === "publish" ? await publishAction(deps, next, started) : next.action === "delete_listing" ? await deleteAction(deps, next, started) : await send(deps, next, started);
    return { kind: next.action, code };
  } catch (e) {
    return { kind: "error", message: e instanceof Error ? e.message : "Erreur" };
  } finally {
    // Moyenne glissante de la durée d'une action, délai jusqu'à la suivante compris.
    series.avgMs = Math.round(series.avgMs * 0.7 + (deps.now() - started + next.retryInMinutes * 60_000) * 0.3);
    deps.schedule(next.retryInMinutes);
  }
}

/** Dépendances réelles (API `chrome`), séparées pour être testées avec une API simulée. */
export interface ChromeLike {
  tabs: {
    create(props: { url: string; active: boolean }): Promise<{ id?: number; status?: string }>;
    update(tabId: number, props: { url?: string; active?: boolean }): Promise<unknown>;
    get(tabId: number): Promise<{ status?: string; url?: string }>;
    remove(tabId: number): Promise<void>;
    sendMessage(tabId: number, msg: unknown): Promise<unknown>;
    onUpdated: { addListener(cb: (tabId: number, info: { status?: string }) => void): void; removeListener(cb: (tabId: number, info: { status?: string }) => void): void };
  };
  alarms: { create(name: string, info: { delayInMinutes: number }): void };
  /** Fenêtre réservée à Selio (facultatif : sans elle, onglets en arrière-plan dans la fenêtre courante). */
  windows?: {
    create(props: { url: string; focused: boolean; type?: "normal"; width?: number; height?: number }): Promise<{ id?: number; tabs?: { id?: number }[] }>;
    get(windowId: number): Promise<unknown>;
  };
  storage?: { local: { set(items: Record<string, unknown>): Promise<void>; remove(key: string): Promise<void> } };
}

export function chromeAutoDeps(c: ChromeLike, api: AutoDeps["api"], opts: { windowHomeUrl?: string; deviceId?: string; loadTimeoutMs?: number; askTries?: number; sleep?: (ms: number) => Promise<void> } = {}): AutoDeps {
  const loadTimeoutMs = opts.loadTimeoutMs ?? 30_000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const owned = new Set<number>();
  const loaded = (tabId: number) =>
    new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (v: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        c.tabs.onUpdated.removeListener(listener);
        resolve(v);
      };
      const listener = (id: number, info: { status?: string }) => {
        if (id === tabId && info.status === "complete") finish(true);
      };
      const timer = setTimeout(() => finish(false), loadTimeoutMs);
      c.tabs.onUpdated.addListener(listener);
      // Déjà chargé avant l'écoute.
      void c.tabs.get(tabId).then((t) => { if (t.status === "complete") finish(true); }, () => finish(false));
    });
  let selioWindowId: number | null = null;
  return {
    deviceId: opts.deviceId ?? "",
    api,
    async progress(p) {
      if (!c.storage) return;
      if (p) await c.storage.local.set({ [AUTO_PROGRESS_KEY]: p });
      else await c.storage.local.remove(AUTO_PROGRESS_KEY);
    },
    async openTab(rawUrl) {
      // Repère de la fenêtre Selio : la page affiche « Cette fenêtre est réservée à Selio » et la progression.
      const url = rawUrl.includes("#") ? rawUrl : `${rawUrl}#selio-fenetre`;
      let tab: { id?: number };
      try {
        if (c.windows) {
          // Fenêtre réservée à Selio, sans prendre le focus : le vendeur garde la sienne, rien ne s'ouvre au milieu.
          const alive = selioWindowId !== null && (await c.windows.get(selioWindowId).then(() => true, () => false));
          if (alive) tab = await c.tabs.create({ url, active: true, windowId: selioWindowId! } as { url: string; active: boolean });
          else {
            // Premier onglet permanent : « Cette fenêtre est réservée à Selio » et la progression ; la fenêtre ne se
            // ferme donc pas entre deux actions (plus d'ouverture et de fermeture à répétition).
            const w = await c.windows.create({ url: opts.windowHomeUrl ?? url, focused: false, type: "normal", width: 900, height: 700 });
            selioWindowId = w.id ?? null;
            tab = opts.windowHomeUrl && selioWindowId !== null ? await c.tabs.create({ url, active: true, windowId: selioWindowId } as { url: string; active: boolean }) : w.tabs?.[0] ?? {};
          }
        } else {
          // Onglet en arrière-plan : jamais au premier plan, jamais à la place de celui du vendeur.
          tab = await c.tabs.create({ url, active: false });
        }
      } catch {
        return null;
      }
      if (tab.id === undefined) return null;
      owned.add(tab.id);
      if (!(await loaded(tab.id))) {
        await c.tabs.remove(tab.id).catch(() => {});
        owned.delete(tab.id);
        return null;
      }
      return tab.id;
    },
    async navigate(tabId, url) {
      if (!owned.has(tabId)) return false;
      await c.tabs.update(tabId, { url });
      await sleep(300);
      return loaded(tabId);
    },
    async ask<T>(tabId: number, msg: ToContent): Promise<T | null> {
      if (!owned.has(tabId)) return null;
      // Le script de la page peut arriver un peu après la fin du chargement : nouvel essai SEULEMENT si le
      // message n'a pas été remis (« Receiving end does not exist »). Remis sans réponse : jamais renvoyé
      // (un envoi a pu avoir lieu).
      for (let i = 0; i < (opts.askTries ?? 10); i++) {
        try {
          const res = await c.tabs.sendMessage(tabId, msg);
          return res === undefined ? null : (res as T);
        } catch (e) {
          if (!/receiving end does not exist|could not establish connection/i.test(e instanceof Error ? e.message : String(e))) return null;
        }
        await sleep(500);
      }
      return null;
    },
    async handOver(tabId) {
      if (!owned.has(tabId)) return;
      owned.delete(tabId);
      await c.tabs.update(tabId, { active: true });
    },
    async closeTab(tabId) {
      if (!owned.has(tabId)) return;
      owned.delete(tabId);
      await c.tabs.remove(tabId).catch(() => {});
    },
    schedule(minutes) {
      c.alarms.create(AUTO_ALARM, { delayInMinutes: Math.min(240, Math.max(0.5, minutes)) });
    },
    now: () => Date.now(),
  };
}
