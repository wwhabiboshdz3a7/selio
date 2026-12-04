import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("Track : 3 conseils de suivi, et une question prête pour l'assistant IA", async ({ page }) => {
  await openDemo(page);
  await gotoApp(page, "/track");
  await expect(page.getByTestId("track-tips")).toContainText("3 conseils pour bien suivre");
  await page.getByTestId("track-ask-ai").getByRole("button", { name: "Quelles niches pour débuter ?" }).click();
  await expect(page.locator("input[value^='Je débute dans la revente']").first()).toBeVisible();
});
