/**
 * Shared setup and payload factory helpers for the KrautControl Journal card Vitest suites.
 */

import { formatClimateContext, formatJournalTimestamp } from "../src/cards/journal/formatters.ts";
import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import {
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
} from "../src/controllers/media_loader.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import { settle } from "./dom_helper.ts";
import {
  makeJournalPayload,
  makeJournalMediaItem as makeMediaItem,
  makeJournalTimelineItem as makeTimelineItem,
} from "./fixtures/payloads.ts";

export {
  dismissFallbackToast,
  formatClimateContext,
  formatJournalTimestamp,
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
};

/** Open the per-entry `⋮` overflow action menu for `entryId` and settle Lit updates. */
export async function openEntryMenu(
  card: InstanceType<typeof KrautControlJournalCard>,
  entryId: string,
): Promise<HTMLElement> {
  const root = card.shadowRoot!;
  const toggle = root.querySelector<HTMLButtonElement>(`[data-entry-menu-toggle="${entryId}"]`);
  if (!toggle) {
    throw new Error(`Missing [data-entry-menu-toggle="${entryId}"]`);
  }
  toggle.click();
  await settle(card);
  const menu = root.querySelector<HTMLElement>(`[data-entry-menu="${entryId}"]`);
  if (!menu) {
    throw new Error(`Menu [data-entry-menu="${entryId}"] did not open`);
  }
  return menu;
}
