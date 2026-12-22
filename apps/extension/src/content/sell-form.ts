import { fire } from "./events";
import type { PageEnv } from "./listing-api";

/**
 * Listes de choix du formulaire « Vendre » / « Modifier » de Vinted. Vinted sert DEUX versions du formulaire :
 * - l'ancienne : champs `<input readonly>`, ouverts par un clic, options sous le champ (relevé du 1er décembre 2026) ;
 * - la nouvelle : boutons `<button data-testid="…-input" aria-haspopup>`, qui ne s'ouvrent qu'à l'appui du pointeur, options
 *   dans un menu à part (`[data-radix-menu-content]`), valeur affichée dans `[data-testid="…--value"]`.
 */
export interface Picker { exact: string[]; words: string[] }
const field = (id: string) => [`input[data-testid="${id}"]`, `button[data-testid="${id}"]`];
const endsWith = (id: string) => [`input[data-testid$="${id}"]`, `button[data-testid$="${id}"]`];

export const SELL_PICKERS: Record<"category" | "brand" | "size" | "condition" | "color" | "department", Picker> = {
  category: { exact: [...field("catalog-select-dropdown-input"), "input#category"], words: ["catalog"] },
  brand: { exact: [...field("brand-select-dropdown-input"), "input#brand"], words: ["brand"] },
  size: { exact: [...endsWith("-size-single-grid-input"), ...endsWith("-size-single-grid_chips-input"), ...field("size-select-dropdown-input"), ...field("category-size-single-list-input"), "input#size"], words: ["size"] },
  condition: { exact: [...field("category-condition-single-list-input"), ...field("condition-select-dropdown-input"), "input#condition"], words: ["condition", "status"] },
  color: { exact: [...field("color-select-dropdown-input"), "input#color"], words: ["color"] },
  department: { exact: [...endsWith("_department-single-list-input"), 'input[id$="_department"]'], words: ["department"] },
};

/** Option exacte d'après son numéro Vinted. */
export const OPTION_BY_ID = {
  category: (id: string) => [`[id="catalog-search-${id}-result"]`, `[id="catalog-${id}"]`],
  brand: (id: string) => [`[id="brand-${id}"]`],
  size: (id: string) => [`[data-testid$="-grid-option-${id}"]`],
  condition: (id: string) => [`[data-testid="condition-${id}"]`],
  color: (id: string) => [`[id="color-${id}"]`, `[data-testid="filter-grid-option-${id}"]`],
} as const;

export const norm = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

function query(root: ParentNode, selectors: readonly string[]): HTMLElement | null {
  for (const s of selectors) {
    try {
      const el = root.querySelector<HTMLElement>(s);
      if (el) return el;
    } catch {
      // sélecteur refusé par ce moteur : suivant
    }
  }
  return null;
}

/** Déclencheur d'une liste : data-testid exact, sinon champ du formulaire dont le data-testid, l'id ou le nom contient le mot. */
export function pickerTrigger(doc: Document, picker: Picker): HTMLElement | null {
  const exact = query(doc, picker.exact);
  if (exact) return exact;
  // Jamais l'en-tête de Vinted (catégories du menu, barre de recherche) : seulement le formulaire.
  const candidates = Array.from(doc.querySelectorAll<HTMLElement>("main [data-testid], form [data-testid], main input[id], form input[id]"));
  for (const w of picker.words) {
    const hit = candidates.find((el) => {
      const keys = `${el.getAttribute("data-testid") ?? ""} ${el.getAttribute("name") ?? ""} ${el.id}`.toLowerCase();
      return keys.includes(w) && !/photo|price|title|description|search|chevron|package|--value/.test(keys);
    });
    if (hit) return hit;
  }
  return null;
}

/** Appui complet du pointeur : les boutons du nouveau formulaire s'ouvrent à `pointerdown`, un simple clic ne suffit pas. */
export function press(el: HTMLElement): void {
  const W = (el.ownerDocument.defaultView ?? globalThis) as unknown as typeof globalThis;
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"] as const) {
    const init = { bubbles: true, cancelable: true, composed: true, button: 0, buttons: type.endsWith("down") ? 1 : 0 };
    el.dispatchEvent(type.startsWith("pointer") && typeof W.PointerEvent === "function" ? new W.PointerEvent(type, { ...init, pointerType: "mouse", isPrimary: true }) : new W.MouseEvent(type, init));
  }
  el.click();
}

const isButton = (el: Element) => el.tagName === "BUTTON";
const OPEN_MENU = '[data-radix-menu-content][data-state="open"]';

/** Valeur affichée par une liste : "" si elle est vide, null si on ne sait pas la lire. */
export function pickerValue(trigger: HTMLElement): string | null {
  if (!isButton(trigger)) return "value" in trigger ? String((trigger as HTMLInputElement).value ?? "") : null;
  const shown = trigger.ownerDocument.querySelector(`[data-testid="${trigger.getAttribute("data-testid") ?? ""}--value"]`);
  if (trigger.hasAttribute("data-placeholder") || shown?.hasAttribute("data-placeholder")) return "";
  return shown ? (shown.textContent ?? "").trim() : null;
}

/** Barres de recherche de Vinted à ne jamais remplir (recherche d'articles, liste des fournisseurs de cookies). */
const FOREIGN_SEARCH = /^(search_text|vendor-search-handler)$/;
const OUTSIDE_FORM = "header, nav, #onetrust-consent-sdk";
const OPTION_SELECTORS = '[role="option"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="radio"], [role="checkbox"], .web_ui__Cell__cell, [class*="Cell__cell"], [data-testid*="option" i], [data-testid$="-grid-chips"] button, li[role="option"], li button';

const optionsIn = (root: ParentNode) => Array.from(root.querySelectorAll<HTMLElement>(OPTION_SELECTORS)).filter((o) => o.tagName !== "INPUT" && !o.closest(OUTSIDE_FORM) && norm(o.textContent ?? "").length > 0);

/** Option dont le texte est la valeur ; sinon l'un de ses mots (« M » dans « M / 38 / 10 »), son début, puis une partie. */
function findOption(root: ParentNode, value: string): HTMLElement | null {
  const want = norm(value);
  if (!want) return null;
  const options = optionsIn(root).map((el) => ({ el, text: norm(el.textContent ?? "") }));
  const hit = options.find((o) => o.text === want)
    ?? options.find((o) => o.text.split(/[\s/|·,]+/).includes(want))
    ?? options.find((o) => o.text.startsWith(want))
    ?? (want.length >= 3 ? options.find((o) => o.text.includes(want)) : undefined);
  return hit?.el ?? null;
}

export function fillText(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  el.focus();
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  fire(el, "input");
  fire(el, "change");
  el.blur();
}

async function until<T>(env: PageEnv, read: () => T | null, timeoutMs: number): Promise<T | null> {
  for (let waited = 0; ; waited += 200) {
    const v = read();
    if (v || waited >= timeoutMs) return v;
    await env.wait(200);
  }
}

/** Referme une liste restée ouverte (choix multiples : couleurs) : « Enregistrer » de la liste, sinon un second appui. */
async function closePicker(env: PageEnv, trigger: HTMLElement): Promise<void> {
  const save = env.doc.querySelector<HTMLButtonElement>('[data-testid="input-dropdown-save-button"]');
  if (save && !save.disabled) save.click();
  else if (isButton(trigger) && trigger.getAttribute("aria-expanded") === "true" && env.doc.querySelector(OPEN_MENU)) press(trigger);
  else return;
  await env.wait(300);
}

export interface ChooseOptions {
  /** Texte à taper dans la recherche de la liste (défaut : la valeur). */
  search?: string;
  /** À défaut d'option portant la valeur, la première proposée (catégorie trouvée par la recherche de Vinted). */
  firstIfNone?: boolean;
  /** Sélecteurs de l'option exacte (numéros Vinted) : essayés avant le texte. */
  byId?: readonly string[];
}

/**
 * Choisit une valeur dans une liste de Vinted : ouvre la liste, tape dans SA recherche s'il y en a une (jamais celle de
 * l'en-tête), clique l'option, puis vérifie que le champ n'est plus vide. Faux : rien n'a été choisi.
 */
export async function choose(env: PageEnv, picker: Picker, value: string | null, opts: ChooseOptions = {}): Promise<boolean> {
  if (!value && !opts.byId?.length) return false;
  const trigger = pickerTrigger(env.doc, picker);
  if (!trigger) return false;
  const button = isButton(trigger);
  let scope: HTMLElement | null;
  if (button) {
    if (trigger.getAttribute("aria-expanded") !== "true") press(trigger);
    const content = `[data-testid="${(trigger.getAttribute("data-testid") ?? "").replace(/-input$/, "-content")}"]`;
    // Menu détaché du champ : sans lui, aucun clic ailleurs dans la page.
    scope = await until(env, () => query(env.doc, [OPEN_MENU, content, '[role="dialog"]']), 3_000);
    if (!scope) return false;
  } else {
    trigger.click();
    await env.wait(600);
    // La liste s'ouvre dans le bloc du champ (élément de liste du formulaire) : on y cherche d'abord.
    scope = trigger.closest<HTMLElement>("li") ?? trigger.parentElement?.closest<HTMLElement>("div[class*='input-dropdown']") ?? trigger.parentElement?.parentElement ?? null;
  }
  const roots: ParentNode[] = button ? [scope!] : scope ? [scope, env.doc] : [env.doc];
  const searches = Array.from((button ? scope! : env.doc).querySelectorAll<HTMLInputElement>('#catalog-search-input, #brand-search-input, input[type="search"], input[placeholder*="echerch" i], input[placeholder*="earch" i], input[data-testid*="search" i]')).filter((i) => !i.disabled && !i.readOnly && !FOREIGN_SEARCH.test(i.id) && !i.closest(OUTSIDE_FORM));
  const search = (scope ? searches.find((i) => scope!.contains(i)) : undefined) ?? searches[0];
  const typed = opts.search ?? value;
  if (search && typed) {
    fillText(search, typed);
    await env.wait(900);
  }
  const find = (): HTMLElement | null => {
    // Le menu peut être redessiné après la recherche : on relit celui qui est ouvert.
    const live = button ? [query(env.doc, [OPEN_MENU]) ?? scope!] : roots;
    for (const r of live) { const el = opts.byId ? query(r, opts.byId) : null; if (el) return el; }
    if (value) for (const r of live) { const el = findOption(r, value); if (el) return el; }
    if (opts.firstIfNone) for (const r of live) { const el = optionsIn(r).find((o) => !o.querySelector("input:not([type=radio]):not([type=checkbox])")); if (el) return el; }
    return null;
  };
  const option = await until(env, find, button || search ? 2_500 : 0);
  if (!option) {
    if (button) await closePicker(env, trigger);
    else trigger.click();
    return false;
  }
  const radio = option.querySelector<HTMLInputElement>('input[type="radio"]');
  (radio ?? option).click();
  await env.wait(500);
  // Le champ a pu être redessiné : relu à neuf. Encore vide : un second essai sur l'option elle-même.
  const empty = () => pickerValue(pickerTrigger(env.doc, picker) ?? trigger) === "";
  if (button && empty() && radio && option.isConnected) {
    option.click();
    await env.wait(500);
  }
  await closePicker(env, trigger);
  return !(button && empty());
}

/** Messages d'information que Vinted pose par-dessus le formulaire (authenticité, neuf avec étiquette) : refermés. */
export async function closeInfoModals(env: PageEnv): Promise<void> {
  const b = query(env.doc, ['[data-testid="authenticity-modal--close-button"]', '[data-testid="authenticity-modal--header-close-button"]', '[data-testid="new-without-tags-education-modal--actions"] button']);
  if (!b) return;
  b.click();
  await env.wait(500);
}

/**
 * Format du colis (obligatoire chez Vinted) : celui de l'ancienne annonce, sinon celui que Vinted a déjà coché ou suggère.
 * Jamais choisi au hasard (il fixe le prix de l'envoi) : « missing », le vendeur tranche. « absent » : pas demandé.
 */
export function choosePackage(doc: Document, id: string | null): "ok" | "missing" | "absent" {
  const radios = Array.from(doc.querySelectorAll<HTMLInputElement>('input[data-testid^="package_type_selector_"]'));
  if (radios.length === 0) return "absent";
  const byId = (i: string) => radios.find((r) => r.getAttribute("data-testid") === `package_type_selector_${i}--input` && !r.disabled);
  const badge = /package-size-suggestion-badge-id-(\d+)/.exec(doc.querySelector('[data-testid^="package-size-suggestion-badge-id-"]')?.getAttribute("data-testid") ?? "")?.[1];
  const known = id ? byId(id) : undefined;
  const target = known ?? radios.find((r) => r.checked) ?? (badge ? byId(badge) : undefined);
  if (!target) return "missing";
  if (!target.checked) target.click();
  return "ok";
}

/** Attend la fin de l'envoi des photos (indicateurs de chargement de la grille). */
export async function photosUploaded(env: PageEnv, timeoutMs: number): Promise<boolean> {
  return (await until(env, () => (env.doc.querySelector('[data-testid^="media-select-grid-item-"][data-testid$="-loader"]') ? null : true), timeoutMs)) === true;
}
