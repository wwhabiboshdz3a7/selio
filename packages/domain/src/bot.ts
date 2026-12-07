import {
  BOT_AUTO_BUY_LOCKED_TEXT, BOT_IDS, FAVORITES_CADENCE_MINUTES_DEFAULT, FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H, PLAN_LABELS, RESPONSE_BENCHMARKS, isPlan,
  type AutomationRule, type BotAction, type BotId, type BotLink, type BotPlace, type BotState, type BotSummary, type BotView, type JobStatus, type PlanQuotas, type ResponseStats, type RuleKind,
} from "@selio/contracts";
import { centsToDecimalString } from "./money";

/**
 * Selio Bot (fonctions pures, partagées par le cœur et la démonstration) : chaque bot regroupe des
 * automatisations qui existent déjà (règles, réglages, Radar Auto) et dit honnêtement son état et où il
 * tourne. Aucun bot n'invente d'action : un bot non construit est « bientôt », avec une phrase.
 */

const RULES_LINK: BotLink = { to: "/app/automations", label: "Règles, horaires et file des tâches" };

interface BotDef {
  name: string;
  description: string;
  ruleKinds: RuleKind[];
  settings: BotLink[];
}

export const BOT_DEFS: Record<BotId, BotDef> = {
  negotiation: {
    name: "Négociation par IA",
    description: "Répond aux offres des acheteurs selon vos planchers et vos paliers : accepte, contre-propose ou refuse, jamais sous le plancher.",
    ruleKinds: ["auto_negotiate"],
    settings: [{ to: "/app/automatisation/negociation", label: "Planchers, paliers et messages" }, RULES_LINK],
  },
  follow_up: {
    name: "Relances",
    description: "Relance une seule fois l'acheteur resté sans réponse, sans chiffre ni « dernier prix ».",
    ruleKinds: ["follow_up_24h", "follow_up_no_reply"],
    settings: [{ to: "/app/automatisation/negociation", label: "Texte de la relance" }, RULES_LINK],
  },
  republish: {
    name: "Republication",
    description: "Remonte les articles dormants du dressing au bon moment ; le prix de la copie republiée est décidé par l'IA, jamais sous le plancher.",
    ruleKinds: ["relist_stale", "price_drop_stale"],
    settings: [{ to: "/app/dressing", label: "Dressing intelligent" }, { to: "/app/automatisation/stock", label: "Stock automatique" }, RULES_LINK],
  },
  replies: {
    name: "Réponses aux messages",
    description: "Répond aux nouveaux messages et aux situations reconnues par mots-clés, à partir de vos gabarits.",
    ruleKinds: ["reply_on_new_message", "keyword_situation"],
    settings: [{ to: "/app/automatisation/reponse", label: "Réponses et situations" }, RULES_LINK],
  },
  favorites: {
    name: "Messages aux favoris",
    description: `Écrira aux personnes qui mettent un article en favori, avec une petite remise : nouveaux favoris regardés toutes les ${FAVORITES_CADENCE_MINUTES_DEFAULT} min, ${FAVORITES_MAX_MESSAGES_PER_BUYER_PER_24H} messages au plus par acheteur sur 24 h, jamais si une conversation existe déjà.`,
    ruleKinds: [],
    settings: [{ to: "/app/automatisation/favoris", label: "Message et remise" }],
  },
  auto_buy: {
    name: "Achat automatique (Selio Bot)",
    description: "Achète seul au-dessus d'une note, dans un budget par jour ; sinon l'achat rapide vous propose chaque affaire à valider en 1 clic.",
    ruleKinds: [],
    settings: [{ to: "/bot/achat-auto", label: "Verrous, budget et note minimale" }, { to: "/app/purchase", label: "Affaires à valider" }, { to: "/app/radar", label: "Bonnes affaires" }],
  },
  after_sale: {
    name: "Après-vente",
    description: "Écrit à l'acheteur après la vente (remerciement, envoi du colis).",
    ruleKinds: ["post_sale_message"],
    settings: [{ to: "/app/automatisation/apres-vente", label: "Messages après-vente" }, RULES_LINK],
  },
};

/** Bot qui regroupe une règle d'automatisation (null : aucune). */
export function botForRuleKind(kind: RuleKind): BotId | null {
  return BOT_IDS.find((id) => BOT_DEFS[id].ruleKinds.includes(kind)) ?? null;
}

/** Statut d'une tâche (`jobs`) vu comme une action de bot. */
export function botActionStatus(status: JobStatus): BotAction["status"] {
  if (status === "succeeded") return "done";
  if (status === "failed") return "failed";
  if (status === "cancelled" || status === "skipped") return "skipped";
  return "pending";
}

export interface BotInputs {
  rules: readonly Pick<AutomationRule, "kind" | "enabled">[];
  plan: string;
  quotas: Pick<PlanQuotas, "followUp24h" | "automationActionsPerDay">;
  cloud: Pick<BotSummary["cloud"], "available" | "serverEnabled" | "ready" | "reason" | "activeHours">;
  stopped: boolean;
  autoBuy: BotSummary["autoBuy"];
  recent?: Partial<Record<BotId, BotAction[]>>;
  /**
   * Réglages de l'onglet Automatisation que le moteur honore : une règle allumée dont le réglage est coupé
   * n'agit pas (absent : réglages par défaut, tout activé).
   */
  settings?: { autoReplyEnabled: boolean; negotiationEnabled: boolean; soldMessageEnabled: boolean };
  /** Automatisation complète par l'extension active sur un compte (interrupteur, extension vue récemment). */
  extensionAuto?: boolean;
}

const euros = (cents: number) => `${centsToDecimalString(cents)} €`;

function cloudPlace(cloud: BotInputs["cloud"]): string {
  return `par Selio Cloud, même ordinateur éteint, de ${cloud.activeHours.startHour} h à ${cloud.activeHours.endHour} h, à un rythme humain (pas de rafale).`;
}

const EXTENSION_PLACE = "par l'extension Selio, quand votre ordinateur est allumé et Vinted ouvert.";
const EXTENSION_AUTO_PLACE = "automatisation complète par l'extension : tant que votre navigateur est ouvert, Selio envoie tout seul, sans vous demander de valider, à un rythme humain.";
const DRAFTS_PLACE = "Selio écrit le message mais ne l'envoie pas tout seul : il vous attend dans Messages (« brouillon à valider »), vous le relisez puis vous l'envoyez.";

/** Pourquoi Selio Cloud ne prend pas le relais (forfait, serveur, compte, accord). */
export function cloudWaitReason(cloud: BotInputs["cloud"]): string {
  if (!cloud.available) return "Selio Cloud n'est pas compris dans ce forfait (compris en Agence).";
  if (cloud.serverEnabled === false) return "Selio Cloud est en cours d'ouverture sur ce serveur, progressivement.";
  return "Aucun compte Vinted actif dans Selio Cloud (accord, connexion ou compte en pause).";
}

/** Vues des bots (fonction pure) : état, lieu d'exécution, réglages existants, limite du forfait, dernières actions. */
export function describeBots(input: BotInputs): BotView[] {
  const planLabel = isPlan(input.plan) ? PLAN_LABELS[input.plan] : input.plan;
  // Retour d'Ibrahim : pas de « offre Agence : 2 000 actions par jour » à l'écran (personne n'y va).
  void planLabel;
  const perDay = "Pas de limite visible pendant la bêta : Selio garde seulement un rythme humain pour protéger vos comptes.";
  return BOT_IDS.map((id): BotView => {
    const def = BOT_DEFS[id];
    const kinds = def.ruleKinds;
    const own = input.rules.filter((r) => kinds.includes(r.kind));
    const enabled = own.filter((r) => r.enabled);
    const base = { id, name: def.name, description: def.description, ruleKinds: kinds, rulesEnabled: enabled.length, rulesTotal: own.length, settings: def.settings, recent: (input.recent?.[id] ?? []).slice(0, 5) };
    const view = (state: BotState, stateDetail: string, place: BotPlace, placeDetail: string, planLimit: string = perDay): BotView => ({ ...base, state, stateDetail, place, placeDetail, planLimit });
    /** Règle allumée : coupée par « Tout arrêter », sinon allumée. */
    const running = (detail: string, place: BotPlace, placeDetail: string, planLimit?: string): BotView =>
      input.stopped ? view("stopped", "En pause : vous avez touché « Arrêter toutes les automatisations ». Rien ne part tant que vous ne reprenez pas.", place, placeDetail, planLimit) : view("on", detail, place, placeDetail, planLimit);
    const off = (place: BotPlace, placeDetail: string, planLimit?: string) => view("off", own.length === 0 ? "Pas encore en marche : créez une règle (bouton « Nouvelle règle » plus bas), puis activez-la." : "Désactivé : vos règles existent mais sont toutes désactivées. Activez-en une pour que Selio agisse.", place, placeDetail, planLimit);

    /** Réglage de l'onglet Automatisation coupé : règles allumées, mais rien ne part. */
    const offBySetting = (detail: string, place: BotPlace, placeDetail: string) => view("off", detail, place, placeDetail);
    // Où partent les réponses et la négociation : Selio Cloud (compte actif), sinon l'automatisation complète
    // par l'extension (sans validation), sinon l'extension à la demande.
    const replyPlace: BotPlace = input.cloud.ready ? "cloud" : "extension";
    const replyPlaceDetail = input.cloud.ready
      ? `${cloudPlace(input.cloud)} Sans compte actif dans le Cloud, par l'extension.`
      : input.extensionAuto ? EXTENSION_AUTO_PLACE : `${EXTENSION_PLACE} ${cloudWaitReason(input.cloud)}`;

    switch (id) {
      case "negotiation": {
        const place = `Selio calcule lui-même la réponse à chaque offre (accepter, refuser ou contre-proposer), sans jamais descendre sous vos prix planchers. Puis il l'envoie ${input.cloud.ready ? cloudPlace(input.cloud) : input.extensionAuto ? `en ${EXTENSION_AUTO_PLACE}` : EXTENSION_PLACE}`;
        if (enabled.length > 0 && input.settings?.negotiationEnabled === false) return offBySetting("Désactivé dans ses réglages : Selio ne répond à aucune offre tout seul. Activez « Négociation automatique » plus bas.", replyPlace, place);
        return enabled.length === 0 ? off(replyPlace, place) : running("Activé : à chaque nouvelle offre d'un acheteur, Selio accepte, refuse ou fait une contre-offre, sans descendre sous vos prix planchers.", replyPlace, place);
      }
      case "replies": {
        const genericOff = input.settings?.autoReplyEnabled === false;
        const situationsOn = enabled.some((r) => r.kind === "keyword_situation");
        if (enabled.length > 0 && genericOff && !situationsOn) return offBySetting("Désactivé dans ses réglages : Selio ne répond à aucun message tout seul.", replyPlace, replyPlaceDetail);
        return enabled.length === 0 ? off(replyPlace, replyPlaceDetail) : running(genericOff ? "Seules vos réponses par mots-clés sont activées (par exemple « dispo ? ») ; la réponse générale est désactivée." : "Activé : Selio répond aux nouveaux messages des acheteurs, avec l'IA et vos réponses types.", replyPlace, replyPlaceDetail);
      }
      case "follow_up": {
        const mode = input.quotas.followUp24h;
        const on24 = enabled.some((r) => r.kind === "follow_up_24h");
        const modeText = mode === "auto" ? "La relance après 24 h part toute seule par Selio Cloud." : mode === "suggested" ? "La relance après 24 h est écrite par Selio, mais c'est vous qui l'envoyez depuis Messages." : "La relance après 24 h n'est pas comprise dans votre offre.";
        const limit = `${modeText} ${perDay}`;
        if (mode === "none" && !enabled.some((r) => r.kind === "follow_up_no_reply")) {
          return view("plan_unavailable", "Pas compris dans votre offre : la relance après 24 h n'est pas disponible pour l'instant.", "none", "aucune relance tant que le forfait ne la comprend pas.", limit);
        }
        if (enabled.length === 0) return off(mode === "auto" && input.cloud.ready ? "cloud" : "server", mode === "auto" && input.cloud.ready ? cloudPlace(input.cloud) : DRAFTS_PLACE, limit);
        if (on24 && mode === "auto") {
          if (input.cloud.ready) return running("Activé : un acheteur qui ne répond plus depuis 24 h reçoit une relance, une seule fois.", "cloud", cloudPlace(input.cloud), limit);
          if (input.stopped) return view("stopped", "En pause : vous avez touché « Arrêter toutes les automatisations ». Rien ne part tant que vous ne reprenez pas.", "server", DRAFTS_PLACE, limit);
          return view("waiting_cloud", `${cloudWaitReason(input.cloud)} En attendant, Selio écrit chaque relance et vous la laisse dans Messages : vous n'avez qu'à l'envoyer.`, "server", "brouillons à valider dans Messages, en attendant Selio Cloud.", limit);
        }
        if (on24) return running("Activé : pour chaque acheteur sans réponse depuis 24 h, Selio écrit une relance ; vous l'envoyez depuis Messages.", "server", DRAFTS_PLACE, limit);
        return running("Activé : Selio relance les acheteurs qui ne répondent plus, selon votre règle.", input.cloud.ready ? "cloud" : "extension", input.cloud.ready ? cloudPlace(input.cloud) : EXTENSION_PLACE, limit);
      }
      case "republish": {
        const place = "par l'extension (navigateur ouvert) ou Selio Cloud ; le prix de la copie republiée est décidé par l'IA, jamais sous le plancher.";
        return enabled.length === 0 ? off("extension", place) : running("Il repère les articles dormants et prépare leur remontée.", "extension", place);
      }
      case "after_sale": {
        if (enabled.length > 0 && input.settings?.soldMessageEnabled === false) return offBySetting("Désactivé dans ses réglages : aucun message ne part après une vente.", "extension", EXTENSION_PLACE);
        return enabled.length === 0 ? off("extension", EXTENSION_PLACE) : running("Activé : après chaque vente, Selio envoie un message de remerciement à l'acheteur.", "extension", EXTENSION_PLACE);
      }
      case "favorites":
        return view("soon", "Les réglages existent (message et remise), mais Selio ne lit pas encore les mises en favori sur Vinted : aucun message n'est envoyé.", "none", "pas encore construit.", "—");
      case "auto_buy": {
        const a = input.autoBuy;
        const limit = `Budget de ${euros(a.dailyCapCents)} par jour, ${euros(a.maxItemCents)} au plus par article, note minimale ${a.threshold}/100.`;
        const assisted = "achat rapide : vous validez chaque affaire en 1 clic.";
        if (input.stopped) return view("stopped", "Achat automatique coupé par « Arrêter toutes les automatisations ». L'achat rapide reste disponible : vous validez chaque achat en 1 clic.", "none", assisted, limit);
        if (a.active) return view("on", a.realPurchase ? "Selio Bot achète seul les affaires au-dessus de la note minimale, dans le budget du jour." : "Selio Bot choisit seul, mais s'arrête avant le paiement (achat réel fermé) : chaque achat est enregistré « simulé ».", "cloud", `${cloudPlace(input.cloud)} Paiement par le porte-monnaie Vinted ; 3-D Secure validé par vous.`, limit);
        if (!a.serverEnabled) return view("locked", BOT_AUTO_BUY_LOCKED_TEXT, "none", assisted, limit);
        if (!a.orgEnabled) return view("off", "L'achat automatique est arrêté dans ses réglages : l'achat rapide vous propose chaque affaire à valider en 1 clic.", "none", assisted, limit);
        return view("waiting_cloud", a.reasons[0] ?? cloudWaitReason(input.cloud), "none", assisted, limit);
      }
    }
  });
}

/** Taux et verdict d'une analyse des réponses, en mots simples (repères : 8 % excellent, 4 à 5 % moyen). */
export function responseVerdict(s: Pick<ResponseStats, "sent" | "replied" | "converted">): { replyRate: number | null; conversionRate: number | null; level: "too_early" | "excellent" | "good" | "average" | "low"; text: string } {
  const b = RESPONSE_BENCHMARKS;
  if (s.sent === 0) return { replyRate: null, conversionRate: null, level: "too_early", text: "Aucun message envoyé sur la période : rien à mesurer pour l'instant." };
  const replyRate = s.replied / s.sent;
  const conversionRate = s.converted / s.sent;
  if (s.sent < b.minSent) return { replyRate, conversionRate, level: "too_early", text: `Seulement ${s.sent} message(s) envoyé(s) : attendez ${b.minSent} envois pour juger votre message, les premiers chiffres bougent beaucoup.` };
  if (conversionRate >= b.excellentRate) return { replyRate, conversionRate, level: "excellent", text: "Excellent : presque personne n'atteint 8 %. Ne changez rien à ce message." };
  if (conversionRate > b.averageMaxRate) return { replyRate, conversionRate, level: "good", text: "Bon : au-dessus de la moyenne (4 à 5 %). Vous pouvez essayer une petite variante pour viser 8 %." };
  if (conversionRate >= b.averageMinRate) return { replyRate, conversionRate, level: "average", text: "Dans la moyenne (4 à 5 %). Un message plus personnel ou une remise un peu plus forte peut faire mieux." };
  return { replyRate, conversionRate, level: "low", text: "En dessous de la moyenne (4 à 5 %) : changez le message (plus court, plus chaleureux) ou la remise, puis comparez dans 2 semaines." };
}
