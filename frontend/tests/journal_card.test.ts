import assert from "node:assert/strict";
import { test } from "vitest";

import type { HomeAssistant, JournalPayload } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  formatClimateContext,
  formatJournalTimestamp,
} = await import("../src/cards/journal/journal-card.ts");
const { dismissFallbackToast } = await import("../src/toast.ts");

function makeJournalPayload(overrides: Partial<JournalPayload> = {}): JournalPayload {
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
        selector: "current",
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
        currency: "EUR",
        average_stability_score: 96.2,
        journal_count: 1,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
        notes: null,
      },
      {
        run_id: "run-001",
        selector: "run-001",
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
        currency: "EUR",
        average_stability_score: 94.8,
        journal_count: 2,
        snapshot_count: 2,
        has_timelapse: true,
        timelapse_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_001/timelapse.gif",
        export_zip_url: "/api/kraut_control/export_zip/entry-1/run-001",
        notes: "Dense harvest, smooth 11-day dry.",
      },
    ],
    selected_run: {
      run_id: "run-002",
      selector: "current",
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
      currency: "EUR",
      average_stability_score: 96.2,
      journal_count: 1,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      export_zip_url: "/api/kraut_control/export_zip/entry-1/run-002",
      notes: null,
    },
    export_zip_all_url: "/api/kraut_control/export_zip/entry-1/all",
    snapshots: [
      {
        captured_at: "2026-06-10T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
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
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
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
        snapshot_paths: ["snapshots/main_tent/run_002/day014.jpg"],
        image_urls: ["/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg"],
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
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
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
  assert.ok((window.customCards ?? []).some((c) => c.type === "kraut-control-journal-card"));
  assert.equal(KrautControlJournalCard.getStubConfig().type, "custom:kraut-control-journal-card");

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
  // Timeline tab renders chronological entries without a duplicate photo strip above it
  assert.equal(root.querySelectorAll(".jr-item").length, 3);
  const notesFilter = root.querySelector('button[data-filter="journal"]') as HTMLButtonElement;
  notesFilter.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 1);

  // Dedicated Photos tab shows the responsive photo grid and hydrates signed photo URLs
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  const thumbs = root.querySelectorAll(".jr-photo-img");
  assert.equal(thumbs.length, 2);
  assert.ok((thumbs[0].getAttribute("src") || "").includes("authSig=test-token"));

  (root.querySelector('button[data-snap-idx="0"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  (root.querySelector('button[data-close-lightbox="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-toggle-sort="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 3);

  // Composer starts collapsed by default
  assert.equal(root.querySelector("form.jr-composer"), null);
  (root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  (root.querySelector('button[data-journal-cat="training"]') as HTMLButtonElement).click();
  (root.querySelector('button[data-photo-mode="capture"]') as HTMLButtonElement).click();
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
    // Save confirmation dispatches native HA snackbar toast instead of staying inline
    assert.ok(toasts.some((m) => m.includes("Journal entry & photo saved.")));
    assert.equal(root.querySelector(".jr-feedback"), null);
  } finally {
    window.removeEventListener("hass-notification", onToast);
    dismissFallbackToast();
  }

  const runSel = root.querySelector("#jr-run-select");
  assert.ok(runSel?.classList.contains("kc-select"));

  // Archived run keeps composer collapsed and reveals closing notes + timelapse button in Photos tab
  const select = root.querySelector("#jr-run-select") as HTMLSelectElement;
  select.value = "run-001";
  select.dispatchEvent(new Event("change"));
  await settle(card);

  assert.equal(root.querySelector("form.jr-composer"), null);
  assert.ok((root.querySelector(".jr-run-notes")?.textContent || "").includes("Dense harvest"));
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  const tlBtn = root.querySelector('button[data-open-timelapse="true"]') as HTMLButtonElement;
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
  // Direct "Snapshot now" button is disabled with tooltip explaining flowering dark guard
  const snapNowBtn = root.querySelector(
    'button[data-capture-snapshot="true"]',
  ) as HTMLButtonElement;
  assert.ok(snapNowBtn);
  assert.equal(snapNowBtn.disabled, true);
  assert.ok(root.querySelector("kc-tooltip"));

  (root.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  // Live photo capture button must NOT be rendered during dark period
  assert.equal(root.querySelector('button[data-photo-mode="capture"]'), null);
  const guard = root.querySelector('[data-dark-guard="true"]');
  assert.ok(guard);
  assert.ok((guard.textContent || "").includes("Flowering dark period"));
  // Attaching an existing snapshot remains allowed during dark period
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

    // Escape closes lightbox and calls preventDefault (open from Photos tab)
    (card.shadowRoot!.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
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
  globalThis.IntersectionObserver =
    MockIntersectionObserver as unknown as typeof IntersectionObserver;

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

    // Switch to the dedicated Photos tab: progressive pagination renders first 16,
    // Load more expands to 32, and Show all mounts all 70 thumbnails lazily
    (card.shadowRoot!.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(observed.size, 16);
    assert.ok(
      (
        card.shadowRoot!.querySelector('[data-journal-pagination="true"]')?.textContent || ""
      ).includes("Showing 16 of 70"),
    );
    (card.shadowRoot!.querySelector('[data-load-more="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(observed.size, 32);
    (card.shadowRoot!.querySelector('[data-show-all="true"]') as HTMLButtonElement).click();
    await settle(card);

    // 1) Before intersection, no images are fetched and auth/sign_path is never called
    assert.equal(observed.size, 70);
    assert.equal(fetchedPaths.length, 0);
    assert.equal(signPathCalls, 0);

    // 2) Intersect all 70 thumbnails (first 10 later leave viewport, rest stay visible)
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

    // 3) auth/sign_path unused, concurrency capped, and LRU evicted excess ObjectURLs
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
      card.shadowRoot!.querySelector('button[data-toggle-composer="true"]') as HTMLButtonElement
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

test("Pure timeline & calendar helpers compute macro segments, day climate stats, and month grid", async () => {
  const {
    buildMacroTimeline,
    buildCalendarMonthGrid,
    toLocalDateKey,
    isoToDatetimeLocal,
    datetimeLocalToIso,
  } = await import("../src/cards/journal/timeline.ts");
  const { parseContentDispositionFilename } = await import("../src/export_client.ts");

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

test("Lit Journal UI: edit run metadata, backdating, note CRUD, snapshot capture/delete, timeline/calendar filter, and ZIP download", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const fetchedUrls: string[] = [];
  const createdBlobs: string[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => {
    const u = `blob:journal-${createdBlobs.length + 1}`;
    createdBlobs.push(u);
    return u;
  };
  URL.revokeObjectURL = () => {};

  const p6bPayload = makeJournalPayload({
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
        snapshot_paths: ["snapshots/main_tent/run_002/day014.jpg"],
        image_urls: ["/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg"],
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
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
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
    // 1) Run badges and metadata stay visible even when show_header is false
    const genBadge = root.querySelector('[data-genetics-badge="true"]');
    assert.ok(genBadge?.textContent?.includes("Photoperiod"));
    assert.ok(
      root.querySelector('[data-efficiency-badge="true"]')?.textContent?.includes("1.15 g/kWh"),
    );
    assert.ok(
      root
        .querySelector('[data-run-meta-line="true"]')
        ?.textContent?.includes("Northern Lights #5"),
    );

    // 2) Macro timeline phase filter & day summary + calendar toggle
    assert.ok(root.querySelector('[data-macro-timeline="true"]'));
    (root.querySelector('[data-macro-phase="seedling"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    (root.querySelector('[data-clear-phase-filter="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 3);

    (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-calendar-grid="true"]'));
    const calDayBtn = root.querySelector("[data-cal-day].has-activity") as HTMLButtonElement;
    assert.ok(calDayBtn);
    calDayBtn.click();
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

    // 4) Backdated journal entry via collapsed composer & progressive backdate toggle
    (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector('[data-composer-timestamp="true"]'), null);
    (root.querySelector('[data-toggle-backdate="true"]') as HTMLButtonElement).click();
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
    assert.ok(typeof (backdateCall.service_data as Record<string, unknown>).timestamp === "string");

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

    // 7) Delete snapshot from Lightbox (opened via Photos tab) calls delete_snapshot
    (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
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

    // 8) Bundled ZIP export lives inside the contextual Export drawer (with run/all scope & hourly toggle)
    (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-export-panel="true"]'));
    const hourlyCheckbox = root.querySelector('[data-export-hourly="true"]') as HTMLInputElement;
    assert.ok(hourlyCheckbox);
    assert.equal(hourlyCheckbox.checked, true);
    const zipTipBefore =
      root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text") || "";
    assert.ok(zipTipBefore.includes("climate.csv"));

    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002"));

    // Unchecking hourly toggle switches ZIP URL to ?resolution=day and drops climate.csv from tooltip
    hourlyCheckbox.checked = false;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);
    const zipTipDaily =
      root.querySelector('[data-zip-info-tooltip="true"]')?.getAttribute("text") || "";
    assert.ok(!zipTipDaily.includes("climate.csv"));
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002?resolution=day"));

    // Re-enable hourly toggle for the scope=all ZIP check
    hourlyCheckbox.checked = true;
    hourlyCheckbox.dispatchEvent(new Event("change"));
    await settle(card);

    (root.querySelector('[data-export-scope="all"]') as HTMLButtonElement).click();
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

test("Lit Journal handles sparse payloads, default labels, empty macro timeline, milestone markers, and bare items", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:sparse-test";
  URL.revokeObjectURL = () => {};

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

  let currentPayload: JournalPayload = {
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
    has_latest_snapshot: false,
    runs: undefined as unknown as JournalPayload["runs"],
    selected_run: sparseEmptyRun,
    snapshots: undefined as unknown as JournalPayload["snapshots"],
    timeline: undefined as unknown as JournalPayload["timeline"],
    categories: undefined as unknown as JournalPayload["categories"],
    labels: undefined as unknown as JournalPayload["labels"],
  };

  try {
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.fallback_tent": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/journal") return currentPayload as T;
        if (msg.type === "call_service" && msg.service === "export_run_data") {
          return { response: { content: "# Report" } } as T;
        }
        return { response: { entry: { entry_id: "new-sparse" } } } as T;
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ entity: "sensor.fallback_tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);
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

    // Sparse-labels payload: invalid started_at, milestone day, bare entries, imageless snap
    const todayKey = new Date().toISOString().slice(0, 10);
    currentPayload = {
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
      has_latest_snapshot: false,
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
          captured_at: `${todayKey}T12:00:00+00:00`,
          file_path: "snapshots/no_url.jpg",
          image_url: "",
          run_day: 5,
          phase: "early_veg",
          phase_label: "",
          phase_day: 5,
          slot_key: null,
          canopy_temp_c: null,
          canopy_rh_pct: null,
          leaf_vpd_kpa: null,
        },
      ],
      timeline: [
        {
          id: "milestone-1",
          kind: "journal",
          timestamp_utc: `${todayKey}T10:00:00+00:00`,
          phase: "early_veg",
          phase_label: "",
          category: "milestone",
          text: "First pistil sighted",
        },
        {
          id: "bare-journal",
          entry_id: "e-bare",
          kind: "journal",
          timestamp_utc: "",
          phase: "early_veg",
          phase_label: "Early Veg",
          image_urls: ["/api/orphan-no-media.jpg"],
        },
        {
          id: "bare-snap",
          kind: "snapshot",
          timestamp_utc: `${todayKey}T11:00:00+00:00`,
          phase: "early_veg",
          phase_label: "Early Veg",
          file_path: "snapshots/toggle.jpg",
        },
        {
          id: "bare-phase",
          kind: "phase",
          timestamp_utc: `${todayKey}T08:00:00+00:00`,
          phase: "early_veg",
          phase_label: "Early Veg",
          duration_days: 5,
        },
      ],
      categories: [{ id: "custom_cat", label: "Custom", icon: "mdi:star" }],
      labels: undefined as unknown as JournalPayload["labels"],
    };

    card.setConfig({ entity: "sensor.fallback_tent" });
    await settle(card);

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
    (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector(".jr-gallery-wrap .jr-thumb-placeholder"));
    (root.querySelector('[data-open-timelapse="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Run Timelapse"));
    (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
    await settle(card);

    // Switch back to Timeline tab
    (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
    await settle(card);

    // Composer falls back to default dark-guard label and unknown-category color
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
    (root.querySelector('[data-entry-id="e-bare"] .jr-inline-photo') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-sub"), null);
    assert.ok(root.querySelector('[data-lightbox-error="true"]'));
    assert.ok(root.querySelector('[data-lightbox-retry="true"]'));
    (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
    await settle(card);

    // Click edit on bare journal entry (undefined category & text)
    (root.querySelector('[data-edit-entry="e-bare"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-edit-entry-form="e-bare"]'));

    // Toggle snapshot row delete confirm ON then OFF via trash button
    const delSnap = root.querySelector(
      '[data-delete-snapshot="snapshots/toggle.jpg"]',
    ) as HTMLButtonElement;
    delSnap.click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-delete-snapshot="snapshots/toggle.jpg"]'));
    delSnap.click();
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-delete-snapshot="snapshots/toggle.jpg"]'), null);

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
});

test("Lit Journal guards re-entrant in-flight actions and syncs push subscription on run switch", async () => {
  const pendingResolvers: Array<() => void> = [];
  const serviceCalls: string[] = [];
  const subMsgs: Record<string, unknown>[] = [];
  let pushCb: ((payload: unknown) => void) | undefined;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:guard-test";
  URL.revokeObjectURL = () => {};

  const payload = makeJournalPayload({
    labels: undefined as unknown as JournalPayload["labels"],
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Existing note",
      },
      {
        id: "snap-0",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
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

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);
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
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
});

test("Lit Journal card handles WS push subscriptions, card lifecycle/config, empty/error states, and stale fetch guards", async () => {
  const card = new KrautControlJournalCard();
  assert.equal(card.getCardSize(), 6);
  assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto", min_columns: 6 });

  card.hass = null;
  assert.equal(card.hass, null);

  // Hass without callWS or subscribeMessage shows proportional skeleton loader
  const minimalHass = { language: "en", states: {} } as unknown as HomeAssistant;
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = minimalHass;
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
      has_latest_snapshot: true,
    }),
  );
  await settle(card);
  // Push disabling has_latest_snapshot resets active photoMode="latest"
  (card.shadowRoot!.querySelector('button[data-photo-mode="latest"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(
    card
      .shadowRoot!.querySelector('button[data-photo-mode="latest"]')
      ?.getAttribute("aria-pressed"),
    "true",
  );
  emitPush(
    makeJournalPayload({
      can_capture_snapshot_now: false,
      has_latest_snapshot: false,
    }),
  );
  await settle(card);
  assert.equal(card.shadowRoot!.querySelector('button[data-photo-mode="latest"]'), null);

  // setConfig while hass is already set triggers forced refresh via _wsSub.refresh()
  const beforeWs = wsCalls.length;
  card.setConfig({ growbox: "Main Tent", entity: "sensor.main_tent_controller_status" });
  await settle(card);
  assert.ok(wsCalls.length > beforeWs);

  // Push a "not found" payload -> shows empty message and default fallback
  emitPush({ found: false, empty_message: "Custom empty growbox message" });
  await settle(card);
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
  const errPushCard = new KrautControlJournalCard();
  errPushCard.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(errPushCard);
  errPushCard.hass = {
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
  };
  await settle(errPushCard);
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
  const raceCard = new KrautControlJournalCard();
  raceCard.setConfig({ entity: "sensor.main_tent_controller_status" });
  document.body.appendChild(raceCard);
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

  // Force a second load via setConfig so call #1 becomes stale
  raceCard.setConfig({ entity: "sensor.main_tent_controller_status" });
  assert.equal(callNum, 2);

  // Resolve stale #1 -> ignored because seq !== _fetchSeq
  resolveFirst(makeJournalPayload());
  await settle(raceCard);
  assert.equal(raceCard.shadowRoot!.querySelector("#jr-run-select"), null);

  // Force #3 and reject stale #2 -> ignored, #3 rejects -> shows alert
  raceCard.setConfig({ entity: "sensor.main_tent_controller_status" });
  rejectSecond(new Error("Stale error"));
  await settle(raceCard);
  assert.ok(
    (raceCard.shadowRoot!.querySelector('[role="alert"]')?.textContent || "").includes(
      "Journal load failed",
    ),
  );
  raceCard.remove();
});

test("Lit Journal lightbox supports Prev/Next buttons, ArrowLeft/ArrowRight, backdrop click, inline photos, and image errors", async () => {
  const signCalls: string[] = [];
  const payload = makeJournalPayload({
    timeline: [
      {
        id: "journal-matched",
        entry_id: "e1",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Matched snapshot entry",
        snapshot_paths: ["snapshots/main_tent/run_002/day014.jpg"],
        image_urls: ["/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg"],
      },
      {
        id: "journal-orphan",
        entry_id: "e2",
        kind: "journal",
        timestamp_utc: "2026-06-13T12:00:00+00:00",
        run_day: 13,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "note",
        category_label: "Note",
        text: "Standalone photo entry",
        snapshot_paths: ["snapshots/main_tent/run_002/orphan.jpg"],
        image_urls: ["/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/orphan.jpg"],
      },
      {
        id: "snap-row",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "auth/sign_path") {
        signCalls.push(String(msg.path));
        return { path: `${String(msg.path)}?authSig=tok-${signCalls.length}` } as T;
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

  // Trigger image error on snapshot timeline photo, journal timeline photo, and Photos gallery grid
  const snapInlineImg = root.querySelector(
    '[data-timeline-kind="snapshot"] .jr-inline-photo img',
  ) as HTMLImageElement;
  snapInlineImg.dispatchEvent(new Event("error"));
  const journalInlineImg = root.querySelector(
    '[data-timeline-kind="journal"] .jr-inline-photo img',
  ) as HTMLImageElement;
  journalInlineImg.dispatchEvent(new Event("error"));
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  const galleryImg = root.querySelector(".jr-gallery-wrap .jr-photo-img") as HTMLImageElement;
  assert.ok(galleryImg);
  galleryImg.dispatchEvent(new Event("error"));
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  await settle(card);

  // Open lightbox via matched journal inline photo -> finds snapshot index 1 (2 / 2)
  const journalPhotos = root.querySelectorAll<HTMLButtonElement>(
    '[data-timeline-kind="journal"] .jr-inline-photo',
  );
  assert.equal(journalPhotos.length, 2);
  journalPhotos[0].click();
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

  const navButtons = root.querySelectorAll<HTMLButtonElement>(".jr-lightbox-nav button");
  assert.equal(navButtons.length, 2);
  navButtons[0].click(); // prev -> 1 / 2
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("1 / 2"));
  navButtons[1].click(); // next -> 2 / 2
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

  const leftEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
  window.dispatchEvent(leftEv);
  await settle(card);
  assert.equal(leftEv.defaultPrevented, true);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("1 / 2"));

  const rightEv = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  window.dispatchEvent(rightEv);
  await settle(card);
  assert.equal(rightEv.defaultPrevented, true);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));

  (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-lightbox-delete="true"]'));
  const cancelLbBtn = root.querySelector(
    '[data-confirm-lightbox-delete="true"] .jr-confirm-actions button',
  ) as HTMLButtonElement;
  cancelLbBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);

  const lbImg = root.querySelector(".jr-lightbox-stage img") as HTMLImageElement;
  assert.ok(lbImg);
  lbImg.dispatchEvent(new Event("error"));
  await settle(card);

  const backdrop = root.querySelector(".jr-lightbox-backdrop") as HTMLElement;
  backdrop.click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  // Open standalone (unmatched) journal inline photo -> no nav bar, ArrowRight ignored
  journalPhotos[1].click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  assert.equal(root.querySelector(".jr-lightbox-nav"), null);
  const ignoredArrow = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  window.dispatchEvent(ignoredArrow);
  assert.equal(ignoredArrow.defaultPrevented, false);
  (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
  await settle(card);

  const snapInlineBtn = root.querySelector(
    '[data-timeline-kind="snapshot"] .jr-inline-photo',
  ) as HTMLButtonElement;
  snapInlineBtn.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));

  card.remove();
});

test("Lit Journal edit-run panel edits all fields, closes cleanly, handles errors, and renders genetics variants", async () => {
  let failSave = true;
  const savedData: Record<string, unknown>[] = [];
  const minimalRun = {
    ...makeJournalPayload().selected_run!,
    run_name: "",
    active_phase_label: null,
    genetics_type: null as string | null,
    cultivar: null,
    breeder: null,
    plant_count: null,
    substrate_note: null,
    dry_yield_grams: null,
    average_stability_score: null,
  };
  let currentPayload = makeJournalPayload({
    runs: [minimalRun],
    selected_run: minimalRun,
    snapshots: [],
    timeline: [],
    has_camera: false,
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return currentPayload as T;
      if (msg.type === "call_service" && msg.service === "update_run_metadata") {
        savedData.push(msg.service_data as Record<string, unknown>);
        if (failSave) {
          throw new Error("Metadata write denied");
        }
        return {} as T;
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

  // Minimal run hides genetics badge/gallery and shows default Active + empty-timeline CTA
  assert.equal(root.querySelector('[data-genetics-badge="true"]'), null);
  assert.equal(root.querySelector(".jr-gallery-wrap"), null);
  assert.ok((root.querySelector(".jr-status-inline")?.textContent || "").includes("Active"));
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No journal entries"),
  );
  assert.ok(root.querySelector('[data-empty-new-entry="true"]'));

  // Open Edit Run panel -> fill every single field to exercise all render_panels input callbacks
  const toggleBtn = root.querySelector('[data-toggle-edit-run="true"]') as HTMLButtonElement;
  toggleBtn.click();
  await settle(card);

  const setInput = (sel: string, val: string): void => {
    const el = root.querySelector(sel) as HTMLInputElement;
    el.value = val;
    el.dispatchEvent(new Event("input"));
  };
  setInput("#jr-meta-name", "Autumn Grow");
  setInput("#jr-meta-cultivar", "Blueberry Muffin");
  setInput("#jr-meta-breeder", "Humboldt");
  setInput("#jr-meta-plants", "4");
  setInput("#jr-meta-substrate", "15 L Coco");
  setInput("#jr-meta-yield", "210.5");
  const genSel = root.querySelector("#jr-meta-genetics") as HTMLSelectElement;
  genSel.value = "autoflower";
  genSel.dispatchEvent(new Event("change"));
  await settle(card);

  const form = root.querySelector('[data-edit-run-panel="true"]') as HTMLFormElement;
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Metadata write denied",
    ),
  );
  (root.querySelector(".kc-alert-dismiss") as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(".jr-feedback"), null);

  // Panel closes via both its own close button and the toolbar toggle
  (root.querySelector('[data-edit-run-panel="true"] .jr-panel-close') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-run-panel="true"]'), null);
  toggleBtn.click();
  await settle(card);
  assert.ok(root.querySelector('[data-edit-run-panel="true"]'));
  toggleBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-run-panel="true"]'), null);

  failSave = false;
  currentPayload = makeJournalPayload({
    selected_run: { ...minimalRun, genetics_type: "autoflower" },
  });
  card.setConfig({ growbox: "Main Tent" });
  await settle(card);
  const autoBadge = root.querySelector('[data-genetics-badge="true"]');
  assert.ok(autoBadge?.classList.contains("is-auto"));
  assert.ok((autoBadge?.textContent || "").includes("Autoflower"));

  currentPayload = makeJournalPayload({
    selected_run: { ...minimalRun, genetics_type: "landrace" },
  });
  card.setConfig({ growbox: "Main Tent" });
  await settle(card);
  assert.ok(
    (root.querySelector('[data-genetics-badge="true"]')?.textContent || "").includes("landrace"),
  );

  assert.equal(savedData.length, 1);
  assert.equal(savedData[0].run_name, "Autumn Grow");
  assert.equal(savedData[0].breeder, "Humboldt");
  assert.equal(savedData[0].plant_count, 4);
  assert.equal(savedData[0].substrate_note, "15 L Coco");
  assert.equal(savedData[0].dry_yield_grams, 210.5);

  card.remove();
  dismissFallbackToast();
});

test("Lit Journal composer handles night-guard notice, latest photo toggle, archived backdating, and all snapshot_status outcomes", async () => {
  const statusQueue: (string | undefined)[] = [
    "dark_period_flowering_guard",
    "dark_period_guard",
    undefined,
  ];
  const basePayload = makeJournalPayload({
    is_lights_on: false,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: false,
    has_camera: true,
    has_latest_snapshot: true,
    snapshots: [],
  });
  const archivedRun = basePayload.runs[1];

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        if (msg.run_id === "run-001") {
          return makeJournalPayload({ selected_run: archivedRun }) as T;
        }
        return basePayload as T;
      }
      if (msg.type === "call_service" && msg.service === "add_journal_entry") {
        const nextStatus = statusQueue.shift();
        return {
          response: {
            entry: {
              entry_id: "e-new",
              ...(nextStatus ? { snapshot_status: nextStatus } : {}),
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

  // Snapshot-now button stays mounted in top toolbar with night tooltip even with 0 snapshots
  assert.ok(root.querySelector('[data-capture-snapshot="true"]'));
  assert.ok(
    (root.querySelector(".jr-snap-wrap kc-tooltip")?.getAttribute("text") || "").includes(
      "Lights off",
    ),
  );

  const compToggle = root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement;
  compToggle.click();
  await settle(card);
  assert.ok(
    (root.querySelector('[data-dark-guard="true"]')?.textContent || "").includes("Lights off"),
  );

  const latestBtn = root.querySelector('button[data-photo-mode="latest"]') as HTMLButtonElement;
  latestBtn.click();
  await settle(card);
  assert.equal(latestBtn.getAttribute("aria-pressed"), "true");
  latestBtn.click();
  await settle(card);
  assert.equal(latestBtn.getAttribute("aria-pressed"), "false");

  // Toggle backdate input on active run, then clear and reset back to "Use now"
  (root.querySelector('[data-toggle-backdate="true"]') as HTMLButtonElement).click();
  await settle(card);
  const tsInput = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
  tsInput.value = "";
  tsInput.dispatchEvent(new Event("input"));
  (root.querySelector('[data-reset-backdate="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector('[data-composer-timestamp="true"]'), null);

  // Empty whitespace note submit is ignored
  const noteArea = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
  noteArea.value = "   ";
  noteArea.dispatchEvent(new Event("input"));
  (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  (root.querySelector("form.jr-composer .jr-panel-close") as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector("form.jr-composer"), null);
  compToggle.click();
  await settle(card);
  compToggle.click();
  await settle(card);
  assert.equal(root.querySelector("form.jr-composer"), null);

  // Submit 1: dark_period_flowering_guard warning alert
  compToggle.click();
  await settle(card);
  const submitNote = async (text: string): Promise<void> => {
    const ta = root.querySelector("#jr-note-input") as HTMLTextAreaElement;
    ta.value = text;
    ta.dispatchEvent(new Event("input"));
    await settle(card);
    (root.querySelector("form.jr-composer") as HTMLFormElement).dispatchEvent(
      new Event("submit", { cancelable: true }),
    );
    await settle(card);
  };
  await submitNote("Night note 1");
  assert.ok(
    (root.querySelector(".jr-feedback.is-warn")?.textContent || "").includes("flowering dark"),
  );

  // Submit 2: dark_period_guard warning alert
  compToggle.click();
  await settle(card);
  await submitNote("Night note 2");
  assert.ok((root.querySelector(".jr-feedback.is-warn")?.textContent || "").includes("lights-off"));

  // Submit 3: plain saved_ok toast (no inline feedback)
  const toasts: string[] = [];
  const onToast = (ev: Event): void => {
    toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
  };
  window.addEventListener("hass-notification", onToast);
  try {
    compToggle.click();
    await settle(card);
    await submitNote("Plain note 3");
    assert.ok(toasts.some((m) => m.includes("Journal entry saved.")));
  } finally {
    window.removeEventListener("hass-notification", onToast);
  }

  // Switch to archived run -> open composer -> pre-fills datetime-local & shows archived hint
  const runSel = root.querySelector("#jr-run-select") as HTMLSelectElement;
  runSel.value = "run-001";
  runSel.dispatchEvent(new Event("change"));
  await settle(card);
  (root.querySelector('[data-toggle-composer="true"]') as HTMLButtonElement).click();
  await settle(card);
  const archTs = root.querySelector('[data-composer-timestamp="true"]') as HTMLInputElement;
  assert.ok(archTs.value.length > 0);
  assert.ok((root.querySelector(".jr-field-hint")?.textContent || "").includes("archived run"));

  card.remove();
  dismissFallbackToast();
});

test("Lit Journal timeline item CRUD errors/cancels, snapshot row delete, custom recipe, and snapshot capture error", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  let failUpdate = true;
  let failDeleteEntry = true;
  let failDeleteSnap = true;
  let failCapture = true;

  const payload = makeJournalPayload({
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Topped above 4th node",
      },
      {
        id: "snap-row-1",
        kind: "snapshot",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
      },
      {
        id: "snap-row-bare",
        kind: "snapshot",
        timestamp_utc: "2026-06-09T12:00:00+00:00",
        run_day: 9,
        phase: "early_veg",
        phase_label: "Early Veg",
      },
      {
        id: "phase-recipe",
        kind: "phase",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        duration_days: 14,
        custom_recipe_name: "Coco Heavy Veg",
      },
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "call_service") {
        if (msg.service === "update_journal_entry" && failUpdate) {
          throw new Error("Update failed");
        }
        if (msg.service === "delete_journal_entry" && failDeleteEntry) {
          throw new Error("Delete entry failed");
        }
        if (msg.service === "delete_snapshot" && failDeleteSnap) {
          throw new Error("Delete photo failed");
        }
        if (msg.service === "capture_snapshot" && failCapture) {
          throw new Error("Camera offline");
        }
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

  assert.ok((root.querySelector(".is-phase")?.textContent || "").includes("Coco Heavy Veg"));

  // Inline entry edit: change category, change timestamp, toggle off via pencil button
  const editBtn = root.querySelector('[data-edit-entry="abc"]') as HTMLButtonElement;
  editBtn.click();
  await settle(card);
  (root.querySelector('[data-edit-cat="watering_feeding"]') as HTMLButtonElement).click();
  const editTs = root.querySelector('[data-edit-ts="abc"]') as HTMLInputElement;
  editTs.value = "2026-06-14T15:30";
  editTs.dispatchEvent(new Event("input"));
  await settle(card);
  editBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  editBtn.click();
  await settle(card);
  (
    root.querySelector(
      '[data-edit-entry-form="abc"] .jr-form-btns button[type="button"]',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-edit-entry-form="abc"]'), null);

  // Whitespace-only edit submit is ignored; valid submit surfaces WS error
  editBtn.click();
  await settle(card);
  const editArea = root.querySelector('[data-edit-text="abc"]') as HTMLTextAreaElement;
  editArea.value = "   ";
  editArea.dispatchEvent(new Event("input"));
  (root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.equal(wsCalls.filter((c) => c.service === "update_journal_entry").length, 0);

  editArea.value = "Retry edit";
  editArea.dispatchEvent(new Event("input"));
  (root.querySelector('[data-edit-entry-form="abc"]') as HTMLFormElement).dispatchEvent(
    new Event("submit", { cancelable: true }),
  );
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes("Update failed"),
  );

  // Inline entry delete: open -> cancel -> open -> toggle off -> open -> confirm error
  const delEntryBtn = root.querySelector('[data-delete-entry="abc"]') as HTMLButtonElement;
  delEntryBtn.click();
  await settle(card);
  (
    root.querySelector(
      '[data-confirm-delete-entry="abc"] .jr-confirm-actions button',
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  delEntryBtn.click();
  await settle(card);
  delEntryBtn.click();
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-delete-entry="abc"]'), null);

  delEntryBtn.click();
  await settle(card);
  (root.querySelector('[data-confirm-entry-yes="abc"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Delete entry failed",
    ),
  );

  // Inline snapshot row delete: open -> cancel -> open -> confirm error -> confirm success
  const snapFp = "snapshots/main_tent/run_002/day010.jpg";
  const delSnapBtn = root.querySelector(`[data-delete-snapshot="${snapFp}"]`) as HTMLButtonElement;
  delSnapBtn.click();
  await settle(card);
  assert.ok(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`));
  (
    root.querySelector(
      `[data-confirm-delete-snapshot="${snapFp}"] .jr-confirm-actions button`,
    ) as HTMLButtonElement
  ).click();
  await settle(card);
  assert.equal(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`), null);

  delSnapBtn.click();
  await settle(card);
  (root.querySelector(`[data-confirm-snapshot-yes="${snapFp}"]`) as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
      "Delete photo failed",
    ),
  );

  failDeleteSnap = false;
  (root.querySelector(`[data-confirm-snapshot-yes="${snapFp}"]`) as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelector(`[data-confirm-delete-snapshot="${snapFp}"]`), null);

  (root.querySelector('[data-capture-snapshot="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes("Camera offline"),
  );

  failUpdate = false;
  failDeleteEntry = false;
  failCapture = false;
  card.remove();
  dismissFallbackToast();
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

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  const root = card.shadowRoot!;

  const legendPill = root.querySelector('[data-legend-phase="seedling"]') as HTMLButtonElement;
  assert.ok(legendPill);
  legendPill.click();
  await settle(card);
  assert.equal(legendPill.getAttribute("aria-pressed"), "true");
  legendPill.click();
  await settle(card);
  assert.equal(legendPill.getAttribute("aria-pressed"), "false");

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

  card.remove();
});

test("Lit Journal exports Markdown, JSON, fallback ZIP URLs, scope toggling, and handles download errors", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const fetchedUrls: string[] = [];
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:export-test";
  URL.revokeObjectURL = () => {};

  let failExport = false;
  const basePayload = makeJournalPayload();

  try {
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/journal") {
          if (msg.run_id === "run-001") {
            return makeJournalPayload({
              selected_run: basePayload.runs[1],
            }) as T;
          }
          return basePayload as T;
        }
        if (msg.type === "call_service" && msg.service === "export_run_data") {
          if (failExport) {
            throw new Error("Export quota exceeded");
          }
          return { response: { content: "# Grow Report", run_id: "run-002" } } as T;
        }
        return {} as T;
      },
      fetchWithAuth: async (path: string) => {
        fetchedUrls.push(path);
        if (failExport) {
          return {
            ok: false,
            status: 500,
            text: async () => "ZIP build failed",
          } as unknown as Response;
        }
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          blob: async () => new Blob([new Uint8Array([0x50, 0x4b])]),
        } as unknown as Response;
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);
    const root = card.shadowRoot!;

    // Open dedicated Export drawer
    (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
    await settle(card);

    (root.querySelector('[data-journal-export="markdown"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-journal-export="json"]') as HTMLButtonElement).click();
    await settle(card);
    const exportCalls = wsCalls.filter((c) => c.service === "export_run_data");
    assert.equal(exportCalls.length, 2);
    assert.equal((exportCalls[0].service_data as Record<string, unknown>).format, "markdown");
    assert.equal(
      (exportCalls[0].service_data as Record<string, unknown>).statistics_resolution,
      "hour",
    );
    assert.equal((exportCalls[1].service_data as Record<string, unknown>).format, "json");
    assert.equal(
      (exportCalls[1].service_data as Record<string, unknown>).statistics_resolution,
      "hour",
    );

    // Unchecking hourly toggle sends statistics_resolution: "day" on MD/JSON exports
    const hourlyToggle = root.querySelector('[data-export-hourly="true"]') as HTMLInputElement;
    hourlyToggle.checked = false;
    hourlyToggle.dispatchEvent(new Event("change"));
    await settle(card);
    (root.querySelector('[data-journal-export="json"]') as HTMLButtonElement).click();
    await settle(card);
    const dayCall = wsCalls.filter((c) => c.service === "export_run_data").at(-1);
    assert.ok(dayCall);
    assert.equal((dayCall.service_data as Record<string, unknown>).statistics_resolution, "day");
    hourlyToggle.checked = true;
    hourlyToggle.dispatchEvent(new Event("change"));
    await settle(card);

    // Canonical backend ZIP URLs for single-run (selected_run.export_zip_url) and all-runs scope
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002"));

    const scopeAllBtn = root.querySelector('[data-export-scope="all"]') as HTMLButtonElement;
    const scopeRunBtn = root.querySelector('[data-export-scope="run"]') as HTMLButtonElement;
    scopeAllBtn.click();
    await settle(card);
    assert.equal(scopeAllBtn.getAttribute("aria-pressed"), "true");
    (root.querySelector('[data-journal-export="zip"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/all"));

    scopeRunBtn.click();
    await settle(card);
    assert.equal(scopeRunBtn.getAttribute("aria-pressed"), "true");
    assert.equal(scopeAllBtn.getAttribute("aria-pressed"), "false");

    // Close export drawer via panel close button
    (root.querySelector('[data-export-panel="true"] .jr-panel-close') as HTMLButtonElement).click();
    await settle(card);
    assert.equal(root.querySelector('[data-export-panel="true"]'), null);

    // Switch to archived run -> re-open export drawer -> export passes run_id as run_selection
    const runSel = root.querySelector("#jr-run-select") as HTMLSelectElement;
    runSel.value = "run-001";
    runSel.dispatchEvent(new Event("change"));
    await settle(card);
    (root.querySelector('[data-toggle-export="true"]') as HTMLButtonElement).click();
    await settle(card);
    (root.querySelector('[data-journal-export="markdown"]') as HTMLButtonElement).click();
    await settle(card);
    const archExport = wsCalls.filter((c) => c.service === "export_run_data").at(-1);
    assert.ok(archExport);
    assert.equal((archExport.service_data as Record<string, unknown>).run_selection, "run-001");

    failExport = true;
    (root.querySelector('[data-journal-export="json"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(
      (root.querySelector(".jr-feedback.is-error")?.textContent || "").includes(
        "Export quota exceeded",
      ),
    );

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
});

test("Lit Journal reconciles day filter, lightbox index, inline edit, and run-switch state on push updates (R13-01, R13-02, R13-05, R13-07)", async () => {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const revoked: string[] = [];
  let blobIdx = 0;
  URL.createObjectURL = () => `blob:r13-${++blobIdx}`;
  URL.revokeObjectURL = (u: string) => revoked.push(u);

  let pushCb: ((payload: unknown) => void) | undefined;
  let unsubCount = 0;
  const subMsgs: Record<string, unknown>[] = [];
  const journalWsCalls: Record<string, unknown>[] = [];
  let resolveService!: () => void;
  let resolveRefresh!: () => void;
  let holdRefresh = false;

  const snap1 = {
    captured_at: "2026-06-10T12:00:00+00:00",
    file_path: "snapshots/main_tent/run_002/day010.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
    run_day: 10,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 10,
    slot_key: "morning",
    canopy_temp_c: 24.0,
    canopy_rh_pct: 60,
    leaf_vpd_kpa: 1.0,
  };
  const snap2 = {
    captured_at: "2026-06-12T12:00:00+00:00",
    file_path: "snapshots/main_tent/run_002/day012.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day012.jpg",
    run_day: 12,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 12,
    slot_key: "morning",
    canopy_temp_c: 24.5,
    canopy_rh_pct: 58,
    leaf_vpd_kpa: 1.05,
  };
  const basePayload = makeJournalPayload({
    snapshots: [snap1, snap2],
    timeline: [
      {
        id: "journal-e1",
        entry_id: "e1",
        kind: "journal",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "note",
        category_label: "Note",
        text: "Only entry on day 14",
      },
      {
        id: "journal-e2",
        entry_id: "e2",
        kind: "journal",
        timestamp_utc: "2026-06-12T10:00:00+00:00",
        run_day: 12,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Entry on day 12",
      },
    ],
  });

  try {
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

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);
    pushCb!(basePayload);
    await settle(card);
    const root = card.shadowRoot!;

    // Verify valid HTML5 inside .jr-photo-card in Photos tab (no <div> inside <button>)
    (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
    await settle(card);
    const thumbBtn = root.querySelector("button.jr-photo-card");
    assert.ok(thumbBtn);
    assert.equal(thumbBtn!.querySelector("div"), null);
    (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
    await settle(card);

    // 1) Selecting day 14 via calendar then push removes day 14's only entry -> day filter resets automatically
    (root.querySelector('[data-toggle-calendar="true"]') as HTMLButtonElement).click();
    await settle(card);
    const day14Cell = root.querySelector('[data-cal-day="2026-06-14"]') as HTMLButtonElement;
    assert.ok(day14Cell);
    day14Cell.click();
    await settle(card);
    assert.equal(root.querySelectorAll('[data-timeline-kind="journal"]').length, 1);

    // Open inline edit on e1 (verify A11y attributes too)
    (root.querySelector('[data-edit-entry="e1"]') as HTMLButtonElement).click();
    await settle(card);
    const editForm = root.querySelector('[data-edit-entry-form="e1"]') as HTMLFormElement;
    assert.ok(editForm);
    assert.equal(editForm.querySelector(".jr-cat-pills")?.getAttribute("role"), "group");
    assert.ok(editForm.querySelector("textarea")?.getAttribute("aria-label"));
    const editTsInput = editForm.querySelector('[data-edit-ts="e1"]') as HTMLInputElement;
    const editTsLabel = editForm.querySelector("label") as HTMLLabelElement;
    assert.equal(editTsLabel.getAttribute("for"), editTsInput.id);

    // Push removes e1 -> day filter AND orphaned inline edit reset, day 12 entry becomes visible!
    pushCb!({
      ...basePayload,
      timeline: basePayload.timeline.filter((item) => item.entry_id !== "e1"),
    });
    await settle(card);
    assert.equal(root.querySelector('[data-edit-entry-form="e1"]'), null);
    assert.equal(root.querySelector('[data-day-summary="true"]'), null);
    assert.equal(root.querySelectorAll('[data-timeline-kind="journal"]').length, 1);
    assert.ok((root.textContent || "").includes("Entry on day 12"));

    pushCb!(basePayload);
    await settle(card);
    (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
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
    (root.querySelector('[data-lightbox-delete="true"]') as HTMLButtonElement).click();
    await settle(card);
    assert.ok(root.querySelector('[data-confirm-lightbox-delete="true"]'));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));

    // Push removes snap1 while lightbox is on snap2 -> snapshotIndex re-indexes to 0 (single snap)
    pushCb!({ ...basePayload, snapshots: [snap2] });
    await settle(card);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));
    assert.equal(root.querySelector(".jr-lightbox-nav"), null);

    // Push removes snap2 -> lightbox closes automatically
    pushCb!({ ...basePayload, snapshots: [] });
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

    // 2) Push-mode CRUD awaits wsSub.refresh() before clearing submitting flag
    pushCb!(basePayload);
    await settle(card);
    (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
    await settle(card);
    holdRefresh = true;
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
    holdRefresh = false;

    // 3) Switching run during in-flight mutation does NOT fire duplicate callWS or reload old run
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

    // 4) Setting hass = null tears down push subscription and revokes cached media
    card.hass = null;
    assert.ok(unsubCount >= 1);
    assert.ok(revoked.length >= 1);

    card.remove();
  } finally {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    dismissFallbackToast();
  }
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
      {
        id: "j-calmag",
        entry_id: "e-calmag",
        kind: "journal",
        timestamp_utc: "2026-06-14T18:00:00+00:00",
        run_day: 43,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "watering_feeding",
        category_label: "Watering / Feeding",
        category_icon: "mdi:watering-can-outline",
        text: "Added 0.5 ml/L CalMag and checked runoff",
      },
      {
        id: "j-train",
        entry_id: "e-train",
        kind: "journal",
        timestamp_utc: "2026-06-10T14:00:00+00:00",
        run_day: 39,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        category_icon: "mdi:content-cut",
        text: "Low-stress training on top canopy",
      },
      {
        id: "p-veg",
        kind: "phase",
        timestamp_utc: "2026-06-08T08:00:00+00:00",
        phase: "early_veg",
        phase_label: "Early Veg",
        duration_days: null,
      },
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

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", show_header: true });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // 1) Error state renders .kc-error-box with working Retry button
  assert.ok(
    (root.querySelector(".kc-error-box")?.textContent || "").includes("Temporary WS outage"),
  );
  failLoad = false;
  (root.querySelector('[data-journal-retry="true"]') as HTMLButtonElement).click();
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

  // Category filter combined with search shows multi-filter "Clear filters" action
  (root.querySelector('[data-filter-cat="training"]') as HTMLButtonElement).click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-item").length, 0);
  assert.ok(
    (root.querySelector(".kc-empty-state")?.textContent || "").includes("No entries match"),
  );
  assert.ok(root.querySelector('[data-clear-all-filters="true"]'));

  // Collapse search bar while filters are active -> active dot badge appears on search icon
  (root.querySelector('[data-toggle-search="true"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(root.querySelector(".jr-search-toggle .jr-active-dot"));

  // Clear individual category & query chips
  (root.querySelector('[data-clear-category-filter="true"]') as HTMLButtonElement).click();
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
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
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
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return emptyPayload as T;
      return {} as T;
    },
  };
  card.setConfig({ growbox: "Main Tent", show_header: false });
  await settle(card);
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  await settle(card);
  const firstEntryBtn = root.querySelector('[data-empty-new-entry="true"]') as HTMLButtonElement;
  assert.ok(firstEntryBtn);
  firstEntryBtn.click();
  await settle(card);
  assert.ok(root.querySelector("form.jr-composer"));

  // Empty Photos tab without active filters shows calm "No photos" message
  (root.querySelector('button[data-filter="snapshot"]') as HTMLButtonElement).click();
  await settle(card);
  assert.ok(
    (root.querySelector(".jr-gallery-wrap .kc-empty-state")?.textContent || "").includes(
      "No photos",
    ),
  );

  // 5) Progressive timeline pagination caps long runs to 15 items, expands via Load more / Show all
  const longTimeline = Array.from({ length: 22 }, (_, i) => ({
    id: `j-long-${i + 1}`,
    entry_id: `e-long-${i + 1}`,
    kind: "journal" as const,
    timestamp_utc: `2026-06-${String(22 - i).padStart(2, "0")}T12:00:00+00:00`,
    run_day: 22 - i,
    phase: "early_veg",
    phase_label: "Early Veg",
    category: "note",
    category_label: "Note",
    text: `Long run note #${i + 1}`,
  }));
  const longPayload = makeJournalPayload({ timeline: longTimeline, snapshots: [] });
  card.hass = {
    ...hass,
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return longPayload as T;
      return {} as T;
    },
  };
  card.setConfig({ growbox: "Main Tent", show_header: false });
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

  card.remove();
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

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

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

  card.remove();
});

test("Lit Journal uses display_name everywhere (UX-07) and shows dynamic ZIP tooltip & active Play Timelapse (UX-06)", async () => {
  const activeRun = {
    ...makeJournalPayload().selected_run!,
    run_id: "run-002",
    selector: "current",
    run_name: null,
    display_name: "Northern Lights · Jun 2026",
    snapshot_count: 3,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url:
      "/api/kraut_control/snapshots/e1/snapshots/main_tent/run_002/timelapse.gif",
  };
  const archivedRun = {
    ...makeJournalPayload().runs[1],
    run_id: "run-001",
    selector: "run-001",
    run_name: null,
    display_name: "Run #1",
    snapshot_count: 1,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
  };

  let timelapseEnabled = true;
  let selected: typeof activeRun | typeof archivedRun = activeRun;
  const fetchedMedia: string[] = [];

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") {
        return makeJournalPayload({
          timelapse_enabled: timelapseEnabled,
          runs: [activeRun, archivedRun],
          selected_run: selected,
        }) as T;
      }
      return {} as T;
    },
    async fetchWithAuth(path: string): Promise<Response> {
      fetchedMedia.push(path);
      return new Response(new Blob(["GIF89a"], { type: "image/gif" }), { status: 200 });
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);

  const root = card.shadowRoot!;
  // Run switcher shows display_name (never raw run-002), while title tooltip preserves run_id
  const select = root.querySelector<HTMLSelectElement>("#jr-run-select")!;
  assert.ok(select.options[0].textContent!.includes("Northern Lights · Jun 2026"));
  assert.ok(!select.options[0].textContent!.includes("run-002"));
  assert.equal(select.getAttribute("title"), "Northern Lights · Jun 2026 (run-002)");

  // Edit run panel subtitle shows display_name with run_id in title attribute
  root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
  await settle(card);
  const sub = root.querySelector<HTMLElement>(".jr-panel-sub")!;
  assert.equal(sub.textContent?.trim(), "Northern Lights · Jun 2026");
  assert.equal(sub.getAttribute("title"), "run-002");

  // Export panel replaces permanent .jr-field-hint with dynamic <kc-tooltip> next to ZIP button
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-export-panel="true"] .jr-field-hint'), null);
  const zipTip = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok(zipTip);
  assert.ok((zipTip!.getAttribute("text") || "").includes("3 photos"));
  assert.ok((zipTip!.getAttribute("text") || "").includes("timelapse"));

  // Photos tab exposes Play Timelapse on active run via timelapse_generate_url and uses display_name
  root.querySelector<HTMLButtonElement>('button[data-filter="snapshot"]')!.click();
  await settle(card);
  const playBtn = root.querySelector<HTMLButtonElement>('[data-open-timelapse="true"]');
  assert.ok(playBtn);
  playBtn!.click();
  await settle(card);
  assert.ok(
    (root.querySelector("#jr-lb-title")?.textContent || "").includes("Northern Lights · Jun 2026"),
  );
  assert.ok(fetchedMedia.some((p) => p.endsWith("/timelapse.gif")));
  root.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.click();
  await settle(card);

  // Run with only 1 photo shows disabled Play Timelapse + tooltip and truthful ZIP tooltip
  selected = archivedRun;
  card.setConfig({ growbox: "Main Tent" });
  await settle(card);
  assert.ok(root.querySelector('[data-timelapse-unavailable="true"]'));
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  const tipOnePhoto = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok((tipOnePhoto?.getAttribute("text") || "").includes("needs ≥ 2 photos"));

  // Disabling camera_timelapse_gif hides Play Timelapse claim and updates ZIP tooltip
  timelapseEnabled = false;
  selected = activeRun;
  card.setConfig({ growbox: "Main Tent" });
  await settle(card);
  assert.equal(root.querySelector('[data-open-timelapse="true"]'), null);
  assert.equal(root.querySelector('[data-timelapse-unavailable="true"]'), null);
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  const tipDisabled = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok((tipDisabled?.getAttribute("text") || "").includes("disabled in options"));

  card.remove();
});

test("Lit Journal multi-camera tabs, star filter, lightbox metadata editing, 1-click note, and multi-photo composer (#24, #27)", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const fetchedMedia: string[] = [];

  const payload = makeJournalPayload({
    cameras: [
      {
        entity_id: "camera.top",
        label: "Top View",
        slug: "camera_top",
        is_primary: true,
        snapshot_count: 2,
        has_timelapse: true,
        timelapse_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/timelapse.gif",
        timelapse_generate_url: "/api/kraut_control/timelapse/entry-1/run-002/timelapse.gif",
      },
      {
        entity_id: "image.side",
        label: "Side Canopy",
        slug: "image_side",
        is_primary: false,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url:
          "/api/kraut_control/timelapse/entry-1/run-002/timelapse_image_side.gif",
      },
    ],
    snapshots: [
      {
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014_top.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_top.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 10,
        slot_key: "2026-06-14:noon",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 60.0,
        leaf_vpd_kpa: 1.02,
        camera_id: "camera.top",
        camera_label: "Top View",
        note: "Canopy fill day 14",
        starred: true,
        exclude_from_timelapse: false,
      },
      {
        captured_at: "2026-06-14T12:05:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014_side.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 10,
        slot_key: "2026-06-14:noon",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 60.0,
        leaf_vpd_kpa: 1.02,
        camera_id: "image.side",
        camera_label: "Side Canopy",
        note: null,
        starred: false,
        exclude_from_timelapse: true,
      },
    ],
    timeline: [
      {
        id: "journal-multi",
        entry_id: "e-multi",
        kind: "journal",
        timestamp_utc: "2026-06-14T13:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        category: "training",
        category_label: "Training",
        text: "Multi-angle LST check",
        snapshot_paths: [
          "snapshots/main_tent/run_002/day014_top.jpg",
          "snapshots/main_tent/run_002/day014_side.jpg",
        ],
        image_urls: [
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_top.jpg",
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
        ],
      },
      {
        id: "snap-side-row",
        kind: "snapshot",
        timestamp_utc: "2026-06-14T12:05:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        file_path: "snapshots/main_tent/run_002/day014_side.jpg",
        image_url:
          "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
        camera_id: "image.side",
        camera_label: "Side Canopy",
        starred: false,
        exclude_from_timelapse: true,
      },
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return payload as T;
      if (msg.type === "call_service") {
        serviceCalls.push({
          service: String(msg.service),
          data: (msg.service_data || {}) as Record<string, unknown>,
        });
        return { response: { entry: { snapshot_status: "linked" } } } as T;
      }
      return {} as T;
    },
    async fetchWithAuth(path: string): Promise<Response> {
      fetchedMedia.push(path);
      return new Response(new Blob(["IMG"], { type: "image/jpeg" }), { status: 200 });
    },
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent" });
  document.body.appendChild(card);
  card.hass = hass;
  await settle(card);
  const root = card.shadowRoot!;

  // Multi-photo journal timeline row renders horizontal strip with 2 buttons
  const multiStrip = root.querySelector('[data-multi-photo-strip="true"]');
  assert.ok(multiStrip);
  assert.equal(multiStrip!.querySelectorAll("button.jr-inline-photo").length, 2);

  // Timeline star filter icon button filters to starred items (including journal linked to starred snap)
  const timelineStarToggle = root.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]');
  assert.ok(timelineStarToggle);
  timelineStarToggle!.click();
  await settle(card);
  assert.equal(root.querySelectorAll('[data-timeline-kind="snapshot"]').length, 0);
  assert.equal(root.querySelectorAll('[data-timeline-kind="journal"]').length, 1);
  // Clear starred filter via active filter chip
  root.querySelector<HTMLButtonElement>('[data-clear-starred-filter="true"]')!.click();
  await settle(card);

  // Switch to Photos tab: verify multi-camera tabs, badges, camera filter, and per-camera timelapse
  root.querySelector<HTMLButtonElement>('button[data-filter="snapshot"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-camera-tabs="true"]'));
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);
  assert.ok(root.querySelector('[data-snap-starred="true"]'));
  assert.ok(root.querySelector('[data-snap-excluded="true"]'));
  assert.ok(
    (root.querySelector('[data-snap-caption="true"]')?.textContent || "").includes(
      "Canopy fill day 14",
    ),
  );

  // Filter by secondary camera -> 1 photo and per-camera timelapse URL
  root.querySelector<HTMLButtonElement>('[data-camera-tab="image.side"]')!.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 1);
  root.querySelector<HTMLButtonElement>('[data-open-timelapse="true"]')!.click();
  await settle(card);
  assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Side Canopy"));
  assert.ok(fetchedMedia.some((p) => p.endsWith("/timelapse_image_side.gif")));
  root.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')!.click();
  await settle(card);

  // Reset camera tab to All and toggle Starred filter chip -> 1 starred photo
  root.querySelector<HTMLButtonElement>('[data-camera-tab="all"]')!.click();
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-filter-starred="true"]')!.click();
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 1);

  // Open starred snapshot in Lightbox -> test Star, Exclude, Caption save, and 1-click "Add note"
  root.querySelector<HTMLButtonElement>(".jr-photo-card")!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-lightbox-camera="true"]'));

  root.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')!.click();
  await settle(card);
  assert.equal(serviceCalls.at(-1)?.service, "update_snapshot");
  assert.equal(serviceCalls.at(-1)?.data.starred, false);

  root.querySelector<HTMLButtonElement>('[data-lightbox-exclude="true"]')!.click();
  await settle(card);
  assert.equal(serviceCalls.at(-1)?.service, "update_snapshot");
  assert.equal(serviceCalls.at(-1)?.data.exclude_from_timelapse, true);

  const noteInput = root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')!;
  noteInput.focus();
  // ArrowLeft while caption input is focused must NOT navigate Lightbox
  const arrowInInput = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
  window.dispatchEvent(arrowInInput);
  assert.equal(arrowInInput.defaultPrevented, false);

  noteInput.value = "Updated caption";
  noteInput.dispatchEvent(new Event("input"));
  await settle(card);
  root.querySelector<HTMLButtonElement>('[data-lightbox-save-note="true"]')!.click();
  await settle(card);
  assert.equal(serviceCalls.at(-1)?.service, "update_snapshot");
  assert.equal(serviceCalls.at(-1)?.data.note, "Updated caption");

  // 1-click "Add note about this photo" closes Lightbox and opens Composer with photo linked
  root.querySelector<HTMLButtonElement>('[data-lightbox-add-note="true"]')!.click();
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
  assert.ok(root.querySelector('[data-picked-path="snapshots/main_tent/run_002/day014_top.jpg"]'));

  // Open multi-photo picker and add the second snapshot, then submit journal entry
  root.querySelector<HTMLButtonElement>('[data-toggle-photo-picker="true"]')!.click();
  await settle(card);
  root
    .querySelector<HTMLButtonElement>(
      '[data-pick-snapshot="snapshots/main_tent/run_002/day014_side.jpg"]',
    )!
    .click();
  await settle(card);
  assert.equal(root.querySelectorAll("[data-picked-path]").length, 2);

  const noteTextarea = root.querySelector<HTMLTextAreaElement>("#jr-note-input")!;
  noteTextarea.value = "Linked two camera views";
  noteTextarea.dispatchEvent(new Event("input"));
  await settle(card);
  root.querySelector<HTMLFormElement>("form.jr-composer")!.requestSubmit();
  await settle(card);
  const addCall = serviceCalls.find((c) => c.service === "add_journal_entry");
  assert.ok(addCall);
  assert.deepEqual(addCall!.data.snapshot_paths, [
    "snapshots/main_tent/run_002/day014_top.jpg",
    "snapshots/main_tent/run_002/day014_side.jpg",
  ]);

  // Also test 1-click "Add note" button on standalone snapshot row in Timeline
  root.querySelector<HTMLButtonElement>('[data-clear-starred-filter="true"]')?.click();
  root.querySelector<HTMLButtonElement>('button[data-filter="all"]')!.click();
  await settle(card);
  root
    .querySelector<HTMLButtonElement>(
      '[data-note-for-snapshot="snapshots/main_tent/run_002/day014_side.jpg"]',
    )!
    .click();
  await settle(card);
  assert.ok(root.querySelector('[data-picked-path="snapshots/main_tent/run_002/day014_side.jpg"]'));

  card.remove();
});

test("Lit Journal renders ai_check entries with AI-generated badge, expandable XSS-safe Markdown body, provenance, and search (#32)", async () => {
  const payload = makeJournalPayload();
  payload.categories = [
    ...(payload.categories || []),
    { id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" },
  ];
  payload.timeline = [
    {
      id: "journal-ai-1",
      kind: "journal",
      entry_id: "ai-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 15,
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 7,
      category: "ai_check",
      category_label: "AI Grow Check",
      category_icon: "mdi:creation",
      text: "Canopy VPD & tip check",
      body: "### Findings\n- **VPD:** 1.2 kPa\n<script>window.__xss=1</script>\n[bad](javascript:alert(1))",
      ai_metadata: {
        source: "ai",
        ai_task_entity: "ai_task.local_ollama",
        language: "en",
        focus: "Check leaf tips",
        included_sections: ["live_climate", "hardware"],
        camera_attached: true,
        user_photos_attached: 1,
        turn_count: 2,
      },
      canopy_temp_c: 24.5,
      canopy_rh_pct: 54,
      leaf_vpd_kpa: 1.2,
    },
    ...(payload.timeline || []),
  ];

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  card.hass = {
    language: "en",
    async callWS<T = unknown>(): Promise<T> {
      return payload as T;
    },
  };
  document.body.appendChild(card);
  try {
    await settle(card);
    const root = card.shadowRoot!;

    const aiRow = root.querySelector('[data-entry-id="ai-1"]');
    assert.ok(aiRow);
    assert.equal(aiRow.getAttribute("data-ai-entry"), "true");
    assert.ok(aiRow.querySelector('[data-ai-badge="true"]')?.textContent?.includes("AI-generated"));
    // Body starts collapsed
    assert.equal(root.querySelector('[data-ai-body-content="ai-1"]'), null);

    // Expand Markdown body -> renders safe HTML and neutralizes script/javascript: XSS
    const toggleBtn = aiRow.querySelector<HTMLButtonElement>('[data-toggle-ai-body="ai-1"]')!;
    toggleBtn.click();
    await card.updateComplete;
    const bodyEl = root.querySelector('[data-ai-body-content="ai-1"]');
    assert.ok(bodyEl);
    assert.ok(bodyEl.querySelector("h4")?.textContent?.includes("Findings"));
    assert.ok(bodyEl.querySelector("strong")?.textContent?.includes("VPD:"));
    assert.equal(bodyEl.querySelector("script"), null);
    assert.equal(bodyEl.querySelector('a[href^="javascript:"]'), null);

    // Collapsed provenance details expose model, focus, sections, camera, and turns
    const provEl = aiRow.querySelector('[data-ai-provenance="ai-1"]');
    assert.ok(provEl);
    assert.ok(provEl.textContent?.includes("ai_task.local_ollama"));
    assert.ok(provEl.textContent?.includes("Check leaf tips"));
    assert.ok(provEl.textContent?.includes("live_climate, hardware"));

    // Search matches inside extended Markdown body
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    await card.updateComplete;
    const searchInput = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
    searchInput.value = "findings";
    searchInput.dispatchEvent(new Event("input"));
    await card.updateComplete;
    assert.equal(root.querySelectorAll('[data-entry-id="ai-1"]').length, 1);

    // Collapse body again
    toggleBtn.click();
    await card.updateComplete;
    assert.equal(root.querySelector('[data-ai-body-content="ai-1"]'), null);
  } finally {
    card.remove();
  }
});

test("Lit Journal supports trichome_check readouts, composer/edit trichome split, and harvest metadata fields (#29)", async () => {
  const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
  const payload = makeJournalPayload();
  payload.categories = [
    ...(payload.categories || []),
    { id: "trichome_check", label: "Trichome Check", icon: "mdi:magnify" },
  ];
  payload.selected_run = {
    ...payload.selected_run!,
    expected_harvest_day: 64,
    harvest_slot_preference: "end_of_dark_period",
  };
  payload.timeline = [
    {
      id: "journal-tri-1",
      kind: "journal",
      entry_id: "tri-1",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 60,
      phase: "late_flower",
      phase_label: "Late Flower",
      phase_day: 20,
      category: "trichome_check",
      category_label: "Trichome Check",
      category_icon: "mdi:magnify",
      text: "Top colas mostly cloudy",
      trichome_reading: { clear_pct: 10, cloudy_pct: 75, amber_pct: 15 },
      canopy_temp_c: 23.0,
      canopy_rh_pct: 48,
      leaf_vpd_kpa: 1.4,
    },
    ...(payload.timeline || []),
  ];

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Main Tent", language: "en" });
  card.hass = {
    language: "en",
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "call_service") {
        serviceCalls.push({
          service: String(msg.service),
          data: (msg.service_data as Record<string, unknown>) || {},
        });
        return {} as T;
      }
      return payload as T;
    },
  };
  document.body.appendChild(card);
  try {
    await settle(card);
    const root = card.shadowRoot!;

    // 1) Timeline renders 3-segment trichome readout bar
    const readout = root.querySelector('[data-trichome-reading="tri-1"]');
    assert.ok(readout);
    assert.equal(readout.querySelectorAll(".jr-tri-seg").length, 3);
    assert.ok(readout.textContent?.includes("75%"));

    // 2) Composer shows trichome inputs when trichome_check is selected and validates sum == 100
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-journal-cat="trichome_check"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-composer-trichomes="true"]'));

    const noteEl = root.querySelector<HTMLTextAreaElement>("#jr-note-input")!;
    noteEl.value = "Second loupe check";
    noteEl.dispatchEvent(new Event("input"));
    const clearIn = root.querySelector<HTMLInputElement>('[data-composer-tri="clear"]')!;
    const cloudyIn = root.querySelector<HTMLInputElement>('[data-composer-tri="cloudy"]')!;
    const amberIn = root.querySelector<HTMLInputElement>('[data-composer-tri="amber"]')!;
    clearIn.value = "10";
    clearIn.dispatchEvent(new Event("input"));
    cloudyIn.value = "70";
    cloudyIn.dispatchEvent(new Event("input"));
    amberIn.value = "10";
    amberIn.dispatchEvent(new Event("input"));
    await settle(card);
    assert.ok(root.querySelector('[data-composer-tri-err="true"]'));

    // Fix sum to 100 and submit
    amberIn.value = "20";
    amberIn.dispatchEvent(new Event("input"));
    await settle(card);
    assert.equal(root.querySelector('[data-composer-tri-err="true"]'), null);
    root.querySelector<HTMLFormElement>("form.jr-composer")!.requestSubmit();
    await settle(card);
    const addCall = serviceCalls.find((c) => c.service === "add_journal_entry");
    assert.ok(addCall);
    assert.equal(addCall!.data.trichome_clear_pct, 10);
    assert.equal(addCall!.data.trichome_cloudy_pct, 70);
    assert.equal(addCall!.data.trichome_amber_pct, 20);

    // 3) Inline edit on trichome entry pre-fills percentages and saves updated split
    root.querySelector<HTMLButtonElement>('[data-edit-entry="tri-1"]')!.click();
    await settle(card);
    const editAmber = root.querySelector<HTMLInputElement>('[data-edit-tri="amber"]')!;
    editAmber.value = "25";
    editAmber.dispatchEvent(new Event("input"));
    const editCloudy = root.querySelector<HTMLInputElement>('[data-edit-tri="cloudy"]')!;
    editCloudy.value = "65";
    editCloudy.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLFormElement>('[data-edit-entry-form="tri-1"]')!.requestSubmit();
    await settle(card);
    const updCall = serviceCalls.find((c) => c.service === "update_journal_entry");
    assert.ok(updCall);
    assert.equal(updCall!.data.trichome_clear_pct, 10);
    assert.equal(updCall!.data.trichome_cloudy_pct, 65);
    assert.equal(updCall!.data.trichome_amber_pct, 25);

    // 4) Edit Run metadata drawer pre-fills and submits expected_harvest_day & harvest_slot_preference
    root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
    await settle(card);
    const dayInput = root.querySelector<HTMLInputElement>("#jr-meta-harvest-day")!;
    const slotSelect = root.querySelector<HTMLSelectElement>("#jr-meta-harvest-slot")!;
    assert.equal(dayInput.value, "64");
    assert.equal(slotSelect.value, "end_of_dark_period");
    dayInput.value = "66";
    dayInput.dispatchEvent(new Event("input"));
    slotSelect.value = "any_time";
    slotSelect.dispatchEvent(new Event("change"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-save-run-meta="true"]')!.click();
    await settle(card);
    const metaCall = serviceCalls.find((c) => c.service === "update_run_metadata");
    assert.ok(metaCall);
    assert.equal(metaCall!.data.expected_harvest_day, 66);
    assert.equal(metaCall!.data.harvest_slot_preference, "any_time");
  } finally {
    card.remove();
  }
});

test("KrautControlJournalCard exposes HA getConfigForm() metadata with integration filter", () => {
  const form = KrautControlJournalCard.getConfigForm() as {
    schema: Array<{ name: string; selector?: Record<string, unknown> }>;
    computeLabel: (s: { name: string }) => string;
  };
  assert.ok(Array.isArray(form.schema));
  const names = form.schema.map((s) => s.name);
  assert.deepEqual(names, ["growbox", "show_header", "entity"]);
  const entityField = form.schema.find((s) => s.name === "entity");
  assert.deepEqual(entityField?.selector, { entity: { integration: "kraut_control" } });
  const origLang = document.documentElement.lang;
  try {
    document.documentElement.lang = "en";
    assert.equal(form.computeLabel({ name: "growbox" }), "Growbox name (optional)");
    assert.equal(form.computeLabel({ name: "entity" }), "Growbox entity (optional)");
    document.documentElement.lang = "de";
    assert.equal(form.computeLabel({ name: "show_header" }), "Kartenkopf anzeigen");
    assert.equal(form.computeLabel({ name: "growbox" }), "Growbox-Name (optional)");
  } finally {
    document.documentElement.lang = origLang;
  }
});

test("Lit Journal resets on target change, preserves data on transient error, paginates picker, filters lightbox, guards caption save, and retries failed media", async () => {
  const origCreateUrl = URL.createObjectURL;
  const origRevokeUrl = URL.revokeObjectURL;
  URL.createObjectURL = () => "blob:journal-media-ok";
  URL.revokeObjectURL = () => {};
  try {
    const manySnaps = Array.from({ length: 30 }, (_, idx) => ({
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/snap_${idx}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snap_${idx}.jpg`,
      run_day: idx + 1,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: idx + 1,
      slot_key: "noon",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 58,
      leaf_vpd_kpa: 1.1,
      camera_id: idx % 2 === 0 ? "camera.top" : "camera.side",
      camera_label: idx % 2 === 0 ? "Top" : "Side",
      note: `Caption ${idx}`,
      starred: idx < 2,
      exclude_from_timelapse: false,
    }));

    const payload = makeJournalPayload({
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top",
          slug: "camera_top",
          is_primary: true,
          snapshot_count: 15,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
        {
          entity_id: "camera.side",
          label: "Side",
          slug: "camera_side",
          is_primary: false,
          snapshot_count: 15,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
      ],
      snapshots: manySnaps,
      timeline: [
        {
          id: "journal-ai-expand",
          entry_id: "ai-expand-1",
          kind: "journal",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_veg",
          phase_label: "Early Veg",
          category: "ai_check",
          category_label: "AI Grow Check",
          text: "AI check summary",
          body: "### Notes\n- Good VPD",
        },
      ],
    });

    let failJournalWs = false;
    let resolveCaptionSave: (() => void) | null = null;
    let failFirstMedia = true;
    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          if (failJournalWs) {
            throw { message: "Transient WS error" };
          }
          return payload as T;
        }
        if (msg.type === "call_service" && msg.service === "update_snapshot") {
          await new Promise<void>((res) => {
            resolveCaptionSave = res;
          });
          return {} as T;
        }
        return {} as T;
      },
      async fetchWithAuth(path: string): Promise<Response> {
        if (path.endsWith("snap_0.jpg") && failFirstMedia) {
          failFirstMedia = false;
          return new Response("Unavailable", { status: 503 });
        }
        return new Response(new Blob(["IMG"], { type: "image/jpeg" }), { status: 200 });
      },
    };

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Main Tent" });
    document.body.appendChild(card);
    card.hass = hass;
    await settle(card);
    const root = card.shadowRoot!;

    // 1) Transient reload error preserves loaded journal and shows inline error alert + retry
    failJournalWs = true;
    card.hass = {
      ...hass,
      states: { "sensor.main_tent_controller_status": { state: "warning" } },
    };
    await settle(card);
    assert.ok(root.querySelector('[data-journal-inline-error="true"]'));
    assert.ok(root.querySelector("#jr-run-select"));
    failJournalWs = false;
    root.querySelector<HTMLButtonElement>('[data-journal-retry="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-journal-inline-error="true"]'), null);

    // 2) Composer photo picker paginates (24 initially + Load more) and sets data-media-path on picked chips
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-photo-picker="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-pick-snapshot]").length, 24);
    const loadMoreBtn = root.querySelector<HTMLButtonElement>('[data-picker-load-more="true"]');
    assert.ok(loadMoreBtn);
    loadMoreBtn!.click();
    await settle(card);
    assert.equal(root.querySelectorAll("[data-pick-snapshot]").length, 30);

    root
      .querySelector<HTMLButtonElement>(
        '[data-pick-snapshot="snapshots/main_tent/run_002/snap_1.jpg"]',
      )!
      .click();
    await settle(card);
    const chipThumb = root.querySelector(".jr-picked-chip[data-media-path]");
    assert.ok(chipThumb);
    assert.equal(
      chipThumb!.getAttribute("data-media-path"),
      "/api/kraut_control/snapshots/entry-1/snap_1.jpg",
    );

    // 3) Filtered Photos tab lightbox respects starred filter (2 starred items), shows retry on 503, and guards caption save on navigation
    root.querySelector<HTMLButtonElement>('button[data-filter="snapshot"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-filter-starred="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);
    // Open snap_0 (global index 0) -> failed with 503 -> shows error + retry
    root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
    await settle(card);
    assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("1 / 2"));
    assert.ok(root.querySelector('[data-lightbox-error="true"]'));
    root.querySelector<HTMLButtonElement>('[data-lightbox-retry="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelector('[data-lightbox-error="true"]'), null);
    assert.ok(root.querySelector(".jr-lightbox-stage img"));

    // Start saving caption on snap_0, navigate to snap_1 before save resolves -> snap_1 draft stays intact
    const capInput = root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')!;
    capInput.value = "Edited snap 0";
    capInput.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-lightbox-save-note="true"]')!.click();
    await settle(card);
    const navBtns = root.querySelectorAll<HTMLButtonElement>(".jr-lightbox-nav button");
    navBtns[1].click(); // step to 2 / 2 (snap_1)
    await settle(card);
    assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent || "").includes("2 / 2"));
    assert.equal(
      root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')!.value,
      "Caption 1",
    );
    (resolveCaptionSave as (() => void) | null)?.();
    await settle(card);
    assert.equal(
      root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')!.value,
      "Caption 1",
    );
    root.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')!.click();
    await settle(card);

    // 4) Expand AI body, then change growbox target via setConfig() -> resets expanded AI body & run state
    root.querySelector<HTMLButtonElement>('[data-filter-starred="true"]')!.click();
    root.querySelector<HTMLButtonElement>('button[data-filter="all"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-ai-body="ai-expand-1"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-ai-body-content="ai-expand-1"]'));
    card.setConfig({ growbox: "Second Tent" });
    await settle(card);
    assert.equal(root.querySelector('[data-ai-body-content="ai-expand-1"]'), null);

    card.remove();
  } finally {
    URL.createObjectURL = origCreateUrl;
    URL.revokeObjectURL = origRevokeUrl;
  }
});
