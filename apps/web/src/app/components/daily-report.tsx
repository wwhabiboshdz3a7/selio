import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import type { ActivityEntry } from "@selio/contracts";
import { useClient } from "../../lib/data/provider";
import { dailyReport } from "../../lib/daily-report";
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
