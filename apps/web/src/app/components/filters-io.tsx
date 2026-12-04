import { useMemo, useState, type ReactNode } from "react";
import { Download, FileUp, Search } from "lucide-react";
import {
  FILTERS_IMPORT_MAX_BYTES, FILTER_IMPORT_STATUS_LABELS, FILTER_TARGET_LABELS,
  type FilterBulkAction, type FilterImportPreviewRow, type FilterTarget, type FiltersExportScope, type FiltersImportPreview, type FiltersImportResult,
} from "@selio/contracts";
import { Alert, Button, Checkbox, Dialog, Input, Menu, Pagination, Segmented, Select, StatusBadge, Table, TableWrap, Td, Th, Tr, cn, useToast } from "@selio/ui";
import { useClient } from "../../lib/data/provider";
import { downloadFile } from "../../lib/download";
import { errorMessage } from "../../lib/errors";
import { MoneyInput } from "./common";
import { useAppMutation } from "./hooks";

/**
 * Outils communs aux listes de filtres (Selio Bot : recherches ; Selio Track : filtres suivis), pensés pour
 * 300 filtres et plus : recherche, puces, tri, pagination (50 par page), sélection (tout sélectionner porte
 * sur la liste filtrée entière), actions groupées, export JSON / CSV et import avec aperçu puis confirmation.
 */

export const FILTERS_PAGE_SIZE = 50;

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export interface ListChip<T> { value: string; label: string; test: (t: T) => boolean }
export interface ListSort<T> { value: string; label: string; compare: (a: T, b: T) => number }

/** Recherche, puces, tri, pagination et sélection d'une liste chargée en entier (quelques centaines de lignes). */
export function useFilterList<T extends { id: string }>(items: readonly T[], opts: { text: (t: T) => string; chips: ListChip<T>[]; sorts: ListSort<T>[]; pageSize?: number }) {
  const [query, setQueryRaw] = useState("");
  const [chip, setChipRaw] = useState(opts.chips[0]?.value ?? "all");
  const [sort, setSortRaw] = useState(opts.sorts[0]?.value ?? "");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const pageSize = opts.pageSize ?? FILTERS_PAGE_SIZE;
  const filtered = useMemo(() => {
    const q = fold(query.trim());
    const c = opts.chips.find((x) => x.value === chip);
    const s = opts.sorts.find((x) => x.value === sort);
    const list = items.filter((t) => (!c || c.test(t)) && (!q || fold(opts.text(t)).includes(q)));
    return s ? [...list].sort(s.compare) : list;
  }, [items, query, chip, sort]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const current = Math.min(page, pageCount);
  const pageItems = filtered.slice((current - 1) * pageSize, current * pageSize);
  const reset = () => setPage(1);
  const existing = new Set(items.map((i) => i.id));
  const selectedIds = [...selected].filter((id) => existing.has(id));
  return {
    query, setQuery: (v: string) => { setQueryRaw(v); reset(); },
    chip, setChip: (v: string) => { setChipRaw(v); reset(); },
    sort, setSort: setSortRaw,
    page: current, setPage, pageCount, pageSize, filtered, pageItems,
    selectedIds,
    isSelected: (id: string) => selected.has(id),
    toggle: (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; }),
    /** Toute la liste filtrée (pas seulement la page). */
    selectAll: () => setSelected(new Set(filtered.map((t) => t.id))),
    clear: () => setSelected(new Set()),
    allSelected: filtered.length > 0 && filtered.every((t) => selected.has(t.id)),
  };
}

export type FilterListState<T extends { id: string }> = ReturnType<typeof useFilterList<T>>;

/** Barre de recherche, puces et tri. */
export function ListToolbar<T extends { id: string }>({ list, chips, sorts, label, total }: { list: FilterListState<T>; chips: ListChip<T>[]; sorts: ListSort<T>[]; label: string; total: number }) {
  return (
    <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
      <div className="relative w-full md:max-w-xs">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-text-muted" aria-hidden />
        <Input aria-label={`Rechercher dans les ${label}`} placeholder="Rechercher (nom, marque, mot-clé, taille)" value={list.query} onChange={(e) => list.setQuery(e.target.value)} className="pl-8" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented ariaLabel={`Filtrer les ${label}`} size="sm" value={list.chip} onChange={list.setChip} items={chips.map((c) => ({ value: c.value, label: c.label }))} />
        <Select aria-label="Trier" value={list.sort} onChange={(e) => list.setSort(e.target.value)} className="w-auto">
          {sorts.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
        <span className="num text-xs text-text-muted">{list.filtered.length} / {total}</span>
      </div>
    </div>
  );
}

const BULK_LABELS: Record<FilterBulkAction, string> = { enable: "Activer", disable: "Mettre en pause", duplicate: "Dupliquer", delete: "Supprimer" };

/** Barre d'actions groupées : n sélectionné(s), tout sélectionner (liste filtrée), actions. */
export function BulkBar<T extends { id: string }>({ list, actions, onAction, pending }: { list: FilterListState<T>; actions: FilterBulkAction[]; onAction: (a: FilterBulkAction, ids: string[]) => void; pending: boolean }) {
  const n = list.selectedIds.length;
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md bg-surface-muted px-3 py-2 text-sm" role="toolbar" aria-label="Actions groupées">
      <Checkbox aria-label="Tout sélectionner" label={n ? `${n} sélectionné(s)` : "Tout sélectionner"} checked={list.allSelected} onChange={(e) => (e.target.checked ? list.selectAll() : list.clear())} />
      {n > 0 && !list.allSelected && list.filtered.length > n ? <Button size="sm" variant="ghost" onClick={list.selectAll}>Sélectionner les {list.filtered.length}</Button> : null}
      {n > 0 ? (
        <div className="ml-auto flex flex-wrap gap-1">
          {actions.map((a) => <Button key={a} size="sm" variant={a === "delete" ? "danger" : "secondary"} loading={pending} onClick={() => onAction(a, list.selectedIds)}>{BULK_LABELS[a]}</Button>)}
        </div>
      ) : null}
    </div>
  );
}

export function ListPagination<T extends { id: string }>({ list }: { list: FilterListState<T> }) {
  if (list.filtered.length <= list.pageSize) return null;
  return <Pagination className="mt-3" page={list.page} pageCount={list.pageCount} total={list.filtered.length} pageSize={list.pageSize} onPageChange={list.setPage} />;
}

/** Message d'une action groupée : faits, refusés (quota de l'offre…). */
export function bulkMessage(action: FilterBulkAction, r: { done: number; refused: { reason: string }[] }): string {
  const verbs: Record<FilterBulkAction, string> = { enable: "activé(s)", disable: "mis en pause", duplicate: "dupliqué(s)", delete: "supprimé(s)" };
  const refused = r.refused.length ? ` · ${r.refused.length} refusé(s) : ${r.refused[0]!.reason}` : "";
  return `${r.done} ${verbs[action]}${refused}`;
}

/** « Exporter » (JSON complet et réimportable, CSV pour un tableur) et « Importer ». */
export function FiltersIoMenu({ scope, target, canImport, invalidate, label = "filtres" }: { scope: FiltersExportScope; target: FilterTarget; canImport: boolean; invalidate: string[]; label?: string }) {
  const client = useClient();
  const { toast } = useToast();
  const [importing, setImporting] = useState(false);
  const exportAs = async (format: "json" | "csv") => {
    try {
      const f = await client.exportFilters(scope, format);
      downloadFile(f.fileName, f.content, f.contentType);
      toast({ tone: "success", title: `Export ${format.toUpperCase()} prêt`, description: f.fileName });
    } catch (e) {
      toast({ tone: "danger", title: "Export impossible", description: errorMessage(e) });
    }
  };
  return (
    <>
      <Menu
        trigger={({ toggle, open, id }) => <Button variant="secondary" icon={<Download />} onClick={toggle} aria-expanded={open} aria-controls={id}>Exporter</Button>}
        items={[
          { label: "JSON (complet, réimportable)", onSelect: () => void exportAs("json") },
          { label: "CSV (tableur)", onSelect: () => void exportAs("csv") },
        ]}
      />
      {canImport ? <Button variant="secondary" icon={<FileUp />} onClick={() => setImporting(true)}>Importer</Button> : null}
      {importing ? <ImportFiltersDialog target={target} invalidate={invalidate} label={label} onClose={() => setImporting(false)} /> : null}
    </>
  );
}

const STATUS_TONE: Record<FilterImportPreviewRow["status"], "success" | "muted" | "danger" | "warning"> = { ready: "success", duplicate: "muted", error: "danger", over_quota: "warning" };

/** Tableau de l'aperçu : statut, ligne, cible, nom, critères, erreurs et avertissements ligne par ligne. */
export function ImportPreviewTable({ preview }: { preview: FiltersImportPreview }) {
  const [show, setShow] = useState<"all" | "problems">("all");
  const [page, setPage] = useState(1);
  const rows = show === "all" ? preview.rows : preview.rows.filter((r) => r.status !== "ready" || r.warnings.length > 0);
  const pageCount = Math.max(1, Math.ceil(rows.length / FILTERS_PAGE_SIZE));
  const visible = rows.slice((Math.min(page, pageCount) - 1) * FILTERS_PAGE_SIZE, Math.min(page, pageCount) * FILTERS_PAGE_SIZE);
  const c = preview.counts;
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-text" role="status">
        <span className="num font-semibold">{c.total}</span> filtre(s) reconnu(s) : <span className="num font-semibold">{c.ready}</span> prêt(s), {c.duplicates} doublon(s), {c.errors} en erreur{c.overQuota ? `, ${c.overQuota} hors limite de l'offre` : ""}.
      </p>
      {c.track > 0 && preview.track.available ? <p className="text-xs text-text-muted">Selio Track : {preview.track.used} / {preview.track.quota} filtres suivis, {preview.track.remaining} place(s) restante(s) dans votre offre.</p> : null}
      {preview.truncated ? <Alert tone="warning" title="Fichier tronqué">Seules les 1 000 premières lignes sont lues.</Alert> : null}
      {preview.warnings.map((w, i) => <p key={i} className="text-xs text-text-muted">{w}</p>)}
      <Segmented ariaLabel="Lignes de l'aperçu" size="sm" value={show} onChange={(v) => { setShow(v); setPage(1); }} items={[{ value: "all", label: "Toutes" }, { value: "problems", label: "À vérifier" }]} />
      <TableWrap>
        <Table dense>
          <thead><tr><Th>Statut</Th><Th>Ligne</Th><Th>Cible</Th><Th>Nom et critères</Th><Th>Détail</Th></tr></thead>
          <tbody>
            {visible.map((r) => (
              <Tr key={`${r.target}-${r.line}-${r.name}`}>
                <Td><StatusBadge tone={STATUS_TONE[r.status]}>{FILTER_IMPORT_STATUS_LABELS[r.status]}</StatusBadge></Td>
                <Td className="num">{r.line}</Td>
                <Td>{FILTER_TARGET_LABELS[r.target]}</Td>
                <Td><span className="block font-medium text-text">{r.name}</span><span className="block max-w-xs truncate text-xs text-text-muted" title={r.summary}>{r.summary || "—"}</span></Td>
                <Td className="text-xs">
                  {r.errors.map((e, i) => <span key={`e${i}`} className="block text-danger">{e}</span>)}
                  {r.warnings.map((w, i) => <span key={`w${i}`} className="block text-text-muted">{w}</span>)}
                </Td>
              </Tr>
            ))}
          </tbody>
        </Table>
      </TableWrap>
      {rows.length > FILTERS_PAGE_SIZE ? <Pagination page={Math.min(page, pageCount)} pageCount={pageCount} total={rows.length} pageSize={FILTERS_PAGE_SIZE} onPageChange={setPage} /> : null}
    </div>
  );
}

/** Résumé d'un import confirmé. */
export function importMessage(r: FiltersImportResult): string {
  const parts = [r.created.bot ? `${r.created.bot} recherche(s) Selio Bot` : null, r.created.track ? `${r.created.track} filtre(s) Selio Track` : null].filter(Boolean);
  return `${parts.join(" et ") || "Aucun filtre"} importé(s)${r.settingsApplied.length ? ` · ${r.settingsApplied.length} paramètre(s) du bot appliqué(s)` : ""}`;
}

/**
 * Import : choix du fichier (JSON ou CSV, 2 Mo au plus), aperçu (rien n'est créé), puis confirmation. Le
 * serveur relit le fichier à la confirmation.
 */
export function ImportFiltersDialog({ target, invalidate, label, onClose, initial }: { target: FilterTarget; invalidate: string[]; label: string; onClose: () => void; initial?: { fileName: string; content: string; preview: FiltersImportPreview } }) {
  const client = useClient();
  const [file, setFile] = useState<{ name: string; content: string } | null>(initial ? { name: initial.fileName, content: initial.content } : null);
  const [preview, setPreview] = useState<FiltersImportPreview | null>(initial?.preview ?? null);
  const [dest, setDest] = useState<FilterTarget>(target);
  const [applySettings, setApplySettings] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const previewM = useAppMutation((f: { name: string; content: string; target: FilterTarget }) => client.previewFiltersImport({ fileName: f.name, content: f.content, target: f.target }), { onSuccess: setPreview });
  const confirm = useAppMutation(() => client.importFilters({ fileName: file!.name, content: file!.content, target: dest, applySettings }), { invalidate, success: importMessage, onSuccess: onClose });
  const pick = async (files: FileList | null) => {
    setLocalError(null);
    setPreview(null);
    const f = files?.[0];
    if (!f) return;
    if (f.size > FILTERS_IMPORT_MAX_BYTES) return setLocalError("Fichier trop lourd (2 Mo au plus).");
    if (!/\.(json|csv|txt|tsv)$/i.test(f.name)) return setLocalError("Fichier JSON ou CSV attendu. Pour une archive .zip d'un autre outil, passez par Paramètres › Migration.");
    const next = { name: f.name, content: await f.text() };
    setFile(next);
    previewM.mutate({ ...next, target: dest });
  };
  const changeDest = (v: FilterTarget) => {
    setDest(v);
    if (file) previewM.mutate({ ...file, target: v });
  };
  const ready = preview?.counts.ready ?? 0;
  const footer: ReactNode = (
    <>
      <Button variant="ghost" onClick={onClose}>Annuler</Button>
      <Button onClick={() => confirm.mutate(undefined)} loading={confirm.isPending} disabled={!preview || (ready === 0 && !(applySettings && preview.settings.found))}>
        {ready > 0 ? `Importer ${ready} filtre(s)` : "Importer"}
      </Button>
    </>
  );
  return (
    <Dialog open onClose={onClose} size="lg" title={`Importer des ${label}`} description="Fichier JSON exporté par Selio, ou CSV / JSON d'un tableur ou d'un autre outil (colonnes nom, url, mots-clés, marques, tailles, prix max…). Rien n'est créé avant votre confirmation." footer={footer}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-text hover:bg-surface-muted">
            <FileUp className="size-4 text-text-muted" aria-hidden />{file ? file.name : "Choisir un fichier"}
            <input type="file" accept=".json,.csv,.tsv,.txt,application/json,text/csv,text/plain" className="sr-only" aria-label="Fichier de filtres à importer" onChange={(e) => { void pick(e.target.files); e.target.value = ""; }} />
          </label>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-text-muted">Lignes sans colonne « cible » vers</span>
            <Segmented ariaLabel="Importer dans" size="sm" value={dest} onChange={changeDest} items={[{ value: "bot", label: "Selio Bot" }, { value: "track", label: "Selio Track" }]} />
          </div>
        </div>
        <details className="rounded-md border border-border px-3 py-2 text-sm" data-testid="paste-links">
          <summary className="cursor-pointer font-medium text-text">Vous venez de V-Tools ou d'un autre bot ? Collez vos liens de recherche</summary>
          <p className="mt-2 text-text-muted">Ces outils ne fournissent pas de fichier d'export. Dans V-Tools, ouvrez chaque recherche, copiez son lien Vinted (il commence par https://www.vinted.fr/catalog) et collez-les ici, un par ligne. Vous pouvez écrire un nom avant le lien : « Nike TN : https://… ».</p>
          <textarea className="mt-2 min-h-28 w-full rounded-md border border-border-strong bg-surface px-2 py-1.5 font-mono text-xs" aria-label="Liens de recherche Vinted, un par ligne" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"Nike TN : https://www.vinted.fr/catalog?search_text=nike%20tn&price_to=40\nhttps://www.vinted.fr/catalog?search_text=carhartt"} />
          <Button size="sm" variant="secondary" className="mt-2" disabled={!pasted.trim()} onClick={() => { const next = { name: "liens-recherches.txt", content: pasted.slice(0, FILTERS_IMPORT_MAX_BYTES) }; setLocalError(null); setPreview(null); setFile(next); previewM.mutate({ ...next, target: dest }); }}>Lire les liens</Button>
        </details>
        {localError ? <p role="alert" className="text-sm text-danger">{localError}</p> : null}
        {previewM.isPending ? <p className="text-sm text-text-muted" role="status">Lecture du fichier…</p> : null}
        {preview && preview.format === "unknown" ? <Alert tone="warning" title="Aucun filtre reconnu">{preview.warnings[0] ?? "Vérifiez les colonnes du fichier."}</Alert> : null}
        {preview && preview.format !== "unknown" ? <ImportPreviewTable preview={preview} /> : null}
        {preview?.settings.found ? (
          <Checkbox label={`Appliquer aussi les paramètres du bot (${preview.settings.fields.join(", ")}). L'achat automatique n'est jamais activé par un import.`} checked={applySettings} onChange={(e) => setApplySettings(e.target.checked)} />
        ) : null}
        {confirm.isError ? <Alert tone="danger" title="Import impossible">{errorMessage(confirm.error)}</Alert> : null}
      </div>
    </Dialog>
  );
}

/** Prix modifiable sur place : enregistré quand on quitte le champ (jamais à chaque frappe). */
export function InlineMoney({ cents, label, onSave, disabled }: { cents: number; label: string; onSave: (v: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<number | null>(cents);
  return (
    <div className="w-28" onBlur={() => { if (draft !== null && draft !== cents) onSave(draft); }}>
      <MoneyInput aria-label={label} value={draft ?? cents} allowEmpty={false} disabled={disabled} onChange={setDraft} />
    </div>
  );
}

/** Cellule « nom » modifiable sur place (Entrée enregistre, Échap annule). */
export function InlineText({ value, label, onSave, disabled, className }: { value: string; label: string; onSave: (v: string) => void; disabled?: boolean; className?: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  if (!editing || disabled) {
    return <button type="button" className={cn("text-left font-medium text-text hover:text-accent", className)} disabled={disabled} onClick={() => { setDraft(value); setEditing(true); }} aria-label={`${label} : ${value} (modifier)`}>{value}</button>;
  }
  const save = () => {
    const v = draft.trim();
    setEditing(false);
    if (v && v !== value) onSave(v.slice(0, 120));
  };
  return <Input autoFocus aria-label={label} value={draft} maxLength={120} onChange={(e) => setDraft(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }} className="h-8" />;
}
