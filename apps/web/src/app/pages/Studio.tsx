import { can } from "@selio/domain";
import { filePath, filesFromDrop, ignoredNote, isImageFile, pickedFiles } from "../components/import-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Camera, Check, FolderUp, ImagePlus, ScanSearch, Shirt, Sparkles, Upload, Wand2, Zap } from "lucide-react";
import { GARMENT_KINDS, GARMENT_KIND_LABELS, LABEL_FIELDS, MEASUREMENT_NAMES, STUDIO_MAX_PHOTOS, STUDIO_MODEL_MAX_PHOTOS, STUDIO_MODEL_MAX_SIDE_PX, type GarmentKind, type InventoryItem, type MarketplaceConnection, type MeasurementName, type PhotoRole } from "@selio/contracts";
import { STUDIO_LOT_MAX_PHOTOS, STUDIO_PREFILL_KEYS, listingAccounts, nextLotChunk, orderPhotosByRule, photoRuleFor, splitLotArticles, studioPrefillFromParams, suggestFloorPrice } from "@selio/domain";
import { Alert, Button, Card, Field, IconTile, Input, PageHeader, Select, Switch, cn, feedback, formatCents } from "@selio/ui";
import { MotionVideoButton } from "../../components/motion-video";
import { takeDroppedPhotos } from "../components/global-photo-drop";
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
import { PhotoOrderer } from "./studio/PhotoOrderer";
import { StudioProgress } from "./studio/StudioProgress";
import { QUICK_MODE_CONCURRENCY, descriptionPhotos, mapLimit } from "../../lib/studio/speed";
import { quickPrice } from "../../lib/studio/price";


/** Jusqu'à 400 photos en mode rapide (grand lot, retour d'Ibrahim) ; 12 au plus pour la préparation pas à pas. */
const MAX_PHOTOS = STUDIO_LOT_MAX_PHOTOS;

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
  // Ordre des photos choisi par le vendeur (couverture en premier) : gardé jusqu'à l'annonce, jamais retrié par rôle.
  const [userOrdered, setUserOrdered] = useState(false);
  const [listingOrder, setListingOrder] = useState<Record<string, string[]>>({});
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  // Dossier entier : webkitdirectory n'est pas connu de React, posé directement sur l'élément.
  useEffect(() => { folderRef.current?.setAttribute("webkitdirectory", ""); folderRef.current?.setAttribute("directory", ""); });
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
    setListingOrder({});
    setCurrent(0);
    resetDraft();
    setStep("photos");
  };
  /** Le vendeur réordonne les photos (ou choisit la couverture) avant la préparation. */
  const reorderPhotos = (next: StudioPhoto[]) => { changePhotos(() => next); setUserOrdered(true); };

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return;
    setPhotoError(null);
    // Fichiers ou dossier, de tout type : on garde les photos (dans l'ordre des noms, comme dans le dossier).
    const all = Array.from(files);
    const images = all.filter(isImageFile).sort((a, b) => filePath(a).localeCompare(filePath(b), "fr", { numeric: true }));
    const list = images.slice(0, MAX_PHOTOS - photos.length);
    const notes = [ignoredNote(all.length - images.length, "pas des photos"), images.length > list.length ? `${images.length - list.length} photo(s) au-delà de ${MAX_PHOTOS} non ajoutée(s).` : null].filter(Boolean);
    if (list.length === 0) { setPhotoError(notes.length ? `Aucune photo trouvée. ${notes.join(" ")}` : "Aucune photo trouvée dans ce que vous avez importé."); return; }
    setBusyPhotos(true);
    try {
      const out: StudioPhoto[] = [];
      for (const f of list) {
        // Réduction AVANT l'envoi : côté long ≤ 1 024 px, JPEG qualité 0,8, ≤ 1 Mo (jamais la photo en pleine taille).
        try { out.push(await reducePhoto(f)); } catch (e) { setPhotoError(e instanceof Error ? e.message : "Photo illisible"); }
      }
      if (out.length) changePhotos((p) => [...p, ...out]);
      if (notes.length) setPhotoError(notes.join(" "));
    } finally {
      setBusyPhotos(false);
    }
  };

  // Lot du dépôt de photos (`/studio?depot=<id>`, ouvert depuis « Dépôt de photos ») : ses photos, déposées depuis
  // un téléphone du compte, sont rechargées ici comme si elles venaient d'être ajoutées, puis le lot est noté ouvert.
  const [searchParams, setSearchParams] = useSearchParams();
  const depotId = searchParams.get("depot");
  // Indications pré-remplies par l'assistant (« je veux vendre ma veste Levi's taille M ») : lues une fois, puis
  // retirées de l'adresse ; le vendeur garde la main sur chaque champ.
  const [prefilled, setPrefilled] = useState<string[] | null>(null);
  useEffect(() => {
    const pre = studioPrefillFromParams(searchParams);
    if (!pre) return;
    setHints((h) => ({ brand: pre.brand ?? h.brand, size: pre.size ?? h.size, notes: pre.notes ?? h.notes, purchasePriceCents: pre.purchasePriceCents ?? h.purchasePriceCents, salePriceCents: pre.salePriceCents ?? h.salePriceCents }));
    if (pre.kind) setKindHint(pre.kind);
    setPrefilled([
      pre.kind ? GARMENT_KIND_LABELS[pre.kind] : null,
      pre.brand ? `Marque ${pre.brand}` : null,
      pre.size ? `Taille ${pre.size}` : null,
      pre.purchasePriceCents ? `Achat ${formatCents(pre.purchasePriceCents)}` : null,
      pre.salePriceCents ? `Prix souhaité ${formatCents(pre.salePriceCents)}` : null,
    ].filter((x): x is string => Boolean(x)));
    const next = new URLSearchParams(searchParams);
    for (const k of STUDIO_PREFILL_KEYS) next.delete(k);
    setSearchParams(next, { replace: true });
  }, [searchParams]);
  // Photos glissées sur une autre page (Explorateur, Finder) ou ouvertes « avec Selio » depuis l'ordinateur
  // (application installée) : reprises ici, comme si elles venaient d'être ajoutées.
  useEffect(() => {
    const dropped = takeDroppedPhotos();
    if (dropped?.length) void addFiles(dropped);
    const launch = (window as Window & { launchQueue?: { setConsumer: (c: (p: { files?: readonly { getFile: () => Promise<File> }[] }) => void) => void } }).launchQueue;
    launch?.setConsumer((p) => {
      if (!p.files?.length) return;
      void Promise.all(p.files.slice(0, MAX_PHOTOS).map((h) => h.getFile())).then((files) => addFiles(files)).catch(() => setPhotoError("Ces fichiers n'ont pas pu être ouverts."));
    });
    if (searchParams.has("depuis")) {
      const next = new URLSearchParams(searchParams);
      next.delete("depuis");
      setSearchParams(next, { replace: true });
    }
  }, []);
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
    // Requête allégée : 2 photos d'aspect (couverture d'abord), réduites à 640 px ; l'étiquette et le mètre ne sont pas renvoyés.
    const descriptionIds = articleOrder(ui).filter((id) => ui.roles[id]?.role !== "label" && ui.roles[id]?.role !== "tape");
    return client.generateListing({
      prepId: ui.prepId,
      photos: await descriptionPhotos(descriptionIds.flatMap((id) => (byId.get(id) ? [toGeneratorPhoto(byId.get(id)!)] : []))),
      connectionId: account?.id ?? null,
      hints: { ...(hints.notes.trim() ? { notes: hints.notes.trim() } : {}), ...(hints.purchasePriceCents ? { purchasePriceCents: hints.purchasePriceCents } : {}) },
    });
  }, {
    invalidate: ["ai-requests", "usage"],
    success: (d) => (d.source === "ai" ? "Annonce rédigée : relisez-la avant de publier" : "Gabarit de secours utilisé : complétez l'annonce"),
    // Prix de vente saisi avant : il est gardé, et l'avis sur le prix le compare au marché.
    onSuccess: (d) => { setDraft(d); setForm({ ...toForm(d), ...(hints.salePriceCents ? { priceCents: hints.salePriceCents } : {}) }); setSaved(null); setStep("listing"); },
  });

  /** Ordre des photos d'un article : celui fixé à l'étape Annonce, sinon celui du vendeur, sinon couverture d'après le tri. */
  function articleOrder(a: { prepId: string; photoIds: string[]; roles: UiPrep["articles"][number]["roles"] }): string[] {
    const own = listingOrder[a.prepId];
    if (own) return own;
    if (userOrdered) return photos.map((p) => p.id).filter((id) => a.photoIds.includes(id));
    return coverFirst(a.photoIds, a.roles);
  }
  const articlePhotoIds = ui ? articleOrder(ui) : photos.map((p) => p.id);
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
    // Règle de classement du type d'article (couverture), sauf ordre choisi par le vendeur.
    const ids = userOrdered || !ui || listingOrder[ui.prepId] ? articlePhotoIds : orderPhotosByRule(articlePhotoIds, (id) => ui.roles[id]?.role, photoRuleFor(session.org.settings.studio.photoRules, { title: form.title, category: form.category }));
    return persistListing(form, ids, publish, draft?.source ?? "manual");
  }, { invalidate: ["items", "overview", "nav-counts", "dressing"], success: (r) => (r.published ? "Annonce mise en vente" : "Brouillon enregistré"), onSuccess: (r) => { setSaved(r); setSeries((s) => [r, ...s]); } });

  // Mode rapide : tri des photos, puis pour CHAQUE article validation telle quelle, rédaction et enregistrement,
  // sans aucun clic intermédiaire. Les valeurs incertaines restent vides (jamais devinées) : à relire dans le stock.
  const [quick, setQuick] = useState<{ stage: string; total: number; results: { title: string; item: InventoryItem | null; error?: string }[]; published?: { queued: number; refused: { itemId: string; reason: string }[] } | null } | null>(null);
  const [quickPublish, setQuickPublish] = useState(true);
  const quickRun = useAppMutation(async () => {
    setQuick({ stage: "Tri des photos par article…", total: 0, results: [] });
    const results: { title: string; item: InventoryItem | null; error?: string }[] = [];
    const toPublish: string[] = [];
    const rules = session.org.settings.studio.photoRules;
    let done = 0;
    let found = 0;
    // Grand lot (jusqu'à 400 photos) : parts de 12 photos ; le dernier article d'une part est reporté sur la suivante,
    // car ses photos peuvent continuer (une annonce n'est jamais coupée en deux).
    let remaining = photos.map((p) => p.id);
    let carried: string[] = [];
    let part = 0;
    const parts = Math.max(1, Math.ceil(photos.length / STUDIO_MAX_PHOTOS));
    while (remaining.length > 0 || carried.length > 0) {
      const chunk = nextLotChunk(remaining, carried);
      remaining = chunk.rest;
      part++;
      const list = chunk.ids.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []));
      setQuick((q) => ({ stage: parts > 1 ? `Tri des photos, partie ${Math.min(part, parts)} sur environ ${parts}…` : "Tri des photos par article…", total: found, results: q?.results ?? [] }));
      const u = toUiPrep(await client.prepareStudio(prepareInput(list), simulatorFor(list)), list.map((p) => p.id));
      const split = splitLotArticles(u.articles, chunk.last);
      carried = split.carry;
      found += split.now.length;
      setQuick((q) => ({ stage: `Rédaction de ${found} annonce${found > 1 ? "s" : ""}…`, total: found, results: q?.results ?? [] }));
      // Performance : 2 articles à la fois (ordre des résultats gardé), requêtes allégées.
      const out = await mapLimit(split.now, QUICK_MODE_CONCURRENCY, async (a, i) => {
        try {
          // Mode rapide : les lectures à confirmer sont acceptées telles quelles (le vendeur relit ensuite dans le stock).
          const confirmAll = Object.fromEntries([...LABEL_FIELDS, ...MEASUREMENT_NAMES].map((k) => [k, true]));
          const built = buildPrepAnswers(a.article, { ...emptyEdits(), confirmed: confirmAll });
          if (a.article.status !== "validated") await client.validateStudioPrep(a.prepId, built.ok ? built.answers : { fields: {}, measurements: {} });
          const base = articleOrder(a);
          const descriptionIds = base.filter((id) => a.roles[id]?.role !== "label" && a.roles[id]?.role !== "tape");
          const d = await client.generateListing({
            prepId: a.prepId,
            photos: await descriptionPhotos(descriptionIds.flatMap((id) => (byId.get(id) ? [toGeneratorPhoto(byId.get(id)!)] : []))),
            connectionId: account?.id ?? null,
            hints: { ...(hints.notes.trim() ? { notes: hints.notes.trim() } : {}), ...(hints.purchasePriceCents ? { purchasePriceCents: hints.purchasePriceCents } : {}) },
          });
          // Règle de classement du type d'article (couverture) : appliquée sauf si le vendeur a choisi l'ordre lui-même.
          const order = userOrdered || listingOrder[a.prepId] ? base : orderPhotosByRule(base, (id) => a.roles[id]?.role, photoRuleFor(rules, { title: d.title, category: d.category }));
          // Prix du vendeur : dans la fourchette du marché, l'annonce part ; sinon elle reste en stock avec la raison.
          const price = quickPrice(hints.salePriceCents, d.suggestedPriceCents, d.priceLowCents, d.priceHighCents);
          const f = { ...toForm(d), priceCents: price.priceCents };
          const r = await persistListing(f, order, price.publish, d.source);
          if (r.published) toPublish.push(r.item.id);
          setSeries((s) => [r, ...s]);
          return { title: f.title, item: r.item, ...(price.reason ? { error: price.reason } : {}) };
        } catch (e) {
          return { title: `Article ${results.length + i + 1}`, item: null, error: errorMessage(e) };
        } finally {
          done++;
          setQuick((q) => (q ? { ...q, stage: `${done} annonce${done > 1 ? "s" : ""} sur ${found} rédigée${done > 1 ? "s" : ""}…` } : q));
        }
      });
      results.push(...out);
      setQuick((q) => (q ? { ...q, results: [...results] } : q));
    }
    const u = { articles: results };
    // Publication sur Vinted par l'extension (si demandée) : une tâche par annonce mise en vente.
    let published: { queued: number; refused: { itemId: string; reason: string }[] } | null = null;
    if (quickPublish && canPublish && toPublish.length) {
      setQuick({ stage: "Mise en file pour Vinted…", total: u.articles.length, results: [...results] });
      published = await client.publishToVinted(toPublish).catch(() => null);
    }
    setQuick({ stage: "Terminé", total: u.articles.length, results, published });
    feedback(results.some((r) => r.item) ? "success" : "error");
    return results;
  }, {
    invalidate: ["items", "overview", "nav-counts", "dressing", "ai-requests", "usage"],
    success: (r) => `${r.filter((x) => x.item).length} annonce${r.filter((x) => x.item).length > 1 ? "s" : ""} créée${r.filter((x) => x.item).length > 1 ? "s" : ""} en mode rapide`,
  });

  const reset = () => { changePhotos(() => []); setUserOrdered(false); setHints({ brand: "", size: "", notes: "", purchasePriceCents: null, salePriceCents: null }); setKindHint(""); };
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
        actions={step !== "photos" ? <Button variant="secondary" icon={<ArrowLeft />} onClick={reset}>Nouvelle annonce</Button> : <MotionVideoButton id="studio" />}
      />

      {mode === "demo" ? (
        <Alert tone="info" className="mb-5" title="Démonstration : IA simulée">
          Le simulateur ne voit pas vos photos : avec elles, l'étiquette reste illisible et aucun mètre ruban n'est vu, donc les champs restent vides avec leur question (jamais une valeur devinée). Les photos d'exemple décrivent leur étiquette et leur mètre ruban au simulateur pour montrer des lectures. Le prix conseillé vient des ventes comparables et du modèle de prix (ici de démonstration) ; mon IA perso l'explique, elle ne le choisit jamais.
        </Alert>
      ) : null}

      <StudioStepper current={step} reachable={reachable} onGo={(s) => { if (s !== "listing") setSaved(null); setStep(s); }} />

      {/* Attente claire, toujours en haut de l'écran (sur téléphone, la colonne de droite passait sous le formulaire). */}
      {prepare.isPending ? <StudioProgress task="prepare" photos={photos.length} className="mb-5" /> : null}
      {reread.isPending ? <StudioProgress task="reread" photos={photos.length} className="mb-5" /> : null}
      {generate.isPending ? <StudioProgress task="generate" photos={photos.length} className="mb-5" /> : null}
      {quickRun.isPending && quick ? <StudioProgress task="quick" photos={photos.length} detail={quick.stage} className="mb-5" /> : null}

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
          <div className="flex min-w-0 flex-col gap-4">
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-md font-semibold">Photos <span className="num text-sm font-normal text-text-muted">{photos.length}/{MAX_PHOTOS}</span></h2>
                {photos.length > 0 ? <Button size="sm" variant="ghost" onClick={() => changePhotos(() => [])}>Tout retirer</Button> : null}
              </div>
              <div
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); void filesFromDrop(e.dataTransfer).then(addFiles); }}
                className={cn("rounded-xl border border-dashed p-4 transition-colors", dragOver ? "border-accent bg-accent-soft" : "border-border-strong bg-surface-muted/40")}
              >
                {photos.length === 0 ? (
                  <div className="flex flex-col items-center gap-3 py-8 text-center">
                    <IconTile icon={<ImagePlus />} tone="accent" size={48} />
                    <div>
                      <p className="text-base font-medium text-text">Glissez vos photos ou un dossier entier ici</p>
                      <p className="text-sm text-text-muted">Fichiers ou dossier, de tout type : Selio garde les photos. Face, dos, étiquette, et le mètre ruban posé à plat sur l'article.</p>
                    </div>
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button icon={<Upload />} onClick={() => fileRef.current?.click()} loading={busyPhotos}>Importer des fichiers</Button>
                      <Button variant="secondary" icon={<FolderUp />} onClick={() => folderRef.current?.click()} disabled={busyPhotos} data-testid="studio-folder">Importer un dossier entier</Button>
                      <Button variant="secondary" icon={<Camera />} onClick={() => cameraRef.current?.click()} className="md:hidden">Prendre une photo</Button>
                    </div>
                    {mode === "demo" ? <Button variant="ghost" size="sm" icon={<Shirt />} onClick={() => void loadSamples()} disabled={busyPhotos}>Essayer avec des photos d'exemple</Button> : null}
                  </div>
                ) : (
                  <PhotoOrderer
                    photos={photos}
                    onChange={(next) => reorderPhotos(next as StudioPhoto[])}
                    onRemove={(id) => changePhotos((ps) => ps.filter((x) => x.id !== id))}
                    onAdd={() => fileRef.current?.click()}
                    max={MAX_PHOTOS}
                  />
                )}
                {photos.length > 0 ? <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="ghost" icon={<Upload />} onClick={() => fileRef.current?.click()} disabled={busyPhotos}>Ajouter des fichiers</Button><Button size="sm" variant="ghost" icon={<FolderUp />} onClick={() => folderRef.current?.click()} disabled={busyPhotos}>Ajouter un dossier</Button></div> : null}
                <input ref={fileRef} type="file" multiple className="sr-only" onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; void addFiles(f); }} aria-label="Importer des fichiers" />
                <input ref={folderRef} type="file" multiple className="sr-only" onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; void addFiles(f); }} aria-label="Importer un dossier entier" data-testid="studio-folder-input" />
                <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} aria-label="Prendre une photo" />
              </div>
              {prefilled?.length ? <div data-testid="studio-prefilled"><Alert tone="info" className="mt-3" title="Indications remplies par l'assistant">{prefilled.join(" · ")}. Ajoutez vos photos : Studio compare tout à l'étiquette, et vous pouvez tout modifier plus bas.</Alert></div> : null}
              {depotNote ? <Alert tone="info" className="mt-3" title={`Lot du dépôt : ${depotNote.title}`}>{depotNote.note ?? "Photos prises au téléphone, prêtes à être préparées."}</Alert> : null}
              {photoError ? <p role="alert" className="mt-2 text-xs text-danger">{photoError}</p> : <p className="mt-2 text-xs text-text-muted">Réduites dans votre navigateur avant l'envoi ({STUDIO_MODEL_MAX_SIDE_PX.toLocaleString("fr-FR")} px de côté long, JPEG qualité 80) ; le modèle en reçoit {STUDIO_MODEL_MAX_PHOTOS} au plus à la fois. La première sert de couverture : glissez les photos (ou touchez l'étoile) pour choisir l'ordre.</p>}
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
              <Button variant="brand" size="lg" fullWidth className="mt-4" icon={<ScanSearch />} disabled={photos.length === 0 || photos.length > STUDIO_MAX_PHOTOS || !canWrite || busyPhotos} loading={prepare.isPending} onClick={() => prepare.mutate(undefined)}>
                Préparer l'annonce
              </Button>
              <Button variant="secondary" size="lg" fullWidth className="mt-2" icon={<Zap />} disabled={photos.length === 0 || !canWrite || busyPhotos || prepare.isPending} loading={quickRun.isPending} onClick={() => quickRun.mutate(undefined)} data-testid="studio-quick">
                Mode rapide : tout faire
              </Button>
              <p className="mt-1 text-center text-xs text-text-muted">Toutes les photos d'un coup, jusqu'à {STUDIO_LOT_MAX_PHOTOS} : Selio reconnaît chaque article, le trie selon vos <Link to="/studio/regles" className="underline underline-offset-2">règles de classement</Link>, rédige et enregistre les annonces, sans étape à valider. Vous relisez ensuite dans le stock.</p>
              {photos.length > STUDIO_MAX_PHOTOS ? <p className="mt-1 text-center text-xs font-medium text-text" data-testid="studio-lot-note">{photos.length} photos : la préparation pas à pas va jusqu'à {STUDIO_MAX_PHOTOS} photos ; pour ce grand lot, utilisez le mode rapide.</p> : null}
              {canPublish ? (
                <div className="mt-3 rounded-lg border border-border p-3" data-testid="studio-quick-publish">
                  <Switch label="Publier sur Vinted ensuite ?" description="Par l'extension Selio, Chrome ouvert. Seules les annonces au prix du marché partent." checked={quickPublish} onChange={setQuickPublish} />
                </div>
              ) : null}
              {quick ? (
                <div className="mt-3 rounded-lg border border-border p-3 text-sm" data-testid="studio-quick-status">
                  {quickRun.isPending ? <p className="font-semibold text-text">{quick.stage}</p> : <p className="text-md font-bold text-text">{quick.results.filter((r) => r.item).length} annonce(s) créée(s) sur {quick.total}</p>}
                  {!quickRun.isPending && quick.published ? <p className="mt-1 text-xs text-text-muted">{quick.published.queued} en file pour Vinted : l'extension les publie une par une dans les prochaines minutes.{quick.published.refused.length ? ` ${quick.published.refused.length} non publiée(s) : ${quick.published.refused[0]!.reason}` : ""}</p> : null}
                  {quick.results.length ? (
                    <ul className="mt-2 flex flex-col gap-1">
                      {quick.results.map((r, i) => (
                        <li key={i} className="flex min-w-0 items-center gap-2">
                          {r.item ? <Check className="size-4 shrink-0 text-success" aria-hidden /> : <span className="size-4 shrink-0 text-center text-danger" aria-hidden>!</span>}
                          {r.item ? <span className="min-w-0 truncate"><Link to={`/app/items/${r.item.id}`} className="font-medium text-accent hover:underline">{r.title}</Link>{r.error ? <span className="text-warning"> · {r.error}</span> : null}</span> : <span className="truncate text-text-muted">{r.title} : {r.error}</span>}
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
          </Card>
        </div>
      ) : null}

      {step === "sort" && prep ? (
        <SortStep prep={prep} photos={photos} assignment={assignment} onChange={setAssignment} onContinue={() => setStep("label")} onReread={() => reread.mutate(undefined)} busy={reread.isPending} canWrite={canWrite} />
      ) : null}

      {step === "label" && prep && ui ? (
        <LabelStep ui={ui} prep={prep} photos={byId} edits={articleEdits} onEdits={(e) => setEdits({ ...edits, [ui.prepId]: e })} onBack={() => setStep("sort")} onNext={() => setStep("measures")} nav={articleNav} canWrite={canWrite} />
      ) : null}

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
            {ui && articlePhotoIds.length > 1 ? (
              <Card>
                <h2 className="text-md font-semibold">Ordre des photos de l'annonce</h2>
                <p className="mt-1 mb-3 text-sm text-text-muted">La première est la couverture sur Vinted. Glissez les photos ou touchez l'étoile.</p>
                <PhotoOrderer
                  testIdPrefix="listing-photo"
                  photos={articlePhotoIds.flatMap((id) => (byId.get(id) ? [byId.get(id)!] : []))}
                  onChange={(next) => setListingOrder((o) => ({ ...o, [ui.prepId]: next.map((p) => p.id) }))}
                />
              </Card>
            ) : null}
            <DraftCard draft={draft} form={form} onForm={setForm} cover={byId.get(articlePhotoIds[0] ?? "")?.url ?? null} photoCount={articlePhotoIds.length} purchasePriceCents={hints.purchasePriceCents} account={account} mode={mode} canWrite={canWrite} canPublish={canPublish} onSave={(publish) => save.mutate(publish)} saving={save.isPending ? save.variables ?? null : null} />
            <div className="flex justify-start"><Button variant="ghost" icon={<ArrowLeft />} onClick={() => setStep("measures")}>Revenir aux mesures</Button></div>
          </div>
        )
      ) : null}

      {saved ? null : <p className="mt-3 text-xs text-text-muted">Rien n'est publié sans votre clic. <button type="button" className="underline underline-offset-2" onClick={() => navigate("/app/settings/ai")}>Réglages de l'IA</button></p>}
    </>
  );
}
