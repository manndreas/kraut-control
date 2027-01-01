/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-journal-card`,
 * `custom:kraut-control-camera-card`, and the shared native `<dialog>` Media Lightbox.
 */

import { describe, expect, it } from "vitest";

import { KrautControlCameraCard } from "../../src/cards/camera/camera-card.ts";
import { KrautControlJournalCard } from "../../src/cards/journal/journal-card.ts";
import {
  createMockHass,
  makeCameraItem,
  makeCameraPayload,
  makeCameraSnapshotItem,
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "../fixtures/payloads.ts";
import {
  applyHaTheme,
  assertTooltipClearance,
  assertZeroOverflow,
  effectiveHitboxRect,
  mountInWrapper,
  nextFrame,
  rectsOverlap,
  setupBrowserSuite,
  tipHitbox,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

// Valid 1x1 transparent PNG so Chromium decodes blob URLs cleanly without triggering onerror races.
const VALID_1X1_PNG_BYTES = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  ),
  (ch) => ch.charCodeAt(0),
);

const fakeImageFetch = async () =>
  new Response(new Blob([VALID_1X1_PNG_BYTES], { type: "image/png" }), { status: 200 });

function mustShadow(host: HTMLElement): ShadowRoot {
  const root = host.shadowRoot;
  if (!root) {
    throw new Error(`Expected shadowRoot on <${host.tagName.toLowerCase()}>`);
  }
  return root;
}

function mustQuery<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const el = root.querySelector<T>(selector);
  if (!el) {
    throw new Error(`Expected element matching "${selector}"`);
  }
  return el;
}

function gridColumnCount(el: HTMLElement): number {
  const cols = getComputedStyle(el).gridTemplateColumns.trim();
  return cols && cols !== "none" ? cols.split(/\s+/).length : 0;
}

function assertTooltipNoOverlap(tipHost: HTMLElement, target: HTMLElement, context: string): void {
  const halo = tipHitbox(tipHost);
  const targetRect = target.getBoundingClientRect();
  expect(targetRect.width, `${context}: target must be visible`).toBeGreaterThan(0);
  expect(targetRect.height, `${context}: target must be visible`).toBeGreaterThan(0);
  expect(
    rectsOverlap(halo, effectiveHitboxRect(target), 0.5),
    `${context}: tooltip 7px touch halo must not overlap adjacent control`,
  ).toBe(false);
}

describe("kraut-control-journal-card browser layout & accessibility", () => {
  it("responds to @container width, zero overflow, and lightbox focus trap in real Chromium", async () => {
    const snapUrl = "/api/kraut_control/snapshots/e1/snapshots/browser_tent/run_001/day015.jpg";
    const run = makeJournalRunSummary({
      run_id: "run-001",
      run_name: "Chromium Ultra Long Run Name For Mobile Select Overflow Check",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      total_days: 28,
      flower_days: 10,
      total_energy_kwh: 42.5,
      average_stability_score: 95.4,
      journal_count: 1,
      snapshot_count: 1,
      export_zip_url: undefined,
    });
    const payload = makeJournalPayload({
      entry_id: "e1",
      growbox: "Browser Tent",
      status_entity_id: "sensor.browser_tent_status",
      phase_entity_id: "select.browser_tent_phase",
      runs: [run],
      selected_run: { ...run },
      export_zip_all_url: undefined,
      phases: [
        {
          phase: "early_flower",
          phase_label: "Early Flower",
          started_at: "2026-06-01T08:00:00+00:00",
          ended_at: null,
          duration_days: 28,
        },
      ],
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "j-1",
          captured_at: "2026-06-15T12:00:00+00:00",
          file_path: "snapshots/browser_tent/run_001/day015.jpg",
          image_url: snapUrl,
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 15,
          slot_key: "morning",
          canopy_rh_pct: 55,
          leaf_vpd_kpa: 1.15,
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "j-1",
          entry_id: "j-1",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 15,
          content: "Canopy looks healthy in real Chromium.",
        }),
      ],
      preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
    });

    const { hass } = createMockHass({ payload, fetchWithAuth: fakeImageFetch });
    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Browser Tent" });
    const { wrapper, cleanup } = mountInWrapper(820, card);
    try {
      card.hass = hass;
      await waitForShadow(card, '[data-toggle-edit-run="true"]');

      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      expect(getComputedStyle(haCard).display).toBe("block");
      expect(getComputedStyle(haCard).overflow).toBe("visible");
      const cardRect = card.getBoundingClientRect();
      expect(cardRect.width).toBeGreaterThanOrEqual(700);
      expect(cardRect.height).toBeGreaterThan(100);
      expect(root.textContent ?? "").toContain("Canopy looks healthy in real Chromium.");
      assertZeroOverflow(haCard);

      // Photos tab switches to 4-column grid at 820px and 2-column grid at 360px
      mustQuery<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
      await nextFrame(card);
      const photoGrid = mustQuery<HTMLElement>(root, ".jr-photo-grid");
      expect(gridColumnCount(photoGrid)).toBe(4);

      mustQuery<HTMLButtonElement>(root, '[data-toggle-edit-run="true"]').click();
      await nextFrame(card);
      const formGrid = mustQuery<HTMLElement>(root, ".jr-form-grid");
      expect(gridColumnCount(formGrid)).toBe(2);

      mustQuery<HTMLButtonElement>(root, '[data-toggle-calendar="true"]').click();
      mustQuery<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
      await nextFrame(card);
      wrapper.style.width = "360px";
      await nextFrame(card);
      expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(365);
      assertZeroOverflow(haCard);
      expect(gridColumnCount(formGrid)).toBe(1);
      expect(gridColumnCount(photoGrid)).toBe(2);

      // Export drawer also fits cleanly at 360px with zero horizontal overflow
      mustQuery<HTMLButtonElement>(root, '[data-toggle-export="true"]').click();
      await nextFrame(card);
      expect(root.querySelector('[data-export-panel="true"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      const thumbBtn = mustQuery<HTMLButtonElement>(root, '[data-snap-idx="0"]');
      thumbBtn.focus();
      thumbBtn.click();
      const lbDialog = await waitForShadow<HTMLElement>(card, ".jr-lightbox-dialog");
      await nextFrame(card);
      const closeBtn = mustQuery<HTMLButtonElement>(lbDialog, '[data-close-lightbox="true"]');
      expect(root.activeElement).toBe(closeBtn);
      const lbImg = await waitForShadow<HTMLImageElement>(card, ".jr-lightbox-stage img");
      expect(lbImg.src).toMatch(/^blob:/);
      expect(lbDialog.querySelector('[data-lightbox-error="true"]')).toBeNull();

      const lbFocusables = Array.from(
        lbDialog.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"),
      );
      expect(lbFocusables.length).toBeGreaterThanOrEqual(2);
      const firstFocusable = lbFocusables[0];
      const lastFocusable = lbFocusables[lbFocusables.length - 1];

      // Forward Tab wraps last -> first; backward Shift+Tab wraps first -> last.
      lastFocusable.focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
      await nextFrame(card);
      expect(root.activeElement).toBe(firstFocusable);

      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, cancelable: true }),
      );
      await nextFrame(card);
      expect(root.activeElement).toBe(lastFocusable);

      // Escape dismisses dialog and restores focus to the triggering thumbnail.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(root.querySelector(".jr-lightbox-dialog")).toBeNull();
      expect(root.activeElement).toBe(thumbBtn);
    } finally {
      cleanup();
    }
  });

  it("keeps multi-camera tabs, star filter, and editable Lightbox zero-overflow at 360px", async () => {
    const run = makeJournalRunSummary({
      run_id: "run-001",
      selector: "run-001",
      run_name: "MultiCam Run",
      display_name: "MultiCam Run",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      flower_days: 4,
      total_energy_kwh: 18.2,
      average_stability_score: 94,
      snapshot_count: 3,
      has_timelapse: true,
      timelapse_url: "/api/kraut_control/snapshots/e_browser_mc_journal/timelapse.gif",
      export_zip_url: undefined,
    });
    const payload = makeJournalPayload({
      entry_id: "e_browser_mc_journal",
      growbox: "MultiCam Tent",
      status_entity_id: "sensor.mc_status",
      phase_entity_id: undefined,
      timelapse_enabled: true,
      cameras: [
        {
          entity_id: "camera.top",
          label: "Top View",
          snapshot_count: 2,
          has_timelapse: true,
          timelapse_url: "/api/kraut_control/snapshots/e_browser_mc_journal/timelapse.gif",
        },
        {
          entity_id: "image.side",
          label: "Side Canopy",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
        },
      ],
      runs: [run],
      selected_run: { ...run },
      phases: [
        {
          phase: "early_flower",
          phase_label: "Early Flower",
          started_at: "2026-06-10T08:00:00+00:00",
          ended_at: null,
          duration_days: 4,
        },
      ],
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "j1",
          captured_at: "2026-06-14T12:00:00+00:00",
          file_path: "snapshots/mc/run_001/top.jpg",
          image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
          run_day: 14,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 4,
          slot_key: "2026-06-14:noon",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.24,
          camera_id: "camera.top",
          camera_label: "Top View",
          note: "Main cola height check",
          starred: true,
        }),
        makeJournalSnapshotItem({
          entry_id: "j1",
          captured_at: "2026-06-14T12:02:00+00:00",
          file_path: "snapshots/mc/run_001/side.jpg",
          image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/side.jpg",
          run_day: 14,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 4,
          slot_key: "2026-06-14:noon",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.24,
          camera_id: "image.side",
          camera_label: "Side Canopy",
          note: null,
          exclude_from_timelapse: true,
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "j1",
          entry_id: "j1",
          timestamp_utc: "2026-06-14T13:00:00+00:00",
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: undefined,
          tags: ["training"],
          tag_labels: ["Training"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          content: "Multi-angle canopy inspection",
          starred: true,
          media: [
            makeJournalMediaItem({
              file_path: "snapshots/mc/run_001/top.jpg",
              image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
              camera_id: "camera.top",
              camera_label: "Top View",
            }),
            makeJournalMediaItem({
              file_path: "snapshots/mc/run_001/side.jpg",
              image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/side.jpg",
              captured_at: "2026-06-14T12:02:00+00:00",
              camera_id: "image.side",
              camera_label: "Side Canopy",
              exclude_from_timelapse: true,
            }),
          ],
        }),
      ],
      preset_tags: [{ id: "training", label: "Training", icon: "mdi:content-cut" }],
    });

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "MultiCam Tent", language: "en" });
    const { cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: { "sensor.mc_status": { state: "optimal" } },
        fetchWithAuth: fakeImageFetch,
      }).hass;
      await waitForShadow<HTMLElement>(card, '[data-multi-photo-strip="true"]');
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      mustQuery<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
      await waitForShadow<HTMLElement>(card, '[data-camera-tabs="true"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);
      expect(root.querySelectorAll(".jr-photo-card").length).toBe(2);

      // Camera tab narrows gallery to the selected camera while staying zero-overflow at 360px
      const sideTab = mustQuery<HTMLButtonElement>(root, '[data-camera-tab="image.side"]');
      sideTab.click();
      await nextFrame(card);
      expect(sideTab.getAttribute("aria-pressed")).toBe("true");
      expect(root.querySelectorAll(".jr-photo-card").length).toBe(1);
      assertZeroOverflow(haCard);

      mustQuery<HTMLButtonElement>(root, '[data-camera-tab="all"]').click();
      await nextFrame(card);
      expect(root.querySelectorAll(".jr-photo-card").length).toBe(2);

      // Star filter toggle narrows gallery to starred photos and keeps zero overflow
      const starToggle = mustQuery<HTMLButtonElement>(root, '[data-toggle-starred="true"]');
      expect(starToggle.getAttribute("aria-pressed")).toBe("false");
      starToggle.click();
      await nextFrame(card);
      expect(starToggle.getAttribute("aria-pressed")).toBe("true");
      expect(root.querySelectorAll(".jr-photo-card").length).toBe(1);
      assertZeroOverflow(haCard);
      starToggle.click();
      await nextFrame(card);
      expect(root.querySelectorAll(".jr-photo-card").length).toBe(2);

      mustQuery<HTMLButtonElement>(root, ".jr-photo-card").click();
      const lbDialog = await waitForShadow<HTMLElement>(card, ".jr-lightbox-dialog");
      await nextFrame(card);
      expect(lbDialog.querySelector('[data-lightbox-caption-form="true"]')).not.toBeNull();
      assertZeroOverflow(lbDialog);
    } finally {
      cleanup();
    }
  });

  it("enforces 0px tooltip halo clearance, >=24px hitboxes, and top-layer lightbox error & focus preservation at 360px/412px", async () => {
    const run = makeJournalRunSummary({
      run_id: "run-001",
      run_name: "A11y Run",
      display_name: "A11y Run",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      total_days: 15,
      flower_days: 5,
      total_energy_kwh: 20.5,
      average_stability_score: 95.2,
      timelapse_generate_url: null,
      export_zip_url: "/api/kraut_control/export_zip/e_browser_jr_a11y/current",
    });
    const payload = makeJournalPayload({
      entry_id: "e_browser_jr_a11y",
      growbox: "A11y Tent",
      status_entity_id: "sensor.a11y_status",
      phase_entity_id: undefined,
      is_lights_on: false,
      dark_period_light_leak_guard: true,
      can_capture_snapshot_now: false,
      timelapse_enabled: true,
      runs: [run],
      selected_run: { ...run },
      phases: [
        {
          phase: "early_flower",
          phase_label: "Early Flower",
          started_at: "2026-06-10T08:00:00+00:00",
          ended_at: null,
          duration_days: 5,
        },
      ],
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "a1",
          captured_at: "2026-06-14T12:00:00+00:00",
          file_path: "snaps/a1.jpg",
          image_url: "/api/kraut_control/snapshots/e_browser_jr_a11y/a1.jpg",
          run_day: 14,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 4,
          slot_key: "noon",
          canopy_temp_c: 24.1,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.22,
          exclude_from_timelapse: true,
        }),
        makeJournalSnapshotItem({
          entry_id: "a2",
          captured_at: "2026-06-15T12:00:00+00:00",
          file_path: "snaps/a2.jpg",
          image_url: "/api/kraut_control/snapshots/e_browser_jr_a11y/a2.jpg",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 5,
          slot_key: "noon",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 51,
          leaf_vpd_kpa: 1.25,
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "ai-1",
          entry_id: "ai-1",
          timestamp_utc: "2026-06-15T13:00:00+00:00",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 5,
          tags: ["ai_check"],
          tag_labels: ["AI Grow Check"],
          primary_tag: "ai_check",
          primary_icon: "mdi:creation",
          title: "Canopy looks balanced.",
          content: [
            "### Full check",
            "- Maintain 1.2 kPa VPD.",
            "- Canopy temperature steady at 24.4 °C.",
            "- Humidity balanced around 52% RH.",
            "- Lower foliage shows clean airflow.",
            "- Leaf tips show zero nutrient burn.",
            "- Continue current fertigation EC schedule.",
          ].join("\n"),
          ai_metadata: { source: "ai", ai_task_entity: "ai_task.gemini", focus: "canopy" },
        }),
      ],
      preset_tags: [{ id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" }],
    });

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "A11y Tent", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: { "sensor.a11y_status": { state: "optimal" } },
        callService: async () => {
          throw new Error("Star rejected in Chromium");
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;

      await waitForShadow(card, '[data-toggle-content="ai-1"]');
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      // >= 24px touch targets on long-content disclosure toggle & provenance summary
      const contentToggle = mustQuery<HTMLElement>(root, '[data-toggle-content="ai-1"]');
      const provSummary = mustQuery<HTMLElement>(root, ".jr-ai-provenance summary");
      expect(contentToggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(provSummary.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

      for (const widthPx of [360, 412]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`journal@${widthPx}px`, root, 1);
        const snapTip = mustQuery<HTMLElement>(root, ".jr-snap-wrap kc-tooltip");
        assertTooltipNoOverlap(
          snapTip,
          mustQuery<HTMLElement>(root, '[data-capture-snapshot="true"]'),
          `journal@${widthPx}px capture-snapshot`,
        );
      }

      // Export drawer ZIP tooltip clearance & zero overflow at 360px and 412px
      mustQuery<HTMLButtonElement>(root, '[data-toggle-export="true"]').click();
      await waitForShadow(card, '[data-zip-info-tooltip="true"]');
      for (const widthPx of [360, 412]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipClearance(`journal-export@${widthPx}px`, root, 2);
      }

      // Composer picked-photo remove button >= 24x24px
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      const photoPickerToggle = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-toggle-photo-picker="true"]',
      );
      photoPickerToggle.click();
      const pickTile = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-pick-snapshot="snaps/a2.jpg"]',
      );
      pickTile.click();
      const removeChipBtn = await waitForShadow<HTMLElement>(card, ".jr-picked-remove");
      await nextFrame(card);
      const removeRect = removeChipBtn.getBoundingClientRect();
      expect(removeRect.width).toBeGreaterThanOrEqual(24);
      expect(removeRect.height).toBeGreaterThanOrEqual(24);

      // Photos tab disabled Timelapse tooltip clearance + top-layer Lightbox focus & in-modal error
      mustQuery<HTMLButtonElement>(root, 'button[data-filter="photos"]').click();
      await waitForShadow(card, '[data-timelapse-unavailable="true"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);
      assertTooltipNoOverlap(
        mustQuery<HTMLElement>(root, ".jr-timelapse-wrap kc-tooltip"),
        mustQuery<HTMLElement>(root, '[data-timelapse-unavailable="true"]'),
        "journal-photos timelapse-unavailable",
      );

      mustQuery<HTMLButtonElement>(root, '[data-snap-idx="0"]').click();
      const lbDialog = await waitForShadow<HTMLDialogElement>(card, "dialog.kc-lightbox-dialog");
      await nextFrame(card);
      const nextBtn = mustQuery<HTMLButtonElement>(lbDialog, '[data-lightbox-next="true"]');
      nextBtn.focus();
      nextBtn.click();
      await nextFrame(card);
      expect(root.activeElement).toBe(lbDialog.querySelector('[data-lightbox-next="true"]'));

      mustQuery<HTMLButtonElement>(lbDialog, '[data-lightbox-star="true"]').click();
      const modalErr = await waitForShadow<HTMLElement>(
        card,
        '[data-lightbox-action-error="true"]',
      );
      await nextFrame(card);
      expect(lbDialog.contains(modalErr)).toBe(true);
      expect(modalErr.textContent ?? "").toContain("Star rejected in Chromium");
      assertZeroOverflow(lbDialog);

      // Inner delete-confirm bar consumes first Escape without closing the lightbox
      const deleteBtn = mustQuery<HTMLButtonElement>(lbDialog, '[data-lightbox-delete="true"]');
      deleteBtn.click();
      const confirmCancelBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-confirm-lightbox-cancel="true"]',
      );
      await nextFrame(card);
      expect(lbDialog.querySelector('[data-confirm-lightbox-delete="true"]')).not.toBeNull();
      expect(root.activeElement).toBe(confirmCancelBtn);

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(lbDialog.querySelector('[data-confirm-lightbox-delete="true"]')).toBeNull();
      expect(root.querySelector("dialog.kc-lightbox-dialog")).toBe(lbDialog);
      expect(root.activeElement).toBe(deleteBtn);

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(root.querySelector("dialog.kc-lightbox-dialog")).toBeNull();
    } finally {
      cleanup();
    }
  });

  const LONG_TAG_A = "supercalifragilisticexpialidocio";
  const LONG_TAG_B = "antidisestablishmentarianismxxxx";

  const mountResponsiveTagsJournal = async () => {
    const run = makeJournalRunSummary({
      run_id: "run-responsive",
      run_name: "Responsive Layout Run",
      display_name: "Responsive Layout Run",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      total_days: 15,
      flower_days: 5,
      total_energy_kwh: 15.0,
      average_stability_score: 96,
      snapshot_count: 1,
      export_zip_url: undefined,
    });
    const payload = makeJournalPayload({
      entry_id: "e_browser_responsive",
      growbox: "Responsive Tent",
      status_entity_id: "sensor.responsive_status",
      phase_entity_id: undefined,
      timelapse_enabled: false,
      cameras: [
        {
          entity_id: "camera.cam_a",
          label: "UltraLongPrimaryCanopyCameraName",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
        },
        {
          entity_id: "camera.cam_b",
          label: "Side Cam",
          snapshot_count: 0,
          has_timelapse: false,
          timelapse_url: null,
        },
      ],
      runs: [run],
      selected_run: { ...run },
      phases: [
        {
          phase: "early_flower",
          phase_label: "Early Flower",
          started_at: "2026-06-10T08:00:00+00:00",
          ended_at: null,
          duration_days: 5,
        },
      ],
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "long-tag-entry",
          captured_at: "2026-06-15T12:00:00+00:00",
          file_path: "snaps/lt1.jpg",
          image_url: "/api/kraut_control/snapshots/e_browser_responsive/lt1.jpg",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 5,
          slot_key: "noon",
          camera_id: "camera.cam_a",
          camera_label: "UltraLongPrimaryCanopyCameraName",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.24,
        }),
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "long-tag-entry",
          entry_id: "long-tag-entry",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 15,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 5,
          tags: [LONG_TAG_A, LONG_TAG_B],
          tag_labels: [LONG_TAG_A, LONG_TAG_B],
          primary_tag: LONG_TAG_A,
          primary_icon: "mdi:tag-outline",
          content: "Entry with two 32-character custom tags next to an inline photo.",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.24,
          media: [
            makeJournalMediaItem({
              file_path: "snaps/lt1.jpg",
              image_url: "/api/kraut_control/snapshots/e_browser_responsive/lt1.jpg",
              captured_at: "2026-06-15T12:00:00+00:00",
              camera_id: "camera.cam_a",
              camera_label: "UltraLongPrimaryCanopyCameraName",
            }),
          ],
        }),
      ],
      preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
    });

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Responsive Tent", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: { "sensor.responsive_status": { state: "optimal" } },
        fetchWithAuth: fakeImageFetch,
      }).hass;

      const row = await waitForShadow<HTMLElement>(card, '[data-entry-id="long-tag-entry"]');
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      return { card, wrapper, root, haCard, row, cleanup };
    } catch (err) {
      cleanup();
      throw err;
    }
  };

  it("enforces 2-col mobile tabs, 32-char custom-tag containment, overflow menu bounds, and search tag chips at 360px/420px", async () => {
    const { card, wrapper, root, haCard, row, cleanup } = await mountResponsiveTagsJournal();
    try {
      // .jr-tabs uses 2 full-width columns at 360px and 420px
      for (const widthPx of [360, 420]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        const tabs = mustQuery<HTMLElement>(root, ".jr-tabs");
        expect(gridColumnCount(tabs)).toBe(2);
        const tabsRect = tabs.getBoundingClientRect();
        const timelineTabRect = mustQuery<HTMLElement>(
          root,
          'button[data-filter="all"]',
        ).getBoundingClientRect();
        const photosTabRect = mustQuery<HTMLElement>(
          root,
          'button[data-filter="photos"]',
        ).getBoundingClientRect();
        expect(timelineTabRect.width).toBeGreaterThan(tabsRect.width * 0.42);
        expect(photosTabRect.width).toBeGreaterThan(tabsRect.width * 0.42);
        expect(photosTabRect.right).toBeGreaterThanOrEqual(tabsRect.right - 8);
      }

      // 32-char unbreakable primary & extra custom tags stay inside .jr-item-body at 360px
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const itemBody = mustQuery<HTMLElement>(row, ".jr-item-body");
      const inlinePhoto = mustQuery<HTMLElement>(row, ".jr-inline-photo");
      const menuToggle = mustQuery<HTMLButtonElement>(
        row,
        '[data-entry-menu-toggle="long-tag-entry"]',
      );
      const extraPill = mustQuery<HTMLElement>(row, ".jr-extra-tag-pill");
      const extraText = mustQuery<HTMLElement>(extraPill, ".kc-chip-truncate");
      const bodyRect = itemBody.getBoundingClientRect();
      const photoRect = inlinePhoto.getBoundingClientRect();
      const menuRect = menuToggle.getBoundingClientRect();
      const pillRect = extraPill.getBoundingClientRect();
      const textRect = extraText.getBoundingClientRect();
      assertZeroOverflow(itemBody);
      expect(bodyRect.right).toBeLessThanOrEqual(menuRect.left + 0.5);
      expect(photoRect.top).toBeGreaterThanOrEqual(bodyRect.bottom - 1);
      expect(menuRect.width).toBeGreaterThanOrEqual(28);
      expect(menuRect.height).toBeGreaterThanOrEqual(28);
      expect(pillRect.right).toBeLessThanOrEqual(bodyRect.right + 0.5);
      expect(textRect.right).toBeLessThanOrEqual(pillRect.right + 0.5);

      // Overflow `⋮` action menu stays inside card bounds at 360px
      menuToggle.click();
      const openMenu = await waitForShadow<HTMLElement>(card, '[data-entry-menu="long-tag-entry"]');
      await nextFrame(card);
      const openMenuRect = openMenu.getBoundingClientRect();
      expect(openMenuRect.left).toBeGreaterThanOrEqual(haCard.getBoundingClientRect().left - 0.5);
      expect(openMenuRect.right).toBeLessThanOrEqual(haCard.getBoundingClientRect().right + 0.5);
      assertZeroOverflow(haCard);
      menuToggle.click();
      await nextFrame(card);

      // Search placeholder mentions tags & 32-char filter/active chips do not overflow
      mustQuery<HTMLButtonElement>(root, '[data-toggle-search="true"]').click();
      const searchInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-journal-search="true"]',
      );
      expect(searchInput.placeholder.toLowerCase()).toContain("tags");
      const filterTagBtn = mustQuery<HTMLButtonElement>(root, `[data-filter-tag="${LONG_TAG_A}"]`);
      expect(filterTagBtn.querySelector(".kc-chip-truncate")).not.toBeNull();
      expect(filterTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().right + 0.5,
      );
      filterTagBtn.click();
      const activeTagChip = await waitForShadow<HTMLElement>(
        card,
        '[data-clear-tag-filter="true"]',
      );
      expect(activeTagChip.getBoundingClientRect().right).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().right + 0.5,
      );
      assertZeroOverflow(haCard);
      activeTagChip.click();
      await nextFrame(card);
    } finally {
      cleanup();
    }
  });

  it("enforces remove_tag_btn labels, aria-expanded edit toggles, picked-chip padding, and RTL logical CSS at 360px", async () => {
    const { card, wrapper, root, haCard, row, cleanup } = await mountResponsiveTagsJournal();
    try {
      // Composer custom-tag removal chip exposes remove_tag_btn and truncates cleanly
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      const moreTagsBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-toggle-composer-more-tags="true"]',
      );
      moreTagsBtn.click();
      const customInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-composer-custom-tag="true"]',
      );
      customInput.value = LONG_TAG_A;
      customInput.dispatchEvent(new Event("input"));
      await nextFrame(card);
      mustQuery<HTMLButtonElement>(root, '[data-composer-add-tag="true"]').click();
      const composerTagBtn = await waitForShadow<HTMLButtonElement>(
        card,
        `[data-journal-tag="${LONG_TAG_A}"]`,
      );
      await nextFrame(card);
      expect(composerTagBtn.getAttribute("aria-label")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(composerTagBtn.getAttribute("title")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(composerTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().right + 0.5,
      );
      assertZeroOverflow(haCard);
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      await nextFrame(card);

      // aria-expanded on [data-edit-entry] and [data-edit-toggle-photos], custom edit-tag labels,
      // .jr-picked-chip optical block padding, and RTL logical CSS
      const menuToggle = mustQuery<HTMLButtonElement>(
        row,
        '[data-entry-menu-toggle="long-tag-entry"]',
      );
      menuToggle.click();
      const editBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-edit-entry="long-tag-entry"]',
      );
      expect(editBtn.getAttribute("aria-expanded")).toBe("false");
      editBtn.click();
      await waitForShadow(card, '[data-edit-entry-form="long-tag-entry"]');
      await nextFrame(card);
      menuToggle.click();
      const editBtnOpen = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-edit-entry="long-tag-entry"]',
      );
      expect(editBtnOpen.getAttribute("aria-expanded")).toBe("true");
      menuToggle.click();
      await nextFrame(card);

      const editTagBtn = mustQuery<HTMLButtonElement>(root, `[data-edit-tag="${LONG_TAG_A}"]`);
      expect(editTagBtn.getAttribute("aria-label")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(editTagBtn.getAttribute("title")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(editTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().right + 0.5,
      );

      const togglePhotosBtn = mustQuery<HTMLButtonElement>(
        root,
        '[data-edit-toggle-photos="long-tag-entry"]',
      );
      expect(togglePhotosBtn.getAttribute("aria-expanded")).toBe("false");
      togglePhotosBtn.click();
      await waitForShadow(card, '[data-edit-photo-picker="long-tag-entry"]');
      await nextFrame(card);
      expect(togglePhotosBtn.getAttribute("aria-expanded")).toBe("true");

      const pickedChip = mustQuery<HTMLElement>(root, ".jr-picked-chip");
      const pickedStyleLtr = getComputedStyle(pickedChip);
      expect(pickedStyleLtr.paddingTop).toBe("4px");
      expect(pickedStyleLtr.paddingBottom).toBe("4px");
      expect(pickedStyleLtr.paddingLeft).toBe("4px");
      expect(pickedStyleLtr.paddingRight).toBe("6px");
      assertZeroOverflow(haCard);

      wrapper.dir = "rtl";
      await nextFrame(card);
      const pickedStyleRtl = getComputedStyle(pickedChip);
      expect(pickedStyleRtl.paddingRight).toBe("4px");
      expect(pickedStyleRtl.paddingLeft).toBe("6px");
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("renders inline timestamp+climate row, collapsible edit sections, and 8-entry mobile pagination at 360px", async () => {
    const timeline = Array.from({ length: 18 }, (_, idx) =>
      makeJournalTimelineItem({
        id: `journal-m-${idx + 1}`,
        entry_id: `m-${idx + 1}`,
        timestamp_utc: `2026-06-${String(18 - idx).padStart(2, "0")}T11:30:00+00:00`,
        run_day: 18 - idx,
        phase: "early_flower",
        phase_label: "Early Flower",
        tags: idx === 0 ? ["trichome_check"] : ["note"],
        tag_labels: idx === 0 ? ["Trichome Check"] : ["Note"],
        primary_tag: idx === 0 ? "trichome_check" : "note",
        primary_icon: idx === 0 ? "mdi:magnify" : "mdi:note-text-outline",
        title: idx === 0 ? "Trichome inspection" : undefined,
        content: idx === 0 ? "Detailed macro markdown note." : `Routine note ${idx + 1}`,
        trichome_reading: idx === 0 ? { clear_pct: 20, cloudy_pct: 70, amber_pct: 10 } : undefined,
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52.0,
        leaf_vpd_kpa: 1.28,
      }),
    );
    const payload = makeJournalPayload({ timeline });
    const { hass } = createMockHass({ payload, fetchWithAuth: fakeImageFetch });
    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Browser Tent", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(720, card);
    try {
      card.hass = hass;
      await waitForShadow(card, '[data-entry-id="m-1"]');
      await nextFrame(card);

      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      expect(root.querySelector("h2.kc-card-title")).not.toBeNull();
      expect(root.querySelector(".kc-icon-badge")).not.toBeNull();

      // Desktop starts at 15 entries and renders timestamp + climate on the same horizontal row
      expect(root.querySelectorAll(".jr-item").length).toBe(15);
      const firstRow = mustQuery<HTMLElement>(root, '[data-entry-id="m-1"]');
      const tsEl = mustQuery<HTMLElement>(firstRow, ".jr-item-ts");
      const climateEl = mustQuery<HTMLElement>(firstRow, ".jr-item-climate");
      expect(
        Math.abs(tsEl.getBoundingClientRect().top - climateEl.getBoundingClientRect().top),
      ).toBeLessThanOrEqual(3);
      expect(climateEl.getBoundingClientRect().left).toBeGreaterThan(
        tsEl.getBoundingClientRect().right - 1,
      );
      assertZeroOverflow(haCard);

      // Resizing to 360px mobile automatically narrows unexpanded initial pagination to 8 entries
      wrapper.style.width = "360px";
      await nextFrame(card);
      await nextFrame(card);
      expect(root.querySelectorAll(".jr-item").length).toBe(8);
      assertZeroOverflow(haCard);

      // Inline edit keeps title/content directly visible and trichome section collapsible at 360px
      const menuBtn = mustQuery<HTMLButtonElement>(firstRow, '[data-entry-menu-toggle="m-1"]');
      menuBtn.click();
      const editBtn = await waitForShadow<HTMLButtonElement>(card, '[data-edit-entry="m-1"]');
      editBtn.click();
      await waitForShadow(card, '[data-edit-entry-form="m-1"]');
      await nextFrame(card);

      expect(root.querySelector('[data-edit-title="m-1"]')).not.toBeNull();
      expect(root.querySelector('[data-edit-content="m-1"]')).not.toBeNull();
      expect(root.querySelector('[data-edit-toggle-body="m-1"]')).toBeNull();
      const triToggle = mustQuery<HTMLButtonElement>(root, '[data-edit-toggle-trichomes="m-1"]');
      expect(triToggle.getAttribute("aria-expanded")).toBe("true");
      expect(root.querySelector('[data-edit-tri="clear"]')).not.toBeNull();
      assertZeroOverflow(haCard);

      triToggle.click();
      await nextFrame(card);
      expect(triToggle.getAttribute("aria-expanded")).toBe("false");
      expect(root.querySelector('[data-edit-tri="clear"]')).toBeNull();
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("supports title + Markdown content workflows, headline fallbacks, inline edit, long-content clamping, and 360px LTR/RTL", async () => {
    const longMarkdown = [
      "### Canopy Audit",
      "- Day temp steady at **24.4 °C**",
      "- Relative humidity held at 52%",
      "- Leaf VPD measured at 1.24 kPa",
      "- Runoff EC 1.45 mS/cm and pH 5.9",
      "- Lower sucker branches pruned cleanly",
      "- No pests observed under 60x loupe",
      "- Next feed scheduled for tomorrow morning",
    ].join("\n");

    const payload = makeJournalPayload({
      entry_id: "e_browser_title_content",
      growbox: "Title Content Tent",
      status_entity_id: "sensor.tc_status",
      preset_tags: [
        { id: "training", label: "Training", icon: "mdi:content-cut" },
        { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      ],
      timeline: [
        makeJournalTimelineItem({
          id: "titled-md",
          entry_id: "titled-md",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 21,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 7,
          tags: ["training", "note"],
          tag_labels: ["Training", "Note"],
          primary_tag: "training",
          primary_icon: "mdi:content-cut",
          title: "Week 3 Defoliation",
          content: "### Steps\n- Cleared **lower** fan leaves",
        }),
        makeJournalTimelineItem({
          id: "untitled-tag",
          entry_id: "untitled-tag",
          timestamp_utc: "2026-06-14T12:00:00+00:00",
          run_day: 20,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 6,
          tags: ["note"],
          tag_labels: ["Note"],
          primary_tag: "note",
          primary_icon: "mdi:note-text-outline",
          content: "Quick untitled note.",
        }),
        makeJournalTimelineItem({
          id: "untitled-notags",
          entry_id: "untitled-notags",
          timestamp_utc: "2026-06-13T12:00:00+00:00",
          run_day: 19,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 5,
          tags: [],
          tag_labels: [],
          primary_tag: "",
          content: "Fallback to Day N headline.",
        }),
        makeJournalTimelineItem({
          id: "long-entry",
          entry_id: "long-entry",
          timestamp_utc: "2026-06-12T12:00:00+00:00",
          run_day: 18,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 4,
          tags: ["note"],
          tag_labels: ["Note"],
          primary_tag: "note",
          title: "Full Canopy Audit",
          content: longMarkdown,
        }),
      ],
    });

    const card = new KrautControlJournalCard();
    card.setConfig({ growbox: "Title Content Tent", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      const mock = createMockHass({
        payload,
        states: { "sensor.tc_status": { state: "optimal" } },
        fetchWithAuth: fakeImageFetch,
      });
      card.hass = mock.hass;
      const lastServiceCall = () => mock.wsCalls.filter((m) => m.type === "call_service").at(-1);

      await waitForShadow(card, '[data-entry-id="titled-md"]');
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      // 1) Titled entry shows explicit title + ALL tag pills + direct inline rendered Markdown (no toggle)
      const titledRow = mustQuery<HTMLElement>(root, '[data-entry-id="titled-md"]');
      expect(mustQuery<HTMLElement>(titledRow, ".jr-item-title").textContent?.trim()).toBe(
        "Week 3 Defoliation",
      );
      const titledPills = Array.from(titledRow.querySelectorAll(".jr-extra-tag-pill")).map((el) =>
        el.textContent?.trim(),
      );
      expect(titledPills).toEqual(["Training", "Note"]);
      const titledContent = mustQuery<HTMLElement>(titledRow, ".jr-item-content");
      expect(titledContent.querySelector("h4")?.textContent?.trim()).toBe("Steps");
      expect(titledContent.querySelector("ul li")?.textContent?.trim()).toBe(
        "Cleared lower fan leaves",
      );
      expect(titledContent.querySelector("strong")?.textContent?.trim()).toBe("lower");
      expect(titledContent.classList.contains("is-clamped")).toBe(false);
      expect(titledRow.querySelector("[data-toggle-content]")).toBeNull();
      expect(titledRow.querySelector("[data-toggle-body]")).toBeNull();

      // 2) Untitled entries fall back cleanly to primary tag label or Day N
      const untitledTagRow = mustQuery<HTMLElement>(root, '[data-entry-id="untitled-tag"]');
      expect(mustQuery<HTMLElement>(untitledTagRow, ".jr-item-title").textContent?.trim()).toBe(
        "Note",
      );
      expect(untitledTagRow.querySelectorAll(".jr-extra-tag-pill").length).toBe(0);

      const untitledNoTagsRow = mustQuery<HTMLElement>(root, '[data-entry-id="untitled-notags"]');
      expect(mustQuery<HTMLElement>(untitledNoTagsRow, ".jr-item-title").textContent?.trim()).toBe(
        "Day 19",
      );

      // 3) Long content clamps cleanly and expands/collapses via accessible Show more / Show less toggle
      const longRow = mustQuery<HTMLElement>(root, '[data-entry-id="long-entry"]');
      const longContentEl = mustQuery<HTMLElement>(longRow, ".jr-item-content");
      const toggleBtn = mustQuery<HTMLButtonElement>(longRow, '[data-toggle-content="long-entry"]');
      expect(longContentEl.classList.contains("is-clamped")).toBe(true);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
      expect(toggleBtn.getAttribute("aria-controls")).toBe(longContentEl.id);
      expect(toggleBtn.textContent?.trim()).toBe("Show more");
      expect(toggleBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      const clampedHeight = longContentEl.getBoundingClientRect().height;

      toggleBtn.click();
      await nextFrame(card);
      expect(longContentEl.classList.contains("is-clamped")).toBe(false);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
      expect(toggleBtn.textContent?.trim()).toBe("Show less");
      expect(longContentEl.getBoundingClientRect().height).toBeGreaterThan(clampedHeight);

      toggleBtn.click();
      await nextFrame(card);
      expect(longContentEl.classList.contains("is-clamped")).toBe(true);
      expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");

      // 4) Composer: submit titled + Markdown entry, untitled quick note, and title-only entry
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      const titleInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-composer-title="true"]',
      );
      const contentTa = mustQuery<HTMLTextAreaElement>(root, '[data-composer-content="true"]');
      expect(root.querySelector('[data-toggle-composer-body="true"]')).toBeNull();
      expect(root.querySelector(`label[for="${titleInput.id}"]`)).not.toBeNull();
      expect(root.querySelector(`label[for="${contentTa.id}"]`)).not.toBeNull();
      assertZeroOverflow(haCard);

      // 4a) Titled + Markdown content
      titleInput.value = "Canopy Check";
      titleInput.dispatchEvent(new Event("input"));
      contentTa.value = "**All good**\n- EC 1.4";
      contentTa.dispatchEvent(new Event("input"));
      await nextFrame(card);
      mustQuery<HTMLFormElement>(root, "form.jr-composer").dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await nextFrame(card);
      expect(lastServiceCall()).toEqual(
        expect.objectContaining({
          type: "call_service",
          domain: "kraut_control",
          service: "add_journal_entry",
          service_data: expect.objectContaining({
            title: "Canopy Check",
            content: "**All good**\n- EC 1.4",
          }),
        }),
      );

      // 4b) Title-only entry (empty content still enables submit)
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      const titleOnlyInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-composer-title="true"]',
      );
      titleOnlyInput.value = "Flushed reservoir";
      titleOnlyInput.dispatchEvent(new Event("input"));
      await nextFrame(card);
      const submitBtn = mustQuery<HTMLButtonElement>(
        root,
        'form.jr-composer button[type="submit"]',
      );
      expect(submitBtn.disabled).toBe(false);
      mustQuery<HTMLFormElement>(root, "form.jr-composer").dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await nextFrame(card);
      expect(lastServiceCall()).toEqual(
        expect.objectContaining({
          type: "call_service",
          domain: "kraut_control",
          service: "add_journal_entry",
          service_data: expect.objectContaining({
            title: "Flushed reservoir",
            content: "",
          }),
        }),
      );

      // 4c) Untitled quick note (no title sent, content sent cleanly)
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      const quickContentTa = await waitForShadow<HTMLTextAreaElement>(
        card,
        '[data-composer-content="true"]',
      );
      quickContentTa.value = "Quick untitled check.";
      quickContentTa.dispatchEvent(new Event("input"));
      await nextFrame(card);
      mustQuery<HTMLFormElement>(root, "form.jr-composer").dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await nextFrame(card);
      const quickCall = lastServiceCall();
      expect(quickCall).toEqual(
        expect.objectContaining({
          type: "call_service",
          domain: "kraut_control",
          service: "add_journal_entry",
          service_data: expect.objectContaining({
            content: "Quick untitled check.",
          }),
        }),
      );
      expect(
        (quickCall?.service_data as Record<string, unknown> | undefined)?.title,
      ).toBeUndefined();

      // 5) Inline edit: clear title (sends title: null) and update content
      mustQuery<HTMLButtonElement>(titledRow, '[data-entry-menu-toggle="titled-md"]').click();
      const editBtn = await waitForShadow<HTMLButtonElement>(card, '[data-edit-entry="titled-md"]');
      editBtn.click();
      const editTitleInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-edit-title="titled-md"]',
      );
      const editContentTa = mustQuery<HTMLTextAreaElement>(root, '[data-edit-content="titled-md"]');
      expect(editTitleInput.value).toBe("Week 3 Defoliation");
      expect(editContentTa.value).toBe("### Steps\n- Cleared **lower** fan leaves");
      assertZeroOverflow(haCard);

      editTitleInput.value = "";
      editTitleInput.dispatchEvent(new Event("input"));
      editContentTa.value = "Updated inline markdown content.";
      editContentTa.dispatchEvent(new Event("input"));
      await nextFrame(card);
      mustQuery<HTMLFormElement>(root, '[data-edit-entry-form="titled-md"]').dispatchEvent(
        new Event("submit", { cancelable: true }),
      );
      await nextFrame(card);
      expect(mock.serviceCalls.at(-1)).toEqual(
        expect.objectContaining({
          domain: "kraut_control",
          service: "update_journal_entry",
          serviceData: expect.objectContaining({
            entry_id: "titled-md",
            title: null,
            content: "Updated inline markdown content.",
          }),
        }),
      );

      // 6) RTL + 360px zero overflow on composer + timeline
      mustQuery<HTMLButtonElement>(root, '[data-toggle-composer="true"]').click();
      await waitForShadow(card, '[data-composer-title="true"]');
      wrapper.dir = "rtl";
      await nextFrame(card);
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });
});

describe("kraut-control-camera-card & native <dialog> Media Lightbox", () => {
  it("fits 360px/412px with zero overflow, fixed 16:9 stage, compare view, and dark guard", async () => {
    const payload = makeCameraPayload({
      entry_id: "e_browser_cam",
      growbox: "Camera Tent",
      status_entity_id: "sensor.camera_tent_status",
      phase_entity_id: "select.camera_tent_phase",
      field_guide_path: "/kraut-control/field-guide",
      run_id: "run_001",
      is_lights_on: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period_flowering",
      cameras: [
        makeCameraItem({
          entity_id: "camera.cam_top",
          snapshot_count: 142,
          timelapse_url: "/api/kraut_control/snapshots/e_browser_cam/tl.gif",
          timelapse_generate_url: "/api/kraut_control/snapshots/e_browser_cam/tl.gif",
          recent_snapshots: [1, 2, 3, 4, 5, 6].map((idx) =>
            makeCameraSnapshotItem({
              entry_id: `cam-snap-${idx}`,
              captured_at: `2026-05-${21 - idx}T12:00:00+00:00`,
              file_path: `snaps/top_${idx}.jpg`,
              image_url: `/api/kraut_control/snapshots/e_browser_cam/top_${idx}.jpg`,
              run_day: 35 - idx,
              camera_id: "camera.cam_top",
              note: idx === 1 ? "Frosty top colas" : null,
              starred: idx === 1,
            }),
          ),
          compare_snapshot: makeCameraSnapshotItem({
            entry_id: "cam-snap-old",
            captured_at: "2026-05-13T12:00:00+00:00",
            file_path: "snaps/top_old.jpg",
            image_url: "/api/kraut_control/snapshots/e_browser_cam/top_old.jpg",
            run_day: 27,
            phase: "stretch",
            phase_label: "Stretch",
            phase_day: 10,
            canopy_temp_c: 25.0,
            canopy_rh_pct: 58,
            leaf_vpd_kpa: 1.05,
            camera_id: "camera.cam_top",
          }),
        }),
        makeCameraItem({
          entity_id: "camera.cam_side",
          label: "Side Canopy",
          snapshot_count: 18,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          recent_snapshots: [],
          compare_snapshot: null,
          compare_days_apart: null,
        }),
      ],
    });

    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "Camera Tent", journal_path: "camera_tent-journal", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: {
          "camera.cam_top": {
            state: "idle",
            attributes: { entity_picture: "/docs/images/logo-banner.svg" },
          },
          "camera.cam_side": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.cam_side" },
          },
          "sensor.camera_tent_status": { state: "optimal" },
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;

      const stage = await waitForShadow<HTMLElement>(card, '[data-camera-stage="dark-protected"]');
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      const diagBtn = mustQuery<HTMLButtonElement>(
        root,
        '.kc-card-header [data-action="open-diagnostics"]',
      );
      expect(diagBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(root.querySelector('.cam-meta-row [data-action="open-diagnostics"]')).toBeNull();
      expect(root.querySelector('.cam-actions [data-action="open-diagnostics"]')).toBeNull();
      const headerBadge = mustQuery<HTMLElement>(root, ".kc-card-header .kc-icon-badge");
      expect(Math.round(headerBadge.getBoundingClientRect().width)).toBe(36);
      expect(Math.round(headerBadge.getBoundingClientRect().height)).toBe(36);
      expect(root.querySelector(".kc-card-header h2.kc-card-title")).not.toBeNull();

      const stageRect = stage.getBoundingClientRect();
      expect(stageRect.width).toBeGreaterThan(280);
      expect(stageRect.height).toBeGreaterThan(150);
      expect(Math.abs(stageRect.width / stageRect.height - 16 / 9)).toBeLessThan(0.15);
      expect(root.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();

      const checkTooltipClearance = (widthLabel: string) => {
        assertTooltipClearance(`camera@${widthLabel}`, root, 1);
        const tipHost = mustQuery<HTMLElement>(root, ".cam-action-group kc-tooltip");
        assertTooltipNoOverlap(
          tipHost,
          mustQuery<HTMLElement>(root, '[data-action="capture-snapshot"]'),
          `camera@${widthLabel} capture-snapshot`,
        );
        assertTooltipNoOverlap(
          tipHost,
          mustQuery<HTMLElement>(root, '[data-action="toggle-compare"]'),
          `camera@${widthLabel} toggle-compare`,
        );
      };
      checkTooltipClearance("360px");

      // Multi-camera tabs switch cleanly with zero overflow while preserving 16:9 stage
      const camTabs = mustQuery<HTMLElement>(root, '[data-camera-tabs="true"]');
      const sideCamTab = mustQuery<HTMLButtonElement>(
        camTabs,
        '[data-camera-tab="camera.cam_side"]',
      );
      sideCamTab.click();
      await nextFrame(card);
      expect(sideCamTab.getAttribute("aria-selected")).toBe("true");
      assertZeroOverflow(haCard);
      const topCamTab = mustQuery<HTMLButtonElement>(camTabs, '[data-camera-tab="camera.cam_top"]');
      topCamTab.click();
      await nextFrame(card);
      expect(topCamTab.getAttribute("aria-selected")).toBe("true");

      const stageHeightBeforeCompare = stageRect.height;
      // In live mode during guarded flowering dark period, fullscreen more-info button stays strictly disabled.
      const liveFsBtn = mustQuery<HTMLButtonElement>(root, '[data-action="open-more-info"]');
      expect(liveFsBtn.disabled).toBe(true);

      let moreInfoDispatched = false;
      card.addEventListener("hass-more-info", () => {
        moreInfoDispatched = true;
      });

      mustQuery<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
      const compareEl = await waitForShadow<HTMLElement>(card, '[data-camera-compare="true"]');
      await nextFrame(card);
      expect(
        Math.abs(compareEl.getBoundingClientRect().height - stageHeightBeforeCompare),
      ).toBeLessThanOrEqual(1);
      assertZeroOverflow(haCard);

      // In 7-day compare mode during guarded flowering dark period, top-corner maximize opens stored snapshots in lightbox.
      const compareEnlargeBtn = mustQuery<HTMLButtonElement>(
        root,
        '[data-action="open-compare-lightbox"]',
      );
      expect(compareEnlargeBtn.disabled).toBe(false);
      compareEnlargeBtn.click();
      const cmpLb = await waitForShadow<HTMLDialogElement>(
        card,
        'dialog.kc-lightbox-dialog[data-camera-lightbox="true"]',
      );
      await nextFrame(card);
      expect(moreInfoDispatched).toBe(false);
      expect(cmpLb.querySelector("h2#cam-lb-title")?.textContent?.trim()).toContain("Day 27");
      expect(cmpLb.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe("1 / 2");
      mustQuery<HTMLButtonElement>(cmpLb, '[data-lightbox-next="true"]').click();
      await nextFrame(card);
      expect(cmpLb.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe("2 / 2");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-camera-lightbox="true"]')).toBeNull();
      expect(root.activeElement).toBe(compareEnlargeBtn);

      // Clicking a comparison pane directly also opens that stored snapshot in the lightbox.
      const latestComparePane = mustQuery<HTMLButtonElement>(
        compareEl,
        'button[data-compare-side="latest"]',
      );
      latestComparePane.focus();
      latestComparePane.click();
      const paneLb = await waitForShadow<HTMLDialogElement>(
        card,
        'dialog.kc-lightbox-dialog[data-camera-lightbox="true"]',
      );
      await nextFrame(card);
      expect(moreInfoDispatched).toBe(false);
      expect(paneLb.querySelector(".kc-lb-nav .kc-tabular")?.textContent?.trim()).toBe("2 / 2");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-camera-lightbox="true"]')).toBeNull();
      expect(root.activeElement).toBe(latestComparePane);

      // 320px reflow check (WCAG 2.2 SC 1.4.10)
      wrapper.style.width = "320px";
      await nextFrame(card);
      assertZeroOverflow(haCard);

      wrapper.style.width = "412px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      checkTooltipClearance("412px");

      wrapper.style.width = "512px";
      await nextFrame(card);
      const actionBtns = Array.from(root.querySelectorAll<HTMLElement>(".cam-actions button"));
      expect(actionBtns.length).toBeGreaterThanOrEqual(4);
      const firstBtnTop = actionBtns[0].getBoundingClientRect().top;
      for (const btn of actionBtns) {
        expect(Math.abs(btn.getBoundingClientRect().top - firstBtnTop)).toBeLessThanOrEqual(2);
      }

      const stripBtn = mustQuery<HTMLButtonElement>(
        root,
        'ul.cam-strip > li > button[data-strip-index="0"]',
      );
      expect(stripBtn.getAttribute("role")).toBeNull();
      stripBtn.focus();
      stripBtn.click();
      const lb = await waitForShadow<HTMLElement>(card, '[data-camera-lightbox="true"]');
      await nextFrame(card);
      expect(lb.querySelector("h2.kc-lb-title")).not.toBeNull();
      expect(lb.textContent ?? "").toContain("Frosty top colas");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(root.querySelector('[data-camera-lightbox="true"]')).toBeNull();
      expect(root.activeElement).toBe(stripBtn);
    } finally {
      cleanup();
    }
  });

  it("balances starred 5-photo strip with 0px star/day badge overlap, stage fullscreen pin, RTL logical pin, and symmetrical 2x2 actions grid at <=440px", async () => {
    const snaps = Array.from({ length: 5 }, (_, idx) =>
      makeCameraSnapshotItem({
        entry_id: `snap-${idx}`,
        file_path: `snapshots/t1/run_001/s${idx}.jpg`,
        image_url: `/api/kraut_control/snapshots/e_cam_5/s${idx}.jpg`,
        captured_at: `2026-06-15T1${idx}:00:00+00:00`,
        run_day: 20 + idx,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 5 + idx,
        canopy_temp_c: 24.5,
        canopy_rh_pct: 55.0,
        leaf_vpd_kpa: 1.2,
        camera_id: "camera.cam_5",
        camera_label: "Canopy",
        starred: true,
        exclude_from_timelapse: false,
        note: `Snap ${idx + 1}`,
      }),
    );
    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "5-Snap Tent", journal_path: "tent-journal", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload: makeCameraPayload({
          growbox: "5-Snap Tent",
          cameras: [
            makeCameraItem({
              entity_id: "camera.cam_5",
              label: "Canopy",
              snapshot_count: 5,
              has_timelapse: true,
              timelapse_url: "/api/kraut_control/timelapse/e1/cam.mp4",
              recent_snapshots: snaps,
              compare_snapshot: snaps[0],
              compare_days_apart: 4,
            }),
          ],
        }),
        states: {
          "camera.cam_5": {
            state: "idle",
            attributes: { entity_picture: "/docs/images/logo-banner.svg" },
          },
          "sensor.flower_tent_status": { state: "optimal" },
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;
      await waitForShadow(card, "ul.cam-strip");
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");

      for (const width of [360, 412, 440]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);

        // Single-row 5-thumbnail strip with 0px overlap between .cam-thumb-star and .cam-thumb-day
        const thumbs = Array.from(root.querySelectorAll<HTMLElement>(".cam-thumb-btn"));
        expect(thumbs.length).toBe(5);
        const firstThumbTop = thumbs[0].getBoundingClientRect().top;
        for (const t of thumbs) {
          expect(Math.abs(t.getBoundingClientRect().top - firstThumbTop)).toBeLessThanOrEqual(2);
          const star = mustQuery<HTMLElement>(t, ".cam-thumb-star");
          const day = mustQuery<HTMLElement>(t, ".cam-thumb-day");
          expect(
            rectsOverlap(star.getBoundingClientRect(), day.getBoundingClientRect(), 0),
            `camera strip @ ${width}px: .cam-thumb-star overlaps .cam-thumb-day`,
          ).toBe(false);
        }

        // .cam-fullscreen-btn sits cleanly inside .cam-stage-wrap (not inside .cam-actions)
        const stageWrap = mustQuery<HTMLElement>(root, ".cam-stage-wrap");
        const fsBtn = mustQuery<HTMLElement>(stageWrap, ".cam-fullscreen-btn");
        expect(root.querySelector(".cam-actions .cam-fullscreen-btn")).toBeNull();
        const wrapRect = stageWrap.getBoundingClientRect();
        const fsRect = fsBtn.getBoundingClientRect();
        expect(fsRect.left).toBeGreaterThanOrEqual(wrapRect.left - 0.5);
        expect(fsRect.right).toBeLessThanOrEqual(wrapRect.right + 0.5);
        expect(fsRect.top).toBeGreaterThanOrEqual(wrapRect.top - 0.5);
        expect(fsRect.bottom).toBeLessThanOrEqual(wrapRect.bottom + 0.5);

        // .cam-actions forms a symmetrical 2x2 grid at <= 440px
        const actions = mustQuery<HTMLElement>(root, ".cam-actions");
        expect(getComputedStyle(actions).display).toBe("grid");
        expect(gridColumnCount(actions)).toBe(2);
        const actionItems = Array.from(actions.children).filter(
          (el): el is HTMLElement => el instanceof HTMLElement,
        );
        expect(actionItems.length).toBe(4);
        const [r0c0, r0c1, r1c0, r1c1] = actionItems.map((el) => el.getBoundingClientRect());
        expect(Math.abs(r0c0.top - r0c1.top)).toBeLessThanOrEqual(2);
        expect(Math.abs(r1c0.top - r1c1.top)).toBeLessThanOrEqual(2);
        expect(r1c0.top).toBeGreaterThanOrEqual(r0c0.bottom - 1);
        expect(Math.abs(r0c0.width - r0c1.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(r1c0.width - r1c1.width)).toBeLessThanOrEqual(2);
      }

      // RTL mirrors logical inset-inline-end pinning on .cam-fullscreen-btn without horizontal overflow
      wrapper.style.width = "360px";
      wrapper.dir = "rtl";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const stageWrapRtl = mustQuery<HTMLElement>(root, ".cam-stage-wrap");
      const fsRectRtl = mustQuery<HTMLElement>(
        stageWrapRtl,
        ".cam-fullscreen-btn",
      ).getBoundingClientRect();
      const wrapRectRtl = stageWrapRtl.getBoundingClientRect();
      expect(fsRectRtl.left).toBeLessThanOrEqual(wrapRectRtl.left + 16);
      expect(fsRectRtl.left).toBeGreaterThanOrEqual(wrapRectRtl.left - 0.5);
    } finally {
      cleanup();
    }
  });

  it("enforces >=24px overlay/toast-link targets and zero overflow with long custom phase names at 360px", async () => {
    const payload = makeCameraPayload({
      entry_id: "e_browser_cam_targets",
      growbox: "Camera Tent",
      status_entity_id: "sensor.camera_tent_status",
      phase_entity_id: undefined,
      run_id: "run_001",
      run_day: 95,
      phase: "late_flower",
      phase_label: "Ultra Long Custom Hydroponic Late Flower Ripening Recipe Name",
      is_lights_on: false,
      dark_period_light_leak_guard: false,
      can_capture_snapshot_now: false,
      capture_block_reason: "dark_period",
      timelapse_enabled: false,
      cameras: [
        makeCameraItem({
          entity_id: "camera.cam_top",
          label: "Canopy Primary Camera",
          snapshot_count: 2,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          recent_snapshots: [],
          compare_snapshot: null,
          compare_days_apart: null,
        }),
      ],
    });

    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "Camera Tent", journal_path: "camera_tent-journal", language: "en" });
    const { cleanup } = mountInWrapper(360, card);
    try {
      const mock = createMockHass({
        subscribe: true,
        payload,
        states: {
          "camera.cam_top": {
            state: "idle",
            attributes: { entity_picture: "/docs/images/logo-banner.svg" },
          },
          "sensor.camera_tent_status": { state: "optimal" },
        },
        fetchWithAuth: fakeImageFetch,
      });
      card.hass = mock.hass;

      const optInBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-action="opt-in-dark-live"]',
      );
      await nextFrame(card);
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");
      assertZeroOverflow(haCard);

      optInBtn.click();
      const hideBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-action="hide-dark-live"]',
      );
      await nextFrame(card);
      expect(hideBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

      // Lights resume: capture unlocks and clicking snapshot renders the journal link toast.
      mock.pushEvent({
        ...payload,
        is_lights_on: true,
        can_capture_snapshot_now: true,
        capture_block_reason: null,
      });
      await nextFrame(card);
      mustQuery<HTMLButtonElement>(root, '[data-action="capture-snapshot"]').click();
      const toastLink = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-toast-open-journal="true"]',
      );
      await nextFrame(card);
      expect(toastLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      assertZeroOverflow(haCard);
    } finally {
      cleanup();
    }
  });

  it("keeps snapshot confirmation toast 0px clear of live stage, fullscreen button, compare maximize button, and compare captions at 360px and 1280px", async () => {
    const payload = makeCameraPayload({
      entry_id: "e_browser_cam_toast_overlap",
      growbox: "Toast Tent",
      status_entity_id: "sensor.toast_tent_status",
      phase_entity_id: undefined,
      field_guide_path: "/kraut-control/field-guide",
      is_lights_on: true,
      can_capture_snapshot_now: true,
      capture_block_reason: null,
      cameras: [
        makeCameraItem({
          entity_id: "camera.toast_cam",
          label: "Tent camera",
          snapshot_count: 14,
          recent_snapshots: [
            makeCameraSnapshotItem({
              entry_id: "t-latest",
              file_path: "snaps/latest.jpg",
              image_url: "/api/kraut_control/snapshots/e_toast/latest.jpg",
              run_day: 34,
              camera_id: "camera.toast_cam",
            }),
          ],
          compare_snapshot: makeCameraSnapshotItem({
            entry_id: "t-earlier",
            file_path: "snaps/earlier.jpg",
            image_url: "/api/kraut_control/snapshots/e_toast/earlier.jpg",
            run_day: 27,
            camera_id: "camera.toast_cam",
          }),
          compare_days_apart: 7,
        }),
      ],
    });

    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "Toast Tent", journal_path: "toast-journal", language: "en" });
    const { wrapper, cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: {
          "camera.toast_cam": {
            state: "idle",
            attributes: { entity_picture: "/docs/images/logo-banner.svg" },
          },
          "sensor.toast_tent_status": { state: "optimal" },
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;

      const captureBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-action="capture-snapshot"]',
      );
      await nextFrame(card);
      captureBtn.click();
      const toastEl = await waitForShadow<HTMLElement>(card, '[data-camera-toast="ok"]');
      const root = mustShadow(card);
      const haCard = mustQuery<HTMLElement>(root, "ha-card");

      for (const widthPx of [360, 1280]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);

        // Live mode: toast must not overlap stage or bottom-end fullscreen button.
        const liveToastRect = toastEl.getBoundingClientRect();
        const liveStageRect = mustQuery<HTMLElement>(root, ".cam-stage").getBoundingClientRect();
        const liveFsRect = mustQuery<HTMLElement>(
          root,
          '[data-action="open-more-info"]',
        ).getBoundingClientRect();
        expect(liveToastRect.height).toBeGreaterThan(20);
        expect(
          rectsOverlap(liveToastRect, liveStageRect, 0),
          `live@${widthPx}px: toast overlaps .cam-stage`,
        ).toBe(false);
        expect(
          rectsOverlap(liveToastRect, liveFsRect, 0),
          `live@${widthPx}px: toast overlaps live fullscreen button`,
        ).toBe(false);

        // 7-day compare mode: toast must not overlap compare grid, top-end enlarge button, or compare captions.
        mustQuery<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
        await waitForShadow(card, '[data-camera-compare="true"]');
        await nextFrame(card);
        assertZeroOverflow(haCard);

        const cmpToastRect = toastEl.getBoundingClientRect();
        const cmpGridRect = mustQuery<HTMLElement>(
          root,
          '[data-camera-compare="true"]',
        ).getBoundingClientRect();
        const cmpMaxRect = mustQuery<HTMLElement>(
          root,
          '[data-action="open-compare-lightbox"]',
        ).getBoundingClientRect();
        expect(
          rectsOverlap(cmpToastRect, cmpGridRect, 0),
          `compare@${widthPx}px: toast overlaps compare grid`,
        ).toBe(false);
        expect(
          rectsOverlap(cmpToastRect, cmpMaxRect, 0),
          `compare@${widthPx}px: toast overlaps compare maximize button`,
        ).toBe(false);
        for (const caption of root.querySelectorAll<HTMLElement>(".cam-compare-caption")) {
          expect(
            rectsOverlap(cmpToastRect, caption.getBoundingClientRect(), 0),
            `compare@${widthPx}px: toast overlaps .cam-compare-caption`,
          ).toBe(false);
        }

        // Return to live mode for the next viewport width check.
        mustQuery<HTMLButtonElement>(root, '[data-action="toggle-compare"]').click();
        await waitForShadow(card, ".cam-stage");
        await nextFrame(card);
      }
    } finally {
      cleanup();
    }
  });

  it("opens native <dialog> Media Lightbox via showModal() with keyboard nav and Escape/backdrop dismiss", async () => {
    const run = makeJournalRunSummary({
      run_id: "run-lb",
      run_name: "Lightbox Run",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      total_days: 10,
      flower_days: 3,
      total_energy_kwh: 12.0,
      average_stability_score: 96,
      journal_count: 0,
      export_zip_url: undefined,
    });
    const journalPayload = makeJournalPayload({
      entry_id: "e_lb",
      growbox: "Lightbox Tent",
      status_entity_id: "sensor.lb_status",
      phase_entity_id: undefined,
      runs: [run],
      selected_run: { ...run },
      phases: [
        {
          phase: "early_flower",
          phase_label: "Early Flower",
          started_at: "2026-06-01T08:00:00+00:00",
          ended_at: null,
          duration_days: 10,
        },
      ],
      snapshots: [
        makeJournalSnapshotItem({
          entry_id: "lb-1",
          captured_at: "2026-06-10T12:00:00+00:00",
          file_path: "snaps/lb_1.jpg",
          image_url: "/api/kraut_control/snapshots/e_lb/lb_1.jpg",
          run_day: 10,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 3,
          slot_key: "noon",
          canopy_temp_c: 24.4,
          canopy_rh_pct: 52,
          leaf_vpd_kpa: 1.24,
          note: "First frame note",
        }),
        makeJournalSnapshotItem({
          entry_id: "lb-2",
          captured_at: "2026-06-09T12:00:00+00:00",
          file_path: "snaps/lb_2.jpg",
          image_url: "/api/kraut_control/snapshots/e_lb/lb_2.jpg",
          run_day: 9,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 2,
          slot_key: "noon",
          canopy_temp_c: 24.2,
          canopy_rh_pct: 53,
          leaf_vpd_kpa: 1.2,
          note: "Second frame note",
        }),
      ],
      timeline: [],
      preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
    });

    const cameraPayload = makeCameraPayload({
      entry_id: "e_lb",
      growbox: "Lightbox Tent",
      status_entity_id: "sensor.lb_status",
      phase_entity_id: undefined,
      run_id: "run-lb",
      run_day: 10,
      timelapse_enabled: false,
      cameras: [
        makeCameraItem({
          entity_id: "camera.lb_cam",
          label: "Main Cam",
          snapshot_count: 2,
          last_captured_at: "2026-06-10T12:00:00+00:00",
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          compare_snapshot: null,
          compare_days_apart: null,
          recent_snapshots: [
            makeCameraSnapshotItem({
              entry_id: "cam-lb-1",
              captured_at: "2026-06-10T12:00:00+00:00",
              file_path: "snaps/lb_1.jpg",
              image_url: "/api/kraut_control/snapshots/e_lb/lb_1.jpg",
              run_day: 10,
              phase_day: 3,
              canopy_temp_c: 24.4,
              canopy_rh_pct: 52,
              leaf_vpd_kpa: 1.24,
              camera_id: "camera.lb_cam",
              camera_label: "Main Cam",
              note: "Camera snap alpha",
            }),
            makeCameraSnapshotItem({
              entry_id: "cam-lb-2",
              captured_at: "2026-06-09T12:00:00+00:00",
              file_path: "snaps/lb_2.jpg",
              image_url: "/api/kraut_control/snapshots/e_lb/lb_2.jpg",
              run_day: 9,
              phase_day: 2,
              canopy_temp_c: 24.2,
              canopy_rh_pct: 53,
              leaf_vpd_kpa: 1.2,
              camera_id: "camera.lb_cam",
              camera_label: "Main Cam",
              note: "Camera snap beta",
            }),
          ],
        }),
      ],
    });

    const journalCard = new KrautControlJournalCard();
    journalCard.setConfig({ growbox: "Lightbox Tent", language: "en" });
    const mountedJournal = mountInWrapper(360, journalCard);

    const cameraCard = new KrautControlCameraCard();
    cameraCard.setConfig({ growbox: "Lightbox Tent", language: "en" });
    const mountedCamera = mountInWrapper(360, cameraCard);

    try {
      journalCard.hass = createMockHass({
        payload: journalPayload,
        states: { "sensor.lb_status": { state: "optimal" } },
        fetchWithAuth: fakeImageFetch,
      }).hass;
      await waitForShadow(journalCard, 'button[data-filter="photos"]');
      const jrRoot = mustShadow(journalCard);
      mustQuery<HTMLButtonElement>(jrRoot, 'button[data-filter="photos"]').click();
      const firstPhoto = await waitForShadow<HTMLButtonElement>(journalCard, ".jr-photo-card");
      firstPhoto.focus();
      firstPhoto.click();

      const jrDialog = await waitForShadow<HTMLDialogElement>(
        journalCard,
        "dialog.kc-lightbox-dialog",
      );
      await nextFrame(journalCard);
      expect(jrDialog instanceof HTMLDialogElement).toBe(true);
      expect(jrDialog.open).toBe(true);
      expect(jrDialog.matches(":modal")).toBe(true);
      expect(jrDialog.textContent ?? "").toContain("2 / 2");
      assertZeroOverflow(jrDialog);

      // Arrow keys inside editable caption input must not step lightbox slides
      const noteInput = mustQuery<HTMLInputElement>(jrDialog, '[data-lightbox-note-input="true"]');
      noteInput.focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      await nextFrame(journalCard);
      expect(jrDialog.textContent ?? "").toContain("2 / 2");

      mustQuery<HTMLButtonElement>(jrDialog, '[data-close-lightbox="true"]').focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      await nextFrame(journalCard);
      expect(jrDialog.textContent ?? "").toContain("1 / 2");

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      await nextFrame(journalCard);
      expect(jrDialog.textContent ?? "").toContain("2 / 2");

      // RTL mirrors nav chevrons and keeps lightbox zero-overflow
      mountedJournal.wrapper.dir = "rtl";
      await nextFrame(journalCard);
      const navIcon = mustQuery<HTMLElement>(jrDialog, ".kc-lb-nav ha-icon");
      expect(getComputedStyle(navIcon).scale).toBe("-1 1");
      assertZeroOverflow(jrDialog);
      mountedJournal.wrapper.dir = "ltr";

      jrDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      await nextFrame(journalCard);
      expect(jrRoot.querySelector("dialog.kc-lightbox-dialog")).toBeNull();
      expect(jrRoot.activeElement).toBe(firstPhoto);

      cameraCard.hass = createMockHass({
        payload: cameraPayload,
        states: {
          "sensor.lb_status": { state: "optimal" },
          "camera.lb_cam": { state: "idle", attributes: { entity_picture: "/api/camera_proxy/c" } },
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;
      const camRoot = mustShadow(cameraCard);
      const stripBtn = await waitForShadow<HTMLButtonElement>(cameraCard, '[data-strip-index="0"]');
      stripBtn.focus();
      stripBtn.click();
      const camDialog = await waitForShadow<HTMLDialogElement>(
        cameraCard,
        'dialog.kc-lightbox-dialog[data-camera-lightbox="true"]',
      );
      await nextFrame(cameraCard);
      expect(camDialog instanceof HTMLDialogElement).toBe(true);
      expect(camDialog.open).toBe(true);
      expect(camDialog.matches(":modal")).toBe(true);
      expect(camDialog.textContent ?? "").toContain("Camera snap alpha");
      assertZeroOverflow(camDialog);

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      await nextFrame(cameraCard);
      expect(camDialog.textContent ?? "").toContain("Camera snap beta");

      // Text-selection drag starting inside dialog surface and ending on backdrop must NOT dismiss
      const titleEl = mustQuery<HTMLElement>(camDialog, "h2.kc-lb-title");
      titleEl.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      camDialog.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 2, clientY: 2 }));
      await nextFrame(cameraCard);
      expect(camRoot.querySelector("dialog.kc-lightbox-dialog")).toBe(camDialog);

      // Click inside the dialog's bounding box (e.g. border) must NOT dismiss
      const camRect = camDialog.getBoundingClientRect();
      const insideX = Math.round(camRect.left + 2);
      const insideY = Math.round(camRect.top + 2);
      camDialog.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: insideX,
          clientY: insideY,
        }),
      );
      camDialog.dispatchEvent(
        new MouseEvent("click", { bubbles: true, clientX: insideX, clientY: insideY }),
      );
      await nextFrame(cameraCard);
      expect(camRoot.querySelector("dialog.kc-lightbox-dialog")).toBe(camDialog);

      // Genuine backdrop click outside dialog bounds dismisses and restores trigger focus
      const outsideX = Math.max(0, Math.floor(camRect.left - 4));
      const outsideY = Math.max(0, Math.floor(camRect.top - 4));
      camDialog.dispatchEvent(
        new MouseEvent("mousedown", {
          bubbles: true,
          button: 0,
          clientX: outsideX,
          clientY: outsideY,
        }),
      );
      camDialog.dispatchEvent(
        new MouseEvent("click", { bubbles: true, clientX: outsideX, clientY: outsideY }),
      );
      await nextFrame(cameraCard);
      expect(camRoot.querySelector("dialog.kc-lightbox-dialog")).toBeNull();
      expect(camRoot.activeElement).toBe(stripBtn);
    } finally {
      mountedJournal.cleanup();
      mountedCamera.cleanup();
    }
  });

  it("renders accessible lightbox media error state and recovers to decoded <img> on Retry", async () => {
    let failFetch = true;
    const flakyImageFetch = async () => {
      if (failFetch) {
        return new Response("upstream error", { status: 500 });
      }
      return fakeImageFetch();
    };

    const payload = makeCameraPayload({
      entry_id: "e_lb_retry",
      growbox: "Retry Tent",
      status_entity_id: "sensor.retry_status",
      phase_entity_id: undefined,
      run_id: "run-retry",
      run_day: 12,
      timelapse_enabled: false,
      cameras: [
        makeCameraItem({
          entity_id: "camera.retry_cam",
          label: "Retry Cam",
          snapshot_count: 1,
          has_timelapse: false,
          timelapse_url: null,
          timelapse_generate_url: null,
          compare_snapshot: null,
          compare_days_apart: null,
          recent_snapshots: [
            makeCameraSnapshotItem({
              entry_id: "retry-snap-1",
              captured_at: "2026-06-12T12:00:00+00:00",
              file_path: "snaps/retry_1.jpg",
              image_url: "/api/kraut_control/snapshots/e_lb_retry/retry_1.jpg",
              run_day: 12,
              camera_id: "camera.retry_cam",
              camera_label: "Retry Cam",
              note: "Retry test frame",
            }),
          ],
        }),
      ],
    });

    applyHaTheme(true);
    const card = new KrautControlCameraCard();
    card.setConfig({ growbox: "Retry Tent", language: "en" });
    const { cleanup } = mountInWrapper(360, card);
    try {
      card.hass = createMockHass({
        payload,
        states: {
          "sensor.retry_status": { state: "optimal" },
          "camera.retry_cam": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.retry_cam" },
          },
        },
        fetchWithAuth: flakyImageFetch,
      }).hass;

      const stripBtn = await waitForShadow<HTMLButtonElement>(card, '[data-strip-index="0"]');
      stripBtn.click();
      const dialog = await waitForShadow<HTMLDialogElement>(
        card,
        'dialog.kc-lightbox-dialog[data-camera-lightbox="true"]',
      );
      const retryBtn = await waitForShadow<HTMLButtonElement>(card, '[data-lightbox-retry="true"]');
      await nextFrame(card);
      expect(dialog.querySelector('[data-lightbox-error="true"]')).not.toBeNull();
      expect(retryBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      assertZeroOverflow(dialog);

      // Next fetch succeeds: clicking Retry clears error and decodes the 1x1 PNG blob URL.
      failFetch = false;
      retryBtn.click();
      const img = await waitForShadow<HTMLImageElement>(card, ".kc-lb-stage img");
      await img.decode();
      await nextFrame(card);
      expect(img.src).toMatch(/^blob:/);
      expect(img.naturalWidth).toBe(1);
      expect(dialog.querySelector('[data-lightbox-error="true"]')).toBeNull();
      assertZeroOverflow(dialog);
    } finally {
      cleanup();
    }
  });
});
