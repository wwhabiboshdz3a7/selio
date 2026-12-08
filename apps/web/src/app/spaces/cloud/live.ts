import type { CloudAction } from "@selio/contracts";

/**
 * Selio Cloud en un coup d'œil : « est-ce qu'il travaille, là, maintenant ? » et « qu'a-t-il fait pour moi cette
 * semaine ? ». Calculs purs (testés), à l'heure de Paris comme le planificateur du Cloud (8 h – 23 h par défaut).
 */

export type CloudLiveTone = "ok" | "rest" | "todo" | "paused" | "off";

export interface CloudLiveInput {
  now: Date;
  serverEnabled: boolean | undefined;
  available: boolean;
  unavailableReason: string;
  globalPaused: boolean;
  consentOk: boolean;
  accounts: { status: string; hasSession: boolean; lastActionAt: string | null; vintedPaused: boolean }[];
  activeHours: { startHour: number; endHour: number };
  timeZone?: string;
}

export interface CloudLiveStatus {
  tone: CloudLiveTone;
  title: string;
  detail: string;
  link?: { label: string; to: string };
}

/** Heure et minute à Paris (le Cloud suit l'heure française, été comme hiver). */
export function clockAt(now: Date, timeZone = "Europe/Paris"): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("fr-FR", { hour: "numeric", minute: "numeric", hourCycle: "h23", timeZone }).formatToParts(now);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return { hour: get("hour"), minute: get("minute") };
}

const duration = (minutes: number) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
};

const ago = (iso: string, now: Date) => {
  const min = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "à l'instant";
  if (min < 60) return `il y a ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} jours`;
};

export function cloudLiveStatus(i: CloudLiveInput): CloudLiveStatus {
  if (i.serverEnabled === false) return { tone: "off", title: "Pas encore ouvert sur ce serveur", detail: "Selio Cloud s'ouvre progressivement : rien ne tourne pour l'instant, et rien n'est fait sur vos comptes." };
  if (!i.available) return { tone: "off", title: "Pas inclus dans votre offre", detail: i.unavailableReason, link: { label: "Voir les offres", to: "/app/settings/billing" } };
  if (i.globalPaused) return { tone: "paused", title: "En pause", detail: "Aucune action n'est lancée, sur aucun compte, jusqu'à ce que vous repreniez." };
  if (!i.consentOk) return { tone: "todo", title: "Une étape avant de démarrer", detail: "Lisez et acceptez l'accord : il explique ce que fait Selio Cloud et ses risques.", link: { label: "Lire l'accord", to: "/cloud/accord" } };
  const ready = i.accounts.filter((a) => a.status === "active" && a.hasSession);
  if (ready.length === 0) return { tone: "todo", title: "Aucun compte connecté", detail: "Connectez-vous à Vinted depuis Selio, une fois : Selio ne voit jamais votre mot de passe.", link: { label: "Connecter un compte", to: "/cloud/comptes" } };
  const { hour, minute } = clockAt(i.now, i.timeZone);
  const { startHour, endHour } = i.activeHours;
  const vinted = i.accounts.filter((a) => a.vintedPaused).length;
  const warn = vinted ? ` · ${vinted} compte${vinted > 1 ? "s" : ""} en pause après un signal de Vinted` : "";
  if (hour < startHour || hour >= endHour) {
    const nowMin = hour * 60 + minute;
    const wake = startHour * 60;
    const wait = nowMin < wake ? wake - nowMin : 24 * 60 - nowMin + wake;
    return { tone: "rest", title: "Au repos la nuit", detail: `Reprise à ${startHour} h (dans ${duration(wait)}). Les messages reçus d'ici là seront lus au réveil, à un rythme humain.${warn}` };
  }
  const last = ready.map((a) => a.lastActionAt).filter((x): x is string => Boolean(x)).sort().at(-1);
  return {
    tone: "ok",
    title: "En service",
    detail: `${ready.length} compte${ready.length > 1 ? "s" : ""} actif${ready.length > 1 ? "s" : ""} · ${last ? `dernière action ${ago(last, i.now)}` : "aucune action pour l'instant"} · jusqu'à ${endHour} h ce soir${warn}`,
  };
}

// ---------------------------------------------------------------- semaine

export interface CloudWeekDay { key: string; label: string; done: number; problems: number }
export interface CloudWeek {
  days: CloudWeekDay[];
  replies: number;
  followUps: number;
  hidden: number;
  republished: number;
  /** Échecs et pauses (rien n'a été renvoyé automatiquement). */
  problems: number;
  /** Une des listes lues était pleine : les totaux sont des minimums (« 200+ »). */
  truncated: boolean;
}

/** Les 7 derniers jours (aujourd'hui compris), jour par jour à l'heure de Paris. Lectures de la messagerie exclues. */
export function cloudWeek(actions: readonly CloudAction[], now: Date, truncated = false, timeZone = "Europe/Paris"): CloudWeek {
  const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).format(d);
  const dayLabel = (d: Date) => new Intl.DateTimeFormat("fr-FR", { weekday: "short", day: "numeric", timeZone }).format(d);
  const days: CloudWeekDay[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86_400_000);
    days.push({ key: dayKey(d), label: i === 0 ? "auj." : dayLabel(d), done: 0, problems: 0 });
  }
  const byKey = new Map(days.map((d) => [d.key, d]));
  const week: CloudWeek = { days, replies: 0, followUps: 0, hidden: 0, republished: 0, problems: 0, truncated };
  const seen = new Set<string>();
  for (const a of actions) {
    if (seen.has(a.id) || a.kind === "sync_inbox") continue;
    seen.add(a.id);
    const day = byKey.get(dayKey(new Date(a.createdAt)));
    if (!day) continue;
    if (a.status === "done") {
      day.done += 1;
      if (a.kind === "reply") week.replies += 1;
      else if (a.kind === "follow_up") week.followUps += 1;
      else if (a.kind === "hide_listing") week.hidden += 1;
      else if (a.kind === "republish") week.republished += 1;
    } else if (a.status === "failed" || a.status === "paused") {
      day.problems += 1;
      week.problems += 1;
    }
  }
  return week;
}
