import { followUpEmail } from "@selio/email";
import { repos, type Tx } from "@selio/db";
import { buildDailyDigest, checkStockSettings, isAutomatable, localDayKey, localParts } from "@selio/domain";
import { sendEmail, webLink, type Services } from "../context";
import { cloudSettings } from "./cloud";
import { localDayStart } from "./alerts";
import { emailDeliverable } from "./beta";
import { notifyTeam } from "./notifications";

/**
 * E-mails de suivi (bêta), pour toutes les automatisations, aux propriétaires de l'organisation :
 * - résumé du jour (à partir de 20 h, heure de l'organisation), envoyé SEULEMENT s'il s'est passé quelque chose ;
 * - alerte de réglage manquant (à partir de 10 h) : vérification déterministe de la gestion de stock intelligente,
 *   une alerte par sujet et par 7 jours au plus ;
 * - planning des republications : un e-mail quand des republications sont prévues, un autre quand elles sont
 *   toutes faites (journal de la gestion de stock).
 * Chaque sorte se coupe dans Paramètres › Notifications (activée par défaut). Une ligne `org_email_log` est
 * réservée AVANT l'envoi (deux passages ne doublent jamais un e-mail) et rendue si rien n'est parti.
 */

export const DIGEST_HOUR = 20;
export const ALERT_HOUR = 10;
export const ALERT_EVERY_DAYS = 7;
/** Récap de la semaine : le lundi, à partir de 9 h (heure de l'organisation). */
export const WEEKLY_HOUR = 9;

export interface FollowUpSummary {
  weekly?: boolean;
  digest: boolean;
  alerts: number;
  planned: boolean;
  done: boolean;
}

async function ownerEmails(services: Services, orgId: string): Promise<string[]> {
  const members = await services.db.withGlobal((tx) => repos.memberships.listOrg(tx, orgId));
  const owners = members.filter((m) => m.role === "owner").map((m) => m.user.email);
  return owners.length ? owners : members.slice(0, 1).map((m) => m.user.email);
}

const DAY_FMT = (d: Date, tz: string) => {
  try { return new Intl.DateTimeFormat("fr-FR", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(d); } catch { return d.toISOString().slice(0, 10); }
};
const HOUR_FMT = (iso: string, tz: string) => {
  const p = localParts(new Date(iso), tz);
  return `${p.hour} h${p.minute ? String(p.minute).padStart(2, "0") : ""}`;
};

/** Réponses automatiques, négociations et relances envoyées depuis `since` (messages de règles). */
async function automationCountsTx(tx: Tx, since: string): Promise<{ autoReplies: number; negotiations: number; followUps: number }> {
  const rows = await tx.query<{ kind: string; count: number }>(
    "select r.kind, count(*)::int as count from messages m join automation_rules r on r.id = m.rule_id where m.org_id = $1 and m.direction = 'outbound' and m.status = 'sent' and coalesce(m.sent_at, m.created_at) >= $2 group by r.kind",
    [tx.orgId, since],
  );
  const by = (kinds: string[]) => rows.filter((r) => kinds.includes(r.kind)).reduce((s, r) => s + Number(r.count), 0);
  return { autoReplies: by(["reply_on_new_message", "keyword_situation", "post_sale_message"]), negotiations: by(["auto_negotiate"]), followUps: by(["follow_up_no_reply", "follow_up_24h"]) };
}

async function deliver(services: Services, orgId: string, kind: string, topic: string, period: string, build: () => ReturnType<typeof followUpEmail>): Promise<boolean> {
  const claimed = await services.db.withOrg(orgId, (tx) => repos.emailLog.claim(tx, kind, topic, period, services.now().toISOString()));
  if (!claimed) return false;
  let sent = 0;
  const rendered = build();
  for (const to of await ownerEmails(services, orgId)) if ((await sendEmail(services, { to, ...rendered })).sent) sent++;
  await services.db.withOrg(orgId, (tx) => (sent > 0 ? repos.emailLog.setRecipients(tx, kind, topic, period, sent) : repos.emailLog.release(tx, kind, topic, period)));
  return sent > 0;
}

/** Passage horaire pour une organisation (worker). */
export async function followUpTick(services: Services, orgId: string): Promise<FollowUpSummary> {
  const out: FollowUpSummary = { digest: false, alerts: 0, planned: false, done: false };
  const now = services.now();
  const org = await services.db.withGlobal((tx) => repos.orgs.byId(tx, orgId));
  const tz = org.settings.timezone;
  const prefs = org.settings.notifications;
  const hour = localParts(now, tz).hour;
  const dayKey = localDayKey(now, tz);
  const preferencesLink = webLink(services, "/app/settings/notifications");

  // Récap de la semaine (lundi matin) : notification ET e-mail, même sans service d'e-mail (notification seule).
  if (prefs.weeklyRecap && hour >= WEEKLY_HOUR && new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(now) === "Mon") {
    out.weekly = await sendWeeklyRecap(services, orgId, org.name, dayKey, now);
  }
  if (!emailDeliverable(services)) return out;

  // Résumé du jour.
  if (prefs.dailyDigestEmail && hour >= DIGEST_HOUR) {
    const already = await services.db.withOrg(orgId, (tx) => repos.emailLog.has(tx, "daily_digest", "daily", dayKey));
    if (!already) {
      const since = localDayStart(now, tz).toISOString();
      const data = await services.db.withOrg(orgId, async (tx) => {
        const counts = await repos.stockEvents.countsSince(tx, since);
        const c = (kind: string, status: string) => counts.filter((r) => r.kind === kind && r.status === status).reduce((s, r) => s + r.count, 0);
        const open = await repos.stockEvents.open(tx);
        return {
          stock: { republished: c("republish", "done"), dropped: c("price_drop", "done"), raised: c("price_raise", "done"), waiting: open.filter((e) => e.status === "waiting").length, planned: open.filter((e) => e.status === "planned").length },
          ...(await automationCountsTx(tx, since)),
        };
      });
      const digest = buildDailyDigest({ orgName: org.name, dayLabel: DAY_FMT(now, tz), ...data });
      if (digest) out.digest = await deliver(services, orgId, "daily_digest", "daily", dayKey, () => followUpEmail({ subject: digest.subject, title: digest.title, lines: digest.lines, link: webLink(services, "/app/gestion-stock/journal"), linkLabel: "Voir le journal", preferencesLink }));
    }
  }

  // Réglages manquants (gestion de stock intelligente activée seulement).
  if (prefs.settingsAlertEmail && hour >= ALERT_HOUR && org.settings.stockAutopilot.enabled) {
    const missing = await services.db.withOrg(orgId, async (tx) => {
      const items = (await repos.items.all(tx)).filter((i) => i.status === "listed");
      const connections = await repos.connections.list(tx);
      const executors = (await repos.cloudAccounts.list(tx)).filter((a) => a.status === "active" && a.hasSession).length + (await repos.extensionAutos.list(tx)).filter((a) => a.enabled && !a.pausedReason).length;
      // Références de marché : non recalculées ici (coûteux) ; l'alerte « références » vient de l'écran seulement.
      const list = checkStockSettings({ settings: org.settings.stockAutopilot, listed: items, sellingAccounts: connections.filter(isAutomatable).length, executors, heavyActionsEnabled: cloudSettings(services).heavyActions, withMarket: items.length }).filter((m) => m.key !== "no_market_data");
      const due = [];
      for (const m of list) {
        const last = await repos.emailLog.lastSentAt(tx, "settings_alert", m.key);
        if (!last || now.getTime() - new Date(last).getTime() >= ALERT_EVERY_DAYS * 86_400_000) due.push(m);
      }
      return due;
    });
    for (const m of missing) {
      const ok = await deliver(services, orgId, "settings_alert", m.key, dayKey, () => followUpEmail({
        subject: `Attention, vous n'avez pas réglé ${m.title}`,
        title: `Attention, vous n'avez pas réglé ${m.title}`,
        lines: [m.detail, "Sans ce réglage, la gestion de stock intelligente n'est pas optimale."],
        link: webLink(services, m.to), linkLabel: "Régler maintenant", preferencesLink,
      }));
      if (ok) out.alerts++;
    }
  }

  // Planning des republications : prévues (aujourd'hui ou demain), puis toutes faites.
  if (prefs.republicationEmail) {
    const tomorrow = localDayKey(new Date(now.getTime() + 86_400_000), tz);
    for (const key of [dayKey, tomorrow]) {
      const events = await services.db.withOrg(orgId, (tx) => repos.stockEvents.republishForDay(tx, key));
      const planned = events.filter((e) => e.status === "planned");
      const plannedSent = await services.db.withOrg(orgId, (tx) => repos.emailLog.has(tx, "republish_planned", key, key));
      if (planned.length > 0 && !plannedSent) {
        const when = key === dayKey ? "aujourd'hui" : "demain";
        const first = planned[0]!.scheduledFor;
        out.planned = (await deliver(services, orgId, "republish_planned", key, key, () => followUpEmail({
          subject: `${planned.length} republication${planned.length > 1 ? "s" : ""} prévue${planned.length > 1 ? "s" : ""} ${when}${first ? ` à partir de ${HOUR_FMT(first, tz)}` : ""}`,
          title: `${planned.length} republication${planned.length > 1 ? "s" : ""} prévue${planned.length > 1 ? "s" : ""} ${when}`,
          lines: [
            `La gestion de stock intelligente republiera ${planned.length} annonce${planned.length > 1 ? "s" : ""} ${when}${first ? ` à partir de ${HOUR_FMT(first, tz)}` : ""}, espacées pour ne pas surcharger votre compte.`,
            ...planned.slice(0, 10).map((e) => `• ${e.scheduledFor ? HOUR_FMT(e.scheduledFor, tz) : ""} — ${e.title.replace(/^Republication : /, "")}`),
            "Vous recevrez un e-mail quand elles seront toutes faites.",
          ],
          link: webLink(services, "/app/gestion-stock/journal"), linkLabel: "Voir le planning", preferencesLink,
        }))) || out.planned;
      }
      const doneList = events.filter((e) => e.status === "done");
      if (plannedSent && events.length > 0 && planned.length === 0 && doneList.length > 0) {
        const already = await services.db.withOrg(orgId, (tx) => repos.emailLog.has(tx, "republish_done", key, key));
        if (!already) {
          const failed = events.filter((e) => e.status === "failed").length;
          out.done = (await deliver(services, orgId, "republish_done", key, key, () => followUpEmail({
            subject: `Republications terminées : ${doneList.length} annonce${doneList.length > 1 ? "s" : ""} remise${doneList.length > 1 ? "s" : ""} en avant`,
            title: "Toutes les republications prévues sont faites",
            lines: [`${doneList.length} annonce${doneList.length > 1 ? "s" : ""} republiée${doneList.length > 1 ? "s" : ""}.${failed ? ` ${failed} n'ont pas pu l'être (détail dans le journal).` : ""}`],
            link: webLink(services, "/app/gestion-stock/journal"), linkLabel: "Voir le journal", preferencesLink,
          }))) || out.done;
        }
      }
    }
  }
  return out;
}

/** Chiffres de la semaine (7 jours glissants) et moyenne des 3 semaines d'avant. */
export async function weeklyNumbers(services: Services, orgId: string, now: Date): Promise<{ sales: [number, number]; replies: [number, number]; negotiations: [number, number]; followUps: [number, number]; republished: [number, number] }> {
  const d = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  return services.db.withOrg(orgId, async (tx) => {
    const sales = async (from: string, to: string) => (await tx.one<{ n: number }>("select count(*)::int as n from orders where org_id = $1 and created_at >= $2 and created_at < $3 and status not in ('cancelled','refunded')", [tx.orgId, from, to], "Ventes")).n;
    const republished = async (from: string, to: string) => (await tx.one<{ n: number }>("select count(*)::int as n from stock_events where org_id = $1 and kind = 'republish' and status = 'done' and coalesce(executed_at, created_at) >= $2 and coalesce(executed_at, created_at) < $3", [tx.orgId, from, to], "Republications")).n;
    const week = await automationCountsTx(tx, d(7));
    const month = await automationCountsTx(tx, d(28));
    const avg = (all: number, cur: number) => Math.round(((all - cur) / 3) * 10) / 10;
    const s7 = await sales(d(7), now.toISOString());
    const s28 = await sales(d(28), d(7));
    const r7 = await republished(d(7), now.toISOString());
    const r28 = await republished(d(28), d(7));
    return {
      sales: [s7, Math.round((s28 / 3) * 10) / 10],
      replies: [week.autoReplies, avg(month.autoReplies, week.autoReplies)],
      negotiations: [week.negotiations, avg(month.negotiations, week.negotiations)],
      followUps: [week.followUps, avg(month.followUps, week.followUps)],
      republished: [r7, Math.round((r28 / 3) * 10) / 10],
    };
  });
}

const fr = (n: number) => String(n).replace(".", ",");

/** Récap de la semaine : une fois par semaine (période = date du lundi), notification + e-mail. Rend vrai si envoyé. */
async function sendWeeklyRecap(services: Services, orgId: string, orgName: string, mondayKey: string, now: Date): Promise<boolean> {
  const claimed = await services.db.withOrg(orgId, (tx) => repos.emailLog.claim(tx, "weekly_recap", "weekly", mondayKey, now.toISOString()));
  if (!claimed) return false;
  const n = await weeklyNumbers(services, orgId, now);
  const line = (label: string, [cur, avg]: [number, number]) => `${label} : ${cur} (moyenne ${fr(avg)})`;
  const lines = [
    line("Ventes", n.sales),
    line("Réponses automatiques", n.replies),
    line("Offres négociées", n.negotiations),
    line("Relances", n.followUps),
    line("Annonces republiées", n.republished),
  ];
  const trend = n.sales[0] > n.sales[1] ? "au-dessus de votre moyenne" : n.sales[0] < n.sales[1] ? "sous votre moyenne" : "dans votre moyenne";
  const res = await notifyTeam(services, orgId, {
    title: `Votre semaine : ${n.sales[0]} vente${n.sales[0] > 1 ? "s" : ""}, ${trend}`,
    body: `${orgName} — ${lines.join(" · ")}.`,
    url: "/app",
    action: "org.read",
    email: false,
  });
  let emailed = 0;
  if (emailDeliverable(services)) {
    const rendered = followUpEmail({ subject: `Votre semaine sur Selio : ${n.sales[0]} vente${n.sales[0] > 1 ? "s" : ""}`, title: `Votre semaine : ${trend}`, lines, link: webLink(services, "/app"), linkLabel: "Voir le récap", preferencesLink: webLink(services, "/app/settings/notifications") });
    for (const to of await ownerEmails(services, orgId)) if ((await sendEmail(services, { to, ...rendered })).sent) emailed++;
  }
  const sent = emailed + res.pushSent;
  await services.db.withOrg(orgId, (tx) => (sent > 0 ? repos.emailLog.setRecipients(tx, "weekly_recap", "weekly", mondayKey, sent) : repos.emailLog.release(tx, "weekly_recap", "weekly", mondayKey)));
  return sent > 0;
}
