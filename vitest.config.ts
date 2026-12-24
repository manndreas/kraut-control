import { defineConfig } from "vitest/config";

const STRICT_THRESHOLDS = {
  statements: 96,
  branches: 92,
  functions: 95,
  lines: 98,
} as const;

export default defineConfig({
  test: {
    pool: "threads",
    testTimeout: 15000,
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
        statements: 95,
        branches: 88,
        functions: 92,
        lines: 95,
        "frontend/src/cards/field_guide/*.ts": STRICT_THRESHOLDS,
        "frontend/src/controllers/*.ts": STRICT_THRESHOLDS,
        "frontend/src/{errors,export_client,markdown,registry,strategy,toast}.ts":
          STRICT_THRESHOLDS,
        "frontend/src/shared/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/climate_chart/{plot_model,series}.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/*/helpers.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/light_cycle/geometry.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/journal/{actions,formatters,timeline}.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/journal/*_controller.ts": {
          statements: 89,
          branches: 76,
          functions: 88,
          lines: 95,
        },
      },
    },
  },
});
