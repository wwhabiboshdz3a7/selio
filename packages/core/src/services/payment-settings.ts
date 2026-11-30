import { PAYMENT_METHOD_KEYS, paymentMethodSettingsInput, type PaymentMethodKey, type PaymentMethodSettings } from "@selio/contracts";
import { repos } from "@selio/db";
import { AppError, requireOperatorCapability, withOrg, type OrgContext } from "../context";

/**
 * Moyens de paiement proposés sur la page de paiement Stripe (Selio Admin › Moyens de paiement) : l'équipe Selio
 * ajoute ou retire la carte, Link, PayPal ou le prélèvement SEPA. Au moins un moyen reste actif. Mêmes droits que
 * les offres commerciales (opérateurs « tech » et « business », droit « admin.offers »). Audit
 * `admin.payment_methods_updated`. Revolut (formulaire fixe) n'utilise pas ce réglage.
 */

const known = (list: string[]): PaymentMethodKey[] => PAYMENT_METHOD_KEYS.filter((k) => list.includes(k));

export async function adminGetPaymentMethods(ctx: OrgContext): Promise<PaymentMethodSettings> {
  requireOperatorCapability(ctx, "admin.offers");
  const row = await ctx.services.db.withGlobal((tx) => repos.paymentSettings.get(tx));
  return { enabled: known(row.enabledMethods), provider: ctx.services.billing?.paymentMode ?? (ctx.services.payments?.name ?? "simulated"), updatedAt: row.updatedAt, updatedBy: row.updatedBy };
}

export async function adminUpdatePaymentMethods(ctx: OrgContext, raw: unknown): Promise<PaymentMethodSettings> {
  requireOperatorCapability(ctx, "admin.offers");
  const parsed = paymentMethodSettingsInput.safeParse(raw ?? {});
  if (!parsed.success) throw new AppError("validation", parsed.error.issues[0]?.message ?? "Réglage invalide.", 400);
  const enabled = known(parsed.data.enabled);
  const now = ctx.services.now().toISOString();
  const before = await ctx.services.db.withGlobal(async (tx) => {
    const previous = await repos.paymentSettings.get(tx);
    await repos.paymentSettings.set(tx, enabled, ctx.userId, now);
    return previous;
  });
  await withOrg(ctx, (tx) => repos.audit.add(tx, { actorUserId: ctx.userId, action: "admin.payment_methods_updated", targetType: "payment_settings", meta: { before: before.enabledMethods, after: enabled }, ip: ctx.ip }));
  return adminGetPaymentMethods(ctx);
}
