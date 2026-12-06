import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("commandes liées au compte Vinted : nom du compte sur chaque vente, filtre par compte", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/app/orders");
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toBeVisible();
  const filter = page.getByTestId("orders-account");
  await expect(filter.locator("option")).toHaveCount(3);
  await filter.selectOption({ label: "@secondemain.vintage — Boutique vintage" });
  await expect(page).toHaveURL(/compte=/);
  await expect(rows.filter({ hasText: "Boutique principale" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "Boutique vintage" }).first()).toBeVisible();
});
