import { defineConfig } from "vitest/config";
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { resolve } from "node:path";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [
    cloudflareTest({
      wrangler: { configPath: resolve(import.meta.dirname, "wrangler.jsonc") },
    }),
  ],
  test: { include: ["backend/**/*.test.ts"], testTimeout: 30000 },
});
