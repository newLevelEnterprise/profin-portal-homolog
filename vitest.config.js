import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.js"],
    // e2e/ is Playwright's; it has its own runner and its own config.
    exclude: ["node_modules/**", "e2e/**"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["src/**/*.js"],
      reporter: ["text", "html"],
      // src/ is the half of the codebase that is supposed to be covered.
      // The legacy root files are not measured here — that would produce a
      // number that looks like progress while nothing is actually tested.
      thresholds: { lines: 80, functions: 80, branches: 75, statements: 80 },
    },
  },
});
