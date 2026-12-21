import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ClipboardCopy, Download, FlaskConical, ImagePlus, OctagonX, Play, Timer } from "lucide-react";
import {
  REAL_TEST_RUN_STATUS_LABELS, realTestSummaryText, summarizeRealTestSteps,
  type RealTestRunView, type RealTestStepStatus, type RealTestStepView, type RealTestsLaunchInput, type RealTestsOverview,
} from "@selio/contracts";
import { Alert, Button, Card, Checkbox, EmptyState, Field, Input, PageHeader, Select, StatusBadge, cn, formatDateTime, useToast } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { downloadFile } from "../../../lib/download";
import { STEP_STATUS_LABEL, countdown, formatDuration, groupSteps, metricLabel, metricValue, reportJson, reportText, vintedRefFrom } from "../../../lib/real-tests";
import { reducePhoto } from "../../../lib/studio/reduce";
import { errorMessage } from "../../../lib/errors";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";

/**
 * Selio Admin › Tests réels : un clic lance, sur la machine de production, une batterie de vérifications de bout en
 * bout (serveur, IA, Studio, prix, photos, e-mails, paiement, compte Vinted de test de l'équipe, automatisations),
 * avec en option des actions réelles sur le compte de test et le « Scénario complet ». Le worker fait le travail ;
 * cette page suit la progression toutes les 3 secondes.
 */

const TONE: Record<RealTestStepStatus, "success" | "danger" | "warning" | "muted" | "accent"> = { ok: "success", fail: "danger", warning: "warning", skipped: "muted", pending: "muted", running: "accent" };

function StepBadge({ status }: { status: RealTestStepStatus }) {
  return <StatusBadge tone={TONE[status]}>{STEP_STATUS_LABEL[status]}</StatusBadge>;
}

const active = (r: RealTestRunView | null | undefined) => !!r && (r.status === "queued" || r.status === "running");

export default function AdminRealTests() {
  const client = useClient();
  const overview = useQuery({ queryKey: ["admin-real-tests"], queryFn: () => client.adminRealTestsOverview(), refetchInterval: (q) => (active(q.state.data?.active) ? 5_000 : 30_000) });
  const [selected, setSelected] = useState<string | null>(null);
  const runId = selected ?? overview.data?.active?.id ?? overview.data?.runs[0]?.id ?? null;
  return (
    <>
      <PageHeader
        eyebrow="Selio Admin · Technique"
        title="Tests réels"
        description="Vérifiez en un clic que tout marche vraiment sur le serveur de production : serveur, IA (avec sa vitesse), Studio, prix, photos, e-mails, paiement, et le compte Vinted de test de l'équipe. Rien n'est fait sur un compte client."
      />
      <QueryBoundary query={overview} skeleton="spinner">
        {(o) => (
          <div className="flex flex-col gap-6">
            {o.active ? null : <LaunchCard o={o} onLaunched={(r) => setSelected(r.id)} />}
            {runId ? <RunView runId={runId} /> : <EmptyState icon={<FlaskConical />} title="Aucune batterie lancée" description="Choisissez le compte de test puis touchez « Lancer la batterie ». Comptez 5 à 15 minutes." />}
            <History runs={o.runs} selected={runId} onSelect={setSelected} />
          </div>
        )}
      </QueryBoundary>
    </>
  );
}

// ---------------------------------------------------------------- lancement

function Consent({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return <Checkbox className="text-sm font-medium" checked={checked} onChange={(e) => onChange(e.target.checked)} label="J'autorise des actions réelles sur ce compte de test" />;
}

function Optional({ title, children, enabled, onToggle, note }: { title: string; children: ReactNode; enabled: boolean; onToggle: (v: boolean) => void; note: string }) {
  return (
    <div className={cn("rounded-lg border border-border p-3", enabled && "border-accent/50 bg-accent-soft/30")}>
      <Checkbox className="font-medium" checked={enabled} onChange={(e) => onToggle(e.target.checked)} label={title} />
      <p className="mt-1 text-xs text-text-muted">{note}</p>
      {enabled ? <div className="mt-3 flex flex-col gap-3">{children}</div> : null}
    </div>
  );
}

function LaunchCard({ o, onLaunched }: { o: RealTestsOverview; onLaunched: (r: RealTestRunView) => void }) {
  const client = useClient();
  const { toast } = useToast();
  const [connectionId, setConnectionId] = useState<string>(o.accounts[0]?.connectionId ?? "");
  const [searchText, setSearchText] = useState("jean levis 501");
  const [msg, setMsg] = useState({ on: false, ref: "", ok: false });
  const [rep, setRep] = useState({ on: false, ref: "", ok: false });
  const [sc, setSc] = useState({ on: false, delay: 60, reply: "", cleanup: true, ok: false });
  const [photos, setPhotos] = useState<{ name: string; url: string }[]>([]);
  const [reducing, setReducing] = useState(false);
  // Compte d'un client (il a donné son accord) : recherché par nom, accord coché obligatoire.
  const [clientMode, setClientMode] = useState(false);
  const [clientQuery, setClientQuery] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientConsent, setClientConsent] = useState(false);
  const clientAccounts = useQuery({ queryKey: ["admin-real-tests-clients", clientQuery], queryFn: () => client.adminRealTestsClientAccounts(clientQuery), enabled: clientMode });
  const clientAccount = clientMode ? (clientAccounts.data ?? []).find((a) => a.connectionId === clientId) ?? null : null;
  const account = clientMode ? clientAccount : o.accounts.find((a) => a.connectionId === connectionId) ?? null;

  const problems: string[] = [];
  if (msg.on && !vintedRefFrom(msg.ref)) problems.push("Message de test : indiquez le numéro ou le lien de la conversation.");
  if (msg.on && !msg.ok) problems.push("Message de test : cochez l'autorisation.");
  if (rep.on && !vintedRefFrom(rep.ref)) problems.push("Republication : indiquez le numéro ou le lien de l'annonce.");
  if (rep.on && !rep.ok) problems.push("Republication : cochez l'autorisation.");
  if (sc.on && (photos.length < 3 || photos.length > 8)) problems.push("Scénario complet : ajoutez 3 à 8 photos.");
  if (sc.on && !sc.ok) problems.push("Scénario complet : cochez l'autorisation.");
  if ((msg.on || rep.on || sc.on) && !account) problems.push("Choisissez le compte Vinted de test.");
  if (clientMode && !clientAccount) problems.push("Compte d'un client : choisissez le compte.");
  if (clientMode && clientAccount && !clientConsent) problems.push("Compte d'un client : cochez l'accord du client.");

  const launch = useAppMutation((input: RealTestsLaunchInput) => client.adminLaunchRealTests(input), { invalidate: ["admin-real-tests"], success: "Batterie lancée", onSuccess: (r) => onLaunched(r) });
  const submit = () => {
    const input: RealTestsLaunchInput = {
      connectionId: account ? account.connectionId : null,
      ...(clientMode && clientAccount ? { clientOrgId: clientAccount.orgId, clientConsent: true as const } : {}),
      searchText: searchText.trim() || "jean levis 501",
      sendMessage: msg.on ? { conversationRef: vintedRefFrom(msg.ref)!, authorized: true } : null,
      republish: rep.on ? { listingRef: vintedRefFrom(rep.ref)!, authorized: true } : null,
      scenario: sc.on ? { photos: photos.map((p) => p.url), editDelayMinutes: sc.delay, replyConversationRef: sc.reply ? vintedRefFrom(sc.reply) : null, cleanup: sc.cleanup, authorized: true } : null,
    };
    launch.mutate(input);
  };
  const addPhotos = async (files: FileList | null) => {
    if (!files) return;
    setReducing(true);
    const next = [...photos];
    try {
      for (const f of Array.from(files).slice(0, 8 - next.length)) {
        try {
          const r = await reducePhoto(f);
          next.push({ name: f.name, url: r.url });
        } catch (err) {
          toast({ tone: "danger", title: `Photo refusée : ${f.name}`, description: errorMessage(err) });
        }
      }
      setPhotos(next);
    } finally {
      setReducing(false);
    }
  };

  return (
    <Card data-testid="real-tests-launch">
      <h2 className="mb-1 text-md font-semibold">Lancer la batterie</h2>
      <p className="mb-4 text-sm text-text-muted">Une seule batterie à la fois, {o.config.maxMinutes} minutes au plus. Les étapes sans réglage sont « ignorées » avec la raison, jamais réussies par défaut.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="md:col-span-2 flex flex-col gap-2 rounded-md border border-border p-3" data-testid="client-account">
          <Checkbox label="Tester sur le compte d'un client (il a donné son accord)" checked={clientMode} onChange={(e) => { setClientMode(e.target.checked); setClientId(""); setClientConsent(false); }} />
          {clientMode ? (
            <div className="grid gap-3 md:grid-cols-2">
              <Field label="Rechercher le client" hint="Nom de sa boutique ou de son compte Vinted.">
                {(f) => <Input id={f.id} aria-describedby={f.describedBy} value={clientQuery} onChange={(e) => setClientQuery(e.target.value)} placeholder="ex. Boutique de Laura" />}
              </Field>
              <Field label="Compte du client">
                {(f) => <Select id={f.id} value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="Compte du client">
                  <option value="">{clientAccounts.isLoading ? "Recherche…" : (clientAccounts.data ?? []).length ? "Choisissez le compte" : "Aucun compte trouvé"}</option>
                  {(clientAccounts.data ?? []).map((a) => <option key={a.connectionId} value={a.connectionId}>{a.label} · {a.orgName}{a.usage === "personal" ? " (Perso)" : ""}</option>)}
                </Select>}
              </Field>
              <div className="md:col-span-2">
                <Checkbox label="Le client a donné son accord : les actions réelles cochées plus bas (message, republication, scénario) se feront sur son vrai compte Vinted." checked={clientConsent} onChange={(e) => setClientConsent(e.target.checked)} />
              </div>
            </div>
          ) : null}
        </div>
        {clientMode ? null : <Field label="Compte Vinted de test" hint={o.accounts.length === 0 ? "Aucun compte Vinted dans votre organisation ni dans une organisation de test désignée (REAL_TESTS_ORG_IDS)." : "Comptes de l'équipe seulement."}>
          {(f) => <Select id={f.id} aria-describedby={f.describedBy} value={connectionId} onChange={(e) => setConnectionId(e.target.value)} aria-label="Compte Vinted de test">
            <option value="">Aucun (étapes Vinted ignorées)</option>
            {o.accounts.map((a) => (
              <option key={a.connectionId} value={a.connectionId}>{a.label} · {a.orgName}{a.usage === "personal" ? " (Perso)" : ""}{a.cloud?.hasSession ? " · Cloud connecté" : ""}</option>
            ))}
          </Select>}
        </Field>}
        <Field label="Recherche de test (Track / Bot)" hint="Quelques mots, lus une fois sur le catalogue public.">
          {(f) => <Input id={f.id} aria-describedby={f.describedBy} value={searchText} onChange={(e) => setSearchText(e.target.value)} maxLength={60} />}
        </Field>
      </div>
      {account ? (
        <p className="mt-2 text-xs text-text-muted" data-testid="real-tests-account-state">
          Selio Cloud : {account.cloud ? (account.cloud.hasSession ? `session enregistrée (${account.cloud.status})` : `pas de session (${account.cloud.status})`) : "non activé"} · Extension : {account.extension?.lastSeenAt ? `vue le ${formatDateTime(account.extension.lastSeenAt)}` : "jamais vue"}{account.extension?.fullAuto ? ` · automatisation complète ${account.extension.deviceBound ? "liée à un navigateur" : "sans navigateur lié"}` : ""}
        </p>
      ) : null}

      <div className="mt-5 flex flex-col gap-3">
        <p className="text-xs font-bold tracking-wider text-text uppercase">Actions réelles (facultatives, décochées par défaut)</p>
        <Optional title="Envoyer un message de test" enabled={msg.on} onToggle={(v) => setMsg({ ...msg, on: v, ok: false })} note="Par Selio Cloud, dans une conversation du compte de test que vous choisissez. Texte fixe : « Message de test Selio (vérification technique), merci de l'ignorer. »">
          <Field label="Conversation (numéro ou lien Vinted)">{(f) => <Input id={f.id} aria-describedby={f.describedBy} value={msg.ref} onChange={(e) => setMsg({ ...msg, ref: e.target.value })} placeholder="https://www.vinted.fr/inbox/123456789" />}</Field>
          <Consent checked={msg.ok} onChange={(v) => setMsg({ ...msg, ok: v })} />
        </Optional>
        <Optional title="Republier une annonce" enabled={rep.on} onToggle={(v) => setRep({ ...rep, on: v, ok: false })} note={o.config.heavyActions ? "Par l'extension (Chrome ouvert sur Vinted, automatisation complète activée) : copie publiée puis ancienne annonce supprimée." : "Actions lourdes fermées sur le serveur (CLOUD_HEAVY_ACTIONS=false) : l'étape sera ignorée."}>
          <Field label="Annonce (numéro ou lien Vinted)">{(f) => <Input id={f.id} aria-describedby={f.describedBy} value={rep.ref} onChange={(e) => setRep({ ...rep, ref: e.target.value })} placeholder="https://www.vinted.fr/items/123456789" />}</Field>
          <Consent checked={rep.ok} onChange={(v) => setRep({ ...rep, ok: v })} />
        </Optional>
        <Optional title="Scénario complet" enabled={sc.on} onToggle={(v) => setSc({ ...sc, on: v, ok: false })} note="Vos photos → annonce Studio → publication sur Vinted par l'extension → modification du prix après le délai → réponses automatiques → Track et Bot → suppression. La batterie reste « en cours » pendant le délai.">
          <div>
            <label className="press inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-border px-3 text-sm font-medium hover:bg-surface-muted">
              <ImagePlus className="size-4" aria-hidden />{reducing ? "Réduction…" : "Ajouter des photos (3 à 8)"}
              <input type="file" accept="image/*" multiple className="sr-only" data-testid="real-tests-photos" onChange={(e) => void addPhotos(e.target.files)} />
            </label>
            {photos.length ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {photos.map((p, i) => (
                  <button key={`${p.name}-${i}`} type="button" title="Retirer" onClick={() => setPhotos(photos.filter((_, j) => j !== i))} className="size-16 overflow-hidden rounded-md border border-border">
                    <img src={p.url} alt={`Photo ${i + 1}`} className="size-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Modification après (minutes)">{(f) => <Input id={f.id} aria-describedby={f.describedBy} type="number" min={1} max={240} value={sc.delay} onChange={(e) => setSc({ ...sc, delay: Math.max(1, Math.min(240, Number(e.target.value) || 60)) })} />}</Field>
            <Field label="Conversation de test pour les réponses (facultatif)">{(f) => <Input id={f.id} aria-describedby={f.describedBy} value={sc.reply} onChange={(e) => setSc({ ...sc, reply: e.target.value })} placeholder="numéro ou lien Vinted" />}</Field>
          </div>
          <Checkbox className="text-sm" checked={sc.cleanup} onChange={(e) => setSc({ ...sc, cleanup: e.target.checked })} label="Supprimer l'annonce de test à la fin" />
          <Consent checked={sc.ok} onChange={(v) => setSc({ ...sc, ok: v })} />
        </Optional>
      </div>

      {problems.length ? <Alert tone="warning" className="mt-4">{problems.join(" ")}</Alert> : null}
      <div className="mt-5 flex justify-end">
        <Button variant="accent" onClick={submit} loading={launch.isPending} disabled={problems.length > 0 || reducing} data-testid="real-tests-start"><Play className="size-4" aria-hidden />Lancer la batterie</Button>
      </div>
    </Card>
  );
}

// ---------------------------------------------------------------- suivi d'une batterie

function useNow(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

function RunView({ runId }: { runId: string }) {
  const client = useClient();
  const { toast } = useToast();
  const q = useQuery({ queryKey: ["admin-real-test", runId], queryFn: () => client.adminRealTestRun(runId), refetchInterval: (qq) => (active(qq.state.data) ? 3_000 : false) });
  const cancel = useAppMutation(() => client.adminCancelRealTests(runId), { invalidate: ["admin-real-tests", "admin-real-test"], success: "Batterie arrêtée" });
  const now = useNow(!!q.data?.resumeAt);
  return (
    <QueryBoundary query={q} skeleton="spinner">
      {(run) => {
        const steps = run.steps ?? [];
        const sum = summarizeRealTestSteps(steps);
        const done = steps.filter((s) => s.status !== "pending" && s.status !== "running").length;
        const copy = async () => {
          try {
            await navigator.clipboard.writeText(reportText(run));
            toast({ tone: "success", title: "Rapport copié" });
          } catch {
            toast({ tone: "danger", title: "Copie impossible : utilisez le téléchargement" });
          }
        };
        return (
          <div className="flex flex-col gap-4" data-testid="real-tests-run">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs text-text-muted">Batterie du {formatDateTime(run.createdAt)}{run.requestedByName ? ` · lancée par ${run.requestedByName}` : ""}{run.connectionLabel ? ` · compte ${run.connectionLabel}` : ""}</p>
                  <p className="mt-1 text-lg font-bold text-text" data-testid="real-tests-summary">{realTestSummaryText(sum)}</p>
                  <p className="text-sm text-text-muted">{REAL_TEST_RUN_STATUS_LABELS[run.status]} · {done}/{steps.length} étape(s) terminée(s){run.error ? ` · ${run.error}` : ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {active(run) ? <Button variant="secondary" size="sm" onClick={() => cancel.mutate(undefined)} loading={cancel.isPending}><OctagonX className="size-4" aria-hidden />Arrêter</Button> : null}
                  <Button variant="secondary" size="sm" onClick={() => void copy()} data-testid="real-tests-copy"><ClipboardCopy className="size-4" aria-hidden />Exporter le rapport</Button>
                  <Button variant="ghost" size="sm" onClick={() => downloadFile(`selio-tests-reels-${run.createdAt.slice(0, 10)}.json`, reportJson(run), "application/json;charset=utf-8")}><Download className="size-4" aria-hidden />JSON</Button>
                </div>
              </div>
              {steps.length ? (
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Progression">
                  <div className="h-full bg-accent transition-all" style={{ width: `${Math.round((done / steps.length) * 100)}%` }} />
                </div>
              ) : null}
              {run.resumeAt ? (
                <Alert tone="info" className="mt-3">
                  <span className="inline-flex items-center gap-1.5" data-testid="real-tests-countdown"><Timer className="size-4" aria-hidden />Scénario complet : modification de l'annonce dans <strong className="num">{countdown(run.resumeAt, now)}</strong> ({formatDateTime(run.resumeAt)}). Laissez Chrome ouvert sur Vinted avec le compte de test.</span>
                </Alert>
              ) : null}
              {run.status === "queued" ? <Alert tone="info" className="mt-3">En attente du worker… Si rien ne bouge après une minute, vérifiez que le worker tourne (Supervision).</Alert> : null}
            </Card>
            {groupSteps(steps).map((g) => (
              <Card key={g.category} padding="none">
                <h3 className="px-4 pt-3 text-md font-semibold md:px-5">{g.label}</h3>
                <ul className="mt-2 divide-y divide-border" aria-label={g.label}>
                  {g.steps.map((s) => <StepRow key={s.id} s={s} />)}
                </ul>
                {g.category === "vinted" ? <ManualChecklist /> : null}
              </Card>
            ))}
          </div>
        );
      }}
    </QueryBoundary>
  );
}

function StepRow({ s }: { s: RealTestStepView }) {
  const metrics = Object.entries(s.metrics ?? {});
  return (
    <li className="px-4 py-3 md:px-5" data-testid={`step-${s.key}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 font-medium text-text">{s.name}</span>
        <span className="flex items-center gap-2"><span className="num text-xs text-text-muted">{formatDuration(s.durationMs)}</span><StepBadge status={s.status} /></span>
      </div>
      {s.message ? <p className="mt-1 text-sm text-text-muted">{s.message}</p> : null}
      {s.hint ? <p className="mt-1 text-sm text-text">→ {s.hint}</p> : null}
      {metrics.length ? (
        <details className="mt-1 text-xs text-text-muted">
          <summary className="cursor-pointer select-none">Détails</summary>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {metrics.map(([k, v]) => (
              <div key={k} className="contents"><dt>{metricLabel(k)}</dt><dd className="num text-text">{metricValue(v)}</dd></div>
            ))}
          </dl>
        </details>
      ) : null}
    </li>
  );
}

/** Partie que le serveur ne peut pas faire : un humain ouvre Vinted et l'extension. */
function ManualChecklist() {
  const items = useMemo(() => [
    "Ouvrir Chrome sur vinted.fr, connecté au compte de test de l'équipe.",
    "Vérifier la pastille verte sur le bouton Selio (compte Vinted relié).",
    "Cliquer le bouton Selio : le panneau s'ouvre, le compte est reconnu.",
    "Options de l'extension : « Automatisation complète » activée dans CE navigateur (pour la publication et les réponses).",
    "Relancer la batterie : l'étape « Extension Chrome » doit dire « vue il y a moins d'une heure ».",
  ], []);
  const [done, setDone] = useState<boolean[]>(() => items.map(() => false));
  return (
    <div className="border-t border-border px-4 py-3 md:px-5" data-testid="real-tests-checklist">
      <p className="mb-2 text-sm font-semibold text-text">À faire à la main (le serveur ne pilote pas votre navigateur)</p>
      <ul className="flex flex-col gap-1.5">
        {items.map((t, i) => (
          <li key={t}><Checkbox className="text-sm" checked={done[i]} onChange={(e) => setDone(done.map((d, j) => (j === i ? e.target.checked : d)))} label={t} /></li>
        ))}
      </ul>
      {done.every(Boolean) ? <p className="mt-2 inline-flex items-center gap-1 text-sm text-success"><CheckCircle2 className="size-4" aria-hidden />Partie manuelle faite.</p> : null}
    </div>
  );
}

function History({ runs, selected, onSelect }: { runs: RealTestRunView[]; selected: string | null; onSelect: (id: string) => void }) {
  if (runs.length === 0) return null;
  return (
    <Card padding="none">
      <h2 className="px-4 pt-4 text-md font-semibold md:px-5">Batteries précédentes</h2>
      <ul className="mt-2 divide-y divide-border" data-testid="real-tests-history">
        {runs.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => onSelect(r.id)} className={cn("flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left text-sm hover:bg-surface-muted md:px-5", selected === r.id && "bg-accent-soft/40")}>
              <span className="num text-text-muted">{formatDateTime(r.createdAt)}{r.connectionLabel ? ` · ${r.connectionLabel}` : ""}</span>
              <span className="flex items-center gap-2">
                <span className="text-text">{r.summary ? realTestSummaryText(r.summary) : REAL_TEST_RUN_STATUS_LABELS[r.status]}</span>
                <StatusBadge tone={r.status === "done" ? (r.summary?.fail ? "danger" : "success") : r.status === "running" || r.status === "queued" ? "accent" : "muted"} dot={false}>{REAL_TEST_RUN_STATUS_LABELS[r.status]}</StatusBadge>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
