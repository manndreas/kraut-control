import { html, nothing, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  type ActiveFiltersProps,
  type JournalSearchBarProps,
  type JournalToolbarComposer,
  type JournalToolbarExport,
  type JournalToolbarProps,
  type JournalViewBarProps,
  type RunSummaryProps,
  renderActiveFilters,
  renderJournalToolbar,
  renderJournalViewBar,
  renderRunSummaryBlock,
  renderSearchBar,
} from "../src/cards/journal/render_header.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../src/generated/i18n/journal_card.ts";
import type { JournalPayload, JournalRunSummary, JournalTagMeta } from "../src/types.ts";
import { makeJournalPayload, makeJournalRunSummary } from "./fixtures/payloads.ts";

const EN_LABELS: JournalCardLabels = JOURNAL_CARD_I18N.en;
const DE_LABELS: JournalCardLabels = JOURNAL_CARD_I18N.de;

const mountedHosts: HTMLDivElement[] = [];

afterEach(() => {
  while (mountedHosts.length > 0) {
    mountedHosts.pop()?.remove();
  }
});

function mountHost(dir?: "ltr" | "rtl"): HTMLDivElement {
  const host = document.createElement("div");
  if (dir) host.setAttribute("dir", dir);
  document.body.appendChild(host);
  mountedHosts.push(host);
  return host;
}

function renderIntoDiv(tpl: TemplateResult | typeof nothing, dir?: "ltr" | "rtl"): HTMLDivElement {
  const host = mountHost(dir);
  render(tpl, host);
  return host;
}

function makeRun(overrides: Partial<JournalRunSummary> = {}): JournalRunSummary {
  return makeJournalRunSummary({
    run_id: "run-002",
    selector: "current",
    run_name: "Summer Grow",
    display_name: "Summer Grow",
    status: "active",
    active_phase: "early_veg",
    active_phase_label: "Early Veg",
    genetics_type: "photoperiod",
    cultivar: null,
    breeder: null,
    plant_count: null,
    substrate_note: null,
    dry_yield_grams: null,
    yield_grams_per_kwh: null,
    total_days: 14,
    flower_days: 0,
    total_energy_kwh: 42.5,
    average_stability_score: 91.2,
    ...overrides,
  });
}

function makeComposer(overrides: Partial<JournalToolbarComposer> = {}): JournalToolbarComposer {
  return {
    composerOpen: false,
    capturingSnapshot: false,
    toggleComposer: vi.fn(),
    captureSnapshotNow: vi.fn(async () => {}),
    ...overrides,
  };
}

function makeExportCtrl(overrides: Partial<JournalToolbarExport> = {}): JournalToolbarExport {
  return {
    open: false,
    downloading: false,
    ...overrides,
  };
}

function makeToolbarProps(overrides: Partial<JournalToolbarProps> = {}): JournalToolbarProps {
  const activeRun = makeRun();
  const archivedRun = makeRun({
    run_id: "run-001",
    selector: "run-001",
    run_name: "Winter Kush",
    display_name: "Winter Kush",
    status: "completed",
    total_days: 86,
  });
  const payload: JournalPayload = makeJournalPayload({
    runs: [activeRun, archivedRun],
    selected_run: activeRun,
    has_camera: true,
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
  });
  return {
    payload,
    run: activeRun,
    runs: [activeRun, archivedRun],
    lang: "en",
    selectedCameraId: null,
    composer: makeComposer(),
    exportCtrl: makeExportCtrl(),
    labels: EN_LABELS,
    onRunSwitch: vi.fn(),
    onToggleExport: vi.fn(),
    ...overrides,
  };
}

function makeViewBarProps(overrides: Partial<JournalViewBarProps> = {}): JournalViewBarProps {
  return {
    activeTab: "all",
    timelineCount: 5,
    snapshotCount: 3,
    showStarToggle: true,
    starredOnly: false,
    showCalendarToggle: true,
    calendarOpen: false,
    selectedDateKey: null,
    searchOpen: false,
    drawerFilterCount: 0,
    newestFirst: true,
    labels: EN_LABELS,
    onSelectTab: vi.fn(),
    onTabKeyDown: vi.fn(),
    onToggleStarred: vi.fn(),
    onToggleCalendar: vi.fn(),
    onToggleSearch: vi.fn(),
    onToggleSort: vi.fn(),
    ...overrides,
  };
}

function makeSummaryProps(overrides: Partial<RunSummaryProps> = {}): RunSummaryProps {
  return {
    run: makeRun(),
    labels: EN_LABELS,
    phaseProgressTpl: nothing,
    lang: "en",
    showFacts: true,
    editRunOpen: false,
    ...overrides,
  };
}

function makeSearchProps(overrides: Partial<JournalSearchBarProps> = {}): JournalSearchBarProps {
  return {
    open: true,
    searchQuery: "",
    showTagFilters: true,
    filterTags: [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
    ],
    selectedTagFilter: null,
    showPhotosOnlyToggle: false,
    photosOnly: false,
    labels: EN_LABELS,
    onQueryChange: vi.fn(),
    onClearQuery: vi.fn(),
    onToggleTag: vi.fn(),
    ...overrides,
  };
}

function makeActiveFiltersProps(overrides: Partial<ActiveFiltersProps> = {}): ActiveFiltersProps {
  return {
    lang: "en",
    selectedPhaseLabel: null,
    selectedTag: null,
    selectedCameraLabel: null,
    starredOnly: false,
    photosOnly: false,
    queryLower: "",
    searchQueryTrimmed: "",
    activeFilterCount: 0,
    labels: EN_LABELS,
    onClearPhase: vi.fn(),
    onClearTag: vi.fn(),
    onClearCamera: vi.fn(),
    onClearStarred: vi.fn(),
    onClearPhotosOnly: vi.fn(),
    onClearQuery: vi.fn(),
    onClearAll: vi.fn(),
    ...overrides,
  };
}

describe("renderJournalToolbar", () => {
  it("renders run switcher options, normalizes non-finite/negative day counts, and snaps controlled select via live()", () => {
    const activeRun = makeRun({
      run_id: "run-002",
      selector: "current",
      display_name: "Northern Lights",
      total_days: 14.9,
    });
    const archivedBadDays = makeRun({
      run_id: "run-001",
      selector: "run-001",
      display_name: "",
      run_name: "",
      status: "completed",
      total_days: Number.NaN,
    });
    const negativeDaysRun = makeRun({
      run_id: "   ",
      selector: "run-neg",
      display_name: "",
      run_name: "",
      status: "completed",
      total_days: -4,
    });
    const zeroDayRun = makeRun({
      run_id: "run-zero",
      selector: "run-zero",
      display_name: "Fresh Run",
      status: "active",
      total_days: -0,
    });
    const onRunSwitch = vi.fn();

    const host = mountHost();
    const baseProps = makeToolbarProps({
      run: activeRun,
      runs: [activeRun, archivedBadDays, negativeDaysRun, zeroDayRun],
      onRunSwitch,
    });
    render(renderJournalToolbar(baseProps), host);

    const select = host.querySelector<HTMLSelectElement>("#jr-run-select")!;
    expect(select.getAttribute("aria-label")).toBe(EN_LABELS.run_switcher_label);
    expect(select.getAttribute("title")).toBe("Northern Lights (run-002)");
    expect(select.value).toBe("current");

    const optionTexts = Array.from(select.options).map((o) => o.textContent?.trim());
    expect(optionTexts).toEqual([
      "Northern Lights · Active (14 d)",
      "run-001 · Archived",
      "Archived",
      "Fresh Run · Active (0 d)",
    ]);

    // Mutate DOM select value without changing run.selector; re-render with live() snaps it back
    select.value = "run-001";
    select.dispatchEvent(new Event("change"));
    expect(onRunSwitch).toHaveBeenCalledTimes(1);
    expect(select.value).toBe("run-001");

    render(renderJournalToolbar(baseProps), host);
    expect(select.value).toBe("current");

    // When runs omits the active run, renderJournalToolbar injects it so the select stays valid
    render(renderJournalToolbar({ ...baseProps, runs: [archivedBadDays] }), host);
    expect(Array.from(select.options).map((o) => o.value)).toEqual(["current", "run-001"]);
    expect(select.value).toBe("current");
  });

  it("handles blank run labels, identical run_id title deduplication, and empty status labels cleanly", () => {
    const idOnlyRun = makeRun({
      run_id: "run-009",
      selector: "run-009",
      display_name: "",
      run_name: "",
      status: "completed",
      total_days: Number.POSITIVE_INFINITY,
    });
    const host = renderIntoDiv(
      renderJournalToolbar(
        makeToolbarProps({
          run: idOnlyRun,
          runs: [idOnlyRun],
        }),
      ),
    );
    const select = host.querySelector<HTMLSelectElement>("#jr-run-select")!;
    // Avoids redundant "run-009 (run-009)" tooltip when display label falls back to run_id
    expect(select.getAttribute("title")).toBe("run-009");
    expect(select.options[0].textContent?.trim()).toBe("run-009 · Archived");

    // Blank run_id + blank names + blank status label renders bare day count and omits empty title/aria-label
    const blankRun = makeRun({
      run_id: "   ",
      selector: "blank",
      display_name: "  ",
      run_name: null,
      status: "active",
      total_days: 7,
    });
    render(
      renderJournalToolbar(
        makeToolbarProps({
          run: blankRun,
          runs: [blankRun],
          labels: {
            ...EN_LABELS,
            run_switcher_label: "   ",
            status_active: "   ",
            export_btn: "",
            jump_to_run_aria: "   ",
          },
          onJumpToRun: vi.fn(),
        }),
      ),
      host,
    );
    expect(select.hasAttribute("title")).toBe(false);
    expect(select.hasAttribute("aria-label")).toBe(false);
    expect(select.options[0].textContent?.trim()).toBe("7 d");
    expect(host.querySelector('[data-toggle-export="true"]')?.hasAttribute("aria-label")).toBe(
      false,
    );
    expect(host.querySelector('[data-jump-to-run="true"]')?.hasAttribute("title")).toBe(false);
  });

  it("enforces fail-closed flowering dark-period light-leak guard, night guard, busy states, and toolbar actions", () => {
    const composer = makeComposer();
    const onToggleExport = vi.fn();
    const onJumpToRun = vi.fn();

    // 1) Active run with camera & capture enabled
    const host = mountHost();
    const activeProps = makeToolbarProps({
      selectedCameraId: "camera.canopy",
      composer,
      onToggleExport,
      onJumpToRun,
    });
    render(renderJournalToolbar(activeProps), host);

    const newBtn = host.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!;
    expect(newBtn.getAttribute("aria-expanded")).toBe("false");
    expect(newBtn.hasAttribute("aria-controls")).toBe(false);
    expect(newBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:plus");
    newBtn.click();
    expect(composer.toggleComposer).toHaveBeenCalledWith(activeProps.run);

    const snapBtn = host.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')!;
    expect(snapBtn.disabled).toBe(false);
    expect(snapBtn.hasAttribute("aria-busy")).toBe(false);
    expect(snapBtn.getAttribute("aria-label")).toBe(EN_LABELS.snapshot_now_btn);
    expect(snapBtn.querySelector("ha-icon")?.hasAttribute("class")).toBe(false);
    expect(host.querySelector("kc-tooltip")).toBeNull();
    snapBtn.click();
    expect(composer.captureSnapshotNow).toHaveBeenCalledWith("camera.canopy");

    const exportBtn = host.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!;
    expect(exportBtn.getAttribute("aria-expanded")).toBe("false");
    expect(exportBtn.hasAttribute("aria-controls")).toBe(false);
    expect(exportBtn.hasAttribute("aria-busy")).toBe(false);
    expect(exportBtn.classList.contains("is-active")).toBe(false);
    exportBtn.click();
    expect(onToggleExport).toHaveBeenCalledTimes(1);

    const jumpBtn = host.querySelector<HTMLButtonElement>('[data-jump-to-run="true"]')!;
    // WCAG 2.5.3 Label-in-Name: visible label is accessible name, title supplements it
    expect(jumpBtn.hasAttribute("aria-label")).toBe(false);
    expect(jumpBtn.getAttribute("title")).toBe(EN_LABELS.jump_to_run_aria);
    jumpBtn.click();
    expect(onJumpToRun).toHaveBeenCalledTimes(1);

    // 2) Fail-closed flowering dark-period light-leak guard even when can_capture_snapshot_now drifted true
    const blockedCapture = vi.fn(async () => {});
    render(
      renderJournalToolbar({
        ...activeProps,
        lang: "de",
        labels: DE_LABELS,
        payload: {
          ...activeProps.payload,
          has_camera: true,
          is_lights_on: false,
          dark_period_light_leak_guard: true,
          can_capture_snapshot_now: true,
        },
        composer: makeComposer({ composerOpen: true, captureSnapshotNow: blockedCapture }),
        exportCtrl: makeExportCtrl({ open: true, downloading: true }),
        onJumpToRun: undefined,
      }),
      host,
    );

    expect(newBtn.getAttribute("aria-expanded")).toBe("true");
    expect(newBtn.getAttribute("aria-controls")).toBe("jr-composer-panel");
    expect(newBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:minus");

    expect(snapBtn.disabled).toBe(true);
    expect(snapBtn.getAttribute("aria-label")).toBe(
      `${DE_LABELS.snapshot_now_btn} – ${DE_LABELS.dark_guard_flowering}`,
    );
    const tip = host.querySelector("kc-tooltip")!;
    expect(tip).not.toBeNull();
    expect(tip.getAttribute("text")).toBe(DE_LABELS.dark_guard_flowering);
    // Even if disabled attribute is tampered off, fail-closed click guard blocks dark-period capture
    snapBtn.removeAttribute("disabled");
    snapBtn.click();
    expect(blockedCapture).not.toHaveBeenCalled();
    snapBtn.setAttribute("disabled", "");

    expect(exportBtn.classList.contains("is-active")).toBe(true);
    expect(exportBtn.getAttribute("aria-expanded")).toBe("true");
    expect(exportBtn.getAttribute("aria-controls")).toBe("jr-export-panel");
    expect(exportBtn.getAttribute("aria-busy")).toBe("true");
    expect(exportBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
    expect(exportBtn.querySelector("ha-icon")?.classList.contains("jr-spin")).toBe(true);
    expect(host.querySelector('[data-jump-to-run="true"]')).toBeNull();

    // 3) Night mode guard (dark_period_light_leak_guard: false, can_capture_snapshot_now: false)
    render(
      renderJournalToolbar({
        ...activeProps,
        payload: {
          ...activeProps.payload,
          is_lights_on: false,
          dark_period_light_leak_guard: false,
          can_capture_snapshot_now: false,
        },
        composer: makeComposer({ capturingSnapshot: false }),
      }),
      host,
    );
    expect(snapBtn.disabled).toBe(true);
    expect(snapBtn.getAttribute("aria-label")).toBe(
      `${EN_LABELS.snapshot_now_btn} — ${EN_LABELS.dark_guard_night}`,
    );
    expect(host.querySelector("kc-tooltip")?.getAttribute("text")).toBe(EN_LABELS.dark_guard_night);

    // 4) In-flight snapshot capture shows aria-busy, spinner, and blocks synthetic clicks
    const busyCapture = vi.fn(async () => {});
    render(
      renderJournalToolbar({
        ...activeProps,
        composer: makeComposer({ capturingSnapshot: true, captureSnapshotNow: busyCapture }),
      }),
      host,
    );
    expect(snapBtn.disabled).toBe(true);
    expect(snapBtn.getAttribute("aria-busy")).toBe("true");
    expect(snapBtn.getAttribute("aria-label")).toBe(EN_LABELS.snapshot_capturing);
    expect(snapBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:loading");
    expect(snapBtn.querySelector("ha-icon")?.classList.contains("jr-spin")).toBe(true);
    snapBtn.removeAttribute("disabled");
    snapBtn.click();
    expect(busyCapture).not.toHaveBeenCalled();
    snapBtn.setAttribute("disabled", "");

    // 5) Archived run or missing camera hides snapshot button
    render(
      renderJournalToolbar({
        ...activeProps,
        run: makeRun({ status: "completed" }),
      }),
      host,
    );
    expect(host.querySelector('[data-capture-snapshot="true"]')).toBeNull();
  });
});

describe("renderJournalViewBar", () => {
  it("renders WAI-ARIA tablist, guards non-finite counts, normalizes unknown activeTab, and wires callbacks", () => {
    const onSelectTab = vi.fn();
    const onTabKeyDown = vi.fn();
    const onToggleStarred = vi.fn();
    const onToggleCalendar = vi.fn();
    const onToggleSearch = vi.fn();
    const onToggleSort = vi.fn();

    const host = renderIntoDiv(
      renderJournalViewBar(
        makeViewBarProps({
          activeTab: "unexpected" as unknown as "all",
          timelineCount: 12.8,
          snapshotCount: Number.POSITIVE_INFINITY,
          drawerFilterCount: Number.NaN,
          selectedDateKey: "   ",
          newestFirst: false,
          onSelectTab,
          onTabKeyDown,
          onToggleStarred,
          onToggleCalendar,
          onToggleSearch,
          onToggleSort,
        }),
      ),
    );

    const tablist = host.querySelector('[role="tablist"]')!;
    expect(tablist.getAttribute("aria-label")).toBe(EN_LABELS.timeline_bar_heading);

    const tabAll = host.querySelector<HTMLButtonElement>("#jr-tab-all")!;
    const tabPhotos = host.querySelector<HTMLButtonElement>("#jr-tab-photos")!;
    // Unknown activeTab falls back to "all" so one tab always stays focusable
    expect(tabAll.getAttribute("aria-selected")).toBe("true");
    expect(tabAll.getAttribute("tabindex")).toBe("0");
    expect(tabAll.querySelector(".jr-tab-count")?.textContent).toBe("12");
    expect(tabPhotos.getAttribute("aria-selected")).toBe("false");
    expect(tabPhotos.getAttribute("tabindex")).toBe("-1");
    expect(tabPhotos.querySelector(".jr-tab-count")).toBeNull();

    tabPhotos.click();
    expect(onSelectTab).toHaveBeenCalledWith("photos");
    tabAll.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(onTabKeyDown).toHaveBeenCalledTimes(1);

    // Whitespace-only selectedDateKey must not mark calendar toggle active or show dot
    const calBtn = host.querySelector<HTMLButtonElement>('[data-toggle-calendar="true"]')!;
    expect(calBtn.classList.contains("is-active")).toBe(false);
    expect(calBtn.querySelector(".jr-active-dot")).toBeNull();
    expect(calBtn.getAttribute("aria-expanded")).toBe("false");
    expect(calBtn.hasAttribute("aria-controls")).toBe(false);
    calBtn.click();
    expect(onToggleCalendar).toHaveBeenCalledTimes(1);

    // Non-finite drawerFilterCount produces no badge and no is-active
    const searchBtn = host.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!;
    expect(searchBtn.classList.contains("is-active")).toBe(false);
    expect(searchBtn.querySelector('[data-filter-badge="true"]')).toBeNull();
    expect(searchBtn.getAttribute("aria-label")).toBe(EN_LABELS.search_toggle);
    searchBtn.click();
    expect(onToggleSearch).toHaveBeenCalledTimes(1);

    const starBtn = host.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!;
    expect(starBtn.getAttribute("aria-pressed")).toBe("false");
    expect(starBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:star-outline");
    starBtn.click();
    expect(onToggleStarred).toHaveBeenCalledTimes(1);

    const sortBtn = host.querySelector<HTMLButtonElement>('[data-toggle-sort="true"]')!;
    expect(sortBtn.hasAttribute("aria-pressed")).toBe(false);
    expect(sortBtn.getAttribute("aria-label")).toBe(
      `${EN_LABELS.sort_order_label}: ${EN_LABELS.sort_oldest}`,
    );
    expect(sortBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:sort-ascending");
    sortBtn.click();
    expect(onToggleSort).toHaveBeenCalledTimes(1);
  });

  it("reflects active states, filter badge count in accessible name, optional toggle hiding, and label fallbacks", () => {
    const host = mountHost();
    render(
      renderJournalViewBar(
        makeViewBarProps({
          activeTab: "photos",
          timelineCount: -3,
          snapshotCount: 4,
          showStarToggle: true,
          starredOnly: true,
          showCalendarToggle: true,
          calendarOpen: false,
          selectedDateKey: "2026-06-14",
          searchOpen: false,
          drawerFilterCount: 2.7,
          newestFirst: true,
          labels: DE_LABELS,
        }),
      ),
      host,
    );

    expect(host.querySelector("#jr-tab-photos")?.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("#jr-tab-photos")?.getAttribute("tabindex")).toBe("0");
    expect(host.querySelector("#jr-tab-all .jr-tab-count")).toBeNull();
    expect(host.querySelector("#jr-tab-photos .jr-tab-count")?.textContent).toBe("4");

    const starBtn = host.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!;
    expect(starBtn.getAttribute("aria-pressed")).toBe("true");
    expect(starBtn.classList.contains("is-active")).toBe(true);
    expect(starBtn.classList.contains("is-starred")).toBe(true);
    expect(starBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:star");

    const calBtn = host.querySelector<HTMLButtonElement>('[data-toggle-calendar="true"]')!;
    expect(calBtn.classList.contains("is-active")).toBe(true);
    expect(calBtn.querySelector(".jr-active-dot")).not.toBeNull();

    const searchBtn = host.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!;
    expect(searchBtn.classList.contains("is-active")).toBe(true);
    expect(searchBtn.getAttribute("aria-label")).toBe(`${DE_LABELS.search_toggle} (2)`);
    expect(searchBtn.getAttribute("title")).toBe(`${DE_LABELS.search_toggle} (2)`);
    const badge = searchBtn.querySelector('[data-filter-badge="true"]')!;
    expect(badge.textContent).toBe("2");
    expect(badge.getAttribute("aria-hidden")).toBe("true");

    const sortBtn = host.querySelector<HTMLButtonElement>('[data-toggle-sort="true"]')!;
    expect(sortBtn.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:sort-descending");
    expect(sortBtn.getAttribute("aria-label")).toBe(
      `${DE_LABELS.sort_order_label}: ${DE_LABELS.sort_newest}`,
    );

    // Calendar open hides dot & adds aria-controls; search open adds aria-controls; hidden star/calendar omitted
    render(
      renderJournalViewBar(
        makeViewBarProps({
          showStarToggle: false,
          showCalendarToggle: true,
          calendarOpen: true,
          selectedDateKey: "2026-06-14",
          searchOpen: true,
          drawerFilterCount: 1,
          labels: {
            ...EN_LABELS,
            search_toggle: "  ",
            filter_btn: "Filter",
          },
        }),
      ),
      host,
    );
    expect(host.querySelector('[data-toggle-starred="true"]')).toBeNull();
    const calBtnOpen = host.querySelector<HTMLButtonElement>('[data-toggle-calendar="true"]')!;
    expect(calBtnOpen.getAttribute("aria-expanded")).toBe("true");
    expect(calBtnOpen.getAttribute("aria-controls")).toBe("jr-calendar-drawer");
    expect(calBtnOpen.querySelector(".jr-active-dot")).toBeNull();

    const searchBtnOpen = host.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!;
    expect(searchBtnOpen.getAttribute("aria-expanded")).toBe("true");
    expect(searchBtnOpen.getAttribute("aria-controls")).toBe("jr-search-panel");
    expect(searchBtnOpen.getAttribute("aria-label")).toBe("Filter (1)");

    // Calendar toggle hidden + both search labels blank omits aria-label
    render(
      renderJournalViewBar(
        makeViewBarProps({
          showCalendarToggle: false,
          drawerFilterCount: 0,
          labels: { ...EN_LABELS, search_toggle: "", filter_btn: "" },
        }),
      ),
      host,
    );
    expect(host.querySelector('[data-toggle-calendar="true"]')).toBeNull();
    expect(host.querySelector('[data-toggle-search="true"]')?.hasAttribute("aria-label")).toBe(
      false,
    );
  });
});

describe("renderRunSummaryBlock", () => {
  it("renders cultivar, breeder, autoflower/photoperiod genetics, plant count, substrate, facts, and edit toggle", () => {
    const onToggleEditRun = vi.fn();
    const host = renderIntoDiv(
      renderRunSummaryBlock(
        makeSummaryProps({
          run: makeRun({
            cultivar: "  Northern Lights  ",
            breeder: "  Sensi Seeds  ",
            genetics_type: "  Autoflower  ",
            plant_count: 3.9,
            substrate_note: "  Coco 15L  ",
            total_days: 65.4,
            flower_days: 35.8,
            total_energy_kwh: 142.5,
            average_stability_score: 94.8,
            dry_yield_grams: 120.5,
            yield_grams_per_kwh: 1.15,
          }),
          lang: "de",
          labels: DE_LABELS,
          showFacts: true,
          editRunOpen: true,
          onToggleEditRun,
          phaseProgressTpl: html`<div data-mock-phase-bar="true"></div>`,
        }),
      ),
    );

    const metaText = host.querySelector('[data-run-meta-line="true"]')?.textContent ?? "";
    expect(metaText).toContain("Northern Lights");
    expect(metaText).toContain("(Sensi Seeds)");
    expect(metaText).toContain(DE_LABELS.genetics_autoflower);
    expect(metaText).toContain(`3 ${DE_LABELS.plants_unit}`);
    expect(metaText).toContain("Coco 15L");
    expect(host.querySelectorAll(".jr-run-identity .jr-meta-sep")).toHaveLength(3);

    const genBadge = host.querySelector('[data-genetics-badge="true"]')!;
    expect(genBadge.classList.contains("is-auto")).toBe(true);
    expect(genBadge.getAttribute("data-genetics-type")).toBe("Autoflower");

    const factsText = host.querySelector(".jr-run-facts")?.textContent ?? "";
    expect(factsText).toContain("Tag 65 (35\u00a0T. Blüte)");
    expect(factsText).toContain("142,5\u00a0kWh");
    expect(factsText).toContain("Ø 94,8\u00a0% Stabilität");
    expect(host.querySelector('[data-yield-badge="true"]')?.textContent?.trim()).toBe(
      `120,5 ${DE_LABELS.yield_unit}`,
    );
    expect(host.querySelector('[data-efficiency-badge="true"]')?.textContent?.trim()).toBe(
      "1,15 g/kWh",
    );

    const editBtn = host.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!;
    expect(editBtn.classList.contains("is-active")).toBe(true);
    expect(editBtn.getAttribute("aria-expanded")).toBe("true");
    expect(editBtn.getAttribute("aria-controls")).toBe("jr-edit-run-panel");
    editBtn.click();
    expect(onToggleEditRun).toHaveBeenCalledTimes(1);

    expect(host.querySelector('[data-mock-phase-bar="true"]')).not.toBeNull();
  });

  it("handles cultivar-only, breeder-only, status fallbacks, and rejects NaN/Infinity/negative/out-of-range numbers", () => {
    const host = mountHost();

    // 1) Breeder only + photoperiod + corrupt/non-finite numeric facts -> omits bogus facts cleanly
    render(
      renderRunSummaryBlock(
        makeSummaryProps({
          lang: undefined,
          run: makeRun({
            cultivar: "   ",
            breeder: "Dutch Passion",
            genetics_type: "photoperiod",
            plant_count: Number.POSITIVE_INFINITY,
            substrate_note: "   ",
            total_days: Number.NaN,
            flower_days: Number.POSITIVE_INFINITY,
            total_energy_kwh: -10,
            average_stability_score: 105,
            dry_yield_grams: Number.POSITIVE_INFINITY,
            yield_grams_per_kwh: -0.5,
          }),
          showFacts: true,
          editRunOpen: false,
          onToggleEditRun: vi.fn(),
        }),
      ),
      host,
    );

    const meta = host.querySelector('[data-run-meta-line="true"]')!;
    expect(meta.textContent).toContain("Dutch Passion");
    expect(meta.textContent).not.toContain("Infinity");
    expect(meta.querySelector("strong")).toBeNull();
    expect(meta.querySelector('[data-genetics-badge="true"]')?.classList.contains("is-auto")).toBe(
      false,
    );
    expect(host.querySelector(".jr-run-facts")).toBeNull();
    const editBtn = host.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!;
    expect(editBtn.classList.contains("is-active")).toBe(false);
    expect(editBtn.getAttribute("aria-expanded")).toBe("false");
    expect(editBtn.hasAttribute("aria-controls")).toBe(false);

    // 2) Cultivar only (no breeder) + zero total_days + NaN energy/stability + 0 yield/efficiency
    render(
      renderRunSummaryBlock(
        makeSummaryProps({
          run: makeRun({
            cultivar: "Skunk #1",
            breeder: "  ",
            genetics_type: null,
            plant_count: 0,
            total_days: 0,
            flower_days: 0,
            total_energy_kwh: Number.NaN,
            average_stability_score: Number.NaN,
            dry_yield_grams: 0,
            yield_grams_per_kwh: 0,
          }),
          showFacts: true,
        }),
      ),
      host,
    );
    expect(host.querySelector(".jr-run-identity strong")?.textContent).toBe("Skunk #1");
    expect(host.querySelector(".jr-run-identity")?.textContent).not.toContain("(");
    expect(host.querySelector(".jr-run-facts")?.textContent?.trim()).toBe("Day 0");
    expect(host.querySelector('[data-toggle-edit-run="true"]')).toBeNull();

    // 3) All identity metadata blank -> active phase fallback, then active status fallback, then archived fallback
    render(
      renderRunSummaryBlock(
        makeSummaryProps({
          run: makeRun({
            cultivar: "  ",
            breeder: "  ",
            genetics_type: "  ",
            plant_count: -1,
            substrate_note: "  ",
            status: "active",
            active_phase_label: "  Late Flower  ",
            average_stability_score: -5,
          }),
          showFacts: false,
        }),
      ),
      host,
    );
    expect(host.querySelector(".jr-status-inline")?.textContent?.trim()).toBe("Late Flower");
    expect(host.querySelector(".jr-status-dot")?.classList.contains("is-active")).toBe(true);
    expect(host.querySelector(".jr-run-facts")).toBeNull();

    render(
      renderRunSummaryBlock(
        makeSummaryProps({
          run: makeRun({
            genetics_type: null,
            status: "active",
            active_phase_label: "   ",
          }),
          showFacts: false,
        }),
      ),
      host,
    );
    expect(host.querySelector(".jr-status-inline")?.textContent?.trim()).toBe(
      EN_LABELS.status_active,
    );

    render(
      renderRunSummaryBlock(
        makeSummaryProps({
          run: makeRun({
            genetics_type: null,
            status: "completed",
            active_phase_label: "Late Flower",
          }),
          showFacts: false,
        }),
      ),
      host,
    );
    expect(host.querySelector(".jr-status-inline")?.textContent?.trim()).toBe(
      EN_LABELS.status_completed,
    );
    expect(host.querySelector(".jr-status-dot")?.classList.contains("is-active")).toBe(false);
  });
});

describe("renderSearchBar", () => {
  it("returns nothing when closed and renders controlled live() search input with Escape-to-clear", () => {
    expect(renderSearchBar(makeSearchProps({ open: false }))).toBe(nothing);

    const onQueryChange = vi.fn();
    const onClearQuery = vi.fn();
    const host = mountHost();
    const props = makeSearchProps({
      searchQuery: "calmag",
      onQueryChange,
      onClearQuery,
    });
    render(renderSearchBar(props), host);

    const panel = host.querySelector<HTMLElement>("#jr-search-panel")!;
    expect(panel.getAttribute("role")).toBe("search");
    expect(panel.getAttribute("aria-label")).toBe(EN_LABELS.search_toggle);

    const input = host.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
    expect(input.value).toBe("calmag");
    expect(input.getAttribute("autocomplete")).toBe("off");
    expect(input.getAttribute("enterkeyhint")).toBe("search");

    // Mutate DOM input without changing props.searchQuery -> live() restores controlled value
    input.value = "stale-typed";
    input.dispatchEvent(new Event("input"));
    expect(onQueryChange).toHaveBeenCalledWith("stale-typed");
    render(renderSearchBar(props), host);
    expect(input.value).toBe("calmag");

    // Escape clears non-empty query and prevents propagation, unless modifier or IME composing
    const parentKeydown = vi.fn();
    host.addEventListener("keydown", parentKeydown);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", ctrlKey: true, bubbles: true }),
    );
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true }),
    );
    expect(onClearQuery).not.toHaveBeenCalled();

    const escEv = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(true);
    expect(onClearQuery).toHaveBeenCalledTimes(1);
    expect(parentKeydown).toHaveBeenCalledTimes(2); // stopped on plain Escape

    const clearBtn = host.querySelector<HTMLButtonElement>('[data-clear-search="true"]')!;
    expect(clearBtn.getAttribute("aria-label")).toBe(EN_LABELS.search_clear);
    expect(clearBtn.getAttribute("title")).toBe(EN_LABELS.search_clear);
    clearBtn.click();
    expect(onClearQuery).toHaveBeenCalledTimes(2);

    // Empty or non-string query hides clear button and does not intercept Escape
    render(
      renderSearchBar(
        makeSearchProps({
          searchQuery: null as unknown as string,
          showTagFilters: false,
          onClearQuery,
        }),
      ),
      host,
    );
    expect(input.value).toBe("");
    expect(host.querySelector('[data-clear-search="true"]')).toBeNull();
    expect(host.querySelector(".jr-cat-pills")).toBeNull();
    const emptyEsc = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(emptyEsc);
    expect(emptyEsc.defaultPrevented).toBe(false);
    expect(onClearQuery).toHaveBeenCalledTimes(2);
  });

  it("deduplicates NFC/case tags, rejects blank tags, stays prototype-safe, and supports LTR/RTL pill keyboard nav", () => {
    const onToggleTag = vi.fn();
    const onTogglePhotosOnly = vi.fn();
    const tags: JournalTagMeta[] = [
      { id: "   ", label: "Blank", icon: "" },
      { id: "blüte", label: "Blüte", icon: "" },
      { id: "BLU\u0308TE", label: "Duplicate NFD", icon: "mdi:flower" },
      { id: "toString", label: "  ", icon: "" },
      { id: "__proto__", label: "Proto Tag", icon: "" },
    ];

    const host = renderIntoDiv(
      renderSearchBar(
        makeSearchProps({
          filterTags: tags,
          selectedTagFilter: "blu\u0308te",
          showPhotosOnlyToggle: true,
          photosOnly: true,
          onToggleTag,
          onTogglePhotosOnly,
        }),
      ),
      "ltr",
    );

    const pillsWrap = host.querySelector<HTMLElement>(".jr-cat-pills")!;
    const pills = Array.from(pillsWrap.querySelectorAll<HTMLButtonElement>("button.jr-cat-pill"));
    expect(pills).toHaveLength(4); // photos-only + blüte + toString + __proto__

    // Photos-only toggle active state
    expect(pills[0].dataset.togglePhotosOnly).toBe("true");
    expect(pills[0].getAttribute("aria-pressed")).toBe("true");
    expect(pills[0].classList.contains("is-selected")).toBe(true);
    pills[0].click();
    expect(onTogglePhotosOnly).toHaveBeenCalledTimes(1);

    // NFD selectedTagFilter matches NFC blüte tag
    expect(pills[1].dataset.filterTag).toBe("blüte");
    expect(pills[1].getAttribute("aria-pressed")).toBe("true");
    expect(pills[1].classList.contains("is-selected")).toBe(true);
    pills[1].click();
    expect(onToggleTag).toHaveBeenCalledWith("blüte");

    // Prototype keys fall back safely to default color/icon and blank label falls back to id
    expect(pills[2].dataset.filterTag).toBe("toString");
    expect(pills[2].textContent?.trim()).toBe("toString");
    expect(pills[2].getAttribute("style")).toBe("--cat-color: #607d8b");
    expect(pills[2].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tag-outline");
    expect(pills[3].getAttribute("style")).toBe("--cat-color: #607d8b");
    expect(pills[3].querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tag-outline");

    // LTR arrow / Home / End focus movement
    pills[0].focus();
    pills[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement).toBe(pills[1]);
    pills[1].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(pills[3]);
    pills[3].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(document.activeElement).toBe(pills[0]);

    // Modifier chords, direct container target, and non-Element text target are safely ignored
    pills[0].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }),
    );
    expect(document.activeElement).toBe(pills[0]);
    pillsWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const textNode = document.createTextNode("x");
    pillsWrap.appendChild(textNode);
    textNode.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement).toBe(pills[0]);

    // RTL reverses ArrowLeft / ArrowRight direction
    const rtlHost = renderIntoDiv(
      renderSearchBar(
        makeSearchProps({
          showPhotosOnlyToggle: true,
          photosOnly: false,
          onTogglePhotosOnly,
          filterTags: [{ id: "training", label: "Training", icon: "mdi:content-cut" }],
        }),
      ),
      "rtl",
    );
    const rtlPills = Array.from(
      rtlHost.querySelectorAll<HTMLButtonElement>(".jr-cat-pills button.jr-cat-pill"),
    );
    expect(rtlPills[0].getAttribute("aria-pressed")).toBe("false");
    rtlPills[0].focus();
    rtlPills[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(document.activeElement).toBe(rtlPills[1]);

    // Single-button pill group safely no-ops on arrow keydown
    const singleHost = renderIntoDiv(
      renderSearchBar(
        makeSearchProps({
          filterTags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
        }),
      ),
    );
    const singlePill = singleHost.querySelector<HTMLButtonElement>("button.jr-cat-pill")!;
    singlePill.focus();
    const singleEv = new KeyboardEvent("keydown", {
      key: "ArrowRight",
      bubbles: true,
      cancelable: true,
    });
    singlePill.dispatchEvent(singleEv);
    expect(singleEv.defaultPrevented).toBe(false);
  });
});

describe("renderActiveFilters", () => {
  it("returns nothing when no clearable filter chip would render", () => {
    expect(renderActiveFilters(makeActiveFiltersProps())).toBe(nothing);
    // Un-clearable optional filters or whitespace-only values must never produce an empty wrapper div
    expect(
      renderActiveFilters(
        makeActiveFiltersProps({
          selectedPhaseLabel: "   ",
          selectedTag: { id: "   ", label: "   ", icon: "" },
          selectedCameraLabel: "Top View",
          onClearCamera: undefined,
          starredOnly: true,
          onClearStarred: undefined,
          photosOnly: true,
          onClearPhotosOnly: undefined,
          queryLower: "   ",
          searchQueryTrimmed: "Ignored when queryLower blank",
          activeFilterCount: 5,
        }),
      ),
    ).toBe(nothing);
  });

  it("renders all active filter chips with WCAG 2.5.3 label-in-name, locale quotes, clear-all rules, and keyboard nav", () => {
    const callbacks = {
      onClearPhase: vi.fn(),
      onClearTag: vi.fn(),
      onClearCamera: vi.fn(),
      onClearStarred: vi.fn(),
      onClearPhotosOnly: vi.fn(),
      onClearQuery: vi.fn(),
      onClearAll: vi.fn(),
    };

    const host = renderIntoDiv(
      renderActiveFilters(
        makeActiveFiltersProps({
          lang: "de",
          labels: DE_LABELS,
          selectedPhaseLabel: "  Frühe Blüte  ",
          selectedTag: { id: "toString", label: "  ", icon: "" },
          selectedCameraLabel: "  Krone  ",
          starredOnly: true,
          photosOnly: true,
          queryLower: "calmag",
          searchQueryTrimmed: "",
          activeFilterCount: Number.NaN,
          ...callbacks,
        }),
      ),
    );

    const group = host.querySelector<HTMLElement>('[data-active-filters="true"]')!;
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-label")).toBe(DE_LABELS.filter_btn);

    const phaseChip = host.querySelector<HTMLButtonElement>('[data-clear-phase-filter="true"]')!;
    expect(phaseChip.textContent?.trim()).toBe("Frühe Blüte");
    expect(phaseChip.getAttribute("aria-label")).toBe(`Frühe Blüte – ${DE_LABELS.clear_filters}`);
    phaseChip.click();
    expect(callbacks.onClearPhase).toHaveBeenCalledTimes(1);

    const tagChip = host.querySelector<HTMLButtonElement>('[data-clear-tag-filter="true"]')!;
    expect(tagChip.textContent?.trim()).toBe("toString");
    expect(tagChip.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:tag-outline");
    expect(tagChip.getAttribute("aria-label")).toBe(`toString – ${DE_LABELS.clear_filters}`);
    tagChip.click();
    expect(callbacks.onClearTag).toHaveBeenCalledTimes(1);

    const camChip = host.querySelector<HTMLButtonElement>('[data-clear-camera-filter="true"]')!;
    expect(camChip.getAttribute("aria-label")).toBe(`Krone – ${DE_LABELS.clear_filters}`);
    camChip.click();
    expect(callbacks.onClearCamera).toHaveBeenCalledTimes(1);

    const starChip = host.querySelector<HTMLButtonElement>('[data-clear-starred-filter="true"]')!;
    expect(starChip.getAttribute("aria-label")).toBe(
      `${DE_LABELS.filter_starred} – ${DE_LABELS.clear_filters}`,
    );
    starChip.click();
    expect(callbacks.onClearStarred).toHaveBeenCalledTimes(1);

    const photosChip = host.querySelector<HTMLButtonElement>('[data-clear-photos-filter="true"]')!;
    expect(photosChip.getAttribute("aria-label")).toBe(
      `${DE_LABELS.filter_has_photos} – ${DE_LABELS.clear_filters}`,
    );
    photosChip.click();
    expect(callbacks.onClearPhotosOnly).toHaveBeenCalledTimes(1);

    // Falls back to queryLower when searchQueryTrimmed is blank, using German typographic quotes
    const queryChip = host.querySelector<HTMLButtonElement>('[data-clear-query-chip="true"]')!;
    expect(queryChip.textContent?.trim()).toBe("„calmag“");
    expect(queryChip.getAttribute("aria-label")).toBe(`„calmag“ – ${DE_LABELS.search_clear}`);
    queryChip.click();
    expect(callbacks.onClearQuery).toHaveBeenCalledTimes(1);

    // Even with NaN activeFilterCount, renderedChipCount > 1 still shows Clear all
    const clearAllBtn = host.querySelector<HTMLButtonElement>('[data-clear-all-filters="true"]')!;
    clearAllBtn.click();
    expect(callbacks.onClearAll).toHaveBeenCalledTimes(1);

    // Arrow key navigation moves across filter chips and Clear all button
    phaseChip.focus();
    phaseChip.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(document.activeElement).toBe(tagChip);
    tagChip.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(document.activeElement).toBe(clearAllBtn);
  });

  it("guards non-finite activeFilterCount on single-chip bar and keeps Clear all when calendar day filter raises count", () => {
    const host = mountHost();

    // Single chip with Infinity activeFilterCount must NOT render Clear all
    render(
      renderActiveFilters(
        makeActiveFiltersProps({
          selectedPhaseLabel: "Seedling",
          activeFilterCount: Number.POSITIVE_INFINITY,
          labels: { ...EN_LABELS, clear_filters: "   " },
        }),
      ),
      host,
    );
    const chip = host.querySelector<HTMLButtonElement>('[data-clear-phase-filter="true"]')!;
    expect(chip.getAttribute("aria-label")).toBe("Seedling");
    expect(host.querySelector('[data-clear-all-filters="true"]')).toBeNull();

    // Single chip + active calendar day filter (activeFilterCount = 2) keeps Clear all visible
    render(
      renderActiveFilters(
        makeActiveFiltersProps({
          queryLower: "calmag",
          searchQueryTrimmed: "CalMag",
          activeFilterCount: 2,
        }),
      ),
      host,
    );
    expect(host.querySelector('[data-clear-query-chip="true"]')?.textContent?.trim()).toBe(
      "“CalMag”",
    );
    expect(host.querySelector('[data-clear-all-filters="true"]')).not.toBeNull();
  });
});
