import { PACING_ADJUST_DAYS, PACING_MAX_FACTOR, PACING_SIGNAL_FACTOR } from "@selio/contracts";

/**
 * Rythme ajusté automatiquement (« auto-calibrage », D66) : fonction pure, sans accès à la base.
 *
 * Quand Vinted montre un signal sur un compte (CAPTCHA, avertissement, blocage, « trop de requêtes »),
 * le compte se met en pause comme avant (rien n'est retenté). En plus, le signal est enregistré, et à la
 * reprise les délais de CE compte sont multipliés :
 * - chaque signal multiplie le facteur par 2 (×4 au plus) et ouvre une période de 7 jours ;
 * - après 7 jours sans signal, le facteur revient d'un cran (÷2), puis encore après 7 autres jours sans
 *   signal, jusqu'à ×1 (valeurs par défaut).
 * Les délais concernés : délai minimal entre deux actions d'un compte (Cloud, extension), délai minimal
 * entre deux messages d'une conversation, intervalle de lecture de la messagerie et cadence des favoris.
 * Le facteur ne fait qu'allonger des délais : il n'ouvre jamais d'action supplémentaire.
 */

export interface PacingState {
  /** Multiplicateur des délais du compte (1 : valeurs par défaut ; 2 ou 4 : rythme ralenti). */
  factor: number;
  /** Rythme ralenti en ce moment. */
  adjusted: boolean;
  /** Retour aux valeurs par défaut s'il n'y a plus de signal (null si ×1). */
  until: string | null;
  /** Prochain cran : à cette date, le facteur est divisé par 2 (null si ×1). */
  nextStepAt: string | null;
  /** Dernier signal de Vinted pris en compte (null : aucun). */
  lastSignalAt: string | null;
}

const DAY_MS = 86_400_000;

function toTime(v: Date | string): number {
  return (typeof v === "string" ? new Date(v) : v).getTime();
}

/**
 * Calcule le rythme d'un compte à partir des dates de ses signaux de Vinted (ordre quelconque ; les
 * dates invalides ou futures sont ignorées). Déterministe : même historique, même résultat.
 */
export function pacingCalibration(signals: readonly (Date | string)[], now: Date): PacingState {
  const nowMs = now.getTime();
  const period = PACING_ADJUST_DAYS * DAY_MS;
  const times = signals.map(toTime).filter((t) => Number.isFinite(t) && t <= nowMs).sort((a, b) => a - b);
  let factor = 1;
  let changedAt = 0;
  // Retour d'un cran par période de 7 jours sans signal.
  const decay = (to: number) => {
    while (factor > 1 && changedAt + period <= to) {
      factor = Math.max(1, factor / PACING_SIGNAL_FACTOR);
      changedAt += period;
    }
  };
  for (const t of times) {
    decay(t);
    factor = Math.min(PACING_MAX_FACTOR, factor * PACING_SIGNAL_FACTOR);
    changedAt = t;
  }
  decay(nowMs);
  const last = times.length ? new Date(times[times.length - 1]!).toISOString() : null;
  if (factor <= 1) return { factor: 1, adjusted: false, until: null, nextStepAt: null, lastSignalAt: last };
  // Crans restants (×4 : deux crans de 7 jours ; ×2 : un cran) : retour au rythme normal sans nouveau signal.
  const steps = Math.round(Math.log(factor) / Math.log(PACING_SIGNAL_FACTOR));
  return { factor, adjusted: true, until: new Date(changedAt + steps * period).toISOString(), nextStepAt: new Date(changedAt + period).toISOString(), lastSignalAt: last };
}

/** Rythme par défaut (aucun signal). */
export const PACING_DEFAULT: PacingState = { factor: 1, adjusted: false, until: null, nextStepAt: null, lastSignalAt: null };

/** Un délai (minutes, secondes…) au rythme du compte : jamais raccourci. */
export function pacedDelay(base: number, pacing: Pick<PacingState, "factor"> | null | undefined): number {
  const factor = pacing && Number.isFinite(pacing.factor) ? Math.max(1, pacing.factor) : 1;
  return base * factor;
}

/** Phrase de l'écran : « Rythme ajusté automatiquement après un avertissement de Vinted (jusqu'au 5 décembre) ». */
export function pacingNotice(pacing: Pick<PacingState, "adjusted" | "until"> | null | undefined, formatDate: (iso: string) => string): string | null {
  if (!pacing?.adjusted || !pacing.until) return null;
  return `Rythme ajusté automatiquement après un avertissement de Vinted (jusqu'au ${formatDate(pacing.until)})`;
}
