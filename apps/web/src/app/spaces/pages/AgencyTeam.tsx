import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Clock } from "lucide-react";
import { ROLE_LABELS, type Role } from "@selio/contracts";
import { ACTION_LABELS, PERMISSION_GROUPS, ROLES_BY_RANK, can, canAssignRole } from "@selio/domain";
import { Avatar, Button, Card, PageHeader, Select, Tag, buttonClass, cn } from "@selio/ui";
import { useClient, useData, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";
import { QueryBoundary } from "../../components/common";
import { PreviewNotice } from "../components";

/** Les rôles Selio, lus du point de vue d'une agence (les droits sont exactement ceux de Paramètres › Comptes et accès). */
const AGENCY_ROLES: Record<Role, { who: string; does: string }> = {
  owner: { who: "Le titulaire (vous, ou la direction de l'agence)", does: "Tout, y compris l'abonnement, la facturation des clients et la suppression." },
  admin: { who: "Un ou une responsable de compte", does: "Règle l'outil pour l'équipe : réglages, membres, comptes connectés, automatisations." },
  operator: { who: "Les exécuteurs de l'équipe", does: "Traitent les boutiques au quotidien : stock, annonces, messages, commandes. Ne voient pas les finances." },
  photographer: { who: "La personne qui photographie les articles", does: "Ajoute les photos et lance le générateur d'annonces, rien d'autre." },
  viewer: { who: "Un client qui suit sa boutique", does: "Consulte ventes, annonces et analyses, sans rien modifier ni envoyer." },
};

export default function AgencyTeam() {
  const client = useClient();
  const session = useRequiredSession();
  const members = useQuery({ queryKey: ["members"], queryFn: () => client.listMembers() });
  const { mode } = useData();
  // Retour d'Ibrahim : les rôles se cliquent (titulaire, administrateur, exécuteur…) pour voir ce que chacun peut faire.
  const [picked, setPicked] = useState<Role>(session.role);
  const manage = can(session.role, "members.manage");
  const setRole = useAppMutation(({ id, role }: { id: string; role: Role }) => client.updateMemberRole(id, role), { invalidate: ["members"], success: "Rôle mis à jour" });
  const preview = useAppMutation((r: Role | null) => client.previewRole!(r), { invalidate: ["session"], success: (s) => `Vous voyez Selio comme « ${ROLE_LABELS[s.role]} »` });

  return (
    <>
      <PageHeader
        eyebrow="Selio Agent · Aperçu"
        title="Équipe et accès"
        description="Selio Agent, intégré à Selio Manager : déléguez des tâches et des accès à vos collaborateurs et prestataires. L'administrateur, les équipes et leurs accès : qui peut faire quoi sur vos comptes Vinted. Les rôles et les membres sont ceux de votre organisation : ils s'appliquent à tous les espaces et se gèrent aussi dans Paramètres › Comptes et accès."
        actions={<Link to="/app/settings/access" className={buttonClass({ variant: "primary" })}>Gérer dans Paramètres <ArrowRight aria-hidden /></Link>}
      />
      <PreviewNotice space="agents">Les rôles s'appliquent déjà à toute l'organisation. Les accès limités à un seul compte ou à une boutique cliente sont en développement.</PreviewNotice>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card>
          <h2 className="text-md font-semibold text-text">Les rôles et ce qu'ils permettent</h2>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {ROLES_BY_RANK.map((r) => (
              <li key={r}>
                <button type="button" onClick={() => setPicked(r)} aria-pressed={picked === r} data-testid={`role-card-${r}`} className={cn("h-full w-full rounded-lg border p-3 text-left transition-colors hover:border-accent", picked === r ? "border-accent bg-accent-soft/40 ring-1 ring-accent" : "border-border")}>
                  <span className="flex flex-wrap items-center gap-2 text-base font-semibold text-text">{ROLE_LABELS[r]}{r === session.role ? <Tag accent>Votre rôle</Tag> : null}</span>
                  <span className="mt-0.5 block text-sm font-medium text-accent">{AGENCY_ROLES[r].who}</span>
                  <span className="mt-1 block text-sm text-text-muted">{AGENCY_ROLES[r].does}</span>
                </button>
              </li>
            ))}
          </ul>
          <section className="mt-4 rounded-lg bg-surface-muted p-3" aria-live="polite" data-testid="role-detail">
            <p className="text-sm font-semibold text-text">Ce que peut faire « {ROLE_LABELS[picked]} »</p>
            <ul className="mt-2 grid gap-1 text-sm sm:grid-cols-2">
              {PERMISSION_GROUPS.map((g) => {
                const yes = g.actions.filter((a) => can(picked, a));
                return <li key={g.title}><span className={yes.length ? "font-medium text-text" : "text-text-muted line-through"}>{g.title}</span>{yes.length && yes.length < g.actions.length ? <span className="text-xs text-text-muted"> — en partie : {yes.slice(0, 3).map((a) => ACTION_LABELS[a] ?? a).join(", ")}</span> : null}</li>;
              })}
            </ul>
            {mode === "demo" && client.previewRole && picked !== session.role ? <Button size="sm" variant="secondary" className="mt-3" loading={preview.isPending} onClick={() => preview.mutate(picked)}>Voir l'application comme « {ROLE_LABELS[picked]} »</Button> : null}
          </section>
          <p className="mt-4 text-xs text-text-muted">Le détail action par action est dans <Link to="/app/settings/access" className="font-medium text-accent hover:underline">Paramètres › Comptes et accès</Link>.</p>
        </Card>
        <div className="flex flex-col gap-4">
          <Card>
            <h2 className="text-md font-semibold text-text">Votre équipe aujourd'hui</h2>
            <QueryBoundary query={members}>
              {(list) => (
                <ul className="mt-3 divide-y divide-border">
                  {list.map((m) => (
                    <li key={m.id} className="flex items-center gap-3 py-2.5">
                      <Avatar name={m.user.displayName} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-text">{m.user.displayName}{m.userId === session.user.id ? " (vous)" : ""}</span>
                        <span className="block truncate text-xs text-text-muted">{m.user.email}</span>
                      </span>
                      {manage && m.userId !== session.user.id && canAssignRole(session.role, m.role) ? (
                        <Select aria-label={`Rôle de ${m.user.displayName}`} className="w-auto shrink-0" value={m.role} disabled={setRole.isPending} onChange={(e) => setRole.mutate({ id: m.id, role: e.target.value as Role })}>
                          {ROLES_BY_RANK.filter((r) => canAssignRole(session.role, r)).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
                        </Select>
                      ) : <span className="shrink-0 text-xs text-text-muted">{ROLE_LABELS[m.role]}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          </Card>
          <Card>
            <h2 className="flex items-center gap-2 text-md font-semibold text-text"><Clock className="size-4 text-text-subtle" aria-hidden />En préparation</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm text-text-muted">
              <li>Accès par boutique cliente : chaque client ne voit que sa boutique.</li>
              <li>Répartition des boutiques entre opérateurs.</li>
              <li>Journal d'audit par boutique cliente.</li>
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
