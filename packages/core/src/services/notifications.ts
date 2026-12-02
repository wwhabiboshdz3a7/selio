import { can, type Action } from "@selio/domain";
import { repos } from "@selio/db";
import { alertEmail } from "@selio/email";
import { sendEmail, webLink, type Services } from "../context";

/**
 * Prévenir l'équipe d'une organisation (retour d'une commande, et demain : ventes, messages, publications) :
 * une notification sur chaque appareil abonné (Paramètres › Notifications, téléphone compris) des membres qui ont
 * le droit `action`, et un email aux titulaires si l'envoi d'emails est configuré. Ne lève jamais : une
 * notification manquée ne doit pas faire échouer l'action qui l'a déclenchée.
 */
export interface TeamNotice {
  title: string;
  body: string;
  /** Chemin dans l'application (ex. /app/orders/…), ouvert au toucher de la notification. */
  url: string;
  /** Droit nécessaire pour la recevoir (ex. « orders.read »). */
  action: Action;
  /** Envoyer aussi un email aux titulaires (défaut : oui). */
  email?: boolean;
}

export interface TeamNoticeOutcome { pushSent: number; emailsSent: number }

export async function notifyTeam(services: Services, orgId: string, notice: TeamNotice): Promise<TeamNoticeOutcome> {
  const out: TeamNoticeOutcome = { pushSent: 0, emailsSent: 0 };
  const payload = { title: notice.title.slice(0, 200), body: notice.body.slice(0, 400), url: /^\/[A-Za-z0-9/_-]*$/.test(notice.url) ? notice.url : "/app" };
  try {
    if (services.push) {
      const subs = (await services.db.withOrg(orgId, (tx) => repos.pushSubscriptions.listActive(tx))).filter((s) => can(s.role, notice.action));
      for (const sub of subs) {
        try {
          const r = await services.push.send({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload);
          if (r.ok) out.pushSent++;
        } catch {
          // Appareil injoignable : les abonnements morts sont nettoyés par l'envoi des alertes de Radar.
        }
      }
    }
    if (notice.email !== false && services.email && services.email.delivers !== false) {
      const members = await services.db.withGlobal((tx) => repos.memberships.listOrg(tx, orgId));
      const owners = members.filter((m) => m.role === "owner").map((m) => m.user.email);
      const rendered = alertEmail({ title: payload.title, body: payload.body, link: webLink(services, payload.url), linkLabel: "Ouvrir dans Selio" });
      for (const to of owners) if ((await sendEmail(services, { to, ...rendered })).sent) out.emailsSent++;
    }
  } catch {
    // Base ou service de notification indisponible : rien de plus à faire ici.
  }
  return out;
}
