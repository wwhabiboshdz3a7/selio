import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { KeyRound, Trash2 } from "lucide-react";
import { can } from "@selio/domain";
import { Alert, Button, Card, IconButton, Input, formatDate, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";

/**
 * Paramètres › Sécurité : clés d'accès du connecteur IA (MCP). Rangées avec la sécurité, pas sur la page du
 * connecteur (retour d'Ibrahim) : une clé est un secret, comme un mot de passe.
 */
export function McpKeys() {
  const client = useClient();
  const session = useRequiredSession();
  const canManage = can(session.role, "tokens.manage");
  const tokens = useQuery({ queryKey: ["extension-tokens"], queryFn: () => client.listExtensionTokens() });
  const mine = (tokens.data ?? []).filter((t) => t.scopes.includes("mcp") && !t.revokedAt);
  const [label, setLabel] = useState("Claude");
  const [secret, setSecret] = useState<string | null>(null);
  const create = useAppMutation(() => client.createMcpToken({ label }), { invalidate: ["extension-tokens"], success: "Clé créée", onSuccess: (r) => setSecret(r.secret) });
  const revoke = useAppMutation((id: string) => client.revokeExtensionToken(id), { invalidate: ["extension-tokens"], success: "Clé supprimée" });
  return (
    <Card id="cles-ia">
      <h2 className="flex items-center gap-2 text-md font-semibold"><KeyRound className="size-4 text-accent" aria-hidden />Clés du connecteur IA</h2>
      <p className="mt-1 text-sm text-text-muted">Une clé permet à un assistant (Claude, Cursor) de lire votre boutique Selio avec vos droits. Gardez-la comme un mot de passe ; supprimez-la quand vous ne vous en servez plus.</p>
      {canManage ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm font-medium text-text">Nom de la clé<Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} className="w-56" /></label>
          <Button onClick={() => create.mutate(undefined)} loading={create.isPending} data-testid="mcp-token-create">Créer une clé</Button>
        </div>
      ) : <p className="mt-2 text-sm text-text-muted">Votre rôle ne permet pas de créer de clé : demandez au titulaire.</p>}
      {secret ? (
        <Alert tone="warning" className="mt-4" title="Copiez cette clé maintenant : elle ne sera plus affichée">
          <span className="block break-all font-mono text-sm" data-testid="mcp-token-secret">{secret}</span>
          Valable un an. Collez-la dans votre assistant en suivant Paramètres › Connecteur IA.
        </Alert>
      ) : null}
      {mine.length ? (
        <ul className="mt-4 flex flex-col divide-y divide-border rounded-md border border-border">
          {mine.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="min-w-0"><span className="font-medium text-text">{t.label}</span> <span className="font-mono text-xs text-text-muted">{t.prefix}…</span><span className="block text-xs text-text-muted">{t.lastUsedAt ? `Utilisée ${formatRelative(t.lastUsedAt)}` : "Jamais utilisée"} · expire le {formatDate(t.expiresAt)}</span></span>
              {canManage ? <IconButton label={`Supprimer la clé ${t.label}`} variant="ghost" onClick={() => revoke.mutate(t.id)}><Trash2 /></IconButton> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
