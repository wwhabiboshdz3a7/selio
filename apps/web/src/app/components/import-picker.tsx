import { useEffect, useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileUp, FolderUp } from "lucide-react";
import { cn } from "@selio/ui";

/**
 * Import de fichiers ET de dossiers, de tout type (retour d'Ibrahim, décembre 2026) : partout où l'on importe
 * quelque chose, deux boutons (« Fichiers », « Dossier entier ») et le glisser-déposer de fichiers comme de
 * dossiers. Aucun type n'est refusé au choix : chaque écran garde ce qui lui sert et dit ce qu'il a laissé de côté.
 */

/** Nombre maximal de fichiers lus dans un dossier (au-delà, ignorés et signalés). */
export const IMPORT_MAX_FILES = 2000;

/** Les fichiers d'un dossier gardent leur chemin (« dossier/sous-dossier/photo.jpg ») quand le navigateur le donne. */
export function filePath(f: File): string {
  const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath;
  return rel && rel.length > 0 ? rel : f.name;
}

/** Fichiers cachés ou système d'un dossier (.DS_Store, Thumbs.db, desktop.ini, __MACOSX…) : jamais importés. */
export function isJunkFile(f: File): boolean {
  const p = filePath(f);
  return /(^|\/)(\.[^/]+|__MACOSX\/.*|Thumbs\.db|desktop\.ini)$/i.test(p) || p.split("/").some((seg) => seg.startsWith(".") || seg === "__MACOSX");
}

type Entry = { isFile: boolean; isDirectory: boolean; name: string; fullPath?: string; file?: (ok: (f: File) => void, ko: (e: unknown) => void) => void; createReader?: () => { readEntries: (ok: (e: Entry[]) => void, ko: (e: unknown) => void) => void } };

async function readEntry(entry: Entry, out: File[], max: number): Promise<void> {
  if (out.length >= max) return;
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((ok) => entry.file!(ok, () => ok(null)));
    if (f) {
      const path = (entry.fullPath ?? f.name).replace(/^\//, "");
      try { Object.defineProperty(f, "webkitRelativePath", { value: path }); } catch { /* chemin facultatif */ }
      out.push(f);
    }
    return;
  }
  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    // readEntries rend les entrées par paquets : on relit jusqu'à un paquet vide.
    for (;;) {
      const batch = await new Promise<Entry[]>((ok) => reader.readEntries(ok, () => ok([])));
      if (batch.length === 0 || out.length >= max) break;
      for (const e of batch) await readEntry(e, out, max);
    }
  }
}

/** Fichiers d'un glisser-déposer, dossiers parcourus (sous-dossiers compris) ; repli sur la liste simple. */
export async function filesFromDrop(dt: DataTransfer, max = IMPORT_MAX_FILES): Promise<File[]> {
  const items = Array.from(dt.items ?? []);
  const entries = items.map((i) => (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null);
  if (entries.some((e) => e?.isDirectory)) {
    const out: File[] = [];
    for (const e of entries) if (e) await readEntry(e, out, max);
    return out.filter((f) => !isJunkFile(f));
  }
  return Array.from(dt.files ?? []).slice(0, max).filter((f) => !isJunkFile(f));
}

/** Liste choisie (fichiers ou dossier) : fichiers cachés retirés, plafond appliqué. */
export function pickedFiles(list: FileList | null, max = IMPORT_MAX_FILES): File[] {
  return Array.from(list ?? []).filter((f) => !isJunkFile(f)).slice(0, max);
}

export function ImportPicker({ onFiles, multiple = true, disabled, filesLabel = "Importer des fichiers", folderLabel = "Importer un dossier entier", hint = "Fichiers ou dossier, de tout type.", dropzone = false, children, className, testId, ariaLabel }: {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  filesLabel?: string;
  folderLabel?: string;
  hint?: ReactNode;
  /** Zone de glisser-déposer autour des boutons. */
  dropzone?: boolean;
  children?: ReactNode;
  className?: string;
  testId?: string;
  ariaLabel?: string;
}) {
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    // webkitdirectory n'est pas une propriété connue de React : posée directement sur l'élément.
    folderRef.current?.setAttribute("webkitdirectory", "");
    folderRef.current?.setAttribute("directory", "");
  }, []);
  const onDrop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    const files = await filesFromDrop(e.dataTransfer);
    if (files.length) onFiles(files);
  };
  const btn = "inline-flex max-w-full cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-3 py-2 text-sm font-medium text-text hover:bg-surface-muted aria-disabled:cursor-not-allowed aria-disabled:opacity-60 max-md:min-h-11";
  const body = (
    <>
      {children}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} aria-disabled={disabled} onClick={() => !disabled && filesRef.current?.click()} data-testid={testId ? `${testId}-files` : undefined}><FileUp className="size-4 shrink-0 text-text-muted" aria-hidden />{filesLabel}</button>
        <button type="button" className={btn} aria-disabled={disabled} onClick={() => !disabled && folderRef.current?.click()} data-testid={testId ? `${testId}-folder` : undefined}><FolderUp className="size-4 shrink-0 text-text-muted" aria-hidden />{folderLabel}</button>
      </div>
      {hint ? <p className="text-xs text-text-muted">{hint}</p> : null}
      <input ref={filesRef} type="file" multiple={multiple} className="sr-only" aria-label={ariaLabel ?? filesLabel} disabled={disabled} onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; if (f.length) onFiles(f); }} data-testid={testId ? `${testId}-files-input` : undefined} />
      <input ref={folderRef} type="file" multiple className="sr-only" aria-label={folderLabel} disabled={disabled} onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; if (f.length) onFiles(f); }} data-testid={testId ? `${testId}-folder-input` : undefined} />
    </>
  );
  if (!dropzone) return <div className={cn("flex flex-col gap-1.5", className)} data-testid={testId}>{body}</div>;
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void onDrop(e)}
      className={cn("flex flex-col gap-2 rounded-xl border border-dashed p-4 transition-colors", over ? "border-accent bg-accent-soft" : "border-border-strong bg-surface-muted/40", className)}
      data-testid={testId}
    >
      {body}
    </div>
  );
}

/** Photos parmi des fichiers de tout type (type image, ou extension d'image dont HEIC d'iPhone). */
export function isImageFile(f: File): boolean {
  return f.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|tiff?)$/i.test(f.name);
}

/** Phrase « 3 fichiers laissés de côté (pas des photos) », ou null. */
export function ignoredNote(ignored: number, what: string): string | null {
  return ignored > 0 ? `${ignored} fichier${ignored > 1 ? "s" : ""} laissé${ignored > 1 ? "s" : ""} de côté (${what}).` : null;
}

/**
 * Photo d'un article en data URL : JPEG, PNG ou WebP assez léger tel quel (type réel vérifié) ; sinon (trop lourd,
 * HEIC, autre format d'image lisible par le navigateur) réduit en JPEG. Erreur claire si l'image est illisible.
 */
export async function photoDataUrl(f: File, maxBytes: number): Promise<string> {
  const { photoFileProblem, readAsDataUrl } = await import("../../lib/photo-files");
  const problem = await photoFileProblem(f, { maxBytes });
  if (!problem) return readAsDataUrl(f);
  const { reducePhoto } = await import("../../lib/studio/reduce");
  try {
    return (await reducePhoto(f)).url;
  } catch {
    throw new Error(`${f.name} : image illisible par votre navigateur (${problem})`);
  }
}

/** Deux cases « Ajouter des fichiers » et « Ajouter un dossier » dans une grille de photos. */
export function AddPhotoTiles({ onFiles }: { onFiles: (files: File[]) => void }) {
  const folderRef = useRef<HTMLInputElement>(null);
  useEffect(() => { folderRef.current?.setAttribute("webkitdirectory", ""); folderRef.current?.setAttribute("directory", ""); }, []);
  const tile = "flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed border-border-strong p-1 text-center text-xs text-text-muted hover:bg-surface-muted focus-within:ring-2 focus-within:ring-accent";
  return (
    <>
      <label className={tile}>
        <FileUp className="size-5" aria-hidden />
        Ajouter des fichiers
        <input type="file" multiple className="sr-only" aria-label="Ajouter des photos" onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; if (f.length) onFiles(f); }} />
      </label>
      <label className={tile}>
        <FolderUp className="size-5" aria-hidden />
        Ajouter un dossier
        <input ref={folderRef} type="file" multiple className="sr-only" aria-label="Ajouter un dossier de photos" onChange={(e) => { const f = pickedFiles(e.target.files); e.target.value = ""; if (f.length) onFiles(f); }} />
      </label>
    </>
  );
}

/**
 * Textes lisibles parmi des fichiers de tout type (JSON, CSV, TXT, ou toute extension dont le contenu est du texte) :
 * les images, archives et fichiers binaires sont laissés de côté. `maxBytes` par fichier.
 */
export async function readTextFiles(files: readonly File[], maxBytes = 2_000_000): Promise<{ texts: { name: string; content: string }[]; skipped: number }> {
  const texts: { name: string; content: string }[] = [];
  let skipped = 0;
  for (const f of files) {
    if (isImageFile(f) || /\.(zip|rar|7z|gz|pdf|exe|dmg|mp4|mov|mp3)$/i.test(f.name) || f.size > maxBytes || f.size === 0) { skipped++; continue; }
    const content = await f.text().catch(() => "");
    // Contenu binaire (octet nul, trop de caractères de remplacement) : ce n'est pas du texte.
    if (!content || content.includes("\u0000") || (content.match(/�/g)?.length ?? 0) > content.length / 20) { skipped++; continue; }
    texts.push({ name: filePath(f), content });
  }
  return { texts, skipped };
}
