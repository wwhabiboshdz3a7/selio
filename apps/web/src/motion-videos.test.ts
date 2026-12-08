import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { helpEntries } from "@selio/domain/help";
import { MOTION_VIDEOS, motionSrc, type MotionVideoId } from "./components/motion-video";

const PUBLIC = join(__dirname, "..", "public");

describe("vidéos en motion design", () => {
  it("chaque vidéo et son affiche existent, légères (moins de 4 Mo)", () => {
    for (const id of Object.keys(MOTION_VIDEOS) as MotionVideoId[]) {
      const { src, poster } = motionSrc(id);
      for (const f of [src, poster]) expect(existsSync(join(PUBLIC, f)), f).toBe(true);
      expect(statSync(join(PUBLIC, src)).size).toBeLessThan(4 * 1024 * 1024);
    }
  });
  it("l'aide ne présente une animation que dans le champ « animation » (jamais comme une capture), fichiers présents", () => {
    for (const e of helpEntries()) {
      if (e.animation) {
        expect(e.animation.src.startsWith("/motion/"), e.id).toBe(true);
        expect(existsSync(join(PUBLIC, e.animation.src)), e.animation.src).toBe(true);
      }
      if (e.video) expect(e.video.src.startsWith("/tutos/"), e.id).toBe(true);
    }
  });
  it("une animation de l'aide reprend la durée et le titre du registre (même vidéo, même légende partout)", () => {
    const used = new Set<string>();
    for (const e of helpEntries()) {
      if (!e.animation) continue;
      const id = e.animation.src.replace(/^\/motion\//, "").replace(/\.mp4$/, "") as MotionVideoId;
      expect(MOTION_VIDEOS[id], e.id).toBeDefined();
      expect(e.animation, e.id).toEqual({ ...motionSrc(id), seconds: MOTION_VIDEOS[id].seconds, title: MOTION_VIDEOS[id].title });
      used.add(id);
    }
    // Chaque vidéo est rangée dans au moins une fiche de l'aide (la galerie seule ne suffit pas à la retrouver).
    expect([...used].sort()).toEqual(Object.keys(MOTION_VIDEOS).sort());
  });
});
