import type { CloudRunCode } from "@selio/contracts";
import { eurAmountCents } from "@selio/connectors/vinted-adapter";
import { vintedHeaders } from "./vinted-headers";

/**
 * Annonces du vendeur par l'API du site Vinted (mêmes adresses que le site, session déjà ouverte dans l'onglet) :
 * - `GET /api/v2/item_upload/items/<id>` : l'annonce telle que la page « Modifier » la charge (catégorie, taille, prix…) ;
 * - `POST /api/v2/items/<id>/delete` : suppression ;
 * - `GET /api/v2/wardrobe/<membre>/items` : dressing, pour prouver qu'une publication a bien eu lieu.
 * Un contrôle de sécurité ou un « trop de requêtes » arrête l'action (`blocked`), il n'est jamais contourné.
 */
export interface PageEnv { doc: Document; url: () => string; wait: (ms: number) => Promise<void> }
export interface VintedReply { status: number; text: string; blocked: Extract<CloudRunCode, "captcha" | "rate_limited"> | null }

export async function vintedCall(env: PageEnv, path: string, init: { method?: "GET" | "POST"; body?: unknown } = {}): Promise<VintedReply | null> {
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  if (!W || typeof W.fetch !== "function") return null;
  try {
    const url = new URL(path, env.url()).toString();
    const headers = vintedHeaders(env.doc, url, init.body === undefined ? {} : { "content-type": "application/json" });
    const r = await W.fetch.call(W, url, { method: init.method ?? "GET", credentials: "include", headers, ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
    const text = (await r.text().catch(() => "")).slice(0, 3_000_000);
    const blocked = r.status === 429 ? "rate_limited" : r.status === 403 && /captcha-delivery|datadome/i.test(text) ? "captcha" : null;
    return { status: r.status, text, blocked };
  } catch {
    return null;
  }
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const idOf = (v: unknown): string | null => ((typeof v === "number" && v > 0) || typeof v === "string") && /^[1-9]\d{0,19}$/.test(String(v)) ? String(v) : null;
const parse = (text: string): unknown => { try { return JSON.parse(text); } catch { return null; } };

/** Identifiants Vinted d'une annonce : ceux que le formulaire attend, sans rien deviner. */
export interface ListingFacts {
  id: string;
  title: string;
  priceCents: number | null;
  catalogId: string | null;
  brandId: string | null;
  sizeId: string | null;
  conditionId: string | null;
  colorIds: string[];
  packageSizeId: string | null;
}

export function parseListingFacts(text: string): ListingFacts | null {
  const root = obj(parse(text));
  const it = obj(root.item ?? root);
  const id = idOf(it.id);
  if (!id) return null;
  // Taille et état : champs directs, ou « attributs dynamiques » ([{ code, ids }]) selon la catégorie.
  const attribute = (code: string): string | null => {
    for (const raw of Array.isArray(it.item_attributes) ? it.item_attributes : []) {
      const a = obj(raw);
      if (a.code === code && Array.isArray(a.ids)) return idOf(a.ids[0]);
    }
    return null;
  };
  const colors = (Array.isArray(it.color_ids) ? it.color_ids : [it.color1_id, it.color2_id]).map(idOf).filter((c): c is string => c !== null);
  const price = obj(it.price);
  return {
    id,
    title: typeof it.title === "string" ? it.title : "",
    priceCents: eurAmountCents(it.price ?? it.price_numeric, price.currency_code ?? it.currency ?? "EUR"),
    catalogId: idOf(it.catalog_id),
    brandId: idOf(it.brand_id) ?? idOf(obj(it.brand_dto).id),
    sizeId: idOf(it.size_id) ?? attribute("size"),
    conditionId: idOf(it.status_id) ?? attribute("condition"),
    colorIds: colors.slice(0, 2),
    packageSizeId: idOf(it.package_size_id),
  };
}

/** `gone` : Vinted répond que l'annonce n'existe plus. `facts` null et `gone` faux : réponse inexploitable. */
export async function readListing(env: PageEnv, id: string): Promise<{ gone: boolean; facts: ListingFacts | null; blocked: VintedReply["blocked"] }> {
  const r = await vintedCall(env, `/api/v2/item_upload/items/${id}`);
  if (!r) return { gone: false, facts: null, blocked: null };
  const facts = r.status < 300 ? parseListingFacts(r.text) : null;
  return { gone: r.status === 404, facts: facts?.id === id ? facts : null, blocked: r.blocked };
}

/** Nom d'une catégorie d'après son numéro (arbre des catégories de Vinted), pour la chercher dans le formulaire. */
export async function categoryTitle(env: PageEnv, id: string): Promise<string | null> {
  const r = await vintedCall(env, "/api/v2/item_upload/catalogs");
  if (!r || r.status >= 300) return null;
  const stack: unknown[] = [obj(parse(r.text)).catalogs];
  while (stack.length > 0) {
    const level = stack.pop();
    if (!Array.isArray(level)) continue;
    for (const raw of level) {
      const c = obj(raw);
      if (idOf(c.id) === id) return typeof c.title === "string" ? c.title : null;
      stack.push(c.catalogs);
    }
  }
  return null;
}

/** Annonces les plus récentes du dressing (numéro, titre) ; null si Vinted ne répond pas. */
export async function newestListings(env: PageEnv, memberId: string): Promise<{ id: string; title: string }[] | null> {
  const r = await vintedCall(env, `/api/v2/wardrobe/${memberId}/items?page=1&per_page=20&order=newest_first`);
  if (!r || r.status >= 300) return null;
  const items = obj(parse(r.text)).items;
  if (!Array.isArray(items)) return null;
  return items.flatMap((raw) => { const i = obj(raw); const id = idOf(i.id); return id ? [{ id, title: typeof i.title === "string" ? i.title : "" }] : []; });
}

/**
 * Suppression par l'API. « refused » : Vinted a refusé ou n'a pas répondu, le bouton de la page prend le relais (supprimer
 * deux fois la même annonce est sans effet).
 */
export async function deleteListingApi(env: PageEnv, id: string): Promise<"deleted" | "refused" | "captcha" | "rate_limited"> {
  const r = await vintedCall(env, `/api/v2/items/${id}/delete`, { method: "POST" });
  if (r?.blocked) return r.blocked;
  if (r && r.status < 300) return "deleted";
  return (await readListing(env, id)).gone ? "deleted" : "refused";
}
