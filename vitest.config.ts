import { defineConfig } from "vitest/config";

// Keep ~1.5-2% headroom below measured aggregate V8 coverage (~99.9%) so routine
// edits aren't brittle while locking in high statement, branch, function, and line coverage.
const STRICT_THRESHOLDS = {
  statements: 98,
  branches: 98,
  functions: 98,
  lines: 98,
} as const;

// Per-file floor ensures no individual or newly added module can drop sharply
// while hiding behind the codebase-wide aggregate (~24k statements).
const PER_FILE_THRESHOLDS = {
  statements: 95,
  branches: 90,
  functions: 95,
  lines: 95,
} as const;

export default defineConfig({
  test: {
    pool: "threads",
    // Multi-build esbuild tests (`build_minifier`, `build_pipeline_audit`) and full-repo
    // scans (`css_parity`) run concurrently at startup and can exceed 15s on loaded CI runners.
    testTimeout: 30000,
    environment: "happy-dom",
    include: ["frontend/tests/**/*.test.ts"],
    exclude: ["frontend/tests/browser/**"],
    setupFiles: ["./frontend/tests/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["frontend/src/**/*.ts"],
      // Exclude type-only declaration modules (0 runtime statements) and generated code;
      // keep `frontend/src/index.ts` included because it owns cache-buster validation & bootstrap.
      exclude: [
        "frontend/src/types.ts",
        "frontend/src/cards/field_guide/types.ts",
        "frontend/src/generated/**",
      ],
      reporter: ["text", "text-summary"],
      thresholds: {
        ...STRICT_THRESHOLDS,
        perFile: PER_FILE_THRESHOLDS,
        "frontend/src/*.ts": STRICT_THRESHOLDS,
        "frontend/src/shared/*.ts": STRICT_THRESHOLDS,
        "frontend/src/controllers/*.ts": STRICT_THRESHOLDS,
        "frontend/src/components/*.ts": STRICT_THRESHOLDS,
        "frontend/src/features/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/*/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/*/helpers.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/*/*_controller.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/climate_chart/{plot_model,series}.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/field_guide/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/field_guide/tabs/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/journal/*.ts": STRICT_THRESHOLDS,
        "frontend/src/cards/light_cycle/geometry.ts": STRICT_THRESHOLDS,
        "frontend/src/styles/*.ts": STRICT_THRESHOLDS,
      },
    },
  },
});
