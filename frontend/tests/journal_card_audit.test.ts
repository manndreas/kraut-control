/**
 * Comprehensive unit & audit tests for `KrautControlJournalCard` (`journal-card.ts`):
 * calendar local-noon anchoring, camera/tag normalization, ZIP URL validation,
 * trimmed entity guards, scoped lightbox media removal, push state pruning,
 * prototype safety, flowering dark-period fail-closed consistency, a11y, and teardown.
 */

import { afterEach, describe, expect, it, vi } from "vitest";

import { registerFullRunCard, requestJournalHandoff } from "../src/shared/nav_handoff.ts";
import type { HomeAssistant, JournalPayload, JournalTimelineItem } from "../src/types.ts";
import {
  dismissFallbackToast,
  KrautControlJournalCard,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
  openEntryMenu,
} from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";

/** Internal test handle for inspecting private fields/helpers without `any`. */
interface JournalCardInternals {
  _calendarYear: number;
  _calendarMonth0: number;
  _openMenuEntryId: string | null;
  _highlightedEntryKey: string | null;
  _expandedContentIds: ReadonlySet<string>;
  _filters: {
    dateKey: string | null;
    phase: string | null;
    tag: string | null;
    cameraId: string | null;
    starredOnly: boolean;
    photosOnly: boolean;
    searchQuery: string;
  };
  _feedbackText: string;
  _feedbackKind: "" | "is-ok" | "is-warn" | "is-error";
  _actionGen: number;
  _composerCtrl: {
    photoMode: "none" | "capture";
    composerOpen: boolean;
    reconcilePhotoMode: (p: JournalPayload) => void;
    toggleComposer: (r: NonNullable<JournalPayload["selected_run"]>) => void;
    setPhotoMode: (mode: "none" | "capture") => void;
    _options: {
      getPayload: () => JournalPayload | null;
      onMediaRemoved: (filePath: string) => void;
      isActiveMutationTarget: (runId: string, actionGen?: number) => boolean;
      getFallbackEntity: () => string | undefined;
    };
  };
  _lightboxCtrl: {
    media: { path: string; filePath: string | null; entryId: string | null } | null;
    confirmDelete: boolean;
    openSnapshot: (idx: number) => void;
    toggleConfirmDelete: () => void;
  };
  _exportCtrl: {
    _options: {
      getFallbackEntity: () => string | undefined;
    };
  };
  _shiftCalendarMonth: (delta: number) => void;
  _collectPayloadMediaPaths: (payload: JournalPayload) => string[];
  _observeOrHydrateMedia: () => void;
  _isActiveMutationTarget: (runId: string, actionGen?: number) => boolean;
  _onDocumentClick: (ev: MouseEvent) => void;
  _onMenuKeyDown: (ev: KeyboardEvent, entryId: string) => void;
  _detachMenuDocListener: () => void;
  _toggleEntryMenu: (entryId: string) => void;
  _editFullEntryFromLightbox: (payload: JournalPayload, entryId: string) => void;
  _reconcileLiveDarkGuard: () => void;
  _loadJournal: (runId: string | null) => Promise<void>;
  _wsParams: () => Record<string, unknown>;
}

function internals(card: KrautControlJournalCard): JournalCardInternals {
  return card as unknown as JournalCardInternals;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.sessionStorage.clear();
  dismissFallbackToast();
});

describe("JournalCard metadata, sizing, loading skeleton a11y, and inline error recovery", () => {
  it("exposes static stub config, config form, grid options, and compact/full card sizes", async () => {
    const stub = KrautControlJournalCard.getStubConfig();
    expect(stub.type).toBe("custom:kraut-control-journal-card");
    const form = KrautControlJournalCard.getConfigForm();
    expect(Array.isArray(form.schema)).toBe(true);

    const card = new KrautControlJournalCard();
    expect(card.getGridOptions()).toMatchObject({ columns: "full" });
    expect(card.getCardSize()).toBe(6);

    // Null/undefined config does not throw
    card.setConfig(undefined as unknown as Record<string, never>);

    const noRunPayload = makeJournalPayload({ selected_run: undefined });
    await mountCard(card, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: noRunPayload }).hass,
    });
    expect(card.getCardSize()).toBe(2);

    const loadedCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: makeJournalPayload() }).hass,
    });
    expect(loadedCard.getCardSize()).toBe(6);
  });

  it("renders loading skeleton with role='status', aria-busy, aria-label, and aria-hidden shimmer blocks", async () => {
    const stubHass = { language: "en", states: {} } as unknown as HomeAssistant;
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: stubHass,
    });
    const skel = card.shadowRoot!.querySelector(".kc-skeleton");
    expect(skel).not.toBeNull();
    expect(skel!.getAttribute("role")).toBe("status");
    expect(skel!.getAttribute("aria-busy")).toBe("true");
    expect(skel!.getAttribute("aria-label")).toBeTruthy();
    expect(skel!.querySelector(".jr-skel-toolbar")?.getAttribute("aria-hidden")).toBe("true");
    expect(skel!.querySelector(".jr-skel-rows")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("renders inline error banner when a refresh fails over loaded data and recovers on retry", async () => {
    let fail = false;
    const payload = makeJournalPayload();
    const buildHass = (statusState: string): HomeAssistant =>
      createMockHass({
        states: { "sensor.main_tent_controller_status": { state: statusState } },
        callWS: async (msg) => {
          if (msg.type === "kraut_control/journal") {
            if (fail) throw new Error("Refresh timeout");
            return payload;
          }
          return {};
        },
      }).hass;

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: buildHass("optimal"),
    });
    const root = card.shadowRoot!;
    expect(root.querySelector('[data-journal-inline-error="true"]')).toBeNull();

    fail = true;
    card.hass = buildHass("warming");
    await settle(card);
    const inlineErr = root.querySelector('[data-journal-inline-error="true"]');
    expect(inlineErr).not.toBeNull();
    expect(inlineErr!.textContent).toContain("Refresh timeout");

    fail = false;
    root.querySelector<HTMLButtonElement>('[data-journal-retry="true"]')!.click();
    await settle(card);
    expect(root.querySelector('[data-journal-inline-error="true"]')).toBeNull();
  });

  it("renders ok feedback tone and suppresses whitespace-only closing notes", async () => {
    const payload = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().selected_run!,
        notes: "   ",
      },
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;
    expect(root.querySelector(".jr-run-notes")).toBeNull();

    internals(card)._feedbackText = "All good";
    internals(card)._feedbackKind = "is-ok";
    await settle(card);
    const fb = root.querySelector(".jr-feedback.is-ok");
    expect(fb).not.toBeNull();
    expect(fb!.textContent).toContain("All good");
  });
});

describe("JournalCard calendar local-noon anchoring and month shifting", () => {
  it("anchors completed runs using date-only finished_at without UTC shift and skips invalid dates", async () => {
    // 1) Date-only finished_at ("2026-03-01") must anchor March 2026 in any timezone
    const p1 = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().runs[1],
        finished_at: "2026-03-01",
      },
      snapshots: [],
      timeline: [],
    });
    const c1 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: p1 }).hass,
    });
    expect(internals(c1)._calendarYear).toBe(2026);
    expect(internals(c1)._calendarMonth0).toBe(2);

    // 2) Rollover finished_at ("2026-02-31T12:00:00Z") falls back to completed run started_at
    const p2 = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().runs[1],
        status: "completed",
        finished_at: "2026-02-31T12:00:00Z",
        started_at: "2025-11-15T08:00:00+00:00",
      },
      snapshots: [],
      timeline: [],
    });
    const c2 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: p2 }).hass,
    });
    expect(internals(c2)._calendarYear).toBe(2025);
    expect(internals(c2)._calendarMonth0).toBe(10);

    // 3) Negative-year finished_at fails YYYY-MM-DD match + active run falls back to current month
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 15, 12, 0, 0));
    const p3 = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().selected_run!,
        status: "active",
        finished_at: "-000001-06-15T12:00:00Z",
        started_at: "also-bad",
      },
      snapshots: [],
      timeline: [],
    });
    const c3 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: p3 }).hass,
    });
    expect(internals(c3)._calendarYear).toBe(2026);
    expect(internals(c3)._calendarMonth0).toBe(7);

    // 4) Completed run with unparseable started_at and no days falls back to current month
    const p4 = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().runs[1],
        status: "completed",
        finished_at: null,
        started_at: "bad-start",
      },
      snapshots: [],
      timeline: [],
    });
    const c4 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: p4 }).hass,
    });
    expect(internals(c4)._calendarYear).toBe(2026);
    expect(internals(c4)._calendarMonth0).toBe(7);
  });

  it("shifts calendar months across year boundaries at local noon and ignores invalid deltas", async () => {
    const p = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().runs[1],
        finished_at: "2026-01-10",
      },
      snapshots: [],
      timeline: [],
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: p }).hass,
    });
    const ic = internals(card);
    expect(ic._calendarYear).toBe(2026);
    expect(ic._calendarMonth0).toBe(0);

    ic._shiftCalendarMonth(-1);
    expect(ic._calendarYear).toBe(2025);
    expect(ic._calendarMonth0).toBe(11);

    ic._shiftCalendarMonth(1.9);
    expect(ic._calendarYear).toBe(2026);
    expect(ic._calendarMonth0).toBe(0);

    // Non-finite and overflow deltas are ignored without corrupting state
    ic._shiftCalendarMonth(Number.NaN);
    ic._shiftCalendarMonth(Number.POSITIVE_INFINITY);
    ic._shiftCalendarMonth(1e12);
    expect(ic._calendarYear).toBe(2026);
    expect(ic._calendarMonth0).toBe(0);

    // Date-key regex miss via corrupted timeline item falls back cleanly
    const pBadKey = makeJournalPayload({
      selected_run: {
        ...makeJournalPayload().selected_run!,
        status: "active",
        finished_at: null,
      },
      snapshots: [],
      timeline: [
        makeTimelineItem({
          entry_id: "bad-dk",
          timestamp_utc: "2026-99-99T00:00:00Z",
        }),
      ],
    });
    const card2 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: pBadKey }).hass,
    });
    expect(Number.isFinite(internals(card2)._calendarYear)).toBe(true);
  });
});

describe("JournalCard camera normalization, tag NFC/trim handling, and export ZIP/entity guards", () => {
  it("normalizes camera IDs case-insensitively across handoff, push reconciliation, and active chips", async () => {
    let pushCb: ((payload: unknown) => void) | undefined;
    const basePayload = makeJournalPayload({
      entry_id: "cam_tent",
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top View",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
        },
        {
          entity_id: "camera.blank_label",
          label: "   ",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
        },
      ],
    });

    // Handoff with mixed case + whitespace matches canonical camera.top
    requestJournalHandoff({
      entryId: "cam_tent",
      tab: "photos",
      cameraId: "  CAMERA.TOP  ",
      tag: "  Training  ",
    });

    const hass: HomeAssistant = {
      language: "en",
      states: {},
      connection: {
        async subscribeMessage(cb) {
          pushCb = cb as (payload: unknown) => void;
          return () => {};
        },
      },
      callWS: async <T = unknown>() => basePayload as T,
    };
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    pushCb!(basePayload);
    await settle(card);

    expect(internals(card)._filters.cameraId).toBe("camera.top");
    expect(
      card.shadowRoot!.querySelector('[data-clear-camera-filter="true"]')?.textContent,
    ).toContain("Top View");

    // Camera with blank label falls back to entity_id in active chip
    internals(card)._filters = { ...internals(card)._filters, cameraId: "  CAMERA.BLANK_LABEL " };
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-clear-camera-filter="true"]')?.textContent,
    ).toContain("camera.blank_label");

    // Push reconciles mixed-case cameraId to canonical entity_id
    pushCb!(basePayload);
    await settle(card);
    expect(internals(card)._filters.cameraId).toBe("camera.blank_label");

    // Push removing that camera clears cameraId filter
    pushCb!({ ...basePayload, cameras: [basePayload.cameras![0]] });
    await settle(card);
    expect(internals(card)._filters.cameraId).toBeNull();

    // Whitespace-only cameraId reconciles to null
    internals(card)._filters = { ...internals(card)._filters, cameraId: "   " };
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-clear-camera-filter="true"]')).toBeNull();
    pushCb!(basePayload);
    await settle(card);
    expect(internals(card)._filters.cameraId).toBeNull();

    // Unmatched cameraId in render falls back to trimmed raw cameraId when not yet reconciled
    internals(card)._filters = { ...internals(card)._filters, cameraId: "camera.unlisted" };
    await settle(card);
    expect(
      card.shadowRoot!.querySelector('[data-clear-camera-filter="true"]')?.textContent,
    ).toContain("camera.unlisted");

    // Unknown handoff camera is ignored
    requestJournalHandoff({ entryId: "cam_tent", cameraId: "camera.does_not_exist" });
    pushCb!(basePayload);
    await settle(card);
    expect(internals(card)._filters.cameraId).toBeNull();
  });

  it("validates export ZIP URLs via normalizeExportZipUrl and trims entity IDs for export & composer", async () => {
    const unsafePayload = makeJournalPayload({
      entry_id: "   ",
      status_entity_id: "   ",
      export_zip_all_url: "https://evil.example/api/kraut_control/export_zip/e1/all",
      selected_run: {
        ...makeJournalPayload().selected_run!,
        export_zip_url: "/api/kraut_control/export_zip/e1/..%2Fsecret",
      },
    });

    // Blank entry_id must NOT show Jump to Run even if another growbox has a full Run card
    const unregOther = registerFullRunCard("other_box");
    try {
      const card = await mountCard(KrautControlJournalCard, {
        config: { growbox: "Main Tent", entity: "   " },
        hass: createMockHass({ payload: unsafePayload }).hass,
      });
      const root = card.shadowRoot!;
      expect(root.querySelector('[data-jump-to-run="true"]')).toBeNull();
      expect(internals(card)._exportCtrl._options.getFallbackEntity()).toBeUndefined();
      expect(internals(card)._composerCtrl._options.getFallbackEntity()).toBeUndefined();

      root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
      await settle(card);
      // Both Markdown/JSON disabled because trimmed entity is empty, and unsafe ZIP URL hides ZIP button
      expect(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
      ).toBe(true);
      expect(root.querySelector<HTMLButtonElement>('[data-journal-export="json"]')?.disabled).toBe(
        true,
      );
      expect(root.querySelector('[data-journal-export="zip"]')).toBeNull();

      // Switching to all-runs scope also hides ZIP button for external URL
      root.querySelector<HTMLButtonElement>('[data-export-scope="all"]')!.click();
      await settle(card);
      expect(root.querySelector('[data-journal-export="zip"]')).toBeNull();

      // Trimmed config.entity enables exports when status_entity_id is blank
      card.setConfig({ growbox: "Main Tent", entity: "  sensor.trimmed_status  " });
      await settle(card);
      expect(internals(card)._exportCtrl._options.getFallbackEntity()).toBe(
        "sensor.trimmed_status",
      );
      expect(internals(card)._composerCtrl._options.getFallbackEntity()).toBe(
        "sensor.trimmed_status",
      );
      root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
      await settle(card);
      expect(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
      ).toBe(false);
    } finally {
      unregOther();
    }
  });

  it("handles NFC + lowercase + trimmed tag filters, deduplication, and empty filtered clear CTA", async () => {
    const nfcTag = "bl\u00fcte";
    const nfdTag = "blu\u0308te";
    const payload = makeJournalPayload({
      preset_tags: [
        { id: "   ", label: "Blank", icon: "mdi:tag" },
        { id: nfcTag, label: "", icon: "mdi:flower" },
        { id: nfdTag.toUpperCase(), label: "Duplicate NFD", icon: "mdi:flower" },
      ],
      timeline: [
        makeTimelineItem({
          entry_id: "e-tag",
          tags: [nfdTag, "  CustomTag  ", "   "],
          tag_labels: ["Blüte", "CustomTag"],
          content: "Tag normalization note",
        }),
        makeTimelineItem({
          entry_id: "e-no-tags",
          tags: undefined as unknown as string[],
          content: "Untagged note",
        }),
      ],
    });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const root = card.shadowRoot!;

    // Open search drawer -> NFC/NFD duplicate collapsed into a single pill, blank preset skipped
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await settle(card);
    const pills = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-filter-tag]"));
    expect(pills.map((p) => p.getAttribute("data-filter-tag"))).toEqual([nfcTag, "CustomTag"]);
    // Blank preset label falls back to trimmed id
    expect(pills[0].textContent?.trim()).toBe(nfcTag);

    // Selecting NFD tag matches NFC preset pill, toggles off on click
    internals(card)._filters = { ...internals(card)._filters, tag: `  ${nfdTag.toUpperCase()}  ` };
    await settle(card);
    expect(pills[0].getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector('[data-clear-tag-filter="true"]')?.textContent).toContain(nfcTag);
    expect(root.querySelector("[data-filter-badge]")?.textContent?.trim()).toBe("1");

    // Clicking the NFC pill toggles off the NFD tag filter
    pills[0].click();
    await settle(card);
    expect(internals(card)._filters.tag).toBeNull();

    // Whitespace-only f.tag is NOT counted in drawerFilterCount or active chips
    internals(card)._filters = { ...internals(card)._filters, tag: "   " };
    await settle(card);
    expect(root.querySelector("[data-filter-badge]")).toBeNull();
    expect(root.querySelector('[data-clear-tag-filter="true"]')).toBeNull();

    // Unknown tag not in filterTags renders fallback chip without non-null assertion
    // and empty-state clear button clears all active filters
    internals(card)._filters = { ...internals(card)._filters, tag: "  OrphanTag  " };
    await settle(card);
    expect(root.querySelector('[data-clear-tag-filter="true"]')?.textContent).toContain(
      "OrphanTag",
    );
    const emptyClearBtn = root.querySelector<HTMLButtonElement>(
      ".jr-empty-block button.kc-btn-secondary",
    );
    expect(emptyClearBtn).not.toBeNull();
    emptyClearBtn!.click();
    await settle(card);
    expect(internals(card)._filters.tag).toBeNull();
    expect(root.querySelectorAll(".jr-item")).toHaveLength(2);
  });
});

describe("JournalCard scoped lightbox removal, push reconciliation, and media collection", () => {
  it("preserves lightbox confirm state when a different photo is removed and closes only on matching photo", async () => {
    const payload = makeJournalPayload();
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const ic = internals(card);
    ic._lightboxCtrl.openSnapshot(0);
    ic._lightboxCtrl.toggleConfirmDelete();
    await settle(card);

    expect(ic._lightboxCtrl.media?.filePath).toBe("snapshots/main_tent/run_002/day010.jpg");
    expect(ic._lightboxCtrl.confirmDelete).toBe(true);

    // Removing a DIFFERENT file leaves open lightbox AND delete confirmation intact
    ic._composerCtrl._options.onMediaRemoved("snapshots/main_tent/run_002/day014.jpg");
    await settle(card);
    expect(ic._lightboxCtrl.media?.filePath).toBe("snapshots/main_tent/run_002/day010.jpg");
    expect(ic._lightboxCtrl.confirmDelete).toBe(true);

    // Removing empty string also leaves open lightbox untouched
    ic._composerCtrl._options.onMediaRemoved("   ");
    expect(ic._lightboxCtrl.confirmDelete).toBe(true);

    // Removing the matching file (even with leading slash) cancels confirm and closes lightbox
    ic._composerCtrl._options.onMediaRemoved("/snapshots/main_tent/run_002/day010.jpg");
    await settle(card);
    expect(ic._lightboxCtrl.media).toBeNull();
    expect(ic._lightboxCtrl.confirmDelete).toBe(false);
  });

  it("handles _editFullEntryFromLightbox for missing/blank entries and entries beyond page 1", async () => {
    const longTimeline: JournalTimelineItem[] = Array.from({ length: 20 }, (_, i) =>
      makeTimelineItem({
        id: `j-${i}`,
        entry_id: `e-${i}`,
        timestamp_utc: `2026-06-${String(20 - i).padStart(2, "0")}T12:00:00+00:00`,
        content: `Entry #${i}`,
      }),
    );
    const payload = makeJournalPayload({ timeline: longTimeline });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const ic = internals(card);

    // Missing and blank entry IDs close the lightbox gracefully
    ic._lightboxCtrl.openSnapshot(0);
    ic._editFullEntryFromLightbox(payload, "non-existent");
    expect(ic._lightboxCtrl.media).toBeNull();

    ic._lightboxCtrl.openSnapshot(0);
    ic._editFullEntryFromLightbox(payload, "   ");
    expect(ic._lightboxCtrl.media).toBeNull();

    // Editing item #18 (beyond TIMELINE_PAGE_SIZE=15) expands pagination and opens inline edit
    ic._lightboxCtrl.openSnapshot(0);
    ic._editFullEntryFromLightbox(payload, "e-18");
    await settle(card);
    expect(card.shadowRoot!.querySelector('[data-edit-entry-form="e-18"]')).not.toBeNull();
  });

  it("prunes stale _expandedContentIds, closes deleted entry menus/highlights, reconciles phase/date filters, and cleans up on found=false", async () => {
    stubObjectUrls("blob:prune-");
    let pushCb: ((payload: unknown) => void) | undefined;
    const longMd1 = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7 markdown 1";
    const longMd2 = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7 markdown 2";
    const basePayload = makeJournalPayload({
      entry_id: "prune_tent",
      phases: [
        {
          phase: "seedling",
          phase_label: "",
          started_at: "2026-06-01T08:00:00+00:00",
          ended_at: "2026-06-08T08:00:00+00:00",
          duration_days: 7,
        },
        {
          phase: "early_veg",
          phase_label: "Early Veg",
          started_at: "2026-06-08T08:00:00+00:00",
          ended_at: null,
          duration_days: 7,
        },
      ],
      timeline: [
        makeTimelineItem({
          entry_id: "b1",
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          phase: "early_veg",
          title: "First note",
          content: longMd1,
        }),
        makeTimelineItem({
          entry_id: "b2",
          timestamp_utc: "2026-06-12T12:00:00+00:00",
          phase: "seedling",
          title: "Second note",
          content: longMd2,
        }),
        makeTimelineItem({
          entry_id: "",
          timestamp_utc: "2026-06-11T12:00:00+00:00",
          phase: "custom_only_phase",
          content: "Blank entry id item",
        }),
      ],
    });

    requestJournalHandoff({ entryId: "prune_tent", tab: "all", entryKey: "b1" });
    const hass: HomeAssistant = {
      language: "en",
      states: {},
      fetchWithAuth: async () =>
        ({ ok: true, blob: async () => new Blob(["img"]) }) as unknown as Response,
      connection: {
        async subscribeMessage(cb) {
          pushCb = cb as (payload: unknown) => void;
          return () => {};
        },
      },
      callWS: async <T = unknown>() => basePayload as T,
    };
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    pushCb!(basePayload);
    await settle(card);
    const root = card.shadowRoot!;
    const ic = internals(card);

    // Highlight active on b1; expand long content on both b1 and b2; open menu on b1
    expect(ic._highlightedEntryKey).toBe("b1");
    root.querySelector<HTMLButtonElement>('[data-toggle-content="b1"]')!.click();
    root.querySelector<HTMLButtonElement>('[data-toggle-content="b2"]')!.click();
    await settle(card);
    expect([...ic._expandedContentIds].sort()).toEqual(["b1", "b2"]);
    await openEntryMenu(card, "b1");
    expect(ic._openMenuEntryId).toBe("b1");

    // Push with same items keeps expanded IDs intact (pruned === false branch)
    pushCb!({ ...basePayload });
    await settle(card);
    expect([...ic._expandedContentIds].sort()).toEqual(["b1", "b2"]);

    // Set filters: padded dateKey, phase from segment with blank label, then timeline-only phase
    ic._filters = {
      ...ic._filters,
      dateKey: " 2026-06-12 ",
      phase: "seedling",
    };
    await settle(card);
    // Segment with empty phaseLabel falls back to activePhase
    expect(root.querySelector('[data-clear-phase-filter="true"]')?.textContent).toContain(
      "seedling",
    );

    // Push deletes b1 -> prunes b1 from _expandedContentIds (keeps b2!), closes menu, clears highlight,
    // and normalizes padded dateKey to "2026-06-12"
    pushCb!({
      ...basePayload,
      timeline: basePayload.timeline.filter((item) => item.entry_id !== "b1"),
    });
    await settle(card);
    expect([...ic._expandedContentIds]).toEqual(["b2"]);
    expect(ic._openMenuEntryId).toBeNull();
    expect(ic._highlightedEntryKey).toBeNull();
    expect(ic._filters.dateKey).toBe("2026-06-12");

    // Filter on timeline-only phase stays when present, clears when removed
    ic._filters = { ...ic._filters, phase: "custom_only_phase" };
    pushCb!({
      ...basePayload,
      timeline: basePayload.timeline.filter((item) => item.entry_id !== "b1"),
    });
    await settle(card);
    expect(ic._filters.phase).toBe("custom_only_phase");

    pushCb!({
      ...basePayload,
      phases: [],
      timeline: [basePayload.timeline[1]],
    });
    await settle(card);
    expect(ic._filters.phase).toBeNull();

    // Push transitioning from loaded run to found: false tears down state cleanly
    await openEntryMenu(card, "b2");
    const genBefore = ic._actionGen;
    pushCb!({ found: false, empty_message: "Removed" });
    await settle(card);
    expect(ic._openMenuEntryId).toBeNull();
    expect(ic._expandedContentIds.size).toBe(0);
    expect(ic._actionGen).toBeGreaterThan(genBefore);
  });

  it("pre-trims, filters, and deduplicates _collectPayloadMediaPaths and guards missing payload", async () => {
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload: { found: false } as unknown as JournalPayload }).hass,
    });
    const ic = internals(card);
    // _observeOrHydrateMedia safely no-ops when !payload.found
    ic._observeOrHydrateMedia();

    const collected = ic._collectPayloadMediaPaths({
      ...makeJournalPayload(),
      snapshots: [
        {
          ...makeJournalPayload().snapshots[0],
          image_url: "  /api/kraut_control/snapshots/e1/a.jpg  ",
        },
        {
          ...makeJournalPayload().snapshots[0],
          image_url: "   ",
        },
        {
          ...makeJournalPayload().snapshots[0],
          image_url: null,
        },
      ],
      timeline: [
        makeTimelineItem({
          media: [
            makeMediaItem({ image_url: "/api/kraut_control/snapshots/e1/a.jpg" }),
            makeMediaItem({ image_url: " /api/kraut_control/snapshots/e1/b.jpg " }),
            makeMediaItem({ image_url: 123 as unknown as string }),
          ],
        }),
        makeTimelineItem({
          media: undefined as unknown as JournalTimelineItem["media"],
        }),
      ],
    });
    expect(collected).toEqual([
      "/api/kraut_control/snapshots/e1/a.jpg",
      "/api/kraut_control/snapshots/e1/b.jpg",
    ]);
  });
});

describe("JournalCard flowering dark-period fail-closed consistency and prototype safety", () => {
  it("fails closed on drifted payload flags and live HA sunset ticks under push and fallback modes", async () => {
    let pushCb: ((payload: unknown) => void) | undefined;
    const basePayload = makeJournalPayload({
      is_lights_on: true,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
    });

    const sharedConnection: HomeAssistant["connection"] = {
      async subscribeMessage(cb) {
        pushCb = cb as (payload: unknown) => void;
        return () => {};
      },
    };
    const buildPushHass = (lightsOn: boolean): HomeAssistant => ({
      language: "en",
      states: {
        "sensor.main_tent_controller_status": {
          state: "optimal",
          attributes: { is_lights_on: lightsOn, operating_mode: "autopilot" },
        },
      },
      connection: sharedConnection,
      callWS: async <T = unknown>() => basePayload as T,
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: buildPushHass(true),
    });
    pushCb!(basePayload);
    await settle(card);
    const root = card.shadowRoot!;
    const ic = internals(card);

    // Open composer and select live capture while lights are on
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-photo-mode="capture"]')!.click();
    await settle(card);
    expect(ic._composerCtrl.photoMode).toBe("capture");
    expect(root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')?.disabled).toBe(
      false,
    );

    // Live HA state flips is_lights_on -> false BEFORE WS push arrives: fails closed immediately!
    card.hass = buildPushHass(false);
    await settle(card);
    expect(ic._composerCtrl.photoMode).toBe("none");
    expect(root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')?.disabled).toBe(
      true,
    );
    expect(root.querySelector('[data-photo-mode="capture"]')).toBeNull();
    expect(root.querySelector('[data-dark-guard="true"]')).not.toBeNull();

    // Repeated tick with lights still off is a no-op; flipping back to true re-enables capture
    card.hass = buildPushHass(false);
    await settle(card);
    card.hass = buildPushHass(true);
    await settle(card);
    expect(root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')?.disabled).toBe(
      false,
    );

    // Drifted payload (is_lights_on=false + guard=true + can_capture_snapshot_now=true) fails closed
    pushCb!({
      ...basePayload,
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
    });
    await settle(card);
    expect(root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')?.disabled).toBe(
      true,
    );

    // _reconcileLiveDarkGuard and _effectivePayload handle unloaded cards cleanly
    const emptyCard = new KrautControlJournalCard();
    expect(internals(emptyCard)._composerCtrl._options.getPayload()).toBeNull();
    internals(emptyCard)._reconcileLiveDarkGuard();
  });

  it("ignores prototype keys in hass.states and attributes via Object.hasOwn", async () => {
    const protoAttrs = Object.create({ is_lights_on: false, operating_mode: "leaked" }) as Record<
      string,
      unknown
    >;
    const payload = makeJournalPayload({
      status_entity_id: "toString",
      phase_entity_id: "constructor",
      is_lights_on: true,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({
        payload,
        states: {
          "sensor.real": { state: "optimal", attributes: protoAttrs },
        },
      }).hass,
    });
    // Prototype properties must not trigger dark guard or throw
    expect(
      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')?.disabled,
    ).toBe(false);

    // Inherited attributes on a real entity must not trigger dark guard either
    const realPayload = makeJournalPayload({
      status_entity_id: "sensor.real",
      is_lights_on: true,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: true,
    });
    const card2 = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({
        payload: realPayload,
        states: {
          "sensor.real": { state: "optimal", attributes: protoAttrs },
        },
      }).hass,
    });
    expect(
      card2.shadowRoot!.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')
        ?.disabled,
    ).toBe(false);
  });
});

describe("JournalCard lifecycle teardown, menu isolation, keyboard edges, and handoffs", () => {
  it("closes open menu on disconnect and hass=null, isolates multi-card clicks, and handles menu keydown edge cases", async () => {
    const payload = makeJournalPayload();
    const cardA: KrautControlJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const cardB = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    const icA = internals(cardA);

    // Opening menu on Card A, then clicking inside Card A's own menu or toggle keeps it open
    await openEntryMenu(cardA, "abc");
    const menuA = cardA.shadowRoot!.querySelector<HTMLElement>('[data-entry-menu="abc"]')!;
    const toggleA = cardA.shadowRoot!.querySelector<HTMLElement>('[data-entry-menu-toggle="abc"]')!;
    const insideEv = new MouseEvent("click", { bubbles: true, composed: true });
    Object.defineProperty(insideEv, "composedPath", { value: () => [menuA] });
    icA._onDocumentClick(insideEv);
    expect(icA._openMenuEntryId).toBe("abc");

    const toggleAEv = new MouseEvent("click", { bubbles: true, composed: true });
    Object.defineProperty(toggleAEv, "composedPath", { value: () => [toggleA] });
    icA._onDocumentClick(toggleAEv);
    expect(icA._openMenuEntryId).toBe("abc");

    // Clicking Card B's menu toggle closes Card A's menu (cross-card isolation)
    const toggleB = cardB.shadowRoot!.querySelector<HTMLElement>('[data-entry-menu-toggle="abc"]')!;
    const otherCardEv = new MouseEvent("click", { bubbles: true, composed: true });
    Object.defineProperty(otherCardEv, "composedPath", { value: () => [toggleB] });
    icA._onDocumentClick(otherCardEv);
    expect(icA._openMenuEntryId).toBeNull();

    // _onDocumentClick with no open menu is a no-op; missing composedPath closes open menu
    icA._onDocumentClick(new MouseEvent("click"));
    await openEntryMenu(cardA, "abc");
    const noPathEv = { composedPath: undefined } as unknown as MouseEvent;
    icA._onDocumentClick(noPathEv);
    expect(icA._openMenuEntryId).toBeNull();

    // Blank entryId passed to _toggleEntryMenu is ignored
    icA._toggleEntryMenu("   ");
    expect(icA._openMenuEntryId).toBeNull();

    // Menu keydown: ignores IME composition, handles unfocused activeElement fallback & 0 enabled items
    await openEntryMenu(cardA, "abc");
    const menu = cardA.shadowRoot!.querySelector<HTMLElement>('[data-entry-menu="abc"]')!;
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true }));
    expect(icA._openMenuEntryId).toBe("abc");

    // Move focus away from menu items -> ArrowDown falls back to items[0] and focuses items[1]
    cardA.shadowRoot!.querySelector<HTMLSelectElement>("#jr-run-select")!.focus();
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));
    expect(cardA.shadowRoot!.activeElement).toBe(
      cardA.shadowRoot!.querySelector('[data-edit-entry="abc"]'),
    );

    // Disable all menu items -> keydown returns cleanly without throwing
    for (const btn of menu.querySelectorAll<HTMLButtonElement>("button")) {
      btn.disabled = true;
    }
    menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));

    // Unmounted card without shadowRoot handles _onMenuKeyDown safely
    const unmountedCard = new KrautControlJournalCard();
    internals(unmountedCard)._onMenuKeyDown(
      new KeyboardEvent("keydown", { key: "ArrowDown" }),
      "abc",
    );

    // Keyboard tab switch closes open entry menu
    cardA
      .shadowRoot!.querySelector<HTMLButtonElement>("#jr-tab-all")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    await settle(cardA);
    expect(icA._openMenuEntryId).toBeNull();
    cardA.shadowRoot!.querySelector<HTMLButtonElement>("#jr-tab-all")!.click();
    await settle(cardA);

    // Card-level non-Escape keydown forwards to composer delete-confirm handler
    cardA
      .shadowRoot!.querySelector<HTMLElement>("ha-card")!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));

    // Disconnecting closes open menu and cleans up; repeated disconnect/connect is idempotent
    await openEntryMenu(cardA, "abc");
    expect(icA._openMenuEntryId).toBe("abc");
    cardA.remove();
    expect(icA._openMenuEntryId).toBeNull();
    cardA.disconnectedCallback();
    icA._detachMenuDocListener();

    // Reconnecting card A keeps menu closed and repeated connectedCallback is idempotent
    document.body.appendChild(cardA);
    cardA.connectedCallback();
    await settle(cardA);
    expect(icA._openMenuEntryId).toBeNull();

    // hass = null bumps _actionGen, closes menu, and invalidates in-flight targets
    await openEntryMenu(cardA, "abc");
    const genBeforeNull = icA._actionGen;
    cardA.hass = null;
    expect(icA._openMenuEntryId).toBeNull();
    expect(icA._actionGen).toBeGreaterThan(genBeforeNull);
    expect(icA._isActiveMutationTarget("current", genBeforeNull)).toBe(false);

    // Disconnected host fails _isActiveMutationTarget
    cardA.remove();
    expect(icA._isActiveMutationTarget("current")).toBe(false);
  });

  it("handles deep-link handoff edge cases, reduced motion, highlight expiry, scroll cancellation, and WS run selector fallbacks", async () => {
    vi.useFakeTimers();
    const longTimeline: JournalTimelineItem[] = Array.from({ length: 20 }, (_, i) =>
      makeTimelineItem({
        id: `legacy-id-${i}`,
        entry_id: `e-${i}`,
        timestamp_utc: `2026-06-${String(20 - i).padStart(2, "0")}T12:00:00+00:00`,
        content: `Long entry #${i}`,
      }),
    );
    // Match by item.id (when entryKey !== entry_id) past TIMELINE_PAGE_SIZE=15
    const payload = makeJournalPayload({
      entry_id: "hl_tent",
      runs: [],
      timeline: longTimeline,
    });

    const scrollCalls: ScrollIntoViewOptions[] = [];
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi
      .fn()
      .mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;

    try {
      requestJournalHandoff({ entryId: "hl_tent", entryKey: "legacy-id-18" });
      const card = await mountCard(KrautControlJournalCard, {
        config: { growbox: "Main Tent" },
        hass: createMockHass({ payload }).hass,
        settle: false,
      });

      // Wait for data load & updateComplete with scrollIntoView stubbed on target row
      await vi.advanceTimersByTimeAsync(10);
      await card.updateComplete;
      const row18 = card.shadowRoot!.querySelector<HTMLElement>('[data-entry-id="e-18"]');
      expect(row18).not.toBeNull();
      expect(internals(card)._highlightedEntryKey).toBe("e-18");

      // Re-trigger highlight with mocked scrollIntoView to assert reduced-motion "auto"
      row18!.scrollIntoView = ((opts?: ScrollIntoViewOptions) => {
        if (opts) scrollCalls.push(opts);
      }) as typeof HTMLElement.prototype.scrollIntoView;
      requestJournalHandoff({ entryId: "hl_tent", tab: "all", entryKey: "e-18" });
      card.connectedCallback();
      await card.updateComplete;
      expect(scrollCalls).toContainEqual({ behavior: "auto", block: "center" });

      // Highlight clears automatically after 2200 ms timeout
      await vi.advanceTimersByTimeAsync(2_250);
      expect(internals(card)._highlightedEntryKey).toBeNull();

      // Superseded scroll sequence aborts cleanly without throwing
      requestJournalHandoff({ entryId: "hl_tent", tab: "all", entryKey: "e-18" });
      card.connectedCallback();
      internals(card)._highlightedEntryKey = null;
      card.shadowRoot!.querySelector<HTMLButtonElement>("#jr-tab-photos")!.click();
      await card.updateComplete;
      expect(internals(card)._highlightedEntryKey).toBeNull();

      // Unmatched entryKey and blank entry_id on matched item are handled cleanly
      requestJournalHandoff({ entryId: "hl_tent", entryKey: "does-not-exist" });
      card.connectedCallback();
      await card.updateComplete;
      expect(internals(card)._highlightedEntryKey).toBeNull();

      // Blank select value on run switch & _loadJournal(null) & _wsParams with empty payload.runs
      const sel = card.shadowRoot!.querySelector<HTMLSelectElement>("#jr-run-select")!;
      sel.value = "";
      sel.dispatchEvent(new Event("change"));
      await card.updateComplete;
      expect(internals(card)._wsParams()).toMatchObject({ language: "en" });

      await internals(card)._loadJournal(null);
      expect(internals(card)._wsParams()).toMatchObject({ language: "en" });

      // Disconnecting while _afterUpdate is pending and rejected updateComplete never throw
      const origUpdate = Object.getOwnPropertyDescriptor(
        Object.getPrototypeOf(Object.getPrototypeOf(card)),
        "updateComplete",
      );
      vi.spyOn(card, "updateComplete", "get").mockReturnValue(
        Promise.reject(new Error("simulated update failure")),
      );
      card.connectedCallback();
      await Promise.resolve();
      if (origUpdate) {
        vi.restoreAllMocks();
      }
      card.remove();
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it("handles handoff matching item with blank entry_id and missing scrollIntoView safely", async () => {
    const payload = makeJournalPayload({
      entry_id: "blank_eid_tent",
      timeline: [
        makeTimelineItem({
          id: "only-legacy-id",
          entry_id: "",
          content: "No entry_id item",
        }),
        makeTimelineItem({
          id: "no-scroll",
          entry_id: "no-scroll",
          content: "No scrollIntoView item",
        }),
      ],
    });

    requestJournalHandoff({ entryId: "blank_eid_tent", entryKey: "only-legacy-id" });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: createMockHass({ payload }).hass,
    });
    expect(internals(card)._highlightedEntryKey).toBeNull();

    // Missing scrollIntoView on matched row returns cleanly
    const row = card.shadowRoot!.querySelector<HTMLElement>('[data-entry-id="no-scroll"]')!;
    Object.defineProperty(row, "scrollIntoView", { value: undefined, configurable: true });
    requestJournalHandoff({ entryId: "blank_eid_tent", entryKey: "no-scroll" });
    card.connectedCallback();
    await settle(card);
    expect(internals(card)._highlightedEntryKey).toBe("no-scroll");

    // Disconnecting before updateComplete resolves cancels _afterUpdate callback
    requestJournalHandoff({ entryId: "blank_eid_tent", entryKey: "no-scroll" });
    card.connectedCallback();
    card.remove();
    await Promise.resolve();
    expect(internals(card)._highlightedEntryKey).toBeNull();
  });
});
