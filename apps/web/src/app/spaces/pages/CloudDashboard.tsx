import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Pause, Play, Plug } from "lucide-react";
import { CLOUD_ACTION_KIND_LABELS, CLOUD_ACTIVE_HOURS_DEFAULT, CLOUD_MAX_ACCOUNTS_PER_ORG_DEFAULT, isVintedPauseReason } from "@selio/contracts";
import { Alert, Button, Card, ConfirmDialog, EmptyState, ErrorState, PageHeader, SkeletonRows, StatStrip, buttonClass, formatDateTime, formatNumber, formatRelative } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { errorMessage } from "../../../lib/errors";
import { useAppMutation } from "../../components/hooks";
import { CloudLiveCard, CloudWeekCard } from "../cloud/live-cards";
import { CloudActionStatusBadge, CloudFootnote, CloudHowItWorks, CloudOfferNotice, CloudStatusBadge, ConsentRequired, PacingLine, ServerOffNotice, accountName, actionResult, pauseReasonText, useCanManageCloud, useCloudAccounts, useCloudAvailability, useCloudConsent, CLOUD_PLAIN_WORDS, InPlainWords } from "../cloud/shared";

/** Selio Cloud — tableau de bord : état du Cloud, comptes, dernières actions et pause globale. */
export default function CloudDashboard() {
  const client = useClient();
  const availability = useCloudAvailability();
  const consent = useCloudConsent();
  const accounts = useCloudAccounts();
  const journal = useQuery({ queryKey: ["cloud-journal", "latest"], queryFn: () => client.cloudJournal({ page: 1, pageSize: 6 }) });
  const automation = useQuery({ queryKey: ["automation-state"], queryFn: () => client.getAutomationState() });
  const canManage = useCanManageCloud();
  const [confirmPause, setConfirmPause] = useState(false);
  const pause = useAppMutation((paused: boolean) => client.setGlobalPause(paused), { invalidate: ["automation-state", "overview", "rules"], success: (s) => (s.globalPaused ? "Selio Cloud en pause : aucune action n'est lancée" : "Selio Cloud repris") });

  const paused = automation.data?.globalPaused === true;
  const list = accounts.data ?? [];
  const live = list.filter((a) => a.status !== "stopped");
  const vintedPaused = list.filter((a) => a.status === "paused" && isVintedPauseReason(a.pausedReason));
  const actionsToday = list.reduce((s, a) => s + a.actionsToday, 0);
  const av = availability.data;

  return (
    <>
      <PageHeader
        eyebrow="Selio Cloud"
        title="Tableau de bord"
        description="Selio répond à vos acheteurs à votre place, même quand votre ordinateur est éteint. Il lit vos messages Vinted, répond, négocie dans vos marges et relance."
        actions={automation.data ? (paused
          ? <Button variant="secondary" icon={<Play />} onClick={() => pause.mutate(false)} loading={pause.isPending} disabled={!canManage}>Reprendre le Cloud</Button>
          : <Button variant="danger" icon={<Pause />} onClick={() => setConfirmPause(true)} disabled={!canManage}>Tout mettre en pause</Button>) : null}
      />
      <InPlainWords points={CLOUD_PLAIN_WORDS.dashboard} />
      {av && automation.data && consent.data && accounts.data ? (
        <CloudLiveCard
          input={{
            serverEnabled: av.serverEnabled, available: av.available, unavailableReason: av.reason, globalPaused: paused, consentOk: consent.data.current,
            accounts: list.map((a) => ({ status: a.status, hasSession: a.hasSession, lastActionAt: a.lastActionAt, vintedPaused: a.status === "paused" && isVintedPauseReason(a.pausedReason) })),
            activeHours: { startHour: av.activeHours?.startHour ?? CLOUD_ACTIVE_HOURS_DEFAULT.startHour, endHour: av.activeHours?.endHour ?? CLOUD_ACTIVE_HOURS_DEFAULT.endHour },
          }}
          actionsToday={actionsToday}
          actionsPerDay={av.actionsPerDay}
        />
      ) : null}

      {paused ? (
        <Alert tone="warning" className="mb-4" title="Selio Cloud en pause">
          Tout est arrêté{automation.data?.pausedAt ? <> depuis le <span className="num">{formatDateTime(automation.data.pausedAt)}</span></> : null}. Selio n'agit sur aucun compte, et les autres automatisations de Selio sont aussi arrêtées.
        </Alert>
      ) : null}
      {av ? <CloudOfferNotice availability={av} className="mb-4" /> : null}
      {av?.serverEnabled === false ? <ServerOffNotice /> : null}
      {consent.data && !consent.data.current ? <ConsentRequired hadPrevious={consent.data.accepted !== null} className="mb-4" /> : null}
      <CloudHowItWorks consentOk={consent.data?.current === true} connected={list.some((a) => a.status === "active")} running={list.some((a) => a.status === "active") && !paused && av?.available === true} />
      {vintedPaused.length > 0 ? (
        <Alert tone="danger" className="mb-4" title={vintedPaused.length > 1 ? `${vintedPaused.length} comptes en pause après un signal de Vinted` : "Un compte en pause après un signal de Vinted"} action={<Link to="/cloud/comptes" className={buttonClass({ variant: "secondary", size: "sm" })}>Voir les comptes</Link>}>
          <ul className="flex flex-col gap-0.5">
            {vintedPaused.map((a) => <li key={a.id}><span className="font-medium text-text">{accountName(a)}</span> : {pauseReasonText(a)}.</li>)}
          </ul>
          <p className="mt-1">Selio s'est arrêté et ne réessaie pas tout seul. Ouvrez Vinted pour vérifier le compte, puis cliquez sur « Reprendre » dans Comptes.</p>
        </Alert>
      ) : null}

      <StatStrip
        className="mb-6 grid-cols-2 lg:grid-cols-4"
        items={[
          { label: "Comptes Cloud", value: <>{formatNumber(live.length)}<span className="text-base font-medium text-text-muted"> / {av?.available ? av.maxAccounts : CLOUD_MAX_ACCOUNTS_PER_ORG_DEFAULT}</span></>, sub: "10 comptes maximum par organisation" },
          { label: "Actions aujourd'hui", value: formatNumber(actionsToday), sub: "au rythme humain" },
          { label: "En pause", value: formatNumber(list.filter((a) => a.status === "paused").length), sub: "Selio s'arrête dès que Vinted avertit" },
          { label: "Comptes connectés", value: formatNumber(list.filter((a) => a.hasSession).length), sub: "connexion chiffrée, supprimable en un clic" },
        ]}
      />

      <CloudWeekCard />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-md font-semibold text-text">Comptes</h2>
            <Link to="/cloud/comptes" className="tap-target inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">Gérer <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
          {accounts.isPending ? <SkeletonRows rows={2} className="border-0" /> : accounts.isError ? <ErrorState description={errorMessage(accounts.error)} onRetry={() => void accounts.refetch()} className="border-0" /> : live.length === 0 ? (
            <EmptyState
              className="border-0 py-8"
              icon={<Plug />}
              title="Aucun compte relié au Cloud"
              description="Reliez un compte Vinted, puis connectez-vous vous-même à Vinted. Selio ne voit jamais votre mot de passe."
              action={<Link to="/cloud/comptes" className={buttonClass({ variant: "primary", size: "sm" })}>Relier un compte</Link>}
            />
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {live.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-base font-medium text-text">{accountName(a)}</p>
                    <p className="text-xs text-text-muted">
                      {a.status === "paused" ? pauseReasonText(a) : a.lastActionAt ? <>Dernière action {formatRelative(a.lastActionAt)}</> : "Aucune action pour l'instant"}
                    </p>
                    {a.status === "active" ? (
                      <p className="text-xs text-text-muted" data-testid="cloud-inbox-sync">{a.lastInboxSyncAt ? <>Messagerie lue {formatRelative(a.lastInboxSyncAt)}</> : "Messagerie pas encore lue"}</p>
                    ) : null}
                    <PacingLine account={a} />
                  </div>
                  <span className="shrink-0"><CloudStatusBadge account={a} /></span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-md font-semibold text-text">Dernières actions</h2>
            <Link to="/cloud/journal" className="tap-target inline-flex items-center gap-1 text-sm font-medium text-accent hover:underline">Tout le journal <ArrowRight className="size-4" aria-hidden /></Link>
          </div>
          {journal.isPending ? <SkeletonRows rows={3} className="border-0" /> : journal.isError ? <ErrorState description={errorMessage(journal.error)} onRetry={() => void journal.refetch()} className="border-0" /> : journal.data.items.length === 0 ? (
            <p className="py-6 text-center text-sm text-text-muted">Aucune action pour l'instant. Tout ce que Selio fera sera noté ici, pendant 90 jours.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {journal.data.items.map((x) => {
                const acc = list.find((a) => a.id === x.accountId);
                return (
                  <li key={x.id} className="flex flex-wrap items-start justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm text-text"><span className="font-medium">{CLOUD_ACTION_KIND_LABELS[x.kind]}</span>{acc ? <span className="text-text-muted"> · {acc.connectionLabel}</span> : null}</p>
                      <p className="truncate text-xs text-text-muted"><span className="num">{formatDateTime(x.createdAt)}</span> — {actionResult(x)}</p>
                    </div>
                    <CloudActionStatusBadge status={x.status} />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <h2 className="text-md font-semibold text-text">Ce que fait Selio Cloud</h2>
        <ul className="mt-3 grid gap-3 text-sm text-text-muted md:grid-cols-2">
          <li><span className="block font-medium text-text">Lecture et réponses automatiques</span>Selio lit votre messagerie Vinted toutes les quelques minutes, sans rien y cliquer. Les réponses (écrites par l'IA ou par vos modèles) et la négociation dans vos marges partent automatiquement, sans validation : l'activation crée les règles « Réponse automatique (IA) » et « Négociation automatique ». Vous pouvez remettre une validation règle par règle.</li>
          <li><span className="block font-medium text-text">Ce qu'il fait, ce qu'il ne fait pas encore</span>{av?.heavyActionsEnabled
            ? <>Il lit les messages, répond, négocie et relance un acheteur après 24 h. Les actions lourdes (republication, masquage d'une annonce vendue ailleurs) sont ouvertes sur ce serveur : elles restent coupées tant que vous ne les activez pas, compte par compte, dans <Link to="/cloud/comptes" className="text-accent underline-offset-2 hover:underline">Comptes</Link>.</>
            : <>Il lit les messages, répond, négocie et relance un acheteur après 24 h. Il ne republie pas encore vos annonces et ne les modifie pas en masse : tous les comptes passent par la même adresse internet, on préfère attendre. En attendant, l'extension en automatisation complète republie, navigateur ouvert.</>}</li>
          <li><span className="block font-medium text-text">Lentement, comme une personne</span>Quelques minutes entre deux actions, jamais la nuit (de 8 h à 23 h). Après un avertissement de Vinted, Selio ralentit encore ce compte pendant 7 jours.</li>
          <li><span className="block font-medium text-text">Arrêt au premier signal</span>Si Vinted affiche un CAPTCHA, un avertissement, un blocage ou « trop de requêtes », le compte se met en pause et vous recevez un email. Selio ne réessaie pas tout seul.</li>
        </ul>
      </Card>

      <CloudFootnote />
      <ConfirmDialog
        open={confirmPause}
        onClose={() => setConfirmPause(false)}
        onConfirm={() => { pause.mutate(true); setConfirmPause(false); }}
        title="Mettre Selio Cloud en pause ?"
        description="Arrêt global : aucune action Cloud n'est lancée, sur aucun compte, et les autres automatisations de Selio s'arrêtent aussi, jusqu'à la reprise."
        confirmLabel="Tout mettre en pause"
        danger
      />
    </>
  );
}
