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

export async function vintedCall(env: PageEnv, path: string, init: { method?: "GET" | "POST" | "PUT"; body?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<VintedReply | null> {
  const W = env.doc.defaultView as (Window & typeof globalThis) | null;
  if (!W || typeof W.fetch !== "function") return null;
  try {
    const url = new URL(path, env.url()).toString();
    const headers = vintedHeaders(env.doc, url, { ...(init.body === undefined ? {} : { "content-type": "application/json" }), ...init.headers });
    const r = await W.fetch.call(W, url, { method: init.method ?? "GET", credentials: "include", headers, ...(init.form ? { body: init.form } : init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
    const text = (await r.text().catch(() => "")).slice(0, 3_000_000);
    const blocked = r.status === 429 ? "rate_limited" : r.status === 403 && /captcha-delivery|datadome/i.test(text) ? "captcha" : null;
    return { status: r.status, text, blocked };
  } catch {
    return null;
  }
}

type Raw = Record<string, unknown>;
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
  /** Annonce telle que Vinted la donne : sert à renvoyer sans perte les champs que Selio ne connaît pas. */
  raw: Record<string, unknown>;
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
    raw: it,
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

// ---------------------------------------------------------------- publication et prix par l'API

const uuid = () => crypto.randomUUID();
const orNull = (v: unknown) => v ?? null;

/** Attributs de l'annonce ; taille et état y sont rangés, comme le formulaire actuel de Vinted. */
function attributesOf(f: ListingFacts): { code: string; ids: unknown[] }[] {
  const list = (Array.isArray(f.raw.item_attributes) ? f.raw.item_attributes : []).map(obj).flatMap((a) => (typeof a.code === "string" && Array.isArray(a.ids) && a.ids.length > 0 ? [{ code: a.code, ids: a.ids as unknown[] }] : []));
  for (const [code, id] of [["condition", f.conditionId], ["size", f.sizeId]] as const) if (id && !list.some((a) => a.code === code)) list.push({ code, ids: [Number(id)] });
  return list;
}
const DYNAMIC = { "x-enable-dynamic-attribute-condition": "true", "x-enable-dynamic-attribute-size": "true" };

export interface AssignedPhoto { id: string; orientation: number }
/** Corps envoyé par le formulaire de Vinted (`{ item, … }`), construit depuis une annonce existante. */
function uploadBody(f: ListingFacts, over: { id: string | null; title: string; description: string; priceCents: number; photos: AssignedPhoto[]; session: string }) {
  const r: Raw = f.raw;
  return {
    item: {
      id: over.id ? Number(over.id) : null, currency: "EUR", temp_uuid: over.session, title: over.title, description: over.description,
      brand_id: f.brandId ? Number(f.brandId) : null, brand: orNull(obj(r.brand_dto).title ?? (typeof r.brand === "string" ? r.brand : null)),
      catalog_id: Number(f.catalogId), isbn: orNull(r.isbn), is_unisex: r.is_unisex === true || r.is_unisex === 1, video_game_rating_id: orNull(r.video_game_rating_id),
      price: over.priceCents / 100, package_size_id: Number(f.packageSizeId), shipment_prices: { domestic: orNull(obj(r.shipment_prices).domestic), international: orNull(obj(r.shipment_prices).international) },
      color_ids: f.colorIds.map(Number), assigned_photos: over.photos.map((p) => ({ id: Number(p.id), orientation: p.orientation })),
      measurement_length: orNull(r.measurement_length), measurement_width: orNull(r.measurement_width),
      ...(r.manufacturer != null ? { manufacturer: r.manufacturer } : {}), ...(r.manufacturer_labelling != null ? { manufacturer_labelling: r.manufacturer_labelling } : {}),
      item_attributes: attributesOf(f),
    },
    feedback_id: null, push_up: false, parcel: null, upload_session_id: over.session,
  };
}

/** Tout ce que Vinted exige est connu : sinon, pas d'appel à l'aveugle, le formulaire prend le relais. */
const complete = (f: ListingFacts) => Boolean(f.catalogId && f.packageSizeId && (f.conditionId || attributesOf(f).some((a) => a.code === "condition")));

/** Envoi d'une photo (`POST /api/v2/photos`, comme le formulaire) ; null si Vinted ne la prend pas. */
async function uploadPhoto(env: PageEnv, photo: File, session: string): Promise<{ photo: AssignedPhoto | null; blocked: VintedReply["blocked"] }> {
  const W = env.doc.defaultView as unknown as typeof globalThis;
  const form = new W.FormData();
  form.append("photo[type]", "item");
  form.append("photo[file]", photo);
  form.append("photo[temp_uuid]", session);
  const r = await vintedCall(env, "/api/v2/photos", { method: "POST", form });
  const id = r && r.status < 300 ? idOf(obj(parse(r.text)).id) : null;
  return { photo: id ? { id, orientation: 0 } : null, blocked: r?.blocked ?? null };
}

/** Vinted limite la mise en ligne de ce compte (code 162) : on s'arrête, le formulaire serait refusé aussi. */
const restricted = (text: string) => { const e = obj(parse(text)); return Number(e.code) === 162 || e.message_code === "listing_restricted"; };

export type ApiOutcome = { kind: "done"; id: string | null } | { kind: "form" } | { kind: "unknown" } | { kind: "stop"; code: Extract<CloudRunCode, "captcha" | "rate_limited" | "blocked"> };

/**
 * Publication par l'API : photos, puis `POST /api/v2/item_upload/items`. « form » : rien n'a été publié (donnée manquante ou
 * refus net), le formulaire peut prendre le relais ; « unknown » : Vinted n'a pas répondu clairement, à vérifier.
 */
export async function publishApi(env: PageEnv, source: ListingFacts, listing: { title: string; description: string; priceCents: number }, files: File[]): Promise<ApiOutcome> {
  if (!complete(source) || files.length === 0) return { kind: "form" };
  const session = uuid();
  const photos: AssignedPhoto[] = [];
  for (const f of files) {
    const up = await uploadPhoto(env, f, session);
    if (up.blocked) return { kind: "stop", code: up.blocked };
    if (!up.photo) return { kind: "form" };
    photos.push(up.photo);
    await env.wait(600);
  }
  const r = await vintedCall(env, "/api/v2/item_upload/items", { method: "POST", headers: DYNAMIC, body: uploadBody(source, { id: null, ...listing, photos, session }) });
  if (!r || r.status >= 500) return { kind: "unknown" };
  if (r.blocked) return { kind: "stop", code: r.blocked };
  if (restricted(r.text)) return { kind: "stop", code: "blocked" };
  if (r.status >= 300) return { kind: "form" };
  const answer = obj(parse(r.text));
  const id = idOf(obj(answer.item).id) ?? idOf(answer.id);
  return id ? { kind: "done", id } : { kind: "unknown" };
}

/** Ce qui ne doit pas bouger quand seul le prix change. */
function fingerprint(f: ListingFacts): string {
  const attrs = attributesOf(f).filter((a) => a.code !== "condition" && a.code !== "size").map((a) => `${a.code}:${a.ids.map(String).sort().join(",")}`).sort();
  const photos = Array.isArray(f.raw.photos) ? f.raw.photos.map((p) => idOf(obj(p).id)) : [];
  return JSON.stringify([f.title, orNull(f.raw.description), f.catalogId, f.brandId, f.sizeId, f.conditionId, f.colorIds, f.packageSizeId, orNull(f.raw.isbn), orNull(f.raw.measurement_length), orNull(f.raw.measurement_width), attrs, photos]);
}

/**
 * Prix par l'API : `PUT /api/v2/item_upload/items/<id>` avec l'annonce telle qu'elle est et le nouveau prix, puis relecture.
 * Cet appel réécrit toute l'annonce : si autre chose que le prix a changé, « damaged » (l'appelant le signale et n'utilise
 * plus cette voie dans ce navigateur).
 */
export async function editPriceApi(env: PageEnv, id: string, priceCents: number): Promise<ApiOutcome | { kind: "damaged" }> {
  const before = (await readListing(env, id));
  if (before.blocked) return { kind: "stop", code: before.blocked };
  const f = before.facts;
  if (!f) return { kind: "form" };
  if (f.priceCents === priceCents) return { kind: "done", id };
  const photos = (Array.isArray(f.raw.photos) ? f.raw.photos : []).map(obj).flatMap((p) => { const pid = idOf(p.id); return pid ? [{ id: pid, orientation: Number(p.orientation) || 0 }] : []; });
  if (!complete(f) || photos.length === 0 || typeof f.raw.description !== "string" || !f.title) return { kind: "form" };
  const r = await vintedCall(env, `/api/v2/item_upload/items/${id}`, { method: "PUT", headers: DYNAMIC, body: uploadBody(f, { id, title: f.title, description: f.raw.description, priceCents, photos, session: uuid() }) });
  if (r?.blocked) return { kind: "stop", code: r.blocked };
  if (r && r.status >= 300 && r.status < 500) return { kind: "form" };
  await env.wait(800);
  const after = (await readListing(env, id)).facts;
  if (after && fingerprint(after) !== fingerprint(f)) return { kind: "damaged" };
  if (after?.priceCents === priceCents) return { kind: "done", id };
  // Prix inchangé et rien d'abîmé : le formulaire peut refaire le changement sans risque (même prix, même annonce).
  return after ? { kind: "form" } : { kind: "unknown" };
}
