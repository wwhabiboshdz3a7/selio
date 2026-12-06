import { describe, expect, it } from "vitest";
import { buildAccountingBook, purchasesCsv, receiptsCsv, type AccountingOrder } from "./accounting";

const order = (o: Partial<AccountingOrder> & { id: string; status: string; history: [string, string][] }): AccountingOrder => ({
  itemId: "i1", customerId: "c1", connectionId: null, provider: "vinted", externalRef: null, salePriceCents: 2000, platformFeeCents: 0, simulated: false,
  createdAt: o.history[0]![1], updatedAt: o.history[o.history.length - 1]![1], ...o,
  statusHistory: o.history.map(([status, at]) => ({ status, at })),
});

const base = {
  year: 2026,
  timeZone: "Europe/Paris",
  items: [
    { id: "i1", title: "Veste en jean", connectionId: "pro", purchasePriceCents: 800, purchaseFeesCents: 100, purchasedAt: "2026-02-10T10:00:00Z", createdAt: "2026-02-11T10:00:00Z", tags: [] },
    { id: "i2", title: "Pull perso", connectionId: "perso", purchasePriceCents: 500, purchaseFeesCents: 0, purchasedAt: null, createdAt: "2026-03-01T10:00:00Z", tags: [] },
    { id: "i3", title: "Jupe chinée", connectionId: "pro", purchasePriceCents: 300, purchaseFeesCents: 0, purchasedAt: null, createdAt: "2026-04-02T10:00:00Z", tags: ["radar"] },
  ],
  customers: [{ id: "c1", displayName: "Léa M.", handle: "lea" }],
  connections: [{ id: "pro", label: "Boutique principale", usage: "sale", provider: "vinted" }, { id: "perso", label: "Mon compte perso", usage: "personal", provider: "vinted" }],
};

describe("livre des recettes et registre des achats", () => {
  it("une vente est encaissée quand la commande est terminée ; remboursement négatif ; Perso et simulé exclus ; fuseau du vendeur", () => {
    const book = buildAccountingBook({
      ...base,
      orders: [
        order({ id: "o-terminee", externalRef: "V123", status: "completed", history: [["paid", "2026-03-30T20:00:00Z"], ["completed", "2026-03-31T22:30:00Z"]] }),
        order({ id: "o-attente", status: "shipped", salePriceCents: 1500, history: [["paid", "2026-05-02T10:00:00Z"], ["shipped", "2026-05-03T10:00:00Z"]] }),
        order({ id: "o-rembourse", status: "refunded", salePriceCents: 1200, history: [["paid", "2026-06-01T10:00:00Z"], ["completed", "2026-06-05T10:00:00Z"], ["refunded", "2026-07-02T10:00:00Z"]] }),
        order({ id: "o-perso", itemId: "i2", status: "completed", history: [["completed", "2026-03-05T10:00:00Z"]] }),
        order({ id: "o-simule", status: "completed", simulated: true, history: [["completed", "2026-03-06T10:00:00Z"]] }),
        order({ id: "o-annulee", status: "cancelled", history: [["cancelled", "2026-03-07T10:00:00Z"]] }),
        order({ id: "o-2025", status: "completed", history: [["completed", "2025-12-31T10:00:00Z"]] }),
      ],
    });
    // 31 mars 22 h 30 UTC = 1er avril à Paris : la recette tombe au 2e trimestre.
    expect(book.receipts.map((r) => [r.date, r.reference, r.amountCents])).toEqual([
      ["2026-04-01", "V123", 2000],
      ["2026-06-05", "o-rembou", 1200],
      ["2026-07-02", "o-rembou", -1200],
    ]);
    expect(book.receipts[0]).toMatchObject({ client: "Léa M. (@lea)", nature: "Vente : Veste en jean", payment: "Porte-monnaie Vinted", account: "Boutique principale" });
    expect(book.receipts[2]!.nature).toBe("Remboursement : Veste en jean");
    expect(book.pending).toEqual({ count: 1, amountCents: 1500 });
    expect(book.excluded).toEqual({ personal: 1, simulated: 1 });
    expect(book.totalReceiptsCents).toBe(2000);
    expect(book.quarters.map((q) => q.receiptsCents)).toEqual([0, 3200, -1200, 0]);
    expect(book.months[3]!.receiptsCents).toBe(2000);
    // Achats : pas le compte Perso ; date d'ajout au stock quand la date d'achat manque (à vérifier) ; origine Selio Bot.
    expect(book.purchases.map((p) => [p.date, p.article, p.amountCents, p.dateEstimated, p.origin])).toEqual([
      ["2026-02-10", "Veste en jean", 900, false, "Non renseignée"],
      ["2026-04-02", "Jupe chinée", 300, true, "Vinted (Selio Bot)"],
    ]);
    expect(book.purchasesWithoutDate).toBe(1);
    expect(book.totalPurchasesCents).toBe(1200);
  });

  it("démonstration : les ventes simulées sont gardées", () => {
    const book = buildAccountingBook({ ...base, includeSimulated: true, orders: [order({ id: "o-simule", status: "completed", simulated: true, history: [["completed", "2026-03-06T10:00:00Z"]] })] });
    expect(book.receipts).toHaveLength(1);
    expect(book.excluded.simulated).toBe(0);
  });

  it("CSV : dates à la française, montants avec virgule, remboursement négatif resté nombre, formules neutralisées", () => {
    const book = buildAccountingBook({
      ...base,
      customers: [{ id: "c1", displayName: "=HYPERLINK(\"x\")", handle: null }],
      orders: [
        order({ id: "o1", externalRef: "V1", status: "refunded", salePriceCents: 1250, history: [["completed", "2026-03-06T10:00:00Z"], ["refunded", "2026-03-20T10:00:00Z"]] }),
      ],
    });
    const csv = receiptsCsv(book);
    expect(csv).toContain("06/03/2026;V1;");
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain('"12,50"');
    expect(csv).toContain('"-12,50"');
    expect(csv).toContain("Total encaissé;;;;\"0,00\"");
    expect(purchasesCsv(book)).toContain("02/04/2026;Jupe chinée;Vinted (Selio Bot);\"3,00\";oui");
  });
});
