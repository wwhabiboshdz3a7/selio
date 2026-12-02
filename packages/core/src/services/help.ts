import { advisorRequestInput, helpAskInput, type AdvisorRequest, type AdvisorRequestResult, type HelpAnswer } from "@selio/contracts";
import { alertEmail } from "@selio/email";
import { repos } from "@selio/db";
import { AIError } from "@selio/ai";
import { answerFromHelp, toHelpSource, type HelpEntry } from "@selio/domain/help";
import { AppError, nowIso, requireAction, requireOperatorCapability, sendEmail, withOrg, type OrgContext } from "../context";

/** Nombre de passages de la FAQ transmis à l'IA. */
const PASSAGES = 4;

/**
 * Assistant d'aide (mode connecté).
 *
 * 1. La recherche de la FAQ (packages/domain/help) retient les passages pertinents.
 * 2. Rien de pertinent : réponse « non trouvée », sans appel à l'IA (rien sur quoi s'appuyer).
 * 3. Sinon, l'IA rédige à partir de ces passages ; sa sortie est validée (pas de lien, pas de
 *    chiffre ni de source hors passages, pas de motif d'injection).
 * 4. IA désactivée, indisponible ou sortie écartée : la réponse de la FAQ est renvoyée, avec
 *    la raison. Ce repli est toujours permis, même en production : c'est le texte de la FAQ,
 *    signalé comme tel, jamais un texte simulé présenté comme venant du modèle.
 *
 * Ouvert à tous les rôles (lecture seule comprise) ; les questions d'aide sont journalisées
 * (kind « help_answer ») mais ne sont pas décomptées du quota IA mensuel du plan.
 */
export async function askHelp(ctx: OrgContext, raw: unknown, signal?: AbortSignal, onPartial?: (answer: string) => void): Promise<HelpAnswer> {
  requireAction(ctx, "org.read");
  const parsed = helpAskInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Question invalide", 400, parsed.error.flatten());
  const question = parsed.data.question;
  const faq = answerFromHelp(question);
  const fromFaq = (fallbackReason: string | null, entries: HelpEntry[] = faq.sources): HelpAnswer => ({
    question,
    answer: faq.answer,
    found: faq.found,
    source: "faq",
    sources: entries.map(toHelpSource),
    simulated: false,
    provider: null,
    model: null,
    fallbackReason,
  });
  if (!faq.found) return fromFaq(null, []);

  const org = await ctx.services.db.withGlobal((g) => repos.orgs.byId(g, ctx.orgId));
  if (!org.settings.ai.enabled) return fromFaq("L'assistant IA est désactivé dans les paramètres : réponse tirée de la FAQ.");

  const passages = faq.matches.slice(0, PASSAGES).map((m) => ({ id: m.entry.id, question: m.entry.question, answer: m.entry.answer }));
  const ai = ctx.services.ai;
  const req = await withOrg(ctx, (tx) => repos.aiRequests.create(tx, { kind: "help_answer", provider: ai.provider.name, model: ai.provider.model, status: "running" }));
  const started = Date.now();
  try {
    // onPartial : aperçu au fil de l'eau (affiché « en cours ») ; la réponse renvoyée reste celle validée, ou la FAQ.
    const res = await ai.answerHelp(ctx.orgId, { question, passages }, { signal, ...(onPartial ? { onPartial } : {}) });
    const latencyMs = Math.max(res.latencyMs, Date.now() - started);
    if (res.data.outOfScope) {
      await withOrg(ctx, (tx) => repos.aiRequests.update(tx, req.id, { status: "succeeded", validated: true, rejectionReason: "Hors des passages : réponse de la FAQ utilisée", promptTokens: res.usage.promptTokens, outputTokens: res.usage.outputTokens, latencyMs, finishedAt: nowIso(ctx) }));
      return fromFaq("L'IA n'a pas trouvé la réponse dans les passages : réponse tirée de la FAQ.");
    }
    await withOrg(ctx, (tx) => repos.aiRequests.update(tx, req.id, { status: "succeeded", validated: true, promptTokens: res.usage.promptTokens, outputTokens: res.usage.outputTokens, latencyMs, finishedAt: nowIso(ctx) }));
    const byId = new Map(faq.matches.map((m) => [m.entry.id, m.entry]));
    const cited = res.data.sourceIds.map((id) => byId.get(id)).filter((e): e is HelpEntry => Boolean(e));
    return {
      question,
      answer: res.data.answer,
      found: true,
      source: "ai",
      sources: (cited.length ? cited : faq.sources).slice(0, 3).map(toHelpSource),
      simulated: res.provider === "mock",
      provider: res.provider,
      model: res.model,
      fallbackReason: null,
    };
  } catch (err) {
    const e = err instanceof AIError ? err : null;
    const latencyMs = Date.now() - started;
    if (e?.code === "invalid_output") {
      // Le modèle a répondu, mais hors des règles : sortie « rejetée » (comme pour la messagerie,
      // l'état de l'IA reste exact), et l'utilisateur voit la réponse de la FAQ, signalée.
      await withOrg(ctx, (tx) => repos.aiRequests.update(tx, req.id, { status: "rejected", validated: false, rejectionReason: `${e.message.slice(0, 240)} : réponse de la FAQ utilisée`, latencyMs, finishedAt: nowIso(ctx) }));
      return fromFaq("La réponse de l'IA a été écartée par les contrôles : réponse tirée de la FAQ.");
    }
    await withOrg(ctx, (tx) => repos.aiRequests.update(tx, req.id, { status: e?.code === "timeout" ? "timeout" : e?.code === "cancelled" ? "cancelled" : "failed", error: (err as Error).message.slice(0, 500), latencyMs, finishedAt: nowIso(ctx) }));
    return fromFaq(`IA indisponible (${e?.code ?? "erreur"}) : réponse tirée de la FAQ.`);
  }
}

// ---------------------------------------------------------------- « Parler à un conseiller »

/** Demandes au plus par compte et par heure (abus, erreurs de clic). */
export const ADVISOR_MAX_PER_HOUR = 5;

/**
 * « Parler à un conseiller » (assistant) : la demande est enregistrée (Selio Admin › Conseiller), puis un email part
 * vers l'équipe (SUPPORT_EMAILS, sinon OPERATOR_EMAILS) avec le nom, l'adresse et l'espace du client, pour lui
 * répondre directement. Email non configuré ou en échec : la demande reste enregistrée, `notified` vaut faux.
 */
export async function requestAdvisor(ctx: OrgContext, raw: unknown): Promise<AdvisorRequestResult> {
  requireAction(ctx, "org.read");
  const parsed = advisorRequestInput.safeParse(raw);
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Demande invalide", 400, parsed.error.flatten());
  const at = nowIso(ctx);
  const since = new Date(ctx.services.now().getTime() - 3_600_000).toISOString();
  const request = await ctx.services.db.withGlobal(async (g) => {
    if ((await repos.advisorRequests.countByUserSince(g, ctx.userId, since)) >= ADVISOR_MAX_PER_HOUR) {
      throw new AppError("rate_limited", "Vous avez déjà envoyé plusieurs demandes cette heure-ci : l'équipe vous répond par email, merci de patienter.", 429);
    }
    return repos.advisorRequests.create(g, { orgId: ctx.orgId, userId: ctx.userId, message: parsed.data.message, page: parsed.data.page ?? null, createdAt: at });
  });
  const recipients = [...new Set((ctx.services.support?.emails ?? ctx.services.operators?.tech ?? []).map((e) => e.trim().toLowerCase()).filter(Boolean))];
  let notified = false;
  if (recipients.length && ctx.services.email && ctx.services.email.delivers !== false) {
    const who = request.userName ? `${request.userName} (${request.userEmail ?? "adresse inconnue"})` : request.userEmail ?? "un client";
    const adminUrl = ctx.services.support?.adminUrl;
    const rendered = alertEmail({
      title: `Selio : ${who} demande un conseiller`,
      body: [
        `${who}, espace « ${request.orgName ?? "?"} », demande à parler à un conseiller.`,
        `Son message :\n${request.message}`,
        request.page ? `Écran : ${request.page}` : "",
        request.userEmail ? `Répondez-lui directement à ${request.userEmail}.` : "",
      ].filter(Boolean).join("\n\n"),
      ...(adminUrl ? { link: `${adminUrl.replace(/\/+$/, "")}/admin/conseiller`, linkLabel: "Voir les demandes" } : {}),
    });
    for (const to of recipients) if ((await sendEmail(ctx.services, { to, ...rendered })).sent) notified = true;
    if (notified) await ctx.services.db.withGlobal((g) => repos.advisorRequests.markNotified(g, request.id));
  }
  return { id: request.id, createdAt: request.createdAt, notified };
}

/** Selio Admin › Conseiller : les demandes, les plus récentes d'abord (`open` : seulement celles à traiter). */
export async function adminListAdvisorRequests(ctx: OrgContext, opts: { open?: boolean } = {}): Promise<AdvisorRequest[]> {
  requireOperatorCapability(ctx, "admin.accounts.read");
  return ctx.services.db.withGlobal((g) => repos.advisorRequests.list(g, opts));
}

/** Marque une demande traitée (ou de nouveau à traiter). */
export async function adminSetAdvisorHandled(ctx: OrgContext, id: string, handled: boolean): Promise<AdvisorRequest> {
  requireOperatorCapability(ctx, "admin.accounts.read");
  const r = await ctx.services.db.withGlobal((g) => repos.advisorRequests.setHandled(g, id, handled, ctx.userId, nowIso(ctx)));
  if (!r) throw new AppError("not_found", "Demande introuvable.", 404);
  return r;
}
