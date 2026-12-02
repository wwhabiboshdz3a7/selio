/**
 * État d'un compte Vinted, d'après les SEULS signaux réels que Selio connaît : pause en cours (CAPTCHA,
 * avertissement, blocage, « trop de requêtes »), signaux de Vinted des 30 derniers jours, rythme ralenti
 * automatiquement, et actions échouées des 7 derniers jours. Aucune « détection de shadow ban » inventée :
 * Selio ne voit pas les statistiques de visibilité de Vinted. Le message est rassurant et dit quoi faire.
 */
export type AccountHealthLevel = "ok" | "watch" | "slowed" | "paused";

export interface AccountHealthInput {
  /** Raison de la pause en cours (null : pas en pause). */
  pausedReason: string | null;
  /** Signaux de Vinted des 30 derniers jours (raison, date ISO). */
  signals: readonly { reason: string; at: string }[];
  /** Rythme ralenti automatiquement en ce moment (facteur > 1). */
  pacingFactor: number;
  pacingUntil: string | null;
  /** Actions de Selio sur ce compte, 7 derniers jours. */
  actionsDone: number;
  actionsFailed: number;
}

export interface AccountHealth {
  level: AccountHealthLevel;
  title: string;
  message: string;
  advice: string[];
}

const VINTED_PAUSES: Record<string, string> = {
  captcha: "Vinted a demandé un CAPTCHA",
  warning: "Vinted a affiché un avertissement",
  blocked: "Vinted a bloqué l'accès",
  rate_limited: "Vinted a répondu « trop de requêtes »",
};

export function accountHealth(input: AccountHealthInput): AccountHealth {
  const vintedPause = input.pausedReason ? VINTED_PAUSES[input.pausedReason] : undefined;
  if (vintedPause) {
    return {
      level: "paused",
      title: "En pause, par prudence",
      message: `${vintedPause}. Selio a tout arrêté sur ce compte et n'a rien retenté : c'est le bon réflexe, et c'est le plus souvent passager.`,
      advice: ["Ouvrez Vinted dans votre navigateur et vérifiez le compte (message, CAPTCHA à résoudre).", "Quand tout est normal, reprenez l'automatisation : Selio repartira à un rythme plus doux."],
    };
  }
  if (input.pausedReason) {
    return { level: "paused", title: "En pause", message: "L'automatisation de ce compte est en pause (par vous, ou après un arrêt du serveur). Vinted n'a rien signalé.", advice: ["Reprenez quand vous voulez depuis les options de l'extension ou Selio Cloud."] };
  }
  const recent = input.signals.length;
  if (input.pacingFactor > 1) {
    const until = input.pacingUntil ? new Date(input.pacingUntil).toLocaleDateString("fr-FR", { day: "numeric", month: "long" }) : null;
    return {
      level: "slowed",
      title: "Rythme ralenti automatiquement",
      message: `Vinted a envoyé ${recent} signal${recent > 1 ? "aux" : ""} ces 30 derniers jours : Selio espace ses actions (×${input.pacingFactor}) pour protéger le compte${until ? `, jusqu'au ${until} s'il n'y a plus d'alerte` : ""}. Rien d'anormal ne vous est demandé.`,
      advice: ["Évitez quelques jours les actions en masse à la main (republier tout, changer tous les prix).", "Le rythme normal revient tout seul."],
    };
  }
  const total = input.actionsDone + input.actionsFailed;
  if (recent > 0 || (total >= 5 && input.actionsFailed / total > 0.3)) {
    return {
      level: "watch",
      title: "À surveiller",
      message: recent > 0
        ? `Un signal de Vinted ces 30 derniers jours, sans suite depuis. Le compte fonctionne normalement.`
        : `${input.actionsFailed} action${input.actionsFailed > 1 ? "s" : ""} sur ${total} n'ont pas abouti cette semaine. Souvent : l'extension fermée ou Vinted déconnecté.`,
      advice: ["Vérifiez que Chrome est ouvert, l'extension active et que vous êtes connecté à Vinted."],
    };
  }
  return {
    level: "ok",
    title: "Tout va bien",
    message: total > 0 ? `${input.actionsDone} action${input.actionsDone > 1 ? "s" : ""} réussie${input.actionsDone > 1 ? "s" : ""} cette semaine, aucun signal de Vinted en 30 jours.` : "Aucun signal de Vinted en 30 jours.",
    advice: [],
  };
}
