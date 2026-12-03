/**
 * Retour de validation (charte v3.1) : un « tink » court et discret quand l'utilisateur valide
 * (interrupteur basculé, décision prise, annonce publiée), plus une micro-vibration sur téléphone.
 *
 * - Son synthétisé (Web Audio), aucun fichier à charger, aucun réseau.
 * - Coupé si l'utilisateur l'a désactivé (`setFeedbackSound(false)`, gardé dans le navigateur)
 *   ou s'il demande moins d'animations.
 * - Sans effet hors navigateur (tests, rendu serveur) et jamais bloquant : toute erreur est ignorée.
 */

const STORAGE_KEY = "selio.feedback.sound";

type Kind = "tink" | "success" | "error";

let ctx: AudioContext | null = null;

function storage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Le son de validation est-il activé ? (oui par défaut) */
export function feedbackSoundEnabled(): boolean {
  return storage()?.getItem(STORAGE_KEY) !== "off";
}

/** Active ou coupe le son de validation pour ce navigateur. */
export function setFeedbackSound(enabled: boolean): void {
  storage()?.setItem(STORAGE_KEY, enabled ? "on" : "off");
}

function reducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function audio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  ctx ??= new Ctor();
  if (ctx.state === "suspended") void ctx.resume().catch(() => undefined);
  return ctx;
}

/** Notes (Hz) et durées de chaque retour : un tink clair, un accord montant, une note grave. */
const NOTES: Record<Kind, { freq: number; at: number }[]> = {
  tink: [{ freq: 1760, at: 0 }],
  success: [
    { freq: 1318.5, at: 0 },
    { freq: 1760, at: 0.07 },
  ],
  error: [{ freq: 330, at: 0 }],
};

/**
 * Joue un retour de validation. À appeler dans un geste de l'utilisateur (clic, toucher),
 * sinon le navigateur peut refuser le son (la vibration reste).
 */
export function feedback(kind: Kind = "tink"): void {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function" && !reducedMotion()) {
      navigator.vibrate(kind === "error" ? [20, 40, 20] : 12);
    }
    if (!feedbackSoundEnabled()) return;
    const ac = audio();
    if (!ac) return;
    const now = ac.currentTime;
    for (const n of NOTES[kind]) {
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = kind === "error" ? "triangle" : "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.at);
      gain.gain.setValueAtTime(0.0001, now + n.at);
      gain.gain.exponentialRampToValueAtTime(0.08, now + n.at + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + n.at + 0.18);
      osc.connect(gain).connect(ac.destination);
      osc.start(now + n.at);
      osc.stop(now + n.at + 0.2);
    }
  } catch {
    /* Jamais bloquant. */
  }
}

/** Raccourci : le « tink » de validation. */
export function tink(): void {
  feedback("tink");
}
