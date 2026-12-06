import type { RuleKind } from "./automation";

/**
 * Selio Bot : les automatisations qui AGISSENT pour le revendeur (négocier, relancer, republier,
 * répondre, acheter, après-vente), présentées comme des bots qu'on allume, règle et surveille. Aucun
 * bot n'a de logique propre : chacun regroupe des règles d'automatisation existantes (`automation_rules`),
 * des réglages existants (`settings.automation`, `settings.autoBuy`) et Radar Auto. Ils s'exécutent dans
 * Selio Cloud (ordinateur éteint) quand le code le permet, sinon par l'extension (ordinateur allumé) ou
 * sur le serveur. Le coupe-circuit « Tout arrêter » est l'arrêt global des automatisations de
 * l'organisation (`automation_state.global_paused`), respecté par l'API et le worker avant chaque action.
 */
export const BOT_IDS = ["negotiation", "follow_up", "republish", "replies", "favorites", "auto_buy", "after_sale"] as const;
export type BotId = (typeof BOT_IDS)[number];

/**
 * État d'un bot :
 * - `on` : allumé, il agit au prochain passage ;
 * - `off` : arrêté (aucune règle active, ou réglage désactivé) ;
 * - `stopped` : coupé par « Tout arrêter » (coupe-circuit de l'organisation) ;
 * - `waiting_cloud` : allumé, mais il attend Selio Cloud (serveur fermé, aucun compte actif, accord) ;
 * - `locked` : verrou serveur fermé (achat automatique : en cours d'ouverture, progressivement) ;
 * - `plan_unavailable` : indisponible sur ce forfait ;
 * - `soon` : pas encore construit (une phrase dit pourquoi).
 */
export const BOT_STATES = ["on", "off", "stopped", "waiting_cloud", "locked", "plan_unavailable", "soon"] as const;
export type BotState = (typeof BOT_STATES)[number];

export const BOT_STATE_LABELS: Record<BotState, string> = {
  on: "Activé",
  off: "Désactivé",
  stopped: "En pause",
  waiting_cloud: "En attente de Selio Cloud",
  locked: "Pas encore ouvert",
  plan_unavailable: "Pas dans votre offre",
  soon: "Bientôt",
};

/** Où le bot agit : Selio Cloud (ordinateur éteint), l'extension (ordinateur allumé), le serveur Selio, ou nulle part. */
export const BOT_PLACES = ["cloud", "extension", "server", "none"] as const;
export type BotPlace = (typeof BOT_PLACES)[number];

export const BOT_PLACE_LABELS: Record<BotPlace, string> = {
  cloud: "Selio Cloud",
  extension: "Extension Selio",
  server: "Selio (à valider par vous)",
  none: "Rien d'automatique",
};

/** Dernière action d'un bot, lue dans les journaux existants (tâches, journal Cloud, demandes d'achat). */
export interface BotAction {
  at: string;
  label: string;
  /** done : faite ; pending : en file ou à valider ; failed : en échec ; skipped : écartée ou annulée. */
  status: "done" | "pending" | "failed" | "skipped";
  source: "job" | "cloud" | "purchase" | "activity";
}

export interface BotLink { to: string; label: string }

export interface BotView {
  id: BotId;
  name: string;
  /** Ce que fait le bot, en une phrase. */
  description: string;
  state: BotState;
  /** Pourquoi cet état, en français simple. */
  stateDetail: string;
  place: BotPlace;
  /** Où il tourne, en clair (« Selio Cloud, ordinateur éteint, de 8 h à 23 h »). */
  placeDetail: string;
  /** Règles d'automatisation regroupées par ce bot (vide : réglages seulement, ou Radar Auto). */
  ruleKinds: RuleKind[];
  rulesEnabled: number;
  rulesTotal: number;
  /** Réglages existants (pages des automatisations, Radar Auto) : jamais dupliqués dans le Bot. */
  settings: BotLink[];
  /** Limite du forfait qui s'applique, en clair. */
  planLimit: string;
  recent: BotAction[];
}

/** Synthèse de Selio Bot (GET /api/bot). */
export interface BotSummary {
  /** Coupe-circuit de l'organisation (« Tout arrêter ») : aucune action automatique tant qu'il est actif. */
  stopped: boolean;
  stoppedAt: string | null;
  /** Titulaire et administrateur : tout arrêter et reprendre. Les autres rôles voient l'état. */
  canManage: boolean;
  plan: string;
  /** Actions automatiques réussies aujourd'hui (jour de l'organisation), face au plafond du forfait. */
  actionsToday: number;
  actionsPerDay: number;
  cloud: {
    /** Le forfait permet Selio Cloud (Agence, ou option Pro ouverte). */
    available: boolean;
    /** Cloud ouvert sur ce serveur (CLOUD_ENABLED) ; null : inconnu (démonstration). */
    serverEnabled: boolean | null;
    reason: string;
    /** Comptes Cloud actifs avec une session, sur les comptes reliés. */
    activeAccounts: number;
    accounts: number;
    consent: boolean;
    /** Selio Cloud peut agir maintenant (forfait, serveur, accord et au moins un compte actif). */
    ready: boolean;
    activeHours: { startHour: number; endHour: number };
  };
  autoBuy: {
    /** Verrou serveur (RADAR_AUTO_ENABLED et comptes de l'équipe). */
    serverEnabled: boolean;
    /** Achat réel (RADAR_REAL_PURCHASE) : sinon arrêt avant le paiement, achat « simulé ». */
    realPurchase: boolean;
    orgEnabled: boolean;
    /** Tous les verrous levés : Radar Auto peut acheter au prochain passage. */
    active: boolean;
    threshold: number;
    dailyCapCents: number;
    maxItemCents: number;
    reasons: string[];
    notice: string;
  };
  bots: BotView[];
  /** Démonstration : rien n'est envoyé ni acheté. */
  simulated?: boolean;
}

/** Phrase du Bot quand les verrous serveur de l'achat automatique sont fermés. */
export const BOT_AUTO_BUY_LOCKED_TEXT = "L'achat automatique est en cours d'ouverture, progressivement ; en attendant, l'achat rapide vous propose chaque affaire à valider en 1 clic.";

/** Ce que coupe « Arrêter toutes les automatisations » (texte du bouton de confirmation et de BOT.md). */
export const BOT_STOP_TEXT = "Toutes les automatisations s'arrêtent pour toute l'organisation : plus aucune réponse, relance, négociation, republication, ni lecture en direct ou achat automatique de Selio Bot, dans Selio Cloud comme sur le serveur. Les tâches en file attendent la reprise ; une action déjà commencée se termine proprement.";

/**
 * Analyse des réponses (retour d'Ibrahim) : pour les messages aux favoris et la négociation automatique, combien de
 * messages Selio a envoyés, combien d'acheteurs ont répondu, combien ont acheté ensuite (30 derniers jours).
 * Repères : un message excellent convertit autour de 8 % (presque personne n'y arrive), la moyenne est à 4 – 5 %.
 */
export const RESPONSE_STATS_KINDS = ["favorites", "negotiation"] as const;
export type ResponseStatsKind = (typeof RESPONSE_STATS_KINDS)[number];
export const RESPONSE_BENCHMARKS = { excellentRate: 0.08, averageMinRate: 0.04, averageMaxRate: 0.05, minSent: 20 } as const;

export interface ResponseStats {
  kind: ResponseStatsKind;
  days: number;
  /** Messages envoyés par Selio sur la période. */
  sent: number;
  /** Messages suivis d'une réponse de l'acheteur (dans la même conversation). */
  replied: number;
  /** Messages suivis d'un achat du même acheteur. */
  converted: number;
  /** Négociation seulement : ce que sont devenues les conversations négociées par Selio, et pourquoi. */
  outcomes?: NegotiationOutcomes;
}

/** Raisons d'une négociation qui n'a pas abouti, de la plus utile à la moins utile. */
export const NEGOTIATION_MISS_REASONS = ["no_reply", "replied_no_sale", "handed_to_seller"] as const;
export type NegotiationMissReason = (typeof NEGOTIATION_MISS_REASONS)[number];
export const NEGOTIATION_MISS_LABELS: Record<NegotiationMissReason, string> = {
  no_reply: "L'acheteur n'a plus répondu",
  replied_no_sale: "Il a répondu, mais n'a pas acheté",
  handed_to_seller: "Transmise au vendeur (offre trop basse, IA indisponible, situation particulière)",
};

export interface NegotiationOutcomes {
  /** Conversations où Selio a négocié (au moins une décision) sur la période. */
  conversations: number;
  /** Décisions prises : acceptée telle quelle, contre-offre, transmise au vendeur. */
  accepted: number;
  countered: number;
  handedToSeller: number;
  /** Conversations suivies d'un achat du même acheteur. */
  sold: number;
  /** Conversations sans achat, par raison (chaque conversation compte une seule fois). */
  missed: Record<NegotiationMissReason, number>;
  /** Raisons les plus fréquentes données quand l'offre est transmise au vendeur (3 au plus). */
  topHandoffReasons: { reason: string; count: number }[];
  /** Délai médian entre la première décision de Selio et l'achat, en heures (null sans vente). */
  medianHoursToSale: number | null;
}
