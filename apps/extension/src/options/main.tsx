import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ExternalLink } from "lucide-react";
import { Alert, Button, Checkbox, Field, Input, StatusBadge, Toggle, buttonClass, formatDateTime, formatRelative } from "@selio/ui";
import { BrandLogo, StatusLine } from "../shared/brand";
import type { ExtensionAutoState } from "@selio/contracts";
import type { ExtensionStatus } from "../shared/messages";
import { getStatus, sendToBackground } from "../shared/runtime";
import "../styles.css";

const DEFAULT_API = (import.meta.env.VITE_DEFAULT_API_BASE_URL as string | undefined) ?? "http://127.0.0.1:8787";

function Options() {
  const [status, setStatus] = useState<ExtensionStatus | null>(null);
  const [apiBaseUrl, setApi] = useState(DEFAULT_API);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const [diags, setDiags] = useState<{ url: string; pageKind: string; adapterVersion: string; ok: boolean; missing: string[]; warnings: string[]; at: string }[]>([]);
  const [auto, setAuto] = useState<ExtensionAutoState | null>(null);
  const [autoMsg, setAutoMsg] = useState<{ tone: "success" | "danger" | "info"; text: string } | null>(null);
  const [ack, setAck] = useState(false);
  const refreshAuto = async () => {
    const res = await sendToBackground({ type: "autoState" });
    if (res.ok) setAuto((res.data as { server: ExtensionAutoState }).server);
    else setAutoMsg({ tone: "danger", text: res.message });
  };
  const toggleAuto = async (connectionId: string, enabled: boolean) => {
    setAutoMsg(null);
    const res = await sendToBackground({ type: "autoSet", connectionId, enabled });
    if (res.ok) {
      setAuto((res.data as { server: ExtensionAutoState }).server);
      setAutoMsg({ tone: enabled ? "success" : "info", text: enabled ? "Automatisation activée. Selio lit vos messages tant que Chrome est ouvert." : "Automatisation désactivée. Les réponses reviennent à valider dans Selio." });
    } else setAutoMsg({ tone: "danger", text: res.message });
  };
  const resumeAuto = async (connectionId: string) => {
    const res = await sendToBackground({ type: "autoResume", connectionId, acknowledge: ack });
    if (res.ok) { setAuto((res.data as { server: ExtensionAutoState }).server); setAck(false); setAutoMsg({ tone: "success", text: "Automatisation reprise." }); }
    else setAutoMsg({ tone: "danger", text: res.message });
  };
  const refresh = async () => {
    const s = await getStatus();
    if (s.paired) {
      void refreshAuto();
      void sendToBackground({ type: "vintedAccounts" }).then(async (r) => { if (r.ok) setStatus(await getStatus()); });
    }
    setStatus(s);
    if (s.apiBaseUrl) setApi(s.apiBaseUrl);
    const d = await sendToBackground({ type: "getDiagnostics" });
    if (d.ok) setDiags(d.data as typeof diags);
  };
  const [pending, setPending] = useState<{ origin: string } | null>(null);
  useEffect(() => {
    void refresh();
    void sendToBackground({ type: "pendingPairInfo" }).then((r) => setPending(r.ok ? (r.data as { origin: string } | null) : null));
  }, []);
  /** « Activer l'extension » : l'autorisation du navigateur exige ce clic, puis l'association en attente se termine. */
  const activate = async (origin: string) => {
    setBusy(true);
    setMsg(null);
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
    const res = granted ? await sendToBackground({ type: "completePendingPair" }) : { ok: false as const, code: "permission", message: `Chrome n'a pas donné l'autorisation pour ${origin}. Réessayez et cliquez « Autoriser ».` };
    setBusy(false);
    if (res.ok) { setPending(null); setMsg({ tone: "success", text: "C'est fait : l'extension est reliée à Selio. Vous pouvez fermer cet onglet." }); }
    else setMsg({ tone: "danger", text: res.message });
    await refresh();
  };
  const pair = async () => {
    setBusy(true);
    setMsg(null);
    const res = await sendToBackground({ type: "pair", apiBaseUrl: apiBaseUrl.trim(), token: token.trim() });
    setBusy(false);
    if (res.ok) { setMsg({ tone: "success", text: "C'est fait : l'extension est reliée à Selio." }); setToken(""); }
    else setMsg({ tone: "danger", text: res.message });
    await refresh();
  };
  const unpair = async () => {
    await sendToBackground({ type: "unpair" });
    setMsg({ tone: "info", text: "Extension déliée. Ouvrez Selio dans ce navigateur pour la relier à nouveau." });
    await refresh();
  };
  const site = (status?.siteUrl ?? status?.apiBaseUrl ?? "").replace(/\/api.*$/, "").replace(/\/+$/, "");
  const accounts = status?.vintedAccounts ?? [];
  const linked = accounts.find((a) => a.handle) ?? accounts[0] ?? null;
  return (
    <div className="flex flex-col gap-5">
      <header className="flex items-center justify-between">
        <BrandLogo height={26} />
        <span className="text-xs text-text-muted">Extension · version {status?.version ?? chrome.runtime.getManifest().version}</span>
      </header>

      <section className="card p-5" aria-label="État" data-testid="status-screen">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold">État</h1>
          {site ? <a className={buttonClass({ size: "sm" })} href={`${site}/app`} target="_blank" rel="noreferrer" data-testid="open-selio"><ExternalLink className="size-4" aria-hidden /> Ouvrir Selio</a> : null}
        </div>
        <div className="mt-2 divide-y divide-border">
          <StatusLine testId="status-selio" label="Compte Selio" tone={!status?.paired ? "off" : status.lastError ? "bad" : "ok"} value={!status ? "…" : !status.paired ? "Non relié" : status.lastError ? "À relier de nouveau" : (status.orgName ?? "Relié")} />
          <StatusLine testId="status-vinted" label="Compte Vinted" tone={linked ? "ok" : "off"} value={linked ? (linked.handle ? `@${linked.handle}` : linked.label) : "Aucun relié"} />
          <StatusLine label="Dernier contact" tone={status?.lastPingAt ? "ok" : "off"} value={status?.lastPingAt ? formatRelative(status.lastPingAt) : "Jamais"} />
        </div>
        {status?.lastError ? <Alert tone="danger" className="mt-3">{status.lastError}</Alert> : null}
        {status && !status.paired && !pending ? <p className="mt-3 text-sm text-text-muted">Ouvrez Selio dans ce navigateur et connectez-vous : l'extension se relie toute seule. Si rien ne se passe, utilisez un jeton (plus bas).</p> : null}
        {status?.paired && !linked ? <p className="mt-3 text-sm text-text-muted">Pour relier votre compte Vinted, ouvrez vinted.fr connecté à votre compte, puis cliquez sur le bouton Selio en bas à droite.</p> : null}
        {pending ? (
          <div className="mt-3 flex flex-col gap-2 rounded-md bg-surface-muted p-3 text-sm" id="activer" data-testid="pending-pair">
            <p>Dernière étape : autorisez l'extension à joindre <span className="font-medium">{pending.origin}</span>.</p>
            <div><Button onClick={() => void activate(pending.origin)} loading={busy}>Autoriser et relier</Button></div>
          </div>
        ) : null}
        {msg ? <Alert tone={msg.tone} className="mt-3">{msg.text}</Alert> : null}
        {status?.paired ? <div className="mt-4"><Button size="sm" variant="ghost" onClick={() => void unpair()}>Délier l'extension</Button></div> : null}
      </section>

      {!status?.paired ? (
        <section className="card p-5" aria-label="Relier avec un jeton" data-testid="manual-pairing">
          <h2 className="text-md font-semibold">Relier avec un jeton</h2>
          <p className="mt-1 text-sm text-text-muted">Si la liaison automatique ne marche pas : dans Selio, ouvrez Comptes Vinted › « Installer l'extension Selio, pas à pas » (ou Démarrage › Extension), dépliez « La liaison ne se fait pas ? Relier avec un jeton » et cliquez « Créer un jeton ». Collez-le ici.</p>
          <div className="mt-4 flex flex-col gap-3">
            <Field label="Jeton">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" placeholder="slx_…" data-testid="manual-token-input" />}</Field>
            <details className="text-sm">
              <summary className="cursor-pointer text-text-muted">Adresse du serveur</summary>
              <div className="mt-2"><Field label="Adresse du serveur Selio" hint="À changer seulement si l'équipe Selio vous le demande.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={apiBaseUrl} onChange={(e) => setApi(e.target.value)} />}</Field></div>
            </details>
            <div><Button onClick={() => void pair()} loading={busy} disabled={!token.trim() || !apiBaseUrl.trim()} data-testid="manual-token-submit">Relier</Button></div>
          </div>
        </section>
      ) : null}

      {status?.paired ? (
        <section className="card p-5 text-sm" aria-label="Automatisation complète dans ce navigateur">
          <h2 className="text-md font-semibold">Automatisation complète</h2>
          <p className="mt-1 text-text-muted">Tant que Chrome est ouvert et connecté à Vinted, Selio lit vos messages et envoie les réponses et contre-offres, sans validation de votre part. Selio choisit le rythme. Au premier CAPTCHA ou avertissement de Vinted, tout s'arrête. Aucun cookie n'est lu.</p>
          {auto === null ? <p className="mt-3 text-text-muted">Chargement…</p> : !auto.consentCurrent ? (
            <Alert tone="info" className="mt-3">
              Acceptez d'abord l'accord d'automatisation dans Selio (version {auto.consentVersion}), puis revenez ici.
              {status.siteUrl ? <> <a className="font-medium text-accent underline" href={`${status.siteUrl}/cloud/accord`} target="_blank" rel="noreferrer" data-testid="consent-link">Ouvrir l'accord</a></> : null}
            </Alert>
          ) : auto.connections.length === 0 ? (
            <p className="mt-3 text-text-muted">Aucun compte Vinted à automatiser. Ajoutez-en un dans Selio (un compte « Perso » n'est jamais automatisé).</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-3">
              {auto.connections.map((c) => (
                <li key={c.connectionId} className="flex flex-col gap-2">
                  <Toggle label={c.label} description={c.cloudActive ? "Déjà géré par Selio Cloud." : c.enabled && !c.onThisDevice ? "Activée dans un autre navigateur. Réactivez-la ici pour la déplacer." : c.enabled ? (c.lastActionAt ? `Dernière action ${formatRelative(c.lastActionAt)}` : "Activée ici. Première lecture dans la minute.") : "Désactivée."} checked={c.enabled && c.onThisDevice} onChange={(v) => void toggleAuto(c.connectionId, v)} />
                  {c.pausedReason ? (
                    <Alert tone="danger">
                      <p>En pause : {c.pausedLabel}. Rien n'est retenté. Vérifiez votre compte sur Vinted, puis reprenez.</p>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} label="J'ai vérifié mon compte Vinted" />
                        <Button size="sm" onClick={() => void resumeAuto(c.connectionId)}>Reprendre</Button>
                      </div>
                    </Alert>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-text-muted">Un compte Vinted par profil Chrome. Pour plusieurs comptes, créez un profil Chrome par compte.</p>
          {autoMsg ? <Alert tone={autoMsg.tone} className="mt-3">{autoMsg.text}</Alert> : null}
        </section>
      ) : null}

      <section className="card p-5 text-sm">
        <h2 className="text-md font-semibold">Ce que fait l'extension</h2>
        <ul className="mt-2 flex flex-col gap-1.5 text-text-muted">
          <li>Lit la page Vinted ouverte : annonce, dressing, messagerie, formulaire de vente.</li>
          <li>Vous demande de confirmer avant chaque action, sauf si l'automatisation complète est activée.</li>
          <li>Ne lit ni mot de passe ni cookie Vinted. Le jeton Selio reste dans l'extension.</li>
        </ul>
        <p className="mt-3 text-xs text-text-muted">Selio est indépendant de Vinted et n'est ni affilié, ni approuvé, ni sponsorisé par Vinted.</p>
      </section>

      <details className="card p-5 text-sm">
        <summary className="cursor-pointer font-semibold">Diagnostic des pages</summary>
        {diags.length === 0 ? <p className="mt-2 text-text-muted">Rien pour l'instant. Sur une page Vinted, ouvrez la fenêtre Selio et cliquez « Vérifier cette page ».</p> : (
          <ul className="mt-2 divide-y divide-border">
            {diags.map((d, i) => (
              <li key={i} className="py-2">
                <p className="flex items-center gap-2"><StatusBadge tone={d.ok ? "success" : "danger"}>{d.ok ? "Reconnue" : "Non reconnue"}</StatusBadge><span>{d.pageKind} · {d.adapterVersion}</span><span className="text-xs text-text-muted">{formatDateTime(d.at)}</span></p>
                <p className="truncate text-xs text-text-muted">{d.url}</p>
                {d.missing.length ? <p className="text-xs text-danger">Manquant : {d.missing.join(", ")}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Options /></StrictMode>);
