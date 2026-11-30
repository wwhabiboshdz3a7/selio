-- 0033 : Revolut retiré, Stripe seul prestataire de paiement. Additive et idempotente, aucune colonne supprimée.
--
-- Les abonnements enregistrés chez Revolut (aucun client réel à cette date : Revolut n'a jamais été mis en
-- production) repassent au fournisseur « none » : la carte Revolut est oubliée (elle n'est pas utilisable chez
-- Stripe), le client en saisira une nouvelle sur la page de paiement Stripe. La colonne revolut_customer_id (0009)
-- reste en place, vide d'usage (suppression = migration dédiée avec sauvegarde, à décider).

update subscriptions
   set provider = 'none', card_on_file = false, payment_method_id = null, updated_at = now()
 where provider = 'revolut';
