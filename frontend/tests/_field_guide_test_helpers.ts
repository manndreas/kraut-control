/**
 * Shared setup, element assertion, and deterministic tab-settle helpers
 * for the KrautControl Field Guide card Vitest suites.
 */

import assert from "node:assert/strict";

import { settle, setupDom, waitFor } from "./dom_helper.ts";

setupDom();

export const { KrautControlFieldGuideCard } = await import(
  "../src/cards/field_guide/field-guide-card.ts"
);

// Pre-warm Vite's ESM module graph for lazy tab chunks without populating the card's
// own `_TAB_MODULE_CACHE`, so dynamic `import("./tabs/*")` resolves deterministically
// in microtasks while keeping lazy-load / skeleton / retry behavior intact.
await Promise.all([
  import("../src/cards/field_guide/tabs/diagnostics.ts"),
  import("../src/cards/field_guide/tabs/ai_check.ts"),
  import("../src/cards/field_guide/tabs/calculators.ts"),
  import("../src/cards/field_guide/tabs/targets.ts"),
  import("../src/cards/field_guide/tabs/setup.ts"),
  import("../src/cards/field_guide/tabs/chapters.ts"),
]);

export type FieldGuideCardInstance = InstanceType<typeof KrautControlFieldGuideCard>;

export function mustEl<T extends Node>(el: Node | null | undefined, desc: string): T {
  assert.ok(el, `Expected node: ${desc}`);
  return el as T;
}

/** Wait deterministically for the active lazy-loaded Field Guide tab chunk and locale to settle. */
export async function waitForTabReady(card: FieldGuideCardInstance): Promise<void> {
  await waitFor(
    () => {
      const root = card.shadowRoot;
      return Boolean(
        root && !root.querySelector(".fg-skeleton") && !root.querySelector(".fg-tab-skeleton"),
      );
    },
    card,
    5000,
  );
  await settle(card);
}
