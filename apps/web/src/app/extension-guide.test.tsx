import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@selio/ui";
import { DataProvider, getDemoClient, queryClient } from "../lib/data/provider";
import { resetExtensionBridge } from "../lib/extension-bridge";
import { AppLayout, RequireSession } from "./layout";
import Onboarding from "./pages/Onboarding";

/**
 * Démarrage › « Extension et comptes Vinted » (extension 0.3.0) : plus d'étape « jeton » ; on passe directement
 * d'« Installer » à « Ajouter vos comptes Vinted » ; le guide dit de choisir le dossier qui contient manifest.json
 * (Windows « Extraire tout », Mac) ; l'état de l'extension est affiché (démonstration : jamais de jeton).
 */
function renderOnboarding() {
  const router = createMemoryRouter([{ path: "/", element: <RequireSession><AppLayout /></RequireSession>, children: [{ path: "app/onboarding", element: <Onboarding /> }] }], { initialEntries: ["/app/onboarding"] });
  render(
    <DataProvider forceMode="demo">
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </DataProvider>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  resetExtensionBridge();
  const client = getDemoClient();
  await client.resetDemo();
  await client.login({ email: "marie@demo.selio.local", password: "demo" });
  queryClient.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetExtensionBridge();
  document.documentElement.removeAttribute("data-selio-extension");
});

describe("Démarrage : installer l'extension puis ajouter ses comptes Vinted, sans jeton", () => {
  it("étapes : Télécharger, Installer, Ajouter vos comptes Vinted ; aucun « Créer un jeton » ; dossier qui contient manifest.json", async () => {
    renderOnboarding();
    fireEvent.click(await screen.findByRole("button", { name: /Extension et comptes Vinted/ }));
    const guide = await screen.findByTestId("extension-guide");
    const steps = within(guide).getAllByRole("listitem", { name: /^Étape \d/ }).map((li) => li.getAttribute("aria-label"));
    expect(steps).toEqual(["Étape 1 : Télécharger l'extension", "Étape 2 : L'installer dans le navigateur", "Étape 3 : Ajouter vos comptes Vinted"]);
    expect(within(guide).queryByRole("button", { name: "Créer un jeton" })).toBeNull();
    expect(within(guide).queryByText(/Jeton d'extension/)).toBeNull();
    expect(guide.textContent).toContain("choisissez le dossier qui contient manifest.json");
    expect(guide.textContent).toContain("« Extraire tout… »");
    expect(guide.textContent).toMatch(/Mac : double-cliquez/);
    expect(guide.textContent).toContain("LISEZ-MOI.txt");
    expect(within(guide).getByTestId("schema-dossier").textContent).toContain("manifest.json");
    expect(guide.textContent).toContain("« Oui, me connecter »");
    expect(within(guide).getByTestId("extension-status")).toBeTruthy();
  });

  it("démonstration : l'extension détectée n'est jamais reliée (aucun jeton demandé ni posté)", async () => {
    const posted: unknown[] = [];
    vi.spyOn(window, "postMessage").mockImplementation(((data: Record<string, unknown>) => {
      posted.push(data);
      if (data.source === "selio-app" && data.type === "ping") setTimeout(() => window.dispatchEvent(new MessageEvent("message", { data: { source: "selio-extension", type: "hello", version: "0.3.0", paired: false, orgId: null, rejected: false, needsPermission: false }, origin: window.location.origin, source: window })), 1);
    }) as typeof window.postMessage);
    const issue = vi.spyOn(getDemoClient(), "issueExtensionPairingToken");
    renderOnboarding();
    fireEvent.click(await screen.findByRole("button", { name: /Extension et comptes Vinted/ }));
    const status = await screen.findByTestId("extension-status");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(status.getAttribute("data-status")).toBe("demo");
    expect(issue).not.toHaveBeenCalled();
    expect(posted.some((p) => (p as { type?: string }).type === "pair")).toBe(false);
  });
});
