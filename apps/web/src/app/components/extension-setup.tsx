import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Check, Copy, Download, KeyRound, MoreVertical, Pin, Plus, Puzzle, RefreshCw, ShieldCheck } from "lucide-react";
import { can } from "@selio/domain";
import { Alert, Button, StatusBadge, buttonClass, cn } from "@selio/ui";
import { apiBaseUrl } from "../../lib/env";
import { pairingErrorMessage, useExtensionBridge } from "../../lib/extension-bridge";
import { useClient, useDataMode, useSession } from "../../lib/data/provider";

/** Archive de l'extension servie par le site lui-même (construite au build Netlify, voir apps/web/scripts/extension-zip.mjs). */
export const EXTENSION_ZIP_PATH = "/extension/selio-extension.zip";
/** Fiche de l'extension sur le Chrome Web Store : installation en un clic, mises à jour par Chrome. */
export const CHROME_WEB_STORE_URL = "https://chromewebstore.google.com/detail/mindocnojjokpbiakankkjmmnnbhnfmk";
/** Adresse de l'API que l'extension doit appeler : celle du site (relais /api/*), déjà pré-remplie dans ses options. */
export function extensionApiAddress(): string {
  return apiBaseUrl || (typeof window !== "undefined" ? window.location.origin : "");
}

function Step({ n, title, children, done }: { n: number; title: string; children: ReactNode; done?: boolean }) {
  return (
    <li className="relative flex gap-3 md:gap-4" aria-label={`Étape ${n} : ${title}`}>
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold", done ? "border-success bg-success text-white" : "border-border-strong bg-surface text-text")} aria-hidden>
        {done ? <Check className="size-4" /> : n}
      </span>
      <div className="min-w-0 flex-1 pb-2">
        <h3 className="text-base font-semibold text-text">{title}</h3>
        <div className="mt-2 flex flex-col gap-3 text-sm text-text-muted">{children}</div>
      </div>
    </li>
  );
}

/** Schéma de la barre d'outils : icône des extensions (pièce de puzzle), puis l'épingle à côté de Selio. */
function PinSketch() {
  return (
    <figure className="max-w-xl" data-testid="schema-epingler">
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm" aria-hidden>
        <div className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-2">
          <span className="flex-1 truncate rounded-md bg-surface px-2 py-0.5 font-mono text-[11px] text-text-muted">www.vinted.fr</span>
          <span className="flex size-6 items-center justify-center rounded-md text-text ring-2 ring-accent"><Puzzle className="size-3.5" /></span>
          <MoreVertical className="size-3.5 text-text-muted" />
        </div>
        <div className="ml-auto w-64 max-w-full border-l border-border p-2">
          <p className="px-1 pb-1 text-[11px] font-semibold text-text-muted">Extensions</p>
          <div className="flex items-center gap-2 rounded-md bg-surface-muted px-2 py-1.5">
            <img src="/favicon-32.png" alt="" className="size-4 rounded" />
            <span className="min-w-0 flex-1 truncate text-xs text-text">Selio — assistant revendeur</span>
            <span className="flex size-5 items-center justify-center rounded text-accent ring-2 ring-accent"><Pin className="size-3" /></span>
          </div>
        </div>
      </div>
      <figcaption className="mt-1.5 text-xs text-text-muted">Schéma : la pièce de puzzle à droite de la barre d'adresse, puis l'épingle à côté de « Selio — assistant revendeur ». Le logo Selio reste alors visible.</figcaption>
    </figure>
  );
}

/** État de l'extension dans ce navigateur : détectée, reliée automatiquement, ou à activer (un clic). */
export function ExtensionStatus() {
  const mode = useDataMode();
  const bridge = useExtensionBridge();
  const badge = {
    unknown: <StatusBadge tone="muted">Recherche de l'extension…</StatusBadge>,
    absent: <StatusBadge tone="muted">Extension non détectée</StatusBadge>,
    detected: <StatusBadge tone="accent">Extension détectée</StatusBadge>,
    pairing: <StatusBadge tone="accent">Liaison en cours…</StatusBadge>,
    paired: <StatusBadge tone="success">Extension reliée</StatusBadge>,
    permission_required: <StatusBadge tone="warning">À activer</StatusBadge>,
    error: <StatusBadge tone="danger">Liaison impossible</StatusBadge>,
    outdated: <StatusBadge tone="warning">Extension à mettre à jour</StatusBadge>,
    demo: <StatusBadge tone="muted">Démonstration</StatusBadge>,
  }[bridge.status];
  return (
    <div className="flex flex-col gap-2 rounded-md border border-border bg-surface p-3" data-testid="extension-status" data-status={bridge.status}>
      <div className="flex flex-wrap items-center gap-2">
        {badge}
        {bridge.version ? <span className="num text-xs">version {bridge.version}</span> : null}
      </div>
      {bridge.status === "paired" ? <p className="text-sm text-text">L'extension est reliée à votre compte Selio{bridge.orgName ? ` (${bridge.orgName})` : ""}, automatiquement : aucun jeton à copier.</p> : null}
      {bridge.status === "absent" || bridge.status === "unknown" ? <p className="text-sm">Une fois l'extension installée, rechargez cette page : elle se relie toute seule à votre compte Selio.</p> : null}
      {bridge.status === "permission_required" ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm">Le navigateur doit autoriser l'extension à joindre Selio. Un clic suffit :</p>
          <div><Button onClick={() => bridge.activate()}>Activer l'extension</Button></div>
        </div>
      ) : null}
      {mode === "demo" ? <p className="text-xs">En démonstration, l'extension ne se relie pas : utilisez Selio en mode connecté.</p> : null}
      {bridge.message ? <Alert tone={bridge.status === "error" ? "danger" : bridge.status === "outdated" ? "warning" : "info"}>{bridge.message}</Alert> : null}
      {bridge.status === "error" || bridge.status === "outdated" ? (
        <div><Button variant="secondary" size="sm" onClick={() => bridge.retry()} data-testid="extension-retry"><RefreshCw aria-hidden /> Réessayer</Button></div>
      ) : null}
      {mode !== "demo" && bridge.status !== "paired" && bridge.status !== "unknown" ? <ManualTokenFallback /> : null}
    </div>
  );
}

/**
 * Repli manuel (si la liaison automatique échoue) : un jeton d'extension créé ici, affiché une seule fois, à coller
 * dans les Options de l'extension (section « Relier avec un jeton »).
 */
export function ManualTokenFallback() {
  const client = useClient();
  const session = useSession().data ?? null;
  const canPair = session ? can(session.role, "tokens.manage") : false;
  const [secret, setSecret] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!session) return null;
  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      setSecret((await client.createExtensionToken({ label: "Extension (jeton de secours)" })).secret);
    } catch (e) {
      setError(pairingErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="rounded-md border border-border p-3 text-sm" data-testid="manual-token">
      <summary className="flex cursor-pointer items-center gap-2 font-medium text-text"><KeyRound className="size-4 text-accent" aria-hidden />Relier avec un jeton (secours)</summary>
      <div className="mt-3 flex flex-col gap-3 text-text-muted">
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Créez un jeton ci-dessous et copiez-le (il ne sera affiché qu'une fois).</li>
          <li>Clic droit sur l'icône Selio de la barre d'outils › <span className="font-medium text-text">Options</span>.</li>
          <li>Dans « Relier avec un jeton », collez-le puis cliquez <span className="font-medium text-text">Relier</span>. Adresse de Selio : <span className="font-mono text-xs text-text">{extensionApiAddress()}</span></li>
        </ol>
        {canPair ? (
          <div><Button variant="secondary" size="sm" onClick={() => void create()} loading={busy} data-testid="manual-token-create">Créer un jeton</Button></div>
        ) : <p>Votre rôle ne permet pas de créer de jeton : demandez au titulaire ou à un administrateur.</p>}
        {error ? <Alert tone="danger">{error}</Alert> : null}
        {secret ? (
          <Alert tone="warning" title="Copiez ce jeton maintenant : il ne sera plus affiché">
            <span className="block break-all font-mono text-sm text-text" data-testid="manual-token-secret">{secret}</span>
            <Button className="mt-2" variant="secondary" size="sm" onClick={() => void navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => setCopied(false))}><Copy aria-hidden /> {copied ? "Copié" : "Copier"}</Button>
            <span className="mt-1 block text-xs">Valable 90 jours. Pour le révoquer : Options de l'extension › Dissocier.</span>
          </Alert>
        ) : null}
      </div>
    </details>
  );
}

/**
 * Installation guidée de l'extension Selio, depuis le site : télécharger, installer dans Chrome, Edge ou Brave
 * (elle se relie seule à votre compte Selio, sans jeton), puis ajouter ses comptes Vinted en un clic depuis Vinted
 * (sans jamais de mot de passe Vinted) et, en option, la configuration de départ. Utilisée dans Démarrage
 * (/app/onboarding) et dans Comptes Vinted. Le jeton à coller reste possible en secours (Comptes Vinted › Avancé).
 */
export function ExtensionInstallGuide({ showSetup = false }: { showSetup?: boolean }) {
  const paired = useExtensionBridge().status === "paired";
  return (
    <ol className="flex flex-col gap-5" aria-label="Installer l'extension Selio, étape par étape" data-testid="extension-guide">
      <Step n={1} title="Ajouter l'extension à Chrome" done={paired}>
        <p>Sur un ordinateur, avec Chrome, Edge ou Brave (l'extension ne fonctionne pas sur téléphone).</p>
        <div className="flex flex-wrap items-center gap-3">
          <a href={CHROME_WEB_STORE_URL} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "accent" })} data-testid="extension-store">
            <Download aria-hidden /> Ajouter à Chrome
          </a>
          <span className="text-xs">Gratuit, depuis le Chrome Web Store · mises à jour automatiques</span>
        </div>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Sur la fiche du Chrome Web Store, cliquez <span className="font-medium text-text">« Ajouter à Chrome »</span>, puis <span className="font-medium text-text">« Ajouter l'extension »</span>.</li>
          <li><span className="font-medium text-text">Épinglez-la</span> : pièce de puzzle à droite de la barre d'adresse, puis l'épingle à côté de « Selio — assistant revendeur ».</li>
          <li>Revenez sur Selio, connecté à votre compte : l'extension s'y relie <span className="font-medium text-text">toute seule</span>, sans jeton à copier.</li>
        </ol>
        <PinSketch />
        <ExtensionStatus />
      </Step>

      <Step n={2} title="Ajouter vos comptes Vinted">
        <p className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /><span>Selio ne vous demande jamais votre mot de passe Vinted. Connectez-vous à Vinted comme d'habitude, dans ce même navigateur : l'extension lit seulement les pages Vinted que vous ouvrez.</span></p>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Ouvrez vinted.fr (ou .be, .com), connecté au compte à ajouter.</li>
          <li>Cliquez sur le logo Selio (pièce de puzzle › Selio ; si le navigateur le demande, autorisez l'accès au site).</li>
          <li>Sur la page, le panneau Selio propose « Connectez votre compte Vinted à Selio » : cliquez <span className="font-medium text-text">« Relier @votre-pseudo »</span>. Le compte arrive dans Selio en catégorie « Vente », modifiable ensuite.</li>
          <li>Plusieurs comptes Vinted : un compte Vinted par profil Chrome (Chrome › Profils › Ajouter). Installez l'extension dans chaque profil et reliez-y son compte.</li>
        </ol>
        <div><Link to="/app/accounts?ajouter=1" className={buttonClass({ variant: "secondary" })}><Plus aria-hidden /> Ajouter un compte à la main</Link></div>
      </Step>

      {showSetup ? (
        <Step n={3} title="Configuration de départ">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            <li><Link to="/app/automatisation/negociation" className="font-medium text-text underline underline-offset-2">Marges et négociation</Link> : votre marge minimale et la remise maximale acceptée.</li>
            <li><Link to="/app/automatisation" className="font-medium text-text underline underline-offset-2">Automatisations</Link> : choisissez ce que Selio fait seul, compte par compte.</li>
            <li><Link to="/studio" className="font-medium text-text underline underline-offset-2">Selio Studio</Link> : une première annonce à partir de vos photos.</li>
            <li><Link to="/app/onboarding" className="font-medium text-text underline underline-offset-2">Démarrage</Link> : les étapes restantes, à votre rythme.</li>
          </ul>
        </Step>
      ) : null}
    </ol>
  );
}
