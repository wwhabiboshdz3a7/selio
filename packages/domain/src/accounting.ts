import { SALES_CHANNEL_LABELS, type AccountingBook, type AccountingTotals, type PurchaseEntry, type ReceiptEntry, type SalesChannel } from "@selio/contracts";
import { toCsv } from "./csv";

/**
 * Livre des recettes et registre des achats d'une année (voir @selio/contracts › accounting). Fonction pure :
 * le serveur et la démonstration l'appellent avec les mêmes données.
 */
export interface AccountingOrder {
  id: string;
  itemId: string;
  customerId: string;
  connectionId: string | null;
  provider: string;
  externalRef: string | null;
  status: string;
  salePriceCents: number;
  platformFeeCents: number;
  statusHistory: { status: string; at: string }[];
  simulated: boolean;
  createdAt: string;
  updatedAt: string;
}
export interface AccountingItem {
  id: string;
  title: string;
  connectionId: string | null;
  purchasePriceCents: number;
  purchaseFeesCents: number;
  purchasedAt: string | null;
  createdAt: string;
  tags: string[];
}
export interface AccountingInput {
  year: number;
  /** Fuseau de l'organisation : les dates et les mois sont ceux du vendeur. */
  timeZone: string;
  orders: AccountingOrder[];
  items: AccountingItem[];
  customers: { id: string; displayName: string; handle: string | null }[];
  connections: { id: string; label: string; usage: string; provider: string }[];
  /** Démonstration : les ventes simulées sont gardées (tout y est simulé). */
  includeSimulated?: boolean;
}

const ENCASHED = "completed";
const PAID_NOT_ENCASHED = new Set(["paid", "shipped", "delivered"]);

/** Date AAAA-MM-JJ dans le fuseau du vendeur. */
export function localDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

function statusAt(o: AccountingOrder, status: string): string | null {
  const h = o.statusHistory.find((s) => s.status === status);
  return h ? h.at : o.status === status ? o.updatedAt : null;
}

function paymentLabel(provider: string): string {
  if (provider === "vinted" || provider === "vinted_pro" || provider === "demo") return "Porte-monnaie Vinted";
  return SALES_CHANNEL_LABELS[provider as SalesChannel] ?? provider;
}

export function buildAccountingBook(input: AccountingInput): AccountingBook {
  const { year, timeZone } = input;
  const items = new Map(input.items.map((i) => [i.id, i]));
  const customers = new Map(input.customers.map((c) => [c.id, c]));
  const connections = new Map(input.connections.map((c) => [c.id, c]));
  const inYear = (date: string) => date.startsWith(`${year}-`);
  const receipts: ReceiptEntry[] = [];
  const excluded = { personal: 0, simulated: 0 };
  const pending = { count: 0, amountCents: 0 };

  for (const o of input.orders) {
    const item = items.get(o.itemId);
    const connectionId = o.connectionId ?? item?.connectionId ?? null;
    const connection = connectionId ? connections.get(connectionId) : undefined;
    const encashedAt = statusAt(o, ENCASHED) ?? (o.status === "refunded" ? statusAt(o, "delivered") : null);
    const relevant = (encashedAt && inYear(localDate(encashedAt, timeZone))) || (PAID_NOT_ENCASHED.has(o.status) && inYear(localDate(o.createdAt, timeZone)));
    if (!relevant && o.status !== "refunded") continue;
    if (connection?.usage === "personal") { if (relevant) excluded.personal++; continue; }
    if (o.simulated && !input.includeSimulated) { if (relevant) excluded.simulated++; continue; }

    const customer = customers.get(o.customerId);
    const base = {
      reference: o.externalRef ?? o.id.slice(0, 8),
      client: customer ? (customer.handle ? `${customer.displayName} (@${customer.handle})` : customer.displayName) : "Client inconnu",
      payment: paymentLabel(o.provider),
      account: connection?.label ?? "—",
      orderId: o.id,
    };
    const title = item?.title ?? "Article supprimé";
    if (PAID_NOT_ENCASHED.has(o.status)) {
      pending.count++;
      pending.amountCents += o.salePriceCents;
      continue;
    }
    if (encashedAt && inYear(localDate(encashedAt, timeZone))) {
      receipts.push({ ...base, date: localDate(encashedAt, timeZone), nature: `Vente : ${title}`, amountCents: o.salePriceCents, feesCents: o.platformFeeCents });
    }
    const refundedAt = o.status === "refunded" ? statusAt(o, "refunded") : null;
    // Remboursement d'une vente déjà encaissée : ligne négative à la date du remboursement.
    if (refundedAt && encashedAt && inYear(localDate(refundedAt, timeZone))) {
      receipts.push({ ...base, date: localDate(refundedAt, timeZone), nature: `Remboursement : ${title}`, amountCents: -o.salePriceCents, feesCents: 0 });
    }
  }
  receipts.sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));

  const purchases: PurchaseEntry[] = [];
  let purchasesWithoutDate = 0;
  for (const i of input.items) {
    const amountCents = i.purchasePriceCents + i.purchaseFeesCents;
    if (amountCents <= 0) continue;
    const connection = i.connectionId ? connections.get(i.connectionId) : undefined;
    if (connection?.usage === "personal") continue;
    const date = localDate(i.purchasedAt ?? i.createdAt, timeZone);
    if (!inYear(date)) continue;
    if (!i.purchasedAt) purchasesWithoutDate++;
    purchases.push({ date, dateEstimated: !i.purchasedAt, article: i.title, origin: i.tags.includes("radar") ? "Vinted (Selio Bot)" : "Non renseignée", amountCents, itemId: i.id });
  }
  purchases.sort((a, b) => a.date.localeCompare(b.date) || a.article.localeCompare(b.article));

  const months: AccountingTotals[] = Array.from({ length: 12 }, (_, k) => ({ period: k + 1, receiptsCents: 0, purchasesCents: 0 }));
  for (const r of receipts) months[Number(r.date.slice(5, 7)) - 1]!.receiptsCents += r.amountCents;
  for (const p of purchases) months[Number(p.date.slice(5, 7)) - 1]!.purchasesCents += p.amountCents;
  const quarters: AccountingTotals[] = [1, 2, 3, 4].map((q) => ({
    period: q,
    receiptsCents: months.slice((q - 1) * 3, q * 3).reduce((n, m) => n + m.receiptsCents, 0),
    purchasesCents: months.slice((q - 1) * 3, q * 3).reduce((n, m) => n + m.purchasesCents, 0),
  }));
  return {
    year, receipts, purchases, months, quarters,
    totalReceiptsCents: receipts.reduce((n, r) => n + r.amountCents, 0),
    totalPurchasesCents: purchases.reduce((n, p) => n + p.amountCents, 0),
    pending, excluded, purchasesWithoutDate,
  };
}

const euros = (c: number) => (c / 100).toFixed(2).replace(".", ",");
const frDate = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** Livre des recettes en CSV (point-virgule, montants à la française ; formules neutralisées par `toCsv`). */
export function receiptsCsv(book: AccountingBook): string {
  const rows: (string | number)[][] = [["Date d'encaissement", "Référence", "Client", "Nature", "Montant (€)", "Frais plateforme (€)", "Mode de règlement", "Compte"]];
  for (const r of book.receipts) rows.push([frDate(r.date), r.reference, r.client, r.nature, euros(r.amountCents), euros(r.feesCents), r.payment, r.account]);
  rows.push([], ["Total encaissé", "", "", "", euros(book.totalReceiptsCents)]);
  return toCsv(rows);
}

/** Registre des achats en CSV. */
export function purchasesCsv(book: AccountingBook): string {
  const rows: (string | number)[][] = [["Date d'achat", "Article", "Origine", "Montant (€)", "Date à vérifier"]];
  for (const p of book.purchases) rows.push([frDate(p.date), p.article, p.origin, euros(p.amountCents), p.dateEstimated ? "oui" : ""]);
  rows.push([], ["Total des achats", "", "", euros(book.totalPurchasesCents)]);
  return toCsv(rows);
}
