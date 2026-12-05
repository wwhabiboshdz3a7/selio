import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { RefreshCw, Repeat } from "lucide-react";
import { SALES_CHANNEL_LABELS, SALES_CHANNELS, SALES_CHANNEL_SYNC_NOTES, needsSellerAction } from "@selio/contracts";
import { can } from "@selio/domain";
import { Alert, Button, Card, ComingSoon, EmptyState, PageHeader, Tag, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { LISTING_INV, ListingRow } from "../components/channels";

/**
 * Selio Manager › Synchronisation du stock (D67) : annonces à retirer après une vente sur une autre plateforme
 * (à la main, en attente, en file, en échec) et dernières synchronisations. Rien n'est remis en vente tout seul.
 *
 * Vente multi-plateforme (Leboncoin, Etsy, eBay…) : « Bientôt disponible ». Sans annonce liée, la page le dit et
 * s'arrête là ; avec des annonces déjà liées (bêta), elles restent visibles pour ne rien perdre.
 */
export default function StockSync() {
  const client = useClient();
  const session = useRequiredSession();
  const q = useQuery({ queryKey: ["stock-sync"], queryFn: () => client.getStockSync() });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  const canWrite = can(session.role, "items.write");
  const retry = useAppMutation(() => client.dispatchStockSync(), { invalidate: LISTING_INV, success: (r) => (r.queuedCloud || r.apiDone ? `${r.queuedCloud + r.apiDone} retrait(s) relancé(s)` : "Rien de nouveau : les conditions n'ont pas changé") });
  const conn = (id: string | null) => (id ? connections.data?.find((c) => c.id === id) ?? null : null);
  return (
    <>
      <PageHeader
        title="Synchronisation du stock"
        description="Un article vendu sur une plateforme est retiré des autres, comme des dates réservées sur un site de location se bloquent partout. Ce qui ne peut pas être retiré automatiquement vous attend ici, avec le lien."
        actions={canWrite && (q.data?.pending.length ?? 0) > 0 ? <Button variant="secondary" icon={<RefreshCw />} onClick={() => retry.mutate(undefined)} loading={retry.isPending}>Relancer maintenant</Button> : undefined}
      />
      <QueryBoundary query={q}>
        {(d) => {
          if (d.pending.length === 0 && d.recent.length === 0) {
            return <ComingSoon title="Vendre sur plusieurs plateformes" description="Mettre le même article sur Leboncoin, Etsy ou eBay, et le retirer partout dès qu'il se vend. Pour l'instant, Selio gère vos ventes Vinted." />;
          }
          const manual = d.pending.filter(needsSellerAction);
          const auto = d.pending.filter((l) => !needsSellerAction(l));
          return (
            <div className="flex flex-col gap-6">
              {!d.heavyActionsEnabled ? <Alert tone="info">Selio ne retire pas vos annonces Vinted à votre place : quand un article est vendu ailleurs, son annonce Vinted vous attend ici avec le lien. Retirez-la sur Vinted, puis marquez-la comme retirée.</Alert> : null}
              <Card>
                <h2 className="mb-1 text-md font-semibold">À retirer manuellement <span className="num font-normal text-text-muted">{manual.length}</span></h2>
                <p className="mb-2 text-sm text-text-muted">Ouvrez le lien, retirez ou désactivez l'annonce sur la plateforme, puis cliquez « C'est fait ».</p>
                {manual.length === 0 ? <EmptyState icon={<Repeat />} title="Rien à retirer" description="Toutes vos annonces sont à jour sur chaque plateforme." /> : (
                  <ul className="divide-y divide-border">{manual.map((l) => <ListingRow key={l.id} listing={l} connection={conn(l.connectionId)} itemSold canWrite={canWrite} itemTitle={l.itemTitle} />)}</ul>
                )}
              </Card>
              {auto.length ? (
                <Card>
                  <h2 className="mb-2 text-md font-semibold">Retraits automatiques en cours <span className="num font-normal text-text-muted">{auto.length}</span></h2>
                  <ul className="divide-y divide-border">{auto.map((l) => <ListingRow key={l.id} listing={l} connection={conn(l.connectionId)} itemSold canWrite={canWrite} itemTitle={l.itemTitle} />)}</ul>
                </Card>
              ) : null}
              <Card>
                <h2 className="mb-2 text-md font-semibold">Dernières synchronisations</h2>
                {d.recent.length === 0 ? <p className="text-sm text-text-muted">Aucune vente synchronisée pour l'instant.</p> : (
                  <ul className="divide-y divide-border">
                    {d.recent.map((e) => {
                      const n = e.removals.cloud + e.removals.api + e.removals.manual;
                      return (
                        <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                          <Link to={`/app/items/${e.itemId}`} className="min-w-0 font-medium hover:text-accent">{e.itemTitle}</Link>
                          <span className="flex items-center gap-2 text-text-muted">{e.soldChannel ? <Tag>Vendu sur {SALES_CHANNEL_LABELS[e.soldChannel]}</Tag> : null}<span className="num">{n} annonce{n > 1 ? "s" : ""} à retirer · {formatRelative(e.createdAt)}</span></span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </Card>
              <Card>
                <h2 className="mb-2 text-md font-semibold">Ce que Selio fait sur chaque plateforme</h2>
                <dl className="flex flex-col gap-2 text-sm">
                  {SALES_CHANNELS.map((c) => <div key={c} className="flex flex-col gap-0.5 sm:flex-row sm:gap-3"><dt className="w-40 shrink-0 font-medium text-text">{SALES_CHANNEL_LABELS[c]}</dt><dd className="text-text-muted">{SALES_CHANNEL_SYNC_NOTES[c]}</dd></div>)}
                </dl>
                {!d.etsyApiConfigured ? <p className="mt-3 text-xs text-text-muted">API Etsy non configurée sur ce serveur : les retraits Etsy sont des tâches manuelles.</p> : null}
              </Card>
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}
