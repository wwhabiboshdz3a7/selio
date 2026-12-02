import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownRight, ArrowUpRight, CalendarClock, Eye, Heart, History, Images, Play, Plus, RefreshCcw, Shirt, Trash2 } from "lucide-react";
import {
  STOCK_ARTICLE_TYPES, STOCK_ARTICLE_TYPE_LABELS, STOCK_HEAVY_WAITING, inventoryItem,
  type InventoryItem, type RepublishRecipeView, type StockArticleType, type StockAutopilotOverview, type StockAutopilotSettings, type StockTypeRule,
} from "@selio/contracts";
import { can, daysOnline, recipeById, recipePrice, republicationPlan } from "@selio/domain";
import { Alert, Button, Card, Field, Input, PageHeader, Segmented, Select, StatStrip, StatusBadge, Tabs, Tag, Toggle, cn, formatCents, formatDateTime } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";

/**
 * Gestion de stock intelligente (fille du Dressing intelligent) : interrupteur général, Republication (8 recettes
 * ou calendrier manuel), Baisse de prix, Hausse de prix, réglages par type d'article, et lien vers le journal.
 * Rien n'est fait sur Vinted tant que les actions lourdes ne sont pas ouvertes par le serveur : les décisions
 * restent « En attente » dans le journal.
 */

type Tab = "republish" | "drop" | "raise" | "types";
const WEEKDAYS = ["Dimanche", "Lundi", "Mardi", "Mercredi", "Jeudi", "Vendredi", "Samedi"];
const pct = (r: number) => `${Math.round(r * 100)} %`;

export default function StockAutopilot() {
  const client = useClient();
  const q = useQuery({ queryKey: ["stock-autopilot"], queryFn: () => client.getStockAutopilot() });
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/app/dressing" className="inline-flex items-center gap-1 hover:text-text"><Shirt className="size-3.5" aria-hidden />Dressing intelligent</Link>}
        title="Gestion de stock intelligente"
        description="Vos annonces suivies chaque jour : remises en tête des nouveautés au bon moment, prix baissé quand un article dort, monté quand il est très demandé. Réglez chaque catégorie de votre dressing (une doudoune après 7 jours, un jean après 14) ; tout est noté dans le journal."
        actions={<Link to="/app/gestion-stock/journal"><Button variant="secondary" icon={<History />}>Journal</Button></Link>}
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
  const [tab, setTab] = useState<Tab>("republish");
  useEffect(() => { setS(overview.settings); setBase(overview.republishAfterDays); }, [overview]);
  const dirty = JSON.stringify(s) !== JSON.stringify(overview.settings) || base !== overview.republishAfterDays;
  const invalidate = ["stock-autopilot", "stock-journal", "dressing", "nav-counts", "session"];
  const save = useAppMutation((next: StockAutopilotSettings) => client.updateStockAutopilot({ settings: next, republishAfterDays: base }), { invalidate, success: "Réglages enregistrés" });
  const run = useAppMutation(() => client.runStockAutopilot(), { invalidate, success: (r) => `Passage terminé : ${r.created} décision(s), ${r.waiting} en attente, ${r.skipped} écartée(s)` });
  const toggleAll = (on: boolean) => { const next = { ...s, enabled: on }; setS(next); save.mutate(next); };

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <Toggle className="min-w-0 flex-1" label={<span className="text-md font-semibold">Gestion de stock intelligente {s.enabled ? "activée" : "coupée"}</span>} description="Chaque jour, Selio examine vos annonces en ligne et décide quoi republier, baisser ou monter, selon vos réglages ci-dessous." checked={s.enabled} onChange={toggleAll} disabled={!canEdit || save.isPending} />
          <Button variant="secondary" icon={<Play />} onClick={() => run.mutate(undefined)} loading={run.isPending} disabled={!canEdit || !overview.settings.enabled}>Lancer un passage maintenant</Button>
        </div>
        {!overview.heavyActionsEnabled ? <Alert tone="info" className="mt-4" title="Rien n'est fait sur Vinted pour l'instant">{STOCK_HEAVY_WAITING}</Alert> : null}
        {mode === "demo" ? <p className="mt-3 text-xs text-text-muted">Démonstration : les décisions sont calculées sur les annonces de démonstration ; rien n'est publié.</p> : null}
        <StatStrip className="mt-4 grid-cols-2 lg:grid-cols-4" items={[
          { label: "À republier", value: overview.counts.toRepublish, sub: <>sur {overview.counts.listed} annonce(s) en ligne</> },
          { label: "Prévues", value: overview.counts.planned, sub: "heure fixée" },
          { label: "En attente", value: overview.counts.waiting, sub: "action lourde pas encore ouverte" },
          { label: "Faites (7 jours)", value: overview.counts.doneLast7Days, sub: overview.lastRunAt ? <>dernier passage {formatDateTime(overview.lastRunAt)}</> : "aucun passage encore" },
        ]} />
      </Card>

      {overview.missing.map((m) => (
        <Alert key={m.key} tone="warning" title={`Attention, vous n'avez pas réglé ${m.title}`}>
          {m.detail} Sans ce réglage, la gestion n'est pas optimale. <Link to={m.to} className="font-medium underline">Régler</Link>
        </Alert>
      ))}

      <div>
        <Tabs<Tab> value={tab} onChange={setTab} ariaLabel="Réglages de la gestion de stock" items={[
          { value: "republish", label: "Republication" },
          { value: "drop", label: "Baisse de prix" },
          { value: "raise", label: "Hausse de prix" },
          { value: "types", label: "Par catégorie", count: s.byType.length },
        ]} />
        <div className="mt-4">
          {tab === "republish" ? <RepublishTab s={s} setS={setS} base={base} setBase={setBase} overview={overview} canEdit={canEdit} /> : null}
          {tab === "drop" ? <DropTab s={s} setS={setS} overview={overview} canEdit={canEdit} /> : null}
          {tab === "raise" ? <RaiseTab s={s} setS={setS} overview={overview} canEdit={canEdit} /> : null}
          {tab === "types" ? <TypesTab s={s} setS={setS} base={base} overview={overview} canEdit={canEdit} /> : null}
        </div>
      </div>

      {canEdit ? (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-3 rounded-lg border border-border bg-surface/95 p-3 shadow-md">
          {dirty ? <span className="text-sm text-text-muted">Modifications non enregistrées</span> : null}
          <Button variant="secondary" onClick={() => { setS(overview.settings); setBase(overview.republishAfterDays); }} disabled={!dirty}>Annuler</Button>
          <Button onClick={() => save.mutate(s)} loading={save.isPending} disabled={!dirty}>Enregistrer</Button>
        </div>
      ) : <p className="text-sm text-text-muted">Consultation : seuls le titulaire et les administrateurs modifient ces réglages.</p>}
    </div>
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
          <NumberField label="Republier après" hint="Délai général, aussi utilisé par le Dressing (par catégorie : onglet « Par catégorie »)." value={base} min={1} max={90} suffix="jours" onChange={setBase} disabled={!canEdit} />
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

function TypesTab({ s, setS, base, overview, canEdit }: TabProps & { base: number }) {
  const [adding, setAdding] = useState<StockArticleType | "">("");
  const rules = new Map(s.byType.map((r) => [r.type, r]));
  const rows = [...new Set([...overview.types.map((t) => t.type), ...s.byType.map((t) => t.type)])].sort((a, b) => STOCK_ARTICLE_TYPES.indexOf(a) - STOCK_ARTICLE_TYPES.indexOf(b));
  const counts = new Map(overview.types.map((t) => [t.type, t]));
  const upsert = (type: StockArticleType, patch: Partial<StockTypeRule>) => {
    const cur = rules.get(type) ?? { type, republishAfterDays: null, dropAfterDays: null, dropRate: null, raise: null };
    const next = { ...cur, ...patch };
    const empty = next.republishAfterDays === null && next.dropAfterDays === null && next.dropRate === null && next.raise === null;
    setS({ ...s, byType: empty ? s.byType.filter((r) => r.type !== type) : rules.has(type) ? s.byType.map((r) => (r.type === type ? next : r)) : [...s.byType, next] });
  };
  // « + » : d'abord les catégories réellement présentes dans le dressing (avec leur nombre d'annonces), puis les autres.
  const inDressing = STOCK_ARTICLE_TYPES.filter((t) => !rules.has(t) && (counts.get(t)?.listed ?? 0) > 0);
  const others = STOCK_ARTICLE_TYPES.filter((t) => !rules.has(t) && !inDressing.includes(t));
  const num = (v: string, scale = 1) => (v.trim() === "" ? null : Math.max(1, Math.round(Number(v))) / scale);
  return (
    <Card>
      <h2 className="text-md font-semibold">Réglages par catégorie de votre dressing</h2>
      <p className="mt-1 text-sm text-text-muted">Une doudoune ne se republie pas au rythme d'un t-shirt. Une case vide reprend le réglage général ({base} j ; baisse après {s.priceDrop.afterDays} j, −{pct(s.priceDrop.rate)} ; hausse {s.priceRaise.enabled ? "oui" : "non"}). Le type est lu dans le titre (doudoune, jogging, pull…), sinon dans la catégorie.</p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm" aria-label="Réglages par type d'article">
          <thead><tr className="border-b border-border text-left">{["Type d'article", "Republier après", "Baisse", "Hausse", ""].map((h) => <th key={h} className="th-label px-2 py-2">{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((type) => {
              const r = rules.get(type);
              const c = counts.get(type);
              return (
                <tr key={type} className="border-b border-border last:border-0">
                  <td className="px-2 py-2"><span className="font-medium text-text">{STOCK_ARTICLE_TYPE_LABELS[type]}</span>{c ? <span className="num block text-xs text-text-muted">{c.listed} en ligne · {c.due} à republier</span> : null}</td>
                  <td className="px-2 py-2"><Input aria-label={`Republier après (${STOCK_ARTICLE_TYPE_LABELS[type]})`} type="number" min={1} max={90} placeholder={String(base)} suffix="j" value={r?.republishAfterDays ?? ""} onChange={(e) => upsert(type, { republishAfterDays: num(e.target.value) })} disabled={!canEdit} className="w-24" /></td>
                  <td className="px-2 py-2"><div className="flex gap-1.5">
                    <Input aria-label={`Baisse après (${STOCK_ARTICLE_TYPE_LABELS[type]})`} type="number" min={1} max={180} placeholder={String(s.priceDrop.afterDays)} suffix="j" value={r?.dropAfterDays ?? ""} onChange={(e) => upsert(type, { dropAfterDays: num(e.target.value) })} disabled={!canEdit} className="w-24" />
                    <Input aria-label={`Pas de baisse (${STOCK_ARTICLE_TYPE_LABELS[type]})`} type="number" min={1} max={30} placeholder={String(Math.round(s.priceDrop.rate * 100))} suffix="%" value={r?.dropRate != null ? Math.round(r.dropRate * 100) : ""} onChange={(e) => upsert(type, { dropRate: num(e.target.value, 100) })} disabled={!canEdit} className="w-20" />
                  </div></td>
                  <td className="px-2 py-2"><Select aria-label={`Hausse (${STOCK_ARTICLE_TYPE_LABELS[type]})`} value={r?.raise == null ? "" : r.raise ? "on" : "off"} onChange={(e) => upsert(type, { raise: e.target.value === "" ? null : e.target.value === "on" })} disabled={!canEdit} className="w-auto"><option value="">Général</option><option value="on">Oui</option><option value="off">Non</option></Select></td>
                  <td className="px-2 py-2 text-right">{r ? <Button size="sm" variant="ghost" icon={<Trash2 />} onClick={() => setS({ ...s, byType: s.byType.filter((x) => x.type !== type) })} disabled={!canEdit} aria-label={`Revenir au réglage général pour ${STOCK_ARTICLE_TYPE_LABELS[type]}`}>Général</Button> : <StatusBadge tone="muted">Général</StatusBadge>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {canEdit ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <Field label="Ajouter une catégorie">{(p) => (
            <Select id={p.id} value={adding} onChange={(e) => setAdding(e.target.value as StockArticleType | "")} className="w-auto" data-testid="stock-type-add">
              <option value="">Choisir…</option>
              {inDressing.length ? <optgroup label="Dans votre dressing">{inDressing.map((t) => <option key={t} value={t}>{STOCK_ARTICLE_TYPE_LABELS[t]} · {counts.get(t)?.listed ?? 0} en ligne</option>)}</optgroup> : null}
              <optgroup label={inDressing.length ? "Autres catégories" : "Catégories"}>{others.map((t) => <option key={t} value={t}>{STOCK_ARTICLE_TYPE_LABELS[t]}</option>)}</optgroup>
            </Select>
          )}</Field>
          <Button variant="secondary" icon={<Plus />} disabled={!adding} onClick={() => { if (adding) { upsert(adding, { republishAfterDays: base }); setAdding(""); } }}>Ajouter</Button>
        </div>
      ) : null}
    </Card>
  );
}
