import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import type { BrowserCommand } from "vitest/node";

type ReducedMotionMode = "reduce" | "no-preference" | null;

const VISUAL_REGRESSION_TEST = "frontend/tests/browser/visual_regression.browser.test.ts";
const updatingSnapshots = process.argv.includes("--update") || process.argv.includes("-u");

function isReducedMotionMode(value: unknown): value is ReducedMotionMode {
  return value === "reduce" || value === "no-preference" || value === null;
}

const setReducedMotion: BrowserCommand<[mode: ReducedMotionMode], void> = async (ctx, mode) => {
  // Validate across the browser->Node RPC boundary so Playwright cannot silently ignore `undefined`.
  const rawMode: unknown = mode;
  if (!isReducedMotionMode(rawMode)) {
    const received = typeof rawMode === "string" ? JSON.stringify(rawMode) : String(rawMode);
    throw new TypeError(
      `setReducedMotion expected "reduce", "no-preference", or null; got ${received}`,
    );
  }
  await ctx.page.emulateMedia({ reducedMotion: rawMode });
};

export default defineConfig({
  // Pre-bundle every Lit entrypoint (including dynamically imported Field Guide tab directives)
  // so Vite does not discover deps mid-run and reload active Chromium test frames.
  optimizeDeps: {
    include: [
      "lit",
      "lit/directives/live.js",
      "lit/directives/ref.js",
      "lit/directives/repeat.js",
      "lit/directives/unsafe-html.js",
      "lit/directives/unsafe-svg.js",
    ],
  },
  test: {
    testTimeout: 15000,
    include: ["frontend/tests/browser/**/*.browser.test.ts"],
    // Canonical baselines are Linux-only; fail closed on Linux and skip elsewhere unless updating.
    exclude: process.platform === "linux" || updatingSnapshots ? [] : [VISUAL_REGRESSION_TEST],
    browser: {
      enabled: true,
      headless: true,
      // Disable generic failure screenshots on DOM assertion failures; `toMatchScreenshot()`
      // still writes actual/diff PNG artifacts under `.vitest/attachments/` on mismatch.
      screenshotFailures: false,
      provider: playwright({
        contextOptions: {
          timezoneId: "UTC",
        },
      }),
      commands: {
        setReducedMotion,
      },
      instances: [{ browser: "chromium" }],
    },
  },
});
