import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { STOCK_ARTICLE_TYPE_LABELS, STOCK_EVENT_KINDS, STOCK_EVENT_KIND_LABELS, STOCK_EVENT_STATUSES, STOCK_EVENT_STATUS_LABELS, type StockEventKind, type StockEventStatus } from "@selio/contracts";
import { Card, EmptyState, FilterChip, PageHeader, Pagination, Select, StatusBadge, formatCents, formatDateTime, type StatusTone } from "@selio/ui";
import { useClient } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";

const TONE: Record<StockEventStatus, StatusTone> = { planned: "accent", waiting: "warning", done: "success", skipped: "muted", failed: "danger", cancelled: "neutral" };

/** Journal de la gestion de stock intelligente : chaque décision et action, filtrable par sorte et par statut. */
export default function StockJournal() {
  const client = useClient();
  const [params, setParams] = useSearchParams();
  const kind = (params.get("kind") || undefined) as StockEventKind | undefined;
  const status = (params.get("status") || undefined) as StockEventStatus | undefined;
  const page = Math.max(1, Number(params.get("page")) || 1);
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k !== "page") p.delete("page"); setParams(p, { replace: true }); };
  const q = useQuery({ queryKey: ["stock-journal", kind, status, page], queryFn: () => client.stockJournal({ kind, status, page, pageSize: 50 }) });
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/app/gestion-stock" className="inline-flex items-center gap-1 hover:text-text"><RefreshCw className="size-3.5" aria-hidden />Gestion de stock intelligente</Link>}
        title="Journal de la gestion de stock"
        description="Chaque décision (republier, baisser, monter un prix), son statut et sa raison ; les réglages modifiés et les passages du moteur."
      />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Sorte">
          <FilterChip active={!kind} onClick={() => set("kind", "")}>Tout</FilterChip>
          {STOCK_EVENT_KINDS.map((k) => <FilterChip key={k} active={kind === k} onClick={() => set("kind", k)}>{STOCK_EVENT_KIND_LABELS[k]}</FilterChip>)}
        </div>
        <Select aria-label="Statut" value={status ?? ""} onChange={(e) => set("status", e.target.value)} className="ml-auto w-auto">
          <option value="">Tous les statuts</option>
          {STOCK_EVENT_STATUSES.map((s) => <option key={s} value={s}>{STOCK_EVENT_STATUS_LABELS[s]}</option>)}
        </Select>
      </div>
      <QueryBoundary query={q}>
        {(d) => d.items.length === 0 ? (
          <EmptyState title="Rien dans le journal pour ce filtre" description="Les décisions apparaissent après le premier passage (chaque jour, ou à l'enregistrement des réglages)." />
        ) : (
          <Card className="p-0">
            <ul className="divide-y divide-border">
              {d.items.map((e) => (
                <li key={e.id} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                  <span className="num w-36 shrink-0 text-xs text-text-muted">{formatDateTime(e.createdAt)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge tone={TONE[e.status]}>{STOCK_EVENT_STATUS_LABELS[e.status]}</StatusBadge>
                      <span className="text-xs text-text-muted">{STOCK_EVENT_KIND_LABELS[e.kind]}</span>
                      {typeof e.detail.type === "string" && e.detail.type in STOCK_ARTICLE_TYPE_LABELS ? <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-text">{STOCK_ARTICLE_TYPE_LABELS[e.detail.type as keyof typeof STOCK_ARTICLE_TYPE_LABELS]}</span> : null}
                      {e.itemId ? <Link to={`/app/items/${e.itemId}`} className="truncate text-sm font-medium text-text hover:text-accent">{e.title}</Link> : <span className="text-sm font-medium text-text">{e.title}</span>}
                    </div>
                    {e.reason ? <p className="mt-0.5 text-xs text-text-muted">{e.reason}</p> : null}
                  </div>
                  <div className="num shrink-0 text-right text-xs text-text-muted">
                    {e.fromCents !== null && e.toCents !== null && e.fromCents !== e.toCents ? (
                      <span className={`block font-semibold ${e.toCents < e.fromCents ? "text-warning" : "text-success"}`}>
                        {e.toCents < e.fromCents ? "Baisse" : "Hausse"} {formatCents(e.fromCents)} → {formatCents(e.toCents)} ({e.toCents < e.fromCents ? "−" : "+"}{Math.round((Math.abs(e.toCents - e.fromCents) / Math.max(1, e.fromCents)) * 100)} %)
                      </span>
                    ) : null}
                    {e.scheduledFor && e.kind === "republish" ? <span className="block">prévue {formatDateTime(e.scheduledFor)}</span> : null}
                    {e.executedAt && e.status === "done" && e.itemId ? <span className="block">faite {formatDateTime(e.executedAt)}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
            <Pagination className="border-t border-border px-4 py-3" page={d.page} pageCount={d.pageCount} total={d.total} pageSize={d.pageSize} onPageChange={(p) => set("page", String(p))} />
          </Card>
        )}
      </QueryBoundary>
    </>
  );
}
