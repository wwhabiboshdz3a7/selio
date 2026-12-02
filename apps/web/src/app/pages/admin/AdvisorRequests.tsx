import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Headset, Mail } from "lucide-react";
import type { AdvisorRequest } from "@selio/contracts";
import { Alert, Button, Card, EmptyState, PageHeader, StatusBadge, formatDate } from "@selio/ui";
import { useClient, useData } from "../../../lib/data/provider";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";

/**
 * Selio Admin › Conseiller : les demandes « Parler à un conseiller » envoyées depuis l'assistant. Chaque demande
 * part aussi par email à l'équipe (SUPPORT_EMAILS, sinon OPERATOR_EMAILS) quand l'envoi d'emails est configuré ;
 * elle reste ici dans tous les cas. On répond au client par email, puis on la marque « traitée ».
 */
export default function AdminAdvisorRequests() {
  const client = useClient();
  const { mode } = useData();
  const [open, setOpen] = useState(true);
  const q = useQuery({ queryKey: ["admin-advisor-requests", open], queryFn: () => client.adminListAdvisorRequests({ open }) });
  const toggle = useAppMutation((v: { id: string; handled: boolean }) => client.adminSetAdvisorHandled(v.id, v.handled), { invalidate: ["admin-advisor-requests"], success: "Demande mise à jour" });
  return (
    <>
      <PageHeader
        eyebrow="Selio Admin"
        title="Conseiller"
        description="Les messages envoyés par vos clients avec « Parler à un conseiller » dans l'assistant. Répondez-leur par email, puis marquez la demande traitée."
        actions={
          <div className="flex gap-1 rounded-lg bg-surface-muted p-1 text-sm" role="group" aria-label="Filtre">
            <Button size="sm" variant={open ? "primary" : "ghost"} onClick={() => setOpen(true)}>À traiter</Button>
            <Button size="sm" variant={!open ? "primary" : "ghost"} onClick={() => setOpen(false)}>Toutes</Button>
          </div>
        }
      />
      {mode === "demo" ? <Alert tone="info" className="mb-4">Démonstration : les demandes envoyées depuis l'assistant restent dans cette page, aucun email ne part.</Alert> : null}
      <QueryBoundary query={q} skeleton="spinner">
        {(rows) => rows.length === 0 ? (
          <EmptyState icon={<Headset />} title={open ? "Aucune demande à traiter" : "Aucune demande"} description="Quand un client touche « Parler à un conseiller » dans l'assistant, son message apparaît ici et vous recevez un email." />
        ) : (
          <div className="flex flex-col gap-3" data-testid="advisor-requests">
            {rows.map((r) => <RequestCard key={r.id} r={r} busy={toggle.isPending} onToggle={(handled) => toggle.mutate({ id: r.id, handled })} />)}
          </div>
        )}
      </QueryBoundary>
    </>
  );
}

function RequestCard({ r, busy, onToggle }: { r: AdvisorRequest; busy: boolean; onToggle: (handled: boolean) => void }) {
  const subject = encodeURIComponent("Votre demande à Selio");
  return (
    <Card data-testid="advisor-request">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-md font-bold text-text">{r.userName ?? "Client"}{r.orgName ? <span className="font-normal text-text-muted"> · {r.orgName}</span> : null}</p>
          <p className="text-xs text-text-muted">{formatDate(r.createdAt, "long")}{r.page ? ` · depuis ${r.page}` : ""}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.handledAt ? <StatusBadge tone="success">Traitée</StatusBadge> : <StatusBadge tone="warning">À traiter</StatusBadge>}
          <StatusBadge tone={r.notified ? "accent" : "muted"} dot={false}>{r.notified ? "Email envoyé" : "Sans email"}</StatusBadge>
        </div>
      </div>
      <p className="mt-3 whitespace-pre-line rounded-lg bg-surface-muted/60 px-3 py-2.5 text-sm text-text">{r.message}</p>
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {r.userEmail ? (
          <a href={`mailto:${r.userEmail}?subject=${subject}`} className="press inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-sm font-medium text-text hover:bg-surface-muted">
            <Mail className="size-4" aria-hidden />Répondre à {r.userEmail}
          </a>
        ) : null}
        <Button size="sm" variant={r.handledAt ? "secondary" : "accent"} disabled={busy} onClick={() => onToggle(!r.handledAt)}>{r.handledAt ? "Remettre à traiter" : "Marquer traitée"}</Button>
      </div>
    </Card>
  );
}
