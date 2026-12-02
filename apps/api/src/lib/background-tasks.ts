import { randomUUID } from "node:crypto";
import { AppError } from "@selio/core";

/**
 * Tâches longues de l'API (génération et préparation Studio avec l'IA de la machine) lancées en arrière-plan :
 * le relais de Netlify coupe une requête au bout d'environ 26 s (« serveur injoignable »), alors le site lance
 * la tâche (202 + identifiant) puis vient chercher le résultat. En mémoire (une seule API) ; un redémarrage
 * perd les tâches en cours (« relancez »). Une tâche n'est lisible que par la personne qui l'a lancée.
 *
 * Réponse au fil de l'eau : une tâche peut publier un texte partiel (`progress`) pendant qu'elle tourne ; le site
 * le lit à chaque passage (`{ status: "running", partial }`) et l'affiche mot après mot. C'est le « streaming »
 * de Selio : il passe par le même relais Netlify sans jamais garder une requête ouverte plus de quelques secondes.
 */
interface Task { orgId: string; userId: string; status: "running" | "done" | "error"; partial?: string; result?: unknown; error?: { code: string; message: string; status: number; details?: unknown }; at: number }

const TASK_TTL_MS = 15 * 60_000;
const tasks = new Map<string, Task>();

function sweep(now = Date.now()): void {
  for (const [id, t] of tasks) if (now - t.at > TASK_TTL_MS) tasks.delete(id);
}

/** Publie le texte partiel d'une tâche en cours (ignoré une fois la tâche terminée). */
export type TaskProgress = (partial: string) => void;

export function startTask(owner: { orgId: string; userId: string }, run: (progress: TaskProgress) => Promise<unknown>): { taskId: string; status: "running" } {
  sweep();
  const taskId = randomUUID();
  const task: Task = { orgId: owner.orgId, userId: owner.userId, status: "running", at: Date.now() };
  tasks.set(taskId, task);
  const progress: TaskProgress = (partial) => {
    if (task.status === "running") Object.assign(task, { partial, at: Date.now() });
  };
  let promise: Promise<unknown>;
  try {
    promise = run(progress);
  } catch (err) {
    promise = Promise.reject(err);
  }
  void promise.then(
    (result) => Object.assign(task, { status: "done", result, partial: undefined, at: Date.now() }),
    (err: unknown) => {
      const e = err instanceof AppError ? err : null;
      Object.assign(task, { status: "error", partial: undefined, at: Date.now(), error: e ? { code: e.code, message: e.message, status: e.status, details: e.details } : { code: "internal", message: "La génération a échoué. Réessayez.", status: 500 } });
    },
  );
  return { taskId, status: "running" };
}

/** État d'une tâche : en cours (avec son texte partiel s'il y en a un), ou son résultat ; son erreur est rendue telle quelle (même statut). */
export function readTask(owner: { orgId: string; userId: string }, taskId: string): { status: "running"; partial?: string } | { status: "done"; result: unknown } {
  const t = tasks.get(taskId);
  if (!t || t.orgId !== owner.orgId || t.userId !== owner.userId) throw new AppError("task_lost", "La génération a été interrompue (redémarrage du serveur). Relancez-la.", 404);
  if (t.status === "running") return t.partial ? { status: "running", partial: t.partial } : { status: "running" };
  tasks.delete(taskId);
  if (t.status === "error") throw new AppError(t.error!.code, t.error!.message, t.error!.status, t.error!.details);
  return { status: "done", result: t.result };
}

/** Le site demande l'arrière-plan avec `?background=1`. */
export const wantsBackground = (query: unknown): boolean => !!query && typeof query === "object" && (query as { background?: unknown }).background === "1";
