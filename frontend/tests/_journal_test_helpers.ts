/**
 * Shared setup and payload factory helpers for the KrautControl Journal card Vitest suites.
 */

import type { JournalMediaItem, JournalPayload, JournalTimelineItem } from "../src/types.ts";
import { settle, setupDom } from "./dom_helper.ts";

setupDom();

export const {
  KrautControlJournalCard,
  MAX_CACHED_OBJECT_URLS,
  MAX_CONCURRENT_MEDIA_FETCHES,
  formatClimateContext,
  formatJournalTimestamp,
} = await import("../src/cards/journal/journal-card.ts");

export const { dismissFallbackToast } = await import("../src/toast.ts");

/** Open the per-entry `⋮` overflow action menu for `entryId` and settle Lit updates. */
export async function openEntryMenu(
  card: InstanceType<typeof KrautControlJournalCard>,
  entryId: string,
): Promise<HTMLElement> {
  const root = card.shadowRoot!;
  const toggle = root.querySelector<HTMLButtonElement>(`[data-entry-menu-toggle="${entryId}"]`);
  if (!toggle) {
    throw new Error(`Missing [data-entry-menu-toggle="${entryId}"]`);
  }
  toggle.click();
  await settle(card);
  const menu = root.querySelector<HTMLElement>(`[data-entry-menu="${entryId}"]`);
  if (!menu) {
    throw new Error(`Menu [data-entry-menu="${entryId}"] did not open`);
  }
  return menu;
}

export function makeMediaItem(overrides: Partial<JournalMediaItem> = {}): JournalMediaItem {
  return {
    file_path: "snapshots/main_tent/run_002/day014.jpg",
    image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
    captured_at: "2026-06-14T12:00:00+00:00",
    source: "camera",
    exclude_from_timelapse: false,
    ...overrides,
  };
}

export function makeTimelineItem(
  overrides: Partial<JournalTimelineItem> = {},
): JournalTimelineItem {
  return {
    id: "journal-item",
    entry_id: "item-1",
    timestamp_utc: "2026-06-14T12:00:00+00:00",
    run_day: 14,
    phase: "early_veg",
    phase_label: "Early Veg",
    phase_day: 8,
    tags: ["note"],
    tag_labels: ["Note"],
    primary_tag: "note",
    primary_icon: "mdi:note-text-outline",
    text: "",
    starred: false,
    canopy_temp_c: null,
    canopy_rh_pct: null,
    leaf_vpd_kpa: null,
    media: [],
    ...overrides,
  };
}

export function makeJournalPayload(overrides: Partial<JournalPayload> = {}): JournalPayload {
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
        entry_id: "snap-0",
        captured_at: "2026-06-10T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day010.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        slot_key: "2026-06-10:solar_noon",
        source: "camera",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        starred: false,
        exclude_from_timelapse: false,
      },
      {
        entry_id: "abc",
        captured_at: "2026-06-14T12:00:00+00:00",
        file_path: "snapshots/main_tent/run_002/day014.jpg",
        image_url: "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        slot_key: "journal",
        source: "camera",
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        starred: false,
        exclude_from_timelapse: false,
      },
    ],
    timeline: [
      {
        id: "journal-abc",
        entry_id: "abc",
        timestamp_utc: "2026-06-14T12:00:00+00:00",
        run_day: 14,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 8,
        tags: ["training"],
        tag_labels: ["Training"],
        primary_tag: "training",
        primary_icon: "mdi:content-cut",
        text: "Topped above 4th node",
        starred: false,
        canopy_temp_c: 25.0,
        canopy_rh_pct: 60,
        leaf_vpd_kpa: 1.12,
        media: [
          {
            file_path: "snapshots/main_tent/run_002/day014.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day014.jpg",
            captured_at: "2026-06-14T12:00:00+00:00",
            source: "camera",
            slot_key: "journal",
            exclude_from_timelapse: false,
          },
        ],
      },
      {
        id: "journal-snap-0",
        entry_id: "snap-0",
        timestamp_utc: "2026-06-10T12:00:00+00:00",
        run_day: 10,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 4,
        tags: ["snapshot"],
        tag_labels: ["Snapshot"],
        primary_tag: "snapshot",
        primary_icon: "mdi:camera-outline",
        text: "",
        starred: false,
        canopy_temp_c: 24.5,
        canopy_rh_pct: 62,
        leaf_vpd_kpa: 1.05,
        media: [
          {
            file_path: "snapshots/main_tent/run_002/day010.jpg",
            image_url:
              "/api/kraut_control/snapshots/entry-1/snapshots/main_tent/run_002/day010.jpg",
            captured_at: "2026-06-10T12:00:00+00:00",
            source: "camera",
            slot_key: "2026-06-10:solar_noon",
            exclude_from_timelapse: false,
          },
        ],
      },
      {
        id: "journal-phase-0",
        entry_id: "phase-0",
        timestamp_utc: "2026-06-01T08:00:00+00:00",
        run_day: 1,
        phase: "early_veg",
        phase_label: "Early Veg",
        phase_day: 1,
        tags: ["phase_change"],
        tag_labels: ["Phase Change"],
        primary_tag: "phase_change",
        primary_icon: "mdi:flag-outline",
        text: "",
        starred: false,
        canopy_temp_c: null,
        canopy_rh_pct: null,
        leaf_vpd_kpa: null,
        media: [],
      },
    ],
    preset_tags: [
      { id: "note", label: "Note", icon: "mdi:note-text-outline" },
      { id: "training", label: "Training", icon: "mdi:content-cut" },
      { id: "watering_feeding", label: "Watering / Feeding", icon: "mdi:watering-can-outline" },
      { id: "snapshot", label: "Snapshot", icon: "mdi:camera-outline" },
      { id: "phase_change", label: "Phase Change", icon: "mdi:flag-outline" },
    ],
    ...overrides,
  };
}
