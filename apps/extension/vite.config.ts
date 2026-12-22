import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";

/** Identifiant de ce build : intégré au service worker et écrit dans dist/build-id.json (rechargement automatique). */
const BUILD_ID = process.env.SELIO_BUILD_ID?.trim() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const buildIdFile = (): Plugin => ({
  name: "selio-build-id",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "build-id.json", source: JSON.stringify({ id: BUILD_ID }) });
  },
});

/** Popup, options et service worker (modules ES). Le content script est construit séparément (IIFE). */
export default defineConfig({
  plugins: [react(), tailwindcss(), buildIdFile()],
  define: { __SELIO_BUILD_ID__: JSON.stringify(BUILD_ID) },
  root: "src",
  base: "./",
  build: {
    outDir: "../dist",
    emptyOutDir: false,
    sourcemap: false,
    rollupOptions: {
      input: {
        popup: fileURLToPath(new URL("./src/popup.html", import.meta.url)),
        options: fileURLToPath(new URL("./src/options.html", import.meta.url)),
        window: fileURLToPath(new URL("./src/window.html", import.meta.url)),
        labels: fileURLToPath(new URL("./src/labels.html", import.meta.url)),
        background: fileURLToPath(new URL("./src/background/service-worker.ts", import.meta.url)),
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === "background" ? "background.js" : "assets/[name]-[hash].js"),
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});
