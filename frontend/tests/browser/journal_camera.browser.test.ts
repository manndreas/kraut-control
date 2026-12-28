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
  assertZeroOverflow,
  mountInWrapper,
  nextFrame,
  rectsOverlap,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const fakeImageFetch = async () =>
  new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 });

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
          text: "Canopy looks healthy in real Chromium.",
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

      const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
      expect(haCard).not.toBeNull();
      expect(getComputedStyle(haCard!).display).toBe("block");
      expect(getComputedStyle(haCard!).overflow).toBe("visible");
      const cardRect = card.getBoundingClientRect();
      expect(cardRect.width).toBeGreaterThanOrEqual(700);
      expect(cardRect.height).toBeGreaterThan(100);
      expect(card.shadowRoot?.textContent || "").toContain(
        "Canopy looks healthy in real Chromium.",
      );
      assertZeroOverflow(haCard!);

      // Photos tab switches to 4-column grid at 820px and 2-column grid at 360px
      card.shadowRoot?.querySelector<HTMLButtonElement>('button[data-filter="photos"]')?.click();
      await nextFrame(card);
      const photoGrid = card.shadowRoot?.querySelector<HTMLElement>(".jr-photo-grid");
      expect(photoGrid).not.toBeNull();
      expect(getComputedStyle(photoGrid!).gridTemplateColumns.split(" ").length).toBe(4);

      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-toggle-edit-run="true"]')!.click();
      await nextFrame(card);
      const formGrid = card.shadowRoot?.querySelector<HTMLElement>(".jr-form-grid");
      expect(formGrid).not.toBeNull();
      expect(getComputedStyle(formGrid!).gridTemplateColumns.split(" ").length).toBe(2);

      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toggle-calendar="true"]')?.click();
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')?.click();
      await nextFrame(card);
      wrapper.style.width = "360px";
      await nextFrame(card);
      expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(365);
      assertZeroOverflow(haCard!);
      expect(getComputedStyle(formGrid!).gridTemplateColumns.split(" ").length).toBe(1);
      expect(getComputedStyle(photoGrid!).gridTemplateColumns.split(" ").length).toBe(2);

      // Export drawer also fits cleanly at 360px with zero horizontal overflow
      card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')?.click();
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector('[data-export-panel="true"]')).not.toBeNull();
      assertZeroOverflow(haCard!);

      const thumbBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-snap-idx="0"]');
      expect(thumbBtn).not.toBeNull();
      thumbBtn!.click();
      await nextFrame(card);
      const lbDialog = card.shadowRoot?.querySelector<HTMLElement>(".jr-lightbox-dialog");
      expect(lbDialog).not.toBeNull();
      const lbFocusables = Array.from(
        lbDialog!.querySelectorAll<HTMLElement>("button:not(:disabled), input:not(:disabled)"),
      );
      expect(lbFocusables.length).toBeGreaterThanOrEqual(2);
      lbFocusables[lbFocusables.length - 1].focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
      await nextFrame(card);
      expect(card.shadowRoot?.activeElement).toBe(lbFocusables[0]);
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(card.shadowRoot?.querySelector(".jr-lightbox-dialog")).toBeNull();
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
          text: "Multi-angle canopy inspection",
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
      }).hass;
      await waitForShadow<HTMLElement>(card, '[data-multi-photo-strip="true"]');
      await nextFrame(card);
      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      assertZeroOverflow(haCard);

      card.shadowRoot!.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await waitForShadow<HTMLElement>(card, '[data-camera-tabs="true"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);

      card.shadowRoot!.querySelector<HTMLButtonElement>(".jr-photo-card")!.click();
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
          text: "Canopy looks balanced.",
          body: "### Full check\n- Maintain 1.2 kPa VPD.",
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

      await waitForShadow(card, '[data-toggle-body="ai-1"]');
      await nextFrame(card);
      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;
      assertZeroOverflow(haCard);

      // >= 24px touch targets on Markdown body toggle & provenance summary
      const aiToggle = root.querySelector<HTMLElement>('[data-toggle-body="ai-1"]')!;
      const provSummary = root.querySelector<HTMLElement>(".jr-ai-provenance summary")!;
      expect(aiToggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(provSummary.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

      const assertTooltipPairClearance = (
        tipHost: HTMLElement | null,
        leftBtn: HTMLElement | null,
        rightBtn?: HTMLElement | null,
      ) => {
        const tipBtn = tipHost?.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
        expect(tipBtn).not.toBeNull();
        expect(leftBtn).not.toBeNull();
        const tipRect = tipBtn!.getBoundingClientRect();
        const leftRect = leftBtn!.getBoundingClientRect();
        if (Math.abs(tipRect.top - leftRect.top) < 24) {
          expect(leftRect.right).toBeLessThanOrEqual(tipRect.left - 7 + 0.5);
        }
        if (rightBtn) {
          const rightRect = rightBtn.getBoundingClientRect();
          if (Math.abs(tipRect.top - rightRect.top) < 24) {
            expect(tipRect.right + 7).toBeLessThanOrEqual(rightRect.left + 0.5);
          }
        }
      };

      for (const widthPx of [360, 412]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipPairClearance(
          root.querySelector<HTMLElement>(".jr-snap-wrap kc-tooltip"),
          root.querySelector<HTMLElement>('[data-capture-snapshot="true"]'),
          root.querySelector<HTMLElement>('[data-toggle-edit-run="true"]'),
        );
      }

      // Export drawer ZIP tooltip clearance & zero overflow at 360px and 412px
      root.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')!.click();
      await waitForShadow(card, '[data-zip-info-tooltip="true"]');
      for (const widthPx of [360, 412]) {
        wrapper.style.width = `${widthPx}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);
        assertTooltipPairClearance(
          root.querySelector<HTMLElement>('[data-zip-info-tooltip="true"]'),
          root.querySelector<HTMLElement>('[data-journal-export="zip"]'),
        );
      }

      // Composer picked-photo remove button >= 24x24px
      root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
      await waitForShadow(card, '[data-toggle-photo-picker="true"]');
      root.querySelector<HTMLButtonElement>('[data-toggle-photo-picker="true"]')!.click();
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
      root.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
      await waitForShadow(card, '[data-timelapse-unavailable="true"]');
      await nextFrame(card);
      assertZeroOverflow(haCard);
      assertTooltipPairClearance(
        root.querySelector<HTMLElement>(".jr-timelapse-wrap kc-tooltip"),
        root.querySelector<HTMLElement>('[data-timelapse-unavailable="true"]'),
      );

      root.querySelector<HTMLButtonElement>('[data-snap-idx="0"]')!.click();
      const lbDialog = await waitForShadow<HTMLDialogElement>(card, "dialog.kc-lightbox-dialog");
      await nextFrame(card);
      const nextBtn = lbDialog.querySelector<HTMLButtonElement>('[data-lightbox-next="true"]')!;
      nextBtn.focus();
      nextBtn.click();
      await nextFrame(card);
      expect(root.activeElement).toBe(lbDialog.querySelector('[data-lightbox-next="true"]'));

      lbDialog.querySelector<HTMLButtonElement>('[data-lightbox-star="true"]')!.click();
      const modalErr = await waitForShadow<HTMLElement>(
        card,
        '[data-lightbox-action-error="true"]',
      );
      await nextFrame(card);
      expect(lbDialog.contains(modalErr)).toBe(true);
      expect(modalErr.textContent || "").toContain("Star rejected in Chromium");
      assertZeroOverflow(lbDialog);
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
          text: "Entry with two 32-character custom tags next to an inline photo.",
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
      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;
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
        const tabs = root.querySelector<HTMLElement>(".jr-tabs")!;
        const cols = getComputedStyle(tabs).gridTemplateColumns.trim().split(/\s+/);
        expect(cols.length).toBe(2);
        const tabsRect = tabs.getBoundingClientRect();
        const timelineTabRect = root
          .querySelector<HTMLElement>('button[data-filter="all"]')!
          .getBoundingClientRect();
        const photosTabRect = root
          .querySelector<HTMLElement>('button[data-filter="photos"]')!
          .getBoundingClientRect();
        expect(timelineTabRect.width).toBeGreaterThan(tabsRect.width * 0.42);
        expect(photosTabRect.width).toBeGreaterThan(tabsRect.width * 0.42);
        expect(photosTabRect.right).toBeGreaterThanOrEqual(tabsRect.right - 8);
      }

      // 32-char unbreakable primary & extra custom tags stay inside .jr-item-body at 360px
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      const itemBody = row.querySelector<HTMLElement>(".jr-item-body")!;
      const inlinePhoto = row.querySelector<HTMLElement>(".jr-inline-photo")!;
      const menuToggle = row.querySelector<HTMLButtonElement>(
        '[data-entry-menu-toggle="long-tag-entry"]',
      )!;
      const extraPill = row.querySelector<HTMLElement>(".jr-extra-tag-pill")!;
      const extraText = extraPill.querySelector<HTMLElement>(".kc-chip-truncate")!;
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
      root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
      const searchInput = await waitForShadow<HTMLInputElement>(
        card,
        '[data-journal-search="true"]',
      );
      expect(searchInput.placeholder.toLowerCase()).toContain("tags");
      const filterTagBtn = root.querySelector<HTMLButtonElement>(
        `[data-filter-tag="${LONG_TAG_A}"]`,
      )!;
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
      root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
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
      root.querySelector<HTMLButtonElement>('[data-composer-add-tag="true"]')!.click();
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
      root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
      await nextFrame(card);

      // aria-expanded on [data-edit-entry] and [data-edit-toggle-photos], custom edit-tag labels,
      // .jr-picked-chip optical block padding, and RTL logical CSS
      const menuToggle = row.querySelector<HTMLButtonElement>(
        '[data-entry-menu-toggle="long-tag-entry"]',
      )!;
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

      const editTagBtn = root.querySelector<HTMLButtonElement>(`[data-edit-tag="${LONG_TAG_A}"]`)!;
      expect(editTagBtn.getAttribute("aria-label")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(editTagBtn.getAttribute("title")).toBe(`Remove tag: ${LONG_TAG_A}`);
      expect(editTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
        haCard.getBoundingClientRect().right + 0.5,
      );

      const togglePhotosBtn = root.querySelector<HTMLButtonElement>(
        '[data-edit-toggle-photos="long-tag-entry"]',
      )!;
      expect(togglePhotosBtn.getAttribute("aria-expanded")).toBe("false");
      togglePhotosBtn.click();
      await waitForShadow(card, '[data-edit-photo-picker="long-tag-entry"]');
      await nextFrame(card);
      expect(togglePhotosBtn.getAttribute("aria-expanded")).toBe("true");

      const pickedChip = root.querySelector<HTMLElement>(".jr-picked-chip")!;
      const pickedStyleLtr = getComputedStyle(pickedChip);
      expect(pickedStyleLtr.paddingTop).toBe("4px");
      expect(pickedStyleLtr.paddingBottom).toBe("2px");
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
            attributes: { entity_picture: "/docs/images/logo-banner.png" },
          },
          "camera.cam_side": {
            state: "idle",
            attributes: { entity_picture: "/api/camera_proxy/camera.cam_side" },
          },
          "sensor.camera_tent_status": { state: "optimal" },
        },
      }).hass;

      const stage = await waitForShadow<HTMLElement>(card, '[data-camera-stage="dark-protected"]');
      await nextFrame(card);
      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
      assertZeroOverflow(haCard);

      const diagBtn = card.shadowRoot!.querySelector<HTMLButtonElement>(
        '.cam-meta-row [data-action="open-diagnostics"]',
      );
      expect(diagBtn).not.toBeNull();
      expect(diagBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
      expect(
        card.shadowRoot!.querySelector('.cam-actions [data-action="open-diagnostics"]'),
      ).toBeNull();

      const stageRect = stage.getBoundingClientRect();
      expect(stageRect.width).toBeGreaterThan(280);
      expect(stageRect.height).toBeGreaterThan(150);
      expect(Math.abs(stageRect.width / stageRect.height - 16 / 9)).toBeLessThan(0.15);
      expect(card.shadowRoot!.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();

      const checkTooltipClearance = () => {
        const tipHost = card.shadowRoot!.querySelector<HTMLElement>(".cam-action-group kc-tooltip");
        const tipBtn = tipHost?.shadowRoot?.querySelector<HTMLElement>(".kc-tip-btn");
        const compareBtn = card.shadowRoot!.querySelector<HTMLElement>(
          '[data-action="toggle-compare"]',
        );
        expect(tipBtn).not.toBeNull();
        expect(compareBtn).not.toBeNull();
        const tipRect = tipBtn!.getBoundingClientRect();
        const cmpRect = compareBtn!.getBoundingClientRect();
        if (Math.abs(tipRect.top - cmpRect.top) < 24) {
          expect(tipRect.right + 7).toBeLessThanOrEqual(cmpRect.left + 0.5);
        }
      };
      checkTooltipClearance();

      expect(card.shadowRoot!.querySelector('[data-camera-tabs="true"]')).not.toBeNull();
      const stageHeightBeforeCompare = stageRect.height;
      card.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')!.click();
      const compareEl = await waitForShadow<HTMLElement>(card, '[data-camera-compare="true"]');
      await nextFrame(card);
      expect(
        Math.abs(compareEl.getBoundingClientRect().height - stageHeightBeforeCompare),
      ).toBeLessThanOrEqual(1);
      assertZeroOverflow(haCard);

      wrapper.style.width = "412px";
      await nextFrame(card);
      assertZeroOverflow(haCard);
      checkTooltipClearance();

      wrapper.style.width = "512px";
      await nextFrame(card);
      const actionBtns = Array.from(
        card.shadowRoot!.querySelectorAll<HTMLElement>(".cam-actions button"),
      );
      expect(actionBtns.length).toBeGreaterThanOrEqual(4);
      const firstBtnTop = actionBtns[0]!.getBoundingClientRect().top;
      for (const btn of actionBtns) {
        expect(Math.abs(btn.getBoundingClientRect().top - firstBtnTop)).toBeLessThanOrEqual(2);
      }

      const stripBtn = card.shadowRoot!.querySelector<HTMLButtonElement>(
        'ul.cam-strip > li > button[data-strip-index="0"]',
      );
      expect(stripBtn).not.toBeNull();
      expect(stripBtn!.getAttribute("role")).toBeNull();
      stripBtn!.click();
      const lb = await waitForShadow<HTMLElement>(card, '[data-camera-lightbox="true"]');
      await nextFrame(card);
      expect(lb.querySelector("h2.kc-lb-title")).not.toBeNull();
      expect(lb.textContent || "").toContain("Frosty top colas");
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      await nextFrame(card);
      expect(card.shadowRoot!.querySelector('[data-camera-lightbox="true"]')).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("balances starred 5-photo strip with 0px star/day badge overlap, stage fullscreen pin, and symmetrical 2x2 actions grid at <=440px", async () => {
    const snaps = Array.from({ length: 5 }, (_, idx) => ({
      entry_id: `snap-${idx}`,
      file_path: `snapshots/t1/run_001/s${idx}.jpg`,
      image_url: `/docs/images/logo-banner.png?s=${idx}`,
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
    }));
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
            attributes: { entity_picture: "/docs/images/logo-banner.png" },
          },
          "sensor.flower_tent_status": { state: "optimal" },
        },
      }).hass;
      await waitForShadow(card, "ul.cam-strip");
      const root = card.shadowRoot!;
      const haCard = root.querySelector<HTMLElement>("ha-card")!;

      for (const width of [360, 412, 440]) {
        wrapper.style.width = `${width}px`;
        await nextFrame(card);
        assertZeroOverflow(haCard);

        // Single-row 5-thumbnail strip with 0px overlap between .cam-thumb-star and .cam-thumb-day
        const thumbs = Array.from(root.querySelectorAll<HTMLElement>(".cam-thumb-btn"));
        expect(thumbs.length).toBe(5);
        const firstThumbTop = thumbs[0]!.getBoundingClientRect().top;
        for (const t of thumbs) {
          expect(Math.abs(t.getBoundingClientRect().top - firstThumbTop)).toBeLessThanOrEqual(2);
          const star = t.querySelector<HTMLElement>(".cam-thumb-star");
          const day = t.querySelector<HTMLElement>(".cam-thumb-day");
          expect(star).not.toBeNull();
          expect(day).not.toBeNull();
          expect(
            rectsOverlap(star!.getBoundingClientRect(), day!.getBoundingClientRect(), 0),
            `camera strip @ ${width}px: .cam-thumb-star overlaps .cam-thumb-day`,
          ).toBe(false);
        }

        // .cam-fullscreen-btn sits cleanly inside .cam-stage-wrap (not inside .cam-actions)
        const stageWrap = root.querySelector<HTMLElement>(".cam-stage-wrap")!;
        const fsBtn = stageWrap.querySelector<HTMLElement>(".cam-fullscreen-btn")!;
        expect(fsBtn).not.toBeNull();
        expect(root.querySelector(".cam-actions .cam-fullscreen-btn")).toBeNull();
        const wrapRect = stageWrap.getBoundingClientRect();
        const fsRect = fsBtn.getBoundingClientRect();
        expect(fsRect.left).toBeGreaterThanOrEqual(wrapRect.left - 0.5);
        expect(fsRect.right).toBeLessThanOrEqual(wrapRect.right + 0.5);
        expect(fsRect.top).toBeGreaterThanOrEqual(wrapRect.top - 0.5);
        expect(fsRect.bottom).toBeLessThanOrEqual(wrapRect.bottom + 0.5);

        // .cam-actions forms a symmetrical 2x2 grid at <= 440px
        const actions = root.querySelector<HTMLElement>(".cam-actions")!;
        expect(getComputedStyle(actions).display).toBe("grid");
        expect(getComputedStyle(actions).gridTemplateColumns.trim().split(/\s+/).length).toBe(2);
        const actionItems = Array.from(actions.children) as HTMLElement[];
        expect(actionItems.length).toBe(4);
        const [r0c0, r0c1, r1c0, r1c1] = actionItems.map((el) => el.getBoundingClientRect());
        expect(Math.abs(r0c0.top - r0c1.top)).toBeLessThanOrEqual(2);
        expect(Math.abs(r1c0.top - r1c1.top)).toBeLessThanOrEqual(2);
        expect(r1c0.top).toBeGreaterThanOrEqual(r0c0.bottom - 1);
        expect(Math.abs(r0c0.width - r0c1.width)).toBeLessThanOrEqual(2);
        expect(Math.abs(r1c0.width - r1c1.width)).toBeLessThanOrEqual(2);
      }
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
            attributes: { entity_picture: "/docs/images/logo-banner.png" },
          },
          "sensor.camera_tent_status": { state: "optimal" },
        },
      });
      card.hass = mock.hass;

      const optInBtn = await waitForShadow<HTMLButtonElement>(
        card,
        '[data-action="opt-in-dark-live"]',
      );
      await nextFrame(card);
      const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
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
      card
        .shadowRoot!.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')!
        .click();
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
      journalCard
        .shadowRoot!.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!
        .click();
      const firstPhoto = await waitForShadow<HTMLButtonElement>(journalCard, ".jr-photo-card");
      firstPhoto.click();

      const jrDialog = await waitForShadow<HTMLDialogElement>(
        journalCard,
        "dialog.kc-lightbox-dialog",
      );
      await nextFrame(journalCard);
      expect(jrDialog instanceof HTMLDialogElement).toBe(true);
      expect(jrDialog.open).toBe(true);
      expect(jrDialog.matches(":modal")).toBe(true);
      expect(jrDialog.textContent).toContain("2 / 2");
      assertZeroOverflow(jrDialog);

      jrDialog.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.focus();
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      await nextFrame(journalCard);
      expect(jrDialog.textContent).toContain("1 / 2");

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      await nextFrame(journalCard);
      expect(jrDialog.textContent).toContain("2 / 2");

      jrDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
      await nextFrame(journalCard);
      expect(journalCard.shadowRoot!.querySelector("dialog.kc-lightbox-dialog")).toBeNull();

      cameraCard.hass = createMockHass({
        payload: cameraPayload,
        states: {
          "sensor.lb_status": { state: "optimal" },
          "camera.lb_cam": { state: "idle", attributes: { entity_picture: "/api/camera_proxy/c" } },
        },
        fetchWithAuth: fakeImageFetch,
      }).hass;
      const stripBtn = await waitForShadow<HTMLButtonElement>(cameraCard, '[data-strip-index="0"]');
      stripBtn.click();
      const camDialog = await waitForShadow<HTMLDialogElement>(
        cameraCard,
        'dialog.kc-lightbox-dialog[data-camera-lightbox="true"]',
      );
      await nextFrame(cameraCard);
      expect(camDialog instanceof HTMLDialogElement).toBe(true);
      expect(camDialog.open).toBe(true);
      expect(camDialog.matches(":modal")).toBe(true);
      expect(camDialog.textContent).toContain("Camera snap alpha");
      assertZeroOverflow(camDialog);

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      await nextFrame(cameraCard);
      expect(camDialog.textContent).toContain("Camera snap beta");

      camDialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await nextFrame(cameraCard);
      expect(cameraCard.shadowRoot!.querySelector("dialog.kc-lightbox-dialog")).toBeNull();
    } finally {
      mountedJournal.cleanup();
      mountedCamera.cleanup();
    }
  });
});
