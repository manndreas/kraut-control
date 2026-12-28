import { nothing, render, type TemplateResult } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  type CalendarDrawerProps,
  type DaySummaryProps,
  type PaginationProps,
  type PhaseProgressProps,
  type PhotoGalleryProps,
  renderCalendarDrawer,
  renderDaySummary,
  renderPaginationFooter,
  renderPhaseProgress,
  renderPhotoGallery,
} from "../src/cards/journal/render_timeline.ts";
import type {
  GrowDayBucket,
  MacroPhaseBarSegment,
  MacroTimelineModel,
} from "../src/cards/journal/timeline.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import type { JournalCameraMeta, JournalRunSummary, JournalSnapshotItem } from "../src/types.ts";
import { makeJournalRunSummary, makeJournalSnapshotItem } from "./fixtures/payloads.ts";

const EN_LABELS: JournalCardLabels = JOURNAL_CARD_I18N.en;
const DE_LABELS: JournalCardLabels = JOURNAL_CARD_I18N.de;

function renderIntoDiv(tpl: TemplateResult | typeof nothing): HTMLDivElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(tpl, host);
  return host;
}

function makeSegment(overrides: Partial<MacroPhaseBarSegment> = {}): MacroPhaseBarSegment {
  return {
    phase: "early_veg",
    phaseLabel: "Early Veg",
    color: "#22c55e",
    startedAt: "2026-06-01T08:00:00Z",
    endedAt: null,
    durationDays: 14,
    startPct: 0,
    widthPct: 50,
    ...overrides,
  };
}

function makeBucket(overrides: Partial<GrowDayBucket> = {}): GrowDayBucket {
  return {
    dateKey: "2026-06-14",
    runDay: 14,
    phase: "early_veg",
    phaseLabel: "Early Veg",
    positionPct: 50,
    photoCount: 2,
    noteCount: 1,
    hasMilestone: false,
    hasPhaseChange: false,
    snapshots: [],
    climateSummary: {
      sampleCount: 3,
      tempMin: 22.1,
      tempAvg: 24.0,
      tempMax: 26.2,
      rhMin: 55.2,
      rhAvg: 60.4,
      rhMax: 65.8,
      vpdMin: 0.95,
      vpdAvg: 1.12,
      vpdMax: 1.31,
    },
    ...overrides,
  };
}

function makeModel(overrides: Partial<MacroTimelineModel> = {}): MacroTimelineModel {
  const days = overrides.days ?? [];
  const daysByDate = overrides.daysByDate ?? new Map(days.map((d) => [d.dateKey, d]));
  return {
    startMs: Date.parse("2026-06-01T00:00:00Z"),
    endMs: Date.parse("2026-06-30T00:00:00Z"),
    startDateKey: "2026-06-01",
    endDateKey: "2026-06-30",
    totalDays: 30,
    segments: [],
    days,
    daysByDate,
    ...overrides,
  };
}

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  return makeJournalRunSummary({
    run_id: "run-001",
    selector: "current",
    status: "active",
    snapshot_count: 2,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    ...overrides,
  });
}

function makeCamera(overrides: Partial<JournalCameraMeta> = {}): JournalCameraMeta {
  return {
    entity_id: "camera.tent_top",
    label: "Top View",
    snapshot_count: 2,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    ...overrides,
  };
}

function makeSnap(overrides: Partial<JournalSnapshotItem> = {}): JournalSnapshotItem {
  return makeJournalSnapshotItem({
    entry_id: "snap-1",
    captured_at: "2026-06-14T12:00:00Z",
    file_path: "snaps/day14.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/day14.jpg",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 7,
    canopy_temp_c: 24.5,
    canopy_rh_pct: 58,
    leaf_vpd_kpa: 1.15,
    ...overrides,
  });
}

function makeGalleryProps(overrides: Partial<PhotoGalleryProps> = {}): PhotoGalleryProps {
  return {
    run: makeRun(),
    cameras: [],
    selectedCameraId: null,
    timelapseEnabled: true,
    snapshots: [{ snap: makeSnap(), globalIndex: 0 }],
    totalMatchingCount: 1,
    totalSnapshotCount: 1,
    hasActiveFilters: false,
    mediaUrls: {},
    lang: "en",
    labels: EN_LABELS,
    onSelectCamera: vi.fn(),
    onOpenTimelapse: vi.fn(),
    onOpenCameraTimelapse: vi.fn(),
    onOpenSnapshot: vi.fn(),
    onClearFilters: vi.fn(),
    onLoadMore: vi.fn(),
    onShowAll: vi.fn(),
    onImageError: vi.fn(),
    ...overrides,
  };
}

describe("renderPhaseProgress validation, CSS sanitization, and keyboard navigation", () => {
  it("returns nothing for empty or all-invalid width segments and clamps/sanitizes valid segments", () => {
    const onTogglePhase = vi.fn();
    expect(
      renderPhaseProgress({
        model: makeModel({ segments: [] }),
        labels: EN_LABELS,
        selectedPhaseFilter: null,
        onTogglePhase,
      }),
    ).toBe(nothing);

    expect(
      renderPhaseProgress({
        model: makeModel({
          segments: [
            makeSegment({ widthPct: Number.NaN }),
            makeSegment({ widthPct: Number.POSITIVE_INFINITY }),
            makeSegment({ widthPct: Number.NEGATIVE_INFINITY }),
            makeSegment({ widthPct: 0 }),
            makeSegment({ widthPct: -12 }),
          ],
        }),
        labels: EN_LABELS,
        selectedPhaseFilter: null,
        onTogglePhase,
      }),
    ).toBe(nothing);

    const host = renderIntoDiv(
      renderPhaseProgress({
        model: makeModel({
          segments: [
            makeSegment({
              phase: "seedling",
              phaseLabel: "Seedling",
              color: "#84cc16",
              durationDays: 0.2,
              widthPct: 140,
            }),
            makeSegment({
              phase: "early_veg",
              phaseLabel: "   ",
              color: "rgb(34, 197, 94)",
              durationDays: Number.NaN,
              widthPct: 25.5,
            }),
            makeSegment({
              phase: "stretch",
              phaseLabel: "Stretch",
              color: "var(--primary-color, #03a9f4)",
              durationDays: 10,
              widthPct: 20,
            }),
            makeSegment({
              phase: "   ",
              phaseLabel: "   ",
              color: "red; position: fixed; inset: 0",
              durationDays: -3,
              widthPct: 15,
            }),
            makeSegment({
              phase: "null_color",
              phaseLabel: "Null Color",
              color: null as unknown as string,
              durationDays: 2,
              widthPct: 10,
            }),
            makeSegment({
              phase: "dropped",
              phaseLabel: "Dropped",
              color: "url(javascript:alert(1))",
              durationDays: 5,
              widthPct: Number.NaN,
            }),
          ],
        }),
        labels: { ...EN_LABELS, timeline_bar_heading: "" },
        selectedPhaseFilter: "seedling",
        onTogglePhase,
      }),
    );

    try {
      const bar = host.querySelector<HTMLElement>(".jr-macro-bar")!;
      expect(bar.getAttribute("role")).toBe("group");
      expect(bar.hasAttribute("aria-label")).toBe(false);

      const segs = Array.from(host.querySelectorAll<HTMLButtonElement>("button.jr-macro-seg"));
      expect(segs).toHaveLength(5);

      expect(segs[0].getAttribute("style")).toBe("width:100.00%;background:#84cc16");
      expect(segs[0].className).toBe("jr-macro-seg is-selected");
      expect(segs[0].getAttribute("aria-pressed")).toBe("true");
      expect(segs[0].getAttribute("title")).toBe("Seedling · 1 d");
      expect(segs[0].getAttribute("aria-label")).toBe("Seedling · 1 d");

      expect(segs[1].getAttribute("style")).toBe("width:25.50%;background:rgb(34, 197, 94)");
      expect(segs[1].className).toBe("jr-macro-seg is-dimmed");
      expect(segs[1].getAttribute("aria-pressed")).toBe("false");
      expect(segs[1].getAttribute("title")).toBe("early_veg");

      expect(segs[2].getAttribute("style")).toBe(
        "width:20.00%;background:var(--primary-color, #03a9f4)",
      );

      // Injected or non-string CSS colors fall back to neutral slate and empty titles are omitted.
      expect(segs[3].getAttribute("style")).toBe("width:15.00%;background:#64748b");
      expect(segs[3].hasAttribute("title")).toBe(false);
      expect(segs[3].hasAttribute("aria-label")).toBe(false);
      expect(segs[4].getAttribute("style")).toBe("width:10.00%;background:#64748b");

      segs[1].click();
      expect(onTogglePhase).toHaveBeenCalledWith("early_veg");
    } finally {
      host.remove();
    }
  });

  it("supports keyboard roving focus and Escape clearing across segments without intercepting modified keys", () => {
    const onTogglePhase = vi.fn();
    const makeProps = (selectedPhaseFilter: string | null): PhaseProgressProps => ({
      model: makeModel({
        segments: [
          makeSegment({ phase: "seedling", phaseLabel: "Seedling", widthPct: 30 }),
          makeSegment({ phase: "early_veg", phaseLabel: "Early Veg", widthPct: 40 }),
          makeSegment({ phase: "early_flower", phaseLabel: "Early Flower", widthPct: 30 }),
        ],
      }),
      labels: EN_LABELS,
      selectedPhaseFilter,
      onTogglePhase,
    });

    const host = renderIntoDiv(renderPhaseProgress(makeProps("early_veg")));
    try {
      const bar = host.querySelector<HTMLElement>(".jr-macro-bar")!;
      const segs = Array.from(host.querySelectorAll<HTMLButtonElement>("button.jr-macro-seg"));
      segs[0].focus();

      // Modified arrow key is ignored.
      const ctrlRight = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      });
      segs[0].dispatchEvent(ctrlRight);
      expect(ctrlRight.defaultPrevented).toBe(false);
      expect(document.activeElement).toBe(segs[0]);

      // Plain ArrowRight / End / Home move focus cleanly.
      segs[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(segs[1]);

      segs[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(segs[2]);

      segs[2].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(segs[0]);

      // Keydown directly on the group container without a focused button target is a no-op.
      const barArrow = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      bar.dispatchEvent(barArrow);
      expect(barArrow.defaultPrevented).toBe(false);

      // Escape clears the active phase filter.
      const escActive = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      segs[0].dispatchEvent(escActive);
      expect(escActive.defaultPrevented).toBe(true);
      expect(onTogglePhase).toHaveBeenCalledWith("early_veg");

      // Re-render without an active filter and with a single segment: Escape bubbles and arrows no-op.
      render(
        renderPhaseProgress({
          model: makeModel({ segments: [makeSegment({ phase: "seedling", widthPct: 100 })] }),
          labels: EN_LABELS,
          selectedPhaseFilter: "",
          onTogglePhase,
        }),
        host,
      );
      const singleSeg = host.querySelector<HTMLButtonElement>("button.jr-macro-seg")!;
      expect(singleSeg.classList.contains("is-dimmed")).toBe(false);
      const escIdle = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      singleSeg.dispatchEvent(escIdle);
      expect(escIdle.defaultPrevented).toBe(false);

      const arrowSingle = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      singleSeg.dispatchEvent(arrowSingle);
      expect(arrowSingle.defaultPrevented).toBe(false);
    } finally {
      host.remove();
    }
  });
});

describe("renderCalendarDrawer WAI-ARIA grid semantics and keyboard navigation", () => {
  it("returns nothing when closed and handles non-finite dates, blank labels, and non-interactive cells", () => {
    const baseProps: CalendarDrawerProps = {
      open: false,
      model: makeModel(),
      lang: "en",
      labels: EN_LABELS,
      calendarYear: 2026,
      calendarMonth0: 5,
      selectedDateKey: null,
      onToggleDay: vi.fn(),
      onShiftCalendarMonth: vi.fn(),
    };
    expect(renderCalendarDrawer(baseProps)).toBe(nothing);

    // Invalid calendar year/month and blank labels omit empty title/aria attributes cleanly.
    const invalidHost = renderIntoDiv(
      renderCalendarDrawer({
        ...baseProps,
        open: true,
        calendarYear: Number.NaN,
        calendarMonth0: Number.NaN,
        labels: {
          ...EN_LABELS,
          weekdays_short: " , , ",
          calendar_toggle: "",
          prev_month: "",
          next_month: "",
        },
      }),
    );
    try {
      const drawer = invalidHost.querySelector<HTMLElement>("#jr-calendar-drawer")!;
      expect(drawer.getAttribute("role")).toBe("region");
      expect(drawer.hasAttribute("aria-label")).toBe(false);

      const grid = invalidHost.querySelector<HTMLElement>(".jr-cal-grid")!;
      expect(grid.getAttribute("role")).toBe("grid");
      expect(grid.hasAttribute("aria-labelledby")).toBe(false);
      expect(grid.hasAttribute("aria-label")).toBe(false);
      expect(grid.querySelectorAll('[role="row"]')).toHaveLength(0);

      const prevBtn = invalidHost.querySelector<HTMLButtonElement>('[data-cal-prev="true"]')!;
      const nextBtn = invalidHost.querySelector<HTMLButtonElement>('[data-cal-next="true"]')!;
      expect(prevBtn.hasAttribute("title")).toBe(false);
      expect(prevBtn.hasAttribute("aria-label")).toBe(false);
      expect(nextBtn.hasAttribute("title")).toBe(false);
      expect(nextBtn.hasAttribute("aria-label")).toBe(false);
    } finally {
      invalidHost.remove();
    }

    // Also cover non-finite year with a non-empty calendar_toggle label fallback on the grid.
    const fallbackGridHost = renderIntoDiv(
      renderCalendarDrawer({
        ...baseProps,
        open: true,
        calendarYear: Number.NaN,
      }),
    );
    try {
      const grid = fallbackGridHost.querySelector<HTMLElement>(".jr-cal-grid")!;
      expect(grid.getAttribute("aria-label")).toBe(EN_LABELS.calendar_toggle);
    } finally {
      fallbackGridHost.remove();
    }
  });

  it("renders valid ARIA grid rows, columnheaders, gridcells, milestone labels, and roving keyboard navigation", () => {
    const onToggleDay = vi.fn();
    const onShiftCalendarMonth = vi.fn();
    const days: GrowDayBucket[] = [
      makeBucket({
        dateKey: "2026-06-03",
        runDay: 3,
        photoCount: 1,
        noteCount: 0,
        hasMilestone: false,
      }),
      makeBucket({
        dateKey: "2026-06-10",
        runDay: 10,
        photoCount: 0,
        noteCount: 2,
        hasMilestone: true,
      }),
      makeBucket({
        dateKey: "2026-06-12",
        runDay: Number.NaN,
        photoCount: 0,
        noteCount: 0,
        hasMilestone: false,
      }),
      makeBucket({
        dateKey: "2026-06-17",
        runDay: 17,
        photoCount: 3,
        noteCount: 1,
        hasMilestone: true,
      }),
    ];

    const host = renderIntoDiv(
      renderCalendarDrawer({
        open: true,
        model: makeModel({ days }),
        lang: "en",
        labels: EN_LABELS,
        calendarYear: 2026,
        calendarMonth0: 5,
        selectedDateKey: "2026-06-10",
        onToggleDay,
        onShiftCalendarMonth,
      }),
    );

    try {
      const monthTitle = host.querySelector<HTMLElement>("#jr-cal-month-title")!;
      expect(monthTitle.getAttribute("aria-live")).toBe("polite");
      expect(monthTitle.getAttribute("aria-atomic")).toBe("true");

      const grid = host.querySelector<HTMLElement>('.jr-cal-grid[role="grid"]')!;
      expect(grid.getAttribute("aria-labelledby")).toBe("jr-cal-month-title");

      const rows = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [role="row"]'));
      expect(rows.length).toBeGreaterThanOrEqual(6);
      expect(rows[0].querySelectorAll('[role="columnheader"]')).toHaveLength(7);

      // Inactive day (e.g. June 4) renders as a non-button disabled gridcell without aria-pressed.
      const inactiveCell = host.querySelector<HTMLElement>('[data-cal-day="2026-06-04"]')!;
      expect(inactiveCell.tagName).toBe("DIV");
      expect(inactiveCell.getAttribute("role")).toBe("gridcell");
      expect(inactiveCell.getAttribute("aria-disabled")).toBe("true");
      expect(inactiveCell.hasAttribute("aria-pressed")).toBe(false);

      // Selected active day (June 10) has gridcell aria-selected="true", button aria-pressed="true",
      // milestone info in aria-label, roving tabindex="0", and zero <div> inside <button>.
      const btn10 = host.querySelector<HTMLButtonElement>('button[data-cal-day="2026-06-10"]')!;
      expect(btn10.parentElement?.getAttribute("role")).toBe("gridcell");
      expect(btn10.parentElement?.getAttribute("aria-selected")).toBe("true");
      expect(btn10.getAttribute("aria-pressed")).toBe("true");
      expect(btn10.getAttribute("tabindex")).toBe("0");
      expect(btn10.querySelector("div")).toBeNull();
      expect(btn10.getAttribute("aria-label")).toContain(EN_LABELS.calendar_legend_milestone);
      expect(btn10.getAttribute("aria-label")).toContain("2 note(s)");

      // Active day with zero photos/notes/milestones and invalid runDay omits dot wrapper and Day prefix.
      const btn12 = host.querySelector<HTMLButtonElement>('button[data-cal-day="2026-06-12"]')!;
      expect(btn12.getAttribute("tabindex")).toBe("-1");
      expect(btn12.querySelector(".jr-day-dots")).toBeNull();
      expect(btn12.getAttribute("aria-label")).not.toContain("NaN");

      // Decorative icons inside calendar nav buttons are hidden from AT.
      for (const icon of host.querySelectorAll("ha-icon")) {
        expect(icon.getAttribute("aria-hidden")).toBe("true");
      }

      // Keyboard navigation in LTR: ArrowRight, ArrowDown (+7), ArrowUp (-7), ArrowLeft, End, Home.
      const btn03 = host.querySelector<HTMLButtonElement>('button[data-cal-day="2026-06-03"]')!;
      const btn17 = host.querySelector<HTMLButtonElement>('button[data-cal-day="2026-06-17"]')!;

      btn03.focus();
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn10);
      expect(btn03.tabIndex).toBe(-1);
      expect(btn10.tabIndex).toBe(0);

      // ArrowDown from June 10 lands on June 17 (+7 slots).
      btn10.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn17);

      // ArrowDown from the last active day clamps to the last active day (no-op focus move).
      const downLast = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        bubbles: true,
        cancelable: true,
      });
      btn17.dispatchEvent(downLast);
      expect(downLast.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(btn17);

      // ArrowUp from June 17 lands on June 10 (-7 slots).
      btn17.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn10);

      // ArrowUp from June 12 skips June 10 (only 2 slots earlier) and lands on June 3 (<= -7).
      btn12.focus();
      btn12.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn03);

      // ArrowUp from first active day clamps to first active day.
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn03);

      // ArrowRight / ArrowLeft / End / Home.
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn10);
      btn10.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn03);
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn17);
      btn17.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn03);

      // RTL mirroring via [dir="rtl"] swaps ArrowLeft (next) and ArrowRight (prev).
      host.setAttribute("dir", "rtl");
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn10);
      btn10.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn03);
      host.removeAttribute("dir");

      // RTL mirroring via computed CSS direction also works without [dir].
      grid.style.direction = "rtl";
      btn03.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(btn10);
      grid.style.direction = "";

      // PageUp / PageDown shift calendar month; Escape clears selected day.
      btn10.dispatchEvent(
        new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }),
      );
      btn10.dispatchEvent(
        new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }),
      );
      expect(onShiftCalendarMonth).toHaveBeenNthCalledWith(1, -1);
      expect(onShiftCalendarMonth).toHaveBeenNthCalledWith(2, 1);

      const escSelected = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      btn10.dispatchEvent(escSelected);
      expect(escSelected.defaultPrevented).toBe(true);
      expect(onToggleDay).toHaveBeenCalledWith("2026-06-10");

      // Modified keys, unknown keys, and non-button targets are ignored.
      const altDown = new KeyboardEvent("keydown", {
        key: "ArrowDown",
        altKey: true,
        bubbles: true,
        cancelable: true,
      });
      btn10.dispatchEvent(altDown);
      expect(altDown.defaultPrevented).toBe(false);

      const unrelated = new KeyboardEvent("keydown", {
        key: "x",
        bubbles: true,
        cancelable: true,
      });
      btn10.dispatchEvent(unrelated);
      expect(unrelated.defaultPrevented).toBe(false);

      const inactiveKey = new KeyboardEvent("keydown", {
        key: "ArrowRight",
        bubbles: true,
        cancelable: true,
      });
      inactiveCell.dispatchEvent(inactiveKey);
      expect(inactiveKey.defaultPrevented).toBe(false);

      // Re-render with selectedDateKey = null so first active day owns tabindex="0" and Escape bubbles.
      render(
        renderCalendarDrawer({
          open: true,
          model: makeModel({ days }),
          lang: "en",
          labels: EN_LABELS,
          calendarYear: 2026,
          calendarMonth0: 5,
          selectedDateKey: null,
          onToggleDay,
          onShiftCalendarMonth,
        }),
        host,
      );
      expect(
        host.querySelector('button[data-cal-day="2026-06-03"]')?.getAttribute("tabindex"),
      ).toBe("0");
      const escNone = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      host.querySelector('button[data-cal-day="2026-06-03"]')?.dispatchEvent(escNone);
      expect(escNone.defaultPrevented).toBe(false);
    } finally {
      host.remove();
    }
  });
});

describe("renderDaySummary DIN 5008 formatting and edge cases", () => {
  it("returns nothing when bucket is absent and formats DIN 5008 NBSP in DE vs EN", () => {
    const onClearDayFilter = vi.fn();
    expect(
      renderDaySummary({
        bucket: undefined,
        lang: "en",
        labels: EN_LABELS,
        onClearDayFilter,
      }),
    ).toBe(nothing);
    expect(
      renderDaySummary({
        bucket: null,
        lang: "de",
        labels: DE_LABELS,
        onClearDayFilter,
      }),
    ).toBe(nothing);

    const deHost = renderIntoDiv(
      renderDaySummary({
        bucket: makeBucket({ phaseLabel: "Frühe Blüte" }),
        lang: "de",
        labels: DE_LABELS,
        onClearDayFilter,
      }),
    );
    try {
      const summary = deHost.querySelector<HTMLElement>('[data-day-summary="true"]')!;
      expect(summary.getAttribute("role")).toBe("region");
      const text = summary.textContent ?? "";
      expect(text).toContain("22,1–26,2\u00a0°C (Ø 24,0\u00a0°C)");
      expect(text).toContain("55–66\u00a0% rF (Ø 60\u00a0% rF)");
      expect(text).toContain("0,95–1,31\u00a0kPa (Ø 1,12\u00a0kPa)");
      expect(text).toContain("Frühe Blüte");
    } finally {
      deHost.remove();
    }

    const enHost = renderIntoDiv(
      renderDaySummary({
        bucket: makeBucket({
          dateKey: "",
          runDay: Number.NaN,
          phaseLabel: "   ",
          photoCount: -4,
          noteCount: Number.POSITIVE_INFINITY,
          climateSummary: {
            sampleCount: 1,
            tempMin: null,
            tempAvg: Number.NaN,
            tempMax: null,
            rhMin: null,
            rhAvg: null,
            rhMax: null,
            vpdMin: null,
            vpdAvg: 1.05,
            vpdMax: null,
          },
        }),
        lang: "en",
        labels: EN_LABELS,
        onClearDayFilter,
      } satisfies DaySummaryProps),
    );
    try {
      const summary = enHost.querySelector<HTMLElement>('[data-day-summary="true"]')!;
      // Empty heading falls back cleanly to day_climate_label for region name.
      expect(summary.getAttribute("aria-label")).toBe(EN_LABELS.day_climate_label);
      const text = summary.textContent ?? "";
      expect(text).toContain("0 photo(s)");
      expect(text).toContain("0 note(s)");
      expect(text).toContain("1.05 kPa");
      expect(text).not.toContain("NaN");

      enHost.querySelector<HTMLButtonElement>('[data-clear-day-filter="true"]')!.click();
      expect(onClearDayFilter).toHaveBeenCalledTimes(1);
    } finally {
      enHost.remove();
    }
  });
});

describe("renderPaginationFooter numeric validation and controls", () => {
  it("hides footer on non-finite or complete counts and renders sanitized bounds otherwise", () => {
    const onLoadMore = vi.fn();
    const onShowAll = vi.fn();
    const base: PaginationProps = {
      shown: 10,
      total: 10,
      labels: EN_LABELS,
      onLoadMore,
      onShowAll,
    };

    expect(renderPaginationFooter(base)).toBe(nothing);
    expect(renderPaginationFooter({ ...base, shown: 12, total: 10 })).toBe(nothing);
    expect(renderPaginationFooter({ ...base, shown: Number.NaN, total: 20 })).toBe(nothing);
    expect(renderPaginationFooter({ ...base, shown: 5, total: Number.NaN })).toBe(nothing);
    expect(renderPaginationFooter({ ...base, shown: 5, total: Number.POSITIVE_INFINITY })).toBe(
      nothing,
    );

    const host = renderIntoDiv(
      renderPaginationFooter({
        ...base,
        shown: -5,
        total: 12.9,
      }),
    );
    try {
      const info = host.querySelector<HTMLElement>(".jr-pagination-info")!;
      expect(info.getAttribute("aria-live")).toBe("polite");
      expect(info.getAttribute("aria-atomic")).toBe("true");
      expect(info.textContent?.trim()).toBe("Showing 0 of 12");

      host.querySelector<HTMLButtonElement>('[data-load-more="true"]')!.click();
      host.querySelector<HTMLButtonElement>('[data-show-all="true"]')!.click();
      expect(onLoadMore).toHaveBeenCalledTimes(1);
      expect(onShowAll).toHaveBeenCalledTimes(1);
    } finally {
      host.remove();
    }
  });
});

describe("renderPhotoGallery security, safe URLs, multi-camera controls, and a11y", () => {
  it("blocks Object.prototype leaks and unsafe image_url / mediaUrls while rendering valid media sources", () => {
    const onImageError = vi.fn();
    const onOpenSnapshot = vi.fn();
    const nullProtoMedia: Record<string, string> = Object.assign(Object.create(null), {
      "/api/kraut_control/snapshots/e1/signed.jpg":
        "/api/kraut_control/snapshots/e1/signed.jpg?authSig=tok123",
      "/api/kraut_control/snapshots/e1/blob.jpg": "blob:https://ha.local/abc-123",
      "/api/kraut_control/snapshots/e1/http.jpg": "https://ha.local/snaps/http.jpg",
      "/api/kraut_control/snapshots/e1/data.png": "data:image/png;base64,iVBORw0KGgo=",
      "/api/kraut_control/snapshots/e1/bad-js.jpg": "javascript:alert(1)",
      "/api/kraut_control/snapshots/e1/bad-svg.jpg": "data:image/svg+xml;base64,PHN2Zz4=",
      "/api/kraut_control/snapshots/e1/bad-cred.jpg": "https://user:pass@evil.example/a.jpg",
      "/api/kraut_control/snapshots/e1/bad-blob.jpg": "blob:",
      "/api/kraut_control/snapshots/e1/bad-space.jpg": "/api/a b.jpg",
      "/api/kraut_control/snapshots/e1/bad-rel.jpg": "//evil.example/a.jpg",
      "/api/kraut_control/snapshots/e1/empty-src.jpg": "   ",
      "/api/kraut_control/snapshots/e1/non-str.jpg": 42 as unknown as string,
      "/api/kraut_control/snapshots/e1/failed-stale.jpg": "blob:https://ha.local/stale",
    });

    const snapshots = [
      // Valid rendered media sources (root-relative signed, blob, https, raster data URL).
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/signed.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/blob.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/http.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/data.png" }),
      // Unsafe mediaUrls values -> must never emit <img>, must show broken-image icon.
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-js.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-svg.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-cred.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-blob.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-space.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/bad-rel.jpg" }),
      // Empty / non-string mediaUrls values -> remain in camera loading placeholder state.
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/empty-src.jpg" }),
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/non-str.jpg" }),
      // Explicit isMediaFailed suppresses even a stale cached URL.
      makeSnap({ image_url: "/api/kraut_control/snapshots/e1/failed-stale.jpg" }),
      // Prototype keys and unsafe image_url paths -> omit data-media-path and show broken icon.
      makeSnap({ image_url: "toString" }),
      makeSnap({ image_url: "constructor" }),
      makeSnap({ image_url: "javascript:alert(1)" }),
      makeSnap({ image_url: "//evil.example/snap.jpg" }),
      makeSnap({ image_url: "/" }),
      makeSnap({ image_url: "/api/snap%E0%A4%A.jpg" }),
      makeSnap({ image_url: "/api/snap%00.jpg" }),
      makeSnap({ image_url: "/api/../etc/passwd" }),
      makeSnap({ image_url: "/api/%2e%2e/secret.jpg" }),
      // Legitimate imageless snapshot -> camera placeholder without data-media-path.
      makeSnap({ image_url: null }),
    ].map((snap, globalIndex) => ({ snap, globalIndex }));

    const host = renderIntoDiv(
      renderPhotoGallery(
        makeGalleryProps({
          snapshots,
          totalMatchingCount: snapshots.length,
          totalSnapshotCount: snapshots.length,
          mediaUrls: nullProtoMedia,
          isMediaFailed: (p) => p === "/api/kraut_control/snapshots/e1/failed-stale.jpg",
          onImageError,
          onOpenSnapshot,
        }),
      ),
    );

    try {
      const cards = Array.from(host.querySelectorAll<HTMLButtonElement>("button.jr-photo-card"));
      expect(cards).toHaveLength(snapshots.length);

      // First 4 render safe <img> tags with empty decorative alt="" and async decoding.
      for (let i = 0; i < 4; i += 1) {
        const img = cards[i].querySelector<HTMLImageElement>("img.jr-photo-img");
        expect(img).not.toBeNull();
        expect(img?.getAttribute("alt")).toBe("");
        expect(img?.getAttribute("decoding")).toBe("async");
        expect(cards[i].querySelector("div")).toBeNull();
        expect(cards[i].querySelector("kc-tooltip")).toBeNull();
      }
      cards[0]
        .querySelector<HTMLImageElement>("img.jr-photo-img")!
        .dispatchEvent(new Event("error"));
      expect(onImageError).toHaveBeenCalledWith("/api/kraut_control/snapshots/e1/signed.jpg");

      // Indices 4..9 have unsafe mediaUrls -> no <img>, broken icon.
      for (let i = 4; i <= 9; i += 1) {
        expect(cards[i].querySelector("img")).toBeNull();
        expect(cards[i].querySelector("ha-icon")?.getAttribute("icon")).toBe(
          "mdi:image-broken-variant",
        );
      }

      // Indices 10..11 have blank/non-string mediaUrls -> camera loading placeholder.
      for (let i = 10; i <= 11; i += 1) {
        expect(cards[i].querySelector("img")).toBeNull();
        expect(cards[i].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:camera-outline");
      }

      // Index 12 is marked failed -> broken icon despite stale URL in mediaUrls.
      expect(cards[12].querySelector("img")).toBeNull();
      expect(cards[12].querySelector("ha-icon")?.getAttribute("icon")).toBe(
        "mdi:image-broken-variant",
      );

      // Indices 13..21 have prototype keys or unsafe image_url -> no data-media-path, broken icon.
      for (let i = 13; i <= 21; i += 1) {
        expect(cards[i].hasAttribute("data-media-path")).toBe(false);
        expect(cards[i].querySelector("img")).toBeNull();
        expect(cards[i].querySelector("ha-icon")?.getAttribute("icon")).toBe(
          "mdi:image-broken-variant",
        );
      }

      // Index 22 has image_url: null -> no data-media-path, camera icon.
      expect(cards[22].hasAttribute("data-media-path")).toBe(false);
      expect(cards[22].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:camera-outline");

      cards[2].click();
      expect(onOpenSnapshot).toHaveBeenCalledWith(2);
    } finally {
      host.remove();
    }
  });

  it("handles multi-camera tabs, keyboard nav, safe timelapse URLs, sanitized counts, and photo titles", () => {
    const onSelectCamera = vi.fn();
    const onOpenTimelapse = vi.fn();
    const onOpenCameraTimelapse = vi.fn();
    const cameras: JournalCameraMeta[] = [
      makeCamera({
        entity_id: "camera.top",
        label: "Top View",
        snapshot_count: 3,
        timelapse_url: "javascript:alert(1)",
        timelapse_generate_url: "/api/kraut_control/timelapse/top.gif",
      }),
      makeCamera({
        entity_id: "camera.side",
        label: "   ",
        snapshot_count: 0,
        timelapse_url: null,
        timelapse_generate_url: null,
      }),
    ];

    const host = renderIntoDiv(
      renderPhotoGallery(
        makeGalleryProps({
          cameras,
          selectedCameraId: "camera.top",
          timelapseEnabled: true,
          lang: undefined,
          totalMatchingCount: Number.NaN,
          totalSnapshotCount: Number.NaN,
          snapshots: [
            {
              snap: makeSnap({
                run_day: Number.NaN,
                phase_label: "   ",
                camera_label: "   ",
                note: "   ",
                canopy_temp_c: null,
                canopy_rh_pct: null,
                leaf_vpd_kpa: null,
                starred: true,
                exclude_from_timelapse: true,
              }),
              globalIndex: 0,
            },
            {
              snap: makeSnap({
                run_day: 0,
                phase_label: "Late Flower",
                camera_label: "Top View",
                note: "Dense canopy",
                starred: true,
                exclude_from_timelapse: false,
              }),
              globalIndex: 1,
            },
            {
              snap: makeSnap({
                run_day: 12,
                phase_label: "Stretch",
                starred: false,
                exclude_from_timelapse: true,
              }),
              globalIndex: 2,
            },
          ],
          labels: {
            ...EN_LABELS,
            camera_filter_label: "",
            filter_starred: "",
            excluded_from_timelapse_badge: "",
          },
          onSelectCamera,
          onOpenTimelapse,
          onOpenCameraTimelapse,
        }),
      ),
    );

    try {
      // NaN counts sanitize to 0 and never falsely trigger filtered header text.
      expect(host.querySelector(".jr-gallery-count")).toBeNull();

      // Blank camera label falls back to entity_id; zero-count camera omits count badge.
      const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>("[data-camera-tab]"));
      expect(tabs).toHaveLength(3);
      expect(tabs[0].getAttribute("aria-pressed")).toBe("false");
      expect(tabs[1].getAttribute("aria-pressed")).toBe("true");
      expect(tabs[2].textContent?.trim()).toBe("camera.side");
      expect(tabs[2].querySelector(".jr-tab-count")).toBeNull();

      // Keyboard navigation across camera tabs, click handlers, + Escape resets to "All cameras".
      tabs[1].focus();
      tabs[1].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      expect(document.activeElement).toBe(tabs[2]);
      tabs[2].click();
      expect(onSelectCamera).toHaveBeenLastCalledWith("camera.side");
      tabs[0].click();
      expect(onSelectCamera).toHaveBeenLastCalledWith(null);
      tabs[2].dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      expect(onSelectCamera).toHaveBeenLastCalledWith(null);

      // Unsafe camera.timelapse_url fell back to safe camera.timelapse_generate_url.
      const playBtn = host.querySelector<HTMLButtonElement>('[data-open-timelapse="true"]')!;
      playBtn.click();
      expect(onOpenCameraTimelapse).toHaveBeenCalledWith(expect.any(Object), cameras[0]);

      // Card 0: missing day + blank phase falls back to open_photo; badges never emit empty title="".
      const cards = Array.from(host.querySelectorAll<HTMLButtonElement>("button.jr-photo-card"));
      expect(cards[0].querySelector(".jr-photo-title")?.textContent?.trim()).toBe(
        EN_LABELS.open_photo,
      );
      expect(cards[0].querySelector('[data-snap-starred="true"]')?.hasAttribute("title")).toBe(
        false,
      );
      expect(cards[0].querySelector('[data-snap-excluded="true"]')?.hasAttribute("title")).toBe(
        false,
      );
      expect(cards[0].querySelector('[data-snap-camera-label="true"]')).toBeNull();
      expect(cards[0].querySelector('[data-snap-caption="true"]')).toBeNull();

      // Card 1: starred-only badge, invalid day with valid phase renders phase only (no dangling " · ").
      expect(cards[1].querySelector(".jr-photo-title")?.textContent?.trim()).toBe("Late Flower");
      expect(cards[1].querySelector('[data-snap-starred="true"]')).not.toBeNull();
      expect(cards[1].querySelector('[data-snap-excluded="true"]')).toBeNull();
      expect(cards[1].querySelector('[data-snap-camera-label="true"]')?.textContent?.trim()).toBe(
        "Top View",
      );
      expect(cards[1].querySelector('[data-snap-caption="true"]')?.textContent?.trim()).toBe(
        "Dense canopy",
      );

      // Card 2: excluded-only badge omits star badge.
      expect(cards[2].querySelector('[data-snap-starred="true"]')).toBeNull();
      expect(cards[2].querySelector('[data-snap-excluded="true"]')).not.toBeNull();

      // Re-render with unknown selectedCameraId, timelapseEnabled: false, safe run timelapse_url,
      // and Escape when already on "All cameras" (must not call preventDefault).
      render(
        renderPhotoGallery(
          makeGalleryProps({
            run: makeRun({
              timelapse_url: "/api/kraut_control/timelapse/archived.gif",
              timelapse_generate_url: "/api/kraut_control/timelapse/gen.gif",
            }),
            cameras,
            selectedCameraId: "camera.removed",
            timelapseEnabled: false,
            totalMatchingCount: 1,
            totalSnapshotCount: 3,
            onSelectCamera,
            onOpenTimelapse,
            onOpenCameraTimelapse,
          }),
        ),
        host,
      );
      const allTab = host.querySelector<HTMLButtonElement>('[data-camera-tab="all"]')!;
      expect(allTab.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector(".jr-gallery-count")?.textContent?.trim()).toBe("1 / 3 photos");
      const escAll = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      allTab.dispatchEvent(escAll);
      expect(escAll.defaultPrevented).toBe(false);

      host.querySelector<HTMLButtonElement>('[data-open-timelapse="true"]')!.click();
      expect(onOpenTimelapse).toHaveBeenCalledTimes(1);

      // Re-render with timelapse unavailable (needs >= 2 photos) -> <kc-tooltip> is sibling outside <button>.
      render(
        renderPhotoGallery(
          makeGalleryProps({
            run: makeRun({
              snapshot_count: 1,
              timelapse_url: "   ",
              timelapse_generate_url: "javascript:alert(1)",
            }),
            timelapseEnabled: true,
          }),
        ),
        host,
      );
      const disabledBtn = host.querySelector<HTMLButtonElement>(
        '[data-timelapse-unavailable="true"]',
      )!;
      expect(disabledBtn.disabled).toBe(true);
      expect(disabledBtn.querySelector("kc-tooltip")).toBeNull();
      expect(disabledBtn.parentElement?.querySelector("kc-tooltip")).not.toBeNull();

      // Filtered header without timelapse (timelapseEnabled: false, timelapse_url: null) hides both play/disabled buttons.
      render(
        renderPhotoGallery(
          makeGalleryProps({
            run: makeRun({
              snapshot_count: 3,
              timelapse_url: null,
              timelapse_generate_url: "/api/kraut_control/timelapse/gen.gif",
            }),
            timelapseEnabled: false,
            totalMatchingCount: 1,
            totalSnapshotCount: 3,
          }),
        ),
        host,
      );
      expect(host.querySelector(".jr-gallery-count")?.textContent?.trim()).toBe("1 / 3 photos");
      expect(host.querySelector('[data-open-timelapse="true"]')).toBeNull();
      expect(host.querySelector('[data-timelapse-unavailable="true"]')).toBeNull();

      // Unfiltered run with zero snapshots and no timelapse omits gallery header completely.
      render(
        renderPhotoGallery(
          makeGalleryProps({
            run: makeRun({
              snapshot_count: 0,
              timelapse_url: null,
              timelapse_generate_url: null,
            }),
            snapshots: [],
            timelapseEnabled: true,
            totalMatchingCount: 0,
            totalSnapshotCount: 0,
          }),
        ),
        host,
      );
      expect(host.querySelector(".jr-gallery-head")).toBeNull();
    } finally {
      host.remove();
    }
  });
});
