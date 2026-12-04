import { AccountScopeCard } from "../../components/account-select";
import { Link, Navigate, useParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Plus } from "lucide-react";
import { RULE_KIND_LABELS, type BotId, type BotSummary, type BotView } from "@selio/contracts";
import { RULE_RUN_LOCATION, can } from "@selio/domain";
import { Card, PageHeader, Toggle, buttonClass, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";
import type { ReactNode } from "react";
import type { NegotiationAutomation } from "@selio/contracts";
import { FollowUpStep } from "./NegotiationAdvanced";
import { Journey, SaveBar, useAutomationSection } from "./shared";
import { AUTOMATION_PATHS, BotRecent, BotStateBadge, CloudLine, LEGACY_BOT_SLUGS, STOP_KEYS, StopAllButton, StoppedAlert, useAutomationSummary } from "./status";

/**
 * Selio Manager › Automatisation : page d'état d'une automatisation de compte qui n'a pas de page de
 * réglages à elle (relances, republication). État, où elle tourne, limite du forfait, ses règles (allumer
 * ou arrêter ; horaires et limites dans le journal des tâches), liens vers les réglages et dernières actions.
 */
function AutomationDetail({ id, top }: { id: BotId; top?: ReactNode }) {
  const q = useAutomationSummary();
  const bot = q.data?.bots.find((b) => b.id === id);
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/app/automatisation" className="inline-flex items-center gap-1 hover:text-text"><ArrowLeft className="size-3.5" aria-hidden />Automatisation</Link>}
        title={bot?.name ?? "Automatisation"}
        description={bot?.description}
        actions={q.data ? <StopAllButton summary={q.data} /> : null}
      />
      {top}
      <QueryBoundary query={q} skeleton="spinner">{(s) => (bot ? <DetailBody summary={s} bot={bot} /> : null)}</QueryBoundary>
    </>
  );
}

/**
 * Relances : le réglage d'abord (interrupteur, message, aperçu), puis l'état, les comptes concernés et les dernières
 * actions. Le réglage est le même que l'étape « Relance après 24 h » de la négociation avancée.
 */
export function FollowUpPage() {
  return <AutomationDetail id="follow_up" top={<FollowUpSettings />} />;
}

function FollowUpSettings() {
  const { draft: n, setDraft, dirty, editable, save, reset } = useAutomationSection("negotiation");
  const msg = (k: keyof NegotiationAutomation["messages"], v: string) => setDraft((d) => ({ ...d, messages: { ...d.messages, [k]: v } }));
  return (
    <div className="mb-8" data-testid="follow-up-settings">
      <div className="card mb-6 p-5" data-testid="follow-up-intro">
        <p className="text-base font-semibold text-text">Une relance, c'est quoi ?</p>
        <p className="mt-1 text-sm text-text-muted">Un acheteur vous a écrit, vous avez répondu… puis plus rien. Souvent, il a juste oublié. Selio lui envoie <strong className="text-text">un seul petit message gentil</strong> après 24 h, sans pression et sans nouveau prix, pour relancer la discussion. Beaucoup de ventes se font comme ça.</p>
        <ol className="mt-3 grid gap-2 text-sm text-text-muted sm:grid-cols-3">
          <li><span className="font-semibold text-text">1. Écrivez le message</span> juste en dessous (ou gardez celui proposé).</li>
          <li><span className="font-semibold text-text">2. Activez la règle</span> « Relance après 24 h sans réponse » dans « Vos règles ».</li>
          <li><span className="font-semibold text-text">3. C'est tout :</span> Selio relance chaque acheteur une seule fois, jamais deux.</li>
        </ol>
      </div>
      <Journey label="Réglage de la relance">
        <FollowUpStep n={n} msg={msg} editable={editable} step={1} />
      </Journey>
      {dirty ? <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} /> : null}
    </div>
  );
}

export function RepublishPage() {
  return <AutomationDetail id="republish" />;
}

/** Anciennes adresses /bot/negociation, /bot/relance… : redirigées vers la page de l'automatisation dans Selio Manager. */
export function LegacyBotRedirect() {
  const { slug } = useParams();
  const id = slug ? LEGACY_BOT_SLUGS[slug] : undefined;
  return <Navigate to={id ? AUTOMATION_PATHS[id] : "/bot"} replace />;
}

function DetailBody({ summary, bot }: { summary: BotSummary; bot: BotView }) {
  return (
    <>
      <StoppedAlert summary={summary}>cette automatisation n'agit pas jusqu'à la reprise, quels que soient ses réglages.</StoppedAlert>
      {bot.id === "follow_up" ? <AccountScopeCard section="followUps" /> : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-md font-semibold">En ce moment</h2>
              <BotStateBadge state={bot.state} />
            </div>
            <p className="text-sm text-text">{bot.stateDetail}</p>
            <p className="mt-3 text-sm text-text-muted"><span className="font-medium text-text">Comment ça part :</span> {bot.placeDetail}</p>
            <p className="mt-2 text-sm text-text-muted"><span className="font-medium text-text">Rythme :</span> {bot.planLimit}</p>
          </Card>
          {bot.ruleKinds.length > 0 ? <AutomationRules bot={bot} /> : null}
          <Card>
            <h2 className="text-md font-semibold">Où régler</h2>
            <p className="mt-1 text-sm text-text-muted">{bot.state === "soon" ? "Vous pouvez déjà préparer le message et la remise : ils serviront dès que l'automatisation sera construite." : "Les réglages restent ceux des pages d'automatisation : rien n'est à ressaisir ici."}</p>
            <ul className="mt-3 flex flex-wrap gap-2">
              {bot.settings.map((l, i) => <li key={l.to}><Link to={l.to} className={buttonClass({ variant: i === 0 ? "secondary" : "ghost", size: "sm" })}>{l.label}</Link></li>)}
            </ul>
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {bot.state !== "soon" ? (
            <Card>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-md font-semibold">Dernières actions</h2>
                <Link to="/app/automations?tab=jobs" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">Tout l'historique <ArrowRight className="size-4" aria-hidden /></Link>
              </div>
              <BotRecent actions={bot.recent} empty={bot.state === "on" ? "Rien pour l'instant : l'automatisation agit dès qu'une conversation ou un article remplit ses conditions." : "Aucune action : l'automatisation est désactivée."} />
            </Card>
          ) : null}
          <Card><CloudLine cloud={summary.cloud} stacked /></Card>
        </div>
      </div>
    </>
  );
}

/** Règles regroupées par l'automatisation : on les allume ou on les arrête ici ; horaires et limites se règlent dans le journal des tâches. */
function AutomationRules({ bot }: { bot: BotView }) {
  const client = useClient();
  const session = useRequiredSession();
  const canWrite = can(session.role, "automations.write");
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => client.listRules() });
  const toggle = useAppMutation(({ id, enabled }: { id: string; enabled: boolean }) => client.updateRule(id, { enabled }), { invalidate: STOP_KEYS, success: (r) => (r.enabled ? `« ${r.name} » activée` : `« ${r.name} » désactivée`) });
  return (
    <Card>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-md font-semibold">Vos règles</h2>
        <Link to="/app/automations" className="inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">{canWrite ? <><Plus className="size-4" aria-hidden />Créer ou régler</> : "Voir les règles"}</Link>
      </div>
      <p className="mb-3 text-sm text-text-muted">Une règle, c'est un interrupteur avec ses horaires (quand Selio a le droit d'écrire), une limite par jour et un choix : vous valider chaque message avant l'envoi, ou le laisser partir seul. Activez la règle avec l'interrupteur à droite. ({bot.ruleKinds.map((k) => RULE_KIND_LABELS[k]).join(", ")}.)</p>
      <QueryBoundary query={rules} empty={(list) => (list.some((r) => bot.ruleKinds.includes(r.kind)) ? null : <p className="text-sm text-text-muted">Aucune règle de ce type pour l'instant. {canWrite ? "Créez-en une dans le journal des tâches (« Nouvelle règle »)." : ""}</p>)}>
        {(list) => (
          <ul className="flex flex-col divide-y divide-border">
            {list.filter((r) => bot.ruleKinds.includes(r.kind)).map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-text">{r.name}</p>
                  <p className="text-xs text-text-muted">{RULE_KIND_LABELS[r.kind]} · {r.requiresApproval ? "validation avant envoi" : "sans validation"} · {r.limits.maxPerDay} par jour · {r.lastRunAt ? `dernier passage ${formatRelative(r.lastRunAt)}` : "jamais exécutée"}</p>
                  <p className="text-xs text-text-muted">{RULE_RUN_LOCATION[r.kind].explanation}</p>
                </div>
                <Toggle label={<span className="sr-only">Activer {r.name}</span>} checked={r.enabled} onChange={(v) => toggle.mutate({ id: r.id, enabled: v })} disabled={!canWrite || toggle.isPending} />
              </li>
            ))}
          </ul>
        )}
      </QueryBoundary>
    </Card>
  );
}
