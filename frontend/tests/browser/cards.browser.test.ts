/**
 * Real-Chromium Vitest Browser Mode tests for KrautControl Lit components.
 *
 * Verifies real browser CSS layout (`@container >= 680px`), Shadow DOM geometry,
 * SVG bounding boxes (`getBoundingClientRect`), and interactive `<kc-tooltip>`
 * focus/Escape behavior that happy-dom cannot evaluate.
 */

import { expect, test } from "vitest";

import "../../src/components/tooltip.ts";
import { KrautControlActuatorsCard } from "../../src/cards/actuators-card.ts";
import { KrautControlClimateChartCard } from "../../src/cards/climate-chart-card.ts";
import { KrautControlJournalCard } from "../../src/cards/journal-card.ts";
import { KrautControlLightCycleCard } from "../../src/cards/light-cycle-card.ts";
import type {
  ActuatorOverviewPayload,
  ClimateTargetsPayload,
  HomeAssistant,
  JournalPayload,
  LightCyclePayload,
} from "../../src/types.ts";

async function nextFrame(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  if (el?.updateComplete) {
    await el.updateComplete;
  }
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

test("kc-tooltip renders within viewport bounds and dismisses on Escape in real Chromium", async () => {
  const host = document.createElement("div");
  host.style.cssText =
    "position: fixed; top: 80px; right: 12px; display: flex; justify-content: flex-end;";
  host.innerHTML = `<kc-tooltip label="P0" text="P0 Safety Interlock: Emergency thermal cutoff and flowering dark guard protection.">P0</kc-tooltip>`;
  document.body.appendChild(host);

  const tip = host.querySelector("kc-tooltip") as HTMLElement & {
    updateComplete?: Promise<boolean>;
  };
  await nextFrame(tip);

  const trigger = tip.shadowRoot?.querySelector("button.kc-tip-btn") as HTMLButtonElement | null;
  const bubble = tip.shadowRoot?.querySelector("[role='tooltip']") as HTMLElement | null;
  expect(trigger).not.toBeNull();
  expect(bubble).not.toBeNull();
  expect(trigger!.getAttribute("aria-expanded")).toBe("false");

  trigger!.click();
  await nextFrame(tip);

  expect(trigger!.getAttribute("aria-expanded")).toBe("true");
  expect(bubble!.classList.contains("is-open")).toBe(true);
  const rect = bubble!.getBoundingClientRect();
  expect(rect.width).toBeGreaterThan(20);
  expect(rect.height).toBeGreaterThan(10);
  expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
  expect(rect.left).toBeGreaterThanOrEqual(0);

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await nextFrame(tip);
  expect(trigger!.getAttribute("aria-expanded")).toBe("false");
  expect(bubble!.classList.contains("is-open")).toBe(false);

  host.remove();
});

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
        run_number: 1,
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
        estimated_cost: 13.6,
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
      run_number: 1,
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
      estimated_cost: 13.6,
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
        captured_at: "2026-06-15T12:00:00+00:00",
        file_path: "snapshots/browser_tent/run_001/day015.jpg",
        image_url: snapUrl,
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 15,
        slot_key: "morning",
        canopy_temp_c: 24.5,
        canopy_rh_pct: 55,
        leaf_vpd_kpa: 1.15,
      },
    ],
    timeline: [
      {
        id: "j-1",
        kind: "journal",
        entry_id: "j-1",
        timestamp_utc: "2026-06-15T12:00:00+00:00",
        run_day: 15,
        phase: "early_flower",
        phase_label: "Early Flower",
        phase_day: 15,
        category: "note",
        category_label: "Note",
        category_icon: "mdi:note-text-outline",
        text: "Canopy looks healthy in real Chromium.",
      },
    ],
    categories: [{ id: "note", label: "Note", icon: "mdi:note-text-outline" }],
    labels: { title: "Grow Journal" },
  };

  const hass: HomeAssistant = {
    language: "en",
    callWS: async <T>() => payload as unknown as T,
    fetchWithAuth: async () =>
      new Response(new Blob(["fake-img"], { type: "image/png" }), { status: 200 }),
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "820px";
  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "Browser Tent" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = hass;
  await nextFrame(card);
  await new Promise((r) => setTimeout(r, 30));
  await nextFrame(card);

  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  const cardRect = card.getBoundingClientRect();
  expect(cardRect.width).toBeGreaterThanOrEqual(700);
  expect(cardRect.height).toBeGreaterThan(100);
  expect(card.shadowRoot?.textContent || "").toContain("Canopy looks healthy in real Chromium.");
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  // Open Edit Run panel and verify 2-column @container grid on desktop
  const editRunBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
    '[data-toggle-edit-run="true"]',
  );
  editRunBtn!.click();
  await nextFrame(card);
  const formGrid = card.shadowRoot?.querySelector<HTMLElement>(".jr-form-grid");
  expect(formGrid).not.toBeNull();
  expect(getComputedStyle(formGrid!).gridTemplateColumns.split(" ").length).toBe(2);

  // Open Calendar and switch to mobile 360px width -> zero horizontal overflow & 1-column form
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toggle-calendar="true"]')?.click();
  await nextFrame(card);
  wrapper.style.width = "360px";
  await nextFrame(card);
  expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(365);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  expect(getComputedStyle(formGrid!).gridTemplateColumns.split(" ").length).toBe(1);

  // Open Lightbox -> verify focus trap & Escape close in real Chromium
  const thumbBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-snap-idx="0"]');
  expect(thumbBtn).not.toBeNull();
  thumbBtn!.click();
  await nextFrame(card);
  const lbDialog = card.shadowRoot?.querySelector<HTMLElement>(".jr-lightbox-dialog");
  expect(lbDialog).not.toBeNull();
  const lbButtons = Array.from(
    lbDialog!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
  );
  expect(lbButtons.length).toBeGreaterThanOrEqual(2);
  lbButtons[lbButtons.length - 1].focus();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", cancelable: true }));
  await nextFrame(card);
  expect(card.shadowRoot?.activeElement).toBe(lbButtons[0]);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
  await nextFrame(card);
  expect(card.shadowRoot?.querySelector(".jr-lightbox-dialog")).toBeNull();

  wrapper.remove();
});

test("kraut-control-climate-chart-card renders real SVG chart geometry and switches metrics", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsPayload: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Browser Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.browser_tent_leaf_vpd",
      temp: "sensor.browser_tent_temp",
      rh: "sensor.browser_tent_rh",
      status: "sensor.browser_tent_status",
      phase: "select.browser_tent_phase",
    },
    live: { vpd_kpa: 1.15, temp_c: 24.5, rh_pct: 54.0 },
    targets: {
      vpd_kpa: [1.0, 1.3],
      day_temp_c: [23.0, 26.0],
      night_temp_c: [19.0, 22.0],
      rh_pct: [45.0, 55.0],
      hard_max_rh_pct: 65.0,
    },
    photoperiod: {
      mode: "normal",
      is_lights_on: true,
      lights_on_minutes: 360,
      hours_on: 12,
    },
    dark_intervals: [],
    server_now_utc: new Date().toISOString(),
    labels: { title: "Climate History" },
  };

  const hass: HomeAssistant = {
    language: "en",
    states: {
      "sensor.browser_tent_leaf_vpd": { state: "1.15" },
      "sensor.browser_tent_temp": { state: "24.5" },
      "sensor.browser_tent_rh": { state: "54.0" },
    },
    callWS: async <T>(msg: Record<string, unknown>) => {
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload as unknown as T;
      }
      return {
        "sensor.browser_tent_leaf_vpd": [
          { s: "1.05", lu: nowSec - 7200 },
          { s: "1.12", lu: nowSec - 3600 },
          { s: "1.15", lu: nowSec - 60 },
        ],
        "sensor.browser_tent_temp": [
          { s: "24.0", lu: nowSec - 7200 },
          { s: "24.5", lu: nowSec - 60 },
        ],
      } as unknown as T;
    },
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "620px";
  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Browser Tent" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = hass;
  await new Promise((r) => setTimeout(r, 50));
  await nextFrame(card);

  const svg = card.shadowRoot?.querySelector("svg");
  expect(svg).not.toBeNull();
  const svgRect = svg!.getBoundingClientRect();
  expect(svgRect.width).toBeGreaterThan(200);
  expect(svgRect.height).toBeGreaterThan(80);

  const tempBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('button[data-metric="temp"]');
  expect(tempBtn).not.toBeNull();
  tempBtn!.click();
  await nextFrame(card);
  expect(tempBtn!.getAttribute("aria-selected")).toBe("true");

  wrapper.remove();
});

test("kraut-control-actuators-card desktop 680px grid and mobile 360px layout have zero overflow in Chromium", async () => {
  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Browser Tent",
    operating_mode: "autopilot",
    status_entity_id: "sensor.browser_status",
    excluded_count: 1,
    manual_hold_count: 0,
    devices: [
      {
        actuator_id: "fan.exhaust",
        name: "Inline Exhaust Fan 150mm",
        scope: "tent",
        scope_label: "Growbox",
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_level_pct: 40,
        actual_label: "40%",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_level_pct: 60,
        target_preset_mode: null,
        target_label: "60%",
        priority: "P2",
        reason_key: "high_vpd",
        reason_label: "Canopy humidity control",
        control_state: "excluded",
        control_state_label: "Paused",
        excluded: true,
        excluded_until: "2026-12-18T14:00:00Z",
        manual_hold_until: null,
        power_w: 24.5,
      },
    ],
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "712px"; // 680px inner container width after 16px card padding on each side
  const card = new KrautControlActuatorsCard();
  card.setConfig({ growbox: "Browser Tent", show_header: true });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T>() => payload as unknown as T,
  };
  await new Promise((r) => setTimeout(r, 40));
  await nextFrame(card);

  const wrap = card.shadowRoot?.querySelector<HTMLElement>(".ac-wrap");
  const head = card.shadowRoot?.querySelector<HTMLElement>(".ac-table-head");
  expect(wrap).not.toBeNull();
  expect(head).not.toBeNull();
  expect(getComputedStyle(head!).display).toBe("grid");
  expect(wrap!.scrollWidth).toBeLessThanOrEqual(wrap!.clientWidth + 1);

  // Mobile layout (< 680px) hides table head and stays overflow-free
  wrapper.style.width = "360px";
  await nextFrame(card);
  expect(getComputedStyle(head!).display).toBe("none");
  expect(wrap!.scrollWidth).toBeLessThanOrEqual(wrap!.clientWidth + 1);

  wrapper.remove();
});

test("kraut-control-light-cycle-card renders 24h SVG geometry and aligned live marker in Chromium", async () => {
  const payload: LightCyclePayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Flower Tent",
    genetics_type: "photoperiod",
    mode: "normal",
    is_lights_on: false,
    is_dimmable: true,
    lights_on_time: "20:00",
    lights_off_time: "08:00",
    lights_on_minutes: 1200,
    lights_off_minutes: 480,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: true,
    quiet_hours_start: "22:00",
    quiet_hours_end: "07:00",
    quiet_hours_start_minutes: 1320,
    quiet_hours_end_minutes: 420,
    dark_period_light_leak_guard: true,
    server_local_minutes: 720,
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "540px";
  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Flower Tent", show_header: true });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = {
    language: "en",
    states: {},
    callWS: async <T>() => payload as unknown as T,
  };
  await new Promise((r) => setTimeout(r, 40));
  await nextFrame(card);

  const svg = card.shadowRoot?.querySelector<SVGSVGElement>("svg.lc-svg");
  const nowLbl = card.shadowRoot?.querySelector<HTMLElement>(".lc-now-lbl");
  expect(svg).not.toBeNull();
  expect(nowLbl).not.toBeNull();
  const svgRect = svg!.getBoundingClientRect();
  const lblRect = nowLbl!.getBoundingClientRect();
  expect(svgRect.width).toBeGreaterThan(400);
  expect(svgRect.height).toBeGreaterThan(20);
  // At 12:00 (midpoint), label center matches SVG center within 4px
  const svgCenterX = svgRect.left + svgRect.width / 2;
  const lblCenterX = lblRect.left + lblRect.width / 2;
  expect(Math.abs(lblCenterX - svgCenterX)).toBeLessThanOrEqual(4);

  wrapper.remove();
});
