import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, Link2, Plus, ShoppingBag, Trash2 } from "lucide-react";
import {
  LISTING_STATUS_LABELS, REMOVAL_REASON_LABELS, REMOVAL_STATE_LABELS, SALES_CHANNELS, SALES_CHANNEL_LABELS, channelOfProvider, needsSellerAction,
  type InventoryItem, type ItemListing, type ListingStatus, type MarketplaceConnection, type SalesChannel,
} from "@selio/contracts";
import { Alert, Button, Card, ComingSoon, Dialog, Field, IconButton, Input, Menu, Select, StatusBadge, Tag, formatRelative, type StatusTone } from "@selio/ui";
import { useClient } from "../../lib/data/provider";
import { useAppMutation } from "./hooks";

/**
 * Multi-canal (D67) : plateformes d'un article, « Vendu sur … », annonces à retirer. Les plateformes sont nommées
 * en texte (aucun logo tiers recopié).
 */

export const LISTING_INV = ["item", "items", "item-listings", "item-channels", "stock-sync", "listing-counts", "overview", "connections"];

export function ChannelBadge({ channel, muted }: { channel: SalesChannel; muted?: boolean }) {
  return <Tag accent={!muted} className={muted ? "line-through opacity-70" : undefined}>{SALES_CHANNEL_LABELS[channel]}</Tag>;
}

const STATUS_TONE: Record<ListingStatus, StatusTone> = { active: "success", sold: "accent", removed: "muted", pending_removal: "warning" };

export function ListingStatusBadge({ listing }: { listing: Pick<ItemListing, "status" | "removalState"> }) {
  const label = listing.status === "pending_removal" && listing.removalState ? REMOVAL_STATE_LABELS[listing.removalState] : LISTING_STATUS_LABELS[listing.status];
  const tone: StatusTone = listing.status === "pending_removal" && listing.removalState === "failed" ? "danger" : STATUS_TONE[listing.status];
  return <StatusBadge tone={tone}>{label}</StatusBadge>;
}

/** « En vente sur : Vinted, Etsy » (liste du stock) : plateformes où l'annonce est en ligne ou à retirer. */
export function ChannelChips({ entries }: { entries: { channel: SalesChannel; status: ListingStatus }[] | undefined }) {
  const shown = (entries ?? []).filter((e) => e.status === "active" || e.status === "pending_removal");
  if (shown.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1 text-xs text-text-muted" aria-label={`En vente sur : ${shown.map((e) => SALES_CHANNEL_LABELS[e.channel]).join(", ")}`}>
      {shown.map((e, i) => (
        <span key={`${e.channel}-${i}`} className={e.status === "pending_removal" ? "rounded-sm bg-warning/15 px-1.5 py-0.5 text-text" : "rounded-sm bg-surface-muted px-1.5 py-0.5"} title={e.status === "pending_removal" ? "À retirer : vendu ailleurs" : "En ligne"}>
          {SALES_CHANNEL_LABELS[e.channel]}{e.status === "pending_removal" ? " · à retirer" : ""}
        </span>
      ))}
    </span>
  );
}

/** Une annonce liée, avec son état et les actions du vendeur. */
export function ListingRow({ listing: l, connection, itemSold, canWrite, itemTitle }: { listing: ItemListing; connection: MarketplaceConnection | null; itemSold: boolean; canWrite: boolean; itemTitle?: string }) {
  const client = useClient();
  const done = useAppMutation(() => client.updateItemListing(l.id, { status: "removed" }), { invalidate: LISTING_INV, success: `Annonce ${SALES_CHANNEL_LABELS[l.channel]} notée retirée` });
  const back = useAppMutation(() => client.updateItemListing(l.id, { status: "active" }), { invalidate: LISTING_INV, success: "Annonce remise en ligne (à votre demande)" });
  const unlink = useAppMutation(() => client.deleteItemListing(l.id), { invalidate: LISTING_INV, success: "Annonce déliée de l'article" });
  const action = needsSellerAction(l);
  return (
    <li className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-text">
          <ChannelBadge channel={l.channel} />
          {itemTitle ? <span className="truncate">{itemTitle}</span> : null}
          {connection ? <span className="text-xs font-normal text-text-muted">{connection.label}</span> : null}
          <ListingStatusBadge listing={l} />
        </p>
        {l.url ? <a href={l.url} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-accent underline-offset-2 hover:underline [overflow-wrap:anywhere]"><ExternalLink className="size-3 shrink-0" aria-hidden />{l.url}</a> : l.externalRef ? <p className="mt-1 text-xs text-text-muted">Référence : {l.externalRef}</p> : null}
        {l.status === "pending_removal" && l.removalReason ? <p className="mt-1 text-xs text-text-muted">{REMOVAL_REASON_LABELS[l.removalReason]}</p> : null}
        {l.status === "pending_removal" && l.removalState === "queued" ? <p className="mt-1 text-xs text-text-muted">{l.removalMode === "cloud" ? "Selio Cloud masquera l'annonce à son prochain passage (action non vérifiée en réel : contrôlez sur Vinted)." : "Retrait par l'API officielle en cours."}</p> : null}
        {l.removalRequestedAt && l.status === "pending_removal" ? <p className="num mt-0.5 text-xs text-text-muted">Vendu ailleurs {formatRelative(l.removalRequestedAt)}</p> : null}
      </div>
      {canWrite ? (
        <div className="flex shrink-0 items-center gap-2">
          {l.status === "pending_removal" ? <Button size="sm" variant={action ? "accent" : "secondary"} icon={<CheckCircle2 />} onClick={() => done.mutate(undefined)} loading={done.isPending}>C'est fait</Button> : null}
          {l.status === "active" ? <Button size="sm" variant="secondary" onClick={() => done.mutate(undefined)} loading={done.isPending}>Retirée</Button> : null}
          {l.status === "removed" && !itemSold ? <Button size="sm" variant="secondary" onClick={() => back.mutate(undefined)} loading={back.isPending}>Remettre en ligne</Button> : null}
          {l.status !== "pending_removal" ? <IconButton label={`Délier l'annonce ${SALES_CHANNEL_LABELS[l.channel]}`} size="sm" onClick={() => unlink.mutate(undefined)}><Trash2 /></IconButton> : null}
        </div>
      ) : null}
    </li>
  );
}

/** Fiche article : plateformes où l'article est en vente, lier une annonce, « Vendu sur … ». */
export function ItemListingsCard({ item, canWrite }: { item: InventoryItem; canWrite: boolean }) {
  const client = useClient();
  const listings = useQuery({ queryKey: ["item-listings", item.id], queryFn: () => client.listItemListings(item.id) });
  const connections = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  const [adding, setAdding] = useState(false);
  const soldOn = useAppMutation((where: { listingId?: string; channel?: SalesChannel }) => client.markSoldOn(item.id, where), {
    invalidate: [...LISTING_INV, "orders"],
    success: (r) => {
      const n = r.sync.removals.cloud + r.sync.removals.api + r.sync.removals.manual;
      return r.sync.event === null ? "Vente déjà synchronisée : rien de plus à faire" : n === 0 ? "Article vendu : aucune autre annonce à retirer" : `Article vendu : ${n} annonce${n > 1 ? "s" : ""} à retirer ailleurs`;
    },
  });
  const list = listings.data ?? [];
  const conn = (id: string | null) => (id ? connections.data?.find((c) => c.id === id) ?? null : null);
  const live = list.filter((l) => l.status === "active");
  const sold = item.status === "sold";
  const soldItems = [
    ...live.map((l) => ({ label: `Vendu sur ${SALES_CHANNEL_LABELS[l.channel]}${conn(l.connectionId) ? ` (${conn(l.connectionId)!.label})` : ""}`, onSelect: () => soldOn.mutate({ listingId: l.id }) })),
    ...SALES_CHANNELS.filter((c) => !live.some((l) => l.channel === c)).map((c) => ({ label: `Vendu sur ${SALES_CHANNEL_LABELS[c]}`, onSelect: () => soldOn.mutate({ channel: c }) })),
  ];
  const pending = list.filter(needsSellerAction).length;
  // Vente multi-plateforme : « Bientôt disponible ». Une annonce déjà liée (bêta) garde la carte complète.
  if (!listings.isLoading && list.length === 0) {
    return <ComingSoon title="Vendre aussi sur Leboncoin, Etsy ou eBay" description="Bientôt, Selio retirera l'article des autres plateformes dès qu'il se vend sur l'une d'elles." />;
  }
  return (
    <Card aria-labelledby="en-vente-sur">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 id="en-vente-sur" className="text-md font-semibold">En vente sur</h2>
        {canWrite ? (
          <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" icon={<Plus />} onClick={() => setAdding(true)}>Lier une annonce</Button>
            {!sold && item.status !== "archived" ? (
              <Menu trigger={({ toggle, open, id }) => <Button size="sm" icon={<ShoppingBag />} onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-controls={id} loading={soldOn.isPending}>Vendu sur…</Button>} items={soldItems} />
            ) : null}
          </div>
        ) : null}
      </div>
      <p className="mb-2 text-sm text-text-muted">
        {live.length ? <>En ligne sur : {live.map((l) => SALES_CHANNEL_LABELS[l.channel]).join(", ")}. </> : "Aucune annonce en ligne liée. "}
        Vendu sur une plateforme, l'article est retiré des autres : automatiquement quand c'est possible, sinon Selio vous donne le lien à retirer.
      </p>
      {pending ? <Alert tone="warning" className="mb-2">{pending} annonce{pending > 1 ? "s" : ""} à retirer de votre côté : ouvrez le lien, retirez l'annonce, puis « C'est fait ».</Alert> : null}
      {list.length ? <ul className="divide-y divide-border">{list.map((l) => <ListingRow key={l.id} listing={l} connection={conn(l.connectionId)} itemSold={sold} canWrite={canWrite} />)}</ul> : null}
      {adding ? <AddListingDialog item={item} connections={connections.data ?? []} onClose={() => setAdding(false)} /> : null}
    </Card>
  );
}

function AddListingDialog({ item, connections, onClose }: { item: InventoryItem; connections: MarketplaceConnection[]; onClose: () => void }) {
  const client = useClient();
  const usable = connections.filter((c) => c.status !== "disconnected" && c.usage !== "purchase");
  const [target, setTarget] = useState<string>(usable[0] ? `c:${usable[0].id}` : "p:vinted");
  const [url, setUrl] = useState("");
  const [ref, setRef] = useState("");
  const isConn = target.startsWith("c:");
  const value = target.slice(2);
  const channel: SalesChannel = isConn ? channelOfProvider(connections.find((c) => c.id === value)?.provider ?? "vinted") : (value as SalesChannel);
  const urlError = url && !/^https:\/\//i.test(url.trim()) ? "Lien en https seulement." : null;
  const add = useAppMutation(() => client.addItemListing(item.id, { ...(isConn ? { connectionId: value } : { channel }), url: url.trim() || null, externalRef: ref.trim() || null }), { invalidate: LISTING_INV, success: `Annonce ${SALES_CHANNEL_LABELS[channel]} liée à l'article`, onSuccess: onClose });
  return (
    <Dialog open onClose={onClose} title="Lier une annonce" description="Indiquez où cet article est déjà en vente. Selio ne publie rien lui-même : il retire l'annonce ailleurs quand l'article est vendu." size="md"
      footer={<><Button variant="ghost" onClick={onClose}>Annuler</Button><Button icon={<Link2 />} onClick={() => add.mutate(undefined)} loading={add.isPending} disabled={Boolean(urlError)}>Lier l'annonce</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label="Compte ou plateforme">
          {(p) => (
            <Select id={p.id} value={target} onChange={(e) => setTarget(e.target.value)}>
              {usable.length ? <optgroup label="Vos comptes">{usable.map((c) => <option key={c.id} value={`c:${c.id}`}>{SALES_CHANNEL_LABELS[channelOfProvider(c.provider)]} — {c.label}</option>)}</optgroup> : null}
              <optgroup label="Plateforme sans compte dans Selio">{SALES_CHANNELS.map((c) => <option key={c} value={`p:${c}`}>{SALES_CHANNEL_LABELS[c]}</option>)}</optgroup>
            </Select>
          )}
        </Field>
        <Field label="Lien de l'annonce" hint="Pour retrouver l'annonce et, sur Vinted, la masquer par Selio Cloud." error={urlError}>
          {(p) => <Input id={p.id} aria-describedby={p.describedBy} invalid={p.invalid} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" inputMode="url" autoComplete="off" maxLength={500} />}
        </Field>
        <Field label="Référence de l'annonce (facultatif)" hint={channel === "etsy" ? "Numéro d'annonce Etsy (lu aussi dans le lien etsy.com/listing/…)." : "Numéro de l'annonce sur la plateforme."}>
          {(p) => <Input id={p.id} value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} autoComplete="off" />}
        </Field>
      </div>
    </Dialog>
  );
}

/** Bandeau du Manager : annonces à retirer à la main (vendu ailleurs). */
export function StockSyncBanner() {
  const client = useClient();
  const q = useQuery({ queryKey: ["stock-sync"], queryFn: () => client.getStockSync(), staleTime: 30_000 });
  const n = q.data?.manualCount ?? 0;
  if (n === 0) return null;
  return (
    <Alert tone="warning" className="mb-4" title={`${n} annonce${n > 1 ? "s" : ""} à retirer manuellement`}>
      Un article vendu sur une plateforme est encore en ligne ailleurs. <Link to="/app/stock-sync" className="font-medium underline">Voir les annonces à retirer</Link>.
    </Alert>
  );
}
