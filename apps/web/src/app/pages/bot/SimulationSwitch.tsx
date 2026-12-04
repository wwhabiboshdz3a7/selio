import { FlaskConical } from "lucide-react";
import { cn } from "@selio/ui";
import { setSimulationMode, useSimulationMode } from "../../../lib/simulation";

/**
 * Petite case noire en bas à gauche des pages de Selio Bot : « Mode simulation ». Désactivée par défaut (achats
 * réels) ; activée, un bandeau rappelle qu'aucun achat n'est réel.
 */
export function SimulationSwitch() {
  const on = useSimulationMode();
  return (
    <>
      {on ? (
        <p className="mb-4 rounded-md border border-warning/40 bg-gold-soft px-3 py-2 text-sm text-text" role="status" data-testid="simulation-banner">
          <span className="font-semibold">Mode simulation activé :</span> les achats passent tous les contrôles mais aucun n'est réel (aucun paiement, aucune commande). Idéal pour comprendre le bot. Décochez la case en bas à gauche pour acheter pour de vrai.
        </p>
      ) : null}
      <label className={cn("fixed bottom-4 left-4 z-30 flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold shadow-lg", "bg-[#111] text-white")} title="Essayer le bot sans argent réel" data-testid="simulation-switch">
        <input type="checkbox" className="size-4 accent-white" checked={on} onChange={(e) => setSimulationMode(e.target.checked)} />
        <FlaskConical className="size-3.5" aria-hidden />Mode simulation
      </label>
    </>
  );
}
