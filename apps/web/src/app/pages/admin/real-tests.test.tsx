import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@selio/ui";
import type { RealTestRunView, RealTestStepView, RealTestsOverview } from "@selio/contracts";
import { DataProvider, getDemoClient, queryClient } from "../../../lib/data/provider";
import { countdown, formatDuration, groupSteps, reportJson, reportText, vintedRefFrom } from "../../../lib/real-tests";
import AdminRealTests from "./RealTests";

/**
 * Selio Admin › Tests réels (page) : bilan en tête, étapes groupées par catégorie avec leurs badges, cases d'actions
 * réelles décochées par défaut, lancement refusé tant que l'accord n'est pas coché, compte à rebours du scénario,
 * export du rapport. Le serveur est simulé (méthodes du client de démonstration remplacées).
 */

const step = (key: string, category: RealTestStepView["category"], status: RealTestStepView["status"], over: Partial<RealTestStepView> = {}): RealTestStepView => ({
  id: key, position: 0, key, category, name: `Étape ${key}`, status, durationMs: 1200, metrics: {}, message: `Message ${key}`, hint: null, startedAt: null, finishedAt: null, ...over,
});

const STEPS: RealTestStepView[] = [
  step("infra.api", "infrastructure", "ok", { position: 0, metrics: { latencyMs: 12 } }),
  step("infra.db", "infrastructure", "ok", { position: 1 }),
  step("ia.text", "ia", "warning", { position: 2, metrics: { p50Ms: 900, model: "ministral-3:8b" } }),
  step("emails.test", "emails", "skipped", { position: 3, message: "Aucun service d'e-mail réel" }),
  step("vinted.catalog", "vinted", "fail", { position: 4, hint: "Attendez la fin de la pause" }),
];

const RUN: RealTestRunView = {
  id: "run-1", status: "done", orgId: "o1", connectionId: "c1", connectionLabel: "Compte test", requestedBy: "u1", requestedByName: "Ibrahim",
  options: { searchText: "jean", sendMessage: false, republish: false }, summary: { ok: 2, warning: 1, fail: 1, skipped: 1, total: 5 }, error: null,
  createdAt: "2026-12-13T08:00:00.000Z", startedAt: "2026-12-13T08:00:01.000Z", finishedAt: "2026-12-13T08:05:00.000Z", resumeAt: null, steps: STEPS,
};

const OVERVIEW: RealTestsOverview = {
  accounts: [{ connectionId: "c1", label: "Compte test", orgId: "o1", orgName: "Équipe Selio", usage: "sale", ownOrg: true, cloud: { status: "active", hasSession: true }, extension: { lastSeenAt: null, fullAuto: true, deviceBound: true } }],
  config: { heavyActions: true, trackLive: true, cloudEnabled: true, designatedOrgs: 0, maxMinutes: 25 },
  active: null,
  runs: [RUN],
};

function renderPage() {
  render(
    <DataProvider forceMode="demo">
      <ToastProvider>
        <MemoryRouter><AdminRealTests /></MemoryRouter>
      </ToastProvider>
    </DataProvider>,
  );
}

beforeEach(() => {
  queryClient.clear();
  const client = getDemoClient();
  vi.spyOn(client, "adminRealTestsOverview").mockResolvedValue(OVERVIEW);
  vi.spyOn(client, "adminRealTestRun").mockImplementation((async (id: string): Promise<RealTestRunView> => (id === RUN.id ? RUN : { ...RUN, id, status: "running", resumeAt: new Date(Date.now() + 59 * 60_000).toISOString(), summary: null })) as never);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Selio Admin › Tests réels", () => {
  it("affiche le bilan en tête, les étapes groupées par catégorie, leurs badges et le détail replié", async () => {
    renderPage();
    expect((await screen.findByTestId("real-tests-summary")).textContent).toBe("2 OK · 1 avertissement · 1 échec · 1 ignoré");
    const infra = screen.getByRole("list", { name: "Infrastructure" });
    expect(within(infra).getAllByRole("listitem")).toHaveLength(2);
    expect(within(screen.getByTestId("step-vinted.catalog")).getByText("échec")).toBeTruthy();
    expect(within(screen.getByTestId("step-emails.test")).getByText("ignoré")).toBeTruthy();
    expect(within(screen.getByTestId("step-ia.text")).getByText("Détails")).toBeTruthy();
    expect(screen.getByText("→ Attendez la fin de la pause")).toBeTruthy();
    // Partie manuelle de Vinted et historique.
    expect(screen.getByTestId("real-tests-checklist")).toBeTruthy();
    expect(within(screen.getByTestId("real-tests-history")).getByText(/2 OK/)).toBeTruthy();
  });

  it("actions réelles décochées par défaut ; scénario complet refusé sans photos ni accord explicite", async () => {
    const launch = vi.spyOn(getDemoClient(), "adminLaunchRealTests").mockResolvedValue({ ...RUN, id: "run-2", status: "queued", steps: [] });
    renderPage();
    const card = await screen.findByTestId("real-tests-launch");
    const scenario = within(card).getByLabelText("Scénario complet") as HTMLInputElement;
    expect(scenario.checked).toBe(false);
    expect((within(card).getByLabelText("Envoyer un message de test") as HTMLInputElement).checked).toBe(false);
    const start = within(card).getByTestId("real-tests-start");
    expect((start as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(scenario);
    expect((start as HTMLButtonElement).disabled).toBe(true);
    expect(within(card).getByText(/ajoutez 3 à 8 photos/)).toBeTruthy();
    const consent = within(card).getByLabelText("J'autorise des actions réelles sur ce compte de test") as HTMLInputElement;
    expect(consent.checked).toBe(false);
    fireEvent.click(consent);
    expect((start as HTMLButtonElement).disabled).toBe(true); // toujours sans photos
    // Sans scénario : la batterie se lance (lecture seule).
    fireEvent.click(scenario);
    expect((start as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(start);
    await waitFor(() => expect(launch).toHaveBeenCalledTimes(1));
    expect(launch.mock.calls[0]![0]).toMatchObject({ connectionId: "c1", scenario: null, sendMessage: null, republish: null });
  });

  it("scénario en attente : compte à rebours affiché, pas de nouveau lancement pendant ce temps", async () => {
    vi.spyOn(getDemoClient(), "adminRealTestsOverview").mockResolvedValue({ ...OVERVIEW, active: { ...RUN, id: "run-3", status: "running", resumeAt: new Date(Date.now() + 59 * 60_000).toISOString() } });
    renderPage();
    expect((await screen.findByTestId("real-tests-countdown")).textContent).toMatch(/modification de l'annonce dans \d+ min/);
    expect(screen.queryByTestId("real-tests-launch")).toBeNull();
  });

  it("rapport : texte lisible et JSON, sans rien d'autre que ce que le serveur rend", () => {
    const text = reportText(RUN);
    expect(text).toContain("Bilan : 2 OK · 1 avertissement · 1 échec · 1 ignoré");
    expect(text).toContain("## Infrastructure");
    expect(text).toContain("[ÉCHEC] Étape vinted.catalog");
    expect(text).toContain("→ Attendez la fin de la pause");
    expect(JSON.parse(reportJson(RUN)).steps).toHaveLength(5);
    expect(groupSteps(STEPS).map((g) => g.category)).toEqual(["infrastructure", "ia", "emails", "vinted"]);
    expect(formatDuration(850)).toBe("850 ms");
    expect(formatDuration(1200)).toBe("1,2 s");
    expect(formatDuration(125_000)).toBe("2 min 05 s");
    expect(countdown(new Date(Date.now() - 1).toISOString())).toBe("maintenant");
    expect(vintedRefFrom("https://www.vinted.fr/items/123456-jean")).toBe("123456");
    expect(vintedRefFrom("https://www.vinted.fr/inbox/0f8fad5b-d9cb-469f-a165-70867728950e")).toBe("0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(vintedRefFrom("pas un lien")).toBeNull();
  });
});
