import { useQuery } from "@tanstack/react-query";
import { BarChart3 } from "lucide-react";
import { NEGOTIATION_MISS_LABELS, NEGOTIATION_MISS_REASONS, type NegotiationOutcomes, type ResponseStatsKind } from "@selio/contracts";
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
      {s.outcomes ? <Outcomes o={s.outcomes} /> : null}
    </section>
  );
}

/** Négociation : ce que sont devenues les conversations, pourquoi ça n'a pas marché, et en combien de temps ça se vend. */
function Outcomes({ o }: { o: NegotiationOutcomes }) {
  if (o.conversations === 0) return <p className="mt-4 text-sm text-text-muted" data-testid="nego-outcomes-empty">Pas encore de négociation sur la période : les résultats et les raisons s'afficheront ici.</p>;
  const missedTotal = NEGOTIATION_MISS_REASONS.reduce((n, r) => n + o.missed[r], 0);
  const delay = o.medianHoursToSale === null ? "—" : o.medianHoursToSale < 24 ? `${formatNumber(Math.round(o.medianHoursToSale))} h` : `${formatNumber(Math.round(o.medianHoursToSale / 24))} j`;
  return (
    <div className="mt-4 border-t border-border pt-4" data-testid="nego-outcomes">
      <h3 className="text-sm font-bold text-text">Ce que sont devenues vos négociations</h3>
      <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Fig label="Conversations négociées" value={formatNumber(o.conversations)} sub={`${formatNumber(o.accepted)} acceptée(s), ${formatNumber(o.countered)} contre-offre(s)`} />
        <Fig label="Vendues ensuite" value={formatNumber(o.sold)} sub={o.conversations > 0 ? `${formatPercent(o.sold / o.conversations)} des conversations` : undefined} tone="text-success" />
        <Fig label="Délai jusqu'à la vente" value={delay} sub="médian, depuis la 1re réponse de Selio" />
        <Fig label="Transmises au vendeur" value={formatNumber(o.handedToSeller)} />
      </dl>
      {missedTotal > 0 ? (
        <div className="mt-3">
          <p className="text-sm font-semibold text-text">Pourquoi ça n'a pas marché ({formatNumber(missedTotal)})</p>
          <ul className="mt-1 flex flex-col gap-1.5">
            {NEGOTIATION_MISS_REASONS.map((r) => (
              <li key={r} className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-3" data-testid={`nego-miss-${r}`}>
                <span className="text-text sm:w-96 sm:shrink-0">{NEGOTIATION_MISS_LABELS[r]}</span>
                <span className="flex flex-1 items-center gap-2">
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted" aria-hidden><span className="block h-full rounded-full bg-accent" style={{ width: `${Math.round((o.missed[r] / missedTotal) * 100)}%` }} /></span>
                  <span className="w-10 text-right font-semibold tabular-nums text-text">{formatNumber(o.missed[r])}</span>
                </span>
              </li>
            ))}
          </ul>
          {o.topHandoffReasons.length > 0 ? <p className="mt-2 text-xs text-text-muted">Raisons données quand l'offre vous est transmise : {o.topHandoffReasons.map((r) => `${r.reason} (${r.count})`).join(" · ")}</p> : null}
          <p className="mt-2 text-xs text-text-muted">{o.missed.no_reply >= o.missed.replied_no_sale ? "Conseil : beaucoup d'acheteurs ne répondent plus. Une relance 24 h après la contre-offre aide souvent." : "Conseil : les acheteurs répondent mais n'achètent pas. Une remise de lot ou un message aux favoris peut les décider."}</p>
        </div>
      ) : null}
    </div>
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
