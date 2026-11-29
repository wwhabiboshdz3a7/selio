import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";

/**
 * Scripts de page : un fichier IIFE par script (pas d'import ES dans le monde isolé de la page).
 * - par défaut : `content.js`, pages Vinted ;
 * - `--mode site` : `selio-site.js`, site Selio seulement (association automatique).
 */
export default defineConfig(({ mode }) => {
  const site = mode === "site";
  return {
    build: {
      outDir: "dist",
      emptyOutDir: false,
      sourcemap: false,
      lib: {
        entry: fileURLToPath(new URL(site ? "./src/content/selio-site.ts" : "./src/content/vinted.ts", import.meta.url)),
        name: site ? "SelioSite" : "SelioContent",
        formats: ["iife"],
        fileName: () => (site ? "selio-site.js" : "content.js"),
      },
      rollupOptions: { output: { extend: true } },
    },
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
  };
});
