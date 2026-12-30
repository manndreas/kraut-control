/**
 * Real-Chromium Vitest Browser Mode checks for unified multi-entity & cross-device
 * physical actuator wiring across `kraut-control-actuators-card` and
 * `kraut-control-settings-card`:
 * - WCAG 2.2 AA contrast (>= 4.5:1 text) across Light, HA Core Light, Dark, and
 *   High Contrast Dark themes
 * - WCAG 2.2 SC 2.5.8 interactive touch targets (>= 24×24 CSS px)
 * - WCAG 2.2 SC 2.5.3 Label in Name on all linked-entity chips
 * - Zero horizontal overflow at 320px/360px mobile and RTL (dir="rtl")
 */

import { describe, expect, it } from "vitest";
import { page } from "vitest/browser";

import "../../src/cards/actuators/actuators-card.ts";
import "../../src/cards/settings/settings-card.ts";
import type { KrautControlActuatorsCard } from "../../src/cards/actuators/actuators-card.ts";
import type { KrautControlSettingsCard } from "../../src/cards/settings/settings-card.ts";
import {
  createMockHass,
  makeActuatorDevice,
  makeActuatorsPayload,
  makeSettingsCatalogPayload,
  makeSettingsGroup,
  makeSettingsGrowbox,
  makeSettingsRow,
} from "../fixtures/payloads.ts";
import {
  assertZeroOverflow,
  contrastRatio,
  effectiveBackgroundColor,
  HA_CONTRAST_THEMES,
  mountInWrapper,
  nextFrame,
  renderedForeground,
  setupBrowserSuite,
  waitForShadow,
} from "./_helpers.ts";

setupBrowserSuite();

const WCAG_NORMAL_TEXT_RATIO = 4.5;
const WCAG_MIN_TARGET_PX = 24;
const TARGET_TOLERANCE_PX = 0.25;

const HIGH_CONTRAST_THEME = {
  dark: true,
  mode: "High Contrast Dark (#000000)",
  apply: (): [number, number, number] => {
    const root = document.documentElement;
    const vars: Record<string, string> = {
      "--primary-background-color": "#000000",
      "--ha-card-background": "#000000",
      "--card-background-color": "#000000",
      "--secondary-background-color": "#141414",
      "--primary-text-color": "#ffffff",
      "--secondary-text-color": "#d4d4d4",
      "--disabled-text-color": "#9e9e9e",
      "--divider-color": "rgba(255, 255, 255, 0.35)",
      "--primary-color": "#4fc3f7",
      "--accent-color": "#ffb74d",
      "--info-color": "#4fc3f7",
      "--warning-color": "#ffd54f",
      "--error-color": "#ff6e63",
      "--success-color": "#81c784",
    };
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
    root.style.backgroundColor = "#000000";
    root.style.color = "#ffffff";
    document.body.style.backgroundColor = "#000000";
    document.body.style.color = "#ffffff";
    return [0, 0, 0];
  },
} as const;

const ALL_THEMES = [...HA_CONTRAST_THEMES, HIGH_CONTRAST_THEME] as const;

function _makeUnifiedActuatorsPayload() {
  return makeActuatorsPayload({
    growbox: "Flower Tent 1",
    devices: [
      makeActuatorDevice({
        actuator_id: "circulation_fan:number.umluft_oben_stufe",
        entity_id: "number.umluft_oben_stufe",
        name: "Umluft oben",
        role: "circulation_fan",
        role_label: "Circulation",
        icon: "mdi:fan-auto",
        actual_is_on: true,
        actual_label: "50%",
        target_label: "50%",
        priority: "P3",
        reason_label: "canopy airflow baseline",
        power_w: 11.4,
        mode_select_entity_id: "select.umluft_oben_modus",
        power_switch_entity_id: "switch.steckdose_umluft_oben",
        power_switch_is_on: true,
        power_sensor_entity_id: "sensor.steckdose_umluft_oben_leistung",
      }),
      makeActuatorDevice({
        actuator_id: "circulation_fan:number.umluft_unten_stufe",
        entity_id: "number.umluft_unten_stufe",
        name: "Umluft unten",
        role: "circulation_fan",
        role_label: "Circulation",
        icon: "mdi:fan-auto",
        actual_is_on: false,
        actual_label: "Off",
        target_turn_on: false,
        target_label: "Off",
        priority: "P3",
        reason_label: "plug off during quiet night",
        power_w: 0,
        mode_select_entity_id: "select.umluft_unten_modus",
        power_switch_entity_id: "switch.steckdose_umluft_unten",
        power_switch_is_on: false,
        power_sensor_entity_id: "sensor.steckdose_umluft_unten_leistung",
      }),
      makeActuatorDevice({
        actuator_id: "exhaust_fan:number.abluft_stufe",
        entity_id: "number.abluft_stufe",
        name: "Abluft",
        role: "exhaust_fan",
        role_label: "Exhaust",
        icon: "mdi:fan",
        actual_is_on: true,
        actual_label: "70%",
        target_label: "70%",
        priority: "P2",
        control_state: "mode_conflict",
        control_state_label: "Mode conflict",
        reason_label: "Controller not in On mode",
        power_w: 28.6,
        mode_select_entity_id: "select.abluft_modus",
        power_switch_entity_id: "switch.steckdose_abluft",
        power_switch_is_on: null,
        power_sensor_entity_id: "sensor.steckdose_abluft_leistung",
      }),
    ],
    sensors: [],
  });
}

function _makeUnifiedSettingsPayload() {
  return makeSettingsCatalogPayload({
    growboxes: [
      makeSettingsGrowbox({
        entry_id: "e_unified",
        name: "Flower Tent 1",
        groups: [
          makeSettingsGroup({
            key: "airflow",
            title: "Airflow & Fans",
            rows: [
              makeSettingsRow({
                id: "min_exhaust_speed",
                key: "min_exhaust_speed",
                group: "airflow",
                label: "Minimum exhaust speed",
                value_display: "25%",
              }),
            ],
          }),
        ],
        hardware_wiring: {
          bindings: [
            {
              role: "circulation_fan",
              role_label: "Circulation fan",
              actuator_id: "circulation_fan:number.umluft_oben_stufe",
              control_entity_id: "number.umluft_oben_stufe",
              control_name: "Umluft oben",
              mode_select_entity_id: "select.umluft_oben_modus",
              power_switch_entity_id: "switch.steckdose_umluft_oben",
              power_sensor_entity_id: "sensor.steckdose_umluft_oben_leistung",
              power_sensor_shared: false,
              cross_device: true,
            },
            {
              role: "exhaust_fan",
              role_label: "Exhaust fan",
              actuator_id: "exhaust_fan:number.abluft_stufe",
              control_entity_id: "number.abluft_stufe",
              control_name: "Abluft",
              mode_select_entity_id: "select.abluft_modus",
              power_switch_entity_id: "switch.steckdose_abluft",
              power_sensor_entity_id: "sensor.steckdose_abluft_leistung",
              power_sensor_shared: false,
              cross_device: true,
            },
          ],
          sensors: [],
          subentries: [],
          ambiguous_group_count: 2,
          ambiguous_groups: [
            {
              role: "circulation_fan",
              role_label: "Circulation fan",
              entity_ids: ["number.ac_port_1_speed", "number.ac_port_2_speed"],
              reason: "multiple_controls",
            },
            {
              role: "exhaust_fan",
              role_label: "Exhaust fan",
              entity_ids: ["number.exhaust_speed", "select.unmatched_mode"],
              reason: "ambiguous_auxiliaries",
            },
          ],
          deep_link: "/config/integrations/integration/kraut_control",
        },
      }),
    ],
  });
}

function _assertElementsContrast(
  els: Iterable<HTMLElement>,
  cardBg: readonly [number, number, number],
  contextLabel: string,
): void {
  for (const el of els) {
    const bg = effectiveBackgroundColor(el, cardBg);
    const fg = renderedForeground(el, bg);
    const ratio = contrastRatio(fg, bg);
    expect(
      ratio,
      `${contextLabel}: "${el.textContent?.trim()}" contrast ${ratio.toFixed(2)}:1 must be >= ${WCAG_NORMAL_TEXT_RATIO}:1`,
    ).toBeGreaterThanOrEqual(WCAG_NORMAL_TEXT_RATIO);
  }
}

describe("Unified cross-device actuator wiring WCAG 2.2 AA & reflow checks", () => {
  for (const theme of ALL_THEMES) {
    it(`Actuators card bundled aux chips meet contrast, target size, Label-in-Name & 360px/320px/RTL reflow in ${theme.mode}`, async () => {
      const cardBg = theme.apply();
      await page.viewport(390, 900);

      const { hass } = createMockHass({
        language: "en",
        user: { is_admin: true },
        payload: _makeUnifiedActuatorsPayload(),
      });
      const card = document.createElement(
        "kraut-control-actuators-card",
      ) as KrautControlActuatorsCard;
      card.setConfig({ growbox: "Flower Tent 1", scope: "tent", show_header: true });
      card.hass = hass;
      mountInWrapper(360, card);

      await waitForShadow<HTMLElement>(card, ".ac-aux-chips");
      await nextFrame(card);
      assertZeroOverflow(card);

      const root = card.shadowRoot;
      expect(root).not.toBeNull();
      const chips = Array.from(root?.querySelectorAll<HTMLButtonElement>(".ac-aux-chip") ?? []);
      // 3 unified devices × (mode_select + power_switch); power_sensor moved onto clickable .ac-power-cell
      expect(chips.length).toBe(6);
      const powerBtns = Array.from(
        root?.querySelectorAll<HTMLButtonElement>("button.ac-power-cell[data-power-sensor]") ?? [],
      );
      expect(powerBtns.length).toBe(3);

      // WCAG 2.2 AA contrast >= 4.5:1 on every aux chip & clickable power cell text label
      _assertElementsContrast([...chips, ...powerBtns], cardBg, `${theme.mode} actuators aux chip`);

      // WCAG 2.2 SC 2.5.8 target size >= 24×24px & SC 2.5.3 Label in Name
      for (const chip of [...chips, ...powerBtns]) {
        const rect = chip.getBoundingClientRect();
        expect(rect.width, `${theme.mode} chip width`).toBeGreaterThanOrEqual(
          WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX,
        );
        expect(rect.height, `${theme.mode} chip height`).toBeGreaterThanOrEqual(
          WCAG_MIN_TARGET_PX - TARGET_TOLERANCE_PX,
        );
        const visibleText = chip.textContent?.trim() ?? "";
        const ariaLabel = chip.getAttribute("aria-label") ?? "";
        expect(visibleText.length).toBeGreaterThan(0);
        expect(ariaLabel.startsWith(visibleText)).toBe(true);
      }

      // 320px narrow reflow & RTL zero-overflow
      const wrapper = card.parentElement as HTMLElement;
      wrapper.style.width = "320px";
      await nextFrame(card);
      assertZeroOverflow(card);

      document.documentElement.dir = "rtl";
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(card);
      document.documentElement.dir = "ltr";
    });
  }

  for (const theme of ALL_THEMES) {
    it(`Settings Hub expanded Hardware Wiring cross-device & ambiguous groups meet contrast & 360px/RTL reflow in ${theme.mode}`, async () => {
      const cardBg = theme.apply();
      await page.viewport(390, 900);

      const { hass } = createMockHass({
        language: "en",
        user: { is_admin: true },
        payload: _makeUnifiedSettingsPayload(),
      });
      const card = document.createElement(
        "kraut-control-settings-card",
      ) as KrautControlSettingsCard;
      card.setConfig({ show_header: true });
      card.hass = hass;
      mountInWrapper(360, card);

      const disclosure = await waitForShadow<HTMLDetailsElement>(
        card,
        '[data-hardware-wiring="true"]',
      );
      disclosure.open = true;
      await nextFrame(card);
      assertZeroOverflow(card);

      const crossBadges = Array.from(
        disclosure.querySelectorAll<HTMLElement>('[data-wiring-cross-device="true"]'),
      );
      expect(crossBadges).toHaveLength(2);
      const ambReasons = Array.from(
        disclosure.querySelectorAll<HTMLElement>(".sh-wiring-ambiguous-reason"),
      );
      expect(ambReasons).toHaveLength(2);
      const ambRoles = Array.from(
        disclosure.querySelectorAll<HTMLElement>(".sh-wiring-ambiguous-role"),
      );
      expect(ambRoles).toHaveLength(2);
      const ambGuidance = Array.from(
        disclosure.querySelectorAll<HTMLElement>(".sh-wiring-ambiguous-guidance"),
      );
      expect(ambGuidance).toHaveLength(1);
      const ambCodes = Array.from(
        disclosure.querySelectorAll<HTMLElement>(".sh-wiring-ambiguous-item .sh-wiring-entity-id"),
      );
      expect(ambCodes.length).toBe(4);

      _assertElementsContrast(
        [...crossBadges, ...ambRoles, ...ambReasons, ...ambGuidance, ...ambCodes],
        cardBg,
        `${theme.mode} settings wiring`,
      );

      // 320px reflow & RTL zero-overflow
      const wrapper = card.parentElement as HTMLElement;
      wrapper.style.width = "320px";
      await nextFrame(card);
      assertZeroOverflow(card);

      document.documentElement.dir = "rtl";
      wrapper.style.width = "360px";
      await nextFrame(card);
      assertZeroOverflow(card);
      document.documentElement.dir = "ltr";
    });
  }
});
