/**
 * Bordereaux (retour d'Ibrahim et Elias, 20 décembre 2026) : sur Vinted, Selio liste les ventes à expédier et
 * les réunit en un seul document imprimé d'un clic (page « Bordereaux à imprimer », comme Bleam).
 *
 * - Automatique (réglage Selio › Après-vente, par défaut) : sur la page des commandes, le panneau s'ouvre seul avec
 *   les bordereaux prêts.
 * - Manuel : rien ne s'ouvre seul ; le vendeur gère ses bordereaux dans Vinted (la liste reste accessible en
 *   ouvrant Selio).
 *
 * Lecture seulement, depuis l'onglet Vinted ouvert (adresses : docs/VINTED-API.md). Selio ne commande jamais un
 * bordereau à la place du vendeur : un bordereau pas encore commandé est signalé, à faire sur Vinted.
 */
export interface LabelOrder {
  transactionId: string;
  title: string;
  labelUrl: string | null;
}

export interface LabelEnv {
  fetch: (url: string) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;
  wait: (ms: number) => Promise<void>;
}

const MAX_PAGES = 5;

/** www.vinted.fr → https://api.vinted.fr (passerelle des commandes, comme la messagerie). */
export function apiHostOf(origin: string): string {
  try {
    const host = new URL(origin).hostname.replace(/^www\./, "");
    return /^vinted\.[a-z.]{2,10}$/.test(host) ? `https://api.${host}` : "https://api.vinted.fr";
  } catch {
    return "https://api.vinted.fr";
  }
}
const PAUSE_MS = 800;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const idOf = (v: unknown): string | null => (typeof v === "number" || typeof v === "string") && /^\d{1,20}$/.test(String(v)) ? String(v) : null;

/** Une page de `my_orders` → ventes (id de transaction, titre). */
export function parseOrders(json: unknown): { orders: { transactionId: string; title: string }[]; totalPages: number | null } {
  const o = obj(json);
  const list = Array.isArray(o.my_orders) ? o.my_orders : Array.isArray(o.orders) ? o.orders : [];
  const orders: { transactionId: string; title: string }[] = [];
  for (const raw of list) {
    const r = obj(raw);
    const tid = idOf(r.transaction_id) ?? idOf(obj(r.transaction).id);
    if (!tid) continue;
    const title = typeof r.title === "string" && r.title.trim() ? r.title.trim().slice(0, 200) : `Commande ${tid}`;
    orders.push({ transactionId: tid, title });
  }
  const p = obj(o.pagination);
  return { orders, totalPages: typeof p.total_pages === "number" ? p.total_pages : null };
}

/** Ventes en cours et lien de leur bordereau (null : bordereau pas encore commandé sur Vinted). Null si Vinted ne répond pas. */
export async function fetchLabels(origin: string, env: LabelEnv): Promise<LabelOrder[] | null> {
  const api = `${origin}/api/v2`;
  const sales: { transactionId: string; title: string }[] = [];
  // Nouvelle adresse de Vinted pour les commandes (comme Bleam), l'ancienne `my_orders` en repli si elle est absente.
  const escrow = (page: number) => `${apiHostOf(origin)}/escrow-orders/api/v2/current-user/escrow-orders?page=${page}&per_page=20&type=sold&status=in_progress`;
  const legacy = (page: number) => `${api}/my_orders?type=sold&status=in_progress&per_page=20&page=${page}`;
  let route: "escrow" | "legacy" = "escrow";
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await env.fetch(route === "escrow" ? escrow(page) : legacy(page));
      if (page === 1 && route === "escrow" && !res.ok) {
        route = "legacy";
        res = await env.fetch(legacy(page));
      }
    } catch {
      if (page === 1 && route === "escrow") {
        route = "legacy";
        try { res = await env.fetch(legacy(page)); } catch { return null; }
      } else return page === 1 ? null : sales.map((s) => ({ ...s, labelUrl: null }));
    }
    if (!res.ok) { if (page === 1) return null; break; }
    const parsed = parseOrders(await res.json().catch(() => null));
    sales.push(...parsed.orders);
    if (parsed.orders.length < 20 || (parsed.totalPages !== null && page >= parsed.totalPages)) break;
    await env.wait(PAUSE_MS);
  }
  const out: LabelOrder[] = [];
  for (const s of sales) {
    let labelUrl: string | null = null;
    try {
      const t = await env.fetch(`${api}/transactions/${s.transactionId}`);
      const shipmentId = t.ok ? idOf(obj(obj(obj(await t.json().catch(() => null)).transaction).shipment).id) : null;
      if (shipmentId) {
        await env.wait(PAUSE_MS);
        const l = await env.fetch(`${api}/shipments/${shipmentId}/label_url`);
        const url = l.ok ? obj(await l.json().catch(() => null)).label_url : null;
        labelUrl = typeof url === "string" && /^https:\/\/[^\s"'<>]+$/.test(url) && url.length <= 2000 ? url : null;
      }
    } catch {
      labelUrl = null;
    }
    out.push({ ...s, labelUrl });
    await env.wait(PAUSE_MS);
  }
  return out;
}

export const pageLabelEnv = (): LabelEnv => ({
  fetch: (url) => {
    // Mêmes en-têtes que le site de Vinted (jeton CSRF de la page, identifiant anonyme) : envoyés à Vinted seulement.
    const headers: Record<string, string> = { accept: "application/json", platform: "web" };
    const csrf = document.querySelector<HTMLMetaElement>('meta[name="csrf-token"]')?.content;
    const anon = /(?:^|;\s*)anon_id=([^;]+)/.exec(document.cookie ?? "")?.[1];
    if (csrf) headers["x-csrf-token"] = csrf;
    if (anon) headers["x-anon-id"] = decodeURIComponent(anon);
    return window.fetch(url, { credentials: "include", headers });
  },
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
});

export const isOrdersPage = (href: string): boolean => /^https:\/\/www\.vinted\.(fr|be|com)\/my_orders/.test(href);
