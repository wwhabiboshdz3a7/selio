import { Link } from "react-router";
import { Clock, Gauge, ShieldCheck } from "lucide-react";
import { CLOUD_ACTIVE_HOURS_DEFAULT, CLOUD_JITTER_MAX_MINUTES, CLOUD_JOB_MAX_AGE_HOURS, CLOUD_JOURNAL_RETENTION_DAYS, CLOUD_LOGIN_TTL_MINUTES, CLOUD_MAX_ACCOUNTS_PER_ORG_DEFAULT, CLOUD_MAX_ACTIONS_PER_HOUR, CLOUD_MIN_MINUTES_BETWEEN_ACTIONS, PLAN_LABELS, isPlan } from "@selio/contracts";
import { Card, DescriptionList, ErrorState, PageHeader, SkeletonRows, StatStrip, Tag, formatNumber } from "@selio/ui";
import { useRequiredSession } from "../../../lib/data/provider";
import { errorMessage } from "../../../lib/errors";
import { CloudFootnote, CloudOfferNotice, useCloudAvailability, CLOUD_PLAIN_WORDS, InPlainWords } from "../cloud/shared";

const DAY_NAMES = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

/** Jours actifs en clair : « tous les jours » ou la liste. */
function daysText(days: number[]): string {
  if (days.length === 7) return "Tous les jours";
  return days.map((d) => DAY_NAMES[d]).join(", ");
}

/** Réglages du Cloud, en lecture : heures actives, rythme, limites de l'offre, ce qui est permis. Phrases courtes, sans jargon. */
export default function CloudSettings() {
  const session = useRequiredSession();
  const availability = useCloudAvailability();
  const timezone = session.org.settings.timezone || CLOUD_ACTIVE_HOURS_DEFAULT.timezone;
  const av = availability.data;
  // Heures appliquées par le serveur (CLOUD_ACTIVE_HOURS) si elles sont connues, sinon celles des contrats.
  const hours = { ...CLOUD_ACTIVE_HOURS_DEFAULT, ...(av?.activeHours ?? {}) };

  return (
    <>
      <PageHeader eyebrow="Selio Cloud" title="Réglages" description="Quand Selio agit, à quel rythme et jusqu'où. Ces réglages sont fixés par Selio : vous n'avez rien à régler." />
      <InPlainWords points={CLOUD_PLAIN_WORDS.settings} />
      {av ? <CloudOfferNotice availability={av} className="mb-4" /> : null}

      {availability.isPending ? <SkeletonRows rows={2} className="mb-6" /> : availability.isError ? <ErrorState className="mb-6" description={errorMessage(availability.error)} onRetry={() => void availability.refetch()} /> : (
        <StatStrip
          className="mb-6 grid-cols-2 lg:grid-cols-4"
          items={[
            { label: "Offre", value: isPlan(av!.plan) ? PLAN_LABELS[av!.plan] : av!.plan, sub: av!.included ? "Cloud compris" : av!.optional ? "Cloud en option, prix à décider" : "Cloud à partir de Pro" },
            { label: "Rythme", value: "Humain", sub: "quelques minutes entre deux actions, jamais la nuit" },
            { label: "Comptes Cloud", value: formatNumber(av!.available ? av!.maxAccounts : CLOUD_MAX_ACCOUNTS_PER_ORG_DEFAULT), sub: "10 au plus par organisation" },
            { label: "Comptes servis en même temps", value: formatNumber(av!.maxBrowsers), sub: "sur notre machine, pour tous les clients" },
          ]}
        />
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="flex items-center gap-2 text-md font-semibold text-text"><Clock className="size-4 text-text-muted" aria-hidden />Heures actives</h2>
          <p className="mt-1 text-sm text-text-muted">Selio n'agit jamais la nuit. Une réponse qui attend depuis plus de {CLOUD_JOB_MAX_AGE_HOURS} h n'est pas envoyée : trop tard pour l'acheteur.</p>
          <DescriptionList
            className="mt-4"
            items={[
              { label: "Jours", value: daysText(hours.days) },
              { label: "Heures", value: <span className="num">{hours.startHour} h – {hours.endHour} h</span> },
              { label: "Fuseau", value: timezone },
            ]}
          />
          <p className="mt-3 text-xs text-text-muted"><Tag className="mr-1.5">Lecture seule</Tag>Réglage fixé par Selio.</p>
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 text-md font-semibold text-text"><Gauge className="size-4 text-text-muted" aria-hidden />Rythme</h2>
          <p className="mt-1 text-sm text-text-muted">Selio agit lentement, comme une personne. Après un avertissement de Vinted, il ralentit encore ce compte (délais doublés) pendant 7 jours.</p>
          <DescriptionList
            className="mt-4"
            items={[
              { label: "Par compte", value: <span className="num">{CLOUD_MAX_ACTIONS_PER_HOUR} actions par heure au plus</span> },
              { label: "Entre deux actions", value: <span className="num">entre {CLOUD_MIN_MINUTES_BETWEEN_ACTIONS} et {CLOUD_MIN_MINUTES_BETWEEN_ACTIONS + CLOUD_JITTER_MAX_MINUTES} min</span> },
              { label: "Fenêtre de connexion", value: <span className="num">ouverte {CLOUD_LOGIN_TTL_MINUTES} min, puis fermée</span> },
              { label: "Journal", value: <span className="num">gardé {CLOUD_JOURNAL_RETENTION_DAYS} jours</span> },
            ]}
          />
        </Card>
        <Card>
          <h2 className="flex items-center gap-2 text-md font-semibold text-text"><ShieldCheck className="size-4 text-text-muted" aria-hidden />Ce que Selio peut faire</h2>
          <DescriptionList
            className="mt-4"
            items={[
              { label: "Répondre aux acheteurs", value: "Oui : lire les messages, répondre, négocier, relancer après 24 h" },
              { label: "Republier, modifier en masse", value: av?.heavyActionsEnabled ? "Oui, compte par compte" : <span className="inline-flex flex-wrap items-center gap-1.5">Pas encore <Tag>même adresse internet pour tous</Tag></span> },
              { label: "Si Vinted avertit", value: "Le compte se met en pause, vous recevez un email, Selio ne réessaie pas" },
            ]}
          />
          <p className="mt-3 text-xs text-text-muted">Compte par compte dans <Link to="/cloud/comptes" className="font-medium text-accent hover:underline">Comptes Cloud</Link>.</p>
        </Card>
        <Card>
          <h2 className="text-md font-semibold text-text">Notre machine</h2>
          <p className="mt-1 text-sm text-text-muted" data-testid="cloud-capacity-note">Selio Cloud tourne sur notre machine, en France. Pour chaque action, Selio ouvre une page Vinted, agit, puis la referme : rien ne reste ouvert. {av ? <>Aujourd'hui, {formatNumber(av.maxBrowsers)} comptes au plus sont servis en même temps.</> : null}</p>
        </Card>
      </div>
      <CloudFootnote />
    </>
  );
}
