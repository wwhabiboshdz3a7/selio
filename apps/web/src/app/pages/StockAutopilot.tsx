import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, CalendarClock, Eye, Heart, History, Images, LineChart, Play, Plus, RefreshCcw, Shirt, Sparkles, Trash2 } from "lucide-react";
import {
  STOCK_HEAVY_WAITING, inventoryItem, stockRuleLabel,
  type InventoryItem, type RepublishRecipeView, type StockArticleType, type StockAudience, type StockAutopilotOverview, type StockAutopilotSettings, type StockEventStatus, type StockTypeRow, type StockTypeRule,
} from "@selio/contracts";
import { SUGGESTED_REPUBLISH_DAYS, can, daysOnline, recipeById, recipePrice, republicationPlan } from "@selio/domain";
import { Alert, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Segmented, Select, StatCard, Switch, Tabs, Tag, Toggle, cn, formatCents, formatDateTime } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { StockEventRow } from "./stock/StockEventRow";
import { AccountScopeCard } from "../components/account-select";

/**
 * Gestion de stock intelligente (fille du Dressing intelligent) :
 * - en haut, ce qui se passe : onglets Republié / Prévu / En attente (type d'article, titre, délai, prix) ;
 * - les règles par catégorie du dressing (homme et femme séparés), créées avec « + », et les suggestions ;
 * - les réglages généraux : republication (recettes préfaites ou calendrier), baisse et hausse de prix.
 * Rien n'est fait sur Vinted tant que les actions lourdes ne sont pas ouvertes par le serveur : les décisions
 * restent « En attente ».
 */

type SettingsTab = "republish" | "drop" | "raise";
type ActivityTab = "done" | "planned" | "waiting";
const WEEKDAYS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const pct = (r: number) => `${Math.round(r * 100)} %`;
const ruleKey = (type: StockArticleType, audience: StockAudience | null | undefined) => `${type}:${audience ?? ""}`;

export default function StockAutopilot() {
  const client = useClient();
  const q = useQuery({ queryKey: ["stock-autopilot"], queryFn: () => client.getStockAutopilot() });
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/app/dressing" className="inline-flex items-center gap-1 hover:text-text"><Shirt className="size-3.5" aria-hidden />Dressing intelligent</Link>}
        title="Gestion de stock intelligente"
        description="Vos annonces remises en tête au bon moment, prix baissé quand un article dort, monté quand il est très demandé. Une règle par catégorie de votre dressing : une doudoune après 7 jours, un jean après 14."
        actions={<Link to="/app/gestion-stock/journal"><Button variant="secondary" icon={<History />}>Journal complet</Button></Link>}
      />
      <QueryBoundary query={q}>{(d) => <Editor overview={d} />}</QueryBoundary>
    </>
  );
}

function Editor({ overview }: { overview: StockAutopilotOverview }) {
  const client = useClient();
  const { mode } = useData();
  const session = useRequiredSession();
  const canEdit = can(session.role, "automations.write");
  const [s, setS] = useState<StockAutopilotSettings>(overview.settings);
  const [base, setBase] = useState(overview.republishAfterDays);
  const [tab, setTab] = useState<SettingsTab>("republish");
  useEffect(() => { setS(overview.settings); setBase(overview.republishAfterDays); }, [overview]);
  const dirty = JSON.stringify(s) !== JSON.stringify(overview.settings) || base !== overview.republishAfterDays;
  const invalidate = ["stock-autopilot", "stock-journal", "dressing", "nav-counts", "session"];
  const save = useAppMutation((next: StockAutopilotSettings) => client.updateStockAutopilot({ settings: next, republishAfterDays: base }), { invalidate, success: "Réglages enregistrés" });
  const run = useAppMutation(() => client.runStockAutopilot(), { invalidate, success: (r) => `Passage terminé : ${r.created} décision(s), ${r.waiting} en attente, ${r.skipped} écartée(s)` });
  const toggleAll = (on: boolean) => { const next = { ...s, enabled: on }; setS(next); save.mutate(next); };
  /** Les règles se sauvent tout de suite (bouton « + », suppression, suggestion) : pas d'oubli d'« Enregistrer ». */
  const saveRules = (byType: StockTypeRule[]) => { const next = { ...s, byType }; setS(next); save.mutate(next); };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <Switch className="min-w-0 flex-1" label="Gestion de stock intelligente" description="Chaque jour, Selio regarde vos annonces en ligne et décide quoi republier, baisser ou monter, selon vos règles." checked={s.enabled} onChange={toggleAll} disabled={!canEdit || save.isPending} onLabel="Activée" offLabel="Coupée" />
          <Button variant="secondary" icon={<Play />} onClick={() => run.mutate(undefined)} loading={run.isPending} disabled={!canEdit || !overview.settings.enabled}>Lancer un passage maintenant</Button>
        </div>
        {!overview.heavyActionsEnabled ? <Alert tone="info" className="mt-4" title="Rien n'est fait sur Vinted pour l'instant">{STOCK_HEAVY_WAITING}</Alert> : null}
        {mode === "demo" ? <p className="mt-3 text-sm text-text-muted">Démonstration : les décisions sont calculées sur les annonces de démonstration ; rien n'est publié.</p> : null}
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="À republier" value={overview.counts.toRepublish} hint={`sur ${overview.counts.listed} annonce(s) en ligne`} />
        <StatCard label="Prévues" value={overview.counts.planned} hint="heure fixée" tone="light" />
        <StatCard label="En attente" value={overview.counts.waiting} hint="action pas encore ouverte" tone="light" />
        <StatCard label="Faites (7 jours)" value={overview.counts.doneLast7Days} hint={overview.lastRunAt ? `dernier passage ${formatDateTime(overview.lastRunAt)}` : "aucun passage encore"} tone="light" />
      </div>

      {overview.missing.map((m) => (
        <Alert key={m.key} tone="warning" title={`Attention, vous n'avez pas réglé ${m.title}`}>
          {m.detail} Sans ce réglage, la gestion n'est pas optimale. <Link to={m.to} className="font-medium underline">Régler</Link>
        </Alert>
      ))}

      {/* Comptes concernés (sélecteur commun de l'Agent B) : seules leurs annonces sont republiées ou ajustées. */}
      <AccountScopeCard section="stock" />

      <Activity counts={overview.counts} />

      <RulesCard s={s} base={base} overview={overview} canEdit={canEdit} saving={save.isPending} onSave={saveRules} />

      <section aria-label="Réglages généraux">
        <h2 className="mb-3 text-lg font-bold text-text">Réglages généraux</h2>
        <Tabs<SettingsTab> value={tab} onChange={setTab} ariaLabel="Réglages généraux de la gestion de stock" items={[
          { value: "republish", label: "Republication" },
          { value: "drop", label: "Baisse de prix" },
          { value: "raise", label: "Hausse de prix" },
        ]} />
        <div className="mt-4">
          {tab === "republish" ? <RepublishTab s={s} setS={setS} base={base} setBase={setBase} overview={overview} canEdit={canEdit} /> : null}
          {tab === "drop" ? <DropTab s={s} setS={setS} overview={overview} canEdit={canEdit} /> : null}
          {tab === "raise" ? <RaiseTab s={s} setS={setS} overview={overview} canEdit={canEdit} /> : null}
        </div>
      </section>

      {canEdit ? (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-border bg-surface/95 p-3 shadow-md">
          {dirty ? <span className="text-sm font-semibold text-text">Modifications non enregistrées</span> : null}
          <Button variant="secondary" onClick={() => { setS(overview.settings); setBase(overview.republishAfterDays); }} disabled={!dirty}>Annuler</Button>
          <Button onClick={() => save.mutate(s)} loading={save.isPending} disabled={!dirty}>Enregistrer</Button>
        </div>
      ) : <p className="text-sm text-text-muted">Consultation : seuls le titulaire et les administrateurs modifient ces réglages.</p>}
    </div>
  );
}

/** Ce qui s'est passé et ce qui va se passer : Republié (faites), Prévu (heure fixée), En attente. */
function Activity({ counts }: { counts: StockAutopilotOverview["counts"] }) {
  const client = useClient();
  const [tab, setTab] = useState<ActivityTab>("done");
  const query: Record<ActivityTab, { status: StockEventStatus; kind?: "republish" }> = { done: { status: "done", kind: "republish" }, planned: { status: "planned" }, waiting: { status: "waiting" } };
  const q = useQuery({ queryKey: ["stock-journal", "activity", tab], queryFn: () => client.stockJournal({ ...query[tab], page: 1, pageSize: 10 }) });
  const empty: Record<ActivityTab, string> = {
    done: "Aucune annonce republiée pour l'instant.",
    planned: "Rien de prévu : les republications sont planifiées à chaque passage, selon vos règles.",
    waiting: "Rien en attente.",
  };
  return (
    <section aria-label="Activité de la gestion de stock">
      <Tabs<ActivityTab> value={tab} onChange={setTab} ariaLabel="Activité" items={[
        { value: "done", label: "Republié" },
        { value: "planned", label: "Prévu", count: counts.planned },
        { value: "waiting", label: "En attente", count: counts.waiting },
      ]} />
      <Card className="mt-3 p-0">
        <QueryBoundary query={q}>
          {(d) => d.items.length === 0 ? (
            <EmptyState title={empty[tab]} />
          ) : (
            <>
              <ul className="divide-y divide-border">{d.items.map((e) => <StockEventRow key={e.id} e={e} />)}</ul>
              {d.total > d.items.length ? <div className="border-t border-border px-4 py-3"><Link to={`/app/gestion-stock/journal?status=${query[tab].status}${query[tab].kind ? `&kind=${query[tab].kind}` : ""}`} className="text-sm font-semibold text-accent hover:underline">Voir les {d.total} dans le journal</Link></div> : null}
            </>
          )}
        </QueryBoundary>
      </Card>
    </section>
  );
}

interface TabProps { s: StockAutopilotSettings; setS: (s: StockAutopilotSettings) => void; overview: StockAutopilotOverview; canEdit: boolean }

function NumberField({ label, hint, value, onChange, min, max, suffix, disabled }: { label: string; hint?: string; value: number; onChange: (v: number) => void; min: number; max: number; suffix?: string; disabled?: boolean }) {
  return (
    <Field label={label} hint={hint}>
      {(p) => <Input id={p.id} aria-describedby={p.describedBy} type="number" min={min} max={max} value={value} suffix={suffix} onChange={(e) => onChange(Math.max(min, Math.min(max, Math.round(Number(e.target.value) || min))))} disabled={disabled} />}
    </Field>
  );
}

function RepublishTab({ s, setS, base, setBase, overview, canEdit }: TabProps & { base: number; setBase: (n: number) => void }) {
  const r = s.republish;
  const set = (patch: Partial<StockAutopilotSettings["republish"]>) => setS({ ...s, republish: { ...r, ...patch } });
  const m = r.manual;
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Toggle label="Republier automatiquement" description="Une annonce en ligne depuis le délai choisi est remise en tête des nouveautés, avec une variante prête (titre, couverture) du Dressing." checked={r.enabled} onChange={(v) => set({ enabled: v })} disabled={!canEdit} />
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          <NumberField label="Republier après" hint="Délai général, aussi utilisé par le Dressing (par catégorie : « Règles par catégorie »)." value={base} min={1} max={90} suffix="jours" onChange={setBase} disabled={!canEdit} />
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-medium text-text">Quand republier</p>
            <Segmented<"recipe" | "manual"> value={r.mode} onChange={(v) => set({ mode: v })} ariaLabel="Mode de republication" items={[{ value: "recipe", label: "Republication préfaite (recette)" }, { value: "manual", label: "Calendrier manuel" }]} />
            <p className="mt-1.5 text-xs text-text-muted">Garde-fous fixes : 20 republications par jour au plus, 10 minutes au moins entre deux, aux heures actives.</p>
          </div>
        </div>
      </Card>
      {r.mode === "recipe" ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {overview.recipes.map((rv) => <RecipeCard key={rv.id} recipe={rv} selected={r.recipeId === rv.id} onSelect={() => set({ recipeId: rv.id })} item={overview.sampleItem} canEdit={canEdit} />)}
        </div>
      ) : (
        <Card>
          <h2 className="text-md font-semibold">Calendrier manuel</h2>
          <div className="mt-3 grid gap-4 sm:grid-cols-4">
            <Field label="Fréquence">{(p) => <Select id={p.id} value={m.frequency} onChange={(e) => set({ manual: { ...m, frequency: e.target.value as typeof m.frequency } })} disabled={!canEdit}><option value="weekly">Chaque semaine</option><option value="every_n_days">Tous les N jours</option></Select>}</Field>
            {m.frequency === "weekly"
              ? <Field label="Jour">{(p) => <Select id={p.id} value={String(m.weekday)} onChange={(e) => set({ manual: { ...m, weekday: Number(e.target.value) } })} disabled={!canEdit}>{WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</Select>}</Field>
              : <NumberField label="Tous les" value={m.everyDays} min={1} max={30} suffix="jours" onChange={(v) => set({ manual: { ...m, everyDays: v } })} disabled={!canEdit} />}
            <Field label="À partir de">{(p) => <Select id={p.id} value={String(m.hour)} onChange={(e) => set({ manual: { ...m, hour: Number(e.target.value) } })} disabled={!canEdit}>{Array.from({ length: 17 }, (_, i) => i + 6).map((h) => <option key={h} value={h}>{h} h</option>)}</Select>}</Field>
            <NumberField label="Au plus par jour" value={m.maxPerDay} min={1} max={20} onChange={(v) => set({ manual: { ...m, maxPerDay: v } })} disabled={!canEdit} />
          </div>
          <p className="mt-2 text-xs text-text-muted">Les annonces dues sont republiées sur 2 heures, 15 minutes entre deux, les plus anciennes d'abord.</p>
        </Card>
      )}
    </div>
  );
}

const EXAMPLE_ITEM: InventoryItem = inventoryItem.parse({
  id: "exemple", orgId: "exemple", title: "Pull en laine col rond", description: "Pull en laine, très bon état.", brand: "Marque", size: "M", category: "women", condition: "very_good",
  listedPriceCents: 2500, floorPriceCents: 1800, status: "listed", listingStats: { views: 42, favorites: 3, offers: 0, updatedAt: null },
  listedAt: new Date(Date.now() - 12 * 86_400_000).toISOString(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
});

function MiniCard({ label, cover, title, price, sub, stats, fresh }: { label: string; cover?: string; title: string; price: number | null; sub: string; stats: { views: number; favorites: number }; fresh?: boolean }) {
  return (
    <div className="min-w-0 flex-1">
      <p className="mb-1 text-xs font-semibold tracking-wide text-text-muted uppercase">{label}</p>
      <div className={cn("overflow-hidden rounded-lg border bg-surface", fresh ? "border-accent" : "border-border")}>
        <div className="relative aspect-[4/5] bg-surface-muted">
          {cover ? <img src={cover} alt="" className="size-full object-cover" /> : <div className="flex size-full items-center justify-center text-text-subtle"><Images className="size-6" aria-hidden /></div>}
          {fresh ? <span className="absolute top-2 left-2 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">Nouveau</span> : null}
        </div>
        <div className="p-2">
          <p className="line-clamp-2 text-xs font-medium text-text">{title}</p>
          <p className="num text-sm font-semibold">{price !== null ? formatCents(price) : "—"}</p>
          <p className="text-[11px] text-text-muted">{sub}</p>
          <p className="num mt-1 flex gap-2 text-[11px] text-text-muted"><span className="inline-flex items-center gap-0.5"><Eye className="size-3" aria-hidden />{stats.views}</span><span className="inline-flex items-center gap-0.5"><Heart className="size-3" aria-hidden />{stats.favorites}</span></p>
        </div>
      </div>
    </div>
  );
}

/** Recette : réglages, ce qui l'appuie (nos données ou réglage recommandé), aperçu avant / après sur un article. */
function RecipeCard({ recipe, selected, onSelect, item, canEdit }: { recipe: RepublishRecipeView; selected: boolean; onSelect: () => void; item: InventoryItem | null; canEdit: boolean }) {
  const shown = item ?? EXAMPLE_ITEM;
  const preview = useMemo(() => {
    const rec = recipeById(recipe.id);
    const variant = republicationPlan(shown, { now: new Date() }).next;
    const coverIdx = rec.rotatePhotos && variant ? variant.photoOrder[0] ?? 0 : 0;
    return {
      beforeCover: shown.photos[0]?.url, afterCover: shown.photos[coverIdx]?.url,
      afterTitle: rec.refreshTitle && variant ? variant.title : shown.title,
      afterPrice: recipePrice(shown.listedPriceCents, shown.floorPriceCents, rec.priceAdjustRate),
      days: daysOnline(shown, new Date()) ?? 0,
    };
  }, [recipe.id, shown]);
  return (
    <Card className={cn(selected && "ring-2 ring-accent")}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-md font-semibold text-text">{recipe.name}</h3>
          <p className="text-sm text-text-muted">{recipe.summary}</p>
        </div>
        {recipe.evidence === "data" ? <Tag accent>Les meilleurs réglages selon nos données</Tag> : <Tag>Réglages recommandés</Tag>}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-text-muted">
        <li className="col-span-2 flex items-center gap-1"><CalendarClock className="size-3.5" aria-hidden />{recipe.windowsLabel}</li>
        <li>{recipe.spacingMinutes} min entre deux</li>
        <li>{recipe.maxPerDay} par jour au plus</li>
        <li>{recipe.orderLabel}</li>
        <li>{recipe.priceAdjustRate ? `Prix ${pct(recipe.priceAdjustRate)} (plancher respecté)` : "Prix inchangé"}</li>
        <li>{recipe.refreshTitle ? "Nouveau titre" : "Titre inchangé"} · {recipe.rotatePhotos ? "nouvelle couverture" : "mêmes photos"}</li>
      </ul>
      <p className="mt-2 text-xs text-text-muted">{recipe.evidenceNote}</p>
      <div className="mt-3 flex items-start gap-3">
        <MiniCard label="Avant" cover={preview.beforeCover} title={shown.title} price={shown.listedPriceCents} sub={`En ligne depuis ${preview.days} j`} stats={{ views: shown.listingStats.views, favorites: shown.listingStats.favorites }} />
        <MiniCard label="Après" cover={preview.afterCover} title={preview.afterTitle} price={preview.afterPrice} sub="À l'instant, en tête des nouveautés" stats={{ views: 0, favorites: 0 }} fresh />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-muted">{item ? "Aperçu avec votre article" : <><Tag>Exemple</Tag> article fictif</>} · {recipe.planHint}</span>
        <Button size="sm" variant={selected ? "accent" : "secondary"} icon={<RefreshCcw />} onClick={onSelect} disabled={!canEdit || selected}>{selected ? "Recette choisie" : "Choisir"}</Button>
      </div>
    </Card>
  );
}

function DropTab({ s, setS, overview, canEdit }: TabProps) {
  const d = s.priceDrop;
  const set = (patch: Partial<typeof d>) => setS({ ...s, priceDrop: { ...d, ...patch } });
  return (
    <Card>
      <Toggle label={<span className="inline-flex items-center gap-1.5"><ArrowDownRight className="size-4 text-text-muted" aria-hidden />Baisser le prix d'une annonce qui dort</span>} description="Sans offre et avec peu de favoris depuis le délai choisi (depuis la mise en vente ou le dernier changement de prix), le prix baisse d'un pas. Jamais sous le prix plancher, jamais sans plancher, jamais sous le bas des ventes comparables." checked={d.enabled} onChange={(v) => set({ enabled: v })} disabled={!canEdit} />
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <NumberField label="Après" value={d.afterDays} min={1} max={180} suffix="jours sans activité" onChange={(v) => set({ afterDays: v })} disabled={!canEdit} />
        <NumberField label="Pas de baisse" value={Math.round(d.rate * 100)} min={1} max={30} suffix="%" onChange={(v) => set({ rate: v / 100 })} disabled={!canEdit} />
        <NumberField label="« Sans activité » : favoris au plus" value={d.maxFavorites} min={0} max={100} onChange={(v) => set({ maxFavorites: v })} disabled={!canEdit} />
      </div>
      <Alert tone="info" className="mt-4" title="Sur quelles données ?">{overview.priceNotice}</Alert>
    </Card>
  );
}

function RaiseTab({ s, setS, overview, canEdit }: TabProps) {
  const r = s.priceRaise;
  const set = (patch: Partial<typeof r>) => setS({ ...s, priceRaise: { ...r, ...patch } });
  return (
    <Card>
      <Toggle label={<span className="inline-flex items-center gap-1.5"><ArrowUpRight className="size-4 text-text-muted" aria-hidden />Monter le prix d'une annonce très demandée</span>} description="Beaucoup de favoris ou de vues et aucune offre : le prix monte d'un pas, plafonné par la hausse totale choisie et par le haut de la fourchette du marché. Aucune hausse sans référence de marché." checked={r.enabled} onChange={(v) => set({ enabled: v })} disabled={!canEdit} />
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <NumberField label="Favoris à partir de" value={r.minFavorites} min={1} max={500} onChange={(v) => set({ minFavorites: v })} disabled={!canEdit} />
        <NumberField label="Ou vues à partir de" value={r.minViews} min={10} max={100000} onChange={(v) => set({ minViews: v })} disabled={!canEdit} />
        <NumberField label="En ligne depuis au moins" value={r.minDaysOnline} min={1} max={60} suffix="jours" onChange={(v) => set({ minDaysOnline: v })} disabled={!canEdit} />
        <NumberField label="Pas de hausse" value={Math.round(r.rate * 100)} min={1} max={20} suffix="%" onChange={(v) => set({ rate: v / 100 })} disabled={!canEdit} />
        <NumberField label="Hausse totale au plus" value={Math.round(r.maxTotalRate * 100)} min={1} max={50} suffix="%" onChange={(v) => set({ maxTotalRate: v / 100 })} disabled={!canEdit} />
        <NumberField label="Entre deux hausses" value={r.everyDays} min={1} max={60} suffix="jours" onChange={(v) => set({ everyDays: v })} disabled={!canEdit} />
      </div>
      <Alert tone="info" className="mt-4" title="Sur quelles données ?">{overview.priceNotice}</Alert>
    </Card>
  );
}


/** Règles par catégorie : seulement les catégories du dressing (homme et femme séparés), créées avec « + ». */
function RulesCard({ s, base, overview, canEdit, saving, onSave }: { s: StockAutopilotSettings; base: number; overview: StockAutopilotOverview; canEdit: boolean; saving: boolean; onSave: (byType: StockTypeRule[]) => void }) {
  const [adding, setAdding] = useState<StockTypeRow | "pick" | null>(null);
  const rows = new Map(overview.types.map((t) => [ruleKey(t.type, t.audience), t]));
  const rules = s.byType;
  const has = (type: StockArticleType, audience: StockAudience | null) => rules.some((r) => r.type === type && (r.audience ?? null) === audience);
  // Catégories présentes dans le dressing (au moins une annonce en ligne) et pas encore réglées.
  const available = overview.types.filter((t) => t.listed > 0 && !has(t.type, t.audience));
  // Republications préfaites : une suggestion par catégorie du dressing sans règle, d'après la saison et le type.
  const suggestions = available.slice(0, 4);
  const remove = (r: StockTypeRule) => onSave(rules.filter((x) => !(x.type === r.type && (x.audience ?? null) === (r.audience ?? null))));
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-text">Règles par catégorie</h2>
          <p className="mt-1 text-sm text-text-muted">Une doudoune ne se republie pas au rythme d'un t-shirt. Sans règle, une catégorie suit les réglages généraux (republier après {base} j).</p>
        </div>
        {canEdit ? <Button variant="accent" icon={<Plus />} onClick={() => setAdding("pick")} disabled={available.length === 0 || saving} data-testid="stock-rule-add">Nouvelle règle</Button> : null}
      </div>

      {rules.length === 0 ? (
        <p className="mt-4 rounded-lg border border-dashed border-border-strong p-4 text-base text-text">Aucune règle pour l'instant : touchez <span className="font-bold">« + Nouvelle règle »</span> ou prenez une suggestion ci-dessous.</p>
      ) : (
        <ul className="mt-4 grid gap-3 md:grid-cols-2" aria-label="Règles enregistrées">
          {rules.map((r) => {
            const row = rows.get(ruleKey(r.type, r.audience));
            return (
              <li key={ruleKey(r.type, r.audience)} className="flex items-start justify-between gap-3 rounded-lg border border-border-strong p-4" data-testid="stock-rule">
                <div className="min-w-0">
                  <p className="text-md font-bold text-text">{stockRuleLabel(r.type, r.audience)}</p>
                  <p className="mt-0.5 text-base text-text">Republier après <span className="num font-bold">{r.republishAfterDays ?? base} jours</span></p>
                  <p className="text-sm text-text-muted">
                    {r.dropRate != null || r.dropAfterDays != null ? `Baisse de ${pct(r.dropRate ?? s.priceDrop.rate)} après ${r.dropAfterDays ?? s.priceDrop.afterDays} j sans activité` : "Baisse : réglage général"}
                    {" · "}{r.raise == null ? "Hausse : réglage général" : r.raise ? "Hausse si très demandé" : "Jamais de hausse"}
                  </p>
                  {row ? <p className="num mt-1 text-sm text-text-muted">{row.listed} en ligne · <span className="font-semibold text-text">{row.due} à republier</span></p> : <p className="mt-1 text-sm text-text-muted">Plus aucune annonce de cette catégorie en ligne.</p>}
                </div>
                {canEdit ? (
                  <div className="flex shrink-0 gap-1">
                    {row ? <Button size="sm" variant="secondary" onClick={() => setAdding(row)}>Modifier</Button> : null}
                    <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={() => remove(r)} aria-label={`Supprimer la règle ${stockRuleLabel(r.type, r.audience)}`} disabled={saving} />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && suggestions.length > 0 ? (
        <div className="mt-5 rounded-lg bg-surface-muted p-4">
          <p className="flex items-center gap-1.5 text-base font-bold text-text"><Sparkles className="size-4 text-gold-text" aria-hidden />Republications préfaites suggérées</p>
          <p className="mt-0.5 text-sm text-text-muted">D'après les catégories de votre dressing : les pièces de saison tournent plus vite.</p>
          <ul className="mt-3 flex flex-col gap-2">
            {suggestions.map((t) => (
              <li key={ruleKey(t.type, t.audience)} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2">
                <span className="text-base text-text"><span className="font-bold">{t.label}</span> : republier après <span className="num font-bold">{SUGGESTED_REPUBLISH_DAYS[t.type]} jours</span> <span className="num text-sm text-text-muted">({t.listed} en ligne)</span></span>
                <Button size="sm" variant="secondary" icon={<Plus />} disabled={saving} onClick={() => onSave([...rules, { type: t.type, audience: t.audience, republishAfterDays: SUGGESTED_REPUBLISH_DAYS[t.type], dropAfterDays: null, dropRate: null, raise: null }])}>Ajouter</Button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-4 flex items-center gap-1.5 text-sm text-text-muted"><LineChart className="size-4" aria-hidden />Les baisses et hausses suivent les ventes comparables relevées par <Link to="/track" className="font-semibold text-accent hover:underline">Selio Track</Link>. Jamais sous votre prix plancher.</p>

      {adding ? (
        <RuleDialog
          rows={adding === "pick" ? available : [adding]}
          existing={adding === "pick" ? null : rules.find((r) => r.type === adding.type && (r.audience ?? null) === adding.audience) ?? null}
          base={base}
          s={s}
          saving={saving}
          onClose={() => setAdding(null)}
          onSave={(rule) => {
            const others = rules.filter((x) => !(x.type === rule.type && (x.audience ?? null) === (rule.audience ?? null)));
            onSave([...others, rule]);
            setAdding(null);
          }}
        />
      ) : null}
    </Card>
  );
}

/** Créer ou modifier une règle : catégorie du dressing, délai de republication, baisse et hausse de prix. */
function RuleDialog({ rows, existing, base, s, saving, onClose, onSave }: { rows: StockTypeRow[]; existing: StockTypeRule | null; base: number; s: StockAutopilotSettings; saving: boolean; onClose: () => void; onSave: (r: StockTypeRule) => void }) {
  const [key, setKey] = useState(rows[0] ? ruleKey(rows[0].type, rows[0].audience) : "");
  const row = rows.find((r) => ruleKey(r.type, r.audience) === key) ?? null;
  const [days, setDays] = useState<number>(existing?.republishAfterDays ?? (row ? SUGGESTED_REPUBLISH_DAYS[row.type] : base));
  const [drop, setDrop] = useState<"general" | "custom">(existing?.dropRate != null || existing?.dropAfterDays != null ? "custom" : "general");
  const [dropDays, setDropDays] = useState(existing?.dropAfterDays ?? s.priceDrop.afterDays);
  const [dropRate, setDropRate] = useState(Math.round((existing?.dropRate ?? s.priceDrop.rate) * 100));
  const [raise, setRaise] = useState<"" | "on" | "off">(existing?.raise == null ? "" : existing.raise ? "on" : "off");
  const clamp = (v: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(v)) || min));
  return (
    <Dialog
      open
      onClose={onClose}
      title={existing ? `Modifier la règle ${row?.label ?? ""}` : "Nouvelle règle"}
      description="Choisissez une catégorie de votre dressing et quand la republier."
      footer={<>
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button variant="accent" loading={saving} disabled={!row} onClick={() => row && onSave({ type: row.type, audience: row.audience, republishAfterDays: days, dropAfterDays: drop === "custom" ? dropDays : null, dropRate: drop === "custom" ? dropRate / 100 : null, raise: raise === "" ? null : raise === "on" })}>Enregistrer la règle</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <Field label="Catégorie (de votre dressing)" hint="Homme et femme sont séparés. Seules les catégories de vos annonces en ligne sont proposées.">
          {(p) => (
            <Select id={p.id} aria-describedby={p.describedBy} value={key} disabled={rows.length < 2} onChange={(e) => { setKey(e.target.value); const r = rows.find((x) => ruleKey(x.type, x.audience) === e.target.value); if (r && !existing) setDays(SUGGESTED_REPUBLISH_DAYS[r.type]); }} data-testid="stock-rule-category">
              {rows.map((r) => <option key={ruleKey(r.type, r.audience)} value={ruleKey(r.type, r.audience)}>{r.label} · {r.listed} en ligne</option>)}
            </Select>
          )}
        </Field>
        <Field label="Republier après" hint={row ? `Suggestion pour ${row.label.toLowerCase()} : ${SUGGESTED_REPUBLISH_DAYS[row.type]} jours.` : undefined}>
          {(p) => <Input id={p.id} aria-describedby={p.describedBy} type="number" min={1} max={90} suffix="jours" value={days} onChange={(e) => setDays(clamp(e.target.value, 1, 90))} data-testid="stock-rule-days" />}
        </Field>
        <div>
          <p className="mb-1.5 text-sm font-medium text-text">Baisse de prix <span className="font-normal text-text-muted">(facultatif)</span></p>
          <Segmented<"general" | "custom"> ariaLabel="Baisse de prix" value={drop} onChange={setDrop} items={[{ value: "general", label: `Générale (−${pct(s.priceDrop.rate)} après ${s.priceDrop.afterDays} j)` }, { value: "custom", label: "Propre à la catégorie" }]} />
          {drop === "custom" ? (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Après">{(p) => <Input id={p.id} type="number" min={1} max={180} suffix="jours sans activité" value={dropDays} onChange={(e) => setDropDays(clamp(e.target.value, 1, 180))} />}</Field>
              <Field label="Baisse de">{(p) => <Input id={p.id} type="number" min={1} max={30} suffix="%" value={dropRate} onChange={(e) => setDropRate(clamp(e.target.value, 1, 30))} />}</Field>
            </div>
          ) : null}
        </div>
        <Field label="Hausse de prix si très demandé (facultatif)">
          {(p) => <Select id={p.id} value={raise} onChange={(e) => setRaise(e.target.value as "" | "on" | "off")}><option value="">Réglage général ({s.priceRaise.enabled ? "oui" : "non"})</option><option value="on">Oui</option><option value="off">Non</option></Select>}
        </Field>
      </div>
    </Dialog>
  );
}
