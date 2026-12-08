import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus, Radar as RadarIcon, RefreshCw, Zap } from "lucide-react";
import { ITEM_CATEGORIES, ITEM_CATEGORY_LABELS, RADAR_MAX_PRIORITY_SEARCHES, type ItemCategory, type MarketplaceConnection, type Opportunity, type RadarSearch, type RadarSearchCreate, type RadarSourceKind } from "@selio/contracts";
import { RADAR_PREFILL_KEYS, REVIEW_THRESHOLD, can, isActiveAccount, radarPrefillFromParams, type RadarPrefill } from "@selio/domain";
import { Button, Card, ConfirmDialog, Dialog, EmptyState, Field, Input, Money, PageHeader, Segmented, Select, Tag, Toggle, cn, formatPercent, formatRelative, useToast } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { useFeature } from "../../lib/capabilities";
import { ActivationState } from "../components/activation";
import type { AutoBuyStatus, RadarRunResult } from "../../lib/data/types";
import { canAddPriority, priorityCount, type LiveReadiness } from "../../lib/radar";
import { MoneyInput, QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { OpportunityCard, SCORE_CRITERIA, ScoreLegend } from "../components/deals";
import { LiveReadinessNote, RADAR_KEYS, RadarMetricsPanel, SearchRhythm, SourceTag, useAutoBuyStatus, useLiveReadiness } from "../components/radar";

const ASIDE_PAGE = 30;
const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

type StatusFilter ="good" | "new" | "watching" | "dismissed" | "purchased" | "all";

/** Message d'une analyse : affaires trouvées, ou lecture reportée avec son explication. */
function runMessage(r: RadarRunResult): string {
  const found = `${r.found} nouvelle(s) affaire(s) notée(s)`;
  const auto = r.autoBought ? ` · ${r.autoBought} achetée(s) automatiquement (simulé)` : "";
  return r.source === "cloud" && r.simulated ? `${found} · lecture en direct simulée${auto}` : `${found}${auto}`;
}

export default function Radar() {
  const client = useClient();
  const { mode } = useData();
  const session = useRequiredSession();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const searches = useQuery({ queryKey: ["searches"], queryFn: () => client.listSearches() });
  const metrics = useQuery({ queryKey: ["radar-metrics"], queryFn: () => client.radarMetrics(30) });
  const auto = useAutoBuyStatus();
  const readiness = useLiveReadiness();
  const [selected, setSelected] = useState<string | null>(null);
  // Liste latérale : recherche et affichage par tranches de 30 (300 recherches et plus restent lisibles).
  const [asideQuery, setAsideQuery] = useState("");
  const [asideLimit, setAsideLimit] = useState(ASIDE_PAGE);
  const asideFilter = (all: RadarSearch[]) => {
    const q = foldText(asideQuery.trim());
    return q ? all.filter((s) => foldText(`${s.name} ${[...s.criteria.brands, ...s.criteria.keywords, ...s.criteria.sizes].join(" ")}`).includes(q)) : all;
  };
  const [status, setStatus] = useState<StatusFilter>("good");
  // Mode connecté sans lecture en direct (Selio Cloud pas encore ouvert) : jamais d'affaire du simulateur à l'écran.
  const radarLive = useFeature("radarLive");
  const hideSimulated = mode === "connected" && !radarLive.live;
  const opps = useQuery({ queryKey: ["opportunities", selected, status, hideSimulated], queryFn: async () => {
    const all = await client.listOpportunities({ searchId: selected ?? undefined, status: status === "all" || status === "good" ? undefined : status });
    const list = hideSimulated ? all.filter((o) => o.observed.source !== "demo_simulator") : all;
    return status === "good" ? list.filter((o) => o.score >= REVIEW_THRESHOLD && o.status !== "dismissed") : list;
  } });
  const [editing, setEditing] = useState<RadarSearch | "new" | null>(null);
  const [prefill, setPrefill] = useState<RadarPrefill | null>(null);
  const [del, setDel] = useState<RadarSearch | null>(null);
  const run = useAppMutation((id: string) => client.runSearch(id), {
    invalidate: RADAR_KEYS,
    success: (r) => (r.skipped ? null : runMessage(r)),
    onSuccess: (r) => { if (r.skipped) toast({ tone: "info", title: "Lecture reportée", description: r.message ?? undefined }); },
  });
  const remove = useAppMutation((id: string) => client.deleteSearch(id), { invalidate: ["searches", "opportunities", "radar-metrics"], success: "Recherche supprimée", onSuccess: () => setDel(null) });
  const setOpp = useAppMutation(({ id, s }: { id: string; s: Opportunity["status"] }) => client.setOpportunityStatus(id, s), { invalidate: ["opportunities", "nav-counts"] });
  const buy = useAppMutation((o: Opportunity) => client.quickBuy(o.id), { invalidate: [...RADAR_KEYS, "items"], success: (p) => (p.status === "blocked" ? "Achat bloqué par les contrôles (voir « À valider »)" : "Achat enregistré : prix d'achat reporté dans Manager") });
  const canWrite = can(session.role, "radar.write");
  // Priorité (30 s) : visible seulement si Radar Auto est activable (verrou serveur ouvert).
  const priorityVisible = auto.data?.serverEnabled === true;

  // Arrivée pré-remplie : depuis l'analyse des revendeurs (« Chercher des affaires sur cette niche », marque et
  // catégorie) ou depuis l'assistant (« trouve-moi des Levi's 501 à moins de 25 € »). Lue une fois, puis retirée.
  useEffect(() => {
    const brand = params.get("brand");
    const category = params.get("category") as ItemCategory | null;
    const fromAssistant = radarPrefillFromParams(params);
    const fromNiche = brand && category && ITEM_CATEGORIES.includes(category) ? { brand, category } : null;
    const pre = fromAssistant ?? fromNiche;
    if (!pre) return;
    // Sans le droit de créer une recherche, l'adresse est seulement nettoyée (jamais un formulaire voué au refus).
    if (canWrite) { setPrefill(pre); setEditing("new"); }
    const p = new URLSearchParams(params);
    for (const k of RADAR_PREFILL_KEYS) p.delete(k);
    setParams(p, { replace: true });
  }, [params, setParams]);

  return (
    <>
      <PageHeader
        eyebrow="Selio Bot"
        title="Bonnes affaires"
        description="Selio Bot relit vos recherches, note chaque annonce sur 100 et vous alerte sur le téléphone. En direct, il lit les pages de recherche Vinted depuis votre compte Achat, avec Selio Cloud, toutes les 60 s au plus. Vous achetez vous-même en un clic."
        actions={canWrite ? <Button icon={<Plus />} onClick={() => { setPrefill(null); setEditing("new"); }}>Nouvelle recherche</Button> : undefined}
      />

      {mode === "demo" ? <p className="mb-4 text-xs text-text-muted">Démonstration : les annonces proviennent d'un simulateur (aucune page Vinted lue). La recherche « en direct » est simulée et ses mesures sont fictives.</p> : null}

      {hideSimulated ? (
        <div className="mb-6">
          <ActivationState
            testId="radar-activation"
            title="Recherches en direct"
            does={["Lecture de vos recherches sur Vinted depuis votre compte Achat, avec Selio Cloud, toutes les 60 s au plus.", "Chaque annonce notée sur 100 (prix, marge de revente estimée, vendeur, état), alerte sur votre téléphone pour les meilleures.", "Achat en un clic, par vous : rien n'est acheté sans votre validation."]}
            prepare="créez vos recherches (marques, tailles, prix maximal, marge cible) : elles seront lues dès l'ouverture. Les annonces que vous capturez avec l'extension Selio apparaissent déjà ici."
          />
        </div>
      ) : <QueryBoundary query={metrics} skeleton="spinner">{(m) => <RadarMetricsPanel metrics={m} className="mb-6" />}</QueryBoundary>}

      <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
        <aside className="flex min-w-0 flex-col gap-2">
          <p className="px-1 text-xs font-medium tracking-wide text-text-muted uppercase">Vos recherches</p>
          <QueryBoundary query={searches} empty={(d) => d.length === 0 ? <EmptyState title="Aucune recherche" description="Créez une recherche avec marques, tailles, prix maximal et marge cible." /> : null}>
            {(list) => (
              <>
                <Input aria-label="Rechercher une recherche" placeholder={`Rechercher parmi ${list.length} recherche(s)`} value={asideQuery} onChange={(e) => { setAsideQuery(e.target.value); setAsideLimit(ASIDE_PAGE); }} />
                <button type="button" onClick={() => setSelected(null)} aria-pressed={selected === null} className={cn("rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors", selected === null ? "bg-accent-soft text-accent" : "text-text-muted hover:bg-surface-muted hover:text-text")}>Toutes les recherches</button>
                {asideFilter(list).length === 0 ? <p className="px-1 text-xs text-text-muted">Aucune recherche ne correspond.</p> : null}
                {asideFilter(list).slice(0, asideLimit).map((s) => (
                  <div key={s.id} className={cn("card p-3 text-sm transition-colors", selected === s.id && "border-accent ring-1 ring-accent")} aria-label={`Recherche ${s.name}`} role="group">
                    <button type="button" className="w-full text-left" onClick={() => setSelected(s.id)}>
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="font-medium">{s.name}</span>
                        {!s.enabled ? <Tag>En pause</Tag> : null}
                      </span>
                      <span className="mt-1.5 flex flex-wrap gap-1">
                        <SourceTag search={s} />
                        {s.priority && priorityVisible ? <Tag accent><Zap className="mr-1 size-3" aria-hidden />Prioritaire</Tag> : null}
                        {[...s.criteria.brands, ...s.criteria.sizes.map((x) => `T. ${x}`)].slice(0, 5).map((t) => <Tag key={t}>{t}</Tag>)}
                      </span>
                      <span className="mt-1.5 block text-xs text-text-muted">Prix max <Money cents={s.criteria.maxPriceCents} /> · marge cible <Money cents={s.targetMarginCents} /> ou {formatPercent(s.targetMarginRate)}</span>
                    </button>
                    <SearchRhythm search={s} className="mt-1.5" />
                    <span className="mt-0.5 block text-xs text-text-muted">{s.lastReadAt ?? s.lastRunAt ? `Lue ${formatRelative((s.lastReadAt ?? s.lastRunAt)!)}` : "Jamais lue"}</span>
                    {s.source === "cloud" ? <LiveReadinessNote readiness={readiness ? readiness(s) : null} className="mt-1.5" /> : null}
                    {canWrite ? (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {s.source !== "cloud" || mode === "demo"
                          ? <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={() => run.mutate(s.id)} loading={run.isPending && run.variables === s.id}>{s.source === "cloud" ? "Simuler une lecture" : "Analyser"}</Button>
                          : null}
                        <Button size="sm" variant="ghost" onClick={() => { setPrefill(null); setEditing(s); }}>Modifier</Button>
                        <Button size="sm" variant="ghost" onClick={() => setDel(s)}>Supprimer</Button>
                      </div>
                    ) : null}
                    {s.source === "cloud" && mode !== "demo" ? <p className="mt-1.5 text-xs text-text-muted">Lue automatiquement par Selio Cloud (worker), jamais depuis votre navigateur.</p> : null}
                  </div>
                ))}
                {asideFilter(list).length > asideLimit ? <Button variant="ghost" size="sm" onClick={() => setAsideLimit((n) => n + ASIDE_PAGE)}>Afficher {Math.min(ASIDE_PAGE, asideFilter(list).length - asideLimit)} de plus ({asideFilter(list).length - asideLimit} restantes)</Button> : null}
                <Link to="/bot/recherches" className="px-1 text-sm font-medium text-text-muted hover:text-text">Gérer les {list.length} recherches (actions groupées, export, import) →</Link>
              </>
            )}
          </QueryBoundary>
        </aside>
        <section className="min-w-0" aria-label="Affaires repérées">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <Segmented ariaLabel="Affaires" size="sm" value={status} onChange={setStatus} items={[{ value: "good", label: `Notées ${REVIEW_THRESHOLD} et +` }, { value: "new", label: "Nouvelles" }, { value: "watching", label: "Suivies" }, { value: "purchased", label: "Achetées" }, { value: "dismissed", label: "Écartées" }, { value: "all", label: "Toutes" }]} />
            <Link to="/app/purchase" className="text-sm font-medium text-text-muted hover:text-text">À valider et historique →</Link>
          </div>
          <p className="mb-3 text-xs text-text-muted">Triées par note, de la meilleure à la moins bonne. Ouvrez une affaire pour l'acheter vous-même sur Vinted en un clic.</p>
          <QueryBoundary query={opps} empty={(d) => d.length === 0 ? <EmptyState icon={<RadarIcon />} title="Aucune affaire ici" description="Lancez « Analyser » sur une recherche, ou changez de filtre." /> : null}>
            {(list) => (
              <div className="flex flex-col gap-3">
                {list.map((o) => <OpportunityCard key={o.id} o={o} to={`/app/radar/affaires/${o.id}`} canWrite={canWrite} onBuy={() => buy.mutate(o)} buying={buy.isPending && buy.variables?.id === o.id} onStatus={(s) => setOpp.mutate({ id: o.id, s })} />)}
              </div>
            )}
          </QueryBoundary>
        </section>
      </div>

      <Card className="mt-8">
        <h2 className="mb-1 text-md font-semibold">Comment lire la note</h2>
        <p className="mb-4 text-sm text-text-muted">À partir de 75, l'affaire est à valider ; à partir du seuil de l'achat automatique ({session.org.settings.autoBuy.threshold}), l'application pourrait acheter seule{auto.data?.active ? "" : " (achat automatique verrouillé)"}.</p>
        <ScoreLegend threshold={auto.data?.active ? session.org.settings.autoBuy.threshold : undefined} />
        <h2 className="mt-6 mb-3 border-t border-border pt-5 text-md font-semibold">Les critères de la note</h2>
        <ul className="grid gap-x-8 gap-y-2.5 md:grid-cols-2 2xl:grid-cols-3">
          {SCORE_CRITERIA.map((c) => (
            <li key={c.label} className="flex items-start gap-3 text-sm">
              <span className="num w-12 shrink-0 rounded-md bg-surface-muted py-0.5 text-center text-xs font-medium text-text">{c.max} pts</span>
              <span><span className="font-medium text-text">{c.label}</span> <span className="text-text-muted">— {c.detail}</span></span>
            </li>
          ))}
        </ul>
      </Card>

      {editing ? <SearchDialog search={editing === "new" ? null : editing} all={searches.data ?? []} prefill={prefill} auto={auto.data ?? null} readiness={readiness} onClose={() => setEditing(null)} /> : null}
      <ConfirmDialog open={del !== null} onClose={() => setDel(null)} onConfirm={() => del && remove.mutate(del.id)} loading={remove.isPending} danger title={`Supprimer « ${del?.name} » ?`} description="Les affaires associées seront supprimées." confirmLabel="Supprimer" />
    </>
  );
}

type SearchForm = RadarSearchCreate & { brandsText: string; sizesText: string; keywordsText: string };

export function SearchDialog({ search, all, prefill, auto, readiness, onClose }: {
  search: RadarSearch | null;
  all: RadarSearch[];
  prefill: RadarPrefill | null;
  auto: AutoBuyStatus | null;
  readiness: ((s: Pick<RadarSearch, "connectionId"> | null) => LiveReadiness) | null;
  onClose: () => void;
}) {
  const client = useClient();
  const { mode } = useData();
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  // Comptes « Achat » actifs seulement : jamais un compte Perso ni un compte de vente.
  const purchaseAccounts = (connections.data ?? []).filter((c) => c.usage === "purchase" && isActiveAccount(c));
  const [form, setForm] = useState<SearchForm>({
    name: search?.name ?? prefill?.name ?? (prefill?.brand && prefill.category ? `${prefill.brand} · ${ITEM_CATEGORY_LABELS[prefill.category]}` : ""), criteria: search?.criteria ?? { brands: [], categories: prefill?.category ? [prefill.category] : [], sizes: [], conditions: [], maxPriceCents: prefill?.maxPriceCents ?? 3500, keywords: [] }, budgetCents: search?.budgetCents ?? 15000, targetMarginRate: search?.targetMarginRate ?? 0.4, targetMarginCents: search?.targetMarginCents ?? 2000, enabled: search?.enabled ?? true,
    // Plus de choix « Simulateur / En direct » (retour d'Ibrahim) : en vrai, toujours en direct ; en démonstration, le simulateur.
    source: mode === "demo" ? search?.source ?? "cloud" : "cloud", priority: search?.priority ?? false, connectionId: search?.connectionId ?? null,
    brandsText: search?.criteria.brands.join(", ") ?? prefill?.brand ?? "", sizesText: search?.criteria.sizes.join(", ") ?? prefill?.sizes?.join(", ") ?? "", keywordsText: search?.criteria.keywords.join(", ") ?? prefill?.keywords?.join(", ") ?? "",
  });
  const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
  const source: RadarSourceKind = form.source ?? "cloud";
  const keywordWords = split(form.keywordsText).join(" ").split(/\s+/).filter(Boolean);
  const priorityVisible = auto?.serverEnabled === true;
  const priorityFree = canAddPriority(all, search?.id ?? null);
  const payload = (): RadarSearchCreate => ({
    name: form.name, criteria: { ...form.criteria!, brands: split(form.brandsText), sizes: split(form.sizesText), keywords: split(form.keywordsText) }, budgetCents: form.budgetCents, targetMarginRate: form.targetMarginRate, targetMarginCents: form.targetMarginCents, enabled: form.enabled,
    source, provider: source === "cloud" ? "vinted" : "demo", connectionId: source === "cloud" ? form.connectionId ?? null : null,
    // La priorité (30 s) n'a de sens qu'en direct ; le serveur refuse une 4e recherche prioritaire.
    priority: source === "cloud" && priorityVisible ? form.priority === true : false,
  });
  const save = useAppMutation(() => (search ? client.updateSearch(search.id, payload()) : client.createSearch(payload())), { invalidate: ["searches", "radar-metrics"], success: search ? "Recherche enregistrée" : "Recherche créée", onSuccess: onClose });
  const crit = form.criteria!;
  const ready = readiness ? readiness({ connectionId: form.connectionId ?? null }) : null;
  const accountName = (c: MarketplaceConnection) => (typeof c.config.displayHandle === "string" && c.config.displayHandle ? `@${c.config.displayHandle} — ${c.label}` : c.label);
  return (
    <Dialog open onClose={onClose} title={search ? "Modifier la recherche" : "Nouvelle recherche"} description="Selio Bot ne retient que les annonces qui correspondent à ces filtres, puis les note sur 100." size="lg" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!form.name.trim() || keywordWords.length === 0}>{search ? "Enregistrer" : "Créer"}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Nom" required className="sm:col-span-2 lg:col-span-3">{(p) => <Input id={p.id} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        {source === "cloud" ? <LiveReadinessNote readiness={ready} className="sm:col-span-2 lg:col-span-3" /> : null}
        {source === "cloud" && purchaseAccounts.length > 1 ? (
          <Field label="Compte Achat lu" className="sm:col-span-2 lg:col-span-3" hint={<>Les comptes Vente et Perso ne sont jamais lus. <Link to="/cloud/comptes" className="underline underline-offset-2">Comptes Cloud</Link></>}>
            {(p) => (
              <Select id={p.id} aria-describedby={p.describedBy} value={form.connectionId ?? ""} onChange={(e) => setForm({ ...form, connectionId: e.target.value || null })}>
                <option value="">{purchaseAccounts[0] ? `Automatique : ${accountName(purchaseAccounts[0])}` : "Aucun compte Achat actif"}</option>
                {purchaseAccounts.map((c) => <option key={c.id} value={c.id}>{accountName(c)}</option>)}
              </Select>
            )}
          </Field>
        ) : null}
        {source === "cloud" && priorityVisible ? (
          <div className="sm:col-span-2 lg:col-span-3">
            <Toggle
              label="Recherche prioritaire (achat automatique)"
              description={!form.priority && !priorityFree
                ? `${RADAR_MAX_PRIORITY_SEARCHES} recherches prioritaires au plus : retirez la priorité d'une autre recherche d'abord.`
                : `Relue toutes les 30 s quand l'achat automatique est ouvert. ${priorityCount(all, search?.id ?? null)} / ${RADAR_MAX_PRIORITY_SEARCHES} déjà prioritaire(s).`}
              checked={form.priority === true}
              onChange={(v) => setForm({ ...form, priority: v })}
              disabled={!form.priority && !priorityFree}
            />
          </div>
        ) : null}
        <Field label="Marques" hint="Séparées par des virgules.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={form.brandsText} onChange={(e) => setForm({ ...form, brandsText: e.target.value })} />}</Field>
        <Field label="Tailles">{(p) => <Input id={p.id} value={form.sizesText} onChange={(e) => setForm({ ...form, sizesText: e.target.value })} />}</Field>
        <Field label="Mots-clés" required hint="Le moins de mots possible : ceux qui figurent dans presque toutes les annonces.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={form.keywordsText} placeholder="ex. Pultomine Finger" onChange={(e) => setForm({ ...form, keywordsText: e.target.value })} data-testid="search-keywords" />}</Field>
        <Field label="Catégories">{(p) => <select id={p.id} multiple className="min-h-24 w-full rounded-md border border-border-strong bg-surface px-2 py-1 text-sm" value={crit.categories} onChange={(e) => setForm({ ...form, criteria: { ...crit, categories: Array.from(e.target.selectedOptions).map((o) => o.value as (typeof ITEM_CATEGORIES)[number]) } })}>{ITEM_CATEGORIES.map((c) => <option key={c} value={c}>{ITEM_CATEGORY_LABELS[c]}</option>)}</select>}</Field>
        <Field label="Prix d'achat maximal">{(p) => <MoneyInput id={p.id} value={crit.maxPriceCents ?? 0} onChange={(v) => setForm({ ...form, criteria: { ...crit, maxPriceCents: v ?? 0 } })} allowEmpty={false} />}</Field>
        <Field label="Budget de la recherche">{(p) => <MoneyInput id={p.id} value={form.budgetCents ?? 0} onChange={(v) => setForm({ ...form, budgetCents: v ?? 0 })} allowEmpty={false} />}</Field>
        <Field label="Marge cible (%)">{(p) => <Input id={p.id} type="number" min={0} max={100} value={Math.round((form.targetMarginRate ?? 0) * 100)} onChange={(e) => setForm({ ...form, targetMarginRate: Number(e.target.value) / 100 })} />}</Field>
        <Field label="Marge cible (€)">{(p) => <MoneyInput id={p.id} value={form.targetMarginCents ?? 0} onChange={(v) => setForm({ ...form, targetMarginCents: v ?? 0 })} allowEmpty={false} />}</Field>
        <KeywordTips words={keywordWords} className="sm:col-span-2 lg:col-span-3" />
        <div className="sm:col-span-2 lg:col-span-3"><Toggle label="Recherche active" description={form.enabled ? "Relue au rythme indiqué." : "En pause : plus aucune lecture."} checked={form.enabled !== false} onChange={(v) => setForm({ ...form, enabled: v })} /></div>
      </div>
    </Dialog>
  );
}

/**
 * Bien écrire ses mots-clés pour ne rater aucune bonne affaire (retour d'Ibrahim, comme les conseils de V-Tools) :
 * Vinted ne montre que les annonces qui contiennent TOUS les mots ; un mot de trop, et une bonne affaire passe à
 * travers les mailles. Les fautes de frappe des annonces mal rédigées sont tolérées par Selio.
 */
export function KeywordTips({ words, className }: { words: string[]; className?: string }) {
  const tooMany = words.length > 2;
  return (
    <div className={cn("rounded-md border border-border bg-surface-muted px-3 py-2.5 text-sm text-text-muted", className)} data-testid="keyword-tips">
      <p className="font-semibold text-text">Bien choisir ses mots-clés pour ne rater aucune annonce</p>
      <ul className="mt-1 flex list-disc flex-col gap-0.5 pl-5">
        <li>Vinted ne montre que les annonces qui contiennent <strong className="text-text">tous</strong> vos mots. Exemple : avec « Pultomine Finger colleron », une annonce titrée « Veste Pultomine Finger » est ratée, car « colleron » n'y est pas.</li>
        <li>Gardez 1 ou 2 mots : le modèle ou la marque. Le reste (taille, état, prix) se règle dans les autres cases.</li>
        <li>Les annonces mal rédigées sont souvent les meilleures affaires (jusqu'à 3 fois moins chères) : Selio tolère une faute de frappe par mot (« Pulltomine », « Pultomin »).</li>
        <li>Plusieurs façons de l'écrire ? Créez une recherche par façon (« North Face » et « Northface »).</li>
      </ul>
      {tooMany ? <p className="mt-2 font-semibold text-warning" role="note">Attention : {words.length} mots. Vinted exigera les {words.length} dans chaque annonce ; gardez plutôt « {words.slice(0, 2).join(" ")} ».</p> : null}
    </div>
  );
}
