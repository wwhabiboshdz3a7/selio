import { defineConfig } from "vitest/config";

// Projets de tests du monorepo (Vitest 4 : `test.projects` remplace l'ancien fichier vitest.workspace.ts).
export default defineConfig({
  test: {
    projects: ["packages/*/vitest.config.ts", "apps/*/vitest.config.ts", "scripts/*/vitest.config.ts", "netlify/functions/vitest.config.ts"],
  },
});
