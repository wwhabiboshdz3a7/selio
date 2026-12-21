/** Progression des actions de l'automatisation, lue par la fenêtre Selio et la bannière des onglets. */
export interface AutoProgress {
  /** Action en cours, en clair (« Changement de prix », « Lecture de la messagerie »…). */
  label: string;
  /** Actions faites depuis le début de la série, celle en cours comprise. */
  done: number;
  /** Actions encore dues après celle-ci (serveur), ou null si inconnu. */
  remaining: number | null;
  /** Durée moyenne d'une action (ms), pour l'estimation du temps restant. */
  avgMs: number;
  at: number;
}

export const AUTO_PROGRESS_KEY = "selio.autoProgress";

/**
 * Texte et barre de progression de l'automatisation (fenêtre Selio, bannière des onglets) : rassurer le vendeur
 * (« 3 sur 30 · environ 12 min restantes ») sans jamais promettre une heure exacte.
 */
export function progressView(p: AutoProgress | null, now: number): { label: string; percent: number; eta: string } {
  if (!p) return { label: "Rien en cours pour l'instant.", percent: 0, eta: "" };
  if (p.remaining === null) return { label: `${p.label}…`, percent: 50, eta: "" };
  const total = p.done + p.remaining;
  const percent = total > 0 ? Math.max(3, Math.min(100, Math.round(((p.done - 0.5) / total) * 100))) : 0;
  const leftMs = Math.max(0, p.remaining * p.avgMs + p.avgMs - (now - p.at));
  const min = Math.round(leftMs / 60_000);
  const eta = p.remaining === 0 ? "Dernière action de la série." : min <= 1 ? "Moins d'une minute restante, environ." : `Environ ${min} min restantes.`;
  return { label: `${p.label} : ${p.done} sur ${total}`, percent, eta };
}
