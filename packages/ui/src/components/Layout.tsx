import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { cn } from "../lib/cn";

/**
 * Bouton « info » du titre de page : à quoi sert la fonction, en deux phrases, et un lien vers l'aide. L'application
 * fournit l'explication de la page affichée (d'après son adresse) ; une page sans explication n'a pas de bouton.
 */
export interface PageHeaderInfo {
  text: string;
  /** Lien vers l'aide, déjà rendu par l'application (lien du routeur). */
  link?: ReactNode;
}
export const PageHeaderInfoContext = createContext<PageHeaderInfo | null>(null);

/** Tons des graphiques (séries, répartitions). Jamais pour du texte long ni pour décorer une icône. */
export type Tone = "braise" | "teal" | "indigo" | "amber" | "rose" | "emerald" | "sky" | "slate";

export const TONE_VAR: Record<Tone, string> = {
  braise: "var(--tone-braise)",
  teal: "var(--tone-teal)",
  indigo: "var(--tone-indigo)",
  amber: "var(--tone-amber)",
  rose: "var(--tone-rose)",
  emerald: "var(--tone-emerald)",
  sky: "var(--tone-sky)",
  slate: "var(--tone-slate)",
};

/**
 * Tons des tuiles d'icône, volontairement réduits (charte v3) :
 * neutre par défaut, améthyste pour la marque ou l'action principale,
 * or pour ce qui distingue (notes, objectifs atteints, éléments premium).
 */
export type TileTone = "neutral" | "accent" | "gold";

const TILE_CLASS: Record<TileTone, string> = {
  neutral: "bg-surface-muted text-text-muted",
  accent: "bg-accent-soft text-accent",
  gold: "bg-gold-soft text-gold-text",
};

/** Tuile d'icône discrète. */
export function IconTile({ icon, tone = "neutral", size = 40, className }: { icon: ReactNode; tone?: TileTone; size?: number; className?: string }) {
  return (
    <span aria-hidden className={cn("inline-flex shrink-0 items-center justify-center rounded-lg", TILE_CLASS[tone], className)} style={{ width: size, height: size }}>
      <span className="inline-flex [&>svg]:size-[50%]" style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>{icon}</span>
    </span>
  );
}

/** En-tête de page : un seul titre par écran, description courte, actions à droite. Pas de tuile d'icône. */
export function PageHeader({ title, description, actions, eyebrow, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; eyebrow?: ReactNode; className?: string }) {
  const info = useContext(PageHeaderInfoContext);
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className={cn("mb-8 flex flex-wrap items-start justify-between gap-x-8 gap-y-4", className)}>
      <div className="min-w-0 flex-1 basis-96">
        {eyebrow ? <div className="mb-1.5 text-xs font-medium tracking-wide text-text-muted uppercase [&_a]:tap-target">{eyebrow}</div> : null}
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold tracking-tight text-text">{title}</h1>
          {info ? (
            <button
              type="button"
              className={cn("tap-target inline-flex size-7 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-surface-muted hover:text-accent focus-visible:outline-2 focus-visible:outline-accent", open && "bg-surface-muted text-accent")}
              aria-expanded={open}
              aria-controls={panelId}
              aria-label="À quoi sert cette page ?"
              title="À quoi sert cette page ?"
              onClick={() => setOpen((v) => !v)}
              data-testid="page-info-button"
            >
              <Info className="size-4" aria-hidden />
            </button>
          ) : null}
        </div>
        {info && open ? (
          <div id={panelId} role="note" className="mt-2 max-w-2xl rounded-lg border border-accent/30 bg-accent/5 px-4 py-3 text-sm leading-relaxed text-text" data-testid="page-info-panel">
            <p>{info.text}</p>
            {info.link ? <p className="mt-1.5 font-medium">{info.link}</p> : null}
          </div>
        ) : null}
        {description ? <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 sm:pt-0.5">{actions}</div> : null}
    </div>
  );
}

export function Section({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("flex min-w-0 flex-col gap-3", className)}>
      {title ? (
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-md font-semibold text-text">{title}</h2>
            {description ? <p className="text-sm text-text-muted">{description}</p> : null}
          </div>
          {actions}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** Liste définition clé → valeur (fiches, panneaux latéraux). */
export function DescriptionList({ items, className, columns = 1 }: { items: { label: ReactNode; value: ReactNode; numeric?: boolean }[]; className?: string; columns?: 1 | 2 }) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 text-sm", columns === 2 && "lg:grid-cols-2", className)}>
      {items.map((it, i) => (
        <div key={i} className="flex items-baseline justify-between gap-4 border-b border-border pb-2 last:border-0">
          <dt className="shrink-0 text-text-muted">{it.label}</dt>
          <dd className={cn("min-w-0 text-right font-medium text-text", it.numeric && "num")}>{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Avatar({ name, size = 32, className, colored = false }: { name: string; size?: number; className?: string; colored?: boolean }) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span
      aria-hidden
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-medium", colored ? "bg-accent-soft text-accent" : "bg-surface-muted text-text-muted", className)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.38)) }}
    >
      {initials || "?"}
    </span>
  );
}

export function ProgressBar({ value, max = 100, label, className }: { value: number; max?: number; label?: string; className?: string }) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-label={label}
      className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-muted", className)}
    >
      <div className="h-full rounded-full bg-accent-vivid transition-[width]" style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded-sm border border-border bg-surface-muted px-1 font-mono text-[11px] text-text-muted">{children}</kbd>;
}

export function Divider({ className }: { className?: string }) {
  return <hr className={cn("border-0 border-t border-border", className)} />;
}
