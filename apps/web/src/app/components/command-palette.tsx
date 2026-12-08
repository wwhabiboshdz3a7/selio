import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, BarChart3, Check, CornerDownLeft, Keyboard, MessageCircleQuestion, MessageSquare, Package, RefreshCw, Search, Sparkles } from "lucide-react";
import { normalizeHelpText } from "@selio/domain/help";
import { parseAssistantAction, type AssistantAction } from "@selio/domain";
import { Dialog, Kbd, cn } from "@selio/ui";
import { isModKey, isTypingTarget, shortcutLabel } from "../../lib/platform";
import { ASSISTANT_INTENTS } from "./assistant-intents";
import { askAssistant } from "./AssistantLauncher";
import { SHORTCUTS, useShortcuts } from "./shortcuts";

/**
 * Palette de commandes (⌘K sur Mac, Ctrl+K sur Windows, ou « / ») : on écrit ce qu'on veut faire, avec ses mots,
 * et Entrée le fait. « vendre ma veste Levi's taille M » ouvre Studio déjà rempli ; « messages » ouvre la
 * messagerie ; une question part à l'assistant. Raccourcis « g » puis une lettre pour aller vite, « ? » pour les
 * revoir. Rien n'est jamais fait sur Vinted depuis la palette : elle ouvre des pages.
 */
export const OPEN_PALETTE_EVENT = "selio:open-palette";
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_PALETTE_EVENT));
}

/** « g » puis une lettre : aller directement à une page (comme dans une messagerie). */
export const GO_SHORTCUTS: readonly { key: string; label: string; to: string }[] = [
  { key: "d", label: "Tableau de bord", to: "/app" },
  { key: "s", label: "Selio Studio", to: "/studio" },
  { key: "m", label: "Messagerie", to: "/app/messages" },
  { key: "c", label: "Commandes", to: "/app/orders" },
  { key: "a", label: "Articles et stock", to: "/app/items" },
  { key: "r", label: "Gestion de stock (republication)", to: "/app/gestion-stock" },
  { key: "b", label: "Selio Bot", to: "/bot" },
  { key: "t", label: "Selio Track", to: "/track" },
  { key: "h", label: "Aide", to: "/app/help" },
];

interface PaletteItem {
  id: string;
  /** Page ouverte (pour ne pas proposer deux fois la même). */
  to?: string;
  group: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  filled?: { label: string; value: string }[];
  run: () => void;
}

/** Toutes les pages connues de la palette (raccourcis de Manager et destinations de l'assistant), sans doublon. */
function allPages(): { label: string; to: string; words: string }[] {
  const out = new Map<string, { label: string; to: string; words: string }>();
  for (const s of Object.values(SHORTCUTS)) out.set(s.to, { label: s.label, to: s.to, words: normalizeHelpText(`${s.label} ${s.short} ${s.description}`) });
  for (const i of ASSISTANT_INTENTS) {
    const prev = out.get(i.path);
    out.set(i.path, { label: prev?.label ?? i.label, to: i.path, words: normalizeHelpText(`${prev?.words ?? ""} ${i.label} ${i.phrases.join(" ")}`) });
  }
  for (const g of GO_SHORTCUTS) if (!out.has(g.to)) out.set(g.to, { label: g.label, to: g.to, words: normalizeHelpText(g.label) });
  return [...out.values()];
}

const ACTION_ICONS: Record<AssistantAction["kind"], ReactNode> = {
  sell: <Sparkles />, find: <Search />, messages: <MessageSquare />, ship: <Package />, republish: <RefreshCw />, figures: <BarChart3 />, pause: <MessageCircleQuestion />,
};

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [help, setHelp] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const navigate = useNavigate();
  const { ids } = useShortcuts();
  const ref = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const goPending = useRef<number | null>(null);
  const pages = useMemo(allPages, []);

  // Raccourcis globaux : ⌘K / Ctrl+K partout ; « / », « ? » et « g » + lettre hors des champs de saisie.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && isModKey(e)) {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || document.querySelector("dialog[open]")) return;
      if (goPending.current !== null) {
        const g = GO_SHORTCUTS.find((s) => s.key === e.key.toLowerCase());
        window.clearTimeout(goPending.current);
        goPending.current = null;
        if (g) { e.preventDefault(); navigate(g.to); }
        return;
      }
      if (e.key === "/") { e.preventDefault(); setOpen(true); }
      else if (e.key === "?") { e.preventDefault(); setHelp(true); }
      else if (e.key === "g") goPending.current = window.setTimeout(() => { goPending.current = null; }, 1200);
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener(OPEN_PALETTE_EVENT, onOpen); };
  }, [navigate]);

  // Fenêtre native (couche supérieure, focus gardé, Échap) : ouverte et fermée avec l'état.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) { el.showModal(); setQuery(""); setIndex(0); window.setTimeout(() => inputRef.current?.focus(), 0); }
    if (!open && el.open) el.close();
  }, [open]);

  const go = (to: string) => { setOpen(false); navigate(to); };
  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim();
    if (!q) {
      const quick: PaletteItem[] = [
        { id: "q-sell", to: "/studio", group: "Actions rapides", label: "Vendre un article", hint: "Selio Studio : vos photos deviennent une annonce", icon: <Sparkles />, run: () => go("/studio") },
        { id: "q-find", to: "/app/radar?nouvelle=1", group: "Actions rapides", label: "Chercher une bonne affaire", hint: "Nouvelle recherche de Selio Bot", icon: <Search />, run: () => go("/app/radar?nouvelle=1") },
        { id: "q-unread", to: "/app/messages?f=unread", group: "Actions rapides", label: "Messages non lus", icon: <MessageSquare />, run: () => go("/app/messages?f=unread") },
        { id: "q-ship", to: "/app/orders?status=paid", group: "Actions rapides", label: "Commandes à envoyer", icon: <Package />, run: () => go("/app/orders?status=paid") },
        { id: "q-figures", group: "Actions rapides", label: "Mes chiffres du mois", hint: "L'assistant répond sur place", icon: <BarChart3 />, run: () => { setOpen(false); askAssistant("Combien j'ai vendu ce mois-ci ?", false, true); } },
      ];
      const mine = ids.map((id) => SHORTCUTS[id]).filter((s) => !quick.some((x) => x.to === s.to)).map<PaletteItem>((s) => ({ id: `s-${s.id}`, to: s.to, group: "Vos raccourcis", label: s.label, hint: s.description, icon: s.icon, run: () => go(s.to) }));
      return [...quick, ...mine];
    }
    const out: PaletteItem[] = [];
    const action = parseAssistantAction(q);
    if (action) {
      out.push({
        id: "action", group: "Je m'en occupe", icon: ACTION_ICONS[action.kind], filled: action.filled,
        label: action.go ? `Ouvrir ${action.label}` : action.kind === "figures" ? "Voir mes chiffres" : "Tout mettre en pause (à confirmer)",
        hint: action.go ? (action.filled.length ? "déjà rempli avec ce que vous avez écrit" : undefined) : "L'assistant répond",
        run: () => { if (action.go) go(action.path); else { setOpen(false); askAssistant(q, false, true); } },
      });
    }
    const tokens = normalizeHelpText(q).split(" ").filter(Boolean);
    const matches = pages
      .map((p) => ({ p, score: tokens.every((t) => p.words.includes(t)) ? (normalizeHelpText(p.label).startsWith(tokens[0] ?? "") ? 2 : 1) : 0 }))
      .filter((m) => m.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);
    for (const { p } of matches) out.push({ id: `p-${p.to}`, group: "Pages", label: p.label, icon: <ArrowRight />, run: () => go(p.to) });
    out.push({ id: "ask", group: "Assistant", label: `Demander à l'assistant : « ${q.length > 60 ? `${q.slice(0, 60)}…` : q} »`, icon: <MessageCircleQuestion />, run: () => { setOpen(false); askAssistant(q, false, true); } });
    return out;
  }, [query, ids, pages]);

  const current = Math.min(index, items.length - 1);
  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setIndex((i) => (i + 1) % items.length); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((i) => (i - 1 + items.length) % items.length); }
    else if (e.key === "Enter") { e.preventDefault(); items[current]?.run(); }
  };

  let lastGroup = "";
  return (
    <>
      <dialog
        ref={ref}
        aria-label="Que voulez-vous faire ?"
        data-testid="command-palette"
        onClose={() => setOpen(false)}
        onClick={(e) => { if (e.target === ref.current) setOpen(false); }}
        className="cp-dialog m-0 mx-auto mt-[12vh] w-[min(640px,calc(100vw-24px))] max-w-none overflow-hidden rounded-2xl bg-surface p-0 text-text shadow-2xl ring-1 ring-border backdrop:bg-black/45 backdrop:backdrop-blur-[2px]"
      >
        <style>{".cp-dialog input:focus-visible{box-shadow:none}.cp-dialog[open]{animation:cp-in .18s cubic-bezier(.2,1,.3,1)}@keyframes cp-in{from{opacity:0;transform:translateY(-8px) scale(.98)}}@media (prefers-reduced-motion: reduce){.cp-dialog[open]{animation:none}}"}</style>
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-5 shrink-0 text-text-muted" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
            onKeyDown={onInputKey}
            role="combobox"
            aria-expanded="true"
            aria-controls="cp-list"
            aria-activedescendant={items[current] ? `cp-${items[current]!.id}` : undefined}
            aria-label="Que voulez-vous faire ?"
            placeholder="Que voulez-vous faire ? « vendre ma veste Levi's taille M »"
            maxLength={300}
            className="h-14 min-w-0 flex-1 bg-transparent text-md outline-none placeholder:text-text-muted"
            data-testid="command-input"
          />
          <Kbd>Échap</Kbd>
        </div>
        <ul id="cp-list" role="listbox" aria-label="Propositions" className="max-h-[min(60vh,440px)] overflow-y-auto p-2">
          {items.map((it, i) => {
            const header = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return (
              <li key={it.id} role="presentation">
                {header ? <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-text-muted" aria-hidden>{header}</p> : null}
                <div
                  id={`cp-${it.id}`}
                  role="option"
                  aria-selected={i === current}
                  data-testid={`command-item-${it.id}`}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => it.run()}
                  className={cn("flex cursor-pointer items-start gap-3 rounded-lg px-3 py-2.5", i === current ? "bg-accent-soft" : "hover:bg-surface-muted")}
                >
                  <span className={cn("mt-0.5 shrink-0 [&>svg]:size-4", i === current ? "text-accent" : "text-text-muted")} aria-hidden>{it.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{it.label}</span>
                    {it.hint ? <span className="block text-xs text-text-muted">{it.hint}</span> : null}
                    {it.filled?.length ? (
                      <span className="mt-1.5 flex flex-wrap gap-1">
                        {it.filled.map((f) => <span key={f.label} className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px]"><Check className="size-3 text-success" aria-hidden />{f.label} : <b className="font-semibold">{f.value}</b></span>)}
                      </span>
                    ) : null}
                  </span>
                  {i === current ? <CornerDownLeft className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden /> : null}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border bg-surface-muted/50 px-4 py-2 text-[11px] text-text-muted">
          <span><Kbd>↑</Kbd> <Kbd>↓</Kbd> choisir</span>
          <span><Kbd>{shortcutLabel(["enter"])}</Kbd> valider</span>
          <span><Kbd>{shortcutLabel(["mod", "K"])}</Kbd> ouvrir d'où que vous soyez</span>
          <button type="button" className="ml-auto inline-flex items-center gap-1 hover:text-text" onClick={() => { setOpen(false); setHelp(true); }}><Keyboard className="size-3.5" aria-hidden />Tous les raccourcis <Kbd>?</Kbd></button>
        </div>
      </dialog>
      <ShortcutsHelp open={help} onClose={() => setHelp(false)} />
    </>
  );
}

/** « ? » : la liste des raccourcis, avec la bonne touche pour cet ordinateur (⌘ sur Mac, Ctrl sur Windows). */
export function ShortcutsHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows: [string, string][] = [
    [shortcutLabel(["mod", "K"]), "Palette : écrivez ce que vous voulez faire"],
    ["/", "Palette (hors d'un champ de saisie)"],
    ["?", "Cette liste des raccourcis"],
    ...GO_SHORTCUTS.map<[string, string]>((g) => [`g puis ${g.key}`, g.label]),
    [shortcutLabel(["mod", "enter"]), "Messagerie : envoyer le message"],
    ["Échap", "Fermer une fenêtre ou l'assistant"],
  ];
  return (
    <Dialog open={open} onClose={onClose} title="Raccourcis clavier" description="Pour aller plus vite sur ordinateur. Ils ne s'activent pas pendant que vous écrivez dans un champ." size="md">
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm" data-testid="shortcuts-help">
        {rows.map(([k, label]) => (
          <div key={k} className="contents">
            <dt className="whitespace-nowrap"><Kbd>{k}</Kbd></dt>
            <dd className="text-text-muted">{label}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
