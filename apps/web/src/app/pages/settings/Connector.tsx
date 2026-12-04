import { useState } from "react";
import { Link } from "react-router";
import { Bot, Copy, KeyRound, ShieldCheck } from "lucide-react";
import { Button, Card, PageHeader, SoonBadge, buttonClass } from "@selio/ui";

/**
 * Paramètres › Connecteur IA (MCP), en langage simple (retour d'Ibrahim) : ce que l'assistant peut faire, avec des
 * exemples, ce qu'il ne fait jamais, puis comment le brancher. Les clés se créent dans Paramètres › Sécurité.
 * La liste suit les outils du serveur (packages/core/src/services/mcp.ts).
 */
const CAN: { title: string; examples: string[]; writes?: boolean }[] = [
  { title: "Vous résumer votre boutique", examples: ["Combien j'ai vendu cette semaine ?", "Qu'est-ce qui se vend le mieux en ce moment ?"] },
  { title: "Retrouver vos articles", examples: ["Quels jeans sont en ligne depuis plus de 30 jours ?", "Montre-moi mes articles Nike en stock."] },
  { title: "Lire et créer vos règles de stock", examples: ["Quelles sont mes règles de republication ?", "Crée une règle : doudounes, republier après 7 jours."], writes: true },
  { title: "Voir vos filtres Track", examples: ["Quels filtres je suis dans Track ?"] },
  { title: "Préparer un brouillon d'annonce", examples: ["Prépare une annonce pour un pull Ralph Lauren taille M, très bon état."], writes: true },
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

export default function Connector() {
  const url = `${typeof window !== "undefined" ? window.location.origin : "https://selio.fr"}/api/mcp`;
  const token = "VOTRE_CLE";
  return (
    <>
      <PageHeader title="Connecteur IA (MCP)" description="Posez vos questions sur votre boutique directement à votre assistant IA (Claude, Cursor…), en français, comme à un collègue. Il va chercher la réponse dans Selio." />
      <div className="flex flex-col gap-6">
        <Card>
          <h2 className="flex items-center gap-2 text-md font-bold text-text"><Bot className="size-4 text-accent" aria-hidden />Ce que l'IA peut faire pour vous</h2>
          <ul className="mt-3 grid gap-3 md:grid-cols-2" data-testid="mcp-capabilities">
            {CAN.map((c) => (
              <li key={c.title} className="rounded-md border border-border p-3">
                <p className="text-base font-semibold text-text">{c.title}{c.writes ? <span className="ml-2 text-xs font-semibold text-text-muted">(vous demande confirmation)</span> : null}</p>
                <ul className="mt-1 flex flex-col gap-0.5 text-sm text-text-muted">{c.examples.map((e) => <li key={e}>« {e} »</li>)}</ul>
              </li>
            ))}
          </ul>
          <p className="mt-4 flex items-start gap-2 text-sm text-text-muted"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /><span>Il voit seulement ce que <strong className="text-text">votre rôle</strong> voit (montants masqués compris). Il ne publie, ne modifie et n'achète <strong className="text-text">jamais rien sur Vinted</strong> : il lit Selio et prépare des brouillons, c'est tout.</span></p>
        </Card>

        <Card>
          <h2 className="flex flex-wrap items-center gap-2 text-md font-bold text-text">En un clic depuis Claude.ai ou ChatGPT <SoonBadge /></h2>
          <p className="mt-1 text-sm text-text-muted">Bientôt : un bouton « Se connecter avec Selio » dans Claude.ai et ChatGPT, sans rien copier. En attendant, le branchement ci-dessous marche avec Claude Desktop, Claude Code et Cursor.</p>
        </Card>

        <Card>
          <h2 className="text-md font-bold text-text">Brancher Selio dans votre assistant (Claude Desktop, Claude Code, Cursor)</h2>
          <ol className="mt-2 flex list-decimal flex-col gap-1 pl-5 text-sm text-text">
            <li>Créez une clé dans <strong>Paramètres › Sécurité › Clés du connecteur IA</strong>.</li>
            <li>Copiez le bloc de votre assistant ci-dessous et remplacez <span className="font-mono">VOTRE_CLE</span> par la clé.</li>
            <li>Redémarrez l'assistant, puis demandez-lui : « Combien j'ai vendu cette semaine ? »</li>
          </ol>
          <Link to="/app/settings/security#cles-ia" className={`${buttonClass({ variant: "secondary", size: "sm" })} mt-3`}><KeyRound aria-hidden />Créer une clé</Link>
          <div className="mt-5 flex flex-col gap-5">
            <CopyBlock label="Claude Desktop (Réglages › Développeur › Modifier la configuration)" text={JSON.stringify({ mcpServers: { selio: { command: "npx", args: ["-y", "mcp-remote", url, "--header", `Authorization: Bearer ${token}`] } } }, null, 2)} />
            <CopyBlock label="Claude Code (terminal)" text={`claude mcp add --transport http selio ${url} --header "Authorization: Bearer ${token}"`} />
            <CopyBlock label="Cursor (fichier .cursor/mcp.json)" text={JSON.stringify({ mcpServers: { selio: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)} />
          </div>
        </Card>
      </div>
    </>
  );
}
