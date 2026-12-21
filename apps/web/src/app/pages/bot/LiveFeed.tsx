import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ExternalLink, Images, Radio, ShoppingCart, Zap } from "lucide-react";
import type { Opportunity } from "@selio/contracts";
import { REVIEW_THRESHOLD, can, dealEconomics } from "@selio/domain";
import { Alert, Button, Dialog, EmptyState, buttonClass, cn, formatCents, formatRelative } from "@selio/ui";
import { ScoreRing } from "../../../components/charts";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";
import { RADAR_KEYS, useAutoBuyStatus } from "../../components/radar";
import { useSimulationMode } from "../../../lib/simulation";

/**
 * Flux en direct de Selio Bot (comme les outils d'achat des revendeurs) : les bonnes affaires arrivent en cartes,
 * les plus récentes d'abord, rafraîchies toutes les 15 secondes. Sur chaque carte : photo, prix total, revente
 * estimée, bénéfice, note, et « Acheter maintenant » (achat instantané par Selio Cloud, dans vos limites, porte-
 * monnaie Vinted, validation bancaire si votre banque la demande). Sans achat instantané possible : « Ouvrir sur
 * Vinted » pour acheter vous-même.
 */
export function LiveFeed({ hideSimulated }: { hideSimulated: boolean }) {
  const client = useClient();
  const session = useRequiredSession();
  const auto = useAutoBuyStatus();
  const fees = session.org.settings.buyerFees;
  const canBuy = can(session.role, "purchase.execute");
  const deals = useQuery({
    queryKey: ["opportunities", "live-feed", hideSimulated],
    refetchInterval: 15_000,
    queryFn: async () => (await client.listOpportunities({}))
      .filter((o) => o.score >= REVIEW_THRESHOLD && o.status === "new" && !(hideSimulated && o.observed.source === "demo_simulator"))
      .sort((a, b) => (b.observed.detectedAt ?? b.createdAt).localeCompare(a.observed.detectedAt ?? a.createdAt))
      .slice(0, 12),
  });
  const [confirm, setConfirm] = useState<Opportunity | null>(null);
  const simulation = useSimulationMode();
  const simulate = useAppMutation((id: string) => client.quickBuy(id), { invalidate: [...RADAR_KEYS, "items"], success: (p) => (p.status === "blocked" ? "Simulation : achat bloqué par vos limites" : "Simulation : achat enregistré, aucun paiement") });
  const buy = useAppMutation((id: string) => client.instantBuy(id), {
    invalidate: [...RADAR_KEYS, "items"],
    success: (p) => (p.status === "blocked" ? "Achat bloqué par vos limites : voir le détail dans l'historique" : p.status === "draft" ? "Achat lancé : Selio Cloud l'achète dans les 30 secondes" : "Achat enregistré"),
    onSuccess: () => setConfirm(null),
  });
  const instant = auto.data?.instantAvailable === true;
  const limits = session.org.settings.autoBuy;

  return (
    <section aria-labelledby="live-feed" className="mb-6" data-testid="bot-live-feed">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="live-feed" className="flex items-center gap-2 text-lg font-bold text-text">
          <span className="relative flex size-2.5" aria-hidden><span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" /><span className="relative inline-flex size-2.5 rounded-full bg-success" /></span>
          Flux en direct
        </h2>
        <p className="flex items-center gap-1.5 text-sm text-text-muted">
          <Radio className="size-4" aria-hidden />Mis à jour toutes les 15 s · {instant ? <span className="font-semibold text-text">achat instantané actif</span> : <Link to="/bot/achat-auto" className="font-medium text-accent hover:underline">activer l'achat instantané</Link>}
        </p>
      </div>
      {!instant && auto.data ? (
        <p className="mb-3 text-sm text-text-muted" data-testid="instant-reasons">Achat instantané indisponible : {auto.data.instantReasons[0] ?? "compte Achat à relier à Selio Cloud."} En attendant, ouvrez l'annonce et achetez-la vous-même.</p>
      ) : null}
      {deals.isLoading ? <p className="text-sm text-text-muted">Chargement du flux…</p> : (deals.data ?? []).length === 0 ? (
        <EmptyState title="Rien de neuf pour l'instant" description={`Le flux montre les annonces notées ${REVIEW_THRESHOLD}/100 ou plus sur vos recherches, dès qu'elles sont repérées.`} action={<Link to="/bot/recherches" className={buttonClass({ variant: "secondary", size: "sm" })}>Gérer mes recherches</Link>} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {(deals.data ?? []).map((o) => {
            const d = dealEconomics(o.observed, o.estimate.resalePriceCents, fees, o.estimate.expectedFeesCents);
            const tooExpensive = d.totalCents > limits.maxItemCents;
            return (
              <li key={o.id} className="card flex flex-col overflow-hidden" data-testid="live-deal">
                <Link to={`/app/radar/affaires/${o.id}`} className="relative block aspect-[4/3] bg-surface-muted">
                  {o.observed.photoUrl ? <img src={o.observed.photoUrl} alt="" className="size-full object-cover" loading="lazy" /> : <span className="flex size-full items-center justify-center text-text-subtle"><Images className="size-8" aria-hidden /></span>}
                  <span className="absolute top-2 right-2 rounded-full bg-surface/95 p-0.5 shadow-sm"><ScoreRing score={o.score} size={44} stroke={4} /></span>
                  <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-semibold text-white">{formatRelative(o.observed.detectedAt ?? o.createdAt)}</span>
                </Link>
                <div className="flex flex-1 flex-col gap-2 p-3">
                  <p className="line-clamp-2 text-base font-semibold text-text">{o.title}</p>
                  <dl className="grid grid-cols-3 gap-1 text-center">
                    <Figure label="Achat" value={formatCents(d.totalCents)} />
                    <Figure label="Revente" value={formatCents(d.resaleCents)} />
                    <Figure label="Bénéfice" value={`${d.profitCents > 0 ? "+" : ""}${formatCents(d.profitCents)}`} tone={d.profitCents > 0 ? "text-success" : "text-danger"} />
                  </dl>
                  <div className="mt-auto flex flex-wrap gap-2 pt-1">
                    {simulation && canBuy ? (
                      <Button className="min-w-0 flex-1" variant="secondary" icon={<Zap />} loading={simulate.isPending && simulate.variables === o.id} onClick={() => simulate.mutate(o.id)} data-testid="simulate-buy">Acheter (simulation)</Button>
                    ) : instant && canBuy ? (
                      <Button className="min-w-0 flex-1" variant="accent" icon={<Zap />} disabled={tooExpensive} onClick={() => setConfirm(o)} data-testid="instant-buy">{tooExpensive ? "Hors limite" : "Acheter maintenant"}</Button>
                    ) : o.observed.url ? (
                      <a href={vintedCheckoutUrl(o.observed.url)} target="_blank" rel="noopener noreferrer" className={cn(buttonClass({ variant: "accent" }), "flex-1")} data-testid="buy-on-vinted"><ExternalLink aria-hidden />Acheter</a>
                    ) : null}
                    <Link to={`/app/radar/affaires/${o.id}`} className={buttonClass({ variant: "ghost" })}>Détail</Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {confirm ? (() => {
        const d = dealEconomics(confirm.observed, confirm.estimate.resalePriceCents, fees, confirm.estimate.expectedFeesCents);
        return (
          <Dialog open onClose={() => setConfirm(null)} title="Acheter maintenant ?" description={confirm.title} size="sm"
            footer={<><Button variant="ghost" onClick={() => setConfirm(null)}>Annuler</Button><Button variant="accent" icon={<ShoppingCart />} loading={buy.isPending} onClick={() => buy.mutate(confirm.id)} data-testid="instant-buy-confirm">Acheter {formatCents(d.totalCents)}</Button></>}>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <Figure label="Total (port et protection compris)" value={formatCents(d.totalCents)} />
              <Figure label="Bénéfice estimé" value={`${d.profitCents > 0 ? "+" : ""}${formatCents(d.profitCents)}`} tone={d.profitCents > 0 ? "text-success" : "text-danger"} />
            </dl>
            <Alert tone="info" className="mt-3">Selio Cloud l'achète dans les 30 secondes avec le porte-monnaie Vinted de votre compte Achat{auto.data?.account ? ` (${auto.data.account.label})` : ""}. Si votre banque demande une validation, vous la recevez sur votre téléphone. Limites : {formatCents(limits.maxItemCents)} par article, {formatCents(limits.dailyCapCents)} par jour.</Alert>
          </Dialog>
        );
      })() : null}
    </section>
  );
}

function Figure({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-md bg-surface-muted px-2 py-1.5">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className={cn("figure text-base text-text", tone)}>{value}</dd>
    </div>
  );
}

/**
 * « Acheter » (retour d'Elias : « au lieu de “aller sur Vinted”, mettre directement “acheter” ») : la page de paiement
 * de Vinted pour cette annonce, avec la carte, l'adresse et le mode de livraison enregistrés sur le compte. Adresse
 * d'annonce non reconnue : la page de l'annonce.
 */
export function vintedCheckoutUrl(itemUrl: string): string {
  try {
    const u = new URL(itemUrl);
    const id = /\/items\/(\d{1,20})/.exec(u.pathname)?.[1];
    if (!id || !/(^|\.)vinted\.[a-z.]+$/.test(u.hostname)) return itemUrl;
    return `${u.origin}/transaction/buy/new?source_screen=item&transaction%5Bitem_id%5D=${id}`;
  } catch {
    return itemUrl;
  }
}
