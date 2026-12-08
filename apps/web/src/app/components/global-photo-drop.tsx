import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { ImagePlus } from "lucide-react";
import { filesFromDrop, isImageFile } from "./import-picker";

/**
 * Sur ordinateur, glisser des photos depuis l'Explorateur (Windows) ou le Finder (Mac) sur N'IMPORTE QUELLE page de
 * Selio ouvre Studio avec elles : plus besoin de chercher le bon écran. Les zones de dépôt existantes (photos d'un
 * article, import CSV, Studio lui-même) gardent la main : un dépôt qu'elles prennent n'est jamais détourné.
 * Les photos passent de page en page en mémoire seulement (jamais envoyées avant que Studio ne les réduise).
 */
let pending: File[] | null = null;

/** Photos déposées ailleurs, à reprendre une fois par Studio (null s'il n'y en a pas). */
export function takeDroppedPhotos(): File[] | null {
  const p = pending;
  pending = null;
  return p;
}

/** Pages qui ont leur propre zone de dépôt : le dépôt global s'efface. */
const OWN_DROP = ["/studio", "/app/items/import", "/app/settings", "/track/photo", "/app/automatisation/reponse"];

const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes("Files");
const onFileInput = (t: EventTarget | null) => Boolean((t as HTMLElement | null)?.closest?.("input[type=file], [data-dropzone]"));

export function GlobalPhotoDrop() {
  const [over, setOver] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const depth = useRef(0);
  const off = OWN_DROP.some((p) => pathname === p || pathname.startsWith(`${p}/`)) || /^\/app\/items\/[^/]+/.test(pathname);

  useEffect(() => {
    if (off) { setOver(false); return; }
    const enter = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current += 1; setOver(true); };
    const leave = (e: DragEvent) => { if (!hasFiles(e)) return; depth.current = Math.max(0, depth.current - 1); if (depth.current === 0) setOver(false); };
    const overHandler = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented || onFileInput(e.target)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const drop = (e: DragEvent) => {
      depth.current = 0;
      setOver(false);
      if (!hasFiles(e) || e.defaultPrevented || onFileInput(e.target) || !e.dataTransfer) return;
      e.preventDefault();
      void filesFromDrop(e.dataTransfer).then((files) => {
        const photos = files.filter(isImageFile);
        if (photos.length === 0) return;
        pending = photos;
        navigate("/studio?depuis=depot");
      });
    };
    const end = () => { depth.current = 0; setOver(false); };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragleave", leave);
    window.addEventListener("dragover", overHandler);
    window.addEventListener("drop", drop);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("dragover", overHandler);
      window.removeEventListener("drop", drop);
      window.removeEventListener("dragend", end);
    };
  }, [off, navigate]);

  if (!over || off) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center bg-accent/10 p-6 backdrop-blur-[1px]" data-testid="global-photo-drop" aria-hidden>
      <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-accent bg-surface px-8 py-7 text-center shadow-2xl">
        <ImagePlus className="size-9 text-accent" />
        <p className="text-md font-semibold text-text">Déposez vos photos</p>
        <p className="text-sm text-text-muted">Selio Studio s'ouvre avec elles : il les range par article et rédige l'annonce.</p>
      </div>
    </div>
  );
}
