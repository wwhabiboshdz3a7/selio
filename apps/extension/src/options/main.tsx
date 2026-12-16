import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ReactNode } from "react";
import { CheckCircle2, CircleAlert, ExternalLink, KeyRound, Link2, Puzzle, UserRound } from "lucide-react";
import { Alert, Button, Checkbox, Field, Input, StatusBadge, Toggle, buttonClass, formatDateTime, formatRelative } from "@selio/ui";
import type { ExtensionAutoState } from "@selio/contracts";
import type { ExtensionStatus } from "../shared/messages";
import { getStatus, sendToBackground } from "../shared/runtime";
import "../styles.css";

const DEFAULT_API = (import.meta.env.VITE_DEFAULT_API_BASE_URL as string | undefined) ?? "http://127.0.0.1:8787";

function StatusRow({ icon, label, value, hint, ok, testId }: { icon: ReactNode; label: string; value: string; hint: string; ok: boolean; testId: string }) {
  return (
    <div className="flex items-start gap-3 py-3" data-testid={testId} data-ok={ok ? "oui" : "non"}>
      <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent [&>svg]:size-[18px]">{icon}</span>
      <div className="min-w-0 flex-1">
        <dt className="text-xs text-text-muted">{label}</dt>
        <dd className="flex items-center gap-1.5 font-medium text-text">
          {ok ? <CheckCircle2 className="size-4 shrink-0 text-success" aria-label="oui" /> : <CircleAlert className="size-4 shrink-0 text-danger" aria-label="non" />}
          <span className="truncate">{value}</span>
        </dd>
        <dd className="mt-0.5 text-xs text-text-muted">{hint}</dd>
      </div>
    </div>
  );
}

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
      setAutoMsg({ tone: enabled ? "success" : "info", text: enabled ? "Automatisation complète activée : tant que ce navigateur est ouvert, Selio lit votre messagerie et envoie les réponses automatiques dans un onglet en arrière-plan." : "Automatisation complète désactivée : les réponses en attente reviennent à valider dans Selio." });
    } else setAutoMsg({ tone: "danger", text: res.message });
  };
  const resumeAuto = async (connectionId: string) => {
    const res = await sendToBackground({ type: "autoResume", connectionId, acknowledge: ack });
    if (res.ok) { setAuto((res.data as { server: ExtensionAutoState }).server); setAck(false); setAutoMsg({ tone: "success", text: "Automatisation complète reprise." }); }
    else setAutoMsg({ tone: "danger", text: res.message });
  };
  const refresh = async () => {
    const s = await getStatus();
    if (s.paired) {
      void refreshAuto();
      // Comptes Vinted reliés (pour l'écran d'état) : relus auprès de Selio, gardés en cache par le service worker.
      void sendToBackground({ type: "vintedAccounts" }).then(async (r) => { if (r.ok) setStatus(await getStatus()); });
    }
    setStatus(s);
    if (s.apiBaseUrl) setApi(s.apiBaseUrl);
    const d = await sendToBackground({ type: "getDiagnostics" });
    if (d.ok) setDiags(d.data as typeof diags);
  };
  const [pending, setPending] = useState<{ origin: string } | null>(null);
  const linked = (status?.vintedAccounts ?? []).filter((a) => a.status !== "disabled");
  const siteUrl = status?.siteUrl && /^https?:\/\//.test(status.siteUrl) ? status.siteUrl : null;
  const manualOpen = typeof location !== "undefined" && location.hash === "#jeton";
  useEffect(() => {
    void refresh();
    void sendToBackground({ type: "pendingPairInfo" }).then((r) => setPending(r.ok ? (r.data as { origin: string } | null) : null));
  }, []);
  /** « Activer l'extension » : l'autorisation du navigateur exige ce clic, puis l'association en attente se termine. */
  const activate = async (origin: string) => {
    setBusy(true);
    setMsg(null);
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
    const res = granted ? await sendToBackground({ type: "completePendingPair" }) : { ok: false as const, code: "permission", message: `Autorisation refusée pour ${origin} : l'extension ne peut pas joindre Selio.` };
    setBusy(false);
    if (res.ok) { setPending(null); setMsg({ tone: "success", text: "Extension reliée à Selio. Vous pouvez fermer cet onglet." }); }
    else setMsg({ tone: "danger", text: res.message });
    await refresh();
  };
  const pair = async () => {
    setBusy(true);
    setMsg(null);
    const res = await sendToBackground({ type: "pair", apiBaseUrl: apiBaseUrl.trim(), token: token.trim() });
    setBusy(false);
    if (res.ok) { setMsg({ tone: "success", text: "Extension reliée à Selio. Le jeton reste dans le stockage de l'extension." }); setToken(""); }
    else setMsg({ tone: "danger", text: res.message });
    await refresh();
  };
  const unpair = async () => {
    await sendToBackground({ type: "unpair" });
    setMsg({ tone: "info", text: "Extension dissociée : son jeton a été révoqué. Rouvrez Selio dans ce navigateur pour la relier à nouveau." });
    await refresh();
  };
  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <img src="brand/logo-noir.png" alt="Selio" className="h-7 w-auto dark:hidden" />
        <img src="brand/logo-blanc.png" alt="Selio" className="hidden h-7 w-auto dark:block" />
        <span className="text-xs text-text-muted">Options de l'extension · version {status?.version ?? "…"}</span>
      </header>
      <section className="card p-4" aria-label="État de l'extension" data-testid="status-screen">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-md font-semibold">État</h1>
          {siteUrl ? <a className={buttonClass({ variant: "accent", size: "sm" })} href={`${siteUrl}/app`} target="_blank" rel="noreferrer" data-testid="open-selio"><ExternalLink aria-hidden /> Ouvrir Selio</a> : null}
        </div>
        <dl className="mt-3 divide-y divide-border text-sm">
          <StatusRow icon={<Link2 aria-hidden />} label="Compte Selio" ok={Boolean(status?.paired && !status.tokenRejected)} testId="row-selio"
            value={status?.paired ? (status.tokenRejected ? "Jeton refusé" : `Connecté${status.orgName ? ` · ${status.orgName}` : ""}`) : "Non connecté"}
            hint={status?.paired ? (status.tokenRejected ? (status.lastError ?? "Jeton refusé.") : (status.pairedVia === "manual" ? "Relié avec un jeton." : "Relié automatiquement depuis le site.")) : "Ouvrez Selio dans ce navigateur, connecté à votre compte : l'extension se relie toute seule."} />
          <StatusRow icon={<UserRound aria-hidden />} label="Compte Vinted" ok={linked.length > 0} testId="row-vinted"
            value={linked.length ? linked.map((a) => (a.handle ? `@${a.handle}` : a.label)).join(", ") : "Non relié"}
            hint={linked.length ? "Un compte Vinted par profil Chrome." : "Ouvrez vinted.fr connecté à votre compte, puis cliquez le bouton Selio en bas à droite › « Relier »."} />
          <StatusRow icon={<Puzzle aria-hidden />} label="Extension" ok testId="row-version" value={`Version ${status?.version ?? "…"}`} hint="Mise à jour automatique par le Chrome Web Store." />
        </dl>
        {status?.paired ? <div className="mt-3 flex justify-end"><Button variant="ghost" size="sm" onClick={() => void unpair()}>Dissocier</Button></div> : null}
        {pending && !status?.paired ? (
          <div className="mt-3 flex flex-col gap-2 rounded-md bg-surface-muted p-3 text-sm" id="activer" data-testid="pending-pair">
            <p>Selio demande à relier l'extension à <span className="font-medium">{pending.origin}</span>. Le navigateur doit d'abord l'autoriser à joindre cette adresse.</p>
            <div><Button onClick={() => void activate(pending.origin)} loading={busy}>Activer l'extension</Button></div>
          </div>
        ) : null}
        {msg ? <Alert tone={msg.tone} className="mt-3">{msg.text}</Alert> : null}
      </section>
      {!status?.paired ? (
        <details className="card p-4 text-sm" data-testid="manual-pairing" open={manualOpen}>
          <summary className="flex cursor-pointer items-center gap-2 font-medium"><KeyRound className="size-4 text-accent" aria-hidden />Relier avec un jeton (secours)</summary>
          <p className="mt-2 text-text-muted">Si la liaison automatique échoue : dans Selio, sur la page Démarrage, ouvrez « Relier avec un jeton (secours) », créez un jeton, puis collez-le ici.</p>
          <div className="mt-3 flex flex-col gap-3">
            <Field label="Jeton d'extension" hint="Commence par slx_. Affiché une seule fois dans Selio.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={token} onChange={(e) => setToken(e.target.value)} type="password" autoComplete="off" data-testid="manual-token-input" />}</Field>
            <Field label="Adresse de Selio" hint="Déjà remplie : ne la changez que si l'équipe Selio vous le demande.">{(p) => <Input id={p.id} aria-describedby={p.describedBy} value={apiBaseUrl} onChange={(e) => setApi(e.target.value)} />}</Field>
            <div><Button onClick={() => void pair()} loading={busy} disabled={!token.trim() || !apiBaseUrl.trim()} data-testid="manual-pair">Relier</Button></div>
          </div>
        </details>
      ) : null}
      {status?.paired ? (
        <div className="card p-4 text-sm" aria-label="Automatisation complète dans ce navigateur">
          <h2 className="text-md font-semibold">Automatisation complète dans ce navigateur</h2>
          <p className="mt-1 text-text-muted">Sans Selio Cloud : tant que ce Chrome est ouvert et connecté à Vinted, Selio lit votre messagerie et envoie les réponses et la négociation automatiques, sans validation (l'activation crée les règles de réponse IA et de négociation et coupe la validation avant envoi), dans un onglet en arrière-plan ouvert puis refermé. Le serveur décide du rythme ; au premier CAPTCHA ou avertissement de Vinted, tout s'arrête et reprend tout seul après une pause. Les baisses et hausses de prix décidées sous vos annonces passent aussi par ici. Aucun cookie n'est lu.</p>
          {auto === null ? <p className="mt-2 text-text-muted">Chargement…</p> : !auto.consentCurrent ? (
            <Alert tone="info" className="mt-3">
              Acceptez d'abord l'accord pour l'automatisation complète (extension ou Cloud, version {auto.consentVersion}) dans Selio : il vaut pour l'extension quel que soit votre forfait. Puis revenez ici.
              {status.siteUrl ? <> <a className="font-medium text-accent underline" href={`${status.siteUrl}/cloud/accord`} target="_blank" rel="noreferrer" data-testid="consent-link">Ouvrir l'accord dans Selio</a></> : <> (Selio › Selio Cloud › Accord)</>}
            </Alert>
          ) : auto.connections.length === 0 ? (
            <p className="mt-2 text-text-muted">Aucun compte Vinted automatisable (ajoutez-en un dans Selio ; un compte Perso n'est jamais automatisé).</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-3">
              {auto.connections.map((c) => (
                <li key={c.connectionId} className="flex flex-col gap-2">
                  <Toggle label={c.label} description={c.cloudActive ? "Déjà actif dans Selio Cloud : le Cloud s'en charge en premier." : c.enabled && !c.onThisDevice ? "Activée dans un autre navigateur : ce navigateur ne fait rien. Réactivez-la ici pour l'y déplacer." : c.enabled ? (c.lastActionAt ? `Dernière action ${formatRelative(c.lastActionAt)}` : "Activée dans ce navigateur : première lecture dans la minute.") : "Désactivée (par défaut)."} checked={c.enabled && c.onThisDevice} onChange={(v) => void toggleAuto(c.connectionId, v)} />
                  {c.pausedReason ? (
                    <Alert tone="danger">
                      <p>En pause : {c.pausedLabel}. Rien n'est retenté. Vérifiez le compte dans Vinted, puis reprenez.</p>
                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <Checkbox checked={ack} onChange={(e) => setAck(e.target.checked)} label="J'ai vérifié mon compte dans Vinted" />
                        <Button size="sm" onClick={() => void resumeAuto(c.connectionId)}>Reprendre</Button>
                      </div>
                    </Alert>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-xs text-text-muted">Un seul compte Vinted par navigateur, et ce navigateur doit être connecté à CE compte Vinted : sinon rien n'est lu ni envoyé (« Mauvais compte Vinted connecté dans ce navigateur »). Lecture régulière de la messagerie ; chaque action est inscrite au journal de Selio (source « navigateur »).</p>
          {autoMsg ? <Alert tone={autoMsg.tone} className="mt-3">{autoMsg.text}</Alert> : null}
        </div>
      ) : null}
      <div className="card p-4 text-sm">
        <h2 className="text-md font-semibold">Ce que fait l'extension</h2>
        <ul className="mt-2 list-disc pl-5 text-text-muted">
          <li>Lit la page article ou conversation que vous avez ouverte sur vinted.fr (adaptateurs versionnés, échec propre si la page change).</li>
          <li>Propose de capturer un article vers votre stock et de préparer une réponse. Vous confirmez chaque action.</li>
          <li>Sans l'automatisation complète, n'envoie jamais de message à votre place : le texte est inséré dans le champ, vous cliquez sur Envoyer. Avec elle (désactivée par défaut, ci-dessus), envoie les réponses automatiques décidées par Selio.</li>
          <li>Ne stocke ni mot de passe ni cookie Vinted ; le jeton Selio reste dans le stockage de l'extension et peut être révoqué depuis l'application.</li>
          <li>Permissions : stockage, onglet actif, réveils programmés (automatisation complète), vinted.fr/.be/.com, le site Selio (association automatique) et l'adresse de l'API Selio fixée à la construction de l'extension.</li>
        </ul>
        <p className="mt-2 text-xs text-text-muted">Les adaptateurs sont construits sur des fixtures et restent expérimentaux tant qu'ils n'ont pas été validés sur le site réel. Selio est indépendant de Vinted et n'est ni affilié, ni approuvé, ni sponsorisé par Vinted.</p>
      </div>
      <div className="card p-4 text-sm">
        <h2 className="text-md font-semibold">Diagnostics de compatibilité</h2>
        {diags.length === 0 ? <p className="mt-2 text-text-muted">Aucun diagnostic. Ouvrez une page prise en charge puis lancez « Diagnostic » depuis le popup.</p> : (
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
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><Options /></StrictMode>);
