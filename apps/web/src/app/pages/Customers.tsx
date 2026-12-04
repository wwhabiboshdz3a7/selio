import { useState } from "react";
import { ChoiceButton } from "../components/choice-button";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Plus, Search } from "lucide-react";
import type { CustomerQuery } from "@selio/contracts";
import { Avatar, Button, Dialog, EmptyState, Field, Input, Money, PageHeader, Pagination, Table, TableEmpty, TableWrap, Td, Th, Tr, Tag, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../lib/data/provider";
import { QueryBoundary } from "../components/common";
import { useAppMutation } from "../components/hooks";
import { can } from "@selio/domain";
import { Finance } from "../components/finance";

export default function Customers() {
  const client = useClient();
  const session = useRequiredSession();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const query: Partial<CustomerQuery> = { q: params.get("q") ?? undefined, tag: params.get("tag") ?? undefined, sort: (params.get("sort") as CustomerQuery["sort"]) ?? "last_contact_desc", page: Number(params.get("page") ?? 1), pageSize: 25 };
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k !== "page") p.delete("page"); setParams(p, { replace: true }); };
  const q = useQuery({ queryKey: ["customers", query], queryFn: () => client.listCustomers(query) });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ displayName: "", handle: "", city: "", notes: "" });
  const create = useAppMutation(() => client.createCustomer({ displayName: form.displayName, handle: form.handle || null, city: form.city || null, notes: form.notes, provider: "demo" }), { invalidate: ["customers"], success: "Client créé", onSuccess: (c) => { setOpen(false); navigate(`/app/customers/${c.id}`); } });
  return (
    <>
      <PageHeader title="Clients" description="Fiches minimales : pseudo, ville facultative, notes et tags. Aucune donnée superflue." actions={can(session.role, "customers.write") ? <Button icon={<Plus />} onClick={() => setOpen(true)}>Nouveau client</Button> : undefined} />
      <BestCustomers />
      <div className="mb-4 grid gap-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Input placeholder="Rechercher nom, pseudo, ville…" prefix={<Search />} value={query.q ?? ""} onChange={(e) => set("q", e.target.value)} aria-label="Recherche" />
        <ChoiceButton label="Trier" value={(query.sort ?? "last_contact_desc") as NonNullable<CustomerQuery["sort"]>} onChange={(v) => set("sort", v)} testId="customers-sort" options={[{ value: "last_contact_desc", label: "Dernier contact" }, { value: "revenue_desc", label: "Meilleur client (chiffre d'affaires)" }, { value: "orders_desc", label: "Le plus de commandes" }, { value: "name_asc", label: "Nom de A à Z" }]} />
      </div>
      <QueryBoundary query={q} empty={(d) => d.total === 0 && !query.q ? <EmptyState title="Aucun client" description="Les clients sont créés automatiquement à la première conversation ou commande." /> : null}>
        {(d) => (
          <>
            <TableWrap>
              <Table stack>
                <thead><tr><Th>Client</Th><Th>Tags</Th><Th className="hide-mobile">Ville</Th><Th numeric>Commandes</Th><Th numeric>CA</Th><Th>Dernier contact</Th></tr></thead>
                <tbody>
                  {d.items.length === 0 ? <TableEmpty colSpan={6}>Aucun client ne correspond.</TableEmpty> : d.items.map((c) => (
                    <Tr key={c.id} interactive tabIndex={0} onClick={() => navigate(`/app/customers/${c.id}`)} onKeyDown={(e) => { if (e.key === "Enter") navigate(`/app/customers/${c.id}`); }}>
                      <Td><span className="flex items-center gap-3"><Avatar name={c.displayName} /><span><span className="block font-medium">{c.displayName}</span><span className="block text-xs text-text-muted">{c.handle ? `@${c.handle}` : "—"} · {c.provider}</span></span></span></Td>
                      <Td><span className="flex flex-wrap gap-1">{c.tags.map((t) => <Tag key={t}>{t}</Tag>)}</span></Td>
                      <Td className="hide-mobile text-text-muted">{c.city ?? "—"}</Td>
                      <Td numeric>{c.orderCount}</Td>
                      <Td numeric><Finance><Money cents={c.revenueCents} /></Finance></Td>
                      <Td className="text-text-muted">{c.lastContactAt ? formatRelative(c.lastContactAt) : "—"}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            </TableWrap>
            <Pagination className="mt-3" page={d.page} pageCount={d.pageCount} total={d.total} pageSize={d.pageSize} onPageChange={(p) => set("page", String(p))} />
          </>
        )}
      </QueryBoundary>
      <Dialog open={open} onClose={() => setOpen(false)} title="Nouveau client" size="sm" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Annuler</Button><Button onClick={() => create.mutate()} loading={create.isPending} disabled={!form.displayName.trim()}>Créer</Button></>}>
        <div className="flex flex-col gap-3">
          <Field label="Nom d'affichage" required>{(p) => <Input id={p.id} value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />}</Field>
          <Field label="Pseudo marketplace" hint="Sert à la déduplication.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={form.handle} onChange={(e) => setForm({ ...form, handle: e.target.value })} />}</Field>
          <Field label="Ville (facultatif)">{(p) => <Input id={p.id} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />}</Field>
          <Field label="Notes">{(p) => <Input id={p.id} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />}</Field>
        </div>
      </Dialog>
      <Link to="/app/messages" className="sr-only">Messagerie</Link>
    </>
  );
}

/**
 * Meilleurs clients : les 3 qui ont le plus acheté (chiffre d'affaires, puis commandes), avec une idée de
 * récompense à leur envoyer. Masqué tant qu'aucun client n'a acheté deux fois ou plus.
 */
function BestCustomers() {
  const client = useClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["customers", "best"], queryFn: () => client.listCustomers({ sort: "revenue_desc", page: 1, pageSize: 3 }) });
  const best = (q.data?.items ?? []).filter((c) => c.orderCount > 0);
  if (best.length === 0) return null;
  const medals = ["1er", "2e", "3e"];
  return (
    <section className="card mb-5 p-5" aria-label="Meilleurs clients" data-testid="best-customers">
      <h2 className="text-md font-bold text-text">Vos meilleurs clients</h2>
      <p className="mt-0.5 text-sm text-text-muted">Ceux qui achètent le plus chez vous. Une attention (petite remise, mot gentil dans le colis) les fait revenir.</p>
      <ul className="mt-3 grid gap-3 sm:grid-cols-3">
        {best.map((c, i) => (
          <li key={c.id}>
            <button type="button" onClick={() => navigate(`/app/customers/${c.id}`)} className="press flex w-full items-center gap-3 rounded-lg bg-surface-muted/70 p-3 text-left hover:bg-accent-soft">
              <span className="num inline-flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-white">{medals[i]}</span>
              <span className="min-w-0">
                <span className="block truncate font-semibold text-text">{c.displayName}</span>
                <span className="num block text-xs text-text-muted"><strong className="text-text">{c.orderCount}</strong> commande{c.orderCount > 1 ? "s" : ""} · <Finance><Money cents={c.revenueCents} /></Finance></span>
                {c.orderCount >= 2 ? <span className="mt-0.5 block text-[11px] font-medium text-accent">Client fidèle : proposez-lui −10 % sur le prochain achat</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
