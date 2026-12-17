import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant, JournalPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  formatClimateContext,
  formatJournalTimestamp,
} = await import("../src/cards/journal-card.ts");
const { dismissFallbackToast } = await import("../src/toast.ts");

function makeJournalPayload(
  overrides: Partial<JournalPayload> = {},
): JournalPayload {
  return {
    found: true,
    language: "en",
    entry_id: "entry-1",
    growbox: "Main Tent",
    status_entity_id: "sensor.main_tent_controller_status",
    phase_entity_id: "select.main_tent_growth_phase",
    has_camera: true,
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    runs: [
      {
        run_id: "run-002",
        run_number: 2,
        run_name: "Summer Haze",
        status: "active",
        active_phase: "early_veg",
        active_phase_label: "Early Veg",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 14,
        flower_days: 0,
        total_energy_kwh: 18.4,
        estimated_cost: 5.89,
        currency: "EUR",
        average_stability_score: 96.2,
        journal_count: 1,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        notes: null,
      },
      {
        run_id: "run-001",
        run_number: 1,
        run_name: "Winter Kush",
        status: "completed",
        active_phase: null,
        active_phase_label: null,
        genetics_type: "photoperiod",
        started_at: "2026-01-10T08:00:00+00:00",
        finished_at: "2026-04-05T18:00:00+00:00",
        total_days: 86,
        flower_days: 60,
        total_energy_kwh: 142.5,
        estimated_cost: 45.6,
        currency: "EUR",
        average_stability_score: 94.8,
        journal_count: 2,
        snapshot_count: 2,
        has_timelapse: true,
        timelapse_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_001/timelapse.gif",
        notes: "Dense harvest, smooth 11-day dry.",
      },
    ],
    selected_run: {
      run_id: "run-002",
      run_number: 2,
      run_name: "Summer Haze",
      status: "active",
      active_phase: "early_veg",
      active_phase_label: "Early Veg",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 14,
      flower_days: 0,
      total_energy_kwh: 18.4,
      estimated_cost: 5.89,
      currency: "EUR",
      average_stability_score: 96.2,
      journal_count: 1,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      notes: null,
    },
    snapshots: [
      {
        captured_at: "2026-06-10T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        slot_key: "2026-06-10:solar_noon",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
      },
      {
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
      },
    ],
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        category: "training",
        category_label: "Training",
        category_icon: "mdi:content-cut",
        text: "Topped above 4th node",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
      },
      {
        id: "snap-0",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "phase-0",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        duration_days: null,
      },
    ],
    categories: [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "watering_feeding", label: "Watering / Feeding", icon: "mdi:watering-can-outline" },
    ],
    labels: {
      title: "Grow Journal & Timeline",
      day_prefix: "Day",
      days_unit: "d",
      add_btn: "Add entry",
      saved_with_photo: "Journal entry & photo saved.",
      dark_guard_flowering: "Flowering dark period — live camera photo blocked",
      play_timelapse: "Play Timelapse GIF",
    },
    ...overrides,
  };
}

test("journal formatting helpers handle climate context and timestamps", () => {
  assert.equal(
    formatClimateContext({
      canopy_temp_c: 24.5,
      canopy_rh_pct: 61.8,
      leaf_vpd_kpa: 1.05,
    }),
    "24.5 °C · 62% RH · 1.05 kPa",
  );
  assert.equal(formatClimateContext({}), "");
  assert.equal(formatJournalTimestamp(null, "en"), "");
  assert.ok(formatJournalTimestamp("2026-06-14T12:30:00+00:00", "en").length > 0);
});

test("Lit Journal card submits quick-add notes, hydrates signed photos, filters timeline, and opens lightbox", async () => {
  assert.ok(customElements.get("kraut-control-journal-card"));
  assert.ok(
    (window.customCards ?? []).some(
      (c) => c.type === "kraut-control-journal-card",
    ),
  );
  assert.equal(
    KrautControlJournalCard.getStubConfig().type,
    "custom:kraut-control-journal-card",
  );

  const wsCalls: Record<string, unknown>[] = [];
  const basePayload = makeJournalPayload();

  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.main_tent_controller_status": { state: "optimal" },
      "select.main_tent_growth_phase": { state: "early_veg" },
    },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/journal") {
        if (msg.run_id === "run-001") {
          return makeJournalPayload({
            selected_run: basePayload.runs[1],
            timeline: [
              {
                id: "phase-old",
                kind: "phase",
                timestamp_utc: "2026-01-10T08:00:00+00:00",
                phase: "early_flower",
                phase_label: "Early Flower",
                duration_days: 35,
              },
            ],
          }) as T;
        }
        return basePayload as T;
      }
      if (msg.type === "auth/sign_path") {
        return { path: `${String(msg.path)}?authSig=test-token` } as T;
      }
      if (
        msg.type === "call_service" &&
        msg.domain === "kraut_control" &&
        msg.service === "add_journal_entry"
      ) {
        return {
          response: {
            entry: {
              entry_id: "new1",
              snapshot_status: "captured",
            },
          },
        } as T;
      }
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // Signed image URLs hydrated via auth/sign_path
  const thumbs = root.querySelectorAll(".jr-thumb-img");
  assert.equal(thumbs.length, 2);
  assert.ok((thumbs[0].getAttribute("src") || "").includes("authSig=test-token"));

  // Timeline shows all 3 items; filtering to Notes shows 1
  assert.equal(root.querySelectorAll(".jr-item").length, 3);
  const notesFilter = root.querySelector(
    'button[data-filter="journal"]',
  ) as HTMLButtonElement;
  notesFilter.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);

  // Reset filter to All & toggle sort order
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Composer is collapsed by default (W-22); clicking "+ New entry" expands it
  assert.equal(root.querySelector("form.jr-composer"), null);
  (
    root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement
  ).click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  // Select category 'training', toggle live photo, enter note, and submit
  (
    root.querySelector('button[data-journal-cat="training"]') as HTMLButtonElement
  ).click();
  (
    root.querySelector('button[data-photo-mode="capture"]') as HTMLButtonElement
  ).click();
  const textarea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
  textarea.value = "LST branch spread";
  textarea.dispatchEvent(new Event("input"));
  await settle(card);

  const toasts: string[] = [];
  const onToast = (ev: Event): void => {
    toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onToast);
  try {
    const form = root.querySelector("form.jr-composer") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);

    const addCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "add_journal_entry",
    );
    assert.ok(addCall);
    const svcData = addCall.service_data as Record<string, unknown>;
    assert.equal(svcData.category, "training");
    assert.equal(svcData.text, "LST branch spread");
    assert.equal(svcData.attach_snapshot, true);
    // W-50: Save confirmation dispatches native HA snackbar toast instead of staying inline
    assert.ok(toasts.some((m) => m.includes("Journal entry & photo saved.")));
    assert.equal(root.querySelector(".jr-feedback"), null);
  } finally {
    window.removeEventListener("hass-notification", onToast);
    dismissFallbackToast();
  }

  // W-47: Run selector uses shared .kc-select styling
  const runSel = root.querySelector("#jr-run-select");
  assert.ok(runSel?.classList.contains("kc-select"));

  // Open photo lightbox & close it
  (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  (
    root.querySelector('button[data-close-lightbox="true"]') as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  // Switch to archived run-001 -> hides quick-add composer, shows closing notes & timelapse button
  const select = root.querySelector("#jr-run-select") as HTMLSelectElement;
  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);

  assert.equal(root.querySelector("form.jr-composer"), null);
  assert.ok(
    (root.querySelector(".jr-run-notes")?.textContent || "").includes(
      "Dense harvest",
    ),
  );
  const tlBtn = root.querySelector(
    'button[data-open-timelapse="true"]',
  ) as HTMLButtonElement;
  assert.ok(tlBtn);
  tlBtn.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));

  card.remove();
});

test("Lit Journal card enforces flowering dark-period guard in composer UI", async () => {
  const darkPayload = makeJournalPayload({
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    has_latest_snapshot: true,
  });

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return darkPayload as T;
      return {} as T;
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // Direct "Snapshot now" button is disabled with tooltip explaining flowering dark guard (W-23)
  const snapNowBtn = root.querySelector(
    'button[data-capture-snapshot="true"]',
  ) as HTMLButtonElement;
  assert.ok(snapNowBtn);
  assert.equal(snapNowBtn.disabled, true);
  assert.ok(root.querySelector("kc-tooltip"));

  // Expand collapsed composer to verify dark-period guard inside composer (W-22)
  (
    root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement
  ).click();
  await settle(card);
  // Live photo capture button must NOT be rendered during dark period
  assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
  // Flowering dark-period guard notice IS shown
  const guard = root.querySelector('[data-dark-guard="true"]');
  assert.ok(guard);
  assert.ok((guard.textContent || "").includes("Flowering dark period"));
  // Link latest snapshot button remains available
  assert.ok(root.querySelector('button[data-photo-mode="latest"]'));

  card.remove();
});

test("Lit Journal card handles fetchWithAuth disconnect/reconnect, config.language, and Escape lightbox", async () => {
  const revoked: string[] = [];
  let blobSeq = 0;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => `blob:journal-${++blobSeq}`;
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };

  try {
    const requestedLangs: string[] = [];
    const payload = makeJournalPayload();
    const hass: HomeAssistant = {
      locale: { language: "de" },
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          requestedLangs.push(String(msg.language || ""));
          return payload as T;
        }
        if (msg.type === "auth/sign_path") {
          throw new Error("sign_path unavailable");
        }
        return {} as T;
      },
      fetchWithAuth: async () =>
        ({
          ok: true,
          blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])]),
        }) as unknown as Response,
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent", language: "en" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);

    // Explicit config.language wins over hass.locale.language
    assert.equal(requestedLangs[0], "en");
    // Unrelated hass update does NOT trigger redundant second journal WS call
    card.hass = { ...hass, states: { ...hass.states, "sensor.other": { state: "1" } } };
    await settle(card);
    assert.equal(requestedLangs.length, 1);

    // Blob URLs created via fetchWithAuth are revoked on disconnect AND re-hydrated on reconnect
    assert.ok(card.shadowRoot!.querySelector('img[src^="blob:journal-"]'));
    card.remove();
    assert.ok(revoked.length >= 1);

    document.body.appendChild(card);
    await settle(card);
    const rehydratedImg = card.shadowRoot!.querySelector<HTMLImageElement>(
      'img[src^="blob:journal-"]',
    );
    assert.ok(rehydratedImg);
    assert.ok(!revoked.includes(rehydratedImg.getAttribute("src") || ""));

    // Opening lightbox + Escape closes cleanly with preventDefault
    const thumbBtn = card.shadowRoot!.querySelector<HTMLButtonElement>("[data-snap-idx='0']")!;
    thumbBtn.click();
    await settle(card);
    const dialog = card.shadowRoot!.querySelector('[role="dialog"]');
    assert.ok(dialog);
    assert.equal(dialog.getAttribute("aria-labelledby"), "jr-lb-title");
    const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    window.dispatchEvent(escEv);
    await settle(card);
    assert.equal(escEv.defaultPrevented, true);
    assert.equal(card.shadowRoot!.querySelector('[role="dialog"]'), null);

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  }
});

test("Lit Journal card prefers fetchWithAuth over auth/sign_path, uses IntersectionObserver, caps concurrency & LRU blobs", async () => {
  const revoked: string[] = [];
  let blobSeq = 0;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const origIO = globalThis.IntersectionObserver;

  URL.createObjectURL = () => `blob:lru-${++blobSeq}`;
  URL.revokeObjectURL = (u: string) => {
    revoked.push(u);
  };

  // Controllable IntersectionObserver mock
  const observed = new Set<Element>();
  let ioCallback: IntersectionObserverCallback | null = null;
  class MockIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "200px 0px";
    readonly scrollMargin = "0px";
    readonly thresholds = [0];
    constructor(cb: IntersectionObserverCallback) {
      ioCallback = cb;
    }
    observe(target: Element): void {
      observed.add(target);
    }
    unobserve(target: Element): void {
      observed.delete(target);
    }
    disconnect(): void {
      observed.clear();
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  globalThis.IntersectionObserver = MockIntersectionObserver as unknown as typeof IntersectionObserver;

  try {
    let signPathCalls = 0;
    let activeFetches = 0;
    let peakConcurrentFetches = 0;
    const fetchedPaths: string[] = [];

    // Build a 70-snapshot run (> MAX_CACHED_OBJECT_URLS = 64)
    const manySnapshots = Array.from({ length: 70 }, (_, idx) => ({
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      run_day: idx + 1,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: idx + 1,
      slot_key: null,
      canopy_temp_c: 24.5,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.05,
    }));

    const payload = makeJournalPayload({
      snapshots: manySnapshots,
      timeline: [],
    });

    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") return payload as T;
        if (msg.type === "auth/sign_path") {
          signPathCalls += 1;
          return { path: `${String(msg.path)}?authSig=should-not-be-used` } as T;
        }
        if (msg.type === "call_service" && msg.service === "add_journal_entry") {
          throw { code: "home_assistant_error", message: "Journal write rejected" };
        }
        return {} as T;
      },
      fetchWithAuth: async (path: string) => {
        activeFetches += 1;
        peakConcurrentFetches = Math.max(peakConcurrentFetches, activeFetches);
        fetchedPaths.push(path);
        await new Promise((r) => setTimeout(r, 2));
        activeFetches -= 1;
        return {
          ok: true,
          blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])]),
        } as unknown as Response;
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);

    // 1) Before any thumbnail intersects, zero images are fetched and auth/sign_path is never called
    assert.equal(observed.size, 70);
    assert.equal(fetchedPaths.length, 0);
    assert.equal(signPathCalls, 0);

    // 2) Trigger intersection for all 70 thumbnails (first 10 leave viewport, remaining stay visible)
    const entries = Array.from(observed).map((target, idx) => ({
      target,
      isIntersecting: true,
      intersectionRatio: 1,
      boundingClientRect: target.getBoundingClientRect(),
      intersectionRect: target.getBoundingClientRect(),
      rootBounds: null,
      time: idx,
    })) as unknown as IntersectionObserverEntry[];
    ioCallback!(entries, new MockIntersectionObserver(() => {}));

    // Mark the first 10 as scrolled out of view so LRU evicts non-visible entries first
    const leaveEntries = Array.from(observed)
      .slice(0, 10)
      .map((target) => ({
        target,
        isIntersecting: false,
        intersectionRatio: 0,
        boundingClientRect: target.getBoundingClientRect(),
        intersectionRect: target.getBoundingClientRect(),
        rootBounds: null,
        time: 100,
      })) as unknown as IntersectionObserverEntry[];
    ioCallback!(leaveEntries, new MockIntersectionObserver(() => {}));

    // Wait for bounded concurrency queue to finish all 70 fetches
    const deadline = Date.now() + 3000;
    while (fetchedPaths.length < 70 && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15));
    }
    await settle(card);

    // 3) auth/sign_path was NEVER called; concurrency stayed <= 4; LRU evicted >= 6 oldest ObjectURLs
    assert.equal(signPathCalls, 0);
    assert.equal(fetchedPaths.length, 70);
    assert.ok(
      peakConcurrentFetches >= 2 && peakConcurrentFetches <= MAX_CONCURRENT_MEDIA_FETCHES,
      `Expected peak concurrency in [2, ${MAX_CONCURRENT_MEDIA_FETCHES}], got ${peakConcurrentFetches}`,
    );
    assert.equal(revoked.length, 70 - MAX_CACHED_OBJECT_URLS);
    assert.equal(
      card.shadowRoot!.querySelectorAll('img[src^="blob:lru-"]').length,
      MAX_CACHED_OBJECT_URLS,
    );

    // 4) Plain HA WS error object on note submit renders readable error (never "[object Object]")
    (
      card.shadowRoot!.querySelector(
        'button[data-toggle-composer="true"]',
      ) as HTMLButtonElement
    ).click();
    await settle(card);
    const textarea = card.shadowRoot!.querySelector("#jr-note-input") as HTMLTextAreaElement;
    textarea.value = "Test error formatting";
    textarea.dispatchEvent(new Event("input"));
    await settle(card);
    const form = card.shadowRoot!.querySelector("form.jr-composer") as HTMLFormElement;
    form.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const fb = card.shadowRoot!.querySelector(".jr-feedback")?.textContent || "";
    assert.ok(fb.includes("Journal write rejected"));
    assert.ok(!fb.includes("[object Object]"));

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    globalThis.IntersectionObserver = origIO;
  }
});

test("P6b pure timeline & calendar helpers compute macro segments, day climate stats, and month grid", async () => {
  const {
    buildMacroTimeline,
    buildCalendarMonthGrid,
    toLocalDateKey,
    isoToDatetimeLocal,
    datetimeLocalToIso,
  } = await import("../src/journal/timeline.ts");
  const { parseContentDispositionFilename } = await import(
    "../src/report_download.ts"
  );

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
  assert.equal(day14.climateSummary.tempAvg, 25.0);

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

test("P6b Lit Journal UI 2.0: edit run metadata, backdating, note CRUD, snapshot capture/delete, timeline/calendar filter, and ZIP download", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const fetchedUrls: string[] = [];
  const createdBlobs: string[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const u = `blob:p6b-${createdBlobs.length + 1}`;
    createdBlobs.push(u);
    return u;
  };
  URL.revokeObjectURL = () => {};

  const p6bPayload = makeJournalPayload({
    export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
    export_zip_all_url: "/api/kraut_control/export_zip/entry-1/all",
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
    selected_run: {
      ...makeJournalPayload().selected_run!,
      cultivar: "Northern Lights #5",
      breeder: "Sensi",
      plant_count: 2,
      substrate_note: "11 L Bio-Soil",
      dry_yield_grams: 120,
      yield_grams_per_kwh: 1.15,
      export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
    },
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        category: "training",
        category_label: "Training",
        category_icon: "mdi:content-cut",
        text: "Topped above 4th node",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
      },
      {
        id: "snap-0",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "phase-0",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "seedling",
        phase_label: "Seedling",
        duration_days: 7,
      },
    ],
  });

  try {
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/journal") return p6bPayload as T;
        return { response: { ok: true, entry: { entry_id: "new2" } } } as T;
      },
      fetchWithAuth: async (path: string) => {
        fetchedUrls.push(path);
        return {
          ok: true,
          status: 200,
          headers: {
            get: (k: string) =>
              k.toLowerCase() === "content-disposition"
                ? 'attachment; filename="kraut-run-002.zip"'
                : null,
          },
          blob: async () => new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]),
        } as unknown as Response;
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent", show_header: false });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);

    const root = card.shadowRoot!;
    // 1) Genetics badge, yield & g/kWh efficiency, and metadata line visible even with show_header: false
    const genBadge = root.querySelector('[data-genetics-badge="true"]');
    assert.ok(genBadge?.textContent?.includes("Photoperiod"));
    assert.ok(
      root.querySelector('[data-efficiency-badge="true"]')?.textContent?.includes("1.15 g/kWh"),
    );
    assert.ok(
      root.querySelector('[data-run-meta-line="true"]')?.textContent?.includes("Northern Lights #5"),
    );

    // 2) Macro timeline phase filter & day summary + calendar toggle
    assert.ok(root.querySelector('[data-macro-timeline="true"]'));
    (root.querySelector('[data-macro-phase="seedling"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    (root.querySelector('[data-clear-phase-filter="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 3);

    // Open collapsible monthly calendar & select Day 14 via day chip
    (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-calendar-grid="true"]'));
    const dayChip = root.querySelector('[data-day-chip]') as HTMLButtonElement;
    assert.ok(dayChip);
    dayChip.click();
    await settle(card);
    assert.ok(root.querySelector('[data-day-summary="true"]'));
    (root.querySelector('[data-clear-day-filter="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector('[data-day-summary="true"]'), null);

    // 3) Inline "Edit run" metadata panel calls update_run_metadata
    (root.querySelector('[data-toggle-edit-run="true"]') as HTMLButtonElement).click();
    await settle(card);
    const cultivarInput = root.querySelector("#jr-meta-cultivar") as HTMLInputElement;
    cultivarInput.value = "Super Silver Haze";
    cultivarInput.dispatchEvent(new Event("input"));
    const genSelect = root.querySelector("#jr-meta-genetics") as HTMLSelectElement;
    genSelect.value = "autoflower";
    genSelect.dispatchEvent(new Event("change"));
    const editRunForm = root.querySelector('[data-edit-run-panel="true"]') as HTMLFormElement;
    editRunForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const metaCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "update_run_metadata",
    );
    assert.ok(metaCall);
    const metaData = metaCall.service_data as Record<string, unknown>;
    assert.equal(metaData.cultivar, "Super Silver Haze");
    assert.equal(metaData.genetics_type, "autoflower");
    assert.equal(metaData.run_id, "run-002");

    // 4) Backdated journal entry via collapsed composer
    (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
    await settle(card);
    const tsInput = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
    tsInput.value = "2026-06-12T10:15";
    tsInput.dispatchEvent(new Event("input"));
    await settle(card);
    // Live capture hidden when backdating
    assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
    const noteArea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
    noteArea.value = "Backdated feed note";
    noteArea.dispatchEvent(new Event("input"));
    const composerForm = root.querySelector("form.jr-composer") as HTMLFormElement;
    composerForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const backdateCall = wsCalls.find(
      (c) =>
        c.type === "call_service" &&
        c.service === "add_journal_entry" &&
        (c.service_data as Record<string, unknown>).text === "Backdated feed note",
    );
    assert.ok(backdateCall);
    assert.ok(
      typeof (backdateCall.service_data as Record<string, unknown>).timestamp === "string",
    );

    // 5) Inline Edit & Delete journal entry
    (root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement).click();
    await settle(card);
    const editArea = root.querySelector('[data-edit-text="abc"]') as HTMLTextAreaElement;
    editArea.value = "Updated topping note";
    editArea.dispatchEvent(new Event("input"));
    const editForm = root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement;
    editForm.dispatchEvent(new Event("submit", { cancelable: true }));
    await settle(card);
    const updateEntryCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "update_journal_entry",
    );
    assert.ok(updateEntryCall);
    assert.equal(
      (updateEntryCall.service_data as Record<string, unknown>).text,
      "Updated topping note",
    );

    (root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
    await settle(card);
    const delEntryCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "delete_journal_entry",
    );
    assert.ok(delEntryCall);
    assert.equal((delEntryCall.service_data as Record<string, unknown>).entry_id, "abc");

    // 6) Direct "Snapshot now" button calls capture_snapshot
    (root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement).click();
    await settle(card);
    const snapCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "capture_snapshot",
    );
    assert.ok(snapCall);
    assert.equal((snapCall.service_data as Record<string, unknown>).allow_dark, false);

    // 7) Delete snapshot from Lightbox calls delete_snapshot
    (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-confirm-lightbox-yes="true"]') as HTMLButtonElement).click();
    await settle(card);
    const delSnapCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "delete_snapshot",
    );
    assert.ok(delSnapCall);
    assert.equal(
      (delSnapCall.service_data as Record<string, unknown>).file_path,
      "snapshots/main_tent/run_002/day010.jpg",
    );

    // 8) Bundled ZIP export uses hass.fetchWithAuth (and toggles run/all scope)
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002"));

    (root.querySelector('[data-export-scope="true"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/all"));

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
});
