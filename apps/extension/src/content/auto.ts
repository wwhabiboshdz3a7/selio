import { fire } from "./events";
import {
  COMPOSER_SELECTORS,
  CONVERSATION_WAIT_SELECTORS,
  INBOX_WAIT_SELECTORS,
  inboxPageDiagnostic,
  parseConversationPage,
  parseCurrentMember,
  parseCurrentUserApi,
  messagingConversationUuid,
  parseConversationApiPayload,
  vintedApiOrigin,
  parseInboxApiPayload,
  parseInboxDocumentLoose,
  selectConversationsToOpen,
  type MinimalDocument,
} from "@selio/connectors/vinted-adapter";
import { SEND_BUTTON_IN_FORM, SEND_BUTTON_NAME, countSentCopies, detectBlock } from "@selio/cloud/browser";
import type { CloudRunCode, ExtensionExpectedMember } from "@selio/contracts";

/**
 * Automatisation complète dans le navigateur du vendeur (D64) — partie « page » : ce que le content script
 * fait dans l'onglet en arrière-plan ouvert par l'extension. Même logique que l'exécuteur du Cloud :
 * - lecture : liste des conversations (adaptateur `v1-inbox`, lecture souple du HTML), conversation
 *   (`parseConversationPage`), sans aucun clic ; aucun cookie lu, aucune requête vers Vinted ;
 * - envoi : conversation reconnue AVANT d'écrire (aucun clic à l'aveugle), texte mis dans le champ de
 *   réponse, clic sur le bouton d'envoi, confirmation quand le message apparaît ; sans confirmation, effets
 *   « inconnus » (le serveur ne renvoie jamais) ;
 * - compte Vinted vérifié AVANT toute lecture ou tout envoi (membre connecté lu par l'adaptateur `v1-tools`, comme
 *   la liaison du compte en un clic) : autre compte → « wrong_account », rien lu ni envoyé (le serveur ne met pas
 *   le compte en pause) ; déconnecté → « not_logged_in » ; membre non reconnu → « selector_missing » ;
 * - `detectBlock` sur chaque page : au premier CAPTCHA, avertissement, blocage ou « trop de requêtes », arrêt
 *   avec le code (le serveur met en pause, prévient, ne retente rien).
 * Ne renvoie que des données de conversation (messages lus) et des codes ; jamais rien d'autre de la page.
 */

export interface AutoEnv {
  doc: Document;
  url: () => string;
  wait: (ms: number) => Promise<void>;
  now: () => number;
}

export type AutoFailure = { ok: false; code: CloudRunCode; sideEffects: "none" | "unknown" };

export const AUTO_WAIT_MS = 8_000;
export const AUTO_CONFIRM_MS = 15_000;
/** Messages gardés par conversation (les plus récents) : borne la taille du compte rendu. */
export const AUTO_MAX_MESSAGES = 50;

const minimal = (doc: Document) => doc as unknown as MinimalDocument;

/** Signal de Vinted affiché dans la page (pour s'arrêter, jamais pour contourner). */
export function pageSignal(env: AutoEnv): AutoFailure | null {
  const html = env.doc.documentElement?.outerHTML ?? "";
  // Strict : la page est celle du vendeur connecté ; messages, notifications et scripts de Vinted n'arrêtent rien.
  const signal = detectBlock(html, env.url(), { strict: true });
  return signal ? { ok: false, code: signal.code, sideEffects: "none" } : null;
}

/**
 * Le navigateur est-il connecté au compte Vinted de l'automatisation ? Identifiant de membre comparé s'il est
 * connu des deux côtés, sinon le pseudo (sans tenir compte de la casse). null : c'est le bon compte.
 */
export function memberCheck(env: AutoEnv, expected: ExtensionExpectedMember | undefined, shown?: ReturnType<typeof parseCurrentMember>): AutoFailure | null {
  if (!expected) return null;
  const member = shown ?? parseCurrentMember(minimal(env.doc));
  if (member.state === "logged_out") return { ok: false, code: "not_logged_in", sideEffects: "none" };
  // Compte connecté illisible sur cette page (en-tête de Vinted rendu autrement) : on agit sur le compte connecté
  // dans ce navigateur plutôt que de tout bloquer (décision d'Ibrahim du 1er décembre 2026). Un AUTRE compte
  // reconnu reste refusé ci-dessous.
  if (member.state !== "logged_in") return null;
  if (expected.memberId && member.memberId) return member.memberId === expected.memberId ? null : { ok: false, code: "wrong_account", sideEffects: "none" };
  if (expected.handle) return member.handle.toLowerCase() === expected.handle.toLowerCase() ? null : { ok: false, code: "wrong_account", sideEffects: "none" };
  // Rien de connu côté Selio (compte jamais relevé) : on agit sur le compte connecté, que le serveur retient
  // ensuite (`seenMember`) pour les vérifications suivantes.
  return null;
}

/** Bouton du menu du compte de l'en-tête de Vinted (présent seulement quand on est connecté ; relevé sur une vraie page). */
export const USER_MENU_SELECTORS = ['button[data-testid="user-menu-button"]', "button#user-menu-button"] as const;

/**
 * Sur la vraie page de Vinted, le pseudo et le numéro de membre du compte connecté ne sont pas dans l'en-tête : ils
 * sont dans le menu du compte. S'ils ne se lisent pas, ce menu est ouvert le temps de les lire, puis refermé
 * (aucune autre action).
 */
export async function revealMember(env: AutoEnv): Promise<CurrentMemberRead | undefined> {
  const before = parseCurrentMember(minimal(env.doc));
  if (before.state !== "unknown") return before;
  // L'API de Vinted d'abord (comme le site et Bleam) : aucun clic sur la page.
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  if (W && typeof W.fetch === "function") {
    try {
      const r = await W.fetch.call(W, new URL("/api/v2/users/current", env.url()).toString(), { credentials: "include", headers: { accept: "application/json" } });
      const api = parseCurrentUserApi(r.status, r.ok ? await r.text() : "");
      if (api && api.state === "logged_in") return api;
    } catch {
      // réseau refusé : lecture du menu ci-dessous
    }
  }
  const button = USER_MENU_SELECTORS.map((sel) => env.doc.querySelector<HTMLButtonElement>(sel)).find((b) => b && !b.disabled) ?? null;
  if (!button) return undefined;
  button.click();
  await env.wait(400);
  const read = parseCurrentMember(minimal(env.doc));
  // Menu refermé par un second clic : la page reste comme avant.
  button.click();
  await env.wait(150);
  return read.state === "logged_in" ? read : undefined;
}

type CurrentMemberRead = ReturnType<typeof parseCurrentMember>;

/** Connecté à Vinted d'après l'en-tête (menu du compte présent), même sans pseudo lisible. */
export function hasUserMenu(doc: Document): boolean {
  return USER_MENU_SELECTORS.some((sel) => doc.querySelector(sel) !== null);
}

/** Attend qu'un des éléments apparaisse (rendu côté client), au plus `timeoutMs`. */
export async function waitForAny(env: AutoEnv, selectors: readonly string[], timeoutMs: number): Promise<boolean> {
  const until = env.now() + timeoutMs;
  for (;;) {
    for (const s of selectors) {
      try {
        if (env.doc.querySelector(s)) return true;
      } catch {
        // sélecteur refusé par ce moteur : suivant
      }
    }
    if (env.now() >= until) return false;
    await env.wait(300);
  }
}

/**
 * API web de Vinted (docs/VINTED-API.md) : la même adresse que le site appelle, depuis cet onglet, avec la session
 * déjà ouverte (jamais lue ni copiée). Réponse JSON attendue ; tout autre cas (refus, page de vérification,
 * format inconnu) rend null et l'appelant retombe sur la lecture de la page.
 */
export async function vintedJson(env: AutoEnv, path: string): Promise<string | null> {
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  const f = W?.fetch;
  if (typeof f !== "function") return null;
  try {
    const r = await f.call(W, new URL(path, env.url()).toString(), { credentials: "include", headers: { accept: "application/json" } });
    if (!r.ok || !/json/i.test(r.headers?.get?.("content-type") ?? "")) return null;
    return (await r.text()).slice(0, 3_000_000);
  } catch {
    return null;
  }
}

/**
 * Messagerie « main » de Vinted (`https://api.vinted.fr/messaging/main`, celle du site depuis fin 2026) : mêmes en-têtes
 * que le site (jeton CSRF de la page, langue, identifiant anonyme du navigateur, `platform: web`), session déjà ouverte.
 * Ces valeurs ne vont qu'à Vinted, jamais à Selio. Réponse JSON ou null.
 */
export function messagingHeaders(doc: Document): Record<string, string> {
  const csrf = doc.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? "";
  const anon = /(?:^|;\s*)anon_id=([^;]+)/.exec(doc.cookie ?? "")?.[1] ?? "";
  const locale = doc.documentElement?.lang || "";
  const h: Record<string, string> = { accept: "application/json", platform: "web" };
  if (csrf) h["x-csrf-token"] = csrf;
  if (anon) h["x-anon-id"] = decodeURIComponent(anon);
  if (locale) h.locale = locale;
  return h;
}

export async function messagingRequest(env: AutoEnv, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<{ status: number; text: string } | null> {
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  if (!W || typeof W.fetch !== "function") return null;
  try {
    const headers = messagingHeaders(env.doc);
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const r = await W.fetch.call(W, `${vintedApiOrigin(env.url())}/messaging/main${path}`, { method: init.method ?? "GET", credentials: "include", headers, ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}) });
    return { status: r.status, text: r.ok ? (await r.text()).slice(0, 3_000_000) : "" };
  } catch {
    return null;
  }
}

export type InboxRead = { ok: true; listSource: "api" | "dom" | "none"; listed: number; chosen: string[]; diagnostic?: Record<string, string | number>; seenMember?: ExtensionExpectedMember } | AutoFailure;

/** Membre Vinted connecté (identifiant, pseudo), pour que Selio retienne le compte relié ; null s'il n'est pas lisible. */
export function seenMemberOf(env: AutoEnv, shown?: ReturnType<typeof parseCurrentMember>): ExtensionExpectedMember | null {
  const member = shown ?? parseCurrentMember(minimal(env.doc));
  if (member.state !== "logged_in") return null;
  const memberId = member.memberId && /^\d{1,20}$/.test(member.memberId) ? member.memberId : null;
  const handle = member.handle && member.handle.trim() ? member.handle.trim().slice(0, 100) : null;
  return memberId || handle ? { memberId, handle } : null;
}

/** Liste des conversations : celles à ouvrir (non lues, sinon les 3 plus récentes), ou un diagnostic de structure. */
export async function readInbox(env: AutoEnv, max: number, expected?: ExtensionExpectedMember): Promise<InboxRead> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, INBOX_WAIT_SELECTORS, AUTO_WAIT_MS);
  const again = pageSignal(env);
  if (again) return again;
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  const seen = seenMemberOf(env, shown);
  const seenMember = seen ? { seenMember: seen } : {};
  // D'abord l'API (liste complète, « non lu » fiable), sinon la page affichée.
  const main = await messagingRequest(env, "/inbox");
  const json = main && main.status < 300 && main.text ? main.text : await vintedJson(env, "/api/v2/inbox?page=1&per_page=20");
  const fromApi = json ? parseInboxApiPayload(json) : null;
  if (fromApi && fromApi.entries.length > 0) {
    return { ok: true, listSource: "api", listed: fromApi.entries.length, chosen: selectConversationsToOpen(fromApi.entries, max).map((e) => e.ref), ...seenMember };
  }
  const list = parseInboxDocumentLoose(minimal(env.doc), env.url());
  if (!list || list.entries.length === 0) {
    return { ok: true, listSource: "none", listed: 0, chosen: [], diagnostic: inboxPageDiagnostic(env.doc.documentElement?.outerHTML ?? "", 0), ...seenMember };
  }
  return { ok: true, listSource: "dom", listed: list.entries.length, chosen: selectConversationsToOpen(list.entries, max).map((e) => e.ref), ...seenMember };
}

export type ConversationRead =
  | { ok: true; conversation: { ref: string; buyerHandle: string | null; itemExternalRef: string | null; messages: { direction: "inbound" | "outbound"; body: string; at: string | null; offerCents: number | null }[] } }
  | AutoFailure;

/** Conversation affichée (adaptateur v1) ; la page doit bien être celle de la conversation demandée. */
export async function readConversation(env: AutoEnv, ref: string, expected?: ExtensionExpectedMember): Promise<ConversationRead> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, CONVERSATION_WAIT_SELECTORS, AUTO_WAIT_MS);
  const again = pageSignal(env);
  if (again) return again;
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  if (!new RegExp(`/inbox/${ref}(?:[/?#]|$)`).test(env.url())) return { ok: false, code: "selector_missing", sideEffects: "none" };
  // D'abord l'API (messages, offres et article de la conversation), sinon la page affichée.
  if (/^\d{1,20}$/.test(ref)) {
    const main = await messagingRequest(env, `/conversations/${ref}`);
    const mainApi = main && main.status < 300 && main.text ? parseConversationApiPayload(main.text, ref) : null;
    const json = mainApi ? null : await vintedJson(env, `/api/v2/conversations/${ref}`);
    const api = mainApi ?? (json ? parseConversationApiPayload(json, ref) : null);
    if (api && api.messages.length > 0) {
      return { ok: true, conversation: { ref, buyerHandle: api.buyerHandle, itemExternalRef: api.itemExternalRef, messages: api.messages.slice(-AUTO_MAX_MESSAGES) } };
    }
  }
  const parsed = parseConversationPage(minimal(env.doc), env.url());
  if (!parsed.ok || !parsed.data) return { ok: false, code: "selector_missing", sideEffects: "none" };
  return {
    ok: true,
    conversation: { ref, buyerHandle: parsed.data.buyerHandle, itemExternalRef: null, messages: parsed.data.messages.slice(-AUTO_MAX_MESSAGES).map((m) => ({ direction: m.direction, body: m.body, at: m.at, offerCents: null })) },
  };
}

function composerOf(doc: Document): HTMLTextAreaElement | null {
  for (const s of COMPOSER_SELECTORS) {
    const el = doc.querySelector(s);
    if (el && el.tagName === "TEXTAREA" && !(el as HTMLTextAreaElement).disabled) return el as HTMLTextAreaElement;
  }
  return null;
}

function sendButtonOf(doc: Document, composer: HTMLTextAreaElement): HTMLButtonElement | null {
  const inForm = composer.closest("form")?.querySelector(SEND_BUTTON_IN_FORM);
  if (inForm && inForm.tagName === "BUTTON" && !(inForm as HTMLButtonElement).disabled) return inForm as HTMLButtonElement;
  for (const b of Array.from(doc.querySelectorAll("button"))) {
    const name = b.getAttribute("aria-label") ?? b.textContent ?? "";
    if (SEND_BUTTON_NAME.test(name) && !b.disabled) return b;
  }
  return null;
}

/** Valeur d'un champ contrôlé par la page (setter natif, puis événement « input » comme une frappe). */
function fill(composer: HTMLTextAreaElement, text: string): void {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(composer), "value")?.set;
  if (setter) setter.call(composer, text);
  else composer.value = text;
  fire(composer, "input");
}

export type SendResult = { ok: true; code: "ok" } | AutoFailure;

/** Envoie le texte préparé par le serveur dans la conversation affichée, puis vérifie qu'il apparaît. */
/**
 * Réponse par l'API de Vinted : `POST /api/v2/conversations/<id>/replies`, `{ reply: { body } }`, avec le jeton CSRF
 * que la page expose (`meta[name="csrf-token"]`, jamais envoyé à Selio) et la session déjà ouverte.
 * - « sent » : Vinted a accepté (2xx) ;
 * - « refused » : refus net avant envoi (4xx, pas de jeton, pas de réseau) : la page peut prendre le relais ;
 * - « unknown » : erreur du serveur de Vinted (5xx) : le message a peut-être été envoyé, on ne renvoie rien.
 */
export async function sendReplyApi(env: AutoEnv, conversationRef: string, text: string): Promise<"sent" | "refused" | "unknown"> {
  // Messagerie « main » : le numéro donne l'uuid de la conversation, la réponse part sur `…/conversations/<uuid>/replies`.
  if (text.trim()) {
    const conv = await messagingRequest(env, `/conversations/${conversationRef}`);
    const uuid = conv && conv.status < 300 && conv.text ? messagingConversationUuid(conv.text) : null;
    if (uuid) {
      const r = await messagingRequest(env, `/conversations/${uuid}/replies`, { method: "POST", body: { content: text, is_personal_data_sharing_check_skipped: false, photo_temp_uuids: null } });
      if (r === null) return "refused";
      if (r.status < 300) return "sent";
      if (r.status >= 500) return "unknown";
    }
  }
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  const csrf = env.doc.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content ?? "";
  if (!W || typeof W.fetch !== "function" || !csrf || !text.trim()) return "refused";
  try {
    const r = await W.fetch.call(W, new URL(`/api/v2/conversations/${conversationRef}/replies`, env.url()).toString(), {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", accept: "application/json", "x-csrf-token": csrf },
      body: JSON.stringify({ reply: { body: text, photo_temp_uuids: null, is_personal_data_sharing_check_skipped: false } }),
    });
    if (r.ok) return "sent";
    return r.status >= 500 ? "unknown" : "refused";
  } catch {
    return "refused";
  }
}

export async function sendMessage(env: AutoEnv, text: string, confirmMs = AUTO_CONFIRM_MS, expected?: ExtensionExpectedMember): Promise<SendResult> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, COMPOSER_SELECTORS, AUTO_WAIT_MS);
  // Bon compte Vinted avant d'écrire quoi que ce soit.
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  // D'abord l'API de Vinted (même requête que le bouton « Envoyer » du site) ; la page seulement si Vinted refuse net.
  const ref = /\/inbox\/(\d{1,20})(?:[/?#]|$)/.exec(env.url())?.[1];
  if (ref) {
    const api = await sendReplyApi(env, ref, text);
    if (api === "sent") return { ok: true, code: "ok" };
    if (api === "unknown") return { ok: false, code: "timeout", sideEffects: "unknown" };
  }
  const composer = composerOf(env.doc);
  if (!composer) return pageSignal(env) ?? { ok: false, code: "selector_missing", sideEffects: "none" };
  // Aucun clic à l'aveugle : la conversation doit être reconnue avant d'écrire.
  const before = parseConversationPage(minimal(env.doc), env.url());
  if (!before.ok || !before.data) return { ok: false, code: "selector_missing", sideEffects: "none" };
  const copiesBefore = countSentCopies(before.data, text);
  const button = sendButtonOf(env.doc, composer);
  if (!button) return { ok: false, code: "selector_missing", sideEffects: "none" };
  fill(composer, text);
  const again = pageSignal(env);
  if (again) return again;
  button.click();
  const until = env.now() + confirmMs;
  while (env.now() < until) {
    await env.wait(400);
    const signal = pageSignal(env);
    if (signal) return { ...signal, sideEffects: "unknown" };
    const now = parseConversationPage(minimal(env.doc), env.url());
    if (countSentCopies(now.data, text) > copiesBefore) return { ok: true, code: "ok" };
  }
  return { ok: false, code: "timeout", sideEffects: "unknown" };
}

// ---------------------------------------------------------------- changement de prix d'une annonce

/**
 * Champs de la page « Modifier l'annonce » de Vinted (`/items/<id>/edit`). STRUCTURE À VÉRIFIER sur une vraie page :
 * plusieurs sélecteurs, du plus précis au plus large ; un sélecteur refusé par le moteur est ignoré.
 */
export const EDIT_PRICE_INPUT_SELECTORS = [
  'input[data-testid="price-input--input"]',
  'input[name="price"]',
  "input#price",
  'input[data-testid*="price" i]',
  'input[id*="price" i]',
  'input[name*="price" i]',
] as const;
export const EDIT_SAVE_BUTTON_SELECTORS = [
  'button[data-testid="upload-form-save-button"]',
  'button[data-testid*="save" i]',
  'button[data-testid*="submit" i]',
] as const;
/** Libellé d'un bouton d'enregistrement (repli quand aucun sélecteur ne le trouve). */
export const EDIT_SAVE_BUTTON_NAME = /^\s*(enregistrer|sauvegarder|mettre a jour|mettre à jour|valider|save|update)\b/i;

function firstMatch<T extends Element>(doc: Document, selectors: readonly string[], ok: (el: Element) => boolean): T | null {
  for (const s of selectors) {
    try {
      for (const el of Array.from(doc.querySelectorAll(s))) if (ok(el)) return el as T;
    } catch {
      // sélecteur refusé : suivant
    }
  }
  return null;
}

function priceInputOf(doc: Document): HTMLInputElement | null {
  return firstMatch<HTMLInputElement>(doc, EDIT_PRICE_INPUT_SELECTORS, (el) => el.tagName === "INPUT" && !(el as HTMLInputElement).disabled && (el as HTMLInputElement).type !== "hidden");
}

function saveButtonOf(doc: Document, input: HTMLInputElement): HTMLButtonElement | null {
  const usable = (el: Element) => el.tagName === "BUTTON" && !(el as HTMLButtonElement).disabled;
  const form = input.closest("form");
  const scoped = form ? firstMatch<HTMLButtonElement>(form as unknown as Document, EDIT_SAVE_BUTTON_SELECTORS, usable) : null;
  if (scoped) return scoped;
  const global = firstMatch<HTMLButtonElement>(doc, EDIT_SAVE_BUTTON_SELECTORS, usable);
  if (global) return global;
  const submit = form?.querySelector('button[type="submit"]');
  if (submit && usable(submit)) return submit as HTMLButtonElement;
  for (const b of Array.from(doc.querySelectorAll("button"))) if (usable(b) && EDIT_SAVE_BUTTON_NAME.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) return b;
  return null;
}

/** Prix au format du champ (virgule si la page en utilise une, sinon point), sans décimales inutiles. */
export function priceText(cents: number, current: string): string {
  const v = (cents / 100).toFixed(2).replace(/\.00$/, "");
  return current.includes(",") || !current.includes(".") ? v.replace(".", ",") : v;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  input.focus();
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  fire(input, "input");
  fire(input, "change");
  input.blur();
}

export type EditPriceResult = { ok: true; code: "ok" } | AutoFailure;

/**
 * Change le prix de l'annonce affichée (`/items/<id>/edit`) : bon compte Vinted, champ du prix trouvé, nouveau prix
 * tapé, « Enregistrer » cliqué ; réussi quand la page quitte la modification (retour à l'annonce) ou que le champ
 * disparaît. Sans confirmation : effets « inconnus » (jamais refait automatiquement).
 */
export async function editPrice(env: AutoEnv, priceCents: number, confirmMs = AUTO_CONFIRM_MS, expected?: ExtensionExpectedMember): Promise<EditPriceResult> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, EDIT_PRICE_INPUT_SELECTORS, AUTO_WAIT_MS);
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  if (!/\/items\/\d{1,20}\/edit(?:[/?#]|$)/.test(env.url())) return { ok: false, code: "selector_missing", sideEffects: "none" };
  const input = priceInputOf(env.doc);
  if (!input) return pageSignal(env) ?? { ok: false, code: "selector_missing", sideEffects: "none" };
  const button = saveButtonOf(env.doc, input);
  if (!button) return { ok: false, code: "selector_missing", sideEffects: "none" };
  const startUrl = env.url();
  setInputValue(input, priceText(priceCents, input.value));
  await env.wait(400);
  button.click();
  const until = env.now() + confirmMs;
  while (env.now() < until) {
    await env.wait(500);
    const signal = pageSignal(env);
    if (signal) return { ...signal, sideEffects: "unknown" };
    if (env.url() !== startUrl && !/\/edit(?:[/?#]|$)/.test(env.url())) return { ok: true, code: "ok" };
    if (!priceInputOf(env.doc)) return { ok: true, code: "ok" };
  }
  return { ok: false, code: "timeout", sideEffects: "unknown" };
}

// ---------------------------------------------------------------- publication d'une annonce (page « Vendre »)

/**
 * Page « Vendre » de Vinted (`/items/new`). STRUCTURE À VÉRIFIER sur une vraie page (« Vérifier cette page ») :
 * plusieurs sélecteurs, du plus précis au plus large.
 */
// Relevés sur la vraie page « Vendre » de Vinted (1er décembre 2026).
export const SELL_PHOTO_INPUT_SELECTORS = ['input[data-testid="add-photos-input"]', 'input[type="file"][name="photos"]', 'input[type="file"][multiple][accept*="image"]', 'input[type="file"][accept*="image"]'] as const;
export const SELL_TITLE_SELECTORS = ['input[name="title"]', 'input[data-testid="title--input"]', "input#title", 'input[data-testid*="title" i]'] as const;
export const SELL_DESCRIPTION_SELECTORS = ['textarea[name="description"]', 'textarea[data-testid="description--input"]', "textarea#description", 'textarea[data-testid*="description" i]'] as const;
export const SELL_PRICE_SELECTORS = ['input[name="price"]', 'input[data-testid="price-input--input"]', "input#price", 'input[data-testid*="price" i]'] as const;
export const SELL_SUBMIT_SELECTORS = ['button[data-testid="upload-form-save-button"]', 'button[data-testid*="submit" i]', 'button[data-testid*="upload" i][type="submit"]', 'form button[type="submit"]'] as const;
export const SELL_SUBMIT_NAME = /^\s*(ajouter|publier|mettre en ligne|mettre en vente|upload|add)\b/i;
/**
 * Listes de choix de Vinted (champs en lecture seule qui ouvrent une liste) : data-testid exacts relevés sur la vraie
 * page, puis mots-clés de secours. Les champs propres à une catégorie s'appellent `category-<champ>-single-list-input`.
 */
export const SELL_PICKERS: Record<"category" | "brand" | "size" | "condition" | "color" | "department", { exact: string[]; words: string[] }> = {
  category: { exact: ['input[data-testid="catalog-select-dropdown-input"]', "input#category"], words: ["catalog"] },
  brand: { exact: ['input[data-testid="brand-select-dropdown-input"]', "input#brand"], words: ["brand"] },
  size: { exact: ['input[data-testid="size-select-dropdown-input"]', 'input[data-testid="category-size-single-list-input"]', "input#size"], words: ["size"] },
  condition: { exact: ['input[data-testid="category-condition-single-list-input"]', 'input[data-testid="condition-select-dropdown-input"]', "input#condition"], words: ["condition", "status"] },
  color: { exact: ['input[data-testid="color-select-dropdown-input"]', "input#color"], words: ["color"] },
  department: { exact: ['input[data-testid$="_department-single-list-input"]', 'input[id$="_department"]'], words: ["department"] },
};

const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Fichier depuis une data URL (photos téléchargées par le service worker). */
function fileFromDataUrl(dataUrl: string, name: string, W: typeof globalThis = globalThis): File | null {
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(dataUrl);
  if (!m) return null;
  const bin = atob(m[2]!);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new W.File([bytes], name, { type: m[1]! });
}

/** Met les photos dans le champ de fichiers de la page, comme un dépôt de fichiers par la personne. */
function attachPhotos(doc: Document, photos: readonly string[]): number {
  const input = firstMatch<HTMLInputElement>(doc, SELL_PHOTO_INPUT_SELECTORS, (el) => el.tagName === "INPUT" && !(el as HTMLInputElement).disabled);
  if (!input) return 0;
  // Constructeurs de la fenêtre de la page (DataTransfer, File) : ceux du navigateur, ou du document de test.
  const W = (doc.defaultView ?? globalThis) as unknown as typeof globalThis;
  const files = photos.flatMap((p, i) => {
    const f = fileFromDataUrl(p, `photo-${i + 1}.${p.startsWith("data:image/png") ? "png" : p.startsWith("data:image/webp") ? "webp" : "jpg"}`, W);
    return f ? [f] : [];
  });
  if (files.length === 0) return 0;
  const dt = new W.DataTransfer();
  for (const f of input.multiple ? files : files.slice(0, 1)) dt.items.add(f);
  input.files = dt.files;
  fire(input, "input");
  fire(input, "change");
  return dt.files.length;
}

function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  fire(el, "input");
  fire(el, "change");
  el.blur();
}

/** Déclencheur d'une liste de choix : data-testid exact, sinon élément du formulaire dont le data-testid, l'id ou le nom contient le mot. */
function pickerTrigger(doc: Document, picker: { exact: string[]; words: string[] }): HTMLElement | null {
  for (const sel of picker.exact) {
    try {
      const el = doc.querySelector<HTMLElement>(sel);
      if (el) return el;
    } catch {
      // sélecteur refusé : suivant
    }
  }
  // Jamais l'en-tête de Vinted (catégories du menu, barre de recherche) : seulement le formulaire.
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>("main [data-testid], form [data-testid], main input[id], form input[id]"));
  for (const w of picker.words) {
    const hit = candidates.find((el) => {
      const keys = `${el.getAttribute("data-testid") ?? ""} ${el.getAttribute("name") ?? ""} ${el.id}`.toLowerCase();
      return keys.includes(w) && !/photo|price|title|description|search|chevron/.test(keys);
    });
    if (hit) return hit;
  }
  return null;
}

/** Barres de recherche de Vinted à ne jamais remplir (recherche d'articles, liste des fournisseurs de cookies). */
const FOREIGN_SEARCH = /^(search_text|vendor-search-handler)$/;
const OPTION_SELECTORS = '[role="option"], [role="menuitem"], [role="radio"], .web_ui__Cell__cell, [class*="Cell__cell"], [data-testid*="option" i], li[role="option"], li button';

/** Option visible dont le texte correspond à la valeur (égal, puis commence par, puis contient), dans la liste ouverte. */
function findOption(doc: Document, value: string, scope?: Element | null): HTMLElement | null {
  const want = norm(value);
  if (!want) return null;
  const pool = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(OPTION_SELECTORS)).filter((o) => !o.closest("header, nav, #onetrust-consent-sdk"));
  const text = (el: HTMLElement) => norm(el.textContent ?? "");
  const pick = (options: HTMLElement[]) => options.find((o) => text(o) === want) ?? options.find((o) => text(o).startsWith(want)) ?? options.find((o) => want.length >= 3 && text(o).includes(want)) ?? null;
  return (scope ? pick(pool(scope)) : null) ?? pick(pool(doc));
}

/** Première option proposée par la liste ouverte (résultat de recherche le plus pertinent selon Vinted). */
function firstOption(doc: Document, scope?: Element | null): HTMLElement | null {
  const pool = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(OPTION_SELECTORS)).filter((o) => !o.closest("header, nav, #onetrust-consent-sdk") && !o.querySelector("input") && norm(o.textContent ?? "").length > 0);
  return (scope ? pool(scope)[0] : undefined) ?? pool(doc)[0] ?? null;
}

/**
 * Choisit une valeur dans une liste de Vinted : ouvre la liste, tape dans SA recherche s'il y en a une (jamais celle
 * de l'en-tête), clique l'option. `search` : texte à chercher (catégorie : un mot du titre) ; `firstIfNone` : à défaut
 * d'option portant la valeur, la première proposée (catégorie trouvée par la recherche de Vinted).
 */
async function choose(env: AutoEnv, picker: { exact: string[]; words: string[] }, value: string | null, opts: { search?: string; firstIfNone?: boolean } = {}): Promise<boolean> {
  if (!value) return false;
  const trigger = pickerTrigger(env.doc, picker);
  if (!trigger) return false;
  trigger.click();
  await env.wait(600);
  // La liste s'ouvre dans le bloc du champ (élément de liste du formulaire) : on y cherche d'abord.
  const scope = trigger.closest("li") ?? trigger.parentElement?.closest("div[class*='input-dropdown']") ?? trigger.parentElement?.parentElement ?? null;
  const searches = Array.from(env.doc.querySelectorAll<HTMLInputElement>('input[type="search"], input[placeholder*="echerch" i], input[placeholder*="earch" i], input[data-testid*="search" i]')).filter((i) => !i.disabled && !i.readOnly && !FOREIGN_SEARCH.test(i.id) && !i.closest("header, nav, #onetrust-consent-sdk"));
  const search = (scope ? searches.find((i) => scope.contains(i)) : undefined) ?? searches[0];
  if (search) {
    fillText(search, opts.search ?? value);
    await env.wait(900);
  }
  const option = findOption(env.doc, value, scope) ?? (opts.firstIfNone ? firstOption(env.doc, scope) : null);
  if (!option) {
    trigger.click();
    return false;
  }
  option.click();
  await env.wait(500);
  return true;
}

/** Mot de recherche de la catégorie : le premier nom du titre (« Jean », « Pull », « Robe »…). */
export function categorySearchTerm(title: string): string {
  const word = title.split(/[\s,/–-]+/).find((w) => /^[A-Za-zÀ-ÿ]{3,}$/.test(w));
  return word ?? title.slice(0, 20);
}

export type PublishListingInput = { title: string; description: string; priceCents: number; brand: string | null; size: string | null; condition: string | null; category: string | null; colors: string[]; photos: string[] };
export type PublishResult = { ok: true; code: "ok"; publishedRef: string | null } | (AutoFailure & { handOver?: boolean; filled?: string[]; missing?: string[] });

/**
 * Publie une annonce sur la page « Vendre » : bon compte, photos déposées dans le champ de fichiers, titre, description,
 * prix, puis catégorie, marque, taille, état et couleur choisis dans les listes de Vinted, et « Ajouter ». Réussi quand
 * la page devient celle d'une annonce (`/items/<numéro>`). Sinon (champ obligatoire que la page n'a pas pu choisir) :
 * l'onglet est rendu au vendeur pour qu'il termine (`handOver`), rien n'est refait automatiquement.
 */
export async function publishListing(env: AutoEnv, listing: PublishListingInput, confirmMs = 25_000, expected?: ExtensionExpectedMember): Promise<PublishResult> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, [...SELL_TITLE_SELECTORS, ...SELL_PHOTO_INPUT_SELECTORS], AUTO_WAIT_MS);
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  if (!/\/items\/new(?:[/?#]|$)/.test(env.url())) return { ok: false, code: "selector_missing", sideEffects: "none" };
  const filled: string[] = [];
  const missing: string[] = [];
  const photos = attachPhotos(env.doc, listing.photos);
  (photos > 0 ? filled : missing).push("photos");
  if (photos > 0) await env.wait(Math.min(12_000, 1_500 * photos));
  const text = <T extends HTMLInputElement | HTMLTextAreaElement>(selectors: readonly string[], value: string, label: string) => {
    const el = firstMatch<T>(env.doc, selectors, (e) => (e.tagName === "INPUT" || e.tagName === "TEXTAREA") && !(e as T).disabled);
    if (el && value) {
      fillText(el, value);
      filled.push(label);
    } else missing.push(label);
  };
  text(SELL_TITLE_SELECTORS, listing.title, "titre");
  text(SELL_DESCRIPTION_SELECTORS, listing.description || listing.title, "description");
  // Catégorie d'abord (elle fait apparaître « Pour qui ? », taille, état…) : recherchée par un mot du titre dans la liste de
  // Vinted, l'option qui porte la catégorie Selio (Femmes, Hommes…) de préférence, sinon la première proposée.
  ((await choose(env, SELL_PICKERS.category, listing.category ?? categorySearchTerm(listing.title), { search: categorySearchTerm(listing.title), firstIfNone: true })) ? filled : missing).push("catégorie");
  await env.wait(600);
  for (const [key, value, label] of [["department", listing.category, "pour qui"], ["brand", listing.brand, "marque"], ["size", listing.size, "taille"], ["condition", listing.condition, "état"], ["color", listing.colors[0] ?? null, "couleur"]] as const) {
    if (!value || !pickerTrigger(env.doc, SELL_PICKERS[key])) continue;
    ((await choose(env, SELL_PICKERS[key], value)) ? filled : missing).push(label);
  }
  const priceEl = firstMatch<HTMLInputElement>(env.doc, SELL_PRICE_SELECTORS, (e) => e.tagName === "INPUT" && !(e as HTMLInputElement).disabled);
  if (priceEl) {
    fillText(priceEl, priceText(listing.priceCents, priceEl.value));
    filled.push("prix");
  } else missing.push("prix");
  const submit = firstMatch<HTMLButtonElement>(env.doc, SELL_SUBMIT_SELECTORS, (e) => e.tagName === "BUTTON" && !(e as HTMLButtonElement).disabled)
    ?? Array.from(env.doc.querySelectorAll("button")).find((b) => !b.disabled && SELL_SUBMIT_NAME.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) ?? null;
  if (!submit || photos === 0) return { ok: false, code: "selector_missing", sideEffects: photos > 0 ? "unknown" : "none", handOver: true, filled, missing };
  await env.wait(500);
  submit.click();
  const until = env.now() + confirmMs;
  while (env.now() < until) {
    await env.wait(700);
    const signal = pageSignal(env);
    if (signal) return { ...signal, sideEffects: "unknown" };
    const ref = /\/items\/(\d{1,20})(?:[-/?#]|$)/.exec(env.url())?.[1] ?? null;
    if (ref && !/\/items\/new/.test(env.url()) && !/\/edit(?:[/?#]|$)/.test(env.url())) return { ok: true, code: "ok", publishedRef: ref };
  }
  // Toujours sur le formulaire (champ obligatoire manquant, erreur affichée par Vinted) : le vendeur termine.
  return { ok: false, code: "selector_missing", sideEffects: "unknown", handOver: true, filled, missing };
}

// ---------------------------------------------------------------- suppression d'une annonce (republication)

export const DELETE_BUTTON_SELECTORS = ['button[data-testid*="delete" i]', '[data-testid*="item-delete" i] button', 'button[data-testid*="remove" i]'] as const;
export const DELETE_BUTTON_NAME = /^\s*(supprimer|delete|retirer)\b/i;
export const DELETE_CONFIRM_NAME = /^\s*(supprimer|confirmer|oui|delete|confirm|yes)\b/i;

/**
 * Supprime l'annonce affichée (`/items/<numéro>`) : bon compte, bouton « Supprimer », confirmation. Réussi quand la
 * page quitte l'annonce ou que le bouton disparaît. Sans confirmation : effets « inconnus ».
 */
export async function deleteListing(env: AutoEnv, confirmMs = AUTO_CONFIRM_MS, expected?: ExtensionExpectedMember): Promise<SendResult> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, [...DELETE_BUTTON_SELECTORS, "button"], AUTO_WAIT_MS);
  const shown = await revealMember(env);
  const who = memberCheck(env, expected, shown);
  if (who) return who;
  const startUrl = env.url();
  if (!/\/items\/\d{1,20}(?:[-/?#]|$)/.test(startUrl)) return { ok: false, code: "selector_missing", sideEffects: "none" };
  const usable = (el: Element) => el.tagName === "BUTTON" && !(el as HTMLButtonElement).disabled;
  const button = firstMatch<HTMLButtonElement>(env.doc, DELETE_BUTTON_SELECTORS, usable) ?? Array.from(env.doc.querySelectorAll("button")).find((b) => usable(b) && DELETE_BUTTON_NAME.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) ?? null;
  if (!button) return { ok: false, code: "selector_missing", sideEffects: "none" };
  button.click();
  await env.wait(800);
  const confirm = Array.from(env.doc.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [data-testid*="modal" i] button, dialog button')).find((b) => usable(b) && b !== button && DELETE_CONFIRM_NAME.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  if (confirm) confirm.click();
  const until = env.now() + confirmMs;
  while (env.now() < until) {
    await env.wait(500);
    const signal = pageSignal(env);
    if (signal) return { ...signal, sideEffects: "unknown" };
    if (env.url() !== startUrl) return { ok: true, code: "ok" };
    if (!button.isConnected) return { ok: true, code: "ok" };
  }
  return { ok: false, code: "timeout", sideEffects: "unknown" };
}

// ---------------------------------------------------------------- vérification de la page par le vendeur

export type BotPage = "inbox" | "conversation" | "edit" | "sell" | "other";
export interface BotCheck { label: string; ok: boolean }
export interface BotPageCheck { page: BotPage; checks: BotCheck[]; structure: string[] }

/** Type de page Vinted pour le bot (liste des conversations, conversation, modification d'annonce). */
export function botPageOf(url: string): BotPage {
  const path = (() => {
    try {
      return new URL(url).pathname;
    } catch {
      return "";
    }
  })();
  if (/^\/inbox\/?$/.test(path)) return "inbox";
  if (/^\/inbox\/\d{1,20}\/?$/.test(path)) return "conversation";
  if (/^\/items\/\d{1,20}[^/]*\/edit\/?$/.test(path)) return "edit";
  if (/^\/items\/new\/?$/.test(path)) return "sell";
  return "other";
}

const anon = (s: string, max = 40) => s.replace(/\d{4,}/g, "#").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * Squelette anonyme de la page : attributs techniques des boutons, champs et éléments `data-testid` (jamais le
 * texte des messages, ni les valeurs saisies ; longs nombres masqués). Sert à corriger un sélecteur à distance.
 */
export function pageSkeleton(doc: Document, max = 120): string[] {
  const out = new Set<string>();
  const describe = (el: Element) => {
    const parts = [el.tagName.toLowerCase()];
    for (const a of ["data-testid", "name", "id", "type", "role", "aria-label", "placeholder"]) {
      const v = el.getAttribute(a);
      if (v) parts.push(`${a}="${anon(v)}"`);
    }
    if (el.tagName === "BUTTON") {
      const t = anon(el.textContent ?? "", 30);
      if (t) parts.push(`texte="${t}"`);
      if ((el as HTMLButtonElement).disabled) parts.push("désactivé");
    }
    if (el.closest("form")) parts.push("(formulaire)");
    return parts.join(" ");
  };
  for (const el of Array.from(doc.querySelectorAll("button, input, textarea, select, form, [data-testid], [role='textbox']"))) {
    if (el.tagName === "INPUT" && (el as HTMLInputElement).type === "hidden") continue;
    out.add(describe(el));
    if (out.size >= max) break;
  }
  return [...out];
}

/**
 * Vérification lancée par le vendeur sur la page Vinted ouverte (bouton « Vérifier » du popup) : chaque élément
 * dont le bot a besoin est-il trouvé ? Rien n'est cliqué, saisi ni envoyé.
 */
export function botPageCheck(env: AutoEnv): BotPageCheck {
  const doc = env.doc;
  const page = botPageOf(env.url());
  const checks: BotCheck[] = [];
  const block = pageSignal(env);
  checks.push({ label: "Aucun blocage ni captcha détecté", ok: !block || block.code === "not_logged_in" });
  const member = parseCurrentMember(minimal(doc));
  checks.push({ label: "Compte Vinted connecté reconnu", ok: member.state === "logged_in" || (member.state !== "logged_out" && hasUserMenu(doc)) });
  if (page === "inbox") {
    const list = parseInboxDocumentLoose(minimal(doc), env.url());
    checks.push({ label: `Liste des conversations lue (${list?.entries.length ?? 0} trouvée(s))`, ok: Boolean(list && list.entries.length > 0) });
  }
  if (page === "conversation") {
    const parsed = parseConversationPage(minimal(doc), env.url());
    checks.push({ label: `Conversation lue (${parsed.ok && parsed.data ? parsed.data.messages.length : 0} message(s))`, ok: Boolean(parsed.ok && parsed.data && parsed.data.messages.length > 0) });
    const composer = composerOf(doc);
    checks.push({ label: "Zone de réponse trouvée", ok: composer !== null });
    checks.push({ label: "Bouton « Envoyer » trouvé", ok: composer !== null && sendButtonOf(doc, composer) !== null });
  }
  if (page === "edit") {
    const input = priceInputOf(doc);
    checks.push({ label: "Champ du prix trouvé", ok: input !== null });
    checks.push({ label: "Bouton « Enregistrer » trouvé", ok: input !== null && saveButtonOf(doc, input) !== null });
  }
  if (page === "sell") {
    checks.push({ label: "Champ des photos trouvé", ok: firstMatch(doc, SELL_PHOTO_INPUT_SELECTORS, (e) => e.tagName === "INPUT") !== null });
    checks.push({ label: "Titre trouvé", ok: firstMatch(doc, SELL_TITLE_SELECTORS, (e) => e.tagName === "INPUT") !== null });
    checks.push({ label: "Description trouvée", ok: firstMatch(doc, SELL_DESCRIPTION_SELECTORS, (e) => e.tagName === "TEXTAREA") !== null });
    checks.push({ label: "Prix trouvé", ok: firstMatch(doc, SELL_PRICE_SELECTORS, (e) => e.tagName === "INPUT") !== null });
    for (const [key, label] of [["category", "Liste « Catégorie » trouvée"], ["brand", "Liste « Marque » trouvée"], ["condition", "Liste « État » trouvée (après la catégorie)"]] as const) checks.push({ label, ok: pickerTrigger(doc, SELL_PICKERS[key]) !== null });
    checks.push({ label: "Bouton « Ajouter » trouvé", ok: firstMatch(doc, SELL_SUBMIT_SELECTORS, (e) => e.tagName === "BUTTON") !== null || Array.from(doc.querySelectorAll("button")).some((b) => SELL_SUBMIT_NAME.test(b.getAttribute("aria-label") ?? b.textContent ?? "")) });
  }
  return { page, checks, structure: pageSkeleton(doc) };
}
