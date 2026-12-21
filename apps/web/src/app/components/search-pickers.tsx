import { useId, useState, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { ITEM_CATEGORIES, ITEM_CATEGORY_LABELS, type ItemCategory } from "@selio/contracts";
import { CATEGORY_TREE, suggestBrands } from "@selio/domain";
import { cn } from "@selio/ui";

/**
 * Marques comme sur Vinted : on tape « Z », la liste propose les marques en Z ; « ZAR » ne laisse que Zara, qu'un
 * clic (ou Entrée) ajoute. Flèches pour se déplacer, Retour arrière pour retirer la dernière. Une marque absente
 * de la liste s'ajoute telle quelle avec Entrée.
 */
export function BrandPicker({ id, value, onChange, describedBy }: { id?: string; value: string[]; onChange: (brands: string[]) => void; describedBy?: string }) {
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const listId = useId();
  const suggestions = suggestBrands(text, 8, value);
  const add = (brand: string) => {
    const b = brand.trim();
    if (b && !value.some((v) => v.toLowerCase() === b.toLowerCase())) onChange([...value, b]);
    setText("");
    setActive(0);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, suggestions.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Enter" || e.key === ",") {
      if (!text.trim()) return;
      e.preventDefault();
      add(suggestions[active] ?? text);
    } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
    else if (e.key === "Escape") setText("");
  };
  return (
    <div className="relative">
      <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-md border border-border-strong bg-surface px-2 py-1.5 focus-within:border-accent">
        {value.map((b) => (
          <span key={b} className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-sm text-text">
            {b}
            <button type="button" aria-label={`Retirer ${b}`} className="text-text-muted hover:text-text" onClick={() => onChange(value.filter((v) => v !== b))}><X className="size-3.5" aria-hidden /></button>
          </span>
        ))}
        <input
          id={id}
          role="combobox"
          aria-expanded={suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-describedby={describedBy}
          aria-activedescendant={suggestions.length ? `${listId}-${active}` : undefined}
          className="min-w-24 flex-1 bg-transparent py-0.5 text-sm outline-none"
          placeholder={value.length ? "Ajouter une marque" : "Tapez une marque : Z, ZA, ZAR…"}
          value={text}
          onChange={(e) => { setText(e.target.value); setActive(0); }}
          onKeyDown={onKey}
        />
      </div>
      {suggestions.length > 0 ? (
        <ul id={listId} role="listbox" aria-label="Marques proposées" className="absolute z-20 mt-1 max-h-64 w-full overflow-auto rounded-md border border-border bg-surface py-1 shadow-lg">
          {suggestions.map((b, i) => (
            <li
              key={b}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={cn("cursor-pointer px-3 py-1.5 text-sm", i === active ? "bg-accent-soft text-text" : "text-text hover:bg-surface-muted")}
              onMouseDown={(e) => { e.preventDefault(); add(b); }}
              onMouseEnter={() => setActive(i)}
            >
              {b}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Catégories comme sur Vinted : grandes catégories cliquables (Femme, Homme, Enfant…), puis leurs sous-catégories
 * (Homme › Joggings). Une sous-catégorie par recherche : son mot est ajouté à la recherche Vinted.
 */
export function CategoryPicker({ categories, subcategory, onChange }: { categories: ItemCategory[]; subcategory: string | undefined; onChange: (next: { categories: ItemCategory[]; subcategory: string | undefined }) => void }) {
  const open = categories[0] ?? null;
  const subs = open ? CATEGORY_TREE[open] ?? [] : [];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Catégorie">
        {ITEM_CATEGORIES.map((c) => {
          const on = categories.includes(c);
          return (
            <button key={c} type="button" aria-pressed={on} onClick={() => onChange(on ? { categories: [], subcategory: undefined } : { categories: [c], subcategory: undefined })}
              className={cn("rounded-full border px-3 py-1 text-sm", on ? "border-accent bg-accent-soft font-medium text-text" : "border-border-strong text-text-muted hover:text-text")}>
              {ITEM_CATEGORY_LABELS[c]}
            </button>
          );
        })}
      </div>
      {open && subs.length ? (
        <div className="flex flex-wrap gap-1.5 rounded-md bg-surface-muted p-2" role="group" aria-label={`Sous-catégorie de ${ITEM_CATEGORY_LABELS[open]}`}>
          <button type="button" aria-pressed={!subcategory} onClick={() => onChange({ categories, subcategory: undefined })}
            className={cn("rounded-full px-2.5 py-0.5 text-sm", !subcategory ? "bg-surface font-medium text-text shadow-sm" : "text-text-muted hover:text-text")}>
            Tout {ITEM_CATEGORY_LABELS[open].toLowerCase()}
          </button>
          {subs.map((s) => (
            <button key={s.word} type="button" aria-pressed={subcategory === s.word} onClick={() => onChange({ categories, subcategory: subcategory === s.word ? undefined : s.word })}
              className={cn("rounded-full px-2.5 py-0.5 text-sm", subcategory === s.word ? "bg-surface font-medium text-text shadow-sm" : "text-text-muted hover:text-text")}>
              {s.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
