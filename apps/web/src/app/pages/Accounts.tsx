import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Copy, Ellipsis, KeyRound, Pencil, Plus, Puzzle, RefreshCw, ShieldCheck, ShoppingBag, Store, Trash2, Unplug, UserRound } from "lucide-react";
import { CAPABILITY_LABELS, CONNECTION_USAGE_DESCRIPTIONS, CONNECTION_USAGE_LABELS, CONNECTION_USAGES, SALES_CHANNELS, SALES_CHANNEL_LABELS, SALES_CHANNEL_SYNC_NOTES, channelOfProvider, type Capability, type ConnectionListingCount, type ConnectionUsage, type ExtensionToken, type MarketplaceConnection, type Provider, type SalesChannel } from "@selio/contracts";
import { can, countByUsage, resolvePurchaseAccount, type AccountStats } from "@selio/domain";
import { Alert, Avatar, Button, ConfirmDialog, Dialog, EmptyState, Field, IconButton, Input, Menu, PageHeader, Segmented, Select, StatusBadge, Table, TableWrap, Tabs, Tag, Td, Th, Tr, cn, formatCents, formatDateTime, formatRelative, useToast } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../lib/data/provider";
import { ConnectorStatusBadge, QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { ExtensionInstallGuide } from "../components/extension-setup";

type Filter = ConnectionUsage | "all";
type PlatformFilter = SalesChannel | "all";

/** Fournisseur de connexion d'une plateforme (Vinted par l'extension ; Etsy par l'API officielle ; les autres en manuel). */
const PROVIDER_OF: Record<SalesChannel, Provider> = { vinted: "vinted", leboncoin: "leboncoin", etsy: "etsy", vestiaire: "vestiaire", ebay: "ebay" };
const platformOf = (c: Pick<MarketplaceConnection, "provider">): SalesChannel => channelOfProvider(c.provider);
const fromPlatformSlug = (s: string | null): PlatformFilter => (SALES_CHANNELS as readonly string[]).includes(s ?? "") ? (s as SalesChannel) : "all";
/** Comment le compte est relié, en clair. */
function accountTransportLabel(c: MarketplaceConnection): string {
  if (c.provider === "demo") return "Simulateur, aucune action réelle";
  if (c.provider === "etsy") return "Etsy, API officielle";
  if (c.transport === "manual") return `${SALES_CHANNEL_LABELS[platformOf(c)]}, canal manuel`;
  if (c.provider === "vinted_pro") return "Vinted Pro, API officielle";
  return "Vinted, via l'extension";
}

/** Catégorie dans l'adresse (?categorie=vente) : un onglet se partage et survit au rechargement. */
const SLUGS: Record<ConnectionUsage, string> = { sale: "vente", purchase: "achat", personal: "perso" };
const fromSlug = (s: string | null): Filter => (Object.entries(SLUGS).find(([, v]) => v === s)?.[0] as ConnectionUsage | undefined) ?? "all";

const USAGE_ICON: Record<ConnectionUsage, ReactNode> = { sale: <Store />, purchase: <ShoppingBag />, personal: <UserRound /> };
const EMPTY_HINT: Record<ConnectionUsage, string> = {
  sale: "Ajoutez le compte Vinted sur lequel vous publiez : le générateur, le dressing et la messagerie s'en serviront.",
  purchase: "Ajoutez le compte avec lequel vous achetez : l'achat auto et « À valider » sauront quel compte utiliser.",
  personal: "Un compte perso reste visible ici sans jamais être utilisé par les automatisations.",
};

const INV = ["connections", "connection-stats", "overview", "usage"];

const handleOf = (c: MarketplaceConnection): string | null => (typeof c.config.displayHandle === "string" && c.config.displayHandle ? c.config.displayHandle : null);

export default function Accounts() {
  const client = useClient();
  const { mode } = useData();
  const session = useRequiredSession();
  const [params, setParams] = useSearchParams();
  const filter = fromSlug(params.get("categorie"));
  const platform = fromPlatformSlug(params.get("plateforme"));
  const listingCounts = useQuery({ queryKey: ["listing-counts"], queryFn: () => client.getListingCounts() });
  const { toast } = useToast();
  // Retour de la liaison Etsy (OAuth) : message clair, puis l'adresse est nettoyée.
  useEffect(() => {
    const etsy = params.get("etsy");
    if (!etsy) return;
    toast(etsy === "ok" ? { tone: "success", title: "Boutique Etsy reliée", description: "Selio pourra désactiver une annonce Etsy quand l'article est vendu ailleurs." } : { tone: "danger", title: "Liaison Etsy non faite", description: etsy === "refuse" ? "Vous avez refusé l'accès sur Etsy." : "Etsy n'a pas confirmé la liaison : recommencez depuis le compte Etsy." });
    const next = new URLSearchParams(params);
    next.delete("etsy");
    setParams(next, { replace: true });
  }, [params, setParams, toast]);
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  const stats = useQuery({ queryKey: ["connection-stats"], queryFn: () => client.getConnectionStats() });
  const usage = useQuery({ queryKey: ["usage"], queryFn: () => client.getUsage() });
  const [adding, setAdding] = useState<ConnectionUsage | null>(null);
  const manage = can(session.role, "connections.manage");

  // Lien direct « ajouter un compte » (par exemple depuis l'achat auto) : ?ajouter=1.
  useEffect(() => {
    if (params.get("ajouter") !== "1") return;
    if (manage) setAdding(filter === "all" ? "sale" : filter);
    const next = new URLSearchParams(params);
    next.delete("ajouter");
    setParams(next, { replace: true });
  }, [params, setParams, filter, manage]);

  const setFilter = (f: Filter) => {
    const next = new URLSearchParams(params);
    if (f === "all") next.delete("categorie");
    else next.set("categorie", SLUGS[f]);
    setParams(next, { replace: true });
  };

  const allAccounts = connections.data ?? [];
  const list = platform === "all" ? allAccounts : allAccounts.filter((c) => platformOf(c) === platform);
  const counts = countByUsage(list);
  const setPlatform = (p: PlatformFilter) => {
    const next = new URLSearchParams(params);
    if (p === "all") next.delete("plateforme");
    else next.set("plateforme", p);
    setParams(next, { replace: true });
  };
  const listingsOf = (id: string) => listingCounts.data?.find((x) => x.connectionId === id) ?? null;
  const statOf = (id: string) => stats.data?.find((s) => s.connectionId === id) ?? null;
  const autoBuyAccount = resolvePurchaseAccount(allAccounts, session.org.settings.autoBuy.connectionId);
  const quota = usage.data ? { used: usage.data.connectionsCount, max: usage.data.quotas.connections } : null;

  return (
    <>
      <PageHeader
        title="Comptes"
        description="Vos comptes par plateforme (Vinted, Leboncoin, Etsy…) : Selio centralise vos annonces et, quand un article est vendu quelque part, le retire des autres. Sur Vinted, dites aussi à quoi sert chaque compte : vendre, acheter ou usage perso."
        actions={manage ? <Button icon={<Plus />} onClick={() => setAdding(filter === "all" ? "sale" : filter)}>Ajouter un compte</Button> : null}
      />
      <p className="-mt-2 mb-5 flex items-start gap-2 text-sm text-text-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        <span>Vinted ne propose pas de connexion officielle pour les outils tiers : Selio passe par son extension, dans le navigateur où vous êtes déjà connecté à Vinted, sans jamais demander ni stocker votre mot de passe.</span>
      </p>

      {connections.data ? <InstallGuideSection firstTime={!connections.data.some((c) => c.provider === "vinted" && c.status === "connected")} /> : null}

      <Tabs
        ariaLabel="Plateformes"
        value={platform}
        onChange={setPlatform}
        className="mb-3"
        items={[
          { value: "all", label: "Toutes les plateformes", count: allAccounts.length },
          ...SALES_CHANNELS.map((p) => ({ value: p, label: SALES_CHANNEL_LABELS[p], count: allAccounts.filter((c) => platformOf(c) === p).length })),
        ]}
      />
      {platform !== "all" ? <p className="mb-4 text-sm text-text-muted">{SALES_CHANNEL_SYNC_NOTES[platform]} <Link to="/app/stock-sync" className="font-medium text-accent underline-offset-2 hover:underline">Synchronisation du stock</Link></p> : null}

      <Tabs
        ariaLabel="Catégories de comptes"
        value={filter}
        onChange={setFilter}
        className="mb-5"
        items={[
          { value: "all", label: "Tous", count: counts.all },
          ...CONNECTION_USAGES.map((u) => ({ value: u, label: CONNECTION_USAGE_LABELS[u], count: counts[u] })),
        ]}
      />

      <QueryBoundary query={connections}>
        {(fetched) => { const all = platform === "all" ? fetched : fetched.filter((c) => platformOf(c) === platform); return filter === "all" ? (
          <div className="flex flex-col gap-8">
            {CONNECTION_USAGES.map((u) => {
              const group = all.filter((c) => c.usage === u);
              return (
                <section key={u} aria-labelledby={`groupe-${u}`}>
                  <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 id={`groupe-${u}`} className="text-md font-semibold">{CONNECTION_USAGE_LABELS[u]} <span className="num font-normal text-text-muted">{group.length}</span></h2>
                    <p className="text-sm text-text-muted">{CONNECTION_USAGE_DESCRIPTIONS[u]}</p>
                  </div>
                  {group.length === 0 ? (
                    <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border-strong p-4 text-sm text-text-muted sm:flex-row sm:items-center sm:justify-between">
                      <span>{EMPTY_HINT[u]}</span>
                      {manage ? <Button size="sm" variant="secondary" icon={<Plus />} onClick={() => setAdding(u)}>Ajouter un compte {CONNECTION_USAGE_LABELS[u]}</Button> : null}
                    </div>
                  ) : (
                    <AccountGrid accounts={group} statOf={statOf} listingsOf={listingsOf} manage={manage} autoBuyAccountId={autoBuyAccount?.id ?? null} />
                  )}
                </section>
              );
            })}
          </div>
        ) : (
          <>
            <p className="mb-4 flex items-center gap-2 text-sm text-text-muted [&>svg]:size-4">{USAGE_ICON[filter]}{CONNECTION_USAGE_DESCRIPTIONS[filter]}</p>
            {all.filter((c) => c.usage === filter).length === 0 ? (
              <EmptyState icon={USAGE_ICON[filter]} title={`Aucun compte ${CONNECTION_USAGE_LABELS[filter]}`} description={EMPTY_HINT[filter]} action={manage ? <Button icon={<Plus />} onClick={() => setAdding(filter)}>Ajouter un compte {CONNECTION_USAGE_LABELS[filter]}</Button> : undefined} />
            ) : (
              <AccountGrid accounts={all.filter((c) => c.usage === filter)} statOf={statOf} listingsOf={listingsOf} manage={manage} autoBuyAccountId={autoBuyAccount?.id ?? null} />
            )}
          </>
        ); }}
      </QueryBoundary>

      {quota ? <p className="num mt-6 text-xs text-text-muted">{quota.used} compte{quota.used > 1 ? "s" : ""} connecté{quota.used > 1 ? "s" : ""} sur {quota.max} inclus dans votre abonnement (les canaux manuels Leboncoin, Vestiaire Collective et eBay ne comptent pas) · <Link to="/app/settings/billing" className="underline-offset-2 hover:text-text hover:underline">voir l'abonnement</Link>.{mode === "demo" ? " Le simulateur de démonstration n'est pas compté." : ""}</p> : null}
      {manage && connections.data && !connections.data.some((c) => c.provider === "demo") ? <SimulatorShortcut /> : null}

      <ExtensionLink />

      {adding ? <AddAccountDialog initialUsage={adding} initialPlatform={platform === "all" ? "vinted" : platform} quota={quota} onClose={() => setAdding(null)} /> : null}
    </>
  );
}

function AccountGrid({ accounts, statOf, listingsOf, manage, autoBuyAccountId }: { accounts: MarketplaceConnection[]; statOf: (id: string) => AccountStats | null; listingsOf: (id: string) => ConnectionListingCount | null; manage: boolean; autoBuyAccountId: string | null }) {
  // Les vrais comptes d'abord, le simulateur ensuite ; ordre d'ajout conservé à l'intérieur.
  const sorted = [...accounts].sort((a, b) => Number(a.provider === "demo") - Number(b.provider === "demo"));
  return (
    <ul className="grid gap-4 lg:grid-cols-2">
      {sorted.map((c) => <li key={c.id} className="min-w-0"><AccountCard account={c} stats={statOf(c.id)} listings={listingsOf(c.id)} manage={manage} usedByAutoBuy={c.id === autoBuyAccountId} /></li>)}
    </ul>
  );
}

function AccountCard({ account: c, stats, listings, manage, usedByAutoBuy }: { account: MarketplaceConnection; stats: AccountStats | null; listings: ConnectionListingCount | null; manage: boolean; usedByAutoBuy: boolean }) {
  const client = useClient();
  const { toast } = useToast();
  const [testResult, setTestResult] = useState<{ message: string; ok: boolean; simulated: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const handle = handleOf(c);
  const extension = c.transport === "extension";
  const setUsage = useAppMutation((usage: ConnectionUsage) => client.updateConnection(c.id, { usage }), {
    invalidate: INV,
    success: (r) => r.usage === "personal" ? `« ${r.label} » classé en Perso : aucune automatisation ne l'utilisera` : `« ${r.label} » classé en ${CONNECTION_USAGE_LABELS[r.usage]}`,
  });
  const test = useAppMutation(() => client.testConnection(c.id), { invalidate: INV, onSuccess: (r) => setTestResult({ message: r.message, ok: r.ok, simulated: r.simulated }) });
  const sync = useAppMutation(() => client.syncConnection(c.id), { invalidate: [...INV, "conversations", "nav-counts"], success: (r) => `${r.conversations} conversation(s) synchronisée(s)${r.simulated ? " (simulation)" : ""}` });
  const disconnect = useAppMutation(() => client.disconnectConnection(c.id), { invalidate: INV, success: "Accès révoqué", onSuccess: () => setRevoking(false) });
  const remove = useAppMutation(() => client.deleteConnection(c.id), { invalidate: [...INV, "items"], success: "Compte supprimé", onSuccess: () => setRemoving(false) });
  const usable = c.status === "connected" || c.status === "degraded";
  const vinted = platformOf(c) === "vinted";
  const etsyLink = useAppMutation(() => client.etsyAuthorize(c.id), { onSuccess: (r) => { window.location.assign(r.url); } });
  const onSync = () => {
    // Un compte relié par l'extension se synchronise depuis le navigateur, pas depuis le serveur.
    if (extension) toast({ tone: "info", title: "Synchronisation par l'extension", description: "Ouvrez Vinted dans votre navigateur avec l'extension Selio active : les annonces et conversations visibles sont relevées automatiquement." });
    else sync.mutate(undefined);
  };

  return (
    <article className={cn("card flex h-full flex-col gap-4 p-4 md:p-5", c.status === "disconnected" && "opacity-75")} aria-label={`Compte ${handle ? `@${handle}` : c.label}`}>
      <div className="flex items-start gap-3">
        <Avatar name={handle ?? c.label} size={40} className="max-sm:hidden" />
        <div className="min-w-0 flex-1">
          <h3 className="text-md leading-snug font-semibold [overflow-wrap:anywhere] text-text">{handle ? `@${handle}` : c.label}</h3>
          <p className="text-xs text-text-muted">{[handle ? c.label : null, accountTransportLabel(c)].filter(Boolean).join(" · ")}</p>
        </div>
        <ConnectorStatusBadge status={c.status} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Tag>{SALES_CHANNEL_LABELS[platformOf(c)]}</Tag>
        {!vinted ? <Tag accent>{CONNECTION_USAGE_LABELS.sale}</Tag> : manage ? (
          <Segmented ariaLabel={`Catégorie du compte ${c.label}`} size="sm" value={c.usage} onChange={(u) => { if (u !== c.usage) setUsage.mutate(u); }} items={CONNECTION_USAGES.map((u) => ({ value: u, label: CONNECTION_USAGE_LABELS[u] }))} />
        ) : <Tag accent>{CONNECTION_USAGE_LABELS[c.usage]}</Tag>}
        {usedByAutoBuy ? <Tag accent>Utilisé par l'achat auto</Tag> : null}
      </div>

      {vinted ? <AccountNumbers account={c} stats={stats} usedByAutoBuy={usedByAutoBuy} /> : null}
      <p className="num text-xs text-text-muted" data-testid="listing-count">
        Annonces liées : <span className="font-medium text-text">{listings ? listings.total : 0}</span>
        {listings && listings.active ? ` · ${listings.active} en ligne` : ""}
        {listings && listings.pendingRemoval ? <> · <Link to="/app/stock-sync" className="font-medium text-warning underline-offset-2 hover:underline">{listings.pendingRemoval} à retirer</Link></> : null}
      </p>
      {vinted ? <CapabilitySummary account={c} /> : <p className="text-xs leading-relaxed text-text-muted">{SALES_CHANNEL_SYNC_NOTES[platformOf(c)]}</p>}

      <div className="flex flex-col gap-1 text-xs text-text-muted">
        <p className="num">Dernière synchro : {c.lastSyncAt ? formatRelative(c.lastSyncAt) : "jamais"} · dernier test : {c.lastTestAt ? formatRelative(c.lastTestAt) : "jamais"}</p>
        {c.status === "ready" && vinted ? <p>En attente de l'extension : ouvrez Vinted dans le navigateur où l'extension Selio est reliée (voir « Installer l'extension Selio, pas à pas » plus haut).</p> : null}
        {c.status === "disconnected" ? <p>Accès révoqué : supprimez ce compte ou ajoutez-le à nouveau pour le reconnecter.</p> : null}
        {c.lastError ? <p className="text-danger">{c.lastError}</p> : null}
      </div>
      {testResult ? <Alert tone={testResult.ok ? "success" : "warning"}>{testResult.message}{testResult.simulated ? " (simulation)" : ""}</Alert> : null}

      {manage ? (
        <div className="mt-auto flex items-center gap-2 border-t border-border pt-3">
          <Button size="sm" variant="secondary" onClick={() => test.mutate(undefined)} loading={test.isPending}>Tester</Button>
          {vinted ? <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={onSync} loading={sync.isPending} disabled={!usable}>Synchroniser</Button> : null}
          {c.provider === "etsy" ? <Button size="sm" variant={c.status === "connected" ? "secondary" : "primary"} onClick={() => etsyLink.mutate(undefined)} loading={etsyLink.isPending}>{c.status === "connected" ? "Relier à nouveau" : "Relier à Etsy"}</Button> : null}
          <div className="ml-auto">
            <Menu
              trigger={({ toggle, open, id }) => <IconButton label={`Plus d'actions pour ${c.label}`} size="sm" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-controls={id}><Ellipsis /></IconButton>}
              items={[
                { label: "Modifier le nom ou le pseudo", icon: <Pencil />, onSelect: () => setEditing(true) },
                { label: "Révoquer l'accès", icon: <Unplug />, onSelect: () => setRevoking(true), disabled: c.status === "disconnected" },
                { label: "Supprimer", icon: <Trash2 />, onSelect: () => setRemoving(true), danger: true },
              ]}
            />
          </div>
        </div>
      ) : null}

      {editing ? <EditAccountDialog account={c} onClose={() => setEditing(false)} /> : null}
      <ConfirmDialog open={revoking} onClose={() => setRevoking(false)} onConfirm={() => disconnect.mutate(undefined)} loading={disconnect.isPending} title={`Révoquer l'accès de « ${c.label} » ?`} description="Selio cesse d'utiliser ce compte et efface les secrets éventuels. Les articles et conversations liés sont conservés." confirmLabel="Révoquer" />
      <ConfirmDialog open={removing} onClose={() => setRemoving(false)} onConfirm={() => remove.mutate(undefined)} loading={remove.isPending} danger title={`Supprimer « ${c.label} » ?`} description="Les articles et conversations liés restent, sans compte associé. Les secrets éventuels sont détruits." confirmLabel="Supprimer" />
    </article>
  );
}

/** Chiffres utiles selon la catégorie du compte. */
function AccountNumbers({ account: c, stats, usedByAutoBuy }: { account: MarketplaceConnection; stats: AccountStats | null; usedByAutoBuy: boolean }) {
  const v = (n: number | undefined) => (stats ? n ?? 0 : "…");
  const sales = stats ? `${stats.salesThisMonth}${stats.revenueThisMonthCents ? ` · ${formatCents(stats.revenueThisMonthCents)}` : ""}` : "…";
  const items: { label: string; value: ReactNode }[] =
    c.usage === "purchase"
      ? [
          { label: "Achats (simulés)", value: v(stats?.purchases) },
          { label: "Montant", value: stats ? formatCents(stats.purchasesSpentCents) : "…" },
          { label: "Achat auto", value: usedByAutoBuy ? "Ce compte" : "Non" },
        ]
      : [
          { label: "En ligne", value: v(stats?.listedItems) },
          { label: "Ventes du mois", value: sales },
          c.usage === "personal" ? { label: "Automatisations", value: "Jamais" } : { label: "Conversations", value: v(stats?.openConversations) },
        ];
  return (
    <dl className="grid grid-cols-3 gap-3 rounded-md bg-surface-muted px-3 py-2.5">
      {items.map((it) => (
        <div key={it.label} className="flex min-w-0 flex-col justify-between gap-0.5">
          <dt className="text-xs leading-tight text-text-muted">{it.label}</dt>
          <dd className="num truncate text-base font-medium text-text">{it.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Ce que Selio fait avec le compte, en phrases (le détail technique de chaque capacité est au survol). */
const CAP_PHRASE: Record<Capability, string> = {
  read_items: "lire les annonces",
  read_conversations: "lire les conversations",
  prepare_message: "préparer les réponses",
  send_message: "envoyer les messages à votre place",
  sync_orders: "synchroniser les commandes",
  shipping_document: "créer le bordereau",
};

function Phrases({ caps, last }: { caps: MarketplaceConnection["capabilities"]; last: "et" | "ni" }) {
  return (
    <>
      {caps.map((x, i) => (
        <span key={x.capability}>
          {i === 0 ? "" : i === caps.length - 1 ? ` ${last} ` : ", "}
          <span title={x.note ? `${CAPABILITY_LABELS[x.capability]} : ${x.note}` : CAPABILITY_LABELS[x.capability]}>{CAP_PHRASE[x.capability]}</span>
        </span>
      ))}
    </>
  );
}

/** Capacités en clair : ce qui marche, ce qui est en test, ce que Selio ne fait pas. */
function CapabilitySummary({ account: c }: { account: MarketplaceConnection }) {
  const available = c.capabilities.filter((x) => x.state === "available");
  const experimental = c.capabilities.filter((x) => x.state === "experimental");
  const unavailable = c.capabilities.filter((x) => x.state === "unavailable");
  if (c.capabilities.length === 0) return null;
  return (
    <div className="flex flex-col gap-1 text-xs leading-relaxed text-text-muted">
      {available.length ? <p><span className="font-medium text-text">Peut</span> <Phrases caps={available} last="et" />{c.provider === "demo" ? ", le tout en simulation" : ""}.</p> : null}
      {experimental.length ? <p><span className="font-medium text-text">En test</span> (non vérifié en réel) : <Phrases caps={experimental} last="et" />.</p> : null}
      {unavailable.length ? <p><span className="font-medium text-text">Ne peut pas</span> <Phrases caps={unavailable} last="ni" /> : vous gardez la main dans Vinted.</p> : null}
    </div>
  );
}

function UsageChoice({ value, onChange }: { value: ConnectionUsage; onChange: (u: ConnectionUsage) => void }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1.5 text-sm font-medium text-text">Catégorie</legend>
      {CONNECTION_USAGES.map((u) => (
        <label key={u} className={cn("flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors", value === u ? "border-accent bg-accent-soft" : "border-border hover:bg-surface-muted")}>
          <input type="radio" name="usage" value={u} checked={value === u} onChange={() => onChange(u)} className="mt-1 accent-[var(--accent)]" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-text">{CONNECTION_USAGE_LABELS[u]}</span>
            <span className="block text-xs text-text-muted">{CONNECTION_USAGE_DESCRIPTIONS[u]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const normalizeHandle = (v: string) => v.trim().replace(/^@+/, "");
const HANDLE_RE = /^[^\s<>"'`]{1,60}$/;

function AddAccountDialog({ initialUsage, initialPlatform, quota, onClose }: { initialUsage: ConnectionUsage; initialPlatform: SalesChannel; quota: { used: number; max: number } | null; onClose: () => void }) {
  const [platform, setPlatform] = useState<SalesChannel>(initialPlatform);
  if (platform !== "vinted") return <AddChannelAccountDialog platform={platform} onPlatform={setPlatform} quota={quota} onClose={onClose} />;
  return <AddVintedAccountDialog initialUsage={initialUsage} quota={quota} onClose={onClose} onPlatform={setPlatform} />;
}

function PlatformChoice({ value, onChange }: { value: SalesChannel; onChange: (p: SalesChannel) => void }) {
  return (
    <Field label="Plateforme">
      {(p) => <Select id={p.id} value={value} onChange={(e) => onChange(e.target.value as SalesChannel)}>{SALES_CHANNELS.map((c) => <option key={c} value={c}>{SALES_CHANNEL_LABELS[c]}</option>)}</Select>}
    </Field>
  );
}

/** Compte d'une autre plateforme : Etsy (API officielle, à relier ensuite) ou canal manuel (simple étiquette). */
function AddChannelAccountDialog({ platform, onPlatform, quota, onClose }: { platform: SalesChannel; onPlatform: (p: SalesChannel) => void; quota: { used: number; max: number } | null; onClose: () => void }) {
  const client = useClient();
  const [label, setLabel] = useState("");
  const etsy = platform === "etsy";
  const full = etsy && quota !== null && quota.used >= quota.max;
  const create = useAppMutation(() => client.createConnection({ provider: PROVIDER_OF[platform], label: label.trim() || SALES_CHANNEL_LABELS[platform], usage: "sale" }), {
    invalidate: INV,
    success: etsy ? "Compte Etsy ajouté : reliez votre boutique avec « Relier à Etsy »" : `Compte ${SALES_CHANNEL_LABELS[platform]} ajouté`,
    onSuccess: onClose,
  });
  return (
    <Dialog open onClose={onClose} title={`Ajouter un compte ${SALES_CHANNEL_LABELS[platform]}`} description={SALES_CHANNEL_SYNC_NOTES[platform]} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button onClick={() => create.mutate(undefined)} loading={create.isPending} disabled={full}>Ajouter le compte</Button></>}>
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!full) create.mutate(undefined); }}>
        <PlatformChoice value={platform} onChange={onPlatform} />
        <Field label="Nom interne" hint="Visible seulement dans Selio, pour vous et votre équipe.">
          {(p) => <Input id={p.id} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={`ex. Boutique ${SALES_CHANNEL_LABELS[platform]}`} maxLength={80} autoFocus />}
        </Field>
        <p className="text-xs text-text-muted">{etsy ? "Aucun mot de passe : vous autoriserez Selio sur Etsy (OAuth), qui ne pourra que lire et désactiver vos annonces." : "Aucune connexion ni mot de passe : ce compte sert à ranger vos annonces et à préparer les retraits à faire vous-même."}</p>
        {full ? <Alert tone="warning" title="Quota de comptes atteint">Votre abonnement inclut {quota?.max} compte(s) connecté(s).</Alert> : null}
      </form>
    </Dialog>
  );
}

function AddVintedAccountDialog({ initialUsage, quota, onClose, onPlatform }: { initialUsage: ConnectionUsage; quota: { used: number; max: number } | null; onClose: () => void; onPlatform: (p: SalesChannel) => void }) {
  const client = useClient();
  const [handle, setHandle] = useState("");
  const [label, setLabel] = useState("");
  const [usage, setUsage] = useState<ConnectionUsage>(initialUsage);
  const [touched, setTouched] = useState(false);
  const h = normalizeHandle(handle);
  const handleError = touched && !HANDLE_RE.test(h) ? (h ? "Pseudo sans espace ni caractère spécial." : "Indiquez le pseudo du compte Vinted.") : null;
  const full = quota !== null && quota.used >= quota.max;
  const create = useAppMutation(() => client.createConnection({ provider: "vinted", label: label.trim() || `@${h}`, usage, config: { displayHandle: h } }), {
    invalidate: INV,
    success: "Compte ajouté : ouvrez Vinted avec l'extension Selio pour l'activer",
    onSuccess: onClose,
  });
  const submit = () => {
    setTouched(true);
    if (HANDLE_RE.test(h) && !full && !create.isPending) create.mutate(undefined);
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Ajouter un compte Vinted"
      description="Le compte est relié par l'extension Selio, dans le navigateur où vous êtes connecté à Vinted : aucun mot de passe n'est demandé."
      size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button onClick={submit} loading={create.isPending} disabled={full}>Ajouter le compte</Button></>}
    >
      {/* Entrée dans un champ valide la fenêtre (le bouton est dans le pied de la fenêtre, hors du formulaire). */}
      <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); submit(); }} onKeyDown={(e) => { if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "radio") { e.preventDefault(); submit(); } }}>
        <PlatformChoice value="vinted" onChange={onPlatform} />
        <Field label="Pseudo Vinted" required hint="Tel qu'il apparaît sur votre profil Vinted. Sert uniquement à reconnaître le compte." error={handleError}>
          {(p) => <Input id={p.id} aria-describedby={p.describedBy} invalid={p.invalid} value={handle} onChange={(e) => setHandle(e.target.value)} onBlur={() => setTouched(true)} placeholder="ex. atelier.secondemain" prefix={<span className="text-sm">@</span>} autoComplete="off" autoFocus maxLength={61} />}
        </Field>
        <Field label="Nom interne" hint="Visible seulement dans Selio, pour vous et votre équipe.">
          {(p) => <Input id={p.id} aria-describedby={p.describedBy} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="ex. Boutique principale" maxLength={80} />}
        </Field>
        <UsageChoice value={usage} onChange={setUsage} />
        {full ? <Alert tone="warning" title="Quota de comptes atteint">Votre abonnement inclut {quota?.max} compte(s) Vinted. <Link to="/app/settings/billing" className="font-medium underline">Changer d'abonnement</Link> ou supprimez un compte inutilisé.</Alert> : null}
      </form>
    </Dialog>
  );
}

function EditAccountDialog({ account: c, onClose }: { account: MarketplaceConnection; onClose: () => void }) {
  const client = useClient();
  const [label, setLabel] = useState(c.label);
  const [handle, setHandle] = useState(handleOf(c) ?? "");
  const h = normalizeHandle(handle);
  const vinted = c.provider === "vinted";
  const handleError = vinted && h && !HANDLE_RE.test(h) ? "Pseudo sans espace ni caractère spécial." : null;
  const save = useAppMutation(() => client.updateConnection(c.id, { label: label.trim(), ...(vinted ? { displayHandle: h } : {}) }), { invalidate: INV, success: "Compte modifié", onSuccess: onClose });
  return (
    <Dialog open onClose={onClose} title="Modifier le compte" size="sm" footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button onClick={() => save.mutate(undefined)} loading={save.isPending} disabled={!label.trim() || Boolean(handleError)}>Enregistrer</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Nom interne">{(p) => <Input id={p.id} value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} />}</Field>
        {vinted ? <Field label="Pseudo Vinted" error={handleError}>{(p) => <Input id={p.id} aria-describedby={p.describedBy} invalid={p.invalid} value={handle} onChange={(e) => setHandle(e.target.value)} prefix={<span className="text-sm">@</span>} autoComplete="off" maxLength={61} />}</Field> : null}
      </div>
    </Dialog>
  );
}

/** Mode connecté sans simulateur : on peut l'ajouter pour essayer le parcours sans compte réel. */
function SimulatorShortcut() {
  const client = useClient();
  const { mode } = useData();
  const add = useAppMutation(() => client.createConnection({ provider: "demo", label: "Simulateur de démonstration", usage: "sale" }), { invalidate: INV, success: "Simulateur ajouté" });
  // Mode connecté : aucun compte d'exemple proposé, seulement de vrais comptes Vinted.
  if (mode === "connected") return null;
  return (
    <p className="mt-2 text-xs text-text-muted">
      Pour essayer sans compte réel :{" "}
      <button type="button" className="font-medium text-accent underline-offset-2 hover:underline disabled:opacity-60" onClick={() => add.mutate(undefined)} disabled={add.isPending}>ajouter le simulateur de démonstration</button>
      {" "}(toutes ses actions sont simulées).
    </p>
  );
}

/**
 * Installation guidée de l'extension (télécharger, installer, relier, ajouter ses comptes, configuration de départ) :
 * ouverte d'emblée tant qu'aucun compte Vinted n'est connecté, repliée ensuite.
 */
function InstallGuideSection({ firstTime }: { firstTime: boolean }) {
  const [open, setOpen] = useState(firstTime);
  return (
    <details className="card group mb-6" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)} data-testid="extension-install-section">
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 md:p-5 [&::-webkit-details-marker]:hidden">
        <Puzzle className="size-4 shrink-0 text-accent" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-text">Installer l'extension Selio, pas à pas</span>
          <span className="block text-xs text-text-muted">Télécharger, installer dans Chrome, Edge ou Brave, relier à votre compte, puis ajouter vos comptes Vinted. Environ cinq minutes.</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="border-t border-border p-4 md:p-5">{open ? <ExtensionInstallGuide showSetup /> : null}</div>
    </details>
  );
}

/**
 * Jetons d'extension : nécessaires pour relier l'extension, mais techniques.
 * Repliés par défaut dans une section « Avancé ».
 */
function ExtensionLink() {
  const client = useClient();
  const session = useRequiredSession();
  const { mode } = useData();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const tokens = useQuery({ queryKey: ["tokens"], queryFn: () => client.listExtensionTokens(), enabled: open });
  const [tokenLabel, setTokenLabel] = useState("");
  const [issued, setIssued] = useState<{ token: ExtensionToken; secret: string } | null>(null);
  const [revoking, setRevoking] = useState<ExtensionToken | null>(null);
  const createToken = useAppMutation(() => client.createExtensionToken({ label: tokenLabel.trim() || "Extension" }), { invalidate: ["tokens"], onSuccess: (r) => { setIssued(r); setTokenLabel(""); } });
  const revoke = useAppMutation((id: string) => client.revokeExtensionToken(id), { invalidate: ["tokens"], success: "Jeton révoqué", onSuccess: () => setRevoking(null) });
  const canTokens = can(session.role, "tokens.manage");
  const active = (tokens.data ?? []).filter((t) => !t.revokedAt && new Date(t.expiresAt) > new Date()).length;

  return (
    <>
    <details className="card group mt-8" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4 md:p-5 [&::-webkit-details-marker]:hidden">
        <KeyRound className="size-4 shrink-0 text-text-muted" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-base font-semibold text-text">Avancé — jetons de l'extension Selio</span>
          <span className="block text-xs text-text-muted">En secours seulement : l'extension se relie d'elle-même quand vous ouvrez Selio dans le même navigateur. Ici : liste des jetons, révocation, jeton manuel.</span>
        </span>
        <ChevronDown className="size-4 shrink-0 text-text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="flex flex-col gap-4 border-t border-border p-4 md:p-5">
        <ol className="flex list-decimal flex-col gap-1 pl-5 text-sm text-text-muted">
          <li>Seulement si la liaison automatique est impossible : créez un jeton ci-dessous (nommez l'appareil, par exemple « Chrome — PC bureau »).</li>
          <li>Collez-le dans les options de l'extension Selio (section « Avancé »). Il n'est affiché qu'une fois.</li>
          <li>Ouvrez Vinted dans ce navigateur : vos comptes passent à « Connecté ».</li>
        </ol>
        <p className="text-xs text-text-muted">Droits limités (capture d'articles, lecture des règles, brouillons), expiration après 90 jours, révocation immédiate.{mode === "demo" ? " En démonstration, le jeton est fictif." : ""}</p>
        {canTokens ? (
          <form className="flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={(e) => { e.preventDefault(); createToken.mutate(undefined); }}>
            <Field label="Nom du jeton" className="flex-1">{(p) => <Input id={p.id} value={tokenLabel} onChange={(e) => setTokenLabel(e.target.value)} placeholder="ex. Chrome — PC bureau" maxLength={80} />}</Field>
            <Button type="submit" icon={<KeyRound />} loading={createToken.isPending}>Créer un jeton</Button>
          </form>
        ) : null}
        {open ? (
          <QueryBoundary query={tokens}>
            {(list) => list.length === 0 ? <p className="text-sm text-text-muted">Aucun jeton pour l'instant.</p> : (
              <TableWrap>
                <Table stack dense>
                  <caption className="sr-only">Jetons d'extension ({active} actif{active > 1 ? "s" : ""})</caption>
                  <thead><tr><Th>Nom</Th><Th>Préfixe</Th><Th>Statut</Th><Th className="hide-mobile">Dernier usage</Th><Th className="hide-mobile">Expire</Th><Th className="text-right">Actions</Th></tr></thead>
                  <tbody>{list.map((t) => <Tr key={t.id}><Td className="font-medium">{t.label}</Td><Td className="font-mono text-xs">{t.prefix}…</Td><Td>{t.revokedAt ? <StatusBadge tone="muted">Révoqué</StatusBadge> : new Date(t.expiresAt) < new Date() ? <StatusBadge tone="danger">Expiré</StatusBadge> : <StatusBadge tone="success">Actif</StatusBadge>}</Td><Td className="hide-mobile text-text-muted">{t.lastUsedAt ? formatRelative(t.lastUsedAt) : "jamais"}</Td><Td className="hide-mobile text-text-muted">{formatDateTime(t.expiresAt)}</Td><Td className="text-right">{canTokens && !t.revokedAt ? <Button size="sm" variant="danger" onClick={() => setRevoking(t)}>Révoquer</Button> : null}</Td></Tr>)}</tbody>
                </Table>
              </TableWrap>
            )}
          </QueryBoundary>
        ) : null}
      </div>
    </details>
      <Dialog open={issued !== null} onClose={() => setIssued(null)} title="Jeton créé" description="Copiez ce secret maintenant : il ne sera plus affiché." size="sm" footer={<Button onClick={() => setIssued(null)}>J'ai copié le jeton</Button>}>
        {issued ? (
          <div className="flex flex-col gap-2">
            <code className="block rounded-md bg-surface-muted p-3 font-mono text-xs break-all select-all">{issued.secret}</code>
            <Button variant="secondary" size="sm" icon={<Copy />} onClick={() => { void navigator.clipboard?.writeText(issued.secret); toast({ tone: "success", title: "Jeton copié" }); }}>Copier</Button>
            <p className="text-xs text-text-muted">Collez-le dans la page Options de l'extension Selio. Portées : {issued.token.scopes.join(", ")}.</p>
            <Tag>Expire le {formatDateTime(issued.token.expiresAt)}</Tag>
          </div>
        ) : null}
      </Dialog>
      <ConfirmDialog open={revoking !== null} onClose={() => setRevoking(null)} onConfirm={() => revoking && revoke.mutate(revoking.id)} loading={revoke.isPending} danger title={`Révoquer « ${revoking?.label} » ?`} description="L'extension associée perd immédiatement l'accès. Créez un nouveau jeton pour la relier à nouveau." confirmLabel="Révoquer" />
    </>
  );
}
