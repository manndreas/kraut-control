/**
 * KrautControl Journal card media loader, LRU caching, lightbox, multi-camera, and export tests.
 */

import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import type { JournalPayload, JournalSnapshotItem } from "../src/types.ts";
import {
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  makeJournalPayload,
  makeMediaItem,
  makeTimelineItem,
} from "./_journal_test_helpers.ts";
import { createMockHass, mountCard, settle, stubObjectUrls } from "./dom_helper.ts";
import { makeJournalRunSummary, makeJournalSnapshotItem } from "./fixtures/payloads.ts";

const DEFAULT_STATES = {
  "sensor.main_tent_controller_status": { state: "optimal" },
};

function getRoot(card: KrautControlJournalCard): ShadowRoot {
  assert.ok(card.shadowRoot, "Expected mounted journal card shadowRoot");
  return card.shadowRoot;
}

function queryEl<T extends Element>(
  root: ParentNode,
  selector: string,
  ctor: abstract new (...args: never[]) => T,
): T {
  const el = root.querySelector(selector);
  assert.ok(el instanceof ctor, `Expected element matching "${selector}" to be ${ctor.name}`);
  return el;
}

function clickEl(root: ParentNode, selector: string): HTMLElement {
  const el = queryEl(root, selector, HTMLElement);
  el.click();
  return el;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getWsServiceData(msg: Record<string, unknown> | undefined): Record<string, unknown> {
  assert.ok(msg, "Expected recorded WebSocket message");
  assert.ok(isRecord(msg.service_data), "Expected service_data object in WebSocket message");
  return msg.service_data;
}

function makeJpegResponse(): Response {
  return new Response("IMG", {
    status: 200,
    headers: { "content-type": "image/jpeg" },
  });
}

const pendingCleanups: Array<() => void> = [];

afterEach(() => {
  while (pendingCleanups.length > 0) {
    pendingCleanups.pop()?.();
  }
});

function extractToastMessage(ev: Event): string | null {
  if (!(ev instanceof CustomEvent)) return null;
  const detail: unknown = ev.detail;
  if (!isRecord(detail)) return null;
  return typeof detail.message === "string" ? detail.message : null;
}

function collectToasts(): string[] {
  const toasts: string[] = [];
  const controller = new AbortController();
  window.addEventListener(
    "hass-notification",
    (ev) => {
      const msg = extractToastMessage(ev);
      if (msg) toasts.push(msg);
    },
    { signal: controller.signal },
  );
  pendingCleanups.push(() => controller.abort());
  return toasts;
}

interface MockIntersectionObserverHarness {
  observed: Set<Element>;
  emit: (targets: Iterable<Element>, isIntersecting: boolean, time?: number) => void;
}

function installMockIntersectionObserver(): MockIntersectionObserverHarness {
  const observed = new Set<Element>();
  let callback: IntersectionObserverCallback | null = null;
  let observerInstance: IntersectionObserver | null = null;

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "200px 0px";
    readonly scrollMargin = "0px";
    readonly thresholds = [0];

    constructor(cb: IntersectionObserverCallback, _options?: IntersectionObserverInit) {
      callback = cb;
      observerInstance = this;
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

  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);

  return {
    observed,
    emit(targets: Iterable<Element>, isIntersecting: boolean, time = 0): void {
      assert.ok(callback, "Expected IntersectionObserver callback to be registered");
      assert.ok(observerInstance, "Expected IntersectionObserver instance to be constructed");
      const entries: IntersectionObserverEntry[] = Array.from(targets, (target, idx) => ({
        target,
        isIntersecting,
        intersectionRatio: isIntersecting ? 1 : 0,
        boundingClientRect: target.getBoundingClientRect(),
        intersectionRect: target.getBoundingClientRect(),
        rootBounds: null,
        time: time + idx,
      }));
      callback(entries, observerInstance);
    },
  };
}

function makeBatchSnapshots(count: number): JournalSnapshotItem[] {
  return Array.from({ length: count }, (_, idx) =>
    makeJournalSnapshotItem({
      entry_id: `snap-${idx + 1}`,
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day${String(idx + 1).padStart(3, "0")}.jpg`,
      run_day: idx + 1,
      phase_day: idx + 1,
      slot_key: null,
      canopy_temp_c: 24.5,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.05,
    }),
  );
}

test("Lit Journal card handles fetchWithAuth disconnect/reconnect, config.language, and Escape lightbox", async () => {
  const { created, revoked } = stubObjectUrls("blob:journal-");
  const payload = makeJournalPayload();
  const { hass, wsCalls } = createMockHass({
    locale: { language: "de" },
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") return payload;
      if (msg.type === "auth/sign_path") {
        throw new Error("sign_path unavailable");
      }
      return {};
    },
    fetchWithAuth: async () => makeJpegResponse(),
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent", language: "en" },
    hass,
  });
  const root = getRoot(card);

  // Explicit config.language wins over hass.locale.language
  const journalCalls = () => wsCalls.filter((msg) => msg.type === "kraut_control/journal");
  assert.equal(journalCalls().length, 1);
  assert.equal(journalCalls()[0].language, "en");

  // Unrelated hass update does NOT trigger a redundant second journal WS call
  card.hass = { ...hass, states: { ...hass.states, "sensor.other": { state: "1" } } };
  await settle(card);
  assert.equal(journalCalls().length, 1);

  // Blob URLs created via fetchWithAuth are revoked on disconnect AND re-hydrated on reconnect
  const initialImg = queryEl(root, 'img[src^="blob:journal-"]', HTMLImageElement);
  const initialSrc = initialImg.getAttribute("src") ?? "";
  assert.ok(initialSrc.startsWith("blob:journal-"));
  const createdBeforeDisconnect = created.length;

  card.remove();
  assert.ok(revoked.includes(initialSrc));
  assert.equal(revoked.length, createdBeforeDisconnect);

  document.body.appendChild(card);
  await settle(card);
  const rehydratedImg = queryEl(root, 'img[src^="blob:journal-"]', HTMLImageElement);
  const rehydratedSrc = rehydratedImg.getAttribute("src") ?? "";
  assert.notEqual(rehydratedSrc, initialSrc);
  assert.ok(!revoked.includes(rehydratedSrc));

  // Escape closes lightbox, calls preventDefault, and restores focus to trigger
  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  const thumbBtn = queryEl(root, '[data-snap-idx="0"]', HTMLButtonElement);
  thumbBtn.focus();
  thumbBtn.click();
  await settle(card);
  const dialog = queryEl(root, '[role="dialog"]', HTMLElement);
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(dialog.getAttribute("aria-labelledby"), "jr-lb-title");

  const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
  window.dispatchEvent(escEv);
  await settle(card);
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(root.querySelector('[role="dialog"]'), null);
  assert.equal(root.activeElement, thumbBtn);
});

test("Lit Journal card prefers fetchWithAuth over auth/sign_path, uses IntersectionObserver, caps concurrency & LRU blobs", async () => {
  const { created, revoked } = stubObjectUrls("blob:lru-");
  const io = installMockIntersectionObserver();

  let signPathCalls = 0;
  let activeFetches = 0;
  let completedFetches = 0;
  let peakConcurrentFetches = 0;
  const fetchedPaths: string[] = [];
  const pendingFetches: Array<{ path: string; resolve: (resp: Response) => void }> = [];

  // Build a 70-snapshot run (> MAX_CACHED_OBJECT_URLS = 64)
  const manySnapshots = makeBatchSnapshots(70);
  const payload = makeJournalPayload({
    snapshots: manySnapshots,
    timeline: [],
  });

  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") return payload;
      if (msg.type === "auth/sign_path") {
        signPathCalls += 1;
        return { path: `${String(msg.path)}?authSig=should-not-be-used` };
      }
      if (msg.type === "call_service" && msg.service === "add_journal_entry") {
        throw { code: "home_assistant_error", message: "Journal write rejected" };
      }
      return {};
    },
    fetchWithAuth: (path: string) => {
      activeFetches += 1;
      peakConcurrentFetches = Math.max(peakConcurrentFetches, activeFetches);
      fetchedPaths.push(path);
      return new Promise<Response>((resolve) => {
        pendingFetches.push({
          path,
          resolve: (resp) => {
            activeFetches -= 1;
            completedFetches += 1;
            resolve(resp);
          },
        });
      });
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  // Switch to Photos tab: progressive pagination renders first 16, Load more expands to 32, Show all mounts all 70 lazily
  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  assert.equal(io.observed.size, 16);
  assert.ok(
    (root.querySelector('[data-journal-pagination="true"]')?.textContent ?? "").includes(
      "Showing 16 of 70",
    ),
  );
  clickEl(root, '[data-load-more="true"]');
  await settle(card);
  assert.equal(io.observed.size, 32);
  clickEl(root, '[data-show-all="true"]');
  await settle(card);

  // 1) Before intersection, no images are fetched and auth/sign_path is never called
  assert.equal(io.observed.size, 70);
  assert.equal(fetchedPaths.length, 0);
  assert.equal(signPathCalls, 0);

  // 2) Intersect all 70 thumbnails, then mark the first 10 as scrolled out of view before fetches settle
  const observedTargets = Array.from(io.observed);
  io.emit(observedTargets, true, 0);
  assert.equal(activeFetches, MAX_CONCURRENT_MEDIA_FETCHES);
  assert.equal(pendingFetches.length, MAX_CONCURRENT_MEDIA_FETCHES);

  io.emit(observedTargets.slice(0, 10), false, 100);

  // Drain bounded concurrency queue deterministically wave by wave (no real timers)
  let waves = 0;
  while (pendingFetches.length > 0) {
    assert.ok(
      waves < 30,
      `Exceeded wave budget: waves=${waves}, completed=${completedFetches}, pending=${pendingFetches.length}`,
    );
    assert.ok(
      pendingFetches.length <= MAX_CONCURRENT_MEDIA_FETCHES,
      `Expected at most ${MAX_CONCURRENT_MEDIA_FETCHES} concurrent fetches, got ${pendingFetches.length}`,
    );
    const wave = pendingFetches.splice(0);
    for (const pending of wave) {
      pending.resolve(makeJpegResponse());
    }
    waves += 1;
    await settle(card);
  }

  // 3) auth/sign_path unused, exact concurrency cap honored, and LRU evicted off-screen blobs first
  assert.equal(signPathCalls, 0);
  assert.equal(activeFetches, 0);
  assert.equal(completedFetches, 70);
  assert.equal(fetchedPaths.length, 70);
  assert.equal(created.length, 70);
  assert.equal(peakConcurrentFetches, MAX_CONCURRENT_MEDIA_FETCHES);
  assert.equal(waves, Math.ceil(70 / MAX_CONCURRENT_MEDIA_FETCHES));
  assert.deepEqual(revoked, [
    "blob:lru-1",
    "blob:lru-2",
    "blob:lru-3",
    "blob:lru-4",
    "blob:lru-5",
    "blob:lru-6",
  ]);
  assert.equal(root.querySelectorAll('img[src^="blob:lru-"]').length, MAX_CACHED_OBJECT_URLS);
  // First 6 off-screen items (fetchedPaths[0..5]) were evicted while visible item #11 (fetchedPaths[10]) remains hydrated
  const mediaCards = Array.from(root.querySelectorAll<HTMLElement>("[data-media-path]"));
  const findMediaCard = (path: string): HTMLElement => {
    const match = mediaCards.find((el) => el.getAttribute("data-media-path") === path);
    assert.ok(match, `Expected media card for ${path}`);
    return match;
  };
  assert.equal(
    findMediaCard(fetchedPaths[0]).querySelector("img")?.getAttribute("src") ?? null,
    null,
  );
  assert.equal(
    findMediaCard(fetchedPaths[5]).querySelector("img")?.getAttribute("src") ?? null,
    null,
  );
  assert.ok(
    findMediaCard(fetchedPaths[10])
      .querySelector("img")
      ?.getAttribute("src")
      ?.startsWith("blob:lru-"),
  );

  // 4) Plain HA WS error object on note submit renders readable error (never "[object Object]")
  clickEl(root, 'button[data-toggle-composer="true"]');
  await settle(card);
  const textarea = queryEl(root, "#jr-content-input", HTMLTextAreaElement);
  textarea.value = "Test error formatting";
  textarea.dispatchEvent(new Event("input"));
  await settle(card);
  const form = queryEl(root, "form.jr-composer", HTMLFormElement);
  form.dispatchEvent(new Event("submit", { cancelable: true }));
  await settle(card);
  const fb = queryEl(root, ".jr-feedback.is-error", HTMLElement).textContent ?? "";
  assert.ok(fb.includes("Journal write rejected"));
  assert.ok(!fb.includes("[object Object]"));
});

test("Lit Journal LRU eviction pins the currently open Lightbox photo even when scrolled off-screen", async () => {
  const { revoked } = stubObjectUrls("blob:pin-");
  const io = installMockIntersectionObserver();
  const pendingFetches: Array<() => void> = [];
  const manySnapshots = makeBatchSnapshots(70);
  const payload = makeJournalPayload({
    snapshots: manySnapshots,
    timeline: [],
  });

  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    payload,
    fetchWithAuth: () =>
      new Promise<Response>((resolve) => {
        pendingFetches.push(() => resolve(makeJpegResponse()));
      }),
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  clickEl(root, '[data-show-all="true"]');
  await settle(card);

  // Open the first rendered photo card in Lightbox, then hydrate all 70 and scroll the first 10
  // (including the open Lightbox card) out of view so only getProtectedPath() keeps it pinned
  const firstCard = queryEl(root, ".jr-photo-card", HTMLButtonElement);
  firstCard.click();
  await settle(card);
  const observedTargets = Array.from(io.observed);
  const offscreenTargets = observedTargets.slice(0, 10);
  assert.ok(offscreenTargets.includes(firstCard));
  io.emit(observedTargets, true, 0);
  io.emit(offscreenTargets, false, 50);

  while (pendingFetches.length > 0) {
    const wave = pendingFetches.splice(0);
    for (const finish of wave) finish();
    await settle(card);
  }

  // The open Lightbox photo (blob:pin-1) is off-screen yet pinned; eviction skips it and evicts #2..#7
  assert.equal(revoked.length, 70 - MAX_CACHED_OBJECT_URLS);
  assert.ok(!revoked.includes("blob:pin-1"));
  assert.deepEqual(revoked, [
    "blob:pin-2",
    "blob:pin-3",
    "blob:pin-4",
    "blob:pin-5",
    "blob:pin-6",
    "blob:pin-7",
  ]);
  const lbImg = queryEl(root, ".jr-lightbox-stage img", HTMLImageElement);
  assert.equal(lbImg.getAttribute("src"), "blob:pin-1");
});

test("Lit Journal lightbox supports Prev/Next buttons, ArrowLeft/ArrowRight, backdrop click, inline photos, and capped image retries", async () => {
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
        content: "Matched snapshot entry",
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
        content: "Standalone photo entry",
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

  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") return payload;
      if (msg.type === "auth/sign_path") {
        signCalls.push(String(msg.path));
        return { path: `${String(msg.path)}?authSig=tok-${signCalls.length}` };
      }
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  // Trigger image errors on inline photos and gallery grid: each path auto-retries at most once
  const day10Path = "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg";
  const day14Path = "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg";
  const countSigns = (path: string) => signCalls.filter((p) => p === path).length;
  const initialDay10Signs = countSigns(day10Path);
  const initialDay14Signs = countSigns(day14Path);

  const snapInlineImg = queryEl(
    root,
    '[data-entry-id="snap-0"] .jr-inline-photo img',
    HTMLImageElement,
  );
  snapInlineImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.equal(countSigns(day10Path), initialDay10Signs + 1);
  // Second error on the same signed path must not trigger an infinite re-sign loop
  snapInlineImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.equal(countSigns(day10Path), initialDay10Signs + 1);

  const journalInlineImg = queryEl(
    root,
    '[data-entry-id="e1"] .jr-inline-photo img',
    HTMLImageElement,
  );
  journalInlineImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.equal(countSigns(day14Path), initialDay14Signs + 1);

  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  const galleryImg = queryEl(root, ".jr-gallery-wrap .jr-photo-img", HTMLImageElement);
  galleryImg.dispatchEvent(new Event("error"));
  await settle(card);
  assert.equal(countSigns(day10Path), initialDay10Signs + 1);

  clickEl(root, 'button[data-filter="all"]');
  await settle(card);

  // Open lightbox via matched journal inline photo -> finds snapshot index 1 (2 / 2)
  const e1Photo = queryEl(root, '[data-entry-id="e1"] .jr-inline-photo', HTMLButtonElement);
  const e2Photo = queryEl(root, '[data-entry-id="e2"] .jr-inline-photo', HTMLButtonElement);
  e1Photo.click();
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("2 / 2"));
  assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Day 14"));

  clickEl(root, '[data-lightbox-prev="true"]');
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));
  assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Day 10"));

  clickEl(root, '[data-lightbox-next="true"]');
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("2 / 2"));
  assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Day 14"));

  const leftEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
  window.dispatchEvent(leftEv);
  await settle(card);
  assert.equal(leftEv.defaultPrevented, true);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));

  const rightEv = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  window.dispatchEvent(rightEv);
  await settle(card);
  assert.equal(rightEv.defaultPrevented, true);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("2 / 2"));

  clickEl(root, '[data-lightbox-delete="true"]');
  await settle(card);
  assert.ok(root.querySelector('[data-confirm-lightbox-delete="true"]'));
  clickEl(root, '[data-confirm-lightbox-delete="true"] .jr-confirm-actions button');
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);

  const lbImg = queryEl(root, ".jr-lightbox-stage img", HTMLImageElement);
  lbImg.dispatchEvent(new Event("error"));
  await settle(card);
  // Already retried once on e1 -> still capped at 1 refresh
  assert.equal(countSigns(day14Path), initialDay14Signs + 1);

  // Clicking inside dialog content does NOT close lightbox; clicking backdrop DOES
  clickEl(root, ".jr-lightbox-stage");
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));

  clickEl(root, ".jr-lightbox-backdrop");
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  // Open standalone (unmatched) journal inline photo -> no nav bar, ArrowRight/ArrowLeft ignored
  e2Photo.click();
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  assert.equal(root.querySelector(".jr-lightbox-nav"), null);
  const ignoredArrow = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
  window.dispatchEvent(ignoredArrow);
  assert.equal(ignoredArrow.defaultPrevented, false);
  clickEl(root, '[data-close-lightbox="true"]');
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  clickEl(root, '[data-entry-id="snap-0"] .jr-inline-photo');
  await settle(card);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));
});

test("Lit Journal lightbox traps Tab focus inside dialog and ignores modifier-key shortcuts", async () => {
  stubObjectUrls("blob:kb-");
  const payload = makeJournalPayload();
  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    payload,
    fetchWithAuth: async () => makeJpegResponse(),
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  clickEl(root, '[data-snap-idx="0"]');
  await settle(card);

  // Modifier-key shortcuts must not step or close the lightbox
  const altEsc = new KeyboardEvent("keydown", { key: "Escape", altKey: true, cancelable: true });
  window.dispatchEvent(altEsc);
  await settle(card);
  assert.equal(altEsc.defaultPrevented, false);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));

  const ctrlRight = new KeyboardEvent("keydown", {
    key: "ArrowRight",
    ctrlKey: true,
    cancelable: true,
  });
  window.dispatchEvent(ctrlRight);
  await settle(card);
  assert.equal(ctrlRight.defaultPrevented, false);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));

  const shiftRight = new KeyboardEvent("keydown", {
    key: "ArrowRight",
    shiftKey: true,
    cancelable: true,
  });
  window.dispatchEvent(shiftRight);
  await settle(card);
  assert.equal(shiftRight.defaultPrevented, false);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));

  // Tab wraps from the last focusable button to the first; Shift+Tab wraps backward
  const focusables = Array.from(
    root.querySelectorAll<HTMLElement>(
      ".jr-lightbox-dialog button:not(:disabled), .jr-lightbox-dialog input:not(:disabled)",
    ),
  );
  assert.ok(focusables.length >= 2);
  const firstEl = focusables[0];
  const lastEl = focusables[focusables.length - 1];

  lastEl.focus();
  assert.equal(root.activeElement, lastEl);
  const tabForward = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
  window.dispatchEvent(tabForward);
  assert.equal(tabForward.defaultPrevented, true);
  assert.equal(root.activeElement, firstEl);

  const tabBackward = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    cancelable: true,
  });
  window.dispatchEvent(tabBackward);
  assert.equal(tabBackward.defaultPrevented, true);
  assert.equal(root.activeElement, lastEl);
});

test("Lit Journal exports Markdown, JSON, ZIP URLs (hourly & daily), scope toggling, and handles report/ZIP errors", async () => {
  const { created } = stubObjectUrls("blob:export-test-");
  const fetchedUrls: string[] = [];
  const toasts = collectToasts();

  let failExport = false;
  const basePayload = makeJournalPayload();

  const { hass, wsCalls } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") {
        if (msg.run_id === "run-001") {
          return makeJournalPayload({ selected_run: basePayload.runs[1] });
        }
        return basePayload;
      }
      if (msg.type === "call_service" && msg.service === "export_run_data") {
        if (failExport) {
          throw new Error("Export quota exceeded");
        }
        return { response: { content: "# Grow Report", run_id: "run-002" } };
      }
      return {};
    },
    fetchWithAuth: async (path: string) => {
      fetchedUrls.push(path);
      if (failExport) {
        return new Response("ZIP build failed", {
          status: 500,
          headers: { "content-type": "text/plain" },
        });
      }
      return new Response(new Blob([new Uint8Array([0x50, 0x4b])]), {
        status: 200,
        headers: {
          "content-type": "application/zip",
          "content-disposition": 'attachment; filename="custom-grow-archive.zip"',
        },
      });
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  // Open dedicated Export drawer
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);

  clickEl(root, '[data-journal-export="markdown"]');
  await settle(card);
  clickEl(root, '[data-journal-export="json"]');
  await settle(card);
  const exportCalls = wsCalls.filter((c) => c.service === "export_run_data");
  assert.equal(exportCalls.length, 2);
  assert.equal(getWsServiceData(exportCalls[0]).format, "markdown");
  assert.equal(getWsServiceData(exportCalls[0]).statistics_resolution, "hour");
  assert.equal(getWsServiceData(exportCalls[1]).format, "json");
  assert.equal(getWsServiceData(exportCalls[1]).statistics_resolution, "hour");

  // Unchecking hourly toggle sends statistics_resolution: "day" on JSON and ?resolution=day on ZIP
  const hourlyToggle = queryEl(root, '[data-export-hourly="true"]', HTMLInputElement);
  hourlyToggle.checked = false;
  hourlyToggle.dispatchEvent(new Event("change"));
  await settle(card);
  clickEl(root, '[data-journal-export="json"]');
  await settle(card);
  const dayCall = wsCalls.filter((c) => c.service === "export_run_data").at(-1);
  assert.equal(getWsServiceData(dayCall).statistics_resolution, "day");

  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002?resolution=day"));
  assert.ok(toasts.some((msg) => msg.includes("custom-grow-archive.zip")));

  hourlyToggle.checked = true;
  hourlyToggle.dispatchEvent(new Event("change"));
  await settle(card);

  // Canonical backend ZIP URLs for single-run (hourly default) and all-runs scope
  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/run-002"));

  const scopeAllBtn = queryEl(root, '[data-export-scope="all"]', HTMLButtonElement);
  const scopeRunBtn = queryEl(root, '[data-export-scope="run"]', HTMLButtonElement);
  scopeAllBtn.click();
  await settle(card);
  assert.equal(scopeAllBtn.getAttribute("aria-pressed"), "true");
  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/all"));

  scopeRunBtn.click();
  await settle(card);
  assert.equal(scopeRunBtn.getAttribute("aria-pressed"), "true");
  assert.equal(scopeAllBtn.getAttribute("aria-pressed"), "false");

  // Close export drawer via panel close button
  clickEl(root, '[data-export-panel="true"] .jr-panel-close');
  await settle(card);
  assert.equal(root.querySelector('[data-export-panel="true"]'), null);

  // Switch to archived run -> re-open export drawer -> export passes run_id as run_selection
  const runSel = queryEl(root, "#jr-run-select", HTMLSelectElement);
  runSel.value = "run-001";
  runSel.dispatchEvent(new Event("change"));
  await settle(card);
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);
  clickEl(root, '[data-journal-export="markdown"]');
  await settle(card);
  const archExport = wsCalls.filter((c) => c.service === "export_run_data").at(-1);
  assert.equal(getWsServiceData(archExport).run_selection, "run-001");
  assert.ok(created.length >= 7);

  // Report WS error and ZIP HTTP 500 error both surface in .jr-feedback.is-error
  failExport = true;
  clickEl(root, '[data-journal-export="json"]');
  await settle(card);
  assert.ok(
    (queryEl(root, ".jr-feedback.is-error", HTMLElement).textContent ?? "").includes(
      "Export quota exceeded",
    ),
  );

  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(
    (queryEl(root, ".jr-feedback.is-error", HTMLElement).textContent ?? "").includes(
      "ZIP build failed",
    ),
  );
});

test("Lit Journal rejects unsafe ZIP URLs and handles signed-URL ZIP fallback, JSON error details, and empty blobs", async () => {
  const { created } = stubObjectUrls("blob:zip-fallback-");
  const basePayload = makeJournalPayload({
    selected_run: makeJournalRunSummary({
      export_zip_url: "https://evil.example/api/kraut_control/export_zip/entry-1/run-002",
    }),
    export_zip_all_url: "/api/kraut_control/export_zip/entry-1/all",
  });

  let zipResponseMode: "ok" | "json_error" | "empty" = "ok";
  const signedRequests: string[] = [];
  const fetchedUrls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetchedUrls.push(url);
    if (zipResponseMode === "json_error") {
      return new Response(JSON.stringify({ message: "Archive locked" }), {
        status: 409,
        headers: { "content-type": "application/json" },
      });
    }
    if (zipResponseMode === "empty") {
      return new Response(new Uint8Array([]), {
        status: 200,
        headers: { "content-type": "application/zip" },
      });
    }
    return new Response(new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04])]), {
      status: 200,
      headers: { "content-type": "application/zip" },
    });
  });

  // Omit fetchWithAuth so ZIP downloads must fall back to auth/sign_path + same-origin fetch
  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") return basePayload;
      if (msg.type === "auth/sign_path") {
        const path = String(msg.path);
        signedRequests.push(path);
        return { path: `${path}?authSig=zip-tok` };
      }
      return {};
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);

  // External/unsafe single-run export_zip_url is rejected (ZIP button hidden for single-run scope)
  assert.equal(root.querySelector('[data-journal-export="zip"]'), null);

  // Switching to all-runs scope exposes the safe canonical URL and uses auth/sign_path + fetch
  clickEl(root, '[data-export-scope="all"]');
  await settle(card);
  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(signedRequests.includes("/api/kraut_control/export_zip/entry-1/all"));
  assert.ok(fetchedUrls.includes("/api/kraut_control/export_zip/entry-1/all?authSig=zip-tok"));
  assert.equal(created.length, 1);

  // Structured JSON HTTP error surfaces its message cleanly
  zipResponseMode = "json_error";
  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(
    (queryEl(root, ".jr-feedback.is-error", HTMLElement).textContent ?? "").includes(
      "Archive locked",
    ),
  );

  // Empty 0-byte ZIP response surfaces an error instead of downloading a corrupt file
  zipResponseMode = "empty";
  clickEl(root, '[data-journal-export="zip"]');
  await settle(card);
  assert.ok(
    (queryEl(root, ".jr-feedback.is-error", HTMLElement).textContent ?? "").includes("Empty ZIP"),
  );
  assert.equal(created.length, 1);
});

test("Lit Journal uses display_name everywhere and shows dynamic ZIP tooltip & active Play Timelapse", async () => {
  const activeRun = makeJournalRunSummary({
    run_id: "run-002",
    selector: "current",
    run_name: null,
    display_name: "Northern Lights · Jun 2026",
    snapshot_count: 3,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url:
      "/api/kraut_control/snapshots/e1/snapshots/main_tent/run_002/timelapse.gif",
  });
  const archivedRun = makeJournalRunSummary({
    run_id: "run-001",
    selector: "run-001",
    run_name: null,
    display_name: "Run #1",
    status: "completed",
    active_phase: null,
    active_phase_label: null,
    finished_at: "2026-04-05T18:00:00+00:00",
    snapshot_count: 1,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
    export_zip_url: "/api/kraut_control/export_zip/entry-1/run-001",
  });

  let timelapseEnabled = true;
  let selected = activeRun;
  const fetchedMedia: string[] = [];

  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") {
        return makeJournalPayload({
          timelapse_enabled: timelapseEnabled,
          runs: [activeRun, archivedRun],
          selected_run: selected,
        });
      }
      return {};
    },
    fetchWithAuth: async (path: string) => {
      fetchedMedia.push(path);
      return new Response(new Blob(["GIF89a"], { type: "image/gif" }), {
        status: 200,
        headers: { "content-type": "image/gif" },
      });
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  // Run switcher shows display_name (never raw run-002), while title tooltip preserves run_id
  const select = queryEl(root, "#jr-run-select", HTMLSelectElement);
  assert.ok((select.options[0].textContent ?? "").includes("Northern Lights · Jun 2026"));
  assert.ok(!(select.options[0].textContent ?? "").includes("run-002"));
  assert.equal(select.getAttribute("title"), "Northern Lights · Jun 2026 (run-002)");

  // Edit run panel subtitle shows display_name with run_id in title attribute
  clickEl(root, '[data-toggle-edit-run="true"]');
  await settle(card);
  const sub = queryEl(root, ".jr-panel-sub", HTMLElement);
  assert.equal(sub.textContent?.trim(), "Northern Lights · Jun 2026");
  assert.equal(sub.getAttribute("title"), "run-002");

  // Export panel replaces permanent .jr-field-hint with dynamic <kc-tooltip> next to ZIP button
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);
  assert.equal(root.querySelector('[data-export-panel="true"] .jr-field-hint'), null);
  const zipTip = queryEl(root, '[data-zip-info-tooltip="true"]', HTMLElement);
  assert.ok((zipTip.getAttribute("text") ?? "").includes("3 photos"));
  assert.ok((zipTip.getAttribute("text") ?? "").includes("timelapse"));

  // Photos tab exposes Play Timelapse on active run via timelapse_generate_url and uses display_name
  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  const playBtn = queryEl(root, '[data-open-timelapse="true"]', HTMLButtonElement);
  playBtn.click();
  await settle(card);
  assert.ok(
    (root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Northern Lights · Jun 2026"),
  );
  assert.equal(fetchedMedia.filter((p) => p.endsWith("/timelapse.gif")).length, 1);
  clickEl(root, '[data-close-lightbox="true"]');
  await settle(card);

  // Re-opening Play Timelapse force-refreshes the generated GIF rather than serving stale cache
  clickEl(root, '[data-open-timelapse="true"]');
  await settle(card);
  assert.equal(fetchedMedia.filter((p) => p.endsWith("/timelapse.gif")).length, 2);
  clickEl(root, '[data-close-lightbox="true"]');
  await settle(card);

  // Run with only 1 photo shows disabled Play Timelapse + tooltip and truthful ZIP tooltip
  selected = archivedRun;
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "warming" } },
  };
  await settle(card);
  const unavailableBtn = queryEl(root, '[data-timelapse-unavailable="true"]', HTMLButtonElement);
  assert.equal(unavailableBtn.disabled, true);
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);
  const tipOnePhoto = queryEl(root, '[data-zip-info-tooltip="true"]', HTMLElement);
  assert.ok((tipOnePhoto.getAttribute("text") ?? "").includes("needs ≥ 2 photos"));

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
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);
  const tipDisabled = queryEl(root, '[data-zip-info-tooltip="true"]', HTMLElement);
  assert.ok((tipDisabled.getAttribute("text") ?? "").includes("disabled in options"));
});

describe("Lit Journal multi-camera views, unified lightbox editing, and multi-photo composer", () => {
  const mountMultiCameraJournal = async () => {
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
        makeJournalSnapshotItem({
          entry_id: "e-multi",
          captured_at: "2026-06-14T12:00:00+00:00",
          file_path: "snapshots/main_tent/run_002/day014_top.jpg",
          image_url:
            "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_top.jpg",
          run_day: 14,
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
        }),
        makeJournalSnapshotItem({
          entry_id: "snap-side-row",
          captured_at: "2026-06-14T12:05:00+00:00",
          file_path: "snapshots/main_tent/run_002/day014_side.jpg",
          image_url:
            "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014_side.jpg",
          run_day: 14,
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
        }),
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
          content: "Multi-angle LST check",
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
          content: "",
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

    const { hass, wsCalls, serviceCalls } = createMockHass({
      states: DEFAULT_STATES,
      callWS(msg) {
        if (msg.type === "kraut_control/journal") return payload;
        if (msg.type === "call_service" && msg.service === "add_journal_entry") {
          return { response: { entry: { snapshot_status: "linked" } } };
        }
        return {};
      },
      fetchWithAuth: async (path: string) => {
        fetchedMedia.push(path);
        return makeJpegResponse();
      },
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    return { card, root: getRoot(card), wsCalls, serviceCalls, fetchedMedia };
  };

  test("renders multi-photo strip, filters by star and camera tabs, and opens per-camera timelapse", async () => {
    const { card, root, fetchedMedia } = await mountMultiCameraJournal();

    // Multi-photo journal timeline row renders horizontal strip with 2 buttons
    const multiStrip = queryEl(root, '[data-multi-photo-strip="true"]', HTMLElement);
    assert.equal(multiStrip.querySelectorAll("button.jr-inline-photo").length, 2);

    // Timeline star filter icon button filters to starred items
    const timelineStarToggle = queryEl(root, '[data-toggle-starred="true"]', HTMLButtonElement);
    timelineStarToggle.click();
    await settle(card);
    assert.equal(timelineStarToggle.getAttribute("aria-pressed"), "true");
    assert.equal(root.querySelectorAll(".jr-item").length, 1);
    assert.ok(root.querySelector('[data-entry-id="e-multi"]'));
    // Clear starred filter via active filter chip
    clickEl(root, '[data-clear-starred-filter="true"]');
    await settle(card);
    assert.equal(timelineStarToggle.getAttribute("aria-pressed"), "false");

    // Switch to Photos tab: verify multi-camera tabs, badges, camera filter, and per-camera timelapse
    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);
    assert.ok(root.querySelector('[data-camera-tabs="true"]'));
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);
    assert.ok(root.querySelector('[data-snap-starred="true"]'));
    assert.ok(root.querySelector('[data-snap-excluded="true"]'));
    assert.ok(
      (root.querySelector('[data-snap-caption="true"]')?.textContent ?? "").includes(
        "Canopy fill day 14",
      ),
    );

    // Filter by secondary camera -> 1 photo and per-camera timelapse URL
    const sideTab = queryEl(root, '[data-camera-tab="image.side"]', HTMLButtonElement);
    sideTab.click();
    await settle(card);
    assert.equal(sideTab.getAttribute("aria-pressed"), "true");
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 1);
    clickEl(root, '[data-open-timelapse="true"]');
    await settle(card);
    assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Side Canopy"));
    assert.ok(fetchedMedia.some((p) => p.endsWith("/timelapse_image_side.gif")));
    clickEl(root, '[data-close-lightbox="true"]');
    await settle(card);

    // Reset camera tab to All and toggle unified Starred button in view bar -> 1 starred photo
    clickEl(root, '[data-camera-tab="all"]');
    await settle(card);
    clickEl(root, '[data-toggle-starred="true"]');
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 1);
  });

  test("edits star, timelapse exclusion, and note in lightbox and jumps to timeline inline editor", async () => {
    const { card, root, serviceCalls } = await mountMultiCameraJournal();

    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);
    clickEl(root, '[data-toggle-starred="true"]');
    await settle(card);

    // Open starred snapshot in Lightbox -> test Star, Exclude, Note save (all via update_journal_entry),
    // and 1-click "Edit entry" jumping to inline editor on Timeline
    clickEl(root, ".jr-photo-card");
    await settle(card);
    assert.ok(root.querySelector('[data-lightbox-camera="true"]'));

    clickEl(root, '[data-lightbox-star="true"]');
    await settle(card);
    const starCall = serviceCalls.at(-1);
    assert.equal(starCall?.service, "update_journal_entry");
    assert.deepEqual(starCall?.target, { entity_id: "sensor.main_tent_controller_status" });
    assert.equal(starCall?.serviceData?.entry_id, "e-multi");
    assert.equal(starCall?.serviceData?.starred, false);

    clickEl(root, '[data-lightbox-exclude="true"]');
    await settle(card);
    const excludeCall = serviceCalls.at(-1);
    assert.equal(excludeCall?.service, "update_journal_entry");
    assert.deepEqual(excludeCall?.serviceData?.media_exclude_from_timelapse, {
      "snapshots/main_tent/run_002/day014_top.jpg": true,
    });

    const noteInput = queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement);
    noteInput.focus();
    // ArrowLeft while caption input is focused must NOT navigate Lightbox
    const arrowInInput = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
    window.dispatchEvent(arrowInInput);
    assert.equal(arrowInInput.defaultPrevented, false);

    noteInput.value = "Updated entry note";
    noteInput.dispatchEvent(new Event("input"));
    await settle(card);
    clickEl(root, '[data-lightbox-save-note="true"]');
    await settle(card);
    const noteCall = serviceCalls.at(-1);
    assert.equal(noteCall?.service, "update_journal_entry");
    assert.equal(noteCall?.serviceData?.entry_id, "e-multi");
    assert.equal(noteCall?.serviceData?.content, "Updated entry note");

    // 1-click "Edit entry" closes Lightbox, switches to Timeline, and opens inline editor for e-multi
    clickEl(root, '[data-lightbox-edit-entry="true"]');
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
    assert.ok(root.querySelector('[data-edit-entry-form="e-multi"]'));
  });

  test("links multiple camera snapshots in the composer via multi-photo picker", async () => {
    const { card, root, wsCalls } = await mountMultiCameraJournal();

    clickEl(root, '[data-toggle-composer="true"]');
    await settle(card);
    clickEl(root, '[data-toggle-photo-picker="true"]');
    await settle(card);
    clickEl(root, '[data-pick-snapshot="snapshots/main_tent/run_002/day014_top.jpg"]');
    clickEl(root, '[data-pick-snapshot="snapshots/main_tent/run_002/day014_side.jpg"]');
    await settle(card);
    assert.equal(root.querySelectorAll("[data-picked-path]").length, 2);

    const noteTextarea = queryEl(root, "#jr-content-input", HTMLTextAreaElement);
    noteTextarea.value = "Linked two camera views";
    noteTextarea.dispatchEvent(new Event("input"));
    await settle(card);
    queryEl(root, "form.jr-composer", HTMLFormElement).requestSubmit();
    await settle(card);
    const addCall = wsCalls.find(
      (c) => c.type === "call_service" && c.service === "add_journal_entry",
    );
    assert.deepEqual(getWsServiceData(addCall).snapshot_paths, [
      "snapshots/main_tent/run_002/day014_top.jpg",
      "snapshots/main_tent/run_002/day014_side.jpg",
    ]);
  });
});

test("Lit Journal resets on target change, preserves data on transient error, paginates picker, filters lightbox, guards caption save, and retries failed media", async () => {
  stubObjectUrls("blob:journal-media-ok-");
  const manySnaps = Array.from({ length: 30 }, (_, idx) =>
    makeJournalSnapshotItem({
      entry_id: `snap-e-${idx}`,
      captured_at: `2026-06-${String(1 + (idx % 28)).padStart(2, "0")}T12:00:00+00:00`,
      file_path: `snapshots/main_tent/run_002/snap_${idx}.jpg`,
      image_url: `/api/kraut_control/snapshots/entry-1/snap_${idx}.jpg`,
      run_day: idx + 1,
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
    }),
  );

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
        title: "AI check summary",
        content:
          "### Notes\n- Good VPD\n- Line 3\n- Line 4\n- Line 5\n- Line 6\n- Line 7 (long markdown)",
      }),
    ],
  });

  let failJournalWs = false;
  const pendingCaptionSaves: Array<() => void> = [];
  let failFirstMedia = true;
  const { hass, wsCalls, serviceCalls } = createMockHass({
    states: DEFAULT_STATES,
    callWS(msg) {
      if (msg.type === "kraut_control/journal") {
        if (failJournalWs) {
          throw { message: "Transient WS error" };
        }
        return payload;
      }
      return {};
    },
    async callService(_domain, service) {
      if (service === "update_journal_entry") {
        await new Promise<void>((res) => {
          pendingCaptionSaves.push(res);
        });
      }
    },
    fetchWithAuth: async (path: string) => {
      if (path.endsWith("snap_0.jpg") && failFirstMedia) {
        failFirstMedia = false;
        return new Response("Unavailable", { status: 503 });
      }
      return makeJpegResponse();
    },
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Main Tent" },
    hass,
  });
  const root = getRoot(card);

  // 1) Transient reload error preserves loaded journal and shows inline error alert + retry
  failJournalWs = true;
  card.hass = {
    ...hass,
    states: { "sensor.main_tent_controller_status": { state: "warning" } },
  };
  await settle(card);
  const inlineErr = queryEl(root, '[data-journal-inline-error="true"]', HTMLElement);
  assert.ok((inlineErr.textContent ?? "").includes("Transient WS error"));
  assert.ok(root.querySelector("#jr-run-select"));
  failJournalWs = false;
  clickEl(root, '[data-journal-retry="true"]');
  await settle(card);
  assert.equal(root.querySelector('[data-journal-inline-error="true"]'), null);

  // 2) Composer photo picker paginates (24 initially + Load more) and sets data-media-path on picked chips
  clickEl(root, '[data-toggle-composer="true"]');
  await settle(card);
  clickEl(root, '[data-toggle-photo-picker="true"]');
  await settle(card);
  assert.equal(root.querySelectorAll("[data-pick-snapshot]").length, 24);
  clickEl(root, '[data-picker-load-more="true"]');
  await settle(card);
  assert.equal(root.querySelectorAll("[data-pick-snapshot]").length, 30);

  clickEl(root, '[data-pick-snapshot="snapshots/main_tent/run_002/snap_1.jpg"]');
  await settle(card);
  const chipThumb = queryEl(root, ".jr-picked-chip[data-media-path]", HTMLElement);
  assert.equal(
    chipThumb.getAttribute("data-media-path"),
    "/api/kraut_control/snapshots/entry-1/snap_1.jpg",
  );

  // 3) Filtered Photos tab lightbox respects unified Starred toggle (2 starred items), shows retry on 503, and guards caption save on navigation
  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  clickEl(root, '[data-toggle-starred="true"]');
  await settle(card);
  assert.equal(root.querySelectorAll(".jr-photo-card").length, 2);

  // Open snap_0 (global index 0) -> failed with 503 -> shows error + retry
  clickEl(root, '[data-snap-idx="0"]');
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("1 / 2"));
  assert.ok(root.querySelector('[data-lightbox-error="true"]'));
  clickEl(root, '[data-lightbox-retry="true"]');
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-error="true"]'), null);
  assert.ok(root.querySelector(".jr-lightbox-stage img"));

  // Start saving caption on snap_0, navigate to snap_1 before save resolves -> snap_1 draft stays intact
  const capInput = queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement);
  capInput.value = "Edited snap 0";
  capInput.dispatchEvent(new Event("input"));
  await settle(card);
  clickEl(root, '[data-lightbox-save-note="true"]');
  await settle(card);
  const saveCall = serviceCalls.at(-1);
  assert.equal(saveCall?.service, "update_journal_entry");
  assert.equal(saveCall?.serviceData?.entry_id, "snap-e-0");
  assert.equal(saveCall?.serviceData?.content, "Edited snap 0");

  clickEl(root, '[data-lightbox-next="true"]');
  await settle(card);
  assert.ok((root.querySelector(".jr-lightbox-nav")?.textContent ?? "").includes("2 / 2"));
  assert.equal(
    queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement).value,
    "Caption 1",
  );
  const finishCaptionSave = pendingCaptionSaves.shift();
  assert.ok(finishCaptionSave, "Expected caption save promise to be pending");
  finishCaptionSave();
  await settle(card);
  assert.equal(
    queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement).value,
    "Caption 1",
  );
  clickEl(root, '[data-close-lightbox="true"]');
  await settle(card);

  // 4) Expand long Markdown content, then change growbox target via setConfig() -> resets expanded state & queries new growbox
  clickEl(root, '[data-toggle-starred="true"]');
  clickEl(root, 'button[data-filter="all"]');
  await settle(card);
  assert.equal(
    root.querySelector('[data-entry-content="ai-expand-1"]')?.classList.contains("is-clamped"),
    true,
  );
  clickEl(root, '[data-toggle-content="ai-expand-1"]');
  await settle(card);
  assert.equal(
    root.querySelector('[data-entry-content="ai-expand-1"]')?.classList.contains("is-clamped"),
    false,
  );
  card.setConfig({ growbox: "Second Tent" });
  await settle(card);
  assert.equal(
    root.querySelector('[data-entry-content="ai-expand-1"]')?.classList.contains("is-clamped"),
    true,
  );
  assert.equal(
    wsCalls.filter((msg) => msg.type === "kraut_control/journal").at(-1)?.growbox,
    "Second Tent",
  );
});

test("Lit Journal Lightbox preserves focus on step, surfaces in-modal action errors, manages confirm focus, and guards cross-growbox mutations", async () => {
  let failStar = true;
  const pendingMetaRejects: Array<(err: Error) => void> = [];
  let failMedia = true;

  const activeRunNoTimelapse = makeJournalRunSummary({
    snapshot_count: 2,
    has_timelapse: false,
    timelapse_url: null,
    timelapse_generate_url: null,
  });
  const basePayload = makeJournalPayload({
    timelapse_enabled: true,
    selected_run: activeRunNoTimelapse,
    runs: [activeRunNoTimelapse, makeJournalPayload().runs[1]],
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
      makeJournalSnapshotItem({
        entry_id: "s1-e",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/s1.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/s1.jpg",
        run_day: 14,
        phase_day: 6,
        slot_key: "noon",
        canopy_temp_c: 24.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.0,
        exclude_from_timelapse: true,
      }),
      makeJournalSnapshotItem({
        entry_id: "s2-e",
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snapshots/s2.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/s2.jpg",
        run_day: 15,
        phase_day: 7,
        slot_key: "noon",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 58,
        leaf_vpd_kpa: 1.1,
      }),
    ],
  });

  const { hass } = createMockHass({
    states: DEFAULT_STATES,
    payload: basePayload,
    async callService(_domain, service) {
      if (service === "update_journal_entry" && failStar) {
        throw new Error("Star write failed");
      }
      if (service === "update_run_metadata") {
        await new Promise<void>((_res, rej) => {
          pendingMetaRejects.push(rej);
        });
      }
    },
    fetchWithAuth: async () =>
      failMedia ? new Response(null, { status: 503 }) : makeJpegResponse(),
  });

  const card = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Tent A" },
    hass,
  });
  const root = getRoot(card);

  // 1) Scope-aware ZIP availability hides ZIP button when scope="all" lacks export_zip_all_url
  clickEl(root, '[data-toggle-export="true"]');
  await settle(card);
  assert.ok(root.querySelector('[data-journal-export="zip"]'));
  // ZIP tooltip truthfully reports no timelapse when timelapse_generate_url === null despite 2 photos
  const zipTip = queryEl(root, '[data-zip-info-tooltip="true"]', HTMLElement);
  assert.ok((zipTip.getAttribute("text") ?? "").includes("needs ≥ 2 photos"));
  clickEl(root, '[data-export-scope="all"]');
  await settle(card);
  assert.equal(root.querySelector('[data-journal-export="zip"]'), null);
  // Closing Export restores focus to export toggle
  clickEl(root, '[data-export-panel="true"] .jr-panel-close');
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-toggle-export="true"]'));

  // 2) Photos tab: activeSnapCount === 2 with excluded photo still shows disabled Timelapse hint
  //    and failed thumbnails render mdi:image-broken-variant
  clickEl(root, 'button[data-filter="photos"]');
  await settle(card);
  assert.ok(root.querySelector('[data-timelapse-unavailable="true"]'));
  assert.ok(root.querySelector('.jr-thumb-placeholder ha-icon[icon="mdi:image-broken-variant"]'));

  // 3) Open Lightbox -> stepping Next preserves focus on Next button (does NOT steal to Close)
  failMedia = false;
  clickEl(root, '[data-snap-idx="0"]');
  await settle(card);
  const nextBtn = queryEl(root, '[data-lightbox-next="true"]', HTMLButtonElement);
  nextBtn.focus();
  assert.equal(root.activeElement, nextBtn);
  nextBtn.click();
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-lightbox-next="true"]'));

  // 4) Failed star inside Lightbox renders in-modal alert (topSlot), NOT hidden behind backdrop
  clickEl(root, '[data-lightbox-star="true"]');
  await settle(card);
  const modalErr = queryEl(root, '[data-lightbox-action-error="true"]', HTMLElement);
  assert.ok((modalErr.textContent ?? "").includes("Star write failed"));
  assert.equal(root.querySelector(".jr-feedback"), null);
  clickEl(root, '[data-dismiss-lightbox-error="true"]');
  await settle(card);
  assert.equal(root.querySelector('[data-lightbox-action-error="true"]'), null);
  assert.equal(root.activeElement, root.querySelector('[data-close-lightbox="true"]'));

  // 5) Lightbox delete confirmation moves focus to Cancel; first Escape dismisses confirm (keeping dialog open)
  //    and restores focus to Delete, while second Escape closes the Lightbox
  clickEl(root, '[data-lightbox-delete="true"]');
  await settle(card);
  assert.equal(root.activeElement, root.querySelector('[data-confirm-lightbox-cancel="true"]'));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
  assert.ok(root.querySelector(".jr-lightbox-dialog"));
  assert.equal(root.activeElement, root.querySelector('[data-lightbox-delete="true"]'));
  failStar = false;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await settle(card);
  assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

  // 6) Cross-growbox _actionGen guard discards stale mutation rejection after switching growbox
  clickEl(root, '[data-toggle-edit-run="true"]');
  await settle(card);
  queryEl(root, '[data-edit-run-panel="true"]', HTMLFormElement).requestSubmit();
  await settle(card);
  card.setConfig({ growbox: "Tent B" });
  await settle(card);
  const rejectMeta = pendingMetaRejects.shift();
  assert.ok(rejectMeta, "Expected update_run_metadata promise to be pending");
  rejectMeta(new Error("Stale Tent A failure"));
  await settle(card);
  assert.equal(root.querySelector(".jr-feedback"), null);
});

describe("Lit Journal Lightbox photo removal, camera capture, and standalone media reconciliation", () => {
  const mountLightboxRemovalJournal = async () => {
    let failDelete = false;

    const snapMulti1 = makeJournalSnapshotItem({
      entry_id: "e-multi",
      captured_at: "2026-06-14T12:00:00+00:00",
      file_path: "snapshots/m1.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/m1.jpg",
      run_day: 14,
      phase_day: 8,
      slot_key: "noon",
      camera_id: "camera.top",
      camera_label: "Top View",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 60,
      leaf_vpd_kpa: 1.05,
    });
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
          content: "Two angles",
          media: [
            makeMediaItem({ file_path: snapMulti1.file_path, image_url: snapMulti1.image_url }),
            makeMediaItem({ file_path: snapMulti2.file_path, image_url: snapMulti2.image_url }),
          ],
        }),
        makeTimelineItem({
          id: "j-with-text",
          entry_id: "e-with-text",
          content: "Keep this note",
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
          content: "",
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
          content: "Uploaded leaf check",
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

    const { hass, serviceCalls, pushEvent } = createMockHass<JournalPayload>({
      states: DEFAULT_STATES,
      payload,
      subscribe: "manual",
      async callService(_domain, service) {
        if (service === "delete_journal_entry" && failDelete) {
          throw new Error("Delete blocked");
        }
      },
      fetchWithAuth: async () => makeJpegResponse(),
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent" },
      hass,
    });
    pushEvent(payload);
    await settle(card);

    return {
      card,
      root: getRoot(card),
      payload,
      snapMulti2,
      serviceCalls,
      setFailDelete: (v: boolean) => {
        failDelete = v;
      },
      push: pushEvent,
    };
  };

  test("captures snapshot for active camera tab with allow_dark=false and clears camera filter chip", async () => {
    const { card, root, serviceCalls } = await mountLightboxRemovalJournal();

    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);
    clickEl(root, '[data-camera-tab="camera.side"]');
    await settle(card);

    // Capture snapshot while camera.side is active passes camera_entity_id and allow_dark: false
    clickEl(root, '[data-capture-snapshot="true"]');
    await settle(card);
    const captureCall = serviceCalls.at(-1);
    assert.equal(captureCall?.service, "capture_snapshot");
    assert.equal(captureCall?.serviceData?.camera_entity_id, "camera.side");
    assert.equal(captureCall?.serviceData?.allow_dark, false);

    clickEl(root, '[data-clear-camera-filter="true"]');
    await settle(card);
    assert.equal(root.querySelectorAll(".jr-photo-card").length, 5);
  });

  test("removes single photo via update_journal_entry and deletes photo-only/orphan entries with in-modal error recovery", async () => {
    const { card, root, snapMulti2, serviceCalls, setFailDelete } =
      await mountLightboxRemovalJournal();

    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);

    // Delete 1 photo from multi-photo entry -> calls update_journal_entry with remaining snapshot_paths
    clickEl(root, '[data-snap-idx="0"]');
    await settle(card);
    assert.equal(
      queryEl(root, '[data-lightbox-delete="true"]', HTMLButtonElement).getAttribute(
        "data-removal-mode",
      ),
      "delete_keep_entry",
    );
    // Toggle confirm delete ON then OFF via trash button
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    assert.equal(root.querySelector('[data-confirm-lightbox-delete="true"]'), null);
    // Now confirm delete
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    const multiCall = serviceCalls.at(-1);
    assert.equal(multiCall?.service, "update_journal_entry");
    assert.equal(multiCall?.serviceData?.entry_id, "e-multi");
    assert.deepEqual(multiCall?.serviceData?.snapshot_paths, [snapMulti2.file_path]);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

    // Delete single photo from entry with text -> calls update_journal_entry(snapshot_paths=[])
    clickEl(root, '[data-snap-idx="2"]');
    await settle(card);
    assert.equal(
      queryEl(root, '[data-lightbox-delete="true"]', HTMLButtonElement).getAttribute(
        "data-removal-mode",
      ),
      "delete_keep_entry",
    );
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    const textCall = serviceCalls.at(-1);
    assert.equal(textCall?.service, "update_journal_entry");
    assert.equal(textCall?.serviceData?.entry_id, "e-with-text");
    assert.deepEqual(textCall?.serviceData?.snapshot_paths, []);

    // Delete photo-only entry -> error surfaces in-modal first (keeping dialog open), then succeeds via delete_journal_entry
    setFailDelete(true);
    clickEl(root, '[data-snap-idx="3"]');
    await settle(card);
    assert.equal(
      queryEl(root, '[data-lightbox-delete="true"]', HTMLButtonElement).getAttribute(
        "data-removal-mode",
      ),
      "delete_permanent",
    );
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));
    assert.ok(
      (
        queryEl(root, '[data-lightbox-action-error="true"]', HTMLElement).textContent ?? ""
      ).includes("Delete blocked"),
    );
    setFailDelete(false);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    const photoOnlyCall = serviceCalls.at(-1);
    assert.equal(photoOnlyCall?.service, "delete_journal_entry");
    assert.equal(photoOnlyCall?.serviceData?.entry_id, "e-photo-only");
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);

    // Delete orphan snapshot not present in timeline -> falls back to delete_journal_entry
    clickEl(root, '[data-snap-idx="4"]');
    await settle(card);
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    const orphanCall = serviceCalls.at(-1);
    assert.equal(orphanCall?.service, "delete_journal_entry");
    assert.equal(orphanCall?.serviceData?.entry_id, "e-missing-from-timeline");
  });

  test("opens standalone uploaded photo without timelapse toggle and reconciles live updates and removal", async () => {
    const { card, root, payload, push } = await mountLightboxRemovalJournal();

    clickEl(root, '[data-entry-id="e-upload"] .jr-inline-photo');
    await settle(card);
    assert.ok(root.querySelector(".jr-lightbox-dialog"));
    assert.equal(root.querySelector('[data-lightbox-exclude="true"]'), null);

    push({
      ...payload,
      timeline: payload.timeline.map((item) =>
        item.entry_id === "e-upload"
          ? { ...item, run_day: 16, content: "Updated leaf check" }
          : item,
      ),
    });
    await settle(card);
    assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Day 16"));
    assert.equal(
      queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement).value,
      "Updated leaf check",
    );

    push({
      ...payload,
      timeline: payload.timeline.filter((item) => item.entry_id !== "e-upload"),
    });
    await settle(card);
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
  });
});

describe("Lit Journal shared-photo UX, lightbox edit pagination, and export reset guards", () => {
  const mountSharedPhotoJournal = async () => {
    const pendingExports: Array<() => void> = [];
    const toasts = collectToasts();
    stubObjectUrls("blob:lightbox-test-");
    pendingCleanups.push(() => {
      while (pendingExports.length > 0) {
        pendingExports.shift()?.();
      }
    });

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
        content: num === 18 ? "Newest canopy entry" : `Day ${num} note`,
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

    const sharedSnap = makeJournalSnapshotItem({
      entry_id: "e-18",
      captured_at: "2026-06-18T12:00:00+00:00",
      file_path: "snapshots/shared.jpg",
      image_url: "/api/kraut_control/snapshots/entry-1/shared.jpg",
      run_day: 18,
      phase: "early_flower",
      phase_label: "Early Flower",
      phase_day: 4,
      slot_key: "special_slot_only_on_snap",
      camera_id: "camera.top",
      camera_label: "Top View",
      note: "Newest canopy entry",
      canopy_temp_c: 24.5,
      canopy_rh_pct: 58,
      leaf_vpd_kpa: 1.15,
    });

    const basePayload = makeJournalPayload({
      snapshots: [sharedSnap],
      timeline: longTimeline,
    });
    const archivedPayload = makeJournalPayload({
      selected_run: basePayload.runs[1],
      snapshots: [],
      timeline: [],
    });

    const { hass, serviceCalls, pushEvent } = createMockHass<JournalPayload>({
      states: DEFAULT_STATES,
      subscribe: "manual",
      callWS(msg) {
        if (msg.type === "kraut_control/journal") {
          return msg.run_id === "run-001" ? archivedPayload : basePayload;
        }
        if (msg.type === "call_service" && msg.service === "export_run_data") {
          return new Promise((resolve) => {
            pendingExports.push(() =>
              resolve({ response: { content: "# Report", run_id: "run-002" } }),
            );
          });
        }
        return {};
      },
      fetchWithAuth: async () => makeJpegResponse(),
    });

    const card = await mountCard(KrautControlJournalCard, {
      config: { growbox: "Main Tent", language: "en" },
      hass,
    });
    pushEvent(basePayload);
    await settle(card);

    return {
      card,
      root: getRoot(card),
      longTimeline,
      sharedSnap,
      basePayload,
      archivedPayload,
      pendingExports,
      serviceCalls,
      toasts,
      push: pushEvent,
    };
  };

  test("distinguishes shared-photo unlink from single-owner delete, toasts unlink, and reconciles metadata on push", async () => {
    const { card, root, longTimeline, sharedSnap, basePayload, serviceCalls, toasts, push } =
      await mountSharedPhotoJournal();

    // Shared photo in Lightbox shows non-destructive unlink UX ("Remove from entry", is-warn)
    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);
    clickEl(root, '[data-snap-idx="0"]');
    await settle(card);
    const unlinkBtn = queryEl(root, '[data-lightbox-delete="true"]', HTMLButtonElement);
    assert.equal(unlinkBtn.getAttribute("data-removal-mode"), "unlink_shared");
    assert.equal(unlinkBtn.getAttribute("aria-label"), "Remove from entry");
    unlinkBtn.click();
    await settle(card);
    const confirmBar = queryEl(root, '[data-confirm-lightbox-delete="true"]', HTMLElement);
    assert.ok(confirmBar.classList.contains("is-warn"));
    assert.ok((confirmBar.textContent ?? "").includes("remains linked in other entries"));
    assert.equal(
      root.querySelector('[data-confirm-lightbox-yes="true"]')?.textContent?.trim(),
      "Remove",
    );
    // Cancel confirm bar so we can test reconcile()
    clickEl(root, '[data-confirm-lightbox-cancel="true"]');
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
    assert.ok((root.querySelector("#jr-lb-title")?.textContent ?? "").includes("Day 17"));
    assert.equal(
      root.querySelector('[data-lightbox-camera="true"]')?.textContent?.trim(),
      "Updated Cam",
    );
    assert.equal(
      queryEl(root, '[data-lightbox-note-input="true"]', HTMLInputElement).value,
      "Day 17 note",
    );
    // Now that only e-17 references shared.jpg (and e-17 has text), mode switches to delete_keep_entry
    const delBtnAfter = queryEl(root, '[data-lightbox-delete="true"]', HTMLButtonElement);
    assert.equal(delBtnAfter.getAttribute("data-removal-mode"), "delete_keep_entry");
    delBtnAfter.click();
    await settle(card);
    assert.ok(
      (root.querySelector('[data-confirm-lightbox-delete="true"]')?.textContent ?? "").includes(
        "journal entry itself will be kept",
      ),
    );
    clickEl(root, '[data-close-lightbox="true"]');
    await settle(card);

    // Restore full 18-entry payload and verify unlink shared photo calls update_journal_entry + toasts
    push(basePayload);
    await settle(card);
    clickEl(root, '[data-snap-idx="0"]');
    await settle(card);
    clickEl(root, '[data-lightbox-delete="true"]');
    await settle(card);
    clickEl(root, '[data-confirm-lightbox-yes="true"]');
    await settle(card);
    const unlinkCall = serviceCalls.at(-1);
    assert.equal(unlinkCall?.service, "update_journal_entry");
    assert.equal(unlinkCall?.serviceData?.entry_id, "e-18");
    assert.deepEqual(unlinkCall?.serviceData?.snapshot_paths, []);
    assert.ok(toasts.includes("Photo removed from entry."));
  });

  test("clears blocking search filters and expands Oldest-first pagination on lightbox edit-entry jump", async () => {
    const { card, root } = await mountSharedPhotoJournal();

    // Switch to Photos tab, sort Oldest-first (e-18 is at index 17 > 15!) AND set a blocking search query
    // ("special_slot_only_on_snap" matches Photos tab slot_key, NOT Timeline!)
    clickEl(root, 'button[data-filter="photos"]');
    await settle(card);
    clickEl(root, '[data-toggle-sort="true"]');
    clickEl(root, '[data-toggle-search="true"]');
    await settle(card);
    const searchIn = queryEl(root, '[data-journal-search="true"]', HTMLInputElement);
    searchIn.value = "special_slot_only_on_snap";
    searchIn.dispatchEvent(new Event("input"));
    await settle(card);

    // Open Lightbox on Photos tab and click "Edit entry"
    clickEl(root, '[data-snap-idx="0"]');
    await settle(card);
    clickEl(root, '[data-lightbox-edit-entry="true"]');
    await settle(card);

    // Blocking filter cleared, pagination expanded past index 17, editor mounted & focused
    assert.equal(root.querySelector(".jr-lightbox-dialog"), null);
    assert.ok(root.querySelector('[data-edit-entry-form="e-18"]'));
    assert.equal(root.activeElement, root.querySelector('[data-edit-content="e-18"]'));
  });

  test("resets in-flight export downloading state on run switch and ignores stale download completion", async () => {
    const { card, root, archivedPayload, pendingExports, toasts, push } =
      await mountSharedPhotoJournal();

    // ExportController.reset() clears in-flight downloading on run switch and stale finally
    // does NOT clear a newly started download on the new run
    clickEl(root, '[data-toggle-export="true"]');
    await settle(card);
    clickEl(root, '[data-journal-export="markdown"]');
    await settle(card);
    assert.equal(
      queryEl(root, '[data-journal-export="markdown"]', HTMLButtonElement).disabled,
      true,
    );

    const runSelect = queryEl(root, "#jr-run-select", HTMLSelectElement);
    runSelect.value = "run-001";
    runSelect.dispatchEvent(new Event("change"));
    await settle(card);
    push(archivedPayload);
    await settle(card);

    // Open export drawer on archived run -> NOT stuck downloading
    clickEl(root, '[data-toggle-export="true"]');
    await settle(card);
    const mdBtn2 = queryEl(root, '[data-journal-export="markdown"]', HTMLButtonElement);
    assert.equal(mdBtn2.disabled, false);
    mdBtn2.click();
    await settle(card);
    assert.equal(
      queryEl(root, '[data-journal-export="markdown"]', HTMLButtonElement).disabled,
      true,
    );

    // Settling stale export #1 must NOT clear export #2's downloading state or emit a stale toast
    const resolveFirst = pendingExports.shift();
    assert.ok(resolveFirst, "Expected first pending export");
    resolveFirst();
    await settle(card);
    assert.equal(
      queryEl(root, '[data-journal-export="markdown"]', HTMLButtonElement).disabled,
      true,
    );
    assert.equal(toasts.length, 0);

    // Settling export #2 unlocks the buttons cleanly and shows download toast
    const resolveSecond = pendingExports.shift();
    assert.ok(resolveSecond, "Expected second pending export");
    resolveSecond();
    await settle(card);
    assert.equal(
      queryEl(root, '[data-journal-export="markdown"]', HTMLButtonElement).disabled,
      false,
    );
    assert.equal(toasts.length, 1);
  });
});
