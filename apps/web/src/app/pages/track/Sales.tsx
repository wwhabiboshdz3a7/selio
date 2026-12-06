import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Flame, LineChart, Sparkles, TrendingUp } from "lucide-react";
import { ITEM_CATEGORY_LABELS, TRACK_SALES_TREND_LABELS, type TrackSalesTrend } from "@selio/contracts";
import { Card, EmptyState, PageHeader, StatStrip, formatCents, formatDate, formatNumber, formatPercent } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { QueryBoundary } from "../../components/common";
import { TrackGate, TrackNotices } from "./shared";
import { TrackInPlainWords } from "./guide";

/**
 * Selio Track · flux des ventes (Agence) : ventes et disparitions récentes agrégées par marque et
 * catégorie. Aucun pseudo, aucune annonce : seulement des volumes et des prix médians.
 */
export default function TrackSales() {
  return <TrackGate agency={{ title: "Flux des ventes" }} requireLive={{ title: "Flux des ventes", does: ["Ce qui se vend, par marque et catégorie : volumes et prix médians.", "Aucun vendeur ni aucune annonce : seulement des agrégats."] }}>{() => <Sales />}</TrackGate>;
}

function Sales() {
  const client = useClient();
  const feed = useQuery({ queryKey: ["track-sales"], queryFn: () => client.trackSalesFeed() });
  return (
    <>
      <PageHeader eyebrow="Selio Track · Agence" title="Flux des ventes" description="Ce qui se vend, par marque et catégorie : volumes et prix médians, sans aucun vendeur ni annonce." />
      <TrackInPlainWords tool="sales" />
      <QueryBoundary query={feed}>
        {(f) => {
          const sold = f.rows.reduce((n, r) => n + r.sold, 0);
          const estimated = sold ? f.rows.reduce((n, r) => n + r.sold * r.estimatedShare, 0) / sold : 0;
          return (
            <div className="flex flex-col gap-6">
              <TrackNotices notices={f.notices} />
              <StatStrip className="grid-cols-1 sm:grid-cols-3" items={[
                { label: `Ventes sur ${f.days} jours`, value: formatNumber(sold) },
                { label: "Niches (marque × catégorie)", value: formatNumber(f.rows.length) },
                { label: "Part estimée (disparitions)", value: formatPercent(estimated), sub: "Prix final estimé au dernier prix affiché" },
              ]} />
              {f.rows.some((r) => r.trend) ? (
                <p className="-mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-text-muted" data-testid="sales-trends-legend">
                  <TrendBadge trend="hot" /> les 3 niches qui se vendent le plus
                  <TrendBadge trend="rising" /> +50 % par rapport aux {f.days} jours d'avant
                  <TrendBadge trend="new" /> aucune vente les {f.days} jours d'avant
                </p>
              ) : null}
              {f.rows.length === 0 ? <EmptyState icon={<LineChart />} title="Aucune vente sur la période" description="Les ventes apparaissent au fil des lectures des filtres suivis." /> : (
                <Card padding="none">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead><tr className="border-b border-border text-left">{["Marque", "Catégorie", "Ventes", "Dont estimées", "Prix médian", "Dernière vente"].map((h, i) => <th key={h} className={`th-label px-4 py-2.5 first:pl-5 ${i >= 2 ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
                      <tbody>
                        {f.rows.map((r) => (
                          <tr key={`${r.brand}|${r.category}`} className="border-b border-border last:border-0">
                            <td className="px-4 py-2.5 pl-5 font-medium text-text"><span className="inline-flex flex-wrap items-center gap-2">{r.brand}{r.trend ? <TrendBadge trend={r.trend} previous={r.previousSold ?? 0} sold={r.sold} /> : null}</span></td>
                            <td className="px-4 py-2.5 text-text-muted">{ITEM_CATEGORY_LABELS[r.category]}</td>
                            <td className="num px-4 py-2.5 text-right font-semibold">{formatNumber(r.sold)}</td>
                            <td className="num px-4 py-2.5 text-right">{formatPercent(r.estimatedShare)}</td>
                            <td className="num px-4 py-2.5 text-right">{r.medianPriceCents !== null ? formatCents(r.medianPriceCents) : "—"}</td>
                            <td className="num px-4 py-2.5 text-right text-text-muted">{r.lastSoldAt ? formatDate(r.lastSoldAt) : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              )}
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}

const TREND_TONE: Record<TrackSalesTrend, string> = {
  hot: "bg-gold-soft text-gold-text",
  rising: "bg-success/10 text-success",
  new: "bg-accent-soft text-accent",
};
const TREND_ICON: Record<TrackSalesTrend, ReactNode> = { hot: <Flame className="size-3" aria-hidden />, rising: <TrendingUp className="size-3" aria-hidden />, new: <Sparkles className="size-3" aria-hidden /> };

/** Badge de tendance d'une niche, avec la comparaison en info-bulle. */
function TrendBadge({ trend, previous, sold }: { trend: TrackSalesTrend; previous?: number; sold?: number }) {
  const title = sold !== undefined ? `${sold} vente(s), contre ${previous ?? 0} la période précédente` : undefined;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${TREND_TONE[trend]}`} title={title} data-testid={sold !== undefined ? `trend-${trend}` : undefined}>{TREND_ICON[trend]}{TRACK_SALES_TREND_LABELS[trend]}</span>;
}

