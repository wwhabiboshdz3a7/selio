import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { PAYMENT_METHOD_KEYS, PAYMENT_METHOD_LABELS, type PaymentMethodKey, type PaymentMethodSettings } from "@selio/contracts";
import { Alert, Button, Card, PageHeader, Toggle, formatDate } from "@selio/ui";
import { useClient, useData } from "../../../lib/data/provider";
import { QueryBoundary } from "../../components/common";
import { useAppMutation } from "../../components/hooks";

/**
 * Selio Admin › Moyens de paiement : l'équipe Selio choisit les moyens proposés sur la page de paiement Stripe
 * (carte, Link, PayPal, prélèvement SEPA). Au moins un moyen reste actif. Les codes promo se gèrent dans Offres :
 * la remise est appliquée par Selio sur le montant envoyé à Stripe, quel que soit le moyen de paiement.
 */
export default function AdminPaymentMethods() {
  const client = useClient();
  const q = useQuery({ queryKey: ["admin-payment-methods"], queryFn: () => client.adminGetPaymentMethods() });
  return (
    <>
      <PageHeader
        eyebrow="Selio Admin"
        title="Moyens de paiement"
        description="Ajoutez ou retirez les moyens de paiement proposés à vos clients sur la page de paiement sécurisée de Stripe. Les codes promo se créent dans Offres."
      />
      <QueryBoundary query={q} skeleton="spinner">
        {(settings) => <PaymentMethodsEditor key={settings.updatedAt ?? "initial"} settings={settings} />}
      </QueryBoundary>
    </>
  );
}

function PaymentMethodsEditor({ settings }: { settings: PaymentMethodSettings }) {
  const client = useClient();
  const { mode } = useData();
  // Réinitialisé à chaque enregistrement : le composant est recréé (clé = date de modification).
  const [enabled, setEnabled] = useState<PaymentMethodKey[]>(settings.enabled);
  const save = useAppMutation((list: PaymentMethodKey[]) => client.adminUpdatePaymentMethods(list), { invalidate: ["admin-payment-methods"], success: "Moyens de paiement enregistrés" });
  const toggle = (k: PaymentMethodKey) => setEnabled((cur) => (cur.includes(k) ? cur.filter((x) => x !== k) : PAYMENT_METHOD_KEYS.filter((x) => x === k || cur.includes(x))));
  const dirty = enabled.length !== settings.enabled.length || enabled.some((k) => !settings.enabled.includes(k));
  const lastOne = enabled.length === 1;
  return (
    <div className="flex flex-col gap-4">
      {mode === "demo" ? <Alert tone="info">Démonstration : le réglage reste dans ce navigateur, rien n'est envoyé à Stripe.</Alert> : null}
      {settings.provider === "simulated" ? (
        <Alert tone="warning" title="Paiement pas encore activé sur ce serveur">Le réglage est enregistré et s'appliquera dès que Stripe sera branché (PAYMENT_MODE=stripe et clés dans deploy/.env).</Alert>
      ) : settings.provider === "revolut" ? (
        <Alert tone="info" title="Revolut est le prestataire actif">Le formulaire Revolut propose ses propres moyens (carte, Apple Pay, Google Pay, Revolut Pay) : ce réglage ne s'applique qu'à Stripe.</Alert>
      ) : null}
      <Card>
        <h2 className="text-md font-semibold">Moyens proposés aux clients</h2>
        <p className="mt-1 text-sm text-text-muted">Chaque moyen doit aussi être activé dans le tableau de bord Stripe (Réglages › Moyens de paiement), sinon Stripe le refuse. Tous permettent le renouvellement automatique de l'abonnement.</p>
        <div className="mt-4 flex flex-col divide-y divide-border">
          {PAYMENT_METHOD_KEYS.map((k) => {
            const on = enabled.includes(k);
            return (
              <div key={k} className="py-3" data-testid={`payment-method-${k}`}>
                <Toggle checked={on} onChange={() => toggle(k)} disabled={on && lastOne} label={PAYMENT_METHOD_LABELS[k].label} description={on && lastOne ? `${PAYMENT_METHOD_LABELS[k].hint} Dernier moyen actif : il ne peut pas être retiré.` : PAYMENT_METHOD_LABELS[k].hint} />
              </div>
            );
          })}
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <p className="text-xs text-text-muted">{settings.updatedAt ? `Dernière modification le ${formatDate(settings.updatedAt, "long")}.` : "Réglage par défaut : carte bancaire seule."}</p>
          <span className="flex gap-2">
            <Button variant="secondary" disabled={!dirty || save.isPending} onClick={() => setEnabled(settings.enabled)}>Annuler</Button>
            <Button variant="accent" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(enabled)} data-testid="payment-methods-save">Enregistrer</Button>
          </span>
        </div>
      </Card>
      <Alert tone="info" title="Codes promo">Les codes promo (remise en % ou en euros, durée, forfaits, bandeau) se créent dans <Link to="/admin/offres" className="font-medium text-accent hover:underline">Offres</Link>. Selio applique la remise avant d'envoyer le montant à Stripe ; elle figure sur la facture.</Alert>
    </div>
  );
}
