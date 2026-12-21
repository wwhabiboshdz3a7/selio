import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Pencil, Plus, Search as SearchIcon } from "lucide-react";
import type { RadarSearch } from "@selio/contracts";
import { can, filterSummary } from "@selio/domain";
import { Button, Card, ConfirmDialog, EmptyState, IconButton, PageHeader, Tag, Toggle, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";
import { BulkBar, FiltersIoMenu, InlineMoney, InlineText, ListPagination, ListToolbar, bulkMessage, useFilterList, type ListChip, type ListSort } from "../../components/filters-io";
import { useAutoBuyStatus, useLiveReadiness } from "../../components/radar";
import { SearchDialog } from "../Radar";

const KEYS = ["searches", "opportunities", "radar-metrics", "bot-summary"];

const CHIPS: ListChip<RadarSearch>[] = [
  { value: "all", label: "Toutes", test: () => true },
  { value: "on", label: "Actives", test: (s) => s.enabled },
  { value: "off", label: "En pause", test: (s) => !s.enabled },
  { value: "auto", label: "Achat auto", test: (s) => s.autoBuy },
  { value: "stopped", label: "Arrêtées par Selio", test: (s) => s.suspendedReason !== null },
];
const SORTS: ListSort<RadarSearch>[] = [
  { value: "recent", label: "Plus récentes", compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  { value: "name", label: "Nom (A → Z)", compare: (a, b) => a.name.localeCompare(b.name, "fr") },
  { value: "price", label: "Prix max (croissant)", compare: (a, b) => a.criteria.maxPriceCents - b.criteria.maxPriceCents },
  { value: "read", label: "Dernière lecture", compare: (a, b) => (b.lastReadAt ?? b.lastRunAt ?? "").localeCompare(a.lastReadAt ?? a.lastRunAt ?? "") },
];
const textOf = (s: RadarSearch) => `${s.name} ${[...s.criteria.brands, ...s.criteria.keywords, ...s.criteria.sizes].join(" ")}`;

/**
 * Selio Bot › Recherches : gestion de toutes les recherches (300 et plus) — recherche, puces, tri,
 * pagination, sélection et actions groupées (activer, mettre en pause, dupliquer, supprimer), nom, prix
 * maximal et activation modifiables sur place, export JSON / CSV et import avec aperçu.
 */
export default function BotSearches() {
  const client = useClient();
  const session = useRequiredSession();
  const canWrite = can(session.role, "radar.write");
  const searches = useQuery({ queryKey: ["searches"], queryFn: () => client.listSearches() });
  const auto = useAutoBuyStatus();
  const readiness = useLiveReadiness();
  const [editing, setEditing] = useState<RadarSearch | "new" | null>(null);
  const list = useFilterList(searches.data ?? [], { text: textOf, chips: CHIPS, sorts: SORTS });
  const update = useAppMutation(({ id, patch }: { id: string; patch: Parameters<typeof client.updateSearch>[1] }) => client.updateSearch(id, patch), { invalidate: KEYS, success: "Recherche enregistrée" });
  const bulk = useAppMutation(({ action, ids }: { action: "enable" | "disable" | "delete" | "duplicate"; ids: string[] }) => client.bulkSearches({ action, ids }), { invalidate: KEYS, success: (r) => bulkMessage(r.action, r), onSuccess: () => list.clear() });
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/bot" className="inline-flex items-center gap-1 hover:text-text"><ArrowLeft className="size-3.5" aria-hidden />Selio Bot</Link>}
        title="Recherches (filtres)"
        description="Toutes vos recherches surveillées. Sélectionnez-en plusieurs pour les activer, les mettre en pause, les dupliquer ou les supprimer d'un coup ; exportez-les ou importez celles d'un fichier."
        actions={<div className="flex flex-wrap gap-2"><FiltersIoMenu scope="bot" target="bot" canImport={canWrite} invalidate={KEYS} label="recherches" />{canWrite ? <Button icon={<Plus />} onClick={() => setEditing("new")}>Nouvelle recherche</Button> : null}</div>}
      />
      <QueryBoundary query={searches} empty={(d) => (d.length === 0 ? <EmptyState icon={<SearchIcon />} title="Aucune recherche" description="Créez une recherche (marques, tailles, prix maximal, marge cible) ou importez-les depuis des fichiers ou un dossier, de tout type." action={canWrite ? <Button icon={<Plus />} onClick={() => setEditing("new")}>Nouvelle recherche</Button> : undefined} /> : null)}>
        {(all) => (
          <div className="flex flex-col gap-3">
            <AutoBuyHint searches={all} active={auto.data?.active ?? false} />
            <ListToolbar list={list} chips={CHIPS} sorts={SORTS} label="recherches" total={all.length} />
            {canWrite ? <BulkBar list={list} actions={["enable", "disable", "duplicate", "delete"]} pending={bulk.isPending} onAction={(action, ids) => (action === "delete" ? setConfirmDelete(ids) : bulk.mutate({ action, ids }))} /> : null}
            {list.filtered.length === 0 ? <EmptyState title="Aucune recherche ne correspond" description="Changez la recherche ou le filtre." action={<Button variant="ghost" onClick={() => { list.setQuery(""); list.setChip("all"); }}>Tout afficher</Button>} /> : (
              <Card padding="none">
                <ul className="divide-y divide-border" aria-label="Recherches">
                  {list.pageItems.map((s) => (
                    <li key={s.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center md:px-5">
                      {canWrite ? <input type="checkbox" className="size-4 accent-[var(--color-accent)]" aria-label={`Sélectionner ${s.name}`} checked={list.isSelected(s.id)} onChange={(e) => list.toggle(s.id, e.target.checked)} /> : null}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <InlineText value={s.name} label="Nom de la recherche" disabled={!canWrite} onSave={(name) => update.mutate({ id: s.id, patch: { name } })} />
                          {s.suspendedReason ? <Tag>Arrêtée par Selio</Tag> : null}
                        </div>
                        <p className="mt-0.5 truncate text-xs text-text-muted" title={filterSummary(s.criteria)}>{filterSummary(s.criteria) || "Aucun critère"}</p>
                        <p className="text-xs text-text-muted">{s.lastReadAt ?? s.lastRunAt ? `Lue ${formatRelative((s.lastReadAt ?? s.lastRunAt)!)}` : "Jamais lue"}</p>
                      </div>
                      <div className="flex items-center gap-2">
                        <InlineMoney key={s.criteria.maxPriceCents} cents={s.criteria.maxPriceCents} label={`Prix maximal de ${s.name}`} disabled={!canWrite} onSave={(v) => update.mutate({ id: s.id, patch: { criteria: { ...s.criteria, maxPriceCents: v } } })} />
                        <Toggle label={s.enabled ? "Active" : "En pause"} checked={s.enabled} disabled={!canWrite} onChange={(v) => update.mutate({ id: s.id, patch: { enabled: v } })} />
                        <span title={s.autoBuy ? "Chaque annonce qui tombe dans cette recherche est achetée seule (budget du jour et prix maximum de l'achat automatique)." : "Les annonces de cette recherche vous sont proposées ; vous achetez en 1 clic."}>
                          <Toggle label="Achat auto" checked={s.autoBuy} disabled={!canWrite} onChange={(v) => update.mutate({ id: s.id, patch: { autoBuy: v } })} />
                        </span>
                        {canWrite ? <IconButton label={`Modifier ${s.name}`} variant="ghost" onClick={() => setEditing(s)}><Pencil /></IconButton> : null}
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            )}
            <ListPagination list={list} />
          </div>
        )}
      </QueryBoundary>
      <p className="mt-4 text-xs text-text-muted">Selio Bot n'a pas de limite de recherches dans votre offre. En direct, toutes vos recherches se partagent le plafond de pages lues par minute de l'organisation : plus il y en a, plus chacune est relue lentement.</p>
      {editing ? <SearchDialog search={editing === "new" ? null : editing} all={searches.data ?? []} prefill={null} auto={auto.data ?? null} readiness={readiness} onClose={() => setEditing(null)} /> : null}
      {confirmDelete ? (
        <ConfirmBulkDelete count={confirmDelete.length} loading={bulk.isPending} onClose={() => setConfirmDelete(null)} onConfirm={() => bulk.mutate({ action: "delete", ids: confirmDelete }, { onSettled: () => setConfirmDelete(null) })} />
      ) : null}
    </>
  );
}

function ConfirmBulkDelete({ count, loading, onClose, onConfirm }: { count: number; loading: boolean; onClose: () => void; onConfirm: () => void }) {
  return <ConfirmDialog open onClose={onClose} onConfirm={onConfirm} loading={loading} danger title={`Supprimer ${count} recherche(s) ?`} description="Les affaires associées seront supprimées. Exportez d'abord vos recherches si vous voulez les garder." confirmLabel="Supprimer" />;
}

/** Rappel au-dessus de la liste : combien de recherches achètent seules, et si l'achat automatique est ouvert. */
function AutoBuyHint({ searches, active }: { searches: RadarSearch[]; active: boolean }) {
  const n = searches.filter((s) => s.autoBuy).length;
  if (n === 0) return <p className="text-sm text-text-muted">Activez « Achat auto » sur une recherche : chaque annonce qui y tombe sera achetée seule, dans votre budget du jour.</p>;
  return active
    ? <p className="text-sm text-text">{n} recherche(s) en achat automatique. Achats, budget et réglages : <Link to="/bot/achat-auto" className="font-medium text-accent underline">Achat automatique</Link>.</p>
    : <p className="rounded-md border border-border bg-surface-muted px-3 py-2 text-sm text-text">{n} recherche(s) en achat automatique, mais l'achat automatique n'est pas encore ouvert sur votre compte : rien n'est acheté seul pour l'instant. <Link to="/bot/achat-auto" className="font-medium text-accent underline">Voir ce qui manque</Link>.</p>;
}
