/**
 * Dressing complet et sauvegarde automatique (retour d'Ibrahim et Elias, 20 décembre 2026).
 *
 * La page du dressing Vinted n'affiche qu'une vingtaine d'annonces à la fois. Pour que Selio connaisse TOUTES les
 * annonces (avec leurs photos), l'extension lit la liste du dressing comme le fait le site Vinted lui-même : des
 * pages de 96 annonces, demandées depuis l'onglet Vinted ouvert, avec la session déjà ouverte par la personne (aucun
 * cookie lu ni envoyé à Selio, aucun mot de passe). Une pause sépare chaque page.
 *
 * Sauvegarde automatique : au plus une fois toutes les 10 minutes et par compte, tant qu'un onglet Vinted est
 * ouvert. Selio crée les annonces qu'il ne connaît pas encore et complète les photos manquantes ; il ne réécrit
 * jamais ce que le vendeur a corrigé (la sauvegarde manuelle « Enregistrer » sert à ça).
 */
import { send } from "./dom-helpers";
import { vintedHeaders } from "./vinted-headers";

export interface WardrobeListing {
  externalRef: string;
  url: string;
  title: string;
  priceCents: number | null;
  photoUrls: string[];
}

export interface WardrobePage {
  items: WardrobeListing[];
  totalPages: number | null;
  totalEntries: number | null;
}

export const SYNC_EVERY_MS = 10 * 60_000;
const PER_PAGE = 96;
const MAX_PAGES = 30;
const PAUSE_MS = 1200;

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** Prix Vinted : « 12.0 », 12, { amount: "12.0" } ou { amount: 12 } → centimes. */
export function priceToCents(v: unknown): number | null {
  const raw = v && typeof v === "object" ? (v as { amount?: unknown }).amount : v;
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number.parseFloat(raw.replace(",", ".")) : Number.NaN;
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

function photoUrl(p: unknown): string | null {
  if (!p || typeof p !== "object") return null;
  const o = p as Record<string, unknown>;
  const u = str(o.full_size_url) ?? str(o.url);
  return u && /^https:\/\/[^\s"'<>]+$/.test(u) && u.length <= 500 ? u : null;
}

/** Réponse JSON d'une page du dressing → annonces lisibles (les autres sont ignorées, jamais d'erreur). */
export function parseWardrobePage(json: unknown, origin: string): WardrobePage {
  const o = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  const list = Array.isArray(o.items) ? o.items : [];
  const items: WardrobeListing[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const it = raw as Record<string, unknown>;
    const id = typeof it.id === "number" || typeof it.id === "string" ? String(it.id) : "";
    if (!/^\d{1,20}$/.test(id)) continue;
    // Annonces vendues, masquées ou brouillons : pas dans le stock en vente.
    if (it.is_closed === true || it.is_draft === true || it.is_hidden === true || it.is_sold === true) continue;
    const title = (str(it.title) ?? "").slice(0, 200);
    if (!title) continue;
    const link = str(it.url);
    const url = link && /^https:\/\/www\.vinted\.(fr|be|com)\/items\//.test(link) ? link.split(/[?#]/)[0]! : `${origin}/items/${id}`;
    const photos = (Array.isArray(it.photos) ? it.photos : [it.photo]).map(photoUrl).filter((u): u is string => u !== null).slice(0, 12);
    items.push({ externalRef: id, url, title, priceCents: priceToCents(it.price ?? it.price_numeric), photoUrls: photos });
  }
  const pag = (o.pagination && typeof o.pagination === "object" ? o.pagination : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { items, totalPages: num(pag.total_pages), totalEntries: num(pag.total_entries) };
}

export interface FetchEnv {
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  wait: (ms: number) => Promise<void>;
  onProgress?: (loaded: number, total: number | null) => void;
}

/** Toutes les annonces en vente du dressing ; null si Vinted ne répond pas comme prévu (on garde alors la page). */
export async function fetchWardrobe(memberId: string, origin: string, env: FetchEnv): Promise<{ items: WardrobeListing[]; total: number | null } | null> {
  const all = new Map<string, WardrobeListing>();
  let total: number | null = null;
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await env.fetch(`${origin}/api/v2/wardrobe/${encodeURIComponent(memberId)}/items?page=${page}&per_page=${PER_PAGE}&order=relevance`);
    } catch {
      return page === 1 ? null : { items: [...all.values()], total };
    }
    if (!res.ok) return page === 1 ? null : { items: [...all.values()], total };
    const parsed = parseWardrobePage(await res.json().catch(() => null), origin);
    if (page === 1 && parsed.items.length === 0 && parsed.totalEntries === null) return null;
    total = parsed.totalEntries ?? total;
    for (const it of parsed.items) all.set(it.externalRef, it);
    env.onProgress?.(all.size, total);
    const last = parsed.totalPages !== null ? page >= parsed.totalPages : parsed.items.length < PER_PAGE;
    if (last || parsed.items.length === 0) break;
    await env.wait(PAUSE_MS);
  }
  return { items: [...all.values()], total };
}

const pageEnv = (onProgress?: FetchEnv["onProgress"]): FetchEnv => ({
  fetch: (url) => window.fetch(url, { credentials: "include", headers: vintedHeaders(document, url) }),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  onProgress,
});

const stampKey = (memberId: string) => `selio.wardrobeSync.${memberId}`;

async function lastSync(memberId: string): Promise<number> {
  try {
    const r = await chrome.storage.local.get(stampKey(memberId));
    const v = r[stampKey(memberId)];
    return typeof v === "number" ? v : 0;
  } catch {
    return 0;
  }
}

async function markSync(memberId: string, at: number): Promise<void> {
  try {
    await chrome.storage.local.set({ [stampKey(memberId)]: at });
  } catch {
    /* stockage indisponible : la prochaine page relancera la synchronisation */
  }
}

export interface SyncResult {
  loaded: number;
  total: number | null;
  created: number;
  photosAdded: number;
  enabled: boolean;
  items: WardrobeListing[];
}

/**
 * Lit le dressing complet et l'envoie à Selio par lots de 60. `force` : sauvegarde demandée par la personne (ignore
 * le délai de 10 minutes). Null : pas encore l'heure, ou Vinted n'a pas répondu (rien n'est envoyé).
 */
export async function syncWardrobe(opts: { memberId: string; connectionId: string | null; force?: boolean; onProgress?: FetchEnv["onProgress"]; now?: () => number }): Promise<SyncResult | null> {
  const now = opts.now ?? Date.now;
  if (!opts.force && now() - (await lastSync(opts.memberId)) < SYNC_EVERY_MS) return null;
  // Marqué avant la lecture : deux onglets Vinted ouverts ne lisent pas le dressing en même temps.
  await markSync(opts.memberId, now());
  const got = await fetchWardrobe(opts.memberId, location.origin, pageEnv(opts.onProgress));
  if (!got) return null;
  let created = 0;
  let photosAdded = 0;
  let enabled = true;
  for (let i = 0; i < got.items.length; i += 60) {
    const r = await send({ type: "autoSaveListings", connectionId: opts.connectionId, listings: got.items.slice(i, i + 60) });
    if (!r.ok) break;
    const d = (r.data ?? {}) as { enabled?: boolean; created?: number; photosAdded?: number };
    if (d.enabled === false) { enabled = false; break; }
    created += d.created ?? 0;
    photosAdded += d.photosAdded ?? 0;
  }
  return { loaded: got.items.length, total: got.total, created, photosAdded, enabled, items: got.items };
}
