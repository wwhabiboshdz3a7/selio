import { accountingQuery, type AccountingBook } from "@selio/contracts";
import { buildAccountingBook, purchasesCsv, receiptsCsv } from "@selio/domain";
import { repos } from "@selio/db";
import { AppError, requireAction, withOrg, type OrgContext } from "../context";

/**
 * Comptabilité du revendeur : livre des recettes et registre des achats de l'année (voir @selio/contracts ›
 * accounting). Montants : réservé à qui voit les finances (`finances.read`) ; l'export CSV demande en plus
 * `analytics.export`. Rien n'est gardé : tout est relu dans les commandes, les articles et les comptes.
 */
export function accountingBook(ctx: OrgContext, raw: unknown): Promise<AccountingBook> {
  requireAction(ctx, "finances.read");
  const q = accountingQuery.safeParse(raw ?? {});
  if (!q.success) throw new AppError("validation", "Année invalide", 400, q.error.flatten());
  return withOrg(ctx, async (tx) => {
    const org = await repos.orgs.byId(tx, ctx.orgId);
    const orders = await repos.orders.all(tx);
    const customers = await repos.customers.byIds(tx, [...new Set(orders.map((o) => o.customerId))]);
    return buildAccountingBook({
      year: q.data.year,
      timeZone: org.settings.timezone,
      orders,
      items: await repos.items.all(tx),
      customers: [...customers.values()],
      connections: await repos.connections.list(tx),
    });
  });
}

export async function exportAccountingCsv(ctx: OrgContext, raw: unknown, kind: "recettes" | "achats"): Promise<string> {
  requireAction(ctx, "analytics.export");
  const book = await accountingBook(ctx, raw);
  await withOrg(ctx, (tx) => repos.usage.record(tx, "export.csv", { kind: `accounting.${kind}` }));
  return kind === "recettes" ? receiptsCsv(book) : purchasesCsv(book);
}
