import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    pool: "forks",
    environment: "happy-dom",
    include: ["frontend/tests/**/*.test.ts"],
    exclude: ["frontend/tests/browser/**"],
    setupFiles: ["./frontend/tests/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["frontend/src/**/*.ts"],
      exclude: ["frontend/src/index.ts", "frontend/src/types.ts", "frontend/src/generated/**"],
      reporter: ["text", "text-summary"],
      thresholds: {
        statements: 82,
        branches: 68,
        functions: 80,
        lines: 85,
      },
    },
  },
});
