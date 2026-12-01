/**
 * Rechargement automatique de l'extension installée « non empaquetée » depuis le dossier du dépôt : quand la
 * mise à jour automatique de la machine (deploy/auto-update.sh) a reconstruit `dist/`, le fichier
 * `build-id.json` sur le disque ne correspond plus au code qui tourne ; l'extension se recharge alors toute seule
 * (plus besoin de cliquer sur ↻ dans chrome://extensions). Jamais pour une extension installée depuis le Store
 * (Chrome la met à jour lui-même).
 */
export const SELF_UPDATE_ALARM = "selio-self-update";

/** Identifiant du build qui tourne (fixé par Vite au build ; absent dans les tests). */
export const RUNNING_BUILD_ID: string | null = typeof __SELIO_BUILD_ID__ === "string" ? __SELIO_BUILD_ID__ : null;

export interface SelfUpdateDeps {
  runningId: string | null;
  isUnpacked: boolean;
  /** Identifiant écrit sur le disque par le dernier build (null s'il est illisible). */
  readDiskId(): Promise<string | null>;
  reload(): void;
}

/** Recharge l'extension si le build sur le disque a changé ; rend vrai si un rechargement a été demandé. */
export async function reloadIfRebuilt(deps: SelfUpdateDeps): Promise<boolean> {
  if (!deps.isUnpacked || !deps.runningId) return false;
  let disk: string | null;
  try {
    disk = await deps.readDiskId();
  } catch {
    return false;
  }
  if (!disk || disk === deps.runningId) return false;
  deps.reload();
  return true;
}

interface ChromeSelfLike {
  runtime: { getManifest(): object; getURL(path: string): string; reload(): void };
}

export function chromeSelfUpdateDeps(c: ChromeSelfLike, fetchImpl: typeof fetch = fetch): SelfUpdateDeps {
  return {
    runningId: RUNNING_BUILD_ID,
    isUnpacked: !("update_url" in c.runtime.getManifest()),
    async readDiskId() {
      const res = await fetchImpl(c.runtime.getURL("build-id.json"), { cache: "no-store" });
      if (!res.ok) return null;
      const body = (await res.json()) as { id?: unknown };
      return typeof body.id === "string" && body.id.length > 0 ? body.id : null;
    },
    reload: () => c.runtime.reload(),
  };
}
