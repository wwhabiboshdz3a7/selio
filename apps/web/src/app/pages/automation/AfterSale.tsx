import { Link } from "react-router";
import { Printer, Tag as TagIcon } from "lucide-react";
import { PageHeader, Toggle } from "@selio/ui";
import { BUYER, ChatMock, HonestNote, Journey, JourneyStep, SaveBar, TemplateField, sample, useAutomationSection } from "./shared";
import { RuleTruth } from "./status";

const PRICE = 1800;

/**
 * Après-vente : le message après la vente part par la règle « Message après-vente » (texte de cette page quand la
 * règle n'a pas de gabarit propre ; désactivé ici, rien ne part). Bordereaux : automatique (l'extension les affiche
 * seule sur la page des commandes Vinted) ou manuel (le vendeur gère dans Vinted). Message après finalisation et
 * relance du colis : pas encore automatiques.
 */
export default function AfterSale() {
  const { draft: a, patch, dirty, editable, save, reset } = useAutomationSection("afterSale");
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Après-vente et bordereaux" description="Dès qu'un article se vend, l'acheteur reçoit votre message de remerciement, et vos bordereaux sont prêts à imprimer sur Vinted." />
      <RuleTruth botId="after_sale" className="mb-8" />
      <Journey label="Étapes de l'après-vente">
        <JourneyStep n={1} level="Essentiel" title="Message après la vente" last done={a.soldMessage.enabled} intro={<>Envoyé <strong className="text-text">dès l'achat</strong> par la règle « Message après-vente » : l'acheteur sait que le colis se prépare.</>}
          illustration={<ChatMock priceCents={PRICE} caption="Envoyé quelques minutes après l'achat." lines={[
            { from: "event", text: `${BUYER} a acheté l'article`, tone: "success", time: "14:05" },
            ...(a.soldMessage.enabled ? [{ from: "seller" as const, text: sample(a.soldMessage.text, PRICE), time: "14:08", auto: true }] : []),
          ]} />}>
          <Toggle label="Envoyer un message après la vente" checked={a.soldMessage.enabled} onChange={(v) => patch({ soldMessage: { ...a.soldMessage, enabled: v } })} disabled={!editable} />
          <TemplateField label="Message après la vente" value={a.soldMessage.text} onChange={(v) => patch({ soldMessage: { ...a.soldMessage, text: v } })} disabled={!editable || !a.soldMessage.enabled} vars={["{prenom}", "{article}", "{prix}"]} />
          <p className="text-xs text-text-muted">Le message part seulement si une règle « Message après-vente » est activée (<Link to="/app/automations" className="font-medium text-accent hover:underline">Règles</Link>) ; une règle avec son propre gabarit garde le sien.</p>
        </JourneyStep>
      </Journey>
      <section className="card mt-6 p-5" aria-labelledby="after-sale-labels" data-testid="after-sale-labels">
        <h2 id="after-sale-labels" className="text-md font-bold text-text">Bordereaux</h2>
        <p className="mt-1 text-sm text-text-muted">Sur la page « Commandes » de Vinted, l'extension Selio liste vos ventes à expédier et ouvre tous les bordereaux prêts d'un clic, un onglet par bordereau. Vous imprimez.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Mode des bordereaux">
          {([
            [true, "Automatique", "Dès que vous ouvrez vos commandes sur Vinted, Selio affiche les bordereaux prêts à imprimer."],
            [false, "Manuel", "Selio n'ouvre rien tout seul : vous gérez vos bordereaux dans Vinted. La liste reste disponible en ouvrant Selio."],
          ] as const).map(([value, title, text]) => (
            <button key={title} type="button" role="radio" aria-checked={a.autoLabels === value} disabled={!editable} onClick={() => patch({ autoLabels: value })}
              className={`rounded-lg border p-4 text-left transition-colors ${a.autoLabels === value ? "border-accent bg-accent-soft" : "border-border hover:border-accent"}`}>
              <span className="block text-sm font-semibold text-text">{title}</span>
              <span className="mt-1 block text-xs text-text-muted">{text}</span>
            </button>
          ))}
        </div>
        <ul className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm text-text-muted">
          <li className="flex items-start gap-2"><TagIcon className="mt-0.5 size-4 shrink-0" aria-hidden /><span>Un bordereau pas encore commandé (choix du point de dépôt) se commande sur Vinted : Selio ne le fait pas à votre place.</span></li>
          <li className="flex items-start gap-2"><Printer className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong className="text-text">Message après la finalisation</strong> et <strong className="text-text">relance du colis au point relais</strong> : bientôt disponibles ; pour l'instant, envoyez-les depuis <Link to="/app/messages" className="font-medium text-accent hover:underline">Messages</Link>.</span></li>
        </ul>
      </section>
      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />
      <HonestNote />
    </>
  );
}
