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
import type { HomeAssistant, JournalPayload } from "../src/types.ts";
import {
  dismissFallbackToast,
  KrautControlJournalCard,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
  openEntryMenu,
} from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";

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

  const localDt = isoToDatetimeLocal("2026-06-14T12:30:00+00:00");
  assert.match(localDt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  assert.ok(datetimeLocalToIso(localDt)?.endsWith("Z"));
  assert.equal(datetimeLocalToIso(""), null);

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
  const model = buildMacroTimeline(
    payload.selected_run!,
    payload.phases,
    payload.snapshots,
    payload.timeline,
    Date.parse("2026-06-15T08:00:00+00:00"),
  );
  assert.equal(model.segments.length, 2);
  const pctTotal = model.segments.reduce((s, seg) => s + seg.widthPct, 0);
  assert.ok(Math.abs(pctTotal - 100) < 0.05);
  assert.ok(model.days.length >= 2);

  const day14Key = toLocalDateKey("2026-06-14T12:00:00+00:00");
  const day14 = model.daysByDate.get(day14Key);
  assert.ok(day14);
  assert.equal(day14.photoCount, 1);
  assert.equal(day14.noteCount, 1);
  assert.ok(day14.climateSummary);
  assert.equal(day14.climateSummary.sampleCount, 1);
  assert.equal(day14.climateSummary.tempAvg, 25.0);

  // One entry with text + 3 attached photos contributes its climate sample exactly once,
  // while a separate entry on the same day contributes a 2nd independent sample.
  const multiPhotoModel = buildMacroTimeline(
    payload.selected_run!,
    payload.phases,
    [
      {
        entry_id: "e-multi",
        captured_at: "2026-06-14T10:00:00+00:00",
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
        captured_at: "2026-06-14T10:00:00+00:00",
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
        captured_at: "2026-06-14T10:00:00+00:00",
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
        timestamp_utc: "2026-06-14T10:00:00+00:00",
        text: "Multi-photo entry",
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
        timestamp_utc: "2026-06-14T18:00:00+00:00",
        text: "Evening check",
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
  assert.equal(multiDay.climateSummary.tempAvg, 25);

  const grid = buildCalendarMonthGrid(
    2026,
    5,
    model.daysByDate,
    model.startDateKey,
    model.endDateKey,
  );
  assert.equal(grid.length % 7, 0);
  const cell14 = grid.find((c) => c.dateKey === day14Key);
  assert.ok(cell14?.bucket);
  assert.equal(cell14?.inRunRange, true);
});

describe("Lit Journal sparse payloads, default labels, and bare items", () => {
  const sparseEmptyRun = {
    run_id: "run-empty",
    selector: "run-empty",
    run_name: "",
    status: "completed" as const,
    active_phase: null,
    active_phase_label: null,
    genetics_type: null,
    started_at: null as unknown as string,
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

  const makeBareItemsPayload = (todayKey: string): JournalPayload => ({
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
        captured_at: `${todayKey}T12:00:00+00:00`,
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
        timestamp_utc: `${todayKey}T10:00:00+00:00`,
        phase: "early_veg",
        phase_label: "",
        tags: ["milestone"],
        tag_labels: ["Milestone"],
        primary_tag: "milestone",
        primary_icon: "mdi:flag-checkered",
        text: "First pistil sighted",
      }),
      makeTimelineItem({
        id: "bare-journal",
        entry_id: "e-bare",
        timestamp_utc: "",
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: [],
        tag_labels: [],
        primary_tag: undefined,
        primary_icon: "mdi:note-text-outline",
        text: "",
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
        timestamp_utc: `${todayKey}T11:00:00+00:00`,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        text: "",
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
        timestamp_utc: `${todayKey}T08:00:00+00:00`,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        text: "",
      }),
    ],
    preset_tags: [{ id: "custom_cat", label: "Custom", icon: "mdi:star" }],
  });

  test("handles empty sparse payload, config.entity export fallback, note submit, and state-change reload", async () => {
    const wsCalls: Record<string, unknown>[] = [];
    stubObjectUrls(() => "blob:sparse-test");

    const emptyPayload: JournalPayload = {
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
      runs: undefined as unknown as JournalPayload["runs"],
      selected_run: sparseEmptyRun,
      snapshots: undefined as unknown as JournalPayload["snapshots"],
      timeline: undefined as unknown as JournalPayload["timeline"],
      preset_tags: undefined as unknown as JournalPayload["preset_tags"],
    };

    try {
      const hass: HomeAssistant = {
        language: "en",
        states: { "sensor.fallback_tent": { state: "optimal" } },
        async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
          wsCalls.push(msg);
          if (msg.type === "kraut_control/journal") return emptyPayload as T;
          if (msg.type === "call_service" && msg.service === "export_run_data") {
            return { response: { content: "# Report" } } as T;
          }
          return { response: { entry: { entry_id: "new-sparse" } } } as T;
        },
      };

      const card = await mountCard(KrautControlJournalCard, {
        config: { entity: "sensor.fallback_tent" },
        hass: hass,
      });
      const root = card.shadowRoot!;

      // Empty macro timeline & no ZIP button when entry_id/urls missing
      assert.equal(root.querySelector('[data-macro-timeline="true"]'), null);
      assert.equal(root.querySelector(".jr-gallery-wrap"), null);
      (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
      await settle(card);
      assert.equal(root.querySelector('[data-journal-export="zip"]'), null);

      // Export MD works via config.entity fallback and default growbox name ("Growbox")
      (root.querySelector('[data-journal-export="markdown"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(wsCalls.some((c) => c.service === "export_run_data"));

      // Archived run with finished_at: null falls back to started_at and default labels
      (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
      await settle(card);
      const noteTa = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
      noteTa.value = "Sparse note";
      noteTa.dispatchEvent(new Event("input"));
      (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await settle(card);

      // State transition on config.entity fallback triggers live reload
      const journalCallsBefore = wsCalls.filter((c) => c.type === "kraut_control/journal").length;
      card.hass = {
        ...hass,
        states: { "sensor.fallback_tent": { state: "warming" } },
      };
      await settle(card);
      assert.equal(
        wsCalls.filter((c) => c.type === "kraut_control/journal").length,
        journalCallsBefore + 1,
      );

      card.remove();
    } finally {
      dismissFallbackToast();
    }
  });

  test("renders milestone markers, no-climate day summary, imageless placeholders, dark-guard default, and bare entry actions", async () => {
    stubObjectUrls(() => "blob:sparse-test");
    const todayKey = new Date().toISOString().slice(0, 10);
    const barePayload = makeBareItemsPayload(todayKey);

    try {
      const hass: HomeAssistant = {
        language: "en",
        states: { "sensor.fallback_tent": { state: "warming" } },
        async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
          if (msg.type === "kraut_control/journal") return barePayload as T;
          return { response: { entry: { entry_id: "new-sparse" } } } as T;
        },
      };

      const card = await mountCard(KrautControlJournalCard, {
        config: { entity: "sensor.fallback_tent" },
        hass: hass,
      });
      const root = card.shadowRoot!;

      // Milestone indicator renders in the collapsible calendar grid
      (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(root.querySelector(".jr-cal-grid .jr-mini-dot.is-milestone"));

      // Select today's day from calendar -> day summary renders no-climate copy
      (root.querySelector(`[data-cal-day="${todayKey}"]`) as HTMLButtonElement).click();
      await settle(card);
      assert.ok(root.querySelector('[data-day-summary="true"]'));
      (root.querySelector('[data-clear-day-filter="true"]') as HTMLButtonElement).click();
      await settle(card);

      // Photos tab renders placeholder for imageless snapshot and opens timelapse
      (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(root.querySelector(".jr-gallery-wrap .jr-thumb-placeholder"));
      (root.querySelector('[data-open-timelapse="true"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Run timelapse"));
      (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
      await settle(card);

      // Switch back to Timeline tab
      (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
      await settle(card);

      // Composer falls back to default dark-guard label and unknown-tag color
      (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(
        (root.querySelector('[data-dark-guard="true"]')?.textContent || "").includes(
          "Flowering dark period",
        ),
      );
      // Clear textarea to "" (covers || "" fallback)
      const ta2 = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
      ta2.value = "";
      ta2.dispatchEvent(new Event("input"));

      // Click standalone photo on bare journal entry -> lightbox with empty subtitle & honest error + retry
      (
        root.querySelector('[data-entry-id="e-bare"] .jr-inline-photo') as HTMLButtonElement
      ).click();
      await settle(card);
      assert.equal(root.querySelector(".jr-lightbox-sub"), null);
      assert.ok(root.querySelector('[data-lightbox-error="true"]'));
      assert.ok(root.querySelector('[data-lightbox-retry="true"]'));
      (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
      await settle(card);

      // Click edit on bare journal entry via overflow menu (empty tags & text)
      await openEntryMenu(card, "e-bare");
      (root.querySelector('[data-edit-entry="e-bare"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(root.querySelector('[data-edit-entry-form="e-bare"]'));

      // Toggle snapshot entry delete confirm ON then OFF via unified overflow menu delete action
      await openEntryMenu(card, "bare-snap");
      (root.querySelector('[data-delete-entry="bare-snap"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok(root.querySelector('[data-confirm-delete-entry="bare-snap"]'));
      await openEntryMenu(card, "bare-snap");
      (root.querySelector('[data-delete-entry="bare-snap"]') as HTMLButtonElement).click();
      await settle(card);
      assert.equal(root.querySelector('[data-confirm-delete-entry="bare-snap"]'), null);

      card.remove();
    } finally {
      dismissFallbackToast();
    }
  });
});

test("Lit Journal guards re-entrant in-flight actions and syncs push subscription on run switch", async () => {
  const pendingResolvers: Array<() => void> = [];
  const serviceCalls: string[] = [];
  const subMsgs: Record<string, unknown>[] = [];
  let pushCb: ((payload: unknown) => void) | undefined;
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
        text: "Existing note",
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
        text: "",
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

  try {
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      connection: {
        async subscribeMessage(cb, msg) {
          pushCb = cb as (payload: unknown) => void;
          subMsgs.push(msg);
          return () => {};
        },
      },
      callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          return Promise.resolve(payload as T);
        }
        if (msg.type === "call_service") {
          serviceCalls.push(String(msg.service));
          return new Promise<T>((resolve) => {
            pendingResolvers.push(() =>
              resolve({ response: { content: "# Report", entry: { entry_id: "x" } } } as T),
            );
          });
        }
        return Promise.resolve({} as T);
      },
    };

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
    pushCb!(payload);
    await settle(card);
    const root = card.shadowRoot!;

    const flushPending = async (): Promise<void> => {
      while (pendingResolvers.length) {
        pendingResolvers.shift()!();
      }
      await settle(card);
    };

    // 1) In-flight Edit Run save blocks duplicate submit
    (root.querySelector('[data-toggle-edit-run="true"]') as HTMLButtonElement).click();
    await settle(card);
    const runForm = root.querySelector('[data-edit-run-panel="true"]') as HTMLFormElement;
    runForm.dispatchEvent(new Event("submit", { cancelable: true }));
    runForm.dispatchEvent(new Event("submit", { cancelable: true }));
    assert.equal(serviceCalls.filter((s) => s === "update_run_metadata").length, 1);
    await flushPending();

    // 2) In-flight Composer submit shows "Saving…" and blocks duplicate submit
    (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
    await settle(card);
    const noteTa = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
    noteTa.value = "In-flight note";
    noteTa.dispatchEvent(new Event("input"));
    await settle(card);
    const compForm = root.querySelector("form.jr-composer") as HTMLFormElement;
    compForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    assert.ok(
      (compForm.querySelector('button[type="submit"]')?.textContent || "").includes("Saving"),
    );
    compForm.dispatchEvent(new Event("submit", { cancelable: true }));
    assert.equal(serviceCalls.filter((s) => s === "add_journal_entry").length, 1);
    await flushPending();

    // 3) In-flight Entry edit submit blocks duplicate submit
    await openEntryMenu(card, "abc");
    (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
    await settle(card);
    const editForm = root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement;
    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    assert.equal(serviceCalls.filter((s) => s === "update_journal_entry").length, 1);
    await flushPending();

    // 4) In-flight Snapshot capture updates aria-label and disables icon button while pending
    const snapBtn = root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement;
    snapBtn.click();
    await settle(card);
    assert.ok((snapBtn.getAttribute("aria-label") || "").includes("Capturing"));
    assert.equal(snapBtn.disabled, true);
    await flushPending();

    // 5) In-flight Download inside Export drawer disables buttons & shows loading icon while pending
    (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
    await settle(card);
    const mdBtn = root.querySelector('[data-journal-export="markdown"]') as HTMLButtonElement;
    mdBtn.click();
    await settle(card);
    assert.equal(mdBtn.disabled, true);
    assert.equal(mdBtn.querySelector("ha-icon")?.getAttribute("icon"), "mdi:loading");
    await flushPending();

    // 6) Switching run under push subscription sends run_id in subscribeMessage
    const runSel = root.querySelector("#jr-run-select") as HTMLSelectElement;
    runSel.value = "run-001";
    runSel.dispatchEvent(new Event("change"));
    await settle(card);
    assert.ok(subMsgs.some((m) => m.run_id === "run-001"));

    card.remove();
  } finally {
    dismissFallbackToast();
  }
});

test("Lit Journal card handles WS push subscriptions, card lifecycle/config, empty/error states, and stale fetch guards", async () => {
  const card = new KrautControlJournalCard();
  assert.equal(card.getCardSize(), 6);

  card.hass = null;
  assert.equal(card.hass, null);

  // Hass without callWS or subscribeMessage shows proportional skeleton loader
  const minimalHass = { language: "en", states: {} } as unknown as HomeAssistant;
  await mountCard(card, { config: { growbox: "Main Tent" }, hass: minimalHass, settle: false });
  assert.equal(card.hass, minimalHass);
  await settle(card);
  assert.ok(card.shadowRoot!.querySelector('.kc-skeleton[aria-busy="true"]'));

  // Push subscription path via hass.connection.subscribeMessage
  let pushCb: ((payload: unknown) => void) | undefined;
  const subMsgs: Record<string, unknown>[] = [];
  const wsCalls: Record<string, unknown>[] = [];
  let unsubCount = 0;

  const pushHass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.main_tent_controller_status": { state: "optimal" },
      "select.main_tent_growth_phase": { state: "early_veg" },
    },
    connection: {
      async subscribeMessage(cb, msg) {
        pushCb = cb as (payload: unknown) => void;
        subMsgs.push(msg);
        return () => {
          unsubCount += 1;
        };
      },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/journal") {
        return makeJournalPayload() as T;
      }
      return {} as T;
    },
  };

  card.setConfig({ growbox: "Main Tent", entity: "sensor.main_tent_controller_status" });
  card.hass = pushHass;
  await settle(card);

  assert.equal(subMsgs.length, 1);
  assert.equal(subMsgs[0].type, "kraut_control/subscribe_journal");
  assert.equal(subMsgs[0].entity_id, "sensor.main_tent_controller_status");
  if (!pushCb) throw new Error("Expected subscribeMessage callback");
  const emitPush = (payload: unknown): void => {
    pushCb?.(payload);
  };

  emitPush(makeJournalPayload());
  await settle(card);
  assert.ok(card.shadowRoot!.querySelector("#jr-run-select"));

  // Push disabling live capture resets active photoMode="capture"
  (
    card.shadowRoot!.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement
  ).click();
  await settle(card);
  (
    card.shadowRoot!.querySelector('button[data-photo-mode="capture"]') as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(
    card
      .shadowRoot!.querySelector('button[data-photo-mode="capture"]')
      ?.getAttribute("aria-pressed"),
    "true",
  );

  emitPush(
    makeJournalPayload({
      can_capture_snapshot_now: false,
      snapshots: [],
    }),
  );
  await settle(card);
  // Push disabling can_capture_snapshot_now removes live photo toggle and clears capture mode
  assert.equal(card.shadowRoot!.querySelector('button[data-photo-mode="capture"]'), null);

  // Display-only setConfig does NOT trigger redundant WS refetches; language change DOES resync
  const beforeWs = wsCalls.length;
  const beforeSubs = subMsgs.length;
  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
  });
  await settle(card);
  assert.equal(wsCalls.length, beforeWs);
  assert.equal(subMsgs.length, beforeSubs);

  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
    language: "de",
  });
  await settle(card);
  assert.equal(subMsgs.length, beforeSubs + 1);
  assert.equal(subMsgs.at(-1)?.language, "de");
  card.setConfig({
    growbox: "Main Tent",
    entity: "sensor.main_tent_controller_status",
    show_header: false,
    language: "en",
  });
  await settle(card);

  // Push a "not found" payload -> shows empty message, default fallback, and compact card size
  emitPush({ found: false, empty_message: "Custom empty growbox message" });
  await settle(card);
  assert.equal(card.getCardSize(), 2);
  assert.ok(
    (card.shadowRoot!.querySelector(".kc-empty-state")?.textContent || "").includes(
      "Custom empty growbox message",
    ),
  );
  emitPush({ found: false });
  await settle(card);
  assert.ok(
    (card.shadowRoot!.querySelector(".kc-empty-state")?.textContent || "").includes(
      "No loaded KrautControl",
    ),
  );

  card.remove();
  assert.ok(unsubCount >= 1);

  // Push subscription + fallback both failing -> triggers onError callback and renders alert
  const errPushCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: {
      language: "en",
      states: {},
      connection: {
        async subscribeMessage() {
          throw new Error("subscribe unsupported");
        },
      },
      async callWS() {
        throw { message: "Push fallback failed" };
      },
    },
  });
  assert.ok(
    (errPushCard.shadowRoot!.querySelector('[role="alert"]')?.textContent || "").includes(
      "Push fallback failed",
    ),
  );
  errPushCard.remove();

  // One-shot callWS error, concurrent load guard, and stale sequence guard
  let resolveFirst!: (val: JournalPayload) => void;
  let rejectSecond!: (err: unknown) => void;
  let callNum = 0;
  const raceCard = await mountCard(KrautControlJournalCard, {
    config: { entity: "sensor.main_tent_controller_status" },
    settle: false,
  });
  const raceHass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        callNum += 1;
        if (callNum === 1) {
          return new Promise<T>((resolve) => {
            resolveFirst = resolve as (val: JournalPayload) => void;
          });
        }
        if (callNum === 2) {
          return new Promise<T>((_resolve, reject) => {
            rejectSecond = reject;
          });
        }
        return Promise.reject(new Error("Journal load failed"));
      }
      return Promise.resolve({} as T);
    },
  };
  raceCard.hass = raceHass;
  // Trigger state signature change while first load is in-flight -> hits concurrent _loading guard
  raceCard.hass = {
    ...raceHass,
    states: { "sensor.main_tent_controller_status": { state: "warning" } },
  };
  assert.equal(callNum, 1);

  // Force a second load via language change in setConfig so call #1 becomes stale
  raceCard.setConfig({ entity: "sensor.main_tent_controller_status", language: "de" });
  assert.equal(callNum, 2);

  // Resolve stale #1 -> ignored because seq !== _fetchSeq
  resolveFirst(makeJournalPayload());
  await settle(raceCard);
  assert.equal(raceCard.shadowRoot!.querySelector("#jr-run-select"), null);

  // Force #3 via target change and reject stale #2 -> ignored, #3 rejects -> shows alert
  raceCard.setConfig({ entity: "sensor.other_tent_controller_status", language: "de" });
  rejectSecond(new Error("Stale error"));
  await settle(raceCard);
  assert.ok(
    (raceCard.shadowRoot!.querySelector('[role="alert"]')?.textContent || "").includes(
      "Journal load failed",
    ),
  );
});

test("Lit Journal macro timeline markers, legend pills, calendar month navigation/day click, and day summary photos", async () => {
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

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=cal-tok` } as T;
      }
      return {} as T;
    },
  };

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: hass,
  });
  const root = card.shadowRoot!;

  // Sleek phase progress bar filters directly on segment click without redundant 2-row legend
  assert.equal(root.querySelector(".jr-macro-legend"), null);
  const segBtn = root.querySelector('[data-macro-phase="seedling"]') as HTMLButtonElement;
  assert.ok(segBtn);
  segBtn.click();
  await settle(card);
  assert.equal(segBtn.getAttribute("aria-pressed"), "true");
  segBtn.click();
  await settle(card);
  assert.equal(segBtn.getAttribute("aria-pressed"), "false");

  // Open calendar (anchored to June 2026 — latest active month) and click Day 14
  (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
  await settle(card);
  const calDay14 = root.querySelector('[data-cal-day="2026-06-14"]') as HTMLButtonElement;
  assert.ok(calDay14);
  calDay14.click();
  await settle(card);

  const summary = root.querySelector('[data-day-summary="true"]');
  assert.ok(summary);
  assert.ok((summary.textContent || "").includes("25.0"));

  // Clicking same calendar day again deselects day filter
  calDay14.click();
  await settle(card);
  assert.equal(root.querySelector('[data-day-summary="true"]'), null);

  // Re-select Day 14 and navigate calendar months
  calDay14.click();
  await settle(card);
  assert.ok(root.querySelector('[data-day-summary="true"]'));

  const calHeaderBefore = root.querySelector(".jr-cal-month-title")?.textContent || "";
  (root.querySelector('[data-cal-prev="true"]') as HTMLButtonElement).click();
  await settle(card);
  const calHeaderPrev = root.querySelector(".jr-cal-month-title")?.textContent || "";
  assert.notEqual(calHeaderPrev, calHeaderBefore);

  (root.querySelector('[data-cal-next="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-cal-month-title")?.textContent || "", calHeaderBefore);
});

describe("Lit Journal push update reconciliation and lifecycle guards", () => {
  const mountPushJournal = async () => {
    const { revoked } = stubObjectUrls("blob:push-");
    let pushCb: ((payload: unknown) => void) | undefined;
    let unsubCount = 0;
    const subMsgs: Record<string, unknown>[] = [];
    const journalWsCalls: Record<string, unknown>[] = [];
    let resolveService!: () => void;
    let resolveRefresh!: () => void;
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
          text: "Only entry on day 14",
        }),
        makeTimelineItem({
          id: "journal-e2",
          entry_id: "e2",
          timestamp_utc: "2026-06-12T10:00:00+00:00",
          run_day: 12,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["training"],
          tag_labels: ["Training"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          text: "Entry on day 12",
        }),
      ],
    });

    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      fetchWithAuth: async () =>
        ({ ok: true, blob: async () => new Blob(["img"]) }) as unknown as Response,
      connection: {
        async subscribeMessage(cb, msg) {
          pushCb = cb as (payload: unknown) => void;
          subMsgs.push(msg);
          return () => {
            unsubCount += 1;
          };
        },
      },
      callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          journalWsCalls.push(msg);
          if (holdRefresh) {
            return new Promise<T>((resolve) => {
              resolveRefresh = () => resolve(basePayload as T);
            });
          }
          return Promise.resolve(basePayload as T);
        }
        if (msg.type === "call_service") {
          return new Promise<T>((resolve) => {
            resolveService = () => resolve({ response: { entry: { entry_id: "e1" } } } as T);
          });
        }
        return Promise.resolve({} as T);
      },
    };

    const card: KrautControlJournalCard = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
    pushCb!(basePayload);
    await settle(card);

    return {
      card,
      root: card.shadowRoot!,
      snap1,
      snap2,
      basePayload,
      revoked,
      subMsgs,
      journalWsCalls,
      push: (payload: unknown) => pushCb!(payload),
      getUnsubCount: () => unsubCount,
      setHoldRefresh: (v: boolean) => {
        holdRefresh = v;
      },
      resolveService: () => resolveService(),
      resolveRefresh: () => resolveRefresh(),
    };
  };

  test("validates photo card markup and resets day filter and orphaned inline edit on push removal", async () => {
    const { card, root, basePayload, push } = await mountPushJournal();
    try {
      // Verify valid HTML5 inside .jr-photo-card in Photos tab (no <div> inside <button>)
      (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
      await settle(card);
      const thumbBtn = root.querySelector("button.jr-photo-card");
      assert.ok(thumbBtn);
      assert.equal(thumbBtn!.querySelector("div"), null);
      (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
      await settle(card);

      // Selecting day 14 via calendar then push removes day 14's only entry -> day filter resets automatically
      (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
      await settle(card);
      const day14Cell = root.querySelector('[data-cal-day="2026-06-14"]') as HTMLButtonElement;
      assert.ok(day14Cell);
      day14Cell.click();
      await settle(card);
      assert.equal(root.querySelectorAll(".jr-item").length, 1);

      // Open inline edit on e1 via overflow menu (verify A11y attributes too)
      await openEntryMenu(card, "e1");
      (root.querySelector('[data-edit-entry="e1"]') as HTMLButtonElement).click();
      await settle(card);
      const editForm = root.querySelector('[data-edit-entry-form="e1"]') as HTMLFormElement;
      assert.ok(editForm);
      assert.equal(editForm.querySelector(".jr-cat-pills")?.getAttribute("role"), "group");
      assert.ok(editForm.querySelector("textarea")?.getAttribute("aria-label"));
      const editTsInput = editForm.querySelector('[data-edit-ts="e1"]') as HTMLInputElement;
      const editTsLabel = editForm.querySelector(
        `label[for="${editTsInput.id}"]`,
      ) as HTMLLabelElement;
      assert.ok(editTsLabel);

      // Push removes e1 -> day filter AND orphaned inline edit reset, day 12 entry becomes visible!
      push({
        ...basePayload,
        timeline: basePayload.timeline.filter((item) => item.entry_id !== "e1"),
      });
      await settle(card);
      assert.equal(root.querySelector('[data-edit-entry-form="e1"]'), null);
      assert.equal(root.querySelector('[data-day-summary="true"]'), null);
      assert.equal(root.querySelectorAll(".jr-item").length, 1);
      assert.ok((root.textContent || "").includes("Entry on day 12"));

      card.remove();
    } finally {
      dismissFallbackToast();
    }
  });

  test("handles lightbox keyboard nav, focus trap, Escape confirm cancel, and push snapshot re-indexing/close", async () => {
    const { card, root, snap2, basePayload, push } = await mountPushJournal();
    try {
      (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
      await settle(card);
      (root.querySelector('[data-snap-idx="1"]') as HTMLButtonElement).click();
      await settle(card);
      assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

      // Alt+ArrowLeft must NOT navigate lightbox
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, cancelable: true }),
      );
      await settle(card);
      assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

      // Tab focus trap inside lightbox wraps between last and first focusable
      const lbDialog = root.querySelector(".jr-lightbox-dialog") as HTMLElement;
      const focusables = Array.from(
        lbDialog.querySelectorAll<HTMLElement>("button:not([disabled])"),
      );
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
      (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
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

      card.remove();
    } finally {
      dismissFallbackToast();
    }
  });

  test("awaits push refresh on CRUD, guards run switch during in-flight submit, and cleans up on hass=null", async () => {
    const {
      card,
      root,
      revoked,
      subMsgs,
      journalWsCalls,
      getUnsubCount,
      setHoldRefresh,
      resolveService,
      resolveRefresh,
    } = await mountPushJournal();
    try {
      // Load Photos tab once so cached media blob URLs are populated for teardown verification
      (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
      await settle(card);
      (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
      await settle(card);

      // Push-mode CRUD awaits wsSub.refresh() before clearing submitting flag
      setHoldRefresh(true);
      await openEntryMenu(card, "e1");
      (root.querySelector('[data-edit-entry="e1"]') as HTMLButtonElement).click();
      await settle(card);
      const saveForm = root.querySelector('[data-edit-entry-form="e1"]') as HTMLFormElement;
      saveForm.dispatchEvent(new Event("submit", { cancelable: true }));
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
      setHoldRefresh(false);

      // Switching run during in-flight mutation does NOT fire duplicate callWS or reload old run
      const callsBeforeSwitch = journalWsCalls.length;
      (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
      await settle(card);
      const noteTa = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
      noteTa.value = "Draft on run-002";
      noteTa.dispatchEvent(new Event("input"));
      await settle(card);
      (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await settle(card);

      // User switches to archived run-001 while submit is still in flight
      const runSel = root.querySelector("#jr-run-select") as HTMLSelectElement;
      runSel.value = "run-001";
      runSel.dispatchEvent(new Event("change"));
      await settle(card);
      // Run switch uses subscribeMessage without firing an extra one-shot callWS
      assert.equal(journalWsCalls.length, callsBeforeSwitch);
      assert.ok(subMsgs.some((m) => m.run_id === "run-001"));
      // Composer was cleared on run switch
      assert.equal(root.querySelector("form.jr-composer"), null);

      // Resolve old mutation -> must NOT reload run-002
      resolveService();
      await settle(card);
      assert.equal(journalWsCalls.length, callsBeforeSwitch);

      // Setting hass = null tears down push subscription and revokes cached media
      card.hass = null;
      assert.ok(getUnsubCount() >= 1);
      assert.ok(revoked.length >= 1);

      card.remove();
    } finally {
      dismissFallbackToast();
    }
  });
});

test("Lit Journal search/category filters, Photos tab filtering, latest-month calendar anchor, retry recovery, and empty CTA", async () => {
  let failLoad = true;
  const payload = makeJournalPayload({
    runs: [
      {
        ...makeJournalPayload().runs[0],
        started_at: "2026-05-02T08:00:00+00:00",
        finished_at: null,
      },
    ],
    selected_run: {
      ...makeJournalPayload().selected_run!,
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
        text: "Added 0.5 ml/L CalMag and checked runoff",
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
        text: "Low-stress training on top canopy",
      }),
      makeTimelineItem({
        id: "p-veg",
        entry_id: "p-veg",
        timestamp_utc: "2026-06-08T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        text: "",
      }),
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        if (failLoad) throw new Error("Temporary WS outage");
        return payload as T;
      }
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=ok` } as T;
      }
      return {} as T;
    },
  };

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", show_header: true },
    hass: hass,
  });

  const root = card.shadowRoot!;
  // 1) Error state renders .kc-error-box with working Retry button
  assert.ok(
    (root.querySelector(".kc-error-box")?.textContent || "").includes("Temporary WS outage"),
  );
  failLoad = false;
  (root.querySelector('[data-retry="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".kc-error-box"), null);
  assert.ok(
    (root.querySelector(".kc-card-header .kc-badge")?.textContent || "").includes("Main Tent"),
  );

  // 2) Calendar anchors on June 2026 (latest active day) rather than May 2026 (started_at)
  (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok((root.querySelector(".jr-cal-month-title")?.textContent || "").includes("June 2026"));

  // 3) Collapsible Search & Category filter bar filters timeline and shows unified filter chips
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-search-panel="true"]'));

  const searchInput = root.querySelector('[data-journal-search="true"]') as HTMLInputElement;
  searchInput.value = "calmag";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  assert.ok(root.querySelector('[data-clear-search="true"]'));

  // Tag filter combined with search shows multi-filter "Clear filters" action
  (root.querySelector('[data-filter-tag="training"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 0);
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No entries match"),
  );
  assert.ok(root.querySelector('[data-clear-all-filters="true"]'));

  // Collapse filter drawer while filters are active -> count badge appears on Filter button
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(
    root.querySelector(".jr-search-toggle [data-filter-badge]")?.textContent?.trim(),
    "2",
  );

  // Clear individual tag & query chips
  (root.querySelector('[data-clear-tag-filter="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);
  (root.querySelector('[data-clear-query-chip="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Re-open search, test inline clear button & Photos tab filtering + empty filtered photos state
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);
  const searchInput2 = root.querySelector('[data-journal-search="true"]') as HTMLInputElement;
  searchInput2.value = "nonexistent-term";
  searchInput2.dispatchEvent(new Event("input"));
  await settle(card);
  (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 0);
  assert.ok(root.querySelector(".jr-gallery-wrap .kc-empty-state button"));
  (root.querySelector(".jr-gallery-wrap .kc-empty-state button") as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);

  // Test Photos tab sort order toggle & day/phase filtering
  (root.querySelector('[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-photo-card")?.getAttribute("data-snap-idx"), "0");
  (root.querySelector('[data-macro-phase="seedling"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 0);
  (root.querySelector('[data-clear-phase-filter="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);

  // 4) Empty timeline renders "+ Add first entry" CTA that opens the composer
  const emptyPayload = makeJournalPayload({ timeline: [], snapshots: [], phases: [] });
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "warming" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return emptyPayload as T;
      return {} as T;
    },
  };
  await settle(card);
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  await settle(card);
  const firstEntryBtn = root.querySelector('[data-empty-new-entry="true"]') as HTMLButtonElement;
  assert.ok(firstEntryBtn);
  firstEntryBtn.click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  // Empty Photos tab without active filters shows calm "No photos" message
  (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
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
      text: `Long run note #${i + 1}`,
    }),
  );
  const longPayload = makeJournalPayload({ timeline: longTimeline, snapshots: [] });
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "cooling" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return longPayload as T;
      return {} as T;
    },
  };
  await settle(card);
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 15);
  assert.ok(
    (root.querySelector('[data-journal-pagination="true"]')?.textContent || "").includes(
      "Showing 15 of 22",
    ),
  );
  (root.querySelector('[data-load-more="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 22);
  assert.equal(root.querySelector('[data-journal-pagination="true"]'), null);

  // Toggling sort resets pagination back to 15, and Show all reveals all 22
  (root.querySelector('[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 15);
  (root.querySelector('[data-show-all="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 22);
});

test("Lit Journal run switcher separates the active and archived run sharing a run_id post-harvest", async () => {
  // During Drying/Curing the active run and the archived cultivation run both carry run-001;
  // only the selector keeps them addressable (active = "current").
  const base = makeJournalPayload();
  const archived = { ...base.runs[1], run_id: "run-001", selector: "run-001" };
  const active = { ...base.runs[0], run_id: "run-001", selector: "current" };
  const requested: unknown[] = [];
  const hass: HomeAssistant = {
    language: "en",
    states: {},
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        requested.push(msg.run_id);
        const selected = msg.run_id === "run-001" ? archived : active;
        return makeJournalPayload({ runs: [active, archived], selected_run: selected }) as T;
      }
      return {} as T;
    },
  };

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: hass,
  });

  const root = card.shadowRoot!;
  const select = root.querySelector("#jr-run-select") as HTMLSelectElement;
  const options = Array.from(select.options);
  assert.deepEqual(
    options.map((o) => o.value),
    ["current", "run-001"],
  );
  assert.deepEqual(
    options.map((o) => o.selected),
    [true, false],
  );

  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);
  assert.equal(requested.at(-1), "run-001");
  assert.deepEqual(
    Array.from((root.querySelector("#jr-run-select") as HTMLSelectElement).options).map(
      (o) => o.selected,
    ),
    [false, true],
  );

  (root.querySelector("#jr-run-select") as HTMLSelectElement).value = "current";
  root.querySelector("#jr-run-select")!.dispatchEvent(new Event("change"));
  await settle(card);
  assert.equal(requested.at(-1), "current");
});

test("Lit Journal supports WAI-ARIA tablist keyboard nav, fallback lights/mode watch key, scoped labels, and German decimal formatting", async () => {
  let wsFetchCount = 0;
  let lightsOn = true;
  const makePayload = () =>
    makeJournalPayload({
      language: "de",
      is_lights_on: lightsOn,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: lightsOn,
      selected_run: {
        ...makeJournalPayload().selected_run!,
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
          phase_label: "Frühe Blüte",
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
        ...makeJournalPayload().timeline,
        makeTimelineItem({
          id: "journal-snap-1",
          entry_id: "snap-1",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Frühe Blüte",
          tags: ["snapshot"],
          tag_labels: ["Schnappschuss"],
          primary_tag: "snapshot",
          primary_icon: "mdi:camera-outline",
          text: "",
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
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/journal") {
          wsFetchCount += 1;
          return makePayload() as T;
        }
        return {} as T;
      },
    }).hass;

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "de" },
    hass: buildHass(true),
  });
  const root = card.shadowRoot!;

  // 1) German locale decimal commas in run summary
  const factsText = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(factsText.includes("248,41\u00a0kWh"));
  assert.ok(factsText.includes("92,4\u00a0%"));
  assert.ok(factsText.includes("120,5 g"));
  assert.ok(factsText.includes("1,15 g/kWh"));

  // 2) Fallback watch key reacts to attributes.is_lights_on sunset & operating_mode change
  assert.equal(wsFetchCount, 1);
  lightsOn = false;
  card.hass = buildHass(false);
  await settle(card);
  assert.equal(wsFetchCount, 2);
  const snapBtn = root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')!;
  assert.equal(snapBtn.disabled, true);
  assert.ok((snapBtn.getAttribute("aria-label") || "").includes("Blüte-Dunkelphase"));

  card.hass = buildHass(false, "standby");
  await settle(card);
  assert.equal(wsFetchCount, 3);

  // 3) WAI-ARIA 2-tab tablist (Timeline | Photos) roving tabindex, arrow/Home/End nav, and tabpanel linkage
  const tabTimeline = root.querySelector<HTMLButtonElement>("#jr-tab-all")!;
  const tabPhotos = root.querySelector<HTMLButtonElement>("#jr-tab-photos")!;
  assert.equal(tabTimeline.getAttribute("tabindex"), "0");
  assert.equal(tabPhotos.getAttribute("tabindex"), "-1");
  assert.equal(tabTimeline.getAttribute("aria-controls"), "jr-tabpanel");
  assert.equal(root.querySelector("#jr-tabpanel")?.getAttribute("role"), "tabpanel");

  // Ctrl+ArrowRight is ignored; plain ArrowRight advances to Photos tab & moves focus
  tabTimeline.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, cancelable: true }),
  );
  await settle(card);
  assert.equal(tabTimeline.getAttribute("aria-selected"), "true");

  tabTimeline.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
  await settle(card);
  assert.equal(tabPhotos.getAttribute("aria-selected"), "true");
  assert.equal(root.activeElement, tabPhotos);

  // Home returns to Timeline tab; Starred stays consistently in view bar across both tabs,
  // and "With photos" lives cleanly inside the Filter drawer
  tabPhotos.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", cancelable: true }));
  await settle(card);
  assert.equal(tabTimeline.getAttribute("aria-selected"), "true");
  assert.ok(root.querySelector('[data-toggle-starred="true"]'));
  assert.equal(root.querySelector('[data-toggle-photos-only="true"]'), null);

  // 4) Sort button omits misleading aria-pressed, excluded badge uses role="img", overflow menu is scoped & keyboard-navigable
  const sortBtn = root.querySelector<HTMLButtonElement>('[data-toggle-sort="true"]')!;
  assert.equal(sortBtn.getAttribute("aria-pressed"), null);
  assert.ok((sortBtn.getAttribute("aria-label") || "").includes("Neueste"));
  assert.equal(root.querySelector(".jr-inline-excluded")?.getAttribute("role"), "img");

  const snap1MenuToggle = root.querySelector<HTMLButtonElement>(
    '[data-entry-menu-toggle="snap-1"]',
  )!;
  assert.ok((snap1MenuToggle.getAttribute("aria-label") || "").includes("Tag 15"));
  await openEntryMenu(card, "snap-1");
  assert.equal(
    root.querySelector('[data-star-entry="snap-1"]')?.getAttribute("aria-checked"),
    "true",
  );
  // Keyboard navigation inside open overflow menu (ArrowDown, ArrowUp, End, Home, Escape)
  const snap1Menu = root.querySelector<HTMLElement>('[data-entry-menu="snap-1"]')!;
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
  root.querySelector<HTMLButtonElement>('[data-entry-menu-toggle="abc"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  await openEntryMenu(card, "abc");
  root
    .querySelector<HTMLElement>('[data-entry-menu="abc"]')!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  await openEntryMenu(card, "abc");
  root
    .querySelector<HTMLElement>("ha-card")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-entry-menu="abc"]'), null);

  // Folded phase_change section header supports inline edit and delete confirmation
  await openEntryMenu(card, "phase-0");
  root.querySelector<HTMLButtonElement>('[data-edit-entry="phase-0"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-edit-entry-form="phase-0"]'));
  root
    .querySelector<HTMLButtonElement>(
      '[data-edit-entry-form="phase-0"] .jr-form-btns button[type="button"]',
    )!
    .click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="phase-0"]'), null);

  await openEntryMenu(card, "phase-0");
  root.querySelector<HTMLButtonElement>('[data-delete-entry="phase-0"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-delete-entry="phase-0"]'));
  root.querySelector<HTMLButtonElement>('[data-confirm-entry-cancel="phase-0"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="phase-0"]'), null);

  // Active subview (show_header: false) omits redundant energy/stability facts (shown in Run & Maintenance),
  // while keeping yield/efficiency and showing full facts on archived runs
  card.setConfig({ growbox: "Main Tent", language: "de", show_header: false });
  await settle(card);
  const subviewFacts = root.querySelector(".jr-run-facts")?.textContent || "";
  assert.ok(!subviewFacts.includes("248,41"));
  assert.ok(subviewFacts.includes("120,5 g"));
  assert.ok(subviewFacts.includes("1,15 g/kWh"));

  // 5) Opening Filter focuses search input and exposes With-photos toggle; clearing query returns focus
  root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-toggle-photos-only="true"]'));
  const searchInput = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
  assert.equal(root.activeElement, searchInput);
  searchInput.value = "water";
  searchInput.dispatchEvent(new Event("input"));
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-clear-search="true"]')!.click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-journal-search="true"]'));
});

test("JournalCard search folds umlauts and matches multi-word queries across timeline and photos", async () => {
  const payload = makeJournalPayload({
    language: "de",
    timeline: [
      makeTimelineItem({
        entry_id: "u1",
        timestamp_utc: "2026-06-15T10:00:00Z",
        run_day: 20,
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        text: "Kräftige Blütenbildung am Haupttrieb",
        tags: ["blüte"],
        tag_labels: ["Blüte"],
      }),
      makeTimelineItem({
        entry_id: "u2",
        timestamp_utc: "2026-06-15T11:00:00Z",
        run_day: 20,
        phase: "mid_flower",
        phase_label: "Blüte Mitte",
        text: "Gegossen mit klarem Wasser",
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

  const hass: HomeAssistant = {
    language: "de",
    states: {},
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        return payload as T;
      }
      return {} as T;
    },
  };

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "de" },
    hass: hass,
  });

  const root = card.shadowRoot!;
  root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
  await settle(card);
  const input = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;

  // Multi-word out-of-order + German umlaut digraph ("blueten" -> "Blüten") matches timeline entry u1 only
  input.value = "haupttrieb blueten";
  input.dispatchEvent(new Event("input"));
  await settle(card);
  assert.ok(root.querySelector('[data-entry-id="u1"]'));
  assert.equal(root.querySelector('[data-entry-id="u2"]'), null);

  // Photo gallery uses the same umlaut-folded multi-word search
  root.querySelector<HTMLButtonElement>("#jr-tab-photos")!.click();
  await settle(card);
  input.value = "led bluten";
  input.dispatchEvent(new Event("input"));
  await settle(card);
  const photoItems = root.querySelectorAll(".jr-photo-card");
  assert.equal(photoItems.length, 1);
  assert.equal(photoItems[0].getAttribute("data-snap-idx"), "0");
});

test("JournalCard gates mobile jump-to-run on live RunCard registry and clears highlights on disconnect/target change/photos tab", async () => {
  window.sessionStorage.clear();
  const payload = makeJournalPayload({
    entry_id: "jr_reg_tent",
  });
  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  const root = card.shadowRoot!;

  // 1) Hidden when NO non-compact run-card is mounted for this growbox
  assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);

  // Registering an unrelated growbox keeps the button hidden
  const unregOther = registerFullRunCard("other_tent");
  await settle(card);
  assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);

  // Registering a matching non-compact run-card reveals the button reactively
  const unregMatch = registerFullRunCard("jr_reg_tent");
  await settle(card);
  const jumpBtn = root.querySelector<HTMLButtonElement>('[data-jump-to-run="true"]');
  assert.ok(jumpBtn);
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
  unregOther();
  await settle(card);
  assert.equal(root.querySelector('[data-jump-to-run="true"]'), null);
  card.remove();

  // 2) Photos-tab handoff with entryKey does NOT highlight timeline items
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "photos", entryKey: "abc" });
  const photosCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  assert.ok(photosCard.shadowRoot!.querySelector('#jr-tab-photos[aria-selected="true"]'));
  photosCard.shadowRoot!.querySelector<HTMLButtonElement>("#jr-tab-all")!.click();
  await settle(photosCard);
  assert.equal(photosCard.shadowRoot!.querySelector(".jr-item.is-highlighted"), null);
  photosCard.remove();

  // 3) Highlight clears cleanly on disconnect and on target change
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "all", entryKey: "abc" });
  const hlCard = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  assert.equal(
    hlCard.shadowRoot!.querySelector('[data-entry-id="abc"]')?.classList.contains("is-highlighted"),
    true,
  );
  hlCard.remove();
  document.body.appendChild(hlCard);
  await settle(hlCard);
  assert.equal(hlCard.shadowRoot!.querySelector(".jr-item.is-highlighted"), null);

  // Target change also clears active highlight
  requestJournalHandoff({ entryId: "jr_reg_tent", tab: "all", entryKey: "abc" });
  const hlCard2 = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass: createMockHass({ payload }).hass,
  });
  assert.ok(hlCard2.shadowRoot!.querySelector(".jr-item.is-highlighted"));
  hlCard2.setConfig({ growbox: "Other Tent", language: "en" });
  await settle(hlCard2);
  assert.equal(hlCard2.shadowRoot!.querySelector(".jr-item.is-highlighted"), null);
  hlCard.remove();
  hlCard2.remove();
  window.sessionStorage.clear();
});
