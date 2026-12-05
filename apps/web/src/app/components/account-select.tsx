import { useEffect, useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import type { MarketplaceConnection } from "@selio/contracts";
import { can, cleanScope, selectableAccounts } from "@selio/domain";
import { Button, Select, cn } from "@selio/ui";
import { MultiChoiceButton } from "./choice-button";
import { useClient, useRequiredSession } from "../../lib/data/provider";
import { useAppMutation } from "./hooks";

/**
 * Sélecteur de compte commun (Agent B) — à réutiliser partout où un réglage ou une vue dépend d'un compte Vinted
 * (négociation, messages aux favoris, relances ; stock côté Agent A).
 *
 * Règle : il ne liste QUE les comptes Vinted réellement connectés (`selectableAccounts`, @selio/domain), jamais un
 * compte Perso, déconnecté ou inventé. Sans compte connecté, il le dit et renvoie vers Comptes.
 *
 * - `useSelectableAccounts()` : les comptes proposables (requête partagée « connections »).
 * - `AccountSelect` : choix d'UN compte (ou « Tous les comptes » avec `allowAll`).
 * - `AccountScopeCard` : « Comptes concernés » d'une fonction, enregistré dans `automation.scopes`.
 */

export function useSelectableAccounts() {
  const client = useClient();
  const q = useQuery({ queryKey: ["connections"], queryFn: () => client.listConnections() });
  return { ...q, accounts: selectableAccounts(q.data ?? []) };
}

/** « @pseudo — nom interne », sinon le nom interne. */
export function accountLabel(c: MarketplaceConnection): string {
  const handle = typeof c.config.displayHandle === "string" && c.config.displayHandle ? `@${c.config.displayHandle}` : null;
  const name = handle && handle !== c.label ? `${handle} — ${c.label}` : c.label;
  return `${name}${c.usage === "purchase" ? " (achat)" : ""}${c.status === "degraded" ? " · à vérifier" : ""}`;
}

export function AccountSelect({ value, onChange, allowAll = false, label = "Compte Vinted", className, disabled }: {
  value: string | null;
  onChange: (connectionId: string | null) => void;
  allowAll?: boolean;
  label?: string;
  className?: string;
  disabled?: boolean;
}) {
  const { accounts, isLoading } = useSelectableAccounts();
  if (!isLoading && accounts.length === 0) return <NoAccount />;
  return (
    <Select aria-label={label} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)} disabled={disabled || isLoading} className={cn("w-auto", className)} data-testid="account-select">
      {allowAll ? <option value="">Tous les comptes</option> : value === null ? <option value="">Choisir un compte…</option> : null}
      {accounts.map((c) => <option key={c.id} value={c.id}>{accountLabel(c)}</option>)}
    </Select>
  );
}

function NoAccount() {
  return (
    <p className="text-sm text-text-muted" data-testid="account-select-empty">
      Aucun compte Vinted connecté pour l'instant. <Link to="/app/accounts" className="font-medium text-accent hover:underline">Relier un compte</Link>
    </p>
  );
}

const NO_SCOPE: string[] = [];

export type ScopeSection = "favorites" | "negotiation" | "followUps" | "stock" | "replies";
const SECTION_TEXT: Record<ScopeSection, string> = {
  favorites: "Selio écrit aux favoris seulement sur ces comptes.",
  negotiation: "Selio négocie seulement sur ces comptes.",
  followUps: "Selio relance seulement sur ces comptes.",
  stock: "Selio republie seulement sur ces comptes.",
  replies: "Selio répond aux acheteurs seulement sur ces comptes.",
};

/** « Comptes concernés » d'une fonction : tous les comptes connectés, ou seulement ceux cochés. */
export function AccountScopeCard({ section }: { section: ScopeSection }) {
  const client = useClient();
  const session = useRequiredSession();
  const editable = can(session.role, "org.update");
  const { accounts: selectable, data, isLoading } = useSelectableAccounts();
  // Favoris, négociation et relances : comptes de vente seulement (un compte achat ne vend rien).
  const accounts = selectable.filter((c) => c.usage === "sale");
  // Anciennes données (démonstration gardée dans le navigateur) : réglage absent = tous les comptes.
  const saved = session.org.settings.automation.scopes[section] ?? NO_SCOPE;
  const [draft, setDraft] = useState<string[]>(saved);
  useEffect(() => { setDraft(saved); }, [saved]);
  const all = draft.length === 0;
  const dirty = JSON.stringify([...draft].sort()) !== JSON.stringify([...saved].sort());
  const save = useAppMutation(() => {
    const automation = session.org.settings.automation;
    return client.updateOrg({ settings: { automation: { ...automation, scopes: { ...automation.scopes, [section]: cleanScope(draft, data ?? []) } } } });
  }, { invalidate: ["session"], success: "Comptes enregistrés" });

  return (
    <section className="card mb-6 p-5" aria-labelledby={`scope-${section}`} data-testid={`account-scope-${section}`}>
      <h2 id={`scope-${section}`} className="flex items-center gap-2 text-md font-bold text-text"><Users className="size-4 text-accent" aria-hidden />Comptes concernés</h2>
      <p className="mt-0.5 text-sm text-text-muted">{SECTION_TEXT[section]} Seuls vos comptes Vinted connectés sont proposés.</p>
      {isLoading ? null : accounts.length === 0 ? <div className="mt-3"><NoAccount /></div> : (
        <div className="mt-3 flex flex-col gap-2">
          {/* Un bouton qui s'ouvre sur la liste des comptes (modèle Clients), plus de cases à cocher à la suite. */}
          <MultiChoiceButton label="Comptes" allLabel="Tous mes comptes" selected={all ? [] : draft} options={accounts.map((c) => ({ value: c.id, label: accountLabel(c) }))} onChange={setDraft} disabled={!editable} testId={`account-scope-button-${section}`} />
          {editable && dirty ? (
            <div className="mt-1 flex gap-2">
              <Button size="sm" onClick={() => save.mutate(undefined)} loading={save.isPending}>Enregistrer</Button>
              <Button size="sm" variant="ghost" onClick={() => setDraft(saved)}>Annuler</Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}
