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
  formatClimateContext,
  formatJournalTimestamp,
  formatRangeStat,
  normalizeTagInput,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  TAG_COLORS,
  tagColor,
  tagIcon,
  toggleTagInList,
} from "../src/cards/journal/formatters.ts";
import {
  buildCalendarMonthGrid,
  buildMacroTimeline,
  datetimeLocalToIso,
  formatCalendarMonthLabel,
  formatShortDate,
  groupTimelineByPhase,
  isCompactPhaseChangeEntry,
  isoToDatetimeLocal,
  PHASE_COLORS,
  phaseColor,
  toLocalDateKey,
} from "../src/cards/journal/timeline.ts";
import {
  type JournalMediaHost,
  JournalMediaLoader,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
} from "../src/controllers/media_loader.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalPhaseSegment,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  const run: Omit<JournalRunSummary, "selector"> = {
    run_id: "run-1",
    run_name: "Summer Kraut",
    status: "active",
    active_phase: "early_veg",
    active_phase_label: "Early Veg",
    genetics_type: "photoperiod",
    started_at: "2026-06-01T08:00:00.000Z",
    finished_at: null,
    total_days: 10,
    flower_days: 0,
    total_energy_kwh: 12.5,
    currency: "EUR",
    average_stability_score: 91,
    journal_count: 2,
    snapshot_count: 2,
    has_timelapse: false,
    timelapse_url: null,
    notes: null,
    ...overrides,
  };
  // Active runs use the unambiguous "current" selector, archived runs their run_id.
  return {
    ...run,
    selector: overrides.selector ?? (run.status === "active" ? "current" : run.run_id),
  };
}

function makeSnapshot(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return {
    entry_id: "tl-1",
    captured_at: "2026-06-03T12:00:00.000Z",
    file_path: "run-1/snap-1.jpg",
    image_url: "/api/kraut_control/media/snap-1.jpg",
    run_day: 3,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 3,
    slot_key: "noon",
    source: "camera",
    canopy_temp_c: 24.5,
    canopy_rh_pct: 62,
    leaf_vpd_kpa: 1.05,
    ...overrides,
  };
}

function makeTimelineItem(overrides: Partial<JournalTimelineItem> = {}): JournalTimelineItem {
  return {
    id: "tl-1",
    entry_id: "tl-1",
    timestamp_utc: "2026-06-03T14:00:00.000Z",
    run_day: 3,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 3,
    tags: ["note"],
    tag_labels: ["Note"],
    primary_tag: "note",
    primary_icon: "mdi:note-text-outline",
    text: "Healthy canopy",
    starred: false,
    media: [],
    canopy_temp_c: 25.0,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.15,
    ...overrides,
  };
}

function makePayload(overrides: Partial<JournalPayload> = {}): JournalPayload {
  return {
    found: true,
    language: "en",
    runs: [makeRun()],
    snapshots: [makeSnapshot()],
    timeline: [makeTimelineItem()],
    ...overrides,
  };
}

interface MockMediaHostState {
  hass: HomeAssistant | null;
  connected: boolean;
  shadowRoot: ShadowRoot | null;
  protectedPath: string | null;
  mediaUrls: Record<string, string>;
  host: JournalMediaHost;
}

function createMediaHost(hass: HomeAssistant | null): MockMediaHostState {
  const state: MockMediaHostState = {
    hass,
    connected: true,
    shadowRoot: null,
    protectedPath: null,
    mediaUrls: {},
    host: {
      getHass: () => state.hass,
      isConnected: () => state.connected,
      getShadowRoot: () => state.shadowRoot,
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

  trigger(entries: Array<{ target: Element; isIntersecting: boolean }>): void {
    const fakeEntries = entries.map((e) => ({
      target: e.target,
      isIntersecting: e.isIntersecting,
    })) as IntersectionObserverEntry[];
    this._cb(fakeEntries, this);
  }
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

describe("journal/formatters", () => {
  it("exports expected tag color palette and resolves MDI tag icons", () => {
    expect(TAG_COLORS.note).toBe("#607d8b");
    expect(TAG_COLORS.milestone).toBe("#d97706");
    expect(tagIcon("watering_feeding")).toBe("mdi:watering-can-outline");
    expect(tagIcon("note", "mdi:star")).toBe("mdi:star");
    expect(tagIcon("unknown_tag")).toBe("mdi:tag-outline");
    expect(tagIcon(null)).toBe("mdi:tag-outline");
    expect(tagColor("milestone")).toBe("#d97706");
    expect(tagColor("custom", true)).toBe("#00acc1");
    expect(tagColor("custom", false)).toBe("#607d8b");
    expect(tagColor(null, true)).toBe("#00acc1");
    // L6: Prototype keys must never resolve to inherited Object.prototype functions
    expect(tagIcon("constructor")).toBe("mdi:tag-outline");
    expect(tagIcon("toString")).toBe("mdi:tag-outline");
    expect(tagColor("constructor")).toBe("#607d8b");
    expect(tagColor("toString", true)).toBe("#00acc1");
  });

  it("normalizes, toggles, and appends tags with dedup, preset canonicalization, and 8-tag cap", () => {
    expect(normalizeTagInput("  Pheno   #1  ")).toBe("Pheno #1");
    expect(normalizeTagInput("x".repeat(50))).toHaveLength(32);

    expect(toggleTagInList(["note"], "   ")).toEqual(["note"]);
    expect(toggleTagInList(["note"], "NOTE")).toEqual([]);
    expect(toggleTagInList(["note"], "training")).toEqual(["note", "training"]);
    const eight = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
    expect(toggleTagInList(eight, "t9")).toEqual(eight);

    const presets = [
      { id: "note", label: "Notiz", icon: "mdi:note-text-outline" },
      { id: "watering_feeding", label: "Gießen / Düngen", icon: "mdi:water" },
    ];
    expect(addTagsToList(["note"], " , WATERING_FEEDING , note, Pheno-A ", presets)).toEqual([
      "note",
      "watering_feeding",
      "Pheno-A",
    ]);
    // L6: Localized preset labels canonicalize to preset.id instead of creating duplicate chips
    expect(addTagsToList([], "  Notiz , gießen / düngen , Notiz ", presets)).toEqual([
      "note",
      "watering_feeding",
    ]);
    expect(addTagsToList(eight.slice(0, 7), "a, b, c")).toEqual([...eight.slice(0, 7), "a"]);
  });

  it("classifies Lightbox photo removal modes for shared, keep-entry, and permanent deletion", () => {
    const sharedTimeline: JournalTimelineItem[] = [
      makeTimelineItem({
        entry_id: "snap-1",
        text: "",
        media: [
          {
            file_path: "run-1/shared.jpg",
            image_url: "/media/shared.jpg",
            captured_at: "2026-06-03T12:00:00Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
      }),
      makeTimelineItem({
        entry_id: "note-1",
        text: "Linked note",
        media: [
          {
            file_path: "run-1/shared.jpg",
            image_url: "/media/shared.jpg",
            captured_at: "2026-06-03T12:00:00Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
          {
            file_path: "run-1/only-on-note.jpg",
            image_url: "/media/only-on-note.jpg",
            captured_at: "2026-06-03T13:00:00Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
      }),
      makeTimelineItem({
        entry_id: "bare-1",
        tags: ["snapshot"],
        text: "",
        media: [
          {
            file_path: "run-1/bare.jpg",
            image_url: "/media/bare.jpg",
            captured_at: "2026-06-03T14:00:00Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
      }),
    ];
    expect(classifyPhotoRemoval(sharedTimeline, "snap-1", "run-1/shared.jpg")).toBe(
      "unlink_shared",
    );
    expect(classifyPhotoRemoval(sharedTimeline, "note-1", "run-1/shared.jpg")).toBe(
      "unlink_shared",
    );
    expect(classifyPhotoRemoval(sharedTimeline, "note-1", "run-1/only-on-note.jpg")).toBe(
      "delete_keep_entry",
    );
    expect(classifyPhotoRemoval(sharedTimeline, "bare-1", "run-1/bare.jpg")).toBe(
      "delete_permanent",
    );
    expect(classifyPhotoRemoval(sharedTimeline, "missing", "run-1/other.jpg")).toBe(
      "delete_permanent",
    );
    expect(classifyPhotoRemoval(sharedTimeline, null, null)).toBe("delete_permanent");
  });

  it("formats journal timestamps across locales and invalid inputs", () => {
    expect(formatJournalTimestamp(null, "en")).toBe("");
    expect(formatJournalTimestamp(undefined, "en")).toBe("");
    expect(formatJournalTimestamp("", "de")).toBe("");

    const en = formatJournalTimestamp("2026-06-14T18:30:00.000Z", "en");
    expect(en).toMatch(/Jun|14/);
    const fallbackLang = formatJournalTimestamp("2026-06-14T18:30:00.000Z", "");
    expect(fallbackLang).toBe(en);
    const de = formatJournalTimestamp("2026-06-14T18:30:00.000Z", "de");
    expect(de.length).toBeGreaterThan(0);

    expect(formatJournalTimestamp("not-a-timestampT12:34:56Z", "en")).toBe("not-a-timestamp ");
    expect(formatJournalTimestamp("2026-99-99T18:30:00Z", "en")).toBe("2026-99-99 18:30");

    // Unrecognized locale tag falls back safely to en-GB via resolveIntlLocale
    expect(formatJournalTimestamp("2026-06-14T18:30:00.000Z", "invalid___locale")).toBe(en);
  });

  it("formats climate context with full, partial, and non-finite inputs", () => {
    expect(
      formatClimateContext({
        canopy_temp_c: 24.54,
        canopy_rh_pct: 61.6,
        leaf_vpd_kpa: 1.054,
      }),
    ).toBe("24.5 °C · 62% RH · 1.05 kPa");
    expect(
      formatClimateContext(
        {
          canopy_temp_c: 24.54,
          canopy_rh_pct: 61.6,
          leaf_vpd_kpa: 1.054,
        },
        "de",
      ),
    ).toBe("24,5 °C · 62\u00a0% rF · 1,05 kPa");

    expect(formatClimateContext({ canopy_temp_c: 23.0, canopy_rh_pct: null })).toBe("23.0 °C");
    expect(
      formatClimateContext({
        canopy_temp_c: Number.NaN,
        canopy_rh_pct: Number.POSITIVE_INFINITY,
        leaf_vpd_kpa: undefined,
      }),
    ).toBe("");
    expect(formatClimateContext({})).toBe("");
  });

  it("formats range statistics for ranges, equal bounds, missing bounds, and decimals", () => {
    expect(formatRangeStat(20, null, 25, 1, " °C")).toBeNull();
    expect(formatRangeStat(22.1, 24.0, 26.2, 1, " °C")).toBe("22.1–26.2 °C (Ø 24.0 °C)");
    expect(formatRangeStat(22.1, 24.0, 26.2, 1, " °C", "de")).toBe("22,1–26,2 °C (Ø 24,0 °C)");
    expect(formatRangeStat(55.2, 60.4, 65.8, 0, "%")).toBe("55–66% (Ø 60%)");
    expect(formatRangeStat(24.01, 24.02, 24.04, 1, " °C")).toBe("24.0 °C");
    expect(formatRangeStat(null, 24.5, 26.0, 1, " °C")).toBe("24.5 °C");
    expect(formatRangeStat(22.0, 24.5, null, 1, " °C")).toBe("24.5 °C");
    expect(formatRangeStat(58.4, 58.2, 58.1, 0, "%")).toBe("58%");
  });

  it("parses optional trichome drafts for empty, valid, and invalid percentages", () => {
    expect(parseOptionalTrichomeDraft("", "  ", "")).toEqual({
      provided: false,
      valid: true,
      sum: 0,
      clear: 0,
      cloudy: 0,
      amber: 0,
    });
    expect(parseOptionalTrichomeDraft("10", "75", "15")).toEqual({
      provided: true,
      valid: true,
      sum: 100,
      clear: 10,
      cloudy: 75,
      amber: 15,
    });
    expect(parseOptionalTrichomeDraft("10", "70", "15")).toEqual({
      provided: true,
      valid: false,
      sum: 95,
      clear: 10,
      cloudy: 70,
      amber: 15,
    });
    expect(parseOptionalTrichomeDraft("10", "", "90").valid).toBe(false);
    expect(parseOptionalTrichomeDraft("10.5", "79.5", "10").valid).toBe(false);
    expect(parseOptionalTrichomeDraft("-5", "95", "10").valid).toBe(false);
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
    // Collapsed: 5 primary quick tags shown, 3 hidden
    const collapsed = partitionPresetTags(presets, ["note"], false);
    expect(collapsed.visiblePresets.map((t) => t.id)).toEqual([
      "note",
      "watering_feeding",
      "training",
      "defoliation",
      "trichome_check",
    ]);
    expect(collapsed.hiddenCount).toBe(3);

    // Selected overflow tag stays visible even when collapsed
    const withOverflowSelected = partitionPresetTags(presets, ["note", "ipm"], false);
    expect(withOverflowSelected.visiblePresets.map((t) => t.id)).toContain("ipm");
    expect(withOverflowSelected.hiddenCount).toBe(2);

    // Expanded: all presets shown
    const expanded = partitionPresetTags(presets, ["note"], true);
    expect(expanded.visiblePresets).toHaveLength(8);
    expect(expanded.hiddenCount).toBe(0);

    // <= 5 presets or custom preset IDs fallback
    expect(partitionPresetTags(presets.slice(0, 4), [], false).hiddenCount).toBe(0);
    const customOnly = Array.from({ length: 7 }, (_, i) => ({
      id: `custom_${i}`,
      label: `Custom ${i}`,
      icon: "mdi:tag",
    }));
    const fallback = partitionPresetTags(customOnly, [], false);
    expect(fallback.visiblePresets).toHaveLength(5);
    expect(fallback.hiddenCount).toBe(2);
  });
});

describe("journal/timeline", () => {
  it("resolves phase colors with fallback", () => {
    for (const [phase, color] of Object.entries(PHASE_COLORS)) {
      expect(phaseColor(phase)).toBe(color);
    }
    expect(phaseColor("unknown_phase")).toBe("#64748b");
    expect(phaseColor(null)).toBe("#64748b");
    expect(phaseColor(undefined)).toBe("#64748b");
  });

  it("converts timestamps to local date keys and datetime-local strings", () => {
    expect(toLocalDateKey(null)).toBe("");
    expect(toLocalDateKey("")).toBe("");
    expect(toLocalDateKey("2026-06-14T12:00:00.000Z")).toBe("2026-06-14");
    expect(toLocalDateKey("  2026-99-99 invalid")).toBe("2026-99-99");
    expect(toLocalDateKey("not-a-date")).toBe("");

    expect(isoToDatetimeLocal(null)).toBe("");
    expect(isoToDatetimeLocal("")).toBe("");
    expect(isoToDatetimeLocal("bad-iso")).toBe("");

    const iso = "2026-06-14T10:30:00.000Z";
    const local = isoToDatetimeLocal(iso);
    expect(local).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    const roundTripped = datetimeLocalToIso(local);
    expect(roundTripped).toBe(iso);

    expect(datetimeLocalToIso(null)).toBeNull();
    expect(datetimeLocalToIso("   ")).toBeNull();
    expect(datetimeLocalToIso("not-a-date")).toBeNull();
  });

  it("formats short dates and calendar month labels with locale fallbacks", () => {
    expect(formatShortDate("invalid-key", "en")).toBe("invalid-key");
    const enShort = formatShortDate("2026-06-14", "en");
    expect(enShort).toMatch(/Jun|14/);
    expect(formatShortDate("2026-06-14", "")).toBe(enShort);
    expect(formatShortDate("2026-06-14", "invalid___locale")).toBe(enShort);

    const enMonth = formatCalendarMonthLabel(2026, 5, "en");
    expect(enMonth).toMatch(/June.*2026/);
    expect(formatCalendarMonthLabel(2026, 5, "")).toBe(enMonth);
    expect(formatCalendarMonthLabel(2026, 5, "invalid___locale")).toBe(enMonth);
  });

  it("builds a macro timeline with unsorted phases, deduplicated climate stats, and event markers", () => {
    const run = makeRun({
      started_at: "2026-06-05T00:00:00.000Z",
      finished_at: "2026-06-15T00:00:00.000Z",
      status: "completed",
      total_days: 0,
    });
    const phases: JournalPhaseSegment[] = [
      {
        phase: "late_veg",
        phase_label: "",
        started_at: "2026-06-10T00:00:00.000Z",
        ended_at: null,
        duration_days: null,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: "2026-06-01T00:00:00.000Z", // earlier than run.started_at -> expands startMs
        ended_at: null, // derives end from next phase
        duration_days: 9,
      },
    ];
    const snapshots: JournalSnapshotItem[] = [
      makeSnapshot({
        entry_id: "snap-a",
        captured_at: "2026-06-03T18:00:00.000Z",
        file_path: "snap-a.jpg",
        run_day: 0, // derives runDay from startMs
        phase: "",
        phase_label: "",
        canopy_temp_c: 26.0,
        canopy_rh_pct: 58,
        leaf_vpd_kpa: 1.3,
      }),
      makeSnapshot({
        // Earlier timestamp on same day updates firstTsMs and backfills empty phase
        entry_id: "snap-b",
        captured_at: "2026-06-03T08:00:00.000Z",
        file_path: "snap-b.jpg",
        run_day: 3,
        phase: "early_veg",
        phase_label: "Early Veg",
        canopy_temp_c: 22.0,
        canopy_rh_pct: 66,
        leaf_vpd_kpa: 0.9,
      }),
      makeSnapshot({
        entry_id: "snap-bad",
        captured_at: "not-valid-at-all",
        file_path: "snap-bad.jpg",
      }),
      makeSnapshot({
        entry_id: "snap-fallback",
        captured_at: "2026-99-99 invalid", // regex dateKey fallback with NaN tsMs
        file_path: "snap-fallback.jpg",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];
    const timeline: JournalTimelineItem[] = [
      makeTimelineItem({
        id: "tl-dup-snap",
        entry_id: "tl-dup-snap",
        tags: ["snapshot"],
        text: "",
        timestamp_utc: "2026-06-03T18:00:00.000Z",
        media: [
          {
            file_path: "snap-a.jpg",
            image_url: "/media/snap-a.jpg",
            captured_at: "2026-06-03T18:00:00.000Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
        canopy_temp_c: 99,
      }),
      makeTimelineItem({
        id: "tl-unique-snap",
        entry_id: "tl-unique-snap",
        tags: ["snapshot"],
        text: "",
        timestamp_utc: "2026-06-03T19:00:00.000Z",
        media: [
          {
            file_path: "snap-extra.jpg",
            image_url: "/media/snap-extra.jpg",
            captured_at: "2026-06-03T19:00:00.000Z",
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
        canopy_temp_c: 24.0,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeTimelineItem({
        id: "tl-milestone",
        entry_id: "tl-milestone",
        tags: ["milestone"],
        timestamp_utc: "2026-06-18T12:00:00.000Z", // later than run.finished_at -> expands endMs
        run_day: 18,
        canopy_temp_c: 25.0,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeTimelineItem({
        id: "tl-phase",
        entry_id: "tl-phase",
        tags: ["phase_change"],
        text: "",
        timestamp_utc: "2026-06-10T00:00:00.000Z",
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
    expect(model.startMs).toBe(Date.parse("2026-06-01T00:00:00.000Z"));
    expect(model.endMs).toBe(Date.parse("2026-06-18T12:00:00.000Z"));
    expect(model.totalDays).toBe(18);
    expect(model.segments).toHaveLength(2);
    expect(model.segments[0].phase).toBe("early_veg");
    expect(model.segments[1].phase).toBe("late_veg");
    expect(model.segments[1].phaseLabel).toBe("late_veg");
    expect(model.segments[0].widthPct + model.segments[1].widthPct).toBeCloseTo(100, 5);

    const day3 = model.daysByDate.get("2026-06-03")!;
    expect(day3.photoCount).toBe(2);
    expect(day3.phase).toBe("early_veg");
    expect(day3.climateSummary).not.toBeNull();
    // 26, 22, 24 (99 was deduped)
    expect(day3.climateSummary!.tempMin).toBe(22);
    expect(day3.climateSummary!.tempMax).toBe(26);
    expect(day3.climateSummary!.tempAvg).toBe(24);
    expect(day3.climateSummary!.rhMin).toBe(58);
    expect(day3.climateSummary!.rhMax).toBe(66);
    expect(day3.climateSummary!.vpdMin).toBe(0.9);
    expect(day3.climateSummary!.vpdMax).toBe(1.3);

    const day10 = model.daysByDate.get("2026-06-10")!;
    expect(day10.hasPhaseChange).toBe(true);
    expect(day10.climateSummary).toBeNull();

    const day18 = model.daysByDate.get("2026-06-18")!;
    expect(day18.noteCount).toBe(1);
    expect(day18.hasMilestone).toBe(true);
    expect(day18.positionPct).toBe(98);
    expect(day18.climateSummary?.rhAvg).toBeNull();
    expect(day18.climateSummary?.vpdAvg).toBeNull();

    const fallbackDay = model.daysByDate.get("2026-88-88")!;
    expect(fallbackDay.climateSummary?.tempAvg).toBeNull();
    expect(fallbackDay.climateSummary?.rhAvg).toBe(55);
  });

  it("handles sparse runs, missing metadata, >8 phases, and invalid phase dates", () => {
    const nowMs = Date.parse("2026-07-01T12:00:00.000Z");

    // Sparse completed run with no timestamps anywhere and no active_phase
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
    expect(emptyModel.segments).toHaveLength(0);
    expect(emptyModel.days).toHaveLength(0);
    expect(emptyModel.endMs).toBe(nowMs);
    expect(emptyModel.startMs).toBe(nowMs - 86_400_000);

    // Sparse run with active_phase fallback and no phase list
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
      [makeTimelineItem({ timestamp_utc: "2026-06-28T10:00:00.000Z" })],
      nowMs,
    );
    expect(activeFallback.segments).toHaveLength(1);
    expect(activeFallback.segments[0].phaseLabel).toBe("stretch");

    // Completed run: bounds from phase timestamps, >8 phases, and invalid phase dates
    const ninePhases: JournalPhaseSegment[] = Array.from({ length: 9 }, (_, i) => ({
      phase: i === 8 ? "curing" : "early_veg",
      phase_label: `Phase ${i + 1}`,
      started_at: i === 0 ? "invalid-start" : `2026-06-${String(i + 1).padStart(2, "0")}T00:00:00Z`,
      ended_at: i === 0 ? "invalid-end" : `2026-06-${String(i + 2).padStart(2, "0")}T00:00:00Z`,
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
  });

  it("builds Monday-first calendar month grids with leading/trailing blanks and run bounds", () => {
    const model = buildMacroTimeline(
      makeRun({ started_at: "2026-06-05T00:00:00.000Z", finished_at: "2026-06-20T00:00:00.000Z" }),
      [],
      [makeSnapshot({ captured_at: "2026-06-10T12:00:00.000Z" })],
      [],
    );

    // June 2026 starts on Monday (0 leading blanks, 30 days -> 5 trailing blanks = 35 cells)
    const june = buildCalendarMonthGrid(2026, 5, model.daysByDate, "2026-06-05", "2026-06-20");
    expect(june).toHaveLength(35);
    expect(june[0].dateKey).toBe("2026-06-01");
    expect(june[0].inRunRange).toBe(false);
    expect(june[4].dateKey).toBe("2026-06-05");
    expect(june[4].inRunRange).toBe(true);
    expect(june[9].bucket?.photoCount).toBe(1);
    expect(june[20].dateKey).toBe("2026-06-21");
    expect(june[20].inRunRange).toBe(false);
    expect(june[34].dateKey).toBeNull();

    // November 2026 starts on Sunday (6 leading blanks)
    const nov = buildCalendarMonthGrid(2026, 10, new Map(), "", "");
    expect(nov.slice(0, 6).every((c) => c.dateKey === null)).toBe(true);
    expect(nov[6].dateKey).toBe("2026-11-01");
    expect(nov[6].inRunRange).toBe(true);

    // February 2027 starts on Monday with 28 days (exact 28 cells, 0 leading & 0 trailing blanks)
    const feb2027 = buildCalendarMonthGrid(2027, 1, new Map(), "", "");
    expect(feb2027).toHaveLength(28);
    expect(feb2027[0].dayNum).toBe(1);
    expect(feb2027[27].dayNum).toBe(28);
  });

  it("groups timeline entries into contiguous phase sections and folds bare phase_change entries", () => {
    const run = makeRun({ status: "active", active_phase: "early_flower" });
    const phases: JournalPhaseSegment[] = [
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: "2026-06-01T08:00:00Z",
        ended_at: "2026-06-08T08:00:00Z",
        duration_days: 7,
      },
      {
        phase: "early_flower",
        phase_label: "Early Flower",
        started_at: "2026-06-08T08:00:00Z",
        ended_at: null,
        duration_days: 6,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: "2026-06-15T08:00:00Z",
        ended_at: "2026-06-15T18:00:00Z",
        duration_days: 1,
      },
    ];
    const items: JournalTimelineItem[] = [
      makeTimelineItem({
        entry_id: "ef-note",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: "2026-06-12T10:00:00Z",
        tags: ["note"],
        text: "Flower note",
      }),
      makeTimelineItem({
        entry_id: "ef-phase-bare",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: "2026-06-08T08:00:00Z",
        tags: ["phase_change"],
        text: "",
      }),
      makeTimelineItem({
        entry_id: "ef-phase-rich",
        phase: "early_flower",
        phase_label: "Early Flower",
        timestamp_utc: "2026-06-08T09:00:00Z",
        tags: ["phase_change"],
        text: "With body",
        body: "Extended markdown",
      }),
      makeTimelineItem({
        entry_id: "ev-phase-bare",
        phase: "early_veg",
        phase_label: "",
        timestamp_utc: "2026-06-01T08:00:00Z",
        tags: ["phase_change"],
        text: "",
      }),
      makeTimelineItem({
        entry_id: "ev-note",
        phase: "early_veg",
        phase_label: "Early Veg",
        timestamp_utc: "2026-06-03T10:00:00Z",
        tags: ["note"],
        text: "Veg note",
      }),
      makeTimelineItem({
        entry_id: "orphan-phase",
        phase: "unknown_phase",
        phase_label: "Unknown",
        timestamp_utc: "2026-06-16T10:00:00Z",
        tags: ["phase_change"],
        text: "",
      }),
    ];
    const macro = buildMacroTimeline(run, phases, [], items, Date.parse("2026-06-14T12:00:00Z"));
    expect(isCompactPhaseChangeEntry(items[1])).toBe(true);
    expect(isCompactPhaseChangeEntry(items[2])).toBe(false);

    const groups = groupTimelineByPhase(items, macro, run, "en", "ongoing");
    expect(groups).toHaveLength(3);
    // Group 0: early_flower -> ongoing, bare phase_change folded into headerEntry, rich phase_change stays in items
    expect(groups[0].phase).toBe("early_flower");
    expect(groups[0].isOngoing).toBe(true);
    expect(groups[0].dateRange).toBe("ongoing");
    expect(groups[0].headerEntry?.entry_id).toBe("ef-phase-bare");
    expect(groups[0].items.map((i) => i.entry_id)).toEqual(["ef-note", "ef-phase-rich"]);
    // Group 1: early_veg -> matched segment 1 (2026-06-01..08), backfilled phaseLabel from item 2
    expect(groups[1].phaseLabel).toBe("Early Veg");
    expect(groups[1].durationDays).toBe(7);
    expect(groups[1].dateRange).toContain("–");
    expect(groups[1].headerEntry?.entry_id).toBe("ev-phase-bare");
    expect(groups[1].items.map((i) => i.entry_id)).toEqual(["ev-note"]);
    // Group 2: no matching macro segment -> falls back to headerEntry date
    expect(groups[2].durationDays).toBeNull();
    expect(groups[2].dateRange.length).toBeGreaterThan(0);

    // Same-day segment renders single date without range dash, and unmatched timestamp falls back to last segment
    const sameDayGroup = groupTimelineByPhase(
      [
        makeTimelineItem({
          entry_id: "late-ev",
          phase: "early_veg",
          phase_label: "Early Veg",
          timestamp_utc: "2026-06-20T10:00:00Z",
        }),
      ],
      macro,
      run,
      "en",
      "ongoing",
    );
    expect(sameDayGroup[0].durationDays).toBe(1);
    expect(sameDayGroup[0].dateRange).not.toContain("–");
  });
});

describe("journal/actions", () => {
  it("builds update_run_metadata payloads with trimming, clamping, and defaults", async () => {
    const callWS = vi.fn().mockResolvedValue({});
    const hass = { callWS } as unknown as HomeAssistant;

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

    expect(callWS).toHaveBeenCalledWith({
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

    callWS.mockClear();
    await saveRunMetadataService(hass, "sensor.tent_status", "run-2", {
      runName: "Auto Run",
      cultivar: "",
      breeder: "",
      geneticsType: "autoflower",
      plantCount: "",
      substrateNote: "",
      dryYieldGrams: "",
      expectedHarvestDay: "",
      harvestSlotPreference: "any_time",
    });
    expect(callWS.mock.calls[0][0].service_data).toMatchObject({
      genetics_type: "autoflower",
      plant_count: 0,
      dry_yield_grams: 0,
      expected_harvest_day: 0,
      harvest_slot_preference: "any_time",
    });
  });

  it("handles active, backdated, archived, and response variants in addJournalEntryService", async () => {
    const callWS = vi.fn();
    const hass = { callWS } as unknown as HomeAssistant;

    // Live active run with capture mode and nested response
    callWS.mockResolvedValueOnce({ response: { entry: { snapshot_status: "captured" } } });
    const liveCapture = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      text: "Fed nutrients",
      tags: ["watering_feeding"],
      noteTimestamp: "",
      photoMode: "capture",
    });
    expect(liveCapture).toEqual({ snapshotStatus: "captured", isoTimestamp: null });
    expect(callWS.mock.calls[0][0].service_data).toEqual({
      text: "Fed nutrients",
      tags: ["watering_feeding"],
      attach_snapshot: true,
      use_latest_snapshot: false,
    });

    // Live active run with latest photo mode and flat response
    callWS.mockResolvedValueOnce({ entry: { snapshot_status: "attached_latest" } });
    const liveLatest = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      text: "Defoliated lowers",
      tags: ["defoliation"],
      noteTimestamp: "",
      photoMode: "latest",
    });
    expect(liveLatest.snapshotStatus).toBe("attached_latest");
    expect(callWS.mock.calls[1][0].service_data).toMatchObject({
      attach_snapshot: false,
      use_latest_snapshot: true,
    });

    // Backdated entry disables photo attachment and includes ISO timestamp
    callWS.mockResolvedValueOnce(undefined);
    const backdated = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      text: "Backdated note",
      tags: ["note"],
      noteTimestamp: "2026-06-14T10:30",
      photoMode: "capture",
    });
    expect(backdated.snapshotStatus).toBe("");
    expect(backdated.isoTimestamp).toMatch(/^2026-06-14T\d{2}:\d{2}:00\.000Z$/);
    expect(callWS.mock.calls[2][0].service_data).toEqual({
      text: "Backdated note",
      tags: ["note"],
      attach_snapshot: false,
      use_latest_snapshot: false,
      timestamp: backdated.isoTimestamp,
    });

    // Archived run attaches run_id and disables photo flags
    callWS.mockResolvedValueOnce({});
    const archived = await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-old",
      isArchivedRun: true,
      text: "Post-harvest note",
      tags: ["milestone"],
      noteTimestamp: "",
      photoMode: "latest",
    });
    expect(archived).toEqual({ snapshotStatus: "", isoTimestamp: null });
    expect(callWS.mock.calls[3][0].service_data).toEqual({
      text: "Post-harvest note",
      tags: ["milestone"],
      attach_snapshot: false,
      use_latest_snapshot: false,
      run_id: "run-old",
    });
  });

  it("calls update, delete entry, capture snapshot, and propagates WS errors", async () => {
    const callWS = vi.fn().mockResolvedValue({});
    const hass = { callWS } as unknown as HomeAssistant;

    // Edited timestamp (differs from initialTimestampLocal) is sent
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      {
        entryId: "e-1",
        tags: ["training"],
        customTagInput: "",
        showMoreTags: false,
        text: "ignored untrimmed",
        body: "",
        showBody: false,
        timestampLocal: "2026-06-14T09:15",
        initialTimestampLocal: "2026-06-14T09:00",
        snapshotPaths: [],
        mediaTimelapseExclusions: {},
        photoPickerOpen: false,
        photoPickerVisibleCount: 24,
        trichomeClear: "",
        trichomeCloudy: "",
        trichomeAmber: "",
        hadTrichomeReading: false,
        showTrichomes: false,
      },
      "Trimmed LST note",
    );
    expect(callWS.mock.calls[0][0].service).toBe("update_journal_entry");
    expect(callWS.mock.calls[0][0].service_data).toMatchObject({
      entry_id: "e-1",
      run_id: "run-1",
      text: "Trimmed LST note",
      tags: ["training"],
    });
    expect(callWS.mock.calls[0][0].service_data.timestamp).toBeTruthy();

    // H1: Untouched timestamp (matches initialTimestampLocal) is omitted to preserve seconds & climate
    await updateJournalEntryService(
      hass,
      "sensor.tent",
      "run-1",
      {
        entryId: "e-2",
        tags: ["note"],
        customTagInput: "",
        showMoreTags: false,
        text: "x",
        body: "",
        showBody: false,
        timestampLocal: "2026-06-14T09:15",
        initialTimestampLocal: "2026-06-14T09:15",
        snapshotPaths: [],
        mediaTimelapseExclusions: {},
        photoPickerOpen: false,
        photoPickerVisibleCount: 24,
        trichomeClear: "",
        trichomeCloudy: "",
        trichomeAmber: "",
        hadTrichomeReading: true,
        showTrichomes: false,
      },
      "No timestamp edit",
    );
    expect(callWS.mock.calls[1][0].service_data.timestamp).toBeUndefined();
    expect(callWS.mock.calls[1][0].service_data.trichome_clear_pct).toBeNull();

    await deleteJournalEntryService(hass, "sensor.tent", "run-1", "e-1");
    expect(callWS.mock.calls[2][0]).toMatchObject({
      service: "delete_journal_entry",
      service_data: { entry_id: "e-1", run_id: "run-1" },
    });

    await captureSnapshotService(hass, "sensor.tent");
    expect(callWS.mock.calls[3][0]).toMatchObject({
      service: "capture_snapshot",
      service_data: { allow_dark: false },
    });

    await captureSnapshotService(hass, "sensor.tent", " camera.side ");
    expect(callWS.mock.calls[4][0]).toMatchObject({
      service: "capture_snapshot",
      service_data: { allow_dark: false, camera_entity_id: "camera.side" },
    });

    callWS.mockResolvedValueOnce({ response: { entry: { snapshot_status: "none" } } });
    await addJournalEntryService(hass, "sensor.tent", {
      runId: "run-1",
      isArchivedRun: false,
      text: "Summary",
      body: "  ## Details  ",
      tags: ["note"],
      starred: true,
      noteTimestamp: "",
      photoMode: "none",
    });
    expect(callWS.mock.calls[5][0].service_data).toMatchObject({
      text: "Summary",
      body: "## Details",
      starred: true,
    });

    await patchJournalEntryService(hass, "sensor.tent", "run-1", "e-1", {
      text: "Updated",
      starred: true,
      snapshotPaths: ["a.jpg"],
      mediaExcludeFromTimelapse: { "a.jpg": true },
    });
    expect(callWS.mock.calls[6][0]).toMatchObject({
      service: "update_journal_entry",
      service_data: {
        entry_id: "e-1",
        run_id: "run-1",
        text: "Updated",
        starred: true,
        snapshot_paths: ["a.jpg"],
        media_exclude_from_timelapse: { "a.jpg": true },
      },
    });

    callWS.mockRejectedValueOnce(new Error("WS failed"));
    await expect(captureSnapshotService(hass, "sensor.tent")).rejects.toThrow("WS failed");
  });
});

describe("journal/media_loader", () => {
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
    FakeIntersectionObserver.instances = [];
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  it("falls back to eager hydration without IntersectionObserver and fetches authenticated blobs", async () => {
    let blobSeq = 0;
    const createMock = vi.fn(() => `blob:mock-${++blobSeq}`);
    const revokeMock = vi.fn();
    URL.createObjectURL = createMock;
    URL.revokeObjectURL = revokeMock;

    const fetchWithAuth = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob(["img"]),
    })) as unknown as NonNullable<HomeAssistant["fetchWithAuth"]>;
    const hass: HomeAssistant = {
      callWS: vi.fn(),
      fetchWithAuth,
    };
    const state = createMediaHost(hass);
    const loader = new JournalMediaLoader(state.host);

    // Guards when disconnected or payload missing/not found
    state.connected = false;
    loader.observeOrHydrate(makePayload());
    expect(fetchWithAuth).not.toHaveBeenCalled();

    state.connected = true;
    loader.observeOrHydrate(null);
    loader.observeOrHydrate(makePayload({ found: false }));
    expect(fetchWithAuth).not.toHaveBeenCalled();

    // Eager hydration deduplicates snapshot + timeline URLs and skips null URLs
    loader.observeOrHydrate(
      makePayload({
        snapshots: [makeSnapshot({ image_url: "/media/a.jpg" }), makeSnapshot({ image_url: null })],
        timeline: [
          makeTimelineItem({
            media: [
              {
                file_path: "a.jpg",
                image_url: "/media/a.jpg",
                captured_at: "2026-06-03T12:00:00Z",
                source: "camera",
                exclude_from_timelapse: false,
              },
            ],
          }),
          makeTimelineItem({
            media: [
              {
                file_path: "b.jpg",
                image_url: "/media/b.jpg",
                captured_at: "2026-06-03T12:00:00Z",
                source: "camera",
                exclude_from_timelapse: false,
              },
            ],
          }),
          makeTimelineItem({
            media: [
              {
                file_path: "c.jpg",
                image_url: null,
                captured_at: "2026-06-03T12:00:00Z",
                source: "camera",
                exclude_from_timelapse: false,
              },
            ],
          }),
        ],
      }),
    );
    await flushMicrotasks();

    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(state.mediaUrls["/media/a.jpg"]).toBe("blob:mock-1");
    expect(state.mediaUrls["/media/b.jpg"]).toBe("blob:mock-2");

    // Fresh cache hit skips refetch and touches LRU entry
    loader.enqueue("/media/a.jpg");
    await flushMicrotasks();
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);

    // Force refresh replaces existing blob URL and revokes previous blob URL
    loader.enqueue("/media/a.jpg", { forceRefresh: true });
    await flushMicrotasks();
    expect(revokeMock).toHaveBeenCalledWith("blob:mock-1");
    expect(state.mediaUrls["/media/a.jpg"]).toBe("blob:mock-3");

    // Teardown revokes remaining URLs; if host already swapped one URL, don't delete swapped value
    state.mediaUrls["/media/b.jpg"] = "/external/override.jpg";
    loader.teardown();
    expect(revokeMock).toHaveBeenCalledWith("blob:mock-3");
    expect(revokeMock).toHaveBeenCalledWith("blob:mock-2");
    expect(state.mediaUrls["/media/a.jpg"]).toBeUndefined();
    expect(state.mediaUrls["/media/b.jpg"]).toBe("/external/override.jpg");

    // Second teardown with empty objectUrls is a no-op
    loader.teardown();
  });

  it("uses IntersectionObserver for lazy observation, re-observation, visibility tracking, and disconnect", async () => {
    (globalThis as Record<string, unknown>).IntersectionObserver = FakeIntersectionObserver;
    let blobSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:io-${++blobSeq}`);
    URL.revokeObjectURL = vi.fn();

    const fetchWithAuth = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob(["x"]),
    })) as unknown as NonNullable<HomeAssistant["fetchWithAuth"]>;
    const hass: HomeAssistant = { callWS: vi.fn(), fetchWithAuth };
    const state = createMediaHost(hass);
    const loader = new JournalMediaLoader(state.host);

    // Null shadowRoot returns cleanly after constructing observer
    loader.observeOrHydrate(makePayload());
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    const io = FakeIntersectionObserver.instances[0];
    expect(io.observedCalls).toHaveLength(0);

    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const img1 = document.createElement("img");
    img1.setAttribute("data-media-path", "/media/1.jpg");
    const imgEmpty = document.createElement("img");
    imgEmpty.setAttribute("data-media-path", "");
    shadow.append(img1, imgEmpty);
    state.shadowRoot = shadow;

    loader.observeOrHydrate(makePayload());
    expect(io.observedCalls).toEqual([img1]);

    // Calling again with unchanged path does not re-observe
    loader.observeOrHydrate(makePayload());
    expect(io.observedCalls).toEqual([img1]);

    // Changing attribute unobserves then re-observes
    img1.setAttribute("data-media-path", "/media/2.jpg");
    loader.observeOrHydrate(makePayload());
    expect(io.unobservedCalls).toEqual([img1]);
    expect(io.observedCalls).toEqual([img1, img1]);

    // Empty path is skipped; valid intersecting node enqueues authenticated fetch
    io.trigger([
      { target: imgEmpty, isIntersecting: true },
      { target: img1, isIntersecting: true },
    ]);
    await flushMicrotasks();
    expect(fetchWithAuth).toHaveBeenCalledWith(
      "/media/2.jpg",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(state.mediaUrls["/media/2.jpg"]).toBe("blob:io-1");

    io.trigger([{ target: img1, isIntersecting: false }]);

    loader.teardown();
    expect(io.disconnected).toBe(true);
  });

  it("enforces bounded concurrency, priority queue promotion, and single retry on image error", async () => {
    let blobSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:q-${++blobSeq}`);
    URL.revokeObjectURL = vi.fn();

    const pending = new Map<string, () => void>();
    const started: string[] = [];
    const fetchWithAuth = vi.fn((path: string) => {
      started.push(path);
      return new Promise<Response>((resolve) => {
        pending.set(path, () =>
          resolve({
            ok: true,
            blob: async () => new Blob([path]),
          } as Response),
        );
      });
    });

    const hass: HomeAssistant = { callWS: vi.fn(), fetchWithAuth };
    const state = createMediaHost(hass);
    const loader = new JournalMediaLoader(state.host);

    loader.enqueue("");
    state.hass = null;
    loader.enqueue("/media/skip.jpg");
    state.hass = hass;

    // Fill all concurrency slots plus 2 queued items
    for (let i = 1; i <= MAX_CONCURRENT_MEDIA_FETCHES + 2; i += 1) {
      loader.enqueue(`/media/p${i}.jpg`);
    }
    expect(started).toHaveLength(MAX_CONCURRENT_MEDIA_FETCHES);

    // Enqueueing an already in-flight path is ignored
    loader.enqueue("/media/p1.jpg");
    // Enqueueing an already queued path without priority is ignored
    loader.enqueue("/media/p6.jpg");
    // Enqueueing p6 with priority promotes it ahead of p5 (idx > 0)
    loader.enqueue("/media/p6.jpg", { priority: true });
    // Promoting p6 again when already at idx === 0 is a no-op
    loader.enqueue("/media/p6.jpg", { priority: true });
    // Enqueueing a brand new path with priority puts it at front
    loader.enqueue("/media/urgent.jpg", { priority: true });

    // Complete p1 -> urgent should start next
    pending.get("/media/p1.jpg")!();
    await flushMicrotasks();
    expect(started[4]).toBe("/media/urgent.jpg");

    // Complete p2 -> p6 should start before p5
    pending.get("/media/p2.jpg")!();
    await flushMicrotasks();
    expect(started[5]).toBe("/media/p6.jpg");

    for (const key of ["/media/p3.jpg", "/media/p4.jpg", "/media/urgent.jpg", "/media/p6.jpg"]) {
      pending.get(key)!();
    }
    await flushMicrotasks();
    pending.get("/media/p5.jpg")!();
    await flushMicrotasks();

    // onImageError guards and single-retry semantics
    loader.onImageError(null);
    loader.onImageError(undefined);
    loader.onImageError("");

    const countBeforeError = started.length;
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 1);
    // Second error before recovery is suppressed
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 1);

    // Once fetch succeeds, _retriedPaths clears so a future error can retry again
    pending.get("/media/p1.jpg")!();
    await flushMicrotasks();
    loader.onImageError("/media/p1.jpg");
    expect(started.length).toBe(countBeforeError + 2);
    pending.get("/media/p1.jpg")!();
    await flushMicrotasks();
  });

  it("evicts LRU cached blob URLs respecting protected and visible paths", async () => {
    (globalThis as Record<string, unknown>).IntersectionObserver = FakeIntersectionObserver;
    let blobSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:lru-${++blobSeq}`);
    const revokeMock = vi.fn();
    URL.revokeObjectURL = revokeMock;

    const fetchWithAuth = vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob(["x"]),
    })) as unknown as NonNullable<HomeAssistant["fetchWithAuth"]>;
    const hass: HomeAssistant = { callWS: vi.fn(), fetchWithAuth };
    const state = createMediaHost(hass);
    state.protectedPath = "/media/0.jpg";
    const loader = new JournalMediaLoader(state.host);

    // Mark /media/1.jpg as visible via IntersectionObserver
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
    loader.observeOrHydrate(makePayload());
    const io = FakeIntersectionObserver.instances[0];
    io.trigger([{ target: visNodes[1], isIntersecting: true }]);
    await flushMicrotasks();

    // Fill remaining up to MAX_CACHED_OBJECT_URLS (64)
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS; i += 1) {
      loader.enqueue(`/media/${i}.jpg`);
      await flushMicrotasks();
    }

    // Touch /media/2.jpg so /media/3.jpg becomes oldest non-protected, non-visible
    loader.enqueue("/media/2.jpg");
    await flushMicrotasks();

    // Adding 65th item should evict /media/3.jpg (skipping protected /media/0 and visible /media/1)
    loader.enqueue("/media/64.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/media/0.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/1.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/2.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/3.jpg"]).toBeUndefined();
    expect(revokeMock).toHaveBeenCalled();

    // Now mark ALL remaining cached paths as visible to force the second eviction fallback loop
    io.trigger(visNodes.map((el) => ({ target: el, isIntersecting: true })));
    const extraEl = document.createElement("img");
    extraEl.setAttribute("data-media-path", "/media/64.jpg");
    io.trigger([{ target: extraEl, isIntersecting: true }]);
    await flushMicrotasks();

    loader.enqueue("/media/65.jpg");
    await flushMicrotasks();
    // Fallback loop evicts oldest non-protected visible entry (/media/1.jpg)
    expect(state.mediaUrls["/media/1.jpg"]).toBeUndefined();
    expect(state.mediaUrls["/media/0.jpg"]).toBeDefined();
    expect(state.mediaUrls["/media/65.jpg"]).toBeDefined();
  });

  it("supports signed URL fallback via callWS with TTL expiration and handles error/abort branches", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-14T12:00:00.000Z"));

    const callWS = vi.fn();
    const hassSigned: HomeAssistant = { callWS };
    const state = createMediaHost(hassSigned);
    const loader = new JournalMediaLoader(state.host);

    callWS.mockResolvedValueOnce({ path: "/api/media/s1.jpg?authSig=abc" });
    loader.enqueue("/api/media/s1.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/s1.jpg"]).toBe("/api/media/s1.jpg?authSig=abc");

    // Still fresh -> no second callWS (and _touchObjectUrl safely no-ops for non-blob URLs)
    loader.enqueue("/api/media/s1.jpg");
    await flushMicrotasks();
    expect(callWS).toHaveBeenCalledTimes(1);

    // Advance past TTL - 20s refresh buffer -> refetches signed URL
    vi.advanceTimersByTime(285_000);
    callWS.mockResolvedValueOnce({ path: "/api/media/s1.jpg?authSig=def" });
    loader.enqueue("/api/media/s1.jpg");
    await flushMicrotasks();
    expect(callWS).toHaveBeenCalledTimes(2);
    expect(state.mediaUrls["/api/media/s1.jpg"]).toBe("/api/media/s1.jpg?authSig=def");

    // Invalid signed URL response (empty path) and rejected callWS are handled safely
    callWS.mockResolvedValueOnce({ path: "" });
    loader.enqueue("/api/media/empty.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/empty.jpg"]).toBeUndefined();

    callWS.mockRejectedValueOnce(new Error("ws error"));
    loader.enqueue("/api/media/err.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/err.jpg"]).toBeUndefined();

    // Hass with neither fetchWithAuth nor callWS returns null gracefully
    state.hass = {} as HomeAssistant;
    loader.enqueue("/api/media/none.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/none.jpg"]).toBeUndefined();

    const fetchWithAuth = vi.fn();
    state.hass = { callWS, fetchWithAuth };
    fetchWithAuth.mockResolvedValueOnce({ ok: false, blob: async () => new Blob() });
    loader.enqueue("/api/media/404.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/404.jpg"]).toBeUndefined();

    // Missing URL.createObjectURL returns null
    (URL as unknown as { createObjectURL?: unknown }).createObjectURL = undefined;
    fetchWithAuth.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(["a"]) });
    loader.enqueue("/api/media/no-create.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/no-create.jpg"]).toBeUndefined();

    // Teardown while resp.blob() is in-flight aborts cleanly
    URL.createObjectURL = vi.fn(() => "blob:late");
    const revokeMock = vi.fn();
    URL.revokeObjectURL = revokeMock;
    let resolveBlob!: (b: Blob) => void;
    fetchWithAuth.mockResolvedValueOnce({
      ok: true,
      blob: () => new Promise<Blob>((r) => (resolveBlob = r)),
    });
    loader.enqueue("/api/media/abort-blob.jpg");
    await flushMicrotasks();
    loader.teardown();
    resolveBlob(new Blob(["late"]));
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/abort-blob.jpg"]).toBeUndefined();

    // Teardown right as URL.createObjectURL runs -> revokes freshly created blob URL
    URL.createObjectURL = vi.fn(() => {
      loader.teardown();
      return "blob:aborted-after-create";
    });
    fetchWithAuth.mockResolvedValueOnce({
      ok: true,
      blob: async () => new Blob(["x"]),
    });
    loader.enqueue("/api/media/abort-create.jpg");
    await flushMicrotasks();
    expect(revokeMock).toHaveBeenCalledWith("blob:aborted-after-create");
    expect(state.mediaUrls["/api/media/abort-create.jpg"]).toBeUndefined();

    // Teardown while fetchWithAuth itself is pending aborts before reading blob
    let resolveFetch!: (resp: Response) => void;
    fetchWithAuth.mockReturnValueOnce(
      new Promise<Response>((r) => {
        resolveFetch = r;
      }),
    );
    loader.enqueue("/api/media/abort-fetch.jpg");
    loader.teardown();
    resolveFetch({ ok: true, blob: async () => new Blob(["late"]) } as Response);
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/abort-fetch.jpg"]).toBeUndefined();

    // Teardown while signed URL callWS is pending ignores stale response
    let resolveSigned!: (val: { path: string }) => void;
    const callWSDelayed = vi.fn(
      () =>
        new Promise<{ path: string }>((r) => {
          resolveSigned = r;
        }),
    );
    state.hass = { callWS: callWSDelayed as unknown as HomeAssistant["callWS"] };
    loader.enqueue("/api/media/abort-signed.jpg");
    loader.teardown();
    resolveSigned({ path: "/api/media/abort-signed.jpg?authSig=stale" });
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/abort-signed.jpg"]).toBeUndefined();

    // Hass disappearing between drain check and fetch returns null cleanly and stops draining
    let hassReads = 0;
    const volatileHost: JournalMediaHost = {
      getHass: () => {
        hassReads += 1;
        // 1: enqueue(), 2: _drainFetchQueue(), 3: _fetchMediaPath() -> null
        return hassReads <= 2 ? hassSigned : null;
      },
      isConnected: () => true,
      getShadowRoot: () => null,
      getProtectedPath: () => null,
      getMediaUrls: () => state.mediaUrls,
      setMediaUrls: (urls) => {
        state.mediaUrls = urls;
      },
    };
    const volatileLoader = new JournalMediaLoader(volatileHost);
    volatileLoader.enqueue("/api/media/vanished-hass.jpg");
    await flushMicrotasks();
    expect(state.mediaUrls["/api/media/vanished-hass.jpg"]).toBeUndefined();

    // hydratePayload gracefully handles missing snapshots/timeline arrays
    loader.hydratePayload({
      found: true,
      language: "en",
      runs: [],
    } as unknown as JournalPayload);
  });

  it("aborts in-flight fetches, guards generation race on _inFlightPaths, cleans signed URLs & prunes removed visible paths", async () => {
    (globalThis as Record<string, unknown>).IntersectionObserver = FakeIntersectionObserver;
    let blobSeq = 0;
    URL.createObjectURL = vi.fn(() => `blob:race-${++blobSeq}`);
    URL.revokeObjectURL = vi.fn();

    const signals: AbortSignal[] = [];
    const resolvers: Array<() => void> = [];
    const fetchWithAuth = vi.fn((_path: string, init?: RequestInit) => {
      if (init?.signal) signals.push(init.signal);
      return new Promise<Response>((resolve) => {
        resolvers.push(() =>
          resolve({
            ok: true,
            blob: async () => new Blob(["ok"]),
          } as Response),
        );
      });
    });

    const state = createMediaHost({ callWS: vi.fn(), fetchWithAuth });
    const loader = new JournalMediaLoader(state.host);

    // Start gen 0 fetch for /media/same.jpg
    loader.enqueue("/media/same.jpg");
    expect(fetchWithAuth).toHaveBeenCalledTimes(1);
    expect(signals[0]?.aborted).toBe(false);

    // Teardown aborts gen 0 AbortSignal; re-enqueue starts gen 1 for the same path
    loader.teardown();
    expect(signals[0]?.aborted).toBe(true);

    loader.enqueue("/media/same.jpg");
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);
    expect(signals[1]?.aborted).toBe(false);

    // Resolving stale gen 0 fetch must NOT clear gen 1's _inFlightPaths entry
    resolvers[0]();
    await flushMicrotasks();
    loader.enqueue("/media/same.jpg");
    expect(fetchWithAuth).toHaveBeenCalledTimes(2);

    resolvers[1]();
    await flushMicrotasks();
    expect(state.mediaUrls["/media/same.jpg"]).toBe("blob:race-1");

    // Signed URL LRU cap + teardown cleanup (preserving external overrides)
    const callWS = vi.fn(async (msg: Record<string, unknown>) => ({
      path: `${String(msg.path)}?authSig=sig`,
    }));
    state.hass = { callWS: callWS as unknown as HomeAssistant["callWS"] };
    loader.teardown();
    state.mediaUrls = { "/external/keep.jpg": "/external/keep.jpg" };
    for (let i = 0; i < MAX_CACHED_OBJECT_URLS + 3; i += 1) {
      loader.enqueue(`/signed/${i}.jpg`);
      await flushMicrotasks();
    }
    expect(Object.keys(state.mediaUrls).filter((k) => k.startsWith("/signed/")).length).toBe(
      MAX_CACHED_OBJECT_URLS,
    );
    loader.teardown();
    expect(Object.keys(state.mediaUrls)).toEqual(["/external/keep.jpg"]);

    // IntersectionObserver prunes removed nodes from _visiblePaths on re-observe
    state.hass = {
      callWS: vi.fn(),
      fetchWithAuth: vi.fn(async () => ({
        ok: true,
        blob: async () => new Blob(["x"]),
      })) as unknown as NonNullable<HomeAssistant["fetchWithAuth"]>,
    };
    const hostEl = document.createElement("div");
    const shadow = hostEl.attachShadow({ mode: "open" });
    const imgA = document.createElement("img");
    imgA.setAttribute("data-media-path", "/media/a.jpg");
    shadow.append(imgA);
    state.shadowRoot = shadow;
    loader.observeOrHydrate(makePayload());
    const io = FakeIntersectionObserver.instances.at(-1)!;
    io.trigger([{ target: imgA, isIntersecting: true }]);
    await flushMicrotasks();
    // Remove imgA from DOM without firing isIntersecting: false -> observeOrHydrate prunes it
    imgA.remove();
    loader.observeOrHydrate(makePayload());
    loader.teardown();
  });
});

describe("journal input validation & timeline edge cases", () => {
  it("clamps non-finite, decimal-comma, and out-of-range run metadata values", async () => {
    const callWS = vi.fn(async () => ({}));
    const hass: HomeAssistant = { callWS: callWS as unknown as HomeAssistant["callWS"] };
    await saveRunMetadataService(hass, "sensor.tent_status", "run-1", {
      runName: "  Run  ",
      cultivar: "  Kraut  ",
      breeder: "",
      geneticsType: "autoflower",
      plantCount: "abc",
      substrateNote: "",
      dryYieldGrams: "125,5",
      expectedHarvestDay: "",
      harvestSlotPreference: "any_time",
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_run_metadata",
        service_data: expect.objectContaining({
          plant_count: 0,
          dry_yield_grams: 125.5,
          expected_harvest_day: 0,
        }),
      }),
    );

    await saveRunMetadataService(hass, "sensor.tent_status", "run-1", {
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
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service_data: expect.objectContaining({
          plant_count: 500,
          dry_yield_grams: 10_000,
          expected_harvest_day: 240,
        }),
      }),
    );
  });

  it("rejects calendar rollover dates and parses local/TZ strings safely in datetimeLocalToIso", () => {
    expect(datetimeLocalToIso("2026-02-31T12:00")).toBeNull();
    expect(datetimeLocalToIso("2026-04-31")).toBeNull();
    expect(datetimeLocalToIso("not-a-date")).toBeNull();
    const localDt = datetimeLocalToIso("2026-06-15T14:30:15");
    expect(localDt).not.toBeNull();
    expect(new Date(localDt!).getFullYear()).toBe(2026);
    const localDate = datetimeLocalToIso("2026-06-15");
    expect(localDate).not.toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:30:00Z")).toBe("2026-06-15T14:30:00.000Z");
  });

  it("adopts explicit backend run_day over estimated phase run_day and sorts corrupt phase timestamps safely", () => {
    const run = makeRun({
      started_at: "2026-06-01T00:00:00Z",
      finished_at: "2026-06-20T00:00:00Z",
      total_days: 20,
    });
    const model = buildMacroTimeline(
      run,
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
          started_at: "2026-06-10T08:00:00Z",
          ended_at: null,
          duration_days: 10,
        },
      ],
      [],
      [
        makeTimelineItem({
          id: "phase-1",
          entry_id: "phase-1",
          timestamp_utc: "2026-06-10T08:00:00Z",
          run_day: 0,
          phase: "late_veg",
          phase_label: "Late Veg",
          phase_day: 1,
          tags: ["phase_change"],
          tag_labels: ["Phase Change"],
          primary_tag: "phase_change",
          primary_icon: "mdi:flag-outline",
          text: "",
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
        }),
        makeTimelineItem({
          id: "journal-1",
          entry_id: "j1",
          timestamp_utc: "2026-06-10T10:00:00Z",
          run_day: 12,
          phase: "late_veg",
          phase_label: "Late Veg",
          phase_day: 1,
          tags: ["note"],
          tag_labels: ["Note"],
          primary_tag: "note",
          primary_icon: "mdi:note-text-outline",
          text: "Explicit day 12",
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
        }),
      ],
    );
    expect(model.segments).toHaveLength(2);
    const dayKey = toLocalDateKey("2026-06-10T10:00:00Z");
    expect(model.daysByDate.get(dayKey)?.runDay).toBe(12);
    // Ongoing open phase uses 1-based day calculation matching backend phase_day/run_day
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

  it("forwards trichome percentages on add/update and harvest fields on run metadata", async () => {
    const callWS = vi.fn(async () => ({}));
    const hass: HomeAssistant = { callWS: callWS as unknown as HomeAssistant["callWS"] };

    await addJournalEntryService(hass, "sensor.tent_status", {
      tags: ["trichome_check"],
      text: "Top bud check",
      runId: "current",
      isArchivedRun: false,
      noteTimestamp: "",
      photoMode: "none",
      trichomeReading: { clear: 5, cloudy: 80, amber: 15 },
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "add_journal_entry",
        service_data: expect.objectContaining({
          tags: ["trichome_check"],
          trichome_clear_pct: 5,
          trichome_cloudy_pct: 80,
          trichome_amber_pct: 15,
        }),
      }),
    );

    await updateJournalEntryService(
      hass,
      "sensor.tent_status",
      "run-1",
      {
        entryId: "e-1",
        tags: ["trichome_check"],
        customTagInput: "",
        showMoreTags: false,
        text: "Updated check",
        body: "",
        showBody: false,
        timestampLocal: "",
        initialTimestampLocal: "",
        snapshotPaths: [],
        mediaTimelapseExclusions: {},
        photoPickerOpen: false,
        photoPickerVisibleCount: 24,
        trichomeClear: "0",
        trichomeCloudy: "75",
        trichomeAmber: "25",
        hadTrichomeReading: true,
        showTrichomes: true,
      },
      "Updated check",
    );
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_journal_entry",
        service_data: expect.objectContaining({
          entry_id: "e-1",
          trichome_clear_pct: 0,
          trichome_cloudy_pct: 75,
          trichome_amber_pct: 25,
        }),
      }),
    );

    await saveRunMetadataService(hass, "sensor.tent_status", "run-1", {
      runName: "Run 1",
      cultivar: "",
      breeder: "",
      geneticsType: "photoperiod",
      plantCount: "",
      substrateNote: "",
      dryYieldGrams: "",
      expectedHarvestDay: "63",
      harvestSlotPreference: "end_of_dark_period",
    });
    expect(callWS).toHaveBeenLastCalledWith(
      expect.objectContaining({
        service: "update_run_metadata",
        service_data: expect.objectContaining({
          expected_harvest_day: 63,
          harvest_slot_preference: "end_of_dark_period",
        }),
      }),
    );
  });
});
