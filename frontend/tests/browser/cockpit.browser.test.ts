/**
 * Real-Chromium Vitest Browser Mode tests for KrautControl cockpit cards:
 * tooltip, nav, overview, status, climate chart, light cycle, actuators, phase tip.
 */

import { expect, test } from "vitest";
import { commands } from "vitest/browser";

import "../../src/components/tooltip.ts";
import { KrautControlActuatorsCard } from "../../src/cards/actuators/actuators-card.ts";
import { KrautControlClimateChartCard } from "../../src/cards/climate_chart/climate-chart-card.ts";
import { KrautControlLightCycleCard } from "../../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../../src/cards/nav/nav-card.ts";
import { KrautControlOverviewCard } from "../../src/cards/overview/overview-card.ts";
import { KrautControlPhaseTipCard } from "../../src/cards/phase_tip/phase-tip-card.ts";
import { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import type {
  ActuatorOverviewPayload,
  ClimateTargetsPayload,
  GrowboxOverviewPayload,
  HomeAssistant,
  LightCyclePayload,
  NavSummaryPayload,
  PhaseTipPayload,
} from "../../src/types.ts";
import { assertZeroOverflow, mountInWrapper, nextFrame, waitForShadow } from "./_helpers.ts";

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

  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Browser Tent" });
  const { cleanup } = mountInWrapper(620, card);
  try {
    card.hass = hass;
    const svg = await waitForShadow<SVGSVGElement>(card, "svg");
    expect(svg).not.toBeNull();
    const svgRect = svg.getBoundingClientRect();
    expect(svgRect.width).toBeGreaterThan(200);
    expect(svgRect.height).toBeGreaterThan(80);

    const tempBtn = card.shadowRoot?.querySelector<HTMLButtonElement>('button[data-metric="temp"]');
    expect(tempBtn).not.toBeNull();
    tempBtn!.click();
    await nextFrame(card);
    expect(tempBtn!.getAttribute("aria-selected")).toBe("true");
  } finally {
    cleanup();
  }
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
        actual_label: "Stufe 2 (20 %)",
        is_unavailable: false,
        has_command: true,
        is_converged: false,
        target_turn_on: true,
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
        actual_label: "Nicht verfügbar",
        is_unavailable: true,
        has_command: true,
        is_converged: true,
        target_turn_on: true,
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
      {
        actuator_id: "switch.humidifier",
        name: "Luftbefeuchter",
        scope: "tent",
        scope_label: "Growbox",
        role: "humidifier",
        role_label: "Luftbefeuchter",
        icon: "mdi:air-humidifier",
        actual_is_on: false,
        actual_label: "Aus",
        is_unavailable: false,
        has_command: true,
        is_converged: true,
        target_turn_on: false,
        target_label: "Aus",
        priority: "P3",
        reason_key: "idle",
        reason_label: "Zielband erreicht",
        control_state: "active",
        control_state_label: "Autopilot",
        excluded: false,
        excluded_until: null,
        manual_hold_until: null,
        power_w: null,
      },
    ],
    sensors: [
      {
        entity_id: "sensor.browser_temp",
        name: "Zelt Temperatur",
        metric: "temp",
        placement: "canopy",
        placement_label: "Blätterdach",
        is_control: true,
        value_label: "24,2 °C",
        is_unavailable: false,
      },
    ],
  };

  const card = new KrautControlActuatorsCard();
  card.setConfig({ growbox: "Browser Tent", show_header: true, language: "de" });
  const { wrapper, cleanup } = mountInWrapper(820, card);
  try {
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
    assertZeroOverflow(haCard!);

    // Desktop column alignment: rows with & without priority badges share identical column edges,
    // and sensor icons align with actuator icons at the exact same left edge.
    const rowWithPrio = card.shadowRoot!.querySelector<HTMLElement>(
      '[data-actuator-id="fan.exhaust"] .ac-reason-cell',
    )!;
    const rowWithoutPrio = card.shadowRoot!.querySelector<HTMLElement>(
      '[data-actuator-id="switch.humidifier"] .ac-reason-cell',
    )!;
    expect(
      Math.abs(
        rowWithPrio.getBoundingClientRect().left - rowWithoutPrio.getBoundingClientRect().left,
      ),
    ).toBeLessThanOrEqual(1);
    const actIcon = card.shadowRoot!.querySelector<HTMLElement>(
      '[data-actuator-id="fan.exhaust"] .ac-icon-wrap',
    )!;
    const sensorIcon = card.shadowRoot!.querySelector<HTMLElement>(".ac-sensor-row .ac-icon-wrap")!;
    expect(
      Math.abs(actIcon.getBoundingClientRect().left - sensorIcon.getBoundingClientRect().left),
    ).toBeLessThanOrEqual(1);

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

    // Breakpoint boundary widths (including 712px card = 680px container & 760px column_span: 2)
    for (const w of ["760px", "712px", "680px"]) {
      wrapper.style.width = w;
      await nextFrame(card);
      assertZeroOverflow(haCard!);
    }

    // Lung-Room 412px narrow layout & 360px mobile baseline
    for (const w of ["412px", "360px"]) {
      wrapper.style.width = w;
      await nextFrame(card);
      expect(getComputedStyle(head).display).toBe("none");
      assertZeroOverflow(haCard!);
    }
  } finally {
    cleanup();
  }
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

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Flower Tent", show_header: true });
  const { wrapper, cleanup } = mountInWrapper(540, card);
  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };
    const svg = await waitForShadow<SVGSVGElement>(card, "svg.lc-svg");
    const nowLbl = card.shadowRoot?.querySelector<HTMLElement>(".lc-now-lbl");
    expect(svg).not.toBeNull();
    expect(nowLbl).not.toBeNull();
    const svgRect = svg.getBoundingClientRect();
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
    assertZeroOverflow(haCard!);
    expect(svg.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(card.shadowRoot?.querySelectorAll(".lc-subtrack").length).toBe(2);
  } finally {
    cleanup();
  }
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
    targets: [
      { key: "temp", label: "Temperatur", value: "21–23 °C", detail: "Nacht 17–19 °C" },
      { key: "rh", label: "Ziel-rF", value: "40–45\u00a0% rF", detail: "Max 52\u00a0% rF" },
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
      "Botrytis-Schutz: rF bei `42–48 %` auf den **Brakteen** halten (<img src=x onerror=alert(1)>).",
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
    field_guide_path: "/kraut-control/field-guide",
    chapter_label: "Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & Curing",
    chapter_url: "https://example.invalid/ch08.md",
  };

  const card = new KrautControlPhaseTipCard();
  card.setConfig({ growbox: "Blütezelt", show_header: true, language: "de" });
  const { wrapper, cleanup } = mountInWrapper(680, card);
  try {
    card.hass = {
      language: "de",
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };

    const grid = await waitForShadow<HTMLElement>(card, ".pt-targets-grid");
    const haCard = card.shadowRoot?.querySelector<HTMLElement>("ha-card");
    expect(haCard).not.toBeNull();
    expect(getComputedStyle(grid).gridTemplateColumns.split(" ").length).toBe(4);
    expect(grid.getAttribute("role")).toBe("list");
    expect(grid.getAttribute("aria-label")).toBe("Ziele");
    expect(card.shadowRoot?.querySelector(".pt-deviations")?.getAttribute("role")).toBe("note");
    assertZeroOverflow(haCard!);
    expect(card.shadowRoot?.textContent || "").not.toContain("**Wann weiter:**");
    expect(card.shadowRoot?.textContent || "").not.toContain("`42–48 %`");
    expect(card.shadowRoot?.querySelector("img")).toBeNull();

    // Clickable Phase pill dispatches composed hass-more-info and meets >= 24px touch height
    let moreInfoId = "";
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoId = (ev as CustomEvent<{ entityId: string }>).detail.entityId;
    });
    const phaseBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".pt-phase-btn");
    expect(phaseBtn).not.toBeNull();
    expect(phaseBtn!.getAttribute("aria-label")).toBe("Späte Blüte – Wachstumsphase wechseln");
    expect(phaseBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    phaseBtn!.click();
    expect(moreInfoId).toBe("select.blutezelt_growth_phase");

    // Guide button and external chapter link both clear WCAG 2.5.8 >= 24px height
    const guideBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".pt-guide-btn");
    const chapterLink = card.shadowRoot?.querySelector<HTMLAnchorElement>("a.pt-chapter-link");
    expect(guideBtn).not.toBeNull();
    expect(chapterLink).not.toBeNull();
    expect(guideBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
    expect(chapterLink!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(chapterLink!.getAttribute("aria-label")).toBe(
      "Vollständiges Kapitel lesen: 08 — Ernte, Trocknung & Curing (öffnet in neuem Tab)",
    );

    // 412px 1-column HA section & 360px mobile collapse target grid to 2 columns, stack deviation rows,
    // keep >= 24px interactive targets, zero horizontal overflow, and bind trailing link word + icon.
    for (const width of ["412px", "360px"]) {
      wrapper.style.width = width;
      await nextFrame(card);
      expect(getComputedStyle(grid).gridTemplateColumns.split(" ").length).toBe(2);
      const devRow = card.shadowRoot?.querySelector<HTMLElement>(".pt-dev-row");
      expect(devRow).not.toBeNull();
      expect(getComputedStyle(devRow!).flexDirection).toBe("column");
      assertZeroOverflow(haCard!);
      expect(phaseBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(chapterLink!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      const chapterTail = card.shadowRoot?.querySelector<HTMLElement>(".pt-chapter-tail");
      expect(chapterTail).not.toBeNull();
      expect(getComputedStyle(chapterTail!).whiteSpace).toBe("nowrap");
    }
  } finally {
    cleanup();
  }
});

test("kraut-control-status-card renders integrated Tier-1 alerts, timers, and zero overflow at 360px in Chromium", async () => {
  const futureIso = new Date(Date.now() + 14 * 60_000).toISOString();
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
  const { wrapper, cleanup } = mountInWrapper(560, card);
  try {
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
    assertZeroOverflow(haCard);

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
    assertZeroOverflow(haCard);

    // Verify Action-Hint chip hit targets do not overlap and buttons are never squished at 360px,
    // and multi-word status titles keep the trailing drill-down icon bound on the same line.
    card.hass = {
      ...card.hass!,
      states: {
        ...card.hass!.states,
        "sensor.browser_tent_status": {
          state: "emergency_thermal_cutoff",
          attributes: {
            status_reason: "Übertemperatur-Notabschaltung aktiv · Lampe auf 0 %",
            active_priority: "P0_LIFE_AND_FLOOD_SAFETY",
            maintenance_pause_active: true,
            action_hints: [
              {
                code: "open_window_dry",
                severity: "warning",
                title: "Fenster zum Entfeuchten öffnen",
                detail: "Außenluft ist deutlich trockener als der Raum",
              },
              {
                code: "check_filter",
                severity: "info",
                title: "Aktivkohlefilter prüfen",
                detail: "92 % Laufzeit erreicht",
              },
            ],
          },
        },
      },
    };
    await nextFrame(card);
    assertZeroOverflow(haCard);

    const hintChip = card.shadowRoot?.querySelector<HTMLElement>(".st-hint-chip");
    expect(hintChip).not.toBeNull();
    const hintTip = hintChip?.querySelector<HTMLElement>("kc-tooltip");
    const tipBtn = hintTip?.shadowRoot?.querySelector<HTMLButtonElement>(".kc-tip-btn");
    const snoozeBtn = hintChip?.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]');
    const dismissBtn = hintChip?.querySelector<HTMLButtonElement>('[data-action="dismiss-hint"]');
    expect(tipBtn).not.toBeNull();
    expect(snoozeBtn).not.toBeNull();
    expect(dismissBtn).not.toBeNull();

    const tipRect = tipBtn!.getBoundingClientRect();
    const snoozeRect = snoozeBtn!.getBoundingClientRect();
    const dismissRect = dismissBtn!.getBoundingClientRect();
    // WCAG 2.5.8 >= 24x24px buttons with zero flex squish
    expect(snoozeRect.width).toBeGreaterThanOrEqual(23.5);
    expect(snoozeRect.height).toBeGreaterThanOrEqual(23.5);
    expect(dismissRect.width).toBeGreaterThanOrEqual(23.5);
    expect(dismissRect.height).toBeGreaterThanOrEqual(23.5);
    // Expanded ::after hit boxes (tooltip +7px, hint buttons ±2px) must not overlap
    expect(tipRect.right + 7).toBeLessThanOrEqual(snoozeRect.left - 2 + 0.5);
    expect(snoozeRect.right + 2).toBeLessThanOrEqual(dismissRect.left - 2 + 0.5);

    // Trailing word + drill-down icon must stay bound together (never orphaned onto its own line)
    const tailEl = card.shadowRoot?.querySelector<HTMLElement>(".st-title-tail");
    const drillEl = card.shadowRoot?.querySelector<HTMLElement>(".st-drill-icon");
    expect(tailEl).not.toBeNull();
    expect(drillEl).not.toBeNull();
    expect(getComputedStyle(tailEl!).whiteSpace).toBe("nowrap");
    const tailRect = tailEl!.getBoundingClientRect();
    const drillRect = drillEl!.getBoundingClientRect();
    expect(Math.abs(drillRect.top - tailRect.top)).toBeLessThan(12);
    expect(drillRect.left).toBeGreaterThan(tailRect.left);
  } finally {
    cleanup();
  }
});

test("kraut-control-climate-chart-card renders Bullet-Gauge, segmented ranges, tooltips, and zero overflow at 412px and 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const card = new KrautControlClimateChartCard();
  card.setConfig({
    growbox: "Blütezelt",
    language: "de",
    show_header: true,
    default_metric: "rh",
  });
  const { wrapper, cleanup } = mountInWrapper(560, card);
  try {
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
    assertZeroOverflow(haCard!);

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

    // Target-summary <kc-tooltip> is never clipped by .cc-target-summary overflow
    const targetSummary = card.shadowRoot!.querySelector<HTMLElement>(".cc-target-summary")!;
    expect(getComputedStyle(targetSummary).overflow).toBe("visible");
    const targetTip = targetSummary.querySelector<HTMLElement>("kc-tooltip")!;
    const targetTipBtn =
      targetTip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const targetTipBubble = targetTip.shadowRoot!.querySelector<HTMLElement>("[role='tooltip']")!;
    targetTipBtn.click();
    await nextFrame(card);
    expect(targetTipBubble.classList.contains("is-open")).toBe(true);
    const bubbleRect = targetTipBubble.getBoundingClientRect();
    expect(bubbleRect.width).toBeGreaterThan(80);
    expect(bubbleRect.height).toBeGreaterThan(20);
    targetTipBtn.click();
    await nextFrame(card);

    // Header phase button satisfies WCAG 2.5.8 >= 24px touch target
    const phaseBtn = card.shadowRoot!.querySelector<HTMLButtonElement>("button.cc-phase-btn")!;
    expect(phaseBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // Y-axis top/bottom edge ticks sit inside the plot vertical range and live dot stays inside plot bounds
    const yTicks = Array.from(card.shadowRoot!.querySelectorAll<HTMLElement>(".cc-y-tick"));
    expect(yTicks[0].classList.contains("is-bottom")).toBe(true);
    expect(yTicks[yTicks.length - 1].classList.contains("is-top")).toBe(true);
    const plotRect = plotSvg.getBoundingClientRect();
    const dotRect = card
      .shadowRoot!.querySelector<HTMLElement>(".cc-dot-marker")!
      .getBoundingClientRect();
    expect(dotRect.right).toBeLessThanOrEqual(plotRect.right + 1);
    expect(dotRect.left).toBeGreaterThanOrEqual(plotRect.left - 1);

    // 412px 1-column HA section width & 360px mobile maintain zero horizontal overflow
    wrapper.style.width = "412px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);
  } finally {
    cleanup();
  }
});

test("kraut-control-nav-card matches exact 56px HA tile metrics, zero-CLS skeleton, and zero overflow at 412px/360px in real Chromium", async () => {
  const card = new KrautControlNavCard();
  card.setConfig({
    growbox: "Growbox Andi",
    language: "de",
    journal_path: "growbox-andi-journal",
    devices_path: "growbox-andi-devices",
  });
  const { wrapper, cleanup } = mountInWrapper(412, card);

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
    assertZeroOverflow(haCard!);

    // Plural German fault badge renders with icon
    const badge = card.shadowRoot?.querySelector<HTMLElement>(".nav-badge.is-danger");
    expect(badge?.textContent).toContain("2 Störungen");
    expect(badge?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:alert-circle-outline");

    // 360px mobile baseline: zero horizontal overflow (even with overdue AKF badge on Run & Journal)
    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    // Verify valid inset :focus-visible box-shadow CSS parses cleanly (WCAG 2.4.7)
    const focusRuleBoxShadow = Array.from(card.shadowRoot?.adoptedStyleSheets ?? [])
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .find(
        (rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule && rule.selectorText === ".nav-row:focus-visible",
      )?.style.boxShadow;
    expect(focusRuleBoxShadow).toBeTruthy();
    expect(focusRuleBoxShadow).toContain("inset");

    // Push overdue AKF badge on Run & Journal row -> zero overflow at 360px & 340px
    let pushNav!: (payload: NavSummaryPayload) => void;
    card.hass = {
      locale: { language: "de" },
      states: { "sensor.akf_wear": { state: "7700" } },
      connection: {
        subscribeMessage: async <T>(cb: (ev: T) => void) => {
          pushNav = cb as (payload: NavSummaryPayload) => void;
          return () => {};
        },
      },
      callWS: async <T>() => ({ found: true, language: "de" }) as T,
    };
    await nextFrame(card);
    pushNav({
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
    });
    await waitForShadow(card, '[data-nav-akf="replace"]');
    assertZeroOverflow(haCard!);

    wrapper.style.width = "340px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    // Counter-fallback footer stays within bounds with >= 24px touch target at 360px
    const errCard = new KrautControlNavCard();
    errCard.setConfig({
      growbox: "Growbox Andi",
      language: "de",
      journal_path: "growbox-andi-journal",
      devices_path: "growbox-andi-devices",
    });
    const { cleanup: cleanupErr } = mountInWrapper(360, errCard);
    try {
      errCard.hass = {
        locale: { language: "de" },
        states: {},
        callWS: async () => {
          throw new Error("Offline");
        },
      };
      await waitForShadow(errCard, ".nav-counter-fallback");
      const errHaCard = errCard.shadowRoot?.querySelector<HTMLElement>("ha-card");
      const retryBtn = errCard.shadowRoot?.querySelector<HTMLButtonElement>(".kc-retry-btn");
      expect(errHaCard).not.toBeNull();
      expect(retryBtn).not.toBeNull();
      expect(retryBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      assertZeroOverflow(errHaCard!);
    } finally {
      cleanupErr();
    }
  } finally {
    cleanup();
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

  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de" });
  const { wrapper, cleanup } = mountInWrapper(372, card);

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
    assertZeroOverflow(haCard!);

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
    assertZeroOverflow(haCard!);

    // Desktop 500px responsive 16:9 camera preview stays balanced (capped at 260px, not an ultra-wide letterbox)
    wrapper.style.width = "500px";
    await nextFrame(card);
    const camBtn = card.shadowRoot?.querySelector<HTMLElement>(".ov-camera-btn");
    expect(camBtn).not.toBeNull();
    const camHeightDesktop = camBtn!.getBoundingClientRect().height;
    expect(camHeightDesktop).toBeGreaterThanOrEqual(220);
    expect(camHeightDesktop).toBeLessThanOrEqual(262);

    // 390px 1-column HA section width: hides redundant RH target band so "max. 52 %" ceiling stays visible
    wrapper.style.width = "390px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);
    const ceilBand = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-ceil-band");
    const ceilMax = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-ceil-max");
    expect(ceilBand).not.toBeNull();
    expect(ceilMax).not.toBeNull();
    expect(getComputedStyle(ceilBand!).display).toBe("none");
    expect(getComputedStyle(ceilMax!).display).not.toBe("none");

    // 360px mobile baseline: zero horizontal overflow, responsive ha-card padding via :host container, & hides duplicate target units
    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard!);
    expect(getComputedStyle(haCard!).paddingLeft).toBe("11px");
    const targetUnit = card.shadowRoot?.querySelector<HTMLElement>(".ov-kpi-target-unit");
    expect(targetUnit).not.toBeNull();
    expect(getComputedStyle(targetUnit!).display).toBe("none");

    // Valid heading sits outside <button> (no presentational role="heading" inside button)
    const headHeading = card.shadowRoot?.querySelector<HTMLElement>("h2.ov-head-heading");
    expect(headHeading).not.toBeNull();
    expect(headHeading!.querySelector(".ov-head-btn")).not.toBeNull();
    expect(card.shadowRoot?.querySelector(".ov-title")?.getAttribute("role")).toBeNull();

    // 1-line alert without detail keeps >= 28px WCAG 2.5.8 touch target, long multi-word status
    // keeps drill-down icon glued to trailing word, and footer/chip hitboxes never overlap at 360px
    const futureIso = new Date(Date.now() + 14 * 60_000).toISOString();
    card.hass = {
      language: "de",
      locale: { language: "de" },
      states: {},
      callWS: async <T>() =>
        ({
          ...payload,
          camera_entity_id: null,
          alerts: [
            {
              kind: "sensor_degraded",
              severity: "warning",
              title: "Sensorfusion eingeschränkt",
              detail: "",
              entity_id: "binary_sensor.t1_degraded",
            },
          ],
          status: {
            state: "cooling_passive",
            label: "Kühlen (passive Abluftsteuerung)",
            reason: "Ausgleichsregelung aktiv",
            priority: "P3",
            climate_conflict: "cooling_vs_humidifying",
            excluded_actuators_count: 1,
            excluded_actuator_names: ["Abluft", "Umluft"],
            timers: [
              {
                kind: "maintenance_pause",
                ends_at_utc: futureIso,
                entity_id: "sensor.t1_pause",
              },
            ],
          },
        }) as unknown as T,
    };
    card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de" });
    // Trigger target resync via language toggle to load the single-line alert fixture
    card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de-DE" });
    await waitForShadow(card, '[data-alert-primary="sensor_degraded"]');
    await nextFrame(card);
    assertZeroOverflow(haCard!);

    const singleLineAlertBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(".ov-alert-main");
    expect(singleLineAlertBtn).not.toBeNull();
    expect(singleLineAlertBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

    const statusTail = card.shadowRoot?.querySelector<HTMLElement>(".ov-title-tail");
    const statusDrill = card.shadowRoot?.querySelector<HTMLElement>(
      ".ov-status-btn .ov-drill-icon",
    );
    expect(statusTail).not.toBeNull();
    expect(statusDrill).not.toBeNull();
    expect(getComputedStyle(statusTail!).whiteSpace).toBe("nowrap");
    expect(
      Math.abs(statusDrill!.getBoundingClientRect().top - statusTail!.getBoundingClientRect().top),
    ).toBeLessThan(12);

    // Footer buttons maintain horizontal separation without negative-margin collision
    const footLeft = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="light"]');
    const footRight = card.shadowRoot?.querySelector<HTMLButtonElement>('[data-meta="stability"]');
    expect(footLeft).not.toBeNull();
    expect(footRight).not.toBeNull();
    const flRect = footLeft!.getBoundingClientRect();
    const frRect = footRight!.getBoundingClientRect();
    if (Math.abs(flRect.top - frRect.top) < 10) {
      expect(frRect.left).toBeGreaterThanOrEqual(flRect.right + 4);
    }

    // <kc-tooltip> (-7px halo) inside status context chips never overlaps clickable timer chip
    const ctxTips = Array.from(
      card.shadowRoot?.querySelectorAll<HTMLElement>(".ov-override-chips kc-tooltip") ?? [],
    ).map((el) => {
      const r = el
        .shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!
        .getBoundingClientRect();
      return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
    });
    const timerBtn = card.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-timer-kind="maintenance_pause"]',
    );
    expect(timerBtn).not.toBeNull();
    const timerBtnRect = timerBtn!.getBoundingClientRect();
    expect(ctxTips.length).toBeGreaterThanOrEqual(2);
    for (const tipRect of ctxTips) {
      const overlapX = tipRect.left < timerBtnRect.right && tipRect.right > timerBtnRect.left;
      const overlapY = tipRect.top < timerBtnRect.bottom && tipRect.bottom > timerBtnRect.top;
      expect(overlapX && overlapY).toBe(false);
    }
  } finally {
    cleanup();
  }
});

test("climate-chart-card keeps identical ha-card height across 3 metrics x 3 ranges at 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Blütezelt", language: "de", show_header: true });
  const { cleanup } = mountInWrapper(360, card);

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
        assertZeroOverflow(haCard);
      }
    }
    const minH = Math.min(...heights);
    const maxH = Math.max(...heights);
    expect(maxH - minH).toBeLessThanOrEqual(1);
  } finally {
    cleanup();
  }
});

test("light-cycle-card snaps now cursor to device pixels with symmetric 4px halo at 360px", async () => {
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

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Mobile Tent", show_header: true });
  const { cleanup } = mountInWrapper(360, card);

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
    cleanup();
  }
});

test("kraut-control-climate-chart-card & actuators-card multi-probe overlays have zero 360px overflow and stable card height", async () => {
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
    dark_intervals: [
      [
        new Date((nowSec - 14400) * 1000).toISOString(),
        new Date((nowSec - 7200) * 1000).toISOString(),
      ],
    ],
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

  const chart = new KrautControlClimateChartCard();
  chart.setConfig({ growbox: "Strat Tent", default_metric: "vpd", default_range: "24h" });
  const { wrapper, cleanup } = mountInWrapper(360, chart);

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
    assertZeroOverflow(haCard);

    // Switch to Temp (now shows spread band + Sensors toggle + ΔT chip) — stable card height
    chart.shadowRoot!.querySelector<HTMLButtonElement>('button[data-metric="temp"]')!.click();
    await waitForShadow<SVGPathElement>(chart, "path.cc-spread-band");
    const sensorsBtn = chart.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-sensors"]',
    )!;
    expect(sensorsBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    await nextFrame(chart);
    const tempHeight = haCard.getBoundingClientRect().height;
    expect(Math.abs(tempHeight - vpdHeight)).toBeLessThanOrEqual(2);
    assertZeroOverflow(haCard);

    // Toggle Sensors ON -> zero horizontal overflow at 360px
    chart.shadowRoot!.querySelector<HTMLButtonElement>('[data-action="toggle-sensors"]')!.click();
    await nextFrame(chart);
    expect(chart.shadowRoot!.querySelectorAll("path.cc-probe-line").length).toBe(2);
    assertZeroOverflow(haCard);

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
    assertZeroOverflow(actCard);
  } finally {
    cleanup();
  }
});

test("kraut-control-light-cycle-card renders active lights-on shift banner, cancels cleanly, and keeps zero overflow at 360px", async () => {
  const serviceCalls: Array<{
    domain: string;
    service: string;
    data?: Record<string, unknown>;
    target?: Record<string, unknown>;
  }> = [];

  const payload: LightCyclePayload = {
    found: true,
    language: "en",
    entry_id: "e_shift",
    growbox: "Shift Tent",
    genetics_type: "photoperiod",
    status_entity_id: "sensor.shift_tent_status",
    mode: "normal",
    is_lights_on: true,
    is_dimmable: true,
    lights_on_time: "07:00",
    lights_off_time: "19:00",
    lights_on_minutes: 420,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 15,
    sunset_ramp_minutes: 15,
    pre_dark_purge_minutes: 15,
    quiet_hours_enabled: false,
    dark_period_light_leak_guard: true,
    server_local_minutes: 600,
    lights_on_shift: {
      start_time: "06:00",
      current_time: "07:00",
      target_time: "10:00",
      max_minutes_per_day: 30,
      direction: "later",
      completed_steps: 2,
      total_steps: 8,
    },
  };

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Shift Tent", show_header: true, language: "en" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => payload as unknown as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    };

    const banner = await waitForShadow<HTMLElement>(card, '[data-lights-on-shift="true"]');
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(banner.textContent).toContain("07:00");
    expect(banner.textContent).toContain("10:00");
    expect(banner.textContent).toContain("2/8");
    assertZeroOverflow(haCard);

    const cancelBtn = card.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-cancel-shift="true"]',
    );
    expect(cancelBtn).not.toBeNull();
    expect(cancelBtn!.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    cancelBtn!.click();
    await nextFrame(card);

    expect(serviceCalls.length).toBe(1);
    expect(serviceCalls[0].domain).toBe("kraut_control");
    expect(serviceCalls[0].service).toBe("shift_lights_on_time");
    expect(serviceCalls[0].data).toEqual({ cancel: true });
    expect(serviceCalls[0].target).toEqual({ entity_id: "sensor.shift_tent_status" });
    assertZeroOverflow(haCard);
  } finally {
    cleanup();
  }
});

test("kraut-control-light-cycle-card enforces >= 24px legend hitboxes without tooltip overlap and clamps wide 360px scrub tips", async () => {
  const payload: LightCyclePayload = {
    found: true,
    language: "de",
    entry_id: "e_a11y",
    growbox: "Blütezelt 1",
    genetics_type: "autoflower",
    has_grow_light: true,
    grow_light_entity_id: "light.blute_led",
    quiet_hours_entity_id: "switch.blute_quiet",
    actual_light_is_on: true,
    current_light_pct: 80,
    current_light_power_w: 240,
    mode: "normal",
    is_lights_on: true,
    is_dimmable: true,
    lights_on_time: "06:00",
    lights_off_time: "18:00",
    lights_on_minutes: 360,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 20,
    sunset_ramp_minutes: 20,
    pre_dark_purge_minutes: 20,
    quiet_hours_enabled: true,
    quiet_hours_active_now: false,
    quiet_hours_start: "17:30",
    quiet_hours_end: "06:30",
    quiet_hours_start_minutes: 1050,
    quiet_hours_end_minutes: 390,
    dark_period_light_leak_guard: true,
    server_local_minutes: 600,
  };

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Blütezelt 1", show_header: false, language: "de" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = {
      language: "de",
      states: {},
      callWS: async <T>() => payload as unknown as T,
    };
    const legendBtn = await waitForShadow<HTMLButtonElement>(card, "button.lc-legend-btn");
    const haCard = card.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    await nextFrame(card);
    assertZeroOverflow(haCard);

    // 1) Quiet-hours legend button meets >= 24px WCAG 2.5.8 target height and clears adjacent <kc-tooltip> (-7px halo)
    const legendBtnRect = legendBtn.getBoundingClientRect();
    expect(legendBtnRect.height).toBeGreaterThanOrEqual(24);
    const adjTip = legendBtn.nextElementSibling as HTMLElement | null;
    expect(adjTip?.tagName.toLowerCase()).toBe("kc-tooltip");
    const adjTipBtn = adjTip!.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!;
    const adjTipRect = adjTipBtn.getBoundingClientRect();
    const expandedTipLeft = adjTipRect.left - 7;
    expect(expandedTipLeft).toBeGreaterThanOrEqual(legendBtnRect.right);

    // 2) Multi-row legend <kc-tooltip> hitboxes (-7px halo) do not overlap vertically across rows
    const legendTipRects = Array.from(card.shadowRoot!.querySelectorAll(".lc-legend kc-tooltip"))
      .map((el) => el.shadowRoot!.querySelector<HTMLButtonElement>(".kc-tip-btn")!)
      .map((btn) => {
        const r = btn.getBoundingClientRect();
        return { left: r.left - 7, right: r.right + 7, top: r.top - 7, bottom: r.bottom + 7 };
      });
    expect(legendTipRects.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < legendTipRects.length; i++) {
      for (let j = i + 1; j < legendTipRects.length; j++) {
        const a = legendTipRects[i];
        const b = legendTipRects[j];
        const overlapsX = a.left < b.right && a.right > b.left;
        const overlapsY = a.top < b.bottom && a.bottom > b.top;
        expect(overlapsX && overlapsY).toBe(false);
      }
    }

    // 3) Wide German scrub tips at 31% and 69% stay clamped strictly inside .lc-now-track at 360px
    const barStage = card.shadowRoot!.querySelector<HTMLElement>(".lc-bar-stage")!;
    const track = card.shadowRoot!.querySelector<HTMLElement>(".lc-now-track")!;
    const stageRect = barStage.getBoundingClientRect();
    for (const frac of [0.31, 0.69, 0.74]) {
      barStage.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: stageRect.left + stageRect.width * frac,
          pointerType: "touch",
          bubbles: true,
        }),
      );
      await nextFrame(card);
      await nextFrame(card);
      const tip = card.shadowRoot!.querySelector<HTMLElement>(".lc-scrub-tip")!;
      const tags = card.shadowRoot!.querySelector<HTMLElement>(".lc-scrub-tip-tags")!;
      const trackRect = track.getBoundingClientRect();
      const tipRect = tip.getBoundingClientRect();
      expect(tipRect.left).toBeGreaterThanOrEqual(trackRect.left - 1);
      expect(tipRect.right).toBeLessThanOrEqual(trackRect.right + 1);
      expect(getComputedStyle(tags).textOverflow).toBe("ellipsis");
      assertZeroOverflow(haCard);
    }

    // 4) Screen-reader live region reflects active scrub and outside-tap dismisses touch scrub
    const srLive = card.shadowRoot!.querySelector<HTMLElement>(".lc-sr-live")!;
    expect(srLive.textContent?.trim().length).toBeGreaterThan(0);
    haCard.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    await nextFrame(card);
    expect(card.shadowRoot!.querySelector(".lc-scrub-tip")).toBeNull();
    expect(srLive.textContent?.trim()).toBe("");
  } finally {
    cleanup();
  }
});

test("status, overview, and actuators cards render action hints with snooze and capacity saturation pills with zero 360px overflow", async () => {
  const wsCalls: Array<Record<string, unknown>> = [];

  // 1) Status card: action hint chip + snooze WS dispatch at 360px
  const statusCard = new KrautControlStatusCard();
  statusCard.setConfig({
    entity: "sensor.hint_tent_status",
    growbox: "Hint Tent",
    language: "en",
  });
  const mountedStatus = mountInWrapper(360, statusCard);

  // 2) Overview card: read-only action hint chip in status context row at 360px
  const overviewCard = new KrautControlOverviewCard();
  overviewCard.setConfig({
    growbox: "Hint Tent",
    navigation_path: "hint_tent",
    language: "en",
  });
  const mountedOverview = mountInWrapper(360, overviewCard);

  // 3) Actuators card: at_capacity + idle_overshoot saturation pills at 360px
  const actuatorsCard = new KrautControlActuatorsCard();
  actuatorsCard.setConfig({ growbox: "Hint Tent", show_header: true, language: "en" });
  const mountedActuators = mountInWrapper(360, actuatorsCard);

  try {
    statusCard.hass = {
      language: "en",
      states: {
        "sensor.hint_tent_status": {
          state: "dehumidifying",
          attributes: {
            status_reason: "Dehumidifier at max output",
            active_priority: "P1",
            action_hints: [
              {
                code: "open_window_dry",
                severity: "warning",
                title: "Ventilate room to lower RH",
                detail: "Dehumidifier running at 100% for 45 min.",
              },
              {
                code: "check_exhaust_intake",
                severity: "info",
                title: "Check passive intake",
                detail: "Intake filter may restrict airflow.",
              },
            ],
          },
        },
      },
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        return {} as T;
      },
    };

    const hintChip = await waitForShadow<HTMLElement>(
      statusCard,
      '.st-hint-chip[data-action-hint="open_window_dry"]',
    );
    const statusHaCard = statusCard.shadowRoot!.querySelector<HTMLElement>("ha-card")!;
    expect(hintChip.classList.contains("is-warning")).toBe(true);
    expect(hintChip.textContent).toContain("Ventilate room to lower RH");
    assertZeroOverflow(statusHaCard);

    const snoozeBtn = hintChip.querySelector<HTMLButtonElement>('[data-action="snooze-hint"]');
    expect(snoozeBtn).not.toBeNull();
    snoozeBtn!.click();
    await nextFrame(statusCard);
    expect(wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/snooze_action_hint",
        code: "open_window_dry",
        dismiss: false,
      }),
    );
    assertZeroOverflow(statusHaCard);

    const overviewPayload: GrowboxOverviewPayload = {
      found: true,
      language: "en",
      entry_id: "e_hint",
      growbox: "Hint Tent",
      navigation_path: "hint_tent",
      phase: "late_flower",
      phase_label: "Late Flower",
      phase_day: 12,
      operating_mode: "autopilot",
      operating_mode_label: "Autopilot",
      status: {
        state: "dehumidifying",
        label: "Dehumidifying",
        reason: "Mold ceiling protection",
        priority: "P1",
        advisor_recommendation: null,
        excluded_actuators_count: 0,
        excluded_actuator_names: [],
        action_hints: [
          {
            code: "open_window_dry",
            severity: "warning",
            title: "Ventilate room to lower RH",
            detail: "Dehumidifier running at 100% for 45 min.",
          },
        ],
        timers: [],
      },
      alerts: [],
      metrics: {
        temp: {
          value: 24.5,
          unit: "°C",
          target_band: [22.0, 26.0],
          status: "in_range",
          entity_id: "sensor.ht_temp",
        },
        rh: {
          value: 56.0,
          unit: "%",
          target_band: [40.0, 50.0],
          hard_max: 55.0,
          status: "above_ceiling",
          entity_id: "sensor.ht_rh",
        },
        vpd: {
          value: 1.15,
          unit: "kPa",
          target_band: [1.1, 1.5],
          status: "in_range",
          entity_id: "sensor.ht_vpd",
        },
      },
      light: null,
      drying: null,
      stability_current_pct: 82.0,
      stability_level: "warn",
      camera_entity_id: null,
      entities: { status: "sensor.hint_tent_status" },
    };
    overviewCard.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => overviewPayload as unknown as T,
    };
    const ovHint = await waitForShadow<HTMLElement>(
      overviewCard,
      '[data-action-hint="open_window_dry"]',
    );
    expect(ovHint.textContent).toContain("Ventilate room to lower RH");
    assertZeroOverflow(overviewCard.shadowRoot!.querySelector<HTMLElement>("ha-card")!);

    const actuatorsPayload: ActuatorOverviewPayload = {
      found: true,
      language: "en",
      entry_id: "e_hint",
      growbox: "Hint Tent",
      operating_mode: "autopilot",
      status_entity_id: "sensor.hint_tent_status",
      excluded_count: 0,
      manual_hold_count: 0,
      devices: [
        {
          actuator_id: "humidifier.dehum",
          name: "Tent Dehumidifier",
          scope: "tent",
          scope_label: "Growbox",
          role: "dehumidifier",
          role_label: "Dehumidifier",
          icon: "mdi:air-humidifier-off",
          actual_is_on: true,
          actual_label: "100%",
          is_unavailable: false,
          has_command: true,
          is_converged: true,
          target_turn_on: true,
          target_label: "45 % RH",
          priority: "P1",
          reason_key: "mold_guard",
          reason_label: "Mold ceiling protection",
          control_state: "active",
          control_state_label: "Active",
          excluded: false,
          excluded_until: null,
          manual_hold_until: null,
          power_w: 195,
          capacity_state: "at_capacity",
        },
        {
          actuator_id: "switch.heater",
          name: "Tube Heater",
          scope: "tent",
          scope_label: "Growbox",
          role: "heater",
          role_label: "Heater",
          icon: "mdi:radiator",
          actual_is_on: false,
          actual_label: "Off",
          is_unavailable: false,
          has_command: true,
          is_converged: true,
          target_turn_on: false,
          target_label: "Off",
          priority: "P3",
          reason_key: "temp_high",
          reason_label: "Above target temperature",
          control_state: "active",
          control_state_label: "Active",
          excluded: false,
          excluded_until: null,
          manual_hold_until: null,
          power_w: 0,
          capacity_state: "idle_overshoot",
        },
      ],
    };
    actuatorsCard.hass = {
      language: "en",
      states: {},
      callWS: async <T>() => actuatorsPayload as unknown as T,
    };
    const atCap = await waitForShadow<HTMLElement>(
      actuatorsCard,
      '.ac-capacity-wrap[data-capacity-state="at_capacity"]',
    );
    const idleOver = actuatorsCard.shadowRoot!.querySelector<HTMLElement>(
      '.ac-capacity-wrap[data-capacity-state="idle_overshoot"]',
    );
    expect(atCap.classList.contains("is-warning")).toBe(true);
    expect(idleOver).not.toBeNull();
    assertZeroOverflow(actuatorsCard.shadowRoot!.querySelector<HTMLElement>("ha-card")!);
  } finally {
    mountedStatus.cleanup();
    mountedOverview.cleanup();
    mountedActuators.cleanup();
  }
});

test("shared pills, polymorphic KPI tiles, RTL logical styles, and prefers-reduced-motion behave accurately in real Chromium", async () => {
  // 1) Optical Roboto pill padding (+1px top / -1px bottom => delta 2px) across chips, badges, and prio pills
  const overviewCard = new KrautControlOverviewCard();
  overviewCard.setConfig({ growbox: "Optical Tent", navigation_path: "optical", language: "en" });
  const mountedOverview = mountInWrapper(412, overviewCard);

  // 2) RTL layout on Nav card & Status card: logical start border + mirrored chevron + zero overflow
  const navCard = new KrautControlNavCard();
  navCard.setConfig({
    growbox: "Optical Tent",
    journal_path: "journal",
    devices_path: "devices",
    language: "en",
  });
  const mountedNav = mountInWrapper(360, navCard);
  mountedNav.wrapper.dir = "rtl";

  // 3) Skeleton card under prefers-reduced-motion: reduce
  const loadingStatus = new KrautControlStatusCard();
  loadingStatus.setConfig({ growbox: "Loading Tent", language: "en" });
  const mountedLoading = mountInWrapper(360, loadingStatus);

  try {
    overviewCard.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        ({
          found: true,
          language: "en",
          entry_id: "e_opt",
          growbox: "Optical Tent",
          phase: "flowering",
          phase_label: "Flowering",
          phase_day: 21,
          operating_mode: "autopilot",
          operating_mode_label: "Autopilot",
          status: {
            state: "dehumidifying",
            label: "Dehumidifying",
            reason: "Mold ceiling protection",
            priority: "P1",
            advisor_recommendation: null,
            excluded_actuators_count: 0,
            excluded_actuator_names: [],
            timers: [],
          },
          alerts: [],
          metrics: {
            temp: {
              value: 24.2,
              unit: "°C",
              target_band: [22.0, 26.0],
              status: "in_range",
              entity_id: "sensor.optical_temp",
            },
            rh: {
              value: 52.0,
              unit: "%",
              target_band: [45.0, 55.0],
              status: "in_range",
              entity_id: null,
            },
            vpd: {
              value: 1.25,
              unit: "kPa",
              target_band: [1.1, 1.5],
              status: "in_range",
              entity_id: "sensor.optical_vpd",
            },
          },
          light: null,
          drying: null,
          stability_current_pct: 91.0,
          stability_level: "good",
          camera_entity_id: null,
          entities: { status: "sensor.optical_status" },
        }) as unknown as T,
    };
    const phasePill = await waitForShadow<HTMLElement>(overviewCard, ".ov-phase-pill");
    const modePill = overviewCard.shadowRoot!.querySelector<HTMLElement>(".ov-mode-pill");
    const prioHost = overviewCard.shadowRoot!.querySelector<HTMLElement>("kc-priority-badge");
    expect(modePill).not.toBeNull();
    expect(prioHost).not.toBeNull();
    const prioPill = prioHost!.shadowRoot!.querySelector<HTMLElement>(".kc-prio");
    expect(prioPill).not.toBeNull();
    for (const pill of [phasePill, modePill!, prioPill!]) {
      const cs = getComputedStyle(pill);
      const pt = Number.parseFloat(cs.paddingTop);
      const pb = Number.parseFloat(cs.paddingBottom);
      expect(pt - pb).toBeCloseTo(2, 1);
    }

    // Polymorphic .kc-kpi-tile resets <button> UA defaults (margin, justify-content, align-items).
    const kpiTiles = Array.from(
      overviewCard.shadowRoot!.querySelectorAll<HTMLElement>(".kc-kpi-tile"),
    );
    expect(kpiTiles.length).toBeGreaterThanOrEqual(2);
    const btnTile = kpiTiles.find((el) => el.tagName === "BUTTON");
    expect(btnTile).toBeDefined();
    if (btnTile) {
      const btnCs = getComputedStyle(btnTile);
      expect(btnCs.marginTop).toBe("0px");
      expect(btnCs.justifyContent).not.toBe("center");
      expect(btnCs.alignItems).toBe("stretch");
    }

    // RTL nav card: zero overflow, optical badge padding, and mirrored chevron
    navCard.hass = {
      language: "en",
      states: {},
      callWS: async <T>() =>
        ({
          found: true,
          language: "en",
          entry_id: "e_opt",
          growbox: "Optical Tent",
          run_day: 21,
          snapshot_count: 5,
          journal_count: 3,
          has_camera: true,
          devices_total: 4,
          devices_active: 3,
          devices_paused: 1,
          devices_fault: 0,
          akf_status: "warning",
          akf_wear_pct: 84,
        }) as unknown as T,
    };
    const navBadge = await waitForShadow<HTMLElement>(navCard, ".nav-badge");
    const navBadgeCs = getComputedStyle(navBadge);
    expect(
      Number.parseFloat(navBadgeCs.paddingTop) - Number.parseFloat(navBadgeCs.paddingBottom),
    ).toBeCloseTo(2, 1);
    const navChevron = navCard.shadowRoot!.querySelector<HTMLElement>(".nav-chevron")!;
    expect(getComputedStyle(navChevron).transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    assertZeroOverflow(navCard.shadowRoot!.querySelector<HTMLElement>("ha-card")!);

    // prefers-reduced-motion: reduce disables skeleton animations cleanly
    await commands.setReducedMotion("reduce");
    try {
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      loadingStatus.hass = {
        language: "en",
        states: {},
        callWS: () => new Promise(() => {}),
      };
      const skelBox = await waitForShadow<HTMLElement>(loadingStatus, ".kc-skel-box");
      expect(getComputedStyle(skelBox).animationName).toBe("none");
    } finally {
      await commands.setReducedMotion("no-preference");
    }
  } finally {
    mountedOverview.cleanup();
    mountedNav.cleanup();
    mountedLoading.cleanup();
  }
});
