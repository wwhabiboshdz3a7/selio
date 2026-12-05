import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import type { ResponseStatsKind } from "@selio/contracts";
import { responseVerdict } from "@selio/domain";
import { cn, formatNumber, formatPercent } from "@selio/ui";
import { useClient, useData } from "../../../lib/data/provider";

const TONE = { excellent: "text-success", good: "text-success", average: "text-text", low: "text-warning", too_early: "text-text-muted" } as const;

/**
 * Analyse des réponses (retour d'Ibrahim) : messages envoyés, réponses, taux de conversion, sur 30 jours, avec les
 * repères du métier (8 % excellent, 4 à 5 % en moyenne). Pour savoir si le message est bon.
 */
export function ResponseAnalysis({ kind, className }: { kind: ResponseStatsKind; className?: string }) {
  const client = useClient();
  const { mode } = useData();
  const q = useQuery({ queryKey: ["response-stats"], queryFn: () => client.responseStats() });
  const s = q.data?.find((x) => x.kind === kind);
  if (!s) return null;
  const v = responseVerdict(s);
  const what = kind === "favorites" ? "messages aux favoris" : "réponses aux offres";
  return (
    <section className={cn("card p-5", className)} aria-label="Analyse des réponses" data-testid={`response-analysis-${kind}`}>
      <h2 className="flex items-center gap-2 text-md font-bold text-text"><BarChart3 className="size-4 text-accent" aria-hidden />Analyse des réponses · {s.days} derniers jours</h2>
      <p className="mt-0.5 text-sm text-text-muted">Votre message est-il bon ? Ce qui compte, c'est le taux de conversion : la part des {what} suivis d'un achat.</p>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fig label="Messages envoyés" value={formatNumber(s.sent)} />
        <Fig label="Réponses reçues" value={formatNumber(s.replied)} sub={v.replyRate !== null ? `${formatPercent(v.replyRate)} ont répondu` : undefined} />
        <Fig label="Achats ensuite" value={formatNumber(s.converted)} />
        <Fig label="Taux de conversion" value={v.conversionRate !== null ? formatPercent(v.conversionRate) : "—"} tone={TONE[v.level]} />
      </dl>
      <p className={cn("mt-3 text-sm font-medium", TONE[v.level])}>{v.text}</p>
      <p className="mt-1 text-xs text-text-muted">Repères : autour de 8 %, c'est excellent (presque personne n'y arrive) ; la moyenne est entre 4 et 5 %.{mode === "demo" ? " Démonstration : chiffres fictifs." : ""}</p>
    </section>
  );
}

function Fig({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-md bg-surface-muted px-3 py-2">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className={cn("num text-lg font-semibold text-text", tone)}>{value}</dd>
      {sub ? <dd className="text-xs text-text-muted">{sub}</dd> : null}
    </div>
  );
}
