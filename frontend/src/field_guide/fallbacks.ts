/**
 * Offline fallback target tables & symptom live-telemetry group mappings.
 *
 * Kept in sync with Python PHASE_PROFILES / SUBSTRATE_PROFILES (verified by test_field_guide.py).
 */

import type { PhaseReference, SubstrateReference } from "../types.ts";

export const FALLBACK_PHASES: readonly PhaseReference[] = [
  {
    phase: "seedling",
    names: {
      en: "Seedling / Clone",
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
      en: "Early Veg",
      de: "Frühe Vegi",
    },
    photoperiod_h: 18,
    day_temp_c: [24.5, 25.5],
    night_temp_c: [21, 22],
    target_rh_pct: [60, 65],
    hard_max_rh_pct: 68,
    leaf_vpd_kpa: [0.8, 1.0],
    dli_mol_m2_d: [20, 30],
    ppfd_18h: [309, 463],
    ppfd_12h: null,
    dew_point_spread_c: 2.5,
    default_light_pct: 55,
  },
  {
    phase: "late_veg",
    names: {
      en: "Late Veg",
      de: "Späte Vegi",
    },
    photoperiod_h: 18,
    day_temp_c: [24.5, 25.5],
    night_temp_c: [20.5, 21.5],
    target_rh_pct: [55, 60],
    hard_max_rh_pct: 65,
    leaf_vpd_kpa: [0.9, 1.2],
    dli_mol_m2_d: [30, 40],
    ppfd_18h: [463, 617],
    ppfd_12h: null,
    dew_point_spread_c: 2.5,
    default_light_pct: 75,
  },
  {
    phase: "stretch",
    names: {
      en: "Stretch / Transition",
      de: "Stretch / Übergang",
    },
    photoperiod_h: 12,
    day_temp_c: [24, 25],
    night_temp_c: [22, 23],
    target_rh_pct: [52, 58],
    hard_max_rh_pct: 62,
    leaf_vpd_kpa: [1.0, 1.3],
    dli_mol_m2_d: [35, 45],
    ppfd_18h: [540, 694],
    ppfd_12h: [810, 1042],
    dew_point_spread_c: 3.0,
    default_light_pct: 85,
  },
  {
    phase: "early_flower",
    names: {
      en: "Early / Mid Flower",
      de: "Frühe / Mittlere Blüte",
    },
    photoperiod_h: 12,
    day_temp_c: [24, 25],
    night_temp_c: [20, 21],
    target_rh_pct: [48, 52],
    hard_max_rh_pct: 58,
    leaf_vpd_kpa: [1.2, 1.4],
    dli_mol_m2_d: [40, 50],
    ppfd_18h: [617, 772],
    ppfd_12h: [926, 1157],
    dew_point_spread_c: 3.0,
    default_light_pct: 100,
  },
  {
    phase: "late_flower",
    names: {
      en: "Late Flower / Ripening",
      de: "Späte Blüte / Reife",
    },
    photoperiod_h: 12,
    day_temp_c: [22, 24],
    night_temp_c: [18, 20],
    target_rh_pct: [42, 48],
    hard_max_rh_pct: 52,
    leaf_vpd_kpa: [1.3, 1.6],
    dli_mol_m2_d: [35, 45],
    ppfd_18h: [540, 694],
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
    day_temp_c: [18, 20],
    night_temp_c: [18, 20],
    target_rh_pct: [55, 60],
    hard_max_rh_pct: 62,
    leaf_vpd_kpa: [0.75, 1.05],
    dli_mol_m2_d: null,
    ppfd_18h: null,
    ppfd_12h: null,
    dew_point_spread_c: 3.0,
    default_light_pct: 0,
  },
  {
    phase: "curing",
    names: {
      en: "Curing / Standby",
      de: "Curing / Standby",
    },
    photoperiod_h: 0,
    day_temp_c: [17, 21],
    night_temp_c: [17, 21],
    target_rh_pct: [58, 62],
    hard_max_rh_pct: 64,
    leaf_vpd_kpa: null,
    dli_mol_m2_d: null,
    ppfd_18h: null,
    ppfd_12h: null,
    dew_point_spread_c: 3.0,
    default_light_pct: 0,
  },
];

export const FALLBACK_SUBSTRATES: readonly SubstrateReference[] = [
  {
    substrate: "standard_soil",
    names: {
      en: "Standard Soil",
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
      en: "Living Soil",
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
        ec_veg: "Water / Organic",
        ec_flower: "Water / Organic",
      },
      de: {
        ph_range: "6,2–6,8",
        ec_veg: "Wasser / Organisch",
        ec_flower: "Wasser / Organisch",
      },
    },
  },
  {
    substrate: "coco_rockwool",
    names: {
      en: "Coco / Rockwool",
      de: "Coco / Steinwolle",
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

export type SymptomLiveGroup =
  | "light_heat"
  | "nutrients_vpd"
  | "mold"
  | "roots"
  | "pests";

export const SYMPTOM_LIVE_GROUPS: Readonly<Record<string, SymptomLiveGroup>> = {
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
