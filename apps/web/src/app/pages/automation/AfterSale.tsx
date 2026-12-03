import { Link } from "react-router";
import { Printer, Tag as TagIcon } from "lucide-react";
import { PageHeader, SoonBadge, Switch, Toggle } from "@selio/ui";
import { BUYER, ChatMock, HonestNote, Journey, JourneyStep, SaveBar, TemplateField, sample, useAutomationSection } from "./shared";
import { RuleTruth } from "./status";

const PRICE = 1800;

/**
 * Après-vente : le message après la vente part par la règle « Message après-vente » (texte de cette page quand la
 * règle n'a pas de gabarit propre ; désactivé ici, rien ne part). Bordereaux, message après finalisation et relance
 * du colis ne sont pas encore automatiques : interrupteur des bordereaux grisé, marqué « Bientôt disponible ».
 */
export default function AfterSale() {
  const { draft: a, patch, dirty, editable, save, reset } = useAutomationSection("afterSale");
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Après-vente et bordereaux" description="Dès qu'un article se vend, l'acheteur reçoit votre message de remerciement. Bordereaux, message de finalisation et relance du colis arrivent ensuite." />
      <RuleTruth botId="after_sale" className="mb-8" />
      <Journey label="Étapes de l'après-vente">
        <JourneyStep n={1} level="Essentiel" title="Message après la vente" last done={a.soldMessage.enabled} intro={<>Envoyé <strong className="text-text">dès l'achat</strong> par la règle « Message après-vente » : l'acheteur sait que le colis se prépare.</>}
          illustration={<ChatMock priceCents={PRICE} caption="Envoyé quelques minutes après l'achat." lines={[
            { from: "event", text: `${BUYER} a acheté l'article`, tone: "success", time: "14:05" },
            ...(a.soldMessage.enabled ? [{ from: "seller" as const, text: sample(a.soldMessage.text, PRICE), time: "14:08", auto: true }] : []),
          ]} />}>
          <Toggle label="Envoyer un message après la vente" checked={a.soldMessage.enabled} onChange={(v) => patch({ soldMessage: { ...a.soldMessage, enabled: v } })} disabled={!editable} />
          <TemplateField label="Message après la vente" value={a.soldMessage.text} onChange={(v) => patch({ soldMessage: { ...a.soldMessage, text: v } })} disabled={!editable || !a.soldMessage.enabled} vars={["{prenom}", "{article}", "{prix}"]} />
          <p className="text-xs text-text-muted">Le message part seulement si une règle « Message après-vente » est allumée (<Link to="/app/automations" className="font-medium text-accent hover:underline">Règles</Link>) ; une règle avec son propre gabarit garde le sien.</p>
        </JourneyStep>
      </Journey>
      <section className="card mt-6 p-5" aria-labelledby="after-sale-soon" data-testid="after-sale-soon">
        <div className="flex flex-wrap items-center gap-2">
          <h2 id="after-sale-soon" className="text-md font-bold text-text">Bordereaux et suivi du colis</h2>
          <SoonBadge />
        </div>
        <Switch
          className="mt-4"
          label="Générer les bordereaux automatiquement"
          description="À chaque vente, Selio préparera le bordereau d'envoi. Pas encore disponible : l'interrupteur s'activera le jour où Selio le fera vraiment."
          checked={false}
          onChange={() => {}}
          disabled
        />
        <ul className="mt-4 flex flex-col gap-2 border-t border-border pt-4 text-sm text-text-muted">
          <li className="flex items-start gap-2"><TagIcon className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong className="text-text">En attendant, pour vos bordereaux</strong> : ouvrez la page « Commandes à expédier » de Vinted avec l'extension Selio, qui ouvre vos bordereaux un par un, ou passez par <Link to="/app/orders" className="font-medium text-accent hover:underline">Commandes</Link>.</span></li>
          <li className="flex items-start gap-2"><Printer className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong className="text-text">Message après la finalisation</strong> et <strong className="text-text">relance du colis au point relais</strong> : bientôt disponibles ; pour l'instant, envoyez-les depuis Messages.</span></li>
        </ul>
      </section>
      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />
      <HonestNote />
    </>
  );
}
