import { useEffect, useRef, useState } from "react";
import { ignoredNote, isImageFile, pickedFiles } from "../../components/import-picker";
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Camera, Clock, FolderUp, ImagePlus, Inbox, Sparkles, Trash2, Upload, X } from "lucide-react";
import { STUDIO_DROP_MAX_PHOTOS, STUDIO_DROP_TTL_DAYS, type StudioDrop } from "@selio/contracts";
import { can } from "@selio/domain";
import { Alert, Button, Card, ConfirmDialog, EmptyState, Field, IconButton, Input, PageHeader, Tag, formatRelative } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../../lib/data/provider";
import { reducePhoto, toGeneratorPhoto, type ReducedPhoto } from "../../../lib/studio/reduce";
import { errorMessage } from "../../../lib/errors";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";

/** Adresse de Studio qui ouvre un lot du dépôt (le PC prépare l'annonce avec ses photos). */
export const studioDropOpenPath = (id: string) => `/studio?depot=${encodeURIComponent(id)}`;

const daysLeft = (iso: string, now = Date.now()) => Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 86_400_000));

/**
 * Dépôt de photos de Studio (téléphone → PC). Sur le téléphone : on prend (ou choisit) les photos d'un article,
 * elles sont RÉDUITES sur le téléphone (1 024 px, JPEG 0,8) puis envoyées dans le stockage du compte, en un lot
 * nommé. Sur le PC : la liste des lots du compte ; « Préparer l'annonce » ouvre Studio avec les photos du lot.
 * Temporaire : un lot et ses photos sont effacés 7 jours après le dépôt (ou à la main).
 */
export default function StudioDrops() {
  const client = useClient();
  const { mode } = useData();
  const session = useRequiredSession();
  const navigate = useNavigate();
  const canUse = can(session.role, "studio.generate");
  const drops = useQuery({ queryKey: ["studio-drops"], queryFn: () => client.listStudioDrops(), refetchInterval: 30_000, enabled: canUse });
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<ReducedPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [removing, setRemoving] = useState<StudioDrop | null>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  useEffect(() => { folderRef.current?.setAttribute("webkitdirectory", ""); folderRef.current?.setAttribute("directory", ""); });

  const addFiles = async (files: FileList | File[] | null) => {
    if (!files) return;
    setPhotoError(null);
    // Fichiers ou dossier, de tout type : on garde les photos.
    const all = Array.from(files);
    const images = all.filter(isImageFile);
    const list = images.slice(0, STUDIO_DROP_MAX_PHOTOS - photos.length);
    if (list.length === 0) {
      setPhotoError(photos.length >= STUDIO_DROP_MAX_PHOTOS ? `${STUDIO_DROP_MAX_PHOTOS} photos au plus par lot.` : `Aucune photo trouvée. ${ignoredNote(all.length, "pas des photos") ?? ""}`.trim());
      return;
    }
    const skipped = ignoredNote(all.length - images.length, "pas des photos");
    setBusy(true);
    try {
      const out: ReducedPhoto[] = [];
      // Réduction sur le téléphone, une photo à la fois (mémoire), AVANT tout envoi.
      for (const f of list) {
        try {
          out.push(await reducePhoto(f));
        } catch (e) {
          setPhotoError(e instanceof Error ? e.message : "Photo illisible");
        }
      }
      if (out.length) setPhotos((p) => [...p, ...out].slice(0, STUDIO_DROP_MAX_PHOTOS));
      if (skipped) setPhotoError(skipped);
    } finally {
      setBusy(false);
      if (cameraRef.current) cameraRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  };

  const send = useAppMutation(() => client.createStudioDrop({ title: title.trim(), note: note.trim() || null, photos: photos.map(toGeneratorPhoto) }), {
    invalidate: ["studio-drops"],
    success: (d) => `Lot « ${d.title} » déposé : ${d.photoKeys.length} photo${d.photoKeys.length > 1 ? "s" : ""}`,
    onSuccess: () => {
      setTitle("");
      setNote("");
      setPhotos([]);
    },
  });
  const remove = useAppMutation((d: StudioDrop) => client.deleteStudioDrop(d.id), { invalidate: ["studio-drops"], success: "Lot effacé avec ses photos", onSuccess: () => setRemoving(null) });

  if (!canUse) return <Alert tone="info">Votre rôle ne permet pas de déposer des photos pour Studio.</Alert>;

  return (
    <>
      <PageHeader
        eyebrow="Selio Studio"
        title="Dépôt de photos"
        description={`Prenez les photos d'un article sur votre téléphone : elles arrivent sur le compte et vous préparez l'annonce depuis le PC. Les lots sont effacés au bout de ${STUDIO_DROP_TTL_DAYS} jours.`}
      />
      {mode === "demo" ? <Alert tone="info" className="mb-4">Démonstration : les lots restent dans cet onglet, rien n'est envoyé.</Alert> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,420px)_1fr]">
        <Card data-testid="drop-form">
          <h2 className="flex items-center gap-2 text-md font-semibold"><Camera className="size-4 text-accent" aria-hidden />Déposer un article</h2>
          <p className="mt-1 text-sm text-text-muted">Un lot = les photos d'un seul article (face, dos, étiquette, défauts, mètre ruban). {STUDIO_DROP_MAX_PHOTOS} photos au plus.</p>
          <div className="mt-4 flex flex-col gap-3">
            <Field label="Nom du lot" required>{(p) => <Input id={p.id} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="ex. Veste Levi's bleue" data-testid="drop-title" />}</Field>
            <Field label="Note pour la personne au PC" hint="Facultatif : prix d'achat, défaut à signaler…">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}</Field>
            <div className="flex flex-wrap gap-2">
              <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" aria-label="Prendre une photo" onChange={(e) => void addFiles(e.target.files)} data-testid="drop-camera" />
              <input ref={galleryRef} type="file" multiple className="sr-only" aria-label="Importer des fichiers" onChange={(e) => void addFiles(pickedFiles(e.target.files))} data-testid="drop-gallery" />
              <input ref={folderRef} type="file" multiple className="sr-only" aria-label="Importer un dossier" onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; void addFiles(f); }} data-testid="drop-folder" />
              <Button variant="secondary" onClick={() => cameraRef.current?.click()} disabled={busy || photos.length >= STUDIO_DROP_MAX_PHOTOS}><Camera aria-hidden />Prendre une photo</Button>
              <Button variant="secondary" onClick={() => galleryRef.current?.click()} disabled={busy || photos.length >= STUDIO_DROP_MAX_PHOTOS}><ImagePlus aria-hidden />Importer des fichiers</Button>
              <Button variant="secondary" onClick={() => folderRef.current?.click()} disabled={busy || photos.length >= STUDIO_DROP_MAX_PHOTOS}><FolderUp aria-hidden />Importer un dossier</Button>
            </div>
            {photoError ? <Alert tone="warning">{photoError}</Alert> : null}
            {photos.length ? (
              <ul className="grid grid-cols-4 gap-2" aria-label="Photos du lot">
                {photos.map((p, i) => (
                  <li key={p.id} className="relative">
                    <img src={p.url} alt={`Photo ${i + 1}`} className="aspect-square w-full rounded-md border border-border object-cover" />
                    <button type="button" aria-label={`Retirer la photo ${i + 1}`} onClick={() => setPhotos((list) => list.filter((x) => x.id !== p.id))} className="absolute top-1 right-1 inline-flex size-6 items-center justify-center rounded-full bg-black/60 text-white"><X className="size-3.5" aria-hidden /></button>
                  </li>
                ))}
              </ul>
            ) : null}
            <Button variant="accent" size="lg" fullWidth onClick={() => send.mutate(undefined)} loading={send.isPending || busy} disabled={!title.trim() || photos.length === 0} data-testid="drop-send">
              <Upload aria-hidden />{photos.length ? `Envoyer ${photos.length} photo${photos.length > 1 ? "s" : ""}` : "Envoyer"}
            </Button>
            {send.isError ? <Alert tone="danger">{errorMessage(send.error)}</Alert> : null}
          </div>
        </Card>

        <Card padding="none">
          <div className="flex items-center justify-between gap-2 px-4 pt-4 md:px-5">
            <h2 className="flex items-center gap-2 text-md font-semibold"><Inbox className="size-4 text-accent" aria-hidden />Lots reçus</h2>
            <span className="text-xs text-text-muted">Mis à jour toutes les 30 s</span>
          </div>
          <QueryBoundary query={drops} skeleton="spinner">
            {(list) =>
              list.length === 0 ? (
                <div className="p-4"><EmptyState icon={<Inbox />} title="Aucun lot pour le moment" description="Les photos déposées depuis un téléphone du compte apparaissent ici." /></div>
              ) : (
                <ul className="mt-3 divide-y divide-border">
                  {list.map((d) => <DropRow key={d.id} drop={d} onOpen={() => navigate(studioDropOpenPath(d.id))} onRemove={() => setRemoving(d)} />)}
                </ul>
              )
            }
          </QueryBoundary>
        </Card>
      </div>
      <ConfirmDialog open={removing !== null} onClose={() => setRemoving(null)} onConfirm={() => removing && remove.mutate(removing)} loading={remove.isPending} danger title="Effacer ce lot ?" description="Le lot et ses photos sont effacés du compte. Une annonce déjà préparée avec ces photos n'est pas touchée." confirmLabel="Effacer" />
    </>
  );
}

function DropRow({ drop, onOpen, onRemove }: { drop: StudioDrop; onOpen: () => void; onRemove: () => void }) {
  const client = useClient();
  const [thumb, setThumb] = useState<string | null>(null);
  const first = drop.photoKeys[0] ?? null;
  useEffect(() => {
    let alive = true;
    if (first) client.studioDropPhotoUrl(first).then((u) => alive && setThumb(u)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, first]);
  const left = daysLeft(drop.expiresAt);
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center md:px-5" data-testid={`drop-${drop.id}`}>
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {thumb ? <img src={thumb} alt="" className="size-14 shrink-0 rounded-md border border-border object-cover" /> : <span className="size-14 shrink-0 rounded-md border border-border bg-surface-muted" aria-hidden />}
        <div className="min-w-0">
          <p className="truncate text-base font-semibold text-text">{drop.title}</p>
          <p className="text-sm text-text-muted">{drop.photoKeys.length} photo{drop.photoKeys.length > 1 ? "s" : ""} · {drop.createdByName ? `par ${drop.createdByName} · ` : ""}{formatRelative(drop.createdAt)}</p>
          {drop.note ? <p className="mt-0.5 line-clamp-2 text-sm text-text">{drop.note}</p> : null}
          <div className="mt-1 flex flex-wrap gap-1">
            {drop.usedAt ? <Tag>Déjà ouvert dans Studio</Tag> : <Tag accent>Nouveau</Tag>}
            <Tag><Clock className="size-3" aria-hidden />Effacé dans {left} jour{left > 1 ? "s" : ""}</Tag>
          </div>
        </div>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button variant="accent" size="sm" onClick={onOpen} data-testid={`drop-open-${drop.id}`}><Sparkles aria-hidden />Préparer l'annonce</Button>
        <IconButton label="Effacer le lot" variant="ghost" onClick={onRemove}><Trash2 /></IconButton>
      </div>
    </li>
  );
}
