import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Navigate, useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight, CalendarCheck, HeartHandshake, Loader2, Wallet } from "lucide-react";
import { PLAN_LABELS, betaDateLabel, type BetaStatus } from "@selio/contracts";
import { Logo } from "../../components/Logo";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { useAppMutation } from "../components/hooks";
import { Star3D, TOUR_PENDING_KEY } from "../components/star-tour";

/** Bêta fictive de la démonstration (aperçu de l'écran de bienvenue). */
function demoBetaPreview(): BetaStatus {
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86_400_000).toISOString();
  return { code: null, plan: "agence", startedAt: now.toISOString(), endsAt: end, state: "running", blocked: false, blockedSince: null, daysLeft: 30, reminder: null, paymentReady: false, welcomeSeen: false, invoiceNumber: null };
}

/** Page suivante : le démarrage (installation de l'extension). */
export const AFTER_WELCOME_PATH = "/app/onboarding";

/**
 * Accueil de la bêta, en motion design (≈ 2,6 s, transform, opacity et filtre seulement) :
 * 1. le ciel s'ouvre : aurore qui dérive lentement, champ d'étoiles qui scintille, une étoile filante de temps en temps ;
 * 2. la constellation se relie point par point, l'étoile d'or arrive en tournoyant ;
 * 3. à son arrivée : onde de choc et éclat de particules d'or et de violet ;
 * 4. le titre apparaît mot par mot (du flou au net), un reflet d'or balaie « bêta Selio » ;
 * 5. les cartes arrivent en ressort, l'une après l'autre ; le bouton respire, un reflet le traverse ;
 * 6. « Commencer » : le ciel s'éloigne en douceur avant le démarrage.
 * Profondeur qui suit la souris sur ordinateur. Avec « réduire les animations » : tout est affiché d'emblée, immobile.
 */
const STARS: [number, number, number][] = [
  [38, 132, 2.2], [92, 70, 2.8], [150, 108, 2], [200, 46, 3.2], [252, 104, 2.2], [310, 62, 2.6], [362, 128, 2], [128, 168, 1.6], [278, 162, 1.8],
];
const LINKS: [number, number][] = [[0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [2, 7], [4, 8]];

/** Générateur pseudo-aléatoire déterministe : le même ciel à chaque visite (et dans les tests). */
function seeded(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}
const rnd = seeded(20261206);
const FIELD = Array.from({ length: 70 }, () => ({ x: rnd() * 100, y: rnd() * 100, r: 0.6 + rnd() * 1.4, d: rnd() * 4, o: 0.25 + rnd() * 0.6 }));
const BURST = Array.from({ length: 26 }, (_, i) => {
  const angle = (i / 26) * Math.PI * 2 + rnd() * 0.25;
  const dist = 70 + rnd() * 90;
  return { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist * 0.8, s: 3 + rnd() * 5, gold: i % 3 !== 0, d: rnd() * 120, spin: (rnd() - 0.5) * 540 };
});

const CSS = `
.bw-root { background: radial-gradient(120% 90% at 50% 0%, var(--violet-700) 0%, var(--violet-900) 62%, #120a2b 100%); perspective: 1200px; }
.bw-aurora { position: absolute; border-radius: 9999px; filter: blur(70px); opacity: 0; animation: bw-fade 1600ms ease-out forwards, bw-drift 18s ease-in-out infinite alternate; will-change: transform; }
.bw-field { position: absolute; inset: 0; pointer-events: none; }
.bw-dot { position: absolute; border-radius: 9999px; background: #fff; animation: bw-twinkle 3.6s ease-in-out infinite; }
.bw-shoot { position: absolute; top: 14%; left: -20%; width: 160px; height: 1.5px; background: linear-gradient(90deg, transparent, rgba(255,255,255,.9)); border-radius: 2px; transform: rotate(-18deg); opacity: 0; animation: bw-shoot 7.5s 3.2s ease-in infinite; }
.bw-sky { transition: transform 600ms cubic-bezier(.2,.8,.2,1); will-change: transform; }
.bw-star { transform-box: fill-box; transform-origin: center; animation: bw-pop 420ms cubic-bezier(.2,.9,.3,1.25) both; }
.bw-line { stroke-dasharray: 1; stroke-dashoffset: 1; animation: bw-draw 360ms ease-out forwards; }
.bw-twinkle { animation: bw-twinkle 3.2s 1.8s ease-in-out infinite; }
.bw-fly { animation: bw-fly 1400ms 200ms cubic-bezier(.25,.9,.3,1) both; }
.bw-ring { position: absolute; left: 50%; top: 50%; width: 40px; height: 40px; margin: -20px 0 0 -20px; border-radius: 9999px; border: 2px solid var(--gold-200); opacity: 0; animation: bw-ring 900ms 1550ms cubic-bezier(.1,.7,.2,1) both; }
.bw-ring.second { border-color: var(--violet-200); animation-delay: 1680ms; }
.bw-p { position: absolute; left: 50%; top: 50%; border-radius: 2px; opacity: 0; animation: bw-burst 1100ms cubic-bezier(.12,.75,.25,1) both; }
.bw-word { display: inline-block; opacity: 0; filter: blur(8px); transform: translateY(14px); animation: bw-word 700ms cubic-bezier(.2,.8,.2,1) forwards; }
.bw-shine { background: linear-gradient(100deg, #fff 0%, #fff 38%, var(--gold-200) 48%, #fff7d6 52%, #fff 62%, #fff 100%); background-size: 250% 100%; -webkit-background-clip: text; background-clip: text; color: transparent; animation: bw-word 700ms cubic-bezier(.2,.8,.2,1) forwards, bw-shine 2.4s 2.3s ease-in-out both; }
.bw-rise { opacity: 0; animation: bw-rise 650ms cubic-bezier(.2,.8,.2,1) forwards; }
.bw-card { opacity: 0; transform: translateY(18px) scale(.94); animation: bw-spring 760ms cubic-bezier(.2,1.35,.35,1) forwards; transition: translate 220ms ease, scale 220ms ease, background-color 220ms ease; }
.bw-card:hover { translate: 0 -2px; scale: 1.02; background-color: rgba(255,255,255,.11); }
.bw-card svg { animation: bw-icon 900ms cubic-bezier(.2,1.4,.4,1) both; animation-delay: inherit; }
.bw-cta { position: relative; overflow: hidden; }
.bw-cta::before { content: ""; position: absolute; inset: -40%; background: linear-gradient(110deg, transparent 40%, rgba(255,255,255,.75) 50%, transparent 60%); transform: translateX(-120%); animation: bw-sweep 3.2s 3s ease-in-out infinite; pointer-events: none; }
.bw-halo { position: absolute; inset: -10px; border-radius: 9999px; background: radial-gradient(closest-side, rgba(253,230,138,.45), transparent); opacity: 0; animation: bw-breathe 2.8s 2.9s ease-in-out infinite; pointer-events: none; }
.bw-leaving .bw-stage { animation: bw-leave 520ms cubic-bezier(.5,0,.75,0) forwards; }
@keyframes bw-fade { to { opacity: .55; } }
@keyframes bw-drift { 0% { transform: translate3d(0,0,0) scale(1); } 100% { transform: translate3d(6vw,4vh,0) scale(1.15); } }
@keyframes bw-fly { 0% { opacity: 0; transform: translate(-180px, 140px) scale(.3) rotate(-120deg); } 45% { opacity: 1; transform: translate(120px, -40px) scale(.8) rotate(40deg); } 75% { transform: translate(-30px, 12px) scale(1.12) rotate(-8deg); } 100% { opacity: 1; transform: none; } }
@keyframes bw-pop { from { opacity: 0; transform: scale(0); } to { opacity: 1; transform: scale(1); } }
@keyframes bw-draw { to { stroke-dashoffset: 0; } }
@keyframes bw-twinkle { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
@keyframes bw-shoot { 0% { opacity: 0; transform: translateX(0) rotate(-18deg); } 3% { opacity: 1; } 12% { opacity: 0; transform: translateX(140vw) rotate(-18deg); } 100% { opacity: 0; transform: translateX(140vw) rotate(-18deg); } }
@keyframes bw-ring { 0% { opacity: .9; transform: scale(.4); } 100% { opacity: 0; transform: scale(5.5); } }
@keyframes bw-burst { 0% { opacity: 0; transform: translate(0,0) scale(.2) rotate(0); } 12% { opacity: 1; } 100% { opacity: 0; transform: translate(var(--x), var(--y)) scale(1) rotate(var(--spin)); } }
@keyframes bw-word { to { opacity: 1; filter: blur(0); transform: none; } }
@keyframes bw-shine { 0% { background-position: 120% 0; } 100% { background-position: -20% 0; } }
@keyframes bw-rise { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
@keyframes bw-spring { to { opacity: 1; transform: none; } }
@keyframes bw-icon { 0% { transform: scale(0) rotate(-40deg); } 100% { transform: none; } }
@keyframes bw-sweep { 0%, 55% { transform: translateX(-120%); } 85%, 100% { transform: translateX(120%); } }
@keyframes bw-breathe { 0%, 100% { opacity: .25; transform: scale(.96); } 50% { opacity: .8; transform: scale(1.08); } }
@keyframes bw-leave { to { opacity: 0; transform: translateZ(-260px) scale(.9); filter: blur(4px); } }
@media (prefers-reduced-motion: reduce) {
  .bw-aurora { animation: none !important; opacity: .45 !important; }
  .bw-dot, .bw-shoot, .bw-ring, .bw-p, .bw-halo, .bw-cta::before { animation: none !important; }
  .bw-shoot, .bw-ring, .bw-p, .bw-halo { display: none !important; }
  .bw-fly, .bw-card svg { animation: none !important; }
  .bw-star, .bw-line, .bw-twinkle, .bw-word, .bw-shine, .bw-rise, .bw-card { animation: none !important; opacity: 1 !important; transform: none !important; filter: none !important; stroke-dashoffset: 0 !important; }
  .bw-shine { background: none; color: inherit; }
  .bw-sky { transition: none !important; transform: none !important; }
  .bw-leaving .bw-stage { animation: none !important; }
}
`;

function Constellation() {
  return (
    <svg viewBox="0 0 400 200" className="mx-auto h-auto w-full max-w-[420px]" role="img" aria-label="Une constellation s'allume">
      <g stroke="var(--violet-300)" strokeOpacity="0.55" strokeWidth="1" fill="none" strokeLinecap="round">
        {LINKS.map(([a, b], i) => (
          <line key={`${a}-${b}`} className="bw-line" pathLength={1} x1={STARS[a]![0]} y1={STARS[a]![1]} x2={STARS[b]![0]} y2={STARS[b]![1]} style={{ animationDelay: `${180 + i * 95}ms` }} />
        ))}
      </g>
      {STARS.map(([x, y, r], i) => (
        <circle key={i} className="bw-star bw-twinkle" cx={x} cy={y} r={r} fill={i === 3 ? "var(--gold-200)" : "#fff"} style={{ animationDelay: `${i * 80}ms, ${1800 + i * 240}ms` }} />
      ))}
    </svg>
  );
}

/** Ciel : aurore qui dérive, étoiles qui scintillent, étoile filante (décor, ignoré des lecteurs d'écran). */
function Sky() {
  return (
    <div className="bw-field" aria-hidden>
      <span className="bw-aurora" style={{ width: "48vw", height: "48vw", left: "-12vw", top: "-18vw", background: "var(--violet-400)" }} />
      <span className="bw-aurora" style={{ width: "40vw", height: "40vw", right: "-10vw", top: "8vh", background: "#c026d3", animationDelay: "0ms, -6s" }} />
      <span className="bw-aurora" style={{ width: "34vw", height: "34vw", left: "18vw", bottom: "-22vw", background: "var(--violet-500)", animationDelay: "300ms, -11s" }} />
      {/* Lueur chaude derrière l'étoile d'or. */}
      <span className="bw-aurora" style={{ width: "16vw", height: "16vw", minWidth: 160, minHeight: 160, left: "50%", top: "4vh", marginLeft: "max(-8vw, -80px)", background: "var(--gold-300)", filter: "blur(60px)", animationDelay: "1500ms, -4s" }} />
      {FIELD.map((s, i) => <span key={i} className="bw-dot" style={{ left: `${s.x}%`, top: `${s.y}%`, width: s.r * 2, height: s.r * 2, opacity: s.o, animationDelay: `${s.d}s` }} />)}
      <span className="bw-shoot" />
    </div>
  );
}

/** Onde de choc et éclat de particules à l'arrivée de l'étoile d'or. */
function Burst() {
  return (
    <span className="pointer-events-none absolute left-1/2 top-[calc(2%+48px)] size-0" aria-hidden>
      <span className="bw-ring" />
      <span className="bw-ring second" />
      {BURST.map((p, i) => (
        <span
          key={i}
          className="bw-p"
          style={{
            width: p.s, height: p.gold ? p.s : p.s * 0.6, marginLeft: -p.s / 2, marginTop: -p.s / 2,
            background: p.gold ? "var(--gold-200)" : "var(--violet-200)",
            animationDelay: `${1560 + p.d}ms`,
            ["--x" as string]: `${p.x}px`, ["--y" as string]: `${p.y}px`, ["--spin" as string]: `${p.spin}deg`,
          } as CSSProperties}
        />
      ))}
    </span>
  );
}

/** Titre mot par mot ; les mots marqués brillent (reflet d'or). */
function Words({ text, shine = [], start, step = 70 }: { text: string; shine?: string[]; start: number; step?: number }) {
  return (
    <>
      {text.split(" ").map((w, i, all) => (
        <span key={i}>
          <span className={shine.includes(w) ? "bw-word bw-shine" : "bw-word"} style={{ animationDelay: `${start + i * step}ms` }}>{w}</span>
          {i < all.length - 1 ? " " : null}
        </span>
      ))}
    </>
  );
}

/** Profondeur qui suit la souris (ordinateur, mouvements permis). */
function useParallax() {
  const [shift, setShift] = useState({ x: 0, y: 0 });
  const raf = useRef(0);
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !window.matchMedia("(pointer: fine)").matches) return;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(() => setShift({ x: (e.clientX / window.innerWidth - 0.5) * 2, y: (e.clientY / window.innerHeight - 0.5) * 2 }));
    };
    window.addEventListener("pointermove", onMove);
    return () => { window.removeEventListener("pointermove", onMove); cancelAnimationFrame(raf.current); };
  }, []);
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
  const shift = useParallax();
  const start = useAppMutation(async () => (client.markBetaWelcomeSeen ? client.markBetaWelcomeSeen() : null), {
    onSuccess: async () => {
      // Visite guidée : l'étoile montre les menus essentiels à l'arrivée sur l'application.
      try {
        sessionStorage.setItem(TOUR_PENDING_KEY, "1");
      } catch {
        // stockage indisponible : pas de visite
      }
      await qc.invalidateQueries({ queryKey: ["session"] });
      // Le ciel s'éloigne (≈ 0,5 s) avant le démarrage ; immédiat avec « réduire les animations ».
      const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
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
    <main data-testid="beta-welcome" className={`bw-root relative flex min-h-dvh flex-col items-center justify-center overflow-hidden px-4 py-10 text-white${leaving ? " bw-leaving" : ""}`}>
      <style>{CSS}</style>
      <div className="bw-sky absolute inset-0" style={{ transform: `translate3d(${shift.x * -10}px, ${shift.y * -8}px, 0)` }}><Sky /></div>
      <div className="absolute top-5 left-1/2 -translate-x-1/2 opacity-90"><Logo height={22} inverse /></div>
      <div className="bw-stage relative w-full max-w-xl text-center">
        <div className="bw-sky relative" style={{ transform: `translate3d(${shift.x * 14}px, ${shift.y * 10}px, 0)` }}>
          <Constellation />
          {/* L'étoile d'or arrive en tournoyant, puis tourne sur elle-même en 3D au-dessus de la constellation. */}
          <div className="bw-fly absolute left-1/2 top-[2%]"><div className="-translate-x-1/2"><Star3D size={96} /></div></div>
          <Burst />
        </div>
        <p className="bw-rise mt-2 text-xs font-semibold tracking-[0.18em] text-gold-300 uppercase" style={{ animationDelay: "1500ms" }}>Bêta privée</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-[-0.025em] md:text-[2.6rem] md:leading-tight">
          <Words text="Bienvenue dans la bêta Selio" shine={["bêta", "Selio"]} start={1600} />
        </h1>
        <p className="bw-rise mx-auto mt-4 max-w-md text-base text-white/80" style={{ animationDelay: "2000ms" }}>
          Votre mois de Selio {PLAN_LABELS[beta.plan]} est offert{end ? <> jusqu'au <span className="num font-semibold text-white">{end}</span></> : null}. Rien à payer, aucune carte demandée.
        </p>
        <ul className="mx-auto mt-7 grid max-w-lg gap-2.5 text-left text-sm sm:grid-cols-3">
          {cards.map((c, i) => (
            <li key={i} className="bw-card flex items-start gap-2 rounded-lg bg-white/[0.07] px-3 py-2.5 ring-1 ring-white/10 ring-inset" style={{ animationDelay: `${2100 + i * 110}ms` }}>{c.icon}<span>{c.text}</span></li>
          ))}
        </ul>
        <p className="bw-rise mx-auto mt-5 max-w-md text-sm text-white/65" style={{ animationDelay: "2400ms" }}>Une remarque, une idée, un bug ? Dites-le-nous depuis l'Aide : chaque retour façonne Selio.</p>
        <div className="bw-rise mt-8" style={{ animationDelay: "2500ms" }}>
          <span className="relative inline-flex">
            <span className="bw-halo" aria-hidden />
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
