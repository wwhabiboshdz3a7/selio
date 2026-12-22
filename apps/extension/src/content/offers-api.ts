import { eurAmountCents } from "@selio/connectors/vinted-adapter";
import type { ExtensionSendOffer } from "@selio/contracts";
import { vintedCall, type PageEnv } from "./listing-api";

/**
 * Offres Vinted par l'API du site :
 * - `POST /api/v2/transactions/<id>/offers` : le vendeur envoie une offre ;
 * - `PUT /api/v2/transactions/<id>/offer_requests/<offre>/accept` : il accepte celle de l'acheteur.
 * La conversation est relue juste avant : une offre n'est acceptée que si c'est la dernière de l'acheteur, encore en attente
 * et au montant exact décidé par Selio ; une contre-offre n'est envoyée que si elle est au-dessus de l'offre de l'acheteur.
 */
type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const idOf = (v: unknown): string | null => ((typeof v === "number" || typeof v === "string") && /^[1-9]\d{0,19}$/.test(String(v)) ? String(v) : null);

export interface OfferContext { transactionId: string; request: { id: string; cents: number; pending: boolean } | null }

/** Transaction de la conversation et dernière offre en jeu ; `request` null si la dernière offre n'est pas de l'acheteur. */
export function parseOfferContext(text: string): OfferContext | null {
  let root: Obj;
  try { root = obj(JSON.parse(text)); } catch { return null; }
  const c = obj(root.conversation ?? root);
  const transactionId = idOf(obj(c.transaction).id) ?? idOf(c.transaction_id) ?? idOf(obj(obj(c.data).transaction).id) ?? idOf(obj(c.data).transaction_id);
  if (!transactionId) return null;
  const buyer = idOf(obj(c.opposite_user).id) ?? idOf(obj(obj((Array.isArray(c.opposite_users) ? c.opposite_users : [])[0]).data).id);
  let request: OfferContext["request"] = null;
  let at = -Infinity;
  for (const raw of Array.isArray(c.messages) ? c.messages : []) {
    const m = obj(raw), d = obj(m.data);
    const type = String(m.entity_type ?? d.entity_type ?? m.message_type ?? "");
    if (!/^offer(_request)?_message$/.test(type)) continue;
    const e = obj(m.entity ?? d.entity ?? m.data);
    const when = Date.parse(String(m.created_at_ts ?? d.created_at_ts ?? m.created_at ?? e.created_at ?? ""));
    // Sans date : l'ordre de la liste fait foi.
    const order = Number.isFinite(when) ? when : at;
    if (order < at) continue;
    at = order;
    const id = idOf(e.offer_request_id) ?? idOf(e.id);
    const cents = eurAmountCents(e.price ?? e.offer_price, e.currency ?? e.currency_code);
    const author = idOf(e.user_id) ?? idOf(m.sender_id);
    const status = e.status === undefined || e.status === null ? "" : String(e.status).toLowerCase();
    const closed = e.current === false || e.accepted === true || /accept|declin|reject|cancel|expire|refus/.test(status);
    request = type === "offer_request_message" && id && cents !== null && buyer !== null && author === buyer ? { id, cents, pending: !closed } : null;
  }
  return { transactionId, request };
}

/** « skipped » : pas d'offre possible (rien n'a été fait), le message simple suffit. « unknown » : ne rien refaire. */
export async function makeOffer(env: PageEnv, conversations: readonly string[], offer: ExtensionSendOffer): Promise<"done" | "skipped" | "unknown" | "captcha" | "rate_limited"> {
  let ctx: OfferContext | null = null;
  for (const text of conversations) ctx ??= parseOfferContext(text);
  const asked = ctx?.request;
  if (!ctx || !asked?.pending) return "skipped";
  const base = `/api/v2/transactions/${ctx.transactionId}`;
  const ajax = { "x-requested-with": "XMLHttpRequest" };
  let r;
  if (offer.kind === "accept") {
    if (asked.cents !== offer.cents) return "skipped";
    r = await vintedCall(env, `${base}/offer_requests/${asked.id}/accept`, { method: "PUT", headers: { ...ajax, "content-type": "application/json" } });
  } else {
    if (offer.cents <= asked.cents) return "skipped";
    r = await vintedCall(env, `${base}/offers`, { method: "POST", headers: ajax, body: { offer: { currency: "EUR", price: (offer.cents / 100).toFixed(2).replace(/\.00$/, "") } } });
  }
  if (!r || r.status >= 500) return "unknown";
  if (r.blocked) return r.blocked;
  return r.status < 300 ? "done" : "skipped";
}
