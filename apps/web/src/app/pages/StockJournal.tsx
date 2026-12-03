import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { STOCK_EVENT_KINDS, STOCK_EVENT_KIND_LABELS, STOCK_EVENT_STATUSES, STOCK_EVENT_STATUS_LABELS, type StockEventKind, type StockEventStatus } from "@selio/contracts";
import { Card, EmptyState, FilterChip, PageHeader, Pagination, Select } from "@selio/ui";
import { useClient } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { StockEventRow } from "./stock/StockEventRow";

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
        description="Chaque décision : type d'article, titre, délai, baisse ou hausse appliquée, statut et raison ; les réglages modifiés et les passages du moteur."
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
              {d.items.map((e) => <StockEventRow key={e.id} e={e} />)}
            </ul>
            <Pagination className="border-t border-border px-4 py-3" page={d.page} pageCount={d.pageCount} total={d.total} pageSize={d.pageSize} onPageChange={(p) => set("page", String(p))} />
          </Card>
        )}
      </QueryBoundary>
    </>
  );
}
