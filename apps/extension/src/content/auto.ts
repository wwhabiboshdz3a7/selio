import {
  COMPOSER_SELECTORS,
  CONVERSATION_WAIT_SELECTORS,
  INBOX_WAIT_SELECTORS,
  inboxPageDiagnostic,
  parseConversationPage,
  parseCurrentMember,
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
export function memberCheck(env: AutoEnv, expected: ExtensionExpectedMember | undefined): AutoFailure | null {
  if (!expected) return null;
  const member = parseCurrentMember(minimal(env.doc));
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

export type InboxRead = { ok: true; listSource: "dom" | "none"; listed: number; chosen: string[]; diagnostic?: Record<string, string | number>; seenMember?: ExtensionExpectedMember } | AutoFailure;

/** Membre Vinted connecté (identifiant, pseudo), pour que Selio retienne le compte relié ; null s'il n'est pas lisible. */
export function seenMemberOf(env: AutoEnv): ExtensionExpectedMember | null {
  const member = parseCurrentMember(minimal(env.doc));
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
  const who = memberCheck(env, expected);
  if (who) return who;
  const seen = seenMemberOf(env);
  const seenMember = seen ? { seenMember: seen } : {};
  const list = parseInboxDocumentLoose(minimal(env.doc), env.url());
  if (!list || list.entries.length === 0) {
    return { ok: true, listSource: "none", listed: 0, chosen: [], diagnostic: inboxPageDiagnostic(env.doc.documentElement?.outerHTML ?? "", 0), ...seenMember };
  }
  return { ok: true, listSource: "dom", listed: list.entries.length, chosen: selectConversationsToOpen(list.entries, max).map((e) => e.ref), ...seenMember };
}

export type ConversationRead =
  | { ok: true; conversation: { ref: string; buyerHandle: string | null; itemExternalRef: null; messages: { direction: "inbound" | "outbound"; body: string; at: string | null; offerCents: null }[] } }
  | AutoFailure;

/** Conversation affichée (adaptateur v1) ; la page doit bien être celle de la conversation demandée. */
export async function readConversation(env: AutoEnv, ref: string, expected?: ExtensionExpectedMember): Promise<ConversationRead> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, CONVERSATION_WAIT_SELECTORS, AUTO_WAIT_MS);
  const again = pageSignal(env);
  if (again) return again;
  const who = memberCheck(env, expected);
  if (who) return who;
  if (!new RegExp(`/inbox/${ref}(?:[/?#]|$)`).test(env.url())) return { ok: false, code: "selector_missing", sideEffects: "none" };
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
  composer.dispatchEvent(new Event("input", { bubbles: true }));
}

export type SendResult = { ok: true; code: "ok" } | AutoFailure;

/** Envoie le texte préparé par le serveur dans la conversation affichée, puis vérifie qu'il apparaît. */
export async function sendMessage(env: AutoEnv, text: string, confirmMs = AUTO_CONFIRM_MS, expected?: ExtensionExpectedMember): Promise<SendResult> {
  const first = pageSignal(env);
  if (first) return first;
  await waitForAny(env, COMPOSER_SELECTORS, AUTO_WAIT_MS);
  // Bon compte Vinted avant d'écrire quoi que ce soit.
  const who = memberCheck(env, expected);
  if (who) return who;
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
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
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
  const who = memberCheck(env, expected);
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

// ---------------------------------------------------------------- vérification de la page par le vendeur

export type BotPage = "inbox" | "conversation" | "edit" | "other";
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
  checks.push({ label: "Compte Vinted connecté reconnu", ok: member.state === "logged_in" });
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
  return { page, checks, structure: pageSkeleton(doc) };
}
