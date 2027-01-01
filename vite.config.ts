import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  root: resolve(import.meta.dirname, "frontend"),
  plugins: [react()],
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    minify: true,
    lib: {
      entry: "src/main.ts",
      formats: ["es"],
      fileName: "admin",
      cssFileName: "admin",
    },
    outDir: "dist/assets",
    emptyOutDir: true,
  },
});
