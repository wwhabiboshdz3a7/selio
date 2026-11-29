import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { Alert, PageHeader, StatusBadge, buttonClass } from "@selio/ui";
import { useRequiredSession } from "../../../lib/data/provider";
import { HonestNote } from "./shared";

/**
 * Stock automatique : la remise en ligne des articles se règle dans la gestion de stock intelligente
 * (republications planifiées, baisses et hausses de prix), seule à agir vraiment. L'ancien interrupteur
 * « Remettre en ligne les articles vendus » n'avait aucun effet : il n'est plus proposé.
 */
export default function AutoStock() {
  const autopilot = useRequiredSession().org.settings.stockAutopilot;
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Stock automatique" description="Republier, baisser ou remonter un prix au bon moment : c'est la gestion de stock intelligente qui s'en charge, selon vos règles." />
      <div className="card mb-6 flex flex-col gap-3 p-5" data-testid="auto-stock-truth">
        <p className="flex flex-wrap items-center gap-2 text-sm text-text"><span className="font-semibold">Gestion de stock intelligente</span><StatusBadge tone={autopilot.enabled ? "success" : "muted"}>{autopilot.enabled ? "Activée" : "Arrêtée"}</StatusBadge></p>
        <p className="text-sm text-text-muted">Chaque jour, Selio décide quoi republier et quels prix ajuster, puis planifie les actions. Republier ou changer un prix sur Vinted passe par Selio Cloud ou l'extension, selon ce qui est ouvert sur votre compte.</p>
        <div><Link to="/app/gestion-stock" className={buttonClass({ variant: "secondary", size: "sm" })}>Régler la gestion de stock <ArrowRight aria-hidden /></Link></div>
      </div>
      <Alert tone="info" title="Remise en ligne d'un article vendu">Pas encore automatique : un article vendu reste vendu, Selio ne republie pas seul une annonce vendue.</Alert>
      <HonestNote />
    </>
  );
}
