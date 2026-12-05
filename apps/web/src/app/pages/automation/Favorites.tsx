import { AccountScopeCard } from "../../components/account-select";
import { ResponseAnalysis } from "./ResponseAnalysis";
import { useQuery } from "@tanstack/react-query";
import { FAVORITES_CADENCE_MINUTES_MAX, FAVORITES_CADENCE_MINUTES_MIN, FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, VINTED_OFFER_MAX_DISCOUNT_RATE } from "@selio/contracts";
import { favoriteOfferCents, favoritesMaxPerBuyer } from "@selio/domain";
import { PageHeader, Toggle, formatCents, formatDate } from "@selio/ui";
import { useClient } from "../../../lib/data/provider";
import { BUYER, ChatMock, HonestNote, Journey, JourneyStep, NumberInput, PercentInput, SAMPLE, SaveBar, Sentence, TemplateField, pct, sample, type ChatLine } from "./shared";
import { useAutomationSection } from "./shared";
import { FavoriteTypeRules } from "./FavoriteTypeRules";

const PRICE = 2000;

/** Comptes au rythme ajusté après un avertissement de Vinted (une ligne par compte), sinon rien. */
export function PacingNotices() {
  const client = useClient();
  const view = useQuery({ queryKey: ["vinted-limits"], queryFn: () => client.getVintedLimits() });
  const adjusted = view.data?.pacing ?? [];
  if (adjusted.length === 0) return null;
  return (
    <ul className="mb-6 flex flex-col gap-1 text-sm text-text-muted" data-testid="pacing-notices">
      {adjusted.map((p) => <li key={p.connectionId}><span className="font-medium text-text">{p.label}</span> : rythme ajusté automatiquement après un avertissement de Vinted (jusqu'au {formatDate(p.until, "long")}).</li>)}
    </ul>
  );
}

/** Messages aux favoris : écrire à l'acheteur qui met un article en favori, avec une petite remise. */
export default function Favorites() {
  const { draft: f, patch, dirty, editable, save, reset } = useAutomationSection("favorites");
  const offer = favoriteOfferCents(PRICE, f.offerRate) ?? PRICE;
  const perBuyer = favoritesMaxPerBuyer(f);
  const delay = f.delayMinutes === 0 ? "dès qu'il le voit" : f.delayMinutes >= 60 ? `${Math.round(f.delayMinutes / 60)} h après` : `${f.delayMinutes} min après`;
  return (
    <>
      <PageHeader eyebrow="Automatisation" title="Messages aux favoris" description="Un favori, c'est un acheteur qui hésite. Selio lui écrit vite, avec une petite remise si vous le voulez : c'est souvent ce qui déclenche la vente." />
      <div className="card mb-8 p-5">
        <Toggle label="Écrire aux acheteurs qui ajoutent un article en favori" description={f.enabled ? "Activé sur vos comptes Vente." : "Désactivé : aucun message n'est envoyé."} checked={f.enabled} onChange={(v) => patch({ enabled: v })} disabled={!editable} />
      </div>
      <AccountScopeCard section="favorites" />
      <PacingNotices />
      <ResponseAnalysis kind="favorites" className="mb-8" />
      <Journey label="Réglages des messages aux favoris">
        <JourneyStep n={1} level="Essentiel" title="Quand écrire" done intro={<>Selio regarde vos nouveaux favoris toutes les <strong className="text-text">{f.cadenceMinutes} minutes</strong> et écrit <strong className="text-text">{delay}</strong>. Jamais deux fois sur le même article : s'il y a déjà une conversation avec cet acheteur, Selio ne lui écrit pas.</>}
          illustration={<ChatMock priceCents={PRICE} caption={`Message envoyé ${delay === "dès qu'il le voit" ? "dès que Selio voit le favori" : `${delay} le favori`}.`} lines={[
            { from: "event", text: `${BUYER} a ajouté l'article à ses favoris`, tone: "accent", time: "12:10" },
            { from: "event", text: `Selio le voit en ${f.cadenceMinutes} min au plus`, tone: "muted" },
            { from: "seller", text: sample(f.message, offer, PRICE), time: "12:15", auto: true },
          ]} />}>
          <Sentence>Je regarde les nouveaux favoris toutes les <NumberInput label="Cadence de lecture des favoris (minutes)" value={f.cadenceMinutes} min={FAVORITES_CADENCE_MINUTES_MIN} max={FAVORITES_CADENCE_MINUTES_MAX} width="w-16" suffix="min" disabled={!editable} onChange={(v) => patch({ cadenceMinutes: v })} />, et j'écris <NumberInput label="Délai après le favori vu (minutes)" value={f.delayMinutes} min={0} max={1440} width="w-20" suffix="min" disabled={!editable} onChange={(v) => patch({ delayMinutes: v })} /> après.</Sentence>
          <Sentence hint={`${FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H} au plus, même si l'acheteur met dix articles en favori.`}>J'envoie au plus <NumberInput label="Messages par acheteur sur 24 h" value={f.maxMessagesPerBuyerPer24h} min={1} max={FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H} width="w-16" disabled={!editable || f.onlyOncePerBuyer} onChange={(v) => patch({ maxMessagesPerBuyerPer24h: v })} /> message{perBuyer > 1 ? "s" : ""} par acheteur sur 24 h.</Sentence>
          <Toggle label="Une seule fois par acheteur" description="Un acheteur ne reçoit qu'un message aux favoris, quel que soit le nombre d'articles qu'il aime." checked={f.onlyOncePerBuyer} onChange={(v) => patch({ onlyOncePerBuyer: v })} disabled={!editable} />
        </JourneyStep>
        <JourneyStep n={2} level="Intermédiaire" title="La remise proposée" done intro={<>Une offre Vinted envoyée avec le message (0 % = message seul). Jamais plus de <strong className="text-text">{pct(VINTED_OFFER_MAX_DISCOUNT_RATE)}</strong> de remise (règle de Vinted), jamais sous le prix plancher de l'article.</>}
          illustration={<ChatMock priceCents={PRICE} caption={offer < PRICE ? `Remise de ${pct(1 - offer / PRICE)} : ${formatCents(offer)} au lieu de ${formatCents(PRICE)}.` : "Message seul, sans offre."} lines={[
            { from: "seller", text: sample(f.message, offer, PRICE), time: "12:15", auto: true },
            ...(offer < PRICE ? [{ from: "offer", by: "seller", cents: offer, originalCents: PRICE, status: "proposée", auto: true } as ChatLine, { from: "event", text: `${BUYER} a accepté votre offre`, tone: "success", time: "12:27" } as ChatLine] : []),
          ]} />}>
          <Sentence>Je propose <PercentInput label="Remise proposée (%)" value={Math.min(f.offerRate, VINTED_OFFER_MAX_DISCOUNT_RATE)} min={0} max={Math.round(VINTED_OFFER_MAX_DISCOUNT_RATE * 100)} disabled={!editable} onChange={(v) => patch({ offerRate: Math.min(v, VINTED_OFFER_MAX_DISCOUNT_RATE) })} /> de remise avec le message.</Sentence>
        </JourneyStep>
        <JourneyStep n={3} level="Intermédiaire" title="Plusieurs articles aimés : un message de lot" done intro={<>Un acheteur aime <strong className="text-text">plusieurs</strong> de vos articles avant que le message parte ? Il reçoit <strong className="text-text">un seul message</strong> pour tous, avec un prix de lot et une seule livraison : c'est là que les paniers se font.</>}
          illustration={<ChatMock priceCents={PRICE} caption={`Lot de 2 : ${formatCents(Math.round(((offer * 2) * (1 - f.lot.extraRate)) / 10) * 10)} au lieu de ${formatCents(PRICE * 2)}.`} lines={[
            { from: "event", text: `${BUYER} a ajouté 2 articles à ses favoris`, tone: "accent", time: "12:10" },
            { from: "seller", text: f.lot.message.replace("{prenom}", BUYER).replace("{articles}", `« ${SAMPLE.title} » et « Chemise Oxford »`).replace("{nombre}", "2").replace("{prix}", formatCents(Math.round(((offer * 2) * (1 - f.lot.extraRate)) / 10) * 10)), time: "12:15", auto: true },
          ]} />}>
          <Toggle label="Regrouper en un message de lot" description="Jusqu'à 5 articles par lot ; le prix du lot ne descend jamais sous la somme des prix planchers." checked={f.lot.enabled} onChange={(v) => patch({ lot: { ...f.lot, enabled: v } })} disabled={!editable} />
          {f.lot.enabled ? (
            <>
              <Sentence hint="En plus de la remise de chaque article.">Je retire encore <PercentInput label="Remise de lot en plus (%)" value={f.lot.extraRate} min={0} max={30} disabled={!editable} onChange={(v) => patch({ lot: { ...f.lot, extraRate: v } })} /> sur le total du lot.</Sentence>
              <TemplateField label="Message de lot" hint="{articles} : les titres ; {nombre} : combien ; {prix} : le prix du lot." value={f.lot.message} vars={["{prenom}", "{articles}", "{nombre}", "{prix}"]} onChange={(v) => patch({ lot: { ...f.lot, message: v } })} disabled={!editable} />
            </>
          ) : null}
        </JourneyStep>
        <JourneyStep n={4} level="Avancé" title="Par type d'article" done intro={<>Une doudoune et un t-shirt ne se négocient pas pareil : pour chaque type de <strong className="text-text">votre dressing</strong> (homme et femme séparés), une remise et un message propres, ou aucun message.</>}>
          <FavoriteTypeRules rules={f.byType} onChange={(byType) => patch({ byType })} generalRate={f.offerRate} editable={editable} />
        </JourneyStep>
        <JourneyStep n={5} level="Avancé" title="Le message" last done intro={<>Court, chaleureux, avec le prénom et l'article. L'IA adapte la tournure ; <strong className="text-text">le prix vient de vos réglages</strong>.</>}
          illustration={<ChatMock priceCents={PRICE} caption={`Exemple avec « ${SAMPLE.title} ».`} lines={[{ from: "seller", text: sample(f.message, offer, PRICE), time: "12:15", auto: true }]} />}>
          <TemplateField label="Message aux favoris" value={f.message} onChange={(v) => patch({ message: v })} disabled={!editable} />
        </JourneyStep>
      </Journey>
      <SaveBar dirty={dirty} editable={editable} pending={save.isPending} onSave={() => save.mutate(undefined)} onReset={reset} />
      <HonestNote />
    </>
  );
}
