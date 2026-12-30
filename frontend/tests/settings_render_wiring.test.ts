/**
 * Unit tests for `frontend/src/cards/settings/render_wiring.ts`:
 * read-only Hardware Wiring Overview collapsible disclosure, grouped multi-entity
 * actuator bindings, climate sensor placement badges, attached subentries,
 * ambiguous-group warning callout, EN/DE localization, and safe deep links.
 */

import { nothing, render, type TemplateResult } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderHardwareWiringOverview } from "../src/cards/settings/render_wiring.ts";
import { tCard } from "../src/cards/shared.ts";
import {
  SETTINGS_CARD_I18N,
  type SettingsCardI18nKey,
} from "../src/generated/i18n/settings_card.ts";
import type { SettingsHardwareWiringSummary } from "../src/types.ts";

const tEn = (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>) =>
  tCard(SETTINGS_CARD_I18N, "en", key, params);

const tDe = (key: SettingsCardI18nKey, params?: Readonly<Record<string, string | number>>) =>
  tCard(SETTINGS_CARD_I18N, "de", key, params);

const hosts: HTMLElement[] = [];

afterEach(() => {
  while (hosts.length > 0) {
    hosts.pop()?.remove();
  }
});

function mountTemplate(tpl: TemplateResult | typeof nothing): ShadowRoot {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  document.body.appendChild(host);
  hosts.push(host);
  render(tpl, shadow);
  return shadow;
}

function makeWiring(
  overrides: Partial<SettingsHardwareWiringSummary> = {},
): SettingsHardwareWiringSummary {
  return {
    bindings: [
      {
        role: "exhaust_fan",
        role_label: "Exhaust fan",
        actuator_id: "exhaust_fan:fan.tent_exhaust",
        control_entity_id: "fan.tent_exhaust",
        control_name: "AC Infinity T6",
        mode_select_entity_id: "select.tent_exhaust_mode",
        power_switch_entity_id: "switch.tent_exhaust_plug",
        power_sensor_entity_id: "sensor.tent_exhaust_power",
        power_sensor_shared: true,
      },
      {
        role: "grow_light",
        role_label: "Grow light",
        actuator_id: "grow_light:light.tent_led",
        control_entity_id: "light.tent_led",
        control_name: "Main LED",
        power_sensor_shared: false,
      },
    ],
    sensors: [
      {
        entity_id: "sensor.tent_canopy_temp",
        name: "Canopy Temp",
        metric: "temperature",
        placement: "canopy",
        placement_label: "Canopy",
      },
      {
        entity_id: "sensor.tent_lower_rh",
        name: "Lower Humidity",
        metric: "humidity",
        placement: "lower",
        placement_label: "Lower",
      },
    ],
    subentries: [
      {
        subentry_id: "sub_irr_1",
        subentry_type: "irrigation_zone",
        subentry_type_label: "Irrigation zones",
        title: "Coco Zone 1",
        entity_ids: ["switch.coco_pump", "sensor.coco_vwc"],
      },
    ],
    ambiguous_group_count: 0,
    deep_link: "/config/integrations/integration/kraut_control",
    ...overrides,
  };
}

describe("renderHardwareWiringOverview", () => {
  it("returns nothing for null, undefined, non-object, or completely empty wiring payloads", () => {
    const onDeepLinkClick = vi.fn();
    expect(renderHardwareWiringOverview(null, { lang: "en", t: tEn, onDeepLinkClick })).toBe(
      nothing,
    );
    expect(renderHardwareWiringOverview(undefined, { lang: "en", t: tEn, onDeepLinkClick })).toBe(
      nothing,
    );
    expect(
      renderHardwareWiringOverview("bad" as unknown as SettingsHardwareWiringSummary, {
        lang: "en",
        t: tEn,
        onDeepLinkClick,
      }),
    ).toBe(nothing);
    expect(
      renderHardwareWiringOverview(
        {
          bindings: [],
          sensors: [],
          subentries: [],
          ambiguous_group_count: 0,
          deep_link: "/config/integrations/integration/kraut_control",
        },
        { lang: "en", t: tEn, onDeepLinkClick },
      ),
    ).toBe(nothing);
  });

  it("renders strictly read-only grouped bindings, sensor placement badges, subentries, and safe deep link in EN", () => {
    const onDeepLinkClick = vi.fn();
    const root = mountTemplate(
      renderHardwareWiringOverview(makeWiring(), {
        lang: "en",
        t: tEn,
        onDeepLinkClick,
      }),
    );

    const disclosure = root.querySelector<HTMLDetailsElement>('[data-hardware-wiring="true"]');
    expect(disclosure).not.toBeNull();
    expect(disclosure?.open).toBe(false);

    // Strictly read-only: no editable controls inside wiring disclosure.
    expect(root.querySelector("input, select, textarea, button")).toBeNull();

    expect(root.querySelector(".sh-wiring-title")?.textContent?.trim()).toBe(
      "Hardware wiring overview",
    );
    expect(root.querySelector(".sh-wiring-ro-chip")?.textContent?.trim()).toBe("Read-only");
    expect(root.querySelector(".sh-wiring-counts")?.textContent?.trim()).toBe(
      "2 actuators · 2 sensors · 1 module",
    );
    expect(root.querySelector("[data-wiring-ambiguous-badge]")).toBeNull();
    expect(root.querySelector("[data-wiring-ambiguous-alert]")).toBeNull();

    // Grouped multi-entity binding renders Grouped badge + all auxiliary entities + Shared note.
    const exhaustItem = root.querySelector('[data-wiring-binding="exhaust_fan:fan.tent_exhaust"]');
    expect(exhaustItem).not.toBeNull();
    expect(exhaustItem?.querySelector('[data-wiring-grouped="true"]')?.textContent?.trim()).toBe(
      "Grouped",
    );
    expect(exhaustItem?.textContent).toContain("fan.tent_exhaust");
    expect(exhaustItem?.textContent).toContain("select.tent_exhaust_mode");
    expect(exhaustItem?.textContent).toContain("switch.tent_exhaust_plug");
    expect(exhaustItem?.textContent).toContain("sensor.tent_exhaust_power");
    expect(exhaustItem?.textContent).toContain("Shared");

    // Non-grouped binding omits Grouped badge.
    const lightItem = root.querySelector('[data-wiring-binding="grow_light:light.tent_led"]');
    expect(lightItem).not.toBeNull();
    expect(lightItem?.querySelector('[data-wiring-grouped="true"]')).toBeNull();

    // Sensors render metric icons and placement badges.
    const canopySensor = root.querySelector('[data-wiring-sensor="sensor.tent_canopy_temp"]');
    expect(canopySensor?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:thermometer");
    expect(canopySensor?.querySelector('[data-wiring-placement="canopy"]')).not.toBeNull();
    expect(canopySensor?.querySelector(".sh-placement-dot.is-placement-canopy")).not.toBeNull();

    const lowerSensor = root.querySelector('[data-wiring-sensor="sensor.tent_lower_rh"]');
    expect(lowerSensor?.querySelector("ha-icon")?.getAttribute("icon")).toBe("mdi:water-percent");
    expect(lowerSensor?.querySelector('[data-wiring-placement="lower"]')).not.toBeNull();

    // Subentries render type chip, title, and entity ID chips.
    const subItem = root.querySelector('[data-wiring-subentry="sub_irr_1"]');
    expect(subItem?.textContent).toContain("Irrigation zones");
    expect(subItem?.textContent).toContain("Coco Zone 1");
    expect(subItem?.textContent).toContain("switch.coco_pump");
    expect(subItem?.textContent).toContain("sensor.coco_vwc");

    // Deep link invokes callback cleanly.
    const link = root.querySelector<HTMLAnchorElement>("[data-wiring-deep-link]");
    expect(link?.getAttribute("href")).toBe("/config/integrations/integration/kraut_control");
    link?.click();
    expect(onDeepLinkClick).toHaveBeenCalledWith(
      expect.any(MouseEvent),
      "/config/integrations/integration/kraut_control",
    );
  });

  it("renders singular and plural ambiguous-group warnings and German localization cleanly", () => {
    const onDeepLinkClick = vi.fn();

    const enSingle = mountTemplate(
      renderHardwareWiringOverview(
        makeWiring({
          bindings: [makeWiring().bindings[0]],
          sensors: [makeWiring().sensors[0]],
          subentries: [],
          ambiguous_group_count: 1,
        }),
        { lang: "en", t: tEn, onDeepLinkClick },
      ),
    );
    expect(enSingle.querySelector(".sh-wiring-counts")?.textContent?.trim()).toBe(
      "1 actuator · 1 sensor",
    );
    expect(enSingle.querySelector("[data-wiring-ambiguous-badge]")?.textContent?.trim()).toContain(
      "1 ambiguous",
    );
    expect(enSingle.querySelector("[data-wiring-ambiguous-alert]")?.textContent?.trim()).toContain(
      "1 multi-entity device group",
    );
    expect(enSingle.querySelector("[data-wiring-subentries]")).toBeNull();

    const enPlural = mountTemplate(
      renderHardwareWiringOverview(
        makeWiring({
          bindings: [],
          sensors: [],
          subentries: [
            {
              subentry_id: "s1",
              subentry_type: "curing_container",
              subentry_type_label: "Curing",
              title: "Jar 1",
              entity_ids: [],
            },
            {
              subentry_id: "s2",
              subentry_type: "curing_container",
              subentry_type_label: "Curing",
              title: "Jar 2",
              entity_ids: [],
            },
          ],
          ambiguous_group_count: 3,
        }),
        { lang: "en", t: tEn, onDeepLinkClick },
      ),
    );
    expect(enPlural.querySelector(".sh-wiring-counts")?.textContent?.trim()).toBe("2 modules");
    expect(enPlural.querySelector("[data-wiring-ambiguous-alert]")?.textContent?.trim()).toContain(
      "3 multi-entity device groups",
    );

    const deSingle = mountTemplate(
      renderHardwareWiringOverview(
        makeWiring({
          bindings: [makeWiring().bindings[0]],
          sensors: [makeWiring().sensors[0]],
          subentries: [makeWiring().subentries[0]],
          ambiguous_group_count: 1,
        }),
        { lang: "de", t: tDe, onDeepLinkClick },
      ),
    );
    expect(deSingle.querySelector(".sh-wiring-title")?.textContent?.trim()).toBe(
      "Hardware-Verkabelung (Übersicht)",
    );
    expect(deSingle.querySelector(".sh-wiring-ro-chip")?.textContent?.trim()).toBe(
      "Schreibgeschützt",
    );
    expect(deSingle.querySelector(".sh-wiring-counts")?.textContent?.trim()).toBe(
      "1 Aktor · 1 Sensor · 1 Modul",
    );
    expect(deSingle.querySelector("[data-wiring-ambiguous-badge]")?.textContent?.trim()).toContain(
      "1 mehrdeutig",
    );
    expect(deSingle.querySelector("[data-wiring-ambiguous-alert]")?.textContent?.trim()).toContain(
      "1 Gerätegruppe",
    );

    const dePlural = mountTemplate(
      renderHardwareWiringOverview(
        makeWiring({
          subentries: [
            makeWiring().subentries[0],
            {
              subentry_id: "sub_2",
              subentry_type: "lung_room",
              subentry_type_label: "Lung Room",
              title: "Room 1",
              entity_ids: ["sensor.room_temp"],
            },
          ],
          ambiguous_group_count: 2,
        }),
        { lang: "de", t: tDe, onDeepLinkClick },
      ),
    );
    expect(dePlural.querySelector(".sh-wiring-counts")?.textContent?.trim()).toBe(
      "2 Aktoren · 2 Sensoren · 2 Module",
    );
    expect(dePlural.querySelector("[data-wiring-ambiguous-alert]")?.textContent?.trim()).toContain(
      "2 Gerätegruppen",
    );
  });

  it("defends against malformed arrays, blank items, unknown placements, non-shared power sensors, and unsafe deep links", () => {
    const onDeepLinkClick = vi.fn();
    const unsafeLinks = [
      "javascript:alert(1)",
      "//evil.example/path",
      "/config/bad path",
      "/config\\evil",
      "/config/\x00bad",
      "/config/\u0080bad",
      "",
      null as unknown as string,
    ];
    for (const badLink of unsafeLinks) {
      const root = mountTemplate(
        renderHardwareWiringOverview(
          {
            bindings: [
              {
                role: "heater",
                role_label: "",
                actuator_id: "",
                control_entity_id: "   ",
                control_name: "",
                power_sensor_shared: false,
              },
              {
                role: "",
                role_label: "",
                actuator_id: "",
                control_entity_id: "switch.hum",
                control_name: "",
                power_sensor_entity_id: "sensor.hum_w",
                power_sensor_shared: false,
              },
            ],
            sensors: [
              {
                entity_id: "",
                name: "Blank",
                metric: "temperature",
                placement: "canopy",
                placement_label: "",
              },
              {
                entity_id: "sensor.unknown_place",
                name: "",
                metric: "temperature",
                placement: "weird_placement" as never,
                placement_label: "",
              },
            ],
            subentries: [
              {
                subentry_id: "",
                subentry_type: "",
                subentry_type_label: "",
                title: "",
                entity_ids: "not-array" as unknown as string[],
              },
              {
                subentry_id: "sub_only_id",
                subentry_type: "phase_recipe",
                subentry_type_label: "",
                title: "",
                entity_ids: [],
              },
              {
                subentry_id: "",
                subentry_type: "",
                subentry_type_label: "",
                title: "Unnamed Module",
                entity_ids: "not-array" as unknown as string[],
              },
            ],
            ambiguous_group_count: -5,
            deep_link: badLink,
          },
          { lang: "en", t: tEn, onDeepLinkClick },
        ),
      );
      expect(root.querySelector("[data-wiring-deep-link]")).toBeNull();
      expect(root.querySelectorAll("[data-wiring-binding]")).toHaveLength(1);
      expect(root.querySelector('[data-wiring-binding="switch.hum"]')?.textContent).not.toContain(
        "Shared",
      );
      expect(root.querySelectorAll("[data-wiring-sensor]")).toHaveLength(1);
      expect(
        root.querySelector('[data-wiring-sensor="sensor.unknown_place"] .is-placement-canopy'),
      ).not.toBeNull();
      expect(root.querySelectorAll("[data-wiring-subentry]")).toHaveLength(2);
      expect(root.querySelector('[data-wiring-subentry="Unnamed Module"]')).not.toBeNull();
      expect(root.querySelector("[data-wiring-ambiguous-alert]")).toBeNull();
    }

    // Ambiguous-only payload with non-array fields still renders alert cleanly without counts.
    const ambOnly = mountTemplate(
      renderHardwareWiringOverview(
        {
          bindings: null as unknown as SettingsHardwareWiringSummary["bindings"],
          sensors: null as unknown as SettingsHardwareWiringSummary["sensors"],
          subentries: null as unknown as SettingsHardwareWiringSummary["subentries"],
          ambiguous_group_count: 2.9,
          deep_link: "",
        },
        { lang: "en", t: tEn, onDeepLinkClick },
      ),
    );
    expect(ambOnly.querySelector(".sh-wiring-counts")).toBeNull();
    expect(ambOnly.querySelector("[data-wiring-ambiguous-badge]")?.textContent).toContain(
      "2 ambiguous",
    );
  });
});
