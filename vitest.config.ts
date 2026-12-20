import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    pool: "forks",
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
        "frontend/src/cards/field_guide/*.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/controllers/*.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/{errors,registry,report_download,strategy,toast}.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/climate_chart/series.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/actuators/helpers.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/light_cycle/geometry.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/phase_tip/helpers.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/status/helpers.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/overview/helpers.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
        "frontend/src/cards/journal/{actions,formatters,media_loader,timeline}.ts": {
          statements: 96,
          branches: 92,
          functions: 95,
          lines: 98,
        },
      },
    },
  },
});
