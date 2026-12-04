import { useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router";
import { ArrowRight, Link2, PlayCircle, Search } from "lucide-react";
import { HELP_FILIALES, HELP_OVERVIEW_ID, helpEntries, helpFilialeOf, normalizeHelpText, searchHelp, type HelpEntry } from "@selio/domain/help";
import { Card, Input, PageHeader, Tag } from "@selio/ui";
import { frenchSpacing } from "../../components/help";

/** Réponse en paragraphes (séparés par une ligne vide), avec la typographie française. */
function Answer({ text }: { text: string }) {
  return <div className="flex flex-col gap-2 text-sm text-text-muted">{text.split(/\n{2,}/).map((p, i) => <p key={i}>{frenchSpacing(p)}</p>)}</div>;
}

/** Une question, avec son ancre partageable (/app/aide-ecrite#id). */
function Question({ entry }: { entry: HelpEntry }) {
  return (
    <article id={entry.id} aria-labelledby={`${entry.id}-q`} className="scroll-mt-24 border-t border-border pt-4 first:border-t-0 first:pt-0">
      <h3 id={`${entry.id}-q`} className="flex items-start gap-2 text-base font-semibold text-text">
        <span className="min-w-0 flex-1">{frenchSpacing(entry.question)}</span>
        {entry.status === "planned" ? <Tag>En développement</Tag> : null}
        <a href={`#${entry.id}`} className="tap-target shrink-0 text-text-muted hover:text-accent" aria-label={`Lien vers « ${entry.question} »`}><Link2 className="size-4" aria-hidden /></a>
      </h3>
      <div className="mt-1.5"><Answer text={entry.answer} /></div>
      {entry.link ? <Link to={entry.link.href} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">{entry.link.label} <ArrowRight className="size-3.5" aria-hidden /></Link> : null}
    </article>
  );
}

/**
 * Aide écrite : toutes les questions et réponses de l'aide, à lire d'une traite, rangées par filiale
 * (Manager, Studio, Track, Bot, Cloud, Compte, Extension, Bêta et paiement), avec une recherche et une
 * ancre par question. La page Aide (poser une question, FAQ dépliable) reste telle quelle.
 */
export default function HelpWritten() {
  const location = useLocation();
  const [query, setQuery] = useState("");
  const entries = helpEntries();
  const overview = entries.find((e) => e.id === HELP_OVERVIEW_ID)!;
  const shown = useMemo(() => {
    const q = query.trim();
    if (q.length < 2) return null;
    const ids = new Set(searchHelp(q, { limit: 60, minScore: 1 }).map((m) => m.entry.id));
    // Repli : texte contenu dans la question ou la réponse (sans accents ni majuscules).
    const n = normalizeHelpText(q);
    for (const e of entries) if (normalizeHelpText(`${e.question} ${e.answer}`).includes(n)) ids.add(e.id);
    return ids;
  }, [query, entries]);

  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [location.hash]);

  const visible = (e: HelpEntry) => shown === null || shown.has(e.id);
  const groups = HELP_FILIALES.map((f) => ({ filiale: f, items: entries.filter((e) => e.id !== HELP_OVERVIEW_ID && helpFilialeOf(e) === f.id && visible(e)) }));
  const total = groups.reduce((s, g) => s + g.items.length, 0) + (visible(overview) ? 1 : 0);

  return (
    <>
      <PageHeader
        title="Aide écrite"
        description={`Toutes les réponses, à lire tranquillement, rangées par filiale (${entries.length} questions). Pour poser une question, utilisez la page Aide.`}
        actions={<Link to="/app/help" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">Poser une question <ArrowRight className="size-3.5" aria-hidden /></Link>}
      />
      <div className="mb-6 max-w-xl">
        <label className="relative block">
          <span className="sr-only">Chercher dans l'aide écrite</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-text-muted" aria-hidden />
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Chercher : favoris, Cloud, marge, extension…" className="pl-9" aria-label="Chercher dans l'aide écrite" />
        </label>
        {shown !== null ? <p className="mt-2 text-sm text-text-muted" aria-live="polite" data-testid="help-written-count">{total === 0 ? "Aucune réponse ne correspond. Essayez d'autres mots." : `${total} réponse${total > 1 ? "s" : ""}`}</p> : null}
      </div>

      <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Filiales" className="lg:sticky lg:top-6 lg:self-start">
          <ul className="flex flex-wrap gap-2 lg:flex-col lg:gap-1">
            <li><a href={`#${HELP_OVERVIEW_ID}`} className="text-sm text-text hover:text-accent">Comment comprendre tout ça ?</a></li>
            {groups.map(({ filiale, items }) => <li key={filiale.id}><a href={`#filiale-${filiale.id}`} className="text-sm text-text hover:text-accent">{filiale.title} <span className="num text-text-muted">({items.length})</span></a></li>)}
          </ul>
        </nav>
        <div className="flex min-w-0 flex-col gap-6">
          {visible(overview) ? (
            <Card>
              <Question entry={overview} />
              <figure className="mt-4" data-testid="help-video-overview">
                <video controls playsInline preload="metadata" poster="/tutos/tuto-tout-connecter.jpg" className="w-full rounded-lg border border-border bg-surface-muted">
                  <source src="/tutos/tuto-tout-connecter.mp4" type="video/mp4" />
                </video>
                <figcaption className="mt-1 flex items-center gap-1.5 text-xs text-text-muted"><PlayCircle className="size-3.5" aria-hidden />Tout connecter en 30 secondes, tourné dans la démonstration de Selio (données fictives).</figcaption>
              </figure>
            </Card>
          ) : null}
          {groups.map(({ filiale, items }) => (items.length === 0 ? null : (
            <section key={filiale.id} id={`filiale-${filiale.id}`} aria-labelledby={`filiale-${filiale.id}-t`} className="scroll-mt-24">
              <h2 id={`filiale-${filiale.id}-t`} className="text-lg font-semibold text-text">{filiale.title}</h2>
              <p className="mb-3 text-sm text-text-muted">{filiale.summary}</p>
              <Card className="flex flex-col gap-4">
                {items.map((e) => <Question key={e.id} entry={e} />)}
              </Card>
            </section>
          )))}
        </div>
      </div>
    </>
  );
}
