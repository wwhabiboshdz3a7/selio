import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Navigate, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarCheck, HeartHandshake, Loader2, Wallet } from "lucide-react";
import { PLAN_LABELS, betaDateLabel, type BetaStatus } from "@selio/contracts";
import { Logo } from "../../components/Logo";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { useAppMutation } from "../components/hooks";
import { TOUR_PENDING_KEY } from "../components/star-tour";

/** Bêta fictive de la démonstration (aperçu de l'écran de bienvenue). */
function demoBetaPreview(): BetaStatus {
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  return { code: null, plan: "agence", startedAt: now.toISOString(), endsAt: end, state: "running", blocked: false, blockedSince: null, daysLeft: 30, reminder: null, paymentReady: false, welcomeSeen: false, invoiceNumber: null };
}

/** Page suivante : le démarrage (installation de l'extension). */
export const AFTER_WELCOME_PATH = "/app/onboarding";

/**
 * Accueil de la bêta, en motion design (≈ 2,2 s ; transform, opacity, filtre et masque seulement) :
 * 1. une aurore douce : de grandes taches floues Améthyste (et une touche Champagne) dérivent très lentement ;
 * 2. le logo Selio se révèle derrière un masque qui s'ouvre, avec une légère mise à l'échelle et un filet d'or ;
 * 3. un seul éclat discret de lumière autour du logo (quelques points qui s'écartent puis s'effacent) ;
 * 4. le titre monte mot par mot, chaque mot sortant de sa ligne (masque), en cascade ;
 * 5. les cartes arrivent en ressort, l'une après l'autre ; un reflet doux traverse le bouton de temps en temps ;
 * 6. « Commencer » : la scène s'efface en douceur avant le démarrage.
 * Profondeur légère qui suit la souris sur ordinateur. Avec « réduire les animations » : l'état final, immobile.
 */

/** Générateur pseudo-aléatoire déterministe : le même éclat à chaque visite (et dans les tests). */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
const rnd = seeded(20261214);
/** Éclat unique autour du logo : 12 points ronds (or et blanc), jamais d'étoile dessinée. */
const SPARKLES = Array.from({ length: 12 }, (_, i) => {
  const angle = (i / 12) * Math.PI * 2 + rnd() * 0.4;
  const dist = 54 + rnd() * 46;
  return { x: Math.cos(angle) * dist * 1.6, y: Math.sin(angle) * dist * 0.7, s: 2 + rnd() * 3, gold: i % 3 !== 2, d: Math.round(rnd() * 140) };
});

/** Taches de l'aurore : position, taille, teinte, durée et décalage de la dérive. */
const BLOBS: { style: CSSProperties; color: string; dur: number; delay: number }[] = [
  { style: { width: "56vmax", height: "56vmax", left: "-16vmax", top: "-22vmax" }, color: "var(--violet-400)", dur: 26, delay: 0 },
  { style: { width: "48vmax", height: "48vmax", right: "-18vmax", top: "-6vmax" }, color: "var(--violet-600)", dur: 31, delay: -9 },
  { style: { width: "44vmax", height: "44vmax", left: "12vmax", bottom: "-26vmax" }, color: "var(--violet-500)", dur: 34, delay: -17 },
  { style: { width: "22vmax", height: "22vmax", right: "14vmax", bottom: "6vmax" }, color: "var(--gold-300)", dur: 29, delay: -5 },
];

export const WELCOME_CSS = `
.bw-root { background: radial-gradient(120% 90% at 50% 0%, var(--violet-800) 0%, var(--violet-900) 60%, #0f0824 100%); }
.bw-aurora { position: absolute; inset: 0; overflow: hidden; pointer-events: none; }
.bw-blob { position: absolute; border-radius: 9999px; filter: blur(80px); opacity: 0; mix-blend-mode: screen; animation: bw-in 1800ms ease-out forwards, bw-drift var(--dur) ease-in-out infinite alternate; animation-delay: 0ms, var(--delay); will-change: transform; }
.bw-blob.gold { opacity: 0; animation: bw-in-soft 2200ms 600ms ease-out forwards, bw-drift var(--dur) ease-in-out infinite alternate; animation-delay: 600ms, var(--delay); }
.bw-veil { position: absolute; inset: 0; background: radial-gradient(60% 50% at 50% 42%, transparent 0%, rgba(15,8,36,.55) 100%); pointer-events: none; }
.bw-depth { transition: transform 700ms cubic-bezier(.2,.8,.2,1); will-change: transform; }
.bw-mark { display: inline-block; clip-path: inset(0 50% 0 50% round 8px); opacity: 0; transform: scale(.92); filter: blur(6px); animation: bw-reveal 1000ms 150ms cubic-bezier(.2,.8,.2,1) forwards; }
.bw-rule { display: block; height: 1px; width: 0; margin: 14px auto 0; background: linear-gradient(90deg, transparent, var(--gold-200), transparent); animation: bw-rule 900ms 700ms cubic-bezier(.2,.8,.2,1) forwards; }
.bw-flare { position: absolute; left: 50%; top: 50%; width: 220px; height: 120px; margin: -60px 0 0 -110px; border-radius: 9999px; background: radial-gradient(closest-side, rgba(255,247,214,.35), transparent); opacity: 0; animation: bw-flare 1400ms 850ms ease-out forwards; pointer-events: none; }
.bw-spark { position: absolute; left: 50%; top: 50%; border-radius: 9999px; opacity: 0; animation: bw-spark 1100ms cubic-bezier(.12,.75,.25,1) both; pointer-events: none; }
.bw-line { display: inline-block; overflow: hidden; vertical-align: bottom; padding-bottom: .08em; }
.bw-word { display: inline-block; transform: translateY(105%); opacity: 0; animation: bw-word 800ms cubic-bezier(.2,.85,.25,1) forwards; }
.bw-gold { background: linear-gradient(100deg, #fff 0%, #fff 40%, var(--gold-200) 50%, #fff 60%, #fff 100%); background-size: 260% 100%; background-position: 100% 0; -webkit-background-clip: text; background-clip: text; color: transparent; animation: bw-word 800ms cubic-bezier(.2,.85,.25,1) forwards, bw-gleam 1800ms 1900ms ease-in-out forwards; }
.bw-rise { opacity: 0; transform: translateY(10px); animation: bw-rise 700ms cubic-bezier(.2,.8,.2,1) forwards; }
.bw-card { opacity: 0; transform: translateY(16px) scale(.95); animation: bw-spring 800ms cubic-bezier(.2,1.3,.35,1) forwards; transition: translate 220ms ease, scale 220ms ease, background-color 220ms ease; }
.bw-card:hover { translate: 0 -2px; scale: 1.02; background-color: rgba(255,255,255,.1); }
.bw-cta { position: relative; overflow: hidden; }
.bw-cta::before { content: ""; position: absolute; inset: -40%; background: linear-gradient(110deg, transparent 42%, rgba(255,255,255,.6) 50%, transparent 58%); transform: translateX(-120%); animation: bw-sweep 6s 2.8s ease-in-out infinite; pointer-events: none; }
.bw-leaving .bw-stage { animation: bw-leave 480ms cubic-bezier(.5,0,.75,0) forwards; }
@keyframes bw-in { to { opacity: .55; } }
@keyframes bw-in-soft { to { opacity: .22; } }
@keyframes bw-drift { 0% { transform: translate3d(0,0,0) scale(1); } 100% { transform: translate3d(5vw,4vh,0) scale(1.12); } }
@keyframes bw-reveal { to { clip-path: inset(0 0 0 0 round 8px); opacity: 1; transform: none; filter: blur(0); } }
@keyframes bw-rule { to { width: 72px; } }
@keyframes bw-flare { 0% { opacity: 0; transform: scale(.6); } 35% { opacity: 1; } 100% { opacity: 0; transform: scale(1.4); } }
@keyframes bw-spark { 0% { opacity: 0; transform: translate(0,0) scale(.3); } 15% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--x), var(--y)) scale(1); } }
@keyframes bw-word { to { transform: none; opacity: 1; } }
@keyframes bw-gleam { to { background-position: 0% 0; } }
@keyframes bw-rise { to { opacity: 1; transform: none; } }
@keyframes bw-spring { to { opacity: 1; transform: none; } }
@keyframes bw-sweep { 0%, 70% { transform: translateX(-120%); } 90%, 100% { transform: translateX(120%); } }
@keyframes bw-leave { to { opacity: 0; transform: scale(.97); filter: blur(4px); } }
.bw-reduced .bw-blob, .bw-reduced .bw-blob.gold { animation: none !important; opacity: .45 !important; }
.bw-reduced .bw-blob.gold { opacity: .18 !important; }
.bw-reduced .bw-flare, .bw-reduced .bw-spark { display: none !important; }
.bw-reduced .bw-cta::before { animation: none !important; display: none; }
.bw-reduced .bw-mark, .bw-reduced .bw-rule, .bw-reduced .bw-word, .bw-reduced .bw-gold, .bw-reduced .bw-rise, .bw-reduced .bw-card { animation: none !important; opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important; }
.bw-reduced .bw-rule { width: 72px !important; }
.bw-reduced .bw-gold { background: none; color: inherit; }
.bw-reduced .bw-depth { transition: none !important; transform: none !important; }
.bw-reduced.bw-leaving .bw-stage { animation: none !important; }
@media (prefers-reduced-motion: reduce) {
  .bw-blob, .bw-blob.gold { animation: none !important; opacity: .45 !important; }
  .bw-flare, .bw-spark { display: none !important; }
  .bw-cta::before { animation: none !important; display: none; }
  .bw-mark, .bw-rule, .bw-word, .bw-gold, .bw-rise, .bw-card { animation: none !important; opacity: 1 !important; transform: none !important; filter: none !important; clip-path: none !important; }
  .bw-rule { width: 72px !important; }
  .bw-gold { background: none; color: inherit; }
  .bw-depth { transition: none !important; transform: none !important; }
  .bw-leaving .bw-stage { animation: none !important; }
}
`;

/** « Réduire les animations » demandé par le système (lu une fois, puis suivi s'il change). */
function useReducedMotion(): boolean {
  const query = "(prefers-reduced-motion: reduce)";
  const [reduced, setReduced] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.("change", on);
    return () => mq.removeEventListener?.("change", on);
  }, []);
  return reduced;
}

/** Aurore : grandes taches floues qui dérivent lentement (décor, ignoré des lecteurs d'écran). */
function Aurora() {
  return (
    <div className="bw-aurora" aria-hidden data-testid="beta-welcome-aurora">
      {BLOBS.map((b, i) => (
        <span key={i} className={i === BLOBS.length - 1 ? "bw-blob gold" : "bw-blob"} style={{ ...b.style, background: b.color, ["--dur" as string]: `${b.dur}s`, ["--delay" as string]: `${b.delay}s` } as CSSProperties} />
      ))}
      <span className="bw-veil" />
    </div>
  );
}

/** Logo révélé derrière un masque, filet d'or, et l'unique éclat de lumière. */
function Mark() {
  return (
    <div className="relative mx-auto flex h-24 w-full max-w-xs flex-col items-center justify-center" data-testid="beta-welcome-mark">
      <span className="bw-flare" aria-hidden />
      {SPARKLES.map((p, i) => (
        <span
          key={i}
          className="bw-spark"
          aria-hidden
          style={{
            width: p.s, height: p.s, marginLeft: -p.s / 2, marginTop: -p.s / 2,
            background: p.gold ? "var(--gold-200)" : "#fff",
            animationDelay: `${900 + p.d}ms`,
            ["--x" as string]: `${p.x}px`, ["--y" as string]: `${p.y}px`,
          } as CSSProperties}
        />
      ))}
      <span className="bw-mark"><Logo height={44} inverse /></span>
      <span className="bw-rule" aria-hidden />
    </div>
  );
}

/** Titre : chaque mot monte hors de sa ligne (masque), en cascade ; les mots marqués reçoivent un reflet d'or. */
function Words({ text, gold = [], start, step = 80 }: { text: string; gold?: string[]; start: number; step?: number }) {
  return (
    <>
      {text.split(" ").map((w, i, all) => (
        <span key={i}>
          <span className="bw-line"><span className={gold.includes(w) ? "bw-word bw-gold" : "bw-word"} style={{ animationDelay: `${start + i * step}ms` }}>{w}</span></span>
          {i < all.length - 1 ? " " : null}
        </span>
      ))}
    </>
  );
}

/** Profondeur légère qui suit la souris (ordinateur, mouvements permis). */
function useParallax(reduced: boolean) {
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const raf = useRef(0);
  useEffect(() => {
    if (reduced || typeof window === "undefined" || !window.matchMedia) return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => setShift({ x: (e.clientX / window.innerWidth - 0.5) * 2, y: (e.clientY / window.innerHeight - 0.5) * 2 }));
    };
    window.addEventListener("pointermove", onMove);
    return () => { window.removeEventListener("pointermove", onMove); cancelAnimationFrame(raf.current); };
  }, [reduced]);
  return shift;
}

/**
 * « Bienvenue dans la bêta Selio » : juste après l'inscription avec le code, et à la première connexion tant que
 * l'écran n'a pas été vu. « Commencer » le marque vu (pour l'organisation) et ouvre le démarrage.
 */
export default function BetaWelcome() {
  const s = useRequiredSession();
  const client = useClient();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const reduced = useReducedMotion();
  const shift = useParallax(reduced);
  const start = useAppMutation(async () => (client.markBetaWelcomeSeen ? client.markBetaWelcomeSeen() : null), {
    onSuccess: async () => {
      // Visite guidée : l'étoile montre les menus essentiels à l'arrivée sur l'application.
      try {
        sessionStorage.setItem(TOUR_PENDING_KEY, "1");
      } catch {
        // stockage indisponible : pas de visite
      }
      await qc.invalidateQueries({ queryKey: ["session"] });
      // La scène s'efface (≈ 0,5 s) avant le démarrage ; immédiat avec « réduire les animations ».
      setLeaving(true);
      // Le message d'inscription (« Bienvenue dans la bêta… ») vient d'être dit ici : le démarrage ne le répète pas.
      window.setTimeout(() => navigate(AFTER_WELCOME_PATH, { replace: true }), reduced ? 0 : 480);
    },
  });
  const { mode } = useData();
  // Démonstration : l'écran se revoit à /app/bienvenue, avec une bêta fictive d'un mois.
  const beta = s.beta ?? (mode === "demo" ? demoBetaPreview() : null);
  if (!beta || beta.state !== "running") return <Navigate to="/app" replace />;
  const end = beta.endsAt ? betaDateLabel(beta.endsAt) : null;
  const cards = [
    { icon: <CalendarCheck className="mt-0.5 size-4 shrink-0 text-gold-300" aria-hidden />, text: <>Mois offert{end ? <> jusqu'au <span className="num">{end}</span></> : null}</> },
    { icon: <Wallet className="mt-0.5 size-4 shrink-0 text-gold-300" aria-hidden />, text: <>Rien à payer, sans carte</> },
    { icon: <HeartHandshake className="mt-0.5 size-4 shrink-0 text-gold-300" aria-hidden />, text: <>Vos retours comptent</> },
  ];
  return (
    <main data-testid="beta-welcome" data-motion={reduced ? "reduced" : "full"} className={`bw-root relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-4 py-10 text-white${reduced ? " bw-reduced" : ""}${leaving ? " bw-leaving" : ""}`}>
      <style>{WELCOME_CSS}</style>
      <div className="bw-depth absolute inset-0" style={reduced ? undefined : { transform: `translate3d(${shift.x * -12}px, ${shift.y * -9}px, 0)` }}><Aurora /></div>
      <div className="bw-stage relative w-full max-w-xl text-center">
        <div className="bw-depth" style={reduced ? undefined : { transform: `translate3d(${shift.x * 6}px, ${shift.y * 4}px, 0)` }}><Mark /></div>
        <p className="bw-rise mt-6 text-xs font-semibold tracking-[0.2em] text-gold-300 uppercase" style={{ animationDelay: "1000ms" }}>Bêta privée</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.025em] md:text-[2.6rem] md:leading-tight">
          <Words text="Bienvenue dans la bêta Selio" gold={["bêta"]} start={1100} />
        </h1>
        <p className="bw-rise mx-auto mt-4 max-w-md text-base text-white/80" style={{ animationDelay: "1600ms" }}>
          Votre mois de Selio {PLAN_LABELS[beta.plan]} est offert{end ? <> jusqu'au <span className="num font-semibold text-white">{end}</span></> : null}. Rien à payer, aucune carte demandée.
        </p>
        <ul className="mx-auto mt-7 grid max-w-lg gap-2.5 text-left text-sm sm:grid-cols-3">
          {cards.map((c, i) => (
            <li key={i} className="bw-card flex items-start gap-2 rounded-lg bg-white/[0.07] px-3 py-2.5 ring-1 ring-white/10 ring-inset" style={{ animationDelay: `${1750 + i * 120}ms` }}>{c.icon}<span>{c.text}</span></li>
          ))}
        </ul>
        <p className="bw-rise mx-auto mt-5 max-w-md text-sm text-white/65" style={{ animationDelay: "2100ms" }}>Une remarque, une idée, un bug ? Dites-le-nous depuis l'Aide : chaque retour façonne Selio.</p>
        <div className="bw-rise mt-8" style={{ animationDelay: "2200ms" }}>
          <span className="relative inline-flex">
            <button
              type="button"
              data-testid="beta-welcome-start"
              onClick={() => start.mutate(undefined)}
              disabled={start.isPending || leaving}
              aria-busy={start.isPending || leaving || undefined}
              className="bw-cta press group inline-flex h-12 items-center gap-2 rounded-full bg-white px-7 text-base font-semibold text-[var(--violet-700)] shadow-lg shadow-black/20 hover:bg-[var(--violet-50)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--gold-300)] disabled:opacity-70"
            >
              {start.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Commencer
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden />
            </button>
          </span>
        </div>
      </div>
    </main>
  );
}
