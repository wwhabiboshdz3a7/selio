import { expect, test } from "@playwright/test";
import { gotoApp, openDemo } from "./helpers";

test("vidéos en motion design : vignettes de l'aide, fenêtre de lecture, fichiers servis, accueil du site", async ({ page, request }) => {
  for (const id of ["selio-en-30-secondes", "negociation-ia", "comptabilite", "studio", "gestion-stock", "selio-bot"]) {
    const mp4 = await request.get(`/motion/${id}.mp4`);
    expect(mp4.status(), id).toBe(200);
    expect(mp4.headers()["content-type"], id).toMatch(/video\/mp4/);
  }
  await openDemo(page);
  await gotoApp(page, "/app/help");
  const gallery = page.getByTestId("motion-gallery");
  await expect(gallery.getByRole("button")).toHaveCount(6);
  await gallery.getByTestId("motion-thumb-negociation-ia").click();
  const dialog = page.getByRole("dialog", { name: "La négociation par l'IA" });
  await expect(dialog.locator("video source")).toHaveAttribute("src", "/motion/negociation-ia.mp4");
  await expect(dialog.getByText(/animation de 20 s, données fictives/)).toBeVisible();
  await page.keyboard.press("Escape");
  // Page Négociation : « Comprendre en 20 secondes ».
  await gotoApp(page, "/app/automatisation/negociation");
  await page.getByTestId("motion-button-negociation-ia").click();
  await expect(page.getByRole("dialog", { name: "La négociation par l'IA" }).locator("video")).toBeVisible();
  // Studio, Gestion de stock, Selio Bot : chaque page a sa vidéo.
  for (const [path, id, title] of [["/studio", "studio", "Selio Studio : des photos à l'annonce"], ["/app/gestion-stock", "gestion-stock", "La gestion de stock intelligente"], ["/bot", "selio-bot", "Selio Bot : les bonnes affaires"]] as const) {
    await gotoApp(page, path);
    await page.getByTestId(`motion-button-${id}`).click();
    const d = page.getByRole("dialog", { name: title });
    await expect(d.locator("video source")).toHaveAttribute("src", `/motion/${id}.mp4`);
    await page.keyboard.press("Escape");
    await expect(d).toBeHidden();
  }
  // Accueil du site : « Selio en 30 secondes ».
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Selio en 30 secondes" })).toBeVisible();
  await expect(page.getByTestId("motion-selio-en-30-secondes").locator("video")).toBeVisible();
});
