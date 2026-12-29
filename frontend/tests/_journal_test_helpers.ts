/**
 * Shared setup and payload factory helpers for the KrautControl Journal card Vitest suites.
 */

import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { escapeAttrValue } from "../src/cards/shared.ts";
import { settle } from "./dom_helper.ts";

export { formatClimateContext, formatJournalTimestamp } from "../src/cards/journal/formatters.ts";
export {
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
} from "../src/controllers/media_loader.ts";
export { dismissFallbackToast } from "../src/toast.ts";
export {
  makeJournalMediaItem as makeMediaItem,
  makeJournalPayload,
  makeJournalTimelineItem as makeTimelineItem,
} from "./fixtures/payloads.ts";
export { KrautControlJournalCard };

/** Open the per-entry `⋮` overflow action menu for `entryId` and settle Lit updates. */
export async function openEntryMenu(
  card: KrautControlJournalCard,
  entryId: string,
): Promise<HTMLElement> {
  const root = card.shadowRoot;
  if (!root) {
    throw new Error(
      `Cannot open entry menu "${entryId}": card.shadowRoot is null (is the card mounted?)`,
    );
  }
  const escapedId = escapeAttrValue(entryId);
  const toggle = root.querySelector<HTMLButtonElement>(`[data-entry-menu-toggle="${escapedId}"]`);
  if (!toggle) {
    const available = Array.from(
      root.querySelectorAll<HTMLElement>("[data-entry-menu-toggle]"),
      (el) => el.getAttribute("data-entry-menu-toggle") ?? "",
    );
    const suffix =
      available.length > 0 ? ` (available: ${available.join(", ")})` : " (none rendered)";
    throw new Error(`Missing [data-entry-menu-toggle="${entryId}"]${suffix}`);
  }
  if (toggle.disabled) {
    throw new Error(`Cannot open entry menu "${entryId}": toggle button is disabled`);
  }
  const menuSelector = `[data-entry-menu="${escapedId}"]`;
  const wasAlreadyOpen = root.querySelector(menuSelector) !== null;
  toggle.click();
  await settle(card);
  const menu = root.querySelector<HTMLElement>(menuSelector);
  if (!menu) {
    const hint = wasAlreadyOpen
      ? " (menu was already open before clicking toggle, so clicking closed it)"
      : "";
    throw new Error(`Menu [data-entry-menu="${entryId}"] did not open${hint}`);
  }
  return menu;
}
