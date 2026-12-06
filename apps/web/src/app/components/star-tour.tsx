import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { useLocation } from "react-router";
import { ArrowRight, X } from "lucide-react";

/**
 * Étoile d'or en 3D (couches SVG décalées en profondeur, perspective CSS) : elle tourne sur elle-même et flotte.
 * Sert à l'accueil de la bêta et à la visite guidée. « Réduire les animations » : immobile.
 */
export const STAR3D_CSS = `
.s3d { perspective: 600px; display: inline-block; }
.s3d-body { position: relative; transform-style: preserve-3d; animation: s3d-spin 4.2s cubic-bezier(.45,.05,.55,.95) infinite, s3d-float 3s ease-in-out infinite; }
.s3d-layer { position: absolute; inset: 0; }
.s3d-glow { position: absolute; inset: -35%; border-radius: 9999px; background: radial-gradient(circle, rgba(252,211,77,.55) 0%, rgba(252,211,77,0) 65%); filter: blur(4px); animation: s3d-pulse 2.4s ease-in-out infinite; }
@keyframes s3d-spin { 0% { transform: rotateY(0) rotateX(12deg); } 50% { transform: rotateY(180deg) rotateX(-8deg); } 100% { transform: rotateY(360deg) rotateX(12deg); } }
@keyframes s3d-float { 0%, 100% { translate: 0 0; } 50% { translate: 0 -6%; } }
@keyframes s3d-pulse { 0%, 100% { opacity: .55; scale: .9; } 50% { opacity: 1; scale: 1.08; } }
@media (prefers-reduced-motion: reduce) { .s3d-body, .s3d-glow { animation: none !important; } }
`;

const SPARK = "M50 0 C53 30 70 47 100 50 C70 53 53 70 50 100 C47 70 30 53 0 50 C30 47 47 30 50 0 Z";

export function Star3D({ size = 64, className }: { size?: number; className?: string }) {
  // Couches empilées en profondeur : de face, l'étoile a du volume ; de profil, on voit son épaisseur.
  const layers = [-6, -4, -2, 0, 2, 4, 6];
  return (
    <span className={`s3d ${className ?? ""}`} style={{ width: size, height: size }} aria-hidden>
      <style>{STAR3D_CSS}</style>
      <span className="s3d-glow" />
      <span className="s3d-body block" style={{ width: size, height: size }}>
        {layers.map((z, i) => (
          <svg key={z} viewBox="0 0 100 100" className="s3d-layer" style={{ transform: `translateZ(${(z * size) / 100}px)` }}>
            <defs>
              <linearGradient id={`s3d-g-${i}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor={z === 6 ? "#fff7d6" : "#fde68a"} />
                <stop offset=".55" stopColor="#fbbf24" />
                <stop offset="1" stopColor={z === 6 ? "#f59e0b" : "#b45309"} />
              </linearGradient>
            </defs>
            <path d={SPARK} fill={`url(#s3d-g-${i})`} opacity={z === 6 || z === -6 ? 1 : 0.9} />
          </svg>
        ))}
      </span>
    </span>
  );
}

// ---------------------------------------------------------------- visite guidée

/** Démarrée par « Commencer » de l'accueil de la bêta ; vue une fois par navigateur. */
export const TOUR_PENDING_KEY = "selio.tour.pending";

export interface TourStep { selectors: string[]; title: string; text: string }

export const TOUR_STEPS: TourStep[] = [
  { selectors: ['a[href="/studio"]'], title: "Générer une annonce", text: "Vos photos, et l'IA rédige l'annonce : titre, description, prix conseillé." },
  { selectors: ['a[href="/app/messages"]', 'a[href="/app"]'], title: "Vos messages Vinted", text: "Le bot lit votre messagerie et répond aux acheteurs pour vous, selon vos règles." },
  { selectors: ['a[href="/app/accounts"]', 'a[href="/comptes"]'], title: "Vos comptes Vinted", text: "Reliez vos comptes et installez l'extension : c'est par là que tout commence." },
  { selectors: ['[data-testid="assistant-launcher"]', '[data-testid="assistant-launcher-mobile"]'], title: "Une question ?", text: "Dites ce que vous voulez faire : l'assistant vous explique et vous emmène au bon menu." },
];

function visibleTarget(step: TourStep): HTMLElement | null {
  for (const sel of step.selectors) {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return el;
    }
  }
  return null;
}

const STAR = 44;

/** Mouvements de la visite : voile en fondu, texte qui glisse, onde autour de l'étoile, pastilles de progression. */
const TOUR_CSS = `
.st-veil { animation: st-fade 320ms ease-out both; }
.st-step { animation: st-step 320ms cubic-bezier(.2,.8,.2,1) both; }
.st-ping { position: absolute; inset: -6px; border-radius: 9999px; border: 2px solid #fbbf24; animation: st-ping 900ms cubic-bezier(.1,.7,.2,1) both; pointer-events: none; }
.st-dot { height: 6px; border-radius: 9999px; transition: width 300ms cubic-bezier(.2,.8,.2,1), background-color 300ms ease; }
@keyframes st-fade { from { opacity: 0; } to { opacity: 1; } }
@keyframes st-step { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes st-ping { from { opacity: .9; transform: scale(.6); } to { opacity: 0; transform: scale(2); } }
@media (prefers-reduced-motion: reduce) { .st-veil, .st-step, .st-ping { animation: none !important; } .st-ping { display: none; } .st-dot { transition: none; } }
`;

export function StarTour() {
  const { pathname } = useLocation();
  const [active, setActive] = useState(false);
  const [steps, setSteps] = useState<{ step: TourStep; el: HTMLElement }[]>([]);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);

  // Démarrage : un peu après l'affichage de la page (menus rendus).
  useEffect(() => {
    let pending = false;
    try {
      pending = sessionStorage.getItem(TOUR_PENDING_KEY) === "1";
    } catch {
      pending = false;
    }
    if (!pending) return;
    const t = setTimeout(() => {
      const found = TOUR_STEPS.map((step) => ({ step, el: visibleTarget(step) })).filter((s): s is { step: TourStep; el: HTMLElement } => s.el !== null);
      if (found.length === 0) return;
      setSteps(found);
      setI(0);
      setActive(true);
    }, 700);
    return () => clearTimeout(t);
  }, [pathname]);

  const finish = useCallback(() => {
    try {
      sessionStorage.removeItem(TOUR_PENDING_KEY);
    } catch {
      // stockage indisponible : la visite ne revient pas pour cette page
    }
    setActive(false);
  }, []);

  const current = active ? steps[i] : undefined;
  useLayoutEffect(() => {
    if (!current) return;
    const update = () => setRect(current.el.getBoundingClientRect());
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [current]);

  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") finish();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, finish]);

  if (!current || !rect) return null;
  const last = i === steps.length - 1;
  // Étoile : juste à droite de l'élément (ou à gauche s'il touche le bord droit) ; bulle à côté de l'étoile.
  const right = rect.right + STAR + 300 < window.innerWidth;
  const starX = right ? rect.right + 8 : Math.max(8, rect.left - STAR - 8);
  const starY = Math.min(window.innerHeight - STAR - 8, Math.max(8, rect.top + rect.height / 2 - STAR / 2));
  const bubbleX = right ? starX + STAR + 8 : Math.max(8, starX - 288);
  const bubbleY = Math.min(window.innerHeight - 170, Math.max(8, starY - 20));
  return (
    <div className="fixed inset-0 z-[60]" data-testid="star-tour" role="dialog" aria-modal="false" aria-label="Visite guidée de Selio">
      <style>{TOUR_CSS}</style>
      <div className="st-veil absolute inset-0 bg-black/25" onClick={finish} aria-hidden />
      <div
        className="pointer-events-none absolute rounded-xl ring-2 ring-[#fbbf24] ring-offset-2 ring-offset-transparent transition-all duration-500 ease-[cubic-bezier(.2,.9,.3,1.1)] motion-reduce:transition-none"
        style={{ left: rect.left - 4, top: rect.top - 4, width: rect.width + 8, height: rect.height + 8, boxShadow: "0 0 0 9999px rgba(15,10,40,.35)" }}
        aria-hidden
      />
      <div className="absolute transition-all duration-700 ease-[cubic-bezier(.3,1.4,.4,1)] motion-reduce:transition-none" style={{ left: starX, top: starY }}>
        <Star3D size={STAR} />
        <span key={i} className="st-ping" aria-hidden />
      </div>
      <div className="absolute w-[280px] rounded-xl bg-surface p-4 text-sm shadow-xl ring-1 ring-border transition-all duration-500 motion-reduce:transition-none" style={{ left: bubbleX, top: bubbleY }} aria-live="polite">
        <div key={i} className="st-step">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-text">{current.step.title}</p>
            <button type="button" onClick={finish} aria-label="Passer la visite" className="text-text-muted hover:text-text"><X className="size-4" /></button>
          </div>
          <p className="mt-1 text-text-muted">{current.step.text}</p>
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5" role="img" aria-label={`Étape ${i + 1} sur ${steps.length}`}>
            {steps.map((_, k) => <span key={k} className={`st-dot ${k === i ? "w-5 bg-accent" : "w-1.5 bg-border-strong"}`} />)}
          </span>
          <span className="flex items-center gap-1">
            {i > 0 ? <button type="button" onClick={() => setI(i - 1)} className="rounded-md px-2 py-1.5 text-sm text-text-muted hover:text-text" data-testid="star-tour-prev">Précédent</button> : null}
            <button type="button" data-testid="star-tour-next" onClick={() => (last ? finish() : setI(i + 1))} className="press inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white">
              {last ? "C'est parti" : "Suivant"}{last ? null : <ArrowRight className="size-3.5" aria-hidden />}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
}
