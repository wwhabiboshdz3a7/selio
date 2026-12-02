import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Check, ChevronRight } from "lucide-react";
import { CLOUD_CONSENT_VERSION } from "@selio/contracts";
import { Alert, Button, Card, Checkbox, Field, Input, PageHeader, ProgressBar, Select, Toggle, cn, formatDateTime, formatNumber } from "@selio/ui";
import { useClient, useRequiredSession } from "../../lib/data/provider";
import { MoneyInput } from "../components/common";
import { ExtensionInstallGuide } from "../components/extension-setup";
import { useAppMutation } from "../components/hooks";
import { CLOUD_KEYS, useCanManageCloud, useCloudConsent } from "../spaces/cloud/shared";

const STEPS = [
  { key: "account", title: "Compte et organisation", description: "Nom de l'organisation et de l'utilisateur." },
  { key: "preferences", title: "Préférences", description: "Devise, fuseau horaire, langue." },
  { key: "migration", title: "Vous venez d'un autre outil ?", description: "Reprendre vos réglages (Bleam, Clemz…)." },
  { key: "extension", title: "Extension et comptes Vinted", description: "Installer l'extension, puis ajouter vos comptes Vinted." },
  { key: "ai", title: "Règles IA et marge", description: "Plancher, marge minimale, validation." },
  { key: "checklist", title: "Checklist d'installation", description: "Vérifier que tout est prêt." },
] as const;

export default function Onboarding() {
  const client = useClient();
  const session = useRequiredSession();
  const navigate = useNavigate();
  // Message du serveur sur le code de parrainage saisi à l'inscription (enregistré, ignoré ou refusé).
  const referralMessage = (useLocation().state as { referralMessage?: unknown } | null)?.referralMessage;
  const completed = new Set(session.org.settings.onboarding.completedSteps);
  const firstIncomplete = STEPS.findIndex((s) => !completed.has(s.key));
  const [current, setCurrent] = useState(firstIncomplete === -1 ? STEPS.length - 1 : firstIncomplete);
  const step = STEPS[current]!;
  const complete = useAppMutation((key: string) => client.completeOnboardingStep(key), { invalidate: ["session"], onSuccess: () => { if (current < STEPS.length - 1) setCurrent(current + 1); } });
  const dismiss = useAppMutation(() => client.updateOrg({ settings: { onboarding: { completedSteps: [...completed], dismissed: true } } }), { invalidate: ["session"], success: "Démarrage terminé", onSuccess: () => navigate("/app") });
  // « Terminer le démarrage » : l'étape est validée PUIS le démarrage fermé, dans cet ordre (jamais en parallèle :
  // la fermeture réécrit la liste des étapes faites et effacerait la dernière).
  const finish = useAppMutation(async () => {
    await client.completeOnboardingStep("checklist");
    return client.updateOrg({ settings: { onboarding: { completedSteps: [...new Set([...completed, "checklist"])], dismissed: true } } });
  }, { invalidate: ["session"], success: "Démarrage terminé", onSuccess: () => navigate("/app") });
  // Automatisation complète activée (extension ou Cloud) : validation IA coupée et réponse automatique en envoi direct.
  const fullAuto = !session.org.settings.ai.requireApproval && session.org.settings.automation.autoReply.sendWithoutApproval;
  const [org, setOrg] = useState({ name: session.org.name, timezone: session.org.settings.timezone });
  const saveOrg = useAppMutation(() => client.updateOrg({ name: org.name, settings: { timezone: org.timezone } }), { invalidate: ["session"], onSuccess: () => complete.mutate(step.key) });
  const [margin, setMargin] = useState(session.org.settings.margin);
  const [ai, setAi] = useState(session.org.settings.ai);
  const saveAi = useAppMutation(() => client.updateOrg({ settings: { margin, ai } }), { invalidate: ["session"], onSuccess: () => complete.mutate(step.key) });

  return (
    <>
      <PageHeader title="Démarrage" description={`${STEPS.length} étapes courtes pour configurer Selio. Vous pouvez revenir ici à tout moment.`} actions={<Button variant="ghost" onClick={() => dismiss.mutate()} loading={dismiss.isPending}>Terminer plus tard</Button>} />
      {typeof referralMessage === "string" ? <div className="mb-4 max-w-2xl" data-testid="referral-message"><Alert tone="info" title="Parrainage">{referralMessage}</Alert></div> : null}
      <ProgressBar value={completed.size} max={STEPS.length} label="Progression" className="mb-6 max-w-md" />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <ol className="flex min-w-0 flex-col gap-1">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <button type="button" onClick={() => setCurrent(i)} className={cn("flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm", i === current ? "bg-surface-muted text-text" : "text-text-muted hover:text-text")} aria-current={i === current ? "step" : undefined}>
                <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full border text-xs", completed.has(s.key) ? "border-success bg-success text-white" : "border-border-strong")}>{completed.has(s.key) ? <Check className="size-3.5" aria-hidden /> : i + 1}</span>
                <span className="min-w-0"><span className="block truncate font-medium">{s.title}</span><span className="block truncate text-xs text-text-muted">{s.description}</span></span>
              </button>
            </li>
          ))}
        </ol>
        <Card>
          <h2 className="text-md font-semibold">{step.title}</h2>
          {step.key === "account" ? (
            <div className="mt-4 flex max-w-md flex-col gap-3">
              <Field label="Nom de l'organisation">{(p) => <Input id={p.id} value={org.name} onChange={(e) => setOrg({ ...org, name: e.target.value })} />}</Field>
              <Field label="Utilisateur">{(p) => <Input id={p.id} value={`${session.user.displayName} · ${session.user.email}`} disabled />}</Field>
              <div><Button onClick={() => saveOrg.mutate()} loading={saveOrg.isPending} iconRight={<ChevronRight />}>Continuer</Button></div>
            </div>
          ) : null}
          {step.key === "preferences" ? (
            <div className="mt-4 flex max-w-md flex-col gap-3">
              <Field label="Devise">{(p) => <Select id={p.id} value="EUR" disabled><option value="EUR">EUR — euro</option></Select>}</Field>
              <Field label="Fuseau horaire" hint="Utilisé pour les horaires des automatisations.">{(p) => <Select id={p.id} aria-describedby={p.describedBy} value={org.timezone} onChange={(e) => setOrg({ ...org, timezone: e.target.value })}>{["Europe/Paris", "Europe/Brussels", "Europe/Zurich", "Europe/Luxembourg", "America/Montreal"].map((tz) => <option key={tz} value={tz}>{tz}</option>)}</Select>}</Field>
              <Field label="Langue">{(p) => <Select id={p.id} value="fr-FR" disabled><option value="fr-FR">Français</option></Select>}</Field>
              <div><Button onClick={() => saveOrg.mutate()} loading={saveOrg.isPending} iconRight={<ChevronRight />}>Continuer</Button></div>
            </div>
          ) : null}
          {step.key === "migration" ? (
            <div className="mt-4 flex flex-col gap-3 text-sm">
              <p className="text-text-muted">Vous utilisiez Bleam, Clemz ou un autre outil ? Collez vos réglages, ajoutez des captures d'écran ou importez le fichier obtenu au titre de la portabilité RGPD : mon IA perso propose la correspondance, vous validez champ par champ.</p>
              <p className="text-xs text-text-muted">Selio ne vous demande jamais vos identifiants d'un autre outil et ne s'y connecte jamais à votre place.</p>
              <div className="flex flex-wrap gap-2">
                <Link to="/app/settings/migration"><Button variant="secondary">Reprendre mes réglages</Button></Link>
                <Button onClick={() => complete.mutate(step.key)} loading={complete.isPending} iconRight={<ChevronRight />}>{completed.has(step.key) ? "Continuer" : "Non, je commence avec Selio"}</Button>
              </div>
            </div>
          ) : null}
          {step.key === "extension" ? (
            <div className="mt-4 flex flex-col gap-4">
              <p className="text-sm text-text-muted">L'extension relie Selio à Vinted, dans votre navigateur, sans jamais vous demander votre mot de passe Vinted. Elle se relie seule à votre compte Selio : aucun jeton à copier. Comptez cinq minutes.</p>
              <ExtensionInstallGuide />
              <OnboardingConsent />
              <div className="flex flex-wrap gap-2 border-t border-border pt-4"><Button onClick={() => complete.mutate(step.key)} loading={complete.isPending} iconRight={<ChevronRight />}>{completed.has(step.key) ? "Continuer" : "C'est fait, continuer"}</Button></div>
            </div>
          ) : null}
          {step.key === "ai" ? (
            <div className="mt-4 grid max-w-xl gap-3 sm:grid-cols-2">
              <Field label="Marge minimale (%)">{(p) => <Input id={p.id} type="number" min={0} max={90} value={Math.round(margin.minMarginRate * 100)} onChange={(e) => setMargin({ ...margin, minMarginRate: Number(e.target.value) / 100 })} />}</Field>
              <Field label="Marge minimale (€)">{(p) => <MoneyInput id={p.id} value={margin.minMarginCents} onChange={(v) => setMargin({ ...margin, minMarginCents: v ?? 0 })} allowEmpty={false} />}</Field>
              <Field label="Remise maximale (%)">{(p) => <Input id={p.id} type="number" min={0} max={90} value={Math.round(margin.maxDiscountRate * 100)} onChange={(e) => setMargin({ ...margin, maxDiscountRate: Number(e.target.value) / 100 })} />}</Field>
              <Field label="Contre-propositions max par acheteur">{(p) => <Input id={p.id} type="number" min={0} max={10} value={margin.maxRoundsPerCustomer} onChange={(e) => setMargin({ ...margin, maxRoundsPerCustomer: Number(e.target.value) })} />}</Field>
              {fullAuto ? <div className="sm:col-span-2"><Alert tone="info" title="Automatisation complète activée">Les réponses et la négociation partent sans validation (extension ou Selio Cloud). Réactiver la validation ci-dessous repasse les réponses IA en brouillons à valider.</Alert></div> : null}
              <div className="sm:col-span-2"><Toggle label="Validation humaine avant envoi des brouillons IA" description={fullAuto ? "Désactivée par l'automatisation complète : laissez-la coupée pour que tout parte seul." : "Recommandé tant que l'automatisation complète n'est pas activée."} checked={ai.requireApproval} onChange={(v) => setAi({ ...ai, requireApproval: v })} /></div>
              <div className="sm:col-span-2"><Button onClick={() => saveAi.mutate()} loading={saveAi.isPending} iconRight={<ChevronRight />}>Enregistrer et continuer</Button></div>
            </div>
          ) : null}
          {step.key === "checklist" ? (
            <div className="mt-4 flex flex-col gap-3 text-sm">
              <ul className="flex flex-col gap-2">
                {STEPS.slice(0, -1).map((s) => <li key={s.key} className="flex items-center gap-2"><span className={cn("size-2 rounded-full", completed.has(s.key) ? "bg-success" : "bg-gray-300")} aria-hidden />{s.title} — {completed.has(s.key) ? "fait" : "à faire"}</li>)}
                <li className="flex items-center gap-2"><span className="size-2 rounded-full bg-success" aria-hidden />Règles de marge : {formatNumber(Math.round(session.org.settings.margin.minMarginRate * 100))} % minimum</li>
              </ul>
              <div className="flex gap-2"><Button onClick={() => finish.mutate(undefined)} loading={finish.isPending}>Terminer le démarrage</Button></div>
            </div>
          ) : null}
        </Card>
      </div>
    </>
  );
}

/**
 * Accord pour l'automatisation complète, accepté UNE fois, ici, au démarrage (il vaut pour l'extension et le Cloud,
 * pour toute l'organisation). Il ne sera redemandé que si son texte change. Texte complet : Selio Cloud › Accord.
 */
function OnboardingConsent() {
  const client = useClient();
  const consent = useCloudConsent();
  const canManage = useCanManageCloud();
  const [checked, setChecked] = useState(false);
  const accept = useAppMutation(() => client.acceptCloudConsent({ version: CLOUD_CONSENT_VERSION, accepted: true }), { invalidate: CLOUD_KEYS, success: "Accord enregistré : il ne vous sera plus demandé" });
  const view = consent.data;
  if (!view) return null;
  if (view.current && view.accepted) {
    return <Alert tone="success" title="Accord pour l'automatisation : accepté" data-testid="onboarding-consent-done">Accepté le {formatDateTime(view.accepted.acceptedAt)}. Il vaut pour toute l'équipe et ne vous sera plus redemandé (sauf si son texte change).</Alert>;
  }
  return (
    <div className="rounded-lg border border-border bg-surface-muted/50 p-4" data-testid="onboarding-consent">
      <p className="text-sm font-semibold text-text">Dernière étape : l'accord pour l'automatisation (une seule fois)</p>
      <ul className="mt-2 list-disc pl-5 text-xs text-text-muted">
        <li>Les règles de Vinted interdisent l'automatisation : un compte peut être averti, limité ou suspendu.</li>
        <li>Au premier signal de Vinted (CAPTCHA, avertissement…), Selio met le compte en pause et vous prévient.</li>
        <li>Vous restez titulaire et responsable de votre compte ; vous arrêtez tout quand vous voulez.</li>
      </ul>
      <Link to="/cloud/accord" className="mt-2 inline-block text-xs font-medium text-accent hover:underline">Lire le texte complet</Link>
      {canManage ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)} label="J'ai lu et j'accepte l'accord pour l'automatisation complète" />
          <Button size="sm" disabled={!checked} loading={accept.isPending} onClick={() => accept.mutate(undefined)} data-testid="onboarding-consent-accept">Accepter</Button>
        </div>
      ) : <p className="mt-3 text-xs text-text-muted">Seuls le titulaire ou un administrateur peuvent l'accepter.</p>}
    </div>
  );
}
