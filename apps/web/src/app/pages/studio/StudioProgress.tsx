import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@selio/ui";

export type StudioTask = "prepare" | "reread" | "generate" | "quick";

/**
 * Étapes affichées et durée habituelle (secondes) de chaque tâche, pour un envoi de 4 à 6 photos sur la machine
 * de Selio (carte NVIDIA, Qwen3-VL 8B). Les étapes avancent avec le temps écoulé : c'est une indication, pas
 * une mesure ; le message change quand l'attente dépasse la durée habituelle.
 */
const PLAN: Record<StudioTask, { title: string; steps: { label: string; seconds: number }[] }> = {
  prepare: {
    title: "Studio lit vos photos",
    steps: [
      { label: "Envoi des photos", seconds: 2 },
      { label: "Tri : face, dos, étiquette, mètre", seconds: 12 },
      { label: "Lecture de l'étiquette et des mesures", seconds: 14 },
    ],
  },
  reread: {
    title: "Studio relit l'étiquette et les mesures",
    steps: [
      { label: "Envoi des photos", seconds: 2 },
      { label: "Lecture de l'étiquette et des mesures", seconds: 14 },
    ],
  },
  generate: {
    title: "Studio rédige votre annonce",
    steps: [
      { label: "Enregistrement de vos réponses", seconds: 1 },
      { label: "Rédaction du titre et de la description", seconds: 12 },
      { label: "Calcul du prix du marché", seconds: 2 },
    ],
  },
  quick: {
    title: "Mode rapide : Studio fait tout",
    steps: [
      { label: "Tri et lecture des photos", seconds: 28 },
      { label: "Rédaction des annonces (2 à la fois)", seconds: 16 },
      { label: "Enregistrement dans le stock", seconds: 2 },
    ],
  },
};

/** Durée totale habituelle, en secondes (une étape de tri par lot de 6 photos). */
export function expectedSeconds(task: StudioTask, photos: number): number {
  const base = PLAN[task].steps.reduce((t, s) => t + s.seconds, 0);
  const extraBatches = task === "prepare" || task === "quick" ? Math.max(0, Math.ceil(photos / 6) - 1) : 0;
  return base + extraBatches * 6;
}

/** Index de l'étape en cours d'après le temps écoulé (la dernière reste active tant que la réponse n'est pas là). */
export function stepAt(task: StudioTask, elapsed: number): number {
  let t = 0;
  const steps = PLAN[task].steps;
  for (let i = 0; i < steps.length; i++) {
    t += steps[i]!.seconds;
    if (elapsed < t) return i;
  }
  return steps.length - 1;
}

/**
 * Attente claire pendant une demande à l'IA de Studio : ce qui se passe (étapes cochées), le temps écoulé,
 * la durée habituelle, et pourquoi il peut falloir attendre plus. Carte encre, en haut de l'écran.
 */
export function StudioProgress({ task, photos, detail, className }: { task: StudioTask; photos: number; detail?: string; className?: string }) {
  const [elapsed, setElapsed] = useState(0);
  const ref = useRef<HTMLElement>(null);
  // Le bouton est souvent bas dans la page (téléphone) : l'attente est amenée à l'écran dès qu'elle commence.
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, []);
  useEffect(() => {
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, []);
  const plan = PLAN[task];
  const expected = expectedSeconds(task, photos);
  const current = stepAt(task, elapsed);
  const pct = Math.min(95, Math.round((elapsed / expected) * 100));
  const late = elapsed > expected * 1.5;
  return (
    <section ref={ref} role="status" aria-live="polite" data-testid="ai-wait" className={cn("card-strong p-5", className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-lg font-bold text-on-strong">{plan.title}</p>
        <p className="num text-base font-bold text-on-strong">
          {elapsed} s <span className="font-normal text-on-strong-muted">/ ≈ {expected} s</span>
        </p>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-strong-2" aria-hidden>
        <div className="h-full rounded-full bg-strong-accent transition-[width] duration-1000" style={{ width: `${pct}%` }} />
      </div>
      <ol className="mt-4 space-y-2">
        {plan.steps.map((s, i) => (
          <li key={s.label} className={cn("flex items-center gap-2 text-base", i <= current ? "text-on-strong" : "text-on-strong-muted")}>
            {i < current ? <Check className="size-4 text-strong-success" aria-hidden /> : i === current ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <span className="size-4 rounded-full border border-border-on-strong" aria-hidden />}
            <span className={i === current ? "font-semibold" : undefined}>{s.label}</span>
          </li>
        ))}
      </ol>
      {detail ? <p className="mt-3 text-sm font-semibold text-on-strong">{detail}</p> : null}
      <p className="mt-3 text-sm text-on-strong-muted">
        {late
          ? "C'est plus long que d'habitude : d'autres vendeurs utilisent l'IA en même temps, votre demande attend son tour. Rien n'est perdu, vous pouvez rester sur la page ou revenir plus tard."
          : "Vous pouvez laisser la page ouverte et faire autre chose : rien n'est perdu."}
      </p>
    </section>
  );
}
