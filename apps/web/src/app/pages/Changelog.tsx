import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { CHANGELOG, changelogDateLabel, type ChangelogEntry } from "@selio/domain/changelog";
import { PageHeader, cn } from "@selio/ui";

const TAG: Record<ChangelogEntry["tag"], { label: string; className: string }> = {
  nouveau: { label: "Nouveau", className: "bg-accent text-white" },
  amélioré: { label: "Amélioré", className: "bg-accent-soft text-accent" },
  corrigé: { label: "Corrigé", className: "bg-surface-muted text-text" },
};

/** Nouveautés de Selio : chaque fonction livrée, avec son mode d'emploi en quelques étapes. */
export default function Changelog() {
  const byDate = new Map<string, ChangelogEntry[]>();
  for (const e of CHANGELOG) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  return (
    <>
      <PageHeader title="Nouveautés" description="Ce qui vient d'arriver dans Selio, et comment s'en servir en quelques étapes." />
      <div className="flex flex-col gap-8">
        {[...byDate.entries()].map(([date, entries]) => (
          <section key={date} aria-label={changelogDateLabel(date)}>
            <h2 className="mb-3 text-sm font-semibold tracking-wide text-text-muted uppercase">{changelogDateLabel(date)}</h2>
            <ul className="grid gap-3 lg:grid-cols-2">
              {entries.map((e) => (
                <li key={e.id} id={e.id} className="card flex flex-col p-5" data-testid={`changelog-${e.id}`}>
                  <span className={cn("self-start rounded-full px-2.5 py-0.5 text-xs font-bold", TAG[e.tag].className)}>{TAG[e.tag].label}</span>
                  <h3 className="mt-2 text-lg leading-snug font-bold text-text">{e.title}</h3>
                  <p className="mt-1 text-sm text-text">{e.summary}</p>
                  <ol className="mt-3 flex flex-col gap-1.5 text-sm text-text">
                    {e.steps.map((s, i) => (
                      <li key={i} className="flex gap-2"><span className="num inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-text text-[11px] font-bold text-surface">{i + 1}</span><span>{s}</span></li>
                    ))}
                  </ol>
                  {e.link ? <Link to={e.link.href} className="mt-4 inline-flex items-center gap-1 self-start text-sm font-semibold text-accent hover:underline">{e.link.label}<ArrowRight className="size-3.5" aria-hidden /></Link> : null}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
