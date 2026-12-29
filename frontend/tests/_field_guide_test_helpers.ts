/**
 * Shared setup, element assertion, and deterministic tab-settle helpers
 * for the KrautControl Field Guide card Vitest suites.
 */

import assert from "node:assert/strict";

import { KrautControlFieldGuideCard } from "../src/cards/field_guide/field-guide-card.ts";
import type { FieldGuideTabKey } from "../src/types.ts";
import { settle, waitFor } from "./dom_helper.ts";

export { KrautControlFieldGuideCard };

const DEFAULT_TAB_READY_TIMEOUT_MS = 5000;
const TEXT_PREVIEW_LIMIT = 120;

// Pre-warm Vite's ESM module graph for lazy tab chunks without populating the card's
// own `_TAB_MODULE_LOADER` cache, so dynamic `import("./tabs/*")` resolves deterministically
// in microtasks while keeping lazy-load / skeleton / retry behavior intact.
await Promise.all([
  import("../src/cards/field_guide/tabs/diagnostics.ts"),
  import("../src/cards/field_guide/tabs/ai_check.ts"),
  import("../src/cards/field_guide/tabs/calculators.ts"),
  import("../src/cards/field_guide/tabs/targets.ts"),
  import("../src/cards/field_guide/tabs/setup.ts"),
  import("../src/cards/field_guide/tabs/chapters.ts"),
]);

export interface WaitForTabReadyOptions {
  /** Maximum wait duration in milliseconds (default: 5000). */
  timeoutMs?: number;
  /** Optional tab key expected to be active and rendered (e.g. `"calculators"`). */
  tab?: FieldGuideTabKey;
}

class TabReadyLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TabReadyLoadError";
  }
}

function normalizeText(raw: string | null | undefined, maxLen = TEXT_PREVIEW_LIMIT): string {
  const collapsed = (raw ?? "").replace(/\s+/g, " ").trim();
  if (collapsed.length <= maxLen) return collapsed;
  return `${collapsed.slice(0, maxLen - 1)}…`;
}

function describeCardState(card: KrautControlFieldGuideCard): string {
  const root = card.shadowRoot;
  if (!root) {
    return `connected=${card.isConnected}, shadowRoot=missing`;
  }
  const activeTabEl = root.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
  const activeTab = activeTabEl?.getAttribute("data-tab") || activeTabEl?.id || "none";
  const panelEl = root.querySelector<HTMLElement>('[role="tabpanel"]');
  const hasLocaleSkeleton = Boolean(root.querySelector(".fg-skeleton"));
  const hasTabSkeleton = Boolean(root.querySelector(".fg-tab-skeleton"));
  const tabErrorEl = root.querySelector<HTMLElement>(".fg-tab-error");
  // Only treat `.kc-error-box[role="alert"]` as a pre-locale error when no tabpanel is mounted;
  // loaded tabs (e.g. AI Check) may legitimately render in-tab alert boxes.
  const preLocaleErrorEl = panelEl
    ? null
    : root.querySelector<HTMLElement>('.kc-error-box[role="alert"]');

  const parts = [
    `connected=${card.isConnected}`,
    `activeTab=${activeTab}`,
    `panel=${panelEl?.id || "none"}`,
    `localeSkeleton=${hasLocaleSkeleton}`,
    `tabSkeleton=${hasTabSkeleton}`,
  ];
  if (preLocaleErrorEl) {
    parts.push(`preLocaleError="${normalizeText(preLocaleErrorEl.textContent) || "<empty>"}"`);
  } else if (tabErrorEl) {
    parts.push(`tabError="${normalizeText(tabErrorEl.textContent) || "<empty>"}"`);
  } else {
    // Prefer `<ha-card>` text so fallback `<style>` elements adopted onto shadowRoot do not pollute previews.
    const textPreview = normalizeText(
      root.querySelector("ha-card")?.textContent ?? root.textContent,
    );
    parts.push(`text="${textPreview || "<empty>"}"`);
  }
  return parts.join(", ");
}

export function mustEl<T extends Node>(el: Node | null | undefined, desc: string): T {
  assert.ok(el, `Expected node: ${desc}`);
  return el as T;
}

/**
 * Wait deterministically for the Field Guide locale, active `[role="tabpanel"]`, and
 * lazy-loaded tab chunk to settle. Fails fast on pre-locale or tab-chunk load errors
 * and includes tab/DOM diagnostics on timeout.
 */
export async function waitForTabReady(
  card: KrautControlFieldGuideCard,
  options?: WaitForTabReadyOptions,
): Promise<void> {
  const expectedTab = options?.tab;
  const rawTimeout = options?.timeoutMs ?? DEFAULT_TAB_READY_TIMEOUT_MS;
  const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0 ? rawTimeout : 0;

  try {
    await waitFor(
      () => {
        const root = card.shadowRoot;
        if (!root) return false;
        const panel = root.querySelector<HTMLElement>('[role="tabpanel"]');
        if (!panel) {
          if (root.querySelector('.kc-error-box[role="alert"]')) {
            throw new TabReadyLoadError(
              `waitForTabReady failed: locale load error (${describeCardState(card)})`,
            );
          }
          return false;
        }
        if (expectedTab !== undefined && panel.id !== `panel-${expectedTab}`) {
          return false;
        }
        if (root.querySelector(".fg-tab-error")) {
          throw new TabReadyLoadError(
            `waitForTabReady failed: tab chunk load error (${describeCardState(card)})`,
          );
        }
        return !root.querySelector(".fg-skeleton") && !root.querySelector(".fg-tab-skeleton");
      },
      card,
      timeoutMs,
    );
  } catch (err) {
    if (err instanceof TabReadyLoadError) {
      throw err;
    }
    const tabHint = expectedTab ? ` waiting for tab "${expectedTab}"` : "";
    throw new Error(
      `waitForTabReady timed out after ${timeoutMs}ms${tabHint} (${describeCardState(card)})`,
      { cause: err },
    );
  }
  await settle(card);
}
