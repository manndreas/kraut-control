/**
 * Offline fallback target tables & symptom live-telemetry group mappings.
 *
 * Kept in sync with Python PHASE_PROFILES / SUBSTRATE_PROFILES (verified by test_field_guide.py).
 */

import type { GrowthPhaseKey } from "../../shared/phases.ts";
import type {
  NumberBand,
  PhaseReference,
  SubstrateLocaleFields,
  SubstrateReference,
} from "../../types.ts";

export type FallbackLocaleMap = Readonly<Record<string, string>> & {
  readonly en: string;
  readonly de: string;
};

export interface FallbackPhaseReference extends Readonly<PhaseReference> {
  readonly phase: GrowthPhaseKey;
  readonly names: FallbackLocaleMap;
  readonly autoflower_h: number;
  readonly unclipped_rh_pct: NumberBand;
  readonly akf_rh_cap_active: boolean;
  readonly unclipped_hard_max_rh_pct: number;
  readonly ppfd_auto: NumberBand | null;
}

export type FallbackSubstrateKey = "standard_soil" | "living_soil" | "coco_rockwool";

export interface FallbackSubstrateLocaleFields extends Readonly<SubstrateLocaleFields> {
  readonly ph_range: string;
  readonly ec_veg: string;
  readonly ec_flower: string;
}

export interface FallbackSubstrateReference extends Readonly<SubstrateReference> {
  readonly substrate: FallbackSubstrateKey;
  readonly names: FallbackLocaleMap;
  readonly i18n: Readonly<Record<string, FallbackSubstrateLocaleFields>> & {
    readonly en: FallbackSubstrateLocaleFields;
    readonly de: FallbackSubstrateLocaleFields;
  };
}

// Keep this array literal strict JSON (no inline comments): test_field_guide.py parses it.
// Propagation and seedling target_rh_pct cap at 68% to protect carbon filters above ~70% RH.
export const FALLBACK_PHASES: readonly FallbackPhaseReference[] = [
  {
    phase: "propagation",
    names: {
      en: "Propagation / cloning",
      de: "Anzucht / Stecklinge",
    },
    photoperiod_h: 18,
    autoflower_h: 18,
    day_temp_c: [24.5, 26],
    night_temp_c: [22, 23.5],
    target_rh_pct: [63, 66],
    unclipped_rh_pct: [75, 85],
    akf_rh_cap_active: true,
    hard_max_rh_pct: 68,
    unclipped_hard_max_rh_pct: 88,
    leaf_vpd_kpa: [0.3, 0.6],
    dli_mol_m2_d: [6, 12],
    ppfd_18h: [93, 185],
    ppfd_auto: [93, 185],
    ppfd_12h: null,
    dew_point_spread_c: 0.5,
    default_light_pct: 25,
  },
  {
    phase: "seedling",
    names: {
      en: "Seedling / clone",
      de: "Sämling / Steckling",
    },
    photoperiod_h: 18,
    autoflower_h: 18,
    day_temp_c: [24, 25],
    night_temp_c: [21.5, 22.5],
    target_rh_pct: [65, 68],
    unclipped_rh_pct: [65, 72],
    akf_rh_cap_active: true,
    hard_max_rh_pct: 68,
    unclipped_hard_max_rh_pct: 75,
    leaf_vpd_kpa: [0.4, 0.8],
    dli_mol_m2_d: [12, 18],
    ppfd_18h: [185, 278],
    ppfd_auto: [185, 278],
    ppfd_12h: null,
    dew_point_spread_c: 2.5,
    default_light_pct: 35,
  },
  {
    phase: "early_veg",
    names: {
      en: "Early veg",
      de: "Frühe Vegi",
    },
    photoperiod_h: 18,
    autoflower_h: 18,
    day_temp_c: [24.5, 25.5],
    night_temp_c: [21, 22],
    target_rh_pct: [60, 65],
    unclipped_rh_pct: [60, 65],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 68,
    unclipped_hard_max_rh_pct: 68,
    leaf_vpd_kpa: [0.8, 1.0],
    dli_mol_m2_d: [20, 30],
    ppfd_18h: [309, 463],
    ppfd_auto: [309, 463],
    ppfd_12h: null,
    dew_point_spread_c: 2.5,
    default_light_pct: 55,
  },
  {
    phase: "late_veg",
    names: {
      en: "Late veg",
      de: "Späte Vegi",
    },
    photoperiod_h: 18,
    autoflower_h: 18,
    day_temp_c: [24.5, 25.5],
    night_temp_c: [20.5, 21.5],
    target_rh_pct: [55, 60],
    unclipped_rh_pct: [55, 60],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 65,
    unclipped_hard_max_rh_pct: 65,
    leaf_vpd_kpa: [0.9, 1.2],
    dli_mol_m2_d: [30, 40],
    ppfd_18h: [463, 617],
    ppfd_auto: [463, 617],
    ppfd_12h: null,
    dew_point_spread_c: 2.5,
    default_light_pct: 75,
  },
  {
    phase: "stretch",
    names: {
      en: "Stretch / transition",
      de: "Stretch / Übergang",
    },
    photoperiod_h: 12,
    autoflower_h: 18,
    day_temp_c: [24, 25],
    night_temp_c: [22, 23],
    target_rh_pct: [52, 58],
    unclipped_rh_pct: [52, 58],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 62,
    unclipped_hard_max_rh_pct: 62,
    leaf_vpd_kpa: [1.0, 1.3],
    dli_mol_m2_d: [35, 45],
    ppfd_18h: [540, 694],
    ppfd_auto: [540, 694],
    ppfd_12h: [810, 1042],
    dew_point_spread_c: 3.0,
    default_light_pct: 85,
  },
  {
    phase: "early_flower",
    names: {
      en: "Early / mid flower",
      de: "Frühe / mittlere Blüte",
    },
    photoperiod_h: 12,
    autoflower_h: 18,
    day_temp_c: [24, 25],
    night_temp_c: [20, 21],
    target_rh_pct: [48, 52],
    unclipped_rh_pct: [48, 52],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 58,
    unclipped_hard_max_rh_pct: 58,
    leaf_vpd_kpa: [1.2, 1.4],
    dli_mol_m2_d: [40, 50],
    ppfd_18h: [617, 772],
    ppfd_auto: [617, 772],
    ppfd_12h: [926, 1157],
    dew_point_spread_c: 3.0,
    default_light_pct: 100,
  },
  {
    phase: "late_flower",
    names: {
      en: "Late flower / ripening",
      de: "Späte Blüte / Reife",
    },
    photoperiod_h: 12,
    autoflower_h: 18,
    day_temp_c: [22, 24],
    night_temp_c: [18, 20],
    target_rh_pct: [42, 48],
    unclipped_rh_pct: [42, 48],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 52,
    unclipped_hard_max_rh_pct: 52,
    leaf_vpd_kpa: [1.3, 1.6],
    dli_mol_m2_d: [35, 45],
    ppfd_18h: [540, 694],
    ppfd_auto: [540, 694],
    ppfd_12h: [810, 1042],
    dew_point_spread_c: 3.5,
    default_light_pct: 95,
  },
  {
    phase: "drying",
    names: {
      en: "Drying (60/60)",
      de: "Trocknung (60/60)",
    },
    photoperiod_h: 0,
    autoflower_h: 0,
    day_temp_c: [18, 20],
    night_temp_c: [18, 20],
    target_rh_pct: [55, 60],
    unclipped_rh_pct: [55, 60],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 62,
    unclipped_hard_max_rh_pct: 62,
    leaf_vpd_kpa: [0.75, 1.05],
    dli_mol_m2_d: null,
    ppfd_18h: null,
    ppfd_auto: null,
    ppfd_12h: null,
    dew_point_spread_c: 3.0,
    default_light_pct: 0,
  },
  {
    phase: "curing",
    names: {
      en: "Curing / standby",
      de: "Curing / Standby",
    },
    photoperiod_h: 0,
    autoflower_h: 0,
    day_temp_c: [17, 21],
    night_temp_c: [17, 21],
    target_rh_pct: [58, 62],
    unclipped_rh_pct: [58, 62],
    akf_rh_cap_active: false,
    hard_max_rh_pct: 64,
    unclipped_hard_max_rh_pct: 64,
    leaf_vpd_kpa: null,
    dli_mol_m2_d: null,
    ppfd_18h: null,
    ppfd_auto: null,
    ppfd_12h: null,
    dew_point_spread_c: 3.0,
    default_light_pct: 0,
  },
];

// Keep this array literal strict JSON (no inline comments): test_field_guide.py parses it.
export const FALLBACK_SUBSTRATES: readonly FallbackSubstrateReference[] = [
  {
    substrate: "standard_soil",
    names: {
      en: "Standard soil",
      de: "Standard-Erde",
    },
    veg_vwc_pct: [38, 62],
    flower_vwc_pct: [32, 58],
    pulse_seconds: 20,
    soak_minutes: 5,
    lights_on_delay_min: 30,
    lights_off_cutoff_min: 120,
    i18n: {
      en: {
        ph_range: "6.0–6.8",
        ec_veg: "0.8–1.5",
        ec_flower: "1.2–2.0",
      },
      de: {
        ph_range: "6,0–6,8",
        ec_veg: "0,8–1,5",
        ec_flower: "1,2–2,0",
      },
    },
  },
  {
    substrate: "living_soil",
    names: {
      en: "Living soil",
      de: "Living Soil",
    },
    veg_vwc_pct: [48, 60],
    flower_vwc_pct: [45, 56],
    pulse_seconds: 15,
    soak_minutes: 8,
    lights_on_delay_min: 30,
    lights_off_cutoff_min: 150,
    i18n: {
      en: {
        ph_range: "6.2–6.8",
        ec_veg: "Water / organic",
        ec_flower: "Water / organic",
      },
      de: {
        ph_range: "6,2–6,8",
        ec_veg: "Wasser / organisch",
        ec_flower: "Wasser / organisch",
      },
    },
  },
  {
    substrate: "coco_rockwool",
    names: {
      en: "Coco / rockwool",
      de: "Kokos / Steinwolle",
    },
    veg_vwc_pct: [50, 68],
    flower_vwc_pct: [35, 62],
    pulse_seconds: 12,
    soak_minutes: 4,
    lights_on_delay_min: 90,
    lights_off_cutoff_min: 180,
    i18n: {
      en: {
        ph_range: "5.6–6.2",
        ec_veg: "1.0–1.8",
        ec_flower: "1.6–2.4",
      },
      de: {
        ph_range: "5,6–6,2",
        ec_veg: "1,0–1,8",
        ec_flower: "1,6–2,4",
      },
    },
  },
];

export type SymptomLiveGroup = "light_heat" | "nutrients_vpd" | "mold" | "roots" | "pests";

// Keep this plain object literal intact for test_field_guide_locale_audit.py's static parser;
// keys match triage_zones[].symptoms[].id in locale JSONs (unmapped IDs fall back to light_heat).
export const SYMPTOM_LIVE_GROUPS: Readonly<Record<string, SymptomLiveGroup | undefined>> = {
  light_stress: "light_heat",
  foxtailing: "light_heat",
  ca_def: "nutrients_vpd",
  ph_fluct: "nutrients_vpd",
  fe_lock: "nutrients_vpd",
  mg_def: "nutrients_vpd",
  k_def: "nutrients_vpd",
  n_def: "nutrients_vpd",
  p_def: "nutrients_vpd",
  s_def: "nutrients_vpd",
  ec_burn: "nutrients_vpd",
  n_tox: "nutrients_vpd",
  botrytis: "mold",
  pm: "mold",
  damping_off: "mold",
  overwater: "roots",
  underwater: "roots",
  pythium: "roots",
  mites: "pests",
  broad_mites: "pests",
  thrips: "pests",
  aphids: "pests",
  whiteflies: "pests",
  gnats: "pests",
  wind_burn: "light_heat",
  hermie: "light_heat",
  hlvd: "roots",
};

function _deepFreeze(value: unknown): void {
  if (value === null || typeof value !== "object") return;
  Object.freeze(value);
  for (const child of Object.values(value)) {
    _deepFreeze(child);
  }
}

// Strip Object.prototype from dynamic lookup maps (names[lang], i18n[lang], SYMPTOM_LIVE_GROUPS[id])
// before freezing so prototype keys never leak functions and card instances cannot mutate singletons.
for (const phase of FALLBACK_PHASES) {
  Object.setPrototypeOf(phase.names, null);
}
for (const substrate of FALLBACK_SUBSTRATES) {
  Object.setPrototypeOf(substrate.names, null);
  Object.setPrototypeOf(substrate.i18n, null);
}
Object.setPrototypeOf(SYMPTOM_LIVE_GROUPS, null);

_deepFreeze(FALLBACK_PHASES);
_deepFreeze(FALLBACK_SUBSTRATES);
Object.freeze(SYMPTOM_LIVE_GROUPS);
