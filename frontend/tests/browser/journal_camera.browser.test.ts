/**
 * Real-Chromium Vitest Browser Mode tests for `custom:kraut-control-journal-card`,
 * `custom:kraut-control-camera-card`, and the shared native `<dialog>` Media Lightbox.
 */

import { expect, test } from "vitest";

import { KrautControlCameraCard } from "../../src/cards/camera/camera-card.ts";
import { KrautControlJournalCard } from "../../src/cards/journal/journal-card.ts";
import type { CameraOverviewPayload, HomeAssistant, JournalPayload } from "../../src/types.ts";
import { assertZeroOverflow, mountInWrapper, nextFrame, waitForShadow } from "./_helpers.ts";

test("kraut-control-journal-card responds to @container width, zero overflow, and lightbox focus trap in real Chromium", async () => {
  const snapUrl = "/api/kraut_control/snapshots/e1/snapshots/browser_tent/run_001/day015.jpg";
  const payload: JournalPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Browser Tent",
    status_entity_id: "sensor.browser_tent_status",
    phase_entity_id: "select.browser_tent_phase",
    has_camera: true,
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    runs: [
      {
        run_id: "run-001",
        selector: "current",
        run_name: "Chromium Ultra Long Run Name For Mobile Select Overflow Check",
        status: "active",
        active_phase: "early_flower",
        active_phase_label: "Early Flower",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 28,
        flower_days: 10,
        total_energy_kwh: 42.5,
        currency: "EUR",
        average_stability_score: 95.4,
        journal_count: 1,
        snapshot_count: 1,
        has_timelapse: false,
        timelapse_url: null,
        notes: null,
      },
    ],
    selected_run: {
      run_id: "run-001",
      selector: "current",
      run_name: "Chromium Ultra Long Run Name For Mobile Select Overflow Check",
      status: "active",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 28,
      flower_days: 10,
      total_energy_kwh: 42.5,
      currency: "EUR",
      average_stability_score: 95.4,
      journal_count: 1,
      snapshot_count: 1,
      has_timelapse: false,
      timelapse_url: null,
      notes: null,
    },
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
      {
        entry_id: "j-1",
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snapshots/browser_tent/run_001/day015.jpg",
        image_url: snapUrl,
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 15,
        slot_key: "morning",
        source: "camera",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 55,
        leaf_vpd_kpa: 1.15,
        starred: false,
        exclude_from_timelapse: false,
      },
    ],
    timeline: [
      {
        id: "j-1",
        entry_id: "j-1",
        timestamp_utc: "2026-06-15T12:00:00+00:00",
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 15,
        tags: ["note"],
        tag_labels: ["Note"],
        primary_tag: "note",
        primary_icon: "mdi:note-text-outline",
        text: "Canopy looks healthy in real Chromium.",
        starred: false,
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
        media: [],
      },
    ],
    preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
  };

  const hass: HomeAssistant = {
    language: "en",
    callWS: async <T>() => payload as unknown as T,
    fetchWithAuth: async () =>
      new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
  };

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
    expect(card.shadowRoot?.textContent || "").toContain("Canopy looks healthy in real Chromium.");
    assertZeroOverflow(haCard!);

    // Photos tab switches to 4-column grid at 820px and 2-column grid at 360px
    card.shadowRoot?.querySelector<HTMLButtonElement>('button[data-filter="photos"]')?.click();
    await nextFrame(card);
    const photoGrid = card.shadowRoot?.querySelector<HTMLElement>(".jr-photo-grid");
    expect(photoGrid).not.toBeNull();
    expect(getComputedStyle(photoGrid!).gridTemplateColumns.split(" ").length).toBe(4);

    const editRunBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-toggle-edit-run="true"]',
    );
    editRunBtn!.click();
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

test("kraut-control-journal-card multi-camera tabs, star filter & editable Lightbox keep zero overflow at 360px in Chromium", async () => {
  const payload = {
    found: true,
    language: "en",
    entry_id: "e_browser_mc_journal",
    growbox: "MultiCam Tent",
    status_entity_id: "sensor.mc_status",
    has_camera: true,
    is_lights_on: true,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    timelapse_enabled: true,
    cameras: [
      {
        entity_id: "camera.top",
        label: "Top View",
        slug: "camera_top",
        is_primary: true,
        snapshot_count: 2,
        has_timelapse: true,
        timelapse_url: "/api/kraut_control/snapshots/e_browser_mc_journal/timelapse.gif",
      },
      {
        entity_id: "image.side",
        label: "Side Canopy",
        slug: "image_side",
        is_primary: false,
        snapshot_count: 1,
        has_timelapse: false,
        timelapse_url: null,
      },
    ],
    runs: [
      {
        run_id: "run-001",
        selector: "run-001",
        run_name: "MultiCam Run",
        display_name: "MultiCam Run",
        status: "active",
        active_phase: "early_flower",
        active_phase_label: "Early Flower",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 14,
        flower_days: 4,
        total_energy_kwh: 18.2,
        currency: "EUR",
        average_stability_score: 94,
        journal_count: 1,
        snapshot_count: 3,
        has_timelapse: true,
        timelapse_url: "/api/kraut_control/snapshots/e_browser_mc_journal/timelapse.gif",
        notes: null,
      },
    ],
    selected_run: {
      run_id: "run-001",
      selector: "run-001",
      run_name: "MultiCam Run",
      display_name: "MultiCam Run",
      status: "active",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 14,
      flower_days: 4,
      total_energy_kwh: 18.2,
      currency: "EUR",
      average_stability_score: 94,
      journal_count: 1,
      snapshot_count: 3,
      has_timelapse: true,
      timelapse_url: "/api/kraut_control/snapshots/e_browser_mc_journal/timelapse.gif",
      notes: null,
    },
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
      {
        entry_id: "j1",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/mc/run_001/top.jpg",
        image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
        run_day: 14,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 4,
        slot_key: "2026-06-14:noon",
        source: "camera",
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.24,
        camera_id: "camera.top",
        camera_label: "Top View",
        note: "Main cola height check",
        starred: true,
        exclude_from_timelapse: false,
      },
      {
        entry_id: "j1",
        captured_at: "2026-06-14T12:02:00+00:00",
        file_path: "snapshots/mc/run_001/side.jpg",
        image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/side.jpg",
        run_day: 14,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 4,
        slot_key: "2026-06-14:noon",
        source: "camera",
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.24,
        camera_id: "image.side",
        camera_label: "Side Canopy",
        note: null,
        starred: false,
        exclude_from_timelapse: true,
      },
    ],
    timeline: [
      {
        id: "j1",
        entry_id: "j1",
        timestamp_utc: "2026-06-14T13:00:00+00:00",
        run_day: 14,
        phase: "early_flower",
        phase_label: "Early Flower",
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        text: "Multi-angle canopy inspection",
        starred: true,
        media: [
          {
            file_path: "snapshots/mc/run_001/top.jpg",
            image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
            captured_at: "2026-06-14T12:00:00+00:00",
            source: "camera",
            camera_id: "camera.top",
            camera_label: "Top View",
            exclude_from_timelapse: false,
          },
          {
            file_path: "snapshots/mc/run_001/side.jpg",
            image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/side.jpg",
            captured_at: "2026-06-14T12:02:00+00:00",
            source: "camera",
            camera_id: "image.side",
            camera_label: "Side Canopy",
            exclude_from_timelapse: true,
          },
        ],
      },
    ],
    preset_tags: [{ id: "training", label: "Training", icon: "mdi:content-cut" }],
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "MultiCam Tent", language: "en" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: { "sensor.mc_status": { state: "optimal" } },
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow<HTMLElement>(card, '[data-multi-photo-strip="true"]');
    await nextFrame(card);
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);

    // Switch to Photos tab with multi-camera tabs + star filter at 360px
    card.shadowRoot!.querySelector<HTMLButtonElement>('button[data-filter="photos"]')!.click();
    await waitForShadow<HTMLElement>(card, '[data-camera-tabs="true"]');
    await nextFrame(card);
    assertZeroOverflow(haCard);

    // Open Lightbox and verify inline caption bar + toolbar fit cleanly at 360px
    card.shadowRoot!.querySelector<HTMLButtonElement>(".jr-photo-card")!.click();
    const lbDialog = await waitForShadow<HTMLElement>(card, ".jr-lightbox-dialog");
    await nextFrame(card);
    expect(lbDialog.querySelector('[data-lightbox-caption-form="true"]')).not.toBeNull();
    assertZeroOverflow(lbDialog);
  } finally {
    cleanup();
  }
});

test("kraut-control-camera-card fits 360px/412px with zero overflow, fixed 16:9 stage, compare view, and dark guard", async () => {
  const payload: CameraOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e_browser_cam",
    growbox: "Camera Tent",
    status_entity_id: "sensor.camera_tent_status",
    phase_entity_id: "select.camera_tent_phase",
    run_id: "run_001",
    run_day: 34,
    phase: "early_flower",
    phase_label: "Early Flower",
    camera_view: "auto",
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    capture_block_reason: "dark_period_flowering",
    timelapse_enabled: true,
    max_snapshots_per_camera: 500,
    cameras: [
      {
        entity_id: "camera.cam_top",
        label: "Top View",
        slug: "top_view",
        is_primary: true,
        is_available: true,
        snapshot_count: 142,
        last_captured_at: "2026-05-20T12:00:00+00:00",
        has_timelapse: true,
        timelapse_url: "/api/kraut_control/snapshots/e_browser_cam/tl.gif",
        timelapse_generate_url: "/api/kraut_control/snapshots/e_browser_cam/tl.gif",
        recent_snapshots: [1, 2, 3, 4, 5, 6].map((idx) => ({
          entry_id: `cam-snap-${idx}`,
          captured_at: `2026-05-${21 - idx}T12:00:00+00:00`,
          file_path: `snaps/top_${idx}.jpg`,
          image_url: `/api/kraut_control/snapshots/e_browser_cam/top_${idx}.jpg`,
          run_day: 35 - idx,
          phase: "early_flower",
          phase_label: "Early Flower",
          phase_day: 12,
          canopy_temp_c: 24.5,
          canopy_rh_pct: 54,
          leaf_vpd_kpa: 1.18,
          camera_id: "camera.cam_top",
          camera_label: "Top View",
          note: idx === 1 ? "Frosty top colas" : null,
          starred: idx === 1,
          exclude_from_timelapse: false,
        })),
        compare_snapshot: {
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
          camera_label: "Top View",
          note: null,
          starred: false,
          exclude_from_timelapse: false,
        },
        compare_days_apart: 7,
      },
      {
        entity_id: "camera.cam_side",
        label: "Side Canopy",
        slug: "side_canopy",
        is_primary: false,
        is_available: true,
        snapshot_count: 18,
        last_captured_at: "2026-05-20T12:00:00+00:00",
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
        recent_snapshots: [],
        compare_snapshot: null,
        compare_days_apart: null,
      },
    ],
  };

  const card = new KrautControlCameraCard();
  card.setConfig({ growbox: "Camera Tent", journal_path: "camera_tent-journal", language: "en" });
  const { wrapper, cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: {
        "camera.cam_top": {
          state: "idle",
          attributes: { entity_picture: "/docs/images/logo-banner-flipped.png" },
        },
        "camera.cam_side": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.cam_side" },
        },
        "sensor.camera_tent_status": { state: "optimal" },
      },
      callWS: async <T>() => payload as unknown as T,
    };

    const stage = await waitForShadow<HTMLElement>(card, '[data-camera-stage="dark-protected"]');
    await nextFrame(card);
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);

    // Fixed 16:9 stage geometry (zero CLS) and strict flowering dark guard (no opt-in button)
    const stageRect = stage.getBoundingClientRect();
    expect(stageRect.width).toBeGreaterThan(280);
    expect(stageRect.height).toBeGreaterThan(150);
    expect(Math.abs(stageRect.width / stageRect.height - 16 / 9)).toBeLessThan(0.15);
    expect(card.shadowRoot!.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();

    // <kc-tooltip> (-7px expanded hit area) must not overlap the adjacent Compare button at 360px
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
      const sameRow = Math.abs(tipRect.top - cmpRect.top) < 24;
      if (sameRow) {
        // Expanded ::after halo adds 7px on the right edge of .kc-tip-btn.
        expect(tipRect.right + 7).toBeLessThanOrEqual(cmpRect.left + 0.5);
      }
    };
    checkTooltipClearance();

    // Multi-camera tabs + Compare side-by-side view fit cleanly at 360px and 412px
    expect(card.shadowRoot!.querySelector('[data-camera-tabs="true"]')).not.toBeNull();
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')!.click();
    await waitForShadow<HTMLElement>(card, '[data-camera-compare="true"]');
    await nextFrame(card);
    assertZeroOverflow(haCard);

    wrapper.style.width = "412px";
    await nextFrame(card);
    assertZeroOverflow(haCard);
    checkTooltipClearance();

    // At standalone card width (512px, matching 560px HA view), action bar stays on a single row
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

    // Semantic <ul><li><button> strip opens Lightbox with <h2> title and closes via Escape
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

test("kraut-control-camera-card enforces >=24px overlay/toast-link targets and zero overflow with long custom phase names at 360px", async () => {
  const payload: CameraOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e_browser_cam_targets",
    growbox: "Camera Tent",
    status_entity_id: "sensor.camera_tent_status",
    run_id: "run_001",
    run_day: 95,
    phase: "late_flower",
    phase_label: "Ultra Long Custom Hydroponic Late Flower Ripening Recipe Name",
    camera_view: "auto",
    is_lights_on: false,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
    capture_block_reason: "dark_period",
    timelapse_enabled: false,
    max_snapshots_per_camera: 500,
    cameras: [
      {
        entity_id: "camera.cam_top",
        label: "Canopy Primary Camera",
        slug: "top_view",
        is_primary: true,
        is_available: true,
        snapshot_count: 2,
        last_captured_at: "2026-05-20T12:00:00+00:00",
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
        recent_snapshots: [],
        compare_snapshot: null,
        compare_days_apart: null,
      },
    ],
  };

  const card = new KrautControlCameraCard();
  card.setConfig({ growbox: "Camera Tent", journal_path: "camera_tent-journal", language: "en" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: {
        "camera.cam_top": {
          state: "idle",
          attributes: { entity_picture: "/docs/images/logo-banner-flipped.png" },
        },
        "sensor.camera_tent_status": { state: "optimal" },
      },
      callWS: async <T>() => payload as unknown as T,
      callService: async () => undefined,
    };

    const optInBtn = await waitForShadow<HTMLButtonElement>(
      card,
      '[data-action="opt-in-dark-live"]',
    );
    await nextFrame(card);
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);

    // Non-flowering dark opt-in -> "Pause live view" overlay pill meets >= 24px touch target height
    optInBtn.click();
    const hideBtn = await waitForShadow<HTMLButtonElement>(card, '[data-action="hide-dark-live"]');
    await nextFrame(card);
    expect(hideBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // Snapshot toast "Open in Journal" link meets >= 24px touch target height with zero overflow
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="capture-snapshot"]')!.click();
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

test("native <dialog> Media Lightbox opens via showModal() in top layer with keyboard nav and Escape/backdrop dismiss in journal and camera cards", async () => {
  const journalPayload: JournalPayload = {
    found: true,
    language: "en",
    entry_id: "e_lb",
    growbox: "Lightbox Tent",
    status_entity_id: "sensor.lb_status",
    has_camera: true,
    is_lights_on: true,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    runs: [
      {
        run_id: "run-lb",
        selector: "current",
        run_name: "Lightbox Run",
        status: "active",
        active_phase: "early_flower",
        active_phase_label: "Early Flower",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 10,
        flower_days: 3,
        total_energy_kwh: 12.0,
        currency: "EUR",
        average_stability_score: 96,
        journal_count: 0,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        notes: null,
      },
    ],
    selected_run: {
      run_id: "run-lb",
      selector: "current",
      run_name: "Lightbox Run",
      status: "active",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 10,
      flower_days: 3,
      total_energy_kwh: 12.0,
      currency: "EUR",
      average_stability_score: 96,
      journal_count: 0,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      notes: null,
    },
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
      {
        entry_id: "lb-1",
        captured_at: "2026-06-10T12:00:00+00:00",
        file_path: "snaps/lb_1.jpg",
        image_url: "/api/kraut_control/snapshots/e_lb/lb_1.jpg",
        run_day: 10,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 3,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.24,
        note: "First frame note",
      },
      {
        entry_id: "lb-2",
        captured_at: "2026-06-09T12:00:00+00:00",
        file_path: "snaps/lb_2.jpg",
        image_url: "/api/kraut_control/snapshots/e_lb/lb_2.jpg",
        run_day: 9,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 2,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.2,
        canopy_rh_pct: 53,
        leaf_vpd_kpa: 1.2,
        note: "Second frame note",
      },
    ],
    timeline: [],
    preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
  };

  const journalCard = new KrautControlJournalCard();
  journalCard.setConfig({ growbox: "Lightbox Tent", language: "en" });
  const mountedJournal = mountInWrapper(360, journalCard);

  const cameraPayload: CameraOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e_lb",
    growbox: "Lightbox Tent",
    status_entity_id: "sensor.lb_status",
    run_id: "run-lb",
    run_day: 10,
    phase: "early_flower",
    phase_label: "Early Flower",
    camera_view: "auto",
    is_lights_on: true,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: true,
    capture_block_reason: null,
    timelapse_enabled: false,
    max_snapshots_per_camera: 500,
    cameras: [
      {
        entity_id: "camera.lb_cam",
        label: "Main Cam",
        slug: "main_cam",
        is_primary: true,
        is_available: true,
        snapshot_count: 2,
        last_captured_at: "2026-06-10T12:00:00+00:00",
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
        recent_snapshots: [
          {
            entry_id: "cam-lb-1",
            captured_at: "2026-06-10T12:00:00+00:00",
            file_path: "snaps/lb_1.jpg",
            image_url: "/api/kraut_control/snapshots/e_lb/lb_1.jpg",
            run_day: 10,
            phase: "early_flower",
            phase_label: "Early Flower",
            phase_day: 3,
            canopy_temp_c: 24.4,
            canopy_rh_pct: 52,
            leaf_vpd_kpa: 1.24,
            camera_id: "camera.lb_cam",
            camera_label: "Main Cam",
            note: "Camera snap alpha",
            starred: false,
            exclude_from_timelapse: false,
          },
          {
            entry_id: "cam-lb-2",
            captured_at: "2026-06-09T12:00:00+00:00",
            file_path: "snaps/lb_2.jpg",
            image_url: "/api/kraut_control/snapshots/e_lb/lb_2.jpg",
            run_day: 9,
            phase: "early_flower",
            phase_label: "Early Flower",
            phase_day: 2,
            canopy_temp_c: 24.2,
            canopy_rh_pct: 53,
            leaf_vpd_kpa: 1.2,
            camera_id: "camera.lb_cam",
            camera_label: "Main Cam",
            note: "Camera snap beta",
            starred: false,
            exclude_from_timelapse: false,
          },
        ],
        compare_snapshot: null,
        compare_days_apart: null,
      },
    ],
  };

  const cameraCard = new KrautControlCameraCard();
  cameraCard.setConfig({ growbox: "Lightbox Tent", language: "en" });
  const mountedCamera = mountInWrapper(360, cameraCard);

  try {
    journalCard.hass = {
      language: "en",
      states: { "sensor.lb_status": { state: "optimal" } },
      callWS: async <T>() => journalPayload as unknown as T,
      fetchWithAuth: async () =>
        new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
    };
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
    // Gallery renders snapshots newest-first, so the first tile opens index 2 / 2.
    expect(jrDialog.textContent).toContain("2 / 2");
    assertZeroOverflow(jrDialog);

    // Focus close button so ArrowLeft/ArrowRight navigate snapshots rather than moving text caret
    jrDialog.querySelector<HTMLButtonElement>('[data-close-lightbox="true"]')?.focus();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
    await nextFrame(journalCard);
    expect(jrDialog.textContent).toContain("1 / 2");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    await nextFrame(journalCard);
    expect(jrDialog.textContent).toContain("2 / 2");

    // Native <dialog> cancel event closes lightbox cleanly
    jrDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    await nextFrame(journalCard);
    expect(journalCard.shadowRoot!.querySelector("dialog.kc-lightbox-dialog")).toBeNull();

    // Camera card native <dialog> top-layer modal, ArrowRight stepping, and backdrop click close
    cameraCard.hass = {
      language: "en",
      states: {
        "sensor.lb_status": { state: "optimal" },
        "camera.lb_cam": { state: "idle", attributes: { entity_picture: "/api/camera_proxy/c" } },
      },
      callWS: async <T>() => cameraPayload as unknown as T,
      fetchWithAuth: async () =>
        new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
    };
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

    // Direct backdrop click on <dialog> closes modal
    camDialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await nextFrame(cameraCard);
    expect(cameraCard.shadowRoot!.querySelector("dialog.kc-lightbox-dialog")).toBeNull();
  } finally {
    mountedJournal.cleanup();
    mountedCamera.cleanup();
  }
});

test("kraut-control-journal-card enforces 0px tooltip halo clearance, >=24px hitboxes, and top-layer lightbox error & focus preservation at 360px/412px", async () => {
  const payload: JournalPayload = {
    found: true,
    language: "en",
    entry_id: "e_browser_jr_a11y",
    growbox: "A11y Tent",
    status_entity_id: "sensor.a11y_status",
    has_camera: true,
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    can_capture_snapshot_now: false,
    has_latest_snapshot: true,
    timelapse_enabled: true,
    runs: [
      {
        run_id: "run-001",
        selector: "current",
        run_name: "A11y Run",
        display_name: "A11y Run",
        status: "active",
        active_phase: "early_flower",
        active_phase_label: "Early Flower",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 15,
        flower_days: 5,
        total_energy_kwh: 20.5,
        currency: "EUR",
        average_stability_score: 95.2,
        journal_count: 1,
        snapshot_count: 2,
        has_timelapse: false,
        timelapse_url: null,
        timelapse_generate_url: null,
        export_zip_url: "/api/kraut_control/export_zip/e_browser_jr_a11y/current",
        notes: null,
      },
    ],
    selected_run: {
      run_id: "run-001",
      selector: "current",
      run_name: "A11y Run",
      display_name: "A11y Run",
      status: "active",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 15,
      flower_days: 5,
      total_energy_kwh: 20.5,
      currency: "EUR",
      average_stability_score: 95.2,
      journal_count: 1,
      snapshot_count: 2,
      has_timelapse: false,
      timelapse_url: null,
      timelapse_generate_url: null,
      export_zip_url: "/api/kraut_control/export_zip/e_browser_jr_a11y/current",
      notes: null,
    },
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
      {
        entry_id: "a1",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snaps/a1.jpg",
        image_url: "/api/kraut_control/snapshots/e_browser_jr_a11y/a1.jpg",
        run_day: 14,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 4,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.1,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.22,
        exclude_from_timelapse: true,
      },
      {
        entry_id: "a2",
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snaps/a2.jpg",
        image_url: "/api/kraut_control/snapshots/e_browser_jr_a11y/a2.jpg",
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 5,
        slot_key: "noon",
        source: "camera",
        canopy_temp_c: 24.4,
        canopy_rh_pct: 51,
        leaf_vpd_kpa: 1.25,
      },
    ],
    timeline: [
      {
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
        starred: false,
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
        media: [],
        ai_metadata: { source: "ai", ai_task_entity: "ai_task.gemini", focus: "canopy" },
      },
    ],
    preset_tags: [{ id: "ai_check", label: "AI Grow Check", icon: "mdi:creation" }],
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "A11y Tent", language: "en" });
  const { wrapper, cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: { "sensor.a11y_status": { state: "optimal" } },
      callWS: async <T>() => payload as unknown as T,
      callService: async () => {
        throw new Error("Star rejected in Chromium");
      },
      fetchWithAuth: async () =>
        new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
    };

    await waitForShadow(card, '[data-toggle-body="ai-1"]');
    await nextFrame(card);
    const root = card.shadowRoot!;
    const haCard = root.querySelector<HTMLElement>("ha-card")!;
    assertZeroOverflow(haCard);

    // 1) >= 24px touch targets on Markdown body toggle & provenance summary
    const aiToggle = root.querySelector<HTMLElement>('[data-toggle-body="ai-1"]')!;
    const provSummary = root.querySelector<HTMLElement>(".jr-ai-provenance summary")!;
    expect(aiToggle.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(provSummary.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // 2) Toolbar dark-guard <kc-tooltip> (-7px halo) has 0px overlap with Snapshot & Edit-Run buttons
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

    // 3) Export drawer ZIP tooltip clearance & zero overflow at 360px and 412px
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

    // 4) Composer picked-photo remove button >= 24x24px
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

    // 5) Photos tab disabled Timelapse tooltip clearance + top-layer Lightbox focus & in-modal error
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
    const modalErr = await waitForShadow<HTMLElement>(card, '[data-lightbox-action-error="true"]');
    await nextFrame(card);
    expect(lbDialog.contains(modalErr)).toBe(true);
    expect(modalErr.textContent || "").toContain("Star rejected in Chromium");
    assertZeroOverflow(lbDialog);
  } finally {
    cleanup();
  }
});

test("kraut-control-journal-card enforces 2-col mobile tabs, 32-char custom-tag containment, aria-expanded, remove_tag_btn, and RTL logical CSS at 360px/420px", async () => {
  const longTagA = "supercalifragilisticexpialidocio";
  const longTagB = "antidisestablishmentarianismxxxx";
  const payload: JournalPayload = {
    found: true,
    language: "en",
    entry_id: "e_browser_ap5",
    growbox: "Responsive Tent",
    status_entity_id: "sensor.ap5_status",
    has_camera: true,
    is_lights_on: true,
    can_capture_snapshot_now: true,
    has_latest_snapshot: true,
    timelapse_enabled: false,
    cameras: [
      {
        entity_id: "camera.cam_a",
        label: "UltraLongPrimaryCanopyCameraName",
        slug: "cam_a",
        is_primary: true,
        snapshot_count: 1,
        has_timelapse: false,
        timelapse_url: null,
      },
      {
        entity_id: "camera.cam_b",
        label: "Side Cam",
        slug: "cam_b",
        is_primary: false,
        snapshot_count: 0,
        has_timelapse: false,
        timelapse_url: null,
      },
    ],
    runs: [
      {
        run_id: "run-ap5",
        selector: "current",
        run_name: "AP5 Layout Run",
        display_name: "AP5 Layout Run",
        status: "active",
        active_phase: "early_flower",
        active_phase_label: "Early Flower",
        genetics_type: "photoperiod",
        started_at: "2026-06-01T08:00:00+00:00",
        finished_at: null,
        total_days: 15,
        flower_days: 5,
        total_energy_kwh: 15.0,
        currency: "EUR",
        average_stability_score: 96,
        journal_count: 1,
        snapshot_count: 1,
        has_timelapse: false,
        timelapse_url: null,
        notes: null,
      },
    ],
    selected_run: {
      run_id: "run-ap5",
      selector: "current",
      run_name: "AP5 Layout Run",
      display_name: "AP5 Layout Run",
      status: "active",
      active_phase: "early_flower",
      active_phase_label: "Early Flower",
      genetics_type: "photoperiod",
      started_at: "2026-06-01T08:00:00+00:00",
      finished_at: null,
      total_days: 15,
      flower_days: 5,
      total_energy_kwh: 15.0,
      currency: "EUR",
      average_stability_score: 96,
      journal_count: 1,
      snapshot_count: 1,
      has_timelapse: false,
      timelapse_url: null,
      notes: null,
    },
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
      {
        entry_id: "long-tag-entry",
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snaps/lt1.jpg",
        image_url: "/api/kraut_control/snapshots/e_browser_ap5/lt1.jpg",
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 5,
        slot_key: "noon",
        source: "camera",
        camera_id: "camera.cam_a",
        camera_label: "UltraLongPrimaryCanopyCameraName",
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.24,
      },
    ],
    timeline: [
      {
        id: "long-tag-entry",
        entry_id: "long-tag-entry",
        timestamp_utc: "2026-06-15T12:00:00+00:00",
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 5,
        tags: [longTagA, longTagB],
        tag_labels: [longTagA, longTagB],
        primary_tag: longTagA,
        primary_icon: "mdi:tag-outline",
        text: "Entry with two 32-character custom tags next to an inline photo.",
        starred: false,
        canopy_temp_c: 24.4,
        canopy_rh_pct: 52,
        leaf_vpd_kpa: 1.24,
        media: [
          {
            file_path: "snaps/lt1.jpg",
            image_url: "/api/kraut_control/snapshots/e_browser_ap5/lt1.jpg",
            captured_at: "2026-06-15T12:00:00+00:00",
            source: "camera",
            camera_id: "camera.cam_a",
            camera_label: "UltraLongPrimaryCanopyCameraName",
            exclude_from_timelapse: false,
          },
        ],
      },
    ],
    preset_tags: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
  };

  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Responsive Tent", language: "en" });
  const { wrapper, cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: { "sensor.ap5_status": { state: "optimal" } },
      callWS: async <T>() => payload as unknown as T,
      fetchWithAuth: async () =>
        new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
    };

    const row = await waitForShadow<HTMLElement>(card, '[data-entry-id="long-tag-entry"]');
    await nextFrame(card);
    const root = card.shadowRoot!;
    const haCard = root.querySelector<HTMLElement>("ha-card")!;

    // 1) H7: .jr-tabs uses 2 full-width columns at 360px and 420px (not 4 cols with blank right half)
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

    // 2) M13: 32-char unbreakable primary & extra custom tags stay inside .jr-item-body at 360px
    //    (single inline photo wraps onto row 2 below the body so body text keeps full width next to ⋮ menu)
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

    // 2b) Overflow `⋮` action menu stays inside card bounds at 360px (LTR & RTL)
    menuToggle.click();
    const openMenu = await waitForShadow<HTMLElement>(card, '[data-entry-menu="long-tag-entry"]');
    await nextFrame(card);
    const openMenuRect = openMenu.getBoundingClientRect();
    expect(openMenuRect.left).toBeGreaterThanOrEqual(haCard.getBoundingClientRect().left - 0.5);
    expect(openMenuRect.right).toBeLessThanOrEqual(haCard.getBoundingClientRect().right + 0.5);
    assertZeroOverflow(haCard);
    menuToggle.click();
    await nextFrame(card);

    // 3) M13 + L9: Search placeholder mentions tags & 32-char filter/active chips do not overflow
    root.querySelector<HTMLButtonElement>('[data-toggle-search="true"]')!.click();
    const searchInput = await waitForShadow<HTMLInputElement>(card, '[data-journal-search="true"]');
    expect(searchInput.placeholder.toLowerCase()).toContain("tags");
    const filterTagBtn = root.querySelector<HTMLButtonElement>(`[data-filter-tag="${longTagA}"]`)!;
    expect(filterTagBtn.querySelector(".kc-chip-truncate")).not.toBeNull();
    expect(filterTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
      haCard.getBoundingClientRect().right + 0.5,
    );
    filterTagBtn.click();
    const activeTagChip = await waitForShadow<HTMLElement>(card, '[data-clear-tag-filter="true"]');
    expect(activeTagChip.getBoundingClientRect().right).toBeLessThanOrEqual(
      haCard.getBoundingClientRect().right + 0.5,
    );
    assertZeroOverflow(haCard);
    activeTagChip.click();
    await nextFrame(card);

    // 4) L8 + M13: Composer custom-tag removal chip (behind "+ More tags") exposes remove_tag_btn and truncates cleanly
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
    customInput.value = longTagA;
    customInput.dispatchEvent(new Event("input"));
    await nextFrame(card);
    root.querySelector<HTMLButtonElement>('[data-composer-add-tag="true"]')!.click();
    const composerTagBtn = await waitForShadow<HTMLButtonElement>(
      card,
      `[data-journal-tag="${longTagA}"]`,
    );
    await nextFrame(card);
    expect(composerTagBtn.getAttribute("aria-label")).toBe(`Remove tag: ${longTagA}`);
    expect(composerTagBtn.getAttribute("title")).toBe(`Remove tag: ${longTagA}`);
    expect(composerTagBtn.getBoundingClientRect().right).toBeLessThanOrEqual(
      haCard.getBoundingClientRect().right + 0.5,
    );
    assertZeroOverflow(haCard);
    root.querySelector<HTMLButtonElement>('[data-toggle-composer="true"]')!.click();
    await nextFrame(card);

    // 5) L7 + L8: aria-expanded on [data-edit-entry] (in overflow menu) and [data-edit-toggle-photos],
    //    custom edit-tag aria-label/title, .jr-picked-chip optical block padding, and RTL check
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

    const editTagBtn = root.querySelector<HTMLButtonElement>(`[data-edit-tag="${longTagA}"]`)!;
    expect(editTagBtn.getAttribute("aria-label")).toBe(`Remove tag: ${longTagA}`);
    expect(editTagBtn.getAttribute("title")).toBe(`Remove tag: ${longTagA}`);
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

    // Verify logical CSS properties flip cleanly in RTL without horizontal overflow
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
