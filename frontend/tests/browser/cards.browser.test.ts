/**
 * Real-Chromium Vitest Browser Mode tests for KrautControl Lit components.
 *
 * Verifies real browser CSS layout (`@container >= 680px`), Shadow DOM geometry,
 * SVG bounding boxes (`getBoundingClientRect`), and interactive `<kc-tooltip>`
 * focus/Escape behavior that happy-dom cannot evaluate.
 */

import { expect, test } from "vitest";

import "../../src/components/tooltip.ts";
import enFieldGuideLocale from "../../../custom_components/kraut_control/locale/field_guide/en.json";
import { KrautControlActuatorsCard } from "../../src/cards/actuators/actuators-card.ts";
import { KrautControlCameraCard } from "../../src/cards/camera/camera-card.ts";
import { KrautControlClimateChartCard } from "../../src/cards/climate_chart/climate-chart-card.ts";
import { KrautControlCuringCard } from "../../src/cards/curing/curing-card.ts";
import { KrautControlFieldGuideCard } from "../../src/cards/field_guide/field-guide-card.ts";
import { KrautControlIrrigationCard } from "../../src/cards/irrigation/irrigation-card.ts";
import { KrautControlJournalCard } from "../../src/cards/journal/journal-card.ts";
import { KrautControlLightCycleCard } from "../../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../../src/cards/nav/nav-card.ts";
import { KrautControlOverviewCard } from "../../src/cards/overview/overview-card.ts";
import { KrautControlPhaseTipCard } from "../../src/cards/phase_tip/phase-tip-card.ts";
import { KrautControlRunCard } from "../../src/cards/run/run-card.ts";
import { KrautControlSettingsCard } from "../../src/cards/settings/settings-card.ts";
import { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import type {
  ActuatorOverviewPayload,
  CameraOverviewPayload,
  ClimateTargetsPayload,
  CuringOverviewPayload,
  GrowboxOverviewPayload,
  HomeAssistant,
  IrrigationOverviewPayload,
  JournalPayload,
  LightCyclePayload,
  NavSummaryPayload,
  PhaseTipPayload,
  RunOverviewPayload,
  SettingsCatalogPayload,
} from "../../src/types.ts";

async function nextFrame(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  if (el?.updateComplete) {
    await el.updateComplete;
  }
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
}

async function waitForShadow<T extends Element>(
  host: HTMLElement & { updateComplete?: Promise<boolean> },
  selector: string,
  timeoutMs = 2000,
): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    await nextFrame(host);
    const found = host.shadowRoot?.querySelector<T>(selector);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for "${selector}" in <${host.tagName.toLowerCase()}>`);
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

  // Top-edge tooltip (< 8px from viewport top) automatically flips downward into viewport bounds
  host.style.top = "4px";
  trigger!.click();
  await nextFrame(tip);
  expect(bubble!.classList.contains("is-bottom")).toBe(true);
  expect(bubble!.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
  trigger!.click();
  await nextFrame(tip);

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
        selector: "current",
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
      selector: "current",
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
  await waitForShadow(card, '[data-toggle-edit-run="true"]');

  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  expect(getComputedStyle(haCard!).display).toBe("block");
  expect(getComputedStyle(haCard!).overflow).toBe("visible");
  const cardRect = card.getBoundingClientRect();
  expect(cardRect.width).toBeGreaterThanOrEqual(700);
  expect(cardRect.height).toBeGreaterThan(100);
  expect(card.shadowRoot?.textContent || "").toContain("Canopy looks healthy in real Chromium.");
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  // Photos tab switches to 4-column grid at 820px and 2-column grid at 360px
  card.shadowRoot?.querySelector<HTMLButtonElement>('button[data-filter="snapshot"]')?.click();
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
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  expect(getComputedStyle(formGrid!).gridTemplateColumns.split(" ").length).toBe(1);
  expect(getComputedStyle(photoGrid!).gridTemplateColumns.split(" ").length).toBe(2);

  // Export drawer also fits cleanly at 360px with zero horizontal overflow
  card.shadowRoot?.querySelector<HTMLButtonElement>('[data-toggle-export="true"]')?.click();
  await nextFrame(card);
  expect(card.shadowRoot?.querySelector('[data-export-panel="true"]')).not.toBeNull();
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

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
  const svg = await waitForShadow<SVGSVGElement>(card, "svg");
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

test("kraut-control-actuators-card desktop 820px grid, 412px narrow, and 360px mobile layout have zero overflow in Chromium", async () => {
  const payload: ActuatorOverviewPayload = {
    found: true,
    language: "de",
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
        role_label: "Abluft",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_level_pct: 40,
        actual_label: "Stufe 2 (20 %)",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
        target_level_pct: 60,
        target_preset_mode: null,
        target_label: "60%",
        priority: "P2",
        reason_key: "high_vpd",
        reason_label: "passive Abluftkühlung",
        control_state: "excluded",
        control_state_label: "Pausiert",
        excluded: true,
        excluded_until: "2026-12-18T14:00:00Z",
        manual_hold_until: null,
        power_w: 24.5,
      },
      {
        actuator_id: "humidifier.dehum",
        name: "Entfeuchter Zelt",
        scope: "tent",
        scope_label: "Growbox",
        role: "dehumidifier",
        role_label: "Luftentfeuchter",
        icon: "mdi:air-humidifier-off",
        actual_is_on: false,
        actual_level_pct: null,
        actual_label: "Nicht verfügbar",
        is_unavailable: true,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
        target_level_pct: 52,
        target_preset_mode: null,
        target_label: "52 % rF",
        priority: "P1",
        reason_key: "actuator_unavailable",
        reason_label: "verknüpfter Aktor nicht verfügbar",
        control_state: "unavailable",
        control_state_label: "Nicht verfügbar",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
    ],
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "820px";
  const card = new KrautControlActuatorsCard();
  card.setConfig({ growbox: "Browser Tent", show_header: true, language: "de" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = {
    language: "de",
    states: {},
    callWS: async <T>() => payload as unknown as T,
  };
  const head = await waitForShadow<HTMLElement>(card, ".ac-table-head");
  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  expect(getComputedStyle(haCard!).display).toBe("block");
  expect(getComputedStyle(haCard!).overflow).toBe("visible");
  expect(getComputedStyle(head).display).toBe("grid");
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  // Tier 1 shows both fault & paused chips + >= 32px Resume all button
  const faultChip = card.shadowRoot?.querySelector<HTMLElement>(".ac-status-chip.is-fault");
  const resumeAllBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ac-resume-all-btn");
  expect(faultChip?.textContent).toContain("1 Störung");
  expect(resumeAllBtn).not.toBeNull();
  expect(resumeAllBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

  // Opening duration drawer renders >= 32px touch-friendly buttons with zero overflow
  card.shadowRoot?.querySelector<HTMLButtonElement>(".ac-extend-btn")?.click();
  await nextFrame(card);
  const menuBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ac-menu-btn");
  expect(menuBtn).not.toBeNull();
  expect(menuBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

  // Lung-Room 412px narrow layout & 360px mobile baseline
  for (const w of ["412px", "360px"]) {
    wrapper.style.width = w;
    await nextFrame(card);
    expect(getComputedStyle(head).display).toBe("none");
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  }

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
  const svg = await waitForShadow<SVGSVGElement>(card, "svg.lc-svg");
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

  // Verify 06:00 and 18:00 axis labels sit centered under 25% and 75% ticks
  const axisLabels = Array.from(
    card.shadowRoot?.querySelectorAll<HTMLElement>(".lc-axis-lbl") ?? [],
  );
  expect(axisLabels.length).toBe(5);
  const lbl06Rect = axisLabels[1].getBoundingClientRect();
  const lbl18Rect = axisLabels[3].getBoundingClientRect();
  expect(
    Math.abs(lbl06Rect.left + lbl06Rect.width / 2 - (svgRect.left + svgRect.width * 0.25)),
  ).toBeLessThanOrEqual(3);
  expect(
    Math.abs(lbl18Rect.left + lbl18Rect.width / 2 - (svgRect.left + svgRect.width * 0.75)),
  ).toBeLessThanOrEqual(3);

  // Sub-tracks & fixed bar height hold on 360px mobile with zero horizontal overflow
  wrapper.style.width = "360px";
  await nextFrame(card);
  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  expect(svg!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  expect(card.shadowRoot?.querySelectorAll(".lc-subtrack").length).toBe(2);

  wrapper.remove();
});

test("kraut-control-phase-tip-card adapts target grid via @container, renders inline Markdown safely, and has zero overflow at 360px", async () => {
  const payload: PhaseTipPayload = {
    found: true,
    language: "de",
    entry_id: "e1",
    growbox: "Blütezelt",
    phase: "late_flower",
    phase_entity_id: "select.blutezelt_growth_phase",
    heading: "Kraut-Guide · Phasen-Tipp",
    phase_title: "Späte Blüte (Terpen-Finish)",
    custom_recipe_name: "Terpen-Finish",
    targets_label: "Ziele",
    targets_summary: "21–23 °C · 40–45% rF · VPD 1,35–1,55 kPa",
    targets: [
      { key: "temp", label: "Temperatur", value: "21–23 °C", detail: "Nacht 17–19 °C" },
      { key: "rh", label: "Ziel-rF", value: "40–45% rF", detail: "Max 52% rF" },
      { key: "vpd", label: "Blatt-VPD", value: "1,35–1,55 kPa" },
      { key: "dli", label: "DLI", value: "35–42 mol/m²/d", detail: "810–972 µmol/m²/s" },
    ],
    deviates_label: "Abweichend von der Empfehlung",
    rec_short: "Empf.",
    deviations: [
      {
        label: "Tag-Temp",
        configured: "21–23 °C",
        recommended: "22–24 °C",
        source: "Rezept: Terpen-Finish",
      },
    ],
    tips: [
      "Botrytis-Schutz: rF bei `42–48%` auf den **Brakteen** halten (<img src=x onerror=alert(1)>).",
      "**Wann weiter:** **Grow abschließen (Trocknung)** auslösen.",
    ],
    substrate_tips: [
      {
        label: "Substrat",
        name: "Coco / Steinwolle",
        vwc_band: "50–68",
        tip: "Nährlösung bei `pH 5,6–6,2` geben.",
      },
    ],
    field_guide_path: "field-guide",
    chapter_label: "Vollständiges Kapitel lesen: 08 — Ernte",
    chapter_url: "https://example.invalid/ch08.md",
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "680px";
  const card = new KrautControlPhaseTipCard();
  card.setConfig({ growbox: "Blütezelt", show_header: true, language: "de" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = {
    language: "de",
    states: {},
    callWS: async <T>() => payload as unknown as T,
  };

  const grid = await waitForShadow<HTMLElement>(card, ".pt-targets-grid");
  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  expect(getComputedStyle(grid).gridTemplateColumns.split(" ").length).toBe(4);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  expect(card.shadowRoot?.textContent || "").not.toContain("**Wann weiter:**");
  expect(card.shadowRoot?.textContent || "").not.toContain("`42–48%`");
  expect(card.shadowRoot?.querySelector("img")).toBeNull();

  // Clickable Phase pill dispatches composed hass-more-info
  let moreInfoId = "";
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>(".pt-phase-btn")?.click();
  expect(moreInfoId).toBe("select.blutezelt_growth_phase");

  // 360px mobile collapses target grid to 2 columns with zero horizontal overflow,
  // and trailing chapter link word + open-in-new icon stay glued on the same line
  wrapper.style.width = "360px";
  await nextFrame(card);
  expect(getComputedStyle(grid).gridTemplateColumns.split(" ").length).toBe(2);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  const chapterTail = card.shadowRoot?.querySelector<HTMLElement>(".pt-chapter-tail");
  expect(chapterTail).not.toBeNull();
  expect(getComputedStyle(chapterTail!).whiteSpace).toBe("nowrap");

  wrapper.remove();
});

test("kraut-control-status-card renders integrated Tier-1 alerts, timers, and zero overflow at 360px in Chromium", async () => {
  const futureIso = new Date(Date.now() + 14 * 60_000).toISOString();
  const wrapper = document.createElement("div");
  wrapper.style.width = "560px";
  const card = new KrautControlStatusCard();
  card.setConfig({
    entity: "sensor.browser_tent_status",
    resume_entity: "button.browser_tent_resume",
    maintenance_pause_ends_entity: "sensor.browser_tent_maint_ends",
    language: "de",
    alerts: [
      {
        entity: "binary_sensor.browser_tent_fault",
        kind: "device_fault",
        severity: "error",
        detail_attribute: "fault_summary",
      },
      {
        entity: "binary_sensor.browser_room_mold",
        kind: "lung_room_mold_risk",
        severity: "error",
        navigation_path: "lung-rooms",
      },
    ],
  });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  card.hass = {
    language: "de",
    locale: { language: "de" },
    states: {
      "sensor.browser_tent_status": {
        state: "out_of_range",
        attributes: {
          status_reason:
            "Zu feucht · Entfeuchter läuft auf Maximalstufe, Blatt-Taupunktabstand kritisch",
          active_priority: "P1_MOLD_GUARD",
          maintenance_pause_active: true,
          excluded_actuators_count: 1,
          excluded_actuator_names: ["Steckdose Umluft"],
        },
      },
      "sensor.browser_tent_maint_ends": { state: futureIso },
      "binary_sensor.browser_tent_fault": {
        state: "on",
        attributes: {
          fault_summary: "Abluftventilator nicht verfügbar, Luftbefeuchter-Tank leer",
        },
      },
      "binary_sensor.browser_room_mold": { state: "on", attributes: {} },
    },
    callWS: async <T>() => ({}) as T,
  };

  const haCard = await waitForShadow<HTMLElement>(card, "ha-card.tone-red");
  // Outer card escalates to tone-red while controller state icon keeps truthful state-tone-amber
  expect(haCard.classList.contains("state-tone-amber")).toBe(true);
  expect(card.shadowRoot?.querySelectorAll(".st-alert-item").length).toBe(2);
  expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

  // Verify exact 56px HA hui-tile-card left text edge alignment (10px pad + 36px icon + 10px gap = 56px + 1px border)
  const titleEl = card.shadowRoot?.querySelector<HTMLElement>(".st-state-title");
  expect(titleEl).not.toBeNull();
  const textOffsetFromCardInnerLeft =
    titleEl!.getBoundingClientRect().left -
    (haCard.getBoundingClientRect().left + haCard.clientLeft);
  expect(Math.abs(textOffsetFromCardInnerLeft - 56)).toBeLessThanOrEqual(1.5);

  // Clicking primary button dispatches composed hass-more-info
  let moreInfoId = "";
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  card.shadowRoot?.querySelector<HTMLButtonElement>(".st-primary-btn")?.click();
  expect(moreInfoId).toBe("sensor.browser_tent_status");

  // 360px mobile keeps zero horizontal overflow with stacked alerts, timer, paused chip & resume
  wrapper.style.width = "360px";
  await nextFrame(card);
  expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

  wrapper.remove();
});

test("kraut-control-climate-chart-card renders Bullet-Gauge, segmented ranges, tooltips, and zero overflow at 412px and 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const wrapper = document.createElement("div");
  wrapper.style.width = "560px";
  const card = new KrautControlClimateChartCard();
  card.setConfig({
    growbox: "Blütezelt",
    language: "de",
    show_header: true,
    default_metric: "rh",
  });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  card.hass = {
    language: "de",
    locale: { language: "de" },
    states: {
      "sensor.browser_vpd": { state: "1.28" },
      "sensor.browser_temp": { state: "25.4" },
      "sensor.browser_rh": { state: "58.0" },
      "sensor.browser_status": { state: "optimal", attributes: { is_lights_on: true } },
      "select.browser_phase": { state: "early_flower" },
    },
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      if (msg.type === "kraut_control/climate_targets") {
        const payload: ClimateTargetsPayload = {
          found: true,
          language: "de",
          entry_id: "cc-b1",
          growbox: "Blütezelt",
          phase: "early_flower",
          phase_label: "Frühe Blüte",
          entities: {
            vpd: "sensor.browser_vpd",
            temp: "sensor.browser_temp",
            rh: "sensor.browser_rh",
            status: "sensor.browser_status",
            phase: "select.browser_phase",
          },
          live: { vpd_kpa: 1.28, temp_c: 25.4, rh_pct: 58.0 },
          targets: {
            vpd_kpa: [1.0, 1.35],
            day_temp_c: [24.0, 26.5],
            night_temp_c: [19.5, 21.5],
            rh_pct: [45.0, 55.0],
            hard_max_rh_pct: 60.0,
            akf_cap_active: true,
          },
          photoperiod: {
            mode: "normal",
            is_lights_on: true,
            lights_on_minutes: 360,
            hours_on: 12,
            tz_offset_minutes: 60,
          },
          dark_intervals: [
            [new Date(nowMs - 18 * h).toISOString(), new Date(nowMs - 6 * h).toISOString()],
          ],
          server_now_utc: new Date(nowMs).toISOString(),
        };
        return payload as T;
      }
      const eid = ((msg.entity_ids as string[] | undefined) ?? ["sensor.browser_rh"])[0];
      return {
        [eid]: [
          { s: "49.0", lu: (nowMs - 16 * h) / 1000 },
          { s: "61.5", lu: (nowMs - 9 * h) / 1000 },
          { s: "58.0", lu: (nowMs - 30_000) / 1000 },
        ],
      } as T;
    },
  };

  const plotSvg = await waitForShadow<SVGSVGElement>(card, "svg.cc-plot-svg");
  const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
  expect(haCard).not.toBeNull();
  expect(getComputedStyle(haCard!).display).toBe("block");
  expect(getComputedStyle(haCard!).overflow).toBe("visible");
  expect(plotSvg.getBoundingClientRect().height).toBeGreaterThanOrEqual(160);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  // Horizontal Bullet-Gauge renders target band, AKF ceiling tick, and clamped live needle
  const bullet = card.shadowRoot?.querySelector<HTMLElement>(".cc-bullet");
  const needle = card.shadowRoot?.querySelector<HTMLElement>(".cc-bullet-needle");
  expect(bullet).not.toBeNull();
  expect(needle).not.toBeNull();
  expect(bullet!.getBoundingClientRect().width).toBeGreaterThan(200);
  expect(card.shadowRoot?.querySelector(".cc-bullet-ceil-tick")).not.toBeNull();

  // Toolbar range switcher and sensor drill-down button share identical 36px height
  const rangesEl = card.shadowRoot?.querySelector<HTMLElement>(".cc-ranges");
  const moreInfoBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".cc-more-info-btn");
  expect(rangesEl).not.toBeNull();
  expect(moreInfoBtn).not.toBeNull();
  expect(
    Math.abs(
      rangesEl!.getBoundingClientRect().height - moreInfoBtn!.getBoundingClientRect().height,
    ),
  ).toBeLessThanOrEqual(1);

  // Toolbar sensor drill-down dispatches composed hass-more-info
  let moreInfoId = "";
  card.addEventListener("hass-more-info", (ev) => {
    moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
  });
  moreInfoBtn?.click();
  expect(moreInfoId).toBe("sensor.browser_rh");

  // 412px 1-column HA section width & 360px mobile maintain zero horizontal overflow
  wrapper.style.width = "412px";
  await nextFrame(card);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  wrapper.style.width = "360px";
  await nextFrame(card);
  expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

  wrapper.remove();
});

test("kraut-control-field-guide-card responds to @container width, renders SVGs, and blocks Markdown XSS in Chromium", async () => {
  window.sessionStorage?.clear?.();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/__browser_fg_locale/")) {
      return new Response(JSON.stringify(enFieldGuideLocale), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  const wrapper = document.createElement("div");
  wrapper.style.width = "820px";
  const card = new KrautControlFieldGuideCard();
  try {
    card.setConfig({
      type: "custom:kraut-control-field-guide-card",
      language: "en",
      available_locales: ["en", "de"],
      locale_base_url: "/__browser_fg_locale",
      tent_contexts: [
        {
          entry_id: "fg-e1",
          name: "Browser Flower Tent",
          phase: "early_flower",
          genetics: "photoperiod",
          is_lights_on: true,
          ai_task_entity: "ai_task.local",
          targets: {
            day_temp_c: [24, 25],
            night_temp_c: [20, 21],
            rh_pct: [48, 52],
            max_rh_pct: 58,
            vpd_kpa: [1.2, 1.4],
            dli: [40, 50],
            dp_spread_c: 3.0,
            hours_on: 12,
          },
          entities: {
            status: "sensor.fg_status",
            temp: "sensor.fg_temp",
            rh: "sensor.fg_rh",
            vpd: "sensor.fg_vpd",
            dp_spread: "sensor.fg_dp",
            condensation_risk: "binary_sensor.fg_cond",
            dli: "sensor.fg_dli",
          },
        },
        {
          entry_id: "fg-e2",
          name: "Browser Dry Tent",
          phase: "drying",
          genetics: "photoperiod",
          is_lights_on: false,
        },
      ],
      setup_advisor: [
        {
          growbox: "Browser Flower Tent",
          setup_stage: "precision",
          observed_hours: 96,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Precision Autopilot",
              capabilities: [
                {
                  subsystem: "light",
                  label: "Grow light",
                  tier: "variable",
                  tier_code: "T4",
                  tier_label: "Variable / Loop",
                  importance: "core",
                  importance_label: "Core",
                  advisor_status: "",
                  detail: "0 W power relay, PPFD sensor",
                },
                {
                  subsystem: "dehumidification",
                  label: "Dehumidification",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "high",
                  importance_label: "High",
                  advisor_status: "bottleneck",
                  recommendation_code: "add_dehumidifier",
                  detail: "",
                },
                {
                  subsystem: "heating",
                  label: "Heating",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "situational",
                  importance_label: "Situational",
                  advisor_status: "room_ok",
                  advisor_status_label: "Not needed for your room ✓",
                  detail: "",
                },
                {
                  subsystem: "cooling",
                  label: "Cooling",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "situational",
                  importance_label: "Situational",
                  advisor_status: "",
                  detail: "",
                },
              ],
              recommendations: [
                {
                  code: "add_dehumidifier",
                  priority: "P1",
                  title: "Dehumidifier (Lung Room)",
                  reason: "Humidity exceeded target for 18.4% of the last 96 h.",
                },
              ],
            },
          },
        },
        {
          growbox: "Browser Dry Tent",
          setup_stage: "full",
          observed_hours: 120,
          warmup_hours: 72,
          warmup_complete: true,
          i18n: {
            en: {
              setup_stage_label: "Full Autopilot",
              capabilities: [
                {
                  subsystem: "light",
                  label: "Grow light",
                  tier: "none",
                  tier_code: "T0",
                  tier_label: "Not configured",
                  importance: "not_needed",
                  importance_label: "Not needed",
                  advisor_status: "not_needed",
                  advisor_status_label: "Not needed for this phase",
                  detail: "",
                },
              ],
              recommendations: [],
            },
          },
        },
      ],
    });
    wrapper.appendChild(card);
    document.body.appendChild(wrapper);
    card.hass = {
      language: "en",
      states: {
        "sensor.fg_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.fg_temp": { state: "24.5" },
        "sensor.fg_rh": { state: "63" },
        "sensor.fg_vpd": { state: "1.28" },
        "sensor.fg_dp": { state: "1.4" },
        "binary_sensor.fg_cond": { state: "on" },
        "sensor.fg_dli": { state: "42.0" },
      },
      callWS: async <T>() =>
        ({
          response: {
            camera_attached: false,
            analysis:
              "Check [a](https://a.de/onclick=alert(1)//) [b](https://b.de/\u0000TOK0\u0000) and **VPD**.",
          },
        }) as unknown as T,
    };
    await waitForShadow(card, ".diag-workspace");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(getComputedStyle(haCard!).overflow).toBe("visible");
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    expect(card.shadowRoot?.querySelector(".lang-switch")).toBeNull();
    expect(card.shadowRoot?.querySelector(".subtitle")).toBeNull();
    expect(
      card.shadowRoot?.querySelector('.fg-title ha-icon[icon="mdi:book-open-variant"]'),
    ).not.toBeNull();
    const tabWrap = card.shadowRoot?.querySelector<HTMLElement>(".fg-tab-bar-wrap");
    expect(tabWrap).not.toBeNull();
    expect(tabWrap!.classList.contains("can-scroll-right")).toBe(false);

    // Tab 1 (Diagnostics): 820px renders 2-column Master-Detail split with mini botanical SVGs
    const diagWorkspace = card.shadowRoot?.querySelector<HTMLElement>(".diag-workspace");
    expect(diagWorkspace).not.toBeNull();
    expect(getComputedStyle(diagWorkspace!).gridTemplateColumns.split(" ").length).toBe(2);
    expect(card.shadowRoot?.querySelectorAll(".diag-sym-thumb svg").length).toBeGreaterThanOrEqual(
      4,
    );
    const symWrap = card.shadowRoot?.querySelector<HTMLElement>(".diag-sym-strip-wrap");
    expect(symWrap!.classList.contains("can-scroll-right")).toBe(false);

    // Select Flowers -> Botrytis with active condensation risk and check 360px zero-overflow
    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-zone="flowers"]')?.click();
    await nextFrame(card);
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    expect(symWrap!.classList.contains("can-scroll-right")).toBe(true);
    const diagResult = card.shadowRoot?.querySelector<HTMLElement>(".result-box");
    expect(diagResult!.scrollWidth).toBeLessThanOrEqual(diagResult!.clientWidth + 1);
    const diagLiveChips = Array.from(
      card.shadowRoot?.querySelectorAll<HTMLElement>(".diag-live-chip") || [],
    );
    expect(diagLiveChips.length).toBe(3);
    for (const chip of diagLiveChips) {
      expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth + 1);
    }

    wrapper.style.width = "820px";
    await nextFrame(card);
    card.shadowRoot?.getElementById("tab-calculators")?.click();
    await waitForShadow(card, ".calc-subnav");
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector(".panel-card")).toBeNull();
    const calcSubnav = card.shadowRoot?.querySelector<HTMLElement>(".calc-subnav");
    expect(calcSubnav).not.toBeNull();
    expect(getComputedStyle(calcSubnav!).gridTemplateColumns.split(" ").length).toBe(4);
    const calcSplit = card.shadowRoot?.querySelector<HTMLElement>(".calc-split");
    expect(calcSplit).not.toBeNull();
    expect(getComputedStyle(calcSplit!).gridTemplateColumns.split(" ").length).toBe(2);
    const dliSvg = card.shadowRoot?.querySelector<SVGSVGElement>('[data-chart-slot="dli"] svg');
    expect(dliSvg).not.toBeNull();
    expect(dliSvg!.getBoundingClientRect().width).toBeGreaterThan(200);

    // 560px crosses @container (max-width: 680px) -> collapses to 1 column & 2x2 calculator subnav
    wrapper.style.width = "560px";
    await nextFrame(card);
    expect(getComputedStyle(calcSplit!).gridTemplateColumns.split(" ").length).toBe(1);
    expect(getComputedStyle(calcSubnav!).gridTemplateColumns.split(" ").length).toBe(2);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // 360px mobile: zero overflow & zero badge overflow across all 4 calculators + zero-CLS live bar
    wrapper.style.width = "360px";
    await nextFrame(card);
    const liveBar = card.shadowRoot?.querySelector<HTMLElement>("[data-calc-live-bar]");
    const syncedHeight = liveBar ? liveBar.getBoundingClientRect().height : 0;
    const ppfdSlider = card.shadowRoot?.getElementById("in-ppfd") as HTMLInputElement | null;
    if (ppfdSlider) {
      ppfdSlider.value = "940";
      ppfdSlider.dispatchEvent(new Event("input"));
      await nextFrame(card);
    }
    const simHeight = liveBar ? liveBar.getBoundingClientRect().height : 0;
    expect(Math.abs(simHeight - syncedHeight)).toBeLessThanOrEqual(2);
    for (const kind of ["dli", "vpd", "night", "ec"] as const) {
      card.shadowRoot?.querySelector<HTMLButtonElement>(`[data-calc="${kind}"]`)?.click();
      await nextFrame(card);
      expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
      const haRight = haCard!.getBoundingClientRect().right;
      for (const pill of card.shadowRoot?.querySelectorAll<HTMLElement>(".calc-status-pill") ||
        []) {
        expect(pill.getBoundingClientRect().right).toBeLessThanOrEqual(haRight + 1);
      }
    }
    // At 360px, underline tab bar stays single-row and exposes right scroll cue
    const tabBar = card.shadowRoot?.querySelector<HTMLElement>(".tab-bar");
    expect(tabBar!.getBoundingClientRect().height).toBeLessThanOrEqual(46);
    expect(tabWrap!.classList.contains("can-scroll-right")).toBe(true);

    // AI Check tab: full-width multiline textarea, in-flow inline sources drawer (zero clipping),
    // and NUL-sentinel Markdown XSS safety across desktop (820px) and mobile (360px)
    wrapper.style.width = "820px";
    card.shadowRoot?.getElementById("tab-ai_check")?.click();
    await waitForShadow(card, "#btn-ai-sources");
    await nextFrame(card);
    const sourcesBtn = card.shadowRoot?.getElementById(
      "btn-ai-sources",
    ) as HTMLButtonElement | null;
    expect(sourcesBtn).not.toBeNull();
    sourcesBtn!.click();
    await nextFrame(card);
    const sourcesDrawer = card.shadowRoot?.getElementById("ai-sources-drawer");
    const sourcesGrid = card.shadowRoot?.querySelector<HTMLElement>(".ai-sources-grid");
    expect(sourcesDrawer).not.toBeNull();
    expect(getComputedStyle(sourcesGrid!).gridTemplateColumns.split(" ").length).toBe(2);
    expect(sourcesDrawer!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      haCard!.getBoundingClientRect().bottom + 1,
    );

    wrapper.style.width = "360px";
    await nextFrame(card);
    const focusTextarea = card.shadowRoot?.getElementById("in-ai-focus");
    expect(focusTextarea).not.toBeNull();
    expect(focusTextarea!.getBoundingClientRect().width).toBeGreaterThanOrEqual(300);
    expect(getComputedStyle(sourcesGrid!).gridTemplateColumns.split(" ").length).toBe(1);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    wrapper.style.width = "820px";
    await nextFrame(card);
    await card._runAiCheck();
    await nextFrame(card);
    const anchors = Array.from(
      card.shadowRoot?.querySelectorAll<HTMLAnchorElement>(".ai-md a") || [],
    );
    expect(anchors.length).toBe(2);
    for (const a of anchors) {
      expect(a.hasAttribute("onclick")).toBe(false);
      expect(a.getAttribute("href")?.startsWith("https://")).toBe(true);
    }
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Targets tab: zero-clipping desktop tables (820px), responsive 2-col stacked rows (360px),
    // HTML+SVG VWC corridors without scroll, clickable more-info chips, and collapsible 60/60 checklist
    wrapper.style.width = "820px";
    card.shadowRoot?.getElementById("tab-targets")?.click();
    await waitForShadow(card, "details.targets-checklist");
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    for (const tw of card.shadowRoot?.querySelectorAll<HTMLElement>(".targets-table-wrap") || []) {
      expect(tw.scrollWidth).toBeLessThanOrEqual(tw.clientWidth + 1);
    }
    const targetsChecklist = card.shadowRoot?.querySelector<HTMLDetailsElement>(
      "details.targets-checklist",
    );
    expect(targetsChecklist).not.toBeNull();
    expect(targetsChecklist!.open).toBe(false);
    let targetsMoreInfo = "";
    card.addEventListener("hass-more-info", (ev) => {
      targetsMoreInfo = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
    });
    card.shadowRoot?.querySelector<HTMLButtonElement>("tr.row-active button.live-inline")?.click();
    expect(targetsMoreInfo.length).toBeGreaterThan(0);

    // 360px mobile: 1-line key-value rows with hidden thead & empty "—" metrics, zero table scroll
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    const phaseThead = card.shadowRoot?.querySelector<HTMLElement>(".targets-phase-table thead");
    expect(getComputedStyle(phaseThead!).display).toBe("none");
    const activeRow = card.shadowRoot?.querySelector<HTMLElement>(
      ".targets-phase-table tbody tr.row-active",
    );
    expect(getComputedStyle(activeRow!).display).toBe("flex");
    expect(getComputedStyle(activeRow!).flexDirection).toBe("column");
    const metricCell = activeRow!.querySelector<HTMLElement>("td.targets-cell-metric");
    expect(getComputedStyle(metricCell!).flexDirection).toBe("row");
    const emptyMetricCell = card.shadowRoot?.querySelector<HTMLElement>(
      ".targets-phase-table td.is-empty",
    );
    expect(emptyMetricCell).not.toBeNull();
    expect(getComputedStyle(emptyMetricCell!).display).toBe("none");
    for (const tw of card.shadowRoot?.querySelectorAll<HTMLElement>(".targets-table-wrap") || []) {
      expect(tw.scrollWidth).toBeLessThanOrEqual(tw.clientWidth + 1);
    }
    const vwcBox = card.shadowRoot?.querySelector<HTMLElement>(".vwc-chart-box");
    expect(vwcBox).not.toBeNull();
    expect(vwcBox!.scrollWidth).toBeLessThanOrEqual(vwcBox!.clientWidth + 1);

    // Setup tab: follows #sel-tent, top-first recommendations, zero-scroll 820px & 360px layout,
    // and wrap-safe All-Good banner (no badge overflow at 360px)
    wrapper.style.width = "820px";
    card.shadowRoot?.getElementById("tab-setup")?.click();
    await waitForShadow(card, ".setup-table-wrap");
    await nextFrame(card);
    expect(card.shadowRoot?.querySelectorAll(".setup-report").length).toBe(1);
    expect(card.shadowRoot?.querySelector(".setup-report-title")?.textContent).toContain(
      "Browser Flower Tent",
    );
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    const setupWrap = card.shadowRoot?.querySelector<HTMLElement>(".setup-table-wrap");
    expect(setupWrap).not.toBeNull();
    expect(setupWrap!.scrollWidth).toBeLessThanOrEqual(setupWrap!.clientWidth + 1);
    const recBoxEl = card.shadowRoot?.querySelector<HTMLElement>(".setup-rec-box");
    const setupTableEl = card.shadowRoot?.querySelector<HTMLElement>(".setup-table");
    expect(recBoxEl).not.toBeNull();
    expect(setupTableEl).not.toBeNull();
    expect(recBoxEl!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      setupTableEl!.getBoundingClientRect().top + 1,
    );

    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    expect(setupWrap!.scrollWidth).toBeLessThanOrEqual(setupWrap!.clientWidth + 1);
    const setupThead = card.shadowRoot?.querySelector<HTMLElement>(".setup-table thead");
    expect(getComputedStyle(setupThead!).display).toBe("none");
    const firstSetupRow = card.shadowRoot?.querySelector<HTMLElement>(".setup-table tbody tr");
    expect(getComputedStyle(firstSetupRow!).display).toBe("grid");
    const emptySetupDetail = card.shadowRoot?.querySelector<HTMLElement>(
      ".setup-table td.setup-detail-cell.is-empty",
    );
    expect(emptySetupDetail).not.toBeNull();
    expect(getComputedStyle(emptySetupDetail!).display).toBe("none");
    const setupLinkTail = card.shadowRoot?.querySelector<HTMLElement>(".setup-link-tail");
    expect(setupLinkTail).not.toBeNull();
    expect(getComputedStyle(setupLinkTail!).whiteSpace).toBe("nowrap");

    // Switch #sel-tent to Browser Dry Tent -> All-Good banner fits 360px with zero overflow
    const tentSelect = card.shadowRoot?.getElementById("sel-tent") as HTMLSelectElement | null;
    expect(tentSelect).not.toBeNull();
    tentSelect!.value = "1";
    tentSelect!.dispatchEvent(new Event("change"));
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector(".setup-ok-box")).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Chapters & Glossary tab: single-row 40px desktop toolbar (820px), zero raw arrows,
    // single-row scrollable mobile category strip & below-content chapter links (360px)
    wrapper.style.width = "820px";
    card.shadowRoot?.getElementById("tab-chapters")?.click();
    await waitForShadow(card, ".hb-mode-seg");
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    const hbSeg = card.shadowRoot?.querySelector<HTMLElement>(".hb-mode-seg");
    const hbSearch = card.shadowRoot?.getElementById("in-search") as HTMLInputElement | null;
    expect(hbSeg).not.toBeNull();
    expect(hbSearch).not.toBeNull();
    expect(Math.round(hbSearch!.getBoundingClientRect().height)).toBe(40);
    expect(
      Math.abs(hbSeg!.getBoundingClientRect().top - hbSearch!.getBoundingClientRect().top),
    ).toBeLessThanOrEqual(2);
    const firstChTitle = card.shadowRoot?.querySelector<HTMLElement>(".chapter-title");
    const firstChLink = card.shadowRoot?.querySelector<HTMLElement>(".chapter-link");
    expect(
      Math.abs(
        firstChTitle!.getBoundingClientRect().top - firstChLink!.getBoundingClientRect().top,
      ),
    ).toBeLessThanOrEqual(6);

    // Switch to Glossary at 360px: toolbar stacks, category chips stay single-row & scrollable,
    // and empty-state reset clears filters cleanly with zero horizontal overflow
    wrapper.style.width = "360px";
    await nextFrame(card);
    const firstChPoints = card.shadowRoot?.querySelector<HTMLElement>(".chapter-points");
    expect(firstChLink!.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      firstChPoints!.getBoundingClientRect().bottom - 1,
    );
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    card.shadowRoot?.querySelector<HTMLButtonElement>('[data-hbmode="glossary"]')?.click();
    await nextFrame(card);
    expect(hbSearch!.getBoundingClientRect().top).toBeGreaterThan(
      hbSeg!.getBoundingClientRect().bottom,
    );
    const catStrip = card.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills");
    const catWrap = card.shadowRoot?.querySelector<HTMLElement>(".hb-cat-strip-wrap");
    expect(catStrip).not.toBeNull();
    expect(catStrip!.getBoundingClientRect().height).toBeLessThanOrEqual(44);
    expect(catWrap!.classList.contains("can-scroll-right")).toBe(true);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Empty search shows clear & reset buttons; reset restores all 80 terms
    hbSearch!.value = "zzz_no_match";
    hbSearch!.dispatchEvent(new Event("input"));
    await nextFrame(card);
    const resetBtn = card.shadowRoot?.querySelector<HTMLButtonElement>("[data-search-reset]");
    expect(resetBtn).not.toBeNull();
    resetBtn!.click();
    await nextFrame(card);
    expect(card.shadowRoot?.querySelectorAll("[data-glossary-term]").length).toBe(80);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  } finally {
    wrapper.remove();
    globalThis.fetch = origFetch;
  }
});

test("kraut-control-field-guide-card styles Targets, Calculators, and Setup tabs cleanly on direct initial_tab load without visiting Diagnostics first", async () => {
  window.sessionStorage?.clear?.();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/__browser_fg_direct/")) {
      return new Response(JSON.stringify(enFieldGuideLocale), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  const baseConfig = {
    type: "custom:kraut-control-field-guide-card" as const,
    language: "en",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_direct",
    docs_base_url: "https://example.com/docs/guide",
    hardware_recipes_url: "https://example.com/recipes",
    tent_contexts: [
      {
        entry_id: "fg-direct-1",
        name: "Direct Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {
          day_temp_c: [24, 25] as [number, number],
          night_temp_c: [20, 21] as [number, number],
          rh_pct: [48, 52] as [number, number],
          max_rh_pct: 58,
          vpd_kpa: [1.2, 1.4] as [number, number],
          dli: [40, 50] as [number, number],
          dp_spread_c: 3.0,
          hours_on: 12,
        },
        entities: {
          status: "sensor.fg_status",
          temp: "sensor.fg_temp",
          rh: "sensor.fg_rh",
          vpd: "sensor.fg_vpd",
          dp_spread: "sensor.fg_dp",
          condensation_risk: "binary_sensor.fg_cond",
          dli: "sensor.fg_dli",
        },
      },
    ],
    setup_advisor: [
      {
        growbox: "Direct Tent",
        setup_stage: "precision",
        observed_hours: 96,
        warmup_hours: 72,
        warmup_complete: true,
        i18n: {
          en: {
            setup_stage_label: "Precision",
            capabilities: [],
            recommendations: [],
          },
        },
      },
    ],
  };
  const liveHass = {
    language: "en",
    callWS: async () => ({}) as never,
    states: {
      "sensor.fg_temp": { state: "24.5", attributes: {} },
      "sensor.fg_rh": { state: "50", attributes: {} },
      "sensor.fg_vpd": { state: "1.30", attributes: {} },
      "sensor.fg_dp": { state: "7.2", attributes: {} },
      "binary_sensor.fg_cond": { state: "off", attributes: {} },
      "sensor.fg_dli": { state: "42", attributes: {} },
    },
  };

  const wrappers: HTMLElement[] = [];
  const mountTab = async (tab: "targets" | "calculators" | "setup") => {
    window.sessionStorage?.clear?.();
    const wrapper = document.createElement("div");
    wrapper.style.width = "820px";
    const card = new KrautControlFieldGuideCard();
    card.setConfig({ ...baseConfig, initial_tab: tab });
    card.hass = liveHass;
    wrapper.appendChild(card);
    document.body.appendChild(wrapper);
    wrappers.push(wrapper);
    for (let i = 0; i < 6; i += 1) {
      await nextFrame(card);
    }
    return card;
  };

  try {
    // 1) Targets direct load: .diag-live-chips & .diag-live-chip must be styled (shell CSS)
    const targetsCard = await mountTab("targets");
    const liveChips = targetsCard.shadowRoot?.querySelector<HTMLElement>(".diag-live-chips");
    const liveChip = targetsCard.shadowRoot?.querySelector<HTMLElement>(".diag-live-chip");
    expect(liveChips).not.toBeNull();
    expect(liveChip).not.toBeNull();
    expect(getComputedStyle(liveChips!).display).toBe("flex");
    // CSS blockifies inline-flex children of a flex container to "flex" (unstyled <button> is "inline-block").
    expect(getComputedStyle(liveChip!).display).toBe("flex");
    expect(getComputedStyle(liveChip!).minHeight).toBe("30px");

    // 2) Calculators direct load: .status-row must be styled (calculators CSS)
    const calcCard = await mountTab("calculators");
    const statusRow = calcCard.shadowRoot?.querySelector<HTMLElement>(".status-row");
    expect(statusRow).not.toBeNull();
    expect(getComputedStyle(statusRow!).display).toBe("flex");

    // 3) Setup direct load: .result-footer must be flex + space-between (setup CSS)
    const setupCard = await mountTab("setup");
    const resultFooter = setupCard.shadowRoot?.querySelector<HTMLElement>(".result-footer");
    expect(resultFooter).not.toBeNull();
    expect(getComputedStyle(resultFooter!).display).toBe("flex");
    expect(getComputedStyle(resultFooter!).justifyContent).toBe("space-between");
  } finally {
    for (const w of wrappers) {
      w.remove();
    }
    globalThis.fetch = origFetch;
  }
});

test("kraut-control-nav-card matches exact 56px HA tile metrics, zero-CLS skeleton, and zero overflow at 412px/360px in real Chromium", async () => {
  const wrapper = document.createElement("div");
  wrapper.style.width = "412px";
  const card = new KrautControlNavCard();
  card.setConfig({
    growbox: "Growbox Andi",
    language: "de",
    journal_path: "growbox-andi-journal",
    devices_path: "growbox-andi-devices",
  });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    // 1. Loading phase: inline subtitle skeletons keep exact 56px row height (zero CLS)
    let resolvePayload: ((v: NavSummaryPayload) => void) | null = null;
    card.hass = {
      locale: { language: "de" },
      states: {},
      callWS: <T>() =>
        new Promise<T>((resolve) => {
          resolvePayload = (v) => resolve(v as T);
        }),
    };
    await waitForShadow(card, ".nav-sub-skel");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    const firstRow = card.shadowRoot?.querySelector<HTMLButtonElement>(
      'button[data-nav="journal"]',
    );
    expect(haCard).not.toBeNull();
    expect(firstRow).not.toBeNull();
    const loadingRowHeight = firstRow!.getBoundingClientRect().height;
    expect(loadingRowHeight).toBeGreaterThanOrEqual(55);
    expect(loadingRowHeight).toBeLessThanOrEqual(57.5);

    // 2. Hydrated with long German labels + simultaneous fault & paused
    resolvePayload!({
      found: true,
      language: "de",
      run_day: 104,
      snapshot_count: 128,
      journal_count: 14,
      has_camera: true,
      devices_total: 6,
      devices_active: 3,
      devices_paused: 2,
      devices_fault: 2,
    });
    await waitForShadow(card, ".nav-badge.is-danger");

    const hydratedRowHeight = firstRow!.getBoundingClientRect().height;
    expect(Math.abs(hydratedRowHeight - loadingRowHeight)).toBeLessThanOrEqual(1);

    // Exact native HA hui-tile-card X alignment: icon center X=28px, text left X=56px
    const cardRect = haCard!.getBoundingClientRect();
    const iconRect = firstRow!
      .querySelector<HTMLElement>(".nav-icon-wrap")!
      .getBoundingClientRect();
    const titleRect = firstRow!.querySelector<HTMLElement>(".nav-title")!.getBoundingClientRect();
    const iconCenterX = iconRect.left + iconRect.width / 2 - cardRect.left;
    const textLeftX = titleRect.left - cardRect.left;
    expect(Math.abs(iconCenterX - 28)).toBeLessThanOrEqual(1);
    expect(Math.abs(textLeftX - 56)).toBeLessThanOrEqual(1);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Plural German fault badge renders with icon
    const badge = card.shadowRoot?.querySelector<HTMLElement>(".nav-badge.is-danger");
    expect(badge?.textContent).toContain("2 Störungen");
    expect(badge?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:alert-circle-outline");

    // 360px mobile baseline: zero horizontal overflow (even with overdue AKF badge on Run & Journal)
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Push overdue AKF badge on Run & Journal row -> zero overflow at 360px
    card.hass = {
      locale: { language: "de" },
      states: { "sensor.akf_wear": { state: "7700" } },
      callWS: async <T>() =>
        ({
          found: true,
          language: "de",
          run_day: 104,
          snapshot_count: 128,
          journal_count: 14,
          has_camera: true,
          carbon_filter_status: "replace",
          carbon_filter_wear_pct: 96.3,
          carbon_filter_entity_id: "sensor.akf_wear",
          devices_total: 6,
          devices_active: 3,
          devices_paused: 2,
          devices_fault: 2,
        }) as T,
    };
    card.setConfig({
      growbox: "Growbox Andi",
      language: "de",
      journal_path: "growbox-andi-journal",
      devices_path: "growbox-andi-devices",
    });
    await waitForShadow(card, '[data-nav-akf="replace"]');
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-irrigation-card renders VWC bullet gauge, drift chips, inline confirm bar, and zero overflow at 412px/360px in real Chromium", async () => {
  const payload: IrrigationOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e1",
    growbox: "Flower Tent 1",
    phase: "late_flower",
    phase_label: "Späte Blüte / Reife",
    operating_mode: "autopilot",
    server_now_utc: new Date().toISOString(),
    zones: [
      {
        zone_id: "z1",
        name: "Coco Drip Zone",
        substrate: "coco_rockwool",
        substrate_label: "Coco / Steinwolle",
        mode: "moisture_autopilot",
        mode_label: "Pulse & Soak",
        status: "idle",
        status_label: "Bereit",
        severity: "ok",
        is_locked: false,
        lockout_reason: null,
        is_pulsing: false,
        is_soaking: false,
        pulse_ends_at_iso: null,
        soak_until_iso: null,
        last_watered_iso: new Date(Date.now() - 45 * 60_000).toISOString(),
        pulses_in_cycle: 0,
        advisor_recommendation: null,
        has_vwc_sensor: true,
        vwc_pct: 46.5,
        vwc_unavailable: false,
        target_vwc_band: [35, 62],
        vwc_status: "in_band",
        daily_runtime_s: 36,
        daily_max_s: 180,
        daily_budget_pct: 20,
        pulse_seconds: 15,
        interval_hours: 24,
        nutrient_drift: true,
        reservoir_empty: false,
        leak_detected: false,
        leak_sensor_unavailable: false,
        ec: {
          value: 1.85,
          min: 0.4,
          max: 3.2,
          unit: "mS/cm",
          status: "ok",
          entity_id: "sensor.coco_ec",
        },
        ph: {
          value: 5.95,
          min: 5.4,
          max: 6.8,
          unit: "",
          status: "ok",
          entity_id: "sensor.coco_ph",
        },
        water_temp: {
          value: 25.6,
          min: 16.0,
          max: 24.0,
          unit: "°C",
          status: "high",
          entity_id: "sensor.coco_wtemp",
        },
        entities: {
          status: "sensor.coco_status",
          soil_moisture: "sensor.coco_vwc",
          daily_runtime: "sensor.coco_daily",
          water_now: "button.coco_water_now",
          reset_lockout: "button.coco_reset",
        },
        can_water_now: true,
        can_reset_lockout: false,
      },
      {
        zone_id: "z2",
        name: "Living Soil Bed",
        substrate: "living_soil",
        substrate_label: "Living Soil",
        mode: "moisture_autopilot",
        mode_label: "Pulse & Soak",
        status: "locked_no_moisture_response",
        status_label: "Gesperrt (kein Feuchteanstieg)",
        severity: "error",
        is_locked: true,
        lockout_reason: "kein Bodenfeuchte-Anstieg nach Bewässerung",
        is_pulsing: false,
        is_soaking: false,
        pulse_ends_at_iso: null,
        soak_until_iso: null,
        last_watered_iso: null,
        pulses_in_cycle: 0,
        advisor_recommendation: null,
        has_vwc_sensor: true,
        vwc_pct: 41.0,
        vwc_unavailable: false,
        target_vwc_band: [45, 56],
        vwc_status: "dry",
        daily_runtime_s: 150,
        daily_max_s: 180,
        daily_budget_pct: 83.3,
        pulse_seconds: 12,
        interval_hours: 24,
        nutrient_drift: false,
        reservoir_empty: false,
        leak_detected: false,
        leak_sensor_unavailable: false,
        ec: null,
        ph: null,
        water_temp: null,
        entities: {
          status: "sensor.soil_status",
          soil_moisture: "sensor.soil_vwc",
          daily_runtime: "sensor.soil_daily",
          water_now: "button.soil_water_now",
          reset_lockout: "button.soil_reset",
        },
        can_water_now: false,
        can_reset_lockout: true,
      },
    ],
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "412px";
  const card = new KrautControlIrrigationCard();
  card.setConfig({ growbox: "Flower Tent 1", language: "de", show_header: false });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  let pushPayload: ((p: IrrigationOverviewPayload) => void) | null = null;
  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      connection: {
        subscribeMessage: async <T>(cb: (event: T) => void) => {
          pushPayload = cb as unknown as (p: IrrigationOverviewPayload) => void;
          cb(payload as unknown as T);
          return () => {};
        },
      },
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow(card, ".irr-gauge-needle");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Real VWC gauge button, track & needle geometry + touch target heights
    const gaugeBtn = card.shadowRoot?.querySelector<HTMLButtonElement>("button.irr-gauge");
    const track = card.shadowRoot?.querySelector<HTMLElement>(".irr-gauge-track");
    const needle = card.shadowRoot?.querySelector<HTMLElement>(".irr-gauge-needle");
    expect(gaugeBtn).not.toBeNull();
    expect(gaugeBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(track!.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(needle!.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);
    expect(
      card.shadowRoot!.querySelector<HTMLElement>(".irr-vwc-btn")!.getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(28);
    expect(
      card.shadowRoot!.querySelector<HTMLElement>(".irr-budget-btn")!.getBoundingClientRect()
        .height,
    ).toBeGreaterThanOrEqual(28);
    expect(
      card.shadowRoot!.querySelector<HTMLElement>('[data-chip="ec"]')!.getBoundingClientRect()
        .height,
    ).toBeGreaterThanOrEqual(28);

    // Water now button meets >= 36px touch target, opens accessible inline confirm bar, and moves focus
    const waterBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-water-now="z1"]');
    expect(waterBtn).not.toBeNull();
    expect(waterBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(35);
    expect(waterBtn!.getAttribute("aria-expanded")).toBe("false");
    waterBtn!.click();
    await nextFrame(card);
    const confirmBar = card.shadowRoot?.querySelector<HTMLElement>('[data-confirm-water="z1"]');
    expect(confirmBar).not.toBeNull();
    expect(waterBtn!.getAttribute("aria-expanded")).toBe("true");
    const labelledBy = confirmBar!.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(card.shadowRoot?.getElementById(labelledBy!)?.textContent).toBeTruthy();
    expect(card.shadowRoot?.activeElement?.hasAttribute("data-confirm-cancel")).toBe(true);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Escape closes inline confirm bar and restores focus to trigger button
    haCard!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector('[data-confirm-water="z1"]')).toBeNull();
    expect(card.shadowRoot?.activeElement).toBe(waterBtn);

    // Lockout banner (capitalized DE reason) & drift chip (inline safe range) render cleanly
    const lockoutBanner = card.shadowRoot?.querySelector('[data-lockout-banner="z2"]');
    expect(lockoutBanner).not.toBeNull();
    expect(lockoutBanner!.textContent).toContain("Kein Bodenfeuchte-Anstieg");
    const driftChip = card.shadowRoot?.querySelector('[data-chip="water_temp"].is-drift');
    expect(driftChip).not.toBeNull();
    expect(driftChip!.textContent).toContain("16,0–24,0");

    // 360px mobile baseline: zero horizontal overflow with open confirm bar
    wrapper.style.width = "360px";
    waterBtn!.click();
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Push extreme 0% & 100% VWC needles + German active-pulsing header at 360px
    expect(pushPayload).not.toBeNull();
    pushPayload!({
      ...payload,
      server_now_utc: new Date().toISOString(),
      zones: [
        {
          ...payload.zones[0],
          status: "pulsing",
          status_label: "Gießimpuls aktiv",
          severity: "active",
          is_pulsing: true,
          pulse_ends_at_iso: new Date(Date.now() + 85_000).toISOString(),
          vwc_pct: 0,
          vwc_status: "dry",
          can_water_now: false,
          entities: { ...payload.zones[0].entities, actuator: "switch.coco_pump" },
        },
        {
          ...payload.zones[1],
          vwc_pct: 100,
          vwc_status: "wet",
        },
      ],
    });
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Verify real clamped needle geometry at both 0% (z1) and 100% (z2) extremes
    for (const zid of ["z1", "z2"]) {
      const zTrack = card.shadowRoot?.querySelector<HTMLElement>(
        `[data-vwc-zone="${zid}"] .irr-gauge-track`,
      );
      const zNeedle = card.shadowRoot?.querySelector<HTMLElement>(
        `[data-vwc-zone="${zid}"] .irr-gauge-needle`,
      );
      expect(zTrack).not.toBeNull();
      expect(zNeedle).not.toBeNull();
      const tRect = zTrack!.getBoundingClientRect();
      const nRect = zNeedle!.getBoundingClientRect();
      expect(nRect.left).toBeGreaterThanOrEqual(tRect.left - 1);
      expect(nRect.right).toBeLessThanOrEqual(tRect.right + 1);
    }
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-curing-card renders 60/60 equilibrium, RH bullet gauges, legend, burp badge, and interactive picker with zero overflow at 360px", async () => {
  const payload: CuringOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e_dry",
    growbox: "Trockenzelt 60/60",
    phase: "drying",
    phase_label: "Trocknung (60/60)",
    phase_day: 4,
    operating_mode: "autopilot",
    status_entity_id: "sensor.trockenzelt_status",
    server_now_utc: "2026-12-18T20:00:00+00:00",
    drying: {
      is_drying_phase: true,
      drying_day: 4,
      typical_days_band: [10, 14],
      equilibrium_hours: 14.5,
      equilibrium_target_hours: 24.0,
      equilibrium_pct: 60.4,
      equilibrium_ready: false,
      equilibrium_state: "holding",
      equilibrium_rh_band: [58, 62],
      active_moisture_intervention: false,
      canopy_rh_pct: 59.5,
      temp_check: {
        value: 19.2,
        band: [18, 20],
        unit: "°C",
        status: "ok",
        entity_id: "sensor.dry_temp",
      },
      rh_check: {
        value: 59.5,
        band: [55, 60],
        unit: "%",
        status: "ok",
        entity_id: "sensor.dry_rh",
      },
      equilibrium_entity_id: "binary_sensor.dry_eq",
    },
    containers: [
      {
        container_id: "jar1",
        name: "Glas 1 — Headbuds",
        humidity_pct: 65.2,
        temperature_c: 19.4,
        has_temp_sensor: true,
        target_rh_band: [58, 62],
        burp_alert_rh_pct: 64.0,
        burp_needed: true,
        rh_status: "burp_needed",
        entities: {
          humidity: "sensor.jar1_rh",
          burp_needed: "binary_sensor.jar1_burp",
          temperature: "sensor.jar1_temp",
        },
      },
      {
        container_id: "jar2",
        name: "Glas 2 — Popcorn",
        humidity_pct: 60.4,
        temperature_c: null,
        has_temp_sensor: false,
        target_rh_band: [58, 62],
        burp_alert_rh_pct: 64.0,
        burp_needed: false,
        rh_status: "in_band",
        entities: {
          humidity: "sensor.jar2_rh",
          burp_needed: "binary_sensor.jar2_burp",
          temperature: null,
        },
      },
    ],
    burp_needed_count: 1,
  };

  const loggedCalls: Array<Record<string, unknown>> = [];
  let pushCuringPayload: ((next: CuringOverviewPayload) => void) | null = null;
  const curingConn = {
    subscribeMessage: async <T = unknown>(cb: (event: T) => void) => {
      pushCuringPayload = cb as unknown as (next: CuringOverviewPayload) => void;
      queueMicrotask(() => cb(payload as unknown as T));
      return () => {};
    },
  };
  const wrapper = document.createElement("div");
  wrapper.style.width = "372px";
  const card = new KrautControlCuringCard();
  card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      connection: curingConn,
      callWS: async <T>() => payload as unknown as T,
      callService: async (_domain, _service, data) => {
        loggedCalls.push(data ?? {});
      },
    };
    await waitForShadow(card, ".cur-gauge-needle");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Real bullet-gauge track, too-dry zone, burp tick, and needle geometry
    const track = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-track");
    const tooDryZone = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-too-dry");
    const burpTick = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-burp-tick");
    const needle = card.shadowRoot?.querySelector<HTMLElement>(".cur-gauge-needle");
    expect(track!.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(tooDryZone!.getBoundingClientRect().width).toBeGreaterThan(10);
    expect(burpTick!.getBoundingClientRect().height).toBeGreaterThanOrEqual(12);
    expect(needle!.getBoundingClientRect().width).toBeGreaterThanOrEqual(10);

    // Top-first burp alert banner, WCAG 2.5.8 touch target heights, and interactive burp picker
    expect(card.shadowRoot?.querySelector('[data-burp-banner="true"]')).not.toBeNull();
    const jar1Pill = card.shadowRoot?.querySelector<HTMLElement>(
      '[data-jar-status-pill="jar1"].is-error',
    );
    expect(jar1Pill).not.toBeNull();
    expect(jar1Pill!.getAttribute("role")).toBeNull();
    expect(jar1Pill!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    const jar1Temp = card.shadowRoot?.querySelector<HTMLElement>('[data-jar-temp="jar1"]');
    expect(jar1Temp!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    const logBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-log-burp="true"]');
    expect(logBtn).not.toBeNull();
    expect(logBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(34);
    logBtn!.click();
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector('[data-burp-panel="true"]')).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    const confirmBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-burp-confirm="true"]',
    );
    expect(confirmBtn).not.toBeNull();
    confirmBtn!.click();
    await nextFrame(card);
    expect(loggedCalls.length).toBe(1);
    expect(String(loggedCalls[0].text)).toContain("Glas 1 — Headbuds");
    expect(card.shadowRoot?.querySelector('[data-last-logged-hint="true"]')).not.toBeNull();

    // 360px mobile baseline with header + decimal target bands + too_dry/unavailable/reset_high_rh states: zero overflow
    expect(card.shadowRoot?.querySelector('[data-gauge-legend="true"]')).not.toBeNull();
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Open drying tooltip and dismiss with Escape inside real Chromium
    const dryingTip = card.shadowRoot?.querySelector<HTMLElement>("kc-tooltip");
    expect(dryingTip).not.toBeNull();
    const tipBtn = dryingTip!.shadowRoot?.querySelector<HTMLButtonElement>(".kc-tip-btn");
    expect(tipBtn).not.toBeNull();
    tipBtn!.click();
    await nextFrame(card);
    expect(dryingTip!.hasAttribute("data-open")).toBe(true);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);
    expect(dryingTip!.hasAttribute("data-open")).toBe(false);

    // Reconfigure with show_header: true + decimal target bands + too_dry & unavailable jars at 360px
    const decimalPayload: CuringOverviewPayload = {
      ...payload,
      drying: {
        ...payload.drying!,
        equilibrium_state: "reset_high_rh",
        canopy_rh_pct: 66.2,
        temp_check: {
          value: 19.5,
          band: [18.5, 20.5],
          unit: "°C",
          status: "ok",
          entity_id: "sensor.dry_temp",
        },
        rh_check: {
          value: 66.2,
          band: [55.5, 60.5],
          unit: "%",
          status: "high",
          entity_id: "sensor.dry_rh",
        },
      },
      containers: [
        {
          ...payload.containers[0],
          humidity_pct: 53.2,
          burp_needed: false,
          rh_status: "too_dry",
        },
        {
          ...payload.containers[1],
          humidity_pct: null,
          has_temp_sensor: true,
          temperature_c: null,
          burp_needed: false,
          rh_status: "unavailable",
        },
      ],
      burp_needed_count: 0,
    };
    card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: true });
    expect(pushCuringPayload).not.toBeNull();
    pushCuringPayload!(decimalPayload);
    await nextFrame(card);
    await waitForShadow(card, ".kc-card-header");
    await waitForShadow(card, ".cur-jar-hint");
    const haCard2 = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard2!.scrollWidth).toBeLessThanOrEqual(haCard2!.clientWidth + 1);
    expect(card.shadowRoot?.querySelector(".cur-jar-hint")).not.toBeNull();

    // Curing phase context header at 360px
    const curingPhasePayload: CuringOverviewPayload = {
      ...decimalPayload,
      phase: "curing",
      phase_day: 12,
      drying: null,
    };
    card.setConfig({ growbox: "Trockenzelt 60/60", language: "de", show_header: false });
    pushCuringPayload!(curingPhasePayload);
    await nextFrame(card);
    await waitForShadow(card, '[data-curing-context="true"]');
    expect(haCard2!.scrollWidth).toBeLessThanOrEqual(haCard2!.clientWidth + 1);
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-run-card renders stability, energy, AKF bar, tooltips, touch targets, and responsive layouts with zero overflow", async () => {
  const payload: RunOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e_run",
    growbox: "Blütezelt 1",
    run_id: "run-4",
    run_number: 4,
    run_name: "Winter Northern Kraut #4",
    phase: "late_flower",
    phase_label: "Späte Blüte / Reifung",
    phase_day: 14,
    run_day: 85,
    genetics_type: "photoperiod",
    stability_current_pct: 80.3,
    stability_run_avg_pct: 88.9,
    stability_level: "warn",
    limiting_factor: "temperature",
    energy: {
      live_power_w: 342,
      live_power_entity_id: "sensor.tent_1_power",
      run_energy_kwh: 184.6,
      lifetime_energy_kwh: 612.4,
      run_cost: 59.07,
      projected_cost: 68.92,
      projected_total_kwh: 215.4,
      avg_daily_cost: 0.79,
      assumed_remaining_days: 7,
      warmup_complete: true,
      warmup_remaining_hours: 0,
      currency: "EUR",
      tariff_per_kwh: 0.3245,
      run_energy_entity_id: "sensor.run_e",
      lifetime_energy_entity_id: "sensor.tot_e",
      run_cost_entity_id: "sensor.run_c",
      projected_cost_entity_id: "sensor.proj_c",
    },
    carbon_filter: {
      wear_hours: 7650,
      max_hours: 8000,
      wear_pct: 95.6,
      status: "replace",
      current_multiplier: 1.25,
      canopy_rh_pct: 65.0,
      entity_id: "sensor.t1_akf",
    },
    entities: {
      status: "sensor.t1_status",
      growth_phase: "select.t1_phase",
      phase_day: "sensor.t1_pday",
      run_day: "sensor.t1_rday",
      stability_score: "sensor.t1_stab",
    },
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "372px";
  const card = new KrautControlRunCard();
  card.setConfig({ growbox: "Blütezelt 1", language: "de", show_header: true });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow(card, ".run-akf-track");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Standalone header uses styled .kc-card-title & .kc-badge
    const headerTitle = card.shadowRoot?.querySelector<HTMLElement>(
      ".kc-card-header .kc-card-title",
    );
    expect(headerTitle).not.toBeNull();
    expect(Number(getComputedStyle(headerTitle!).fontWeight)).toBeGreaterThanOrEqual(600);

    // Top-first overdue AKF alert + touch targets >= 28px/32px
    expect(card.shadowRoot?.querySelector('[data-akf-alert="replace"]')).not.toBeNull();
    const dayBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-day-btn="run_day"]');
    const wattBtn = card.shadowRoot?.querySelector<HTMLElement>('[data-live-power="true"]');
    const akfResetBtn = card.shadowRoot?.querySelector<HTMLElement>(
      '[data-lifecycle-action="reset_akf"]',
    );
    const akfHoursBtn = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-hours-btn");
    expect(dayBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(wattBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(akfHoursBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(akfResetBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

    // Real AKF bar geometry & contextual AKF confirmation interaction
    const track = card.shadowRoot?.querySelector<HTMLElement>(".run-akf-track");
    expect(track!.getBoundingClientRect().width).toBeGreaterThan(100);

    akfResetBtn!.click();
    await nextFrame(card);
    const akfBlock = card.shadowRoot?.querySelector<HTMLElement>('[data-akf-block="true"]');
    expect(akfBlock!.querySelector('[data-confirm-action="reset_akf"]')).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Lifecycle confirm at 360px mobile baseline with focus management & Escape restore
    const finishBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-lifecycle-action="finish_drying"]',
    );
    expect(finishBtn).not.toBeNull();
    finishBtn!.click();
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]')).not.toBeNull();
    const cancelBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-confirm-cancel="true"]',
    );
    expect(card.shadowRoot?.activeElement).toBe(cancelBtn);

    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Escape closes confirm bar and restores focus to trigger (even when focus leaves ha-card)
    const outsideFocus = document.createElement("button");
    document.body.appendChild(outsideFocus);
    outsideFocus.focus();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);
    outsideFocus.remove();
    expect(card.shadowRoot?.querySelector('[data-confirm-action="finish_drying"]')).toBeNull();
    expect(card.shadowRoot?.activeElement).toBe(finishBtn);

    // Clickable stability & AKF hours expose open-in-new drill-down icons
    expect(
      card.shadowRoot?.querySelector('[data-kpi="stability_current"] .run-open-icon'),
    ).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".run-akf-hours-btn .run-open-icon")).not.toBeNull();

    // Very narrow <= 265px container collapses KPI grid to 1 column with zero overflow
    wrapper.style.width = "250px";
    await nextFrame(card);
    const kpiGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-kpi-grid");
    const narrowCols = getComputedStyle(kpiGrid!).gridTemplateColumns.trim().split(/\s+/);
    expect(narrowCols.length).toBe(1);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Wide >= 560px container switches energy KPIs into 4 columns with zero overflow
    wrapper.style.width = "620px";
    await nextFrame(card);
    const energyGrid = card.shadowRoot?.querySelector<HTMLElement>(".run-energy-grid");
    const colTracks = getComputedStyle(energyGrid!).gridTemplateColumns.trim().split(/\s+/);
    expect(colTracks.length).toBe(4);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-overview-card renders alerts, 3-up KPIs, meta footer, and camera with zero overflow at 360px", async () => {
  const payload: GrowboxOverviewPayload = {
    found: true,
    language: "de",
    entry_id: "e_ov",
    growbox: "Blütezelt 1",
    navigation_path: "bluetezelt_1",
    phase: "late_flower",
    phase_label: "Späte Blüte / Reifung",
    phase_day: 14,
    operating_mode: "autopilot",
    operating_mode_label: "Autopilot",
    status: {
      state: "dehumidifying",
      label: "Entfeuchten",
      reason: "Schimmel- & Taupunkt-Schutz",
      priority: "P1",
      advisor_recommendation: null,
      excluded_actuators_count: 1,
      excluded_actuator_names: ["Umluft"],
      timers: [],
    },
    alerts: [
      {
        kind: "condensation_risk",
        severity: "error",
        title: "Kondensations- / Schimmelrisiko",
        detail: "54,0 % rF > Max. 52 %",
        entity_id: "binary_sensor.t1_cond",
      },
      {
        kind: "curing_burp_needed",
        severity: "warning",
        title: "Lüften nötig · Glas 1",
        detail: "66,5 % rF ≥ 64 %",
        entity_id: "binary_sensor.jar1_burp",
      },
    ],
    metrics: {
      temp: {
        value: 25.4,
        unit: "°C",
        target_band: [22.0, 26.0],
        status: "in_range",
        entity_id: "sensor.t1_temp",
      },
      rh: {
        value: 54.0,
        unit: "%",
        target_band: [40.0, 50.0],
        hard_max: 52.0,
        status: "above_ceiling",
        entity_id: "sensor.t1_rh",
      },
      vpd: {
        value: 1.25,
        unit: "kPa",
        target_band: [1.1, 1.5],
        status: "in_range",
        entity_id: "sensor.t1_vpd",
      },
    },
    light: {
      is_on: true,
      unavailable: false,
      is_dimmable: true,
      level_pct: 80.0,
      entity_id: "light.t1_lamp",
    },
    drying: null,
    stability_current_pct: 89.0,
    stability_level: "good",
    camera_entity_id: "camera.t1_cam",
    entities: {
      status: "sensor.t1_status",
      temp: "sensor.t1_temp",
      rh: "sensor.t1_rh",
      vpd: "sensor.t1_vpd",
      operating_mode: "select.t1_mode",
      growth_phase: "select.t1_phase",
      stability_score: "sensor.t1_stab",
    },
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "372px";
  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {
        "camera.t1_cam": {
          state: "idle",
          attributes: {
            entity_picture: "/docs/images/brand/logo-icon.svg",
          },
        },
      },
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow(card, ".ov-kpi-grid");

    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(getComputedStyle(haCard!).overflow).toBe("visible");
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // 3-column KPI grid renders side-by-side cleanly
    const kpiGrid = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-grid");
    expect(kpiGrid).not.toBeNull();
    expect(getComputedStyle(kpiGrid!).gridTemplateColumns.split(" ").length).toBe(3);

    // Unified clickable header & WCAG 2.5.8 touch targets (>= 44px header, >= 28px pills/footer)
    const headBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-head-btn");
    const moreBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-alerts-more="1"]');
    const metaBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
    expect(headBtn).not.toBeNull();
    expect(moreBtn).not.toBeNull();
    expect(metaBtn).not.toBeNull();
    expect(headBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(moreBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(metaBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

    // Inline "+1 weitere" alert expansion stays zero-overflow
    moreBtn!.click();
    await nextFrame(card);
    expect(card.shadowRoot?.querySelector("#ov-alert-overflow")).not.toBeNull();
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);

    // Desktop 500px responsive camera height grows cleanly within [128px, 180px]
    wrapper.style.width = "500px";
    await nextFrame(card);
    const camBtn = card.shadowRoot?.querySelector<HTMLElement>(".ov-camera-btn");
    expect(camBtn).not.toBeNull();
    const camHeightDesktop = camBtn!.getBoundingClientRect().height;
    expect(camHeightDesktop).toBeGreaterThanOrEqual(160);
    expect(camHeightDesktop).toBeLessThanOrEqual(182);

    // 390px 1-column HA section width: hides redundant RH target band so "max. 52 %" ceiling stays visible
    wrapper.style.width = "390px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    const ceilBand = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-ceil-band");
    const ceilMax = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-ceil-max");
    expect(ceilBand).not.toBeNull();
    expect(ceilMax).not.toBeNull();
    expect(getComputedStyle(ceilBand!).display).toBe("none");
    expect(getComputedStyle(ceilMax!).display).not.toBe("none");

    // 360px mobile baseline: zero horizontal overflow, responsive ha-card padding via :host container, & hides duplicate target units
    wrapper.style.width = "360px";
    await nextFrame(card);
    expect(haCard!.scrollWidth).toBeLessThanOrEqual(haCard!.clientWidth + 1);
    expect(getComputedStyle(haCard!).paddingLeft).toBe("11px");
    const targetUnit = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-target-unit");
    expect(targetUnit).not.toBeNull();
    expect(getComputedStyle(targetUnit!).display).toBe("none");
  } finally {
    wrapper.remove();
  }
});

test("UX-01: climate-chart-card keeps identical ha-card height across 3 metrics x 3 ranges at 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Blütezelt", language: "de", show_header: true });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {
        "sensor.u1_vpd": { state: "1.18" },
        "sensor.u1_temp": { state: "24.8" },
        "sensor.u1_rh": { state: "52.0" },
        "sensor.u1_status": { state: "optimal", attributes: { is_lights_on: true } },
        "select.u1_phase": { state: "early_flower" },
      },
      callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
        if (msg.type === "kraut_control/climate_targets") {
          const payload: ClimateTargetsPayload = {
            found: true,
            language: "de",
            entry_id: "u1",
            growbox: "Blütezelt",
            phase: "early_flower",
            phase_label: "Frühe Blüte",
            entities: {
              vpd: "sensor.u1_vpd",
              temp: "sensor.u1_temp",
              rh: "sensor.u1_rh",
              status: "sensor.u1_status",
              phase: "select.u1_phase",
            },
            live: { vpd_kpa: 1.18, temp_c: 24.8, rh_pct: 52.0 },
            targets: {
              vpd_kpa: [1.0, 1.35],
              day_temp_c: [24.0, 26.5],
              night_temp_c: [19.5, 21.5],
              rh_pct: [45.0, 55.0],
              hard_max_rh_pct: 60.0,
              akf_cap_active: true,
            },
            photoperiod: {
              mode: "normal",
              is_lights_on: true,
              lights_on_minutes: 360,
              hours_on: 12,
              tz_offset_minutes: 60,
            },
            dark_intervals: [
              [new Date(nowMs - 18 * h).toISOString(), new Date(nowMs - 6 * h).toISOString()],
            ],
            server_now_utc: new Date(nowMs).toISOString(),
          };
          return payload as unknown as T;
        }
        if (msg.type === "recorder/statistics_during_period") {
          const sid = (msg.statistic_ids as string[])[0];
          const base = sid.includes("vpd") ? 1.15 : sid.includes("temp") ? 24.5 : 52.0;
          return {
            [sid]: [
              { start: nowMs - 48 * h, mean: base, min: base - 0.5, max: base + 0.5 },
              { start: nowMs - 24 * h, mean: base + 0.1, min: base - 0.3, max: base + 0.4 },
              { start: nowMs - 2 * h, mean: base, min: base - 0.2, max: base + 0.2 },
            ],
          } as unknown as T;
        }
        const eid = (msg.entity_ids as string[])[0];
        const base = eid.includes("vpd") ? 1.15 : eid.includes("temp") ? 24.5 : 52.0;
        return {
          [eid]: [
            { s: String(base - 0.1), lu: (nowMs - 3 * h) / 1000 },
            { s: String(base + 0.1), lu: (nowMs - 1 * h) / 1000 },
            { s: String(base), lu: (nowMs - 60_000) / 1000 },
          ],
        } as unknown as T;
      },
    };

    await waitForShadow<SVGSVGElement>(card, "svg.cc-plot-svg");
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(getComputedStyle(haCard).overflowAnchor).toBe("none");

    const heights: number[] = [];
    for (const metric of ["vpd", "temp", "rh"] as const) {
      card.shadowRoot!.querySelector<HTMLButtonElement>(`button[data-metric="${metric}"]`)!.click();
      await nextFrame(card);
      for (const range of ["6h", "24h", "7d"] as const) {
        card.shadowRoot!.querySelector<HTMLButtonElement>(`button[data-range="${range}"]`)!.click();
        await nextFrame(card);
        await nextFrame(card);
        heights.push(Math.round(haCard.getBoundingClientRect().height));
        expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);
      }
    }
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    expect(maxH - minH).toBeLessThanOrEqual(1);
  } finally {
    wrapper.remove();
  }
});

test("UX-02: light-cycle-card snaps now cursor to device pixels with symmetric 4px halo at 360px", async () => {
  const payload: LightCyclePayload = {
    found: true,
    language: "en",
    entry_id: "e2",
    growbox: "Mobile Tent",
    genetics_type: "photoperiod",
    mode: "normal",
    is_lights_on: true,
    is_dimmable: true,
    lights_on_time: "06:00",
    lights_off_time: "18:00",
    lights_on_minutes: 360,
    lights_off_minutes: 1080,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: false,
    dark_period_light_leak_guard: true,
    // Fractional percentage (623/1440 = 43.2638%) previously caused asymmetric box-shadow halo
    server_local_minutes: 623,
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Mobile Tent", show_header: true });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };
    const cursor = await waitForShadow<HTMLElement>(card, ".lc-now-cursor");
    await nextFrame(card);
    await nextFrame(card);

    // Inline left snapped to explicit px (not fractional %) once ResizeObserver measures stage
    expect(cursor.style.left.endsWith("px")).toBe(true);
    const leftVal = Number.parseFloat(cursor.style.left);
    const dpr = window.devicePixelRatio || 1;
    expect(Math.abs(Math.round(leftVal * dpr) - leftVal * dpr)).toBeLessThan(1e-4);

    // Symmetric 4px halo housing centered 2px inner line
    const style = getComputedStyle(cursor);
    expect(Number.parseFloat(style.width)).toBe(4);
    expect(style.boxShadow).toBe("none");
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-climate-chart-card & actuators-card multi-probe overlays (#23) have zero 360px overflow and stable UX-01 height", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsPayload: ClimateTargetsPayload = {
    found: true,
    language: "en",
    entry_id: "e1",
    growbox: "Strat Tent",
    phase: "early_flower",
    phase_label: "Early Flower",
    entities: {
      vpd: "sensor.st_vpd",
      temp: "sensor.st_temp",
      rh: "sensor.st_rh",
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
    probes: [
      {
        entity_id: "sensor.st_canopy_t",
        name: "Canopy",
        metric: "temp",
        placement: "canopy",
        placement_label: "Canopy",
        is_control: true,
        value: 26.5,
      },
      {
        entity_id: "sensor.st_lower_t",
        name: "Lower",
        metric: "temp",
        placement: "lower",
        placement_label: "Lower",
        is_control: true,
        value: 22.8,
      },
    ],
    stratification: {
      temp_delta_c: 3.7,
      temp_top_c: 26.5,
      temp_bottom_c: 22.8,
      is_stratified: true,
    },
    server_now_utc: new Date(nowSec * 1000).toISOString(),
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const chart = new KrautControlClimateChartCard();
  chart.setConfig({ growbox: "Strat Tent", default_metric: "vpd", default_range: "24h" });
  wrapper.appendChild(chart);
  document.body.appendChild(wrapper);

  try {
    chart.hass = {
      language: "en",
      states: {
        "sensor.st_vpd": { state: "1.15" },
        "sensor.st_temp": { state: "24.5" },
        "sensor.st_rh": { state: "54.0" },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload as unknown as T;
        }
        return {
          "sensor.st_vpd": [
            { s: "1.10", lu: nowSec - 3600 },
            { s: "1.15", lu: nowSec - 60 },
          ],
          "sensor.st_temp": [
            { s: "24.2", lu: nowSec - 3600 },
            { s: "24.5", lu: nowSec - 60 },
          ],
          "sensor.st_canopy_t": [
            { s: "26.2", lu: nowSec - 3600 },
            { s: "26.5", lu: nowSec - 60 },
          ],
          "sensor.st_lower_t": [
            { s: "22.5", lu: nowSec - 3600 },
            { s: "22.8", lu: nowSec - 60 },
          ],
        } as unknown as T;
      },
    };
    await waitForShadow<SVGSVGElement>(chart, "svg.cc-plot-svg");
    await nextFrame(chart);
    const haCard = chart.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    const vpdHeight = haCard.getBoundingClientRect().height;
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Switch to Temp (now shows spread band + Sensors toggle + ΔT chip) — UX-01 stable height!
    chart.shadowRoot!.querySelector<HTMLButtonElement>('button[data-metric="temp"]')!.click();
    await waitForShadow<SVGPathElement>(chart, "path.cc-spread-band");
    await nextFrame(chart);
    const tempHeight = haCard.getBoundingClientRect().height;
    expect(Math.abs(tempHeight - vpdHeight)).toBeLessThanOrEqual(2);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Toggle Sensors ON -> zero horizontal overflow at 360px
    chart.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')!.click();
    await nextFrame(chart);
    expect(chart.shadowRoot!.querySelectorAll("path.cc-probe-line").length).toBe(2);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Actuators card with Climate Sensors list at 360px has zero horizontal overflow
    const act = new KrautControlActuatorsCard();
    act.setConfig({ growbox: "Strat Tent", show_header: false });
    wrapper.appendChild(act);
    act.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        ({
          found: true,
          language: "en",
          status_entity_id: "sensor.st",
          excluded_count: 0,
          manual_hold_count: 0,
          devices: [],
          sensors: [
            {
              entity_id: "sensor.st_canopy_t",
              name: "Canopy Probe (Top Bud Level)",
              metric: "temp",
              placement: "canopy",
              placement_label: "Canopy",
              is_control: true,
              value_label: "26.5 °C",
              is_unavailable: false,
            },
            {
              entity_id: "sensor.st_lower_t",
              name: "Lower Probe (Substrate)",
              metric: "temp",
              placement: "lower",
              placement_label: "Lower",
              is_control: true,
              value_label: "22.8 °C",
              is_unavailable: false,
            },
          ],
        }) as unknown as T,
    };
    await waitForShadow<HTMLElement>(act, ".ac-sensors-section");
    await nextFrame(act);
    const actCard = act.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(actCard.scrollWidth).toBeLessThanOrEqual(actCard.clientWidth + 1);
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-field-guide-card Setup Settings Finder (#26 Stage 0) has zero 360px overflow collapsed and expanded", async () => {
  window.sessionStorage?.clear?.();
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.includes("/__browser_fg_where_locale/")) {
      return new Response(JSON.stringify(enFieldGuideLocale), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return origFetch(input, init);
  }) as typeof fetch;

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlFieldGuideCard();
  card.setConfig({
    language: "en",
    initial_tab: "setup",
    available_locales: ["en", "de"],
    locale_base_url: "/__browser_fg_where_locale",
    tent_contexts: [
      {
        entry_id: "tent_browser_setup",
        name: "Browser Tent",
        phase: "early_flower",
        genetics: "photoperiod",
        is_lights_on: true,
        targets: {},
        entities: {},
      },
    ],
    setup_advisor: [
      {
        growbox: "Browser Tent",
        setup_stage: "precision",
        observed_hours: 80,
        warmup_hours: 72,
        warmup_complete: true,
        capabilities: [
          {
            subsystem: "exhaust",
            label: "Exhaust fan",
            tier: "variable",
            tier_code: "T4",
            tier_label: "Variable / Loop",
            importance: "core",
            importance_label: "Core",
            detail: "fan.exhaust",
          },
        ],
        recommendations: [],
      },
    ],
  });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => ({}) as T,
    };
    const details = await waitForShadow<HTMLDetailsElement>(card, ".setup-where-box");
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(details.open).toBe(false);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Expand and verify zero overflow across all 15 entries at 360px
    card.shadowRoot!.querySelector<HTMLElement>(".setup-where-summary")!.click();
    await nextFrame(card);
    expect(details.open).toBe(true);
    expect(card.shadowRoot!.querySelectorAll(".setup-where-item").length).toBe(15);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Filter down via search input and verify zero overflow
    const input = card.shadowRoot!.getElementById("in-where-search") as HTMLInputElement;
    input.value = "quiet hours";
    input.dispatchEvent(new Event("input"));
    await nextFrame(card);
    expect(card.shadowRoot!.querySelectorAll(".setup-where-item").length).toBeGreaterThanOrEqual(1);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);
  } finally {
    globalThis.fetch = origFetch;
    wrapper.remove();
  }
});

test("kraut-control-settings-card (#26 Stage 1) renders cleanly at 360px mobile and 820px desktop with zero horizontal overflow", async () => {
  const payload: SettingsCatalogPayload = {
    found: true,
    language: "en",
    scope: "all",
    selected_growbox: "Browser Tent",
    growbox_names: ["Browser Tent"],
    integration_url: "/config/integrations/integration/kraut_control",
    global_group: {
      key: "global",
      title: "All Growboxes (Global)",
      icon: "mdi:earth",
      configured: true,
      modified_count: 0,
      live_count: 0,
      expert_count: 0,
      deep_link: "/config/integrations/integration/kraut_control",
      rows: [
        {
          id: "global:register_sidebar_dashboard",
          key: "register_sidebar_dashboard",
          group: "global",
          label: "Sidebar dashboard",
          description: "Automatically register the KrautControl Lovelace dashboard.",
          source: "options",
          source_label: "Options",
          menu_path: "Integration → Configure → Climate, Light & Dashboard",
          deep_link: "/config/integrations/integration/kraut_control",
          value_display: "On",
          default_display: "On",
          is_modified: false,
          is_expert: false,
          requires_reload: false,
          keywords: "sidebar dashboard",
        },
      ],
    },
    growboxes: [
      {
        entry_id: "e_browser_settings",
        name: "Browser Tent",
        phase: "early_flower",
        phase_label: "Early / Mid Flower",
        operating_mode: "autopilot",
        operating_mode_label: "Autopilot",
        modified_count: 1,
        live_count: 3,
        groups: [
          {
            key: "exhaust",
            title: "Exhaust & Carbon Filter",
            icon: "mdi:fan",
            configured: true,
            modified_count: 1,
            live_count: 1,
            expert_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:max_exhaust_speed",
                key: "max_exhaust_speed",
                group: "exhaust",
                label: "Maximum exhaust speed",
                description: "Upper exhaust noise cap.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "80%",
                default_display: "100%",
                unit: "%",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                effective_hint: "Currently capping actuator at 80% (unconstrained target 100%).",
                effective_tone: "warn",
                keywords: "exhaust max abluft",
                entity_control: {
                  entity_id: "number.browser_max_exhaust",
                  domain: "number",
                  min: 20,
                  max: 100,
                  step: 5,
                  unit: "%",
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "light_photoperiod",
            title: "Light & Photoperiod",
            icon: "mdi:white-balance-sunny",
            configured: true,
            modified_count: 0,
            live_count: 1,
            expert_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:light_intensity_mode",
                key: "light_intensity_mode",
                group: "light_photoperiod",
                label: "Light intensity mode",
                description: "Choose fixed max %, phase preset, or PPFD target loop.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Manual max %",
                default_display: "Manual max %",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "light mode ppfd",
                entity_control: {
                  entity_id: "select.browser_light_mode",
                  domain: "select",
                  options: [
                    { value: "manual_percent", label: "Manual max %" },
                    { value: "phase_preset", label: "Phase preset %" },
                  ],
                  disabled_in_registry: false,
                },
              },
            ],
          },
          {
            key: "quiet_hours",
            title: "Quiet Hours",
            icon: "mdi:weather-night",
            configured: true,
            modified_count: 0,
            live_count: 1,
            expert_count: 0,
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [
              {
                id: "e_browser_settings:quiet_hours_enabled",
                key: "quiet_hours_enabled",
                group: "quiet_hours",
                label: "Quiet-hours schedule",
                description: "Arms quiet hours fan cap.",
                source: "live_control",
                source_label: "Live control",
                menu_path: "Live Config Entity (inline editable)",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "On",
                default_display: "Off",
                is_modified: false,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet hours",
                entity_control: {
                  entity_id: "switch.browser_quiet",
                  domain: "switch",
                  disabled_in_registry: false,
                  default_value: false,
                },
              },
              {
                id: "e_browser_settings:quiet_hours_start",
                key: "quiet_hours_start",
                group: "quiet_hours",
                label: "Quiet-hours start",
                description: "Start of quiet hours.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "21:30",
                default_display: "22:00",
                is_modified: true,
                is_expert: false,
                requires_reload: false,
                keywords: "quiet start",
                entry_id: "e_browser_settings",
                can_reset: true,
                option_control: {
                  value_type: "time",
                  raw_value: "21:30",
                  default_value: "22:00",
                  mid_run_risky: false,
                  scope: "growbox",
                },
              },
              {
                id: "e_browser_settings:fusion_strategy",
                key: "fusion_strategy",
                group: "quiet_hours",
                label: "Sensor fusion strategy",
                description: "Mid-run risky option.",
                source: "options",
                source_label: "Options",
                menu_path: "Integration → Configure",
                deep_link: "/config/integrations/integration/kraut_control",
                value_display: "Average",
                default_display: "Average",
                is_modified: false,
                is_expert: true,
                requires_reload: false,
                keywords: "fusion",
                entry_id: "e_browser_settings",
                can_reset: false,
                option_control: {
                  value_type: "select",
                  raw_value: "average",
                  default_value: "average",
                  options: [
                    { value: "average", label: "Average" },
                    { value: "worst_case", label: "Worst-case conservative" },
                  ],
                  mid_run_risky: true,
                  scope: "growbox",
                },
              },
            ],
          },
          {
            key: "curing",
            title: "Curing Containers",
            icon: "mdi:jar-outline",
            configured: false,
            modified_count: 0,
            live_count: 0,
            expert_count: 0,
            add_hint: "No curing containers configured.",
            deep_link: "/config/integrations/integration/kraut_control",
            rows: [],
          },
        ],
      },
    ],
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlSettingsCard();
  card.setConfig({ type: "custom:kraut-control-settings-card", scope: "all", language: "en" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);

  try {
    card.hass = {
      language: "en",
      user: { is_admin: true },
      states: {
        "number.browser_max_exhaust": { state: "80" },
        "select.browser_light_mode": { state: "manual_percent" },
        "switch.browser_quiet": { state: "on" },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/export_settings") {
          return {
            schema_version: 1,
            exported_at_utc: "2026-06-15T12:00:00+00:00",
            growbox: "Browser Tent",
            entry_id: "e_browser_settings",
            diff_count: 1,
            diff: { quiet_hours_start: "21:30" },
            all_settings: { quiet_hours_start: "21:30" },
          } as unknown as T;
        }
        return payload as unknown as T;
      },
    };
    await waitForShadow<HTMLElement>(card, '[data-row-key="max_exhaust_speed"]');
    await nextFrame(card);

    // 360px mobile: stacked single-column rows with zero horizontal overflow
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Open mid-run confirm bar & Export/Import drawer at 360px — still zero horizontal overflow
    const fusionSel = card.shadowRoot!.querySelector<HTMLSelectElement>(
      '[data-option-select="fusion_strategy"]',
    )!;
    fusionSel.value = "worst_case";
    fusionSel.dispatchEvent(new Event("change"));
    card
      .shadowRoot!.querySelector<HTMLButtonElement>(
        '[data-portability-toggle="e_browser_settings"]',
      )!
      .click();
    await waitForShadow<HTMLElement>(card, '[data-portability-drawer="e_browser_settings"]');
    await nextFrame(card);
    expect(card.shadowRoot!.querySelector('[data-confirm-bar="fusion_strategy"]')).not.toBeNull();
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // 820px desktop: 2-column row grid + open drawer with zero horizontal overflow
    wrapper.style.width = "820px";
    await nextFrame(card);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);
  } finally {
    wrapper.remove();
  }
});

test("kraut-control-journal-card multi-camera tabs, star filter & editable Lightbox keep zero overflow at 360px in Chromium (#24, #27)", async () => {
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
        run_number: 1,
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
        estimated_cost: 5.4,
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
      run_number: 1,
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
      estimated_cost: 5.4,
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
        exclude_from_timelapse: false,
      },
      {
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
        starred: false,
        exclude_from_timelapse: true,
      },
    ],
    timeline: [
      {
        id: "j1",
        entry_id: "j1",
        kind: "journal",
        timestamp_utc: "2026-06-14T13:00:00+00:00",
        run_day: 14,
        phase: "early_flower",
        phase_label: "Early Flower",
        category: "training",
        category_label: "Training",
        text: "Multi-angle canopy inspection",
        snapshot_paths: ["snapshots/mc/run_001/top.jpg", "snapshots/mc/run_001/side.jpg"],
        image_url: "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
        image_urls: [
          "/api/kraut_control/snapshots/e_browser_mc_journal/top.jpg",
          "/api/kraut_control/snapshots/e_browser_mc_journal/side.jpg",
        ],
      },
    ],
    categories: [{ id: "training", label: "Training", icon: "mdi:content-cut" }],
  };

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlJournalCard();
  card.setConfig({ growbox: "MultiCam Tent", language: "en" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  try {
    card.hass = {
      language: "en",
      states: { "sensor.mc_status": { state: "optimal" } },
      callWS: async <T>() => payload as unknown as T,
    };
    await waitForShadow<HTMLElement>(card, '[data-multi-photo-strip="true"]');
    await nextFrame(card);
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Switch to Photos tab with multi-camera tabs + star filter at 360px
    card.shadowRoot!.querySelector<HTMLButtonElement>('button[data-filter="snapshot"]')!.click();
    await waitForShadow<HTMLElement>(card, '[data-camera-tabs="true"]');
    await nextFrame(card);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Open Lightbox and verify inline caption bar + toolbar fit cleanly at 360px
    card.shadowRoot!.querySelector<HTMLButtonElement>(".jr-photo-card")!.click();
    const lbDialog = await waitForShadow<HTMLElement>(card, ".jr-lightbox-dialog");
    await nextFrame(card);
    expect(lbDialog.querySelector('[data-lightbox-caption-form="true"]')).not.toBeNull();
    expect(lbDialog.scrollWidth).toBeLessThanOrEqual(lbDialog.clientWidth + 1);
  } finally {
    wrapper.remove();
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

  const wrapper = document.createElement("div");
  wrapper.style.width = "360px";
  const card = new KrautControlCameraCard();
  card.setConfig({ growbox: "Camera Tent", journal_path: "camera_tent-journal", language: "en" });
  wrapper.appendChild(card);
  document.body.appendChild(wrapper);
  try {
    card.hass = {
      language: "en",
      states: {
        "camera.cam_top": {
          state: "idle",
          attributes: { entity_picture: "/api/camera_proxy/camera.cam_top" },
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
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Fixed 16:9 stage geometry (zero CLS) and strict flowering dark guard (no opt-in button)
    const stageRect = stage.getBoundingClientRect();
    expect(stageRect.width).toBeGreaterThan(280);
    expect(stageRect.height).toBeGreaterThan(150);
    expect(Math.abs(stageRect.width / stageRect.height - 16 / 9)).toBeLessThan(0.15);
    expect(card.shadowRoot!.querySelector('[data-action="opt-in-dark-live"]')).toBeNull();

    // Multi-camera tabs + Compare side-by-side view fit cleanly at 360px and 412px
    expect(card.shadowRoot!.querySelector('[data-camera-tabs="true"]')).not.toBeNull();
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="toggle-compare"]')!.click();
    await waitForShadow<HTMLElement>(card, '[data-camera-compare="true"]');
    await nextFrame(card);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    wrapper.style.width = "412px";
    await nextFrame(card);
    expect(haCard.scrollWidth).toBeLessThanOrEqual(haCard.clientWidth + 1);

    // Recent strip opens Lightbox cleanly and closes via Escape
    card.shadowRoot!.querySelector<HTMLButtonElement>('[data-strip-index="0"]')!.click();
    const lb = await waitForShadow<HTMLElement>(card, '[data-camera-lightbox="true"]');
    await nextFrame(card);
    expect(lb.textContent || "").toContain("Frosty top colas");
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    await nextFrame(card);
    expect(card.shadowRoot!.querySelector('[data-camera-lightbox="true"]')).toBeNull();
  } finally {
    wrapper.remove();
  }
});
