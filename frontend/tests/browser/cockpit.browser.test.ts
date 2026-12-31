/**
 * Real-Chromium Vitest Browser Mode tests for KrautControl cockpit cards:
 * tooltip, nav, overview, status, climate chart, light cycle, actuators, phase tip.
 */

import { expect, test } from "vitest";
import { commands, page } from "vitest/browser";

import { KrautControlActuatorsCard } from "../../src/cards/actuators/actuators-card.ts";
import { KrautControlClimateChartCard } from "../../src/cards/climate_chart/climate-chart-card.ts";
import { KrautControlLightCycleCard } from "../../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../../src/cards/nav/nav-card.ts";
import { KrautControlOverviewCard } from "../../src/cards/overview/overview-card.ts";
import { KrautControlPhaseTipCard } from "../../src/cards/phase_tip/phase-tip-card.ts";
import { KrautControlRunCard } from "../../src/cards/run/run-card.ts";
import { KrautControlStatusCard } from "../../src/cards/status/status-card.ts";
import { KrautControlTooltip } from "../../src/components/tooltip.ts";
import type { NavSummaryPayload } from "../../src/types.ts";
import {
  createMockHass,
  makeActuatorDevice,
  makeActuatorSensor,
  makeActuatorsPayload,
  makeClimateTargetsPayload,
  makeLightCyclePayload,
  makeNavSummaryPayload,
  makeOverviewPayload,
  makePhaseTipPayload,
  makeRunCarbonFilter,
  makeRunPayload,
  makeStatusActuatorChip,
  makeStatusTelemetryPayload,
} from "../fixtures/payloads.ts";
import {
  assertTooltipClearance,
  assertZeroOverflow,
  mountInWrapper,
  nextFrame,
  rectsOverlap,
  requireShadow as requireShadowRoot,
  setupBrowserSuite,
  tipHitbox,
  waitForCondition,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

function requireQuery<T extends Element = HTMLElement>(root: ParentNode, selector: string): T {
  const found = root.querySelector<T>(selector);
  if (!found) {
    throw new Error(`Expected element matching "${selector}"`);
  }
  return found;
}

function requireShadow<T extends Element = HTMLElement>(host: HTMLElement, selector: string): T {
  return requireQuery<T>(requireShadowRoot(host), selector);
}

function requireInstance<T extends Element>(
  el: Element | null | undefined,
  ctor: abstract new (...args: never[]) => T,
  label: string,
): T {
  if (!(el instanceof ctor)) {
    throw new Error(`Expected ${label} to be an instance of ${ctor.name}`);
  }
  return el;
}

function readMoreInfoEntityId(ev: Event): string {
  if (!(ev instanceof CustomEvent)) {
    throw new Error("Expected hass-more-info event to be a CustomEvent");
  }
  const detail: unknown = ev.detail;
  if (
    typeof detail === "object" &&
    detail !== null &&
    "entityId" in detail &&
    typeof detail.entityId === "string"
  ) {
    return detail.entityId;
  }
  throw new Error("Expected hass-more-info detail.entityId to be a string");
}

function readStringArrayProp(msg: Record<string, unknown>, key: string): string[] {
  const value = msg[key];
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

test("kc-tooltip renders within viewport bounds and dismisses on Escape in real Chromium", async () => {
  const host = document.createElement("div");
  host.style.cssText =
    "position: fixed; top: 80px; right: 12px; display: flex; justify-content: flex-end;";
  host.innerHTML = `<kc-tooltip label="P0" text="P0 Safety Interlock: Emergency thermal cutoff and flowering dark guard protection.">P0</kc-tooltip>`;
  document.body.appendChild(host);

  try {
    const tip = requireInstance(
      host.querySelector("kc-tooltip"),
      KrautControlTooltip,
      "kc-tooltip",
    );
    await nextFrame(tip);

    const trigger = requireShadow<HTMLButtonElement>(tip, "button.kc-tip-btn");
    const bubble = requireShadow<HTMLElement>(tip, "[role='tooltip']");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    trigger.click();
    await nextFrame(tip);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(bubble.classList.contains("is-open")).toBe(true);
    const rect = bubble.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(20);
    expect(rect.height).toBeGreaterThan(10);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.top).toBeGreaterThanOrEqual(0);
    expect(rect.bottom).toBeLessThanOrEqual(window.innerHeight);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(tip);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(bubble.classList.contains("is-open")).toBe(false);

    // Top-edge tooltip (< 8px from viewport top) automatically flips downward into viewport bounds
    host.style.top = "4px";
    trigger.click();
    await nextFrame(tip);
    expect(bubble.classList.contains("is-bottom")).toBe(true);
    const flippedRect = bubble.getBoundingClientRect();
    expect(flippedRect.top).toBeGreaterThanOrEqual(0);
    expect(flippedRect.bottom).toBeLessThanOrEqual(window.innerHeight);
    trigger.click();
    await nextFrame(tip);
  } finally {
    host.remove();
  }
});

test("kraut-control-climate-chart-card renders real SVG chart geometry and switches metrics", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsPayload = makeClimateTargetsPayload({
    server_now_utc: new Date().toISOString(),
  });

  const { hass } = createMockHass({
    states: {
      "sensor.browser_tent_leaf_vpd": { state: "1.15" },
      "sensor.browser_tent_temp": { state: "24.5" },
      "sensor.browser_tent_rh": { state: "54.0" },
    },
    callWS: async (msg) => {
      if (msg.type === "kraut_control/climate_targets") {
        return targetsPayload;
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
      };
    },
  });

  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Browser Tent" });
  const { cleanup } = mountInWrapper(620, card);
  try {
    card.hass = hass;
    const svg = await waitForShadow<SVGSVGElement>(card, "svg");
    const svgRect = svg.getBoundingClientRect();
    expect(svgRect.width).toBeGreaterThan(200);
    expect(svgRect.height).toBeGreaterThan(80);

    const tempBtn = requireShadow<HTMLButtonElement>(card, 'button[data-metric="temp"]');
    tempBtn.click();
    await waitForCondition(
      card,
      () =>
        tempBtn.getAttribute("aria-selected") === "true" &&
        requireShadowRoot(card).querySelector(".cc-chart-stage")?.getAttribute("aria-busy") ===
          "false",
      "temp metric selection and series render",
    );
    expect(tempBtn.getAttribute("aria-selected")).toBe("true");
  } finally {
    cleanup();
  }
});

test("kraut-control-actuators-card desktop 820px grid, 412px narrow, and 360px mobile layout have zero overflow in Chromium", async () => {
  const payload = makeActuatorsPayload({
    language: "de",
    growbox: "Browser Tent",
    status_entity_id: "sensor.browser_status",
    excluded_count: 1,
    devices: [
      makeActuatorDevice({
        role_label: "Abluft",
        actual_label: "Stufe 2 (20 %)",
        is_converged: false,
        reason_label: "passive Abluftkühlung",
        control_state: "excluded",
        control_state_label: "Pausiert",
        excluded: true,
        excluded_until: "2026-12-18T14:00:00Z",
      }),
      makeActuatorDevice({
        actuator_id: "humidifier.dehum",
        name: "Entfeuchter Zelt",
        role: "dehumidifier",
        role_label: "Luftentfeuchter",
        icon: "mdi:air-humidifier-off",
        actual_is_on: false,
        actual_label: "Nicht verfügbar",
        is_unavailable: true,
        target_label: "52 % rF",
        priority: "P1",
        reason_key: "actuator_unavailable",
        reason_label: "verknüpfter Aktor nicht verfügbar",
        control_state: "unavailable",
        control_state_label: "Nicht verfügbar",
        power_w: null,
      }),
      makeActuatorDevice({
        actuator_id: "switch.humidifier",
        name: "Luftbefeuchter",
        role: "humidifier",
        role_label: "Luftbefeuchter",
        icon: "mdi:air-humidifier",
        actual_is_on: false,
        actual_label: "Aus",
        target_turn_on: false,
        target_label: "Aus",
        priority: "P3",
        reason_key: "idle",
        reason_label: "Zielband erreicht",
        power_w: null,
      }),
    ],
    sensors: [
      makeActuatorSensor({
        entity_id: "sensor.browser_temp",
        name: "Zelt Temperatur",
        placement_label: "Blätterdach",
        value_label: "24,2 °C",
      }),
    ],
  });

  const card = new KrautControlActuatorsCard();
  card.setConfig({ growbox: "Browser Tent", show_header: true, language: "de" });
  const { wrapper, cleanup } = mountInWrapper(820, card);
  try {
    card.hass = createMockHass({ language: "de", payload }).hass;
    const list = await waitForShadow<HTMLElement>(card, ".ac-list");
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    const headerTitle = requireShadow<HTMLElement>(card, ".kc-card-header h2.kc-card-title");
    expect(headerTitle.textContent?.trim()).toBe("Geregelte Geräte");
    expect(getComputedStyle(haCard).display).toBe("block");
    expect(getComputedStyle(haCard).overflow).toBe("visible");
    expect(getComputedStyle(list).display).toBe("grid");
    assertZeroOverflow(haCard);

    // At >= 680px, borderless tonal tiles expand into a balanced 2-column grid
    const exhaustTile = requireShadow<HTMLElement>(card, '[data-actuator-id="fan.exhaust"]');
    const dehumTile = requireShadow<HTMLElement>(card, '[data-actuator-id="humidifier.dehum"]');
    const humTile = requireShadow<HTMLElement>(card, '[data-actuator-id="switch.humidifier"]');
    expect(dehumTile.getBoundingClientRect().left).toBeGreaterThan(
      exhaustTile.getBoundingClientRect().right - 1,
    );
    expect(
      Math.abs(exhaustTile.getBoundingClientRect().left - humTile.getBoundingClientRect().left),
    ).toBeLessThanOrEqual(1);

    // 36px circular role icons align symmetrically between actuator tiles and sensor tiles
    const actIcon = requireShadow<HTMLElement>(
      card,
      '[data-actuator-id="fan.exhaust"] .ac-icon-wrap',
    );
    const sensorIcon = requireShadow<HTMLElement>(card, ".ac-sensor-row .ac-icon-wrap");
    expect(Math.round(actIcon.getBoundingClientRect().width)).toBe(36);
    expect(
      Math.abs(actIcon.getBoundingClientRect().left - sensorIcon.getBoundingClientRect().left),
    ).toBeLessThanOrEqual(1);

    const faultChip = requireShadow<HTMLElement>(card, ".ac-status-chip.is-fault");
    const resumeAllBtn = requireShadow<HTMLButtonElement>(card, ".ac-resume-all-btn");
    expect(faultChip.textContent).toContain("1 Störung");
    expect(resumeAllBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

    requireShadow<HTMLButtonElement>(card, ".ac-extend-btn").click();
    await nextFrame(card);
    const menuBtn = requireShadow<HTMLButtonElement>(card, ".ac-menu-btn");
    expect(menuBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);

    for (const w of ["760px", "712px", "680px"]) {
      wrapper.style.width = w;
      await nextFrame(card);
      assertZeroOverflow(haCard);
    }

    // Below 680px, tiles stack into a clean single column with zero overflow
    for (const w of ["412px", "360px"]) {
      wrapper.style.width = w;
      await nextFrame(card);
      expect(
        Math.abs(exhaustTile.getBoundingClientRect().left - dehumTile.getBoundingClientRect().left),
      ).toBeLessThanOrEqual(1);
      expect(dehumTile.getBoundingClientRect().top).toBeGreaterThanOrEqual(
        exhaustTile.getBoundingClientRect().bottom - 1,
      );
      assertZeroOverflow(haCard);
    }

    // Compact no-header Lung Room padding aligns symmetrically with status-card above
    card.setConfig({ growbox: "Browser Tent", show_header: false, language: "de" });
    await nextFrame(card);
    const compactStyle = getComputedStyle(haCard);
    expect(compactStyle.paddingTop).toBe("10px");
    expect(compactStyle.paddingLeft).toBe("10px");
    expect(compactStyle.paddingRight).toBe("12px");
    assertZeroOverflow(haCard);
  } finally {
    cleanup();
  }
});

test("kraut-control-light-cycle-card renders 24h SVG geometry and aligned live marker in Chromium", async () => {
  const payload = makeLightCyclePayload({
    growbox: "Flower Tent",
    is_lights_on: false,
    lights_on_time: "20:00",
    lights_off_time: "08:00",
    lights_on_minutes: 1200,
    hours_on: 12,
    hours_off: 12,
    quiet_hours_enabled: true,
    dark_period_light_leak_guard: true,
    // 12:00 local = exact 50% midpoint of the 24h timeline.
    server_local_minutes: 720,
  });

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Flower Tent", show_header: true });
  const { wrapper, cleanup } = mountInWrapper(540, card);
  try {
    card.hass = createMockHass({ payload }).hass;
    const svg = await waitForShadow<SVGSVGElement>(card, "svg.lc-svg");
    const nowLbl = requireShadow<HTMLElement>(card, ".lc-now-lbl");
    const svgRect = svg.getBoundingClientRect();
    const lblRect = nowLbl.getBoundingClientRect();
    expect(svgRect.width).toBeGreaterThan(400);
    expect(svgRect.height).toBeGreaterThan(20);
    expect(
      Math.abs(lblRect.left + lblRect.width / 2 - (svgRect.left + svgRect.width / 2)),
    ).toBeLessThanOrEqual(4);

    const axisLabels = Array.from(
      requireShadowRoot(card).querySelectorAll<HTMLElement>(".kc-x-lbl"),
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

    for (const width of ["360px", "320px"]) {
      wrapper.style.width = width;
      await nextFrame(card);
      const haCard = requireShadow<HTMLElement>(card, "ha-card");
      assertZeroOverflow(haCard);
    }
    expect(svg.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(requireShadowRoot(card).querySelectorAll(".lc-subtrack").length).toBe(2);
  } finally {
    cleanup();
  }
});

test("kraut-control-phase-tip-card adapts target grid via @container, renders inline Markdown safely, and has zero overflow at 360px", async () => {
  const payload = makePhaseTipPayload({
    language: "de",
    entry_id: "e1",
    growbox: "Blütezelt",
    phase: "late_flower",
    phase_entity_id: "select.blutezelt_growth_phase",
    status_entity_id: undefined,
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
    chapter_label: "Vollständiges Kapitel lesen: 08 – Ernte, Trocknung & Curing",
    chapter_url: "https://example.invalid/ch08.md",
  });

  const card = new KrautControlPhaseTipCard();
  card.setConfig({ growbox: "Blütezelt", show_header: true, language: "de" });
  const { wrapper, cleanup } = mountInWrapper(680, card);
  try {
    card.hass = createMockHass({ language: "de", payload }).hass;
    const summary = await waitForShadow<HTMLElement>(card, ".pt-targets-summary");
    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    expect(root.querySelector(".pt-targets-grid")).toBeNull();
    expect(root.querySelector("h2.kc-card-title")).not.toBeNull();
    expect(root.querySelector(".kc-icon-badge")).not.toBeNull();
    expect(summary.getAttribute("role")).toBe("list");
    expect(summary.getAttribute("aria-label")).toBe("Ziele");
    expect(summary.querySelectorAll('.pt-target-item[role="listitem"]').length).toBe(4);
    expect(requireShadow(card, ".pt-deviations").getAttribute("role")).toBe("note");
    assertZeroOverflow(haCard);
    const text = root.textContent ?? "";
    expect(text).not.toContain("**Wann weiter:**");
    expect(text).not.toContain("`42–48 %`");
    expect(root.querySelector("strong")?.textContent).toContain("Brakteen");
    expect(root.querySelector("code")?.textContent).toBe("42–48 %");
    expect(root.querySelector("img")).toBeNull();

    let moreInfoId = "";
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoId = readMoreInfoEntityId(ev);
    });
    const phaseBtn = requireShadow<HTMLButtonElement>(card, ".pt-phase-btn");
    expect(phaseBtn.getAttribute("aria-label")).toBe("Späte Blüte – Wachstumsphase wechseln");
    expect(phaseBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    phaseBtn.click();
    expect(moreInfoId).toBe("select.blutezelt_growth_phase");

    const guideBtn = requireShadow<HTMLButtonElement>(card, ".pt-guide-btn");
    const chapterLink = requireShadow<HTMLButtonElement>(
      card,
      'button.pt-chapter-link[data-action="open-handbook-chapter"]',
    );
    expect(guideBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
    expect(chapterLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(chapterLink.textContent?.trim()).toContain(
      "Vollständiges Kapitel lesen: 08 – Ernte, Trocknung & Curing",
    );

    for (const width of ["412px", "360px"]) {
      wrapper.style.width = width;
      await nextFrame(card);
      expect(getComputedStyle(summary).flexWrap).toBe("wrap");
      const devRow = requireShadow<HTMLElement>(card, ".pt-dev-row");
      expect(getComputedStyle(devRow).flexDirection).toBe("column");
      assertZeroOverflow(haCard);
      expect(phaseBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      expect(chapterLink.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      const chapterTail = requireShadow<HTMLElement>(card, ".pt-chapter-tail");
      expect(getComputedStyle(chapterTail).whiteSpace).toBe("nowrap");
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
    const initialHass = createMockHass({
      language: "de",
      payload: {},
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
    }).hass;
    card.hass = initialHass;

    const haCard = await waitForShadow<HTMLElement>(card, "ha-card.tone-red");
    const root = requireShadowRoot(card);
    expect(haCard.classList.contains("state-tone-amber")).toBe(true);
    expect(root.querySelectorAll(".st-alert-item").length).toBe(2);
    assertZeroOverflow(haCard);

    const titleEl = requireShadow<HTMLElement>(card, ".st-state-title");
    const textOffsetFromCardInnerLeft =
      titleEl.getBoundingClientRect().left -
      (haCard.getBoundingClientRect().left + haCard.clientLeft);
    expect(Math.abs(textOffsetFromCardInnerLeft - 56)).toBeLessThanOrEqual(1.5);

    let moreInfoId = "";
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoId = readMoreInfoEntityId(ev);
    });
    requireShadow<HTMLButtonElement>(card, ".st-primary-btn").click();
    expect(moreInfoId).toBe("sensor.browser_tent_status");

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard);

    card.hass = {
      ...initialHass,
      states: {
        ...initialHass.states,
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

    const hintChip = requireShadow<HTMLElement>(card, "[data-action-hint]");
    const tipHost = requireQuery<HTMLElement>(hintChip, "kc-tooltip");
    const tipBtn = requireShadow<HTMLButtonElement>(tipHost, ".kc-tip-btn");
    const snoozeBtn = requireQuery<HTMLButtonElement>(hintChip, '[data-action="snooze-hint"]');
    const dismissBtn = requireQuery<HTMLButtonElement>(hintChip, '[data-action="dismiss-hint"]');

    const tipRect = tipBtn.getBoundingClientRect();
    const snoozeRect = snoozeBtn.getBoundingClientRect();
    const dismissRect = dismissBtn.getBoundingClientRect();
    expect(snoozeRect.width).toBeGreaterThanOrEqual(23.5);
    expect(snoozeRect.height).toBeGreaterThanOrEqual(23.5);
    expect(dismissRect.width).toBeGreaterThanOrEqual(23.5);
    expect(dismissRect.height).toBeGreaterThanOrEqual(23.5);
    expect(tipRect.right + 7).toBeLessThanOrEqual(snoozeRect.left - 2 + 0.5);
    expect(snoozeRect.right + 2).toBeLessThanOrEqual(dismissRect.left - 2 + 0.5);

    const tailEl = requireShadow<HTMLElement>(card, ".st-title-tail");
    const drillEl = requireShadow<HTMLElement>(card, ".st-drill-icon");
    expect(getComputedStyle(tailEl).whiteSpace).toBe("nowrap");
    const tailRect = tailEl.getBoundingClientRect();
    const drillRect = drillEl.getBoundingClientRect();
    expect(Math.abs(drillRect.top - tailRect.top)).toBeLessThan(12);
    expect(drillRect.left).toBeGreaterThan(tailRect.left);
  } finally {
    cleanup();
  }
});

test("kraut-control-climate-chart-card renders Bullet-Gauge, segmented ranges, tooltips, and zero overflow at 412px and 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const targetsPayload = makeClimateTargetsPayload({
    language: "de",
    entry_id: "cc-b1",
    growbox: "Blütezelt",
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
  });

  const card = new KrautControlClimateChartCard();
  card.setConfig({
    growbox: "Blütezelt",
    language: "de",
    show_header: true,
    default_metric: "rh",
  });
  const { wrapper, cleanup } = mountInWrapper(560, card);
  try {
    card.hass = createMockHass({
      language: "de",
      states: {
        "sensor.browser_vpd": { state: "1.28" },
        "sensor.browser_temp": { state: "25.4" },
        "sensor.browser_rh": { state: "58.0" },
        "sensor.browser_status": { state: "optimal", attributes: { is_lights_on: true } },
        "select.browser_phase": { state: "early_flower" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload;
        }
        const eid = readStringArrayProp(msg, "entity_ids")[0] ?? "sensor.browser_rh";
        return {
          [eid]: [
            { s: "49.0", lu: (nowMs - 16 * h) / 1000 },
            { s: "61.5", lu: (nowMs - 9 * h) / 1000 },
            { s: "58.0", lu: (nowMs - 30_000) / 1000 },
          ],
        };
      },
    }).hass;

    const plotSvg = await waitForShadow<SVGSVGElement>(card, "svg.cc-plot-svg");
    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    expect(getComputedStyle(haCard).display).toBe("block");
    expect(getComputedStyle(haCard).overflow).toBe("visible");
    expect(plotSvg.getBoundingClientRect().height).toBeGreaterThanOrEqual(160);
    assertZeroOverflow(haCard);

    const bullet = requireShadow<HTMLElement>(card, ".cc-bullet");
    const needle = requireShadow<HTMLElement>(card, ".cc-bullet-needle");
    expect(bullet.getBoundingClientRect().width).toBeGreaterThan(200);
    expect(needle.getBoundingClientRect().height).toBeGreaterThan(0);
    expect(root.querySelector(".cc-bullet-ceil-tick")).not.toBeNull();

    const rangesEl = requireShadow<HTMLElement>(card, ".cc-ranges");
    const moreInfoBtn = requireShadow<HTMLButtonElement>(card, ".cc-more-info-btn");
    expect(
      Math.abs(
        rangesEl.getBoundingClientRect().height - moreInfoBtn.getBoundingClientRect().height,
      ),
    ).toBeLessThanOrEqual(1);

    let moreInfoId = "";
    card.addEventListener("hass-more-info", (ev) => {
      moreInfoId = readMoreInfoEntityId(ev);
    });
    moreInfoBtn.click();
    expect(moreInfoId).toBe("sensor.browser_rh");

    const targetSummary = requireShadow<HTMLElement>(card, ".cc-target-summary");
    expect(getComputedStyle(targetSummary).overflow).toBe("visible");
    const targetTip = requireQuery<HTMLElement>(targetSummary, "kc-tooltip");
    const targetTipBtn = requireShadow<HTMLButtonElement>(targetTip, "button.kc-tip-btn");
    const targetTipBubble = requireShadow<HTMLElement>(targetTip, "[role='tooltip']");
    targetTipBtn.click();
    await nextFrame(card);
    expect(targetTipBubble.classList.contains("is-open")).toBe(true);
    const bubbleRect = targetTipBubble.getBoundingClientRect();
    expect(bubbleRect.width).toBeGreaterThan(80);
    expect(bubbleRect.height).toBeGreaterThan(20);
    expect(bubbleRect.left).toBeGreaterThanOrEqual(0);
    expect(bubbleRect.right).toBeLessThanOrEqual(window.innerWidth);
    targetTipBtn.click();
    await nextFrame(card);

    expect(
      requireShadow<HTMLButtonElement>(card, "button.cc-phase-btn").getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(24);

    const yTicks = Array.from(root.querySelectorAll<HTMLElement>(".cc-y-tick"));
    expect(yTicks.length).toBeGreaterThanOrEqual(2);
    expect(yTicks[0].classList.contains("is-bottom")).toBe(true);
    expect(yTicks[yTicks.length - 1].classList.contains("is-top")).toBe(true);
    const plotRect = plotSvg.getBoundingClientRect();
    const dotRect = requireShadow<HTMLElement>(card, ".cc-dot-marker").getBoundingClientRect();
    const dotCenterX = dotRect.left + dotRect.width / 2;
    // Live dot center sits directly on the SVG trace's actual right endpoint without inward offset.
    expect(Math.abs(dotCenterX - plotRect.right)).toBeLessThanOrEqual(1.5);
    expect(dotCenterX).toBeGreaterThanOrEqual(plotRect.left - 1);

    for (const width of ["412px", "360px", "320px"]) {
      wrapper.style.width = width;
      await nextFrame(card);
      assertZeroOverflow(haCard);
    }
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
    let resolvePayload: ((v: NavSummaryPayload) => void) | null = null;
    card.hass = createMockHass({
      language: "de",
      callWS: () =>
        new Promise<NavSummaryPayload>((resolve) => {
          resolvePayload = resolve;
        }),
    }).hass;
    await waitForShadow(card, ".nav-sub-skel");

    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    const firstRow = requireShadow<HTMLButtonElement>(card, 'button[data-nav="journal"]');
    const loadingRowHeight = firstRow.getBoundingClientRect().height;
    expect(loadingRowHeight).toBeGreaterThanOrEqual(55);
    expect(loadingRowHeight).toBeLessThanOrEqual(57.5);

    if (!resolvePayload) {
      throw new Error("Expected callWS promise resolver to be captured");
    }
    const resolveNavPayload: (v: NavSummaryPayload) => void = resolvePayload;
    resolveNavPayload(
      makeNavSummaryPayload({
        language: "de",
        run_day: 104,
        snapshot_count: 128,
        journal_count: 14,
        devices_total: 6,
        devices_paused: 2,
        devices_fault: 2,
      }),
    );
    await waitForShadow(card, ".nav-badge.is-danger");

    const hydratedRowHeight = firstRow.getBoundingClientRect().height;
    expect(Math.abs(hydratedRowHeight - loadingRowHeight)).toBeLessThanOrEqual(1);

    const cardRect = haCard.getBoundingClientRect();
    const iconRect = requireQuery<HTMLElement>(firstRow, ".nav-icon-wrap").getBoundingClientRect();
    const titleRect = requireQuery<HTMLElement>(firstRow, ".nav-title").getBoundingClientRect();
    expect(Math.abs(iconRect.left + iconRect.width / 2 - cardRect.left - 28)).toBeLessThanOrEqual(
      1,
    );
    expect(Math.abs(titleRect.left - cardRect.left - 56)).toBeLessThanOrEqual(1);
    assertZeroOverflow(haCard);

    const badge = requireShadow<HTMLElement>(card, ".nav-badge.is-danger");
    expect(badge.textContent).toContain("2 Störungen");
    expect(requireQuery(badge, "ha-icon").getAttribute("icon")).toBe("mdi:alert-circle-outline");

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard);

    const focusRuleBoxShadow = Array.from(root.adoptedStyleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules))
      .find(
        (rule): rule is CSSStyleRule =>
          rule instanceof CSSStyleRule && rule.selectorText === ".nav-row:focus-visible",
      )?.style.boxShadow;
    expect(focusRuleBoxShadow).toBeTruthy();
    expect(focusRuleBoxShadow).toContain("inset");

    const navMock = createMockHass<NavSummaryPayload>({
      language: "de",
      states: { "sensor.akf_wear": { state: "7700" } },
      payload: makeNavSummaryPayload({ language: "de" }),
      subscribe: "manual",
    });
    card.hass = navMock.hass;
    await nextFrame(card);
    navMock.pushEvent(
      makeNavSummaryPayload({
        language: "de",
        run_day: 104,
        snapshot_count: 128,
        journal_count: 14,
        carbon_filter_status: "replace",
        carbon_filter_wear_pct: 96.3,
        carbon_filter_entity_id: "sensor.akf_wear",
        devices_total: 6,
        devices_paused: 2,
        devices_fault: 2,
      }),
    );
    await waitForShadow(card, '[data-nav-akf="replace"]');
    assertZeroOverflow(haCard);

    wrapper.style.width = "340px";
    await nextFrame(card);
    assertZeroOverflow(haCard);

    const errCard = new KrautControlNavCard();
    errCard.setConfig({
      growbox: "Growbox Andi",
      language: "de",
      journal_path: "growbox-andi-journal",
      devices_path: "growbox-andi-devices",
    });
    const { cleanup: cleanupErr } = mountInWrapper(360, errCard);
    try {
      errCard.hass = createMockHass({
        language: "de",
        callWS: async () => {
          throw new Error("Offline");
        },
      }).hass;
      await waitForShadow(errCard, ".nav-counter-fallback");
      const errHaCard = requireShadow<HTMLElement>(errCard, "ha-card");
      const retryBtn = requireShadow<HTMLButtonElement>(errCard, ".kc-retry-btn");
      expect(retryBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      assertZeroOverflow(errHaCard);
    } finally {
      cleanupErr();
    }
  } finally {
    cleanup();
  }
});

test("kraut-control-overview-card renders alerts, 3-up KPIs, meta footer, and camera with zero overflow at 360px", async () => {
  const payload = makeOverviewPayload({
    language: "de",
    entry_id: "e_ov",
    growbox: "Blütezelt 1",
    navigation_path: "bluetezelt_1",
    phase_label: "Späte Blüte / Reifung",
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
    stability_current_pct: 89.0,
    camera_entity_id: "camera.t1_cam",
  });

  const card = new KrautControlOverviewCard();
  card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de" });
  const { wrapper, cleanup } = mountInWrapper(372, card);

  try {
    card.hass = createMockHass({
      language: "de",
      payload,
      states: {
        "camera.t1_cam": {
          state: "idle",
          attributes: { entity_picture: "/docs/images/brand/logo-icon.svg" },
        },
      },
    }).hass;
    await waitForShadow(card, ".ov-kpi-grid");

    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    expect(getComputedStyle(haCard).overflow).toBe("visible");
    assertZeroOverflow(haCard);

    const kpiGrid = requireShadow<HTMLElement>(card, ".ov-kpi-grid");
    expect(getComputedStyle(kpiGrid).gridTemplateColumns.split(" ").length).toBe(3);

    const headBtn = requireShadow<HTMLButtonElement>(card, ".ov-head-btn");
    const moreBtn = requireShadow<HTMLButtonElement>(card, '[data-alerts-more="1"]');
    const metaBtn = requireShadow<HTMLButtonElement>(card, '[data-meta="light"]');
    expect(headBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(moreBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    expect(metaBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);

    moreBtn.click();
    await nextFrame(card);
    expect(root.querySelector("#ov-alert-overflow")).not.toBeNull();
    assertZeroOverflow(haCard);

    wrapper.style.width = "500px";
    await nextFrame(card);
    const camHeightDesktop = requireShadow<HTMLElement>(
      card,
      ".ov-camera-btn",
    ).getBoundingClientRect().height;
    expect(camHeightDesktop).toBeGreaterThanOrEqual(220);
    expect(camHeightDesktop).toBeLessThanOrEqual(262);

    wrapper.style.width = "390px";
    await nextFrame(card);
    assertZeroOverflow(haCard);
    expect(getComputedStyle(requireShadow<HTMLElement>(card, ".ov-kpi-ceil-band")).display).toBe(
      "none",
    );
    expect(getComputedStyle(requireShadow<HTMLElement>(card, ".ov-kpi-ceil-max")).display).not.toBe(
      "none",
    );

    wrapper.style.width = "360px";
    await nextFrame(card);
    assertZeroOverflow(haCard);
    expect(getComputedStyle(haCard).paddingLeft).toBe("11px");
    expect(getComputedStyle(requireShadow<HTMLElement>(card, ".ov-kpi-target-unit")).display).toBe(
      "none",
    );

    const headHeading = requireShadow<HTMLElement>(card, "h2.ov-head-heading");
    expect(headHeading.querySelector(".ov-head-btn")).not.toBeNull();
    expect(requireShadow(card, ".ov-title").getAttribute("role")).toBeNull();

    const futureIso = new Date(Date.now() + 14 * 60_000).toISOString();
    card.hass = createMockHass({
      language: "de",
      payload: {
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
      },
    }).hass;
    card.setConfig({ growbox: "Blütezelt 1", navigation_path: "bluetezelt_1", language: "de-DE" });
    await waitForShadow(card, '[data-alert-primary="sensor_degraded"]');
    await nextFrame(card);
    assertZeroOverflow(haCard);

    expect(
      requireShadow<HTMLButtonElement>(card, ".ov-alert-main").getBoundingClientRect().height,
    ).toBeGreaterThanOrEqual(28);

    const statusTail = requireShadow<HTMLElement>(card, ".ov-title-tail");
    const statusDrill = requireShadow<HTMLElement>(card, ".ov-status-btn .ov-drill-icon");
    expect(getComputedStyle(statusTail).whiteSpace).toBe("nowrap");
    expect(
      Math.abs(statusDrill.getBoundingClientRect().top - statusTail.getBoundingClientRect().top),
    ).toBeLessThan(12);

    const flRect = requireShadow<HTMLButtonElement>(
      card,
      '[data-meta="light"]',
    ).getBoundingClientRect();
    const frRect = requireShadow<HTMLButtonElement>(
      card,
      '[data-meta="stability"]',
    ).getBoundingClientRect();
    if (Math.abs(flRect.top - frRect.top) < 10) {
      expect(frRect.left).toBeGreaterThanOrEqual(flRect.right + 4);
    } else {
      expect(rectsOverlap(flRect, frRect)).toBe(false);
    }

    const ctxTips = Array.from(root.querySelectorAll<HTMLElement>(".kc-ctx-chips kc-tooltip")).map(
      (el) => tipHitbox(el),
    );
    const timerBtnRect = requireShadow<HTMLButtonElement>(
      card,
      '[data-timer-kind="maintenance_pause"]',
    ).getBoundingClientRect();
    expect(ctxTips.length).toBeGreaterThanOrEqual(2);
    for (const tipRect of ctxTips) {
      expect(rectsOverlap(tipRect, timerBtnRect)).toBe(false);
    }
  } finally {
    cleanup();
  }
});

test("climate-chart-card keeps identical ha-card height across 3 metrics x 3 ranges at 360px in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const targetsPayload = makeClimateTargetsPayload({
    language: "de",
    entry_id: "u1",
    growbox: "Blütezelt",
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
  });

  const card = new KrautControlClimateChartCard();
  card.setConfig({ growbox: "Blütezelt", language: "de", show_header: true });
  const { cleanup } = mountInWrapper(360, card);

  try {
    card.hass = createMockHass({
      language: "de",
      states: {
        "sensor.u1_vpd": { state: "1.18" },
        "sensor.u1_temp": { state: "24.8" },
        "sensor.u1_rh": { state: "52.0" },
        "sensor.u1_status": { state: "optimal", attributes: { is_lights_on: true } },
        "select.u1_phase": { state: "early_flower" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload;
        }
        if (msg.type === "recorder/statistics_during_period") {
          const sid = readStringArrayProp(msg, "statistic_ids")[0] ?? "sensor.u1_vpd";
          const base = sid.includes("vpd") ? 1.15 : sid.includes("temp") ? 24.5 : 52.0;
          return {
            [sid]: [
              { start: nowMs - 48 * h, mean: base, min: base - 0.5, max: base + 0.5 },
              { start: nowMs - 24 * h, mean: base + 0.1, min: base - 0.3, max: base + 0.4 },
              { start: nowMs - 2 * h, mean: base, min: base - 0.2, max: base + 0.2 },
            ],
          };
        }
        const eid = readStringArrayProp(msg, "entity_ids")[0] ?? "sensor.u1_vpd";
        const base = eid.includes("vpd") ? 1.15 : eid.includes("temp") ? 24.5 : 52.0;
        return {
          [eid]: [
            { s: String(base - 0.1), lu: (nowMs - 3 * h) / 1000 },
            { s: String(base + 0.1), lu: (nowMs - 1 * h) / 1000 },
            { s: String(base), lu: (nowMs - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

    await waitForShadow<SVGSVGElement>(card, "svg.cc-plot-svg");
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    expect(getComputedStyle(haCard).overflowAnchor).toBe("none");

    const heights: number[] = [];
    const plotLefts: number[] = [];
    for (const metric of ["vpd", "temp", "rh"] as const) {
      const metricBtn = requireShadow<HTMLButtonElement>(card, `button[data-metric="${metric}"]`);
      metricBtn.click();
      await waitForCondition(
        card,
        () =>
          metricBtn.getAttribute("aria-selected") === "true" &&
          requireShadowRoot(card).querySelector(".cc-chart-stage")?.getAttribute("aria-busy") ===
            "false",
        `metric ${metric} settled`,
      );
      for (const range of ["6h", "24h", "7d"] as const) {
        const rangeBtn = requireShadow<HTMLButtonElement>(card, `button[data-range="${range}"]`);
        rangeBtn.click();
        await waitForCondition(
          card,
          () =>
            rangeBtn.getAttribute("aria-pressed") === "true" &&
            requireShadowRoot(card).querySelector(".cc-chart-stage")?.getAttribute("aria-busy") ===
              "false",
          `metric ${metric} range ${range} settled`,
        );
        heights.push(Math.round(haCard.getBoundingClientRect().height));
        const plotEl = requireShadow<HTMLElement>(card, ".cc-plot-wrap");
        plotLefts.push(Math.round(plotEl.getBoundingClientRect().left));
        assertZeroOverflow(haCard);
      }
    }
    expect(heights.length).toBe(9);
    expect(plotLefts.length).toBe(9);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
    expect(Math.max(...plotLefts) - Math.min(...plotLefts)).toBeLessThanOrEqual(1);
  } finally {
    cleanup();
  }
});

test("light-cycle-card snaps now cursor to device pixels with symmetric 4px halo at 360px", async () => {
  const payload = makeLightCyclePayload({
    entry_id: "e2",
    growbox: "Mobile Tent",
    lights_off_time: "18:00",
    hours_on: 12,
    hours_off: 12,
    dark_period_light_leak_guard: true,
    server_local_minutes: 623,
  });

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Mobile Tent", show_header: true });
  const { cleanup } = mountInWrapper(360, card);

  try {
    card.hass = createMockHass({ payload }).hass;
    const cursor = await waitForShadow<HTMLElement>(card, ".lc-now-cursor");
    await waitForCondition(
      card,
      () => cursor.style.left.endsWith("px"),
      "now cursor pixel snapping via ResizeObserver",
    );

    const leftVal = Number.parseFloat(cursor.style.left);
    const dpr = window.devicePixelRatio || 1;
    expect(Math.abs(Math.round(leftVal * dpr) - leftVal * dpr)).toBeLessThan(1e-4);

    const style = getComputedStyle(cursor);
    expect(Number.parseFloat(style.width)).toBe(4);
    expect(style.boxShadow).toBe("none");
  } finally {
    cleanup();
  }
});

test("kraut-control-climate-chart-card & actuators-card multi-probe overlays have zero 360px overflow and stable card height", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsPayload = makeClimateTargetsPayload({
    growbox: "Strat Tent",
    entities: { vpd: "sensor.st_vpd", temp: "sensor.st_temp", rh: "sensor.st_rh" },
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
  });

  const chart = new KrautControlClimateChartCard();
  chart.setConfig({ growbox: "Strat Tent", default_metric: "vpd", default_range: "24h" });
  const { wrapper, cleanup } = mountInWrapper(360, chart);

  try {
    chart.hass = createMockHass({
      states: {
        "sensor.st_vpd": { state: "1.15" },
        "sensor.st_temp": { state: "24.5" },
        "sensor.st_rh": { state: "54.0" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload;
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
        };
      },
    }).hass;
    await waitForShadow<SVGSVGElement>(chart, "svg.cc-plot-svg");
    await waitForCondition(
      chart,
      () =>
        requireShadowRoot(chart).querySelector(".cc-chart-stage")?.getAttribute("aria-busy") ===
        "false",
      "initial VPD chart settled",
    );
    const haCard = requireShadow<HTMLElement>(chart, "ha-card");
    const vpdHeight = haCard.getBoundingClientRect().height;
    assertZeroOverflow(haCard);

    requireShadow<HTMLButtonElement>(chart, 'button[data-metric="temp"]').click();
    await waitForShadow<SVGPathElement>(chart, "path.cc-spread-band");
    await waitForCondition(
      chart,
      () =>
        requireShadowRoot(chart).querySelector(".cc-chart-stage")?.getAttribute("aria-busy") ===
        "false",
      "temp multi-probe series settled",
    );
    const sensorsBtn = requireShadow<HTMLButtonElement>(chart, '[data-action="toggle-sensors"]');
    expect(sensorsBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
    expect(Math.abs(haCard.getBoundingClientRect().height - vpdHeight)).toBeLessThanOrEqual(2);
    assertZeroOverflow(haCard);

    sensorsBtn.click();
    await nextFrame(chart);
    expect(requireShadowRoot(chart).querySelectorAll("path.cc-probe-line").length).toBe(2);
    assertZeroOverflow(haCard);

    const act = new KrautControlActuatorsCard();
    act.setConfig({ growbox: "Strat Tent", show_header: false });
    wrapper.appendChild(act);
    act.hass = createMockHass({
      payload: makeActuatorsPayload({
        status_entity_id: "sensor.st",
        devices: [],
        sensors: [
          makeActuatorSensor({
            entity_id: "sensor.st_canopy_t",
            name: "Canopy Probe (Top Bud Level)",
            value_label: "26.5 °C",
          }),
          makeActuatorSensor({
            entity_id: "sensor.st_lower_t",
            name: "Lower Probe (Substrate)",
            placement: "lower",
            placement_label: "Lower",
            value_label: "22.8 °C",
          }),
        ],
      }),
    }).hass;
    await waitForShadow<HTMLElement>(act, ".ac-sensors-section");
    await nextFrame(act);
    assertZeroOverflow(requireShadow<HTMLElement>(act, "ha-card"));
  } finally {
    cleanup();
  }
});

test("kraut-control-light-cycle-card renders active lights-on shift banner, cancels cleanly, and keeps zero overflow at 360px", async () => {
  const payload = makeLightCyclePayload({
    entry_id: "e_shift",
    growbox: "Shift Tent",
    status_entity_id: "sensor.shift_tent_status",
    lights_on_time: "07:00",
    lights_off_time: "19:00",
    lights_on_minutes: 420,
    hours_on: 12,
    hours_off: 12,
    sunrise_ramp_minutes: 15,
    sunset_ramp_minutes: 15,
    pre_dark_purge_minutes: 15,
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
  });

  const { hass, serviceCalls } = createMockHass({ payload });
  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Shift Tent", show_header: true, language: "en" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = hass;
    const banner = await waitForShadow<HTMLElement>(card, '[data-lights-on-shift="true"]');
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    expect(banner.textContent).toContain("07:00");
    expect(banner.textContent).toContain("10:00");
    expect(banner.textContent).toContain("2/8");
    assertZeroOverflow(haCard);

    const cancelBtn = requireShadow<HTMLButtonElement>(card, '[data-cancel-shift="true"]');
    expect(cancelBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(28);
    cancelBtn.click();
    await nextFrame(card);

    expect(serviceCalls).toEqual([
      {
        domain: "kraut_control",
        service: "shift_lights_on_time",
        serviceData: { cancel: true },
        target: { entity_id: "sensor.shift_tent_status" },
      },
    ]);
    assertZeroOverflow(haCard);
  } finally {
    cleanup();
  }
});

test("kraut-control-light-cycle-card enforces >= 24px legend hitboxes without tooltip overlap and clamps wide 360px scrub tips", async () => {
  const payload = makeLightCyclePayload({
    language: "de",
    entry_id: "e_a11y",
    growbox: "Blütezelt 1",
    genetics_type: "autoflower",
    grow_light_entity_id: "light.blute_led",
    quiet_hours_entity_id: "switch.blute_quiet",
    current_light_pct: 80,
    current_light_power_w: 240,
    lights_off_time: "18:00",
    hours_on: 12,
    hours_off: 12,
    quiet_hours_enabled: true,
    quiet_hours_start: "17:30",
    quiet_hours_end: "06:30",
    quiet_hours_start_minutes: 1050,
    quiet_hours_end_minutes: 390,
    dark_period_light_leak_guard: true,
    server_local_minutes: 600,
  });

  const card = new KrautControlLightCycleCard();
  card.setConfig({ growbox: "Blütezelt 1", show_header: false, language: "de" });
  const { cleanup } = mountInWrapper(360, card);
  try {
    card.hass = createMockHass({ language: "de", payload }).hass;
    const legendBtn = await waitForShadow<HTMLButtonElement>(card, "button.lc-legend-btn");
    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    await nextFrame(card);
    assertZeroOverflow(haCard);

    const legendBtnRect = legendBtn.getBoundingClientRect();
    expect(legendBtnRect.height).toBeGreaterThanOrEqual(24);
    const adjTip = requireInstance(
      legendBtn.nextElementSibling,
      KrautControlTooltip,
      "adjacent kc-tooltip",
    );
    expect(tipHitbox(adjTip).left).toBeGreaterThanOrEqual(legendBtnRect.right);

    const legendTipRects = Array.from(
      root.querySelectorAll<HTMLElement>(".lc-legend kc-tooltip"),
    ).map((el) => tipHitbox(el));
    expect(legendTipRects.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < legendTipRects.length; i++) {
      for (let j = i + 1; j < legendTipRects.length; j++) {
        expect(rectsOverlap(legendTipRects[i], legendTipRects[j])).toBe(false);
      }
    }

    const barStage = requireShadow<HTMLElement>(card, ".lc-bar-stage");
    const track = requireShadow<HTMLElement>(card, ".lc-now-track");
    const stageRect = barStage.getBoundingClientRect();
    for (const frac of [0.31, 0.69, 0.74]) {
      barStage.dispatchEvent(
        new PointerEvent("pointerdown", {
          clientX: stageRect.left + stageRect.width * frac,
          pointerType: "touch",
          bubbles: true,
        }),
      );
      const tip = await waitForShadow<HTMLElement>(card, ".lc-scrub-tip");
      // One paint frame after updated() ensures _syncScrubTipPosition's --lc-scrub-shift is applied.
      await nextFrame(card);
      const tags = requireShadow<HTMLElement>(card, ".lc-scrub-tip-tags");
      const trackRect = track.getBoundingClientRect();
      const tipRect = tip.getBoundingClientRect();
      expect(tipRect.left).toBeGreaterThanOrEqual(trackRect.left - 1);
      expect(tipRect.right).toBeLessThanOrEqual(trackRect.right + 1);
      expect(getComputedStyle(tags).textOverflow).toBe("ellipsis");
      assertZeroOverflow(haCard);
    }

    const srLive = requireShadow<HTMLElement>(card, '[data-sr-live="true"]');
    expect(srLive.textContent?.trim().length).toBeGreaterThan(0);
    haCard.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true }));
    await nextFrame(card);
    expect(root.querySelector(".lc-scrub-tip")).toBeNull();
    expect(srLive.textContent?.trim()).toBe("");
  } finally {
    cleanup();
  }
});

test("status, overview, and actuators cards render action hints with snooze and capacity saturation pills with zero 360px overflow", async () => {
  const statusCard = new KrautControlStatusCard();
  statusCard.setConfig({ entity: "sensor.hint_tent_status", growbox: "Hint Tent", language: "en" });
  const mountedStatus = mountInWrapper(360, statusCard);

  const overviewCard = new KrautControlOverviewCard();
  overviewCard.setConfig({ growbox: "Hint Tent", navigation_path: "hint_tent", language: "en" });
  const mountedOverview = mountInWrapper(360, overviewCard);

  const actuatorsCard = new KrautControlActuatorsCard();
  actuatorsCard.setConfig({ growbox: "Hint Tent", show_header: true, language: "en" });
  const mountedActuators = mountInWrapper(360, actuatorsCard);

  try {
    const statusMock = createMockHass({
      payload: {},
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
    });
    statusCard.hass = statusMock.hass;

    const hintChip = await waitForShadow<HTMLElement>(
      statusCard,
      '[data-action-hint="open_window_dry"]',
    );
    const statusHaCard = requireShadow<HTMLElement>(statusCard, "ha-card");
    expect(hintChip.classList.contains("is-warning")).toBe(true);
    expect(hintChip.textContent).toContain("Ventilate room to lower RH");
    assertZeroOverflow(statusHaCard);

    requireQuery<HTMLButtonElement>(hintChip, '[data-action="snooze-hint"]').click();
    await nextFrame(statusCard);
    expect(statusMock.wsCalls).toContainEqual(
      expect.objectContaining({
        type: "kraut_control/snooze_action_hint",
        code: "open_window_dry",
        dismiss: false,
      }),
    );
    assertZeroOverflow(statusHaCard);

    overviewCard.hass = createMockHass({
      payload: makeOverviewPayload({
        entry_id: "e_hint",
        growbox: "Hint Tent",
        navigation_path: "hint_tent",
        phase_label: "Late Flower",
        phase_day: 12,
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
        light: null,
        stability_current_pct: 82.0,
        stability_level: "warn",
        camera_entity_id: null,
        entities: { status: "sensor.hint_tent_status" },
      }),
    }).hass;
    const ovHint = await waitForShadow<HTMLElement>(
      overviewCard,
      '[data-action-hint="open_window_dry"]',
    );
    expect(ovHint.textContent).toContain("Ventilate room to lower RH");
    assertZeroOverflow(requireShadow<HTMLElement>(overviewCard, "ha-card"));

    actuatorsCard.hass = createMockHass({
      payload: makeActuatorsPayload({
        entry_id: "e_hint",
        growbox: "Hint Tent",
        status_entity_id: "sensor.hint_tent_status",
        devices: [
          makeActuatorDevice({
            actuator_id: "humidifier.dehum",
            name: "Tent Dehumidifier",
            role: "dehumidifier",
            role_label: "Dehumidifier",
            icon: "mdi:air-humidifier-off",
            actual_label: "100%",
            target_label: "45 % RH",
            priority: "P1",
            reason_key: "mold_guard",
            reason_label: "Mold ceiling protection",
            control_state_label: "Active",
            power_w: 195,
            capacity_state: "at_capacity",
          }),
          makeActuatorDevice({
            actuator_id: "switch.heater",
            name: "Tube Heater",
            role: "heater",
            role_label: "Heater",
            icon: "mdi:radiator",
            actual_is_on: false,
            actual_label: "Off",
            target_turn_on: false,
            target_label: "Off",
            priority: "P3",
            reason_key: "temp_high",
            reason_label: "Above target temperature",
            control_state_label: "Active",
            power_w: 0,
            capacity_state: "idle_overshoot",
          }),
        ],
        sensors: undefined,
      }),
    }).hass;
    const atCap = await waitForShadow<HTMLElement>(
      actuatorsCard,
      '.ac-capacity-wrap[data-capacity-state="at_capacity"]',
    );
    expect(atCap.classList.contains("is-warning")).toBe(true);
    expect(
      requireShadowRoot(actuatorsCard).querySelector(
        '.ac-capacity-wrap[data-capacity-state="idle_overshoot"]',
      ),
    ).not.toBeNull();
    assertZeroOverflow(requireShadow<HTMLElement>(actuatorsCard, "ha-card"));
  } finally {
    mountedStatus.cleanup();
    mountedOverview.cleanup();
    mountedActuators.cleanup();
  }
});

test("shared pills, polymorphic KPI tiles, RTL logical styles, and prefers-reduced-motion behave accurately in real Chromium", async () => {
  const overviewCard = new KrautControlOverviewCard();
  overviewCard.setConfig({ growbox: "Optical Tent", navigation_path: "optical", language: "en" });
  const mountedOverview = mountInWrapper(412, overviewCard);

  const navCard = new KrautControlNavCard();
  navCard.setConfig({
    growbox: "Optical Tent",
    journal_path: "journal",
    devices_path: "devices",
    language: "en",
  });
  const mountedNav = mountInWrapper(360, navCard);
  mountedNav.wrapper.dir = "rtl";

  const loadingStatus = new KrautControlStatusCard();
  loadingStatus.setConfig({ growbox: "Loading Tent", language: "en" });
  const mountedLoading = mountInWrapper(360, loadingStatus);

  try {
    overviewCard.hass = createMockHass({
      payload: makeOverviewPayload({
        entry_id: "e_opt",
        growbox: "Optical Tent",
        phase: "flowering",
        phase_label: "Flowering",
        phase_day: 21,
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
        stability_current_pct: 91.0,
        camera_entity_id: null,
        entities: { status: "sensor.optical_status" },
      }),
    }).hass;
    const phasePill = await waitForShadow<HTMLElement>(overviewCard, ".ov-phase-pill");
    const modePill = requireShadow<HTMLElement>(overviewCard, ".ov-mode-pill");
    const prioHost = requireShadow<HTMLElement>(overviewCard, "kc-priority-badge");
    const prioPill = requireShadow<HTMLElement>(prioHost, ".kc-prio");
    for (const pill of [phasePill, modePill, prioPill]) {
      expect(pill.getBoundingClientRect().height).toBeGreaterThan(0);
    }

    const kpiTiles = Array.from(
      requireShadowRoot(overviewCard).querySelectorAll<HTMLButtonElement>(".kc-kpi-tile"),
    );
    expect(kpiTiles.length).toBe(3);
    const enabledTile = kpiTiles.find((el) => el.tagName === "BUTTON" && !el.disabled);
    const disabledTile = kpiTiles.find((el) => el.tagName === "BUTTON" && el.disabled);
    expect(enabledTile).toBeDefined();
    expect(disabledTile).toBeDefined();
    if (enabledTile && disabledTile) {
      const btnCs = getComputedStyle(enabledTile);
      expect(btnCs.marginTop).toBe("0px");
      expect(btnCs.justifyContent).not.toBe("center");
      expect(btnCs.alignItems).toBe("stretch");
      expect(
        Math.abs(
          enabledTile.getBoundingClientRect().height - disabledTile.getBoundingClientRect().height,
        ),
      ).toBeLessThanOrEqual(1);
    }

    navCard.hass = createMockHass({
      payload: makeNavSummaryPayload({
        run_day: 21,
        snapshot_count: 5,
      }),
    }).hass;
    const navBadge = await waitForShadow<HTMLElement>(navCard, ".nav-badge");
    expect(navBadge.getBoundingClientRect().height).toBeGreaterThan(0);
    const navChevron = requireShadow<HTMLElement>(navCard, ".nav-chevron");
    expect(getComputedStyle(navChevron).transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    assertZeroOverflow(requireShadow<HTMLElement>(navCard, "ha-card"));

    await commands.setReducedMotion("reduce");
    try {
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      loadingStatus.hass = createMockHass({ callWS: () => new Promise(() => {}) }).hass;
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

test("enriched status-card telemetry and compact run-card render with zero overflow at 360px and 412px in real Chromium", async () => {
  for (const width of [360, 412] as const) {
    const statusCard = new KrautControlStatusCard();
    statusCard.setConfig({
      entity: "sensor.browser_tent_status",
      growbox: "Flower Tent 1",
      show_telemetry: true,
      lung_room_path: "/kraut-control/lung-rooms",
      language: "de",
    });
    const mountedStatus = mountInWrapper(width, statusCard);

    const runCard = new KrautControlRunCard();
    runCard.setConfig({
      growbox: "Flower Tent 1",
      show_header: false,
      compact: true,
      navigation_path: "/kraut-control/flower_tent_1-journal",
      language: "de",
    });
    const mountedRun = mountInWrapper(width, runCard);

    try {
      statusCard.hass = createMockHass({
        language: "de",
        states: {
          "sensor.browser_tent_status": {
            state: "optimal",
            attributes: {
              status_reason: "VPD & Klima im Zielband",
              active_priority: "P3_AGRONOMIC_TARGET",
            },
          },
          "sensor.browser_tent_leaf_vpd": { state: "1.14" },
          "sensor.browser_tent_canopy_temperature": { state: "24.8" },
          "sensor.browser_tent_canopy_humidity": { state: "54.2" },
        },
        payload: makeStatusTelemetryPayload({
          language: "de",
          quiet_hours_active: true,
          door_open: true,
          devices_path: "/kraut-control/flower_tent_1-devices",
          devices_nav: {
            total_count: 4,
            active_count: 3,
            paused_count: 1,
            fault_count: 0,
            path: "/kraut-control/flower_tent_1-devices",
          },
          actuators: [
            makeStatusActuatorChip({ role_label: "Abluft", actual_label: "25\u00a0%" }),
            makeStatusActuatorChip({
              actuator_id: "fan.circ_1",
              entity_id: "fan.circ_1",
              role: "circulation_fan",
              role_label: "Umluft",
              name: "Umluft 1",
              icon: "mdi:fan-auto",
              actual_is_on: true,
              actual_label: "20\u00a0%",
            }),
            makeStatusActuatorChip({
              actuator_id: "fan.circ_2",
              entity_id: "fan.circ_2",
              role: "circulation_fan",
              role_label: "Umluft",
              name: "Umluft 2",
              icon: "mdi:fan-auto",
              actual_is_on: true,
              actual_label: "20\u00a0%",
            }),
            makeStatusActuatorChip({
              actuator_id: "switch.dehum",
              entity_id: "switch.dehum",
              role: "dehumidifier",
              role_label: "Entfeuchter",
              icon: "mdi:air-humidifier-off",
              actual_is_on: false,
              actual_label: "Aus",
            }),
          ],
        }),
      }).hass;

      runCard.hass = createMockHass({
        language: "de",
        payload: makeRunPayload({
          language: "de",
          phase: "late_flower",
          phase_label: "Späte Blüte / Reifung",
          carbon_filter: makeRunCarbonFilter(),
        }),
      }).hass;

      const telBlock = await waitForShadow<HTMLElement>(
        statusCard,
        '[data-telemetry-block="true"]',
      );
      // Identical healthy circulation fans merge into a single 2× Umluft pill.
      expect(telBlock.querySelectorAll(".st-act-chip").length).toBe(3);
      expect(telBlock.querySelector('[data-actuator-count="2"]')?.textContent).toContain(
        "2× Umluft",
      );
      // Folded Devices & Control tonal block renders inside status-card with embedded actuators.
      const navFooter = telBlock.querySelector<HTMLButtonElement>('[data-telemetry="devices-nav"]');
      expect(navFooter).not.toBeNull();
      expect(navFooter!.getBoundingClientRect().height).toBeGreaterThanOrEqual(34);
      // Mobile live climate strip is visible at <= 640px viewport and hidden on wide multi-column viewports.
      const climateStrip = requireShadow<HTMLElement>(statusCard, ".st-mobile-climate");
      const origW = window.innerWidth;
      const origH = window.innerHeight;
      try {
        await page.viewport(width, 900);
        await nextFrame(statusCard);
        expect(getComputedStyle(climateStrip).display).toBe("grid");
        await page.viewport(900, 900);
        await nextFrame(statusCard);
        expect(getComputedStyle(climateStrip).display).toBe("none");
      } finally {
        await page.viewport(origW, origH);
        await nextFrame(statusCard);
      }
      const telButtons = Array.from(
        telBlock.querySelectorAll<HTMLButtonElement>(
          "button.st-metric-chip, button.st-act-chip, button.st-lung-row, button.st-devices-nav-row",
        ),
      );
      expect(telButtons.length).toBeGreaterThanOrEqual(5);
      for (const btn of telButtons) {
        expect(btn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
      }
      assertZeroOverflow(requireShadow<HTMLElement>(statusCard, "ha-card"));

      const compactCard = await waitForShadow<HTMLElement>(
        runCard,
        'ha-card[data-run-compact="true"]',
      );
      expect(compactCard.querySelector('[data-compact-akf="true"]')).not.toBeNull();
      expect(compactCard.querySelector('button[data-run-head-nav="true"]')).not.toBeNull();
      expect(compactCard.querySelector('[role="tablist"]')).toBeNull();
      assertZeroOverflow(compactCard);
    } finally {
      mountedStatus.cleanup();
      mountedRun.cleanup();
    }
  }
});

test("enriched status-card and compact run-card mirror directional icons and keep zero overflow in RTL", async () => {
  const statusCard = new KrautControlStatusCard();
  statusCard.setAttribute("dir", "rtl");
  statusCard.setConfig({
    entity: "sensor.rtl_tent_status",
    growbox: "Flower Tent 1",
    show_telemetry: true,
    lung_room_path: "/kraut-control/lung-rooms",
    alerts: [
      {
        entity: "binary_sensor.rtl_room_mold",
        kind: "lung_room_mold_risk",
        severity: "error",
        navigation_path: "/kraut-control/lung-rooms",
      },
    ],
    language: "en",
  });
  const mStatus = mountInWrapper(380, statusCard);

  const runCard = new KrautControlRunCard();
  runCard.setAttribute("dir", "rtl");
  runCard.setConfig({
    growbox: "Flower Tent 1",
    show_header: false,
    compact: true,
    navigation_path: "/kraut-control/flower_tent_1-journal",
    language: "en",
  });
  const mRun = mountInWrapper(380, runCard);

  try {
    statusCard.hass = createMockHass({
      states: {
        "sensor.rtl_tent_status": {
          state: "optimal",
          attributes: { status_reason: "In band", active_priority: "P3_AGRONOMIC_TARGET" },
        },
        "binary_sensor.rtl_room_mold": {
          state: "on",
          attributes: {},
        },
      },
      payload: makeStatusTelemetryPayload(),
    }).hass;
    runCard.hass = createMockHass({
      payload: makeRunPayload({
        phase: "late_flower",
        phase_label: "Late flower / ripening",
        carbon_filter: makeRunCarbonFilter(),
      }),
    }).hass;

    const lungChevron = await waitForShadow<HTMLElement>(statusCard, ".st-lung-chevron");
    const alertArrow = requireShadow<HTMLElement>(statusCard, ".st-alert-affordance");
    expect(getComputedStyle(lungChevron).scale).toBe("-1 1");
    expect(getComputedStyle(alertArrow).scale).toBe("-1 1");
    assertZeroOverflow(requireShadow<HTMLElement>(statusCard, "ha-card"));

    const runHeadChevron = await waitForShadow<HTMLElement>(runCard, ".run-head-chevron");
    expect(getComputedStyle(runHeadChevron).transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
    assertZeroOverflow(requireShadow<HTMLElement>(runCard, "ha-card"));
  } finally {
    mStatus.cleanup();
    mRun.cleanup();
  }
});

test("overview, actuators, phase-tip, and light-cycle cards preserve RTL mirroring, LTR clock timeline, tooltip clearance, and zero overflow at 360px", async () => {
  const overviewCard = new KrautControlOverviewCard();
  overviewCard.setConfig({ growbox: "RTL Tent", navigation_path: "rtl_tent", language: "en" });
  const mOverview = mountInWrapper(360, overviewCard);
  mOverview.wrapper.dir = "rtl";

  const actuatorsCard = new KrautControlActuatorsCard();
  actuatorsCard.setConfig({ growbox: "RTL Tent", show_header: true, language: "en" });
  const mActuators = mountInWrapper(360, actuatorsCard);
  mActuators.wrapper.dir = "rtl";

  const phaseTipCard = new KrautControlPhaseTipCard();
  phaseTipCard.setConfig({ growbox: "RTL Tent", show_header: true, language: "en" });
  const mPhaseTip = mountInWrapper(360, phaseTipCard);
  mPhaseTip.wrapper.dir = "rtl";

  const lightCycleCard = new KrautControlLightCycleCard();
  lightCycleCard.setConfig({ growbox: "RTL Tent", show_header: true, language: "en" });
  const mLightCycle = mountInWrapper(360, lightCycleCard);
  mLightCycle.wrapper.dir = "rtl";

  try {
    overviewCard.hass = createMockHass({
      payload: makeOverviewPayload({
        growbox: "RTL Tent",
        navigation_path: "rtl_tent",
        alerts: [
          {
            kind: "lung_room_mold_risk",
            severity: "error",
            title: "Lung room mold risk",
            detail: "Room RH above safe ceiling",
            entity_id: "binary_sensor.rtl_room_mold",
            navigation_path: "/kraut-control/lung-rooms",
          },
        ],
        camera_entity_id: null,
      }),
    }).hass;

    actuatorsCard.hass = createMockHass({
      payload: makeActuatorsPayload({
        growbox: "RTL Tent",
        devices: [
          makeActuatorDevice({
            actuator_id: "fan.exhaust",
            actual_label: "20%",
            target_label: "55%",
            is_converged: false,
            reason_label: "Passive cooling active",
          }),
        ],
      }),
    }).hass;

    phaseTipCard.hass = createMockHass({
      payload: makePhaseTipPayload({
        growbox: "RTL Tent",
        field_guide_path: "/kraut-control/field-guide",
        chapter_label: "Read full chapter: 06 – Flowering",
        chapter_url: "https://example.invalid/ch06.md",
      }),
    }).hass;

    lightCycleCard.hass = createMockHass({
      payload: makeLightCyclePayload({
        growbox: "RTL Tent",
        quiet_hours_enabled: true,
        dark_period_light_leak_guard: true,
        server_local_minutes: 600,
      }),
    }).hass;

    await waitForShadow(overviewCard, ".ov-kpi-grid");
    const ovCard = requireShadow<HTMLElement>(overviewCard, "ha-card");
    expect(getComputedStyle(ovCard).direction).toBe("rtl");
    expect(
      getComputedStyle(requireShadow(overviewCard, ".ov-chevron:not(.is-more-info)")).scale,
    ).toBe("-1 1");
    assertZeroOverflow(ovCard);

    await waitForShadow(actuatorsCard, ".ac-arrow");
    const acCard = requireShadow<HTMLElement>(actuatorsCard, "ha-card");
    expect(getComputedStyle(acCard).direction).toBe("rtl");
    expect(getComputedStyle(requireShadow(actuatorsCard, ".ac-arrow")).scale).toBe("-1 1");
    assertZeroOverflow(acCard);

    await waitForShadow(phaseTipCard, ".pt-guide-chev");
    const ptCard = requireShadow<HTMLElement>(phaseTipCard, "ha-card");
    expect(getComputedStyle(ptCard).direction).toBe("rtl");
    expect(getComputedStyle(requireShadow(phaseTipCard, ".pt-guide-chev")).scale).toBe("-1 1");
    expect(
      getComputedStyle(
        requireShadow(phaseTipCard, '.pt-chapter-tail ha-icon[icon="mdi:chevron-right"]'),
      ).scale,
    ).toBe("-1 1");
    assertZeroOverflow(ptCard);

    await waitForShadow(lightCycleCard, ".lc-bar-stage");
    const lcCard = requireShadow<HTMLElement>(lightCycleCard, "ha-card");
    expect(getComputedStyle(lcCard).direction).toBe("rtl");
    // 24h timeline intentionally stays LTR inside RTL layouts so clock progression reads left-to-right.
    expect(getComputedStyle(requireShadow(lightCycleCard, ".lc-bar-stage")).direction).toBe("ltr");
    assertZeroOverflow(lcCard);
    assertTooltipClearance("RTL light_cycle@360", lightCycleCard.shadowRoot, 3);
  } finally {
    mOverview.cleanup();
    mActuators.cleanup();
    mPhaseTip.cleanup();
    mLightCycle.cleanup();
  }
});

test("cockpit cards support keyboard roving tabs, keyboard scrubbing, and Escape focus restoration in Chromium", async () => {
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsPayload = makeClimateTargetsPayload({
    growbox: "Kbd Tent",
    server_now_utc: new Date(nowSec * 1000).toISOString(),
  });
  const chartCard = new KrautControlClimateChartCard();
  chartCard.setConfig({ growbox: "Kbd Tent", default_metric: "vpd", default_range: "24h" });
  const mChart = mountInWrapper(360, chartCard);

  const lightCard = new KrautControlLightCycleCard();
  lightCard.setConfig({ growbox: "Kbd Tent", show_header: false });
  const mLight = mountInWrapper(360, lightCard);

  const actCard = new KrautControlActuatorsCard();
  actCard.setConfig({ growbox: "Kbd Tent", show_header: false });
  const mAct = mountInWrapper(412, actCard);

  try {
    chartCard.hass = createMockHass({
      states: {
        "sensor.browser_tent_leaf_vpd": { state: "1.15" },
        "sensor.browser_tent_temp": { state: "24.5" },
        "sensor.browser_tent_rh": { state: "54.0" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload;
        }
        const eid = readStringArrayProp(msg, "entity_ids")[0] ?? "sensor.browser_tent_leaf_vpd";
        const base = eid.includes("temp") ? 24.5 : eid.includes("rh") ? 54.0 : 1.15;
        return {
          [eid]: [
            { s: String(base - 0.2), lu: nowSec - 7200 },
            { s: String(base - 0.1), lu: nowSec - 3600 },
            { s: String(base), lu: nowSec - 60 },
          ],
        };
      },
    }).hass;

    lightCard.hass = createMockHass({
      payload: makeLightCyclePayload({
        growbox: "Kbd Tent",
        quiet_hours_enabled: true,
        dark_period_light_leak_guard: true,
        server_local_minutes: 600,
      }),
    }).hass;

    actCard.hass = createMockHass({
      payload: makeActuatorsPayload({
        growbox: "Kbd Tent",
        excluded_count: 1,
        devices: [
          makeActuatorDevice({
            actuator_id: "fan.exhaust",
            excluded: true,
            excluded_until: "2026-12-18T14:00:00Z",
            control_state: "excluded",
            control_state_label: "Paused",
          }),
        ],
      }),
    }).hass;

    // 1. Climate chart roving tablist + keyboard plot scrubbing
    await waitForShadow<SVGSVGElement>(chartCard, "svg.cc-plot-svg");
    const chartRoot = requireShadowRoot(chartCard);
    const chartHaCard = requireShadow<HTMLElement>(chartCard, "ha-card");
    const vpdTab = requireShadow<HTMLButtonElement>(chartCard, 'button[data-metric="vpd"]');
    const tempTab = requireShadow<HTMLButtonElement>(chartCard, 'button[data-metric="temp"]');
    vpdTab.focus();
    expect(chartRoot.activeElement).toBe(vpdTab);
    vpdTab.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await waitForCondition(
      chartCard,
      () =>
        tempTab.getAttribute("aria-selected") === "true" &&
        chartRoot.querySelector(".cc-chart-stage")?.getAttribute("aria-busy") === "false",
      "ArrowRight roving focus to temp tab",
    );
    expect(tempTab.getAttribute("tabindex")).toBe("0");
    expect(vpdTab.getAttribute("tabindex")).toBe("-1");
    expect(chartRoot.activeElement).toBe(tempTab);

    tempTab.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    await waitForCondition(
      chartCard,
      () =>
        vpdTab.getAttribute("aria-selected") === "true" &&
        chartRoot.querySelector(".cc-chart-stage")?.getAttribute("aria-busy") === "false",
      "Home roving focus back to vpd tab",
    );
    expect(chartRoot.activeElement).toBe(vpdTab);

    const plotWrap = requireShadow<HTMLElement>(chartCard, ".cc-plot-wrap");
    plotWrap.focus();
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const chartTooltip = await waitForShadow<HTMLElement>(chartCard, ".cc-tooltip");
    const ttRect = chartTooltip.getBoundingClientRect();
    const chartRect = chartHaCard.getBoundingClientRect();
    expect(ttRect.left).toBeGreaterThanOrEqual(chartRect.left - 1);
    expect(ttRect.right).toBeLessThanOrEqual(chartRect.right + 1);
    assertZeroOverflow(chartHaCard);
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(chartCard);
    expect(chartRoot.querySelector(".cc-tooltip")).toBeNull();

    // 2. Light cycle slider keyboard scrubbing + Escape dismiss
    const slider = await waitForShadow<HTMLElement>(lightCard, '.lc-bar-stage[role="slider"]');
    const lightRoot = requireShadowRoot(lightCard);
    const lightTrack = requireShadow<HTMLElement>(lightCard, ".lc-now-track");
    const srLive = requireShadow<HTMLElement>(lightCard, '[data-sr-live="true"]');
    slider.focus();
    slider.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const scrubTip = await waitForShadow<HTMLElement>(lightCard, ".lc-scrub-tip");
    await nextFrame(lightCard);
    expect(slider.getAttribute("aria-valuenow")).toBe("615");
    expect(srLive.textContent?.trim().length).toBeGreaterThan(0);
    const trackRect = lightTrack.getBoundingClientRect();
    const scrubRect = scrubTip.getBoundingClientRect();
    expect(scrubRect.left).toBeGreaterThanOrEqual(trackRect.left - 1);
    expect(scrubRect.right).toBeLessThanOrEqual(trackRect.right + 1);
    assertZeroOverflow(requireShadow<HTMLElement>(lightCard, "ha-card"));

    slider.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", shiftKey: true, bubbles: true }),
    );
    await nextFrame(lightCard);
    expect(slider.getAttribute("aria-valuenow")).toBe("555");

    slider.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(lightCard);
    expect(lightRoot.querySelector(".lc-scrub-tip")).toBeNull();
    expect(srLive.textContent?.trim()).toBe("");

    // 3. Actuators pause menu Escape closes popover and restores focus to trigger
    const extendBtn = await waitForShadow<HTMLButtonElement>(actCard, ".ac-extend-btn");
    const actRoot = requireShadowRoot(actCard);
    const actHaCard = requireShadow<HTMLElement>(actCard, "ha-card");
    extendBtn.focus();
    extendBtn.click();
    const menuBtn = await waitForShadow<HTMLButtonElement>(actCard, ".ac-menu-btn");
    expect(menuBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(32);
    assertZeroOverflow(actHaCard);
    actHaCard.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await waitForCondition(
      actCard,
      () => actRoot.querySelector(".ac-menu-btn") === null && actRoot.activeElement === extendBtn,
      "actuators menu Escape close and focus restoration",
    );
    expect(actRoot.activeElement).toBe(extendBtn);
  } finally {
    mChart.cleanup();
    mLight.cleanup();
    mAct.cleanup();
  }
});

test("kc-tooltip supports keyboard focus open, Escape focus retention, and prefers-reduced-motion", async () => {
  const host = document.createElement("div");
  host.style.cssText = "position: fixed; top: 100px; left: 100px;";
  host.innerHTML = `<kc-tooltip label="VPD" text="Vapor Pressure Deficit target band">VPD</kc-tooltip>`;
  document.body.appendChild(host);

  try {
    const tip = requireInstance(
      host.querySelector("kc-tooltip"),
      KrautControlTooltip,
      "kc-tooltip",
    );
    await nextFrame(tip);
    const tipRoot = requireShadowRoot(tip);
    const trigger = requireShadow<HTMLButtonElement>(tip, "button.kc-tip-btn");
    const bubble = requireShadow<HTMLElement>(tip, "[role='tooltip']");

    trigger.focus();
    await nextFrame(tip);
    expect(tipRoot.activeElement).toBe(trigger);
    expect(bubble.classList.contains("is-open")).toBe(true);
    const rect = bubble.getBoundingClientRect();
    expect(rect.left).toBeGreaterThanOrEqual(0);
    expect(rect.right).toBeLessThanOrEqual(window.innerWidth);

    trigger.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    );
    await nextFrame(tip);
    expect(bubble.classList.contains("is-open")).toBe(false);
    expect(tipRoot.activeElement).toBe(trigger);

    await commands.setReducedMotion("reduce");
    try {
      expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(true);
      expect(getComputedStyle(trigger).transitionDuration).toBe("0s");
      expect(getComputedStyle(bubble).transitionDuration).toBe("0s");
    } finally {
      await commands.setReducedMotion("no-preference");
    }
  } finally {
    host.remove();
  }
});

test("climate-chart-card renders circular HTML-overlay event pins, Zero-CLS across 6h/24h/7d at 360px, and touch/keyboard scrubbing in Chromium", async () => {
  const nowMs = Date.now();
  const h = 3_600_000;
  const targetsPayload = makeClimateTargetsPayload({
    language: "de",
    entry_id: "ev-b1",
    growbox: "Blütezelt",
    phase_label: "Frühe Blüte",
    entities: {
      vpd: "sensor.ev_vpd",
      temp: "sensor.ev_temp",
      rh: "sensor.ev_rh",
      status: "sensor.ev_status",
      phase: "select.ev_phase",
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
  });

  const makeRangeMarkers = (range: string) => {
    if (range === "6h") {
      return [];
    }
    return [
      // Mid-gap single pin at -12h (10h away from nearest sensor sample in 24h!)
      {
        id: "ev-solo",
        timestamp_utc: new Date(nowMs - 12 * h).toISOString(),
        tone: "critical",
        kind: "safety",
        reason_key: "emergency_thermal_cutoff",
        icon: "mdi:alert",
        message: "Übertemperatur-Notabschaltung",
        zone_name: "Blütezelt",
        priority: "P0",
      },
      // Clustered pins at -4h (2 events within 5% of width -> +2 pill)
      {
        id: "ev-c1",
        timestamp_utc: new Date(nowMs - 4 * h).toISOString(),
        tone: "warning",
        kind: "safety",
        reason_key: "mold_guard_purge",
        icon: "mdi:fan",
        message: "Schimmel-Spülung gestartet",
        zone_name: "Blütezelt",
        priority: "P1",
      },
      {
        id: "ev-c2",
        timestamp_utc: new Date(nowMs - 4 * h + 5 * 60_000).toISOString(),
        tone: "info",
        kind: "manual_hold",
        reason_key: "paused_tending",
        icon: "mdi:pause",
        message: "Pflegepause aktiv",
        zone_name: "Blütezelt",
        priority: null,
      },
    ];
  };

  const card = new KrautControlClimateChartCard();
  card.setConfig({
    growbox: "Blütezelt",
    language: "de",
    show_header: true,
    default_range: "24h",
    activity_path: "blutezelt-activity",
  });
  const { cleanup } = mountInWrapper(360, card);

  try {
    card.hass = createMockHass({
      language: "de",
      states: {
        "sensor.ev_vpd": { state: "1.18" },
        "sensor.ev_temp": { state: "24.8" },
        "sensor.ev_rh": { state: "52.0" },
        "sensor.ev_status": { state: "optimal", attributes: { is_lights_on: true } },
        "select.ev_phase": { state: "early_flower" },
      },
      callWS: async (msg) => {
        if (msg.type === "kraut_control/climate_targets") {
          return targetsPayload;
        }
        if (msg.type === "kraut_control/activity_history") {
          return {
            found: true,
            markers: makeRangeMarkers(String(msg.range ?? "24h")),
          };
        }
        if (msg.type === "recorder/statistics_during_period") {
          const sid = readStringArrayProp(msg, "statistic_ids")[0] ?? "sensor.ev_vpd";
          const base = sid.includes("vpd") ? 1.15 : sid.includes("temp") ? 24.5 : 52.0;
          return {
            [sid]: [
              { start: nowMs - 48 * h, mean: base, min: base - 0.4, max: base + 0.4 },
              { start: nowMs - 2 * h, mean: base, min: base - 0.2, max: base + 0.2 },
            ],
          };
        }
        const eid = readStringArrayProp(msg, "entity_ids")[0] ?? "sensor.ev_vpd";
        const base = eid.includes("vpd") ? 1.15 : eid.includes("temp") ? 24.5 : 52.0;
        // Sparse sensor samples leaving a wide mid-window flat gap around -12h.
        return {
          [eid]: [
            { s: String(base - 0.1), lu: (nowMs - 22 * h) / 1000 },
            { s: String(base), lu: (nowMs - 60_000) / 1000 },
          ],
        };
      },
    }).hass;

    const singlePin = await waitForShadow<HTMLElement>(card, ".cc-event-pin.is-single");
    const root = requireShadowRoot(card);
    const haCard = requireShadow<HTMLElement>(card, "ha-card");
    const plotWrap = requireShadow<HTMLElement>(card, ".cc-plot-wrap");

    // HTML-overlay single pin stays circular (not stretched horizontally by SVG aspect ratio).
    const pinRect = singlePin.getBoundingClientRect();
    expect(pinRect.width).toBeGreaterThanOrEqual(8);
    expect(Math.abs(pinRect.width - pinRect.height)).toBeLessThanOrEqual(0.5);

    // Cluster pill sits cleanly inside .cc-plot-wrap bounds.
    const clusterPin = requireShadow<HTMLElement>(card, ".cc-event-pin.is-cluster");
    expect(clusterPin.textContent?.trim()).toBe("+2");
    const plotRect = plotWrap.getBoundingClientRect();
    const clusterRect = clusterPin.getBoundingClientRect();
    expect(clusterRect.left).toBeGreaterThanOrEqual(plotRect.left - 1);
    expect(clusterRect.right).toBeLessThanOrEqual(plotRect.right + 1);

    // Activity jump button lives outside .cc-plot-wrap inside .cc-controls with >= 24px target size.
    const activityBtn = requireShadow<HTMLButtonElement>(
      card,
      '.cc-controls button.cc-activity-btn[data-action="open-activity"]',
    );
    expect(plotWrap.contains(activityBtn)).toBe(false);
    expect(activityBtn.getBoundingClientRect().width).toBeGreaterThanOrEqual(24);
    expect(activityBtn.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);

    // Touch @pointerdown directly on the mid-gap single pin surfaces its event in .cc-tooltip.
    const pinCenterX = pinRect.left + pinRect.width / 2;
    plotWrap.dispatchEvent(new PointerEvent("pointerdown", { clientX: pinCenterX, bubbles: true }));
    await nextFrame(card);
    const ttAfterTap = requireShadow<HTMLElement>(card, ".cc-tooltip");
    expect(ttAfterTap.textContent).toContain("Übertemperatur-Notabschaltung");
    expect(ttAfterTap.textContent).toContain("P0");

    // Keyboard ArrowRight advances to the later Voronoi interval (-4h cluster) and announces it in the live region.
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextFrame(card);
    const liveEl = requireShadow<HTMLElement>(card, '[data-sr-live="true"]');
    expect(liveEl.textContent).toContain("Schimmel-Spülung gestartet");

    // Keyboard ArrowLeft steps back to the earlier Voronoi interval (-12h solo pin) and announces it too.
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await nextFrame(card);
    expect(liveEl.textContent).toContain("Übertemperatur-Notabschaltung");

    // Clear hover before measuring Zero-CLS across 3 metrics x 3 ranges (incl. 6h 0-marker range).
    plotWrap.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await nextFrame(card);

    const heights: number[] = [];
    for (const metric of ["vpd", "temp", "rh"] as const) {
      const metricBtn = requireShadow<HTMLButtonElement>(card, `button[data-metric="${metric}"]`);
      metricBtn.click();
      await waitForCondition(
        card,
        () =>
          metricBtn.getAttribute("aria-selected") === "true" &&
          root.querySelector(".cc-chart-stage")?.getAttribute("aria-busy") === "false",
        `metric ${metric} settled`,
      );
      for (const range of ["6h", "24h", "7d"] as const) {
        const rangeBtn = requireShadow<HTMLButtonElement>(card, `button[data-range="${range}"]`);
        rangeBtn.click();
        await waitForCondition(
          card,
          () =>
            rangeBtn.getAttribute("aria-pressed") === "true" &&
            root.querySelector(".cc-chart-stage")?.getAttribute("aria-busy") === "false",
          `metric ${metric} range ${range} settled`,
        );
        await nextFrame(card);
        heights.push(Math.round(haCard.getBoundingClientRect().height));
        assertZeroOverflow(haCard);
      }
    }
    expect(heights.length).toBe(9);
    expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1);
  } finally {
    cleanup();
  }
});
