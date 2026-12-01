import { describe, expect, it, vi } from "vitest";
import { reloadIfRebuilt, type SelfUpdateDeps } from "../src/background/self-update";

const deps = (over: Partial<SelfUpdateDeps> = {}): SelfUpdateDeps & { reload: ReturnType<typeof vi.fn> } => ({ runningId: "b1", isUnpacked: true, readDiskId: async () => "b1", reload: vi.fn(), ...over }) as never;

describe("rechargement automatique de l'extension (build reconstruit sur le disque)", () => {
  it("même build : rien ; build différent : rechargement", async () => {
    const same = deps();
    expect(await reloadIfRebuilt(same)).toBe(false);
    expect(same.reload).not.toHaveBeenCalled();
    const changed = deps({ readDiskId: async () => "b2" });
    expect(await reloadIfRebuilt(changed)).toBe(true);
    expect(changed.reload).toHaveBeenCalledOnce();
  });

  it("jamais pour une extension du Store, sans identifiant, ou si le fichier est illisible", async () => {
    for (const d of [deps({ isUnpacked: false, readDiskId: async () => "b2" }), deps({ runningId: null, readDiskId: async () => "b2" }), deps({ readDiskId: async () => null }), deps({ readDiskId: async () => { throw new Error("404"); } })]) {
      expect(await reloadIfRebuilt(d)).toBe(false);
      expect(d.reload).not.toHaveBeenCalled();
    }
  });
});
