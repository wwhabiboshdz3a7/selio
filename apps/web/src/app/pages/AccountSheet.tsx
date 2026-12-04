import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CONNECTION_USAGE_LABELS, CONNECTOR_STATUS_LABELS, ITEM_STATUS_LABELS, type ConnectorStatus, type MarketplaceConnection } from "@selio/contracts";
import { daysOnline, inAccountScope, type AccountStats } from "@selio/domain";
import { Dialog, formatCents, formatDate, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../lib/data/provider";

/** Ce que veut dire chaque état d'un compte, en phrases simples (retour d'Ibrahim). */
export const STATUS_EXPLAINED: Record<ConnectorStatus, string> = {
  not_configured: "Le compte est créé dans Selio, mais pas encore relié : ouvrez Vinted avec l'extension Selio pour le relier.",
  ready: "Prêt : Selio attend que vous ouvriez Vinted dans le navigateur où l'extension Selio est installée.",
  connected: "Tout va bien : Selio voit ce compte et peut travailler avec.",
  degraded: "Selio voit le compte, mais une partie ne marche pas (par exemple la lecture des messages). Le détail est plus bas.",
  expired: "La connexion a expiré (Vinted vous a déconnecté) : reconnectez-vous à Vinted, Selio reprend tout seul.",
  disconnected: "Accès retiré : Selio n'utilise plus ce compte.",
  unsupported: "Ce type de compte n'est pas encore pris en charge.",
};

const SCOPES = [
  { key: "favorites", label: "Messages aux favoris" },
  { key: "negotiation", label: "Négociation IA" },
  { key: "followUps", label: "Relances" },
  { key: "stock", label: "Gestion de stock" },
] as const;

/**
 * Fiche d'un compte Vinted (retour d'Ibrahim §6) : toutes les informations utiles (état expliqué, comment il est
 * relié, ce que Selio fait avec, automatisations qui l'utilisent) et des analyses tirées de ses articles.
 */
export function AccountSheet({ account: c, stats, handle, onClose }: { account: MarketplaceConnection; stats: AccountStats | null; handle: string | null; onClose: () => void }) {
  const client = useClient();
  const session = useRequiredSession();
  const scopes = session.org.settings.automation.scopes;
  const items = useQuery({ queryKey: ["items", { sheet: c.id }], queryFn: () => client.listItems({ connectionId: c.id, pageSize: 200 }) });
  const list = items.data?.items ?? [];
  const now = new Date();
  const listed = list.filter((i) => i.status === "listed");
  const sold = list.filter((i) => i.status === "sold");
  const prices = listed.map((i) => i.listedPriceCents).filter((p): p is number => typeof p === "number");
  const avg = prices.length ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null;
  const sleeping = listed.filter((i) => (daysOnline(i, now) ?? 0) >= 30).length;
  const views = listed.reduce((a, i) => a + i.listingStats.views, 0);
  const favs = listed.reduce((a, i) => a + i.listingStats.favorites, 0);
  const brands = [...list.reduce((m, i) => (i.brand ? m.set(i.brand, (m.get(i.brand) ?? 0) + 1) : m), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const byStatus = [...list.reduce((m, i) => m.set(i.status, (m.get(i.status) ?? 0) + 1), new Map<string, number>())];
  const row = (label: string, value: ReactNode) => <div className="flex justify-between gap-3 py-1.5"><dt className="text-text-muted">{label}</dt><dd className="text-right font-medium text-text">{value}</dd></div>;

  return (
    <Dialog open onClose={onClose} size="lg" title={`Fiche du compte ${handle ? `@${handle}` : c.label}`} description="Tout ce que Selio sait de ce compte, et ce qu'il en fait.">
      <div className="grid gap-5 md:grid-cols-2" data-testid="account-sheet">
        <section>
          <h3 className="text-sm font-bold text-text">Identité et connexion</h3>
          <dl className="mt-1 divide-y divide-border text-sm">
            {row("Pseudo Vinted", handle ? `@${handle}` : "pas encore détecté")}
            {row("Nom dans Selio", c.label)}
            {row("Catégorie", `${CONNECTION_USAGE_LABELS[c.usage]}${c.usage === "personal" ? " (jamais d'automatisation)" : ""}`)}
            {row("Relié par", c.transport === "extension" ? "l'extension Selio (votre navigateur)" : c.transport === "simulator" ? "démonstration" : c.transport === "manual" ? "saisie à la main" : "le serveur Selio")}
            {row("État", CONNECTOR_STATUS_LABELS[c.status])}
            {row("Ajouté le", formatDate(c.createdAt))}
            {row("Dernière synchronisation", c.lastSyncAt ? formatRelative(c.lastSyncAt) : "jamais")}
            {row("Dernier test", c.lastTestAt ? formatRelative(c.lastTestAt) : "jamais")}
          </dl>
          <p className="mt-2 rounded-md bg-surface-muted p-2 text-sm text-text-muted">{STATUS_EXPLAINED[c.status]}</p>
          {c.lastError ? <p className="mt-2 text-sm text-danger">Dernière erreur : {c.lastError}</p> : null}
        </section>
        <section>
          <h3 className="text-sm font-bold text-text">Automatisations qui utilisent ce compte</h3>
          <ul className="mt-1 divide-y divide-border text-sm">
            {SCOPES.map((s) => {
              const on = c.usage === "sale" && inAccountScope(scopes[s.key], c.id);
              return <li key={s.key} className="flex justify-between py-1.5"><span className="text-text-muted">{s.label}</span><span className={on ? "font-medium text-success" : "text-text-muted"}>{on ? "Oui" : "Non"}</span></li>;
            })}
            <li className="flex justify-between py-1.5"><span className="text-text-muted">Achat (Selio Bot)</span><span className={c.usage === "purchase" ? "font-medium text-success" : "text-text-muted"}>{c.usage === "purchase" ? "Oui" : "Non"}</span></li>
          </ul>
          <h3 className="mt-4 text-sm font-bold text-text">Ce mois-ci</h3>
          <dl className="mt-1 divide-y divide-border text-sm">
            {row("Ventes", stats ? `${stats.salesThisMonth}${stats.revenueThisMonthCents ? ` · ${formatCents(stats.revenueThisMonthCents)}` : ""}` : "…")}
            {row("Conversations ouvertes", stats ? stats.openConversations : "…")}
            {c.usage === "purchase" ? row("Achats", stats ? `${stats.purchases} · ${formatCents(stats.purchasesSpentCents)}` : "…") : null}
          </dl>
        </section>
        <section className="md:col-span-2" data-testid="account-analyses">
          <h3 className="text-sm font-bold text-text">Analyses de ses articles</h3>
          {items.isLoading ? <p className="text-sm text-text-muted">Calcul…</p> : list.length === 0 ? <p className="text-sm text-text-muted">Aucun article relevé sur ce compte pour l'instant : ouvrez votre dressing Vinted avec l'extension, Selio enregistre les annonces.</p> : (
            <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                ["En ligne", String(listed.length)],
                ["Vendus (relevés)", String(sold.length)],
                ["Prix moyen en ligne", avg !== null ? formatCents(avg) : "—"],
                ["En ligne depuis 30 j +", `${sleeping}${listed.length ? ` (${Math.round((sleeping / listed.length) * 100)} %)` : ""}`],
                ["Vues (en ligne)", String(views)],
                ["Favoris (en ligne)", String(favs)],
                ["Favoris pour 100 vues", views ? (Math.round((favs / views) * 1000) / 10).toString().replace(".", ",") : "—"],
                ["Marques principales", brands.length ? brands.map(([b]) => b).join(", ") : "—"],
              ].map(([k, v]) => <div key={k} className="rounded-md bg-surface-muted px-3 py-2"><dt className="text-xs text-text-muted">{k}</dt><dd className="num truncate text-base font-semibold text-text" title={v}>{v}</dd></div>)}
            </dl>
          )}
          {byStatus.length ? <p className="mt-2 text-xs text-text-muted">Répartition : {byStatus.map(([s, n]) => `${ITEM_STATUS_LABELS[s as keyof typeof ITEM_STATUS_LABELS] ?? s} ${n}`).join(" · ")}{(items.data?.total ?? 0) > list.length ? ` (200 premiers sur ${items.data?.total})` : ""}.</p> : null}
        </section>
      </div>
    </Dialog>
  );
}
