import { afterEach, describe, expect, it, vi } from "vitest";
import {
  addJournalEntryService,
  captureSnapshotService,
  deleteJournalEntryService,
  patchJournalEntryService,
  saveRunMetadataService,
  updateJournalEntryService,
} from "../src/cards/journal/actions.ts";
import {
  addTagsToList,
  classifyPhotoRemoval,
  createDefaultComposerDraft,
  type EntryEditDraft,
  entryDraftHasContent,
  formatClimateContext,
  formatJournalTimestamp,
  formatRangeStat,
  formatZipContentsSummary,
  normalizeTagInput,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  runDisplayLabel,
  TAG_COLORS,
  tagColor,
  tagIcon,
  toggleTagInList,
} from "../src/cards/journal/formatters.ts";
import {
  buildCalendarMonthGrid,
  buildMacroTimeline,
  clearFiltersBlockingItem,
  countActiveFilters,
  DEFAULT_JOURNAL_FILTERS,
  datetimeLocalToIso,
  formatCalendarMonthLabel,
  formatShortDate,
  groupTimelineByPhase,
  isCompactPhaseChangeEntry,
  isoToDatetimeLocal,
  matchesSnapshotFilters,
  matchesTimelineFilters,
  PHASE_COLORS,
  toLocalDateKey,
} from "../src/cards/journal/timeline.ts";
import {
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  MediaLoaderController,
  type MediaLoaderHost,
  type MediaLoaderOptions,
} from "../src/controllers/media_loader.ts";
import { JOURNAL_CARD_I18N } from "../src/generated/i18n/journal_card.ts";
import { phaseAccentColor } from "../src/shared/phases.ts";
import type {
  HomeAssistant,
  JournalPhaseSegment,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";
import { createMockHass, settle, stubObjectUrls } from "./dom_helper.ts";
import {
  makeJournalMediaItem,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

/** Build an ISO UTC string representing the given local wall-clock date/time in any host TZ. */
function localIso(
  year: number,
  month1: number,
  day: number,
  hour = 12,
  minute = 0,
  second = 0,
): string {
  return new Date(year, month1 - 1, day, hour, minute, second, 0).toISOString();
}

function requireDefined<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: requireDefined(resolveFn, "deferred resolve"),
    reject: requireDefined(rejectFn, "deferred reject"),
  };
}

function makeImageResponse(payload = "img", contentType = "image/jpeg"): Response {
  return new Response(new Blob([payload], { type: contentType }), {
    status: 200,
    headers: { "content-type": contentType },
  });
}

function makeEmptyRect(): DOMRectReadOnly {
  return {
    bottom: 0,
    height: 0,
    left: 0,
    right: 0,
    top: 0,
    width: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  };
}

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  const status = overrides.status ?? "active";
  const runId = overrides.run_id ?? "run-1";
  return makeJournalRunSummary({
    run_id: runId,
    run_name: "Summer Kraut",
    started_at: "2026-06-01T12:00:00.000Z",
    total_days: 10,
    total_energy_kwh: 12.5,
    average_stability_score: 91,
    journal_count: 2,
    export_zip_url: undefined,
    ...overrides,
    selector: overrides.selector ?? (status === "active" ? "current" : runId),
  });
}

function makeSnapshot(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return makeJournalSnapshotItem({
    entry_id: "tl-1",
    captured_at: "2026-06-03T12:00:00.000Z",
    file_path: "run-1/snap-1.jpg",
    image_url: "/api/kraut_control/media/snap-1.jpg",
    run_day: 3,
    phase_day: 3,
    slot_key: "noon",
    starred: undefined,
    exclude_from_timelapse: undefined,
    ...overrides,
  });
}

function makeTimelineItem(overrides: Partial<JournalTimelineItem> = {}): JournalTimelineItem {
  return makeJournalTimelineItem({
    id: "tl-1",
    entry_id: "tl-1",
    timestamp_utc: "2026-06-03T14:00:00.000Z",
    run_day: 3,
    phase_day: 3,
    content: "Healthy canopy",
    canopy_temp_c: 25.0,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.15,
    ...overrides,
  });
}

function makeEditDraft(overrides: Partial<EntryEditDraft> = {}): EntryEditDraft {
  return {
    entryId: "e-1",
    tags: ["note"],
    customTagInput: "",
    showMoreTags: false,
    title: "",
    content: "Initial text",
    timestampLocal: "",
    initialTimestampLocal: "",
    snapshotPaths: [],
    mediaTimelapseExclusions: {},
    photoPickerOpen: false,
    photoPickerVisibleCount: 24,
    trichomeClear: "",
    trichomeCloudy: "",
    trichomeAmber: "",
    hadTrichomeReading: false,
    showTrichomes: false,
    cuttingsCount: "",
    hadCuttingsCount: false,
    ...overrides,
  };
}

interface MockMediaHostState {
  hass: HomeAssistant | null;
  connected: boolean;
  shadowRoot: ShadowRoot | null;
  protectedPath: string | null;
  mediaUrls: Record<string, string>;
  updates: number;
  host: MediaLoaderHost;
  options: MediaLoaderOptions;
}

function createMediaHost(hass: HomeAssistant | null): MockMediaHostState {
  const state: MockMediaHostState = {
    hass,
    connected: true,
    shadowRoot: null,
    protectedPath: null,
    mediaUrls: {},
    updates: 0,
    host: {
      get isConnected() {
        return state.connected;
      },
      get shadowRoot() {
        return state.shadowRoot;
      },
      addController() {},
      removeController() {},
      requestUpdate() {
        state.updates += 1;
      },
      updateComplete: Promise.resolve(true),
    },
    options: {
      getHass: () => state.hass,
      getProtectedPath: () => state.protectedPath,
      getMediaUrls: () => state.mediaUrls,
      setMediaUrls: (urls) => {
        state.mediaUrls = urls;
      },
    },
  };
  return state;
}

class FakeIntersectionObserver implements IntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];

  readonly root: Element | Document | null;
  readonly rootMargin: string;
  readonly scrollMargin = "";
  readonly thresholds: readonly number[];
  readonly observed = new Set<Element>();
  readonly observedCalls: Element[] = [];
  readonly unobservedCalls: Element[] = [];
  disconnected = false;
  private readonly _cb: IntersectionObserverCallback;

  constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
    this._cb = cb;
    this.root = opts?.root ?? null;
    this.rootMargin = opts?.rootMargin ?? "";
    this.thresholds = Array.isArray(opts?.threshold) ? opts.threshold : [opts?.threshold ?? 0];
    FakeIntersectionObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.add(target);
    this.observedCalls.push(target);
  }

  unobserve(target: Element): void {
    this.observed.delete(target);
    this.unobservedCalls.push(target);
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  trigger(entries: ReadonlyArray<{ target: Element; isIntersecting: boolean }>): void {
    const emptyRect = makeEmptyRect();
    const fakeEntries: IntersectionObserverEntry[] = entries.map((e) => ({
      target: e.target,
      isIntersecting: e.isIntersecting,
      intersectionRatio: e.isIntersecting ? 1 : 0,
      boundingClientRect: emptyRect,
      intersectionRect: emptyRect,
      rootBounds: null,
      time: 0,
    }));
    this._cb(fakeEntries, this);
  }
}

describe("journal/formatters", () => {
  it("exports frozen null-prototype TAG_COLORS and resolves preset icons and colors safely", () => {
    expect(Object.isFrozen(TAG_COLORS)).toBe(true);
    expect(Object.getPrototypeOf(TAG_COLORS)).toBeNull();
    expect(TAG_COLORS).toEqual({
      note: "#607d8b",
      watering_feeding: "#039be5",
      training: "#43a047",
      defoliation: "#43a047",
      transplant: "#43a047",
      cuttings: "#43a047",
      ipm: "#d97706",
      milestone: "#d97706",
      trichome_check: "#d97706",
      ai_check: "#7e57c2",
      snapshot: "#00acc1",
      phase_change: "#10b981",
    });

    expect(tagIcon("watering_feeding")).toBe("mdi:watering-can-outline");
    expect(tagIcon("  AI_CHECK  ")).toBe("mdi:creation");
    expect(tagIcon("note", "  mdi:star  ")).toBe("mdi:star");
    expect(tagIcon("note", "   ")).toBe("mdi:note-text-outline");
    expect(tagIcon("unknown_tag")).toBe("mdi:tag-outline");
    expect(tagIcon(null)).toBe("mdi:tag-outline");
    expect(tagIcon(undefined)).toBe("mdi:tag-outline");

    expect(tagColor("milestone")).toBe("#d97706");
    expect(tagColor("  PHASE_CHANGE ")).toBe("#10b981");
    expect(tagColor("custom", true)).toBe("#00acc1");
    expect(tagColor("custom", false)).toBe("#607d8b");
    expect(tagColor(null, true)).toBe("#00acc1");

    // Prototype keys must never resolve to inherited Object.prototype properties.
    for (const protoKey of ["constructor", "toString", "__proto__", "valueOf"]) {
      expect(tagIcon(protoKey)).toBe("mdi:tag-outline");
      expect(tagColor(protoKey)).toBe("#607d8b");
      expect(tagColor(protoKey, true)).toBe("#00acc1");
    }
  });

  it("normalizes tag input by collapsing whitespace, capping at 32 chars, and avoiding split surrogates", () => {
    expect(normalizeTagInput("   ")).toBe("");
    expect(normalizeTagInput("  Pheno \t\n  #1  ")).toBe("Pheno #1");
    expect(normalizeTagInput("x".repeat(50))).toBe("x".repeat(32));
    // 31 ASCII chars + 2-UTF-16-code-unit emoji straddles the 32-unit cap -> drop unpaired high surrogate.
    const straddlingEmoji = `${"a".repeat(31)}🌱`;
    expect(normalizeTagInput(straddlingEmoji)).toBe("a".repeat(31));
  });

  it("toggles tags case-insensitively, canonicalizes preset IDs, and enforces the 8-tag cap", () => {
    const original = ["note"];
    expect(toggleTagInList(original, "   ")).toEqual(["note"]);
    expect(toggleTagInList(original, "NOTE")).toEqual([]);
    expect(toggleTagInList(original, "TRAINING")).toEqual(["note", "training"]);
    expect(toggleTagInList(original, "  Pheno #1 ")).toEqual(["note", "Pheno #1"]);
    // Input array is never mutated in place.
    expect(original).toEqual(["note"]);

    const eight = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
    expect(toggleTagInList(eight, "t9")).toEqual(eight);
    expect(toggleTagInList(eight, "T8")).toEqual(["t1", "t2", "t3", "t4", "t5", "t6", "t7"]);
  });

  it("appends comma-separated tags with dedup, localized preset canonicalization, and 8-tag cap", () => {
    const presets = [
      { id: "note", label: "Notiz", icon: "mdi:note-text-outline" },
      { id: "watering_feeding", label: "Gießen / Düngen", icon: "mdi:water" },
    ];
    expect(addTagsToList(["note"], "   ", presets)).toEqual(["note"]);
    expect(addTagsToList(["note"], " , WATERING_FEEDING , note, Pheno-A ", presets)).toEqual([
      "note",
      "watering_feeding",
      "Pheno-A",
    ]);
    // Localized German preset labels canonicalize to preset.id instead of creating duplicate chips.
    expect(addTagsToList([], "  Notiz , gießen / düngen , Notiz ", presets)).toEqual([
      "note",
      "watering_feeding",
    ]);
    const seven = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    expect(addTagsToList(seven, "a, b, c")).toEqual([...seven, "a"]);
  });

  it("partitions preset tags into primary quick tags vs. collapsed overflow tags", () => {
    const presets = [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "watering_feeding", label: "Watering", icon: "mdi:watering-can-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "defoliation", label: "Defoliation", icon: "mdi:leaf-off" },
      { id: "transplant", label: "Transplant", icon: "mdi:pot-outline" },
      { id: "ipm", label: "IPM", icon: "mdi:shield-bug-outline" },
      { id: "milestone", label: "Milestone", icon: "mdi:flag-variant-outline" },
      { id: "trichome_check", label: "Trichomes", icon: "mdi:magnify" },
    ];

    const collapsed = partitionPresetTags(presets, ["note"], false);
    expect(collapsed.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "trichome_check",
    ]);
    expect(collapsed.hiddenCount).toBe(3);

    // Selected overflow tag stays visible even when collapsed (case-insensitively).
    const withOverflowSelected = partitionPresetTags(presets, ["note", " IPM "], false);
    expect(withOverflowSelected.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "ipm",
      "trichome_check",
    ]);
    expect(withOverflowSelected.hiddenCount).toBe(2);

    const expanded = partitionPresetTags(presets, ["note"], true);
    expect(expanded.visiblePresets.map((t) => t.id)).toEqual(presets.map((t) => t.id));
    expect(expanded.hiddenCount).toBe(0);

    expect(partitionPresetTags(presets.slice(0, 5), [], false)).toEqual({
      visiblePresets: presets.slice(0, 5),
      hiddenCount: 0,
    });

    const customOnly = Array.from({ length: 7 }, (_, i) => ({
      id: `custom_${i}`,
      label: `Custom ${i}`,
      icon: "mdi:tag",
    }));
    const fallback = partitionPresetTags(customOnly, [], false);
    expect(fallback.visiblePresets.map((t) => t.id)).toEqual([
      "custom_0",
      "custom_1",
      "custom_2",
      "custom_3",
      "custom_4",
    ]);
    expect(fallback.hiddenCount).toBe(2);
  });

  it("creates clean default composer drafts and detects persistable draft content", () => {
    expect(createDefaultComposerDraft()).toEqual({
      tags: ["note"],
      customTagInput: "",
      showMoreTags: false,
      title: "",
      content: "",
      timestampLocal: "",
      trichomeClear: "",
      trichomeCloudy: "",
      trichomeAmber: "",
      showTrichomes: false,
      cuttingsCount: "",
      snapshotPaths: [],
      photoPickerOpen: false,
      photoPickerVisibleCount: 24,
    });

    expect(entryDraftHasContent({})).toBe(false);
    expect(
      entryDraftHasContent({ title: "   ", content: "\n", snapshotCount: 0, tags: ["note"] }),
    ).toBe(false);
    expect(entryDraftHasContent({ snapshotCount: -2 })).toBe(false);
    expect(entryDraftHasContent({ snapshotCount: Number.NaN })).toBe(false);
    expect(entryDraftHasContent({ title: "Fed" })).toBe(true);
    expect(entryDraftHasContent({ content: "## Recipe" })).toBe(true);
    expect(entryDraftHasContent({ snapshotCount: 1 })).toBe(true);
    expect(entryDraftHasContent({ attachLivePhoto: true })).toBe(true);
    expect(entryDraftHasContent({ trichomesProvided: true })).toBe(true);
    expect(entryDraftHasContent({ tags: ["  PHASE_CHANGE "] })).toBe(true);
  });

  it("classifies Lightbox photo removal modes for shared, keep-entry, and permanent deletion", () => {
    const timeline: JournalTimelineItem[] = [
      makeTimelineItem({
        entry_id: "snap-1",
        content: "",
        media: [makeJournalMediaItem({ file_path: "run-1/shared.jpg" })],
      }),
      makeTimelineItem({
        entry_id: "note-1",
        content: "Linked note",
        media: [
          makeJournalMediaItem({ file_path: "run-1/shared.jpg" }),
          makeJournalMediaItem({ file_path: "run-1/only-on-note.jpg" }),
        ],
      }),
      makeTimelineItem({
        entry_id: "multi-photo-bare",
        content: "",
        media: [
          makeJournalMediaItem({ file_path: "run-1/pair-a.jpg" }),
          makeJournalMediaItem({ file_path: "run-1/pair-b.jpg" }),
        ],
      }),
      makeTimelineItem({
        entry_id: "trichome-only",
        content: "",
        trichome_reading: { clear_pct: 10, cloudy_pct: 80, amber_pct: 10 },
        media: [makeJournalMediaItem({ file_path: "run-1/tri.jpg" })],
      }),
      makeTimelineItem({
        entry_id: "bare-1",
        tags: ["snapshot"],
        content: "",
        media: [makeJournalMediaItem({ file_path: "run-1/bare.jpg" })],
      }),
    ];

    expect(classifyPhotoRemoval(timeline, "snap-1", "run-1/shared.jpg")).toBe("unlink_shared");
    expect(classifyPhotoRemoval(timeline, "note-1", "run-1/shared.jpg")).toBe("unlink_shared");
    expect(classifyPhotoRemoval(timeline, "note-1", "run-1/only-on-note.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "multi-photo-bare", "run-1/pair-a.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "trichome-only", "run-1/tri.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(timeline, "bare-1", "run-1/bare.jpg")).toBe("delete_permanent");
    expect(classifyPhotoRemoval(timeline, "missing", "run-1/other.jpg")).toBe("delete_permanent");
    expect(classifyPhotoRemoval(timeline, null, null)).toBe("delete_permanent");
  });

  it("formats journal timestamps deterministically in EN and DE across host timezones", () => {
    expect(formatJournalTimestamp(null, "en")).toBe("");
    expect(formatJournalTimestamp(undefined, "en")).toBe("");
    expect(formatJournalTimestamp("   ", "de")).toBe("");

    // Construct an ISO string whose local wall-clock is 2026-06-14 18:30 in every host TZ.
    const iso = localIso(2026, 6, 14, 18, 30);
    expect(formatJournalTimestamp(iso, "en")).toBe("14 Jun, 18:30");
    expect(formatJournalTimestamp(iso, "")).toBe("14 Jun, 18:30");
    expect(formatJournalTimestamp(iso, "de")).toBe("14. Juni, 18:30");
    expect(formatJournalTimestamp(iso, "de-DE")).toBe("14. Juni, 18:30");
    // Unrecognized locale tag falls back safely to en-GB via resolveIntlLocale.
    expect(formatJournalTimestamp(iso, "invalid___locale")).toBe("14 Jun, 18:30");

    // Non-parseable timestamps fall back to a 16-char slice with T replaced by space.
    expect(formatJournalTimestamp("not-a-timestampT12:34:56Z", "en")).toBe("not-a-timestamp ");
    expect(formatJournalTimestamp("2026-99-99T18:30:00Z", "en")).toBe("2026-99-99 18:30");
  });

  it("formats climate context for EN and DE DIN 5008 with full, partial, custom-unit, and non-finite inputs", () => {
    const reading = {
      canopy_temp_c: 24.54,
      canopy_rh_pct: 61.6,
      leaf_vpd_kpa: 1.054,
    };
    expect(formatClimateContext(reading, "en")).toBe("24.5\u00a0°C · 62% RH · 1.05\u00a0kPa");
    expect(formatClimateContext(reading, "de")).toBe("24,5\u00a0°C · 62\u00a0% rF · 1,05\u00a0kPa");
    expect(formatClimateContext(reading, "de-AT", "")).toBe(
      "24,5\u00a0°C · 62\u00a0% · 1,05\u00a0kPa",
    );

    expect(formatClimateContext({ canopy_temp_c: 23.0, canopy_rh_pct: null })).toBe("23.0\u00a0°C");
    expect(
      formatClimateContext({
        canopy_temp_c: Number.NaN,
        canopy_rh_pct: Number.POSITIVE_INFINITY,
        leaf_vpd_kpa: undefined,
      }),
    ).toBe("");
    expect(formatClimateContext({})).toBe("");
  });

  it("formats range statistics for EN, DE DIN 5008, equal/reversed bounds, missing bounds, and negative values", () => {
    expect(formatRangeStat(20, null, 25, 1, "\u00a0°C")).toBeNull();
    expect(formatRangeStat(20, Number.NaN, 25, 1, "\u00a0°C")).toBeNull();
    expect(formatRangeStat(22.1, 24.0, 26.2, 1, "\u00a0°C", "en")).toBe(
      "22.1–26.2\u00a0°C (avg 24.0\u00a0°C)",
    );
    expect(formatRangeStat(22.1, 24.0, 26.2, 1, "\u00a0°C", "de")).toBe(
      "22,1–26,2\u00a0°C (Ø 24,0\u00a0°C)",
    );
    expect(formatRangeStat(55.2, 60.4, 65.8, 0, "%", "en")).toBe("55–66% (avg 60%)");
    expect(formatRangeStat(55.2, 60.4, 65.8, 0, "\u00a0%", "de")).toBe(
      "55–66\u00a0% (Ø 60\u00a0%)",
    );

    // Reversed bounds normalize via Math.min / Math.max.
    expect(formatRangeStat(26.2, 24.0, 22.1, 1, "\u00a0°C", "en")).toBe(
      "22.1–26.2\u00a0°C (avg 24.0\u00a0°C)",
    );
    // Equal rounded bounds or missing min/max collapse to the single average.
    expect(formatRangeStat(24.01, 24.02, 24.04, 1, "\u00a0°C")).toBe("24.0\u00a0°C");
    expect(formatRangeStat(null, 24.5, 26.0, 1, "\u00a0°C")).toBe("24.5\u00a0°C");
    expect(formatRangeStat(22.0, 24.5, null, 1, "\u00a0°C")).toBe("24.5\u00a0°C");
    expect(formatRangeStat(58.4, 58.2, 58.1, 0, "%")).toBe("58%");
    // Typographic minus sign (U+2212) and zero normalization for -0.
    expect(formatRangeStat(-2.5, -1.0, 0.5, 1, "\u00a0°C", "de")).toBe(
      "−2,5–0,5\u00a0°C (Ø −1,0\u00a0°C)",
    );
    expect(formatRangeStat(null, -0.01, null, 1, "\u00a0°C", "en")).toBe("0.0\u00a0°C");
  });

  it("parses optional trichome drafts strictly for empty, valid, and malformed percentage inputs", () => {
    expect(parseOptionalTrichomeDraft("", "  ", "\t")).toEqual({
      provided: false,
      valid: true,
      sum: 0,
      clear: 0,
      cloudy: 0,
      amber: 0,
    });
    expect(parseOptionalTrichomeDraft(" 10 ", "75", "15")).toEqual({
      provided: true,
      valid: true,
      sum: 100,
      clear: 10,
      cloudy: 75,
      amber: 15,
    });
    expect(parseOptionalTrichomeDraft("0", "100", "0")).toEqual({
      provided: true,
      valid: true,
      sum: 100,
      clear: 0,
      cloudy: 100,
      amber: 0,
    });
    expect(parseOptionalTrichomeDraft("10", "70", "15")).toEqual({
      provided: true,
      valid: false,
      sum: 95,
      clear: 10,
      cloudy: 70,
      amber: 15,
    });

    const malformedCases: ReadonlyArray<[string, string, string]> = [
      ["10", "", "90"],
      ["10.5", "79.5", "10"],
      ["-5", "95", "10"],
      ["-0", "100", "0"],
      ["1e2", "0", "0"],
      ["0x10", "84", "0"],
      ["101", "0", "0"],
    ];
    for (const [clear, cloudy, amber] of malformedCases) {
      expect(parseOptionalTrichomeDraft(clear, cloudy, amber)).toEqual({
        provided: true,
        valid: false,
        sum: 0,
        clear: 0,
        cloudy: 0,
        amber: 0,
      });
    }
  });

  it("resolves canonical runDisplayLabel with display_name > run_name > run_id fallback", () => {
    expect(
      runDisplayLabel({ display_name: "  Tent A · #2  ", run_name: "Summer", run_id: "r-2" }),
    ).toBe("Tent A · #2");
    expect(runDisplayLabel({ display_name: "  ", run_name: "  Summer  ", run_id: "r-2" })).toBe(
      "Summer",
    );
    expect(runDisplayLabel({ display_name: null, run_name: "", run_id: "  r-2  " })).toBe("r-2");
  });

  it("formats truthful ZIP bundle contents summaries across scopes, locales, and timelapse states", () => {
    const activeRun = makeRun({
      run_id: "run-active",
      selector: "current",
      snapshot_count: 1,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
    });
    const archivedRun = makeRun({
      run_id: "run-old",
      status: "completed",
      selector: "run-old",
      snapshot_count: 3,
      has_timelapse: true,
      timelapse_url: "/api/kraut_control/timelapse/old.gif",
    });

    // Single photo, timelapse enabled -> no timelapse (needs >= 2 photos)
    expect(
      formatZipContentsSummary({
        runs: [activeRun, archivedRun],
        selectedRun: activeRun,
        scope: "run",
        timelapseEnabled: true,
        includeHourly: true,
        labels: JOURNAL_CARD_I18N.en,
      }),
    ).toBe("Markdown, JSON, climate.csv, 1 photo (no timelapse: needs ≥ 2 photos)");

    // German DIN 5008 variant without hourly CSV and with timelapse disabled
    expect(
      formatZipContentsSummary({
        runs: [activeRun],
        selectedRun: activeRun,
        scope: "run",
        timelapseEnabled: false,
        includeHourly: false,
        labels: JOURNAL_CARD_I18N.de,
      }),
    ).toBe("Markdown, JSON, 1 Foto (Zeitraffer in den Optionen deaktiviert)");

    // Scope "all" aggregates photo counts and picks up timelapse from archived run
    expect(
      formatZipContentsSummary({
        runs: [activeRun, archivedRun],
        selectedRun: activeRun,
        scope: "all",
        timelapseEnabled: true,
        includeHourly: true,
        labels: JOURNAL_CARD_I18N.de,
      }),
    ).toBe("Markdown, JSON, climate.csv, 4 Fotos, Zeitraffer");

    // Selected-run camera metadata triggers timelapse even when cloned selectedRun has null URLs
    const clonedActive = { ...activeRun, snapshot_count: 2 };
    expect(
      formatZipContentsSummary({
        runs: [activeRun],
        selectedRun: clonedActive,
        selectedRunCameras: [
          {
            entity_id: "camera.main",
            label: "Main",
            snapshot_count: 2,
            has_timelapse: false,
            timelapse_url: null,
            timelapse_generate_url: "/api/kraut_control/timelapse/gen",
          },
        ],
        scope: "run",
        timelapseEnabled: true,
        includeHourly: false,
        labels: JOURNAL_CARD_I18N.en,
      }),
    ).toBe("Markdown, JSON, 2 photos, timelapse");

    // Sparse run without explicit timelapse_generate_url falls back to snapshot_count >= 2
    const sparseRun = makeRun({
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: undefined,
    });
    expect(
      formatZipContentsSummary({
        runs: [sparseRun],
        selectedRun: sparseRun,
        scope: "run",
        timelapseEnabled: true,
        includeHourly: true,
        labels: JOURNAL_CARD_I18N.en,
      }),
    ).toBe("Markdown, JSON, climate.csv, 2 photos, timelapse");
  });
});

describe("journal/timeline", () => {
  it("resolves every PHASE_COLORS entry and falls back to slate for unknown phases", () => {
    for (const [phase, color] of Object.entries(PHASE_COLORS)) {
      expect(phaseAccentColor(phase)).toBe(color);
    }
    expect(phaseAccentColor("unknown_phase")).toBe("#64748b");
    expect(phaseAccentColor(null)).toBe("#64748b");
    expect(phaseAccentColor(undefined)).toBe("#64748b");
  });

  it("converts ISO timestamps and date-only strings to local date keys deterministically", () => {
    expect(toLocalDateKey(null)).toBe("");
    expect(toLocalDateKey(undefined)).toBe("");
    expect(toLocalDateKey("")).toBe("");
    expect(toLocalDateKey("not-a-date")).toBe("");
    // Date-only keys are preserved verbatim without UTC shift; rollover dates are rejected.
    expect(toLocalDateKey("2026-06-14")).toBe("2026-06-14");
    expect(toLocalDateKey("2026-02-31")).toBe("");
    // Midday UTC is 2026-06-14 across UTC-12..UTC+11.
    expect(toLocalDateKey("2026-06-14T12:00:00.000Z")).toBe("2026-06-14");
    // Local wall-clock ISO always maps back to its exact local calendar date in any TZ.
    expect(toLocalDateKey(localIso(2026, 6, 14, 0, 15))).toBe("2026-06-14");
    expect(toLocalDateKey(localIso(2026, 6, 14, 23, 45))).toBe("2026-06-14");
    // Regex prefix fallback for corrupt strings carrying a YYYY-MM-DD prefix.
    expect(toLocalDateKey("  2026-99-99 invalid")).toBe("2026-99-99");
  });

  it("round-trips isoToDatetimeLocal and datetimeLocalToIso and rejects calendar rollovers", () => {
    expect(isoToDatetimeLocal(null)).toBe("");
    expect(isoToDatetimeLocal("")).toBe("");
    expect(isoToDatetimeLocal("bad-iso")).toBe("");
    expect(isoToDatetimeLocal("+010000-06-15T12:00:00.000Z")).toBe("");
    expect(isoToDatetimeLocal("-000001-06-15T12:00:00.000Z")).toBe("");

    const wallIso = localIso(2026, 6, 14, 10, 30);
    expect(isoToDatetimeLocal(wallIso)).toBe("2026-06-14T10:30");
    expect(datetimeLocalToIso("2026-06-14T10:30")).toBe(wallIso);
    expect(datetimeLocalToIso("2026-06-15T14:30:15")).toBe(localIso(2026, 6, 15, 14, 30, 15));
    expect(datetimeLocalToIso("2026-06-15")).toBe(localIso(2026, 6, 15, 0, 0, 0));

    // Explicit timezone offsets are parsed exactly to UTC ISO strings.
    expect(datetimeLocalToIso("2026-06-15T14:30:00Z")).toBe("2026-06-15T14:30:00.000Z");
    expect(datetimeLocalToIso("2026-06-15T16:30:00+02:00")).toBe("2026-06-15T14:30:00.000Z");
    expect(datetimeLocalToIso("2026-06-15T09:30:00-0500")).toBe("2026-06-15T14:30:00.000Z");

    // Calendar rollovers, invalid clock bounds, invalid TZ offsets, and blank strings return null.
    for (const invalid of [
      null,
      undefined,
      "   ",
      "not-a-date",
      "2026-02-31T12:00",
      "2026-04-31",
      "2026-06-15T24:00",
      "2026-06-15T12:60",
      "2026-02-30T12:00:00Z",
      "2026-06-15T12:00:00+25:00",
    ]) {
      expect(datetimeLocalToIso(invalid)).toBeNull();
    }
  });

  it("formats short dates and calendar month labels identically across timezones in EN and DE", () => {
    expect(formatShortDate("invalid-key", "en")).toBe("invalid-key");
    expect(formatShortDate("2026-02-31", "en")).toBe("2026-02-31");
    expect(formatShortDate("2026-06-14", "en")).toBe("14 Jun");
    expect(formatShortDate("2026-06-14", "")).toBe("14 Jun");
    expect(formatShortDate("2026-06-14", "invalid___locale")).toBe("14 Jun");
    expect(formatShortDate("2026-06-14", "de")).toBe("14. Juni");

    expect(formatCalendarMonthLabel(2026, 5, "en")).toBe("June 2026");
    expect(formatCalendarMonthLabel(2026, 5, "")).toBe("June 2026");
    expect(formatCalendarMonthLabel(2026, 5, "invalid___locale")).toBe("June 2026");
    expect(formatCalendarMonthLabel(2026, 5, "de")).toBe("Juni 2026");
    expect(formatCalendarMonthLabel(Number.NaN, 5, "en")).toBe("—");
    expect(formatCalendarMonthLabel(2026, Number.POSITIVE_INFINITY, "de")).toBe("—");
  });

  it("sorts phases, expands timeline bounds, and buckets daily activity & markers TZ-deterministically", () => {
    const startIso = localIso(2026, 6, 1, 12, 0);
    const phaseTwoIso = localIso(2026, 6, 10, 12, 0);
    const milestoneIso = localIso(2026, 6, 18, 12, 0);

    const run = makeRun({
      started_at: localIso(2026, 6, 5, 12, 0),
      finished_at: localIso(2026, 6, 15, 12, 0),
      status: "completed",
      total_days: 0,
    });
    const phases: JournalPhaseSegment[] = [
      {
        phase: "late_veg",
        phase_label: "",
        started_at: phaseTwoIso,
        ended_at: null,
        duration_days: null,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: startIso,
        ended_at: null,
        duration_days: 9,
      },
    ];
    const snapshots: JournalSnapshotItem[] = [
      makeSnapshot({
        entry_id: "snap-a",
        captured_at: localIso(2026, 6, 3, 18, 0),
        file_path: "snap-a.jpg",
        run_day: 0,
        phase: "",
        phase_label: "",
      }),
      makeSnapshot({
        // Earlier timestamp on same local day backfills phase and explicit run_day.
        entry_id: "snap-b",
        captured_at: localIso(2026, 6, 3, 8, 0),
        file_path: "snap-b.jpg",
        run_day: 3,
        phase: "early_veg",
        phase_label: "Early Veg",
      }),
      makeSnapshot({
        entry_id: "snap-bad",
        captured_at: "not-valid-at-all",
        file_path: "snap-bad.jpg",
      }),
      makeSnapshot({
        entry_id: "snap-fallback",
        captured_at: "2026-99-99 invalid",
        file_path: "snap-fallback.jpg",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];
    const timeline: JournalTimelineItem[] = [
      makeTimelineItem({
        id: "tl-milestone",
        entry_id: "tl-milestone",
        tags: ["milestone"],
        timestamp_utc: milestoneIso,
        run_day: 18,
        canopy_temp_c: 25.0,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeTimelineItem({
        id: "tl-phase",
        entry_id: "tl-phase",
        tags: ["phase_change"],
        content: "",
        timestamp_utc: phaseTwoIso,
        phase: "late_veg",
        phase_label: "Late Veg",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeTimelineItem({
        id: "tl-bad-date",
        entry_id: "tl-bad-date",
        timestamp_utc: "garbage",
      }),
      makeTimelineItem({
        id: "tl-fallback-date",
        entry_id: "tl-fallback-date",
        timestamp_utc: "2026-88-88 bad",
        canopy_temp_c: null,
        canopy_rh_pct: 55,
        leaf_vpd_kpa: 1.2,
      }),
    ];

    const model = buildMacroTimeline(run, phases, snapshots, timeline);
    expect(model.startMs).toBe(Date.parse(startIso));
    expect(model.endMs).toBe(Date.parse(milestoneIso));
    expect(model.startDateKey).toBe("2026-06-01");
    expect(model.endDateKey).toBe("2026-06-18");
    expect(model.totalDays).toBe(17);
    expect(model.segments.map((s) => ({ phase: s.phase, label: s.phaseLabel }))).toEqual([
      { phase: "early_veg", label: "Early Veg" },
      { phase: "late_veg", label: "late_veg" },
    ]);
    expect(model.segments[0].widthPct + model.segments[1].widthPct).toBeCloseTo(100, 5);

    const day3 = requireDefined(model.daysByDate.get("2026-06-03"), "day 2026-06-03");
    expect(day3.photoCount).toBe(2);
    expect(day3.noteCount).toBe(0);
    expect(day3.runDay).toBe(3);
    expect(day3.phase).toBe("early_veg");

    const day10 = requireDefined(model.daysByDate.get("2026-06-10"), "day 2026-06-10");
    expect(day10.hasPhaseChange).toBe(true);
    expect(day10.noteCount).toBe(1);
    expect(day10.climateSummary).toBeNull();

    const day18 = requireDefined(model.daysByDate.get("2026-06-18"), "day 2026-06-18");
    expect(day18.noteCount).toBe(1);
    expect(day18.hasMilestone).toBe(true);
    expect(day18.positionPct).toBe(98);
    expect(day18.climateSummary).toEqual({
      sampleCount: 1,
      tempMin: 25,
      tempAvg: 25,
      tempMax: 25,
      rhMin: null,
      rhAvg: null,
      rhMax: null,
      vpdMin: null,
      vpdAvg: null,
      vpdMax: null,
    });

    const fallbackDay = requireDefined(model.daysByDate.get("2026-88-88"), "day 2026-88-88");
    expect(fallbackDay.climateSummary).toEqual({
      sampleCount: 1,
      tempMin: null,
      tempAvg: null,
      tempMax: null,
      rhMin: 55,
      rhAvg: 55,
      rhMax: 55,
      vpdMin: 1.2,
      vpdAvg: 1.2,
      vpdMax: 1.2,
    });
  });

  it("deduplicates daily climate samples across snapshots and timeline entries without dropping real readings", () => {
    const run = makeRun({
      started_at: localIso(2026, 6, 1, 12, 0),
      finished_at: localIso(2026, 6, 10, 12, 0),
      status: "completed",
    });
    const snapshots: JournalSnapshotItem[] = [
      makeSnapshot({
        entry_id: "snap-a",
        captured_at: localIso(2026, 6, 3, 18, 0),
        file_path: "snap-a.jpg",
        canopy_temp_c: 26.0,
        canopy_rh_pct: 58,
        leaf_vpd_kpa: 1.3,
      }),
      makeSnapshot({
        entry_id: "snap-b",
        captured_at: localIso(2026, 6, 3, 8, 0),
        file_path: "snap-b.jpg",
        canopy_temp_c: 22.0,
        canopy_rh_pct: 66,
        leaf_vpd_kpa: 0.9,
      }),
      makeSnapshot({
        // Null-climate snapshot must not register a dedup key that blocks a real reading.
        entry_id: "snap-null-climate",
        captured_at: localIso(2026, 6, 4, 10, 0),
        file_path: "snap-null.jpg",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];
    const timeline: JournalTimelineItem[] = [
      makeTimelineItem({
        // Duplicate of snap-a via file_path -> temp 99 must be ignored.
        id: "tl-dup-snap",
        entry_id: "tl-dup-snap",
        tags: ["snapshot"],
        content: "",
        timestamp_utc: localIso(2026, 6, 3, 18, 0),
        media: [makeJournalMediaItem({ file_path: "snap-a.jpg" })],
        canopy_temp_c: 99,
      }),
      makeTimelineItem({
        id: "tl-unique-snap",
        entry_id: "tl-unique-snap",
        tags: ["snapshot"],
        content: "",
        timestamp_utc: localIso(2026, 6, 3, 19, 0),
        media: [makeJournalMediaItem({ file_path: "snap-extra.jpg" })],
        canopy_temp_c: 24.0,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeTimelineItem({
        // Same entry_id as snap-null-climate, carrying real temp -> must be counted.
        id: "snap-null-climate",
        entry_id: "snap-null-climate",
        tags: ["note"],
        content: "Real climate reading",
        timestamp_utc: localIso(2026, 6, 4, 10, 0),
        canopy_temp_c: 23.5,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];

    const model = buildMacroTimeline(run, [], snapshots, timeline);
    const day3 = requireDefined(model.daysByDate.get("2026-06-03"), "day 2026-06-03");
    expect(day3.climateSummary).toEqual({
      sampleCount: 3,
      tempMin: 22,
      tempAvg: 24,
      tempMax: 26,
      rhMin: 58,
      rhAvg: 62,
      rhMax: 66,
      vpdMin: 0.9,
      vpdAvg: 1.1,
      vpdMax: 1.3,
    });
    const day4 = requireDefined(model.daysByDate.get("2026-06-04"), "day 2026-06-04");
    expect(day4.climateSummary?.tempAvg).toBe(23.5);
  });

  it("handles sparse runs, active_phase fallback, >8 phase width floors, and ongoing 1-based duration", () => {
    const nowMs = Date.parse("2026-07-01T12:00:00.000Z");

    const emptyModel = buildMacroTimeline(
      makeRun({
        status: "completed",
        started_at: null,
        finished_at: null,
        active_phase: null,
        active_phase_label: null,
        total_days: 0,
      }),
      undefined,
      undefined,
      undefined,
      nowMs,
    );
    expect(emptyModel.segments).toEqual([]);
    expect(emptyModel.days).toEqual([]);
    expect(emptyModel.endMs).toBe(nowMs);
    expect(emptyModel.startMs).toBe(nowMs - 86_400_000);
    expect(emptyModel.totalDays).toBe(1);

    const activeFallback = buildMacroTimeline(
      makeRun({
        status: "active",
        started_at: null,
        finished_at: null,
        active_phase: "stretch",
        active_phase_label: null,
        total_days: 5,
      }),
      [],
      [],
      [makeTimelineItem({ timestamp_utc: "2026-06-28T12:00:00.000Z" })],
      nowMs,
    );
    expect(activeFallback.segments).toHaveLength(1);
    expect(activeFallback.segments[0]).toMatchObject({
      phase: "stretch",
      phaseLabel: "stretch",
      durationDays: 5,
      startPct: 0,
      widthPct: 100,
    });

    // >8 phases apply the 3% minimum width floor and normalize total width to 100%.
    const ninePhases: JournalPhaseSegment[] = Array.from({ length: 9 }, (_, i) => ({
      phase: i === 8 ? "curing" : "early_veg",
      phase_label: `Phase ${i + 1}`,
      started_at:
        i === 0 ? "invalid-start" : `2026-06-${String(i + 1).padStart(2, "0")}T12:00:00.000Z`,
      ended_at: i === 0 ? "invalid-end" : `2026-06-${String(i + 2).padStart(2, "0")}T12:00:00.000Z`,
      duration_days: i === 0 ? null : 1,
    }));
    const manyPhasesModel = buildMacroTimeline(
      makeRun({
        status: "completed",
        started_at: null,
        finished_at: null,
        total_days: 10,
      }),
      ninePhases,
      [],
      [],
      nowMs,
    );
    expect(manyPhasesModel.segments).toHaveLength(9);
    const totalWidth = manyPhasesModel.segments.reduce((s, seg) => s + seg.widthPct, 0);
    expect(totalWidth).toBeCloseTo(100, 5);

    // Ongoing open phase uses 1-based day calculation matching backend phase_day/run_day.
    const ongoing = buildMacroTimeline(
      makeRun({
        run_id: "r-ongoing",
        active_phase: "late_flower",
        active_phase_label: "Late Flower",
        started_at: "2026-11-14T18:00:00Z",
        finished_at: null,
        total_days: 35,
      }),
      [
        {
          phase: "late_flower",
          phase_label: "Late Flower",
          started_at: "2026-11-14T18:00:00Z",
          ended_at: null,
          duration_days: null,
        },
      ],
      [],
      [],
      Date.parse("2026-12-18T18:30:00Z"),
    );
    expect(ongoing.segments[0].durationDays).toBe(35);
  });

  it("adopts explicit backend run_day over estimated phase run_day and sorts corrupt phase timestamps first", () => {
    const dayIso = localIso(2026, 6, 10, 10, 0);
    const model = buildMacroTimeline(
      makeRun({
        started_at: localIso(2026, 6, 1, 12, 0),
        finished_at: localIso(2026, 6, 20, 12, 0),
        total_days: 20,
      }),
      [
        {
          phase: "early_veg",
          phase_label: "Early Veg",
          started_at: "not-a-date",
          ended_at: null,
          duration_days: 5,
        },
        {
          phase: "late_veg",
          phase_label: "Late Veg",
          started_at: localIso(2026, 6, 10, 8, 0),
          ended_at: null,
          duration_days: 10,
        },
      ],
      [],
      [
        makeTimelineItem({
          id: "phase-1",
          entry_id: "phase-1",
          timestamp_utc: localIso(2026, 6, 10, 8, 0),
          run_day: 0,
          phase: "late_veg",
          phase_label: "Late Veg",
          phase_day: 1,
          tags: ["phase_change"],
          content: "",
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
        }),
        makeTimelineItem({
          id: "journal-1",
          entry_id: "j1",
          timestamp_utc: dayIso,
          run_day: 12,
          phase: "late_veg",
          phase_label: "Late Veg",
          phase_day: 1,
          tags: ["note"],
          content: "Explicit day 12",
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
        }),
      ],
    );
    expect(model.segments.map((s) => s.phase)).toEqual(["early_veg", "late_veg"]);
    expect(model.daysByDate.get("2026-06-10")?.runDay).toBe(12);
  });

  it("builds Monday-first calendar grids with blanks, leap years, run bounds, and invalid-input guards", () => {
    const model = buildMacroTimeline(
      makeRun({
        started_at: localIso(2026, 6, 5, 12, 0),
        finished_at: localIso(2026, 6, 20, 12, 0),
      }),
      [],
      [makeSnapshot({ captured_at: localIso(2026, 6, 10, 12, 0) })],
      [],
    );

    // June 2026 starts on Monday (0 leading blanks, 30 days, 5 trailing blanks = 35 cells).
    const june = buildCalendarMonthGrid(2026, 5, model.daysByDate, "2026-06-05", "2026-06-20");
    expect(june).toHaveLength(35);
    expect(june[0]).toEqual({
      dateKey: "2026-06-01",
      dayNum: 1,
      inRunRange: false,
      bucket: null,
    });
    expect(june[4]).toEqual({
      dateKey: "2026-06-05",
      dayNum: 5,
      inRunRange: true,
      bucket: null,
    });
    expect(june[9].dateKey).toBe("2026-06-10");
    expect(june[9].bucket?.photoCount).toBe(1);
    expect(june[20]).toEqual({
      dateKey: "2026-06-21",
      dayNum: 21,
      inRunRange: false,
      bucket: null,
    });
    expect(june.slice(30).every((c) => c.dateKey === null && c.dayNum === null)).toBe(true);

    // November 2026 starts on Sunday (6 leading blanks).
    const nov = buildCalendarMonthGrid(2026, 10, new Map(), "", "");
    expect(nov.slice(0, 6).every((c) => c.dateKey === null && !c.inRunRange)).toBe(true);
    expect(nov[6]).toEqual({
      dateKey: "2026-11-01",
      dayNum: 1,
      inRunRange: true,
      bucket: null,
    });

    // February 2027 starts on Monday with 28 days (exact 28 cells, 0 blanks).
    const feb2027 = buildCalendarMonthGrid(2027, 1, new Map(), "", "");
    expect(feb2027).toHaveLength(28);
    expect(feb2027[0].dayNum).toBe(1);
    expect(feb2027[27].dayNum).toBe(28);

    // Leap year February 2028 contains Feb 29.
    const feb2028 = buildCalendarMonthGrid(2028, 1, new Map(), "", "");
    expect(feb2028.some((c) => c.dateKey === "2028-02-29" && c.dayNum === 29)).toBe(true);

    // Non-finite year or month returns an empty grid safely.
    expect(buildCalendarMonthGrid(Number.NaN, 5, new Map(), "", "")).toEqual([]);
    expect(buildCalendarMonthGrid(2026, Number.POSITIVE_INFINITY, new Map(), "", "")).toEqual([]);
  });

  it("identifies compact phase_change entries only when free of media, rich/multiline content, trichomes, and extra tags", () => {
    expect(
      isCompactPhaseChangeEntry(makeTimelineItem({ tags: ["phase_change"], content: "" })),
    ).toBe(true);
    expect(
      isCompactPhaseChangeEntry(makeTimelineItem({ tags: ["  PHASE_CHANGE "], content: "Flip" })),
    ).toBe(true);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
          title: "Flip to 12/12",
          content: "Extended markdown",
        }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({ tags: ["phase_change"], content: "Line 1\nLine 2" }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({ tags: ["phase_change"], media: [makeJournalMediaItem()] }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
          trichome_reading: { clear_pct: 0, cloudy_pct: 90, amber_pct: 10 },
        }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(makeTimelineItem({ tags: ["phase_change", "milestone"] })),
    ).toBe(false);
  });

  it("groups timeline items into contiguous phase sections with folded headers and exact EN/DE date ranges", () => {
    const run = makeRun({ status: "active", active_phase: "early_flower" });
    const phases: JournalPhaseSegment[] = [
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: localIso(2026, 6, 1, 8, 0),
        ended_at: localIso(2026, 6, 8, 8, 0),
        duration_days: 7,
      },
      {
        phase: "early_flower",
        phase_label: "Early Flower",
        started_at: localIso(2026, 6, 8, 8, 0),
        ended_at: null,
        duration_days: 6,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: localIso(2026, 6, 15, 8, 0),
        ended_at: localIso(2026, 6, 15, 18, 0),
        duration_days: 1,
      },
    ];
    const items: JournalTimelineItem[] = [
      makeTimelineItem({
        entry_id: "ef-note",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: localIso(2026, 6, 12, 10, 0),
        tags: ["note"],
        content: "Flower note",
      }),
      makeTimelineItem({
        entry_id: "ef-phase-bare",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: localIso(2026, 6, 8, 8, 0),
        tags: ["phase_change"],
        content: "",
      }),
      makeTimelineItem({
        entry_id: "ef-phase-rich",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: localIso(2026, 6, 8, 9, 0),
        tags: ["phase_change"],
        title: "With body",
        content: "Extended markdown",
      }),
      makeTimelineItem({
        entry_id: "ev-phase-bare",
        phase: "early_veg",
        phase_label: "",
        timestamp_utc: localIso(2026, 6, 1, 8, 0),
        tags: ["phase_change"],
        content: "",
      }),
      makeTimelineItem({
        entry_id: "ev-note",
        phase: "early_veg",
        phase_label: "Early Veg",
        timestamp_utc: localIso(2026, 6, 3, 10, 0),
        tags: ["note"],
        content: "Veg note",
      }),
      makeTimelineItem({
        entry_id: "orphan-phase",
        phase: "unknown_phase",
        phase_label: "Unknown",
        timestamp_utc: localIso(2026, 6, 16, 10, 0),
        tags: ["phase_change"],
        content: "",
      }),
    ];

    const macro = buildMacroTimeline(
      run,
      phases,
      [],
      items,
      Date.parse(localIso(2026, 6, 14, 12, 0)),
    );

    const groupsEn = groupTimelineByPhase(items, macro, run, "en", "ongoing");
    expect(groupsEn).toHaveLength(3);
    expect(groupsEn[0]).toMatchObject({
      phase: "early_flower",
      isOngoing: true,
      dateRange: "ongoing",
    });
    expect(groupsEn[0].headerEntry?.entry_id).toBe("ef-phase-bare");
    expect(groupsEn[0].items.map((i) => i.entry_id)).toEqual(["ef-note", "ef-phase-rich"]);

    expect(groupsEn[1]).toMatchObject({
      phase: "early_veg",
      phaseLabel: "Early Veg",
      durationDays: 7,
      isOngoing: false,
      dateRange: "01 Jun – 08 Jun",
    });
    expect(groupsEn[1].headerEntry?.entry_id).toBe("ev-phase-bare");
    expect(groupsEn[1].items.map((i) => i.entry_id)).toEqual(["ev-note"]);

    expect(groupsEn[2]).toMatchObject({
      phase: "unknown_phase",
      durationDays: null,
      dateRange: "16 Jun",
    });

    // German DIN 5008 date range formatting for closed phase and same-day single date.
    const groupsDe = groupTimelineByPhase(items, macro, run, "de", "laufend");
    expect(groupsDe[0].dateRange).toBe("laufend");
    expect(groupsDe[1].dateRange).toBe("01. Juni – 08. Juni");
    expect(groupsDe[2].dateRange).toBe("16. Juni");

    // Same-day repeated segment renders a single date without dash and matches the last segment.
    const sameDayGroup = groupTimelineByPhase(
      [
        makeTimelineItem({
          entry_id: "late-ev",
          phase: "early_veg",
          phase_label: "Early Veg",
          timestamp_utc: localIso(2026, 6, 20, 10, 0),
        }),
      ],
      macro,
      run,
      "en",
      "ongoing",
    );
    expect(sameDayGroup[0].durationDays).toBe(1);
    expect(sameDayGroup[0].dateRange).toBe("15 Jun");
  });

  it("filters timeline items and snapshots across phase, date, NFC tags, camera, star, photo, and search", () => {
    const item = makeTimelineItem({
      entry_id: "e-match",
      phase: "early_flower",
      phase_label: "Early Flower",
      timestamp_utc: localIso(2026, 6, 14, 15, 0),
      tags: ["watering_feeding", "D\u00fcngung"],
      tag_labels: ["Watering", "Düngung"],
      title: "Top dressed bloom boost",
      content: "CalMag 1.5 ml/L",
      starred: true,
      media: [
        makeJournalMediaItem({
          camera_id: "Cam_Main",
          camera_label: "Canopy Overhead",
        }),
      ],
    });

    expect(matchesTimelineFilters(item, DEFAULT_JOURNAL_FILTERS)).toBe(true);
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, phase: "early_flower" }),
    ).toBe(true);
    expect(matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, phase: "late_veg" })).toBe(
      false,
    );
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-14" }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-13" }),
    ).toBe(false);
    // NFD decomposed "Du\u0308ngung" matches NFC "D\u00fcngung" tag case-insensitively.
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, tag: "  du\u0308ngung " }),
    ).toBe(true);
    expect(matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, tag: "ipm" })).toBe(false);
    expect(matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, photosOnly: true })).toBe(
      true,
    );
    expect(
      matchesTimelineFilters(makeTimelineItem({ media: [] }), {
        ...DEFAULT_JOURNAL_FILTERS,
        photosOnly: true,
      }),
    ).toBe(false);
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, cameraId: " cam_main " }),
    ).toBe(true);
    expect(matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, cameraId: "cam_side" })).toBe(
      false,
    );
    expect(matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true })).toBe(
      true,
    );
    expect(
      matchesTimelineFilters(item, {
        ...DEFAULT_JOURNAL_FILTERS,
        searchQuery: "bloom calmag overhead",
      }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(item, { ...DEFAULT_JOURNAL_FILTERS, searchQuery: "bloom missing" }),
    ).toBe(false);

    const snap = makeSnapshot({
      captured_at: localIso(2026, 6, 14, 15, 0),
      phase: "early_flower",
      phase_label: "Early Flower",
      run_day: 21,
      slot_key: "solar_noon",
      note: "Dense colas",
      camera_id: "Cam_Main",
      camera_label: "Overhead Cam",
      tags: ["milestone"],
      starred: true,
    });
    expect(matchesSnapshotFilters(snap, DEFAULT_JOURNAL_FILTERS)).toBe(true);
    expect(
      matchesSnapshotFilters(snap, {
        ...DEFAULT_JOURNAL_FILTERS,
        phase: "early_flower",
        dateKey: "2026-06-14",
        tag: "MILESTONE",
        cameraId: "cam_main",
        starredOnly: true,
        searchQuery: "21 overhead colas",
      }),
    ).toBe(true);
    expect(matchesSnapshotFilters(snap, { ...DEFAULT_JOURNAL_FILTERS, cameraId: "other" })).toBe(
      false,
    );
    expect(
      matchesSnapshotFilters(
        { ...snap, starred: false },
        { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true },
      ),
    ).toBe(false);
  });

  it("counts active filters accurately and clears only criteria blocking a target entry", () => {
    expect(countActiveFilters(DEFAULT_JOURNAL_FILTERS)).toBe(0);
    expect(
      countActiveFilters({
        dateKey: "  ",
        phase: " ",
        tag: "",
        cameraId: null,
        starredOnly: false,
        photosOnly: false,
        searchQuery: "   ",
      }),
    ).toBe(0);

    const allActive = {
      dateKey: "2026-06-14",
      phase: "early_flower",
      tag: "note",
      cameraId: "cam-a",
      starredOnly: true,
      photosOnly: true,
      searchQuery: "canopy",
    };
    expect(countActiveFilters(allActive)).toBe(7);

    const target = makeTimelineItem({
      phase: "early_flower",
      timestamp_utc: localIso(2026, 6, 15, 12, 0),
      tags: ["note"],
      content: "Different topic",
      starred: false,
      media: [],
    });
    // Preserves matching phase & tag while clearing blocking dateKey, cameraId, starredOnly, photosOnly, searchQuery.
    expect(clearFiltersBlockingItem(allActive, target)).toEqual({
      dateKey: null,
      phase: "early_flower",
      tag: "note",
      cameraId: null,
      starredOnly: false,
      photosOnly: false,
      searchQuery: "",
    });
  });
});

describe("journal/actions", () => {
  it("builds update_run_metadata payloads with trimming, decimal commas, clamping, and harvest bounds", async () => {
    const { hass, wsCalls } = createMockHass({ callService: null, payload: {} });

    await saveRunMetadataService(hass, "sensor.tent_status", "run-1", {
      runName: "  Winter Kraut  ",
      cultivar: "  Alpine Haze ",
      breeder: "  Kraut Labs ",
      geneticsType: "",
      plantCount: " 3.6 ",
      substrateNote: "  Coco ",
      dryYieldGrams: " -12.5 ",
      expectedHarvestDay: "63",
      harvestSlotPreference: "end_of_dark_period",
    });

    expect(wsCalls[0]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "update_run_metadata",
      target: { entity_id: "sensor.tent_status" },
      service_data: {
        run_id: "run-1",
        run_name: "Winter Kraut",
        cultivar: "Alpine Haze",
        breeder: "Kraut Labs",
        genetics_type: "photoperiod",
        substrate_note: "Coco",
        plant_count: 4,
        dry_yield_grams: 0,
        expected_harvest_day: 63,
        harvest_slot_preference: "end_of_dark_period",
      },
    });

    // Decimal comma, non-decimal tokens ("0x10", "1e2", "abc"), and low harvest day clamp (>= 21).
    await saveRunMetadataService(hass, "sensor.tent_status", "", {
      runName: "Auto Run",
      cultivar: "",
      breeder: "",
      geneticsType: "AUTOFLOWER",
      plantCount: "0x10",
      substrateNote: "",
      dryYieldGrams: "125,5",
      expectedHarvestDay: "10",
      harvestSlotPreference: "unknown_slot",
    });
    expect(wsCalls[1].service_data).toEqual({
      run_name: "Auto Run",
      cultivar: "",
      breeder: "",
      genetics_type: "autoflower",
      substrate_note: "",
      plant_count: 0,
      dry_yield_grams: 125.5,
      expected_harvest_day: 21,
      harvest_slot_preference: "any_time",
    });

    // Upper bounds clamp to 500 plants, 10_000 g, 240 days; non-positive harvest day clears to 0.
    await saveRunMetadataService(hass, "sensor.tent_status", "run-2", {
      runName: "",
      cultivar: "",
      breeder: "",
      geneticsType: "",
      plantCount: "9999",
      substrateNote: "",
      dryYieldGrams: "999999",
      expectedHarvestDay: "999",
      harvestSlotPreference: "any_time",
    });
    expect(wsCalls[2].service_data).toMatchObject({
      run_id: "run-2",
      plant_count: 500,
      dry_yield_grams: 10_000,
      expected_harvest_day: 240,
    });

    await saveRunMetadataService(hass, "sensor.tent_status", "run-2", {
      runName: "",
      cultivar: "",
      breeder: "",
      geneticsType: "",
      plantCount: "1e2",
      substrateNote: "",
      dryYieldGrams: "Infinity",
      expectedHarvestDay: "-5",
      harvestSlotPreference: "any_time",
    });
    expect(wsCalls[3].service_data).toMatchObject({
      plant_count: 0,
      dry_yield_grams: 0,
      expected_harvest_day: 0,
    });

    await expect(
      saveRunMetadataService(hass, "   ", "run-1", {
        runName: "",
        cultivar: "",
        breeder: "",
        geneticsType: "",
        plantCount: "",
        substrateNote: "",
        dryYieldGrams: "",
        expectedHarvestDay: "",
        harvestSlotPreference: "",
      }),
    ).rejects.toThrow("Missing entity_id.");
  });

  it("submits active live-capture, linked-photo, and rich-field journal entries across response shapes", async () => {
    const responses: unknown[] = [
      { response: { entry: { snapshot_status: "captured" } } },
      { entry: { snapshot_status: "none" } },
      { response: { entries: [{ snapshot_status: "blocked_dark" }] } },
      { response: { entry: { snapshot_status: "none" } } },
    ];
    let idx = 0;
    const { hass, wsCalls } = createMockHass({
      callService: null,
      callWS: () => responses[idx++],
    });

    // Live active run with capture mode and nested .response.entry payload.
    const liveCapture = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      content: "Fed nutrients",
      tags: ["WATERING_FEEDING"],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(liveCapture).toEqual({ snapshotStatus: "captured", isoTimestamp: null });
    expect(wsCalls[0]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "add_journal_entry",
      target: { entity_id: "sensor.tent" },
      return_response: true,
      service_data: {
        content: "Fed nutrients",
        tags: ["watering_feeding"],
        attach_snapshot: true,
      },
    });

    // Live active run without photo and flat .entry response.
    const liveNoPhoto = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      content: "Defoliated lowers",
      tags: ["defoliation"],
      noteTimestamp: "",
      photoMode: "none",
    });
    expect(liveNoPhoto).toEqual({ snapshotStatus: "none", isoTimestamp: null });
    expect(wsCalls[1].service_data).toEqual({
      content: "Defoliated lowers",
      tags: ["defoliation"],
      attach_snapshot: false,
    });

    // Explicit snapshotPaths suppress live capture and .entries[0] snapshot_status is extracted.
    const withLinkedPhoto = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      content: "Linked shot",
      tags: ["note"],
      noteTimestamp: "",
      photoMode: "capture",
      snapshotPaths: ["/run-1/a.jpg", "run-1/a.jpg"],
    });
    expect(withLinkedPhoto).toEqual({ snapshotStatus: "blocked_dark", isoTimestamp: null });
    expect(wsCalls[2].service_data).toEqual({
      content: "Linked shot",
      tags: ["note"],
      attach_snapshot: false,
      snapshot_paths: ["run-1/a.jpg"],
    });

    // Title, content, starred, and trichomeReading are trimmed and forwarded.
    await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      title: "  Top bud check  ",
      content: "  ## Details  ",
      tags: ["trichome_check"],
      starred: true,
      noteTimestamp: "",
      photoMode: "none",
      trichomeReading: { clear: 5, cloudy: 80, amber: 15 },
    });
    expect(wsCalls[3].service_data).toEqual({
      title: "Top bud check",
      content: "## Details",
      tags: ["trichome_check"],
      starred: true,
      attach_snapshot: false,
      trichome_clear_pct: 5,
      trichome_cloudy_pct: 80,
      trichome_amber_pct: 15,
    });
  });

  it("disables live capture for backdated and archived entries in addJournalEntryService", async () => {
    const responses: unknown[] = [undefined, {}];
    let idx = 0;
    const { hass, wsCalls } = createMockHass({
      callService: null,
      callWS: () => responses[idx++],
    });

    // Backdated entry disables photo attachment and emits exact local-to-UTC ISO timestamp.
    const expectedBackdatedIso = localIso(2026, 6, 14, 10, 30);
    const backdated = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      content: "Backdated note",
      tags: ["note"],
      noteTimestamp: "2026-06-14T10:30",
      photoMode: "capture",
    });
    expect(backdated).toEqual({ snapshotStatus: "", isoTimestamp: expectedBackdatedIso });
    expect(wsCalls[0].service_data).toEqual({
      content: "Backdated note",
      tags: ["note"],
      attach_snapshot: false,
      timestamp: expectedBackdatedIso,
    });

    // Archived run attaches run_id and disables photo capture.
    const archived = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-old",
      isArchivedRun: true,
      content: "Post-harvest note",
      tags: ["milestone"],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(archived).toEqual({ snapshotStatus: "", isoTimestamp: null });
    expect(wsCalls[1].service_data).toEqual({
      content: "Post-harvest note",
      tags: ["milestone"],
      attach_snapshot: false,
      run_id: "run-old",
    });
  });

  it("rejects invalid addJournalEntryService inputs and supports callService fallback", async () => {
    const { hass } = createMockHass({ callService: null, payload: {} });

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "current",
        isArchivedRun: true,
        content: "Note",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Archived journal entry requires an archived run_id.");

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "run-1",
        isArchivedRun: false,
        content: "   ",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Journal entry must include title, content, photo, or trichome reading.");

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "run-1",
        isArchivedRun: false,
        content: "Bad photo",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
        snapshotPaths: ["../secret.jpg"],
      }),
    ).rejects.toThrow("Invalid snapshot path: ../secret.jpg");

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "run-1",
        isArchivedRun: false,
        content: "Bad trichomes",
        tags: ["trichome_check"],
        noteTimestamp: "",
        photoMode: "none",
        trichomeReading: { clear: 10, cloudy: 70, amber: 10 },
      }),
    ).rejects.toThrow("Invalid trichome reading");

    await expect(
      addJournalEntryService(hass, "sensor.tent", {
        runId: "run-1",
        isArchivedRun: false,
        content: "Bad date",
        tags: ["note"],
        noteTimestamp: "2026-02-31T10:00",
        photoMode: "none",
      }),
    ).rejects.toThrow("Invalid journal timestamp: 2026-02-31T10:00");

    // Falls back to callService when callWS is unavailable, and throws localized error if neither exists.
    const fallbackHass = createMockHass({
      language: "de",
      callService: async () => ({ entry: { snapshot_status: "captured" } }),
    });
    Reflect.deleteProperty(fallbackHass.hass, "callWS");
    const fallbackRes = await addJournalEntryService(fallbackHass.hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      content: "Via callService",
      tags: ["note"],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(fallbackRes).toEqual({ snapshotStatus: "captured", isoTimestamp: null });
    expect(fallbackHass.serviceCalls).toHaveLength(1);

    Reflect.deleteProperty(fallbackHass.hass, "callService");
    await expect(
      addJournalEntryService(fallbackHass.hass, "sensor.tent", {
        runId: "run-1",
        isArchivedRun: false,
        content: "No transport",
        tags: ["note"],
        noteTimestamp: "",
        photoMode: "none",
      }),
    ).rejects.toThrow("Home-Assistant-Diensttransport nicht verfügbar.");
  });

  it("updates journal entries with timestamp diffing, trichome updates/clears, and scoped exclusions", async () => {
    const { hass, wsCalls } = createMockHass({ callService: null, payload: {} });

    // Edited timestamp differs from initialTimestampLocal -> sends exact ISO string.
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      makeEditDraft({
        entryId: "e-1",
        tags: ["training"],
        title: "  LST Day 14  ",
        content: "  Notes  ",
        timestampLocal: "2026-06-14T09:15",
        initialTimestampLocal: "2026-06-14T09:00",
        snapshotPaths: ["run-1/a.jpg"],
        mediaTimelapseExclusions: { "run-1/a.jpg": true, "run-1/unlinked.jpg": true },
      }),
      "  Trimmed LST note  ",
    );
    expect(wsCalls[0]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "update_journal_entry",
      target: { entity_id: "sensor.tent" },
      service_data: {
        entry_id: "e-1",
        run_id: "run-1",
        title: "LST Day 14",
        content: "Trimmed LST note",
        tags: ["training"],
        snapshot_paths: ["run-1/a.jpg"],
        media_exclude_from_timelapse: { "run-1/a.jpg": true },
        timestamp: localIso(2026, 6, 14, 9, 15),
      },
    });

    // Untouched timestamp is omitted to preserve sub-minute seconds & climate; cleared trichomes send nulls.
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      makeEditDraft({
        entryId: "e-2",
        title: "",
        timestampLocal: "2026-06-14T09:15",
        initialTimestampLocal: "2026-06-14T09:15",
        hadTrichomeReading: true,
        showTrichomes: false,
      }),
      "No timestamp edit",
    );
    expect(wsCalls[1].service_data).toEqual({
      entry_id: "e-2",
      run_id: "run-1",
      title: null,
      content: "No timestamp edit",
      tags: ["note"],
      snapshot_paths: [],
      trichome_clear_pct: null,
      trichome_cloudy_pct: null,
      trichome_amber_pct: null,
    });

    // Valid trichome draft updates percentages; invalid draft rejects before calling WS.
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      makeEditDraft({
        entryId: "e-3",
        tags: ["trichome_check"],
        trichomeClear: "0",
        trichomeCloudy: "75",
        trichomeAmber: "25",
        hadTrichomeReading: true,
        showTrichomes: true,
      }),
      "Updated check",
    );
    expect(wsCalls[2].service_data).toMatchObject({
      entry_id: "e-3",
      trichome_clear_pct: 0,
      trichome_cloudy_pct: 75,
      trichome_amber_pct: 25,
    });

    await expect(
      updateJournalEntryService(
        hass,
        "sensor.tent",
        "run-1",
        makeEditDraft({
          entryId: "e-4",
          trichomeClear: "20",
          trichomeCloudy: "20",
          trichomeAmber: "20",
          showTrichomes: true,
        }),
        "Invalid trichomes",
      ),
    ).rejects.toThrow("Invalid trichome reading");
  });

  it("patches, deletes, and captures snapshots with allow_dark=false and error propagation", async () => {
    let failNext = false;
    const { hass, wsCalls } = createMockHass({
      callService: null,
      callWS: () => {
        if (failNext) {
          failNext = false;
          throw new Error("WS failed");
        }
        return {};
      },
    });

    // Empty patch is a no-op and does not invoke WS.
    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {});
    expect(wsCalls).toHaveLength(0);

    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {
      content: "  Updated  ",
      starred: true,
      snapshotPaths: ["a.jpg"],
      mediaExcludeFromTimelapse: { "a.jpg": true },
    });
    expect(wsCalls[0]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "update_journal_entry",
      target: { entity_id: "sensor.tent" },
      service_data: {
        entry_id: "e-1",
        run_id: "run-1",
        content: "Updated",
        starred: true,
        snapshot_paths: ["a.jpg"],
        media_exclude_from_timelapse: { "a.jpg": true },
      },
    });

    await deleteJournalEntryService(hass, "sensor.tent", "run-1", "e-1");
    expect(wsCalls[1]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "delete_journal_entry",
      target: { entity_id: "sensor.tent" },
      service_data: { entry_id: "e-1", run_id: "run-1" },
    });

    // Manual UI captures must always pass allow_dark: false to honor the flowering dark guard.
    await captureSnapshotService(hass, "sensor.tent");
    expect(wsCalls[2]).toEqual({
      type: "call_service",
      domain: "kraut_control",
      service: "capture_snapshot",
      target: { entity_id: "sensor.tent" },
      service_data: { allow_dark: false },
    });

    await captureSnapshotService(hass, "sensor.tent", " camera.side ");
    expect(wsCalls[3].service_data).toEqual({
      allow_dark: false,
      camera_entity_id: "camera.side",
    });

    failNext = true;
    await expect(captureSnapshotService(hass, "sensor.tent")).rejects.toThrow("WS failed");
  });
});

describe("journal/media_loader", () => {
  afterEach(() => {
    FakeIntersectionObserver.instances = [];
  });

  it("falls back to eager hydration without IntersectionObserver and manages blob lifecycle", async () => {
    const urls = stubObjectUrls("blob:mock-");
    const fetchWithAuth = vi.fn(async () => makeImageResponse("img"));
    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    // Guards when disconnected or fallback omitted.
    state.connected = false;
    loader.observeElements(() => ["/media/skip.jpg"]);
    expect(fetchWithAuth).not.toHaveBeenCalled();

    state.connected = true;
    loader.observeElements();
    expect(fetchWithAuth).not.toHaveBeenCalled();

    // Eager hydration deduplicates URLs and skips empty paths.
    loader.observeElements(() => ["/media/a.jpg", "", "/media/a.jpg", "/media/b.jpg"]);
    await settle();

    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(state.mediaUrls).toEqual({
      "/media/a.jpg": "blob:mock-1",
      "/media/b.jpg": "blob:mock-2",
    });

    // Fresh cache hit skips refetch.
    loader.enqueue("/media/a.jpg");
    await settle();
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);

    // Force refresh replaces existing blob URL and revokes the previous one.
    loader.enqueue("/media/a.jpg", { forceRefresh: true });
    await settle();
    expect(urls.revoked).toEqual(["blob:mock-1"]);
    expect(state.mediaUrls["/media/a.jpg"]).toBe("blob:mock-3");

    // Teardown revokes owned blob URLs while preserving externally replaced entries.
    state.mediaUrls["/media/b.jpg"] = "/external/override.jpg";
    loader.teardown();
    expect(urls.revoked).toEqual(["blob:mock-1", "blob:mock-2", "blob:mock-3"]);
    expect(state.mediaUrls).toEqual({ "/media/b.jpg": "/external/override.jpg" });

    // Second teardown with empty cache is an idempotent no-op.
    loader.teardown();
    expect(urls.revoked).toEqual(["blob:mock-1", "blob:mock-2", "blob:mock-3"]);
  });

  it("uses IntersectionObserver for lazy observation, path recycling, pruning, and disconnect", async () => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    stubObjectUrls("blob:io-");

    const fetchWithAuth = vi.fn(async () => makeImageResponse("x"));
    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    // Null shadowRoot returns cleanly after constructing observer.
    loader.observeElements();
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    const io = requireDefined(FakeIntersectionObserver.instances[0], "observer instance");
    expect(io.observedCalls).toEqual([]);

    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const img1 = document.createElement("img");
    img1.setAttribute("data-media-path", "/media/1.jpg");
    const imgEmpty = document.createElement("img");
    imgEmpty.setAttribute("data-media-path", "");
    shadow.append(img1, imgEmpty);
    state.shadowRoot = shadow;

    loader.observeElements();
    expect(io.observedCalls).toEqual([img1]);

    // Unchanged path does not re-observe.
    loader.observeElements();
    expect(io.observedCalls).toEqual([img1]);

    // Changing attribute unobserves then re-observes the recycled node.
    img1.setAttribute("data-media-path", "/media/2.jpg");
    loader.observeElements();
    expect(io.unobservedCalls).toEqual([img1]);
    expect(io.observedCalls).toEqual([img1, img1]);

    // Empty path is ignored; valid intersecting node enqueues authenticated fetch.
    io.trigger([
      { target: imgEmpty, isIntersecting: true },
      { target: img1, isIntersecting: true },
    ]);
    await settle();
    expect(fetchWithAuth).toHaveBeenCalledWith(
      "/media/2.jpg",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(state.mediaUrls["/media/2.jpg"]).toBe("blob:io-1");

    // Removing a visible node without an exit event prunes it cleanly on next observeElements.
    img1.remove();
    loader.observeElements();

    // ReactiveController hostDisconnected automatically tears down observer & URLs.
    loader.hostDisconnected();
    expect(io.disconnected).toBe(true);
    expect(state.mediaUrls).toEqual({});
  });

  it("enforces bounded concurrency, priority queue promotion, and single retry on image error", async () => {
    stubObjectUrls("blob:q-");

    const pending = new Map<string, Deferred<Response>>();
    const started: string[] = [];
    const fetchWithAuth = vi.fn((path: string) => {
      started.push(path);
      const deferred = createDeferred<Response>();
      pending.set(path, deferred);
      return deferred.promise;
    });

    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    loader.enqueue("");
    state.hass = null;
    loader.enqueue("/media/skip.jpg");
    state.hass = hass;

    for (let i = 1; i <= MAX_CONCURRENT_MEDIA_FETCHES + 2; i += 1) {
      loader.enqueue(`/media/p${i}.jpg`);
    }
    expect(started).toEqual(["/media/p1.jpg", "/media/p2.jpg", "/media/p3.jpg", "/media/p4.jpg"]);

    // In-flight and non-priority queued duplicates are ignored; priority promotes p6 ahead of p5.
    loader.enqueue("/media/p1.jpg");
    loader.enqueue("/media/p6.jpg");
    loader.enqueue("/media/p6.jpg", { priority: true });
    loader.enqueue("/media/p6.jpg", { priority: true });
    loader.enqueue("/media/urgent.jpg", { priority: true });

    requireDefined(pending.get("/media/p1.jpg"), "p1").resolve(makeImageResponse("p1"));
    await settle();
    expect(started[4]).toBe("/media/urgent.jpg");

    requireDefined(pending.get("/media/p2.jpg"), "p2").resolve(makeImageResponse("p2"));
    await settle();
    expect(started[5]).toBe("/media/p6.jpg");

    for (const key of ["/media/p3.jpg", "/media/p4.jpg", "/media/urgent.jpg", "/media/p6.jpg"]) {
      requireDefined(pending.get(key), key).resolve(makeImageResponse(key));
    }
    await settle();
    requireDefined(pending.get("/media/p5.jpg"), "p5").resolve(makeImageResponse("p5"));
    await settle();

    // onImageError guards and single-retry semantics.
    loader.onImageError(null);
    loader.onImageError(undefined);
    loader.onImageError("");

    const countBeforeError = started.length;
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 1);
    // Second error before recovery is suppressed.
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 1);

    // Once fetch succeeds, retry state clears so a future error can retry once more.
    requireDefined(pending.get("/media/p1.jpg"), "p1 retry 1").resolve(makeImageResponse("p1"));
    await settle();
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 2);
    requireDefined(pending.get("/media/p1.jpg"), "p1 retry 2").resolve(makeImageResponse("p1"));
    await settle();
  });

  it("evicts LRU cached blob URLs respecting protected and visible paths with visible-only fallback", async () => {
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
    const urls = stubObjectUrls("blob:lru-");

    const fetchWithAuth = vi.fn(async () => makeImageResponse("x"));
    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    state.protectedPath = "/media/0.jpg";
    const loader = new MediaLoaderController(state.host, state.options);

    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const visNodes: HTMLElement[] = [];
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS; i += 1) {
      const el = document.createElement("img");
      el.setAttribute("data-media-path", `/media/${i}.jpg`);
      shadow.append(el);
      visNodes.push(el);
    }
    state.shadowRoot = shadow;
    loader.observeElements();
    const io = requireDefined(FakeIntersectionObserver.instances[0], "observer instance");
    io.trigger([{ target: visNodes[1], isIntersecting: true }]);
    await settle();

    for (let i = 0; i < MAX_CACHED_OBJECT_URLS; i += 1) {
      loader.enqueue(`/media/${i}.jpg`);
      await settle();
    }
    const blobForMedia3 = state.mediaUrls["/media/3.jpg"];
    const blobForMedia1 = state.mediaUrls["/media/1.jpg"];

    // Touch /media/2.jpg so /media/3.jpg becomes the oldest non-protected, non-visible entry.
    loader.enqueue("/media/2.jpg");
    await settle();

    loader.enqueue("/media/64.jpg");
    await settle();
    expect(state.mediaUrls["/media/0.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/1.jpg"]).toBe(blobForMedia1);
    expect(state.mediaUrls["/media/2.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/3.jpg"]).toBeUndefined();
    expect(urls.revoked).toEqual([blobForMedia3]);

    // Marking all remaining cached entries visible (excluding already-evicted /media/3.jpg)
    // forces fallback eviction of the oldest non-protected visible entry (/media/1.jpg).
    io.trigger(
      visNodes.filter((_, idx) => idx !== 3).map((el) => ({ target: el, isIntersecting: true })),
    );
    const extraEl = document.createElement("img");
    extraEl.setAttribute("data-media-path", "/media/64.jpg");
    io.trigger([{ target: extraEl, isIntersecting: true }]);
    await settle();

    loader.enqueue("/media/65.jpg");
    await settle();
    expect(state.mediaUrls["/media/1.jpg"]).toBeUndefined();
    expect(urls.revoked).toEqual([blobForMedia3, blobForMedia1]);
    expect(state.mediaUrls["/media/0.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/65.jpg"]).toBeDefined();
  });

  it("supports signed URL fallback via callWS with TTL refresh, LRU cap, and teardown cleanup", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-14T12:00:00.000Z"));

    const signedQueue = ["/api/media/s1.jpg?authSig=abc", "/api/media/s1.jpg?authSig=def"];
    let signedIdx = 0;
    const { hass, wsCalls } = createMockHass({
      callWS: (msg) => {
        if (signedIdx < signedQueue.length) {
          return { path: signedQueue[signedIdx++] };
        }
        return { path: `${String(msg.path)}?authSig=sig` };
      },
    });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    loader.enqueue("/api/media/s1.jpg");
    await settle();
    expect(state.mediaUrls["/api/media/s1.jpg"]).toBe("/api/media/s1.jpg?authSig=abc");

    // Still fresh within 300s - 20s buffer -> no second callWS.
    loader.enqueue("/api/media/s1.jpg");
    await settle();
    expect(wsCalls).toHaveLength(1);

    // Advance past 280s refresh threshold -> refetches signed URL.
    vi.advanceTimersByTime(285_000);
    loader.enqueue("/api/media/s1.jpg");
    await settle();
    expect(wsCalls).toHaveLength(2);
    expect(state.mediaUrls["/api/media/s1.jpg"]).toBe("/api/media/s1.jpg?authSig=def");

    // Signed URL LRU cap bounds cache size to MAX_CACHED_OBJECT_URLS and teardown preserves external URLs.
    loader.teardown();
    state.mediaUrls = { "/external/keep.jpg": "/external/keep.jpg" };
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS + 3; i += 1) {
      loader.enqueue(`/signed/${i}.jpg`);
      await settle();
    }
    expect(Object.keys(state.mediaUrls).filter((k) => k.startsWith("/signed/"))).toHaveLength(
      MAX_CACHED_OBJECT_URLS,
    );
    loader.teardown();
    expect(state.mediaUrls).toEqual({ "/external/keep.jpg": "/external/keep.jpg" });
  });

  it("marks unsafe paths, HTTP/WS errors, non-image payloads, and missing transports as failed", async () => {
    const urls = stubObjectUrls("blob:err-");

    // Unsafe external or traversal paths are rejected without calling transport.
    const fetchWithAuth = vi.fn(async () => makeImageResponse("ok"));
    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    loader.enqueue("https://evil.example/a.jpg");
    loader.enqueue("/media/../secret.jpg");
    expect(fetchWithAuth).not.toHaveBeenCalled();
    expect(loader.hasFailed("https://evil.example/a.jpg")).toBe(true);
    expect(loader.hasFailed("/media/../secret.jpg")).toBe(true);

    // Non-OK response and active-content SVG response both fail cleanly.
    fetchWithAuth.mockResolvedValueOnce(new Response(null, { status: 404 }));
    loader.enqueue("/api/media/404.jpg");
    await settle();
    expect(loader.hasFailed("/api/media/404.jpg")).toBe(true);
    expect(state.mediaUrls["/api/media/404.jpg"]).toBeUndefined();

    fetchWithAuth.mockResolvedValueOnce(makeImageResponse("<svg/>", "image/svg+xml"));
    loader.enqueue("/api/media/xss.svg");
    await settle();
    expect(loader.hasFailed("/api/media/xss.svg")).toBe(true);

    // Missing URL.createObjectURL fails gracefully.
    Reflect.set(URL, "createObjectURL", undefined);
    fetchWithAuth.mockResolvedValueOnce(makeImageResponse("a"));
    loader.enqueue("/api/media/no-create.jpg");
    await settle();
    expect(loader.hasFailed("/api/media/no-create.jpg")).toBe(true);
    urls.restore();

    // Signed URL fallback failures (empty path, rejected WS) and missing transports.
    let rejectSigned = false;
    const signedMock = createMockHass({
      callWS: () => {
        if (rejectSigned) throw new Error("ws error");
        return { path: "" };
      },
    });
    state.hass = signedMock.hass;
    loader.enqueue("/api/media/empty.jpg");
    await settle();
    expect(loader.hasFailed("/api/media/empty.jpg")).toBe(true);

    rejectSigned = true;
    loader.enqueue("/api/media/err.jpg");
    await settle();
    expect(loader.hasFailed("/api/media/err.jpg")).toBe(true);

    // Hass with neither fetchWithAuth nor callWS fails cleanly.
    const bareHass = { ...signedMock.hass };
    Reflect.deleteProperty(bareHass, "callWS");
    Reflect.deleteProperty(bareHass, "fetchWithAuth");
    state.hass = bareHass;
    loader.enqueue("/api/media/none.jpg");
    await settle();
    expect(loader.hasFailed("/api/media/none.jpg")).toBe(true);

    // hydratePaths ignores nullish and empty entries.
    loader.hydratePaths([null, undefined, ""]);
  });

  it("aborts in-flight fetches on teardown and isolates stale generations from newer loads", async () => {
    const urls = stubObjectUrls("blob:race-");
    const signals: AbortSignal[] = [];
    const fetches: Array<Deferred<Response>> = [];
    const fetchWithAuth = vi.fn((_path: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      const d = createDeferred<Response>();
      fetches.push(d);
      return d.promise;
    });

    const { hass } = createMockHass({ fetchWithAuth });
    const state = createMediaHost(hass);
    const loader = new MediaLoaderController(state.host, state.options);

    // Start gen 0 fetch; teardown aborts signal; re-enqueue starts gen 1.
    loader.enqueue("/media/same.jpg");
    expect(signals[0]?.aborted).toBe(false);

    loader.teardown();
    expect(signals[0]?.aborted).toBe(true);

    loader.enqueue("/media/same.jpg");
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(signals[1]?.aborted).toBe(false);

    // Resolving stale gen 0 must NOT clear gen 1's in-flight guard or populate mediaUrls.
    fetches[0].resolve(makeImageResponse("stale"));
    await settle();
    loader.enqueue("/media/same.jpg");
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(state.mediaUrls["/media/same.jpg"]).toBeUndefined();

    fetches[1].resolve(makeImageResponse("fresh"));
    await settle();
    expect(state.mediaUrls["/media/same.jpg"]).toBe("blob:race-1");

    // Teardown right as URL.createObjectURL runs revokes both the prior cache entry and the new blob URL.
    urls.restore();
    const abortCreateUrls = stubObjectUrls(() => {
      loader.teardown();
      return "blob:aborted-after-create";
    });
    fetchWithAuth.mockResolvedValueOnce(makeImageResponse("x"));
    loader.enqueue("/api/media/abort-create.jpg");
    await settle();
    expect(abortCreateUrls.revoked).toEqual(["blob:race-1", "blob:aborted-after-create"]);
    expect(state.mediaUrls["/api/media/abort-create.jpg"]).toBeUndefined();

    // Teardown while signed-URL callWS is pending discards the stale signed URL.
    const pendingSigned = createDeferred<{ path: string }>();
    const delayedSigned = createMockHass({ callWS: () => pendingSigned.promise });
    state.hass = delayedSigned.hass;
    loader.enqueue("/api/media/abort-signed.jpg");
    loader.teardown();
    pendingSigned.resolve({ path: "/api/media/abort-signed.jpg?authSig=stale" });
    await settle();
    expect(state.mediaUrls["/api/media/abort-signed.jpg"]).toBeUndefined();

    // Hass disappearing between drain check and fetch exits cleanly without populating mediaUrls.
    let hassReads = 0;
    const volatileLoader = new MediaLoaderController(state.host, {
      getHass: () => {
        hassReads += 1;
        return hassReads <= 2 ? delayedSigned.hass : null;
      },
      getMediaUrls: () => state.mediaUrls,
      setMediaUrls: (u) => {
        state.mediaUrls = u;
      },
    });
    volatileLoader.enqueue("/api/media/vanished-hass.jpg");
    await settle();
    expect(state.mediaUrls["/api/media/vanished-hass.jpg"]).toBeUndefined();
  });
});
