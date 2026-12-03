import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, RefreshCw } from "lucide-react";
import { inAccountScope, relistAccounts } from "@selio/domain";
import { Button, Checkbox, PageHeader, StatusBadge, Switch, buttonClass, formatCents } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { AccountSelect, accountLabel, useSelectableAccounts } from "../../components/account-select";
import { HonestNote, SaveBar, useAutomationSection } from "./shared";

/**
 * Stock automatique.
 *
 * - « Remettre en ligne les articles vendus ? Oui / Non » : quand un article COCHÉ se vend, Selio crée le même
 *   article et le fait publier sur le même compte Vinted (serveur : `relistSoldTx`). Le nouvel article prend la
 *   place du vendu dans la liste, pour la vente suivante.
 * - Par compte (sélecteur de compte commun de l'Agent B) : l'utilisateur coche les articles concernés.
 * - Republier, baisser ou remonter un prix au fil du temps : renvoi vers la gestion de stock intelligente.
 */
export default function AutoStock() {
  const autopilot = useRequiredSession().org.settings.stockAutopilot;
  const { draft: s, patch, dirty, editable, save, reset } = useAutomationSection("stock");
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Stock automatique" description="Vous revendez souvent le même article ? Cochez-le : dès qu'il se vend, Selio le remet en ligne tout seul." />

      <section className="card mb-6 p-5" aria-label="Remise en ligne des articles vendus">
        <Switch
          label="Remettre en ligne les articles vendus ?"
          description={s.enabled ? "Oui : chaque article coché vendu est remis en ligne aussitôt, sur le même compte Vinted." : "Non : un article vendu reste vendu."}
          checked={s.enabled}
          onChange={(v) => patch({ enabled: v })}
          disabled={!editable}
        />
      </section>

      {s.enabled ? <ItemPicker itemIds={s.itemIds} onChange={(itemIds) => patch({ itemIds })} editable={editable} /> : null}

      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />

      <div className="card mt-6 flex flex-col gap-3 p-5" data-testid="auto-stock-truth">
        <p className="flex flex-wrap items-center gap-2 text-base text-text"><span className="font-semibold">Gestion de stock intelligente</span><StatusBadge tone={autopilot.enabled ? "success" : "muted"}>{autopilot.enabled ? "Activée" : "Arrêtée"}</StatusBadge></p>
        <p className="text-sm text-text-muted">Pour les articles encore en vente : republier après quelques jours, baisser ou remonter un prix. Selio le fait selon vos règles par catégorie.</p>
        <div><Link to="/app/gestion-stock" className={buttonClass({ variant: "secondary", size: "sm" })}>Régler la gestion de stock <ArrowRight aria-hidden /></Link></div>
      </div>
      <HonestNote />
    </>
  );
}

/** Choix des articles à remettre en ligne, un compte Vinted à la fois. */
function ItemPicker({ itemIds, onChange, editable }: { itemIds: string[]; onChange: (ids: string[]) => void; editable: boolean }) {
  const client = useClient();
  const { accounts: selectable, isLoading: loadingAccounts } = useSelectableAccounts();
  // Comptes concernés de la gestion de stock (sélecteur commun) : la remise en ligne les respecte aussi.
  const scope = useRequiredSession().org.settings.automation.scopes.stock;
  const accounts = useMemo(() => relistAccounts(selectable).filter((a) => inAccountScope(scope, a.id)), [selectable, scope]);
  const [accountId, setAccountId] = useState<string | null>(null);
  useEffect(() => {
    if (accountId === null && accounts[0]) setAccountId(accounts[0].id);
  }, [accountId, accounts]);
  const q = useQuery({
    queryKey: ["items", { relist: accountId }],
    enabled: accountId !== null,
    queryFn: async () => {
      const [listed, stock] = await Promise.all([
        client.listItems({ connectionId: accountId!, status: "listed", pageSize: 200 }),
        client.listItems({ connectionId: accountId!, status: "in_stock", pageSize: 200 }),
      ]);
      return [...listed.items, ...stock.items];
    },
  });
  const list = q.data ?? [];
  const checkedHere = list.filter((i) => itemIds.includes(i.id)).length;
  const toggle = (id: string) => onChange(itemIds.includes(id) ? itemIds.filter((x) => x !== id) : [...itemIds, id]);
  const setAll = (on: boolean) => {
    const here = new Set(list.map((i) => i.id));
    onChange(on ? [...new Set([...itemIds, ...here])] : itemIds.filter((id) => !here.has(id)));
  };

  return (
    <section className="card mb-6 p-5" aria-labelledby="relist-items" data-testid="relist-items">
      <h2 id="relist-items" className="flex items-center gap-2 text-md font-bold text-text"><RefreshCw className="size-4 text-accent" aria-hidden />Articles à remettre en ligne</h2>
      <p className="mt-0.5 text-sm text-text-muted">Choisissez un compte, puis cochez les articles. <strong className="figure text-text">{itemIds.length}</strong> article{itemIds.length > 1 ? "s" : ""} coché{itemIds.length > 1 ? "s" : ""} en tout.</p>
      {loadingAccounts ? null : accounts.length === 0 ? (
        <p className="mt-3 text-sm text-text-muted">Aucun compte Vinted de vente connecté. <Link to="/app/accounts" className="font-medium text-accent hover:underline">Relier un compte</Link></p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            {accounts.length > 1 ? <AccountSelect value={accountId} onChange={setAccountId} label="Compte Vinted" /> : <p className="text-base font-semibold text-text">{accountLabel(accounts[0]!)}</p>}
            {list.length > 0 && editable ? (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setAll(true)}>Tout cocher</Button>
                <Button size="sm" variant="ghost" onClick={() => setAll(false)}>Tout décocher</Button>
              </span>
            ) : null}
          </div>
          {q.isLoading ? <p className="mt-3 text-sm text-text-muted">Chargement des articles…</p> : list.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">Aucun article en vente ou en stock sur ce compte.</p>
          ) : (
            <>
              <p className="mt-3 text-sm text-text-muted"><span className="figure text-text">{checkedHere}</span> sur {list.length} coché{checkedHere > 1 ? "s" : ""} sur ce compte.</p>
              <ul className="mt-2 flex max-h-[28rem] flex-col divide-y divide-border overflow-y-auto rounded-md border border-border">
                {list.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-3 py-2">
                    <Checkbox aria-label={`Remettre en ligne « ${i.title} » après sa vente`} checked={itemIds.includes(i.id)} onChange={() => toggle(i.id)} disabled={!editable} />
                    {i.photos[0] ? <img src={i.photos[0].url} alt="" className="size-10 shrink-0 rounded object-cover" /> : <span className="size-10 shrink-0 rounded bg-surface-muted" aria-hidden />}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-medium text-text">{i.title}</span>
                      <span className="block text-xs text-text-muted">{i.status === "listed" ? "En ligne" : "En stock"}{i.photos.length === 0 ? " · sans photo : ne pourra pas être republié" : ""}</span>
                    </span>
                    <span className="figure shrink-0 text-base text-text">{i.listedPriceCents ? formatCents(i.listedPriceCents) : "—"}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="mt-3 text-xs text-text-muted">La publication passe par l'extension Selio (navigateur ouvert) ou par Selio Cloud, comme vos autres publications. Un article sans photo ou sans prix n'est pas remis en ligne.</p>
        </>
      )}
    </section>
  );
}
