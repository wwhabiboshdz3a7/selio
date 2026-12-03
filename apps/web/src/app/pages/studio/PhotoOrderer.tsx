import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ChevronLeft, ChevronRight, GripVertical, ImagePlus, Star, Trash2 } from "lucide-react";
import { IconButton, cn, tink } from "@selio/ui";

export interface OrderablePhoto {
  id: string;
  url: string;
  alt?: string;
}

/** Déplace l'élément `from` à la place `to` (les autres glissent d'un cran). */
export function movePhoto<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length || to < 0 || to >= list.length || from === to) return [...list];
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item!);
  return out;
}

/**
 * Photos d'une annonce, dans l'ordre de l'annonce : la première est la couverture.
 *
 * - Ordinateur : glisser-déposer une photo sur une autre.
 * - Téléphone : maintenir la poignée et glisser le doigt (événements pointeur, sans faire défiler la page),
 *   ou les flèches.
 * - « Couverture » : l'étoile met la photo en premier.
 *
 * Chaque photo est identifiée par son `id` (jamais par sa position), si bien que changer la 2e ou la
 * 3e photo ne touche jamais une autre photo.
 */
export function PhotoOrderer({ photos, onChange, onRemove, onAdd, max, className, testIdPrefix = "studio-photo" }: {
  photos: readonly OrderablePhoto[];
  onChange: (next: OrderablePhoto[]) => void;
  onRemove?: (id: string) => void;
  onAdd?: () => void;
  max?: number;
  className?: string;
  testIdPrefix?: string;
}) {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const commit = (from: number, to: number) => {
    if (from === to) return;
    onChange(movePhoto(photos, from, to));
    tink();
  };

  // Glisser au doigt (ou au stylet) depuis la poignée : on suit le pointeur et on repère la photo survolée.
  const indexAt = (x: number, y: number): number | null => {
    const el = document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-photo-index]");
    if (!el || !gridRef.current?.contains(el)) return null;
    const i = Number(el.dataset.photoIndex);
    return Number.isInteger(i) ? i : null;
  };
  const onHandleDown = (i: number) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.pointerType === "mouse") return; // la souris passe par le glisser-déposer natif
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDragFrom(i);
    setOver(i);
  };
  const onHandleMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (dragFrom === null) return;
    const i = indexAt(e.clientX, e.clientY);
    if (i !== null) setOver(i);
  };
  const onHandleUp = () => {
    if (dragFrom !== null && over !== null) commit(dragFrom, over);
    setDragFrom(null);
    setOver(null);
  };

  return (
    <div ref={gridRef} className={cn("grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4", className)}>
      {photos.map((p, i) => (
        <figure
          key={p.id}
          data-photo-index={i}
          draggable
          onDragStart={(e) => { e.dataTransfer.setData("text/plain", p.id); setDragFrom(i); }}
          onDragOver={(e) => { e.preventDefault(); setOver(i); }}
          onDragEnd={() => { setDragFrom(null); setOver(null); }}
          onDrop={(e) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/plain");
            const from = photos.findIndex((x) => x.id === id);
            if (from >= 0) commit(from, i);
            setDragFrom(null);
            setOver(null);
          }}
          className={cn(
            "group relative aspect-square cursor-grab overflow-hidden rounded-lg bg-surface ring-offset-2 active:cursor-grabbing",
            over === i && dragFrom !== null && dragFrom !== i && "ring-2 ring-accent",
            dragFrom === i && "opacity-60",
          )}
          data-testid={`${testIdPrefix}-${i}`}
        >
          <img src={p.url} alt={p.alt || `Photo ${i + 1}`} className="pointer-events-none size-full object-cover" />
          {i === 0 ? (
            <span className="absolute top-1.5 left-1.5 rounded-full bg-surface-strong px-2 py-0.5 text-xs font-bold text-on-strong shadow-sm">Couverture</span>
          ) : (
            <span className="absolute top-1.5 left-1.5 rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-white">{i + 1}</span>
          )}
          {/* Toujours visibles (téléphone, tablette) : couverture et retrait en haut, ordre en bas. */}
          <div className="absolute top-1 right-1 flex gap-0.5">
            {i > 0 ? <IconButton label={`Mettre la photo ${i + 1} en couverture`} size="sm" variant="secondary" onClick={() => commit(i, 0)}><Star /></IconButton> : null}
            {onRemove ? <IconButton label={`Retirer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => onRemove(p.id)}><Trash2 /></IconButton> : null}
          </div>
          <div className="absolute inset-x-1 bottom-1 flex items-center justify-between">
            {i > 0 ? <IconButton label={`Avancer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => commit(i, i - 1)}><ChevronLeft /></IconButton> : <span />}
            {photos.length > 1 ? (
              <button
                type="button"
                aria-label={`Glisser la photo ${i + 1} pour la déplacer`}
                onPointerDown={onHandleDown(i)}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                className="flex size-8 touch-none items-center justify-center rounded-md bg-surface/90 text-text shadow-sm md:hidden"
              >
                <GripVertical className="size-4" aria-hidden />
              </button>
            ) : null}
            {i < photos.length - 1 ? <IconButton label={`Reculer la photo ${i + 1}`} size="sm" variant="secondary" onClick={() => commit(i, i + 1)}><ChevronRight /></IconButton> : <span />}
          </div>
        </figure>
      ))}
      {onAdd && (max === undefined || photos.length < max) ? (
        <button type="button" onClick={onAdd} className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border-strong text-sm font-medium text-text-muted hover:bg-surface">
          <ImagePlus className="size-5" aria-hidden /> Ajouter
        </button>
      ) : null}
    </div>
  );
}
