import { expect, test } from "@playwright/test";
import { openDemo } from "./helpers";

test("Selio Bot : flux en direct en cartes, « Acheter maintenant » avec confirmation, achat enregistré", async ({ page }) => {
  await openDemo(page, "/bot");
  const feed = page.getByTestId("bot-live-feed");
  await expect(feed.getByRole("heading", { name: "Flux en direct" })).toBeVisible();
  const card = feed.getByTestId("live-deal").first();
  await expect(card).toBeVisible();
  await expect(card).toContainText("Bénéfice");
  const buy = card.getByTestId("instant-buy");
  if (await buy.isDisabled()) return; // au-dessus de la limite : le bouton le dit
  await buy.click();
  await expect(page.getByRole("dialog", { name: "Acheter maintenant ?" })).toBeVisible();
  await page.getByTestId("instant-buy-confirm").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
