import { useState } from "react";
import { PlayCircle } from "lucide-react";
import { Dialog, cn } from "@selio/ui";

/**
 * Vidéos en motion design de Selio (scripts/motion, `pnpm motion:video`) : des ANIMATIONS explicatives aux données
 * fictives, jamais présentées comme des captures de l'application (celles-ci sont les tutoriels de l'aide).
 */
export const MOTION_VIDEOS = {
  "selio-en-30-secondes": { title: "Selio en 30 secondes", seconds: 30 },
  "negociation-ia": { title: "La négociation par l'IA", seconds: 20 },
  comptabilite: { title: "La comptabilité, tenue toute seule", seconds: 19 },
  studio: { title: "Selio Studio : des photos à l'annonce", seconds: 20 },
  "gestion-stock": { title: "La gestion de stock intelligente", seconds: 20 },
  "selio-bot": { title: "Selio Bot : les bonnes affaires", seconds: 20 },
} as const;
export type MotionVideoId = keyof typeof MOTION_VIDEOS;

export const motionSrc = (id: MotionVideoId) => ({ src: `/motion/${id}.mp4`, poster: `/motion/${id}.jpg` });

/** Vidéo du registre derrière une adresse (« /motion/<id>.mp4 ») ; null si elle n'y est pas. */
export function motionIdFromSrc(src: string | undefined): MotionVideoId | null {
  const id = /^\/motion\/([a-z0-9-]+)\.mp4$/.exec(src ?? "")?.[1];
  return id && Object.hasOwn(MOTION_VIDEOS, id) ? (id as MotionVideoId) : null;
}

/** Lecteur : contrôles, sans lecture automatique ni son ; légende « animation, données fictives ». */
export function MotionVideo({ id, className, autoPlay = false }: { id: MotionVideoId; className?: string; autoPlay?: boolean }) {
  const v = MOTION_VIDEOS[id];
  const { src, poster } = motionSrc(id);
  return (
    <figure className={cn("w-full", className)} data-testid={`motion-${id}`}>
      <video controls playsInline preload="metadata" poster={poster} autoPlay={autoPlay} muted={autoPlay} className="aspect-video w-full rounded-xl border border-border bg-[#1d1150] shadow-sm">
        <source src={src} type="video/mp4" />
      </video>
      <figcaption className="mt-1.5 text-xs text-text-muted">{v.title} · animation de {v.seconds} s, données fictives (pas une capture de l'application).</figcaption>
    </figure>
  );
}

/** « Comprendre en N secondes » : ouvre la vidéo dans une fenêtre, sur la page concernée. */
export function MotionVideoButton({ id, className }: { id: MotionVideoId; className?: string }) {
  const [open, setOpen] = useState(false);
  const v = MOTION_VIDEOS[id];
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn("inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline", className)} data-testid={`motion-button-${id}`}>
        <PlayCircle className="size-4" aria-hidden />Comprendre en {v.seconds} secondes
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={v.title} size="lg">
        {open ? <MotionVideo id={id} autoPlay /> : null}
      </Dialog>
    </>
  );
}

/** Rangée de vignettes : chaque animation s'ouvre dans une fenêtre (page Aide). */
export function MotionGallery({ className }: { className?: string }) {
  const [open, setOpen] = useState<MotionVideoId | null>(null);
  return (
    <section aria-labelledby="motion-gallery" className={cn("flex flex-col gap-3", className)} data-testid="motion-gallery">
      <h2 id="motion-gallery" className="text-md font-bold text-text">Comprendre Selio en vidéo</h2>
      <ul className="grid gap-3 sm:grid-cols-3">
        {(Object.keys(MOTION_VIDEOS) as MotionVideoId[]).map((id) => (
          <li key={id}>
            <button type="button" onClick={() => setOpen(id)} className="group block w-full overflow-hidden rounded-xl border border-border bg-surface text-left transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-accent" data-testid={`motion-thumb-${id}`}>
              <span className="relative block aspect-video bg-[#1d1150]">
                <img src={motionSrc(id).poster} alt="" loading="lazy" className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
                <span className="absolute inset-0 grid place-items-center"><PlayCircle className="size-10 text-white drop-shadow-lg transition-transform group-hover:scale-110" aria-hidden /></span>
              </span>
              <span className="block px-3 py-2"><span className="block text-sm font-semibold text-text">{MOTION_VIDEOS[id].title}</span><span className="block text-xs text-text-muted">Animation · {MOTION_VIDEOS[id].seconds} s</span></span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onClose={() => setOpen(null)} title={open ? MOTION_VIDEOS[open].title : ""} size="lg">
        {open ? <MotionVideo id={open} autoPlay /> : null}
      </Dialog>
    </section>
  );
}

