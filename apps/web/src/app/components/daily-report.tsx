import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "@selio/ui";
import type { ActivityEntry } from "@selio/contracts";
import { useClient } from "../../lib/data/provider";
import { dailyReport, formatAverage, weekKey, weeklyRecap } from "../../lib/daily-report";
import { Star3D } from "./star-tour";

/** Début de la journée locale (navigateur), en ISO. */
function startOfToday(now = new Date()): string {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
}

/**
 * « Votre rapport du jour » : ce que Selio a fait aujourd'hui (réponses, offres, prix, annonces, ventes), compté
 * dans le journal d'activité. Rafraîchi chaque minute ; le détail est dans le journal.
 */
export function DailyReportCard() {
  const client = useClient();
  const q = useQuery({
    queryKey: ["activity", "today"],
    refetchInterval: 60_000,
    queryFn: async () => {
      const from = startOfToday();
      const all: ActivityEntry[] = [];
      let cursor: string | undefined;
      // 500 actions au plus (5 pages) : au-delà, le journal donne le détail.
      for (let i = 0; i < 5; i++) {
        const page = await client.listActivity({ from, limit: 100, ...(cursor ? { cursor } : {}) });
        all.push(...page.entries);
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      return dailyReport(all);
    },
  });
  const r = q.data;
  return (
    <section aria-label="Rapport du jour" data-testid="daily-report" className="card mb-6 flex flex-col gap-3 p-5 md:flex-row md:items-center md:gap-5">
      <Star3D size={44} className="shrink-0" />
      <div className="min-w-0 flex-1">
        <h2 className="text-md font-semibold text-text">Votre rapport du jour</h2>
        <p className="mt-0.5 text-sm text-text-muted">{q.isLoading ? "Je fais le point sur votre journée…" : q.isError ? "Rapport indisponible pour le moment." : r?.sentence}</p>
        {r && r.lines.length ? (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {r.lines.map((l) => <li key={l.key} className="rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent"><span className="num">{l.count}</span> {l.label}</li>)}
          </ul>
        ) : null}
      </div>
      <Link to="/app/journal" className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-accent hover:underline">Tout le détail<ArrowRight className="size-3.5" aria-hidden /></Link>
    </section>
  );
}

const SEEN_KEY = "selio.weeklyRecap.seen";

/**
 * « Votre semaine » : les 7 derniers jours comparés à votre moyenne (3 semaines d'avant), chiffres en gras et
 * tendance. Marqué « Nouveau » à la première ouverture de la semaine (mémorisé dans ce navigateur).
 */
export function WeeklyRecapCard() {
  const client = useClient();
  const q = useQuery({
    queryKey: ["activity", "weekly"],
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const now = new Date();
      const from = new Date(now.getTime() - 28 * 86_400_000).toISOString();
      const all: ActivityEntry[] = [];
      let cursor: string | undefined;
      // 2 000 actions au plus (20 pages) sur 4 semaines.
      for (let i = 0; i < 20; i++) {
        const page = await client.listActivity({ from, limit: 100, ...(cursor ? { cursor } : {}) });
        all.push(...page.entries);
        if (!page.nextCursor) break;
        cursor = page.nextCursor;
      }
      return weeklyRecap(all, now);
    },
  });
  const r = q.data;
  const [fresh] = useState(() => {
    try { return localStorage.getItem(SEEN_KEY) !== weekKey(new Date()); } catch { return false; }
  });
  useEffect(() => {
    if (!r) return;
    try { localStorage.setItem(SEEN_KEY, r.weekKey); } catch { /* stockage indisponible : sans importance */ }
  }, [r]);
  return (
    <section aria-label="Récap de la semaine" data-testid="weekly-recap" className="card mb-6 p-5">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-md font-bold text-text">Votre semaine</h2>
        {fresh ? <span className="rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">Nouveau</span> : null}
        <span className="text-xs text-text-muted">7 derniers jours, comparés à votre moyenne</span>
      </div>
      <p className="mt-1 text-sm text-text-muted">{q.isLoading ? "Je compte votre semaine…" : q.isError ? "Récap indisponible pour le moment." : r?.sentence}</p>
      {r && (r.lines.length || r.acceptRate !== null) ? (
        <ul className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {r.lines.map((l) => (
            <li key={l.key} className="rounded-lg bg-surface-muted/70 px-3 py-2.5">
              <p className="num text-2xl font-bold text-text">{l.count}</p>
              <p className="text-xs font-medium text-text">{l.label}</p>
              {l.average !== null ? (
                <p className={cn("num mt-0.5 inline-flex items-center gap-0.5 text-[11px] font-semibold", l.trend === "up" ? "text-success" : l.trend === "down" ? "text-danger" : "text-text-muted")}>
                  {l.trend === "up" ? <TrendingUp className="size-3" aria-hidden /> : l.trend === "down" ? <TrendingDown className="size-3" aria-hidden /> : null}
                  moyenne {formatAverage(l.average)}
                </p>
              ) : <p className="mt-0.5 text-[11px] text-text-muted">première semaine</p>}
            </li>
          ))}
          {r.acceptRate !== null ? (
            <li className="rounded-lg bg-accent-soft px-3 py-2.5">
              <p className="num text-2xl font-bold text-accent">{Math.round(r.acceptRate * 100)} %</p>
              <p className="text-xs font-medium text-text">d'offres acceptées</p>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  );
}
