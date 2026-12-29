import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";
import type { BrowserCommand } from "vitest/node";

type ReducedMotionMode = "reduce" | "no-preference" | null;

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
      "lit/directives/unsafe-html.js",
      "lit/directives/unsafe-svg.js",
    ],
  },
  test: {
    testTimeout: 15000,
    include: ["frontend/tests/browser/**/*.browser.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      // CI does not upload failure screenshots and local `__screenshots__/` is untracked.
      screenshotFailures: false,
      provider: playwright(),
      commands: {
        setReducedMotion,
      },
      instances: [{ browser: "chromium" }],
    },
  },
});
