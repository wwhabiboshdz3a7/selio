import { z } from "zod";

/**
 * Comptabilité du revendeur (micro-entreprise, achat-revente) : le livre des recettes et le registre des achats,
 * tenus à partir de ce que Selio sait déjà (commandes, articles, comptes). Selio prépare les chiffres ; le vendeur
 * les vérifie avant de déclarer. Rien n'est envoyé à l'URSSAF ni aux impôts.
 *
 * - Recette : la vente est encaissée quand la commande est « terminée » (l'argent arrive alors dans le porte-monnaie
 *   de la plateforme). Une commande payée mais pas encore terminée est « en attente d'encaissement ».
 * - Remboursement d'une vente déjà encaissée : une ligne négative à la date du remboursement.
 * - Exclus : comptes « Perso » (ventes personnelles, hors activité) et ventes simulées.
 */
export const accountingQuery = z.object({ year: z.coerce.number().int().min(2000).max(2100) });
export type AccountingQuery = z.infer<typeof accountingQuery>;

export interface ReceiptEntry {
  /** Date d'encaissement (AAAA-MM-JJ). */
  date: string;
  /** Référence de la pièce : numéro de commande de la plateforme, sinon le début de l'identifiant Selio. */
  reference: string;
  client: string;
  /** Nature de la recette (« Vente : … » ou « Remboursement : … »). */
  nature: string;
  /** Montant encaissé (négatif pour un remboursement). */
  amountCents: number;
  /** Frais prélevés par la plateforme sur cette vente (information, non déduits du montant). */
  feesCents: number;
  /** Mode de règlement (« Porte-monnaie Vinted », « Etsy »…). */
  payment: string;
  /** Compte de vente. */
  account: string;
  orderId: string;
}

export interface PurchaseEntry {
  /** Date d'achat (AAAA-MM-JJ) ; date d'ajout au stock si la date d'achat n'est pas renseignée. */
  date: string;
  /** La date vient de l'ajout au stock (date d'achat non renseignée) : à vérifier. */
  dateEstimated: boolean;
  article: string;
  /** Origine connue de l'achat (« Vinted (Selio Bot) »…), sinon « Non renseignée ». */
  origin: string;
  /** Prix d'achat + frais d'acquisition. */
  amountCents: number;
  itemId: string;
}

export interface AccountingTotals {
  /** Mois (1 à 12) ou trimestre (1 à 4). */
  period: number;
  receiptsCents: number;
  purchasesCents: number;
}

export interface AccountingBook {
  year: number;
  receipts: ReceiptEntry[];
  purchases: PurchaseEntry[];
  months: AccountingTotals[];
  quarters: AccountingTotals[];
  totalReceiptsCents: number;
  totalPurchasesCents: number;
  /** Ventes payées mais pas encore terminées : pas encore encaissées. */
  pending: { count: number; amountCents: number };
  /** Ventes laissées de côté, avec la raison. */
  excluded: { personal: number; simulated: number };
  /** Achats dont la date d'achat n'est pas renseignée (date d'ajout au stock utilisée). */
  purchasesWithoutDate: number;
}

export const ACCOUNTING_DISCLAIMER = "Selio prépare ces chiffres à partir de vos commandes et de votre stock. Vérifiez-les avant de déclarer : Selio n'envoie rien à l'URSSAF ni aux impôts.";
