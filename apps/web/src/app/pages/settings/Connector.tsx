import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Bot, Copy, KeyRound, Trash2 } from "lucide-react";
import { can } from "@selio/domain";
import { Alert, Button, Card, IconButton, Input, PageHeader, SoonBadge, formatDate, formatRelative } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";

/** Ce que l'assistant peut faire avec Selio : lu dans la même liste que le serveur (packages/core/src/services/mcp.ts). */
const TOOLS: { name: string; text: string; writes?: boolean }[] = [
  { name: "resume_boutique", text: "Vos ventes, votre chiffre d'affaires et ce qui se vend le mieux." },
  { name: "lister_articles", text: "Vos articles, par statut, marque ou catégorie." },
  { name: "voir_article", text: "Le détail d'un article." },
  { name: "regles_stock", text: "Vos règles de republication par catégorie." },
  { name: "ajouter_regle_stock", text: "Créer une règle de republication (il vous demande confirmation).", writes: true },
  { name: "filtres_track", text: "Vos filtres suivis dans Track." },
  { name: "creer_brouillon_annonce", text: "Préparer un brouillon d'annonce, en stock (rien n'est publié).", writes: true },
];

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-text">{label}</p>
        <Button size="sm" variant="ghost" icon={<Copy />} onClick={() => { void navigator.clipboard?.writeText(text); setCopied(true); }}>{copied ? "Copié" : "Copier"}</Button>
      </div>
      <pre className="overflow-x-auto rounded-md border border-border bg-surface-muted p-3 font-mono text-xs leading-relaxed text-text">{text}</pre>
    </div>
  );
}

/**
 * Paramètres › Connecteur IA (MCP) : brancher Selio dans Claude, Cursor ou tout client MCP avec un jeton personnel.
 * Le connecteur lit et prépare dans Selio ; il ne publie, n'écrit et n'achète jamais sur Vinted.
 */
export default function Connector() {
  const client = useClient();
  const session = useRequiredSession();
  const canManage = can(session.role, "tokens.manage");
  const tokens = useQuery({ queryKey: ["extension-tokens"], queryFn: () => client.listExtensionTokens() });
  const mine = (tokens.data ?? []).filter((t) => t.scopes.includes("mcp") && !t.revokedAt);
  const [label, setLabel] = useState("Claude");
  const [secret, setSecret] = useState<string | null>(null);
  const create = useAppMutation(() => client.createMcpToken({ label }), { invalidate: ["extension-tokens"], success: "Jeton créé", onSuccess: (r) => setSecret(r.secret) });
  const revoke = useAppMutation((id: string) => client.revokeExtensionToken(id), { invalidate: ["extension-tokens"], success: "Jeton révoqué" });
  const url = `${typeof window !== "undefined" ? window.location.origin : "https://selio.fr"}/api/mcp`;
  const token = secret ?? "VOTRE_JETON";

  return (
    <>
      <PageHeader title="Connecteur IA (MCP)" description="Parlez à Selio depuis Claude ou Cursor : « combien j'ai vendu cette semaine ? », « quels jeans dorment depuis 30 jours ? », « crée une règle : doudounes femme, republier après 7 jours »." />
      <div className="flex flex-col gap-6">
        <Card>
          <h2 className="flex items-center gap-2 text-md font-bold text-text"><Bot className="size-4 text-accent" aria-hidden />Ce que l'assistant peut faire</h2>
          <ul className="mt-3 flex flex-col gap-1.5 text-sm text-text">
            {TOOLS.map((t) => <li key={t.name}><span className="font-mono text-xs text-text-muted">{t.name}</span> — {t.text}{t.writes ? <span className="ml-1 text-xs font-semibold text-warning">modifie Selio</span> : null}</li>)}
          </ul>
          <p className="mt-3 text-sm text-text-muted">Il voit ce que <strong className="text-text">votre rôle</strong> voit, montants masqués compris. Il ne publie, n'écrit et n'achète <strong className="text-text">jamais</strong> sur Vinted : ça reste le travail de l'extension et de Selio Cloud.</p>
        </Card>

        <Card>
          <h2 className="flex items-center gap-2 text-md font-bold text-text"><KeyRound className="size-4 text-accent" aria-hidden />1. Créer votre jeton</h2>
          {canManage ? (
            <div className="mt-3 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm font-medium text-text">Nom du jeton<Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={80} className="w-56" /></label>
              <Button onClick={() => create.mutate(undefined)} loading={create.isPending} data-testid="mcp-token-create">Créer un jeton</Button>
            </div>
          ) : <p className="mt-2 text-sm text-text-muted">Votre rôle ne permet pas de créer de jeton : demandez au titulaire.</p>}
          {secret ? (
            <Alert tone="warning" className="mt-4" title="Copiez ce jeton maintenant : il ne sera plus affiché">
              <span className="block break-all font-mono text-sm" data-testid="mcp-token-secret">{secret}</span>
              Gardez-le comme un mot de passe : il donne accès à Selio avec vos droits. Valable un an, révocable ici.
            </Alert>
          ) : null}
          {mine.length ? (
            <ul className="mt-4 flex flex-col divide-y divide-border rounded-md border border-border">
              {mine.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                  <span className="min-w-0"><span className="font-medium text-text">{t.label}</span> <span className="font-mono text-xs text-text-muted">{t.prefix}…</span><span className="block text-xs text-text-muted">{t.lastUsedAt ? `Utilisé ${formatRelative(t.lastUsedAt)}` : "Jamais utilisé"} · expire le {formatDate(t.expiresAt)}</span></span>
                  {canManage ? <IconButton label={`Révoquer le jeton ${t.label}`} variant="ghost" onClick={() => revoke.mutate(t.id)}><Trash2 /></IconButton> : null}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>

        <Card>
          <h2 className="text-md font-bold text-text">2. Brancher Selio dans votre assistant</h2>
          <p className="mt-1 text-sm text-text-muted">Adresse du connecteur : <span className="font-mono text-text">{url}</span></p>
          <div className="mt-4 flex flex-col gap-5">
            <CopyBlock label="Claude Code (terminal)" text={`claude mcp add --transport http selio ${url} --header "Authorization: Bearer ${token}"`} />
            <CopyBlock label="Claude Desktop (Réglages › Développeur › Modifier la configuration)" text={JSON.stringify({ mcpServers: { selio: { command: "npx", args: ["-y", "mcp-remote", url, "--header", `Authorization: Bearer ${token}`] } } }, null, 2)} />
            <CopyBlock label="Cursor (fichier .cursor/mcp.json)" text={JSON.stringify({ mcpServers: { selio: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed border-border-strong p-3 text-sm text-text-muted">
              <SoonBadge /> Claude.ai et ChatGPT dans le navigateur : ils demandent une connexion « Se connecter avec Selio », qui arrive bientôt.
            </div>
          </div>
        </Card>
      </div>
    </>
  );
}
