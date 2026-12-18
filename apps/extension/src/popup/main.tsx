import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Check, Copy, ExternalLink, RefreshCw, Settings, X } from "lucide-react";
import { Button, StatusBadge, formatRelative } from "@selio/ui";
import { BrandLogo } from "../shared/brand";
import { isSupportedUrl, type ExtensionStatus } from "../shared/messages";
import { activeTab, getStatus, sendToBackground, sendToContent } from "../shared/runtime";
import type { BotPageCheck } from "../content/auto";
import "../styles.css";

function Popup() {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [tab, setTab] = useState<chrome.tabs.Tab | null>(null);
  const [diag, setDiag] = useState<{ pageKind: string; ok: boolean; missing: string[]; warnings: string[]; adapterVersion: string; bot?: BotPageCheck } | null>(null);
  const [copied, setCopied] = useState(false);
  const [update, setUpdate] = useState<{ latest: string; downloadUrl: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [auto, setAuto] = useState<{ enabled: boolean; pausedLabel: string | null; lastOutcome: string | null; lastTickAt: string | null } | null>(null);
  useEffect(() => {
    void chrome.storage.local.get("update").then((r) => setUpdate((r.update as typeof update) ?? null)).catch(() => undefined);
    void getStatus().then((s) => {
      setStatus(s);
      if (s.paired) void sendToBackground({ type: "autoState" }).then((r) => {
        if (!r.ok) return;
        const d = r.data as { server: { connections: { enabled: boolean; onThisDevice?: boolean; pausedLabel: string | null }[] }; local: { lastOutcome: string | null; lastTickAt: string | null } };
        // Activée dans CE navigateur seulement (sinon, c'est un autre poste qui s'en charge).
        const on = d.server.connections.find((c) => c.enabled && c.onThisDevice);
        setAuto({ enabled: Boolean(on), pausedLabel: on?.pausedLabel ?? null, lastOutcome: d.local.lastOutcome, lastTickAt: d.local.lastTickAt });
      });
    });
    // Clic sur l'icône Selio sur une page Vinted : le panneau s'ouvre sur la page (compte à relier, outils).
    void activeTab().then((t) => {
      setTab(t);
      if (t?.id && isSupportedUrl(t.url)) void sendToContent(t.id, { type: "openPanel" });
    });
  }, []);
  const supported = isSupportedUrl(tab?.url);
  const runDiag = async () => {
    if (!tab?.id) return;
    setBusy(true);
    setCopied(false);
    const res = await sendToContent(tab.id, { type: "runDiagnostic" });
    setDiag(res?.ok ? (res.data as typeof diag) : { pageKind: "unknown", ok: false, missing: ["Selio ne répond pas sur cette page : rechargez-la"], warnings: [], adapterVersion: "?" });
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between">
        <BrandLogo height={22} />
        <Button size="sm" variant="ghost" icon={<Settings />} onClick={() => chrome.runtime.openOptionsPage()}>Options</Button>
      </div>
      {update ? (
        <div className="card border-accent p-3 text-sm" data-testid="update-banner">
          <p className="font-medium">Nouvelle version {update.latest} disponible</p>
          <p className="mt-1 text-xs text-text-muted">Téléchargez-la, décompressez-la dans le dossier actuel de l'extension (remplacer les fichiers), puis cliquez sur ↻ dans chrome://extensions et rechargez vos onglets Vinted.</p>
          <a className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent underline" href={update.downloadUrl} target="_blank" rel="noreferrer">Télécharger la version {update.latest}</a>
        </div>
      ) : null}
      <div className="card p-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-text-muted">Compte Selio</span>
          {status === null ? <StatusBadge tone="muted">…</StatusBadge> : status.paired ? <StatusBadge tone={status.lastError ? "danger" : "success"}>{status.lastError ? "À relier" : "Relié"}</StatusBadge> : <StatusBadge tone="muted">Non relié</StatusBadge>}
        </div>
        {status?.orgName ? <p className="mt-1 font-medium">{status.orgName}</p> : null}
        {status?.lastPingAt ? <p className="text-xs text-text-muted">Dernier contact {formatRelative(status.lastPingAt)}</p> : null}
        {status?.lastError ? <p className="mt-1 text-xs text-danger">{status.lastError}</p> : null}
        {status && !status.paired ? <p className="mt-1 text-xs text-text-muted">Ouvrez Selio dans ce navigateur et connectez-vous : l'extension se relie toute seule.</p> : null}
        {auto ? (
          <div className="mt-2 flex items-center justify-between gap-2" data-testid="auto-status">
            <span className="text-text-muted">Automatisation</span>
            <StatusBadge tone={!auto.enabled ? "muted" : auto.pausedLabel ? "danger" : "success"}>{!auto.enabled ? "désactivée" : auto.pausedLabel ? `en pause (${auto.pausedLabel})` : "active"}</StatusBadge>
          </div>
        ) : null}
        {auto && !auto.enabled ? (
          <div className="mt-2 rounded-md bg-surface-muted p-2 text-xs" data-testid="auto-explain">
            <p className="text-text">Avec l'automatisation, Selio répond et négocie sur Vinted tant que Chrome est ouvert, sans vous demander de valider chaque message.</p>
            <p className="mt-1 text-text-muted">Pour l'instant, Selio prépare les réponses et vous les validez dans Selio.</p>
            <Button size="sm" className="mt-2" onClick={() => chrome.runtime.openOptionsPage()} data-testid="auto-activate">Activer dans les options</Button>
          </div>
        ) : null}
        {auto?.enabled && auto.lastTickAt ? <p className="text-xs text-text-muted">Dernière vérification {formatRelative(auto.lastTickAt)}{auto.lastOutcome ? ` · ${auto.lastOutcome}` : ""}</p> : null}
      </div>
      <div className="card p-3 text-sm">
        <div className="flex items-center justify-between">
          <span className="text-text-muted">Cet onglet</span>
          <StatusBadge tone={supported ? "success" : "muted"}>{supported ? "Page Vinted" : "Autre site"}</StatusBadge>
        </div>
        <p className="mt-1 truncate text-xs text-text-muted">{tab?.url ?? "—"}</p>
        {supported ? (
          <div className="mt-2 flex gap-2">
            <Button size="sm" variant="secondary" icon={<RefreshCw />} onClick={() => void runDiag()} loading={busy} data-testid="bot-check" title="Vérifie que Selio lit bien cette page Vinted">Vérifier cette page</Button>
            <Button size="sm" variant="secondary" onClick={() => tab?.id && void sendToContent(tab.id, { type: "togglePanel" })}>Panneau</Button>
          </div>
        ) : <p className="mt-2 text-xs text-text-muted">Ouvrez vinted.fr pour utiliser Selio.</p>}
        {diag ? (
          <div className="mt-2 rounded-md bg-surface-muted p-2 text-xs">
            <p>Page : {diag.pageKind} · adaptateur {diag.adapterVersion} · {diag.ok ? "page reconnue" : "page non reconnue"}</p>
            {diag.missing.length ? <p className="text-danger">Manquant : {diag.missing.join(", ")}</p> : null}
            {diag.warnings.length ? <p className="text-text-muted">{diag.warnings.join(" · ")}</p> : null}
            {diag.bot ? (
              <div className="mt-2 border-t border-border pt-2" data-testid="bot-checks">
                <p className="font-medium">Ce que le bot trouve sur cette page{diag.bot.page === "other" ? " (ouvrez la messagerie, une conversation ou « Modifier l'annonce »)" : ""} :</p>
                <ul className="mt-1 flex flex-col gap-0.5">
                  {diag.bot.checks.map((c) => (
                    <li key={c.label} className={`flex items-center gap-1 ${c.ok ? "text-success" : "text-danger"}`}>{c.ok ? <Check className="size-3" aria-hidden /> : <X className="size-3" aria-hidden />}{c.label}</li>
                  ))}
                </ul>
                <Button size="sm" variant="ghost" className="mt-1" icon={<Copy />} onClick={() => void navigator.clipboard.writeText(botReport(tab?.url ?? "", diag.bot!)).then(() => setCopied(true))}>{copied ? "Rapport copié" : "Copier le rapport"}</Button>
                <p className="text-[11px] text-text-muted">Le rapport ne contient que la structure de la page : aucun message, pseudo ni prix.</p>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <p className="text-[11px] text-text-muted">{auto?.enabled ? "Automatisation active : les réponses partent depuis ce navigateur, au rythme choisi par Selio." : "Rien n'est envoyé sans votre accord."} Aucun mot de passe ni cookie Vinted n'est lu. Selio est indépendant de Vinted et n'est ni affilié, ni approuvé, ni sponsorisé par Vinted.</p>
      {status?.siteUrl ?? status?.apiBaseUrl ? <a className="inline-flex items-center gap-1 text-xs text-text-muted hover:text-text" href={(status.siteUrl ?? status.apiBaseUrl ?? "").replace(/\/api.*$/, "")} target="_blank" rel="noreferrer"><ExternalLink className="size-3" /> Ouvrir Selio</a> : null}
    </div>
  );
}

/** Rapport à coller au développeur : résultats et squelette anonyme de la page. */
function botReport(url: string, bot: BotPageCheck): string {
  const path = (() => {
    try {
      return new URL(url).pathname.replace(/\d{4,}/g, "#");
    } catch {
      return "?";
    }
  })();
  return [`Selio — vérification de page (${bot.page}) ${path}`, `Extension ${chrome.runtime.getManifest().version}`, "", ...bot.checks.map((c) => `${c.ok ? "OK " : "NON"} ${c.label}`), "", "Structure :", ...bot.structure].join("\n");
}

createRoot(document.getElementById("root")!).render(<StrictMode><Popup /></StrictMode>);
