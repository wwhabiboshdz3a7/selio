import { AccountScopeCard } from "../../components/account-select";
import { MotionVideoButton } from "../../../components/motion-video";
import { ResponseAnalysis } from "./ResponseAnalysis";
import { useState } from "react";
import { Link } from "react-router";
import type { KeywordSituation, MarginRules, NegotiationAutomation } from "@selio/contracts";
import { bandFor, bandLabels, can, roundOffer, stepPrices } from "@selio/domain";
import { PageHeader, Segmented, Toggle, buttonClass, formatCents } from "@selio/ui";
import { useClient, useRequiredSession } from "../../../lib/data/provider";
import { useAppMutation } from "../../components/hooks";
import { AdvancedNegotiation, situationProblems, wordingProblems } from "./NegotiationAdvanced";
import { RuleTruth } from "./status";
import { BUYER, ChatMock, HonestNote, InlineMoney, Journey, JourneyStep, NumberInput, PercentInput, SAMPLE, SaveBar, Sentence, TemplateField, pct, sample, type ChatLine } from "./shared";

/** Remise d'exemple pour les illustrations (la vraie remise est décidée par l'IA, article par article). */
const AI_EXAMPLE_RATE = 0.15;

const EXAMPLES = [800, 1500, 3000, 6000] as const;
const eur = (c: number) => formatCents(c);

/**
 * Négociation automatique, en parcours vertical : dix étapes de haut en bas,
 * de la plus simple (marge par tranche de prix) à la plus avancée (délais
 * d'envoi). Chaque étape montre, à droite, une conversation d'exemple jouée
 * avec les réglages en cours. Pas de profil tout fait : vous réglez, l'IA
 * rédige les messages, et la marge minimale reste un garde-fou.
 */
export default function Negotiation() {
  const client = useClient();
  const session = useRequiredSession();
  const all = session.org.settings.automation;
  const savedNego = all.negotiation;
  const savedMargin = session.org.settings.margin;
  const [n, setN] = useState<NegotiationAutomation>(savedNego);
  const [margin, setMargin] = useState<MarginRules>(savedMargin);
  const savedSituations = all.autoReply.situations;
  const [situations, setSituations] = useState<KeywordSituation[]>(savedSituations);
  const [example, setExample] = useState<number>(1500);
  const editable = can(session.role, "org.update");
  const dirty = JSON.stringify(n) !== JSON.stringify(savedNego) || JSON.stringify(situations) !== JSON.stringify(savedSituations) || margin.minMarginCents !== savedMargin.minMarginCents || margin.minMarginRate !== savedMargin.minMarginRate;
  const problems = [...wordingProblems(n.messages), ...situationProblems(situations)];
  const blocked = problems.length ? `À corriger avant d'enregistrer : ${problems.join(" ; ")}.` : null;
  // Les situations vivent avec la réponse automatique (`automation.autoReply.situations`) : la section est renvoyée entière.
  const save = useAppMutation(() => client.updateOrg({ settings: { automation: { ...all, negotiation: n, autoReply: { ...all.autoReply, situations } }, margin } }), { invalidate: ["session", "conversation", "conversations", "items", "dressing"], success: "Négociation enregistrée" });
  const set = <K extends keyof NegotiationAutomation>(k: K, v: NegotiationAutomation[K]) => setN((x) => ({ ...x, [k]: v }));
  const msg = (k: keyof NegotiationAutomation["messages"], v: string) => setN((x) => ({ ...x, messages: { ...x.messages, [k]: v } }));

  const price = example;
  // Illustration : remise décidée par l'IA pour l'article d'exemple (15 %), ou 0 % si la remise IA est désactivée.
  const manual = n.discountMode !== "ai";
  const aiRate = !n.aiDiscount ? 0 : manual ? bandFor(price, n.bands).marginRate : AI_EXAMPLE_RATE;
  const steps = stepPrices(price, { bands: [{ upToCents: null, marginRate: aiRate }], steps: n.steps });
  const floor = roundOffer(price * (1 - aiRate));
  const low = roundOffer(price * 0.6);
  const first = steps[0]!;
  const final = steps[steps.length - 1]!;
  const lotTotal = price + 1200;
  // Remise de lot d'exemple : celle que l'IA a décidée pour les articles d'exemple (15 %), 0 si la remise IA est coupée.
  const lotRate = n.lot.enabled ? aiRate : 0;

  return (
    <>
      <PageHeader
        eyebrow="Automatisation"
        title="Négociation automatique"
        description="Répondez aux offres des acheteurs sans y passer vos soirées. Descendez le parcours : chaque étape se règle en une minute, de la plus simple à la plus avancée, et la conversation d'exemple à droite montre ce que l'acheteur recevra."
        actions={<><MotionVideoButton id="negociation-ia" /><Link to="/app/messages" className={buttonClass({ variant: "secondary" })}>Voir la messagerie</Link></>}
      />
      <div className="card mb-8 flex flex-col gap-4 p-5 md:flex-row md:items-center md:justify-between">
        <Toggle label="Négociation automatique activée" description={n.enabled ? "Selio répond aux offres selon les étapes ci-dessous." : "Arrêtée : les offres vous sont confiées dans la messagerie."} checked={n.enabled} onChange={(v) => set("enabled", v)} disabled={!editable} />
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-text-muted">Article d'exemple pour les illustrations</span>
          <Segmented ariaLabel="Prix de l'article d'exemple" size="sm" value={String(example)} onChange={(v) => setExample(Number(v))} items={EXAMPLES.map((c) => ({ value: String(c), label: eur(c) }))} />
        </div>
      </div>
      <RuleTruth botId="negotiation" className="-mt-4 mb-8" />
      <AccountScopeCard section="negotiation" />
      <ResponseAnalysis kind="negotiation" className="mb-8" />

      <Journey label="Étapes de la négociation automatique">
        <JourneyStep
          n={1}
          level="Essentiel"
          title={manual ? "Vos paliers de remise" : "La remise décidée par l'IA"}
          done
          intro={<>Pas de barème : pour <strong className="text-text">chaque article</strong>, l'IA analyse le prix du marché, l'ancienneté de l'annonce, les vues, les favoris et votre marge, puis décide la <strong className="text-text">remise maximale</strong> à accepter. Selio descend petit à petit, contre-offre après contre-offre, jamais plus bas.</>}
          illustration={<ChatMock priceCents={price} caption={n.aiDiscount ? <>Exemple : pour cet article à {eur(price)}, l'IA a décidé {pct(aiRate)} de remise au plus → jamais sous <strong className="text-text">{eur(floor)}</strong>.</> : <>Remise IA désactivée : Selio propose toujours le prix affiché ({eur(price)}).</>} lines={[
            { from: "buyer", text: `Bonjour, vous me le laissez à ${eur(low)} ?`, time: "14:02" },
            { from: "offer", by: "buyer", cents: low, originalCents: price, status: "proposée" },
            { from: "event", text: n.aiDiscount ? `L'IA : remise de ${pct(aiRate)} au plus pour cet article` : "Remise IA désactivée : prix affiché", tone: "accent" },
            { from: "seller", text: sample(n.messages.counter, n.aiDiscount ? first.priceCents : price, price), time: "14:07", auto: true },
          ]} />}
        >
          <Segmented
            ariaLabel="Qui fixe les paliers"
            value={manual ? "manual" : "ai"}
            onChange={(v) => set("discountMode", v as NegotiationAutomation["discountMode"])}
            items={[{ value: "manual", label: "Mes paliers" }, { value: "ai", label: "L'IA décide" }]}
          />
          {manual ? <ManualTiers n={n} setN={setN} editable={editable} /> : null}
          <Toggle
            label={manual ? "Accepter de négocier" : "L'IA décide la remise de chaque article"}
            description={manual ? (n.aiDiscount ? "Activé : Selio négocie selon vos paliers ; l'IA rédige seulement les messages." : "Désactivé : Selio ne baisse jamais ; à une offre plus basse, il propose le prix affiché.") : n.aiDiscount
              ? "Activé : chaque article a sa propre remise maximale, décidée par l'IA (0 à 40 %, la limite de Vinted). Elle est réanalysée tous les 3 jours, ou dès que le prix change. Si l'IA est indisponible, l'offre vous est confiée : aucune remise n'est inventée."
              : "Désactivé : Selio ne baisse jamais ; à une offre plus basse, il propose le prix affiché."}
            checked={n.aiDiscount}
            onChange={(v) => set("aiDiscount", v)}
            disabled={!editable}
          />
          <p className="text-xs text-text-muted">La raison de chaque décision (« en ligne depuis 40 jours, peu de favoris… ») est écrite dans la conversation et dans le journal.</p>
        </JourneyStep>

        <JourneyStep
          n={2}
          level="Essentiel"
          title="Vos garde-fous"
          done
          intro={<>Quoi que décide l'IA, Selio ne descend jamais sous <strong className="text-text">votre prix plancher</strong>, ni sous votre marge minimale, ni à plus de 40 % sous le prix affiché (règle de Vinted).</>}
        >
          <Sentence hint="Garde-fou calculé sur le prix d'achat de chaque article (le prix plancher d'un article saisi à la main reste prioritaire).">
            Quoi qu'il arrive, je garde au moins <PercentInput label="Marge minimale (%)" value={margin.minMarginRate} min={0} max={90} disabled={!editable} onChange={(v) => setMargin((m) => ({ ...m, minMarginRate: v }))} /> et <InlineMoney label="Marge minimale (€)" value={margin.minMarginCents} disabled={!editable} onChange={(v) => setMargin((m) => ({ ...m, minMarginCents: v }))} /> de marge par article.
          </Sentence>
        </JourneyStep>

        <JourneyStep
          n={3}
          level="Intermédiaire"
          title="Négociation de lot"
          done={n.lot.enabled}
          intro={<>Quand un acheteur prend <strong className="text-text">plusieurs articles</strong>, Selio lui propose une remise de lot. Pas de pourcentage à régler : la remise du lot vient des remises que <strong className="text-text">l'IA a décidées pour chaque article</strong> (moyenne au prorata des prix).</>}
          illustration={<ChatMock priceCents={price} caption={n.lot.enabled ? <>Lot de 2 articles ({eur(lotTotal)}) : remise de {pct(lotRate)} → {eur(roundOffer(lotTotal * (1 - lotRate)))}.</> : "Remise de lot désactivée : chaque article se négocie seul."} lines={[
            { from: "buyer", text: `Je prends aussi « ${SAMPLE.second?.title ?? "le pull rayé"} », vous faites un prix pour les deux ?`, time: "18:40" },
            ...(n.lot.enabled ? [
              { from: "seller", text: `Bien sûr ! Pour les deux, je vous fais ${pct(lotRate)} de remise : ${eur(roundOffer(lotTotal * (1 - lotRate)))} au lieu de ${eur(lotTotal)}.`, time: "18:46", auto: true },
              { from: "offer", by: "seller", cents: roundOffer(lotTotal * (1 - lotRate)), originalCents: lotTotal, status: "lot", auto: true },
            ] as ChatLine[] : [{ from: "event", text: "Remise de lot désactivée : la question vous est confiée", tone: "muted" } as ChatLine]),
          ]} />}
        >
          <Toggle label="Proposer une remise de lot" checked={n.lot.enabled} onChange={(v) => set("lot", { ...n.lot, enabled: v })} disabled={!editable} />
          <p className="text-xs text-text-muted">{n.aiDiscount ? "Exemple : deux articles pour lesquels l'IA a décidé 15 % → remise de lot de 15 %. Jamais sous la somme des prix planchers." : "Remise IA désactivée (étape 1) : pas de remise de lot, le lot est proposé au prix affiché."}</p>
        </JourneyStep>

        <JourneyStep
          n={4}
          level="Intermédiaire"
          title="Articles qui ne partent pas"
          done
          intro={<>Pas de baisse automatique à pourcentage fixe. Si un article dort, c'est la <Link to="/app/gestion-stock" className="font-medium text-accent hover:underline">gestion de stock intelligente</Link> qui le republie, et l'IA peut décider d'en baisser le prix à ce moment-là (vous pouvez le désactiver : il est alors republié au même prix).</>}
        >
          <Link to="/app/gestion-stock" className={buttonClass({ variant: "secondary", size: "sm" })}>Régler la republication</Link>
        </JourneyStep>

        <JourneyStep
          n={5}
          level="Intermédiaire"
          title="Messages personnalisés"
          done
          intro={<>Le premier message donne le ton. Écrivez-le <strong className="text-text">comme vous parlez</strong> : Selio remplace le prénom, l'article et le prix, et l'IA ajuste la tournure à chaque acheteur.</>}
          illustration={<ChatMock priceCents={price} caption="Le message d'accueil part avant la première contre-offre." lines={[
            { from: "buyer", text: "Bonjour ! Il est toujours disponible ?", time: "09:12" },
            { from: "seller", text: sample(n.messages.greeting, price), time: "09:15", auto: true },
          ]} />}
        >
          <TemplateField label="Message d'accueil" value={n.messages.greeting} onChange={(v) => msg("greeting", v)} disabled={!editable} hint="Variables : prénom de l'acheteur, titre de l'article, prix." />
        </JourneyStep>

        <JourneyStep
          n={6}
          level="Avancé"
          title="Messages de contre-offre"
          done
          intro={<>Quand l'acheteur propose trop bas, Selio <strong className="text-text">contre-propose</strong> au prix de l'étape en cours, avec ce message. Si l'acheteur re-propose, on passe à l'étape suivante.</>}
          illustration={<ChatMock priceCents={price} caption={`Contre-offre à ${eur(first.priceCents)} (${pct(first.share)} de la marge), envoyée comme une vraie offre Vinted.`} lines={[
            { from: "offer", by: "buyer", cents: low, status: "refusée", time: "20:31" },
            { from: "seller", text: sample(n.messages.counter, first.priceCents, price), time: "20:36", auto: true },
            ...(n.timing.sendOffers ? [{ from: "offer", by: "seller", cents: first.priceCents, originalCents: price, status: "proposée", auto: true } as ChatLine] : []),
          ]} />}
        >
          <TemplateField label="Message de contre-offre" value={n.messages.counter} onChange={(v) => msg("counter", v)} disabled={!editable} />
        </JourneyStep>

        <JourneyStep
          n={7}
          level="Avancé"
          title="Messages d'offre finale"
          done
          intro={<>À la dernière étape, Selio annonce son <strong className="text-text">dernier prix</strong>. Un second message, plus tard, relance l'acheteur s'il n'a pas répondu.</>}
          illustration={<ChatMock priceCents={price} caption={`Offre finale à ${eur(final.priceCents)}, puis relance si ${BUYER} ne répond pas.`} lines={[
            { from: "seller", text: sample(n.messages.final, final.priceCents, price), time: "21:02", auto: true },
            { from: "offer", by: "seller", cents: final.priceCents, originalCents: price, status: "finale", auto: true },
            { from: "event", text: "3 h sans réponse", tone: "muted" },
            { from: "seller", text: sample(n.messages.afterFinal, final.priceCents, price), time: "00:02", auto: true },
          ]} />}
        >
          <TemplateField label="Message d'offre finale" value={n.messages.final} onChange={(v) => msg("final", v)} disabled={!editable} />
          <TemplateField label="Message après l'offre finale (relance)" value={n.messages.afterFinal} onChange={(v) => msg("afterFinal", v)} disabled={!editable} />
        </JourneyStep>

        <JourneyStep
          n={8}
          level="Avancé"
          title="Messages après acceptation"
          done
          intro={<>L'acheteur accepte ou achète : un mot de remerciement <strong className="text-text">immédiat</strong> rassure et évite les annulations.</>}
          illustration={<ChatMock priceCents={price} caption="Envoyé dès que l'offre est acceptée." lines={[
            { from: "offer", by: "seller", cents: first.priceCents, originalCents: price, status: "acceptée", auto: true, time: "20:36" },
            { from: "event", text: `${BUYER} a accepté votre offre`, tone: "success", time: "20:51" },
            { from: "seller", text: sample(n.messages.accepted, first.priceCents, price), time: "20:53", auto: true },
          ]} />}
        >
          <TemplateField label="Message après acceptation" value={n.messages.accepted} onChange={(v) => msg("accepted", v)} disabled={!editable} />
        </JourneyStep>

        <JourneyStep
          n={9}
          level="Avancé"
          title="Messages de repli"
          done
          intro={<>Si la négociation échoue (offre toujours trop basse après l'offre finale), Selio <strong className="text-text">reste aimable</strong> et laisse la porte ouverte, sans descendre plus bas.</>}
          illustration={<ChatMock priceCents={price} caption={`Offre sous ${eur(final.priceCents)} après l'offre finale : message de repli, pas de nouvelle remise.`} lines={[
            { from: "offer", by: "seller", cents: final.priceCents, status: "finale", auto: true, time: "21:02" },
            { from: "offer", by: "buyer", cents: roundOffer(final.priceCents * 0.8), status: "refusée", time: "21:20" },
            { from: "seller", text: sample(n.messages.fallback, final.priceCents, price), time: "21:26", auto: true },
          ]} />}
        >
          <TemplateField label="Message de repli" value={n.messages.fallback} onChange={(v) => msg("fallback", v)} disabled={!editable} />
        </JourneyStep>

        <JourneyStep
          n={10}
          level="Avancé"
          title="Timings et envoi"
          last
          done
          intro={<>Une réponse en 3 secondes fait robot. Selio attend un <strong className="text-text">délai naturel</strong>, ne répond qu'aux heures choisies, et envoie de vraies offres Vinted (bouton « Acheter à ce prix »).</>}
          illustration={<ChatMock priceCents={price} caption={`Réponse entre ${n.timing.minDelayMinutes} et ${n.timing.maxDelayMinutes} min, de ${n.timing.activeFrom} h à ${n.timing.activeTo} h ; offre valable ${n.timing.offerValidityHours} h.`} lines={[
            { from: "offer", by: "buyer", cents: low, status: "refusée", time: "23:41" },
            { from: "event", text: `Hors horaires : réponse à partir de ${n.timing.activeFrom} h`, tone: "muted" },
            { from: "seller", text: sample(n.messages.counter, first.priceCents, price), time: `${String(n.timing.activeFrom).padStart(2, "0")}:0${Math.min(9, Math.max(1, n.timing.minDelayMinutes))}`, auto: true },
            ...(n.timing.sendOffers ? [{ from: "offer", by: "seller", cents: first.priceCents, originalCents: price, status: "proposée", auto: true } as ChatLine, { from: "event", text: `Offre valable ${n.timing.offerValidityHours} h`, tone: "accent" } as ChatLine] : []),
          ]} />}
        >
          <Sentence>Je réponds entre <NumberInput label="Délai minimal (minutes)" value={n.timing.minDelayMinutes} min={0} max={240} width="w-16" disabled={!editable} onChange={(v) => set("timing", { ...n.timing, minDelayMinutes: v, maxDelayMinutes: Math.max(v, n.timing.maxDelayMinutes) })} /> et <NumberInput label="Délai maximal (minutes)" value={n.timing.maxDelayMinutes} min={0} max={480} width="w-16" disabled={!editable} onChange={(v) => set("timing", { ...n.timing, maxDelayMinutes: Math.max(v, n.timing.minDelayMinutes) })} /> minutes après l'offre, de <NumberInput label="Début des réponses (heure)" value={n.timing.activeFrom} min={0} max={23} width="w-16" suffix="h" disabled={!editable} onChange={(v) => set("timing", { ...n.timing, activeFrom: v, activeTo: Math.max(v + 1, n.timing.activeTo) })} /> à <NumberInput label="Fin des réponses (heure)" value={n.timing.activeTo} min={1} max={24} width="w-16" suffix="h" disabled={!editable} onChange={(v) => set("timing", { ...n.timing, activeTo: Math.max(v, n.timing.activeFrom + 1) })} />.</Sentence>
          <Toggle label="Envoyer les contre-offres comme offres Vinted" description="L'acheteur n'a plus qu'à appuyer sur « Acheter » : c'est ce qui transforme le mieux." checked={n.timing.sendOffers} onChange={(v) => set("timing", { ...n.timing, sendOffers: v })} disabled={!editable} />
          <Sentence>Une offre envoyée reste valable <NumberInput label="Validité d'une offre (heures)" value={n.timing.offerValidityHours} min={1} max={72} width="w-16" suffix="h" disabled={!editable || !n.timing.sendOffers} onChange={(v) => set("timing", { ...n.timing, offerValidityHours: v })} />.</Sentence>
        </JourneyStep>
      </Journey>

      <AdvancedNegotiation n={n} set={set} msg={msg} margin={margin} situations={situations} setSituations={setSituations} editable={editable} price={price} />

      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} blocked={blocked} onSave={() => save.mutate(undefined)} onReset={() => { setN(savedNego); setMargin(savedMargin); setSituations(savedSituations); }} savedText="Négociation enregistrée : elle s'applique à toutes les offres de vos comptes Vente." />
      <HonestNote />
    </>
  );
}

/**
 * Paliers réglés par le vendeur (retour d'Elias du 21 décembre 2026 : « des paliers pas définis par l'IA, un peu
 * d'humain ») : remise maximale par tranche de prix, et progression des contre-offres. L'IA ne fait que rédiger.
 */
function ManualTiers({ n, setN, editable }: { n: NegotiationAutomation; setN: (f: (x: NegotiationAutomation) => NegotiationAutomation) => void; editable: boolean }) {
  const sorted = [...n.bands].sort((a, b) => (a.upToCents ?? Infinity) - (b.upToCents ?? Infinity));
  const labels = bandLabels(sorted, (c) => formatCents(c));
  const steps = [...n.steps].sort((a, b) => a - b);
  const setBand = (i: number, rate: number) => setN((x) => ({ ...x, bands: sorted.map((b, j) => (j === i ? { ...b, marginRate: rate } : b)) }));
  const setStep = (i: number, share: number) => setN((x) => ({ ...x, steps: steps.map((v, j) => (j === i ? share : v)).sort((a, b) => a - b) }));
  return (
    <div className="flex flex-col gap-3" data-testid="manual-tiers">
      <div>
        <p className="text-sm font-semibold text-text">Remise maximale selon le prix de l'article</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {sorted.map((b, i) => (
            <li key={i} className="flex items-center justify-between gap-3 text-sm text-text">
              <span>{labels[i]}</span>
              <PercentInput label={`Remise maximale ${labels[i]}`} value={b.marginRate} min={0} max={40} disabled={!editable} onChange={(v) => setBand(i, v)} />
            </li>
          ))}
        </ul>
      </div>
      <div>
        <p className="text-sm font-semibold text-text">Vos contre-offres, une après l'autre</p>
        <ul className="mt-2 flex flex-col gap-1.5">
          {steps.map((share, i) => {
            const last = i === steps.length - 1;
            return (
              <li key={i} className="flex items-center justify-between gap-3 text-sm text-text">
                <span>{last ? "Dernière offre : toute la remise" : `${i + 1}re contre-offre : part de la remise`}</span>
                {last ? <span className="text-text-muted">100 %</span> : <PercentInput label={`Contre-offre ${i + 1}`} value={share} min={5} max={99} disabled={!editable} onChange={(v) => setStep(i, v)} />}
              </li>
            );
          })}
        </ul>
        <p className="mt-1 text-xs text-text-muted">Exemple : article à 50 €, remise maximale 20 % (10 €). Avec 60 % puis 75 %, Selio propose 44 €, puis 42,50 €, puis 40 € en dernière offre.</p>
      </div>
    </div>
  );
}
