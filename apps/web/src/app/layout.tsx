import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate, useNavigation } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Bot, Camera, ChevronDown, Eye, LayoutGrid, Lock, ClipboardList, CreditCard, LogOut, Menu as MenuIcon, Moon, Pause, RefreshCw, Search, Settings, Sparkles, Sun, X, Zap } from "lucide-react";
import { Avatar, Banner, Button, IconButton, LoadingState, Menu, PageHeaderInfoContext, Tag, cn, formatDate } from "@selio/ui";
import type { ServerCapabilities, Subscription } from "@selio/contracts";
import { ArrowLeftRight } from "lucide-react";
import { useCapabilities } from "../lib/capabilities";
import { daysLeft } from "../lib/billing";
import { REVIEW_THRESHOLD, pageInfoFor } from "@selio/domain";
import { queryClient, useClient, useData, useRequiredSession, useSession } from "../lib/data/provider";
import { useTheme } from "../lib/theme";
import { unsubscribeOnLogout } from "../lib/push";
import { announceSession } from "../lib/session-sync";
import { Logo } from "../components/Logo";
import { ROLE_LABELS } from "@selio/contracts";
import { LifeBuoy } from "lucide-react";
import { HUB_PATH, MANAGER_GROUPS, SPACE_GROUPS, documentTitleFor, featureForPath, readLastSpace, readStandalone, spaceById, spaceForPath, standaloneGroups, writeLastSpace, writeStandalone, type FeatureId, type SpaceArea, type SpaceDef } from "./spaces/spaces";
import { SpacePill, SpaceSwitcher } from "./spaces/SpaceSwitcher";
import { PHOTOS_HOME, hasReducedView, reducedViewTarget, seesFinances } from "../lib/roles";
import { DataError, type Session } from "../lib/data/types";
import { OfferBanner } from "./components/offers";
import { BetaBadge, BetaGate, BetaReminderBanner, useCardNotYetOpen } from "./beta";
import type { BetaStatus } from "@selio/contracts";
import { prefetchProps } from "./prefetch";
import { ExtensionAutoPair } from "./components/extension-auto-pair";
import { AssistantLauncher } from "./components/AssistantLauncher";
import { StarTour } from "./components/star-tour";
import { CommandPalette, openCommandPalette } from "./components/command-palette";
import { GlobalPhotoDrop } from "./components/global-photo-drop";
import { shortcutLabel } from "../lib/platform";

export function RequireSession({ children }: { children: ReactNode }) {
  const session = useSession();
  const location = useLocation();
  // Page demandée (lien reçu, notification, lien profond) gardée en entier, paramètres compris : la connexion y ramène.
  const from = `${location.pathname}${location.search}${location.hash}`;
  if (session.isPending) return <LoadingState variant="spinner" label="Ouverture de la session…" className="min-h-dvh" />;
  // Seul un refus d'authentification (401, 403, compte bloqué) mène à la connexion. Serveur momentanément
  // injoignable, trop de requêtes (429) ou erreur du serveur (5xx) : on attend et on se reconnecte seul, sans déconnecter.
  if (session.isError && !sessionRefused(session.error)) return <ServerUnavailable onRetry={() => void session.refetch()} />;
  // Compte bloqué par l'équipe Selio : le message du serveur est affiché tel quel sur la page de connexion.
  if (session.isError) return <Navigate to="/connexion" replace state={{ from, error: session.error instanceof DataError && session.error.code === "account_blocked" ? session.error.message : "La session n'a pas pu être vérifiée." }} />;
  if (!session.data) return <Navigate to="/connexion" replace state={{ from }} />;
  return <>{children}</>;
}

/** La vérification de session a-t-elle été REFUSÉE (401, 403, compte bloqué) ? Sinon, c'est une panne passagère. */
export function sessionRefused(error: unknown): boolean {
  if (!(error instanceof DataError)) return false;
  if (error.code === "account_blocked" || error.code === "unauthorized" || error.code === "forbidden") return true;
  return error.status === 401 || error.status === 403;
}

/** Écran d'attente quand l'API ne répond pas : nouvelle tentative automatique toutes les 5 secondes. */
export function ServerUnavailable({ onRetry }: { onRetry: () => void }) {
  useEffect(() => {
    const id = window.setInterval(onRetry, 5000);
    return () => window.clearInterval(id);
  }, [onRetry]);
  return (
    <main className="grid min-h-dvh place-items-center bg-bg px-4">
      <div className="flex max-w-md flex-col items-center gap-4 text-center" role="status">
        <Logo height={28} />
        <h1 className="text-xl font-semibold text-text">Selio revient dans un instant</h1>
        <p className="text-sm text-text-muted">Le serveur est momentanément injoignable (redémarrage ou maintenance). La page se reconnecte toute seule dès qu'il répond ; vos données ne sont pas touchées.</p>
        <Button variant="secondary" onClick={onRetry}><RefreshCw aria-hidden /> Réessayer maintenant</Button>
      </div>
    </main>
  );
}

export function RequireOperator({ children }: { children: ReactNode }) {
  const session = useSession();
  if (!session.data?.user.isOperator) return <Navigate to="/app" replace />;
  return <>{children}</>;
}

export interface NavItem { to: string; label: string; icon: ReactNode; end?: boolean; badgeKey?: "unread" | "awaiting" | "toReview" | "dressingDue"; hint?: string; /** Sous-menu affiché quand on est dans ces pages (Selio Cloud, Selio Agent). */ children?: NavItem[] }
/** `crossLinks` : groupe de liens vers d'autres filiales (« Dans Selio Manager »…), masqué quand la filiale est ouverte seule. */
export interface NavGroup { title?: string; items: NavItem[]; crossLinks?: boolean }

/** Menu de Selio Manager : défini avec ceux des filiales (spaces/spaces.tsx), pour la recherche du hub. */
const GROUPS: NavGroup[] = MANAGER_GROUPS;

/**
 * En-tête d'une filiale ouverte seule : le logo Selio et le nom de la filiale (même bloc que le sélecteur
 * d'espace, sans la liste des autres filiales) ; mène à l'accueil de la filiale.
 */
function StandaloneHeader({ space }: { space: SpaceDef }) {
  return (
    <Link to={space.home} aria-label={`${space.name}, accueil de la filiale`} className="flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left transition-colors hover:bg-surface-muted">
      <Logo height={18} />
      <span data-space={space.id} className="min-w-0 flex-1 border-l border-border pl-2.5">
        <span className="block text-[10px] leading-none font-medium tracking-wider text-text-muted uppercase">Filiale seule</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-sm leading-tight font-bold text-text"><span className="space-dot" aria-hidden /><span className="truncate">{space.name}</span></span>
      </span>
    </Link>
  );
}

/** Dans les pages de Selio Cloud ou de Selio Agent : le groupe « Équipe et Cloud » remonte sous la vue d'ensemble, sous-menu visible. */
function featureFirst(groups: NavGroup[]): NavGroup[] {
  const i = groups.findIndex((g) => g.items.some((it) => it.children));
  if (i <= 1) return groups;
  return [groups[0]!, groups[i]!, ...groups.slice(1, i), ...groups.slice(i + 1)];
}

/**
 * Menu de la vue réduite (contributeur photos : voir les articles, leur ajouter des photos, lancer le
 * générateur). Les autres pages affichent « réservé à d'autres rôles ».
 */
const PHOTOS_GROUPS: NavGroup[] = [
  { title: "Photos", items: [
    { to: PHOTOS_HOME, label: "Articles à photographier", icon: <Camera />, hint: "Ajouter des photos aux articles" },
  ] },
  { title: "Selio Studio", items: [
    { to: "/studio", label: "Générateur d'annonces", icon: <Sparkles />, end: true, hint: "Vos photos → annonce rédigée par l'IA" },
    { to: "/studio/annonces", label: "Annonces générées", icon: <ClipboardList /> },
  ] },
  { items: [
    { to: "/app/help", label: "Aide", icon: <LifeBuoy /> },
    { to: "/app/settings", label: "Paramètres", icon: <Settings /> },
  ] },
];

/** Lien du menu : icônes neutres, élément actif en améthyste douce (fond teinté, icône violette). */
const linkClass = ({ isActive }: { isActive: boolean }) => cn(
  "group flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-base font-medium transition-colors max-md:min-h-11 [&>svg]:size-[18px] [&>svg]:shrink-0",
  isActive ? "bg-accent-soft text-text [&>svg]:text-accent" : "text-text-muted hover:bg-surface-muted hover:text-text [&>svg]:text-text-muted",
);

/** Compteurs de la navigation (non lus, à valider, à republier…), partagés avec la vue d'ensemble. */
export function useNavCounts(enabled = true) {
  const client = useClient();
  return useQuery({ queryKey: ["nav-counts"], enabled, queryFn: async () => {
    const [convs, jobs, opps, dressing] = await Promise.all([
      client.listConversations({ unread: true, pageSize: 1 }),
      client.listJobs({ status: "awaiting_approval", pageSize: 1 }),
      client.listOpportunities({ status: "new" }),
      client.getDressing({ filter: "due" }),
    ]);
    return { unread: convs.total, awaiting: jobs.total, toReview: opps.filter((o) => o.score >= REVIEW_THRESHOLD).length, dressingDue: dressing.listings.length };
  }, refetchInterval: 30_000 });
}

/**
 * Note sous le sélecteur. Démonstration : l'état de chaque filiale (aperçu, développement). Mode connecté : aucune
 * étiquette « aperçu » ou « en développement » ; seulement « En cours d'activation » pour Track ou Cloud tant que le
 * serveur ne les a pas ouverts, et la note d'accompagnement du générateur de comptes.
 */
export function spaceNoteFor(area: SpaceArea | FeatureId, mode: "demo" | "connected", caps: ServerCapabilities | undefined): { label: string; text: string } | null {
  if (mode === "demo") return SPACE_NOTES[area] ?? null;
  if (area === "generateur") return SPACE_NOTES.generateur ?? null;
  if (area === "track" && !caps?.trackLive) return { label: "En cours d'activation", text: "vous pouvez déjà créer vos filtres : ils seront lus dès l'ouverture." };
  if (area === "cloud" && !caps?.cloud) return { label: "En cours d'activation", text: "vous pourrez confier vos réponses et relances au Cloud, compte par compte, avec votre accord." };
  return null;
}

/** Bandeau sous le sélecteur (démonstration), pour les filiales et fonctionnalités qui ne sont pas encore ouvertes. */
const SPACE_NOTES: Partial<Record<SpaceArea | FeatureId, { label: string; text: string }>> = {
  agents: { label: "Aperçu", text: "Selio Agent, intégré à Selio Manager : l'équipe et les accès sont réels ; les boutiques clientes sont des exemples fictifs." },
  track: { label: "En développement", text: "statistiques seulement ; simulateur par défaut, lecture en direct en cours d'ouverture." },
  cloud: { label: "Aperçu", text: "Selio Cloud, intégré à Selio Manager : actions légères seulement (répondre, relancer), avec votre accord." },
  generateur: { label: "Accompagnement", text: "services sur devis ; en autonomie, la checklist et les textes à copier." },
};

export function AppLayout({ admin = false }: { admin?: boolean }) {
  // Pas de `useSession().data!` : à la fin de la session, la mise en page peut être rendue une
  // dernière fois avec une session nulle (« Cannot read properties of null (reading 'org') »).
  const s = useRequiredSession();
  const client = useClient();
  const { mode } = useData();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const { resolved, setPreference } = useTheme();
  // Contributeur photos : vue réduite (menu restreint, aucune requête hors de ses droits).
  const reduced = hasReducedView(s.role);
  const counts = useNavCounts(!reduced);
  // Carte à enregistrer pendant l'essai, ou paiement échoué : rappel discret au-dessus des pages (finances).
  const subscription = useQuery({ queryKey: ["subscription"], queryFn: () => client.getSubscription(), staleTime: 30_000, enabled: seesFinances(s.role) });
  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);
  // Chaque page s'ouvre en haut (le menu, lui, reste visible : il suit le défilement).
  // Corps en bloc obligatoire : depuis Chrome/Edge 149-150, scrollTo() renvoie une promesse ;
  // renvoyée par l'effet, React la prenait pour sa fonction de nettoyage et l'appelait à la
  // navigation suivante (« S is not a function » à chaque changement de page).
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [location.pathname]);
  const mainRef = usePageTransition(location.pathname);
  const onboardingDone = s.org.settings.onboarding.dismissed || s.org.settings.onboarding.completedSteps.length >= 6;
  // Radar Auto « Activé » seulement si tous ses verrous sont levés (verrou serveur fermé par défaut).
  const autoBuyStatus = useQuery({ queryKey: ["radar-auto"], queryFn: () => client.autoBuyStatus(), enabled: s.org.settings.autoBuy.enabled && !reduced, staleTime: 60_000 });
  const autoBuyOn = s.org.settings.autoBuy.enabled && autoBuyStatus.data?.active === true;
  // Espace affiché : celui de l'adresse ; les pages communes (paramètres, administration) gardent le dernier.
  const ownedArea = spaceForPath(location.pathname);
  const area: SpaceArea = ownedArea ?? readLastSpace();
  // Selio Cloud et Selio Agent : intégrés à Selio Manager (menu du Manager, sous-menu de la fonctionnalité).
  const feature = featureForPath(location.pathname);
  useEffect(() => {
    if (ownedArea) writeLastSpace(ownedArea);
  }, [ownedArea]);
  // Filiale seule (onglet ouvert par /filiale/<nom>) : écran propre à la filiale tant qu'on reste dans ses pages
  // (ou dans les pages communes) ; le hub reprend l'écran complet et oublie ce choix pour l'onglet.
  const standalone = !reduced && area !== "hub" && readStandalone() === area ? area : null;
  useEffect(() => {
    if (area === "hub") writeStandalone(null);
  }, [area]);
  // Titre de l'onglet : « Selio Hub », « Selio Track »… (un onglet par filiale se reconnaît dans la barre).
  useEffect(() => {
    const previous = document.title;
    document.title = documentTitleFor(area, feature);
    return () => {
      document.title = previous;
    };
  }, [area, feature]);
  const baseGroups = standalone ? standaloneGroups(standalone) : area === "selio" ? GROUPS : SPACE_GROUPS[area as Exclude<SpaceArea, "selio">];
  const groups = reduced ? PHOTOS_GROUPS : area === "selio" && feature ? featureFirst(baseGroups) : baseGroups;
  const standaloneSpace = standalone ? spaceById(standalone) : null;
  // Selio Cloud : l'arrêt global des automatisations met aussi le Cloud en pause (bandeau et menu).
  const automation = useQuery({ queryKey: ["automation-state"], queryFn: () => client.getAutomationState(), enabled: feature === "cloud" && !reduced, staleTime: 15_000 });
  const cloudPaused = feature === "cloud" && automation.data?.globalPaused === true;
  // Mode connecté : ce qui est réellement branché (paiement simulé, Track, Cloud…) ; démonstration : tout.
  const caps = useCapabilities();
  const paymentSimulated = mode === "connected" && caps.data?.payment === "simulated";
  // Bêta avec paiement Stripe ouvert : rien à faire pendant le mois, le premier mois se paie à la fin.
  const cardNotYetOpen = useCardNotYetOpen();
  const spaceNote = spaceNoteFor(feature ?? area, mode, caps.data);
  // Autres organisations dont la personne est membre (ajoutée par l'équipe Selio ou invitée) : sélecteur dans le menu.
  const otherOrgs = s.memberships.filter((m) => m.orgId !== s.org.id);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="space-rule shrink-0" aria-hidden />
      <div className="flex h-16 shrink-0 items-center justify-between gap-1 px-2">
        {reduced ? <Link to={PHOTOS_HOME} className="flex min-w-0 flex-1 items-center gap-2 px-2" aria-label="Selio, articles à photographier"><Logo height={20} /></Link> : standaloneSpace ? <StandaloneHeader space={standaloneSpace} /> : <SpaceSwitcher area={area} />}
        <IconButton label="Fermer le menu" className="md:hidden" onClick={() => setOpen(false)} size="sm"><X /></IconButton>
      </div>
      {standaloneSpace ? (
        <div className="shrink-0 px-3 pb-3">
          <Link to={HUB_PATH} onClick={() => writeStandalone(null)} className={linkClass({ isActive: false })}>
            <LayoutGrid aria-hidden /> <span className="flex-1 truncate">Retour au hub</span>
          </Link>
        </div>
      ) : null}
      {/* Bêta : badge discret avec la date de fin. */}
      {s.beta?.state === "running" ? <div className="-mt-1 shrink-0 px-4 pb-3"><BetaBadge beta={s.beta} /></div> : null}
      {!reduced && spaceNote ? (
        <p className="mx-3 mb-3 shrink-0 rounded-md bg-surface-muted px-3 py-2 text-xs text-text-muted">
          <span className="font-semibold text-text">{spaceNote.label}</span> — {spaceNote.text}
        </p>
      ) : null}
      {area === "selio" && !reduced && !standalone ? <div className="shrink-0 px-3 pb-3">
        <Link to="/studio" {...prefetchProps("/studio")} className="press group bg-brand flex items-center gap-3 rounded-lg px-3 py-2.5 text-white shadow-sm ring-1 ring-white/10 ring-inset hover:brightness-110">
          <Sparkles className="size-[18px] shrink-0 text-gold-300" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block text-base leading-tight font-semibold">Générer une annonce</span>
            <span className="block text-xs leading-tight text-white/75">Vos photos, l'IA rédige</span>
          </span>
          <ArrowRight className="size-4 shrink-0 text-white/70 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
      </div> : null}
      <nav aria-label="Navigation de l'application" className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 scrollbar-thin">
        {!onboardingDone && area === "selio" && !reduced ? (
          <NavLink to="/app/onboarding" className={linkClass} {...prefetchProps("/app/onboarding")}>
            <Zap aria-hidden /> Démarrage
          </NavLink>
        ) : null}
        {groups.map((g, gi) => (
          <div key={gi} className={cn(gi > 0 && "mt-4")}>
            {g.title ? <p className="px-2.5 pb-1.5 text-xs font-bold tracking-wider text-text uppercase">{g.title}</p> : null}
            <ul className="flex flex-col gap-0.5">
              {g.items.map((it) => {
                const badge = it.badgeKey ? counts.data?.[it.badgeKey] : 0;
                const autoBuy = it.to === "/bot/achat-auto";
                const cloudHome = it.to === "/cloud" && cloudPaused;
                // Sous-menu (Selio Cloud, Selio Agent) : déplié seulement dans les pages de la fonctionnalité.
                const inside = it.children && (location.pathname === it.to || location.pathname.startsWith(`${it.to}/`));
                return (
                  <li key={it.to}>
                    <NavLink to={it.to} end={it.end ?? Boolean(it.children)} className={linkClass} title={it.hint} {...prefetchProps(it.to)}>
                      {it.icon}
                      <span className="flex-1 truncate">{it.label}</span>
                      {badge ? <span className="num min-w-5 rounded-full bg-surface-muted px-1.5 text-center text-[11px] leading-[18px] font-medium text-text-muted group-aria-[current=page]:bg-surface group-aria-[current=page]:text-accent">{badge}</span> : null}
                      {autoBuy ? <span className="inline-flex items-center gap-1.5 text-[11px] font-normal text-text-muted"><span className={cn("size-1.5 rounded-full", autoBuyOn ? "bg-success" : "bg-border-strong")} aria-hidden />{autoBuyOn ? "Activé" : "Fermé"}</span> : null}
                      {cloudHome ? <span className="inline-flex items-center gap-1.5 text-[11px] font-normal text-text-muted"><span className="size-1.5 rounded-full bg-warning" aria-hidden />En pause</span> : null}
                    </NavLink>
                    {inside ? (
                      <ul className="mt-0.5 mb-1 ml-[18px] flex flex-col gap-0.5 border-l border-border pl-2" aria-label={`Pages de ${it.label}`}>
                        {it.children!.filter((c) => c.to !== it.to).map((c) => (
                          <li key={c.to}><NavLink to={c.to} end={c.end} className={linkClass} title={c.hint} {...prefetchProps(c.to)}>{c.icon}<span className="flex-1 truncate">{c.label}</span></NavLink></li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {/* Selio Admin vit sur son propre site (build « admin ») : aucun lien vers l'administration ici. */}
      </nav>
      <div className="shrink-0 border-t border-border p-3">
        {/* Ordinateur : l'assistant en bas du menu latéral (au téléphone, il est dans la barre du haut). */}
        {admin || reduced ? null : (
          <div className="mb-2 hidden flex-col gap-1.5 md:flex">
            {/* Palette de commandes : la touche affichée est celle de cet ordinateur (⌘ sur Mac, Ctrl sur Windows). */}
            <button type="button" onClick={openCommandPalette} data-testid="open-command-palette" className="press flex h-9 w-full items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm text-text-muted hover:border-accent/40 hover:text-text">
              <Search className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1 truncate text-left">Rechercher, agir…</span><kbd className="shrink-0 rounded-sm border border-border bg-surface-muted px-1 font-mono text-[11px]">{shortcutLabel(["mod", "K"])}</kbd>
            </button>
            <AssistantLauncher variant="sidebar" />
          </div>
        )}
        {reduced ? null : <AiStatusRow />}
        <Menu
          align="start"
          side="top"
          className="block w-full"
          trigger={({ toggle, open: o, id }) => (
            <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={o} aria-controls={id} className="flex w-full items-center gap-2.5 rounded-md px-2 py-2 text-left hover:bg-surface-muted">
              <Avatar name={s.user.displayName} size={30} colored />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-text">{s.user.displayName}</span>
                <span className="block truncate text-xs text-text-muted">{s.org.name} · {ROLE_LABELS[s.role]}</span>
              </span>
              <ChevronDown className="size-4 text-text-muted" aria-hidden />
            </button>
          )}
          items={[
            { label: resolved === "dark" ? "Mode clair" : "Mode sombre", icon: resolved === "dark" ? <Sun /> : <Moon />, onSelect: () => setPreference(resolved === "dark" ? "light" : "dark") },
            { label: "Paramètres", icon: <Settings />, onSelect: () => navigate("/app/settings") },
            ...otherOrgs.map((m) => ({ label: `Passer à « ${m.orgName} »`, icon: <ArrowLeftRight />, onSelect: async () => { await client.switchOrg(m.orgId); announceSession("switch-org"); await queryClient.invalidateQueries(); navigate(HUB_PATH); } })),
            // Les alertes Radar de cet appareil sont retirées avant la déconnexion (best effort, jamais bloquant).
            { label: "Se déconnecter", icon: <LogOut />, onSelect: async () => { await unsubscribeOnLogout(client); await client.logout(); announceSession("logout"); navigate("/connexion"); } },
          ]}
        />
      </div>
    </div>
  );

  return (
    <div className="app-shell flex bg-bg" data-space={area} data-standalone={standalone ?? undefined}>
      <a href="#contenu-app" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3 focus:py-2">Aller au contenu</a>
      {/* Barre latérale : collée en haut et haute d'un écran, elle suit le défilement ; le bloc compte reste toujours visible. */}
      <aside className="sticky top-0 hidden h-dvh w-sidebar shrink-0 self-start border-r border-border bg-surface-sidebar md:block">{sidebar}</aside>
      {open ? (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <div className="animate-fade absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          {/* Tout lien touché ferme le tiroir, y compris celui de la page courante (l'adresse ne change pas). */}
          <aside className="animate-drawer absolute inset-y-0 left-0 w-[290px] max-w-[88vw] bg-surface-sidebar shadow-lg" onClick={(e) => { if ((e.target as Element).closest("a[href]")) setOpen(false); }}>{sidebar}</aside>
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        {mode === "demo" ? (
          <Banner>
            <span><span className="font-medium text-text">Démonstration</span> — données fictives.<span className="hidden sm:inline"> Aucun envoi, achat ni paiement réel.</span></span>
            <Link to="/app/settings/data" className="font-medium text-accent underline-offset-2 hover:underline">Réinitialiser</Link>
          </Banner>
        ) : null}
        {mode === "demo" ? <RolePreviewBanner s={s} /> : null}
        <BillingBanner s={subscription.data ?? null} pathname={location.pathname} simulated={paymentSimulated} beta={s.beta} />
        {/* Bêta : rappel J-7 puis J-1 tant qu'aucun moyen de paiement n'est enregistré. */}
        <BetaReminderBanner beta={s.beta} pathname={location.pathname} paymentOpen={!cardNotYetOpen} />
        {/* Offre commerciale en cours (gérée dans Selio Admin) : refermable, rien sans offre. */}
        {reduced ? null : <OfferBanner scope="app" />}
        {cloudPaused ? (
          <Banner tone="neutral">
            <span data-testid="cloud-paused-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
              <Pause className="size-3.5 shrink-0 text-warning" aria-hidden />
              <span><span className="font-medium text-text">Selio Cloud en pause</span> — arrêt global des automatisations : aucune action n'est lancée.</span>
              {location.pathname === "/cloud" ? null : <Link to="/cloud" className="font-medium text-accent underline-offset-2 hover:underline">Reprendre</Link>}
            </span>
          </Banner>
        ) : null}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-surface/90 px-4 backdrop-blur md:hidden">
          <IconButton label="Ouvrir le menu" onClick={() => setOpen(true)}><MenuIcon /></IconButton>
          {reduced
            ? <Link to={PHOTOS_HOME} className="flex h-11 min-w-0 flex-1 items-center gap-2" aria-label="Selio, articles à photographier"><Logo height={20} /></Link>
            : standaloneSpace
              ? <Link to={standaloneSpace.home} className="flex h-11 min-w-0 flex-1 items-center gap-2" aria-label={`${standaloneSpace.name}, accueil de la filiale`}><Logo height={20} /><SpacePill area={area} /></Link>
              : <Link to={HUB_PATH} className="flex h-11 min-w-0 flex-1 items-center gap-2"><Logo height={20} /><SpacePill area={area} /><span className="sr-only">, vos espaces</span></Link>}
          <BetaBadge beta={s.beta} className="max-[380px]:hidden [&>span]:hidden" />
          {admin ? <Tag>Admin</Tag> : null}
          {!standalone || standalone === "selio" || standalone === "studio" ? <Link to="/studio" aria-label="Générer une annonce" className="press bg-brand inline-flex size-11 items-center justify-center rounded-lg text-white"><Sparkles className="size-4 text-gold-300" aria-hidden /></Link> : null}
          {admin ? null : <AssistantLauncher />}
          <IconButton label={resolved === "dark" ? "Mode clair" : "Mode sombre"} size="sm" onClick={() => setPreference(resolved === "dark" ? "light" : "dark")}>{resolved === "dark" ? <Sun /> : <Moon />}</IconButton>
        </header>
        <NavigationProgress />
        {/* Extension Selio : association automatique dès que la personne est connectée (aucun jeton à copier). */}
        {admin ? null : <ExtensionAutoPair />}
        <main ref={mainRef} id="contenu-app" className="mx-auto w-full max-w-content flex-1 px-4 py-6 md:px-8 md:py-10 xl:px-12">
          {/* Bêta : écran de bienvenue tant qu'il n'est pas vu ; mois terminé sans paiement → écran de blocage. */}
          <PageInfoProvider off={admin}>
            <BetaGate>{reduced ? <ReducedViewGate /> : <Outlet />}</BetaGate>
          </PageInfoProvider>
        </main>
        {admin ? null : <StarTour />}
        {admin || reduced ? null : <><CommandPalette /><GlobalPhotoDrop /></>}
      </div>
    </div>
  );
}

/**
 * Transition de page discrète (fondu et léger glissement, 200 ms, transform et opacity seulement) sans
 * remonter la page : rien ne se recharge. Pas d'animation entre une liste et son panneau (messagerie) ni
 * entre les onglets des paramètres ; aucune avec « réduire les animations ».
 */
export function usePageTransition(pathname: string) {
  const ref = useRef<HTMLElement>(null);
  const section = pageSection(pathname);
  const previous = useRef(section);
  useEffect(() => {
    if (section === previous.current) return;
    previous.current = section;
    const el = ref.current;
    if (!el || typeof el.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    el.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "cubic-bezier(0.2, 0, 0, 1)" });
  }, [section]);
  return ref;
}

/** Section d'une adresse, pour la transition de page : la messagerie et les paramètres gardent leur cadre. */
export function pageSection(pathname: string): string {
  for (const prefix of ["/app/messages", "/app/settings"]) if (pathname === prefix || pathname.startsWith(`${prefix}/`)) return prefix;
  return pathname;
}

/**
 * Barre de progression fine en haut de l'écran pendant le chargement d'une page (code de la page à télécharger) ;
 * n'apparaît qu'après 150 ms, pour ne pas clignoter sur une navigation immédiate.
 */
export function NavigationProgress() {
  const navigation = useNavigation();
  if (navigation.state === "idle") return null;
  return (
    <div role="progressbar" aria-label="Chargement de la page" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden" style={{ animation: "selio-fade 200ms 150ms both" }}>
      <div className="h-full w-1/2 rounded-full bg-accent-vivid" style={{ animation: "selio-progress 1.1s ease-in-out infinite" }} />
    </div>
  );
}

/**
 * Vue réduite (contributeur photos) : les accueils mènent aux articles à photographier ; les autres pages
 * ne s'ouvrent pas (le serveur refuserait leurs données de toute façon).
 */
function ReducedViewGate() {
  const { pathname } = useLocation();
  const target = reducedViewTarget(pathname);
  if (target === pathname) return <Outlet />;
  if (target) return <Navigate to={target} replace />;
  return (
    <div data-testid="reduced-view-blocked" className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
      <Lock className="size-6 text-text-muted" aria-hidden />
      <h1 className="text-xl font-semibold text-text">Page réservée à d'autres rôles</h1>
      <p className="text-sm text-text-muted">Votre rôle (contributeur photos) permet d'ajouter des photos aux articles et de lancer le générateur d'annonces.</p>
      <div className="flex flex-wrap justify-center gap-2">
        <Link to={PHOTOS_HOME}><Button>Articles à photographier</Button></Link>
        <Link to="/studio"><Button variant="secondary">Générateur d'annonces</Button></Link>
      </div>
    </div>
  );
}

/** Démonstration : rappel de l'essai de rôle en cours, avec le retour à son propre rôle. */
function RolePreviewBanner({ s }: { s: Session }) {
  const client = useClient();
  const own = s.memberships.find((m) => m.orgId === s.org.id)?.role ?? s.role;
  const [busy, setBusy] = useState(false);
  if (own === s.role || !client.previewRole) return null;
  return (
    <Banner tone="neutral">
      <span data-testid="role-preview-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
        <Eye className="size-3.5 shrink-0 text-text-muted" aria-hidden />
        <span>Vous voyez Selio comme <span className="font-medium text-text">« {ROLE_LABELS[s.role]} »</span> (essai de rôle de la démonstration).</span>
        <button type="button" disabled={busy} className="font-medium text-accent underline-offset-2 hover:underline disabled:opacity-60" onClick={async () => { setBusy(true); try { await client.previewRole!(null); } finally { setBusy(false); } }}>Revenir à mon rôle</button>
      </span>
    </Banner>
  );
}

/**
 * Bandeau d'abonnement : pendant l'essai sans carte, « Enregistrez votre carte pour garder l'accès
 * après l'essai » avec les jours restants (la carte est demandée à la première ouverture de
 * l'application, pas à l'inscription) ; après un débit échoué, la prochaine tentative.
 */
export function BillingBanner({ s, pathname, simulated = false, beta = null }: { s: Subscription | null; pathname: string; simulated?: boolean; beta?: BetaStatus | null }) {
  if (!s) return null;
  // Bêta : le bandeau de la bêta (J-7, J-1) et l'écran de blocage remplacent ceux de l'essai.
  if (beta && (beta.blocked || (beta.state === "running" && s.status === "trialing"))) return null;
  const onBilling = pathname.startsWith("/app/settings/billing");
  // Essai terminé alors que le paiement n'était pas activé : accès de base, en attente du paiement.
  if (s.status === "canceled" && s.awaitingPaymentSince) {
    return (
      <Banner tone="neutral">
        <span data-testid="awaiting-payment-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <CreditCard className="size-3.5 shrink-0 text-text-muted" aria-hidden />
          <span><span className="font-medium text-text">Essai terminé, en attente du paiement</span> — accès de base en attendant, rien n'a été débité. L'équipe Selio vous recontacte.</span>
          {onBilling ? null : <Link to="/app/settings/billing" className="font-medium text-accent underline-offset-2 hover:underline">Mon abonnement</Link>}
        </span>
      </Banner>
    );
  }
  // Paiement pas encore activé (Stripe non configuré) : aucune carte demandée pendant l'essai.
  if (simulated && s.status === "trialing") {
    const left = s.currentPeriodEnd ? daysLeft(s.currentPeriodEnd) : null;
    if (s.pendingPlan || onBilling) return null;
    return (
      <Banner tone="neutral">
        <span data-testid="trial-simulated-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <CreditCard className="size-3.5 shrink-0 text-text-muted" aria-hidden />
          <span><span className="font-medium text-text">Choisissez votre offre</span>{left !== null ? <> — <span className="num">{left}</span> jour{left > 1 ? "s" : ""} d'essai restant{left > 1 ? "s" : ""}</> : null}. Paiement pas encore activé : aucune carte demandée, rien ne sera débité.</span>
          <Link to="/app/settings/billing" className="font-medium text-accent underline-offset-2 hover:underline">Choisir mon offre</Link>
        </span>
      </Banner>
    );
  }
  if (s.status === "trialing" && !s.cardOnFile) {
    const left = s.currentPeriodEnd ? daysLeft(s.currentPeriodEnd) : null;
    return (
      <Banner tone="neutral">
        <span data-testid="trial-card-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <CreditCard className="size-3.5 shrink-0 text-text-muted" aria-hidden />
          <span><span className="font-medium text-text">Enregistrez votre carte pour garder l'accès après l'essai</span>{left !== null ? <> — <span className="num">{left}</span> jour{left > 1 ? "s" : ""} restant{left > 1 ? "s" : ""}, rien n'est débité avant la fin.</> : "."}</span>
          {onBilling ? null : <Link to="/app/settings/billing" className="font-medium text-accent underline-offset-2 hover:underline">Enregistrer ma carte</Link>}
        </span>
      </Banner>
    );
  }
  if (s.status === "past_due") {
    return (
      <Banner tone="danger">
        <span data-testid="past-due-banner" className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
          <span>Le dernier paiement a échoué{s.nextChargeAt ? <> — prochaine tentative le <span className="num">{formatDate(s.nextChargeAt)}</span></> : null}.</span>
          {onBilling ? null : <Link to="/app/settings/billing" className="font-medium underline-offset-2 hover:underline">Vérifier ma carte</Link>}
        </span>
      </Banner>
    );
  }
  return null;
}

/** Statut IA discret au-dessus du menu utilisateur de la sidebar. */
function AiStatusRow() {
  const client = useClient();
  const q = useQuery({ queryKey: ["ai-status"], queryFn: () => client.getAiStatus(), refetchInterval: 60_000 });
  if (!q.data) return null;
  const tone = q.data.status === "healthy" ? "bg-success" : q.data.status === "mock" ? "bg-accent-vivid" : q.data.status === "degraded" ? "bg-warning" : "bg-danger";
  return (
    <Link to="/app/settings/ai" className="mb-1 flex items-center gap-2 rounded-md px-2 py-1.5 text-xs text-text-muted hover:bg-surface-muted hover:text-text" title={q.data.message}>
      <Bot className="size-3.5" aria-hidden />
      <span className={cn("size-1.5 rounded-full", tone)} aria-hidden />
      IA : {q.data.status === "mock" ? "simulée" : q.data.status === "healthy" ? "opérationnelle" : q.data.status === "degraded" ? "dégradée" : q.data.status === "circuit_open" ? "coupée" : q.data.status === "unconfigured" ? "non configurée" : "indisponible"}
    </Link>
  );
}

export function PageActionsHint({ children }: { children: ReactNode }) {
  return <p className="text-xs text-text-muted">{children}</p>;
}

export function PrimaryLinkButton({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to}><Button>{children}</Button></Link>;
}

/** Bouton « info » du titre de chaque page (feuille de route bêta, P3) : explication tirée de l'adresse (`pageInfoFor`). */
function PageInfoProvider({ off, children }: { off: boolean; children: ReactNode }) {
  const { pathname } = useLocation();
  const info = off ? null : pageInfoFor(pathname);
  const value = info ? { text: info.text, link: info.helpId ? <Link to={`/app/help#${info.helpId}`} className="text-accent hover:underline">En savoir plus dans l'aide</Link> : undefined } : null;
  return <PageHeaderInfoContext.Provider value={value}>{children}</PageHeaderInfoContext.Provider>;
}
