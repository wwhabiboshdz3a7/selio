import { useSyncExternalStore } from "react";

/**
 * Mode simulation de Selio Bot (retour d'Ibrahim) : désactivé par défaut, on achète pour de vrai. Activé (petite
 * case en bas à gauche des pages du bot), les achats passent par tous les contrôles mais sont seulement
 * enregistrés « simulés » : aucun paiement, aucune commande. Pour essayer sans argent réel au début.
 * Réglage de l'appareil (navigateur), pas de l'organisation.
 */
const KEY = "selio.bot.simulation";
const listeners = new Set<() => void>();

function read(): boolean {
  try {
    return globalThis.localStorage?.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function setSimulationMode(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(KEY, "1");
    else globalThis.localStorage?.removeItem(KEY);
  } catch {
    /* stockage indisponible : le mode reste désactivé */
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) l(); };
  globalThis.addEventListener?.("storage", onStorage);
  return () => { listeners.delete(l); globalThis.removeEventListener?.("storage", onStorage); };
}

export function useSimulationMode(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}
