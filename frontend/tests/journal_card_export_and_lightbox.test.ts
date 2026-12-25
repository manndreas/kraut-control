/**
 * KrautControl Journal card media loader, LRU caching, lightbox, multi-camera, and export tests.
 */

import assert from "node:assert/strict";
import { describe, test } from "vitest";

import type { HomeAssistant } from "../src/types.ts";
import {
  dismissFallbackToast,
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
} from "./_journal_test_helpers.ts";
import { mountCard, settle, stubObjectUrls, waitFor } from "./dom_helper.ts";

test("Lit Journal card handles fetchWithAuth disconnect/reconnect, config.language, and Escape lightbox", async () => {
  const { revoked } = stubObjectUrls("blob:journal-");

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

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: hass,
    });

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
    (card.shadowRoot!.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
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
    // URL stubs are auto-restored afterEach
  }
});

test("Lit Journal card prefers fetchWithAuth over auth/sign_path, uses IntersectionObserver, caps concurrency & LRU blobs", async () => {
  const { revoked } = stubObjectUrls("blob:lru-");
  const origIO = globalThis.IntersectionObserver;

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
    let completedFetches = 0;
    let peakConcurrentFetches = 0;
    const fetchedPaths: string[] = [];

    // Build a 70-snapshot run (> MAX_CACHED_OBJECT_URLS = 64)
    const manySnapshots = Array.from({ length: 70 }, (_, idx) => ({
      entry_id: `snap-${idx + 1}`,
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      run_day: idx + 1,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: idx + 1,
      slot_key: null,
      source: "camera" as const,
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
        completedFetches += 1;
        return {
          ok: true,
          blob: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff])]),
        } as unknown as Response;
      },
    };

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });

    // Switch to the dedicated Photos tab: progressive pagination renders first 16,
    // Load more expands to 32, and Show all mounts all 70 thumbnails lazily
    (card.shadowRoot!.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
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
    await waitFor(
      () => completedFetches === 70 && revoked.length === 70 - MAX_CACHED_OBJECT_URLS,
      card,
      3000,
    );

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
    globalThis.IntersectionObserver = origIO;
  }
});

test("Lit Journal lightbox supports Prev/Next buttons, ArrowLeft/ArrowRight, backdrop click, inline photos, and image errors", async () => {
  const signCalls: string[] = [];
  const payload = makeJournalPayload({
    timeline: [
      makeTimelineItem({
        id: "journal-matched",
        entry_id: "e1",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        text: "Matched snapshot entry",
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/day014.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
          }),
        ],
      }),
      makeTimelineItem({
        id: "journal-orphan",
        entry_id: "e2",
        timestamp_utc: "2026-06-13T12:00:00+00:00",
        run_day: 13,
        phase: "early_veg",
        phase_label: "Early Veg",
        tags: ["note"],
        tag_labels: ["Note"],
        primary_tag: "note",
        primary_icon: "mdi:note-text-outline",
        text: "Standalone photo entry",
        media: [
          makeMediaItem({
            file_path: "snapshots/main_tent/run_002/orphan.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/orphan.jpg",
          }),
        ],
      }),
      makeTimelineItem({
        id: "journal-snap-row",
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

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: hass,
  });
  const root = card.shadowRoot!;

  // Trigger image error on snapshot entry photo, note entry photo, and Photos gallery grid
  const snapInlineImg = root.querySelector(
    '[data-entry-id="snap-0"] .jr-inline-photo img',
  ) as HTMLImageElement;
  snapInlineImg.dispatchEvent(new Event("error"));
  const journalInlineImg = root.querySelector(
    '[data-entry-id="e1"] .jr-inline-photo img',
  ) as HTMLImageElement;
  journalInlineImg.dispatchEvent(new Event("error"));
  (root.querySelector('button[data-filter="photos"]') as HTMLButtonElement).click();
  await settle(card);
  const galleryImg = root.querySelector(".jr-gallery-wrap .jr-photo-img") as HTMLImageElement;
  assert.ok(galleryImg);
  galleryImg.dispatchEvent(new Event("error"));
  (root.querySelector('button[data-filter="all"]') as HTMLButtonElement).click();
  await settle(card);

  // Open lightbox via matched journal inline photo -> finds snapshot index 1 (2 / 2)
  const e1Photo = root.querySelector<HTMLButtonElement>('[data-entry-id="e1"] .jr-inline-photo')!;
  const e2Photo = root.querySelector<HTMLButtonElement>('[data-entry-id="e2"] .jr-inline-photo')!;
  e1Photo.click();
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
  e2Photo.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  assert.equal(root.querySelector(".jr-lightbox-nav"), null);
  const ignoredArrow = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  window.dispatchEvent(ignoredArrow);
  assert.equal(ignoredArrow.defaultPrevented, false);
  (root.querySelector('[data-close-lightbox="true"]') as HTMLButtonElement).click();
  await settle(card);

  const snapInlineBtn = root.querySelector(
    '[data-entry-id="snap-0"] .jr-inline-photo',
  ) as HTMLButtonElement;
  snapInlineBtn.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
});

test("Lit Journal exports Markdown, JSON, fallback ZIP URLs, scope toggling, and handles download errors", async () => {
  const wsCalls: Record<string, unknown>[] = [];
  const fetchedUrls: string[] = [];
  stubObjectUrls(() => "blob:export-test");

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

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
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
    dismissFallbackToast();
  }
});

test("Lit Journal uses display_name everywhere and shows dynamic ZIP tooltip & active Play Timelapse", async () => {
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

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass: hass,
  });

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
  root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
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
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "warming" } },
  };
  await settle(card);
  assert.ok(root.querySelector('[data-timelapse-unavailable="true"]'));
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  const tipOnePhoto = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok((tipOnePhoto?.getAttribute("text") || "").includes("needs ≥ 2 photos"));

  // Disabling camera_timelapse_gif hides Play Timelapse claim and updates ZIP tooltip
  timelapseEnabled = false;
  selected = activeRun;
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "cooling" } },
  };
  await settle(card);
  assert.equal(root.querySelector('[data-open-timelapse="true"]'), null);
  assert.equal(root.querySelector('[data-timelapse-unavailable="true"]'), null);
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  const tipDisabled = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok((tipDisabled?.getAttribute("text") || "").includes("disabled in options"));
});

describe("Lit Journal multi-camera views, unified lightbox editing, and multi-photo composer", () => {
  const mountMultiCameraJournal = async () => {
    const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
    const fetchedMedia: string[] = [];

    const payload = makeJournalPayload({
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top View",
          snapshot_count: 2,
          has_timelapse: true,
          timelapse_url:
            "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/timelapse.gif",
          timelapse_generate_url: "/api/kraut_control/timelapse/entry-1/run-002/timelapse.gif",
        },
        {
          entity_id: "image.side",
          label: "Side Canopy",
          snapshot_count: 2,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url:
            "/api/kraut_control/timelapse/entry-1/run-002/timelapse_image_side.gif",
        },
      ],
      snapshots: [
        {
          entry_id: "e-multi",
          captured_at: "2026-06-14T12:00:00+00:00",
          file_path: "snapshots/main_tent/run_002/day014_top.jpg",
          image_url:
            "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_top.jpg",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          phase_day: 10,
          slot_key: "2026-06-14:noon",
          source: "camera",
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
          entry_id: "snap-side-row",
          captured_at: "2026-06-14T12:05:00+00:00",
          file_path: "snapshots/main_tent/run_002/day014_side.jpg",
          image_url:
            "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          phase_day: 10,
          slot_key: "2026-06-14:noon",
          source: "camera",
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
        makeTimelineItem({
          id: "journal-multi",
          entry_id: "e-multi",
          timestamp_utc: "2026-06-14T13:00:00+00:00",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["training"],
          tag_labels: ["Training"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          text: "Multi-angle LST check",
          starred: true,
          media: [
            makeMediaItem({
              file_path: "snapshots/main_tent/run_002/day014_top.jpg",
              image_url:
                "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_top.jpg",
              camera_id: "camera.top",
              camera_label: "Top View",
              exclude_from_timelapse: false,
            }),
            makeMediaItem({
              file_path: "snapshots/main_tent/run_002/day014_side.jpg",
              image_url:
                "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
              camera_id: "image.side",
              camera_label: "Side Canopy",
              exclude_from_timelapse: true,
            }),
          ],
        }),
        makeTimelineItem({
          id: "journal-snap-side-row",
          entry_id: "snap-side-row",
          timestamp_utc: "2026-06-14T12:05:00+00:00",
          run_day: 14,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["snapshot"],
          tag_labels: ["Snapshot"],
          primary_tag: "snapshot",
          primary_icon: "mdi:camera-outline",
          text: "",
          media: [
            makeMediaItem({
              file_path: "snapshots/main_tent/run_002/day014_side.jpg",
              image_url:
                "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
              camera_id: "image.side",
              camera_label: "Side Canopy",
              exclude_from_timelapse: true,
            }),
          ],
        }),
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

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
    return { card, root: card.shadowRoot!, serviceCalls, fetchedMedia };
  };

  test("renders multi-photo strip, filters by star and camera tabs, and opens per-camera timelapse", async () => {
    const { card, root, fetchedMedia } = await mountMultiCameraJournal();

    // Multi-photo journal timeline row renders horizontal strip with 2 buttons
    const multiStrip = root.querySelector('[data-multi-photo-strip="true"]');
    assert.ok(multiStrip);
    assert.equal(multiStrip!.querySelectorAll("button.jr-inline-photo").length, 2);

    // Timeline star filter icon button filters to starred items
    const timelineStarToggle = root.querySelector<HTMLButtonElement>(
      '[data-toggle-starred="true"]',
    );
    assert.ok(timelineStarToggle);
    timelineStarToggle!.click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    assert.ok(root.querySelector('[data-entry-id="e-multi"]'));
    // Clear starred filter via active filter chip
    root.querySelector<HTMLButtonElement>('[data-clear-starred-filter="true"]')!.click();
    await settle(card);

    // Switch to Photos tab: verify multi-camera tabs, badges, camera filter, and per-camera timelapse
    root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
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

    // Reset camera tab to All and toggle unified Starred button in view bar -> 1 starred photo
    root.querySelector<HTMLButtonElement>('[data-camera-tab="all"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 1);
  });

  test("edits star, timelapse exclusion, and note in lightbox and jumps to timeline inline editor", async () => {
    const { card, root, serviceCalls } = await mountMultiCameraJournal();

    root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!.click();
    await settle(card);

    // Open starred snapshot in Lightbox -> test Star, Exclude, Note save (all via update_journal_entry),
    // and 1-click "Edit entry" jumping to inline editor on Timeline
    root.querySelector<HTMLButtonElement>(".jr-photo-card")!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-lightbox-camera="true"]'));

    root.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.at(-1)?.service, "update_journal_entry");
    assert.equal(serviceCalls.at(-1)?.data.entry_id, "e-multi");
    assert.equal(serviceCalls.at(-1)?.data.starred, false);

    root.querySelector<HTMLButtonElement>('[data-lightbox-exclude="true"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.at(-1)?.service, "update_journal_entry");
    assert.deepEqual(serviceCalls.at(-1)?.data.media_exclude_from_timelapse, {
      "snapshots/main_tent/run_002/day014_top.jpg": true,
    });

    const noteInput = root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')!;
    noteInput.focus();
    // ArrowLeft while caption input is focused must NOT navigate Lightbox
    const arrowInInput = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
    window.dispatchEvent(arrowInInput);
    assert.equal(arrowInInput.defaultPrevented, false);

    noteInput.value = "Updated entry note";
    noteInput.dispatchEvent(new Event("input"));
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-lightbox-save-note="true"]')!.click();
    await settle(card);
    assert.equal(serviceCalls.at(-1)?.service, "update_journal_entry");
    assert.equal(serviceCalls.at(-1)?.data.text, "Updated entry note");

    // 1-click "Edit entry" closes Lightbox, switches to Timeline, and opens inline editor for e-multi
    root.querySelector<HTMLButtonElement>('[data-lightbox-edit-entry="true"]')!.click();
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
    assert.ok(root.querySelector('[data-edit-entry-form="e-multi"]'));
  });

  test("links multiple camera snapshots in the composer via multi-photo picker", async () => {
    const { card, root, serviceCalls } = await mountMultiCameraJournal();

    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-photo-picker="true"]')!.click();
    await settle(card);
    root
      .querySelector<HTMLButtonElement>(
        '[data-pick-snapshot="snapshots/main_tent/run_002/day014_top.jpg"]',
      )!
      .click();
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
  });
});

test("Lit Journal resets on target change, preserves data on transient error, paginates picker, filters lightbox, guards caption save, and retries failed media", async () => {
  stubObjectUrls(() => "blob:journal-media-ok");
  try {
    const manySnaps = Array.from({ length: 30 }, (_, idx) => ({
      entry_id: `snap-e-${idx}`,
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/snap_${idx}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snap_${idx}.jpg`,
      run_day: idx + 1,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: idx + 1,
      slot_key: "noon",
      source: "camera" as const,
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
          snapshot_count: 15,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
        {
          entity_id: "camera.side",
          label: "Side",
          snapshot_count: 15,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
      ],
      snapshots: manySnaps,
      timeline: [
        makeTimelineItem({
          id: "journal-ai-expand",
          entry_id: "ai-expand-1",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_veg",
          phase_label: "Early Veg",
          tags: ["ai_check"],
          tag_labels: ["AI Grow Check"],
          primary_tag: "ai_check",
          primary_icon: "mdi:creation",
          text: "AI check summary",
          body: "### Notes\n- Good VPD",
        }),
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
        if (msg.type === "call_service" && msg.service === "update_journal_entry") {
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

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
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

    // 3) Filtered Photos tab lightbox respects unified Starred toggle (2 starred items), shows retry on 503, and guards caption save on navigation
    root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!.click();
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

    // 4) Expand Markdown body, then change growbox target via setConfig() -> resets expanded body & run state
    root.querySelector<HTMLButtonElement>('[data-toggle-starred="true"]')!.click();
    root.querySelector<HTMLButtonElement>('button[data-filter="all"]')!.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-toggle-body="ai-expand-1"]')!.click();
    await settle(card);
    assert.ok(root.querySelector('[data-body-content="ai-expand-1"]'));
    card.setConfig({ growbox: "Second Tent" });
    await settle(card);
    assert.equal(root.querySelector('[data-body-content="ai-expand-1"]'), null);

    card.remove();
  } finally {
    // URL stubs are auto-restored afterEach
  }
});

test("Lit Journal Lightbox preserves focus on step, surfaces in-modal action errors, manages confirm focus, and guards cross-growbox mutations", async () => {
  let failStar = true;
  let rejectStaleMeta = null as ((err: Error) => void) | null;
  let failMedia = true;

  const basePayload = makeJournalPayload({
    timelapse_enabled: true,
    selected_run: {
      ...makeJournalPayload().selected_run!,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
    },
    runs: [
      {
        ...makeJournalPayload().selected_run!,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
      },
      makeJournalPayload().runs[1],
    ],
    export_zip_all_url: null,
    cameras: [
      {
        entity_id: "camera.top",
        label: "Top View",
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
      },
    ],
    snapshots: [
      {
        entry_id: "s1-e",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/s1.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 6,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
        exclude_from_timelapse: true,
      },
      {
        entry_id: "s2-e",
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snapshots/s2.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/s2.jpg",
        run_day: 15,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 7,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 58,
        leaf_vpd_kpa: 1.1,
      },
    ],
  });

  const hass: HomeAssistant = {
    language: "en",
    states: { "sensor.main_tent_controller_status": { state: "optimal" } },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      if (msg.type === "kraut_control/journal") return basePayload as T;
      return {} as T;
    },
    async callService(_domain: string, service: string): Promise<void> {
      if (service === "update_journal_entry" && failStar) {
        throw new Error("Star write failed");
      }
      if (service === "update_run_metadata") {
        await new Promise<void>((_res, rej) => {
          rejectStaleMeta = rej;
        });
      }
    },
    async fetchWithAuth(): Promise<Response> {
      return new Response(null, { status: failMedia ? 503 : 200 });
    },
  };

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Tent A" },
    hass: hass,
  });
  const root = card.shadowRoot!;

  // 1) Scope-aware ZIP availability hides ZIP button when scope="all" lacks export_zip_all_url
  root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-journal-export="zip"]'));
  // ZIP tooltip truthfully reports no timelapse when timelapse_generate_url === null despite 2 photos
  const zipTip = root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]');
  assert.ok((zipTip?.getAttribute("text") || "").includes("needs ≥ 2 photos"));
  root.querySelector<HTMLButtonElement>('[data-export-scope="all"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-journal-export="zip"]'), null);
  // Closing Export restores focus to export toggle
  root.querySelector<HTMLButtonElement>('[data-export-panel="true"] .jr-panel-close')!.click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-toggle-export="true"]'));

  // 2) Photos tab: activeSnapCount === 2 with excluded photo still shows disabled Timelapse hint
  //    and failed thumbnails render mdi:image-broken-variant
  root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
  await settle(card);
  assert.ok(root.querySelector('[data-timelapse-unavailable="true"]'));
  assert.ok(root.querySelector('.jr-thumb-placeholder ha-icon[icon="mdi:image-broken-variant"]'));

  // 3) Open Lightbox -> stepping Next preserves focus on Next button (does NOT steal to Close)
  failMedia = false;
  root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
  await settle(card);
  const nextBtn = root.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')!;
  nextBtn.focus();
  assert.equal(root.activeElement, nextBtn);
  nextBtn.click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-lightbox-next="true"]'));

  // 4) Failed star inside Lightbox renders in-modal alert (topSlot), NOT hidden behind backdrop
  root.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')!.click();
  await settle(card);
  const modalErr = root.querySelector('[data-lightbox-action-error="true"]');
  assert.ok(modalErr);
  assert.ok((modalErr!.textContent || "").includes("Star write failed"));
  assert.equal(root.querySelector(".jr-feedback"), null);
  root.querySelector<HTMLButtonElement>('[data-dismiss-lightbox-error="true"]')!.click();
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-action-error="true"]'), null);
  assert.equal(root.activeElement, root.querySelector('[data-close-lightbox="true"]'));

  // 5) Lightbox delete confirmation moves focus to Cancel and restores to Delete on Escape
  root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-confirm-lightbox-cancel="true"]'));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
  assert.equal(root.activeElement, root.querySelector('[data-lightbox-delete="true"]'));
  failStar = false;
  root.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')!.click();
  await settle(card);

  // 6) Cross-growbox _actionGen guard discards stale mutation rejection after switching growbox
  root.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
  await settle(card);
  root.querySelector<HTMLFormElement>('[data-edit-run-panel="true"]')!.requestSubmit();
  await settle(card);
  card.setConfig({ growbox: "Tent B" });
  await settle(card);
  rejectStaleMeta?.(new Error("Stale Tent A failure"));
  await settle(card);
  assert.equal(root.querySelector(".jr-feedback"), null);
});

describe("Lit Journal Lightbox photo removal, camera capture, and standalone media reconciliation", () => {
  const mountLightboxRemovalJournal = async () => {
    const serviceCalls: Array<{ service: string; data: Record<string, unknown> }> = [];
    let failDelete = false;
    let pushCb: ((payload: unknown) => void) | undefined;

    const snapMulti1 = {
      entry_id: "e-multi",
      captured_at: "2026-06-14T12:00:00+00:00",
      file_path: "snapshots/m1.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/m1.jpg",
      run_day: 14,
      phase: "early_veg",
      phase_label: "Early Veg",
      phase_day: 8,
      slot_key: "noon",
      source: "camera" as const,
      camera_id: "camera.top",
      camera_label: "Top View",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.05,
    };
    const snapMulti2 = {
      ...snapMulti1,
      file_path: "snapshots/m2.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/m2.jpg",
      camera_id: "camera.side",
      camera_label: "Side View",
    };
    const snapWithText = {
      ...snapMulti1,
      entry_id: "e-with-text",
      file_path: "snapshots/text.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/text.jpg",
    };
    const snapPhotoOnly = {
      ...snapMulti1,
      entry_id: "e-photo-only",
      file_path: "snapshots/only.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/only.jpg",
    };
    const snapOrphan = {
      ...snapMulti1,
      entry_id: "e-missing-from-timeline",
      file_path: "snapshots/orphan.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/orphan.jpg",
    };

    const payload = makeJournalPayload({
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top View",
          snapshot_count: 3,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
        {
          entity_id: "camera.side",
          label: "Side View",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
        },
      ],
      snapshots: [snapMulti1, snapMulti2, snapWithText, snapPhotoOnly, snapOrphan],
      timeline: [
        makeTimelineItem({
          id: "j-multi",
          entry_id: "e-multi",
          text: "Two angles",
          media: [
            makeMediaItem({ file_path: snapMulti1.file_path, image_url: snapMulti1.image_url }),
            makeMediaItem({ file_path: snapMulti2.file_path, image_url: snapMulti2.image_url }),
          ],
        }),
        makeTimelineItem({
          id: "j-with-text",
          entry_id: "e-with-text",
          text: "Keep this note",
          media: [
            makeMediaItem({
              file_path: snapWithText.file_path,
              image_url: snapWithText.image_url,
            }),
          ],
        }),
        makeTimelineItem({
          id: "j-photo-only",
          entry_id: "e-photo-only",
          tags: ["snapshot"],
          tag_labels: ["Snapshot"],
          primary_tag: "snapshot",
          text: "",
          media: [
            makeMediaItem({
              file_path: snapPhotoOnly.file_path,
              image_url: snapPhotoOnly.image_url,
            }),
          ],
        }),
        makeTimelineItem({
          id: "j-upload",
          entry_id: "e-upload",
          tags: ["ai_check"],
          tag_labels: ["AI Grow Check"],
          primary_tag: "ai_check",
          text: "Uploaded leaf check",
          media: [
            makeMediaItem({
              file_path: "uploads/leaf.jpg",
              image_url: "/api/kraut_control/snapshots/entry-1/uploads/leaf.jpg",
              source: "upload",
            }),
          ],
        }),
      ],
    });

    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      connection: {
        async subscribeMessage(cb) {
          pushCb = cb as (payload: unknown) => void;
          return () => {};
        },
      },
      async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") return payload as T;
        if (msg.type === "call_service") {
          if (msg.service === "delete_journal_entry" && failDelete) {
            throw new Error("Delete blocked");
          }
          serviceCalls.push({
            service: String(msg.service),
            data: (msg.service_data || {}) as Record<string, unknown>,
          });
          return {} as T;
        }
        return {} as T;
      },
      async fetchWithAuth(): Promise<Response> {
        return new Response(new Blob(["IMG"], { type: "image/jpeg" }), { status: 200 });
      },
    };

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass: hass,
    });
    pushCb!(payload);
    await settle(card);
    return {
      card,
      root: card.shadowRoot!,
      payload,
      snapMulti2,
      serviceCalls,
      setFailDelete: (v: boolean) => {
        failDelete = v;
      },
      push: (nextPayload: unknown) => pushCb!(nextPayload),
    };
  };

  test("captures snapshot for active camera tab and clears camera filter chip", async () => {
    const { card, root, serviceCalls } = await mountLightboxRemovalJournal();
    try {
      root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-camera-tab="camera.side"]')!.click();
      await settle(card);
      // Capture snapshot while camera.side is active passes camera_entity_id
      root.querySelector<HTMLButtonElement>('[data-capture-snapshot="true"]')!.click();
      await settle(card);
      assert.equal(serviceCalls.at(-1)?.service, "capture_snapshot");
      assert.equal(serviceCalls.at(-1)?.data.camera_entity_id, "camera.side");

      root.querySelector<HTMLButtonElement>('[data-clear-camera-filter="true"]')!.click();
      await settle(card);
      assert.equal(root.querySelectorAll(".jr-photo-card").length, 5);
    } finally {
      dismissFallbackToast();
    }
  });

  test("removes single photo via update_journal_entry and deletes photo-only/orphan entries with in-modal error recovery", async () => {
    const { card, root, snapMulti2, serviceCalls, setFailDelete } =
      await mountLightboxRemovalJournal();
    try {
      root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await settle(card);

      // Delete 1 photo from multi-photo entry -> calls update_journal_entry with remaining snapshot_paths
      root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
      await settle(card);
      // Toggle confirm delete ON then OFF via trash button
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
      // Now confirm delete
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.equal(serviceCalls.at(-1)?.service, "update_journal_entry");
      assert.equal(serviceCalls.at(-1)?.data.entry_id, "e-multi");
      assert.deepEqual(serviceCalls.at(-1)?.data.snapshot_paths, [snapMulti2.file_path]);
      assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

      // Delete single photo from entry with text -> calls update_journal_entry(snapshot_paths=[])
      root.querySelector<HTMLButtonElement>('[data-snap-idx="2"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.equal(serviceCalls.at(-1)?.service, "update_journal_entry");
      assert.equal(serviceCalls.at(-1)?.data.entry_id, "e-with-text");
      assert.deepEqual(serviceCalls.at(-1)?.data.snapshot_paths, []);

      // Delete photo-only entry -> error surfaces in-modal first, then succeeds via delete_journal_entry
      setFailDelete(true);
      root.querySelector<HTMLButtonElement>('[data-snap-idx="3"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.ok(
        (root.querySelector('[data-lightbox-action-error="true"]')?.textContent || "").includes(
          "Delete blocked",
        ),
      );
      setFailDelete(false);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.equal(serviceCalls.at(-1)?.service, "delete_journal_entry");
      assert.equal(serviceCalls.at(-1)?.data.entry_id, "e-photo-only");

      // Delete orphan snapshot not present in timeline -> falls back to delete_journal_entry
      root.querySelector<HTMLButtonElement>('[data-snap-idx="4"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.equal(serviceCalls.at(-1)?.service, "delete_journal_entry");
      assert.equal(serviceCalls.at(-1)?.data.entry_id, "e-missing-from-timeline");
    } finally {
      dismissFallbackToast();
    }
  });

  test("opens standalone uploaded photo without timelapse toggle and reconciles live updates and removal", async () => {
    const { card, root, payload, push } = await mountLightboxRemovalJournal();
    try {
      root.querySelector<HTMLButtonElement>('[data-entry-id="e-upload"] .jr-inline-photo')!.click();
      await settle(card);
      assert.ok(root.querySelector(".jr-lightbox-dialog"));
      assert.equal(root.querySelector('[data-lightbox-exclude="true"]'), null);
      push({
        ...payload,
        timeline: payload.timeline.map((item) =>
          item.entry_id === "e-upload"
            ? { ...item, run_day: 16, text: "Updated leaf check" }
            : item,
        ),
      });
      await settle(card);
      assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Day 16"));
      assert.equal(
        root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')?.value,
        "Updated leaf check",
      );
      push({
        ...payload,
        timeline: payload.timeline.filter((item) => item.entry_id !== "e-upload"),
      });
      await settle(card);
      assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
    } finally {
      dismissFallbackToast();
    }
  });
});

describe("Lit Journal shared-photo UX, lightbox edit pagination, and export reset guards", () => {
  const mountSharedPhotoJournal = async () => {
    const pendingExports: Array<() => void> = [];
    const toasts: string[] = [];
    let pushCb: ((payload: unknown) => void) | undefined;
    stubObjectUrls(() => "blob:lightbox-test");
    const onToast = (ev: Event): void => {
      toasts.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onToast);

    // 18 entries: newest is e-18 (index 0 in newest-first, index 17 in oldest-first -> past page size 15!)
    const longTimeline = Array.from({ length: 18 }, (_, i) => {
      const num = 18 - i;
      return makeTimelineItem({
        id: `j-${num}`,
        entry_id: `e-${num}`,
        timestamp_utc: `2026-06-${String(num).padStart(2, "0")}T12:00:00+00:00`,
        run_day: num,
        phase: num >= 15 ? "early_flower" : "early_veg",
        phase_label: num >= 15 ? "Early Flower" : "Early Veg",
        tags: num === 18 ? ["training"] : ["note"],
        tag_labels: num === 18 ? ["Training"] : ["Note"],
        text: num === 18 ? "Newest canopy entry" : `Day ${num} note`,
        media:
          num === 18 || num === 17
            ? [
                makeMediaItem({
                  file_path: "snapshots/shared.jpg",
                  image_url: "/api/kraut_control/snapshots/entry-1/shared.jpg",
                  camera_id: "camera.top",
                  camera_label: "Top View",
                }),
              ]
            : [],
      });
    });

    const sharedSnap = {
      entry_id: "e-18",
      captured_at: "2026-06-18T12:00:00+00:00",
      file_path: "snapshots/shared.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/shared.jpg",
      run_day: 18,
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 4,
      slot_key: "special_slot_only_on_snap",
      source: "camera" as const,
      camera_id: "camera.top",
      camera_label: "Top View",
      note: "Newest canopy entry",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 58,
      leaf_vpd_kpa: 1.15,
    };

    const basePayload = makeJournalPayload({
      snapshots: [sharedSnap],
      timeline: longTimeline,
    });
    const archivedPayload = makeJournalPayload({
      selected_run: basePayload.runs[1],
      snapshots: [],
      timeline: [],
    });

    const hass: HomeAssistant = {
      language: "en",
      states: { "sensor.main_tent_controller_status": { state: "optimal" } },
      connection: {
        async subscribeMessage(cb) {
          pushCb = cb as (payload: unknown) => void;
          return () => {};
        },
      },
      callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
        if (msg.type === "kraut_control/journal") {
          return Promise.resolve((msg.run_id === "run-001" ? archivedPayload : basePayload) as T);
        }
        if (msg.type === "call_service" && msg.service === "export_run_data") {
          return new Promise<T>((resolve) => {
            pendingExports.push(() =>
              resolve({ response: { content: "# Report", run_id: "run-002" } } as T),
            );
          });
        }
        return Promise.resolve({} as T);
      },
      async fetchWithAuth(): Promise<Response> {
        return new Response(new Blob(["IMG"], { type: "image/jpeg" }), { status: 200 });
      },
    };

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass: hass,
    });
    pushCb!(basePayload);
    await settle(card);

    return {
      card,
      root: card.shadowRoot!,
      longTimeline,
      sharedSnap,
      basePayload,
      archivedPayload,
      pendingExports,
      toasts,
      push: (payload: unknown) => pushCb!(payload),
      cleanup: () => {
        while (pendingExports.length) pendingExports.shift()!();
        window.removeEventListener("hass-notification", onToast);
        dismissFallbackToast();
      },
    };
  };

  test("distinguishes shared-photo unlink from single-owner delete, toasts unlink, and reconciles metadata on push", async () => {
    const { card, root, longTimeline, sharedSnap, basePayload, toasts, push, cleanup } =
      await mountSharedPhotoJournal();
    try {
      // Shared photo in Lightbox shows non-destructive unlink UX ("Remove from entry", is-warn)
      root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
      await settle(card);
      const unlinkBtn = root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!;
      assert.equal(unlinkBtn.getAttribute("data-removal-mode"), "unlink_shared");
      assert.equal(unlinkBtn.getAttribute("aria-label"), "Remove from entry");
      unlinkBtn.click();
      await settle(card);
      const confirmBar = root.querySelector<HTMLElement>('[data-confirm-lightbox-delete="true"]')!;
      assert.ok(confirmBar.classList.contains("is-warn"));
      assert.ok((confirmBar.textContent || "").includes("remains linked in other entries"));
      assert.equal(
        root.querySelector('[data-confirm-lightbox-yes="true"]')?.textContent?.trim(),
        "Remove",
      );
      // Cancel confirm bar so we can test reconcile()
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-cancel="true"]')!.click();
      await settle(card);

      // Lightbox reconcile() syncs entryId, title, cameraLabel, and noteDraft when e-18 is deleted
      // while e-17 still references snapshots/shared.jpg
      push({
        ...basePayload,
        snapshots: [
          {
            ...sharedSnap,
            entry_id: "e-17",
            run_day: 17,
            phase: "early_flower",
            phase_label: "Early Flower",
            camera_label: "Updated Cam",
            note: "Day 17 note",
          },
        ],
        timeline: longTimeline
          .filter((item) => item.entry_id !== "e-18")
          .map((item) =>
            item.entry_id === "e-17"
              ? {
                  ...item,
                  media: item.media.map((m) => ({ ...m, camera_label: "Updated Cam" })),
                }
              : item,
          ),
      });
      await settle(card);
      assert.ok(root.querySelector(".jr-lightbox-dialog"));
      assert.ok((root.querySelector("#jr-lb-title")?.textContent || "").includes("Day 17"));
      assert.equal(
        root.querySelector('[data-lightbox-camera="true"]')?.textContent?.trim(),
        "Updated Cam",
      );
      assert.equal(
        root.querySelector<HTMLInputElement>('[data-lightbox-note-input="true"]')?.value,
        "Day 17 note",
      );
      // Now that only e-17 references shared.jpg (and e-17 has text), mode switches to delete_keep_entry
      const delBtnAfter = root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!;
      assert.equal(delBtnAfter.getAttribute("data-removal-mode"), "delete_keep_entry");
      delBtnAfter.click();
      await settle(card);
      assert.ok(
        (root.querySelector('[data-confirm-lightbox-delete="true"]')?.textContent || "").includes(
          "journal entry itself will be kept",
        ),
      );
      root.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')!.click();
      await settle(card);

      // Restore full 18-entry payload and verify unlink shared photo toast
      push(basePayload);
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-delete="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-lightbox-yes="true"]')!.click();
      await settle(card);
      assert.ok(toasts.includes("Photo removed from entry."));
    } finally {
      cleanup();
    }
  });

  test("clears blocking search filters and expands Oldest-first pagination on lightbox edit-entry jump", async () => {
    const { card, root, cleanup } = await mountSharedPhotoJournal();
    try {
      // Switch to Photos tab, sort Oldest-first (e-18 is at index 17 > 15!) AND set a blocking search query
      // ("special_slot_only_on_snap" matches Photos tab slot_key, NOT Timeline!)
      root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-toggle-sort="true"]')!.click();
      root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
      await settle(card);
      const searchIn = root.querySelector<HTMLInputElement>('[data-journal-search="true"]')!;
      searchIn.value = "special_slot_only_on_snap";
      searchIn.dispatchEvent(new Event("input"));
      await settle(card);

      // Open Lightbox on Photos tab and click "Edit entry"
      root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-lightbox-edit-entry="true"]')!.click();
      await settle(card);

      // Blocking filter cleared, pagination expanded past index 17, editor mounted & focused!
      assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
      assert.ok(root.querySelector('[data-edit-entry-form="e-18"]'));
      assert.equal(root.activeElement, root.querySelector('[data-edit-text="e-18"]'));
    } finally {
      cleanup();
    }
  });

  test("resets in-flight export downloading state on run switch and ignores stale download completion", async () => {
    const { card, root, archivedPayload, pendingExports, push, cleanup } =
      await mountSharedPhotoJournal();
    try {
      // ExportController.reset() clears in-flight downloading on run switch and stale finally
      // does NOT clear a newly started download on the new run
      root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')!.click();
      await settle(card);
      assert.equal(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
        true,
      );

      const runSelect = root.querySelector<HTMLSelectElement>("#jr-run-select")!;
      runSelect.value = "run-001";
      runSelect.dispatchEvent(new Event("change"));
      await settle(card);
      push(archivedPayload);
      await settle(card);

      // Open export drawer on archived run -> NOT stuck downloading
      root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
      await settle(card);
      const mdBtn2 = root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')!;
      assert.equal(mdBtn2.disabled, false);
      mdBtn2.click();
      await settle(card);
      assert.equal(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
        true,
      );

      // Settling stale export #1 must NOT clear export #2's downloading state
      pendingExports.shift()!();
      await settle(card);
      assert.equal(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
        true,
      );
      // Settling export #2 unlocks the buttons cleanly
      pendingExports.shift()!();
      await settle(card);
      assert.equal(
        root.querySelector<HTMLButtonElement>('[data-journal-export="markdown"]')?.disabled,
        false,
      );
    } finally {
      cleanup();
    }
  });
});
