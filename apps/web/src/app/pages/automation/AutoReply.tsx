import { useState } from "react";
import { ImportPicker, ignoredNote, readTextFiles } from "../../components/import-picker";
import { useQuery } from "@tanstack/react-query";
import { useClient } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";
import { Link } from "react-router";
import { Sparkles } from "lucide-react";
import type { AutomationSettings, KeywordSituation } from "@selio/contracts";
import { REPLY_TEMPLATE_LIBRARY, parseRepliesExport } from "@selio/domain";
import { Alert, Button, PageHeader, Segmented, Textarea, Toggle } from "@selio/ui";
import { SituationsEditor } from "./NegotiationAdvanced";
import { useRequiredSession } from "../../../lib/data/provider";
import { ChatMock, HonestNote, Journey, JourneyStep, SAMPLE, SaveBar, useAutomationSection } from "./shared";
import { RuleTruth } from "./status";
import { AccountScopeCard } from "../../components/account-select";

type Topic = keyof AutomationSettings["autoReply"]["topics"];

/** Questions courantes et la réponse type que l'IA écrit à partir de la fiche de l'article (exemples, sans tri par sujet). */
const TOPICS: { key: Topic; label: string; q: string; a: string }[] = [
  { key: "availability", label: "Disponibilité", q: "Il est toujours disponible ?", a: "Oui, toujours disponible ! Je peux l'envoyer dès demain." },
  { key: "size", label: "Taille et coupe", q: "Il taille comment ?", a: "Taille M, coupe droite : il taille normalement. Largeur aisselles 52 cm, longueur 66 cm." },
  { key: "condition", label: "État", q: "Il y a des défauts ?", a: "Très bon état, porté quelques fois, aucun trou ni tache. Les photos montrent l'article tel quel." },
  { key: "shipping", label: "Envoi", q: "Vous envoyez quand ?", a: "J'envoie sous 24 h en point relais, avec un suivi." },
  { key: "bundle", label: "Lots", q: "Vous faites des lots ?", a: "Oui ! Ajoutez les articles à un lot : je vous fais une remise automatique." },
  { key: "photos", label: "Photos en plus", q: "Vous pouvez m'envoyer une photo de l'étiquette ?", a: "Bien sûr, je vous l'envoie dans la journée." },
];

/**
 * Réponse automatique : l'IA répond aux questions courantes à partir de la
 * fiche de l'article (taille, état, mesures, envoi), en brouillon à valider
 * ou envoyée seule. Les offres de prix passent par la négociation automatique.
 * Réglages honorés par le moteur : « activée » (sinon aucune réponse générique) et « Envoi direct »
 * (sinon brouillon à valider). Pas de tri par sujet ni de message d'absence : la page n'en propose pas.
 */
export default function AutoReply() {
  const { draft: r, patch, dirty, editable, save, reset } = useAutomationSection("autoReply");
  const timing = useRequiredSession().org.settings.automation.negotiation.timing;
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Réponse automatique" description="« Il taille comment ? », « Toujours dispo ? » : Selio répond aux acheteurs à votre place, dans votre style. Vous gardez la main sur ce qui part." />
      <AccountScopeCard section="replies" />
      <div className="card mb-6 flex gap-3 p-5" data-testid="vraie-ia">
        <Sparkles className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden />
        <div className="text-sm text-text-muted">
          <p className="text-base font-semibold text-text">Selio est une vraie intelligence artificielle, pas un robot à questions toutes faites</p>
          <p className="mt-1">Selio lit chaque message de l'acheteur, comprend ce qu'il demande (même mal écrit) et rédige une réponse à partir de la fiche de l'article : taille, mesures, état, envoi. Il n'invente jamais une information qui n'est pas sur la fiche.</p>
          <p className="mt-1">Vous voulez quand même maîtriser les réponses aux questions banales ? Plus bas, vos <strong className="text-text">réponses types</strong> : quand un message contient leurs mots-clés, c'est votre texte qui part, mot pour mot. Pour tout le reste, l'IA répond.</p>
        </div>
      </div>
      <div className="card mb-8 p-5">
        <Toggle label="Répondre automatiquement aux questions des acheteurs" description={r.enabled ? "Activé sur vos comptes Vente." : "Désactivé : aucune réponse générique ne part, les questions restent dans la messagerie."} checked={r.enabled} onChange={(v) => patch({ enabled: v })} disabled={!editable} />
      </div>
      <RuleTruth botId="replies" className="-mt-4 mb-8" />
      <Journey label="Réglages de la réponse automatique">
        <JourneyStep n={1} level="Essentiel" title="Validation ou envoi direct" done intro={<>Au début, gardez la <strong className="text-text">validation</strong> : chaque réponse attend votre accord d'un clic. Quand vous avez confiance, passez à l'envoi direct.</>}
          illustration={<ChatMock priceCents={2000} caption={r.sendWithoutApproval ? "Envoi direct : la réponse part seule." : "Brouillon : la réponse attend votre accord dans la messagerie."} lines={[
            { from: "buyer", text: TOPICS[0]!.q, time: "10:21" },
            ...(r.sendWithoutApproval ? [{ from: "seller" as const, text: TOPICS[0]!.a, time: "10:24", auto: true }] : [{ from: "event" as const, text: "Brouillon prêt : à valider dans la messagerie", tone: "accent" as const }]),
          ]} />}>
          <Segmented ariaLabel="Mode d'envoi" value={r.sendWithoutApproval ? "direct" : "approval"} onChange={(v) => patch({ sendWithoutApproval: v === "direct" })} items={[{ value: "approval", label: "Brouillon à valider" }, { value: "direct", label: "Envoi direct" }]} />
          <p className="text-xs text-text-muted">L'envoi direct demande aussi que la règle de réponse n'exige pas de « Validation avant envoi » ; l'automatisation complète (extension ou Cloud) règle les deux. Les offres de prix ne passent jamais par ici : elles suivent la <Link to="/app/automatisation/negociation" className="font-medium text-accent hover:underline">négociation automatique</Link>. Une situation « transmettre au vendeur » ne reçoit jamais de réponse automatique.</p>
        </JourneyStep>
        <JourneyStep n={2} level="Intermédiaire" title="Ce que l'IA sait répondre" done intro={<>L'IA s'appuie <strong className="text-text">uniquement sur la fiche de l'article</strong> (taille, mesures, état, envoi) : si l'information manque, elle ne l'invente pas. Exemples de questions courantes :</>}
          illustration={<ChatMock priceCents={2000} title={SAMPLE.title} caption="Exemples de réponses écrites à partir de la fiche." lines={TOPICS.slice(0, 3).flatMap((t, i) => [{ from: "buyer" as const, text: t.q, time: `1${i}:02` }, { from: "seller" as const, text: t.a, time: `1${i}:05`, auto: true }])} />}>
          <ul className="grid gap-2 sm:grid-cols-2">
            {TOPICS.map((t) => (
              <li key={t.key} className="rounded-lg border border-border px-3 py-2">
                <p className="text-sm font-medium text-text">{t.label}</p>
                <p className="mt-0.5 text-xs text-text-muted">« {t.q} »</p>
              </li>
            ))}
          </ul>
          <p className="text-xs text-text-muted">Pas de message d'absence : en dehors des heures actives (de {timing.activeFrom} h à {timing.activeTo} h, réglées dans la négociation), rien ne part ; la réponse part à la reprise. Un défaut signalé, une demande de remboursement ? Réglez des <Link to="/app/automatisation/negociation" className="font-medium text-accent hover:underline">situations par mots-clés</Link> : réponse par gabarit, consigne pour mon IA perso, ou conversation transmise à vous.</p>
        </JourneyStep>
        <JourneyStep n={3} level="Intermédiaire" title="Vos réponses types" last done={r.situations.some((x) => x.enabled && x.response.kind === "template")}
          intro={<>Une réponse type = des <strong className="text-text">mots-clés</strong> et <strong className="text-text">votre texte</strong>. Quand le message de l'acheteur contient un des mots-clés, Selio envoie votre texte (avec {"{prenom}"}, {"{article}"}, {"{prix}"} remplacés). Modifiez-les comme vous voulez. Les offres de prix ne passent jamais par ici : elles suivent la négociation automatique.</>}>
          <TemplatesRule />
          <TemplatesTools situations={r.situations} onChange={(situations) => patch({ situations })} editable={editable} />
          <SituationsEditor situations={r.situations} onChange={(situations) => patch({ situations })} editable={editable} />
        </JourneyStep>
      </Journey>
      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />
      <HonestNote />
    </>
  );
}

/** Ajouter toute la bibliothèque de réponses types, ou importer celles d'un autre outil (export Bleam, CSV, texte). */
function TemplatesTools({ situations, onChange, editable }: { situations: KeywordSituation[]; onChange: (s: KeywordSituation[]) => void; editable: boolean }) {
  const missing = REPLY_TEMPLATE_LIBRARY.filter((x) => !situations.some((s) => s.id === x.id));
  const [pasted, setPasted] = useState("");
  const [report, setReport] = useState<{ added: number; warnings: string[] } | null>(null);
  const add = (list: readonly KeywordSituation[]) => {
    const room = Math.max(0, 50 - situations.length);
    const next = list.filter((x) => !situations.some((s) => s.id === x.id)).slice(0, room).map((x) => ({ ...x, keywords: [...x.keywords], response: { ...x.response } }));
    onChange([...situations, ...next]);
    return next.length;
  };
  const importText = (content: string) => {
    const r = parseRepliesExport(content, `import-${Date.now().toString(36)}`);
    setReport({ added: add(r.replies), warnings: r.warnings });
  };
  /** Fichiers ou dossier entier, de tout type : chaque fichier de texte est lu ; le reste est signalé. */
  const importFiles = async (files: File[]) => {
    const { texts, skipped } = await readTextFiles(files);
    const found: KeywordSituation[] = [];
    const warnings: string[] = [];
    for (const [i, t] of texts.entries()) {
      const r = parseRepliesExport(t.content, `import-${Date.now().toString(36)}-${i}`);
      found.push(...r.replies);
      if (r.replies.length === 0) warnings.push(`« ${t.name} » : aucune réponse reconnue.`);
    }
    const note = ignoredNote(skipped, "pas des fichiers de texte");
    setReport({ added: add(found), warnings: [`${texts.length} fichier(s) lu(s).`, ...(note ? [note] : []), ...warnings.slice(0, 5)] });
  };
  if (!editable) return null;
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-surface-muted p-3" data-testid="templates-tools">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" className="max-w-full" icon={<Sparkles />} disabled={missing.length === 0 || situations.length >= 50} onClick={() => setReport({ added: add(missing), warnings: [] })} data-testid="add-reply-library">
          {missing.length ? `Ajouter ${missing.length} réponses prêtes` : "Réponses prêtes ajoutées"}
        </Button>
        <span className="text-xs text-text-muted">Disponibilité, réservation, mesures, lots, envoi, main propre, authenticité… à relire et modifier ensuite.</span>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-text">Vous venez de Bleam ou d'un autre outil ? Importez vos réponses</summary>
        <p className="mt-2 text-text-muted">Importez vos messages enregistrés depuis Bleam : un fichier, plusieurs, ou le dossier entier, de tout type. Ou copiez-les simplement : un bloc par réponse, le titre sur la première ligne, le message en dessous, une ligne vide entre deux réponses. Selio range chaque réponse ici, avec des mots-clés tirés du titre et les variables remplacées ({"{prenom}"}, {"{article}"}, {"{prix}"}). Relisez avant d'enregistrer.</p>
        <ImportPicker className="mt-2" onFiles={(files) => void importFiles(files)} filesLabel="Importer des fichiers" folderLabel="Importer un dossier entier (ex. le dossier de bilans de Bleam)" hint="Fichiers ou dossier, de tout type : Selio lit tous les fichiers de texte (JSON, CSV, TXT…) et laisse le reste de côté." testId="replies-import" />
        <Textarea className="mt-2" rows={4} aria-label="Réponses à importer" value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder={"Disponibilité\nBonjour {prenom}, oui il est toujours disponible !\n\nLots\nJe fais des lots avec une remise."} />
        <Button size="sm" variant="secondary" className="mt-2" disabled={!pasted.trim()} onClick={() => { importText(pasted); setPasted(""); }} data-testid="import-replies">Importer ces réponses</Button>
      </details>
      {report ? <Alert tone={report.added ? "success" : "warning"} title={report.added ? `${report.added} réponse(s) ajoutée(s) : relisez-les puis « Enregistrer »` : "Aucune réponse ajoutée"}>{report.warnings.join(" ") || "Elles sont dans la liste ci-dessous."}</Alert> : null}
    </div>
  );
}

/**
 * Les réponses types partent par la règle « Situation par mots-clés » : sans règle activée, rien ne part.
 * Un bouton la crée (validation avant envoi gardée) au lieu d'envoyer l'utilisateur dans le journal des tâches.
 */
function TemplatesRule() {
  const client = useClient();
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => client.listRules() });
  const create = useAppMutation(() => client.createRule({ name: "Réponses types", kind: "keyword_situation", enabled: true, requiresApproval: true }), { invalidate: ["rules", "bot-summary", "automation-summary"], success: "Réponses types activées" });
  if (!rules.data) return null;
  const on = rules.data.some((x) => x.kind === "keyword_situation" && x.enabled);
  return on ? (
    <p className="text-sm text-success" data-testid="templates-rule-on">Activé : vos réponses types partent quand un message contient leurs mots-clés.</p>
  ) : (
    <Alert tone="info" title="Vos réponses types ne partent pas encore" data-testid="templates-rule-off">
      <span className="block">Il faut les activer une fois. Au début, chaque réponse attend votre accord dans Messages ; vous pourrez passer à l'envoi direct ensuite.</span>
      <Button size="sm" className="mt-2" loading={create.isPending} onClick={() => create.mutate(undefined)}>Activer les réponses types</Button>
    </Alert>
  );
}
