import { defineConfig } from "vitest/config";
export default defineConfig({ test: { name: "netlify-functions", include: ["*.test.ts"] } });
