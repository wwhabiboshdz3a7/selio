import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarClock, Eye, Heart, History, Images, LineChart, Play, Plus, Shirt, Sparkles, Trash2 } from "lucide-react";
import {
  STOCK_ARTICLE_TYPES, VINTED_PRICE_CHANGES_OPEN, inventoryItem, stockRuleLabel,
  type InventoryItem, type RepublishRecipeView, type StockArticleType, type StockAudience, type StockAutopilotOverview, type StockAutopilotSettings, type StockEventStatus, type StockTypeRow, type StockTypeRule,
} from "@selio/contracts";
import { SUGGESTED_REPUBLISH_DAYS, can, daysOnline, recipeById, recipePrice, republicationPlan } from "@selio/domain";
import { Alert, Button, Card, Dialog, EmptyState, Field, Input, PageHeader, Segmented, Select, StatCard, Switch, Tabs, Tag, Toggle, cn, formatCents, formatDateTime } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { MotionVideoButton } from "../../components/motion-video";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { StockEventRow } from "./stock/StockEventRow";
import { AccountScopeCard } from "../components/account-select";

/**
 * Gestion de stock intelligente (fille du Dressing intelligent) :
 * - en haut, ce qui se passe : onglets Republié / Prévu / En attente (type d'article, titre, délai, prix) ;
 * - les règles par catégorie du dressing (homme et femme séparés), créées avec « + », et les suggestions ;
 * - les réglages généraux : les 4 meilleurs moments de la journée pour republier, et la hausse de prix (offre Agence).
 *   Plus de calendrier manuel, de délai général ni de « relance avec petit prix » (retour d'Ibrahim, D83) : les
 *   règles par catégorie disent quand republier, l'algorithme dit à quel moment de la journée.
 */

type SettingsTab = "republish" | "raise";
type ActivityTab = "done" | "planned" | "waiting";
type ActivityKind = "republish" | "price_raise";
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
        description={VINTED_PRICE_CHANGES_OPEN ? "Selio remet vos annonces en tête des nouveautés au bon moment, et peut monter le prix d'un article très demandé. Vous choisissez, par catégorie de votre dressing, après combien de jours republier." : "Selio remet vos annonces en tête des nouveautés au bon moment. Vous choisissez, par catégorie de votre dressing, après combien de jours republier. Selio ne touche jamais au prix d'une annonce en ligne : seule la copie republiée peut partir au prix décidé par l'IA, si vous le laissez activé."}
        actions={<><MotionVideoButton id="gestion-stock" /><Link to="/app/gestion-stock/journal"><Button variant="secondary" icon={<History />}>Journal complet</Button></Link></>}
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
          <Switch className="min-w-0 flex-1 basis-full sm:basis-0" label="Gestion de stock intelligente" description="Chaque jour, Selio regarde vos annonces en ligne et décide quoi republier, et quand, selon vos règles." checked={s.enabled} onChange={toggleAll} disabled={!canEdit || save.isPending} onLabel="Activée" offLabel="Désactivée" />
          <Button variant="secondary" icon={<Play />} onClick={() => run.mutate(undefined)} loading={run.isPending} disabled={!canEdit || !overview.settings.enabled}>Lancer un passage maintenant</Button>
        </div>
        {!s.enabled ? <p className="mt-3 text-sm text-text-muted">Désactivée : Selio ne touche à aucune annonce. Activez-la quand vos règles par catégorie sont prêtes.</p> : null}
        {mode === "demo" ? <p className="mt-3 text-sm text-text-muted">Démonstration : les décisions sont calculées sur les annonces de démonstration ; rien n'est publié.</p> : null}
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard tone="light" label="À republier" value={overview.counts.toRepublish} hint={`sur ${overview.counts.listed} annonce(s) en ligne`} />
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
          ...(VINTED_PRICE_CHANGES_OPEN ? [{ value: "raise" as const, label: "Hausse de prix · offre Agence" }] : []),
        ]} />
        <div className="mt-4">
          {tab === "republish" ? <RepublishTab s={s} setS={setS} overview={overview} canEdit={canEdit} /> : null}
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

/**
 * Ce qui s'est passé et ce qui va se passer : Fait / Prévu / En attente, pour les republications comme pour les
 * hausses de prix (mêmes statuts partout).
 */
function Activity({ counts }: { counts: StockAutopilotOverview["counts"] }) {
  const client = useClient();
  const [tab, setTab] = useState<ActivityTab>("done");
  const [kind, setKind] = useState<ActivityKind>("republish");
  const status: Record<ActivityTab, StockEventStatus> = { done: "done", planned: "planned", waiting: "waiting" };
  const q = useQuery({ queryKey: ["stock-journal", "activity", tab, kind], queryFn: () => client.stockJournal({ status: status[tab], kind, page: 1, pageSize: 10 }) });
  const what = kind === "republish" ? "republication" : "hausse de prix";
  const empty: Record<ActivityTab, string> = {
    done: kind === "republish" ? "Aucune annonce republiée pour l'instant." : "Aucun prix monté pour l'instant.",
    planned: `Aucune ${what} prévue : Selio en prévoit à chaque passage, selon vos règles.`,
    waiting: `Aucune ${what} en attente.`,
  };
  return (
    <section aria-label="Activité de la gestion de stock">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs<ActivityTab> value={tab} onChange={setTab} ariaLabel="Activité" items={[
          { value: "done", label: "Fait" },
          { value: "planned", label: "Prévu", count: counts.planned },
          { value: "waiting", label: "En attente", count: counts.waiting },
        ]} />
        {VINTED_PRICE_CHANGES_OPEN ? <Segmented<ActivityKind> value={kind} onChange={setKind} ariaLabel="Type d'action" items={[{ value: "republish", label: "Republications" }, { value: "price_raise", label: "Hausses de prix" }]} /> : null}
      </div>
      <p className="mt-2 text-sm text-text-muted">
        {tab === "done" ? "Fait : l'action a eu lieu sur Vinted." : tab === "planned" ? "Prévu : Selio a fixé l'heure, l'action aura lieu à ce moment-là." : "En attente : Selio a décidé l'action, elle partira dès qu'un compte pourra l'exécuter (extension ouverte ou Selio Cloud)."}
      </p>
      <Card className="mt-3 p-0">
        <QueryBoundary query={q}>
          {(d) => d.items.length === 0 ? (
            <EmptyState title={empty[tab]} />
          ) : (
            <>
              <ul className="divide-y divide-border">{d.items.map((e) => <StockEventRow key={e.id} e={e} />)}</ul>
              {d.total > d.items.length ? <div className="border-t border-border px-4 py-3"><Link to={`/app/gestion-stock/journal?status=${status[tab]}&kind=${kind}`} className="text-sm font-semibold text-accent hover:underline">Voir les {d.total} dans le journal</Link></div> : null}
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

/** Republication : les règles par catégorie disent QUAND (après combien de jours), les moments de la journée disent À QUELLE HEURE. */
function RepublishTab({ s, setS, overview, canEdit }: TabProps) {
  const r = s.republish;
  const set = (patch: Partial<StockAutopilotSettings["republish"]>) => setS({ ...s, republish: { ...r, ...patch } });
  const moments = overview.recipes.find((x) => x.id === "moments_journee") ?? overview.recipes[0];
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Toggle label="Republier automatiquement" description="Une annonce arrivée au délai de sa catégorie est remise en tête des nouveautés, avec un nouveau titre et une nouvelle photo de couverture." checked={r.enabled} onChange={(v) => set({ enabled: v, mode: "recipe", recipeId: "moments_journee" })} disabled={!canEdit} />
        <p className="mt-2 text-xs text-text-muted">Garde-fous : 20 republications par jour au plus, 10 minutes au moins entre deux. Le délai se règle dans « Règles par catégorie », plus haut.</p>
      </Card>
      <Card data-testid="ai-price-card">
        <Toggle
          label="Prix décidé par l'IA à chaque republication"
          description={r.aiPrice
            ? "Activé : avant chaque republication, l'IA analyse l'article (prix du marché, ancienneté, vues, favoris, offres, votre marge) et décide s'il faut baisser, et de combien : jusqu'à 30 %, jamais sous votre prix plancher. Pas de barème fixe : chaque article a son pourcentage, expliqué dans « Prévu »."
            : "Désactivé : vos annonces sont toujours republiées au même prix."}
          checked={r.aiPrice}
          onChange={(v) => set({ aiPrice: v })}
          disabled={!canEdit}
        />
      </Card>
      {moments ? <MomentsCard recipe={moments} item={overview.sampleItem} /> : null}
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

/** Les 4 meilleurs moments de la journée : créneaux, ce qui les appuie (vos ventes ou recommandés), aperçu avant / après. */
function MomentsCard({ recipe, item }: { recipe: RepublishRecipeView; item: InventoryItem | null }) {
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
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-md font-semibold text-text">Moments de la journée : {recipe.name.toLowerCase()}</h3>
          <p className="text-sm text-text-muted">{recipe.summary}</p>
        </div>
        {recipe.evidence === "data" ? <Tag accent>Les meilleurs réglages selon nos données</Tag> : <Tag>Réglages recommandés</Tag>}
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-text-muted">
        <li className="col-span-2 flex items-center gap-1 text-sm font-semibold text-text" data-testid="day-moments"><CalendarClock className="size-4" aria-hidden />{recipe.windowsLabel}</li>
        <li>{recipe.spacingMinutes} min entre deux</li>
        <li>{recipe.maxPerDay} par jour au plus</li>
        <li>{recipe.orderLabel}</li>
        <li>{recipe.priceAdjustRate ? `Prix ${pct(recipe.priceAdjustRate)} (plancher respecté)` : "Prix inchangé"}</li>
        <li>{recipe.refreshTitle ? "Nouveau titre" : "Titre inchangé"} · {recipe.rotatePhotos ? "nouvelle couverture" : "mêmes photos"}</li>
      </ul>
      <p className="mt-2 text-xs text-text-muted">{recipe.evidenceNote}</p>
      <div className="mt-3 flex max-w-md items-start gap-3">
        <MiniCard label="Avant" cover={preview.beforeCover} title={shown.title} price={shown.listedPriceCents} sub={`En ligne depuis ${preview.days} j`} stats={{ views: shown.listingStats.views, favorites: shown.listingStats.favorites }} />
        <MiniCard label="Après" cover={preview.afterCover} title={preview.afterTitle} price={preview.afterPrice} sub="À l'instant, en tête des nouveautés" stats={{ views: 0, favorites: 0 }} fresh />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-text-muted">{item ? "Aperçu avec votre article" : <><Tag>Exemple</Tag> article fictif</>}</span>
      </div>
    </Card>
  );
}

function RaiseTab({ s, setS, overview, canEdit }: TabProps) {
  const r = s.priceRaise;
  const set = (patch: Partial<typeof r>) => setS({ ...s, priceRaise: { ...r, ...patch } });
  return (
    <Card>
      <Alert tone="info" className="mb-4" title="Réservé à l'offre Agence (ouvert à tous pendant la bêta)">
        Pour les vendeurs qui veulent aller plus loin. Comment ça marche : quand une annonce plaît beaucoup (par exemple 8 favoris ou plus) sans recevoir d'offre, c'est souvent que le prix est trop bas. Selio monte alors le prix d'un petit pas (par exemple +5 %), puis attend quelques jours avant de recommencer, sans jamais dépasser la hausse totale choisie. Réglez les seuils ci-dessous : chaque case dit quand Selio monte et de combien.
      </Alert>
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
  // Les autres catégories restent proposées (dressing pas encore relevé, annonces pas encore reconnues) :
  // « Nouvelle règle » marche toujours, jamais grisée.
  const others = otherRows(overview, base, (type) => has(type, null) || available.some((a) => a.type === type));
  // Republications préfaites : une suggestion par catégorie du dressing sans règle, d'après la saison et le type.
  const suggestions = available.slice(0, 4);
  const remove = (r: StockTypeRule) => onSave(rules.filter((x) => !(x.type === r.type && (x.audience ?? null) === (r.audience ?? null))));
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-text">Règles par catégorie</h2>
          <p className="mt-1 text-sm text-text-muted">Une doudoune ne se republie pas au rythme d'un t-shirt : pour chaque catégorie, choisissez librement après combien de jours la remettre en tête. Les catégories viennent de votre dressing. Sans règle, une catégorie est republiée après {base} jours.</p>
        </div>
        {canEdit ? <Button variant="accent" icon={<Plus />} onClick={() => setAdding("pick")} disabled={saving} data-testid="stock-rule-add">Nouvelle règle</Button> : null}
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
                  {VINTED_PRICE_CHANGES_OPEN ? <p className="text-sm text-text-muted">{r.raise == null ? "Hausse : réglage général" : r.raise ? "Hausse si très demandé" : "Jamais de hausse"}</p> : null}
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

      {VINTED_PRICE_CHANGES_OPEN ? <p className="mt-4 flex items-center gap-1.5 text-sm text-text-muted"><LineChart className="size-4" aria-hidden />Les hausses suivent les ventes comparables relevées par <Link to="/track" className="font-semibold text-accent hover:underline">Selio Track</Link>. Jamais sous votre prix plancher.</p> : null}

      {adding ? (
        <RuleDialog
          rows={adding === "pick" ? available : [adding]}
          others={adding === "pick" ? others : []}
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

/** Catégories pas encore détectées dans le dressing ni réglées : tous publics, pour qu'une règle soit toujours possible. */
function otherRows(overview: StockAutopilotOverview, base: number, taken: (t: StockArticleType) => boolean): StockTypeRow[] {
  return STOCK_ARTICLE_TYPES.filter((t) => t !== "autre" && !taken(t) && !overview.types.some((r) => r.type === t && r.listed > 0))
    .map((type) => ({ type, audience: null, label: stockRuleLabel(type, null), listed: 0, due: 0, republishAfterDays: base, dropAfterDays: 0, dropRate: 0, raise: false, custom: false }));
}

/** Créer ou modifier une règle : catégorie du dressing, délai de republication et hausse de prix (pas de baisse automatique). */
function RuleDialog({ rows: detected, others, existing, base, s, saving, onClose, onSave }: { rows: StockTypeRow[]; others: StockTypeRow[]; existing: StockTypeRule | null; base: number; s: StockAutopilotSettings; saving: boolean; onClose: () => void; onSave: (r: StockTypeRule) => void }) {
  const rows = [...detected, ...others];
  const [key, setKey] = useState(rows[0] ? ruleKey(rows[0].type, rows[0].audience) : "");
  const row = rows.find((r) => ruleKey(r.type, r.audience) === key) ?? null;
  const [days, setDays] = useState<number>(existing?.republishAfterDays ?? (row ? SUGGESTED_REPUBLISH_DAYS[row.type] : base));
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
        <Button variant="accent" loading={saving} disabled={!row} onClick={() => row && onSave({ type: row.type, audience: row.audience, republishAfterDays: days, dropAfterDays: null, dropRate: null, raise: raise === "" ? null : raise === "on" })}>Enregistrer la règle</Button>
      </>}
    >
      <div className="flex flex-col gap-4">
        <Field label="Catégorie" hint={detected.length > 0 ? "En haut, les catégories détectées dans votre dressing (homme et femme séparés)." : "Aucune nouvelle catégorie détectée dans vos annonces en ligne : choisissez dans la liste complète."}>
          {(p) => (
            <Select id={p.id} aria-describedby={p.describedBy} value={key} disabled={rows.length < 2} onChange={(e) => { setKey(e.target.value); const r = rows.find((x) => ruleKey(x.type, x.audience) === e.target.value); if (r && !existing) setDays(SUGGESTED_REPUBLISH_DAYS[r.type]); }} data-testid="stock-rule-category">
              {detected.length > 0 ? <optgroup label="Dans votre dressing">{detected.map((r) => <option key={ruleKey(r.type, r.audience)} value={ruleKey(r.type, r.audience)}>{r.label} · {r.listed} en ligne</option>)}</optgroup> : null}
              {others.length > 0 ? <optgroup label="Autres catégories">{others.map((r) => <option key={ruleKey(r.type, r.audience)} value={ruleKey(r.type, r.audience)}>{r.label}</option>)}</optgroup> : null}
            </Select>
          )}
        </Field>
        <Field label="Republier après (nombre de jours, au choix)" hint={row ? `Entre 1 et 90 jours. Suggestion pour ${row.label.toLowerCase()} : ${SUGGESTED_REPUBLISH_DAYS[row.type]} jours.` : undefined}>
          {(p) => <Input id={p.id} aria-describedby={p.describedBy} type="number" min={1} max={90} suffix="jours" value={days} onChange={(e) => setDays(clamp(e.target.value, 1, 90))} data-testid="stock-rule-days" />}
        </Field>
        {VINTED_PRICE_CHANGES_OPEN ? <Field label="Hausse de prix si très demandé (facultatif)">
          {(p) => <Select id={p.id} value={raise} onChange={(e) => setRaise(e.target.value as "" | "on" | "off")}><option value="">Réglage général ({s.priceRaise.enabled ? "oui" : "non"})</option><option value="on">Oui</option><option value="off">Non</option></Select>}
        </Field> : null}
      </div>
    </Dialog>
  );
}
