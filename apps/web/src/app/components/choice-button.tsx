import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@selio/ui";

/**
 * Bouton qui s'ouvre sur une liste de choix (retour d'Ibrahim : « comme dans Clients », modèle pour tous les choix).
 * - `ChoiceButton` : un seul choix (tri, filtre) ; la liste se ferme au clic.
 * - `MultiChoiceButton` : plusieurs choix (comptes) ; une première ligne « tous » ; la liste reste ouverte.
 */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDoc); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return { open, setOpen, ref };
}

const TRIGGER = "inline-flex min-h-10 max-w-full items-center gap-2 rounded-md border border-border-strong bg-surface px-3 py-2 text-sm font-medium text-text hover:bg-surface-muted disabled:opacity-60 max-md:min-h-11";
const PANEL = "animate-pop absolute left-0 z-40 mt-1 max-h-80 min-w-60 overflow-y-auto rounded-lg border border-border bg-surface p-1 shadow-md";
const OPTION = "flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-text hover:bg-surface-muted max-md:min-h-11";

export function ChoiceButton<T extends string>({ label, value, options, onChange, disabled, className, testId }: {
  label: string; value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void; disabled?: boolean; className?: string; testId?: string;
}) {
  const { open, setOpen, ref } = usePopover();
  const id = useId();
  const current = options.find((o) => o.value === value);
  return (
    <div ref={ref} className={cn("relative inline-block", className)} data-testid={testId}>
      <button type="button" className={TRIGGER} aria-haspopup="listbox" aria-expanded={open} aria-controls={id} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span className="text-text-muted">{label} :</span><span className="truncate">{current?.label}</span><ChevronDown className="size-4 shrink-0 text-text-muted" aria-hidden />
      </button>
      {open ? (
        <ul id={id} role="listbox" aria-label={label} className={PANEL}>
          {options.map((o) => (
            <li key={o.value}>
              <button type="button" role="option" aria-selected={o.value === value} className={OPTION} onClick={() => { setOpen(false); onChange(o.value); }}>
                <Check className={cn("size-4 shrink-0", o.value === value ? "text-accent" : "invisible")} aria-hidden />{o.label}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function MultiChoiceButton({ label, allLabel, selected, options, onChange, disabled, className, testId }: {
  label: string; allLabel: string; selected: string[]; options: { value: string; label: ReactNode }[]; onChange: (ids: string[]) => void; disabled?: boolean; className?: string; testId?: string;
}) {
  const { open, setOpen, ref } = usePopover();
  const id = useId();
  const all = selected.length === 0;
  const names = options.filter((o) => selected.includes(o.value));
  const summary = all ? `${allLabel} (${options.length})` : names.length === 1 ? names[0]!.label : `${names.length} sur ${options.length}`;
  const toggle = (v: string) => {
    const next = selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v];
    onChange(next.length === options.length ? [] : next);
  };
  return (
    <div ref={ref} className={cn("relative inline-block max-w-full", className)} data-testid={testId}>
      <button type="button" className={TRIGGER} aria-haspopup="listbox" aria-expanded={open} aria-controls={id} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span className="text-text-muted">{label} :</span><span className="truncate">{summary}</span><ChevronDown className="size-4 shrink-0 text-text-muted" aria-hidden />
      </button>
      {open ? (
        <ul id={id} role="listbox" aria-multiselectable aria-label={label} className={PANEL}>
          <li>
            <button type="button" role="option" aria-selected={all} className={cn(OPTION, "font-semibold")} onClick={() => onChange([])}>
              <Check className={cn("size-4 shrink-0", all ? "text-accent" : "invisible")} aria-hidden />{allLabel} ({options.length})
            </button>
          </li>
          <li className="my-1 border-t border-border" aria-hidden />
          {options.map((o) => (
            <li key={o.value}>
              <button type="button" role="option" aria-selected={!all && selected.includes(o.value)} className={OPTION} onClick={() => toggle(o.value)}>
                <Check className={cn("size-4 shrink-0", !all && selected.includes(o.value) ? "text-accent" : "invisible")} aria-hidden />{o.label}
              </button>
            </li>
          ))}
          <li className="mt-1 border-t border-border pt-1"><button type="button" className={cn(OPTION, "justify-center font-medium text-accent")} onClick={() => setOpen(false)}>Fermer la liste</button></li>
        </ul>
      ) : null}
    </div>
  );
}
