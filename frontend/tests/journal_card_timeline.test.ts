/**
 * KrautControl Journal card timeline, calendar, filtering, push reconciliation, and run-switcher tests.
 */

import assert from "node:assert/strict";
import { describe, test } from "vitest";

import {
  buildCalendarMonthGrid,
  buildMacroTimeline,
  datetimeLocalToIso,
  isoToDatetimeLocal,
  toLocalDateKey,
} from "../src/cards/journal/timeline.ts";
import { parseContentDispositionFilename } from "../src/export_client.ts";
import {
  KC_SCROLL_TO_RUN_EVENT,
  registerFullRunCard,
  requestJournalHandoff,
} from "../src/shared/nav_handoff.ts";
import type { HomeAssistant, JournalPayload, JournalRunSummary } from "../src/types.ts";
import {
  KrautControlJournalCard,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
  openEntryMenu,
} from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls, waitFor } from "./dom_helper.ts";

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T | PromiseLike<T>) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value) => {
      if (!resolveFn) throw new Error("Deferred resolve unavailable");
      resolveFn(value);
    },
    reject: (reason) => {
      if (!rejectFn) throw new Error("Deferred reject unavailable");
      rejectFn(reason);
    },
  };
}

function requireShadowRoot(card: KrautControlJournalCard): ShadowRoot {
  const root = card.shadowRoot;
  assert.ok(root, "Expected mounted journal card to expose shadowRoot");
  return root;
}

function requireEl<T extends Element>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  assert.ok(el, `Expected element matching "${selector}"`);
  return el;
}

function requireSelectedRun(payload: JournalPayload): JournalRunSummary {
  const run = payload.selected_run;
  assert.ok(run, "Expected journal payload to include selected_run");
  return run;
}

test("Pure timeline & calendar helpers compute macro segments, day climate stats, and month grid", () => {
  assert.equal(toLocalDateKey(null), "");
  assert.equal(
    parseContentDispositionFilename('attachment; filename="kraut-run-001.zip"'),
    "kraut-run-001.zip",
  );
  assert.equal(
    parseContentDispositionFilename("attachment; filename*=UTF-8''grow%20run.zip"),
    "grow run.zip",
  );
  assert.equal(parseContentDispositionFilename(null), null);

  const sourceIso = "2026-06-14T12:30:00+00:00";
  const localDt = isoToDatetimeLocal(sourceIso);
  assert.match(localDt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  const roundTrippedIso = datetimeLocalToIso(localDt);
  assert.ok(roundTrippedIso);
  assert.ok(roundTrippedIso.endsWith("Z"));
  assert.equal(Date.parse(roundTrippedIso), Date.parse(sourceIso));
  assert.equal(datetimeLocalToIso(""), null);
  assert.equal(datetimeLocalToIso("not-a-date"), null);

  const payload = makeJournalPayload({
    phases: [
      {
        phase: "seedling",
        phase_label: "Seedling",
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
  });
  const selectedRun = requireSelectedRun(payload);
  const model = buildMacroTimeline(
    selectedRun,
    payload.phases,
    payload.snapshots,
    payload.timeline,
    Date.parse("2026-06-15T08:00:00+00:00"),
  );
  assert.equal(model.segments.length, 2);
  const pctTotal = model.segments.reduce((s, seg) => s + seg.widthPct, 0);
  assert.ok(Math.abs(pctTotal - 100) < 0.05);
  assert.equal(model.days.length, 3);

  const day14Key = toLocalDateKey("2026-06-14T12:00:00+00:00");
  const day14 = model.daysByDate.get(day14Key);
  assert.ok(day14);
  assert.equal(day14.photoCount, 1);
  assert.equal(day14.noteCount, 1);
  assert.ok(day14.climateSummary);
  assert.equal(day14.climateSummary.sampleCount, 1);
  assert.equal(day14.climateSummary.tempAvg, 25.0);
  assert.equal(day14.climateSummary.rhAvg, 60);
  assert.equal(day14.climateSummary.vpdAvg, 1.12);

  // One entry with text + 3 attached photos contributes its climate sample exactly once,
  // while a separate entry on the same day contributes a 2nd independent sample.
  const multiPhotoModel = buildMacroTimeline(
    selectedRun,
    payload.phases,
    [
      {
        entry_id: "e-multi",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snaps/p1.jpg",
        image_url: "/media/p1.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        source: "camera",
        canopy_temp_c: 20.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
      },
      {
        entry_id: "e-multi",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snaps/p2.jpg",
        image_url: "/media/p2.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        source: "camera",
        canopy_temp_c: 20.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
      },
      {
        entry_id: "e-multi",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snaps/p3.jpg",
        image_url: "/media/p3.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        source: "camera",
        canopy_temp_c: 20.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
      },
    ],
    [
      makeTimelineItem({
        id: "j-multi",
        entry_id: "e-multi",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        content: "Multi-photo entry",
        canopy_temp_c: 20.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
        media: [
          makeMediaItem({ file_path: "snaps/p1.jpg" }),
          makeMediaItem({ file_path: "snaps/p2.jpg" }),
          makeMediaItem({ file_path: "snaps/p3.jpg" }),
        ],
      }),
      makeTimelineItem({
        id: "j-second",
        entry_id: "e-second",
        timestamp_utc: "2026-06-14T12:30:00+00:00",
        content: "Evening check",
        canopy_temp_c: 30.0,
        canopy_rh_pct: 50,
        leaf_vpd_kpa: 1.4,
      }),
    ],
    Date.parse("2026-06-15T08:00:00+00:00"),
  );
  const multiDay = multiPhotoModel.daysByDate.get(day14Key);
  assert.ok(multiDay?.climateSummary);
  assert.equal(multiDay.photoCount, 3);
  assert.equal(multiDay.climateSummary.sampleCount, 2);
  // Equal weighting: (20 + 30) / 2 = 25 (NOT (20+20+20+20+30)/5 = 22)
  assert.equal(multiDay.climateSummary.tempMin, 20);
  assert.equal(multiDay.climateSummary.tempMax, 30);
  assert.equal(multiDay.climateSummary.tempAvg, 25);
  assert.equal(multiDay.climateSummary.rhAvg, 55);
  assert.equal(multiDay.climateSummary.vpdAvg, 1.2);

  // June 2026 starts on Monday and has 30 days -> 5 Monday-first rows (35 cells).
  const grid = buildCalendarMonthGrid(
    2026,
    5,
    model.daysByDate,
    model.startDateKey,
    model.endDateKey,
  );
  assert.equal(grid.length, 35);
  assert.equal(grid[0].dateKey, "2026-06-01");
  assert.equal(grid[29].dateKey, "2026-06-30");
  assert.equal(grid[30].dateKey, null);
  const cell14 = grid.find((c) => c.dateKey === day14Key);
  assert.ok(cell14?.bucket);
  assert.equal(cell14.inRunRange, true);
});

describe("Lit Journal sparse payloads, default labels, and bare items", () => {
  const sparseEmptyRun: JournalRunSummary = {
    run_id: "run-empty",
    selector: "run-empty",
    run_name: "",
    status: "completed",
    active_phase: null,
    active_phase_label: null,
    genetics_type: null,
    started_at: null,
    finished_at: null,
    total_days: 0,
    flower_days: 0,
    total_energy_kwh: 0,
    currency: "EUR",
    average_stability_score: null,
    journal_count: 0,
    snapshot_count: 0,
    has_timelapse: false,
    timelapse_url: null,
    notes: null,
  };

  // Fixed UTC midday timestamps ensure all items stay on the same local date in every timezone.
  const fixedAnchorDate = "2026-06-14";
  const makeBareItemsPayload = (): JournalPayload => ({
    found: true,
    language: "en",
    entry_id: "entry-sparse",
    growbox: "",
    status_entity_id: "",
    phase_entity_id: "",
    has_camera: true,
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    runs: [
      {
        ...sparseEmptyRun,
        run_id: "run-sparse-2",
        selector: "current",
        status: "active",
        active_phase: "early_veg",
        active_phase_label: "Early Veg",
        started_at: "not-a-valid-date",
        total_days: 5,
        flower_days: 2,
        snapshot_count: 1,
        timelapse_url: "/api/timelapse.gif",
      },
    ],
    selected_run: {
      ...sparseEmptyRun,
      run_id: "run-sparse-2",
      selector: "current",
      status: "active",
      active_phase: "early_veg",
      active_phase_label: "Early Veg",
      started_at: "not-a-valid-date",
      total_days: 5,
      flower_days: 2,
      snapshot_count: 1,
      timelapse_url: "/api/timelapse.gif",
    },
    snapshots: [
      {
        entry_id: "bare-snap",
        captured_at: `${fixedAnchorDate}T12:15:00+00:00`,
        file_path: "snapshots/no_url.jpg",
        image_url: "",
        run_day: 5,
        phase: "early_veg",
        phase_label: "",
        phase_day: 5,
        slot_key: null,
        source: "camera",
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
      },
    ],
    timeline: [
      makeTimelineItem({
        id: "milestone-1",
        entry_id: "milestone-1",
        timestamp_utc: `${fixedAnchorDate}T12:10:00+00:00`,
        phase: "early_veg",
        phase_label: "",
        tags: ["milestone"],
        tag_labels: ["Milestone"],
        primary_tag: "milestone",
        primary_icon: "mdi:flag-checkered",
        content: "First pistil sighted",
      }),
      makeTimelineItem({
        id: "bare-journal",
        entry_id: "e-bare",
        timestamp_utc: "",
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: [],
        tag_labels: [],
        primary_tag: "",
        primary_icon: "mdi:note-text-outline",
        content: "",
        media: [
          makeMediaItem({
            file_path: "snapshots/orphan-no-media.jpg",
            image_url: "/api/orphan-no-media.jpg",
            captured_at: "",
          }),
        ],
      }),
      makeTimelineItem({
        id: "bare-snap",
        entry_id: "bare-snap",
        timestamp_utc: `${fixedAnchorDate}T12:15:00+00:00`,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        content: "",
        media: [
          makeMediaItem({
            file_path: "snapshots/toggle.jpg",
            image_url: null,
          }),
        ],
      }),
      makeTimelineItem({
        id: "bare-phase",
        entry_id: "bare-phase",
        timestamp_utc: `${fixedAnchorDate}T12:00:00+00:00`,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        content: "",
      }),
    ],
    preset_tags: [{ id: "custom_cat", label: "Custom", icon: "mdi:star" }],
  });

  test("handles empty sparse payload, config.entity export fallback, note submit, and state-change reload", async () => {
    stubObjectUrls(() => "blob:sparse-test");

    // Simulate a degraded backend payload where collection arrays are missing at runtime.
    const emptyPayload: Record<string, unknown> = {
      found: true,
      language: "en",
      entry_id: "",
      growbox: "",
      status_entity_id: "",
      phase_entity_id: "",
      has_camera: false,
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      can_capture_snapshot_now: false,
      selected_run: sparseEmptyRun,
    };

    const mock = createMockHass({
      language: "en",
      states: { "sensor.fallback_tent": { state: "optimal" } },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/journal") return emptyPayload;
        if (msg.type === "call_service" && msg.service === "export_run_data") {
          return { response: { content: "# Report" } };
        }
        return { response: { entry: { entry_id: "new-sparse" } } };
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { entity: "sensor.fallback_tent" },
      hass: mock.hass,
    });
    const root = requireShadowRoot(card);

    // Empty macro timeline & no ZIP button when entry_id/urls missing
    assert.equal(root.querySelector('[data-macro-timeline="true"]'), null);
    assert.equal(root.querySelector(".jr-gallery-wrap"), null);
    const exportToggle = requireEl<HTMLButtonElement>(root, '[data-toggle-export="true"]');
    assert.equal(exportToggle.getAttribute("aria-expanded"), "false");
    exportToggle.click();
    await settle(card);
    assert.equal(exportToggle.getAttribute("aria-expanded"), "true");
    assert.equal(root.querySelector('[data-journal-export="zip"]'), null);

    // Export MD works via config.entity fallback and default growbox name ("Growbox")
    requireEl<HTMLButtonElement>(root, '[data-journal-export="markdown"]').click();
    await settle(card);
    const exportCall = mock.wsCalls.find(
      (c) => c.type === "call_service" && c.service === "export_run_data",
    );
    assert.ok(exportCall);
    assert.deepEqual(exportCall.target, { entity_id: "sensor.fallback_tent" });
    assert.equal(
      (exportCall.service_data as Record<string, unknown> | undefined)?.format,
      "markdown",
    );

    // Archived run with finished_at: null submits note via config.entity fallback and run_id
    const composerToggle = requireEl<HTMLButtonElement>(root, '[data-toggle-composer="true"]');
    composerToggle.click();
    await settle(card);
    assert.equal(composerToggle.getAttribute("aria-expanded"), "true");
    const noteTa = requireEl<HTMLTextAreaElement>(root, "#jr-content-input");
    noteTa.value = "Sparse note";
    noteTa.dispatchEvent(new Event("input"));
    requireEl<HTMLFormElement>(root, "form.jr-composer").dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);

    const addCall = mock.wsCalls.find(
      (c) => c.type === "call_service" && c.service === "add_journal_entry",
    );
    assert.ok(addCall);
    assert.deepEqual(addCall.target, { entity_id: "sensor.fallback_tent" });
    const addData = addCall.service_data as Record<string, unknown> | undefined;
    assert.equal(addData?.content, "Sparse note");
    assert.equal(addData?.run_id, "run-empty");

    // State transition on config.entity fallback triggers live reload
    const journalCallsBefore = mock.wsCalls.filter(
      (c) => c.type === "kraut_control/journal",
    ).length;
    card.hass = {
      ...mock.hass,
      states: { "sensor.fallback_tent": { state: "warming" } },
    };
    await settle(card);
    assert.equal(
      mock.wsCalls.filter((c) => c.type === "kraut_control/journal").length,
      journalCallsBefore + 1,
    );
  });

  test("renders milestone markers, no-climate day summary, imageless placeholders, dark-guard default, and bare entry actions", async () => {
    stubObjectUrls(() => "blob:sparse-test");
    const barePayload = makeBareItemsPayload();
    const anchorDayKey = toLocalDateKey(`${fixedAnchorDate}T12:10:00+00:00`);

    const mock = createMockHass({
      language: "en",
      states: { "sensor.fallback_tent": { state: "warming" } },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/journal") return barePayload;
        return { response: { entry: { entry_id: "new-sparse" } } };
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { entity: "sensor.fallback_tent" },
      hass: mock.hass,
    });
    const root = requireShadowRoot(card);

    // Milestone indicator renders in the collapsible calendar grid
    requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
    await settle(card);
    assert.ok(root.querySelector(".jr-cal-grid .jr-mini-dot.is-milestone"));

    // Select anchored day from calendar -> day summary renders no-climate copy and counts
    const anchorCell = requireEl<HTMLButtonElement>(root, `[data-cal-day="${anchorDayKey}"]`);
    assert.ok((anchorCell.getAttribute("aria-label") || "").includes("Milestone"));
    anchorCell.click();
    await settle(card);
    const daySummary = requireEl<HTMLElement>(root, '[data-day-summary="true"]');
    assert.ok((daySummary.textContent || "").includes("No climate samples recorded on this day."));
    assert.ok((daySummary.textContent || "").includes("1 photo(s)"));
    assert.ok((daySummary.textContent || "").includes("2 note(s)"));
    requireEl<HTMLButtonElement>(root, '[data-clear-day-filter="true"]').click();
    await settle(card);
    assert.equal(root.querySelector('[data-day-summary="true"]'), null);

    // Photos tab renders placeholder for imageless snapshot and opens timelapse
    requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
    await settle(card);
    assert.ok(root.querySelector(".jr-gallery-wrap .jr-thumb-placeholder"));
    requireEl<HTMLButtonElement>(root, '[data-open-timelapse="true"]').click();
    await settle(card);
    assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Run timelapse"));
    requireEl<HTMLButtonElement>(root, '[data-close-lightbox="true"]').click();
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

    // Switch back to Timeline tab
    requireEl<HTMLButtonElement>(root, 'button[data-filter="all"]').click();
    await settle(card);

    // Composer falls back to default dark-guard label and disables submit on empty draft
    requireEl<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    assert.ok(
      (root.querySelector('[data-dark-guard="true"]')?.textContent || "").includes(
        "Flowering dark period",
      ),
    );
    const noteTa = requireEl<HTMLTextAreaElement>(root, "#jr-content-input");
    noteTa.value = "";
    noteTa.dispatchEvent(new Event("input"));
    await settle(card);
    assert.equal(
      requireEl<HTMLButtonElement>(root, 'form.jr-composer button[type="submit"]').disabled,
      true,
    );

    // Click standalone photo on bare journal entry -> lightbox with empty subtitle & honest error + retry
    requireEl<HTMLButtonElement>(root, '[data-entry-id="e-bare"] .jr-inline-photo').click();
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-sub"), null);
    assert.ok(root.querySelector('[data-lightbox-error="true"]'));
    assert.ok(root.querySelector('[data-lightbox-retry="true"]'));
    requireEl<HTMLButtonElement>(root, '[data-close-lightbox="true"]').click();
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

    // Click edit on bare journal entry via overflow menu (empty tags & text, photo still linked)
    await openEntryMenu(card, "e-bare");
    requireEl<HTMLButtonElement>(root, '[data-edit-entry="e-bare"]').click();
    await settle(card);
    const bareEditForm = requireEl<HTMLFormElement>(root, '[data-edit-entry-form="e-bare"]');
    assert.equal(
      requireEl<HTMLTextAreaElement>(bareEditForm, '[data-edit-content="e-bare"]').value,
      "",
    );

    // Toggle snapshot entry delete confirm ON then OFF via unified overflow menu delete action
    await openEntryMenu(card, "bare-snap");
    requireEl<HTMLButtonElement>(root, '[data-delete-entry="bare-snap"]').click();
    await settle(card);
    const confirmBar = requireEl<HTMLElement>(root, '[data-confirm-delete-entry="bare-snap"]');
    assert.equal(confirmBar.getAttribute("role"), "region");
    await openEntryMenu(card, "bare-snap");
    requireEl<HTMLButtonElement>(root, '[data-delete-entry="bare-snap"]').click();
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-delete-entry="bare-snap"]'), null);
  });
});

test("Lit Journal guards re-entrant in-flight actions and syncs push subscription on run switch", async () => {
  const pendingResolvers: Array<() => void> = [];
  const serviceCalls: string[] = [];
  stubObjectUrls(() => "blob:guard-test");

  const payload = makeJournalPayload({
    timeline: [
      makeTimelineItem({
        id: "journal-abc",
        entry_id: "abc",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        content: "Existing note",
      }),
      makeTimelineItem({
        id: "journal-snap-0",
        entry_id: "snap-0",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        content: "",
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/day010.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
          }),
        ],
      }),
    ],
  });

  // Pass callService: null so every service mutation flows through callWS and can be held in-flight.
  const mock = createMockHass<JournalPayload>({
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    subscribe: "manual",
    callService: null,
    callWS: (msg) => {
      if (msg.type === "kraut_control/journal") {
        return Promise.resolve(payload);
      }
      if (msg.type === "call_service") {
        serviceCalls.push(String(msg.service));
        const deferred = createDeferred<{
          response: { content: string; entry: { entry_id: string } };
        }>();
        pendingResolvers.push(() =>
          deferred.resolve({ response: { content: "# Report", entry: { entry_id: "x" } } }),
        );
        return deferred.promise;
      }
      return Promise.resolve({});
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: mock.hass,
  });
  mock.pushEvent(payload);
  await settle(card);
  const root = requireShadowRoot(card);

  const flushPending = async (): Promise<void> => {
    while (pendingResolvers.length > 0) {
      const next = pendingResolvers.shift();
      next?.();
    }
    await settle(card);
  };

  // 1) In-flight Edit Run save blocks duplicate submit
  requireEl<HTMLButtonElement>(root, '[data-toggle-edit-run="true"]').click();
  await settle(card);
  const runForm = requireEl<HTMLFormElement>(root, '[data-edit-run-panel="true"]');
  runForm.dispatchEvent(new Event("submit", { cancelable: true }));
  runForm.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(serviceCalls.filter((s) => s === "update_run_metadata").length, 1);
  await flushPending();

  // 2) In-flight Composer submit shows "Saving…" and blocks duplicate submit
  requireEl<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
  await settle(card);
  const noteTa = requireEl<HTMLTextAreaElement>(root, "#jr-content-input");
  noteTa.value = "In-flight note";
  noteTa.dispatchEvent(new Event("input"));
  await settle(card);
  const compForm = requireEl<HTMLFormElement>(root, "form.jr-composer");
  compForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.ok(
    (compForm.querySelector('button[type="submit"]')?.textContent || "").includes("Saving"),
  );
  compForm.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(serviceCalls.filter((s) => s === "add_journal_entry").length, 1);
  await flushPending();

  // 3) In-flight Entry edit submit marks form busy and blocks duplicate submit
  await openEntryMenu(card, "abc");
  requireEl<HTMLButtonElement>(root, '[data-edit-entry="abc"]').click();
  await settle(card);
  const editForm = requireEl<HTMLFormElement>(root, '[data-edit-entry-form="abc"]');
  editForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.equal(editForm.getAttribute("aria-busy"), "true");
  editForm.dispatchEvent(new Event("submit", { cancelable: true }));
  assert.equal(serviceCalls.filter((s) => s === "update_journal_entry").length, 1);
  await flushPending();

  // 4) In-flight Snapshot capture updates aria-label, aria-busy, and disables button while pending
  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-capture-snapshot="true"]');
  snapBtn.click();
  await settle(card);
  assert.ok((snapBtn.getAttribute("aria-label") || "").includes("Capturing"));
  assert.equal(snapBtn.getAttribute("aria-busy"), "true");
  assert.equal(snapBtn.disabled, true);
  await flushPending();
  assert.equal(snapBtn.disabled, false);
  assert.equal(snapBtn.getAttribute("aria-busy"), null);

  // 5) In-flight Download inside Export drawer disables buttons & shows loading icon while pending
  const exportToggle = requireEl<HTMLButtonElement>(root, '[data-toggle-export="true"]');
  exportToggle.click();
  await settle(card);
  const mdBtn = requireEl<HTMLButtonElement>(root, '[data-journal-export="markdown"]');
  mdBtn.click();
  await settle(card);
  assert.equal(mdBtn.disabled, true);
  assert.equal(exportToggle.getAttribute("aria-busy"), "true");
  assert.equal(mdBtn.querySelector("ha-icon")?.getAttribute("icon"), "mdi:loading");
  await flushPending();
  assert.equal(mdBtn.disabled, false);
  assert.equal(exportToggle.getAttribute("aria-busy"), null);

  // 6) Switching run under push subscription sends run_id in subscribeMessage
  const runSel = requireEl<HTMLSelectElement>(root, "#jr-run-select");
  runSel.value = "run-001";
  runSel.dispatchEvent(new Event("change"));
  await settle(card);
  assert.ok(mock.subMessages.some((m) => m.run_id === "run-001"));
});

test("Lit Journal card handles WS push subscriptions, card lifecycle/config, empty/error states, and stale fetch guards", async () => {
  const card = new KrautControlJournalCard();
  assert.equal(card.getCardSize(), 6);
  assert.ok(typeof card.getGridOptions() === "object");

  card.hass = null;
  assert.equal(card.hass, null);

  // Hass without callWS or subscribeMessage shows proportional accessible skeleton loader
  const minimalHass: HomeAssistant = { ...createMockHass().hass };
  Reflect.deleteProperty(minimalHass, "callWS");
  await mountCard(card, { config: { growbox: "Main Tent" }, hass: minimalHass, settle: false });
  assert.equal(card.hass, minimalHass);
  await settle(card);
  const skeleton = requireEl<HTMLElement>(
    requireShadowRoot(card),
    '.kc-skeleton[aria-busy="true"]',
  );
  assert.equal(skeleton.getAttribute("role"), "status");

  // Push subscription path via hass.connection.subscribeMessage
  const pushMock = createMockHass<JournalPayload | { found: false; empty_message?: string }>({
    language: "en",
    states: {
      "sensor.main_tent_controller_status": { state: "optimal" },
      "select.main_tent_growth_phase": { state: "early_veg" },
    },
    subscribe: "manual",
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") {
        return makeJournalPayload();
      }
      return {};
    },
  });

  card.setConfig({ growbox: "Main Tent", entity: "sensor.main_tent_controller_status" });
  card.hass = pushMock.hass;
  await settle(card);

  assert.equal(pushMock.subMessages.length, 1);
  assert.equal(pushMock.subMessages[0].type, "kraut_control/subscribe_journal");
  assert.equal(pushMock.subMessages[0].entity_id, "sensor.main_tent_controller_status");

  pushMock.pushEvent(makeJournalPayload());
  await settle(card);
  const root = requireShadowRoot(card);
  assert.ok(root.querySelector("#jr-run-select"));

  // Push disabling live capture resets active photoMode="capture"
  requireEl<HTMLButtonElement>(root, 'button[data-toggle-composer="true"]').click();
  await settle(card);
  const captureModeBtn = requireEl<HTMLButtonElement>(root, 'button[data-photo-mode="capture"]');
  captureModeBtn.click();
  await settle(card);
  assert.equal(captureModeBtn.getAttribute("aria-pressed"), "true");

  pushMock.pushEvent(
    makeJournalPayload({
      can_capture_snapshot_now: false,
      snapshots: [],
    }),
  );
  await settle(card);
  assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);

  // Display-only setConfig does NOT trigger redundant WS refetches; language change DOES resync
  const beforeWs = pushMock.wsCalls.length;
  const beforeSubs = pushMock.subMessages.length;
  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
  });
  await settle(card);
  assert.equal(pushMock.wsCalls.length, beforeWs);
  assert.equal(pushMock.subMessages.length, beforeSubs);

  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
    language: "de",
  });
  await settle(card);
  assert.equal(pushMock.subMessages.length, beforeSubs + 1);
  assert.equal(pushMock.subMessages.at(-1)?.language, "de");
  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
    language: "en",
  });
  await settle(card);

  // Push a "not found" payload -> shows empty message, default fallback, and compact card size
  pushMock.pushEvent({ found: false, empty_message: "Custom empty growbox message" });
  await settle(card);
  assert.equal(card.getCardSize(), 2);
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes(
      "Custom empty growbox message",
    ),
  );
  pushMock.pushEvent({ found: false });
  await settle(card);
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No loaded KrautControl"),
  );

  // Disconnecting the card explicitly tears down the active push subscription.
  card.remove();
  assert.equal(pushMock.unsubscribed(), true);

  // Push subscription + fallback both failing -> triggers onError callback and renders alert
  const errPushMock = createMockHass({
    language: "en",
    subscribe: {
      async subscribeMessage() {
        throw new Error("subscribe unsupported");
      },
    },
    callWS: async () => {
      throw { message: "Push fallback failed" };
    },
  });
  const errPushCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: errPushMock.hass,
  });
  assert.ok(
    (requireShadowRoot(errPushCard).querySelector('[role="alert"]')?.textContent || "").includes(
      "Push fallback failed",
    ),
  );

  // One-shot callWS error, concurrent load guard, and stale sequence guard
  const firstFetch = createDeferred<JournalPayload>();
  const secondFetch = createDeferred<JournalPayload>();
  let callNum = 0;
  const raceCard = await mountCard(KrautControlJournalCard, {
    config: { entity: "sensor.main_tent_controller_status" },
    settle: false,
  });
  const raceMock = createMockHass({
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS: (msg) => {
      if (msg.type === "kraut_control/journal") {
        callNum += 1;
        if (callNum === 1) return firstFetch.promise;
        if (callNum === 2) return secondFetch.promise;
        return Promise.reject(new Error("Journal load failed"));
      }
      return Promise.resolve({});
    },
  });
  raceCard.hass = raceMock.hass;
  // Trigger state signature change while first load is in-flight -> hits concurrent _loading guard
  raceCard.hass = {
    ...raceMock.hass,
    states: { "sensor.main_tent_controller_status": { state: "warning" } },
  };
  assert.equal(callNum, 1);

  // Force a second load via language change in setConfig so call #1 becomes stale
  raceCard.setConfig({ entity: "sensor.main_tent_controller_status", language: "de" });
  assert.equal(callNum, 2);

  // Resolve stale #1 -> ignored because seq !== _fetchSeq
  firstFetch.resolve(makeJournalPayload());
  await settle(raceCard);
  assert.equal(requireShadowRoot(raceCard).querySelector("#jr-run-select"), null);

  // Force #3 via target change and reject stale #2 -> ignored, #3 rejects -> shows alert
  raceCard.setConfig({ entity: "sensor.other_tent_controller_status", language: "de" });
  secondFetch.reject(new Error("Stale error"));
  await settle(raceCard);
  assert.ok(
    (requireShadowRoot(raceCard).querySelector('[role="alert"]')?.textContent || "").includes(
      "Journal load failed",
    ),
  );
});

test("Lit Journal macro phase filtering, calendar ARIA grid, keyboard/month nav, and EN day climate summary", async () => {
  const payload = makeJournalPayload({
    phases: [
      {
        phase: "seedling",
        phase_label: "Seedling",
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
  });

  const mock = createMockHass({
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") return payload;
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=cal-tok` };
      }
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: mock.hass,
  });
  const root = requireShadowRoot(card);

  // 1) Phase progress bar filters directly on click, dims siblings, and supports keyboard nav + Escape
  assert.equal(root.querySelector(".jr-macro-legend"), null);
  const seedlingSeg = requireEl<HTMLButtonElement>(root, '[data-macro-phase="seedling"]');
  const earlyVegSeg = requireEl<HTMLButtonElement>(root, '[data-macro-phase="early_veg"]');
  seedlingSeg.click();
  await settle(card);
  assert.equal(seedlingSeg.getAttribute("aria-pressed"), "true");
  assert.equal(earlyVegSeg.classList.contains("is-dimmed"), true);
  assert.ok(root.querySelector('[data-clear-phase-filter="true"]'));
  // Timeline items are all in early_veg -> seedling filter leaves zero rows
  assert.equal(root.querySelectorAll(".jr-item").length, 0);

  // ArrowRight inside macro bar moves focus to next segment; Escape clears active phase filter
  seedlingSeg.focus();
  seedlingSeg.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
  );
  assert.equal(root.activeElement, earlyVegSeg);
  earlyVegSeg.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(seedlingSeg.getAttribute("aria-pressed"), "false");
  assert.equal(root.querySelector('[data-clear-phase-filter="true"]'), null);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // 2) Open calendar (anchored to June 2026) and verify WAI-ARIA grid semantics & weekday headers
  const calToggle = requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]');
  assert.equal(calToggle.getAttribute("aria-expanded"), "false");
  calToggle.click();
  await settle(card);
  assert.equal(calToggle.getAttribute("aria-expanded"), "true");
  assert.equal(calToggle.getAttribute("aria-controls"), "jr-calendar-drawer");

  const calGrid = requireEl<HTMLElement>(root, '.jr-cal-grid[role="grid"]');
  const headers = Array.from(calGrid.querySelectorAll('[role="columnheader"]')).map((el) =>
    el.textContent?.trim(),
  );
  assert.deepEqual(headers, ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"]);
  assert.equal(root.querySelectorAll(".jr-cal-legend-item").length, 3);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "June 2026",
  );

  // 3) Click Day 14 -> EN day summary displays exact climate values & counts, gridcell aria-selected="true"
  const day10Key = toLocalDateKey("2026-06-10T12:00:00+00:00");
  const day14Key = toLocalDateKey("2026-06-14T12:00:00+00:00");
  const calDay10 = requireEl<HTMLButtonElement>(root, `button[data-cal-day="${day10Key}"]`);
  const calDay14 = requireEl<HTMLButtonElement>(root, `button[data-cal-day="${day14Key}"]`);
  calDay14.click();
  await settle(card);

  assert.equal(calDay14.getAttribute("aria-pressed"), "true");
  assert.equal(calDay14.parentElement?.getAttribute("aria-selected"), "true");
  assert.equal(calDay14.getAttribute("tabindex"), "0");
  assert.equal(calDay10.getAttribute("tabindex"), "-1");

  const summary = requireEl<HTMLElement>(root, '[data-day-summary="true"]');
  const summaryText = summary.textContent || "";
  assert.ok(summaryText.includes("Day 14"));
  assert.ok(summaryText.includes("1 photo(s)"));
  assert.ok(summaryText.includes("1 note(s)"));
  assert.ok(summaryText.includes("25.0 °C"));
  assert.ok(summaryText.includes("60% RH"));
  assert.ok(summaryText.includes("1.12 kPa"));

  // 4) Calendar keyboard navigation: ArrowLeft moves roving focus to day 10, End returns to day 14,
  // Escape clears active day selection, and PageUp / PageDown shift months cleanly.
  calDay14.focus();
  calDay14.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }),
  );
  assert.equal(root.activeElement, calDay10);
  assert.equal(calDay10.tabIndex, 0);
  assert.equal(calDay14.tabIndex, -1);

  calDay10.dispatchEvent(
    new KeyboardEvent("keydown", { key: "End", bubbles: true, cancelable: true }),
  );
  assert.equal(root.activeElement, calDay14);

  calDay14.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-day-summary="true"]'), null);

  // Re-select Day 14, verify click-again toggles off, then navigate months via buttons and PageUp/PageDown
  calDay14.click();
  await settle(card);
  assert.ok(root.querySelector('[data-day-summary="true"]'));
  calDay14.click();
  await settle(card);
  assert.equal(root.querySelector('[data-day-summary="true"]'), null);

  requireEl<HTMLButtonElement>(root, '[data-cal-prev="true"]').click();
  await settle(card);
  assert.equal(requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(), "May 2026");

  requireEl<HTMLButtonElement>(root, '[data-cal-next="true"]').click();
  await settle(card);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "June 2026",
  );

  calGrid.dispatchEvent(
    new KeyboardEvent("keydown", { key: "PageDown", bubbles: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "July 2026",
  );

  calGrid.dispatchEvent(
    new KeyboardEvent("keydown", { key: "PageUp", bubbles: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "June 2026",
  );
});

describe("Lit Journal push update reconciliation and lifecycle guards", () => {
  const mountPushJournal = async () => {
    const { revoked } = stubObjectUrls("blob:push-");
    const journalWsCalls: Record<string, unknown>[] = [];
    let pendingService: Deferred<{ response: { entry: { entry_id: string } } }> | null = null;
    let pendingRefresh: Deferred<JournalPayload> | null = null;
    let holdRefresh = false;

    const snap1 = {
      entry_id: "snap-1",
      captured_at: "2026-06-10T12:00:00+00:00",
      file_path: "snapshots/main_tent/run_002/day010.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      run_day: 10,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: 10,
      slot_key: "morning",
      source: "camera" as const,
      canopy_temp_c: 24.0,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.0,
    };
    const snap2 = {
      entry_id: "snap-2",
      captured_at: "2026-06-12T12:00:00+00:00",
      file_path: "snapshots/main_tent/run_002/day012.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day012.jpg",
      run_day: 12,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: 12,
      slot_key: "morning",
      source: "camera" as const,
      canopy_temp_c: 24.5,
      canopy_rh_pct: 58,
      leaf_vpd_kpa: 1.05,
    };
    const basePayload = makeJournalPayload({
      snapshots: [snap1, snap2],
      timeline: [
        makeTimelineItem({
          id: "journal-e1",
          entry_id: "e1",
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["note"],
          tag_labels: ["Note"],
          primary_tag: "note",
          primary_icon: "mdi:note-text-outline",
          content: "Only entry on day 14",
        }),
        makeTimelineItem({
          id: "journal-e2",
          entry_id: "e2",
          timestamp_utc: "2026-06-12T12:00:00+00:00",
          run_day: 12,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["training"],
          tag_labels: ["Training"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          content: "Entry on day 12",
        }),
      ],
    });

    const mock = createMockHass<JournalPayload>({
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      subscribe: "manual",
      callService: null,
      fetchWithAuth: async () => new Response(new Blob(["img"]), { status: 200 }),
      callWS: (msg) => {
        if (msg.type === "kraut_control/journal") {
          journalWsCalls.push(msg);
          if (holdRefresh) {
            pendingRefresh = createDeferred<JournalPayload>();
            return pendingRefresh.promise;
          }
          return Promise.resolve(basePayload);
        }
        if (msg.type === "call_service") {
          pendingService = createDeferred<{ response: { entry: { entry_id: string } } }>();
          return pendingService.promise;
        }
        return Promise.resolve({});
      },
    });

    const card: KrautControlJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: mock.hass,
    });
    mock.pushEvent(basePayload);
    await settle(card);

    return {
      card,
      root: requireShadowRoot(card),
      snap1,
      snap2,
      basePayload,
      revoked,
      subMsgs: mock.subMessages,
      journalWsCalls,
      push: (payload: JournalPayload) => mock.pushEvent(payload),
      isUnsubscribed: () => mock.unsubscribed(),
      setHoldRefresh: (v: boolean) => {
        holdRefresh = v;
      },
      resolveService: () => {
        assert.ok(pendingService, "Expected in-flight service call");
        const deferred = pendingService;
        pendingService = null;
        deferred.resolve({ response: { entry: { entry_id: "e1" } } });
      },
      resolveRefresh: () => {
        assert.ok(pendingRefresh, "Expected in-flight refresh call");
        const deferred = pendingRefresh;
        pendingRefresh = null;
        deferred.resolve(basePayload);
      },
    };
  };

  test("validates photo card markup and resets day filter and orphaned inline edit on push removal", async () => {
    const { card, root, basePayload, push } = await mountPushJournal();

    // Verify valid HTML5 inside .jr-photo-card in Photos tab (no <div> inside <button>)
    requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
    await settle(card);
    const thumbBtn = requireEl<HTMLButtonElement>(root, "button.jr-photo-card");
    assert.equal(thumbBtn.querySelector("div"), null);
    requireEl<HTMLButtonElement>(root, 'button[data-filter="all"]').click();
    await settle(card);

    // Selecting day 14 via calendar then push removes day 14's only entry -> day filter resets automatically
    requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
    await settle(card);
    const day14Key = toLocalDateKey("2026-06-14T12:00:00+00:00");
    requireEl<HTMLButtonElement>(root, `button[data-cal-day="${day14Key}"]`).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);

    // Open inline edit on e1 via overflow menu (verify pre-filled text and A11y attributes)
    await openEntryMenu(card, "e1");
    requireEl<HTMLButtonElement>(root, '[data-edit-entry="e1"]').click();
    await settle(card);
    const editForm = requireEl<HTMLFormElement>(root, '[data-edit-entry-form="e1"]');
    assert.equal(editForm.querySelector(".jr-cat-pills")?.getAttribute("role"), "group");
    const editTa = requireEl<HTMLTextAreaElement>(editForm, '[data-edit-content="e1"]');
    assert.equal(editTa.value, "Only entry on day 14");
    assert.ok(editForm.querySelector(`label[for="${editTa.id}"]`));
    const editTsInput = requireEl<HTMLInputElement>(editForm, '[data-edit-ts="e1"]');
    assert.ok(editForm.querySelector(`label[for="${editTsInput.id}"]`));

    // Push removes e1 -> day filter AND orphaned inline edit reset, day 12 entry becomes visible
    push({
      ...basePayload,
      timeline: basePayload.timeline.filter((item) => item.entry_id !== "e1"),
    });
    await settle(card);
    assert.equal(root.querySelector('[data-edit-entry-form="e1"]'), null);
    assert.equal(root.querySelector('[data-day-summary="true"]'), null);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    assert.ok((root.textContent || "").includes("Entry on day 12"));
  });

  test("handles lightbox keyboard nav, focus trap, Escape confirm cancel, and push snapshot re-indexing/close", async () => {
    const { card, root, snap2, basePayload, push } = await mountPushJournal();

    requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, '[data-snap-idx="1"]').click();
    await settle(card);
    const lbDialog = requireEl<HTMLElement>(root, ".jr-lightbox-dialog");
    assert.equal(lbDialog.getAttribute("role"), "dialog");
    assert.equal(lbDialog.getAttribute("aria-modal"), "true");
    assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

    // Alt+ArrowLeft must NOT navigate lightbox
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, cancelable: true }),
    );
    await settle(card);
    assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

    // Tab focus trap inside lightbox wraps between last and first focusable
    const focusables = Array.from(lbDialog.querySelectorAll<HTMLElement>("button:not([disabled])"));
    assert.ok(focusables.length >= 2);
    focusables[focusables.length - 1].focus();
    const tabEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    window.dispatchEvent(tabEv);
    assert.equal(tabEv.defaultPrevented, true);
    assert.equal(root.activeElement, focusables[0]);

    const shiftTabEv = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      cancelable: true,
    });
    window.dispatchEvent(shiftTabEv);
    assert.equal(shiftTabEv.defaultPrevented, true);
    assert.equal(root.activeElement, focusables[focusables.length - 1]);

    // Escape dismisses delete confirmation without closing the lightbox
    requireEl<HTMLButtonElement>(root, '[data-lightbox-delete="true"]').click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-lightbox-delete="true"]'));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));

    // Push removes snap1 while lightbox is on snap2 -> snapshotIndex re-indexes to 0 (single snap)
    push({ ...basePayload, snapshots: [snap2] });
    await settle(card);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));
    assert.equal(root.querySelector(".jr-lightbox-nav"), null);

    // Push removes snap2 -> lightbox closes automatically
    push({ ...basePayload, snapshots: [] });
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
  });

  test("awaits push refresh on CRUD, guards run switch during in-flight submit, and cleans up on hass=null", async () => {
    const {
      card,
      root,
      revoked,
      subMsgs,
      journalWsCalls,
      isUnsubscribed,
      setHoldRefresh,
      resolveService,
      resolveRefresh,
    } = await mountPushJournal();

    // Load Photos tab once so cached media blob URLs are populated for teardown verification
    requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
    await settle(card);
    requireEl<HTMLButtonElement>(root, 'button[data-filter="all"]').click();
    await settle(card);

    // Push-mode CRUD awaits wsSub.refresh() before clearing submitting flag and closing edit form
    setHoldRefresh(true);
    await openEntryMenu(card, "e1");
    requireEl<HTMLButtonElement>(root, '[data-edit-entry="e1"]').click();
    await settle(card);
    requireEl<HTMLFormElement>(root, '[data-edit-entry-form="e1"]').dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);
    assert.ok(
      (root.querySelector('[data-save-entry-edit="e1"]')?.textContent || "").includes("Saving"),
    );
    resolveService();
    await settle(card);
    // Still waiting for wsSub.refresh() -> callWS was invoked once and refresh hasn't finished
    assert.equal(journalWsCalls.length, 1);
    resolveRefresh();
    await settle(card);
    assert.equal(root.querySelector('[data-edit-entry-form="e1"]'), null);
    setHoldRefresh(false);

    // Switching run during in-flight mutation does NOT fire duplicate callWS or reload old run
    const callsBeforeSwitch = journalWsCalls.length;
    requireEl<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
    await settle(card);
    const noteTa = requireEl<HTMLTextAreaElement>(root, "#jr-content-input");
    noteTa.value = "Draft on run-002";
    noteTa.dispatchEvent(new Event("input"));
    await settle(card);
    requireEl<HTMLFormElement>(root, "form.jr-composer").dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);

    // User switches to archived run-001 while submit is still in flight
    const runSel = requireEl<HTMLSelectElement>(root, "#jr-run-select");
    runSel.value = "run-001";
    runSel.dispatchEvent(new Event("change"));
    await settle(card);
    assert.equal(journalWsCalls.length, callsBeforeSwitch);
    assert.ok(subMsgs.some((m) => m.run_id === "run-001"));
    assert.equal(root.querySelector("form.jr-composer"), null);

    // Resolve old mutation -> must NOT reload run-002
    resolveService();
    await settle(card);
    assert.equal(journalWsCalls.length, callsBeforeSwitch);

    // Setting hass = null tears down push subscription and revokes cached media
    card.hass = null;
    assert.equal(isUnsubscribed(), true);
    assert.ok(revoked.length >= 1);
  });
});

test("Lit Journal search/tag/starred/photos filters, Photos tab filtering, latest-month anchor, retry recovery, and pagination", async () => {
  let failLoad = true;
  const basePayload = makeJournalPayload();
  const baseSelectedRun = requireSelectedRun(basePayload);
  let currentPayload: JournalPayload = makeJournalPayload({
    runs: [
      {
        ...basePayload.runs[0],
        started_at: "2026-05-02T08:00:00+00:00",
        finished_at: null,
      },
    ],
    selected_run: {
      ...baseSelectedRun,
      started_at: "2026-05-02T08:00:00+00:00",
      finished_at: null,
    },
    phases: [
      {
        phase: "seedling",
        phase_label: "Seedling",
        started_at: "2026-05-02T08:00:00+00:00",
        ended_at: "2026-06-08T08:00:00+00:00",
        duration_days: 37,
      },
      {
        phase: "early_veg",
        phase_label: "Early Veg",
        started_at: "2026-06-08T08:00:00+00:00",
        ended_at: null,
        duration_days: 6,
      },
    ],
    timeline: [
      makeTimelineItem({
        id: "j-calmag",
        entry_id: "e-calmag",
        timestamp_utc: "2026-06-14T18:00:00+00:00",
        run_day: 43,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["watering_feeding"],
        tag_labels: ["Watering / Feeding"],
        primary_tag: "watering_feeding",
        primary_icon: "mdi:watering-can-outline",
        content: "Added 0.5 ml/L CalMag and checked runoff",
        starred: true,
        media: [makeMediaItem()],
      }),
      makeTimelineItem({
        id: "j-train",
        entry_id: "e-train",
        timestamp_utc: "2026-06-10T14:00:00+00:00",
        run_day: 39,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        content: "Low-stress training on top canopy",
      }),
      makeTimelineItem({
        id: "p-veg",
        entry_id: "p-veg",
        timestamp_utc: "2026-06-08T08:00:00+00:00",
        run_day: 37,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        content: "",
      }),
    ],
  });

  const mock = createMockHass({
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") {
        if (failLoad) throw new Error("Temporary WS outage");
        return currentPayload;
      }
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=ok` };
      }
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", show_header: true },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  // 1) Error state renders .kc-error-box with working Retry button
  assert.ok(
    (root.querySelector(".kc-error-box")?.textContent || "").includes("Temporary WS outage"),
  );
  failLoad = false;
  requireEl<HTMLButtonElement>(root, '[data-retry="true"]').click();
  await settle(card);
  assert.equal(root.querySelector(".kc-error-box"), null);
  assert.ok(
    (root.querySelector(".kc-card-header .kc-badge")?.textContent || "").includes("Main Tent"),
  );

  // 2) Calendar anchors on June 2026 (latest active day) rather than May 2026 (started_at)
  requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
  await settle(card);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "June 2026",
  );

  // 3) Collapsible Search, Tag, Photos-only, and Starred filters with active chips & Escape clear
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-search-panel="true"]'));

  const searchInput = requireEl<HTMLInputElement>(root, '[data-journal-search="true"]');
  searchInput.value = "calmag";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  assert.ok(root.querySelector('[data-entry-id="e-calmag"]'));
  assert.ok(root.querySelector('[data-clear-search="true"]'));

  // Escape inside non-empty search input clears the query immediately
  searchInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(searchInput.value, "");
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Re-apply search + incompatible tag -> empty filtered state + multi-filter "Clear filters"
  searchInput.value = "calmag";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-filter-tag="training"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 0);
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No entries match"),
  );
  assert.ok(root.querySelector('[data-clear-all-filters="true"]'));

  // Collapse filter drawer while filters are active -> count badge appears on Filter button
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  assert.equal(
    root.querySelector(".jr-search-toggle [data-filter-badge]")?.textContent?.trim(),
    "2",
  );

  // Clear individual tag & query chips
  requireEl<HTMLButtonElement>(root, '[data-clear-tag-filter="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  requireEl<HTMLButtonElement>(root, '[data-clear-query-chip="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Photos-only filter inside drawer isolates media entries & clears via chip
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  const photosOnlyBtn = requireEl<HTMLButtonElement>(root, '[data-toggle-photos-only="true"]');
  photosOnlyBtn.click();
  await settle(card);
  assert.equal(photosOnlyBtn.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  assert.ok(root.querySelector('[data-entry-id="e-calmag"]'));
  requireEl<HTMLButtonElement>(root, '[data-clear-photos-filter="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Starred-only toggle filters timeline and clears via active chip
  const starredBtn = requireEl<HTMLButtonElement>(root, '[data-toggle-starred="true"]');
  starredBtn.click();
  await settle(card);
  assert.equal(starredBtn.getAttribute("aria-pressed"), "true");
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  assert.ok(root.querySelector('[data-entry-id="e-calmag"]'));
  requireEl<HTMLButtonElement>(root, '[data-clear-starred-filter="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Test Photos tab filtering + empty filtered photos state clear button
  const searchInput2 = requireEl<HTMLInputElement>(root, '[data-journal-search="true"]');
  searchInput2.value = "nonexistent-term";
  searchInput2.dispatchEvent(new Event("input"));
  await settle(card);
  requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 0);
  requireEl<HTMLButtonElement>(root, ".jr-gallery-wrap .kc-empty-state button").click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);

  // Test Photos tab sort order toggle & phase filtering
  requireEl<HTMLButtonElement>(root, '[data-toggle-sort="true"]').click();
  await settle(card);
  assert.equal(root.querySelector(".jr-photo-card")?.getAttribute("data-snap-idx"), "0");
  requireEl<HTMLButtonElement>(root, '[data-macro-phase="seedling"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 0);
  requireEl<HTMLButtonElement>(root, '[data-clear-phase-filter="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);

  // 4) Empty timeline renders "+ Add first entry" CTA that opens the composer
  currentPayload = makeJournalPayload({ timeline: [], snapshots: [], phases: [] });
  card.hass = {
    ...mock.hass,
    states: { "sensor.main_tent_controller_status": { state: "warming" } },
  };
  await settle(card);
  requireEl<HTMLButtonElement>(root, 'button[data-filter="all"]').click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-empty-new-entry="true"]').click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  // Empty Photos tab without active filters shows calm "No photos" message
  requireEl<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-gallery-wrap .kc-empty-state")?.textContent || "").includes(
      "No photos",
    ),
  );

  // 5) Progressive timeline pagination caps long runs to 15 items, expands via Load more / Show all
  const longTimeline = Array.from({ length: 22 }, (_, i) =>
    makeTimelineItem({
      id: `j-long-${i + 1}`,
      entry_id: `e-long-${i + 1}`,
      timestamp_utc: `2026-06-${String(22 - i).padStart(2, "0")}T12:00:00+00:00`,
      run_day: 22 - i,
      phase: "early_veg",
      phase_label: "Early Veg",
      tags: ["note"],
      tag_labels: ["Note"],
      primary_tag: "note",
      primary_icon: "mdi:note-text-outline",
      content: `Long run note #${i + 1}`,
    }),
  );
  currentPayload = makeJournalPayload({ timeline: longTimeline, snapshots: [] });
  card.hass = {
    ...mock.hass,
    states: { "sensor.main_tent_controller_status": { state: "cooling" } },
  };
  await settle(card);
  requireEl<HTMLButtonElement>(root, 'button[data-filter="all"]').click();
  await settle(card);
  const initialItems = root.querySelectorAll(".jr-item");
  assert.equal(initialItems.length, 15);
  // Sort was previously toggled to oldest-first -> #22 renders first.
  assert.equal(initialItems[0].getAttribute("data-entry-id"), "e-long-22");
  assert.ok(
    (root.querySelector('[data-journal-pagination="true"]')?.textContent || "").includes(
      "Showing 15 of 22",
    ),
  );
  requireEl<HTMLButtonElement>(root, '[data-load-more="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 22);
  assert.equal(root.querySelector('[data-journal-pagination="true"]'), null);

  // Toggling sort back to newest-first resets pagination to 15 with #1 first, and Show all reveals all 22
  requireEl<HTMLButtonElement>(root, '[data-toggle-sort="true"]').click();
  await settle(card);
  const newestItems = root.querySelectorAll(".jr-item");
  assert.equal(newestItems.length, 15);
  assert.equal(newestItems[0].getAttribute("data-entry-id"), "e-long-1");
  requireEl<HTMLButtonElement>(root, '[data-show-all="true"]').click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 22);
});

test("Lit Journal run switcher separates active and archived runs sharing a run_id and resets run-scoped UI", async () => {
  // During Drying/Curing the active run and the archived cultivation run both carry run-001;
  // only the selector keeps them addressable (active = "current").
  const base = makeJournalPayload();
  const archived = { ...base.runs[1], run_id: "run-001", selector: "run-001" };
  const active = { ...base.runs[0], run_id: "run-001", selector: "current" };
  const requested: unknown[] = [];

  const mock = createMockHass({
    language: "en",
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") {
        requested.push(msg.run_id);
        const selected = msg.run_id === "run-001" ? archived : active;
        return makeJournalPayload({ runs: [active, archived], selected_run: selected });
      }
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  const select = requireEl<HTMLSelectElement>(root, "#jr-run-select");
  const options = Array.from(select.options);
  assert.deepEqual(
    options.map((o) => o.value),
    ["current", "run-001"],
  );
  assert.deepEqual(
    options.map((o) => o.selected),
    [true, false],
  );
  assert.equal(root.querySelector(".jr-run-notes"), null);
  assert.ok((root.querySelector(".jr-run-facts")?.textContent || "").includes("Day 14"));

  // Open search & enter a query on the active run before switching
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  const searchInput = requireEl<HTMLInputElement>(root, '[data-journal-search="true"]');
  searchInput.value = "topped";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  assert.ok(root.querySelector('[data-clear-query-chip="true"]'));

  // Switch to archived run-001 -> search/filter resets and archived facts + closing notes render
  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);
  assert.equal(requested.at(-1), "run-001");
  assert.deepEqual(
    Array.from(requireEl<HTMLSelectElement>(root, "#jr-run-select").options).map((o) => o.selected),
    [false, true],
  );
  assert.equal(root.querySelector('[data-search-panel="true"]'), null);
  assert.equal(root.querySelector('[data-clear-query-chip="true"]'), null);
  const archivedFacts = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(archivedFacts.includes("Day 86"));
  assert.ok(archivedFacts.includes("60 d flower"));
  assert.ok(archivedFacts.includes("142.5\u00a0kWh"));
  assert.ok(
    (root.querySelector(".jr-run-notes")?.textContent || "").includes(
      "Dense harvest, smooth 11-day dry.",
    ),
  );

  // Switch back to active "current" run -> active facts return and closing notes disappear
  const selectAfter = requireEl<HTMLSelectElement>(root, "#jr-run-select");
  selectAfter.value = "current";
  selectAfter.dispatchEvent(new Event("change"));
  await settle(card);
  assert.equal(requested.at(-1), "current");
  assert.equal(root.querySelector(".jr-run-notes"), null);
  assert.ok((root.querySelector(".jr-run-facts")?.textContent || "").includes("Day 14"));
});

test("Lit Journal entry overflow menu executes star toggle, inline edit save, and delete confirmation", async () => {
  const payload = makeJournalPayload();
  const mock = createMockHass({
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") return payload;
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: mock.hass,
  });
  const root = requireShadowRoot(card);

  // 1) Open menu and verify ARIA role="menu" / menuitemcheckbox / menuitem attributes
  const menuToggle = requireEl<HTMLButtonElement>(root, '[data-entry-menu-toggle="abc"]');
  assert.equal(menuToggle.getAttribute("aria-haspopup"), "menu");
  assert.equal(menuToggle.getAttribute("aria-expanded"), "false");
  const menu = await openEntryMenu(card, "abc");
  assert.equal(menu.getAttribute("role"), "menu");
  assert.equal(menuToggle.getAttribute("aria-expanded"), "true");
  assert.equal(menuToggle.getAttribute("aria-controls"), menu.id);

  const starBtn = requireEl<HTMLButtonElement>(menu, '[data-star-entry="abc"]');
  assert.equal(starBtn.getAttribute("role"), "menuitemcheckbox");
  assert.equal(starBtn.getAttribute("aria-checked"), "false");
  starBtn.click();
  await settle(card);

  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);
  const starCall = mock.serviceCalls.find((c) => c.service === "update_journal_entry");
  assert.ok(starCall);
  assert.equal(starCall.domain, "kraut_control");
  assert.deepEqual(starCall.target, { entity_id: "sensor.main_tent_controller_status" });
  assert.deepEqual(starCall.serviceData, {
    entry_id: "abc",
    run_id: "run-002",
    starred: true,
  });

  // 2) Open inline edit via menu, update note text, submit, and verify service call + feedback
  await openEntryMenu(card, "abc");
  requireEl<HTMLButtonElement>(root, '[data-edit-entry="abc"]').click();
  await settle(card);
  const editForm = requireEl<HTMLFormElement>(root, '[data-edit-entry-form="abc"]');
  const editTa = requireEl<HTMLTextAreaElement>(editForm, '[data-edit-content="abc"]');
  editTa.value = "Topped above 5th node after stretch";
  editTa.dispatchEvent(new Event("input"));
  editForm.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);

  const editCall = mock.serviceCalls.filter((c) => c.service === "update_journal_entry").at(-1);
  assert.ok(editCall);
  assert.equal(editCall.serviceData?.entry_id, "abc");
  assert.equal(editCall.serviceData?.content, "Topped above 5th node after stretch");
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);
  assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Journal entry updated.");

  // 3) Open delete confirmation via menu, cancel first (no delete call), then confirm and verify service call
  await openEntryMenu(card, "abc");
  requireEl<HTMLButtonElement>(root, '[data-delete-entry="abc"]').click();
  await settle(card);
  const confirmBar = requireEl<HTMLElement>(root, '[data-confirm-delete-entry="abc"]');
  assert.equal(confirmBar.getAttribute("role"), "region");
  requireEl<HTMLButtonElement>(confirmBar, '[data-confirm-entry-cancel="abc"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);
  assert.equal(mock.serviceCalls.filter((c) => c.service === "delete_journal_entry").length, 0);

  await openEntryMenu(card, "abc");
  requireEl<HTMLButtonElement>(root, '[data-delete-entry="abc"]').click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-confirm-entry-yes="abc"]').click();
  await settle(card);

  const deleteCall = mock.serviceCalls.find((c) => c.service === "delete_journal_entry");
  assert.ok(deleteCall);
  assert.equal(deleteCall.domain, "kraut_control");
  assert.deepEqual(deleteCall.target, { entity_id: "sensor.main_tent_controller_status" });
  assert.deepEqual(deleteCall.serviceData, {
    entry_id: "abc",
    run_id: "run-002",
  });
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);
  assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Journal entry deleted.");
});

test("Lit Journal supports WAI-ARIA tablist keyboard nav, fallback lights/mode watch key, scoped labels, and EN/DE formatting", async () => {
  let wsFetchCount = 0;
  let lightsOn = true;
  const basePayload = makeJournalPayload();
  const baseSelectedRun = requireSelectedRun(basePayload);
  const makeLocalizedPayload = (lang: "de" | "en"): JournalPayload =>
    makeJournalPayload({
      language: lang,
      is_lights_on: lightsOn,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: lightsOn,
      selected_run: {
        ...baseSelectedRun,
        total_energy_kwh: 248.41,
        average_stability_score: 92.4,
        dry_yield_grams: 120.5,
        yield_grams_per_kwh: 1.15,
      },
      snapshots: [
        {
          entry_id: "snap-1",
          captured_at: "2026-06-15T12:00:00+00:00",
          file_path: "snaps/d15.jpg",
          image_url: "/api/kraut_control/snapshots/entry-1/d15.jpg",
          run_day: 15,
          phase: "early_flower",
          phase_label: lang === "de" ? "Frühe Blüte" : "Early Flower",
          phase_day: 5,
          slot_key: "noon",
          source: "camera",
          canopy_temp_c: 24.5,
          canopy_rh_pct: 54,
          leaf_vpd_kpa: 1.25,
          starred: true,
          exclude_from_timelapse: true,
        },
      ],
      timeline: [
        ...basePayload.timeline,
        makeTimelineItem({
          id: "journal-snap-1",
          entry_id: "snap-1",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_flower",
          phase_label: lang === "de" ? "Frühe Blüte" : "Early Flower",
          tags: ["snapshot"],
          tag_labels: [lang === "de" ? "Schnappschuss" : "Snapshot"],
          primary_tag: "snapshot",
          primary_icon: "mdi:camera-outline",
          content: "",
          starred: true,
          media: [
            makeMediaItem({
              file_path: "snaps/d15.jpg",
              image_url: "/api/kraut_control/snapshots/entry-1/d15.jpg",
              exclude_from_timelapse: true,
            }),
          ],
        }),
      ],
    });

  const buildHass = (isLightsOn: boolean, opMode = "autopilot"): HomeAssistant =>
    createMockHass({
      language: "de",
      states: {
        "sensor.main_tent_controller_status": {
          state: "optimal",
          attributes: { is_lights_on: isLightsOn, operating_mode: opMode },
        },
        "select.main_tent_growth_phase": { state: "early_flower" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/journal") {
          wsFetchCount += 1;
          const reqLang = msg.language === "en" ? "en" : "de";
          return makeLocalizedPayload(reqLang);
        }
        return {};
      },
    }).hass;

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "de" },
    hass: buildHass(true),
  });
  const root = requireShadowRoot(card);

  // 1) German locale decimal commas in run summary, calendar month, weekdays, and day climate
  const factsTextDe = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(factsTextDe.includes("248,41\u00a0kWh"));
  assert.ok(factsTextDe.includes("92,4\u00a0%"));
  assert.ok(factsTextDe.includes("120,5 g"));
  assert.ok(factsTextDe.includes("1,15 g/kWh"));

  const day15Key = toLocalDateKey("2026-06-15T12:00:00+00:00");
  requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
  await settle(card);
  assert.equal(
    requireEl<HTMLElement>(root, ".jr-cal-month-title").textContent?.trim(),
    "Juni 2026",
  );
  assert.deepEqual(
    Array.from(root.querySelectorAll('.jr-cal-grid [role="columnheader"]')).map((el) =>
      el.textContent?.trim(),
    ),
    ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
  );
  requireEl<HTMLButtonElement>(root, `button[data-cal-day="${day15Key}"]`).click();
  await settle(card);
  const daySummaryDe = requireEl<HTMLElement>(root, '[data-day-summary="true"]').textContent || "";
  assert.ok(daySummaryDe.includes("Tag 15"));
  assert.ok(daySummaryDe.includes("24,5\u00a0°C"));
  assert.ok(daySummaryDe.includes("54\u00a0% rF"));
  assert.ok(daySummaryDe.includes("1,25\u00a0kPa"));
  requireEl<HTMLButtonElement>(root, '[data-clear-day-filter="true"]').click();
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
  await settle(card);

  // 2) Fallback watch key reacts to attributes.is_lights_on sunset & operating_mode change
  assert.equal(wsFetchCount, 1);
  lightsOn = false;
  card.hass = buildHass(false);
  await settle(card);
  assert.equal(wsFetchCount, 2);
  const snapBtn = requireEl<HTMLButtonElement>(root, '[data-capture-snapshot="true"]');
  assert.equal(snapBtn.disabled, true);
  assert.ok((snapBtn.getAttribute("aria-label") || "").includes("Blüte-Dunkelphase"));

  card.hass = buildHass(false, "standby");
  await settle(card);
  assert.equal(wsFetchCount, 3);

  // 3) WAI-ARIA 2-tab tablist (Timeline | Photos) roving tabindex, arrow/Home/End nav, and tabpanel linkage
  const tabTimeline = requireEl<HTMLButtonElement>(root, "#jr-tab-all");
  const tabPhotos = requireEl<HTMLButtonElement>(root, "#jr-tab-photos");
  assert.equal(tabTimeline.getAttribute("tabindex"), "0");
  assert.equal(tabPhotos.getAttribute("tabindex"), "-1");
  assert.equal(tabTimeline.getAttribute("aria-controls"), "jr-tabpanel");
  const tabpanel = requireEl<HTMLElement>(root, "#jr-tabpanel");
  assert.equal(tabpanel.getAttribute("role"), "tabpanel");
  assert.equal(tabpanel.getAttribute("aria-labelledby"), "jr-tab-all");

  // Ctrl+ArrowRight is ignored; plain ArrowRight advances to Photos tab & moves focus
  tabTimeline.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(tabTimeline.getAttribute("aria-selected"), "true");

  tabTimeline.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
  await settle(card);
  assert.equal(tabPhotos.getAttribute("aria-selected"), "true");
  assert.equal(tabpanel.getAttribute("aria-labelledby"), "jr-tab-photos");
  assert.equal(root.activeElement, tabPhotos);

  // Home returns to Timeline tab; Starred stays consistently in view bar across both tabs,
  // and "With photos" lives cleanly inside the Filter drawer
  tabPhotos.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", cancelable: true }));
  await settle(card);
  assert.equal(tabTimeline.getAttribute("aria-selected"), "true");
  assert.ok(root.querySelector('[data-toggle-starred="true"]'));
  assert.equal(root.querySelector('[data-toggle-photos-only="true"]'), null);

  // 4) Sort button omits misleading aria-pressed, excluded badge uses role="img", overflow menu is scoped & keyboard-navigable
  const sortBtn = requireEl<HTMLButtonElement>(root, '[data-toggle-sort="true"]');
  assert.equal(sortBtn.getAttribute("aria-pressed"), null);
  assert.ok((sortBtn.getAttribute("aria-label") || "").includes("Neueste"));
  assert.equal(root.querySelector(".jr-inline-excluded")?.getAttribute("role"), "img");

  const snap1MenuToggle = requireEl<HTMLButtonElement>(root, '[data-entry-menu-toggle="snap-1"]');
  assert.ok((snap1MenuToggle.getAttribute("aria-label") || "").includes("Tag 15"));
  const snap1Menu = await openEntryMenu(card, "snap-1");
  assert.equal(
    root.querySelector('[data-star-entry="snap-1"]')?.getAttribute("aria-checked"),
    "true",
  );
  // Keyboard navigation inside open overflow menu (ArrowDown, ArrowUp, End, Home, Escape)
  snap1Menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }));
  assert.equal(root.activeElement, root.querySelector('[data-edit-entry="snap-1"]'));
  snap1Menu.dispatchEvent(new KeyboardEvent("keydown", { key: "End", cancelable: true }));
  assert.equal(root.activeElement, root.querySelector('[data-delete-entry="snap-1"]'));
  snap1Menu.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", cancelable: true }));
  assert.equal(root.activeElement, root.querySelector('[data-edit-entry="snap-1"]'));
  snap1Menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", cancelable: true }));
  assert.equal(root.activeElement, root.querySelector('[data-star-entry="snap-1"]'));
  snap1Menu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="snap-1"]'), null);
  assert.equal(root.activeElement, snap1MenuToggle);

  // Outside click, toggle-click, Tab, and card-level Escape all close open row menu cleanly
  await openEntryMenu(card, "abc");
  assert.ok(root.querySelector('[data-entry-menu="abc"]'));
  document.body.click();
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  await openEntryMenu(card, "abc");
  requireEl<HTMLButtonElement>(root, '[data-entry-menu-toggle="abc"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  await openEntryMenu(card, "abc");
  requireEl<HTMLElement>(root, '[data-entry-menu="abc"]').dispatchEvent(
    new KeyboardEvent("keydown", { key: "Tab", cancelable: true }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  await openEntryMenu(card, "abc");
  requireEl<HTMLElement>(root, "ha-card").dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
  );
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  // Folded phase_change section header supports inline edit and delete confirmation
  await openEntryMenu(card, "phase-0");
  requireEl<HTMLButtonElement>(root, '[data-edit-entry="phase-0"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-edit-entry-form="phase-0"]'));
  requireEl<HTMLButtonElement>(
    root,
    '[data-edit-entry-form="phase-0"] .jr-form-btns button[type="button"]',
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="phase-0"]'), null);

  await openEntryMenu(card, "phase-0");
  requireEl<HTMLButtonElement>(root, '[data-delete-entry="phase-0"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-delete-entry="phase-0"]'));
  requireEl<HTMLButtonElement>(root, '[data-confirm-entry-cancel="phase-0"]').click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="phase-0"]'), null);

  // Active subview (show_header: false) omits redundant energy/stability facts, keeping yield/efficiency
  card.setConfig({ growbox: "Main Tent", language: "de", show_header: false });
  await settle(card);
  const subviewFacts = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(!subviewFacts.includes("248,41"));
  assert.ok(subviewFacts.includes("120,5 g"));
  assert.ok(subviewFacts.includes("1,15 g/kWh"));

  // 5) Opening Filter focuses search input and exposes With-photos toggle; clearing query returns focus
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  assert.ok(root.querySelector('[data-toggle-photos-only="true"]'));
  const searchInput = requireEl<HTMLInputElement>(root, '[data-journal-search="true"]');
  assert.equal(root.activeElement, searchInput);
  searchInput.value = "water";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  requireEl<HTMLButtonElement>(root, '[data-clear-search="true"]').click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-journal-search="true"]'));

  // 6) Switching card language to EN updates decimal formatting, sort label, and scoped menu label
  card.setConfig({ growbox: "Main Tent", language: "en", show_header: true });
  await settle(card);
  const factsTextEn = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(factsTextEn.includes("248.41\u00a0kWh"));
  assert.ok(factsTextEn.includes("92.4%"));
  assert.ok(factsTextEn.includes("120.5 g"));
  assert.ok(factsTextEn.includes("1.15 g/kWh"));
  assert.ok(
    (
      requireEl<HTMLButtonElement>(root, '[data-toggle-sort="true"]').getAttribute("aria-label") ||
      ""
    ).includes("Newest"),
  );
  assert.ok(
    (
      requireEl<HTMLButtonElement>(root, '[data-entry-menu-toggle="snap-1"]').getAttribute(
        "aria-label",
      ) || ""
    ).includes("Day 15"),
  );
});

test("JournalCard search folds umlauts and ß and matches multi-word queries across timeline and photos", async () => {
  const payload = makeJournalPayload({
    language: "de",
    timeline: [
      makeTimelineItem({
        entry_id: "u1",
        timestamp_utc: "2026-06-15T10:00:00Z",
        run_day: 20,
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        content: "Kräftige Blütenbildung am Haupttrieb",
        tags: ["blüte"],
        tag_labels: ["Blüte"],
      }),
      makeTimelineItem({
        entry_id: "u2",
        timestamp_utc: "2026-06-15T11:00:00Z",
        run_day: 20,
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        content: "Gegossen mit klarem Wasser",
        tags: ["water"],
        tag_labels: ["Gießen"],
      }),
    ],
    snapshots: [
      {
        entry_id: "s1",
        source: "camera",
        file_path: "snapshots/tent/run-001/day20.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/day20.jpg",
        captured_at: "2026-06-15T12:00:00Z",
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        phase_day: 6,
        run_day: 20,
        slot_key: "2026-06-15:morning",
        canopy_temp_c: 24.0,
        canopy_rh_pct: 55.0,
        leaf_vpd_kpa: 1.1,
        note: "Dichte Blüten unter LED",
        tags: ["blüte"],
        camera_id: "camera.canopy",
        camera_label: "Krone",
      },
      {
        entry_id: "s2",
        source: "camera",
        file_path: "snapshots/tent/run-001/day21.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/day21.jpg",
        captured_at: "2026-06-16T12:00:00Z",
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        phase_day: 7,
        run_day: 21,
        slot_key: "2026-06-16:morning",
        canopy_temp_c: 24.0,
        canopy_rh_pct: 55.0,
        leaf_vpd_kpa: 1.1,
        note: "Substrat kontrolliert",
        tags: ["check"],
        camera_id: "camera.canopy",
        camera_label: "Krone",
      },
    ],
  });

  const mock = createMockHass({
    language: "de",
    callWS: async (msg) => {
      if (msg.type === "kraut_control/journal") return payload;
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "de" },
    hass: mock.hass,
  });

  const root = requireShadowRoot(card);
  requireEl<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
  await settle(card);
  const input = requireEl<HTMLInputElement>(root, '[data-journal-search="true"]');

  // Multi-word out-of-order + German umlaut digraph ("blueten" -> "Blüten") matches u1 only
  input.value = "haupttrieb blueten";
  input.dispatchEvent(new Event("input"));
  await settle(card);
  assert.ok(root.querySelector('[data-entry-id="u1"]'));
  assert.equal(root.querySelector('[data-entry-id="u2"]'), null);
  assert.ok(
    (
      requireEl<HTMLButtonElement>(root, '[data-clear-query-chip="true"]').textContent || ""
    ).includes("„haupttrieb blueten“"),
  );

  // German ß folding ("giessen" -> "Gießen") matches u2 only
  input.value = "giessen";
  input.dispatchEvent(new Event("input"));
  await settle(card);
  assert.equal(root.querySelector('[data-entry-id="u1"]'), null);
  assert.ok(root.querySelector('[data-entry-id="u2"]'));

  // Photo gallery uses the same umlaut-folded multi-word search
  requireEl<HTMLButtonElement>(root, "#jr-tab-photos").click();
  await settle(card);
  input.value = "led bluten";
  input.dispatchEvent(new Event("input"));
  await settle(card);
  const photoItems = root.querySelectorAll(".jr-photo-card");
  assert.equal(photoItems.length, 1);
  assert.equal(photoItems[0].getAttribute("data-snap-idx"), "0");
});

test("JournalCard gates mobile jump-to-run on live RunCard registry and clears highlights on disconnect/target change/photos tab", async () => {
  const payload = makeJournalPayload({
    entry_id: "jr_reg_tent",
  });
  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  const root = requireShadowRoot(card);

  // 1) Hidden when NO non-compact run-card is mounted for this growbox
  assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);

  let unregOther: (() => void) | null = null;
  let unregMatch: (() => void) | null = null;
  try {
    // Registering an unrelated growbox keeps the button hidden
    unregOther = registerFullRunCard("other_tent");
    await settle(card);
    assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);

    // Registering a matching non-compact run-card reveals the button reactively
    unregMatch = registerFullRunCard("jr_reg_tent");
    await settle(card);
    const jumpBtn = requireEl<HTMLButtonElement>(root, '[data-jump-to-run="true"]');
    // WCAG 2.5.3 Label-in-Name: no mismatched aria-label overriding visible label, keeps title
    assert.equal(jumpBtn.getAttribute("aria-label"), null);
    assert.ok(jumpBtn.getAttribute("title"));

    const jumpedIds: Array<string | undefined> = [];
    const onJump = (ev: Event): void => {
      jumpedIds.push((ev as CustomEvent<{ entryId?: string }>).detail?.entryId);
    };
    window.addEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    try {
      jumpBtn.click();
      assert.deepEqual(jumpedIds, ["jr_reg_tent"]);
    } finally {
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, onJump);
    }

    // Unregistering hides the button reactively
    unregMatch();
    unregMatch = null;
    unregOther();
    unregOther = null;
    await settle(card);
    assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);
  } finally {
    unregMatch?.();
    unregOther?.();
  }

  // 2) Photos-tab handoff with entryKey does NOT highlight timeline items
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "photos", entryKey: "abc" });
  const photosCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  const photosRoot = requireShadowRoot(photosCard);
  assert.ok(photosRoot.querySelector('#jr-tab-photos[aria-selected="true"]'));
  requireEl<HTMLButtonElement>(photosRoot, "#jr-tab-all").click();
  await settle(photosCard);
  assert.equal(photosRoot.querySelector(".jr-item.is-highlighted"), null);

  // 3) Highlight clears cleanly on disconnect and on target change
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "all", entryKey: "abc" });
  const hlCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  const hlRoot = requireShadowRoot(hlCard);
  assert.equal(
    requireEl<HTMLElement>(hlRoot, '[data-entry-id="abc"]').classList.contains("is-highlighted"),
    true,
  );
  // Intentional mid-test disconnect + re-append verifies highlight clears on disconnect.
  hlCard.remove();
  document.body.appendChild(hlCard);
  await settle(hlCard);
  assert.equal(hlRoot.querySelector(".jr-item.is-highlighted"), null);

  // Target change also clears active highlight
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "all", entryKey: "abc" });
  const hlCard2 = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  const hlRoot2 = requireShadowRoot(hlCard2);
  assert.ok(hlRoot2.querySelector(".jr-item.is-highlighted"));
  hlCard2.setConfig({ growbox: "Other Tent", language: "en" });
  await settle(hlCard2);
  assert.equal(hlRoot2.querySelector(".jr-item.is-highlighted"), null);
});

test("Lit Journal card renders Material 3 header, inline timestamp+climate context, and responsive mobile pagination", async () => {
  type RoCb = (entries: ResizeObserverEntry[]) => void;
  const origRO = globalThis.ResizeObserver;
  let observerCb: RoCb | null = null;
  let observedTarget: Element | null = null;

  class MockResizeObserver {
    constructor(cb: RoCb) {
      observerCb = cb;
    }
    observe(el: Element): void {
      observedTarget = el;
    }
    unobserve(): void {}
    disconnect(): void {}
  }

  const triggerWidth = (width: number): void => {
    if (!observerCb || !observedTarget) return;
    observerCb([
      {
        target: observedTarget,
        contentRect: { width } as DOMRectReadOnly,
        borderBoxSize: [{ inlineSize: width, blockSize: 400 }] as unknown as ResizeObserverSize[],
        contentBoxSize: [{ inlineSize: width, blockSize: 400 }] as unknown as ResizeObserverSize[],
        devicePixelContentBoxSize: [],
      },
    ]);
  };

  globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;
  try {
    const timeline = Array.from({ length: 18 }, (_, i) =>
      makeTimelineItem({
        id: `journal-p-${i + 1}`,
        entry_id: `p-${i + 1}`,
        timestamp_utc: `2026-06-${String(18 - i).padStart(2, "0")}T10:15:00+00:00`,
        run_day: 18 - i,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["note"],
        tag_labels: ["Note"],
        primary_tag: "note",
        primary_icon: "mdi:note-text-outline",
        content: `Entry #${i + 1}`,
        canopy_temp_c: i === 0 ? 24.5 : null,
        canopy_rh_pct: i === 0 ? 58 : null,
        leaf_vpd_kpa: i === 0 ? 1.15 : null,
        media: [],
      }),
    );

    const payload = makeJournalPayload({ timeline });
    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: createMockHass({ payload }).hass,
    });
    const root = requireShadowRoot(card);

    // Material 3 header uses circular icon badge + <h2> landmark
    assert.ok(root.querySelector(".kc-icon-badge"));
    assert.ok(root.querySelector("h2.kc-card-title"));

    // First entry combines timestamp and climate on the same inline context row
    const firstItem = requireEl<HTMLElement>(root, '[data-entry-id="p-1"]');
    const ctxRow = requireEl<HTMLElement>(firstItem, ".jr-item-context");
    assert.ok(ctxRow.querySelector(".jr-item-ts"));
    assert.ok(ctxRow.querySelector(".jr-item-climate"));
    assert.ok(ctxRow.textContent?.includes("24.5"));
    // Entry without climate still shows inline timestamp context without stray climate span
    const secondItem = requireEl<HTMLElement>(root, '[data-entry-id="p-2"]');
    const secondCtx = requireEl<HTMLElement>(secondItem, ".jr-item-context");
    assert.ok(secondCtx.querySelector(".jr-item-ts"));
    assert.equal(secondCtx.querySelector(".jr-item-climate"), null);

    // Desktop default initial page size is 15
    assert.equal(root.querySelectorAll(".jr-item").length, 15);

    // Narrow mobile container (<= 520px) coalesces rapid resizes and switches unexpanded initial page size to 8
    triggerWidth(400);
    triggerWidth(360);
    await waitFor(() => root.querySelectorAll(".jr-item").length === 8, card);
    const loadMoreBtn = requireEl<HTMLButtonElement>(root, '[data-load-more="true"]');
    assert.ok(loadMoreBtn);

    // Widening back above 520px before manual expansion restores 15-item desktop page size
    triggerWidth(720);
    await waitFor(() => root.querySelectorAll(".jr-item").length === 15, card);

    // Narrowing back to 360px and clicking Load more expands by 8 (8 -> 16) and stays expanded on resize
    triggerWidth(360);
    await waitFor(() => root.querySelectorAll(".jr-item").length === 8, card);
    requireEl<HTMLButtonElement>(root, '[data-load-more="true"]').click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 16);

    triggerWidth(720);
    await waitFor(() => root.querySelectorAll(".jr-item").length === 16, card);
    triggerWidth(360);
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 16);

    // Disconnecting while a resize frame is queued cancels the pending animation frame cleanly
    triggerWidth(720);
    card.remove();

    // Completed run uses muted Material 3 icon badge tone
    const baseDone = makeJournalPayload();
    const completedRun = baseDone.runs?.find((r) => r.status === "completed") ?? {
      ...baseDone.selected_run!,
      status: "completed" as const,
    };
    const doneCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: createMockHass({
        payload: makeJournalPayload({
          selected_run: completedRun,
        }),
      }).hass,
    });
    assert.ok(requireShadowRoot(doneCard).querySelector(".kc-icon-badge.is-muted"));
  } finally {
    globalThis.ResizeObserver = origRO;
  }
});
