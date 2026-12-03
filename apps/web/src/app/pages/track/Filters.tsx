import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Filter, Pencil, Plus, Trash2 } from "lucide-react";
import { ITEM_CATEGORIES, ITEM_CATEGORY_LABELS, ITEM_CONDITIONS, ITEM_CONDITION_LABELS, KEYWORD_MATCH_LABELS, KEYWORD_MATCH_MODES, TRACK_READ_INTERVAL_HOURS, criteriaIssues, type ItemCategory, type KeywordMatchMode, type TrackFilter, type TrackFilterCreate } from "@selio/contracts";
import { can } from "@selio/domain";
import { Alert, Button, Card, Checkbox, ConfirmDialog, Dialog, EmptyState, Field, IconButton, Input, PageHeader, Select, StatusBadge, Tag, Toggle, formatCents, formatDateTime, formatRelative } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../../lib/data/provider";
import type { TrackUsageView } from "../../../lib/data/types";
import { errorMessage } from "../../../lib/errors";
import { criteriaTags } from "../../../lib/track";
import { MoneyInput, QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";
import { BulkBar, FiltersIoMenu, InlineText, ListPagination, ListToolbar, bulkMessage, useFilterList, type ListChip, type ListSort } from "../../components/filters-io";
import type { FilterBulkAction } from "@selio/contracts";
import { UsageMeter } from "../../components/usage";
import { TRACK_KEYS, TrackGate, isTrackLive, quotaText } from "./shared";
import { TrackInPlainWords } from "./guide";

const TRACK_CHIPS: ListChip<TrackFilter>[] = [
  { value: "all", label: "Tous", test: () => true },
  { value: "on", label: "Suivis", test: (f) => f.enabled },
  { value: "off", label: "En pause", test: (f) => !f.enabled },
  { value: "alerts", label: "Avec alertes", test: (f) => f.alertRules?.enabled === true },
];
const TRACK_SORTS: ListSort<TrackFilter>[] = [
  { value: "recent", label: "Plus récents", compare: (a, b) => b.createdAt.localeCompare(a.createdAt) },
  { value: "name", label: "Nom (A → Z)", compare: (a, b) => a.name.localeCompare(b.name, "fr") },
  { value: "price", label: "Prix max (croissant)", compare: (a, b) => a.criteria.maxPriceCents - b.criteria.maxPriceCents },
  { value: "read", label: "Dernière lecture", compare: (a, b) => (b.lastReadAt ?? "").localeCompare(a.lastReadAt ?? "") },
];

/**
 * Selio Track · filtres suivis : création, modification, pause et retrait, dans la limite de l'offre
 * (5 en Pro, 25 en Agence). Chaque filtre est lu toutes les 2 h ; un filtre identique suivi par d'autres
 * clients est lu une seule fois (empreinte normalisée des critères) et ses statistiques sont partagées.
 */
export default function TrackFilters() {
  return <TrackGate>{(u) => <Filters usage={u} />}</TrackGate>;
}

function Filters({ usage }: { usage: TrackUsageView }) {
  const client = useClient();
  const session = useRequiredSession();
  const [params] = useSearchParams();
  const canWrite = can(session.role, "radar.write");
  const filters = useQuery({ queryKey: ["track-filters"], queryFn: () => client.trackFilters() });
  // Pré-remplissage depuis un scan de niche (« Suivre cette niche »).
  const prefillCategory = params.get("category");
  const prefill = prefillCategory && prefillCategory in ITEM_CATEGORY_LABELS ? { brand: params.get("brand") ?? "", category: prefillCategory as ItemCategory } : null;
  const [editing, setEditing] = useState<TrackFilter | "new" | null>(prefill && canWrite ? "new" : null);
  const [removing, setRemoving] = useState<TrackFilter | null>(null);
  const full = usage.filters.used >= usage.filters.quota;
  const toggle = useAppMutation((f: TrackFilter) => client.updateTrackFilter(f.id, { enabled: !f.enabled }), { invalidate: TRACK_KEYS, success: (f) => (f.enabled ? "Filtre repris" : "Filtre en pause") });
  const remove = useAppMutation((f: TrackFilter) => client.deleteTrackFilter(f.id), { invalidate: TRACK_KEYS, success: "Filtre retiré", onSuccess: () => setRemoving(null) });
  const rename = useAppMutation(({ id, name }: { id: string; name: string }) => client.updateTrackFilter(id, { name }), { invalidate: TRACK_KEYS, success: "Filtre renommé" });
  const list = useFilterList(filters.data ?? [], { text: (f) => `${f.name} ${criteriaTags(f.criteria).join(" ")}`, chips: TRACK_CHIPS, sorts: TRACK_SORTS });
  const [bulkDelete, setBulkDelete] = useState<string[] | null>(null);
  const bulk = useAppMutation(({ action, ids }: { action: FilterBulkAction; ids: string[] }) => client.bulkTrackFilters({ action, ids }), { invalidate: TRACK_KEYS, success: (r) => bulkMessage(r.action, r), onSuccess: () => list.clear() });
  // Track pas encore ouvert en direct : les filtres se préparent, aucune lecture simulée n'est affichée.
  const { mode } = useData();
  const live = isTrackLive(usage, mode);
  return (
    <>
      <PageHeader
        eyebrow="Selio Track"
        title="Filtres suivis"
        description={`Chaque filtre est lu toutes les ${TRACK_READ_INTERVAL_HOURS} h, partagé entre clients : un filtre identique n'est lu qu'une fois pour tous.`}
        actions={<div className="flex flex-wrap gap-2"><FiltersIoMenu scope="track" target="track" canImport={canWrite && !full} invalidate={TRACK_KEYS} />{canWrite ? <Button icon={<Plus />} onClick={() => setEditing("new")} disabled={full}>Nouveau filtre</Button> : null}</div>}
      />
      <TrackInPlainWords tool="filters" />
      <div className="flex flex-col gap-6">
        {live ? null : <Alert tone="info" title="Selio Track est en cours d'activation">Créez vos filtres dès maintenant : ils seront lus dès l'ouverture de Track, sans rien refaire. Les statistiques apparaîtront alors sur le tableau de bord.</Alert>}
        <Card>
          <UsageMeter label="Filtres suivis" counter={usage.filters} hint={full ? "Retirez un filtre pour en suivre un autre." : "Limite de votre offre (pas un compteur mensuel)."} />
          {full ? <p className="mt-3 text-sm text-text-muted">Quota atteint ({quotaText(usage.filters)}). {usage.plan === "pro" ? <>L'offre Agence en suit 25. <Link to="/app/settings/billing" className="font-medium text-accent hover:underline">Voir les offres</Link></> : null}</p> : null}
        </Card>
        <QueryBoundary query={filters} empty={(d) => (d.length === 0 ? <EmptyState icon={<Filter />} title="Aucun filtre suivi" description="Un filtre suit une recherche Vinted (marques, catégories, tailles, états, prix maximal) : Track en tire des statistiques, jamais des annonces. Vous pouvez aussi importer vos filtres d'un fichier JSON ou CSV." action={canWrite ? <Button icon={<Plus />} onClick={() => setEditing("new")}>Nouveau filtre</Button> : undefined} /> : null)}>
          {(all) => (
            <div className="flex flex-col gap-3">
            <ListToolbar list={list} chips={TRACK_CHIPS} sorts={TRACK_SORTS} label="filtres" total={all.length} />
            {canWrite ? <BulkBar list={list} actions={["enable", "disable", "delete"]} pending={bulk.isPending} onAction={(action, ids) => (action === "delete" ? setBulkDelete(ids) : bulk.mutate({ action, ids }))} /> : null}
            {list.filtered.length === 0 ? <EmptyState title="Aucun filtre ne correspond" description="Changez la recherche ou le filtre." action={<Button variant="ghost" onClick={() => { list.setQuery(""); list.setChip("all"); }}>Tout afficher</Button>} /> : (
            <Card padding="none">
              <ul className="divide-y divide-border" aria-label="Filtres suivis">
                {list.pageItems.map((f) => (
                  <li key={f.id} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center md:px-5">
                    {canWrite ? <input type="checkbox" className="size-4 accent-[var(--color-accent)]" aria-label={`Sélectionner ${f.name}`} checked={list.isSelected(f.id)} onChange={(e) => list.toggle(f.id, e.target.checked)} /> : null}
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {canWrite ? <InlineText value={f.name} label="Nom du filtre" onSave={(name) => rename.mutate({ id: f.id, name })} /> : null}
                        <Link to={`/track/filtres/${f.id}`} className={canWrite ? "text-xs font-medium text-text-muted hover:text-accent" : "font-medium text-text hover:text-accent"}>{canWrite ? "Statistiques →" : f.name}</Link>
                        <StatusBadge tone={f.enabled ? "success" : "muted"}>{f.enabled ? "Suivi" : "En pause"}</StatusBadge>
                        {f.alertRules?.enabled ? <StatusBadge tone="accent">Alertes</StatusBadge> : null}
                      </div>
                      <div className="mt-1 flex flex-wrap gap-1">{criteriaTags(f.criteria).map((t) => <Tag key={t}>{t}</Tag>)}<Tag>Prix max {formatCents(f.criteria.maxPriceCents)}</Tag></div>
                      <p className="mt-1 text-xs text-text-muted">
                        {!live ? "Lu dès l'ouverture de Track" : f.lastReadAt ? <>Dernière lecture {formatRelative(f.lastReadAt)}</> : "Première lecture au prochain passage"}
                        {live && f.nextReadAt && f.enabled ? <> · prochaine vers {formatDateTime(f.nextReadAt)}</> : null}
                      </p>
                    </div>
                    {canWrite ? (
                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => toggle.mutate(f)} loading={toggle.isPending && toggle.variables?.id === f.id}>{f.enabled ? "Mettre en pause" : "Reprendre"}</Button>
                        <IconButton label={`Modifier ${f.name}`} variant="ghost" onClick={() => setEditing(f)}><Pencil /></IconButton>
                        <IconButton label={`Retirer ${f.name}`} variant="ghost" onClick={() => setRemoving(f)}><Trash2 /></IconButton>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Card>
            )}
            <ListPagination list={list} />
            </div>
          )}
        </QueryBoundary>
        <p className="text-xs text-text-muted">Une annonce disparue entre deux lectures est comptée « vendue ou retirée » : c'est une estimation. Aucune annonce, aucune photo et aucun pseudo n'est conservé.</p>
      </div>
      {editing ? <FilterDialog filter={editing === "new" ? null : editing} prefill={editing === "new" ? prefill : null} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog open={bulkDelete !== null} onClose={() => setBulkDelete(null)} onConfirm={() => bulkDelete && bulk.mutate({ action: "delete", ids: bulkDelete }, { onSettled: () => setBulkDelete(null) })} loading={bulk.isPending} danger title={`Retirer ${bulkDelete?.length ?? 0} filtre(s) ?`} description="Vous ne suivrez plus leurs statistiques. Exportez-les d'abord si vous voulez les garder." confirmLabel="Retirer" />
      <ConfirmDialog open={removing !== null} onClose={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing)} loading={remove.isPending} danger title="Retirer ce filtre ?" description="Vous ne suivrez plus ses statistiques ; les lectures partagées continuent pour les autres clients qui le suivent." confirmLabel="Retirer" />
    </>
  );
}

const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);

function FilterDialog({ filter, prefill, onClose }: { filter: TrackFilter | null; prefill: { brand: string; category: ItemCategory } | null; onClose: () => void }) {
  const client = useClient();
  const c = filter?.criteria;
  const [name, setName] = useState(filter?.name ?? (prefill ? [prefill.brand, ITEM_CATEGORY_LABELS[prefill.category]].filter(Boolean).join(" · ") : ""));
  const [brands, setBrands] = useState(c?.brands.join(", ") ?? prefill?.brand ?? "");
  const [keywords, setKeywords] = useState(c?.keywords.join(", ") ?? "");
  const [sizes, setSizes] = useState(c?.sizes.join(", ") ?? "");
  const [categories, setCategories] = useState<ItemCategory[]>(c?.categories ?? (prefill ? [prefill.category] : []));
  const [conditions, setConditions] = useState(c?.conditions ?? []);
  const [maxPrice, setMaxPrice] = useState<number | null>(c?.maxPriceCents ?? 5000);
  const [minPrice, setMinPrice] = useState<number | null>(c?.minPriceCents ? c.minPriceCents : null);
  // Nouveau filtre : mots entiers dans le titre (résultats propres) ; filtre existant : son réglage.
  const [keywordMatch, setKeywordMatch] = useState<KeywordMatchMode>(c?.keywordMatch ?? (filter ? "search" : "word"));
  const [excludedKeywords, setExcludedKeywords] = useState(c?.excludedKeywords?.join(", ") ?? "");
  const [excludedBrands, setExcludedBrands] = useState(c?.excludedBrands?.join(", ") ?? "");
  const [enabled, setEnabled] = useState(filter?.enabled ?? true);
  const criteria = () => {
    const kw = split(keywords);
    return { brands: split(brands), keywords: kw, sizes: split(sizes), categories, conditions, maxPriceCents: maxPrice ?? 0, minPriceCents: minPrice ?? 0, keywordMatch: kw.length ? keywordMatch : ("search" as const), excludedKeywords: split(excludedKeywords), excludedBrands: split(excludedBrands) };
  };
  const issues = criteriaIssues(criteria());
  const payload = (): TrackFilterCreate => ({ name: name.trim(), enabled, criteria: criteria() });
  const save = useAppMutation(() => (filter ? client.updateTrackFilter(filter.id, payload()) : client.createTrackFilter(payload())), { invalidate: TRACK_KEYS, success: filter ? "Filtre enregistré" : "Filtre suivi : première lecture au prochain passage", onSuccess: onClose });
  const tags = criteriaTags(criteria());
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      title={filter ? "Modifier le filtre" : "Nouveau filtre suivi"}
      description="Mêmes critères qu'une recherche Vinted. Deux filtres qui ne diffèrent que par la casse ou l'ordre sont le même filtre."
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!name.trim() || issues.length > 0}>{filter ? "Enregistrer" : "Suivre ce filtre"}</Button></>}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Nom" required className="sm:col-span-2">{(p) => <Input id={p.id} value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="ex. Levi's 501 homme" />}</Field>
        <Field label="Marques" hint="Séparées par des virgules.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={brands} onChange={(e) => setBrands(e.target.value)} />}</Field>
        <Field label="Mots-clés">{(p) => <Input id={p.id} value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder="ex. 501" />}</Field>
        <Field label="Tailles">{(p) => <Input id={p.id} value={sizes} onChange={(e) => setSizes(e.target.value)} placeholder="ex. M, 40" />}</Field>
        <Field label="Mots-clés : où les chercher" hint={keywordMatch === "word" ? "« 501 » ne retient pas « 5010 », « jean » ne retient pas « jeans »." : keywordMatch === "title" ? "Chaque mot-clé doit figurer dans le titre, même au milieu d'un mot." : "Envoyés à la recherche de Vinted, qui renvoie aussi des annonces voisines."}>
          {(p) => (
            <Select id={p.id} aria-describedby={p.describedBy} value={keywordMatch} onChange={(e) => setKeywordMatch(e.target.value as KeywordMatchMode)} disabled={split(keywords).length === 0} data-testid="track-keyword-match">
              {KEYWORD_MATCH_MODES.map((m) => <option key={m} value={m}>{KEYWORD_MATCH_LABELS[m]}</option>)}
            </Select>
          )}
        </Field>
        <Field label="Mots interdits" hint="Annonce écartée si son titre contient l'un d'eux (ex. lot, abîmé, réplique). Virgules.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={excludedKeywords} onChange={(e) => setExcludedKeywords(e.target.value)} placeholder="ex. lot, taché" data-testid="track-excluded-keywords" />}</Field>
        <Field label="Marques écartées" hint="Séparées par des virgules.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={excludedBrands} onChange={(e) => setExcludedBrands(e.target.value)} placeholder="ex. Shein" />}</Field>
        <Field label="Prix minimal" hint="Vide : aucun minimum.">{(p) => <MoneyInput id={p.id} aria-describedby={p.describedBy} value={minPrice} onChange={setMinPrice} />}</Field>
        <Field label="Prix maximal">{(p) => <MoneyInput id={p.id} value={maxPrice} onChange={setMaxPrice} allowEmpty={false} />}</Field>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium text-text">Catégories</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {ITEM_CATEGORIES.map((cat) => <Checkbox key={cat} label={ITEM_CATEGORY_LABELS[cat]} checked={categories.includes(cat)} onChange={(e) => setCategories(e.target.checked ? [...categories, cat] : categories.filter((x) => x !== cat))} />)}
          </div>
        </fieldset>
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium text-text">États</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {ITEM_CONDITIONS.map((cond) => <Checkbox key={cond} label={ITEM_CONDITION_LABELS[cond]} checked={conditions.includes(cond)} onChange={(e) => setConditions(e.target.checked ? [...conditions, cond] : conditions.filter((x) => x !== cond))} />)}
          </div>
        </fieldset>
        <div className="sm:col-span-2"><Toggle label="Filtre suivi" description={enabled ? `Lu toutes les ${TRACK_READ_INTERVAL_HOURS} h.` : "En pause : plus aucune statistique nouvelle."} checked={enabled} onChange={setEnabled} /></div>
        {tags.length ? <p className="text-xs text-text-muted sm:col-span-2">Résumé : {tags.join(" · ")} · prix max {formatCents(maxPrice ?? 0)}</p> : null}
        {issues.length ? <Alert tone="warning" className="sm:col-span-2">{issues[0]}</Alert> : null}
        <p className="text-xs text-text-muted sm:col-span-2">Les annonces republiées (même pièce remise en ligne par le vendeur) ne sont comptées ni comme ventes ni comme nouveautés.</p>
        {save.isError ? <Alert tone="danger" className="sm:col-span-2" title={(save.error as { status?: number }).status === 402 ? "Limite de votre offre" : "Filtre non enregistré"}>{errorMessage(save.error)}</Alert> : null}
      </div>
    </Dialog>
  );
}
