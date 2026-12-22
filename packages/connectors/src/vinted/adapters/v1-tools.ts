import { sanitizeUntrustedText } from "@selio/domain";
import { all, attr, first, text, type MinimalDocument, type MinimalElement } from "./dom";
import { SUPPORTED_HOSTS } from "./v1";

/**
 * Adaptateur « outils » de l'extension 0.3.0 — CONSTRUIT SUR FIXTURES SYNTHÉTIQUES, NON VÉRIFIÉ EN RÉEL.
 *
 * Lit seulement la page déjà affichée (aucune requête vers Vinted, aucun cookie) :
 * - le membre connecté (numéro et pseudo), d'après le JSON déjà chargé par la page ou le menu du compte ;
 * - les notifications « mis en favori » affichées ;
 * - les liens de bordereaux d'envoi présents sur la page des commandes ;
 * - les champs du formulaire « Vendre » (pour pré-remplir, jamais pour publier) ;
 * - les annonces d'un dressing.
 * Structure non reconnue : un diagnostic de STRUCTURE seulement (compteurs, préfixes de data-testid), jamais de
 * texte de la page.
 */
export const TOOLS_ADAPTER_VERSION = "vinted-tools-v1";

const HANDLE_RE = /^[^\s<>"'`/\\]{1,60}$/;
const MEMBER_HREF = /\/member\/(\d{1,20})(?:-([^/?#\s]{1,120}))?/;

function safe(root: MinimalElement, selector: string): MinimalElement[] {
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

function cleanHandle(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let v = raw;
  try {
    v = decodeURIComponent(raw);
  } catch {
    // pseudo laissé tel quel
  }
  v = sanitizeUntrustedText(v, 80).replace(/^@+/, "").trim();
  return HANDLE_RE.test(v) ? v : null;
}

export interface MemberFromHref {
  memberId: string;
  handle: string | null;
  /** Pseudo présent dans l'adresse (même refusé) : le texte du lien ne le remplace jamais. */
  slug: boolean;
}

export function memberFromHref(href: string | null): MemberFromHref | null {
  const m = MEMBER_HREF.exec(href ?? "");
  return m ? { memberId: m[1]!, handle: cleanHandle(m[2] ?? null), slug: m[2] !== undefined } : null;
}

// ---------------------------------------------------------------- membre connecté

export type CurrentMember =
  | { state: "logged_in"; memberId: string | null; handle: string; source: "json" | "dom" }
  | { state: "logged_out" }
  | { state: "unknown"; diagnostic: Record<string, string | number> };

/**
 * Membre connecté selon l'API de Vinted (`GET /api/v2/users/current`, comme le site et Bleam) : `{ user: { id, login } }`.
 * 401/403 : déconnecté ; réponse illisible : null (l'appelant lit alors la page).
 */
export function parseCurrentUserApi(status: number, json: string): CurrentMember | null {
  if (status === 401) return { state: "logged_out" };
  if (status < 200 || status >= 300) return null;
  try {
    const data = JSON.parse(json) as { user?: { id?: unknown; login?: unknown } };
    const u = data.user ?? (data as { id?: unknown; login?: unknown });
    const handle = typeof u.login === "string" ? cleanHandle(u.login) : null;
    const id = typeof u.id === "number" || (typeof u.id === "string" && /^\d{1,20}$/.test(u.id)) ? String(u.id) : null;
    return handle ? { state: "logged_in", memberId: id, handle, source: "json" } : null;
  } catch {
    return null;
  }
}

/** Scripts JSON déjà présents dans la page (données de rendu) : lus, jamais exécutés. */
export const MEMBER_JSON_SELECTORS = ['script#__NEXT_DATA__', 'script[type="application/json"]'];
/** Menu du compte dans l'en-tête : jamais le lien du vendeur d'une annonce, qui est dans le corps de la page. */
export const MEMBER_MENU_SELECTORS = [
  '[data-testid="header--user-menu"] a[href*="/member/"]',
  '[data-testid="user-menu-button"] a[href*="/member/"]',
  'header [data-testid*="user-menu"] a[href*="/member/"]',
  'header [data-testid*="account"] a[href*="/member/"]',
  'header a[data-testid*="profile"][href*="/member/"]',
];
export const LOGGED_OUT_SELECTORS = ['[data-testid="header--login-button"]', '[data-testid*="login-button"]', 'header a[href*="/member/signup"]', 'header a[href*="/member/login"]', 'header a[href*="signup/select_type"]'];
const JSON_MAX_CHARS = 2_000_000;
const USER_KEYS = /^(current_?user|currentUser|viewer|logged_?in_?user|session_?user)$/i;

function findUserObject(value: unknown, depth: number, budget: { n: number }, parentKey: string): { id: string; login: string } | null {
  if (depth > 10 || budget.n-- <= 0 || value === null || typeof value !== "object") return null;
  if (!Array.isArray(value) && USER_KEYS.test(parentKey)) {
    const o = value as Record<string, unknown>;
    const id = typeof o.id === "number" ? String(o.id) : typeof o.id === "string" ? o.id : null;
    const login = typeof o.login === "string" ? o.login : typeof o.username === "string" ? o.username : null;
    if (id && /^\d{1,20}$/.test(id) && login) return { id, login };
  }
  const entries = Array.isArray(value) ? value.map((v, i) => [String(i), v] as const) : Object.entries(value as Record<string, unknown>);
  for (const [k, v] of entries) {
    const found = findUserObject(v, depth + 1, budget, k);
    if (found) return found;
  }
  return null;
}

const INLINE_SCRIPT_MAX_CHARS = 3_000_000;
const INLINE_USER_KEY = /"(current_?user|currentUser|viewer|logged_?in_?user|session_?user|user)"\s*:\s*\{/g;

/** Utilisateur connecté dans le texte des scripts en ligne (JSON échappé ou non). */
export function memberFromInlineScripts(doc: MinimalDocument): { id: string; login: string } | null {
  for (const s of safe(doc, "script:not([src])")) {
    let raw = s.textContent ?? "";
    if (raw.length < 20 || raw.length > INLINE_SCRIPT_MAX_CHARS) continue;
    if (!/login|current_?user|currentUser/i.test(raw)) continue;
    raw = raw.replace(/\\\\"/g, '"').replace(/\\"/g, '"');
    INLINE_USER_KEY.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = INLINE_USER_KEY.exec(raw)) && guard++ < 200) {
      const key = m[1]!;
      // « user » seul est trop courant (vendeur d'une annonce, acheteur) : seulement avec un indice de session.
      const chunk = raw.slice(m.index, m.index + 1500);
      if (key === "user" && !/"(is_?current|isCurrent|is_?logged_?in|email)"/.test(chunk)) continue;
      const depthEnd = chunk.indexOf("}");
      const head = depthEnd > 0 ? chunk.slice(0, Math.max(depthEnd, 400)) : chunk;
      const id = /"id"\s*:\s*"?(\d{1,20})"?/.exec(head)?.[1];
      const login = /"(?:login|username)"\s*:\s*"([^"\\]{1,120})"/.exec(head)?.[1];
      const handle = login ? cleanHandle(login) : null;
      if (id && handle) return { id, login: handle };
    }
  }
  return null;
}

/** Membre connecté sur la page affichée. */
export function parseCurrentMember(doc: MinimalDocument): CurrentMember {
  for (const sel of MEMBER_JSON_SELECTORS) {
    for (const s of safe(doc, sel)) {
      const raw = s.textContent ?? "";
      if (!raw || raw.length > JSON_MAX_CHARS) continue;
      let data: unknown;
      try {
        data = JSON.parse(raw);
      } catch {
        continue;
      }
      const u = findUserObject(data, 0, { n: 50_000 }, "");
      const handle = u ? cleanHandle(u.login) : null;
      if (u && handle) return { state: "logged_in", memberId: u.id, handle, source: "json" };
    }
  }
  // Données de rendu en ligne (flux des pages Next.js « self.__next_f.push(…) », états sérialisés) : lues comme du
  // texte, jamais exécutées. On cherche l'objet de l'utilisateur connecté (current_user, currentUser, viewer…).
  const inline = memberFromInlineScripts(doc);
  if (inline) return { state: "logged_in", memberId: inline.id, handle: inline.login, source: "json" };
  for (const a of all(doc, MEMBER_MENU_SELECTORS)) {
    const m = memberFromHref(attr(a, "href"));
    const handle = m?.slug ? m.handle : cleanHandle(text(a));
    if (m && handle) return { state: "logged_in", memberId: m.memberId, handle, source: "dom" };
  }
  // En-tête : un seul profil membre lié (avatar / « Mon profil »), jamais le corps de la page (vendeurs d'annonces).
  const headerMembers = new Map<string, { memberId: string; handle: string }>();
  for (const a of all(doc, ['header a[href*="/member/"]', 'nav a[href*="/member/"]', '[role="banner"] a[href*="/member/"]'])) {
    const href = attr(a, "href") ?? "";
    if (/\/member\/(signup|login|general|settings)/.test(href)) continue;
    const m = memberFromHref(href);
    const handle = m?.slug ? m.handle : cleanHandle(text(a));
    if (m && handle) headerMembers.set(m.memberId, { memberId: m.memberId, handle });
  }
  if (headerMembers.size === 1) {
    const only = [...headerMembers.values()][0]!;
    return { state: "logged_in", memberId: only.memberId, handle: only.handle, source: "dom" };
  }
  // Son propre profil (vrai Vinted, 12/2026) : lien « Modifier mon profil » hors en-tête, pseudo du profil et
  // liens « Abonnés / Abonnements » qui portent le numéro du membre.
  const own = ownProfileMember(doc);
  if (own) return { state: "logged_in", memberId: own.memberId, handle: own.handle, source: "dom" };
  if (first(doc, LOGGED_OUT_SELECTORS)) return { state: "logged_out" };
  return { state: "unknown", diagnostic: toolsPageDiagnostic(doc) };
}

/** Menu du compte présent dans l'en-tête : la personne est connectée (pseudo et numéro pas encore lus). */
export function hasLoggedInHeader(doc: MinimalDocument): boolean {
  return first(doc, ['[data-testid="user-menu-button"]', "#user-menu-button"]) !== null;
}

/** Profil affiché = celui de la personne connectée (lien d'édition réservé au propriétaire). */
export function ownProfileMember(doc: MinimalDocument): { memberId: string; handle: string } | null {
  // Hors en-tête : le menu du compte, une fois ouvert, porte aussi ce lien.
  if (safe(doc, 'a[href*="/settings/profile"]').length <= safe(doc, 'header a[href*="/settings/profile"]').length) return null;
  const handle = cleanHandle(text(first(doc, ['[data-testid="profile-username"]'])));
  if (!handle) return null;
  const ids = new Set<string>();
  for (const a of safe(doc, 'a[href*="/member/general/followers/"], a[href*="/member/general/following/"]')) {
    const id = /\/member\/general\/follow(?:ers|ing)\/(\d{1,20})/.exec(attr(a, "href") ?? "")?.[1];
    if (id) ids.add(id);
  }
  return ids.size === 1 ? { memberId: [...ids][0]!, handle } : null;
}

/** Structure seulement : compteurs et préfixes de data-testid (chiffres masqués), jamais de texte de la page. */
export function toolsPageDiagnostic(doc: MinimalDocument): Record<string, string | number> {
  const out: Record<string, string | number> = { adapter: TOOLS_ADAPTER_VERSION };
  out.headers = safe(doc, "header").length;
  out.headerMemberLinks = safe(doc, 'header a[href*="/member/"]').length;
  out.memberLinks = safe(doc, 'a[href*="/member/"]').length;
  out.itemLinks = safe(doc, 'a[href*="/items/"]').length;
  out.jsonScripts = safe(doc, 'script[type="application/json"]').length;
  out.nextData = safe(doc, "script#__NEXT_DATA__").length;
  out.userMenu = hasLoggedInHeader(doc) ? 1 : 0;
  const prefixes = new Map<string, number>();
  for (const el of safe(doc, "header [data-testid]")) {
    const key = (attr(el, "data-testid") ?? "").replace(/\d+/g, "#").replace(/[^a-zA-Z0-9#_-]/g, "").slice(0, 40);
    if (key) prefixes.set(key, (prefixes.get(key) ?? 0) + 1);
  }
  out.headerTestids = [...prefixes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, n]) => `${k}:${n}`).join(" | ");
  return out;
}

// ---------------------------------------------------------------- notifications « favori »

export interface FavoriteNotification {
  buyerHandle: string;
  buyerMemberId: string | null;
  itemExternalRef: string | null;
  itemTitle: string | null;
  at: string | null;
}

export const NOTIFICATION_SELECTORS = ['[data-testid^="notification-item"]', 'li[data-testid*="notification"]', '[data-testid="notifications-list"] li', ".notification-item", ".notifications__item"];

/** Notifications « … a ajouté votre article à ses favoris » affichées (20 au plus, sans doublon). */
export function parseFavoriteNotifications(doc: MinimalDocument): FavoriteNotification[] {
  const out: FavoriteNotification[] = [];
  const seen = new Set<string>();
  for (const n of all(doc, NOTIFICATION_SELECTORS)) {
    const kind = `${attr(n, "data-type") ?? ""} ${attr(n, "data-testid") ?? ""} ${attr(n, "data-notification-type") ?? ""}`;
    const isFavorite = /favou?rite|favori/i.test(kind) || /favori/i.test(text(n));
    if (!isFavorite) continue;
    const memberLink = safe(n, 'a[href*="/member/"]')[0] ?? null;
    const member = memberFromHref(attr(memberLink, "href"));
    const handle = member?.slug ? member.handle : cleanHandle(text(memberLink));
    if (!handle) continue;
    const itemLink = safe(n, 'a[href*="/items/"]')[0] ?? null;
    const ref = /\/items\/(\d{1,20})/.exec(attr(itemLink, "href") ?? "")?.[1] ?? null;
    const key = `${handle.toLowerCase()}:${ref ?? "-"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const title = sanitizeUntrustedText(text(itemLink), 200) || null;
    const at = attr(safe(n, "time")[0] ?? null, "datetime");
    out.push({ buyerHandle: handle, buyerMemberId: member?.memberId ?? null, itemExternalRef: ref, itemTitle: title, at: at && !Number.isNaN(Date.parse(at)) ? at : null });
    if (out.length >= 20) break;
  }
  return out;
}

/**
 * Notifications au format JSON (`/inbox-notifications/v1/notifications`) : `notifications[]` avec `entry_type`
 * 20 (« a ajouté à ses favoris »), `link` (contient `user_id=` ou `/member/<id>`), `subject_id` (l'annonce),
 * `body` (texte qui commence par le pseudo) et `updated_at`. Ce qui ne ressemble pas à un favori est écarté.
 */
export function parseFavoriteNotificationsApi(json: string): FavoriteNotification[] | null {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const list = data && typeof data === "object" && Array.isArray((data as { notifications?: unknown }).notifications) ? ((data as { notifications: unknown[] }).notifications) : null;
  if (!list) return null;
  const out: FavoriteNotification[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const n = raw as Record<string, unknown>;
    const link = typeof n.link === "string" ? n.link : "";
    const body = typeof n.body === "string" ? n.body.replace(/<[^>]*>/g, " ").replace(/\*\*/g, " ") : "";
    const isFavorite = n.entry_type === 20 || n.entry_type === "20" || /favou?rite|favori/i.test(body);
    if (!isFavorite) continue;
    const memberId = /[?&]user_id=(\d{1,20})/.exec(link)?.[1] ?? /\/member\/(\d{1,20})/.exec(link)?.[1] ?? null;
    const handle = cleanHandle(sanitizeUntrustedText(body, 300).trim().split(/\s+/)[0] ?? "");
    if (!handle) continue;
    const ref = typeof n.subject_id === "number" || (typeof n.subject_id === "string" && /^\d{1,20}$/.test(n.subject_id)) ? String(n.subject_id) : null;
    const key = `${handle.toLowerCase()}:${ref ?? "-"}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const at = typeof n.updated_at === "string" && !Number.isNaN(Date.parse(n.updated_at)) ? new Date(n.updated_at).toISOString() : null;
    const title = typeof n.subject_title === "string" ? sanitizeUntrustedText(n.subject_title, 200) || null : null;
    out.push({ buyerHandle: handle, buyerMemberId: memberId, itemExternalRef: ref, itemTitle: title, at });
    if (out.length >= 20) break;
  }
  return out;
}

// ---------------------------------------------------------------- bordereaux d'envoi

export interface ShippingLabelLink {
  url: string;
  /** Numéro de commande ou de transaction lu dans l'adresse, si présent. */
  ref: string | null;
}

const LABEL_HREF = /shipping[_-]?label|\/labels?(?:[/?#]|$)|bordereau|etiquette/i;
const LABEL_TEXT = /bordereau|étiquette d'envoi|imprimer l'étiquette|télécharger l'étiquette/i;

/**
 * Liens vers les bordereaux d'envoi présents sur la page (commandes à expédier). Seulement des adresses https
 * des domaines Vinted pris en charge : un lien vers un autre site n'est jamais ouvert par l'extension.
 */
export function findShippingLabelLinks(doc: MinimalDocument, pageUrl: string): ShippingLabelLink[] {
  const out: ShippingLabelLink[] = [];
  const seen = new Set<string>();
  for (const a of safe(doc, "a[href]")) {
    const href = attr(a, "href") ?? "";
    const testid = attr(a, "data-testid") ?? "";
    if (!(LABEL_HREF.test(href) || /shipping-label|label-download/i.test(testid) || LABEL_TEXT.test(text(a)))) continue;
    let u: URL;
    try {
      u = new URL(href, pageUrl);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" || !SUPPORTED_HOSTS.includes(u.hostname) || u.username || u.password || u.port) continue;
    const url = u.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ url, ref: /\/(?:transactions|orders|my_orders)\/(\d{1,20})/.exec(u.pathname)?.[1] ?? null });
    if (out.length >= 30) break;
  }
  return out;
}

// ---------------------------------------------------------------- formulaire « Vendre »

export const SELL_FORM_SELECTORS = {
  title: ['input[name="title"]', '[data-testid="title--input"]', "input#title"],
  description: ['textarea[name="description"]', '[data-testid="description--input"]', "textarea#description"],
  price: ['input[name="price"]', '[data-testid="price-input--input"]', "input#price"],
} as const;

export function isSellPage(url: string): boolean {
  try {
    const u = new URL(url);
    return SUPPORTED_HOSTS.includes(u.hostname) && /^\/(items\/new|sell)(?:[/?#]|$)/.test(u.pathname);
  } catch {
    return false;
  }
}

/** Champs reconnus du formulaire « Vendre » (aucun n'est obligatoire : on pré-remplit ce qui est trouvé). */
export function findSellForm(doc: MinimalDocument): { found: (keyof typeof SELL_FORM_SELECTORS)[]; missing: (keyof typeof SELL_FORM_SELECTORS)[] } {
  const found: (keyof typeof SELL_FORM_SELECTORS)[] = [];
  const missing: (keyof typeof SELL_FORM_SELECTORS)[] = [];
  for (const key of Object.keys(SELL_FORM_SELECTORS) as (keyof typeof SELL_FORM_SELECTORS)[]) (first(doc, [...SELL_FORM_SELECTORS[key]]) ? found : missing).push(key);
  return { found, missing };
}

// ---------------------------------------------------------------- dressing

/** Liens d'annonce d'un dressing (hors en-tête et pied de page). */
export const WARDROBE_ITEM_LINK_SELECTORS = ['[data-testid^="product-item-id-"] a[href*="/items/"]', 'a[data-testid^="product-item-id-"][href*="/items/"]', '[data-testid*="grid-item"] a[href*="/items/"]', '[data-testid*="item-box"] a[href*="/items/"]', 'main a[href*="/items/"]'];

export function wardrobeMemberId(url: string): string | null {
  try {
    const u = new URL(url);
    if (!SUPPORTED_HOSTS.includes(u.hostname)) return null;
    return /^\/member\/(\d{1,20})(?:[-/?#]|$)/.exec(u.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function wardrobeItemRefs(doc: MinimalDocument): string[] {
  const refs: string[] = [];
  for (const a of all(doc, WARDROBE_ITEM_LINK_SELECTORS)) {
    const ref = /\/items\/(\d{1,20})/.exec(attr(a, "href") ?? "")?.[1];
    if (ref && !refs.includes(ref)) refs.push(ref);
    if (refs.length >= 60) break;
  }
  return refs;
}

/** Numéro du vendeur de l'annonce affichée (lien du profil dans le corps de la page). */
export function itemSellerMemberId(doc: MinimalDocument): string | null {
  return memberFromHref(attr(first(doc, ['[data-testid="profile-username"]', '[data-testid="item-seller-username"]', "main a[href*='/member/']"]), "href"))?.memberId ?? null;
}
