import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate } from "react-router";
import { ArrowRight, Check, Copy, Globe, Headset, Loader2, MessageCircleQuestion, Power, RotateCcw, Send, X } from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { answerFromHelp, helpEntryById } from "@selio/domain/help";
import { figuresAnswer, pageInfoFor, parseAssistantAction, type AssistantAction } from "@selio/domain";
import { cn } from "@selio/ui";
import { useClient, useData } from "../../lib/data/provider";
import { errorMessage } from "../../lib/errors";
import { matchIntents } from "./assistant-intents";
import { Star3D } from "./star-tour";
import { AnswerText } from "../../components/answer-text";
import { MotionVideoButton, motionIdFromSrc, type MotionVideoId } from "../../components/motion-video";
import { useSeesFinances } from "./finance";
import { STOP_KEYS } from "../pages/automation/status";

/** Événement qui ouvre l'assistant avec une question déjà écrite (`askAssistant`). */
export const ASK_ASSISTANT_EVENT = "selio:ask-assistant";
/** Ouvre l'Assistant Selio avec une question prête à envoyer ; `web` : recherche sur internet cochée. */
export function askAssistant(question: string, web = false, send = false): void {
  window.dispatchEvent(new CustomEvent(ASK_ASSISTANT_EVENT, { detail: { question, web, send } }));
}

/** Questions « comment faire » proposées à l'ouverture. */
export const ASSISTANT_SUGGESTIONS = [
  "Je veux vendre une veste Levi's taille M",
  "Trouve-moi des Levi's 501 à moins de 25 €",
  "Combien j'ai vendu ce mois-ci ?",
  "Je veux ajouter un compte Vinted",
  "Comment marche le prix décidé par l'IA ?",
] as const;

interface ChatLink { label: string; path: string }
interface ChatMessage { id: number; role: "user" | "assistant"; text: string; links: ChatLink[]; pending?: boolean; streaming?: boolean; note?: string; sources?: { title: string; url: string }[]; animation?: MotionVideoId;
  /** Action directe : ce qui a été compris et pré-rempli. */
  filled?: { label: string; value: string }[];
  /** Action à confirmer d'un clic (jamais faite seule) ; `done` une fois faite. */
  confirm?: "pause"; done?: boolean }

/** Première vidéo en motion design des fiches d'aide citées (« Comprendre en 20 secondes » sous la réponse). */
const animationOf = (entries: readonly ({ animation?: { src: string } } | undefined)[]): MotionVideoId | undefined =>
  entries.map((e) => motionIdFromSrc(e?.animation?.src)).find((id): id is MotionVideoId => id !== null);

/** Mouvements de l'assistant : transform et opacity seulement ; immobiles avec « réduire les animations ». */
const ASSISTANT_CSS = `
.as-panel { transform-origin: bottom left; animation: as-open 320ms cubic-bezier(.2,1.15,.35,1) both; }
@media (max-width: 639px) { .as-panel { transform-origin: top right; } }
.as-panel.as-closing { animation: as-close 180ms cubic-bezier(.4,0,1,1) both; }
.as-msg { animation: as-msg 360ms cubic-bezier(.2,.9,.3,1.1) both; }
.as-msg.user { transform-origin: bottom right; }
.as-msg.bot { transform-origin: bottom left; }
.as-chip { opacity: 0; animation: as-chip 420ms cubic-bezier(.2,1.2,.4,1) forwards; }
.as-dots { display: inline-flex; gap: 3px; align-items: center; }
.as-dots i { width: 5px; height: 5px; border-radius: 9999px; background: currentColor; animation: as-dot 1.1s ease-in-out infinite; }
.as-dots i:nth-child(2) { animation-delay: .15s; } .as-dots i:nth-child(3) { animation-delay: .3s; }
.as-caret::after { content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 2px; vertical-align: -2px; background: currentColor; animation: as-caret 900ms steps(1) infinite; }
.as-launch-dot { position: absolute; top: -2px; right: -2px; width: 9px; height: 9px; border-radius: 9999px; background: var(--gold-300); box-shadow: 0 0 0 2px var(--surface); animation: as-ping 2.4s ease-out infinite; }
@keyframes as-open { from { opacity: 0; transform: translateY(10px) scale(.94); } to { opacity: 1; transform: none; } }
@keyframes as-close { to { opacity: 0; transform: translateY(8px) scale(.96); } }
@keyframes as-msg { from { opacity: 0; transform: translateY(8px) scale(.97); } to { opacity: 1; transform: none; } }
@keyframes as-chip { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@keyframes as-dot { 0%, 80%, 100% { transform: translateY(0); opacity: .45; } 40% { transform: translateY(-4px); opacity: 1; } }
@keyframes as-caret { 50% { opacity: 0; } }
@keyframes as-ping { 0% { transform: scale(1); opacity: 1; } 70%, 100% { transform: scale(2.2); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .as-panel, .as-panel.as-closing, .as-msg, .as-chip, .as-dots i, .as-caret::after, .as-launch-dot { animation: none !important; opacity: 1 !important; transform: none !important; }
}
`;

/** Conversation gardée le temps de l'onglet (rechargement compris), sans les réponses en cours. */
const CHAT_STORAGE_KEY = "selio.assistant.chat";
function loadChat(): ChatMessage[] | null {
  try {
    const raw = sessionStorage.getItem(CHAT_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ChatMessage[]) : null;
    return Array.isArray(parsed) && parsed.length > 0 ? parsed.filter((m) => !m.pending).slice(-40) : null;
  } catch {
    return null;
  }
}
function saveChat(messages: ChatMessage[]): void {
  try {
    sessionStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.filter((m) => !m.pending).slice(-40)));
  } catch {
    // stockage indisponible : la discussion vit le temps de la page
  }
}

const WELCOME: ChatMessage = { id: 0, role: "assistant", text: "Bonjour ! Dites-moi ce que vous voulez faire, avec vos mots (« je veux vendre ma veste Levi's taille M », « trouve-moi des Nike à moins de 30 € ») : j'ouvre la bonne page, déjà remplie, ou je vous explique comment faire.", links: [] };

/**
 * Assistant Selio (petit chatbot), sur chaque page de l'application. Deux temps :
 * 1. tout de suite, les menus qui correspondent à la demande (« Je vous emmène : … »), sans attendre l'IA ;
 * 2. puis la réponse rédigée par l'IA de texte à partir de l'aide de Selio (étapes numérotées), avec le bouton
 *    vers la page où agir. IA indisponible ou démonstration : la réponse de l'aide, signalée.
 * La discussion reste ouverte en changeant de page.
 */
export function AssistantLauncher({ variant = "header" }: { variant?: "header" | "sidebar" }) {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat() ?? [WELCOME]);
  const [closing, setClosing] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  /** « Parler à un conseiller » : le prochain message part à l'équipe Selio (réponse par email). */
  const [advisor, setAdvisor] = useState(false);
  /** « Rechercher sur internet » : la prochaine question part à la recherche web (quota par jour). */
  const [web, setWeb] = useState(false);
  const nextId = useRef(Math.max(1, ...messages.map((m) => m.id + 1)));
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const client = useClient();
  const { mode } = useData();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const seesFinances = useSeesFinances();

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
    saveChat(messages);
  }, [messages]);
  // Échap ferme l'assistant et rend la main au bouton qui l'a ouvert.
  useEffect(() => {
    if (!open) return;
    // Une fenêtre ouverte par-dessus (vidéo) se ferme seule : l'assistant reste ouvert.
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector("dialog[open]")) close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);
  // « Demander à l'assistant » depuis une page (Track…) : la discussion s'ouvre avec la question déjà écrite.
  useEffect(() => {
    const onAsk = (e: Event) => {
      // Deux boutons existent (menu latéral sur ordinateur, barre du haut sur téléphone) : seul le visible répond,
      // sinon deux panneaux s'ouvriraient l'un sur l'autre.
      if (launcherRef.current && launcherRef.current.getClientRects().length === 0) return;
      const d = (e as CustomEvent<{ question?: string; web?: boolean; send?: boolean }>).detail ?? {};
      setOpen(true);
      if (d.web) setWeb(true);
      if (typeof d.question === "string") {
        if (d.send && !d.web) void askRef.current(d.question.slice(0, 500));
        else setInput(d.question.slice(0, 500));
      }
    };
    window.addEventListener(ASK_ASSISTANT_EVENT, onAsk);
    return () => window.removeEventListener(ASK_ASSISTANT_EVENT, onAsk);
  }, []);

  const askRef = useRef<(q: string) => Promise<void>>(async () => {});
  const ask = async (raw: string) => {
    const question = raw.trim();
    if (question.length < 3 || busy) return;
    // Action directe (« je veux vendre ma veste Levi's taille M ») : la page s'ouvre, déjà remplie.
    const action = parseAssistantAction(question);
    if (action) {
      setInput("");
      void runAction(question, action);
      return;
    }
    // « Je veux parler à un conseiller / à quelqu'un » : passage direct au message pour l'équipe.
    if (/\b(conseill\w*|humain|une personne|quelqu'?un de (chez )?selio|support)\b/i.test(question)) {
      setInput("");
      setMessages((m) => [...m, { id: nextId.current++, role: "user", text: question, links: [] }]);
      startAdvisor(true);
      return;
    }
    setInput("");
    setBusy(true);
    const userId = nextId.current++;
    const botId = nextId.current++;
    const quick = matchIntents(question).map((i) => ({ label: i.label, path: i.path }));
    // Réponse IMMÉDIATE tirée de l'aide (recherche locale, aucune attente) ; l'IA la remplace quand elle a rédigé.
    const local = answerFromHelp(question);
    const localLink = local.found ? local.sources.map((e) => e.link).find((l) => l && l.href.startsWith("/")) : undefined;
    const instantLinks = localLink && !quick.some((l) => l.path === localLink.href) ? [{ label: localLink.label, path: localLink.href }, ...quick] : quick;
    setMessages((m) => [
      ...m,
      { id: userId, role: "user", text: question, links: [] },
      { id: botId, role: "assistant", text: local.found ? local.answer : quick.length ? "Je vous emmène au bon endroit, et je prépare les étapes…" : "Je cherche la réponse…", links: instantLinks.slice(0, 3), pending: mode !== "demo", animation: local.found ? animationOf(local.sources) : undefined },
    ]);
    // Démonstration : la réponse de l'aide suffit (pas d'IA).
    if (mode === "demo" && local.found) {
      setBusy(false);
      return;
    }
    try {
      // Réponse au fil de l'eau : chaque morceau déjà écrit par l'IA remplace le texte d'attente. Ce n'est qu'un
      // aperçu : la réponse finale (validée, ou la FAQ si l'IA est écartée) le remplace à la fin.
      const res = await client.askHelp(question, (partial) => {
        setMessages((m) => m.map((x) => (x.id === botId && x.pending ? { ...x, text: partial, streaming: true } : x)));
      });
      const action = res.sources.map((s) => helpEntryById(s.id)?.link).find((l) => l && l.href.startsWith("/"));
      const links = [...quick];
      if (action && !links.some((l) => l.path === action.href)) links.unshift({ label: action.label, path: action.href });
      const text = res.found ? res.answer : local.found ? local.answer : quick.length ? "Je n'ai pas d'explication détaillée pour cette demande, mais voici où aller." : "Je n'ai pas trouvé de réponse. Essayez avec d'autres mots, par exemple « ajouter un compte » ou « republier une annonce ».";
      const note = res.found && res.source === "faq" && mode !== "demo" && res.fallbackReason ? res.fallbackReason : undefined;
      const animation = res.found ? animationOf(res.sources.map((s) => helpEntryById(s.id))) : local.found ? animationOf(local.sources) : undefined;
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text, links: links.slice(0, 3), pending: false, streaming: false, note, animation } : x)));
    } catch (e) {
      // IA lente ou indisponible : la réponse de l'aide déjà affichée reste.
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: local.found ? local.answer : quick.length ? "L'explication n'est pas disponible pour le moment, mais voici où aller." : errorMessage(e), pending: false, streaming: false } : x)));
    } finally {
      setBusy(false);
    }
  };
  askRef.current = ask;
  /**
   * Action directe : la page s'ouvre tout de suite (sur téléphone, l'assistant se replie pour la laisser voir),
   * les chiffres se calculent sur place, la pause attend un clic. Rien n'est jamais fait sur Vinted.
   */
  const runAction = async (question: string, action: AssistantAction) => {
    const userId = nextId.current++;
    const botId = nextId.current++;
    const link = { label: action.label, path: action.path };
    setMessages((m) => [
      ...m,
      { id: userId, role: "user", text: question, links: [] },
      { id: botId, role: "assistant", text: action.figures ? "Je regarde vos chiffres…" : action.say, links: [link], filled: action.filled.length ? action.filled : undefined, confirm: action.kind === "pause" ? "pause" : undefined },
    ]);
    if (action.go) {
      navigate(action.path);
      if (typeof window !== "undefined" && window.matchMedia?.("(max-width: 767px)").matches) close();
      return;
    }
    if (!action.figures) return;
    setBusy(true);
    try {
      const d = await client.getOverview(action.figures);
      const text = figuresAnswer({ periodLabel: d.periodLabel, orderCount: d.sales.orderCount, revenueCents: d.sales.revenueCents, marginCents: d.sales.marginCents, marginRate: d.sales.marginRate, previousRevenueCents: d.previousSales.revenueCents, seesFinances, toShip: d.counts.pendingOrders });
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text } : x)));
    } catch (e) {
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: errorMessage(e) } : x)));
    } finally {
      setBusy(false);
    }
  };
  const confirmPause = async (id: number) => {
    try {
      await client.stopBots();
      await Promise.all(STOP_KEYS.map((k) => queryClient.invalidateQueries({ queryKey: [k] })));
      setMessages((m) => m.map((x) => (x.id === id ? { ...x, done: true, text: "C'est fait : toutes les automatisations sont en pause (réponses, négociation, relances, republications, lecture en direct de Selio Bot). Reprenez-les quand vous voulez depuis Automatisation." } : x)));
    } catch (e) {
      setMessages((m) => m.map((x) => (x.id === id ? { ...x, done: true, text: errorMessage(e) } : x)));
    }
  };
  const startAdvisor = (fromChat = false) => {
    setWeb(false);
    setAdvisor(true);
    const lastQuestion = fromChat ? "" : [...messages].reverse().find((m) => m.role === "user")?.text ?? "";
    if (!input.trim() && lastQuestion) setInput(lastQuestion);
    setMessages((m) => [...m, { id: nextId.current++, role: "assistant", text: "D'accord ! Écrivez votre message pour l'équipe Selio, puis envoyez : un conseiller vous répond par email, à l'adresse de votre compte.", links: [] }]);
    inputRef.current?.focus();
  };
  const sendToAdvisor = async (raw: string) => {
    const message = raw.trim();
    if (message.length < 5 || busy) return;
    setBusy(true);
    const userId = nextId.current++;
    const botId = nextId.current++;
    setInput("");
    setMessages((m) => [...m, { id: userId, role: "user", text: message, links: [] }, { id: botId, role: "assistant", text: "J'envoie votre message à l'équipe…", links: [], pending: true }]);
    try {
      await client.requestAdvisor({ message, page: pathname });
      setAdvisor(false);
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: mode === "demo" ? "Démonstration : rien n'est envoyé. Sur votre compte, votre message part à l'équipe Selio, qui vous répond par email." : "C'est envoyé ! Un conseiller Selio a reçu votre message et vous répond par email, à l'adresse de votre compte.", pending: false } : x)));
    } catch (e) {
      setInput(message);
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: errorMessage(e), pending: false } : x)));
    } finally {
      setBusy(false);
    }
  };
  const webStatus = useQuery({ queryKey: ["web-search-status"], queryFn: () => client.webSearchStatus(), enabled: open, staleTime: 60_000 });
  const startWeb = () => {
    setAdvisor(false);
    setWeb(true);
    setMessages((m) => [...m, { id: nextId.current++, role: "assistant", text: "Posez votre question de recherche (tendances, marques qui se vendent, prix du moment) : je cherche sur internet et je cite mes sources. Seule votre question est envoyée.", links: [] }]);
    inputRef.current?.focus();
  };
  const searchWeb = async (raw: string) => {
    const question = raw.trim();
    if (question.length < 5 || busy) return;
    setBusy(true);
    setInput("");
    const userId = nextId.current++;
    const botId = nextId.current++;
    setMessages((m) => [...m, { id: userId, role: "user", text: question, links: [] }, { id: botId, role: "assistant", text: "Je cherche sur internet…", links: [], pending: true }]);
    try {
      const r = await client.webSearch(question);
      setWeb(false);
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: r.answer, pending: false, sources: r.sources, note: `${r.remaining} recherche${r.remaining > 1 ? "s" : ""} sur internet restante${r.remaining > 1 ? "s" : ""} aujourd'hui.` } : x)));
    } catch (e) {
      setMessages((m) => m.map((x) => (x.id === botId ? { ...x, text: errorMessage(e), pending: false } : x)));
    } finally {
      setBusy(false);
      void webStatus.refetch();
    }
  };
  const suggestions = useMemo(() => {
    const info = pageInfoFor(pathname);
    const pageQuestion = info?.helpId ? helpEntryById(info.helpId)?.question : undefined;
    return pageQuestion ? [pageQuestion, ...ASSISTANT_SUGGESTIONS.filter((q) => q !== pageQuestion)].slice(0, 4) : [...ASSISTANT_SUGGESTIONS];
  }, [pathname]);
  const close = () => {
    const reduced = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduced) { setOpen(false); launcherRef.current?.focus(); return; }
    setClosing(true);
    window.setTimeout(() => { setOpen(false); setClosing(false); launcherRef.current?.focus(); }, 170);
  };
  const reset = () => {
    setMessages([WELCOME]);
    setAdvisor(false);
    setWeb(false);
    setInput("");
    inputRef.current?.focus();
  };
  const copy = async (m: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(m.text);
      setCopied(m.id);
      window.setTimeout(() => setCopied((c) => (c === m.id ? null : c)), 1600);
    } catch {
      // presse-papiers refusé : rien à faire
    }
  };
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void (advisor ? sendToAdvisor(input) : web ? searchWeb(input) : ask(input));
  };

  if (pathname.startsWith("/app/help")) return null;
  return (
    <>
      {/* Dans la barre du haut : jamais par-dessus les boutons des formulaires (barres « Enregistrer » collées en bas). */}
      <button
        ref={launcherRef}
        type="button"
        onClick={() => (open ? close() : setOpen(true))}
        aria-label="Assistant Selio : poser une question"
        aria-expanded={open}
        data-testid={variant === "sidebar" ? "assistant-launcher" : "assistant-launcher-mobile"}
        className={variant === "sidebar"
          ? "press flex h-10 w-full items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white shadow-sm"
          : "press inline-flex h-9 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-semibold text-white shadow-sm"}
      >
        <span className="relative inline-flex">
          <MessageCircleQuestion className="size-4" aria-hidden />
          {messages.length === 1 && !open ? <span className="as-launch-dot" aria-hidden /> : null}
        </span>
        <span className={variant === "sidebar" ? "" : "max-sm:sr-only"}>{variant === "sidebar" ? "Assistant Selio" : "Assistant"}</span>
      </button>
      {/* Portail : la barre du haut a un flou (backdrop-filter) qui enfermerait un panneau « fixed » dans ses 56 px. */}
      {open && typeof document !== "undefined" ? createPortal(
        <section
          aria-label="Assistant Selio"
          data-testid="assistant-panel"
          className={cn("as-panel", closing && "as-closing", "fixed top-16 z-50 flex flex-col md:top-auto md:bottom-6 md:left-[calc(var(--spacing-sidebar)+12px)] md:right-auto overflow-hidden rounded-2xl bg-surface shadow-2xl ring-1 ring-border max-sm:inset-x-2 max-sm:bottom-[calc(var(--dock-offset,0px)+0.5rem)] sm:right-6 sm:h-[560px] sm:max-h-[calc(100dvh-5rem)] sm:w-[390px]")}
        >
          <style>{ASSISTANT_CSS}</style>
          <header className="bg-brand flex items-center gap-3 px-4 py-3 text-white">
            <Star3D size={30} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Assistant Selio</p>
              <p className="truncate text-xs text-white/75">{mode === "demo" ? "Démonstration : réponses tirées de l'aide" : "Propulsé par votre IA · répond à partir de l'aide de Selio"}</p>
            </div>
            {messages.length > 1 ? <button type="button" onClick={reset} aria-label="Nouvelle discussion" title="Nouvelle discussion" data-testid="assistant-reset" className="rounded-md p-1 text-white/80 hover:bg-white/10 hover:text-white"><RotateCcw className="size-4" /></button> : null}
            <button type="button" onClick={close} aria-label="Fermer l'assistant" title="Fermer (Échap)" className="rounded-md p-1 text-white/80 hover:bg-white/10 hover:text-white"><X className="size-4" /></button>
          </header>
          <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto bg-surface-muted/40 px-3 py-4" aria-live="polite">
            {messages.map((m) => (
              <div key={m.id} className={cn("as-msg flex", m.role === "user" ? "user justify-end" : "bot justify-start")}>
                <div className={cn("max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm", m.role === "user" ? "rounded-br-md bg-accent text-white" : "rounded-bl-md bg-surface text-text shadow-sm ring-1 ring-border")} data-testid={m.role === "assistant" ? "assistant-message" : undefined}>
                  <AnswerText text={m.text} className="gap-1.5 whitespace-pre-line" caretLast={m.streaming} />
                  {m.filled?.length ? (
                    <ul className="mt-2 flex flex-wrap gap-1.5" aria-label="Ce que j'ai compris" data-testid="assistant-filled">
                      {m.filled.map((f, i) => (
                        <li key={f.label} className="as-chip inline-flex items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-[11px] text-text" style={{ animationDelay: `${i * 60}ms` }}>
                          <Check className="size-3 text-success" aria-hidden />{f.label} : <b className="font-semibold">{f.value}</b>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {m.confirm === "pause" && !m.done ? (
                    <button type="button" onClick={() => void confirmPause(m.id)} data-testid="assistant-confirm-pause" className="press mt-2 inline-flex items-center gap-1.5 rounded-full bg-danger px-3 py-1 text-xs font-semibold text-white hover:opacity-90">
                      <Power className="size-3.5" aria-hidden />Tout mettre en pause
                    </button>
                  ) : null}
                  {m.pending ? <p className="mt-1.5 inline-flex items-center gap-2 text-xs text-text-muted" data-testid="assistant-typing"><span className="as-dots text-accent" aria-hidden><i /><i /><i /></span>{advisor ? "Envoi…" : web ? "Recherche…" : m.streaming ? "L'IA est en train de répondre…" : "L'IA affine la réponse…"}</p> : null}
                  {m.links.length ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.links.map((l) => (
                        <Link key={l.path} to={l.path} data-testid="assistant-link" className="press inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent hover:text-white">
                          {l.label}<ArrowRight className="size-3" aria-hidden />
                        </Link>
                      ))}
                    </div>
                  ) : null}
                  {m.animation && motionIdFromSrc(`/motion/${m.animation}.mp4`) && !m.pending ? <MotionVideoButton id={m.animation} className="mt-2 text-xs" /> : null}
                  {m.sources?.length ? (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs">
                      {m.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="text-accent underline-offset-2 hover:underline">{s.title}</a></li>)}
                    </ul>
                  ) : null}
                  {m.note ? <p className="mt-1.5 text-[11px] text-text-muted">{m.note}</p> : null}
                  {m.role === "assistant" && m.id !== 0 && !m.pending ? (
                    <button type="button" onClick={() => void copy(m)} className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-text-muted hover:text-text" data-testid="assistant-copy">
                      {copied === m.id ? <><Check className="size-3 text-success" aria-hidden />Copié</> : <><Copy className="size-3" aria-hidden />Copier</>}
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
            {messages.length === 1 ? (
              <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Exemples de demandes">
                {suggestions.map((s, i) => (
                  <button key={s} type="button" onClick={() => void ask(s)} className="as-chip rounded-full border border-border bg-surface px-3 py-1 text-xs text-text-muted hover:border-accent/40 hover:text-text" style={{ animationDelay: `${120 + i * 70}ms` }}>{s}</button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-between gap-2 border-t border-border bg-surface px-3 pt-2 text-xs">
            {web ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-accent"><Globe className="size-3.5" aria-hidden />Recherche sur internet</span>
                <button type="button" onClick={() => setWeb(false)} className="text-text-muted hover:text-text">Annuler</button>
              </>
            ) : advisor ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-accent"><Headset className="size-3.5" aria-hidden />Message pour un conseiller</span>
                <button type="button" onClick={() => setAdvisor(false)} className="text-text-muted hover:text-text">Annuler</button>
              </>
            ) : (
              <span className="flex w-full flex-wrap items-center justify-between gap-2">
                <button type="button" onClick={() => startAdvisor()} data-testid="assistant-advisor" className="inline-flex items-center gap-1.5 font-semibold text-accent hover:underline">
                  <Headset className="size-3.5" aria-hidden />Parler à un conseiller
                </button>
                {webStatus.data?.enabled ? (
                  <button type="button" onClick={startWeb} disabled={webStatus.data.remaining === 0} data-testid="assistant-web" className="inline-flex items-center gap-1.5 font-semibold text-accent hover:underline disabled:text-text-muted disabled:no-underline">
                    <Globe className="size-3.5" aria-hidden />Internet ({webStatus.data.remaining}/{webStatus.data.limit})
                  </button>
                ) : webStatus.data ? (
                  <span className="inline-flex items-center gap-1.5 text-text-muted" data-testid="assistant-web-soon" title="Recherche sur internet en cours de développement">
                    <Globe className="size-3.5" aria-hidden />Internet : bientôt
                  </span>
                ) : null}
              </span>
            )}
          </div>
          <form onSubmit={onSubmit} className="flex items-center gap-2 bg-surface p-2.5">
            <label htmlFor="assistant-input" className="sr-only">Votre demande</label>
            <input
              id="assistant-input"
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={advisor ? 2000 : web ? 400 : 500}
              autoComplete="off"
              placeholder={advisor ? "Votre message pour l'équipe…" : web ? "Ex. quelles marques se vendent en décembre ?" : "Je veux…"}
              className="h-10 min-w-0 flex-1 rounded-full border border-border bg-surface-muted/50 px-4 text-sm text-text outline-none focus:border-accent"
            />
            <button type="submit" disabled={busy || input.trim().length < (advisor || web ? 5 : 3)} aria-label={advisor ? "Envoyer au conseiller" : web ? "Rechercher sur internet" : "Envoyer"} className="press inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-white disabled:opacity-50">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
            </button>
          </form>
        </section>,
        document.body,
      ) : null}
    </>
  );
}
