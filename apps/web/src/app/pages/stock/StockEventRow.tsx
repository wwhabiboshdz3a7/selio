import { Link } from "react-router";
import { STOCK_ARTICLE_TYPE_LABELS, STOCK_AUDIENCES, STOCK_EVENT_KIND_LABELS, STOCK_EVENT_STATUS_LABELS, stockRuleLabel, type StockArticleType, type StockAudience, type StockEvent, type StockEventStatus } from "@selio/contracts";
import { StatusBadge, formatCents, formatDateTime, type StatusTone } from "@selio/ui";

export const STOCK_STATUS_TONE: Record<StockEventStatus, StatusTone> = { planned: "accent", waiting: "warning", done: "success", skipped: "muted", failed: "danger", cancelled: "neutral" };

/** Titre de l'article sans le préfixe de la décision (« Republication : Jean Levi's » → « Jean Levi's »). */
export function itemTitleOf(e: Pick<StockEvent, "title">): string {
  return e.title.replace(/^[^:]{3,40} : /, "");
}

/** Catégorie lisible d'une décision : « Jean · Femme », d'après le type et le public enregistrés. */
export function eventCategory(e: Pick<StockEvent, "detail">): string | null {
  const type = typeof e.detail.type === "string" && e.detail.type in STOCK_ARTICLE_TYPE_LABELS ? (e.detail.type as StockArticleType) : null;
  if (!type) return null;
  const audience = typeof e.detail.audience === "string" && (STOCK_AUDIENCES as readonly string[]).includes(e.detail.audience) ? (e.detail.audience as StockAudience) : null;
  return stockRuleLabel(type, audience);
}

/** Variation de prix d'une décision (baisse ou hausse), ou null. */
export function priceChange(e: Pick<StockEvent, "fromCents" | "toCents">): { kind: "drop" | "raise"; text: string } | null {
  if (e.fromCents === null || e.toCents === null || e.fromCents === e.toCents) return null;
  const drop = e.toCents < e.fromCents;
  const rate = Math.round((Math.abs(e.toCents - e.fromCents) / Math.max(1, e.fromCents)) * 100);
  return { kind: drop ? "drop" : "raise", text: `${drop ? "Baisse" : "Hausse"} ${formatCents(e.fromCents)} → ${formatCents(e.toCents)} (${drop ? "−" : "+"}${rate} %)` };
}

/**
 * Une ligne du journal : type d'article, titre de l'article, délai (jours en ligne), baisse ou hausse appliquée,
 * statut et raison. Partagée entre l'écran de gestion de stock et le journal complet.
 */
export function StockEventRow({ e }: { e: StockEvent }) {
  const category = eventCategory(e);
  const change = priceChange(e);
  const days = typeof e.detail.daysOnline === "number" ? e.detail.daysOnline : null;
  const title = e.itemId ? itemTitleOf(e) : e.title;
  return (
    <li className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-start sm:gap-4" data-testid="stock-event">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          {category ? <span className="rounded-full bg-surface-strong px-2.5 py-0.5 text-xs font-bold text-on-strong">{category}</span> : null}
          {e.itemId ? <Link to={`/app/items/${e.itemId}`} className="min-w-0 truncate text-base font-semibold text-text hover:text-accent">{title}</Link> : <span className="text-base font-semibold text-text">{title}</span>}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <StatusBadge tone={STOCK_STATUS_TONE[e.status]}>{STOCK_EVENT_STATUS_LABELS[e.status]}</StatusBadge>
          <span className="text-text-muted">{STOCK_EVENT_KIND_LABELS[e.kind]}</span>
          {days !== null ? <span className="num font-semibold text-text">après {days} j en ligne</span> : null}
          {change ? <span className={`num font-bold ${change.kind === "drop" ? "text-warning" : "text-success"}`}>{change.text}</span> : null}
        </div>
        {e.reason ? <p className="mt-1 text-sm text-text-muted">{e.reason}</p> : null}
      </div>
      <div className="num shrink-0 text-sm text-text-muted sm:text-right">
        <span className="block">{formatDateTime(e.createdAt)}</span>
        {e.scheduledFor && e.status === "planned" ? <span className="block font-semibold text-text">prévue {formatDateTime(e.scheduledFor)}</span> : null}
        {e.executedAt && e.status === "done" && e.itemId ? <span className="block">faite {formatDateTime(e.executedAt)}</span> : null}
      </div>
    </li>
  );
}
