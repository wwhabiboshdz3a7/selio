import { useId, useMemo, useState, type KeyboardEvent } from "react";
import { useNavigate } from "react-router";
import { Lock, Search } from "lucide-react";
import { Input, cn } from "@selio/ui";
import { LOCKED_MESSAGE } from "./access";
import { useFilialeAccess } from "./hub-data";
import { buildSearchIndex, searchEntries, type SearchEntry } from "./search";

const KIND_LABEL: Record<SearchEntry["kind"], string> = { filiale: "Filiale", feature: "Intégré", page: "Page" };

/**
 * Champ de recherche des filiales et de leurs pages (combobox ARIA) : ↑ ↓ pour choisir, Entrée pour ouvrir,
 * Échap pour effacer. Une filiale verrouillée (et ses pages) apparaît avec un cadenas et ne s'ouvre pas d'ici ;
 * une filiale retirée du hub reste trouvable (retirer ne fait que masquer). `inline` : résultats dans le flux
 * (sélecteur d'espace) ; sinon, en liste flottante sous le champ (hub).
 */
export function FilialeSearch({ variant = "popover", className, onNavigate }: { variant?: "popover" | "inline"; className?: string; onNavigate?: () => void }) {
  const navigate = useNavigate();
  const index = useMemo(buildSearchIndex, []);
  const { access } = useFilialeAccess();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const baseId = useId();
  const inputId = `${baseId}-champ`;
  const listId = `${baseId}-resultats`;
  const optionId = (i: number) => `${baseId}-option-${i}`;
  const results = useMemo(() => searchEntries(index, query), [index, query]);
  const expanded = open && query.trim() !== "";
  const locked = (e: SearchEntry) => (access ? !access.filiales[e.filiale].accessible : false);

  const go = (e: SearchEntry) => {
    if (locked(e)) return;
    setQuery("");
    setOpen(false);
    onNavigate?.();
    navigate(e.to);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (results.length === 0) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a + step + results.length) % results.length);
    } else if (e.key === "Enter") {
      const target = expanded ? results[active] : undefined;
      if (target) {
        e.preventDefault();
        go(target);
      }
    } else if (e.key === "Escape" && query) {
      // Échap efface d'abord la recherche ; un second Échap laisse le parent se refermer (sélecteur d'espace).
      e.preventDefault();
      e.stopPropagation();
      setQuery("");
      setOpen(false);
    }
  };

  return (
    <div
      className={cn("relative", className)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <label htmlFor={inputId} className="sr-only">Rechercher une filiale ou une page</label>
      <Input
        id={inputId}
        type="text"
        role="combobox"
        autoComplete="off"
        enterKeyHint="go"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && results[active] ? optionId(active) : undefined}
        prefix={<Search />}
        placeholder="Rechercher : Selio Track, tendances, achat…"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
      />
      <p aria-live="polite" className="sr-only">{expanded ? (results.length === 0 ? "Aucun résultat" : `${results.length} résultat${results.length > 1 ? "s" : ""}`) : ""}</p>
      {expanded ? (
        <div className={variant === "popover" ? "absolute top-full right-0 left-0 z-30 mt-1 rounded-lg border border-border bg-surface p-1.5 shadow-md" : "mt-1.5"}>
          {results.length === 0 ? (
            <p className="px-2.5 py-2 text-sm text-text-muted">Aucune filiale ni page pour « {query.trim()} ».</p>
          ) : (
            <ul id={listId} role="listbox" aria-label="Résultats de la recherche" className="flex max-h-[min(24rem,60dvh)] flex-col gap-0.5 overflow-y-auto">
              {results.map((r, i) => {
                const isLocked = locked(r);
                return (
                  <li
                    key={r.key}
                    id={optionId(i)}
                    role="option"
                    aria-selected={i === active}
                    aria-disabled={isLocked || undefined}
                    data-space={r.feature ?? r.filiale}
                    data-locked={isLocked || undefined}
                    // Le clic ne retire pas le focus du champ (la liste resterait ouverte au clavier).
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseMove={() => setActive(i)}
                    onClick={() => go(r)}
                    className={cn("flex items-start gap-3 rounded-md px-2.5 py-2", isLocked ? "cursor-not-allowed" : "cursor-pointer", i === active && "bg-surface-muted")}
                  >
                    <span className={cn("space-tile size-8", isLocked && "opacity-60")} aria-hidden>{r.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-text">
                        <span className="truncate">{r.label}</span>
                        {isLocked ? <Lock className="size-3.5 shrink-0 text-text-muted" aria-label="(verrouillée)" /> : null}
                      </span>
                      <span className="block truncate text-xs text-text-muted">{isLocked ? LOCKED_MESSAGE : r.hint}</span>
                    </span>
                    <span className="shrink-0 pt-0.5 text-[11px] text-text-muted">{KIND_LABEL[r.kind]}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
