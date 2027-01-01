import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  test: {
    include: ["frontend/**/*.test.ts", "frontend/**/*.test.tsx"],
    environment: "jsdom",
  },
});
