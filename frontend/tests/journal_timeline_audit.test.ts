import { describe, expect, it } from "vitest";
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
  type JournalFilterState,
  matchesSnapshotFilters,
  matchesTimelineFilters,
  PHASE_COLORS,
  toLocalDateKey,
} from "../src/cards/journal/timeline.ts";
import type {
  JournalPhaseSegment,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../src/types.ts";
import {
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

function localDateKeyFromUtcMs(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const yyyy = year < 0 ? `-${String(-year).padStart(4, "0")}` : String(year).padStart(4, "0");
  return `${yyyy}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function localNoonIso(dateKey: string, hour = 12, minute = 0): string {
  const hh = String(hour).padStart(2, "0");
  const mi = String(minute).padStart(2, "0");
  return datetimeLocalToIso(`${dateKey}T${hh}:${mi}`)!;
}

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  const status = overrides.status ?? "active";
  const runId = overrides.run_id ?? "run-1";
  return makeJournalRunSummary({
    run_id: runId,
    run_name: "Summer Kraut",
    started_at: "2026-06-01T08:00:00.000Z",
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

describe("journal/timeline date & calendar conversion helpers", () => {
  it("re-exports frozen null-prototype PHASE_COLORS safely", () => {
    expect(Object.isFrozen(PHASE_COLORS)).toBe(true);
    expect(Object.getPrototypeOf(PHASE_COLORS)).toBeNull();
    expect(Object.hasOwn(PHASE_COLORS, "constructor")).toBe(false);
    expect(PHASE_COLORS.early_veg).toBe("#22c55e");
  });

  it("handles date-only keys, offsets, rollovers, RFC-2822, and padded/negative years in toLocalDateKey", () => {
    expect(toLocalDateKey(null)).toBe("");
    expect(toLocalDateKey(undefined)).toBe("");
    expect(toLocalDateKey("")).toBe("");
    expect(toLocalDateKey("   \t\n  ")).toBe("");

    // Date-only keys stay exact local calendar keys without UTC-midnight shifts
    expect(toLocalDateKey("2026-06-14")).toBe("2026-06-14");
    expect(toLocalDateKey("  2026-06-14  ")).toBe("2026-06-14");
    expect(toLocalDateKey("2024-02-29")).toBe("2024-02-29");
    // Invalid date-only strings reject calendar rollover
    expect(toLocalDateKey("2026-02-29")).toBe("");
    expect(toLocalDateKey("2026-02-31")).toBe("");
    expect(toLocalDateKey("2026-13-01")).toBe("");

    // Explicit timezone offsets, fractional seconds, space separator, and local datetimes
    expect(toLocalDateKey("2026-06-14T12:00:00.123456+02:00")).toBe(
      localDateKeyFromUtcMs(Date.UTC(2026, 5, 14, 10, 0, 0, 123)),
    );
    expect(toLocalDateKey("2026-06-14 12:00:00-02:30")).toBe(
      localDateKeyFromUtcMs(Date.UTC(2026, 5, 14, 14, 30, 0)),
    );
    expect(toLocalDateKey("2026-06-14t12:00:00z")).toBe(
      localDateKeyFromUtcMs(Date.UTC(2026, 5, 14, 12, 0, 0)),
    );
    expect(toLocalDateKey("2026-06-14T14:30")).toBe("2026-06-14");
    expect(toLocalDateKey("2026-06-14T14:30:15.5")).toBe("2026-06-14");

    // RFC-2822 fallback still parses via Date.parse
    expect(toLocalDateKey("Sun, 14 Jun 2026 12:00:00 GMT")).toBe(
      localDateKeyFromUtcMs(Date.UTC(2026, 5, 14, 12, 0, 0)),
    );

    // Prefix fallback preserves YYYY-MM-DD when full parsing fails (e.g. corrupt timestamp)
    expect(toLocalDateKey("  2026-99-99 invalid")).toBe("2026-99-99");
    expect(toLocalDateKey("2026-02-31T12:00")).toBe("2026-02-31");
    expect(toLocalDateKey("not-a-date")).toBe("");

    // Years < 1000 pad to 4 digits and negative BCE years format cleanly
    const year50 = new Date(0);
    year50.setUTCFullYear(50, 5, 14);
    year50.setUTCHours(12, 0, 0, 0);
    expect(toLocalDateKey("0050-06-14T12:00:00Z")).toBe(localDateKeyFromUtcMs(year50.getTime()));

    const yearNeg1 = new Date(0);
    yearNeg1.setUTCFullYear(-1, 5, 14);
    yearNeg1.setUTCHours(12, 0, 0, 0);
    expect(toLocalDateKey("-000001-06-14T12:00:00Z")).toBe(
      localDateKeyFromUtcMs(yearNeg1.getTime()),
    );
  });

  it("validates calendar rollovers and trims whitespace in formatShortDate", () => {
    const jun14 = formatShortDate("2026-06-14", "en");
    expect(formatShortDate("  2026-06-14  ", "en")).toBe(jun14);
    expect(formatShortDate("0000-02-29", "en")).toMatch(/Feb|29/);

    // Invalid calendar dates return original string instead of silently rolling over
    expect(formatShortDate("2026-02-31", "en")).toBe("2026-02-31");
    expect(formatShortDate("2026-02-29", "en")).toBe("2026-02-29");
    expect(formatShortDate("2026-13-01", "en")).toBe("2026-13-01");
    expect(formatShortDate("2026-99-99", "en")).toBe("2026-99-99");
    expect(formatShortDate("not-a-key", "en")).toBe("not-a-key");
  });

  it("handles non-finite inputs, month rollover, and 2-digit years in formatCalendarMonthLabel", () => {
    expect(formatCalendarMonthLabel(Number.NaN, 5, "en")).toBe("—");
    expect(formatCalendarMonthLabel(2026, Number.POSITIVE_INFINITY, "en")).toBe("—");
    expect(formatCalendarMonthLabel(2026, Number.NEGATIVE_INFINITY, "de")).toBe("—");

    expect(formatCalendarMonthLabel(2026, 12, "en")).toMatch(/January.*2027/);
    expect(formatCalendarMonthLabel(2026, -1, "en")).toMatch(/December.*2025/);
    // Years 0..99 must not silently become 1900..1999
    expect(formatCalendarMonthLabel(50, 5, "en")).toMatch(/June.*50/);
    expect(formatCalendarMonthLabel(50, 5, "en")).not.toContain("1950");
  });

  it("converts valid timestamps and rejects rollovers or out-of-range years in isoToDatetimeLocal", () => {
    expect(isoToDatetimeLocal(null)).toBe("");
    expect(isoToDatetimeLocal(undefined)).toBe("");
    expect(isoToDatetimeLocal("   ")).toBe("");
    expect(isoToDatetimeLocal("2026-02-31T12:00:00Z")).toBe("");
    expect(isoToDatetimeLocal("2026-02-31")).toBe("");

    // Date-only values map to local midnight regardless of timezone offset
    expect(isoToDatetimeLocal("2026-06-14")).toBe("2026-06-14T00:00");
    // 2-digit years pad cleanly to 4 digits for HTML datetime-local
    expect(isoToDatetimeLocal("0050-06-14T12:00:00Z")).toMatch(/^0050-06-1[45]T\d{2}:\d{2}$/);
    // Negative and 5-digit years cannot be represented by HTML datetime-local
    expect(isoToDatetimeLocal("-000001-06-14T12:00:00Z")).toBe("");
    expect(isoToDatetimeLocal("+010000-06-14T12:00:00Z")).toBe("");
  });

  it("strictly validates local datetimes, fractional seconds, and explicit-TZ ISO strings in datetimeLocalToIso", () => {
    expect(datetimeLocalToIso(null)).toBeNull();
    expect(datetimeLocalToIso(undefined)).toBeNull();
    expect(datetimeLocalToIso("")).toBeNull();
    expect(datetimeLocalToIso("   ")).toBeNull();

    // Local datetimes with T/space, optional seconds, and fractional seconds
    const withFrac = datetimeLocalToIso("2026-06-15T14:30:15.25");
    expect(withFrac).not.toBeNull();
    expect(new Date(withFrac!).getMilliseconds()).toBe(250);

    const withLongFrac = datetimeLocalToIso("2026-06-15 14:30:15.123999");
    expect(withLongFrac).not.toBeNull();
    expect(new Date(withLongFrac!).getMilliseconds()).toBe(123);

    // Local year 0050 stays year 50 instead of rolling to 1950
    const year50 = datetimeLocalToIso("0050-06-15T14:30");
    expect(year50).not.toBeNull();
    expect(new Date(year50!).getFullYear()).toBe(50);

    // Reject all local date/time rollovers
    expect(datetimeLocalToIso("2026-13-01T12:00")).toBeNull();
    expect(datetimeLocalToIso("2026-02-31T12:00")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T24:00")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:60")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:30:60")).toBeNull();
    expect(datetimeLocalToIso("2026-13-01")).toBeNull();
    expect(datetimeLocalToIso("2026-02-29")).toBeNull();
    expect(datetimeLocalToIso("2024-02-29")).not.toBeNull();

    // Explicit-TZ ISO parsing with Z, +/-HH:MM, +/-HHMM, and fractional seconds
    expect(datetimeLocalToIso("2026-06-15T14:30:00Z")).toBe("2026-06-15T14:30:00.000Z");
    expect(datetimeLocalToIso("2026-06-15t14:30z")).toBe("2026-06-15T14:30:00.000Z");
    expect(datetimeLocalToIso("2026-06-15T14:30:00.5+02:00")).toBe("2026-06-15T12:30:00.500Z");
    expect(datetimeLocalToIso("2026-06-15 14:30:00-0530")).toBe("2026-06-15T20:00:00.000Z");
    expect(datetimeLocalToIso("2024-02-29T12:00:00Z")).toBe("2024-02-29T12:00:00.000Z");
    expect(datetimeLocalToIso("0050-06-15T14:30:00Z")).toBe("0050-06-15T14:30:00.000Z");

    // Reject explicit-TZ rollovers, invalid offsets, and loose Date.parse heuristics
    expect(datetimeLocalToIso("2026-13-01T12:00:00Z")).toBeNull();
    expect(datetimeLocalToIso("2026-02-31T12:00:00Z")).toBeNull();
    expect(datetimeLocalToIso("2026-02-29T12:00:00Z")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T24:00:00Z")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:60:00Z")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:30:60Z")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:30:00+24:00")).toBeNull();
    expect(datetimeLocalToIso("2026-06-15T14:30:00+02:60")).toBeNull();
    expect(datetimeLocalToIso("1 Z")).toBeNull();
    expect(datetimeLocalToIso("foo Z")).toBeNull();
    expect(datetimeLocalToIso("Jun 15 2026 +00:00")).toBeNull();
  });
});

describe("journal/timeline buildMacroTimeline robustness", () => {
  it("clamps non-finite nowMs, inverted bounds, and invalid total_days without throwing", () => {
    const invertedRun = makeRun({
      status: "completed",
      started_at: "2026-06-15T00:00:00Z",
      finished_at: "2026-06-10T00:00:00Z",
      total_days: -5,
    });
    const inverted = buildMacroTimeline(invertedRun, [], [], [], Number.NaN);
    expect(inverted.endMs).toBe(inverted.startMs);
    expect(inverted.startDateKey <= inverted.endDateKey).toBe(true);
    expect(inverted.totalDays).toBe(1);

    // Extreme out-of-range nowMs and Infinity total_days fall back safely
    const extremeNow = buildMacroTimeline(
      makeRun({
        status: "active",
        started_at: null,
        finished_at: null,
        active_phase: "   ",
        total_days: Number.POSITIVE_INFINITY,
      }),
      [],
      [],
      [],
      1e20,
    );
    expect(Number.isFinite(extremeNow.startMs)).toBe(true);
    expect(Number.isFinite(extremeNow.endMs)).toBe(true);
    expect(extremeNow.segments).toHaveLength(0);
    expect(extremeNow.totalDays).toBe(1);

    // Minimum representable JS Date timestamp does not underflow when subtracting DAY_MS
    const minDateModel = buildMacroTimeline(
      makeRun({ status: "completed", started_at: null, finished_at: null, total_days: 0 }),
      [],
      [],
      [],
      -8_640_000_000_000_000,
    );
    expect(minDateModel.startMs).toBe(-8_640_000_000_000_000);
    expect(minDateModel.endMs).toBe(-8_640_000_000_000_000);

    // Fractional positive total_days rounds cleanly
    const roundedDays = buildMacroTimeline(
      makeRun({ total_days: 7.6 }),
      [],
      [],
      [],
      Date.parse("2026-06-10T00:00:00Z"),
    );
    expect(roundedDays.totalDays).toBe(8);
  });

  it("sorts phases deterministically and prevents NaN or Infinity segment widths/durations", () => {
    const phases: readonly JournalPhaseSegment[] = [
      {
        phase: "early_veg",
        phase_label: "Valid A",
        started_at: "2026-06-05T08:00:00Z",
        ended_at: null,
        duration_days: Number.POSITIVE_INFINITY,
      },
      {
        phase: "late_veg",
        phase_label: "Valid B (same start)",
        started_at: "2026-06-05T08:00:00Z",
        ended_at: null,
        duration_days: 1e305,
      },
      {
        phase: "seedling",
        phase_label: "Bad Start 1",
        started_at: "not-a-date",
        ended_at: null,
        duration_days: null,
      },
      {
        phase: "stretch",
        phase_label: "Bad Start 2",
        started_at: "also-bad",
        ended_at: null,
        duration_days: Number.NaN,
      },
      {
        phase: "early_flower",
        phase_label: "Pre-1970",
        started_at: "1969-12-30T00:00:00Z",
        ended_at: "1969-12-31T00:00:00Z",
        duration_days: null,
      },
    ];
    const snapshotBefore = JSON.stringify(phases);

    const model = buildMacroTimeline(
      makeRun({ started_at: "2026-06-01T00:00:00Z", finished_at: "2026-06-20T00:00:00Z" }),
      phases,
      [],
      [],
      Date.parse("2026-06-20T00:00:00Z"),
    );

    // Input array is never mutated
    expect(JSON.stringify(phases)).toBe(snapshotBefore);

    // Invalid-start phases stay stably ordered before valid phases, pre-1970 precedes 2026,
    // and equal-timestamp phases preserve original order.
    expect(model.segments.map((s) => s.phaseLabel)).toEqual([
      "Bad Start 1",
      "Bad Start 2",
      "Pre-1970",
      "Valid A",
      "Valid B (same start)",
    ]);
    for (const seg of model.segments) {
      expect(Number.isFinite(seg.durationDays)).toBe(true);
      expect(seg.durationDays).toBeGreaterThanOrEqual(1);
      expect(Number.isFinite(seg.widthPct)).toBe(true);
      expect(seg.widthPct).toBeGreaterThan(0);
    }
    expect(model.segments.reduce((sum, seg) => sum + seg.widthPct, 0)).toBeCloseTo(100, 6);
    // Ongoing phases with invalid started_at default to 1 day (never NaN)
    expect(model.segments[0].durationDays).toBe(1);
    expect(model.segments[1].durationDays).toBe(1);
  });

  it("handles null-climate dedup, pathless records, -0/overflow stats, and day metadata backfills", () => {
    const run = makeRun({
      started_at: localNoonIso("2026-06-01", 0, 0),
      finished_at: localNoonIso("2026-06-10", 23, 59),
      status: "completed",
    });
    const snapshots: JournalSnapshotItem[] = [
      // Null-climate snapshot sharing entry_id "e-shared" must NOT block the timeline item's readings
      makeSnapshot({
        entry_id: "e-shared",
        captured_at: localNoonIso("2026-06-03", 10, 0),
        file_path: "run-1/shared.jpg",
        run_day: Number.POSITIVE_INFINITY,
        phase: "early_veg",
        phase_label: "",
        canopy_temp_c: null,
        canopy_rh_pct: Number.NaN,
        leaf_vpd_kpa: Number.NEGATIVE_INFINITY,
        starred: true,
      }),
      // Two snapshots without entry_id or file_path must both contribute climate readings (no empty-key collision)
      makeSnapshot({
        entry_id: "",
        captured_at: localNoonIso("2026-06-04", 9, 0),
        file_path: "",
        run_day: 4,
        canopy_temp_c: -0,
        canopy_rh_pct: 50,
        leaf_vpd_kpa: 1.0,
        tags: ["MILESTONE"],
      }),
      makeSnapshot({
        entry_id: "",
        captured_at: localNoonIso("2026-06-04", 15, 0),
        file_path: "",
        run_day: 4,
        canopy_temp_c: -0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.2,
      }),
      // Malformed-prefix timestamp created first on day 5, followed by valid timestamp on day 5
      makeSnapshot({
        entry_id: "e-day5-bad",
        captured_at: "2026-06-05 malformed",
        file_path: "run-1/d5-bad.jpg",
        run_day: 5,
        canopy_temp_c: 1e308,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
      makeSnapshot({
        entry_id: "e-day5-ok",
        captured_at: localNoonIso("2026-06-05", 12, 0),
        file_path: "run-1/d5-ok.jpg",
        run_day: 5,
        canopy_temp_c: 1e308,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];

    const timeline: JournalTimelineItem[] = [
      // Supplies real climate values for "e-shared" AND backfills phaseLabel for same phase
      makeTimelineItem({
        id: "e-shared",
        entry_id: "e-shared",
        timestamp_utc: localNoonIso("2026-06-03", 10, 0),
        run_day: 3,
        phase: "early_veg",
        phase_label: "Early Veg",
        title: null,
        content: "",
        ai_metadata: { source: "ai", turn_count: 1 },
        media: [
          {
            file_path: "run-1/shared.jpg",
            image_url: "/media/shared.jpg",
            captured_at: localNoonIso("2026-06-03", 10, 0),
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
        canopy_temp_c: 24.5,
        canopy_rh_pct: 61,
        leaf_vpd_kpa: 1.1,
      }),
      // Timeline item with empty entry_id and id (prototype-safe, no empty-key collision)
      makeTimelineItem({
        id: "",
        entry_id: "",
        timestamp_utc: localNoonIso("2026-06-06", 12, 0),
        run_day: 6,
        phase: "late_veg",
        phase_label: "Late Veg",
        tags: ["  PHASE_CHANGE  "],
        content: "",
        media: [],
        canopy_temp_c: 23.0,
        canopy_rh_pct: 55,
        leaf_vpd_kpa: 1.2,
      }),
      // Duplicate id/entry_id with prototype key names must not pollute Object.prototype
      makeTimelineItem({
        id: "__proto__",
        entry_id: "constructor",
        timestamp_utc: localNoonIso("2026-06-06", 16, 0),
        run_day: 6,
        phase: "late_veg",
        phase_label: "Late Veg",
        tags: ["note"],
        content: "Prototype key entry",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 59,
        leaf_vpd_kpa: 1.3,
      }),
      // Bare single-media timeline item whose media file_path is empty
      makeTimelineItem({
        id: "bare-empty-fp",
        entry_id: "",
        timestamp_utc: localNoonIso("2026-06-07", 12, 0),
        run_day: 7,
        content: "",
        media: [
          {
            file_path: "",
            image_url: null,
            captured_at: localNoonIso("2026-06-07", 12, 0),
            source: "camera",
            exclude_from_timelapse: false,
          },
        ],
        canopy_temp_c: 22.0,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      }),
    ];

    const model = buildMacroTimeline(run, [], snapshots, timeline);

    // Day 3: null-climate snapshot did not block timeline item's real climate; phaseLabel backfilled
    const day3 = model.daysByDate.get("2026-06-03")!;
    expect(day3.runDay).toBe(3);
    expect(day3.phaseLabel).toBe("Early Veg");
    expect(day3.hasMilestone).toBe(true);
    expect(day3.noteCount).toBe(1);
    expect(day3.climateSummary).toEqual({
      sampleCount: 1,
      tempMin: 24.5,
      tempAvg: 24.5,
      tempMax: 24.5,
      rhMin: 61,
      rhAvg: 61,
      rhMax: 61,
      vpdMin: 1.1,
      vpdAvg: 1.1,
      vpdMax: 1.1,
    });

    // Day 4: pathless snapshots both recorded, -0 normalized to +0, milestone tag recognized
    const day4 = model.daysByDate.get("2026-06-04")!;
    expect(day4.hasMilestone).toBe(true);
    expect(day4.climateSummary!.sampleCount).toBe(2);
    expect(Object.is(day4.climateSummary!.tempMin, 0)).toBe(true);
    expect(Object.is(day4.climateSummary!.tempAvg, 0)).toBe(true);
    expect(Object.is(day4.climateSummary!.tempMax, 0)).toBe(true);

    // Day 5: finite timestamp replaces earlier malformed fallback for positionPct; 1e308 avg stays finite
    const day5 = model.daysByDate.get("2026-06-05")!;
    expect(day5.positionPct).toBeGreaterThan(40);
    expect(Number.isFinite(day5.climateSummary!.tempAvg)).toBe(true);
    expect(day5.climateSummary!.tempAvg).toBe(1e308);

    // Day 6: case-insensitive phase_change tag, prototype keys safe
    const day6 = model.daysByDate.get("2026-06-06")!;
    expect(day6.hasPhaseChange).toBe(true);
    expect(day6.climateSummary!.sampleCount).toBe(2);
    expect(day6.climateSummary!.tempAvg).toBe(24.0);

    // Day 7: bare photo-only item contributes climate without inflating noteCount
    const day7 = model.daysByDate.get("2026-06-07")!;
    expect(day7.noteCount).toBe(0);
    expect(day7.climateSummary!.tempAvg).toBe(22.0);

    // Days sorted deterministically ascending by dateKey
    expect(model.days.map((d) => d.dateKey)).toEqual([
      "2026-06-03",
      "2026-06-04",
      "2026-06-05",
      "2026-06-06",
      "2026-06-07",
    ]);
  });
});

describe("journal/timeline buildCalendarMonthGrid edge cases", () => {
  it("guards non-finite, negative, and overflowing years and normalizes out-of-range months", () => {
    const emptyMap = new Map();
    expect(buildCalendarMonthGrid(Number.NaN, 5, emptyMap, "", "")).toEqual([]);
    expect(buildCalendarMonthGrid(2026, Number.POSITIVE_INFINITY, emptyMap, "", "")).toEqual([]);
    expect(buildCalendarMonthGrid(-1, 5, emptyMap, "", "")).toEqual([]);
    expect(buildCalendarMonthGrid(300_000, 0, emptyMap, "", "")).toEqual([]);

    // Month rollover normalizes year & month in generated dateKeys
    const rolledForward = buildCalendarMonthGrid(2026, 12, emptyMap, "2027-01-05", "2027-01-10");
    const firstJan2027 = rolledForward.find((c) => c.dayNum === 1)!;
    expect(firstJan2027.dateKey).toBe("2027-01-01");
    expect(firstJan2027.inRunRange).toBe(false);
    expect(rolledForward.find((c) => c.dateKey === "2027-01-05")?.inRunRange).toBe(true);

    const rolledBack = buildCalendarMonthGrid(2026, -1, emptyMap, "  2025-12-20 ", " 2025-12-31 ");
    expect(rolledBack.find((c) => c.dayNum === 31)?.dateKey).toBe("2025-12-31");
    expect(rolledBack.find((c) => c.dayNum === 31)?.inRunRange).toBe(true);
    expect(rolledBack.length % 7).toBe(0);

    // 2-digit year pads cleanly and leap years obey Gregorian rules
    const year50 = buildCalendarMonthGrid(50, 5, emptyMap, "", "");
    expect(year50.find((c) => c.dayNum === 1)?.dateKey).toBe("0050-06-01");

    expect(
      buildCalendarMonthGrid(2024, 1, emptyMap, "", "").filter((c) => c.dayNum !== null),
    ).toHaveLength(29);
    expect(
      buildCalendarMonthGrid(2000, 1, emptyMap, "", "").filter((c) => c.dayNum !== null),
    ).toHaveLength(29);
    expect(
      buildCalendarMonthGrid(1900, 1, emptyMap, "", "").filter((c) => c.dayNum !== null),
    ).toHaveLength(28);
  });
});

describe("journal/timeline phase grouping & compact phase_change folding", () => {
  it("evaluates isCompactPhaseChangeEntry across casing, media, rich/multiline content, trichomes, and AI metadata", () => {
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({ tags: ["  PHASE_CHANGE  "], title: null, content: "   ", media: [] }),
      ),
    ).toBe(true);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
          title: "Flipped",
          content: "Switched to 12/12",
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
        makeTimelineItem({ tags: undefined as unknown as string[], content: "" }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(makeTimelineItem({ tags: ["phase_change", "milestone"] })),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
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
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
          trichome_reading: { clear_pct: 10, cloudy_pct: 80, amber_pct: 10 },
        }),
      ),
    ).toBe(false);
    expect(
      isCompactPhaseChangeEntry(
        makeTimelineItem({
          tags: ["phase_change"],
          ai_metadata: { source: "ai", turn_count: 1 },
        }),
      ),
    ).toBe(false);
  });

  it("matches repeated open/closed segments accurately and handles missing/corrupt segment dates", () => {
    const run = makeRun({ status: "completed", finished_at: "2026-06-25T00:00:00Z" });
    const macro = buildMacroTimeline(
      run,
      [
        {
          phase: "early_veg",
          phase_label: "Early Veg #1",
          started_at: "not-a-date",
          ended_at: "2026-06-03T00:00:00Z",
          duration_days: 2,
        },
        {
          phase: "early_veg",
          phase_label: "Early Veg #2 (open)",
          started_at: "2026-06-04T00:00:00Z",
          ended_at: null,
          duration_days: 6,
        },
        {
          phase: "late_veg",
          phase_label: "Late Veg",
          started_at: "2026-06-10T00:00:00Z",
          ended_at: "2026-06-15T00:00:00Z",
          duration_days: 5,
        },
        {
          phase: "early_veg",
          phase_label: "Early Veg #3 (reopened)",
          started_at: "2026-06-15T00:00:00Z",
          ended_at: null,
          duration_days: 10,
        },
        {
          phase: "drying",
          phase_label: "Drying",
          started_at: "corrupt-start",
          ended_at: null,
          duration_days: 4,
        },
        {
          phase: "curing",
          phase_label: "Curing",
          started_at: "corrupt-start",
          ended_at: "2026-06-24T00:00:00Z",
          duration_days: 3,
        },
      ],
      [],
      [],
      Date.parse("2026-06-25T00:00:00Z"),
    );

    const items: JournalTimelineItem[] = [
      // Matches Early Veg #2 (open segment bounded by Late Veg start)
      makeTimelineItem({
        entry_id: "ev-2-a",
        phase: "early_veg",
        phase_label: "",
        timestamp_utc: "2026-06-06T10:00:00Z",
        tags: ["phase_change"],
      }),
      // Second bare phase_change in same contiguous group stays in bodyItems
      makeTimelineItem({
        entry_id: "ev-2-b",
        phase: "early_veg",
        phase_label: "Early Veg",
        timestamp_utc: "2026-06-07T10:00:00Z",
        tags: ["phase_change"],
      }),
      // Matches Early Veg #3 (final open segment, NOT greedily captured by Early Veg #2)
      makeTimelineItem({
        entry_id: "ev-3",
        phase: "early_veg",
        phase_label: "",
        timestamp_utc: "2026-06-18T10:00:00Z",
        tags: ["note"],
      }),
      // Empty phase item -> unmatched segment, key starts with "none-"
      makeTimelineItem({
        entry_id: "no-phase",
        phase: "",
        phase_label: "",
        timestamp_utc: "not-a-date",
        tags: ["phase_change"],
      }),
      // Segment with corrupt startedAt and null endedAt -> falls back to headerEntry timestamp
      makeTimelineItem({
        entry_id: "dry-hdr",
        phase: "drying",
        phase_label: "Drying",
        timestamp_utc: "2026-06-20T10:00:00Z",
        tags: ["phase_change"],
      }),
      // Segment with corrupt startedAt and valid endedAt -> formats endKey
      makeTimelineItem({
        entry_id: "cure-note",
        phase: "curing",
        phase_label: "Curing",
        timestamp_utc: "2026-06-24T10:00:00Z",
        tags: ["note"],
      }),
      // Repeated phase whose items have only corrupt timestamps -> falls back to last candidate
      makeTimelineItem({
        entry_id: "ev-bad-ts",
        phase: "early_veg",
        phase_label: "",
        timestamp_utc: "garbage",
        tags: ["note"],
      }),
    ];

    // Group 0+1: split ev-2 and ev-3 by placing late_veg in between to verify both match distinct segments
    const separatedItems: JournalTimelineItem[] = [
      items[0],
      items[1],
      makeTimelineItem({
        entry_id: "lv-1",
        phase: "late_veg",
        phase_label: "Late Veg",
        timestamp_utc: "2026-06-12T10:00:00Z",
        tags: ["note"],
      }),
      items[2],
      items[3],
      items[4],
      items[5],
      items[6],
    ];

    const groups = groupTimelineByPhase(separatedItems, macro, run, "en", "ongoing");
    expect(groups).toHaveLength(7);

    // Group 0: Early Veg #2 (duration 6), first bare phase_change folded, second kept in items
    expect(groups[0].durationDays).toBe(6);
    expect(groups[0].headerEntry?.entry_id).toBe("ev-2-a");
    expect(groups[0].items.map((i) => i.entry_id)).toEqual(["ev-2-b"]);

    // Group 2: Early Veg #3 (duration 10, open final segment)
    expect(groups[2].durationDays).toBe(10);
    expect(groups[2].phaseLabel).toBe("Early Veg #3 (reopened)");

    // Group 3: Empty phase, invalid headerEntry timestamp -> empty dateRange
    expect(groups[3].key).toBe("none-3");
    expect(groups[3].durationDays).toBeNull();
    expect(groups[3].dateRange).toBe("");

    // Group 4: Drying with corrupt startedAt & null endedAt -> falls back to headerEntry date
    expect(groups[4].durationDays).toBe(4);
    expect(groups[4].dateRange).toMatch(/Jun|20/);

    // Group 5: Curing with corrupt startedAt & valid endedAt -> formats endKey
    expect(groups[5].durationDays).toBe(3);
    expect(groups[5].dateRange).toMatch(/Jun|24/);

    // Group 6: Repeated phase with unparseable item timestamps -> falls back to last candidate
    expect(groups[6].durationDays).toBe(10);
  });
});

describe("journal/timeline filtering, search, counting, and filter-clearing helpers", () => {
  const richItem = makeTimelineItem({
    entry_id: "rich-1",
    timestamp_utc: localNoonIso("2026-06-14"),
    phase: "early_flower",
    phase_label: "Early Flower",
    tags: ["milestone", "Blüte"],
    tag_labels: ["Meilenstein", "Blüte"],
    title: "Haupttrieb entwickelt dichte Blüten",
    content: "CO₂ stabil bei 900 ppm",
    starred: true,
    media: [
      {
        file_path: "run-1/cam-top.jpg",
        image_url: "/media/cam-top.jpg",
        captured_at: localNoonIso("2026-06-14"),
        source: "camera",
        camera_id: "camera.tent_top",
        camera_label: "Top Canopy Cam",
        exclude_from_timelapse: false,
      },
    ],
  });

  const bareItem = makeTimelineItem({
    entry_id: "bare-1",
    timestamp_utc: localNoonIso("2026-06-15"),
    phase: "",
    phase_label: "",
    tags: [],
    tag_labels: [],
    title: null,
    content: "",
    starred: false,
    media: [],
  });

  const richSnap = makeSnapshot({
    entry_id: "rich-1",
    captured_at: localNoonIso("2026-06-14"),
    phase: "early_flower",
    phase_label: "Early Flower",
    run_day: 21,
    slot_key: "noon",
    note: "Größere Blüten unter LED",
    camera_id: "camera.tent_top",
    camera_label: "Top Canopy Cam",
    tags: ["milestone", "Blüte"],
    starred: true,
  });

  it("freezes DEFAULT_JOURNAL_FILTERS and counts only active non-whitespace filters", () => {
    expect(Object.isFrozen(DEFAULT_JOURNAL_FILTERS)).toBe(true);
    expect(countActiveFilters(DEFAULT_JOURNAL_FILTERS)).toBe(0);
    expect(
      countActiveFilters({
        dateKey: "   ",
        phase: "  ",
        tag: " \t ",
        cameraId: "  ",
        starredOnly: false,
        photosOnly: false,
        searchQuery: "   ",
      }),
    ).toBe(0);
    expect(
      countActiveFilters({
        dateKey: "2026-06-14",
        phase: "early_flower",
        tag: "milestone",
        cameraId: "camera.tent_top",
        starredOnly: true,
        photosOnly: true,
        searchQuery: "blueten",
      }),
    ).toBe(7);
  });

  it("filters timeline items with normalized tags (case + NFC/NFD), cameras, search tokens, and whitespace tolerance", () => {
    expect(matchesTimelineFilters(richItem, DEFAULT_JOURNAL_FILTERS)).toBe(true);
    // Whitespace-only filter values are treated as inactive
    expect(
      matchesTimelineFilters(bareItem, {
        dateKey: "  ",
        phase: "  ",
        tag: "  ",
        cameraId: "  ",
        starredOnly: false,
        photosOnly: false,
        searchQuery: "  ",
      }),
    ).toBe(true);

    // Individual criteria: pass and fail
    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, phase: " early_flower " }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, phase: "late_flower" }),
    ).toBe(false);
    expect(
      matchesTimelineFilters(bareItem, { ...DEFAULT_JOURNAL_FILTERS, phase: "seedling" }),
    ).toBe(false);

    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-14" }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-15" }),
    ).toBe(false);

    // Tag matching normalizes case, whitespace, and NFD vs NFC diacritics
    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, tag: "  BLU\u0308TE  " }),
    ).toBe(true);
    expect(matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, tag: "ipm" })).toBe(
      false,
    );
    expect(
      matchesTimelineFilters(
        { ...bareItem, tags: undefined as unknown as string[] },
        { ...DEFAULT_JOURNAL_FILTERS, tag: "note" },
      ),
    ).toBe(false);

    // Photos-only and case-insensitive camera ID matching
    expect(matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, photosOnly: true })).toBe(
      true,
    );
    expect(matchesTimelineFilters(bareItem, { ...DEFAULT_JOURNAL_FILTERS, photosOnly: true })).toBe(
      false,
    );
    expect(
      matchesTimelineFilters(richItem, {
        ...DEFAULT_JOURNAL_FILTERS,
        cameraId: "  CAMERA.TENT_TOP ",
      }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(richItem, {
        ...DEFAULT_JOURNAL_FILTERS,
        cameraId: "camera.tent_side",
      }),
    ).toBe(false);
    expect(
      matchesTimelineFilters(
        { ...bareItem, media: undefined as unknown as JournalTimelineItem["media"] },
        { ...DEFAULT_JOURNAL_FILTERS, cameraId: "camera.tent_top" },
      ),
    ).toBe(false);

    // Starred-only filter
    expect(
      matchesTimelineFilters(richItem, { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(bareItem, { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true }),
    ).toBe(false);

    // Search reuses shared/search.ts normalization (umlauts, subscripts, multi-token, camera label)
    expect(
      matchesTimelineFilters(richItem, {
        ...DEFAULT_JOURNAL_FILTERS,
        searchQuery: "co2 blueten top canopy",
      }),
    ).toBe(true);
    expect(
      matchesTimelineFilters(richItem, {
        ...DEFAULT_JOURNAL_FILTERS,
        searchQuery: "co2 nonexistent",
      }),
    ).toBe(false);
    expect(
      matchesTimelineFilters(
        {
          ...bareItem,
          tags: undefined as unknown as string[],
          tag_labels: undefined as unknown as string[],
          media: undefined as unknown as JournalTimelineItem["media"],
        },
        { ...DEFAULT_JOURNAL_FILTERS, searchQuery: "anything" },
      ),
    ).toBe(false);
  });

  it("filters snapshots cleanly and omits non-finite run_day from search haystacks", () => {
    expect(matchesSnapshotFilters(richSnap, DEFAULT_JOURNAL_FILTERS)).toBe(true);
    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, phase: "early_flower" }),
    ).toBe(true);
    expect(matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, phase: "drying" })).toBe(
      false,
    );
    expect(
      matchesSnapshotFilters(
        { ...richSnap, phase: "" },
        { ...DEFAULT_JOURNAL_FILTERS, phase: "early_flower" },
      ),
    ).toBe(false);

    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-14" }),
    ).toBe(true);
    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, dateKey: "2026-06-15" }),
    ).toBe(false);

    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, tag: "blu\u0308te" }),
    ).toBe(true);
    expect(matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, tag: "ipm" })).toBe(
      false,
    );

    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, cameraId: "CAMERA.TENT_TOP" }),
    ).toBe(true);
    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, cameraId: "camera.other" }),
    ).toBe(false);

    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true }),
    ).toBe(true);
    expect(
      matchesSnapshotFilters(
        { ...richSnap, starred: false },
        { ...DEFAULT_JOURNAL_FILTERS, starredOnly: true },
      ),
    ).toBe(false);

    // Search matches umlauts/Eszett, run_day, slot_key, camera_label, and tags
    expect(
      matchesSnapshotFilters(richSnap, {
        ...DEFAULT_JOURNAL_FILTERS,
        searchQuery: "groessere bluten 21 noon",
      }),
    ).toBe(true);
    expect(
      matchesSnapshotFilters(richSnap, { ...DEFAULT_JOURNAL_FILTERS, searchQuery: "missing" }),
    ).toBe(false);

    // Non-finite run_day must not stringify to "NaN" and match a search for "nan"
    const nanDaySnap = makeSnapshot({
      run_day: Number.NaN,
      phase: "seedling",
      phase_label: "Seedling",
      note: "Healthy sprout",
      tags: undefined,
    });
    expect(
      matchesSnapshotFilters(nanDaySnap, { ...DEFAULT_JOURNAL_FILTERS, searchQuery: "nan" }),
    ).toBe(false);
    expect(
      matchesSnapshotFilters(nanDaySnap, { ...DEFAULT_JOURNAL_FILTERS, searchQuery: "sprout" }),
    ).toBe(true);
  });

  it("clears only blocking criteria in clearFiltersBlockingItem without mutating input", () => {
    const allBlocking: JournalFilterState = {
      dateKey: "2026-06-20",
      phase: "drying",
      tag: "ipm",
      cameraId: "camera.other",
      starredOnly: true,
      photosOnly: true,
      searchQuery: "nonexistent",
    };
    const frozenInput = Object.freeze({ ...allBlocking });
    const clearedForBare = clearFiltersBlockingItem(frozenInput, {
      ...bareItem,
      media: undefined as unknown as JournalTimelineItem["media"],
    });
    expect(clearedForBare).toEqual(DEFAULT_JOURNAL_FILTERS);
    expect(matchesTimelineFilters(bareItem, clearedForBare)).toBe(true);

    // Criteria that already match richItem are preserved intact
    const allMatching: JournalFilterState = {
      dateKey: "2026-06-14",
      phase: "early_flower",
      tag: "BLU\u0308TE",
      cameraId: "CAMERA.TENT_TOP",
      starredOnly: true,
      photosOnly: true,
      searchQuery: "co2 blueten",
    };
    const preserved = clearFiltersBlockingItem(allMatching, richItem);
    expect(preserved).toEqual(allMatching);
    expect(matchesTimelineFilters(richItem, preserved)).toBe(true);

    // Mixed blocking + matching criteria clears only the blocking subset
    const mixed: JournalFilterState = {
      dateKey: "2026-06-14",
      phase: "late_flower",
      tag: "milestone",
      cameraId: "camera.wrong",
      starredOnly: true,
      photosOnly: true,
      searchQuery: "missing-token",
    };
    const partiallyCleared = clearFiltersBlockingItem(mixed, richItem);
    expect(partiallyCleared).toEqual({
      dateKey: "2026-06-14",
      phase: null,
      tag: "milestone",
      cameraId: null,
      starredOnly: true,
      photosOnly: true,
      searchQuery: "",
    });
    expect(matchesTimelineFilters(richItem, partiallyCleared)).toBe(true);
  });
});
