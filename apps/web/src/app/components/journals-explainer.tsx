import { Link } from "react-router";
import { History, ListChecks } from "lucide-react";
import { cn } from "@selio/ui";

/**
 * Journal des tâches ou journal d'activité ? (retour d'Ibrahim) : la même explication sur les deux pages, avec la page
 * actuelle mise en avant.
 */
export function JournalsExplainer({ current, className }: { current: "tasks" | "activity"; className?: string }) {
  const box = (on: boolean) => cn("rounded-md border p-3 text-sm", on ? "border-accent bg-accent-soft/40" : "border-border");
  return (
    <div className={cn("mb-5 grid gap-2 md:grid-cols-2", className)} data-testid="journals-explainer">
      <div className={box(current === "tasks")}>
        <p className="flex items-center gap-1.5 font-semibold text-text"><ListChecks className="size-4 text-accent" aria-hidden />Journal des tâches {current === "tasks" ? <span className="text-xs font-normal text-text-muted">(vous êtes ici)</span> : <Link to="/app/automations" className="text-xs font-medium text-accent hover:underline">ouvrir</Link>}</p>
        <p className="mt-1 text-text-muted">Ce que les automatisations <strong className="text-text">vont faire</strong> ou attendent : les messages à valider, les envois prévus, les règles (horaires, limites). C'est ici que vous validez.</p>
      </div>
      <div className={box(current === "activity")}>
        <p className="flex items-center gap-1.5 font-semibold text-text"><History className="size-4 text-accent" aria-hidden />Journal d'activité {current === "activity" ? <span className="text-xs font-normal text-text-muted">(vous êtes ici)</span> : <Link to="/app/journal" className="text-xs font-medium text-accent hover:underline">ouvrir</Link>}</p>
        <p className="mt-1 text-text-muted">Ce qui <strong className="text-text">a déjà été fait</strong>, par vous, votre équipe ou Selio : articles ajoutés, messages envoyés, ventes, achats. Pour savoir qui a fait quoi, et quand.</p>
      </div>
    </div>
  );
}
