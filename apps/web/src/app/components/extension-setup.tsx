import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { Check, Copy, Download, FileText, Folder, FolderOpen, MoreVertical, Pin, Plus, Puzzle, ShieldCheck } from "lucide-react";
import { Alert, Button, StatusBadge, buttonClass, cn, useToast } from "@selio/ui";
import { apiBaseUrl } from "../../lib/env";
import { useExtensionBridge } from "../../lib/extension-bridge";
import { useDataMode } from "../../lib/data/provider";

/** Archive de l'extension servie par le site lui-même (construite au build Netlify, voir apps/web/scripts/extension-zip.mjs). */
export const EXTENSION_ZIP_PATH = "/extension/selio-extension.zip";
const EXTENSION_INFO_PATH = "/extension/selio-extension.json";

interface ExtensionPackage {
  version: string;
  bytes: number;
}

/** Fiche de l'archive (version, taille), ou null si ce site ne la sert pas (développement, build sans extension). */
async function fetchExtensionPackage(): Promise<ExtensionPackage | null> {
  try {
    const res = await fetch(EXTENSION_INFO_PATH, { cache: "no-store" });
    // Sans fichier, l'hébergeur renvoie la page de l'application (HTML) : pas d'archive.
    if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return null;
    const data = (await res.json()) as Partial<ExtensionPackage>;
    return typeof data.version === "string" && typeof data.bytes === "number" ? { version: data.version, bytes: data.bytes } : null;
  } catch {
    return null;
  }
}

/** Adresse de l'API que l'extension doit appeler : celle du site (relais /api/*), déjà pré-remplie dans ses options. */
export function extensionApiAddress(): string {
  return apiBaseUrl || (typeof window !== "undefined" ? window.location.origin : "");
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const { toast } = useToast();
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={done ? <Check /> : <Copy />}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          window.setTimeout(() => setDone(false), 2000);
        } catch {
          toast({ tone: "danger", title: "Copie impossible", description: "Sélectionnez le texte et copiez-le avec Ctrl + C." });
        }
      }}
    >
      {done ? "Copié" : "Copier"}
    </Button>
  );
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

/** Schéma de la page des extensions du navigateur : « Mode développeur » puis « Charger l'extension non empaquetée ». */
function ExtensionsPageSketch() {
  return (
    <figure className="max-w-xl" data-testid="schema-page-extensions">
      <div className="overflow-hidden rounded-lg border border-border bg-surface shadow-sm" aria-hidden>
        <div className="flex items-center gap-2 border-b border-border bg-surface-muted px-3 py-2">
          <span className="flex gap-1"><span className="size-2 rounded-full bg-border-strong" /><span className="size-2 rounded-full bg-border-strong" /><span className="size-2 rounded-full bg-border-strong" /></span>
          <span className="flex-1 truncate rounded-md bg-surface px-2 py-0.5 font-mono text-[11px] text-text">chrome://extensions</span>
        </div>
        <div className="flex items-center justify-between gap-3 px-3 py-2.5">
          <span className="text-sm font-semibold text-text">Extensions</span>
          <span className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs font-medium text-text ring-2 ring-accent">
            Mode développeur
            <span className="relative inline-block h-4 w-7 rounded-full bg-accent"><span className="absolute top-0.5 right-0.5 size-3 rounded-full bg-white" /></span>
          </span>
        </div>
        <div className="flex flex-wrap gap-2 border-t border-border px-3 py-2.5">
          <span className="rounded-md border border-accent bg-accent-soft px-2 py-1 text-xs font-semibold text-text ring-2 ring-accent">Charger l'extension non empaquetée</span>
          <span className="rounded-md border border-border px-2 py-1 text-xs text-text-muted">Empaqueter l'extension</span>
          <span className="rounded-md border border-border px-2 py-1 text-xs text-text-muted">Mettre à jour</span>
        </div>
        <div className="mx-3 mb-3 flex items-center gap-2 rounded-md border border-border p-2">
          <img src="/favicon-32.png" alt="" className="size-5 rounded" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-text">Selio — assistant revendeur</span>
            <span className="block truncate text-[11px] text-text-muted">Chargée depuis le dossier selio-extension</span>
          </span>
          <span className="relative inline-block h-4 w-7 rounded-full bg-accent"><span className="absolute top-0.5 right-0.5 size-3 rounded-full bg-white" /></span>
        </div>
      </div>
      <figcaption className="mt-1.5 text-xs text-text-muted">Schéma : en haut à droite, « Mode développeur » activé ; puis le bouton « Charger l'extension non empaquetée ». Dans Edge, l'interrupteur est dans la colonne de gauche.</figcaption>
    </figure>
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

/** Schéma du dossier décompressé : c'est le dossier qui contient manifest.json qu'il faut choisir. */
function FolderSketch() {
  const file = (name: string, strong = false) => (
    <span className={cn("flex items-center gap-1.5 pl-6 text-xs", strong ? "font-semibold text-text" : "text-text-muted")}><FileText className="size-3.5" aria-hidden />{name}</span>
  );
  return (
    <figure className="max-w-xl" data-testid="schema-dossier">
      <div className="rounded-lg border border-border bg-surface p-3 shadow-sm" aria-hidden>
        <span className="flex items-center gap-1.5 text-xs font-semibold text-text">
          <Folder className="size-3.5 text-accent" />selio-extension
          <span className="rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-accent ring-1 ring-accent">← choisissez ce dossier</span>
        </span>
        <span className="mt-1 flex flex-col gap-0.5">
          {file("manifest.json", true)}
          {file("LISEZ-MOI.txt")}
          {file("background.js")}
          {file("content.js")}
          <span className="flex items-center gap-1.5 pl-6 text-xs text-text-muted"><Folder className="size-3.5" aria-hidden />icons</span>
        </span>
      </div>
      <figcaption className="mt-1.5 text-xs text-text-muted">Schéma : choisissez le dossier qui contient manifest.json, pas le fichier .zip. Si le dossier ne contient qu'un autre dossier « selio-extension », choisissez ce dossier intérieur.</figcaption>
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
      {bridge.message ? <Alert tone={bridge.status === "error" ? "danger" : "info"}>{bridge.message}</Alert> : null}
    </div>
  );
}

/**
 * Installation guidée de l'extension Selio, depuis le site : télécharger, installer dans Chrome, Edge ou Brave
 * (elle se relie seule à votre compte Selio, sans jeton), puis ajouter ses comptes Vinted en un clic depuis Vinted
 * (sans jamais de mot de passe Vinted) et, en option, la configuration de départ. Utilisée dans Démarrage
 * (/app/onboarding) et dans Comptes Vinted. Le jeton à coller reste possible en secours (Comptes Vinted › Avancé).
 */
export function ExtensionInstallGuide({ showSetup = false }: { showSetup?: boolean }) {
  const pkg = useQuery({ queryKey: ["extension-package"], queryFn: fetchExtensionPackage, staleTime: 5 * 60_000 });
  const paired = useExtensionBridge().status === "paired";
  return (
    <ol className="flex flex-col gap-5" aria-label="Installer l'extension Selio, étape par étape" data-testid="extension-guide">
      <Step n={1} title="Télécharger l'extension">
        <p>Sur un ordinateur, avec Chrome, Edge ou Brave (l'extension ne fonctionne pas sur téléphone).</p>
        <div className="flex flex-wrap items-center gap-3">
          {pkg.data ? (
            <a href={EXTENSION_ZIP_PATH} download="selio-extension.zip" className={buttonClass({ variant: "accent" })} data-testid="extension-download">
              <Download aria-hidden /> Télécharger l'extension
            </a>
          ) : (
            <span className={cn(buttonClass({ variant: "accent" }), "pointer-events-none opacity-60")} aria-disabled="true">
              <Download aria-hidden /> Télécharger l'extension
            </span>
          )}
          {pkg.data ? <span className="num text-xs">Fichier selio-extension.zip · version {pkg.data.version} · {Math.max(1, Math.round(pkg.data.bytes / 1024))} Ko</span> : null}
        </div>
        {pkg.isFetched && !pkg.data ? <div data-testid="extension-unavailable"><Alert tone="warning">Le fichier de l'extension n'est pas disponible sur cette installation : il est construit à la mise en ligne du site. Demandez-le à l'équipe Selio.</Alert></div> : null}
      </Step>

      <Step n={2} title="L'installer dans le navigateur" done={paired}>
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            <span className="inline-flex items-center gap-1 font-medium text-text"><FolderOpen className="size-3.5" aria-hidden />Décompressez le fichier</span> :
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
              <li>Windows : clic droit sur selio-extension.zip › « Extraire tout… » › « Extraire ». Windows crée un dossier « selio-extension » ; ouvrez-le : manifest.json doit être visible directement dedans.</li>
              <li>Mac : double-cliquez sur le fichier (Safari l'a parfois déjà décompressé) ; le dossier « selio-extension » apparaît dans Téléchargements.</li>
            </ul>
            Rangez ce dossier à un endroit stable, par exemple dans Documents : le navigateur le relit à chaque démarrage, ne le supprimez pas. Le fichier LISEZ-MOI.txt du dossier rappelle ces étapes.
          </li>
          <li>
            Ouvrez la page des extensions en collant cette adresse dans la barre d'adresse (un site ne peut pas l'ouvrir pour vous) :
            <span className="mt-1.5 flex flex-wrap gap-2">
              {[["Chrome", "chrome://extensions"], ["Edge", "edge://extensions"], ["Brave", "brave://extensions"]].map(([name, url]) => (
                <span key={url} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1">
                  <span className="text-xs text-text-muted">{name}</span>
                  <code className="font-mono text-xs text-text">{url}</code>
                  <CopyButton value={url!} label={`Copier l'adresse ${url}`} />
                </span>
              ))}
            </span>
          </li>
          <li>Activez le <span className="font-medium text-text">Mode développeur</span> (en haut à droite ; dans Edge, dans la colonne de gauche).</li>
          <li>Cliquez <span className="font-medium text-text">« Charger l'extension non empaquetée »</span> et <span className="font-medium text-text">choisissez le dossier qui contient manifest.json</span> (pas le fichier .zip).</li>
          <li><span className="font-medium text-text">Épinglez-la</span> : pièce de puzzle à droite de la barre d'adresse, puis l'épingle à côté de « Selio — assistant revendeur ».</li>
        </ol>
        <div className="grid gap-4 lg:grid-cols-2">
          <FolderSketch />
          <ExtensionsPageSketch />
          <PinSketch />
        </div>
        <p>Revenez ensuite sur Selio, connecté à votre compte : l'extension s'y relie <span className="font-medium text-text">toute seule</span>, sans jeton à copier.</p>
        <ExtensionStatus />
        <p className="text-xs">Le navigateur peut signaler les extensions en mode développeur au démarrage : c'est normal tant que Selio n'est pas publiée sur le Chrome Web Store ; gardez-la activée.</p>
      </Step>

      <Step n={3} title="Ajouter vos comptes Vinted">
        <p className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /><span>Selio ne vous demande jamais votre mot de passe Vinted. Connectez-vous à Vinted comme d'habitude, dans ce même navigateur : l'extension lit seulement les pages Vinted que vous ouvrez.</span></p>
        <ol className="flex list-decimal flex-col gap-1 pl-5">
          <li>Ouvrez vinted.fr (ou .be, .com), connecté au compte à ajouter.</li>
          <li>Cliquez sur le logo Selio (pièce de puzzle › Selio ; si le navigateur le demande, autorisez l'accès au site).</li>
          <li>Sur la page, le panneau Selio propose « Connectez votre compte Vinted à Selio » : cliquez <span className="font-medium text-text">« Oui, me connecter »</span>. Le compte arrive dans Selio en catégorie « Vente », modifiable ensuite.</li>
          <li>Plusieurs comptes Vinted : connectez-vous à chacun tour à tour et recommencez.</li>
        </ol>
        <div><Link to="/app/accounts?ajouter=1" className={buttonClass({ variant: "secondary" })}><Plus aria-hidden /> Ajouter un compte à la main</Link></div>
      </Step>

      {showSetup ? (
        <Step n={4} title="Configuration de départ">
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
