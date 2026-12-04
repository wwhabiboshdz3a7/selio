import { can } from "@selio/domain";
import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Bot, Check, Images, User, X } from "lucide-react";
import type { Opportunity, PurchaseRequest } from "@selio/contracts";
import { REVIEW_THRESHOLD, dealEconomics, resolvePurchaseAccount } from "@selio/domain";
import { Button, Card, ConfirmDialog, EmptyState, PageHeader, Tag, formatCents, formatDateTime } from "@selio/ui";
import { useClient, useRequiredSession } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { OpportunityCard } from "../components/deals";
import { PurchaseStatusBadge, RADAR_KEYS, useAutoBuyStatus } from "../components/radar";
import { useSimulationMode } from "../../lib/simulation";
import { SimulationSwitch } from "./bot/SimulationSwitch";
import { ScoreRing } from "../../components/charts";


export default function Purchase() {
  const client = useClient();
  const session = useRequiredSession();
  const toReview = useQuery({ queryKey: ["opportunities", "to-review"], queryFn: async () => (await client.listOpportunities({ status: "new" })).filter((o) => o.score >= REVIEW_THRESHOLD) });
  const purchases = useQuery({ queryKey: ["purchases"], queryFn: () => client.listPurchaseRequests() });
  const [confirm, setConfirm] = useState<PurchaseRequest | null>(null);
  const [real, setReal] = useState<Opportunity | null>(null);
  const simulation = useSimulationMode();
  const auto = useAutoBuyStatus();
  const instant = auto.data?.instantAvailable === true;
  // Mode simulation : achat simulé (tous les contrôles, aucun paiement). Sinon : achat réel par Selio Cloud.
  const buy = useAppMutation((id: string) => client.quickBuy(id), { invalidate: [...RADAR_KEYS, "items"], success: (p) => (p.status === "blocked" ? "Achat bloqué par les contrôles : voir le détail dans l'historique" : "Simulation : achat enregistré, aucun paiement") });
  const buyReal = useAppMutation((id: string) => client.instantBuy(id), { invalidate: [...RADAR_KEYS, "items"], success: (p) => (p.status === "blocked" ? "Achat bloqué par vos limites : voir le détail dans l'historique" : "Achat lancé : Selio Cloud l'achète dans les 30 secondes"), onSuccess: () => setReal(null) });
  const onBuy = (o: Opportunity) => {
    if (simulation) return buy.mutate(o.id);
    if (instant) return setReal(o);
    if (o.observed.url) window.open(o.observed.url, "_blank", "noopener,noreferrer");
  };
  const dismiss = useAppMutation((id: string) => client.setOpportunityStatus(id, "dismissed"), { invalidate: ["opportunities", "nav-counts"], success: "Affaire écartée" });
  const watch = useAppMutation((id: string) => client.setOpportunityStatus(id, "watching"), { invalidate: ["opportunities", "nav-counts"], success: "Affaire suivie" });
  const confirmMut = useAppMutation((id: string) => client.confirmPurchaseRequest(id), { invalidate: [...RADAR_KEYS, "items"], success: (p) => (p.status === "simulated" ? "Achat simulé de bout en bout (aucun paiement réel)" : p.status === "blocked" ? "Achat bloqué par les contrôles" : "Demande traitée"), onSuccess: () => setConfirm(null) });
  const cancel = useAppMutation((id: string) => client.cancelPurchaseRequest(id), { invalidate: ["purchases", "opportunities"], success: "Demande annulée" });
  const canBuy = can(session.role, "purchase.simulate");
  const fees = session.org.settings.buyerFees;
  // Compte Vinted « Achat » utilisé par la validation en un clic (jamais un compte Perso).
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  const buyer = resolvePurchaseAccount(connections.data ?? [], session.org.settings.autoBuy.connectionId);
  const buyerName = buyer ? (typeof buyer.config.displayHandle === "string" && buyer.config.displayHandle ? `@${buyer.config.displayHandle}` : buyer.label) : null;

  return (
    <>
      <PageHeader
        eyebrow="Selio Bot · achat rapide"
        title="À valider"
        description={`Les bonnes affaires repérées par Selio Bot (note de ${REVIEW_THRESHOLD}/100 ou plus) qui attendent VOTRE décision. Ce n'est pas l'achat automatique (autocop) : ici, rien n'est acheté sans votre clic.`}
        actions={<><Link to="/app/radar"><Button variant="secondary">Bonnes affaires</Button></Link><Link to="/app/auto-buy"><Button variant="secondary" icon={<Bot />}>Achat automatique</Button></Link></>}
      />
      <SimulationSwitch />
      <Card className="mb-5" data-testid="a-valider-explication">
        <h2 className="text-md font-semibold text-text">« À valider », comment ça marche ?</h2>
        <ul className="mt-2 grid gap-2 text-sm text-text-muted md:grid-cols-3">
          <li><span className="font-semibold text-text">1. Selio trouve.</span> Vos recherches tournent en continu ; chaque annonce est notée sur 100 (prix, revente estimée, état, vendeur).</li>
          <li><span className="font-semibold text-text">2. Vous décidez.</span> Dès {REVIEW_THRESHOLD}/100, l'affaire arrive ici avec le calcul achat → revente → bénéfice. Achetez, suivez ou écartez.</li>
          <li><span className="font-semibold text-text">3. Selio achète.</span> {instant ? "« Acheter » : Selio Cloud l'achète dans les 30 secondes avec votre compte Achat, dans vos limites." : "Tant que votre compte Achat n'est pas relié à Selio Cloud, « Ouvrir sur Vinted » vous emmène sur l'annonce pour l'acheter vous-même."}</li>
        </ul>
        <p className="mt-2 text-xs text-text-muted">L'achat automatique (autocop), lui, achète tout seul les affaires au-dessus de votre note minimale : <Link to="/app/auto-buy" className="font-medium text-accent hover:underline">le régler</Link>.</p>
      </Card>

      <section className="mb-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h2 className="shrink-0 text-md font-semibold">Affaires à valider <span className="num text-text-muted">({toReview.data?.length ?? 0})</span></h2>
          {connections.data ? (
            <p className="text-xs text-text-muted">
              {buyer ? <>Achats faits avec le compte Achat <span className="font-medium text-text">{buyerName}</span> · </> : "Aucun compte Achat : "}
              <Link to={buyer ? "/app/accounts?categorie=achat" : "/app/accounts?categorie=achat&ajouter=1"} className="underline underline-offset-2 hover:text-text">{buyer ? "changer" : "en ajouter un"}</Link>
            </p>
          ) : null}
        </div>
        <QueryBoundary query={toReview} empty={(d) => d.length === 0 ? <EmptyState icon={<Check />} title="Rien à valider" description="Toutes les bonnes affaires ont été traitées. Lancez une analyse dans « Bonnes affaires » pour en trouver d'autres." action={<Link to="/app/radar"><Button variant="secondary">Bonnes affaires</Button></Link>} /> : null}>
          {(list) => (
            <div className="grid gap-3 2xl:grid-cols-2">
              {list.map((o) => <OpportunityCard key={o.id} o={o} to={`/app/radar/affaires/${o.id}`} canWrite={canBuy} compact onBuy={() => onBuy(o)} buying={(buy.isPending && buy.variables === o.id) || (buyReal.isPending && buyReal.variables === o.id)} buyLabel={simulation ? "Acheter (simulation)" : instant ? "Acheter" : "Ouvrir sur Vinted"} onStatus={(s) => (s === "dismissed" ? dismiss.mutate(o.id) : s === "watching" ? watch.mutate(o.id) : undefined)} />)}
            </div>
          )}
        </QueryBoundary>
      </section>

      <section>
        <h2 className="mb-3 text-md font-semibold">Historique des achats</h2>
        <QueryBoundary query={purchases} empty={(d) => d.length === 0 ? <EmptyState title="Aucun achat pour l'instant" description="Les achats validés à la main et les achats automatiques apparaissent ici." /> : null}>
          {(list) => (
            <Card padding="none" className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead><tr className="border-b border-border text-left">{["Article", "Mode", "Note", "Total payé", "Revente estimée", "Bénéfice", "Statut", ""].map((h) => <th key={h} className="th-label px-4 py-2.5 first:pl-5">{h}</th>)}</tr></thead>
                <tbody>
                  {list.map((p) => {
                    const o = p.opportunity;
                    const d = o ? dealEconomics(o.observed, o.estimate.resalePriceCents, fees, o.estimate.expectedFeesCents) : null;
                    return (
                      <tr key={p.id} className="border-b border-border align-middle last:border-0">
                        <td className="px-4 py-3 pl-5">
                          <span className="flex items-center gap-3">
                            {o?.observed.photoUrl ? <img src={o.observed.photoUrl} alt="" className="size-12 shrink-0 rounded-md object-cover" /> : <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-surface-muted text-text-subtle"><Images className="size-4" aria-hidden /></span>}
                            <span className="min-w-0"><span className="block truncate font-medium text-text">{o?.title ?? "Affaire supprimée"}</span><span className="num block text-xs text-text-muted">{formatDateTime(p.createdAt)}</span></span>
                          </span>
                        </td>
                        <td className="px-4 py-3">{p.mode === "auto" ? <Tag accent><Bot className="mr-1 size-3" aria-hidden />Auto</Tag> : <Tag><User className="mr-1 size-3" aria-hidden />Manuel</Tag>}</td>
                        <td className="px-4 py-3">{o ? <ScoreRing score={o.score} size={36} stroke={4} /> : "—"}</td>
                        <td className="num px-4 py-3 font-medium">{d ? formatCents(d.totalCents) : formatCents(p.maxPriceCents)}{d ? <span className="block text-[11px] text-text-muted">{formatCents(d.itemCents)} + {formatCents(d.shippingCents)} + {formatCents(d.protectionCents)}</span> : null}</td>
                        <td className="num px-4 py-3">{d ? formatCents(d.resaleCents) : "—"}</td>
                        <td className="num px-4 py-3">{d ? <span className={d.profitCents > 0 ? "font-semibold text-success" : "font-semibold text-danger"}>{d.profitCents > 0 ? "+" : ""}{formatCents(d.profitCents)}<span className="block text-[11px] font-normal whitespace-nowrap text-text-muted">marge {Math.round(d.marginRate * 100)} %</span></span> : "—"}</td>
                        <td className="px-4 py-3"><PurchaseStatusBadge status={p.status} />{p.reportedItemId ? <Link to={`/app/items/${p.reportedItemId}`} className="mt-1 block text-[11px] font-medium text-accent underline-offset-2 hover:underline">Article dans le stock</Link> : null}{p.checks.some((c) => !c.ok) ? <span className="mt-1 block text-[11px] text-danger">{p.checks.filter((c) => !c.ok && c.code !== "connector_authorized").map((c) => c.label).join(" · ")}</span> : null}</td>
                        <td className="px-4 py-3 text-right">
                          {canBuy && p.status === "awaiting_confirmation" ? <span className="inline-flex gap-1"><Button size="sm" onClick={() => setConfirm(p)}>Confirmer</Button><Button size="sm" variant="ghost" icon={<X />} onClick={() => cancel.mutate(p.id)}>Annuler</Button></span> : null}
                          {p.mode === "auto" && p.cancelableUntil && new Date(p.cancelableUntil) > new Date() && p.status === "simulated" ? <Link to="/app/auto-buy" className="text-xs font-medium text-accent underline-offset-2 hover:underline">Annulable</Link> : null}
                          {p.status === "awaiting_3ds" ? <Link to={`/app/radar/achats/${p.id}`} className="text-xs font-medium text-accent underline-offset-2 hover:underline">Valider le paiement</Link> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </QueryBoundary>
      </section>
      <ConfirmDialog open={real !== null} onClose={() => setReal(null)} onConfirm={() => real && buyReal.mutate(real.id)} loading={buyReal.isPending} title="Acheter pour de vrai ?" description={real ? `« ${real.title} » : Selio Cloud l'achète dans les 30 secondes avec le porte-monnaie Vinted de votre compte Achat, dans vos limites. Si votre banque demande une validation, vous la recevez sur votre téléphone.` : ""} confirmLabel="Acheter" />
      <ConfirmDialog open={confirm !== null} onClose={() => setConfirm(null)} onConfirm={() => confirm && confirmMut.mutate(confirm.id)} loading={confirmMut.isPending} title="Confirmer la demande d'achat ?" description="Les contrôles s'exécutent maintenant. L'achat réel étant désactivé, le résultat sera une simulation : aucun paiement, aucune commande chez un vendeur." confirmLabel="Je confirme (simulation)" />
    </>
  );
}
