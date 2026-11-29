import { Link } from "react-router";
import type { AutomationSettings } from "@selio/contracts";
import { PageHeader, Segmented, Toggle } from "@selio/ui";
import { useRequiredSession } from "../../../lib/data/provider";
import { ChatMock, HonestNote, Journey, JourneyStep, SAMPLE, SaveBar, useAutomationSection } from "./shared";
import { RuleTruth } from "./status";

type Topic = keyof AutomationSettings["autoReply"]["topics"];

/** Questions courantes et la réponse type que l'IA écrit à partir de la fiche de l'article (exemples, sans tri par sujet). */
const TOPICS: { key: Topic; label: string; q: string; a: string }[] = [
  { key: "availability", label: "Disponibilité", q: "Il est toujours disponible ?", a: "Oui, toujours disponible ! Je peux l'envoyer dès demain." },
  { key: "size", label: "Taille et coupe", q: "Il taille comment ?", a: "Taille M, coupe droite : il taille normalement. Largeur aisselles 52 cm, longueur 66 cm." },
  { key: "condition", label: "État", q: "Il y a des défauts ?", a: "Très bon état, porté quelques fois, aucun trou ni tache. Les photos montrent l'article tel quel." },
  { key: "shipping", label: "Envoi", q: "Vous envoyez quand ?", a: "J'envoie sous 24 h en point relais, avec un suivi." },
  { key: "bundle", label: "Lots", q: "Vous faites des lots ?", a: "Oui ! Ajoutez les articles à un lot : je vous fais une remise automatique." },
  { key: "photos", label: "Photos en plus", q: "Vous pouvez m'envoyer une photo de l'étiquette ?", a: "Bien sûr, je vous l'envoie dans la journée." },
];

/**
 * Réponse automatique : l'IA répond aux questions courantes à partir de la
 * fiche de l'article (taille, état, mesures, envoi), en brouillon à valider
 * ou envoyée seule. Les offres de prix passent par la négociation automatique.
 * Réglages honorés par le moteur : « activée » (sinon aucune réponse générique) et « Envoi direct »
 * (sinon brouillon à valider). Pas de tri par sujet ni de message d'absence : la page n'en propose pas.
 */
export default function AutoReply() {
  const { draft: r, patch, dirty, editable, save, reset } = useAutomationSection("autoReply");
  const timing = useRequiredSession().org.settings.automation.negotiation.timing;
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Réponse automatique" description="« Il taille comment ? », « Toujours dispo ? » : l'IA répond aux questions courantes à partir de la fiche de l'article, dans votre style. Vous gardez la main sur ce qui part." />
      <div className="card mb-8 p-5">
        <Toggle label="Répondre automatiquement aux questions des acheteurs" description={r.enabled ? "Activé sur vos comptes Vente." : "Désactivé : aucune réponse générique ne part, les questions restent dans la messagerie."} checked={r.enabled} onChange={(v) => patch({ enabled: v })} disabled={!editable} />
      </div>
      <RuleTruth botId="replies" className="-mt-4 mb-8" />
      <Journey label="Réglages de la réponse automatique">
        <JourneyStep n={1} level="Essentiel" title="Validation ou envoi direct" done intro={<>Au début, gardez la <strong className="text-text">validation</strong> : chaque réponse attend votre accord d'un clic. Quand vous avez confiance, passez à l'envoi direct.</>}
          illustration={<ChatMock priceCents={2000} caption={r.sendWithoutApproval ? "Envoi direct : la réponse part seule." : "Brouillon : la réponse attend votre accord dans la messagerie."} lines={[
            { from: "buyer", text: TOPICS[0]!.q, time: "10:21" },
            ...(r.sendWithoutApproval ? [{ from: "seller" as const, text: TOPICS[0]!.a, time: "10:24", auto: true }] : [{ from: "event" as const, text: "Brouillon prêt : à valider dans la messagerie", tone: "accent" as const }]),
          ]} />}>
          <Segmented ariaLabel="Mode d'envoi" value={r.sendWithoutApproval ? "direct" : "approval"} onChange={(v) => patch({ sendWithoutApproval: v === "direct" })} items={[{ value: "approval", label: "Brouillon à valider" }, { value: "direct", label: "Envoi direct" }]} />
          <p className="text-xs text-text-muted">L'envoi direct demande aussi que la règle de réponse n'exige pas de « Validation avant envoi » ; l'automatisation complète (extension ou Cloud) règle les deux. Les offres de prix ne passent jamais par ici : elles suivent la <Link to="/app/automatisation/negociation" className="font-medium text-accent hover:underline">négociation automatique</Link>. Une situation « transmettre au vendeur » ne reçoit jamais de réponse automatique.</p>
        </JourneyStep>
        <JourneyStep n={2} level="Intermédiaire" title="Ce que l'IA sait répondre" last done intro={<>L'IA s'appuie <strong className="text-text">uniquement sur la fiche de l'article</strong> (taille, mesures, état, envoi) : si l'information manque, elle ne l'invente pas. Exemples de questions courantes :</>}
          illustration={<ChatMock priceCents={2000} title={SAMPLE.title} caption="Exemples de réponses écrites à partir de la fiche." lines={TOPICS.slice(0, 3).flatMap((t, i) => [{ from: "buyer" as const, text: t.q, time: `1${i}:02` }, { from: "seller" as const, text: t.a, time: `1${i}:05`, auto: true }])} />}>
          <ul className="grid gap-2 sm:grid-cols-2">
            {TOPICS.map((t) => (
              <li key={t.key} className="rounded-lg border border-border px-3 py-2">
                <p className="text-sm font-medium text-text">{t.label}</p>
                <p className="mt-0.5 text-xs text-text-muted">« {t.q} »</p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">Pas de message d'absence : en dehors des heures actives (de {timing.activeFrom} h à {timing.activeTo} h, réglées dans la négociation), rien ne part ; la réponse part à la reprise. Un défaut signalé, une demande de remboursement ? Réglez des <Link to="/app/automatisation/negociation" className="font-medium text-accent hover:underline">situations par mots-clés</Link> : réponse par gabarit, consigne pour mon IA perso, ou conversation transmise à vous.</p>
        </JourneyStep>
      </Journey>
      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />
      <HonestNote />
    </>
  );
}
