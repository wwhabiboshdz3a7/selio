import { createContext, useContext, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Button, Checkbox } from "@selio/ui";

/**
 * Informations affichées sur des cartes (retour d'Elias du 21 décembre 2026 : « trop d'infos, synthétiser, ou laisser
 * choisir ») : quelques-unes par défaut, le reste à cocher. Le choix est gardé dans ce navigateur seulement.
 */
export interface CardField { key: string; label: string; defaultOn: boolean }

export function useCardPrefs(storageKey: string, fields: readonly CardField[]) {
  const read = (): Record<string, boolean> => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  };
  const [saved, setSaved] = useState<Record<string, boolean>>(read);
  const shown = (key: string) => saved[key] ?? fields.find((f) => f.key === key)?.defaultOn ?? true;
  const set = (key: string, on: boolean) => {
    const next = { ...saved, [key]: on };
    setSaved(next);
    try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* navigateur sans stockage : choix gardé jusqu'au rechargement */ }
  };
  const reset = () => {
    setSaved({});
    try { localStorage.removeItem(storageKey); } catch { /* idem */ }
  };
  return { shown, set, reset, fields };
}

export type CardPrefs = ReturnType<typeof useCardPrefs>;
const Ctx = createContext<CardPrefs | null>(null);
export const CardPrefsProvider = ({ value, children }: { value: CardPrefs; children: ReactNode }) => <Ctx.Provider value={value}>{children}</Ctx.Provider>;
/** Sans fournisseur : tout est affiché (comportement d'avant). */
export function useShown(): (key: string) => boolean {
  const ctx = useContext(Ctx);
  return ctx ? ctx.shown : () => true;
}

/** Bouton « Infos affichées » et ses cases à cocher. */
export function CardPrefsMenu({ prefs, label = "Infos affichées" }: { prefs: CardPrefs; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <Button size="sm" variant="secondary" icon={<SlidersHorizontal />} onClick={() => setOpen((o) => !o)} aria-expanded={open}>{label}</Button>
      {open ? (
        <div className="absolute right-0 z-30 mt-1 w-72 rounded-md border border-border bg-surface p-3 shadow-lg" role="group" aria-label={label}>
          <p className="mb-2 text-xs text-text-muted">Cochez ce que vous voulez voir sur chaque carte.</p>
          <div className="flex flex-col gap-1.5">
            {prefs.fields.map((f) => <Checkbox key={f.key} label={f.label} checked={prefs.shown(f.key)} onChange={(e) => prefs.set(f.key, e.target.checked)} />)}
          </div>
          <div className="mt-3 flex justify-between">
            <Button size="sm" variant="ghost" onClick={prefs.reset}>Par défaut</Button>
            <Button size="sm" onClick={() => setOpen(false)}>Fermer</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
