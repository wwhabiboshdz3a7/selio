import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { ITEM_CATEGORY_LABELS } from "@selio/contracts";
import { StatCard, formatCents, formatNumber, formatPercent } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { useSeesFinances } from "../../components/finance";

/**
 * Analyse de la boutique, en tête du Dressing intelligent (reprise de l'ancien rôle « client lecture seule ») :
 * ventes des 30 derniers jours, rotation, écoulement et la catégorie qui vend le mieux. Montants masqués pour un
 * rôle sans finances. Le détail reste dans Analyses.
 */
export function ShopAnalysis() {
  const client = useClient();
  const finances = useSeesFinances();
  const q = useQuery({ queryKey: ["analytics", { period: "30d" }], queryFn: () => client.getAnalytics({ period: "30d" }) });
  const d = q.data;
  if (!d) return null;
  const best = [...d.byCategory].sort((a, b) => b.orderCount - a.orderCount)[0];
  const trend = d.sales.orderCount > d.previousSales.orderCount ? "up" : d.sales.orderCount < d.previousSales.orderCount ? "down" : "flat";
  const diff = d.sales.orderCount - d.previousSales.orderCount;
  return (
    <section aria-label="Analyse de la boutique">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-bold text-text">Analyse de la boutique <span className="text-base font-normal text-text-muted">· 30 derniers jours</span></h2>
        <Link to="/app/analytics" className="inline-flex items-center gap-1 text-sm font-semibold text-accent hover:underline">Toutes les analyses <ArrowRight className="size-4" aria-hidden /></Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Ventes" value={formatNumber(d.sales.orderCount)} delta={`${diff >= 0 ? "+" : ""}${diff} par rapport aux 30 jours d'avant`} trend={trend} />
        <StatCard tone="light" label={finances ? "Chiffre d'affaires" : "Panier moyen"} value={finances ? formatCents(d.sales.revenueCents) : "Masqué"} hint={finances ? `Marge brute ${formatCents(d.sales.marginCents)}` : "Votre rôle ne voit pas les montants."} />
        <StatCard tone="light" label="Vendu en moyenne en" value={d.stock.averageDaysToSell === null ? "—" : `${d.stock.averageDaysToSell} j`} hint={`Écoulement : ${formatPercent(d.stock.sellThroughRate)} du stock vendu`} />
        <StatCard tone="light" label="Catégorie qui vend le plus" value={best ? (ITEM_CATEGORY_LABELS[best.key as keyof typeof ITEM_CATEGORY_LABELS] ?? best.key) : "—"} hint={best ? `${best.orderCount} vente(s)` : "Aucune vente sur la période."} />
      </div>
    </section>
  );
}
