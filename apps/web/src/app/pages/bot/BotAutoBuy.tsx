import { Link } from "react-router";
import { ArrowLeft } from "lucide-react";
import { Card, PageHeader } from "@selio/ui";
import { QueryBoundary } from "../../components/common";
import { useAutoBuyStatus } from "../../components/radar";
import { AutoBuyBody } from "../AutoBuy";
import { useAutomationSummary } from "../automation/status";
import { PurchaseModes } from "./shared";

/**
 * Selio Bot — « Achat automatique » : les deux façons d'acheter, côte à côte. L'achat rapide (vous validez
 * chaque affaire en 1 clic) est toujours là ; l'achat automatique reste derrière ses deux verrous du serveur,
 * visibles et expliqués, puis ceux de l'organisation (réglage, compte Achat dans le Cloud, accord). Les
 * réglages (note minimale, budget par jour, prix maximum) sont repris tels quels de l'ancien Radar Auto.
 */
export default function BotAutoBuy() {
  const summary = useAutomationSummary();
  const status = useAutoBuyStatus();
  return (
    <>
      <PageHeader
        eyebrow={<Link to="/bot" className="inline-flex items-center gap-1 hover:text-text"><ArrowLeft className="size-3.5" aria-hidden />Selio Bot</Link>}
        title="Achat automatique"
        description="Soit Selio Bot achète seul, au-dessus d'une note minimale et dans un budget par jour (achat automatique, ouvert progressivement par l'équipe Selio) ; soit il vous propose chaque bonne affaire et vous validez en 1 clic (achat rapide)."
      />
      <SetupChecklist />
      <QueryBoundary query={summary} skeleton="spinner">{(s) => <PurchaseModes summary={s} />}</QueryBoundary>
      <h2 className="mt-8 mb-3 text-sm font-bold tracking-wider text-text uppercase">Achat automatique : verrous, réglages et achats</h2>
      <QueryBoundary query={status} skeleton="spinner">{(st) => <AutoBuyBody status={st} />}</QueryBoundary>
    </>
  );
}

/**
 * Avant l'achat automatique, le fil conducteur (retour d'Elias du 21 décembre 2026) : sur le compte Vinted qui achète,
 * une carte enregistrée, une adresse de livraison et un mode de livraison préféré ; Selio ne les voit pas, il les utilise
 * tels que Vinted les propose au paiement. Puis : des recherches avec « Achat auto », un budget, et c'est parti.
 */
function SetupChecklist() {
  const steps: { title: string; text: string; href?: string; to?: string }[] = [
    { title: "Carte bancaire", text: "Enregistrez une carte sur le compte Vinted qui achète (ou gardez du solde dans le porte-monnaie Vinted).", href: "https://www.vinted.fr/settings/payments" },
    { title: "Adresse de livraison", text: "Vérifiez l'adresse de livraison du compte : c'est là que les colis arriveront.", href: "https://www.vinted.fr/settings/shipping" },
    { title: "Mode de livraison", text: "Choisissez votre point relais ou transporteur préféré : Vinted le propose par défaut au paiement.", href: "https://www.vinted.fr/settings/shipping" },
    { title: "Vos recherches", text: "Activez « Achat auto » sur les recherches où chaque annonce doit être achetée.", to: "/bot/recherches" },
    { title: "Votre budget", text: "Fixez le prix maximum par article et le budget par jour, plus bas sur cette page." },
  ];
  return (
    <Card className="mb-6" data-testid="autobuy-checklist">
      <h2 className="text-md font-semibold text-text">Avant de commencer : 5 étapes</h2>
      <p className="mt-0.5 text-sm text-text-muted">Selio paie avec ce que votre compte Vinted a déjà enregistré. Faites ces réglages une fois, sur le compte qui achète.</p>
      <ol className="mt-3 grid gap-2 md:grid-cols-5">
        {steps.map((st, i) => (
          <li key={st.title} className="rounded-md border border-border p-3 text-sm">
            <p className="font-semibold text-text"><span className="mr-1.5 inline-flex size-6 items-center justify-center rounded-full bg-accent-soft text-xs text-accent">{i + 1}</span>{st.title}</p>
            <p className="mt-1 text-text-muted">{st.text}</p>
            {st.href ? <a href={st.href} target="_blank" rel="noopener noreferrer" className="mt-1 inline-block text-xs font-medium text-accent underline">Ouvrir sur Vinted</a> : null}
            {st.to ? <Link to={st.to} className="mt-1 inline-block text-xs font-medium text-accent underline">Ouvrir</Link> : null}
          </li>
        ))}
      </ol>
    </Card>
  );
}
