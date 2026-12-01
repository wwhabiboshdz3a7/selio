import { describe, expect, it } from "vitest";
import { AppError } from "@selio/core";
import { readTask, startTask, wantsBackground } from "../src/lib/background-tasks";

const me = { orgId: "org-1", userId: "u-1" };
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("tâches longues en arrière-plan (Studio derrière le relais de Netlify)", () => {
  it("en cours, puis résultat rendu une fois ; personne d'autre ne peut le lire", async () => {
    let finish!: (v: unknown) => void;
    const { taskId, status } = startTask(me, () => new Promise((r) => { finish = r; }));
    expect(status).toBe("running");
    expect(readTask(me, taskId)).toEqual({ status: "running" });
    expect(() => readTask({ orgId: "org-2", userId: "u-1" }, taskId)).toThrow(AppError);
    expect(() => readTask({ orgId: "org-1", userId: "u-2" }, taskId)).toThrow(AppError);
    finish({ title: "Veste" });
    await tick();
    expect(readTask(me, taskId)).toEqual({ status: "done", result: { title: "Veste" } });
    expect(() => readTask(me, taskId)).toThrow(expect.objectContaining({ code: "task_lost", status: 404 }));
  });

  it("erreur de l'IA rendue telle quelle (code, message, statut) ; erreur inattendue : message générique", async () => {
    const a = startTask(me, async () => { throw new AppError("quota_exceeded", "Quota atteint", 429); });
    const b = startTask(me, async () => { throw new Error("pile technique"); });
    await tick();
    expect(() => readTask(me, a.taskId)).toThrow(expect.objectContaining({ code: "quota_exceeded", status: 429, message: "Quota atteint" }));
    expect(() => readTask(me, b.taskId)).toThrow(expect.objectContaining({ code: "internal", status: 500 }));
  });

  it("arrière-plan demandé seulement avec ?background=1", () => {
    expect(wantsBackground({ background: "1" })).toBe(true);
    expect(wantsBackground({})).toBe(false);
    expect(wantsBackground(undefined)).toBe(false);
  });
});
