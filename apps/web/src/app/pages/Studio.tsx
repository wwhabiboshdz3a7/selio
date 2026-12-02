import { can } from "@selio/domain";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Camera, Check, ChevronLeft, ChevronRight, ImagePlus, ScanSearch, Shirt, Sparkles, Star, Trash2, Upload, Wand2, Zap } from "lucide-react";
import { GARMENT_KINDS, GARMENT_KIND_LABELS, LABEL_FIELDS, MEASUREMENT_NAMES, STUDIO_MAX_PHOTOS, STUDIO_MODEL_MAX_PHOTOS, STUDIO_MODEL_MAX_SIDE_PX, type GarmentKind, type InventoryItem, type MarketplaceConnection, type MeasurementName, type PhotoRole } from "@selio/contracts";
import { listingAccounts, suggestFloorPrice } from "@selio/domain";
import { Alert, Button, Card, Field, IconButton, IconTile, Input, PageHeader, Select, cn } from "@selio/ui";
import { DataError, type DemoPhotoContent, type StudioDraft, type StudioPrepareRequest } from "../../lib/data/types";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { reducePhoto, toGeneratorPhoto, type ReducedPhoto } from "../../lib/studio/reduce";
import { renderSamplePhotos } from "../../lib/studio/samples";
import { assignmentFrom, coverFirst, groupsFrom, mergeUiPreps, toUiPrep, type SortAssignment, type UiPrep } from "../../lib/studio/flow";
import { buildPrepAnswers, emptyEdits, type PrepEdits } from "../../lib/studio/prep";
import { MoneyInput } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { errorMessage } from "../../lib/errors";
import { StudioStepper, type StudioStep } from "./studio/shared";
import { SortStep } from "./studio/SortStep";
import { LabelStep } from "./studio/LabelStep";
import { MeasuresStep } from "./studio/MeasuresStep";
import { DraftCard, toForm, type DraftForm } from "./studio/DraftCard";

const MAX_PHOTOS = STUDIO_MAX_PHOTOS;

type StudioPhoto = ReducedPhoto & { content?: DemoPhotoContent };

/** « @pseudo — nom interne », avec la mention simulation ou perso. */
function accountOptionLabel(c: MarketplaceConnection): string {
  const handle = typeof c.config.displayHandle === "string" && c.config.displayHandle ? `@${c.config.displayHandle}` : null;
  const name = handle && handle !== c.label ? `${handle} — ${c.label}` : c.label;
  return `${name}${c.provider === "demo" ? " (simulation)" : c.usage === "personal" ? " (perso)" : ""}`;
}

/**
 * Selio Studio façon Kavis (§5.11) : Photos → Tri → Étiquette → Mesures → Annonce. Les photos sont réduites
 * dans le navigateur (1 024 px, JPEG 0,8) avant tout envoi ; chaque valeur lue porte sa provenance ou reste
 * vide avec la question au vendeur ; la génération repart de la préparation validée.
 */
export default function Studio() {
  const client = useClient();
  const { mode } = useData();
  const session = useRequiredSession();
  const navigate = useNavigate();
  // Contributeur photos : ni comptes Vinted (« connections.read »), ni publication ; il garde l'annonce en brouillon.
  const canReadAccounts = can(session.role, "connections.read");
  const canPublish = can(session.role, "items.write");
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections(), enabled: canReadAccounts });
  const [step, setStep] = useState<StudioStep>("photos");
  const [photos, setPhotos] = useState<StudioPhoto[]>([]);
  const [busyPhotos, setBusyPhotos] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [connectionId, setConnectionId] = useState<string>("");
  const [hints, setHints] = useState({ brand: "", size: "", notes: "", purchasePriceCents: null as number | null, salePriceCents: null as number | null });
  const [kindHint, setKindHint] = useState<GarmentKind | "">("");
  const [prep, setPrep] = useState<UiPrep | null>(null);
  const [assignment, setAssignment] = useState<SortAssignment>({});
  const [current, setCurrent] = useState(0);
  const [edits, setEdits] = useState<Record<string, PrepEdits>>({});
  const [measureErrors, setMeasureErrors] = useState<Partial<Record<MeasurementName, string>>>({});
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [draft, setDraft] = useState<StudioDraft | null>(null);
  const [form, setForm] = useState<DraftForm | null>(null);
  const [saved, setSaved] = useState<{ item: InventoryItem; published: boolean } | null>(null);
  // Selio Studio : les annonces créées à la suite pendant cette visite (la plus récente en tête).
  const [series, setSeries] = useState<{ item: InventoryItem; published: boolean }[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const canWrite = can(session.role, "studio.generate");
  // Comptes Vente uniquement (Vinted d'abord), puis les comptes Perso, signalés ; jamais un compte Achat.
  const accounts = useMemo(() => listingAccounts(connections.data ?? []), [connections.data]);
  const account = accounts.find((c) => c.id === connectionId) ?? accounts[0] ?? null;
  const byId = useMemo(() => new Map(photos.map((p) => [p.id, p])), [photos]);
  const ui = prep?.articles[current] ?? null;
  const articleEdits = ui ? edits[ui.prepId] ?? emptyEdits() : emptyEdits();

  const resetDraft = () => { setDraft(null); setForm(null); setSaved(null); setShareNote(null); setMeasureErrors({}); };
  /** Les photos changent : la préparation ne correspond plus, elle est oubliée. */
  const changePhotos = (next: (p: StudioPhoto[]) => StudioPhoto[]) => {
    setPhotos((p) => next(p).slice(0, MAX_PHOTOS));
    setPrep(null);
    setAssignment({});
    setEdits({});
    setCurrent(0);
    resetDraft();
    setStep("photos");
  };

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return;
    setPhotoError(null);
    const list = Array.from(files).filter((f) => f.type.startsWith("image/")).slice(0, MAX_PHOTOS - photos.length);
    if (list.length === 0) { setPhotoError("Ajoutez des images (JPEG, PNG, WebP ou HEIC depuis un iPhone)."); return; }
    setBusyPhotos(true);
    try {
      const out: StudioPhoto[] = [];
      for (const f of list) {
        // Réduction AVANT l'envoi : côté long ≤ 1 024 px, JPEG qualité 0,8, ≤ 1 Mo (jamais la photo en pleine taille).
        try { out.push(await reducePhoto(f)); } catch (e) { setPhotoError(e instanceof Error ? e.message : "Photo illisible"); }
      }
      if (out.length) changePhotos((p) => [...p, ...out]);
    } finally {
      setBusyPhotos(false);
    }
  };

  // Lot du dépôt de photos (`/studio?depot=<id>`, ouvert depuis « Dépôt de photos ») : ses photos, déposées depuis
  // un téléphone du compte, sont rechargées ici comme si elles venaient d'être ajoutées, puis le lot est noté ouvert.
  const [searchParams, setSearchParams] = useSearchParams();
  const depotId = searchParams.get("depot");
  const [depotNote, setDepotNote] = useState<{ title: string; note: string | null } | null>(null);
  // Lot déjà pris en charge : retirer `?depot=` de l'adresse relance l'effet, qui ne doit pas annuler le chargement.
  const depotHandled = useRef<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  useEffect(() => {
    if (!depotId || depotHandled.current === depotId) return;
    depotHandled.current = depotId;
    const next = new URLSearchParams(searchParams);
    next.delete("depot");
    setSearchParams(next, { replace: true });
    void (async () => {
      setPhotoError(null);
      setBusyPhotos(true);
      try {
        const drop = (await client.listStudioDrops()).find((d) => d.id === depotId);
        if (!drop) throw new Error("Lot de photos introuvable (déjà effacé ?).");
        const out: StudioPhoto[] = [];
        for (const [i, key] of drop.photoKeys.slice(0, MAX_PHOTOS).entries()) {
          const res = await fetch(await client.studioDropPhotoUrl(key));
          if (!res.ok) throw new Error("Une photo du lot n'a pas pu être relue : réessayez dans un instant.");
          const blob = await res.blob();
          // Déjà réduites par le téléphone ; relues par la même réduction (contrôle identique au serveur).
          out.push(await reducePhoto(new File([blob], `${drop.title}-${i + 1}.jpg`, { type: blob.type || "image/jpeg" })));
        }
        if (!mounted.current) return;
        changePhotos(() => out);
        setDepotNote({ title: drop.title, note: drop.note });
        await client.openStudioDrop(drop.id).catch(() => undefined);
      } catch (e) {
        if (mounted.current) setPhotoError(e instanceof Error ? e.message : "Lot de photos illisible.");
      } finally {
        if (mounted.current) setBusyPhotos(false);
      }
    })();
    // Une seule lecture par lot demandé dans l'adresse.
  }, [depotId]);

  const loadSamples = async () => {
    setPhotoError(null);
    setBusyPhotos(true);
    try {
      const samples = await renderSamplePhotos();
      changePhotos(() => samples);
      setHints({ brand: "", size: "", notes: "", purchasePriceCents: null, salePriceCents: null });
      setKindHint("");
    } catch (e) {
      setPhotoError(e instanceof Error ? e.message : "Photos d'exemple indisponibles");
    } finally {
      setBusyPhotos(false);
    }
  };

  const prepareInput = (list: StudioPhoto[], roles?: Record<string, PhotoRole>): StudioPrepareRequest => ({
    photos: list.map((p) => ({ id: p.id, url: p.url, ...(roles?.[p.id] ? { role: roles[p.id] } : {}) })),
    ...(kindHint ? { garmentKind: kindHint } : {}),
    ...(hints.notes.trim() ? { notes: hints.notes.trim() } : {}),
    hints: { ...(hints.brand.trim() ? { brand: hints.brand.trim() } : {}), ...(hints.size.trim() ? { size: hints.size.trim() } : {}) },
  });
  /** Démonstration : ce que montrent les photos d'exemple (ignoré par le serveur). `regroup` : le vendeur a fixé l'article. */
  const simulatorFor = (list: StudioPhoto[], regroup = false) => ({
    simulator: { photos: Object.fromEntries(list.map((p) => [p.id, { name: p.alt, ...(p.content ?? {}), ...(regroup ? { group: 1 } : {}) }])) },
  });

  const prepare = useAppMutation(async () => {
    const r = await client.prepareStudio(prepareInput(photos), simulatorFor(photos));
    return toUiPrep(r, photos.map((p) => p.id));
  }, {
    invalidate: ["ai-requests"],
    success: (u) => `${u.articles.length > 1 ? `${u.articles.length} articles retrouvés` : "Photos triées"} : vérifiez le tri`,
    onSuccess: (u) => { setPrep(u); setAssignment(assignmentFrom(u)); setCurrent(0); setEdits({}); resetDraft(); setStep("sort"); },
  });

  // Tri corrigé par le vendeur : relu article par article (rôles indiqués par lui, prioritaires).
  const reread = useAppMutation(async () => {
    const out: UiPrep[] = [];
    for (const g of groupsFrom(assignment, photos.map((p) => p.id))) {
      const list = g.photoIds.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []));
      const roles = Object.fromEntries(g.photoIds.map((id) => [id, assignment[id]!.role]));
      const r = await client.prepareStudio(prepareInput(list, roles), simulatorFor(list, true));
      out.push(toUiPrep(r, list.map((p) => p.id)));
    }
    return mergeUiPreps(out);
  }, {
    invalidate: ["ai-requests"],
    success: "Étiquette et mesures relues avec votre tri",
    onSuccess: (u) => { setPrep(u); setAssignment(assignmentFrom(u)); setCurrent(0); setEdits({}); resetDraft(); setStep("label"); },
  });

  // Validation (réponses du vendeur → provenance « vous ») puis rédaction à partir de la préparation validée.
  const generate = useAppMutation(async () => {
    if (!prep || !ui) throw new DataError("validation", "Préparez d'abord les photos.", 400);
    const built = buildPrepAnswers(ui.article, articleEdits);
    if (!built.ok) {
      setMeasureErrors(built.errors);
      throw new DataError("validation", "Une mesure n'est pas lisible : indiquez-la en cm (par exemple 52 ou 41,5).", 400);
    }
    setMeasureErrors({});
    const v = await client.validateStudioPrep(ui.prepId, built.answers);
    // La préparation est validée même si la rédaction échoue ensuite (quota…) : l'écran suit le serveur.
    const validated = { ...ui.article, status: v.prep.status, fields: v.prep.fields, measurements: v.prep.measurements, questions: v.prep.questions, garmentKind: v.prep.garmentKind };
    setPrep((p) => (p ? { ...p, articles: p.articles.map((a, i) => (i === current ? { ...a, article: validated } : a)) } : p));
    setEdits((e) => ({ ...e, [ui.prepId]: emptyEdits() }));
    setShareNote(built.answers.shareMeasurements ? (v.shared.done ? "Mesures partagées anonymement avec la base des références. Merci !" : `Mesures non partagées : ${v.shared.reason ?? "conditions non réunies"}`) : null);
    const descriptionIds = ui.photoIds.filter((id) => ui.roles[id]?.role !== "label" && ui.roles[id]?.role !== "tape");
    return client.generateListing({
      prepId: ui.prepId,
      photos: descriptionIds.flatMap((id) => (byId.get(id) ? [toGeneratorPhoto(byId.get(id)!)] : [])),
      connectionId: account?.id ?? null,
      hints: { ...(hints.notes.trim() ? { notes: hints.notes.trim() } : {}), ...(hints.purchasePriceCents ? { purchasePriceCents: hints.purchasePriceCents } : {}) },
    });
  }, {
    invalidate: ["ai-requests", "usage"],
    success: (d) => (d.source === "ai" ? "Annonce rédigée : relisez-la avant de publier" : "Gabarit de secours utilisé : complétez l'annonce"),
    // Prix de vente saisi avant : il est gardé, et l'avis sur le prix le compare au marché.
    onSuccess: (d) => { setDraft(d); setForm({ ...toForm(d), ...(hints.salePriceCents ? { priceCents: hints.salePriceCents } : {}) }); setSaved(null); setStep("listing"); },
  });

  const articlePhotoIds = ui ? coverFirst(ui.photoIds, ui.roles) : photos.map((p) => p.id);
  /** Enregistre une annonce rédigée : article en vente (ou en stock), ou brouillon pour le contributeur photos. */
  const persistListing = async (f: DraftForm, photoIds: readonly string[], publish: boolean, generatedBy: "manual" | "ai" | "fallback"): Promise<{ item: InventoryItem; published: boolean }> => {
    const purchase = hints.purchasePriceCents ?? 0;
    const floor = f.priceCents ? Math.min(f.priceCents, suggestFloorPrice({ purchasePriceCents: purchase, purchaseFeesCents: 0 }, session.org.settings.margin)) : null;
    const itemPhotos = photoIds.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []));
    const description = [f.description.trim(), f.hashtags.length ? f.hashtags.join(" ") : ""].filter(Boolean).join("\n\n");
    const attributes = { colors: f.colors.split(",").map((c) => c.trim()).filter(Boolean).slice(0, 3), material: f.material.trim() || null, generatedBy };
    if (!canPublish) {
      // Brouillon du générateur (POST /api/studio/drafts) : en stock, sans prix d'achat, sans compte, jamais publié.
      const item = await client.createStudioDraft({ title: f.title.trim(), description, brand: f.brand.trim() || null, size: f.size.trim() || null, category: f.category, condition: f.condition, listedPriceCents: f.priceCents, photos: itemPhotos.map((p) => ({ id: p.id, url: p.url, alt: p.alt || f.title })), attributes });
      return { item, published: false };
    }
    const item = await client.createItem({
      title: f.title.trim(),
      description,
      brand: f.brand.trim() || null,
      size: f.size.trim() || null,
      category: f.category,
      condition: f.condition,
      photos: itemPhotos.map((p, position) => ({ id: p.id, url: p.url, alt: p.alt || f.title, position })),
      purchasePriceCents: purchase,
      purchaseFeesCents: 0,
      listedPriceCents: f.priceCents,
      floorPriceCents: publish ? floor : null,
      status: publish ? "listed" : "in_stock",
      connectionId: account?.id ?? null,
      tags: ["générateur"],
      attributes,
    });
    return { item, published: publish };
  };
  const save = useAppMutation(async (publish: boolean) => {
    if (!form) throw new Error("Aucune annonce générée");
    return persistListing(form, articlePhotoIds, publish, draft?.source ?? "manual");
  }, { invalidate: ["items", "overview", "nav-counts", "dressing"], success: (r) => (r.published ? "Annonce mise en vente" : "Brouillon enregistré"), onSuccess: (r) => { setSaved(r); setSeries((s) => [r, ...s]); } });

  // Mode rapide : tri des photos, puis pour CHAQUE article validation telle quelle, rédaction et enregistrement,
  // sans aucun clic intermédiaire. Les valeurs incertaines restent vides (jamais devinées) : à relire dans le stock.
  const [quick, setQuick] = useState<{ stage: string; total: number; results: { title: string; item: InventoryItem | null; error?: string }[]; published?: { queued: number; refused: { itemId: string; reason: string }[] } | null } | null>(null);
  const [quickPublish, setQuickPublish] = useState(true);
  const quickRun = useAppMutation(async () => {
    setQuick({ stage: "Tri des photos par article…", total: 0, results: [] });
    const u = toUiPrep(await client.prepareStudio(prepareInput(photos), simulatorFor(photos)), photos.map((p) => p.id));
    const results: { title: string; item: InventoryItem | null; error?: string }[] = [];
    for (const [i, a] of u.articles.entries()) {
      setQuick({ stage: `Article ${i + 1} sur ${u.articles.length} : rédaction de l'annonce…`, total: u.articles.length, results: [...results] });
      try {
        // Mode rapide : les lectures à confirmer sont acceptées telles quelles (le vendeur relit ensuite dans le stock).
        const confirmAll = Object.fromEntries([...LABEL_FIELDS, ...MEASUREMENT_NAMES].map((k) => [k, true]));
        const built = buildPrepAnswers(a.article, { ...emptyEdits(), confirmed: confirmAll });
        if (a.article.status !== "validated") await client.validateStudioPrep(a.prepId, built.ok ? built.answers : { fields: {}, measurements: {} });
        const descriptionIds = a.photoIds.filter((id) => a.roles[id]?.role !== "label" && a.roles[id]?.role !== "tape");
        const d = await client.generateListing({
          prepId: a.prepId,
          photos: descriptionIds.flatMap((id) => (byId.get(id) ? [toGeneratorPhoto(byId.get(id)!)] : [])),
          connectionId: account?.id ?? null,
          hints: { ...(hints.notes.trim() ? { notes: hints.notes.trim() } : {}), ...(hints.purchasePriceCents ? { purchasePriceCents: hints.purchasePriceCents } : {}) },
        });
        const f = toForm(d);
        const r = await persistListing(f, coverFirst(a.photoIds, a.roles), true, d.source);
        results.push({ title: f.title, item: r.item });
        setSeries((s) => [r, ...s]);
      } catch (e) {
        results.push({ title: `Article ${i + 1}`, item: null, error: errorMessage(e) });
      }
    }
    // Publication sur Vinted par l'extension (si demandée) : une tâche par annonce créée.
    const created = results.flatMap((r) => (r.item ? [r.item.id] : []));
    let published: { queued: number; refused: { itemId: string; reason: string }[] } | null = null;
    if (quickPublish && canPublish && created.length) {
      setQuick({ stage: "Mise en file pour Vinted…", total: u.articles.length, results: [...results] });
      published = await client.publishToVinted(created).catch(() => null);
    }
    setQuick({ stage: "Terminé", total: u.articles.length, results, published });
    return results;
  }, {
    invalidate: ["items", "overview", "nav-counts", "dressing", "ai-requests", "usage"],
    success: (r) => `${r.filter((x) => x.item).length} annonce${r.filter((x) => x.item).length > 1 ? "s" : ""} créée${r.filter((x) => x.item).length > 1 ? "s" : ""} en mode rapide`,
  });

  const reset = () => { changePhotos(() => []); setHints({ brand: "", size: "", notes: "", purchasePriceCents: null, salePriceCents: null }); setKindHint(""); };
  const remaining = prep ? prep.articles.length - current - 1 : 0;
  const next = () => {
    if (prep && remaining > 0) { setCurrent(current + 1); resetDraft(); setStep("label"); return; }
    reset();
  };
  const reachable = (s: StudioStep) => s === "photos" || (s === "sort" && Boolean(prep)) || ((s === "label" || s === "measures") && Boolean(ui)) || (s === "listing" && Boolean(draft));

  const articleNav = prep && prep.articles.length > 1 ? (
    <nav aria-label="Articles" className="mb-4 flex flex-wrap items-center gap-2 border-b border-border pb-3">
      {prep.articles.map((a, i) => (
        <button key={a.prepId} type="button" aria-current={i === current ? "true" : undefined} onClick={() => { setCurrent(i); resetDraft(); if (step === "listing") setStep("label"); }} className={cn("inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm", i === current ? "bg-accent-soft text-accent" : "text-text-muted hover:bg-surface-muted")}>
          Article {i + 1}{a.article.status === "validated" ? <Check className="size-3.5" aria-label="validé" /> : null}
        </button>
      ))}
    </nav>
  ) : null;

  return (
    <>
      <PageHeader
        title="Générateur d'annonces"
        eyebrow="Selio Studio · Créer"
        description="Ajoutez vos photos : Studio les trie par article, lit l'étiquette et les mesures sur un mètre ruban photographié, puis rédige l'annonce. Chaque valeur dit d'où elle vient ; rien n'est inventé. Vous relisez, puis brouillon ou mise en vente."
        actions={step !== "photos" ? <Button variant="secondary" icon={<ArrowLeft />} onClick={reset}>Nouvelle annonce</Button> : undefined}
      />

      {mode === "demo" ? (
        <Alert tone="info" className="mb-5" title="Démonstration : IA simulée">
          Le simulateur ne voit pas vos photos : avec elles, l'étiquette reste illisible et aucun mètre ruban n'est vu, donc les champs restent vides avec leur question (jamais une valeur devinée). Les photos d'exemple décrivent leur étiquette et leur mètre ruban au simulateur pour montrer des lectures. Le prix conseillé vient des ventes comparables et du modèle de prix (ici de démonstration) ; mon IA perso l'explique, elle ne le choisit jamais.
        </Alert>
      ) : null}

      <StudioStepper current={step} reachable={reachable} onGo={(s) => { if (s !== "listing") setSaved(null); setStep(s); }} />

      {series.length > 0 ? (
        <section aria-label="Série en cours" className="card mb-6 flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
          <p className="text-sm font-medium text-text">Série en cours <span className="num font-normal text-text-muted">· {series.length} annonce{series.length > 1 ? "s" : ""} ({series.filter((s) => s.published).length} en vente)</span></p>
          <ul className="flex min-w-0 flex-1 flex-wrap gap-2">
            {series.slice(0, 8).map(({ item, published }) => (
              <li key={item.id} className="min-w-0">
                <Link to={`/app/items/${item.id}`} className="flex max-w-56 items-center gap-2 rounded-md border border-border py-1 pr-2.5 pl-1 text-xs text-text hover:bg-surface-muted" title={item.title}>
                  {item.photos[0] ? <img src={item.photos[0].url} alt="" className="size-7 rounded-sm object-cover" /> : <span className="size-7 rounded-sm bg-surface-muted" aria-hidden />}
                  <span className="min-w-0 truncate">{item.title}</span>
                  <span className={cn("size-1.5 shrink-0 rounded-full", published ? "bg-success" : "bg-border-strong")} aria-label={published ? "en vente" : "brouillon"} />
                </Link>
              </li>
            ))}
          </ul>
          <Link to="/studio/annonces" className="text-sm font-medium text-accent hover:underline">Annonces générées</Link>
        </section>
      ) : null}

      {step === "photos" ? (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="flex flex-col gap-4">
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-md font-semibold">Photos <span className="num text-sm font-normal text-text-muted">{photos.length}/{MAX_PHOTOS}</span></h2>
                {photos.length > 0 ? <Button size="sm" variant="ghost" onClick={() => changePhotos(() => [])}>Tout retirer</Button> : null}
              </div>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); void addFiles(e.dataTransfer.files); }}
                className={cn("rounded-xl border border-dashed p-4 transition-colors", dragOver ? "border-accent bg-accent-soft" : "border-border-strong bg-surface-muted/40")}
              >
                {photos.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 py-8 text-center">
                    <IconTile icon={<ImagePlus />} tone="accent" size={48} />
                    <div>
                      <p className="text-base font-medium text-text">Glissez vos photos ici</p>
                      <p className="text-sm text-text-muted">Face, dos, étiquette, et le mètre ruban posé à plat sur l'article</p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button icon={<Upload />} onClick={() => fileRef.current?.click()} loading={busyPhotos}>Choisir des photos</Button>
                      <Button variant="secondary" icon={<Camera />} onClick={() => cameraRef.current?.click()} className="md:hidden">Prendre une photo</Button>
                    </div>
                    {mode === "demo" ? <Button variant="ghost" size="sm" icon={<Shirt />} onClick={() => void loadSamples()} disabled={busyPhotos}>Essayer avec des photos d'exemple</Button> : null}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {photos.map((p, i) => (
                      <figure
                        key={p.id}
                        draggable
                        onDragStart={(e) => e.dataTransfer.setData("text/plain", String(i))}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          const from = Number(e.dataTransfer.getData("text/plain"));
                          if (Number.isInteger(from) && from !== i) changePhotos((ps) => movePhoto(ps, from, i));
                        }}
                        className="group relative aspect-square cursor-grab overflow-hidden rounded-lg bg-surface active:cursor-grabbing"
                        data-testid={`studio-photo-${i}`}
                      >
                        <img src={p.url} alt={p.alt || `Photo ${i + 1}`} className="pointer-events-none size-full object-cover" />
                        {i === 0 ? <span className="absolute top-1.5 left-1.5 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm">Couverture</span> : <span className="absolute top-1.5 left-1.5 rounded-full bg-black/60 px-2 py-0.5 text-[11px] font-semibold text-white">{i + 1}</span>}
                        {/* Toujours visibles (téléphone, tablette) : couverture et retrait en haut, ordre en bas. */}
                        <div className="absolute top-1 right-1 flex gap-0.5">
                          {i > 0 ? <IconButton label={`Mettre la photo ${i + 1} en couverture`} size="sm" variant="secondary" onClick={() => changePhotos((ps) => movePhoto(ps, i, 0))}><Star /></IconButton> : null}
                          <IconButton label={`Retirer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => changePhotos((ps) => ps.filter((x) => x.id !== p.id))}><Trash2 /></IconButton>
                        </div>
                        <div className="absolute inset-x-1 bottom-1 flex justify-between">
                          {i > 0 ? <IconButton label={`Avancer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => changePhotos((ps) => movePhoto(ps, i, i - 1))}><ChevronLeft /></IconButton> : <span />}
                          {i < photos.length - 1 ? <IconButton label={`Reculer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => changePhotos((ps) => movePhoto(ps, i, i + 1))}><ChevronRight /></IconButton> : <span />}
                        </div>
                      </figure>
                    ))}
                    {photos.length < MAX_PHOTOS ? (
                      <button type="button" onClick={() => fileRef.current?.click()} className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong text-xs text-text-muted hover:bg-surface">
                        <ImagePlus className="size-5" aria-hidden /> Ajouter
                      </button>
                    ) : null}
                  </div>
                )}
                <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} aria-label="Choisir des photos" />
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} aria-label="Prendre une photo" />
              </div>
              {depotNote ? <Alert tone="info" className="mt-3" title={`Lot du dépôt : ${depotNote.title}`}>{depotNote.note ?? "Photos prises au téléphone, prêtes à être préparées."}</Alert> : null}
              {photoError ? <p role="alert" className="mt-2 text-xs text-danger">{photoError}</p> : <p className="mt-2 text-xs text-text-muted">Réduites dans votre navigateur avant l'envoi ({STUDIO_MODEL_MAX_SIDE_PX.toLocaleString("fr-FR")} px de côté long, JPEG qualité 80) ; le modèle en reçoit {STUDIO_MODEL_MAX_PHOTOS} au plus à la fois. La première sert de couverture.</p>}
            </Card>

            <Card>
              <h2 className="mb-3 text-md font-semibold">Compte et indications</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Compte Vinted" className="sm:col-span-2" hint={!account ? <>Aucun compte Vente : <Link to="/app/accounts?categorie=vente" className="underline underline-offset-2">ajoutez-en un</Link>.</> : account.usage === "personal" ? "Compte perso : l'annonce y sera rattachée, mais aucune automatisation ne s'y appliquera." : account.provider === "vinted" ? "L'annonce sera rattachée à ce compte de vente." : "Simulateur : aucune publication réelle."}>
                  {(p) => (
                    <Select id={p.id} aria-describedby={p.describedBy} value={account?.id ?? ""} onChange={(e) => setConnectionId(e.target.value)}>
                      {accounts.length === 0 ? <option value="">Aucun compte Vente connecté</option> : null}
                      {accounts.map((c) => <option key={c.id} value={c.id}>{accountOptionLabel(c)}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Type de pièce (facultatif)" hint="Seulement pour savoir quelles mesures demander.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={hints.notes} onChange={(e) => setHints({ ...hints, notes: e.target.value })} placeholder="ex. jean slim, pull torsadé" maxLength={200} />}</Field>
                <Field label="Famille">
                  {(p) => (
                    <Select id={p.id} value={kindHint} onChange={(e) => setKindHint(e.target.value as GarmentKind | "")}>
                      <option value="">D'après le type de pièce</option>
                      {GARMENT_KINDS.map((k) => <option key={k} value={k}>{GARMENT_KIND_LABELS[k]}</option>)}
                    </Select>
                  )}
                </Field>
                <Field label="Marque (facultatif)" hint="Si vous la connaissez : comparée à l'étiquette.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={hints.brand} onChange={(e) => setHints({ ...hints, brand: e.target.value })} placeholder="ex. Ralph Lauren" maxLength={80} />}</Field>
                <Field label="Taille (facultatif)">{(p) => <Input id={p.id} value={hints.size} onChange={(e) => setHints({ ...hints, size: e.target.value })} placeholder="ex. M, 42" maxLength={40} />}</Field>
                <Field label="Prix de vente (facultatif)" hint="Votre prix : l'IA le compare au marché et vous prévient s'il est trop haut ou trop bas.">{(p) => <MoneyInput id={p.id} aria-describedby={p.describedBy} value={hints.salePriceCents} onChange={(v) => setHints({ ...hints, salePriceCents: v })} />}</Field>
              </div>
              <Button variant="brand" size="lg" fullWidth className="mt-4" icon={<ScanSearch />} disabled={photos.length === 0 || !canWrite || busyPhotos} loading={prepare.isPending} onClick={() => prepare.mutate(undefined)}>
                Préparer l'annonce
              </Button>
              <Button variant="secondary" size="lg" fullWidth className="mt-2" icon={<Zap />} disabled={photos.length === 0 || !canWrite || busyPhotos || prepare.isPending} loading={quickRun.isPending} onClick={() => quickRun.mutate(undefined)} data-testid="studio-quick">
                Mode rapide : tout faire
              </Button>
              <p className="mt-1 text-center text-xs text-text-muted">Toutes les photos d'un coup : tri par article, annonces rédigées et enregistrées, sans étape à valider. Vous relisez ensuite dans le stock.</p>
              {canPublish ? (
                <label className="mt-2 flex items-center justify-center gap-2 text-xs text-text">
                  <input type="checkbox" checked={quickPublish} onChange={(e) => setQuickPublish(e.target.checked)} data-testid="studio-quick-publish" />
                  Puis publier sur Vinted automatiquement (extension, Chrome ouvert)
                </label>
              ) : null}
              {quick ? (
                <div className="mt-3 rounded-lg border border-border p-3 text-sm" data-testid="studio-quick-status">
                  {quickRun.isPending ? <AiWait what={quick.stage} /> : <p className="font-medium text-text">{quick.results.filter((r) => r.item).length} annonce(s) créée(s) sur {quick.total}</p>}
                  {!quickRun.isPending && quick.published ? <p className="mt-1 text-xs text-text-muted">{quick.published.queued} en file pour Vinted : l'extension les publie une par une dans les prochaines minutes.{quick.published.refused.length ? ` ${quick.published.refused.length} non publiée(s) : ${quick.published.refused[0]!.reason}` : ""}</p> : null}
                  {quick.results.length ? (
                    <ul className="mt-2 flex flex-col gap-1">
                      {quick.results.map((r, i) => (
                        <li key={i} className="flex items-center gap-2">
                          {r.item ? <Check className="size-4 shrink-0 text-success" aria-hidden /> : <span className="size-4 shrink-0 text-center text-danger" aria-hidden>!</span>}
                          {r.item ? <Link to={`/app/items/${r.item.id}`} className="truncate text-accent hover:underline">{r.title}</Link> : <span className="truncate text-text-muted">{r.title} : {r.error}</span>}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
              {photos.length === 0 ? <p className="mt-2 text-center text-xs text-text-muted">Ajoutez au moins une photo pour lancer la préparation.</p> : null}
              {prepare.error instanceof DataError && prepare.error.code === "ai_unavailable" ? <p className="mt-2 text-center text-xs text-text-muted">Lecture des photos indisponible : <Link to="/app/items/new" className="font-medium text-accent hover:underline">créer l'article à la main</Link>.</p> : null}
            </Card>
          </div>

          <Card className="flex h-full min-h-[420px] flex-col items-center justify-center gap-3 text-center">
            <IconTile icon={<Wand2 />} size={48} />
            <h2 className="text-md font-semibold">Préparer, puis générer</h2>
            <ul className="max-w-md space-y-1.5 text-left text-sm text-text-muted">
              <li>1. <span className="text-text">Tri</span> : face, dos, étiquette, mètre ruban, défauts ; photos regroupées par article.</li>
              <li>2. <span className="text-text">Étiquette</span> : marque, taille, matière et référence lues avec leur confiance, sinon une question.</li>
              <li>3. <span className="text-text">Mesures</span> : lues sur le mètre ruban, retrouvées par la référence, ou indiquées par vous. Jamais estimées à l'œil.</li>
              <li>4. <span className="text-text">Annonce</span> : rédigée à partir de ce que vous avez validé, prix conseillé en trois stratégies.</li>
            </ul>
            {prepare.isPending ? <AiWait what="Tri et lecture des photos en cours…" /> : null}
          </Card>
        </div>
      ) : null}

      {step === "sort" && prep ? (
        <SortStep prep={prep} photos={photos} assignment={assignment} onChange={setAssignment} onContinue={() => setStep("label")} onReread={() => reread.mutate(undefined)} busy={reread.isPending} canWrite={canWrite} />
      ) : null}

      {step === "label" && prep && ui ? (
        <LabelStep ui={ui} prep={prep} photos={byId} edits={articleEdits} onEdits={(e) => setEdits({ ...edits, [ui.prepId]: e })} onBack={() => setStep("sort")} onNext={() => setStep("measures")} nav={articleNav} canWrite={canWrite} />
      ) : null}

      {step === "measures" && generate.isPending ? <AiWait what="Rédaction de l'annonce en cours…" className="mb-4" /> : null}
      {step === "measures" && prep && ui ? (
        <MeasuresStep ui={ui} edits={articleEdits} onEdits={(e) => setEdits({ ...edits, [ui.prepId]: e })} onBack={() => setStep("label")} onGenerate={() => generate.mutate(undefined)} generating={generate.isPending} nav={articleNav} canWrite={canWrite} errors={measureErrors} demo={mode === "demo"} />
      ) : null}

      {step === "listing" && draft && form ? (
        saved ? (
          <Card className="flex flex-col items-center gap-4 py-10 text-center">
            <IconTile icon={<Check />} tone="accent" size={52} />
            <div>
              <h2 className="text-lg font-semibold">{saved.published ? "Annonce mise en vente" : "Brouillon enregistré"}</h2>
              <p className="mt-1 text-sm text-text-muted">{saved.published ? `« ${saved.item.title} » est en vente${account ? ` sur ${account.label}` : ""}${mode === "demo" ? " (simulation)" : ""}. Elle apparaît dans votre dressing intelligent.` : `« ${saved.item.title} » est enregistré en brouillon (statut « En stock »). Publiez-le quand vous voulez.`}</p>
              {remaining > 0 ? <p className="mt-1 text-sm text-text-muted">Encore {remaining} article{remaining > 1 ? "s" : ""} dans cet envoi.</p> : null}
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <Link to={`/app/items/${saved.item.id}`}><Button variant="secondary">Voir l'article</Button></Link>
              {saved.published ? <Link to="/app/dressing"><Button variant="secondary">Ouvrir le dressing</Button></Link> : null}
              <Link to="/studio/depot"><Button variant="secondary">Dépôt de photos</Button></Link>
              <Link to="/studio/photos-portees"><Button variant="secondary">Photos portées</Button></Link>
              <Button icon={<Sparkles />} onClick={next}>Article suivant</Button>
            </div>
          </Card>
        ) : (
          <div className="flex flex-col gap-3">
            {articleNav}
            {shareNote ? <Alert tone="info">{shareNote}</Alert> : null}
            <DraftCard draft={draft} form={form} onForm={setForm} cover={byId.get(articlePhotoIds[0] ?? "")?.url ?? null} purchasePriceCents={hints.purchasePriceCents} account={account} mode={mode} canWrite={canWrite} canPublish={canPublish} onSave={(publish) => save.mutate(publish)} saving={save.isPending ? save.variables ?? null : null} />
            <div className="flex justify-start"><Button variant="ghost" icon={<ArrowLeft />} onClick={() => setStep("measures")}>Revenir aux mesures</Button></div>
          </div>
        )
      ) : null}

      {saved ? null : <p className="mt-3 text-xs text-text-muted">Rien n'est publié sans votre clic. <button type="button" className="underline underline-offset-2" onClick={() => navigate("/app/settings/ai")}>Réglages de l'IA</button></p>}
    </>
  );
}

/**
 * Attente d'une réponse de l'IA (Studio) : ce qui se passe, combien de temps, et pourquoi ça peut attendre.
 * L'IA tourne sur le serveur de Selio et traite les demandes à tour de rôle : avec plusieurs vendeurs en même temps,
 * la demande attend son tour (rien n'est perdu ; la page peut rester ouverte en arrière-plan).
 */
function AiWait({ what, className }: { what: string; className?: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" aria-live="polite" className={cn("rounded-lg border border-accent/30 bg-accent-soft/40 p-3 text-sm", className)} data-testid="ai-wait">
      <p className="font-medium text-accent">{what} <span className="num text-text-muted">({seconds} s)</span></p>
      <p className="mt-1 text-text-muted">
        En général moins d'une minute. L'IA traite les demandes des vendeurs à tour de rôle : si d'autres génèrent en même temps, la vôtre attend son tour, sans rien perdre. Vous pouvez continuer ailleurs et revenir.
      </p>
    </div>
  );
}

/** Déplace la photo `from` à la place `to` (les autres glissent d'un cran). */
export function movePhoto<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item!);
  return out;
}
