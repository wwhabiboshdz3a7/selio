import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useQueries } from "@tanstack/react-query";
import type { CloudActionKind } from "@selio/contracts";
import { Card, buttonClass, cn, formatNumber } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { cloudLiveStatus, cloudWeek, type CloudLiveInput, type CloudLiveTone } from "./live";

const DOT: Record<CloudLiveTone, string> = { ok: "bg-success", rest: "bg-gold", todo: "bg-gold", paused: "bg-danger", off: "bg-text-muted" };

/** « Est-ce qu'il travaille, là ? » : une phrase, un voyant, et la jauge des actions du jour. Mise à jour chaque minute. */
export function CloudLiveCard({ input, actionsToday, actionsPerDay }: { input: Omit<CloudLiveInput, "now">; actionsToday: number; actionsPerDay: number }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(t);
  }, []);
  const s = cloudLiveStatus({ ...input, now });
  // Cloud fermé (serveur ou offre) : les encadrés dédiés l'expliquent déjà, sans le répéter ici.
  if (s.tone === "off") return null;
  const share = actionsPerDay > 0 ? Math.min(1, actionsToday / actionsPerDay) : 0;
  return (
    <Card className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-center" data-testid="cloud-live">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="relative mt-1.5 inline-flex size-3 shrink-0" aria-hidden>
          {s.tone === "ok" ? <span className="absolute inset-0 animate-ping rounded-full bg-success opacity-60 motion-reduce:animate-none" /> : null}
          <span className={cn("relative inline-flex size-3 rounded-full", DOT[s.tone])} />
        </span>
        <div className="min-w-0">
          <p className="text-md font-semibold text-text" data-testid="cloud-live-title">Selio Cloud : {s.title.charAt(0).toLowerCase() + s.title.slice(1)}</p>
          <p className="mt-0.5 text-sm text-text-muted">{s.detail}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-col gap-2 sm:w-56">
        {s.link ? <Link to={s.link.to} className={buttonClass({ variant: "primary", size: "sm" })}>{s.link.label}</Link> : null}
        {actionsPerDay > 0 && (s.tone === "ok" || s.tone === "rest") ? (
          <div>
            <div className="flex justify-between text-xs text-text-muted"><span>Actions aujourd'hui</span><span className="num">{formatNumber(actionsToday)} / {formatNumber(actionsPerDay)}</span></div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-label="Actions du jour sur le plafond de l'offre" aria-valuemin={0} aria-valuemax={actionsPerDay} aria-valuenow={actionsToday}>
              <div className={cn("h-full rounded-full transition-[width] duration-500", share > 0.9 ? "bg-danger" : "bg-accent")} style={{ width: `${Math.max(2, share * 100)}%` }} />
            </div>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

const WEEK_KINDS: CloudActionKind[] = ["reply", "follow_up", "hide_listing", "republish"];
const PAGE = 200;

/** « Qu'a-t-il fait pour moi cette semaine ? » : réponses, relances, annonces masquées, jour par jour. */
export function CloudWeekCard() {
  const client = useClient();
  const pages = useQueries({ queries: WEEK_KINDS.map((kind) => ({ queryKey: ["cloud-journal", "week", kind], queryFn: () => client.cloudJournal({ kind, page: 1, pageSize: PAGE }) })) });
  if (pages.some((p) => p.isPending)) return null;
  if (pages.some((p) => p.isError)) return null;
  const now = new Date();
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const items = pages.flatMap((p) => p.data?.items ?? []);
  const truncated = pages.some((p) => (p.data?.items.length ?? 0) >= PAGE && new Date(p.data!.items.at(-1)!.createdAt).getTime() > weekAgo);
  const w = cloudWeek(items, now, truncated);
  const plus = w.truncated ? "+" : "";
  const max = Math.max(1, ...w.days.map((d) => d.done + d.problems));
  const tiles = [
    { label: "Réponses envoyées", value: w.replies },
    { label: "Relances après 24 h", value: w.followUps },
    ...(w.hidden ? [{ label: "Annonces vendues ailleurs masquées", value: w.hidden }] : []),
    ...(w.republished ? [{ label: "Republications", value: w.republished }] : []),
  ];
  const total = w.days.reduce((s, d) => s + d.done, 0);
  return (
    <Card className="mb-4" data-testid="cloud-week">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-md font-semibold text-text">Cette semaine, Selio Cloud a fait pour vous</h2>
        <Link to="/cloud/journal" className="text-sm font-medium text-accent hover:underline">Le détail dans le journal</Link>
      </div>
      {total === 0 && w.problems === 0 ? (
        <p className="mt-3 text-sm text-text-muted">Rien sur les 7 derniers jours. Dès qu'un compte est connecté et le Cloud en service, chaque réponse et chaque relance s'affichent ici.</p>
      ) : (
        <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
          <dl className="grid grid-cols-2 content-start gap-3">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-lg bg-surface-muted px-3 py-2.5">
                <dt className="text-xs text-text-muted">{t.label}</dt>
                <dd className="num mt-0.5 text-xl font-semibold text-text">{formatNumber(t.value)}{plus}</dd>
              </div>
            ))}
          </dl>
          <div>
            <ol className="flex h-28 items-end gap-2" aria-label="Actions réussies par jour, sur 7 jours">
              {w.days.map((d) => (
                <li key={d.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.label} : ${d.done} réussie(s)${d.problems ? `, ${d.problems} à vérifier` : ""}`}>
                  <span className="num text-[11px] text-text-muted">{d.done || ""}</span>
                  <span className="flex w-full flex-col justify-end overflow-hidden rounded-t-md" style={{ height: `${((d.done + d.problems) / max) * 100}%`, minHeight: d.done + d.problems ? 4 : 2 }}>
                    {d.problems ? <span className="block w-full bg-danger/70" style={{ height: `${(d.problems / (d.done + d.problems)) * 100}%` }} /> : null}
                    <span className={cn("block w-full flex-1", d.done ? "bg-accent" : "bg-surface-muted")} />
                  </span>
                  <span className="text-[11px] text-text-muted">{d.label}</span>
                </li>
              ))}
            </ol>
            <p className="mt-2 text-xs text-text-muted">
              {w.problems ? <><span className="mr-1 inline-block size-2 rounded-sm bg-danger/70 align-middle" aria-hidden />{w.problems} action{w.problems > 1 ? "s" : ""} à vérifier dans le journal (rien n'est renvoyé automatiquement). </> : null}
              Lectures de la messagerie non comptées.
            </p>
          </div>
        </div>
      )}
    </Card>
  );
}
