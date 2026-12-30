import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { KrautControlClimateFeature } from "../src/features/climate-feature.ts";
import {
  createLazyFeatureClass,
  FEATURE_LOADERS,
  type LovelaceTileFeatureElement,
  registerAllTileFeatures,
  registerLazyFeature,
} from "../src/features/lazy_features.ts";
import {
  CLIMATE_FEATURE_CONFIG_FORM,
  CLIMATE_FEATURE_STUB_CONFIG,
  FEATURE_METAS,
  featureMeta,
  MODE_FEATURE_CONFIG_FORM,
  MODE_FEATURE_STUB_CONFIG,
  type TileFeatureTagName,
} from "../src/features/meta.ts";
import { KrautControlModeFeature } from "../src/features/mode-feature.ts";
import {
  isKrautControlFeatureSupported,
  resolveGrowboxTileSnapshot,
  resolveTargetEntityId,
} from "../src/features/resolve.ts";
import { attachRovingToolbar, supportsNativeFocusgroup } from "../src/features/roving_toolbar.ts";
import { registerCustomCardFeature } from "../src/registry.ts";
import type {
  CustomCardFeatureRegistration,
  HassEntityRegistryDisplayEntry,
  HassEntityState,
  HomeAssistant,
} from "../src/types.ts";

function makeHass(
  options: {
    lang?: string;
    states?: Record<string, HassEntityState>;
    entities?: Record<string, HassEntityRegistryDisplayEntry>;
    callService?: HomeAssistant["callService"];
  } = {},
): HomeAssistant {
  return {
    language: options.lang ?? "en",
    locale: { language: options.lang ?? "en" },
    states: options.states ?? {},
    entities: options.entities,
    callWS: async <T = unknown>() => ({}) as T,
    callService: options.callService ?? vi.fn(async () => ({})),
  };
}

function makeGrowboxHass(
  overrides: {
    lang?: string;
    operatingMode?: string;
    controllerStatus?: string;
    statusAttrs?: Record<string, unknown>;
    fireShutdown?: string;
    darkLeak?: string;
    phase?: string;
    phaseDay?: string;
    runDay?: string;
    temp?: string;
    tempUnit?: string;
    rh?: string;
    vpd?: string;
    stability?: string;
    inspectionState?: string;
    includeEntities?: boolean;
    includeInspection?: boolean;
    includePause?: boolean;
    includeResume?: boolean;
    callService?: HomeAssistant["callService"];
  } = {},
): HomeAssistant {
  const states: Record<string, HassEntityState> = {
    "climate.flower_tent_climate": {
      entity_id: "climate.flower_tent_climate",
      state: "auto",
      attributes: {
        current_temperature: 24.2,
        current_humidity: 52,
        hvac_modes: ["auto", "off"],
      },
    },
    "select.flower_tent_operating_mode": {
      entity_id: "select.flower_tent_operating_mode",
      state: overrides.operatingMode ?? "autopilot",
      attributes: { options: ["autopilot", "manual", "advisor", "standby"] },
    },
    "select.flower_tent_growth_phase": {
      entity_id: "select.flower_tent_growth_phase",
      state: overrides.phase ?? "early_flower",
    },
    "sensor.flower_tent_controller_status": {
      entity_id: "sensor.flower_tent_controller_status",
      state: overrides.controllerStatus ?? "optimal",
      attributes: {
        operating_mode: overrides.operatingMode ?? "autopilot",
        active_priority: "P4",
        is_lights_on: true,
        maintenance_pause_active: false,
        dark_period_light_leak_guard: false,
        ...overrides.statusAttrs,
      },
    },
    "sensor.flower_tent_canopy_temperature": {
      entity_id: "sensor.flower_tent_canopy_temperature",
      state: overrides.temp ?? "24.2",
      attributes: { unit_of_measurement: overrides.tempUnit ?? "°C" },
    },
    "sensor.flower_tent_canopy_humidity": {
      entity_id: "sensor.flower_tent_canopy_humidity",
      state: overrides.rh ?? "52",
      attributes: { unit_of_measurement: "%" },
    },
    "sensor.flower_tent_leaf_vpd": {
      entity_id: "sensor.flower_tent_leaf_vpd",
      state: overrides.vpd ?? "1.24",
      attributes: { unit_of_measurement: "kPa" },
    },
    "sensor.flower_tent_phase_day": {
      entity_id: "sensor.flower_tent_phase_day",
      state: overrides.phaseDay ?? "14",
    },
    "sensor.flower_tent_run_day": {
      entity_id: "sensor.flower_tent_run_day",
      state: overrides.runDay ?? "42",
    },
    "sensor.flower_tent_stability_score": {
      entity_id: "sensor.flower_tent_stability_score",
      state: overrides.stability ?? "94",
    },
    "binary_sensor.flower_tent_fire_shutdown": {
      entity_id: "binary_sensor.flower_tent_fire_shutdown",
      state: overrides.fireShutdown ?? "off",
    },
    "binary_sensor.flower_tent_dark_period_light_leak": {
      entity_id: "binary_sensor.flower_tent_dark_period_light_leak",
      state: overrides.darkLeak ?? "off",
    },
  };

  if (overrides.includePause !== false) {
    states["button.flower_tent_maintenance_pause"] = {
      entity_id: "button.flower_tent_maintenance_pause",
      state: "unknown",
    };
  }
  if (overrides.includeResume !== false) {
    states["button.flower_tent_resume_autopilot"] = {
      entity_id: "button.flower_tent_resume_autopilot",
      state: "unknown",
    };
  }
  if (overrides.includeInspection !== false) {
    states["button.flower_tent_inspection_light"] = {
      entity_id: "button.flower_tent_inspection_light",
      state: overrides.inspectionState ?? "unknown",
    };
  }

  const entities: Record<string, HassEntityRegistryDisplayEntry> | undefined =
    overrides.includeEntities === false
      ? undefined
      : {
          "climate.flower_tent_climate": {
            entity_id: "climate.flower_tent_climate",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "growbox_climate",
          },
          "select.flower_tent_operating_mode": {
            entity_id: "select.flower_tent_operating_mode",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "operating_mode",
          },
          "select.flower_tent_growth_phase": {
            entity_id: "select.flower_tent_growth_phase",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "growth_phase",
          },
          "sensor.flower_tent_controller_status": {
            entity_id: "sensor.flower_tent_controller_status",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "status",
          },
          "sensor.flower_tent_canopy_temperature": {
            entity_id: "sensor.flower_tent_canopy_temperature",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "canopy_temperature",
          },
          "sensor.flower_tent_canopy_humidity": {
            entity_id: "sensor.flower_tent_canopy_humidity",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "canopy_humidity",
          },
          "sensor.flower_tent_leaf_vpd": {
            entity_id: "sensor.flower_tent_leaf_vpd",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "leaf_vpd",
          },
          "sensor.flower_tent_phase_day": {
            entity_id: "sensor.flower_tent_phase_day",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "phase_day",
          },
          "sensor.flower_tent_run_day": {
            entity_id: "sensor.flower_tent_run_day",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "run_day",
          },
          "sensor.flower_tent_stability_score": {
            entity_id: "sensor.flower_tent_stability_score",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "stability_score",
          },
          ...(overrides.includePause !== false
            ? {
                "button.flower_tent_maintenance_pause": {
                  entity_id: "button.flower_tent_maintenance_pause",
                  platform: "kraut_control",
                  device_id: "dev-tent-1",
                  translation_key: "maintenance_pause",
                },
              }
            : {}),
          ...(overrides.includeResume !== false
            ? {
                "button.flower_tent_resume_autopilot": {
                  entity_id: "button.flower_tent_resume_autopilot",
                  platform: "kraut_control",
                  device_id: "dev-tent-1",
                  translation_key: "resume_autopilot",
                },
              }
            : {}),
          ...(overrides.includeInspection !== false
            ? {
                "button.flower_tent_inspection_light": {
                  entity_id: "button.flower_tent_inspection_light",
                  platform: "kraut_control",
                  device_id: "dev-tent-1",
                  translation_key: "inspection_light",
                },
              }
            : {}),
          "binary_sensor.flower_tent_fire_shutdown": {
            entity_id: "binary_sensor.flower_tent_fire_shutdown",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "fire_shutdown",
          },
          "binary_sensor.flower_tent_dark_period_light_leak": {
            entity_id: "binary_sensor.flower_tent_dark_period_light_leak",
            platform: "kraut_control",
            device_id: "dev-tent-1",
            translation_key: "dark_period_light_leak",
          },
        };

  return makeHass({
    lang: overrides.lang ?? "en",
    states,
    entities,
    callService: overrides.callService,
  });
}

describe("registerCustomCardFeature", () => {
  let savedFeatures: CustomCardFeatureRegistration[] | undefined;

  beforeEach(() => {
    savedFeatures = window.customCardFeatures;
  });

  afterEach(() => {
    window.customCardFeatures = savedFeatures;
  });

  it("no-ops in SSR environments without window and ignores blank types", () => {
    vi.stubGlobal("window", undefined);
    expect(() =>
      registerCustomCardFeature({ type: "kc-ssr-feature", name: "SSR Feature" }),
    ).not.toThrow();

    vi.stubGlobal("window", null);
    expect(() =>
      registerCustomCardFeature({ type: "kc-ssr-feature", name: "SSR Feature" }),
    ).not.toThrow();

    vi.unstubAllGlobals();
    const initial: CustomCardFeatureRegistration[] = [];
    window.customCardFeatures = initial;
    registerCustomCardFeature({ type: "", name: "Empty" });
    registerCustomCardFeature({ type: "   ", name: "Blank" });
    expect(window.customCardFeatures).toBe(initial);
    expect(window.customCardFeatures).toHaveLength(0);
  });

  it("recovers from corrupt non-array globals, deduplicates by type, and preserves bilingual getters", () => {
    const winRecord = window as unknown as { customCardFeatures?: unknown };
    let german = false;
    const dynamicFeature = Object.defineProperty(
      { type: "kc-dynamic-feature", configurable: true } as CustomCardFeatureRegistration,
      "name",
      {
        enumerable: true,
        configurable: true,
        get: () => (german ? "Deutsch" : "English"),
      },
    );

    for (const corrupt of [undefined, null, {}, "broken", 99]) {
      winRecord.customCardFeatures = corrupt;
      registerCustomCardFeature(dynamicFeature);
      expect(Array.isArray(window.customCardFeatures)).toBe(true);
      expect(window.customCardFeatures).toHaveLength(1);
    }

    expect(window.customCardFeatures?.[0]?.name).toBe("English");
    german = true;
    expect(window.customCardFeatures?.[0]?.name).toBe("Deutsch");

    // Pre-existing duplicates are pruned while preserving the first occurrence and unrelated entries.
    const other: CustomCardFeatureRegistration = { type: "third-party-feature", name: "Other" };
    const dup1: CustomCardFeatureRegistration = { type: "kc-dynamic-feature", name: "First" };
    const dup2: CustomCardFeatureRegistration = { type: "kc-dynamic-feature", name: "Dup" };
    window.customCardFeatures = [other, dup1, dup2];
    registerCustomCardFeature({ type: "kc-dynamic-feature", name: "Incoming" });
    expect(window.customCardFeatures).toEqual([other, dup1]);
  });
});

describe("window.customCardFeatures registration & metadata", () => {
  it("registers both KrautControl tile features with dynamic bilingual names and valid forms", () => {
    const features = window.customCardFeatures ?? [];
    const modeEntry = features.find((f) => f.type === "kraut-control-mode-feature");
    const climateEntry = features.find((f) => f.type === "kraut-control-climate-feature");
    expect(modeEntry).toBeDefined();
    expect(climateEntry).toBeDefined();
    expect(modeEntry?.configurable).toBe(true);
    expect(climateEntry?.configurable).toBe(true);
    expect(modeEntry?.isSupported).toBe(isKrautControlFeatureSupported);
    expect(climateEntry?.isSupported).toBe(isKrautControlFeatureSupported);

    document.documentElement.lang = "en";
    expect(modeEntry?.name).toBe("KrautControl: Mode & Tending");
    expect(climateEntry?.name).toBe("KrautControl: Live Climate");

    const modeForm = MODE_FEATURE_CONFIG_FORM() as {
      schema: Array<{ name: string }>;
      computeLabel: (s: { name: string }) => string;
    };
    const climateForm = CLIMATE_FEATURE_CONFIG_FORM() as {
      schema: Array<{ name: string }>;
      computeLabel: (s: { name: string }) => string;
    };
    expect(modeForm.schema.map((s) => s.name)).toEqual(["show_modes", "show_actions"]);
    expect(climateForm.schema.map((s) => s.name)).toEqual([
      "show_vpd",
      "show_phase",
      "show_stability",
    ]);
    expect(modeForm.computeLabel({ name: "show_modes" })).toBe("Show operating modes");
    expect(modeForm.computeLabel({ name: "unknown_field" })).toBe("unknown_field");
    expect(climateForm.computeLabel({ name: "show_vpd" })).toBe("Show Leaf VPD");

    document.documentElement.lang = "de";
    expect(modeEntry?.name).toBe("KrautControl: Modus & Pflege");
    expect(climateEntry?.name).toBe("KrautControl: Live-Klima");
    expect(modeForm.computeLabel({ name: "show_actions" })).toContain("Pflege-Aktionen");
    expect(climateForm.computeLabel({ name: "show_stability" })).toBe("Klimastabilität anzeigen");
    expect(climateForm.computeLabel({ name: "unknown_field" })).toBe("unknown_field");

    expect(KrautControlModeFeature.getStubConfig()).toEqual(MODE_FEATURE_STUB_CONFIG());
    expect(KrautControlClimateFeature.getStubConfig()).toEqual(CLIMATE_FEATURE_STUB_CONFIG());
    expect(KrautControlModeFeature.getConfigForm()).toHaveProperty("schema");
    expect(KrautControlClimateFeature.getConfigForm()).toHaveProperty("schema");

    expect(FEATURE_METAS).toHaveLength(2);
    expect(() => featureMeta("kraut-control-unknown" as TileFeatureTagName)).toThrow(
      /Unknown KrautControl Tile Card feature/,
    );
  });
});

describe("isKrautControlFeatureSupported & resolveGrowboxTileSnapshot", () => {
  it("matches KrautControl entities via hass.entities and fallback heuristics, rejecting foreign entities", () => {
    const regHass = makeGrowboxHass({ includeEntities: true });
    expect(
      isKrautControlFeatureSupported(regHass, { entity_id: "climate.flower_tent_climate" }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(regHass, {
        entity_id: "sensor.flower_tent_controller_status",
      }),
    ).toBe(true);

    const foreignHass = makeHass({
      entities: {
        "light.kitchen": { entity_id: "light.kitchen", platform: "hue", device_id: "dev-hue" },
      },
      states: {
        "light.kitchen": { entity_id: "light.kitchen", state: "on" },
        "climate.living_room_thermostat": {
          entity_id: "climate.living_room_thermostat",
          state: "heat",
          attributes: { hvac_modes: ["heat", "off"] },
        },
        "sensor.outdoor_temp": { entity_id: "sensor.outdoor_temp", state: "12.4" },
      },
    });
    expect(isKrautControlFeatureSupported(foreignHass, { entity_id: "light.kitchen" })).toBe(false);
    expect(
      isKrautControlFeatureSupported(foreignHass, { entity_id: "climate.living_room_thermostat" }),
    ).toBe(false);
    expect(isKrautControlFeatureSupported(foreignHass, { entity_id: "sensor.outdoor_temp" })).toBe(
      false,
    );
    expect(isKrautControlFeatureSupported(foreignHass, {})).toBe(false);
    expect(isKrautControlFeatureSupported(foreignHass, { entity_id: "   " })).toBe(false);
    expect(isKrautControlFeatureSupported(undefined, { entity_id: "climate.x" })).toBe(false);
    expect(
      isKrautControlFeatureSupported(makeHass({ states: {} }), { entity_id: "sensor.missing" }),
    ).toBe(false);

    // Fallback without `hass.entities`
    const fallbackHass = makeGrowboxHass({ includeEntities: false });
    expect(
      isKrautControlFeatureSupported(fallbackHass, { entity_id: "climate.flower_tent_climate" }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(fallbackHass, {
        entity_id: "select.flower_tent_operating_mode",
      }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(fallbackHass, {
        entity_id: "sensor.flower_tent_controller_status",
      }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(fallbackHass, {
        entity_id: "sensor.flower_tent_canopy_temperature",
      }),
    ).toBe(true);

    // Fallback status options / attributes heuristics and sibling checks
    const altHass = makeHass({
      states: {
        "sensor.veg_status": {
          entity_id: "sensor.veg_status",
          state: "unknown",
          attributes: { options: ["optimal", "standby"] },
        },
        "sensor.clone_status": {
          entity_id: "sensor.clone_status",
          state: "unknown",
          attributes: { operating_mode: "autopilot", active_priority: "P4" },
        },
        "sensor.clone_leaf_vpd": { entity_id: "sensor.clone_leaf_vpd", state: "0.9" },
        "sensor.only_temp_canopy_temperature": {
          entity_id: "sensor.only_temp_canopy_temperature",
          state: "22.0",
        },
        "sensor.only_temp_leaf_vpd": { entity_id: "sensor.only_temp_leaf_vpd", state: "1.0" },
        "sensor.only_mode_run_plan": { entity_id: "sensor.only_mode_run_plan", state: "on" },
        "select.only_mode_operating_mode": {
          entity_id: "select.only_mode_operating_mode",
          state: "autopilot",
          attributes: { options: ["autopilot", "standby"] },
        },
        "sensor.only_ctrl_leaf_vpd": { entity_id: "sensor.only_ctrl_leaf_vpd", state: "1.0" },
        "sensor.only_ctrl_controller_status": {
          entity_id: "sensor.only_ctrl_controller_status",
          state: "optimal",
        },
        "climate.no_attrs_climate": {
          entity_id: "climate.no_attrs_climate",
          state: "auto",
          attributes: {},
        },
        nodot: { entity_id: "nodot", state: "on" },
        "sensor._climate": { entity_id: "sensor._climate", state: "on" },
      },
    });
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "sensor.veg_status" })).toBe(true);
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "sensor.clone_status" })).toBe(
      true,
    );
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "sensor.clone_leaf_vpd" })).toBe(
      true,
    );
    expect(
      isKrautControlFeatureSupported(altHass, { entity_id: "sensor.only_temp_leaf_vpd" }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(altHass, { entity_id: "sensor.only_mode_run_plan" }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(altHass, { entity_id: "sensor.only_ctrl_leaf_vpd" }),
    ).toBe(true);
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "climate.no_attrs_climate" })).toBe(
      false,
    );
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "nodot" })).toBe(false);
    expect(isKrautControlFeatureSupported(altHass, { entity_id: "sensor._climate" })).toBe(false);
  });

  it("resolves snapshot via device_id registry, prefix fallback, and cold-boot/missing entities", () => {
    const regHass = makeGrowboxHass({ includeEntities: true });
    const snap = resolveGrowboxTileSnapshot(regHass, "climate.flower_tent_climate");
    expect(snap.operatingMode).toBe("autopilot");
    expect(snap.controllerStatus).toBe("optimal");
    expect(snap.tempC).toBe(24.2);
    expect(snap.tempUnit).toBe("°C");
    expect(snap.rhPct).toBe(52);
    expect(snap.leafVpdKpa).toBe(1.24);
    expect(snap.phase).toBe("early_flower");
    expect(snap.phaseDay).toBe(14);
    expect(snap.runDay).toBe(42);
    expect(snap.stabilityPct).toBe(94);
    expect(snap.hasInspectionLight).toBe(true);
    expect(snap.isFireShutdown).toBe(false);
    expect(snap.isFloweringDarkGuard).toBe(false);

    // Prefix fallback when `hass.entities` is absent
    const fallbackHass = makeGrowboxHass({ includeEntities: false });
    const snapFallback = resolveGrowboxTileSnapshot(
      fallbackHass,
      "sensor.flower_tent_controller_status",
    );
    expect(snapFallback.operatingModeEntityId).toBe("select.flower_tent_operating_mode");
    expect(snapFallback.tempC).toBe(24.2);
    expect(snapFallback.rhPct).toBe(52);

    // Climate attributes fallback when canopy sensors are unavailable
    const climateFallbackHass = makeGrowboxHass({
      includeEntities: false,
      temp: "unavailable",
      rh: "unknown",
      vpd: "unavailable",
      phase: "unavailable",
      phaseDay: "unavailable",
      runDay: "unavailable",
      stability: "unavailable",
      inspectionState: "unavailable",
    });
    const snapClimateFallback = resolveGrowboxTileSnapshot(
      climateFallbackHass,
      "climate.flower_tent_climate",
    );
    expect(snapClimateFallback.tempC).toBe(24.2);
    expect(snapClimateFallback.rhPct).toBe(52);
    expect(snapClimateFallback.leafVpdKpa).toBeNull();
    expect(snapClimateFallback.phase).toBeNull();
    expect(snapClimateFallback.phaseDay).toBeNull();
    expect(snapClimateFallback.runDay).toBeNull();
    expect(snapClimateFallback.stabilityPct).toBeNull();
    expect(snapClimateFallback.hasInspectionLight).toBe(false);

    // Registry edge cases (non-KC entries, blank translation_key, duplicate keys, missing entity_id field)
    const edgeHass = makeHass({
      entities: {
        "climate.tent_a_climate": {
          platform: "kraut_control",
          device_id: "dev-a",
          translation_key: "growbox_climate",
        },
        "select.tent_a_operating_mode": {
          platform: "kraut_control",
          device_id: "dev-a",
          translation_key: "operating_mode",
        },
        "select.tent_a_operating_mode_dup": {
          platform: "kraut_control",
          device_id: "dev-a",
          translation_key: "operating_mode",
        },
        "sensor.tent_a_blank_key": {
          platform: "kraut_control",
          device_id: "dev-a",
          translation_key: "   ",
        },
        "sensor.other_device": {
          platform: "hue",
          device_id: "dev-b",
          translation_key: "status",
        },
      },
      states: {
        "select.tent_a_operating_mode": {
          entity_id: "select.tent_a_operating_mode",
          state: "invalid_mode",
        },
      },
    });
    const edgeSnap = resolveGrowboxTileSnapshot(edgeHass, "climate.tent_a_climate");
    expect(edgeSnap.operatingModeEntityId).toBe("select.tent_a_operating_mode");
    expect(edgeSnap.operatingMode).toBeNull();

    // Cold boot / null target / malformed entity IDs / non-finite climate attrs
    const emptySnap = resolveGrowboxTileSnapshot(undefined, null);
    expect(emptySnap.targetEntityId).toBeNull();
    expect(emptySnap.operatingMode).toBeNull();
    expect(emptySnap.tempC).toBeNull();

    const weirdSnap = resolveGrowboxTileSnapshot(
      makeHass({
        states: {
          "climate.weird_climate": {
            entity_id: "climate.weird_climate",
            state: "auto",
            attributes: { current_temperature: Number.NaN, current_humidity: "   " },
          },
          "sensor.": { entity_id: "sensor.", state: "1" },
        },
      }),
      "climate.weird_climate",
    );
    expect(weirdSnap.tempC).toBeNull();
    expect(weirdSnap.rhPct).toBeNull();
    expect(
      resolveGrowboxTileSnapshot(makeHass({ states: {} }), "sensor.").operatingMode,
    ).toBeNull();
    expect(resolveGrowboxTileSnapshot(makeHass({ states: {} }), "nodot").operatingMode).toBeNull();
    expect(
      resolveGrowboxTileSnapshot({ callWS: async () => ({}) as never }, "climate.a_climate").tempC,
    ).toBeNull();

    expect(
      resolveTargetEntityId({ entity_id: "climate.a" }, { entity_id: "climate.b", state: "auto" }),
    ).toBe("climate.a");
    expect(resolveTargetEntityId(null, { entity_id: "climate.b", state: "auto" })).toBe(
      "climate.b",
    );
    expect(resolveTargetEntityId(null, null)).toBeNull();
  });
});

describe("kraut-control-mode-feature", () => {
  it("switches operating modes, toggles pause/resume & inspection light, and announces feedback", async () => {
    const callService = vi.fn(async () => ({}));
    const el = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    el.setConfig({ show_modes: true, show_actions: true });
    el.context = { entity_id: "climate.flower_tent_climate" };
    el.hass = makeGrowboxHass({ operatingMode: "autopilot", callService });
    document.body.appendChild(el);
    await el.updateComplete;

    const toolbar = el.shadowRoot?.querySelector<HTMLElement>('[role="toolbar"]');
    expect(toolbar).not.toBeNull();
    expect(toolbar?.getAttribute("focusgroup")).toBe("toolbar wrap");
    expect(el.shadowRoot?.querySelector('[role="separator"]')).not.toBeNull();

    const autopilotBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="autopilot"]');
    const manualBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="manual"]');
    const pauseBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="pause"]');
    const lightBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="inspection-light"]',
    );
    const statusRegion = el.shadowRoot?.querySelector<HTMLElement>('[role="status"]');

    expect(autopilotBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(manualBtn?.getAttribute("aria-pressed")).toBe("false");
    // One-shot actions MUST NOT carry aria-pressed.
    expect(pauseBtn?.hasAttribute("aria-pressed")).toBe(false);
    expect(lightBtn?.hasAttribute("aria-pressed")).toBe(false);
    // Live region sits outside role="toolbar".
    expect(statusRegion).not.toBeNull();
    expect(toolbar?.contains(statusRegion as Node)).toBe(false);

    manualBtn?.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    expect(callService).toHaveBeenCalledWith("select", "select_option", {
      entity_id: "select.flower_tent_operating_mode",
      option: "manual",
    });
    expect(statusRegion?.textContent).toBe("Operating mode set to Manual");

    pauseBtn?.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    expect(callService).toHaveBeenCalledWith("button", "press", {
      entity_id: "button.flower_tent_maintenance_pause",
    });
    expect(statusRegion?.textContent).toBe("Maintenance pause started");

    lightBtn?.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    expect(callService).toHaveBeenCalledWith("button", "press", {
      entity_id: "button.flower_tent_inspection_light",
    });
    expect(statusRegion?.textContent).toBe("Inspection light turned on");

    // Switch to paused state -> shows Resume button calling resume_autopilot.
    el.hass = makeGrowboxHass({
      controllerStatus: "paused_tending",
      statusAttrs: { maintenance_pause_active: true },
      callService,
    });
    await el.updateComplete;
    const resumeBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="resume"]');
    expect(resumeBtn?.textContent?.trim()).toBe("Resume");
    expect(resumeBtn?.hasAttribute("aria-pressed")).toBe(false);
    resumeBtn?.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    expect(callService).toHaveBeenCalledWith("button", "press", {
      entity_id: "button.flower_tent_resume_autopilot",
    });
    expect(statusRegion?.textContent).toBe("Autopilot resumed");
  });

  it("enforces P0 fire shutdown lockout, flowering dark-period & advisor locks, and announces errors", async () => {
    const callService = vi.fn(async () => ({}));
    const el = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    el.setConfig({});
    el.context = { entity_id: "climate.flower_tent_climate" };
    el.hass = makeGrowboxHass({
      fireShutdown: "on",
      controllerStatus: "emergency_fire_shutdown",
      callService,
    });
    document.body.appendChild(el);
    await el.updateComplete;

    const alert = el.shadowRoot?.querySelector<HTMLElement>('[role="alert"]');
    expect(alert?.textContent).toContain("P0");
    expect(alert?.textContent).toContain("Fire shutdown active");

    const buttons = Array.from(el.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    for (const btn of buttons) {
      expect(btn.getAttribute("aria-disabled")).toBe("true");
      expect(btn.disabled).toBe(false);
      btn.click();
    }
    await el.updateComplete;
    expect(callService).not.toHaveBeenCalled();

    // Flowering dark-period lockout blocks inspection light only, with explanatory title.
    el.hass = makeGrowboxHass({
      phase: "early_flower",
      statusAttrs: { is_lights_on: false, dark_period_light_leak_guard: true },
      callService,
    });
    await el.updateComplete;
    const lightBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="inspection-light"]',
    );
    expect(lightBtn?.getAttribute("aria-disabled")).toBe("true");
    expect(lightBtn?.getAttribute("title")).toContain("flowering dark period");
    const lockedToasts: string[] = [];
    const onToast = (ev: Event): void => {
      lockedToasts.push((ev as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("hass-notification", onToast);
    lightBtn?.click();
    await el.updateComplete;
    window.removeEventListener("hass-notification", onToast);
    expect(callService).not.toHaveBeenCalled();
    expect(lockedToasts).toEqual(["Blocked during flowering dark period"]);
    expect(el.shadowRoot?.querySelector('[role="status"]')?.textContent).toBe(
      "Blocked during flowering dark period",
    );

    // Advisor mode blocks BOTH pause and inspection light with advisor tooltip.
    el.hass = makeGrowboxHass({
      operatingMode: "advisor",
      controllerStatus: "advisor_observing",
      callService,
    });
    await el.updateComplete;
    const pauseBtnAdvisor =
      el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="pause"]');
    expect(pauseBtnAdvisor?.getAttribute("aria-disabled")).toBe("true");
    expect(pauseBtnAdvisor?.getAttribute("title")).toContain("Advisor");
    expect(lightBtn?.getAttribute("aria-disabled")).toBe("true");
    expect(lightBtn?.getAttribute("title")).toContain("Advisor");

    // Service error is announced cleanly in role="status", fires hass-notification toast, and German labels render.
    const failingCall = vi.fn(async () => {
      throw { code: "unauthorized", message: "Admin only" };
    });
    el.hass = makeGrowboxHass({ lang: "de", callService: failingCall });
    await el.updateComplete;
    const manualBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="manual"]');
    expect(manualBtn?.textContent?.trim()).toBe("Manuell");
    const errorToasts: string[] = [];
    const onErrToast = (ev: Event): void => {
      errorToasts.push((ev as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("hass-notification", onErrToast);
    manualBtn?.click();
    await el.updateComplete;
    await Promise.resolve();
    await el.updateComplete;
    window.removeEventListener("hass-notification", onErrToast);
    const statusRegion = el.shadowRoot?.querySelector<HTMLElement>('[role="status"]');
    expect(statusRegion?.textContent).toContain("Admin only");
    expect(errorToasts.some((m) => m.includes("Admin only"))).toBe(true);

    // Missing callService reports localized error cleanly without throwing.
    const noServiceHass = makeGrowboxHass({ lang: "de" });
    el.hass = { ...noServiceHass, callService: undefined };
    await el.updateComplete;
    manualBtn?.click();
    await el.updateComplete;
    expect(statusRegion?.textContent).toBe("Home-Assistant-Dienstaufruf nicht verfügbar");
  });

  it("supports legacy stateObj setter, show_modes/show_actions toggles, and keyboard roving tabindex (LTR & RTL)", async () => {
    const el = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    el.setConfig({ show_modes: true, show_actions: true });
    el.stateObj = {
      entity_id: "climate.flower_tent_climate",
      state: "auto",
    };
    el.hass = makeGrowboxHass({ operatingMode: "manual" });
    document.body.appendChild(el);
    await el.updateComplete;

    const buttons = Array.from(el.shadowRoot?.querySelectorAll<HTMLButtonElement>("button") ?? []);
    expect(buttons[1]?.tabIndex).toBe(0);
    expect(buttons[0]?.tabIndex).toBe(-1);

    // ArrowRight moves forward, End jumps to last, Home jumps to first, ArrowLeft wraps backward.
    buttons[1].focus();
    buttons[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(buttons[2].tabIndex).toBe(0);
    buttons[2].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(buttons[buttons.length - 1].tabIndex).toBe(0);
    buttons[buttons.length - 1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Home", bubbles: true }),
    );
    expect(buttons[0].tabIndex).toBe(0);
    buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(buttons[buttons.length - 1].tabIndex).toBe(0);
    // Unrelated key does nothing.
    buttons[buttons.length - 1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true }),
    );
    expect(buttons[buttons.length - 1].tabIndex).toBe(0);

    // RTL reverses ArrowRight / ArrowLeft direction.
    const toolbar = el.shadowRoot?.querySelector<HTMLElement>('[role="toolbar"]');
    toolbar?.setAttribute("dir", "rtl");
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      direction: "rtl",
    } as CSSStyleDeclaration);
    buttons[0].focus();
    buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(buttons[buttons.length - 1].tabIndex).toBe(0);
    buttons[buttons.length - 1].dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }),
    );
    expect(buttons[0].tabIndex).toBe(0);
    vi.restoreAllMocks();

    // Hiding both groups unmounts the toolbar cleanly while keeping role="status".
    el.setConfig({ show_modes: false, show_actions: false });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[role="toolbar"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('[role="status"]')).not.toBeNull();

    // Modes-only and actions-only combinations (no separator when only one group renders).
    el.setConfig({ show_modes: true, show_actions: false });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[role="separator"]')).toBeNull();
    expect(el.shadowRoot?.querySelectorAll('[role="group"]')).toHaveLength(1);

    el.setConfig({ show_modes: false, show_actions: true });
    el.hass = makeGrowboxHass({
      includePause: false,
      includeResume: false,
      includeInspection: true,
    });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-action="pause"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('[data-action="inspection-light"]')).not.toBeNull();

    // Paused state without resume entity falls back to pause button cleanly.
    el.hass = makeGrowboxHass({
      controllerStatus: "paused_maintenance",
      includePause: true,
      includeResume: false,
      includeInspection: false,
    });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-action="pause"]')).not.toBeNull();
    expect(el.shadowRoot?.querySelector('[data-action="inspection-light"]')).toBeNull();

    // Concurrent clicks while a service call is in-flight are ignored cleanly.
    let resolveCall!: () => void;
    const slowCall = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCall = resolve;
        }),
    );
    el.setConfig({ show_modes: true, show_actions: true });
    el.hass = makeGrowboxHass({ callService: slowCall });
    await el.updateComplete;
    const modeBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="standby"]');
    modeBtn?.click();
    await el.updateComplete;
    modeBtn?.click();
    expect(slowCall).toHaveBeenCalledTimes(1);
    resolveCall();
    await Promise.resolve();
    await el.updateComplete;
  });

  it("handles empty toolbar, non-button events, and dir=rtl attribute fallback in attachRovingToolbar", () => {
    const emptyToolbar = document.createElement("div");
    const span = document.createElement("span");
    emptyToolbar.appendChild(span);
    document.body.appendChild(emptyToolbar);
    const emptyHandle = attachRovingToolbar(emptyToolbar);
    span.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    span.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    emptyHandle.sync();
    emptyHandle.destroy();

    const rtlWrap = document.createElement("div");
    rtlWrap.setAttribute("dir", "rtl");
    const tb = document.createElement("div");
    const b1 = document.createElement("button");
    const b2 = document.createElement("button");
    const label = document.createElement("span");
    tb.append(b1, b2, label);
    rtlWrap.appendChild(tb);
    document.body.appendChild(rtlWrap);

    const handle = attachRovingToolbar(tb);
    expect(b1.tabIndex).toBe(0);
    expect(b2.tabIndex).toBe(-1);

    // Non-button keydown and focusin inside populated toolbar are ignored.
    label.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    label.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(b1.tabIndex).toBe(0);

    // Fallback to ancestor `[dir="rtl"]` when computed style returns empty direction.
    vi.spyOn(globalThis, "getComputedStyle").mockReturnValue({
      direction: "",
    } as CSSStyleDeclaration);
    b1.focus();
    b1.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(b2.tabIndex).toBe(0);
    // Sync preserves already-focused button.
    b2.focus();
    handle.sync();
    expect(b2.tabIndex).toBe(0);
    handle.destroy();
    vi.restoreAllMocks();
  });

  it("skips roving tabindex fallback when native focusGroup is present on HTMLElement.prototype", () => {
    const toolbar = document.createElement("div");
    const b1 = document.createElement("button");
    const b2 = document.createElement("button");
    toolbar.append(b1, b2);
    document.body.appendChild(toolbar);

    Object.defineProperty(HTMLElement.prototype, "focusGroup", {
      value: "toolbar wrap",
      configurable: true,
    });
    try {
      expect(supportsNativeFocusgroup()).toBe(true);
      const handle = attachRovingToolbar(toolbar);
      expect(b1.getAttribute("tabindex")).toBeNull();
      expect(b2.getAttribute("tabindex")).toBeNull();
      handle.sync();
      handle.destroy();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "focusGroup");
    }
    expect(supportsNativeFocusgroup()).toBe(false);
  });
});

describe("kraut-control-climate-feature", () => {
  it("renders Temp/RH/VPD/Phase/Stability in EN & DE, honors config flags, and degrades cleanly", async () => {
    const el = document.createElement(
      "kraut-control-climate-feature",
    ) as KrautControlClimateFeature;
    el.setConfig({ show_vpd: true, show_phase: true, show_stability: true });
    el.context = { entity_id: "climate.flower_tent_climate" };
    el.hass = makeGrowboxHass({ lang: "en" });
    document.body.appendChild(el);
    await el.updateComplete;

    expect(el.shadowRoot?.querySelectorAll("button")).toHaveLength(0);
    expect(el.shadowRoot?.querySelector('[data-metric="temp"]')?.textContent).toContain("24.2");
    expect(el.shadowRoot?.querySelector('[data-metric="rh"]')?.textContent).toContain("52%");
    expect(el.shadowRoot?.querySelector('[data-metric="vpd"]')?.textContent).toContain("1.24");
    expect(el.shadowRoot?.querySelector('[data-metric="phase"]')?.textContent).toContain(
      "Early Flower · D14",
    );
    expect(el.shadowRoot?.querySelector('[data-metric="stability"]')?.textContent).toContain("94%");

    // German localization & legacy stateObj fallback ("rF", NOT "RLF")
    el.context = null;
    el.stateObj = { entity_id: "climate.flower_tent_climate", state: "auto" };
    el.hass = makeGrowboxHass({ lang: "de", phase: "late_veg", phaseDay: "unavailable" });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-metric="temp"]')?.textContent).toContain("24,2");
    const rhPillText = el.shadowRoot?.querySelector('[data-metric="rh"]')?.textContent ?? "";
    expect(rhPillText).toContain("rF");
    expect(rhPillText).not.toContain("RLF");
    expect(rhPillText).toContain("52\u00a0%");
    expect(el.shadowRoot?.querySelector('[data-metric="vpd"]')?.textContent).toContain("1,24");
    expect(el.shadowRoot?.querySelector('[data-metric="phase"]')?.textContent).toContain(
      "Späte Vegi",
    );
    expect(el.shadowRoot?.querySelector('[data-metric="stability"]')?.textContent).toContain(
      "Stabilität",
    );

    // Custom recipe select state ("recipe:<id>") prefers statusAttrs.active_phase for localized display
    el.context = { entity_id: "climate.flower_tent_climate" };
    el.hass = makeGrowboxHass({
      lang: "de",
      phase: "recipe:my_autoflower_recipe",
      statusAttrs: { active_phase: "early_flower" },
      phaseDay: "9",
    });
    await el.updateComplete;
    const recipePhaseText =
      el.shadowRoot?.querySelector('[data-metric="phase"]')?.textContent ?? "";
    expect(recipePhaseText).toContain("Frühe Blüte · T9");
    expect(recipePhaseText).not.toContain("recipe:");

    // Unknown phase string falls back verbatim without crashing.
    el.hass = makeGrowboxHass({ lang: "en", phase: "custom_stage", phaseDay: "unavailable" });
    el.context = { entity_id: "climate.flower_tent_climate" };
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-metric="phase"]')?.textContent).toContain(
      "custom_stage",
    );

    // Toggle flags off
    el.setConfig({ show_vpd: false, show_phase: false, show_stability: false });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-metric="vpd"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('[data-metric="phase"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('[data-metric="stability"]')).toBeNull();

    // Unavailable / cold-boot sensors degrade cleanly to em-dash
    el.setConfig({ show_vpd: true, show_phase: true, show_stability: true });
    el.stateObj = null;
    el.hass = makeHass({ lang: "en", states: {} });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-metric="temp"]')?.textContent).toContain("—");
    expect(el.shadowRoot?.querySelector('[data-metric="rh"]')?.textContent).toContain("—");
    expect(el.shadowRoot?.querySelector('[data-metric="vpd"]')?.textContent).toContain("—");
    expect(el.shadowRoot?.querySelector('[data-metric="phase"]')).toBeNull();
    expect(el.shadowRoot?.querySelector('[data-metric="stability"]')?.textContent).toContain("—");
  });
});

describe("lazy tile feature wrappers", () => {
  it("lazily mounts inner implementation and forwards setConfig, context, stateObj, and hass", async () => {
    const tagName = "kc-test-lazy-tile-feature";
    const calls: string[] = [];
    class FakeInnerFeature extends HTMLElement {
      private _hass?: HomeAssistant | null;
      private _context?: { readonly entity_id?: string } | null;
      private _stateObj?: HassEntityState | null;
      setConfig(cfg: Record<string, unknown>): void {
        calls.push(`config:${JSON.stringify(cfg)}`);
      }
      set hass(v: HomeAssistant | null | undefined) {
        this._hass = v;
        calls.push(`hass:${v?.language ?? "none"}`);
      }
      get hass(): HomeAssistant | null | undefined {
        return this._hass;
      }
      set context(v: { readonly entity_id?: string } | null | undefined) {
        this._context = v;
        calls.push(`context:${v?.entity_id ?? "none"}`);
      }
      get context(): { readonly entity_id?: string } | null | undefined {
        return this._context;
      }
      set stateObj(v: HassEntityState | null | undefined) {
        this._stateObj = v;
        calls.push(`stateObj:${v?.entity_id ?? "none"}`);
      }
      get stateObj(): HassEntityState | null | undefined {
        return this._stateObj;
      }
    }

    const load = vi.fn(async () => FakeInnerFeature);
    const LazyCtor = createLazyFeatureClass({
      tagName: tagName as TileFeatureTagName,
      feature: { type: tagName, name: "Test Lazy Feature", configurable: true },
      stubConfig: () => ({ type: `custom:${tagName}` }),
      configForm: () => ({ schema: [] }),
      load,
    });
    expect(LazyCtor.getStubConfig()).toEqual({ type: `custom:${tagName}` });
    expect(LazyCtor.getConfigForm()).toEqual({ schema: [] });

    customElements.define(tagName, LazyCtor);
    const shell = document.createElement(tagName) as LovelaceTileFeatureElement;
    shell.setConfig({ show_modes: true });
    shell.context = { entity_id: "climate.tent_climate" };
    shell.stateObj = { entity_id: "climate.tent_climate", state: "auto" };
    shell.hass = makeHass({ lang: "en" });
    expect(shell.context?.entity_id).toBe("climate.tent_climate");
    expect(shell.stateObj?.entity_id).toBe("climate.tent_climate");
    expect(shell.hass?.language).toBe("en");

    document.body.appendChild(shell);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(load).toHaveBeenCalledTimes(1);
    expect(shell.style.display).toBe("block");
    expect(calls).toEqual([
      'config:{"show_modes":true}',
      "context:climate.tent_climate",
      "stateObj:climate.tent_climate",
      "hass:en",
    ]);

    // Subsequent mutations delegate directly to the mounted inner element.
    shell.setConfig({ show_modes: false });
    shell.context = { entity_id: "climate.tent2_climate" };
    shell.stateObj = { entity_id: "climate.tent2_climate", state: "off" };
    shell.hass = makeHass({ lang: "de" });
    expect(shell.context?.entity_id).toBe("climate.tent2_climate");
    expect(shell.stateObj?.entity_id).toBe("climate.tent2_climate");
    expect(shell.hass?.language).toBe("de");

    shell.remove();
  });

  it("handles concurrent loads, cached impls, disconnect during load, FEATURE_LOADERS, and idempotency", async () => {
    const sharedTag = "kc-test-lazy-shared-feature";
    let resolveCtor!: (ctor: CustomElementConstructor) => void;
    class SharedInner extends HTMLElement {
      setConfig(_cfg: Record<string, unknown>): void {}
    }
    const deferredLoad = vi.fn(
      () =>
        new Promise<CustomElementConstructor>((resolve) => {
          resolveCtor = resolve;
        }),
    );
    const SharedCtor = createLazyFeatureClass({
      tagName: sharedTag as TileFeatureTagName,
      feature: { type: sharedTag, name: "Shared Feature" },
      stubConfig: () => ({}),
      configForm: () => ({}),
      load: deferredLoad,
    });
    customElements.define(sharedTag, SharedCtor);

    const inst1 = document.createElement(sharedTag) as LovelaceTileFeatureElement;
    const inst2 = document.createElement(sharedTag) as LovelaceTileFeatureElement;
    const inst3 = document.createElement(sharedTag) as LovelaceTileFeatureElement;
    document.body.append(inst1, inst2, inst3);
    // Disconnect inst3 before the chunk resolves to exercise stale-generation guard.
    inst3.remove();
    // Both connected instances share a single pendingLoad promise.
    expect(deferredLoad).toHaveBeenCalledTimes(1);
    resolveCtor(SharedInner);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(inst1.childElementCount).toBe(1);
    expect(inst2.childElementCount).toBe(1);
    expect(inst3.childElementCount).toBe(0);

    // Subsequent instance hits already-registered implTag fast path immediately.
    const inst4 = document.createElement(sharedTag) as LovelaceTileFeatureElement;
    document.body.appendChild(inst4);
    await Promise.resolve();
    await Promise.resolve();
    expect(deferredLoad).toHaveBeenCalledTimes(1);
    expect(inst4.childElementCount).toBe(1);

    const badTag = "kc-test-lazy-bad-feature";
    let badLoadAttempts = 0;
    const BadCtor = createLazyFeatureClass({
      tagName: badTag as TileFeatureTagName,
      feature: { type: badTag, name: "Bad Feature" },
      stubConfig: () => ({}),
      configForm: () => ({}),
      load: async () => {
        badLoadAttempts += 1;
        return "not-a-ctor" as unknown as CustomElementConstructor;
      },
    });
    customElements.define(badTag, BadCtor);

    let nowMs = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => nowMs);
    try {
      const badEl = document.createElement(badTag) as LovelaceTileFeatureElement;
      document.body.appendChild(badEl);
      await Promise.resolve();
      await Promise.resolve();
      expect(badEl.childElementCount).toBe(0);
      expect(badLoadAttempts).toBe(1);

      // Frequent `hass` ticks inside the 15s retry cooldown do NOT spam chunk imports.
      badEl.hass = makeHass();
      nowMs += 5_000;
      badEl.hass = makeHass();
      await Promise.resolve();
      await Promise.resolve();
      expect(badLoadAttempts).toBe(1);

      // Once 15_000ms elapse, the next `hass` tick retries cleanly.
      nowMs += 10_001;
      badEl.hass = makeHass();
      await Promise.resolve();
      await Promise.resolve();
      expect(badLoadAttempts).toBe(2);

      // `setConfig` resets the cooldown and retries immediately.
      nowMs += 100;
      badEl.setConfig({ show_modes: true });
      await Promise.resolve();
      await Promise.resolve();
      expect(badLoadAttempts).toBe(3);

      // Reconnecting resets the cooldown and retries immediately.
      nowMs += 100;
      badEl.remove();
      document.body.appendChild(badEl);
      await Promise.resolve();
      await Promise.resolve();
      expect(badLoadAttempts).toBe(4);
      badEl.remove();

      // Disconnecting while a failing load is in flight skips setting cooldown.
      const pendingReject: { fn: ((err: Error) => void) | null } = { fn: null };
      const failTag = "kc-test-lazy-disconnect-fail";
      const FailCtor = createLazyFeatureClass({
        tagName: failTag as TileFeatureTagName,
        feature: { type: failTag, name: "Fail Feature" },
        stubConfig: () => ({}),
        configForm: () => ({}),
        load: () =>
          new Promise<CustomElementConstructor>((_resolve, reject) => {
            pendingReject.fn = reject;
          }),
      });
      customElements.define(failTag, FailCtor);
      const failEl = document.createElement(failTag) as LovelaceTileFeatureElement;
      document.body.appendChild(failEl);
      failEl.remove();
      pendingReject.fn?.(new Error("network failed"));
      await Promise.resolve();
      await Promise.resolve();
      expect(failEl.childElementCount).toBe(0);
    } finally {
      nowSpy.mockRestore();
    }

    // Verify dynamic FEATURE_LOADERS resolve to the real Lit feature classes.
    expect(await FEATURE_LOADERS["kraut-control-mode-feature"]()).toBe(KrautControlModeFeature);
    expect(await FEATURE_LOADERS["kraut-control-climate-feature"]()).toBe(
      KrautControlClimateFeature,
    );

    // registerLazyFeature & registerAllTileFeatures stay idempotent when already defined.
    registerLazyFeature({
      tagName: badTag as TileFeatureTagName,
      feature: { type: badTag, name: "Bad Feature" },
      stubConfig: () => ({}),
      configForm: () => ({}),
      load: async () => HTMLElement,
    });
    registerAllTileFeatures();
    expect(
      (window.customCardFeatures ?? []).filter((f) => f.type === "kraut-control-mode-feature"),
    ).toHaveLength(1);
    expect(
      (window.customCardFeatures ?? []).filter((f) => f.type === "kraut-control-climate-feature"),
    ).toHaveLength(1);
  });
});

describe("Slice 3B hardening — child-device gating, slug isolation, suffixes, dark-period guard, standby/P0/resume & feedback", () => {
  it("gates out subentry child devices (Curing Jar, Irrigation Zone, Lung Room) and prevents cross-growbox slug leaks", () => {
    const hassWithChildren = {
      ...makeGrowboxHass({ includeEntities: true }),
      devices: {
        "dev-tent-1": { via_device_id: null },
        "dev-jar-1": { via_device_id: "dev-tent-1" },
        "dev-zone-1": { via_device_id: "dev-tent-1" },
        "dev-lung-1": { via_device_id: "dev-tent-1" },
        "dev-dry-1": { via_device_id: null },
      },
      entities: {
        ...makeGrowboxHass({ includeEntities: true }).entities,
        // Curing jar child device (no growbox translation_keys, has via_device_id)
        "sensor.jar_1_humidity": {
          entity_id: "sensor.jar_1_humidity",
          platform: "kraut_control",
          device_id: "dev-jar-1",
          translation_key: "curing_jar_humidity",
        },
        // Irrigation zone child device (no via_device_id in devices map test too)
        "button.zone_1_water_now": {
          entity_id: "button.zone_1_water_now",
          platform: "kraut_control",
          device_id: "dev-zone-1",
          translation_key: "water_now",
        },
        // Lung room child device (lacks growbox translation_keys)
        "sensor.lung_room_temperature": {
          entity_id: "sensor.lung_room_temperature",
          platform: "kraut_control",
          device_id: "dev-lung-1",
          translation_key: "lung_room_temperature",
        },
        // Child device WITHOUT devices map entry (still gated by missing growbox translation_keys)
        "binary_sensor.curing_burp_needed": {
          entity_id: "binary_sensor.curing_burp_needed",
          platform: "kraut_control",
          device_id: "dev-jar-unlisted",
          translation_key: "curing_burp_needed",
        },
        // Drying tent growbox WITHOUT inspection_light or fire_shutdown in hass.entities
        "climate.dry_tent_climate": {
          entity_id: "climate.dry_tent_climate",
          platform: "kraut_control",
          device_id: "dev-dry-1",
          translation_key: "growbox_climate",
        },
        "select.dry_tent_operating_mode": {
          entity_id: "select.dry_tent_operating_mode",
          platform: "kraut_control",
          device_id: "dev-dry-1",
          translation_key: "operating_mode",
        },
        "sensor.dry_tent_controller_status": {
          entity_id: "sensor.dry_tent_controller_status",
          platform: "kraut_control",
          device_id: "dev-dry-1",
          translation_key: "status",
        },
      },
      states: {
        ...makeGrowboxHass({ includeEntities: true }).states,
        "climate.dry_tent_climate": {
          entity_id: "climate.dry_tent_climate",
          state: "auto",
          attributes: { current_temperature: 19.5, current_humidity: 58 },
        },
        "select.dry_tent_operating_mode": {
          entity_id: "select.dry_tent_operating_mode",
          state: "autopilot",
        },
        "sensor.dry_tent_controller_status": {
          entity_id: "sensor.dry_tent_controller_status",
          state: "optimal",
        },
        // Stray same-slug entities belonging to another device in hass.states (MUST NOT cross-wire!)
        "button.dry_tent_inspection_light_10_min": {
          entity_id: "button.dry_tent_inspection_light_10_min",
          state: "unknown",
        },
        "binary_sensor.dry_tent_emergency_fire_shutdown": {
          entity_id: "binary_sensor.dry_tent_emergency_fire_shutdown",
          state: "on",
        },
      },
    } as HomeAssistant;

    // Growboxes are supported; subentry child devices are NOT.
    expect(
      isKrautControlFeatureSupported(hassWithChildren, {
        entity_id: "climate.flower_tent_climate",
      }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(hassWithChildren, { entity_id: "climate.dry_tent_climate" }),
    ).toBe(true);
    expect(
      isKrautControlFeatureSupported(hassWithChildren, { entity_id: "sensor.jar_1_humidity" }),
    ).toBe(false);
    expect(
      isKrautControlFeatureSupported(hassWithChildren, { entity_id: "button.zone_1_water_now" }),
    ).toBe(false);
    expect(
      isKrautControlFeatureSupported(hassWithChildren, {
        entity_id: "sensor.lung_room_temperature",
      }),
    ).toBe(false);
    expect(
      isKrautControlFeatureSupported(hassWithChildren, {
        entity_id: "binary_sensor.curing_burp_needed",
      }),
    ).toBe(false);

    // Drying tent matched by device_id NEVER falls back to global slug lookup in hass.states!
    const drySnap = resolveGrowboxTileSnapshot(hassWithChildren, "climate.dry_tent_climate");
    expect(drySnap.operatingModeEntityId).toBe("select.dry_tent_operating_mode");
    expect(drySnap.inspectionLightEntityId).toBeNull();
    expect(drySnap.hasInspectionLight).toBe(false);
    expect(drySnap.isFireShutdown).toBe(false);

    // Subentry child device snapshot resolves cleanly to empty/false without cross-wiring.
    const jarSnap = resolveGrowboxTileSnapshot(hassWithChildren, "sensor.jar_1_humidity");
    expect(jarSnap.operatingModeEntityId).toBeNull();
    expect(jarSnap.controllerStatusEntityId).toBeNull();
    expect(jarSnap.hasInspectionLight).toBe(false);
  });

  it("recognizes real HA English suffixes, all 19 ControllerStatus values, prototype-safe keys, and corrupt button states", () => {
    const all19Statuses = [
      "optimal",
      "out_of_range",
      "cooling_passive",
      "cooling_active",
      "heating",
      "humidifying",
      "dehumidifying",
      "pre_dark_purge",
      "paused_door_open",
      "paused_window_open",
      "paused_maintenance",
      "inspection_light",
      "manual_override",
      "advisor_observing",
      "standby",
      "fault_empty_tank",
      "emergency_thermal_cutoff",
      "emergency_leak_lockout",
      "emergency_fire_shutdown",
    ];
    for (const statusVal of all19Statuses) {
      const h = makeHass({
        states: {
          "sensor.box_controller_status": {
            entity_id: "sensor.box_controller_status",
            state: statusVal,
          },
        },
      });
      expect(
        isKrautControlFeatureSupported(h, { entity_id: "sensor.box_controller_status" }),
        `status "${statusVal}" should be recognized`,
      ).toBe(true);
    }

    // Real HA English suffixes in fallback mode (without hass.entities)
    const englishSuffixHass = makeHass({
      states: {
        "sensor.alpha_controller_status": {
          entity_id: "sensor.alpha_controller_status",
          state: "out_of_range",
          attributes: { is_lights_on: true },
        },
        "button.alpha_maintenance_pause_30_min": {
          entity_id: "button.alpha_maintenance_pause_30_min",
          state: "unknown",
        },
        "button.alpha_inspection_light_10_min": {
          entity_id: "button.alpha_inspection_light_10_min",
          state: "2026-12-30T10:00:00+00:00",
        },
        "binary_sensor.alpha_emergency_fire_shutdown": {
          entity_id: "binary_sensor.alpha_emergency_fire_shutdown",
          state: "off",
        },
        "binary_sensor.alpha_flowering_dark_period_light_leak": {
          entity_id: "binary_sensor.alpha_flowering_dark_period_light_leak",
          state: "on",
        },
        "binary_sensor.alpha_condensation_mold_risk": {
          entity_id: "binary_sensor.alpha_condensation_mold_risk",
          state: "off",
        },
        "binary_sensor.alpha_device_or_sensor_fault": {
          entity_id: "binary_sensor.alpha_device_or_sensor_fault",
          state: "off",
        },
      },
    });
    for (const eid of [
      "button.alpha_maintenance_pause_30_min",
      "button.alpha_inspection_light_10_min",
      "binary_sensor.alpha_flowering_dark_period_light_leak",
      "binary_sensor.alpha_condensation_mold_risk",
      "binary_sensor.alpha_device_or_sensor_fault",
    ]) {
      expect(isKrautControlFeatureSupported(englishSuffixHass, { entity_id: eid }), eid).toBe(true);
    }
    const suffixSnap = resolveGrowboxTileSnapshot(
      englishSuffixHass,
      "binary_sensor.alpha_condensation_mold_risk",
    );
    expect(suffixSnap.maintenancePauseEntityId).toBe("button.alpha_maintenance_pause_30_min");
    expect(suffixSnap.inspectionLightEntityId).toBe("button.alpha_inspection_light_10_min");
    expect(suffixSnap.hasInspectionLight).toBe(true);
    expect(suffixSnap.isFloweringDarkGuard).toBe(true);

    // Prototype-pollution keys & null-prototype maps + non-string corrupt inspection button state
    const nullProtoStates = Object.create(null) as Record<string, HassEntityState>;
    nullProtoStates["button.beta_inspection_light_10_min"] = {
      entity_id: "button.beta_inspection_light_10_min",
      state: 42 as unknown as string,
    };
    const protoHass = makeHass({ states: nullProtoStates });
    expect(isKrautControlFeatureSupported(protoHass, { entity_id: "toString" })).toBe(false);
    expect(isKrautControlFeatureSupported(protoHass, { entity_id: "constructor" })).toBe(false);
    expect(isKrautControlFeatureSupported(protoHass, { entity_id: "__proto__" })).toBe(false);
    expect(() => resolveGrowboxTileSnapshot(protoHass, "toString")).not.toThrow();
    const corruptSnap = resolveGrowboxTileSnapshot(
      protoHass,
      "button.beta_inspection_light_10_min",
    );
    expect(corruptSnap.hasInspectionLight).toBe(false);
  });

  it("handles accurate dark-period guard (Autoflower vs Photoperiod vs legacy), recipe phases, Standby/P0/Resume & active inspection light", async () => {
    // 1. Autoflower in flowering phase: dark_period_light_leak_guard === false -> NOT blocked!
    const autoSnap = resolveGrowboxTileSnapshot(
      makeGrowboxHass({
        phase: "early_flower",
        statusAttrs: { dark_period_light_leak_guard: false, is_lights_on: false },
      }),
      "climate.flower_tent_climate",
    );
    expect(autoSnap.isFloweringDarkGuard).toBe(false);

    // 2. Photoperiod / custom recipe: dark_period_light_leak_guard === true & lights ON -> NOT blocked!
    const photoDaySnap = resolveGrowboxTileSnapshot(
      makeGrowboxHass({
        phase: "recipe:custom_bloom",
        statusAttrs: {
          active_phase: "early_flower",
          dark_period_light_leak_guard: true,
          is_lights_on: true,
        },
      }),
      "climate.flower_tent_climate",
    );
    expect(photoDaySnap.phase).toBe("early_flower");
    expect(photoDaySnap.isFloweringDarkGuard).toBe(false);

    // 3. Photoperiod / custom recipe: dark_period_light_leak_guard === true & lights OFF -> BLOCKED!
    const photoNightSnap = resolveGrowboxTileSnapshot(
      makeGrowboxHass({
        phase: "recipe:custom_bloom",
        statusAttrs: {
          active_phase: "late_veg",
          dark_period_light_leak_guard: true,
          is_lights_on: false,
        },
      }),
      "climate.flower_tent_climate",
    );
    expect(photoNightSnap.isFloweringDarkGuard).toBe(true);

    // 4. Legacy fallback: dark_period_light_leak_guard absent (undefined) -> falls back to _FLOWERING_PHASES
    const legacyHass = makeGrowboxHass({
      phase: "stretch",
      statusAttrs: { dark_period_light_leak_guard: undefined, is_lights_on: false },
    });
    expect(
      resolveGrowboxTileSnapshot(legacyHass, "climate.flower_tent_climate").isFloweringDarkGuard,
    ).toBe(true);

    // 5. Standby mode locks [Pause 30m] with EN/DE copy & dispatches toast on click
    const callService = vi.fn(async () => ({}));
    const el = document.createElement("kraut-control-mode-feature") as KrautControlModeFeature;
    el.setConfig({ show_modes: true, show_actions: true });
    el.context = { entity_id: "climate.flower_tent_climate" };
    el.hass = makeGrowboxHass({
      lang: "de",
      operatingMode: "standby",
      controllerStatus: "standby",
      callService,
    });
    document.body.appendChild(el);
    await el.updateComplete;

    const pauseStandby = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="pause"]');
    expect(pauseStandby?.getAttribute("aria-disabled")).toBe("true");
    expect(pauseStandby?.getAttribute("title")).toBe("Im Standby-Modus nicht verfügbar");
    const standbyToasts: string[] = [];
    const onStandbyToast = (ev: Event): void => {
      standbyToasts.push((ev as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("hass-notification", onStandbyToast);
    pauseStandby?.click();
    await el.updateComplete;
    window.removeEventListener("hass-notification", onStandbyToast);
    expect(callService).not.toHaveBeenCalled();
    expect(standbyToasts).toEqual(["Im Standby-Modus nicht verfügbar"]);

    // 6. Non-fire P0 emergency (emergency_thermal_cutoff) locks BOTH [Pause 30m] and [Light], while mode buttons stay usable
    el.hass = makeGrowboxHass({
      lang: "en",
      controllerStatus: "emergency_thermal_cutoff",
      callService,
    });
    await el.updateComplete;
    const pauseEmergency = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="pause"]');
    const lightEmergency = el.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="inspection-light"]',
    );
    const standbyModeBtn = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="standby"]');
    expect(pauseEmergency?.getAttribute("aria-disabled")).toBe("true");
    expect(pauseEmergency?.getAttribute("title")).toBe("Blocked during P0 emergency lockout");
    expect(lightEmergency?.getAttribute("aria-disabled")).toBe("true");
    expect(lightEmergency?.getAttribute("title")).toBe("Blocked during P0 emergency lockout");
    expect(standbyModeBtn?.getAttribute("aria-disabled")).toBeNull();

    // 7. Active inspection light -> shows aria-pressed="true" on [Light] AND switches [Pause 30m] to [Resume]
    el.hass = makeGrowboxHass({
      lang: "en",
      controllerStatus: "inspection_light",
      statusAttrs: { inspection_light_active: true },
      callService,
    });
    await el.updateComplete;
    const activeLightBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
      '[data-action="inspection-light"]',
    );
    const resumeFromLight =
      el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="resume"]');
    expect(activeLightBtn?.getAttribute("aria-pressed")).toBe("true");
    expect(resumeFromLight).not.toBeNull();
    expect(resumeFromLight?.getAttribute("aria-disabled")).toBeNull();

    // 8. Manual override / excluded actuators -> shows [Resume], blocked during emergency_leak_lockout
    el.hass = makeGrowboxHass({
      lang: "en",
      statusAttrs: { manual_override_active: true, excluded_actuators_count: 2 },
      callService,
    });
    await el.updateComplete;
    expect(el.shadowRoot?.querySelector('[data-action="resume"]')).not.toBeNull();

    el.hass = makeGrowboxHass({
      lang: "de",
      controllerStatus: "emergency_leak_lockout",
      statusAttrs: { excluded_actuators_count: 1 },
      callService,
    });
    await el.updateComplete;
    const blockedResume = el.shadowRoot?.querySelector<HTMLButtonElement>('[data-action="resume"]');
    expect(blockedResume?.getAttribute("aria-disabled")).toBe("true");
    expect(blockedResume?.getAttribute("title")).toBe("Gesperrt während P0 Notfall-Sperre");

    // 9. Missing callService triggers visible serviceUnavailableError toast
    const noSvcHass = makeGrowboxHass({ lang: "en" });
    delete (noSvcHass as { callService?: unknown }).callService;
    el.hass = noSvcHass;
    await el.updateComplete;
    const noSvcToasts: string[] = [];
    const onNoSvcToast = (ev: Event): void => {
      noSvcToasts.push((ev as CustomEvent<{ message?: string }>).detail?.message ?? "");
    };
    window.addEventListener("hass-notification", onNoSvcToast);
    el.shadowRoot?.querySelector<HTMLButtonElement>('[data-mode="manual"]')?.click();
    await el.updateComplete;
    window.removeEventListener("hass-notification", onNoSvcToast);
    expect(noSvcToasts.length).toBe(1);
    el.remove();

    // 10. Device without any growbox translation_key in hass.entities clears resolved siblings & fails isSupported
    const orphanDeviceHass = makeHass({
      entities: {
        "sensor.orphan_misc": {
          entity_id: "sensor.orphan_misc",
          platform: "kraut_control",
          device_id: "dev_orphan",
          translation_key: "unrecognized_key",
        },
      },
      states: {
        "sensor.orphan_misc": { entity_id: "sensor.orphan_misc", state: "ok" },
      },
    });
    expect(
      isKrautControlFeatureSupported(orphanDeviceHass, { entity_id: "sensor.orphan_misc" }),
    ).toBe(false);
    const orphanSnap = resolveGrowboxTileSnapshot(orphanDeviceHass, "sensor.orphan_misc");
    expect(orphanSnap.operatingModeEntityId).toBeNull();
    expect(orphanSnap.controllerStatusEntityId).toBeNull();

    // Entity in hass.entities without device_id checks direct translation_key membership
    const noDeviceHass = makeHass({
      entities: {
        "sensor.direct_status": {
          entity_id: "sensor.direct_status",
          platform: "kraut_control",
          translation_key: "status",
        },
      },
      states: {
        "sensor.direct_status": { entity_id: "sensor.direct_status", state: "optimal" },
      },
    });
    expect(
      isKrautControlFeatureSupported(noDeviceHass, { entity_id: "sensor.direct_status" }),
    ).toBe(true);
  });
});
