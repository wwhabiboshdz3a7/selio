import type { ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Check, Mail } from "lucide-react";
import { CLOUD_ACCOUNT_STATUS_LABELS, CLOUD_ACTION_STATUS_LABELS, CLOUD_PAUSE_REASON_LABELS, CLOUD_RUN_CODE_LABELS, CLOUD_SKIP_REASON_LABELS, isVintedPauseReason, type CloudAccount, type CloudAction, type CloudActionStatus, type CloudAvailability, type CloudSkipReason, type MarketplaceConnection } from "@selio/contracts";
import { can } from "@selio/domain";
import { Alert, Button, Card, StatusBadge, buttonClass, cn, formatDate, formatDateTime, type StatusTone } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../../lib/data/provider";
import { cloudOfferKind } from "../../../lib/cloud/availability";
import type { CloudAccountView } from "../../../lib/data/types";
import { useAppMutation } from "../../components/hooks";

/** Clés de cache de l'espace Cloud (invalidées après chaque action). */
export const CLOUD_KEYS = ["cloud-availability", "cloud-consent", "cloud-accounts", "cloud-journal", "usage"];

export function useCloudAvailability() {
  const client = useClient();
  return useQuery({ queryKey: ["cloud-availability"], queryFn: () => client.cloudAvailability() });
}
export function useCloudConsent() {
  const client = useClient();
  return useQuery({ queryKey: ["cloud-consent"], queryFn: () => client.cloudConsent() });
}
export function useCloudAccounts() {
  const client = useClient();
  return useQuery({ queryKey: ["cloud-accounts"], queryFn: () => client.cloudAccounts() });
}

/** Droit de gérer le Cloud (accepter l'accord, relier, mettre en pause…) : administrateur ou propriétaire. */
export function useCanManageCloud(): boolean {
  const session = useRequiredSession();
  return can(session.role, "cloud.manage");
}

/** État d'une connexion Vinted vis-à-vis du Cloud, du point de vue du client. */
export type CloudLinkState = "unlinked" | "needs_login" | "active" | "paused" | "stopped";

export const CLOUD_LINK_LABELS: Record<CloudLinkState, string> = {
  unlinked: "Non relié",
  needs_login: "À connecter",
  active: CLOUD_ACCOUNT_STATUS_LABELS.active,
  paused: CLOUD_ACCOUNT_STATUS_LABELS.paused,
  stopped: CLOUD_ACCOUNT_STATUS_LABELS.stopped,
};

const LINK_TONE: Record<CloudLinkState, StatusTone> = { unlinked: "muted", needs_login: "warning", active: "success", paused: "warning", stopped: "muted" };

export function linkStateOf(account: Pick<CloudAccount, "status"> | null | undefined): CloudLinkState {
  return account ? account.status : "unlinked";
}

/**
 * Libellé d'état d'un compte, en clair : « Actif », « En pause », « À connecter » (jamais connecté) ou
 * « Connexion à refaire » (le compte a déjà agi, la session a été effacée ou refusée par Vinted).
 */
export function statusLabelOf(account: Pick<CloudAccount, "status" | "lastActionAt" | "warningsCount"> | null | undefined): string {
  const state = linkStateOf(account);
  if (state === "needs_login" && account && (account.lastActionAt || account.warningsCount > 0)) return "Connexion à refaire";
  return CLOUD_LINK_LABELS[state];
}

export function CloudStatusBadge({ account }: { account: Pick<CloudAccount, "status" | "pausedReason" | "lastActionAt" | "warningsCount"> | null | undefined }) {
  const state = linkStateOf(account);
  const tone: StatusTone = state === "paused" && isVintedPauseReason(account?.pausedReason) ? "danger" : LINK_TONE[state];
  return <StatusBadge tone={tone}>{statusLabelOf(account)}</StatusBadge>;
}

/** Ligne « rythme ajusté » d'un compte (D66), ou rien quand le compte va au rythme normal. */
export function PacingLine({ account, className }: { account: Pick<CloudAccountView, "pacing">; className?: string }) {
  const p = account.pacing;
  if (!p?.adjusted || !p.until) return null;
  return <p className={cn("text-xs text-text-muted", className)} data-testid="cloud-pacing">Rythme ajusté automatiquement après un avertissement de Vinted (jusqu'au {formatDate(p.until, "long")}).</p>;
}

/**
 * « Comment ça marche », en trois étapes, avec l'étape où en est l'organisation : 1. accepter l'accord ;
 * 2. connecter un compte Vinted ; 3. Selio répond et négocie tout seul.
 */
export function CloudHowItWorks({ consentOk, connected, running, className = "mb-6" }: { consentOk: boolean; connected: boolean; running: boolean; className?: string }) {
  const steps = [
    { title: "Accepter l'accord", text: "Vous lisez les risques et vous acceptez, une seule fois.", done: consentOk, to: "/cloud/accord", action: "Lire l'accord" },
    { title: "Connecter le compte Vinted", text: "Vous vous connectez vous-même à Vinted. Selio ne voit jamais votre mot de passe.", done: connected, to: "/cloud/comptes", action: "Connecter un compte" },
    { title: "Selio répond et négocie tout seul", text: "Votre ordinateur peut rester éteint. Selio lit les messages, répond et négocie, de 8 h à 23 h.", done: running, to: "/cloud/journal", action: "Voir le journal" },
  ];
  const current = steps.findIndex((s) => !s.done);
  return (
    <Card className={className}>
      <h2 className="text-md font-semibold text-text">Comment ça marche</h2>
      <ol className="mt-3 grid gap-3 md:grid-cols-3" aria-label="Comment ça marche">
        {steps.map((s, i) => (
          <li key={s.title} className={cn("flex gap-3 rounded-lg border p-3", i === current ? "border-accent" : "border-border")} aria-current={i === current ? "step" : undefined}>
            <span className={cn("num flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold", s.done ? "border border-success bg-success text-white" : i === current ? "border border-transparent bg-accent text-accent-on" : "border border-border-strong bg-surface text-text")} aria-hidden>
              {s.done ? <Check className="size-4" /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-text">{i + 1}. {s.title}{s.done ? <span className="sr-only"> (fait)</span> : null}</span>
              <span className="block text-sm text-text-muted">{s.text}</span>
              {i === current ? <Link to={s.to} className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">{s.action} <ArrowRight className="size-3.5" aria-hidden /></Link> : null}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/** Raison lisible d'une pause, avec sa date. */
export function pauseReasonText(account: Pick<CloudAccount, "pausedReason" | "pausedAt">): string | null {
  if (!account.pausedReason) return null;
  const label = CLOUD_PAUSE_REASON_LABELS[account.pausedReason];
  return account.pausedAt ? `${label} — le ${formatDateTime(account.pausedAt)}` : label;
}

export const handleOf = (c: Pick<MarketplaceConnection, "config">): string | null => (typeof c.config.displayHandle === "string" && c.config.displayHandle ? c.config.displayHandle : null);

/** Nom affiché d'un compte Cloud : libellé interne et pseudo Vinted. */
export function accountName(a: Pick<CloudAccountView, "connectionLabel" | "displayHandle">): string {
  return a.displayHandle ? `${a.connectionLabel} (@${a.displayHandle})` : a.connectionLabel;
}

/**
 * Disponibilité selon l'offre : Agence → compris (rien à afficher ici) ; Pro → « en option, prix à
 * décider » avec un bouton de contact, rien d'activable ; accès de base et Starter → « disponible à
 * partir de Pro ». En démonstration, un opérateur peut passer l'organisation en Agence pour essayer.
 */
export function CloudOfferNotice({ availability, className = "mb-6" }: { availability: CloudAvailability; className?: string }) {
  const kind = cloudOfferKind(availability);
  if (kind === "included") return null;
  const contact = (
    <Link to="/contact?sujet=selio-cloud" className={buttonClass({ variant: "secondary", size: "sm" })}>
      <Mail aria-hidden /> Nous contacter
    </Link>
  );
  if (kind === "option_open") {
    return (
      <Alert tone="info" className={className} title="Selio Cloud en option avec Pro — prix à décider">
        {availability.reason} Le prix sera annoncé avant toute facturation.
      </Alert>
    );
  }
  if (kind === "option_pending") {
    return (
      <Alert tone="info" className={className} title="En option avec Pro, prix à décider" action={contact}>
        {availability.reason} Rien n'est activable ni facturé pour l'instant : écrivez-nous si l'option vous intéresse.
        <DemoAgencyTrial />
      </Alert>
    );
  }
  return (
    <Alert tone="info" className={className} title="Disponible à partir de Pro" action={<Link to="/app/settings/billing" className={buttonClass({ variant: "secondary", size: "sm" })}>Voir les offres</Link>}>
      {availability.reason}
      <DemoAgencyTrial />
    </Alert>
  );
}

/** Démonstration seulement : l'opérateur bascule l'organisation fictive en Agence (paiement non concerné). */
function DemoAgencyTrial() {
  const { mode, client } = useData();
  const session = useRequiredSession();
  const toAgence = useAppMutation(() => client.adminSetPlan(session.org.id, "agence"), { invalidate: [...CLOUD_KEYS, "subscription", "admin-overview"], success: "Démonstration : organisation passée en offre Agence" });
  if (mode !== "demo" || !session.user.isOperator) return null;
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" onClick={() => toAgence.mutate(undefined)} loading={toAgence.isPending}>Essayer l'offre Agence (démo)</Button>
    </span>
  );
}

/** Rappel de l'accord : sans accord enregistré pour la version courante, aucune action Cloud. */
export function ConsentRequired({ hadPrevious, className = "mb-6" }: { hadPrevious: boolean; className?: string }) {
  return (
    <Alert
      tone="warning"
      className={className}
      title={hadPrevious ? "Le texte de l'accord a changé" : "Accord à donner avant toute action"}
      action={<Link to="/cloud/accord" className={buttonClass({ variant: "secondary", size: "sm" })}>Lire l'accord <ArrowRight aria-hidden /></Link>}
    >
      {hadPrevious
        ? "Relisez la nouvelle version et acceptez-la : en attendant, Selio Cloud ne fait aucune action."
        : "Lisez les risques et acceptez les conditions : tant que l'accord n'est pas enregistré, Selio Cloud ne fait aucune action."}
    </Alert>
  );
}

/** Mode connecté : le Cloud n'est pas activé sur ce serveur (CLOUD_ENABLED) — rien ne s'exécute. */
export function ServerOffNotice({ className = "mb-4" }: { className?: string }) {
  return (
    <Alert tone="info" className={className} title="Selio Cloud est en cours d'activation">
      Bientôt, Selio répondra et relancera pour vous même quand votre ordinateur est éteint. Vous pouvez déjà lire et accepter l'accord. Rien ne part tant que le Cloud n'est pas ouvert.
    </Alert>
  );
}

/** Note de bas de page commune : indépendance vis-à-vis de Vinted, sans promesse de « zéro risque ». */
export function CloudFootnote({ children }: { children?: ReactNode }) {
  return (
    <p className="mt-8 border-t border-border pt-4 text-xs text-text-muted">
      {children}
      {children ? " " : null}
      Selio est un outil indépendant de Vinted : ni affilié, ni approuvé, ni sponsorisé par Vinted. Aucun mot de passe Vinted n'est enregistré ; aucun CAPTCHA n'est contourné.
    </p>
  );
}

const ACTION_TONE: Record<CloudActionStatus, StatusTone> = { queued: "neutral", running: "accent", done: "success", failed: "danger", skipped: "muted", paused: "warning" };

export function CloudActionStatusBadge({ status }: { status: CloudActionStatus }) {
  return <StatusBadge tone={ACTION_TONE[status]}>{CLOUD_ACTION_STATUS_LABELS[status]}</StatusBadge>;
}

/** Résultat lisible d'une action du journal : code de l'exécution, ou raison d'une tâche écartée. */
export function actionResult(a: Pick<CloudAction, "detail">): string {
  const d = a.detail;
  if (d.code && d.code !== "ok") return d.message ? `${CLOUD_RUN_CODE_LABELS[d.code]} — ${d.message}` : CLOUD_RUN_CODE_LABELS[d.code];
  if (d.code === "ok") return CLOUD_RUN_CODE_LABELS.ok;
  if (d.reason) return CLOUD_SKIP_REASON_LABELS[d.reason as CloudSkipReason] ?? d.reason;
  return d.message ?? "—";
}

/** Durée d'une action en secondes, à la française (« 42,3 s »). */
export function actionDuration(a: Pick<CloudAction, "detail">): string {
  return typeof a.detail.durationMs === "number" ? `${(a.detail.durationMs / 1000).toFixed(1).replace(".", ",")} s` : "—";
}

/** « En clair » : l'explication pour quelqu'un qui ne connaît rien, en tête de chaque page de Selio Cloud (retour d'Ibrahim §7). */
export function InPlainWords({ points, testId }: { points: string[]; testId?: string }) {
  return (
    <div className="card mb-5 p-4" data-testid={testId ?? "cloud-plain-words"}>
      <p className="text-sm font-semibold text-text">En clair</p>
      <ul className="mt-1.5 flex list-disc flex-col gap-1 pl-5 text-sm text-text-muted">{points.map((p) => <li key={p}>{p}</li>)}</ul>
    </div>
  );
}

export const CLOUD_PLAIN_WORDS: Record<"dashboard" | "consent" | "accounts" | "journal" | "settings", string[]> = {
  dashboard: [
    "Selio Cloud, c'est Selio qui travaille sur nos serveurs à votre place : il répond, négocie et relance même quand votre ordinateur est éteint.",
    "Pour qu'il marche : 1) lisez et acceptez l'accord, 2) reliez votre compte Vinted dans « Comptes Cloud » en vous connectant vous-même, 3) c'est tout.",
    "Vous gardez la main : un bouton met tout en pause, et chaque action est écrite dans le journal.",
  ],
  consent: [
    "Avant que Selio agisse seul sur votre compte Vinted, vous devez lire et accepter cet accord : c'est obligatoire.",
    "Il explique ce que Selio fait (répondre, négocier dans vos limites, relancer) et ce qu'il ne fait jamais (payer, changer votre mot de passe, contourner une protection de Vinted).",
    "Le risque : Vinted n'autorise pas officiellement les outils automatiques. Selio agit à un rythme humain pour limiter ce risque, mais il n'est jamais nul. Vous pouvez retirer votre accord à tout moment.",
  ],
  accounts: [
    "Ici, vous reliez chaque compte Vinted à Selio Cloud. Vous vous connectez vous-même dans une fenêtre sécurisée : Selio ne voit jamais votre mot de passe.",
    "« Actif » : Selio peut travailler sur ce compte. « En pause » : il ne fait rien jusqu'à ce que vous repreniez.",
    "Si Vinted vous déconnecte, le compte passe « à reconnecter » : refaites simplement la connexion.",
  ],
  journal: [
    "Le journal des actions liste tout ce que Selio Cloud a fait sur vos comptes, avec l'heure.",
    "Il note aussi ce que Selio a choisi de NE PAS faire, avec la raison (hors des heures actives, limite atteinte, compte en pause…). C'est normal et voulu.",
    "Le texte de vos messages n'y est jamais copié : seulement l'action et son résultat.",
  ],
  settings: [
    "Ces réglages disent quand Selio agit (ses heures actives), à quel rythme (comme un humain, jamais en rafale) et jusqu'où (limites par jour).",
    "Ils sont fixés par Selio pour protéger vos comptes : vous n'avez rien à régler.",
  ],
};
