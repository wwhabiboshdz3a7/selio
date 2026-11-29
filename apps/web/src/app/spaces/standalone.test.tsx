import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ToastProvider } from "@selio/ui";
import { DataProvider, getDemoClient, queryClient } from "../../lib/data/provider";
import { AppLayout, RequireSession } from "../layout";
import { ManagerAlias, StandaloneEntry } from "./StandaloneEntry";
import { APP_PATH_PATTERN, HUB_PATH, documentTitleFor, readStandalone, spaceById, spaceBySlug, standaloneGroups, standaloneHref, standaloneTarget, writeStandalone } from "./spaces";

beforeEach(() => {
  sessionStorage.clear();
  document.title = "Selio";
});
afterEach(() => cleanup());

describe("filiale seule : adresses", () => {
  it("un nom public par filiale, une adresse par page, jamais en dehors de la filiale", () => {
    expect(["selio", "studio", "track", "bot", "generateur"].map((id) => standaloneHref(id as never))).toEqual(["/filiale/manager", "/filiale/studio", "/filiale/track", "/filiale/bot", "/filiale/compte"]);
    expect(spaceBySlug("compte")?.name).toBe("Selio Compte");
    expect(spaceBySlug("cloud")).toBeNull();
    expect(standaloneTarget(spaceById("track"), "filtres")).toBe("/track/filtres");
    expect(standaloneTarget(spaceById("selio"), "messages/")).toBe("/app/messages");
    expect(standaloneTarget(spaceById("bot"), undefined)).toBe("/bot");
    expect(standaloneTarget(spaceById("bot"), "../../admin")).toBe("/bot");
    expect(standaloneTarget(spaceById("bot"), "//exemple.com")).toBe("/bot");
    // Après connexion, ces adresses ramènent bien où l'on allait.
    for (const p of ["/filiale/track", "/filiale/manager/messages", "/manager"]) expect(APP_PATH_PATTERN.test(p)).toBe(true);
  });

  it("menu propre à la filiale : sans les liens vers les autres filiales ; titre d'onglet par filiale", () => {
    expect(standaloneGroups("track").map((g) => g.title)).toEqual(["Selio Track", "Agence", undefined]);
    expect(standaloneGroups("selio").some((g) => g.title === "Les autres filiales")).toBe(false);
    expect(standaloneGroups("bot").flatMap((g) => g.items.map((i) => i.to))).not.toContain("/track");
    expect(documentTitleFor("track", null)).toBe("Selio Track");
    expect(documentTitleFor("hub", null)).toBe("Selio Hub");
    expect(documentTitleFor("selio", "cloud")).toBe("Selio Cloud");
    writeStandalone("bot");
    expect(readStandalone()).toBe("bot");
    writeStandalone(null);
    expect(readStandalone()).toBeNull();
  });
});

async function mountApp(initial: string) {
  const client = getDemoClient();
  await client.resetDemo();
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
  queryClient.clear();
  const shell = (children: { path: string; element: React.ReactNode }[]) => ({ element: <RequireSession><AppLayout /></RequireSession>, children });
  const router = createMemoryRouter([
    { path: "/filiale/:slug/*", element: <StandaloneEntry /> },
    { path: "/manager/*", element: <ManagerAlias /> },
    { path: "/track", ...shell([{ path: "", element: <p>page-track</p> }, { path: "filtres", element: <p>page-filtres</p> }]) },
    { path: "/app", ...shell([{ path: "espaces", element: <p>page-hub</p> }, { path: "", element: <p>page-manager</p> }]) },
  ], { initialEntries: [initial] });
  render(
    <DataProvider forceMode="demo">
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </DataProvider>,
  );
  return router;
}

describe("filiale seule : écran", () => {
  it("/filiale/track/filtres : la page habituelle, avec l'écran de Selio Track seul ; « Retour au hub » rend l'écran complet", async () => {
    const router = await mountApp("/filiale/track/filtres?vue=liste");
    expect((await screen.findAllByText("page-filtres")).length).toBe(1);
    expect(router.state.location.pathname).toBe("/track/filtres");
    expect(router.state.location.search).toBe("?vue=liste");
    expect(document.querySelector(".app-shell")?.getAttribute("data-standalone")).toBe("track");
    expect(document.title).toBe("Selio Track");
    // Ni sélecteur d'espace, ni liens vers les autres filiales ; le nom de la filiale, le retour au hub et le compte.
    expect(screen.queryByRole("button", { name: /Changer d'espace/ })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Selio Track, accueil de la filiale" }).length).toBeGreaterThan(0);
    expect(screen.queryByText("Dans Selio Bot")).toBeNull();
    expect(screen.getAllByRole("link", { name: "Filtres suivis" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /Marie/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Retour au hub" }));
    expect(await screen.findByText("page-hub")).toBeTruthy();
    expect(readStandalone()).toBeNull();
    expect(document.querySelector(".app-shell")?.hasAttribute("data-standalone")).toBe(false);
    expect(document.title).toBe("Selio Hub");
    // Dans le même onglet, Track reprend désormais l'écran complet (sélecteur d'espace).
    await act(() => router.navigate("/track"));
    expect(await screen.findByText("page-track")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /Changer d'espace/ }).length).toBeGreaterThan(0);
  });

  it("nom inconnu : le hub ; /manager mène à Selio Manager", async () => {
    const router = await mountApp("/manager");
    expect(await screen.findByText("page-manager")).toBeTruthy();
    expect(document.title).toBe("Selio Manager");
    await act(() => router.navigate("/filiale/inconnue"));
    expect(router.state.location.pathname).toBe(HUB_PATH);
  });
});
