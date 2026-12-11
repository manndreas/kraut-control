/**
 * KrautControl Interactive Field Guide Lovelace Card (`custom:kraut-control-field-guide-card`).
 *
 * Zero-build, zero-dependency bilingual (EN / DE) custom card providing:
 * 1. Interactive Leaf-Symptom & Pest Triage
 * 2. Live PPFD <-> DLI and Leaf-VPD / Dew-Point Calculators (Alduchov-Eskridge 1996)
 * 3. Phase & Substrate Target Matrix (hydrated directly from Python PHASE_PROFILES / SUBSTRATE_PROFILES)
 * 4. Searchable 10-Chapter Quick Guide with direct EN / DE handbook links
 */

const DEFAULT_DOCS_BASE =
  "https://github.com/manndreas/kraut-control/blob/main/docs/guide";

const MAGNUS_A = 0.61094;
const MAGNUS_B = 17.625;
const MAGNUS_C = 243.04;
const WATER_VAPOR_DENSITY_FACTOR = 2166.74;
const KELVIN_OFFSET = 273.15;
const DEFAULT_LUX_FACTOR = 0.0185;

const FALLBACK_PHASES = [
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

const FALLBACK_SUBSTRATES = [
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

const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";
const _LOCALE_VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url
    ? new URL(import.meta.url).search
    : "";
const _LOCALE_CACHE = new Map();
const _LOCALE_INFLIGHT = new Map();

const SYMPTOM_LIVE_GROUPS = {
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

const _LEAF_PATHS = [
  "M60 76 C53 56 54 32 60 14 C66 32 67 56 60 76 Z",
  "M58 76 C42 62 31 44 26 26 C40 38 51 54 58 76 Z",
  "M62 76 C78 62 89 44 94 26 C80 38 69 54 62 76 Z",
  "M57 77 C39 74 23 64 14 52 C28 56 44 64 57 77 Z",
  "M63 77 C81 74 97 64 106 52 C92 56 76 64 63 77 Z",
];

const _LEAF_VEINS = [
  "M60 76 L60 18",
  "M58 75 L30 30",
  "M62 75 L90 30",
  "M57 76 L19 54",
  "M63 76 L101 54",
];

function _leafBaseSvg(fill, stroke, veinColor, veinWidth, extra = "") {
  const blades = _LEAF_PATHS.map(
    (d) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="1.5" stroke-linejoin="round"/>`,
  ).join("");
  const veins = _LEAF_VEINS.map(
    (d) => `<path d="${d}" stroke="${veinColor}" stroke-width="${veinWidth}" stroke-linecap="round" fill="none"/>`,
  ).join("");
  return `${blades}${veins}<path d="M60 76 L60 92" stroke="${stroke}" stroke-width="2.2" stroke-linecap="round"/>${extra}`;
}

function renderZoneSilhouetteSvg(zoneId) {
  const hi = "#2e9e5b";
  const dim = "#7b8d81";
  const lowerC = zoneId === "lower" || zoneId === "whole" ? hi : dim;
  const upperC = zoneId === "upper" || zoneId === "whole" ? hi : dim;
  const budC = zoneId === "flowers" || zoneId === "whole" ? "#d99b26" : dim;
  const pestRing =
    zoneId === "pests"
      ? `<circle cx="28" cy="36" r="11" fill="none" stroke="#d9534f" stroke-width="1.6" stroke-dasharray="3 2"/><circle cx="33" cy="32" r="1.7" fill="#d9534f"/><circle cx="25" cy="39" r="1.5" fill="#d9534f"/>`
      : "";
  return `
    <svg class="zone-svg" viewBox="0 0 48 64" width="44" height="58" role="img" aria-hidden="true">
      <rect x="13" y="51" width="22" height="10" rx="2" fill="none" stroke="${dim}" stroke-width="1.6"/>
      <path d="M24 51 L24 14" stroke="${zoneId === "whole" ? hi : dim}" stroke-width="2" stroke-linecap="round"/>
      <ellipse cx="24" cy="11" rx="5" ry="7" fill="${budC}" opacity="0.9"/>
      <path d="M24 23 C14 19 9 20 7 24 C13 26 19 26 24 23 Z" fill="${upperC}"/>
      <path d="M24 23 C34 19 39 20 41 24 C35 26 29 26 24 23 Z" fill="${upperC}"/>
      <path d="M24 38 C12 34 7 37 5 42 C12 43 19 42 24 38 Z" fill="${lowerC}"/>
      <path d="M24 38 C36 34 41 37 43 42 C36 43 29 42 24 38 Z" fill="${lowerC}"/>
      ${pestRing}
    </svg>
  `;
}

function renderSymptomSvg(symptomId) {
  let inner = "";
  switch (symptomId) {
    case "n_def":
      inner = _leafBaseSvg("#d9d157", "#8f8a2c", "#b8b03e", 1.2);
      break;
    case "mg_def":
      inner = _leafBaseSvg("#e6c949", "#2c6b36", "#1f6a30", 2.2);
      break;
    case "k_def":
      inner = _leafBaseSvg(
        "#4c9a57",
        "#a84a1e",
        "#2d6b37",
        1.2,
        `<path d="M60 14 C65 24 66 36 64 48 M26 26 C34 34 41 44 46 54 M94 26 C86 34 79 44 74 54 M14 52 C24 56 34 61 42 66 M106 52 C96 56 86 61 78 66" stroke="#c85c22" stroke-width="3.2" stroke-linecap="round" fill="none"/>`,
      );
      break;
    case "p_def":
      inner = _leafBaseSvg(
        "#2a5c4d",
        "#1a3c32",
        "#1d4237",
        1.2,
        `<ellipse cx="58" cy="40" rx="5" ry="7" fill="#7c4b7d" opacity="0.82"/><ellipse cx="42" cy="52" rx="4.5" ry="3.5" fill="#8b5536" opacity="0.82"/><ellipse cx="76" cy="49" rx="5" ry="3.5" fill="#7c4b7d" opacity="0.8"/>`,
      );
      break;
    case "ca_def":
      inner = _leafBaseSvg(
        "#489652",
        "#275d30",
        "#2e6d38",
        1.2,
        `<circle cx="57" cy="34" r="3" fill="#9c421d"/><circle cx="63" cy="46" r="2.6" fill="#8c3917"/><circle cx="43" cy="47" r="2.8" fill="#a44820"/><circle cx="77" cy="42" r="2.5" fill="#9c421d"/><circle cx="31" cy="60" r="2.4" fill="#8c3917"/><circle cx="88" cy="58" r="2.3" fill="#9c421d"/>`,
      );
      break;
    case "fe_lock":
      inner = _leafBaseSvg("#f2e04b", "#1e6e2f", "#186b2b", 2.3);
      break;
    case "s_def":
      inner = _leafBaseSvg("#cde368", "#7e9b2f", "#a9c44b", 1.1);
      break;
    case "ph_fluct":
      inner = _leafBaseSvg(
        "#589956",
        "#326334",
        "#2e6334",
        1.2,
        `<path d="M56 26 Q64 31 61 42 Q54 37 56 26 Z" fill="#d9a52e" opacity="0.88"/><circle cx="44" cy="45" r="4" fill="#9c4b23" opacity="0.85"/><path d="M72 44 Q83 41 81 52 Q71 53 72 44 Z" fill="#d9a52e" opacity="0.85"/><circle cx="63" cy="54" r="3.2" fill="#8a3e1c" opacity="0.85"/>`,
      );
      break;
    case "ec_burn":
      inner = _leafBaseSvg(
        "#43944e",
        "#245c2c",
        "#2b6b34",
        1.2,
        `<path d="M58 20 L60 13 L62 20 Z M25 25 L31 32 L27 33 Z M95 25 L89 32 L93 33 Z M13 51 L21 55 L19 58 Z M107 51 L99 55 L101 58 Z" fill="#7d3414"/>`,
      );
      break;
    case "pm":
      inner = _leafBaseSvg(
        "#468f50",
        "#25592d",
        "#2b6935",
        1.2,
        `<ellipse cx="59" cy="36" rx="7" ry="5" fill="#f3f5f3" opacity="0.9"/><ellipse cx="44" cy="50" rx="6" ry="4" fill="#eef2ee" opacity="0.88"/><ellipse cx="77" cy="47" rx="6.5" ry="4" fill="#f3f5f3" opacity="0.88"/><circle cx="59" cy="36" r="2" fill="#d4ddd4"/>`,
      );
      break;
    case "mites":
      inner = _leafBaseSvg(
        "#4a9152",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#f5e373"><circle cx="57" cy="30" r="1.2"/><circle cx="62" cy="34" r="1.2"/><circle cx="59" cy="42" r="1.2"/><circle cx="45" cy="46" r="1.2"/><circle cx="49" cy="51" r="1.2"/><circle cx="74" cy="45" r="1.2"/><circle cx="78" cy="50" r="1.2"/><circle cx="34" cy="58" r="1.2"/></g><path d="M48 64 L72 64 M51 60 L69 68 M69 60 L51 68" stroke="#e4ece6" stroke-width="0.9" opacity="0.85"/>`,
      );
      break;
    case "thrips":
      inner = _leafBaseSvg(
        "#469150",
        "#24582b",
        "#2c6834",
        1.1,
        `<path d="M56 30 Q62 35 58 44 Q64 48 60 55 M38 46 Q46 50 49 57 M76 42 Q81 48 74 56" stroke="#dde6ec" stroke-width="3.2" stroke-linecap="round" fill="none" opacity="0.9"/><g fill="#1d2224"><circle cx="59" cy="36" r="1.1"/><circle cx="61" cy="48" r="1.1"/><circle cx="44" cy="51" r="1.1"/><circle cx="77" cy="49" r="1.1"/></g>`,
      );
      break;
    case "aphids":
      inner = _leafBaseSvg(
        "#4b9453",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#b5e048" stroke="#3e6b1e" stroke-width="0.8"><ellipse cx="59" cy="64" rx="2.6" ry="3.5"/><ellipse cx="64" cy="68" rx="2.4" ry="3.2"/><ellipse cx="55" cy="70" rx="2.4" ry="3.2"/><ellipse cx="61" cy="57" rx="2.2" ry="3"/></g><circle cx="74" cy="54" r="2.2" fill="#e6f2ff" opacity="0.85"/>`,
      );
      break;
    case "whiteflies":
      inner = _leafBaseSvg(
        "#489151",
        "#275c2e",
        "#2e6a36",
        1.1,
        `<g fill="#ffffff" stroke="#8a9ba8" stroke-width="0.8"><path d="M84 22 L92 17 L90 25 Z M84 22 L92 27 L90 19 Z"/><path d="M26 24 L18 19 L20 27 Z M26 24 L18 29 L20 21 Z"/><path d="M96 42 L104 38 L102 46 Z"/></g>`,
      );
      break;
    case "broad_mites":
      inner = `<path d="M56 78 C46 58 48 34 61 18 C67 34 73 48 64 78 Z" fill="#3a8a49" stroke="#1e592a" stroke-width="1.6"/><path d="M55 74 C36 68 25 52 33 42 C41 48 49 58 55 74 Z" fill="#469955" stroke="#1e592a" stroke-width="1.5"/><circle cx="78" cy="34" r="14" fill="#edf4ef" stroke="#2c6b36" stroke-width="2"/><line x1="88" y1="44" x2="100" y2="56" stroke="#2c6b36" stroke-width="3.2" stroke-linecap="round"/><text x="78" y="38" text-anchor="middle" font-size="10" font-weight="700" fill="#1e592a">60×</text>`;
      break;
    case "light_stress":
      inner = `<path d="M60 88 L60 54" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M60 58 C42 64 26 52 20 34 C32 48 46 52 60 50 Z" fill="#529e5a" stroke="#265c2d" stroke-width="1.6"/><path d="M60 58 C78 64 94 52 100 34 C88 48 74 52 60 50 Z" fill="#e6e68a" stroke="#8a8224" stroke-width="1.6"/><g stroke="#f0b429" stroke-width="2" stroke-linecap="round"><line x1="42" y1="12" x2="46" y2="24"/><line x1="60" y1="8" x2="60" y2="22"/><line x1="78" y1="12" x2="74" y2="24"/></g>`;
      break;
    case "n_tox":
      inner = `<path d="M60 88 L60 40" stroke="#174723" stroke-width="3" stroke-linecap="round"/><path d="M60 46 C44 40 24 44 20 68 C27 56 42 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/><path d="M60 46 C76 40 96 44 100 68 C93 56 78 54 60 54 Z" fill="#1c5c2d" stroke="#0f3819" stroke-width="1.6"/>`;
      break;
    case "wind_burn":
      inner = `<path d="M64 88 L64 36" stroke="#2b6b34" stroke-width="3" stroke-linecap="round"/><path d="M64 46 C82 40 96 42 102 48 C90 52 78 52 64 52 Z" fill="#4c9956" stroke="#265c2d" stroke-width="1.5"/><path d="M64 46 C48 40 38 52 44 68 C48 56 54 54 64 54 Z" fill="#3a7c43" stroke="#1d4d24" stroke-width="1.6"/><g stroke="#3498db" stroke-width="2" stroke-linecap="round" fill="none"><path d="M10 38 H32 L27 33"/><path d="M8 50 H30 L25 45"/><path d="M12 62 H32 L27 57"/></g>`;
      break;
    case "overwater":
      inner = `<rect x="34" y="68" width="52" height="22" rx="4" fill="#3b5f7a" stroke="#244259" stroke-width="1.6"/><path d="M60 68 L60 32" stroke="#2b6b34" stroke-width="3"/><path d="M60 38 C42 28 24 42 26 64 C34 50 46 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M60 38 C78 28 96 42 94 64 C86 50 74 46 60 48 Z" fill="#3f8749" stroke="#23572a" stroke-width="1.6"/><path d="M44 79 Q52 75 60 79 T76 79" stroke="#8fd3ff" stroke-width="2" fill="none"/>`;
      break;
    case "underwater":
      inner = `<rect x="34" y="68" width="52" height="22" rx="4" fill="#b59268" stroke="#7d5f3c" stroke-width="1.6"/><path d="M60 68 L60 34" stroke="#5b8248" stroke-width="2.4"/><path d="M60 40 C48 46 38 56 34 66 C42 58 50 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M60 40 C72 46 82 56 86 66 C78 58 70 52 60 48 Z" fill="#7aa660" stroke="#4f703a" stroke-width="1.4"/><path d="M44 74 L50 82 L56 76 M68 74 L74 83" stroke="#6e4f2c" stroke-width="1.3" fill="none"/>`;
      break;
    case "pythium":
      inner = `<rect x="30" y="54" width="60" height="36" rx="4" fill="#5e4736" stroke="#3d2c20" stroke-width="1.6"/><path d="M60 54 L60 22" stroke="#5d854c" stroke-width="2.6"/><path d="M60 28 C44 34 36 44 34 50 C44 44 52 38 60 35 Z" fill="#82ab62"/><path d="M60 28 C76 34 84 44 86 50 C76 44 68 38 60 35 Z" fill="#82ab62"/><path d="M60 56 C52 66 46 76 42 86 M60 56 C58 68 62 78 58 88 M60 56 C68 66 74 74 78 86" stroke="#7a431d" stroke-width="2.8" stroke-linecap="round" fill="none"/>`;
      break;
    case "damping_off":
      inner = `<rect x="26" y="66" width="68" height="24" rx="4" fill="#3f5d70" stroke="#274050" stroke-width="1.6"/><path d="M60 66 L60 58" stroke="#6e3a1c" stroke-width="1.8"/><path d="M60 58 Q74 44 88 48" stroke="#559e58" stroke-width="2.6" fill="none" stroke-linecap="round"/><ellipse cx="90" cy="44" rx="8" ry="4" fill="#6ab86d"/><ellipse cx="92" cy="52" rx="7" ry="3.5" fill="#6ab86d"/>`;
      break;
    case "botrytis":
      inner = `<path d="M60 14 C76 24 82 52 74 78 L46 78 C38 52 44 24 60 14 Z" fill="#4a8c4e" stroke="#255429" stroke-width="1.6"/><ellipse cx="60" cy="48" rx="11" ry="15" fill="#7d6e60" opacity="0.95"/><path d="M74 44 L98 34 L94 42 L76 48 Z" fill="#e5cc4e" stroke="#998422" stroke-width="1.2"/><path d="M60 78 L60 92" stroke="#2b6330" stroke-width="3"/>`;
      break;
    case "hermie":
      inner = `<path d="M60 16 C74 26 78 52 72 76 L48 76 C42 52 46 26 60 16 Z" fill="#468c4d" stroke="#245429" stroke-width="1.6"/><path d="M55 34 Q60 24 64 34" stroke="#f5d536" stroke-width="4" stroke-linecap="round" fill="none"/><path d="M64 46 Q72 38 71 49" stroke="#f5d536" stroke-width="3.6" stroke-linecap="round" fill="none"/><circle cx="48" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/><circle cx="72" cy="72" r="4.5" fill="#d9c64b" stroke="#7d6f18" stroke-width="1.2"/>`;
      break;
    case "foxtailing":
      inner = `<path d="M60 28 C74 36 78 56 72 78 L48 78 C42 56 46 36 60 28 Z" fill="#488f4f" stroke="#245429" stroke-width="1.6"/><path d="M58 34 L54 14 L62 28 L68 12 L70 34 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.4" stroke-linejoin="round"/><path d="M46 46 L36 30 L50 40 Z" fill="#74bd6c" stroke="#2e6b34" stroke-width="1.3"/><line x1="48" y1="8" x2="72" y2="8" stroke="#f0b429" stroke-width="2.5" stroke-linecap="round"/>`;
      break;
    case "hlvd":
      inner = `<path d="M46 88 L46 46 L72 64" stroke="#6c7d55" stroke-width="2.6" stroke-linecap="round" fill="none"/><circle cx="46" cy="36" r="6" fill="#7ca368"/><circle cx="74" cy="64" r="5" fill="#7ca368"/><rect x="66" y="18" width="38" height="22" rx="6" fill="#edf4ef" stroke="#2c6b36" stroke-width="1.5"/><text x="85" y="33" text-anchor="middle" font-size="9.5" font-weight="700" fill="#1e592a">PCR</text>`;
      break;
    case "gnats":
      inner = `<rect x="20" y="62" width="80" height="28" rx="4" fill="#4e3d2f" stroke="#30241b" stroke-width="1.6"/><rect x="78" y="22" width="18" height="26" rx="2" fill="#f5d536" stroke="#a68c16" stroke-width="1.4"/><g fill="#1c1f22"><circle cx="38" cy="40" r="2.6"/><circle cx="56" cy="32" r="2.6"/><circle cx="48" cy="50" r="2.4"/><circle cx="86" cy="33" r="2"/></g><g stroke="#667" stroke-width="1"><line x1="34" y1="37" x2="42" y2="37"/><line x1="52" y1="29" x2="60" y2="29"/></g>`;
      break;
    default:
      inner = _leafBaseSvg("#4b9453", "#275c2e", "#2e6a36", 1.2);
  }
  return `<svg class="symptom-svg" viewBox="0 0 120 96" width="120" height="96" role="img" aria-hidden="true"><rect x="2" y="2" width="116" height="92" rx="10" fill="var(--secondary-background-color, rgba(127,127,127,0.08))" stroke="var(--divider-color, rgba(127,127,127,0.28))" stroke-width="1.2"/>${inner}</svg>`;
}

function esc(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function svpKpa(tempC) {
  return MAGNUS_A * Math.exp((MAGNUS_B * tempC) / (tempC + MAGNUS_C));
}

function fmtNum(val, langOrSep, decimals = null) {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? "");
  let text;
  if (decimals !== null) {
    text = num.toFixed(decimals);
  } else {
    const rounded = Math.round(num * 10) / 10;
    text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }
  let sep = ".";
  if (langOrSep === "," || langOrSep === ".") {
    sep = langOrSep;
  } else if (langOrSep) {
    for (const [cacheKey, catalog] of _LOCALE_CACHE.entries()) {
      if (cacheKey.endsWith(`|${langOrSep}`) && catalog?.decimal_sep) {
        sep = catalog.decimal_sep;
        break;
      }
    }
    if (sep === "." && langOrSep === "de") sep = ",";
  }
  return sep !== "." ? text.replace(".", sep) : text;
}

function absHumidityGm3(tempC, rhPct) {
  const eaKpa = svpKpa(tempC) * (rhPct / 100);
  return (eaKpa * WATER_VAPOR_DENSITY_FACTOR) / (tempC + KELVIN_OFFSET);
}

function estimateRhAtTemp(curTempC, curRhPct, targetTempC) {
  const ah = absHumidityGm3(curTempC, curRhPct);
  const eaTarget = (ah * (targetTempC + KELVIN_OFFSET)) / WATER_VAPOR_DENSITY_FACTOR;
  const esTarget = svpKpa(targetTempC);
  return Math.min(100, Math.max(1, (eaTarget / esTarget) * 100));
}

function calcRoMix(tapEc, targetEc, totalL) {
  if (tapEc <= 0 || tapEc <= targetEc) {
    return { tapL: totalL, roL: 0, tapPct: 100, roPct: 0, noRoNeeded: true };
  }
  const ratio = Math.min(1, Math.max(0, targetEc / tapEc));
  const tapL = totalL * ratio;
  const roL = Math.max(0, totalL - tapL);
  const tapPct = Math.round(ratio * 100);
  return { tapL, roL, tapPct, roPct: 100 - tapPct, noRoNeeded: false };
}

function calcMetrics(airTempC, rhPct, leafOffsetC) {
  const leafTempC = airTempC + leafOffsetC;
  const avp = svpKpa(airTempC) * (rhPct / 100);
  const leafVpd = Math.max(0, svpKpa(leafTempC) - avp);
  const gamma = Math.log(rhPct / 100) + (MAGNUS_B * airTempC) / (MAGNUS_C + airTempC);
  const dewPointC = (MAGNUS_C * gamma) / (MAGNUS_B - gamma);
  const spreadC = leafTempC - dewPointC;
  return { leafTempC, leafVpd, dewPointC, spreadC };
}

class KrautControlFieldGuideCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._config = {};
    this._hass = null;
    this._lang = "en";
    this._loadedLang = null;
    this._localeError = null;
    this._langManual = false;
    this._geneticsManual = false;
    this._tab = "diagnostics";
    this._handbookMode = "chapters";
    this._selectedTentIdx = 0;
    this._zoneId = "lower";
    this._symptomId = "n_def";
    this._genetics = "photoperiod";
    this._search = "";
    this._ppfd = 750;
    this._dliMode = "ppfd_to_dli";
    this._targetDli = 35;
    this._hours = 12;
    this._airTemp = 24.5;
    this._rh = 52;
    this._leafOffset = -1.5;
    this._nightTemp = 19.0;
    this._roomTemp = 21.0;
    this._roomRh = 48;
    this._ecVal = 1.4;
    this._tapEc = 0.75;
    this._baseEc = 0.35;
    this._mixLiters = 10;
    this._aiStateByTent = {};
  }

  _aiState(ctx) {
    const key = ctx?.entry_id || ctx?.name || "default";
    if (!this._aiStateByTent[key]) {
      this._aiStateByTent[key] = {
        focus: "",
        busy: false,
        result: null,
        error: null,
      };
    }
    return this._aiStateByTent[key];
  }

  _availableLocales() {
    if (
      Array.isArray(this._config.available_locales) &&
      this._config.available_locales.length > 0
    ) {
      return this._config.available_locales.map((code) =>
        String(code).trim().toLowerCase(),
      );
    }
    return ["en", "de"];
  }

  _normalizeLang(raw) {
    const avail = this._availableLocales();
    const base = String(raw || "en")
      .trim()
      .toLowerCase()
      .replace("_", "-")
      .split("-")[0];
    return avail.includes(base) ? base : avail[0] || "en";
  }

  _localeBaseUrl() {
    return String(
      this._config.locale_base_url || DEFAULT_LOCALE_BASE,
    ).replace(/\/+$/, "");
  }

  _localeCacheKey(lang) {
    return `${this._localeBaseUrl()}|${lang}`;
  }

  _localeData() {
    return (
      _LOCALE_CACHE.get(this._localeCacheKey(this._lang)) ||
      (this._loadedLang
        ? _LOCALE_CACHE.get(this._localeCacheKey(this._loadedLang))
        : null) ||
      _LOCALE_CACHE.get(this._localeCacheKey("en")) ||
      null
    );
  }

  _ensureLocale(lang) {
    const key = this._localeCacheKey(lang);
    if (_LOCALE_CACHE.has(key)) {
      this._loadedLang = lang;
      this._localeError = null;
      return;
    }
    let promise = _LOCALE_INFLIGHT.get(key);
    if (!promise) {
      const base = this._localeBaseUrl();
      const fetchJson = async (code) => {
        const url = `${base}/${encodeURIComponent(code)}.json${_LOCALE_VERSION_QUERY}`;
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} (${code}.json)`);
        }
        return resp.json();
      };
      promise = (async () => {
        try {
          const data = await fetchJson(lang);
          _LOCALE_CACHE.set(key, data);
          return data;
        } catch (err) {
          if (lang !== "en") {
            const fallback = await fetchJson("en");
            _LOCALE_CACHE.set(this._localeCacheKey("en"), fallback);
            _LOCALE_CACHE.set(key, fallback);
            return fallback;
          }
          throw err;
        } finally {
          _LOCALE_INFLIGHT.delete(key);
        }
      })();
      _LOCALE_INFLIGHT.set(key, promise);
    }
    promise
      .then(() => {
        this._localeError = null;
        if (this._lang === lang) {
          this._loadedLang = lang;
        }
        this._render();
      })
      .catch((err) => {
        this._localeError = err?.message || String(err);
        this._render();
      });
  }

  setConfig(config) {
    this._config = config || {};
    if (!this._langManual && this._config.language) {
      this._lang = this._normalizeLang(this._config.language);
    }
    if (!this._geneticsManual && this._config.active_genetics) {
      this._genetics =
        this._config.active_genetics === "autoflower"
          ? "autoflower"
          : "photoperiod";
    }
    this._ensureLocale(this._lang);
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._langManual && !this._config.language && hass) {
      const raw = hass.locale?.language || hass.language || "en";
      const detected = this._normalizeLang(raw);
      if (detected !== this._lang) {
        this._lang = detected;
        this._ensureLocale(this._lang);
        this._render();
        return;
      }
    }
    this._updateLiveDom();
  }

  _tentContexts() {
    return Array.isArray(this._config.tent_contexts)
      ? this._config.tent_contexts
      : [];
  }

  _activeTent() {
    const list = this._tentContexts();
    if (!list.length) return null;
    if (this._selectedTentIdx >= list.length || this._selectedTentIdx < 0) {
      this._selectedTentIdx = 0;
    }
    return list[this._selectedTentIdx];
  }

  _readNumEntity(entityId) {
    if (!entityId || !this._hass || !this._hass.states) return null;
    const st = this._hass.states[entityId];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    const n = Number(st.state);
    return Number.isFinite(n) ? n : null;
  }

  _readBoolEntity(entityId) {
    if (!entityId || !this._hass || !this._hass.states) return null;
    const st = this._hass.states[entityId];
    if (!st || st.state === "unavailable" || st.state === "unknown") return null;
    return st.state === "on";
  }

  _readLive(ctx) {
    if (!ctx) return null;
    const e = ctx.entities || {};
    const snap = ctx.snapshot || {};
    const temp = this._readNumEntity(e.temp) ?? (Number.isFinite(snap.air_temp_c) ? snap.air_temp_c : null);
    const rh = this._readNumEntity(e.rh) ?? (Number.isFinite(snap.rh_pct) ? snap.rh_pct : null);
    const vpd = this._readNumEntity(e.vpd);
    const dpSpread = this._readNumEntity(e.dp_spread);
    const condRisk = this._readBoolEntity(e.condensation_risk);
    const dli = this._readNumEntity(e.dli);
    const ppfd = this._readNumEntity(e.ppfd) ?? (Number.isFinite(snap.ppfd) ? snap.ppfd : null);
    const dryingEq = this._readBoolEntity(e.drying_eq);
    const roomTemp = this._readNumEntity(e.room_temp) ?? (Number.isFinite(snap.room_temp_c) ? snap.room_temp_c : null);
    const roomRh = this._readNumEntity(e.room_rh) ?? (Number.isFinite(snap.room_rh_pct) ? snap.room_rh_pct : null);
    const statusSt = e.status && this._hass?.states ? this._hass.states[e.status] : null;
    const attrLightsOn = statusSt?.attributes?.is_lights_on;
    const isLightsOn =
      typeof attrLightsOn === "boolean"
        ? attrLightsOn
        : typeof ctx.is_lights_on === "boolean"
          ? ctx.is_lights_on
          : true;
    const cfgLeafOffset = isLightsOn
      ? Number.isFinite(ctx.day_leaf_offset_c)
        ? ctx.day_leaf_offset_c
        : -1.5
      : Number.isFinite(ctx.night_leaf_offset_c)
        ? ctx.night_leaf_offset_c
        : 0.0;
    const leafOffset = Number.isFinite(snap.leaf_offset_c)
      ? snap.leaf_offset_c
      : cfgLeafOffset;
    const zones = (Array.isArray(e.zones) ? e.zones : []).map((z) => ({
      name: z.name,
      substrate: z.substrate,
      vwc: this._readNumEntity(z.vwc),
      ec: this._readNumEntity(z.ec),
      ph: this._readNumEntity(z.ph),
      waterTemp: this._readNumEntity(z.water_temp),
    }));
    const jars = (Array.isArray(e.jars) ? e.jars : []).map((j) => ({
      name: j.name,
      rh: this._readNumEntity(j.rh),
      burpThreshold: j.burp_threshold ?? 64,
    }));
    return {
      temp,
      rh,
      vpd,
      dpSpread,
      condRisk,
      dli,
      ppfd,
      dryingEq,
      roomTemp,
      roomRh,
      isLightsOn,
      leafOffset,
      hoursOn: ctx.targets?.hours_on ?? snap.hours_on ?? null,
      zones,
      jars,
    };
  }

  _bandClass(val, band, margin) {
    if (!Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) return "badge-soft";
    if (val >= band[0] && val <= band[1]) return "badge-ok";
    if (val >= band[0] - margin && val <= band[1] + margin) return "badge-warn";
    return "badge-danger";
  }

  _renderLiveChip(label, valStr, targetStr, cls) {
    return `
      <div class="live-chip">
        <div class="live-chip-head">
          <span>${esc(label)}</span>
          <span class="badge ${cls}">${esc(valStr)}</span>
        </div>
        ${targetStr ? `<div class="hint">${esc(targetStr)}</div>` : ""}
      </div>
    `;
  }

  _renderTargetsLiveHtml(t, lang) {
    const ctx = this._activeTent();
    if (!ctx) return "";
    const live = this._readLive(ctx);
    if (!live) return "";
    const tgt = ctx.targets || {};
    const tempBand =
      live.isLightsOn === false && tgt.night_temp_c ? tgt.night_temp_c : tgt.day_temp_c;
    const chips = [];
    if (live.temp !== null) {
      const band = tempBand;
      const tStr = band ? `${t.live_target_prefix}: ${fmtNum(band[0], lang, 1)}–${fmtNum(band[1], lang, 1)} °C` : "";
      chips.push(
        this._renderLiveChip(
          t.calc_air_temp.replace(" (°C)", ""),
          `${fmtNum(live.temp, lang, 1)} °C`,
          tStr,
          this._bandClass(live.temp, band, 1.5),
        ),
      );
    }
    if (live.rh !== null) {
      const band = tgt.rh_pct;
      const cls =
        Number.isFinite(tgt.max_rh_pct) && live.rh > tgt.max_rh_pct
          ? "badge-danger"
          : this._bandClass(live.rh, band, 5);
      const tStr = band ? `${t.live_target_prefix}: ${fmtNum(band[0], lang, 0)}–${fmtNum(band[1], lang, 0)}%` : "";
      chips.push(this._renderLiveChip(t.col_rh, `${fmtNum(live.rh, lang, 0)}%`, tStr, cls));
    }
    if (live.vpd !== null) {
      const band = tgt.vpd_kpa;
      const tStr = band ? `${t.live_target_prefix}: ${fmtNum(band[0], lang, 2)}–${fmtNum(band[1], lang, 2)} kPa` : "";
      chips.push(
        this._renderLiveChip(
          t.col_vpd,
          `${fmtNum(live.vpd, lang, 2)} kPa`,
          tStr,
          this._bandClass(live.vpd, band, 0.2),
        ),
      );
    }
    if (live.dpSpread !== null) {
      const minSp = tgt.dp_spread_c ?? 2.5;
      const cls = live.dpSpread >= minSp ? "badge-ok" : live.dpSpread >= minSp - 0.8 ? "badge-warn" : "badge-danger";
      chips.push(
        this._renderLiveChip(
          t.calc_dp_spread,
          `${fmtNum(live.dpSpread, lang, 1)} °C`,
          `${t.live_target_prefix}: ≥ ${fmtNum(minSp, lang, 1)} °C`,
          cls,
        ),
      );
    }
    if (live.dli !== null) {
      const band = tgt.dli;
      const tStr = band ? `${t.live_target_prefix}: ${fmtNum(band[0], lang, 0)}–${fmtNum(band[1], lang, 0)}` : "";
      chips.push(
        this._renderLiveChip(
          t.col_dli,
          `${fmtNum(live.dli, lang, 1)} mol/m²/d`,
          tStr,
          this._bandClass(live.dli, band, 5),
        ),
      );
    }
    if (live.ppfd !== null) {
      const band = tgt.ppfd;
      const tStr = band ? `${t.live_target_prefix}: ${band[0]}–${band[1]}` : "";
      chips.push(
        this._renderLiveChip(
          t.col_ppfd,
          `${Math.round(live.ppfd)} µmol`,
          tStr,
          this._bandClass(live.ppfd, band, 100),
        ),
      );
    }

    const subChips = [];
    for (const z of live.zones) {
      if (z.vwc !== null) {
        subChips.push(this._renderLiveChip(`${z.name} · VWC`, `${fmtNum(z.vwc, lang, 1)}%`, "", "badge-soft"));
      }
      if (z.ph !== null) {
        const phBand = z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
        subChips.push(
          this._renderLiveChip(
            `${z.name} · pH`,
            fmtNum(z.ph, lang, 2),
            `${t.live_target_prefix}: ${fmtNum(phBand[0], lang, 1)}–${fmtNum(phBand[1], lang, 1)}`,
            this._bandClass(z.ph, phBand, 0.3),
          ),
        );
      }
      if (z.ec !== null) {
        subChips.push(this._renderLiveChip(`${z.name} · EC`, `${fmtNum(z.ec, lang, 2)} mS/cm`, "", "badge-soft"));
      }
      if (z.waterTemp !== null) {
        subChips.push(
          this._renderLiveChip(
            `${z.name} · H₂O`,
            `${fmtNum(z.waterTemp, lang, 1)} °C`,
            `${t.live_target_prefix}: 18–22 °C`,
            this._bandClass(z.waterTemp, [18, 22], 2),
          ),
        );
      }
    }

    const postChips = [];
    if (ctx.phase === "drying" && live.dryingEq !== null) {
      postChips.push(
        this._renderLiveChip(
          "60/60",
          live.dryingEq ? t.live_eq_ready : t.live_eq_pending,
          "",
          live.dryingEq ? "badge-ok" : "badge-soft",
        ),
      );
    }
    for (const j of live.jars) {
      if (j.rh !== null) {
        const cls = j.rh >= j.burpThreshold ? "badge-danger" : this._bandClass(j.rh, [58, 62], 2);
        const note = j.rh >= j.burpThreshold ? t.live_burp_due : t.live_jar_ok;
        postChips.push(this._renderLiveChip(j.name, `${fmtNum(j.rh, lang, 1)}%`, note, cls));
      }
    }

    if (!chips.length && !subChips.length && !postChips.length) return "";
    return `
      <div class="live-box">
        <div class="panel-title" style="margin-bottom: 8px;">⚡ ${esc(t.live_now_title.replace("{tent}", ctx.name))}</div>
        ${chips.length ? `<div class="live-grid">${chips.join("")}</div>` : ""}
        ${subChips.length ? `<div class="hint" style="margin: 8px 0 4px; font-weight: 600;">${esc(t.live_substrate_title)}</div><div class="live-grid">${subChips.join("")}</div>` : ""}
        ${postChips.length ? `<div class="hint" style="margin: 8px 0 4px; font-weight: 600;">${esc(t.live_postharvest_title)}</div><div class="live-grid">${postChips.join("")}</div>` : ""}
      </div>
    `;
  }

  _renderDiagLiveHtml(symptomId, t, lang) {
    const ctx = this._activeTent();
    if (!ctx) return "";
    const live = this._readLive(ctx);
    if (!live) return "";
    const grp = SYMPTOM_LIVE_GROUPS[symptomId] || "light_heat";
    const tgt = ctx.targets || {};
    const tempBand =
      live.isLightsOn === false && tgt.night_temp_c ? tgt.night_temp_c : tgt.day_temp_c;
    const chips = [];

    if (grp === "light_heat") {
      if (live.temp !== null) {
        chips.push(this._renderLiveChip(t.calc_air_temp.replace(" (°C)", ""), `${fmtNum(live.temp, lang, 1)} °C`, "", this._bandClass(live.temp, tempBand, 1.5)));
      }
      if (live.vpd !== null) {
        chips.push(this._renderLiveChip(t.col_vpd, `${fmtNum(live.vpd, lang, 2)} kPa`, "", this._bandClass(live.vpd, tgt.vpd_kpa, 0.2)));
      }
      if (live.ppfd !== null) {
        chips.push(this._renderLiveChip(t.col_ppfd, `${Math.round(live.ppfd)} µmol`, "", this._bandClass(live.ppfd, tgt.ppfd, 100)));
      } else if (live.dli !== null) {
        chips.push(this._renderLiveChip(t.col_dli, `${fmtNum(live.dli, lang, 1)} mol/m²/d`, "", this._bandClass(live.dli, tgt.dli, 5)));
      }
    } else if (grp === "nutrients_vpd") {
      if (live.vpd !== null) {
        chips.push(this._renderLiveChip(t.col_vpd, `${fmtNum(live.vpd, lang, 2)} kPa`, "", this._bandClass(live.vpd, tgt.vpd_kpa, 0.2)));
      }
      for (const z of live.zones) {
        if (z.ph !== null) {
          const phBand = z.substrate === "coco_rockwool" ? [5.6, 6.2] : [6.0, 6.8];
          chips.push(this._renderLiveChip(`${z.name} · pH`, fmtNum(z.ph, lang, 2), "", this._bandClass(z.ph, phBand, 0.3)));
        }
        if (z.ec !== null) {
          chips.push(this._renderLiveChip(`${z.name} · EC`, `${fmtNum(z.ec, lang, 2)} mS/cm`, "", "badge-soft"));
        }
      }
    } else if (grp === "mold") {
      if (live.rh !== null) {
        const cls = Number.isFinite(tgt.max_rh_pct) && live.rh > tgt.max_rh_pct ? "badge-danger" : this._bandClass(live.rh, tgt.rh_pct, 5);
        chips.push(this._renderLiveChip(t.col_rh, `${fmtNum(live.rh, lang, 0)}%`, "", cls));
      }
      if (live.dpSpread !== null) {
        const minSp = tgt.dp_spread_c ?? 2.5;
        chips.push(this._renderLiveChip(t.calc_dp_spread, `${fmtNum(live.dpSpread, lang, 1)} °C`, "", live.dpSpread >= minSp ? "badge-ok" : "badge-danger"));
      }
      if (live.condRisk !== null) {
        chips.push(this._renderLiveChip("Dew / Mold", live.condRisk ? t.condensation_on : t.condensation_off, "", live.condRisk ? "badge-danger" : "badge-ok"));
      }
    } else if (grp === "roots") {
      for (const z of live.zones) {
        if (z.vwc !== null) {
          chips.push(this._renderLiveChip(`${z.name} · VWC`, `${fmtNum(z.vwc, lang, 1)}%`, "", "badge-soft"));
        }
        if (z.waterTemp !== null) {
          chips.push(this._renderLiveChip(`${z.name} · H₂O`, `${fmtNum(z.waterTemp, lang, 1)} °C`, "", this._bandClass(z.waterTemp, [18, 22], 2)));
        }
      }
      if (!chips.length && live.temp !== null) {
        chips.push(this._renderLiveChip(t.calc_air_temp.replace(" (°C)", ""), `${fmtNum(live.temp, lang, 1)} °C`, "", this._bandClass(live.temp, tempBand, 1.5)));
      }
    } else if (grp === "pests") {
      if (live.temp !== null) {
        chips.push(this._renderLiveChip(t.calc_air_temp.replace(" (°C)", ""), `${fmtNum(live.temp, lang, 1)} °C`, "", this._bandClass(live.temp, tempBand, 1.5)));
      }
      if (live.rh !== null) {
        chips.push(this._renderLiveChip(t.col_rh, `${fmtNum(live.rh, lang, 0)}%`, "", this._bandClass(live.rh, tgt.rh_pct, 5)));
      }
    }

    if (!chips.length) return "";
    return `
      <div class="live-diag-box">
        <div class="hint" style="font-weight: 600; margin-bottom: 6px;">⚡ ${esc(t.live_diag_title.replace("{tent}", ctx.name))}</div>
        <div class="live-grid">${chips.join("")}</div>
      </div>
    `;
  }

  _tentBandCompare(val, band, unit, decimals, t, lang) {
    const ctx = this._activeTent();
    if (!ctx || !Array.isArray(band) || band.length < 2 || !Number.isFinite(val)) return null;
    const bandStr = `${fmtNum(band[0], lang, decimals)}–${fmtNum(band[1], lang, decimals)} ${unit}`.trim();
    if (val < band[0]) {
      return {
        text: t.calc_tent_low.replace("{tent}", ctx.name).replace("{band}", bandStr),
        cls: "badge-warn",
      };
    }
    if (val > band[1]) {
      return {
        text: t.calc_tent_high.replace("{tent}", ctx.name).replace("{band}", bandStr),
        cls: "badge-warn",
      };
    }
    return {
      text: t.calc_tent_in.replace("{tent}", ctx.name).replace("{band}", bandStr),
      cls: "badge-ok",
    };
  }

  _updateLiveDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const lang = this._lang;
    const t = loc.ui;
    const targetSlot = root.querySelector('[data-live-slot="targets-bar"]');
    if (targetSlot) {
      targetSlot.innerHTML = this._renderTargetsLiveHtml(t, lang);
    }
    const diagSlot = root.querySelector('[data-live-slot="diag-live"]');
    if (diagSlot) {
      diagSlot.innerHTML = this._renderDiagLiveHtml(this._symptomId, t, lang);
    }
  }

  getCardSize() {
    return 7;
  }

  getGridOptions() {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  _docsUrl(file) {
    const loc = this._localeData();
    const docsLang = loc?.docs_lang || this._lang;
    const base = String(this._config.docs_base_url || DEFAULT_DOCS_BASE).replace(
      /\/+$/,
      "",
    );
    return `${base}/${docsLang}/${file}`;
  }

  _phases() {
    return Array.isArray(this._config.phases) && this._config.phases.length > 0
      ? this._config.phases
      : FALLBACK_PHASES;
  }

  _substrates() {
    return Array.isArray(this._config.substrates) &&
      this._config.substrates.length > 0
      ? this._config.substrates
      : FALLBACK_SUBSTRATES;
  }

  _dliStatus(dli, t) {
    if (dli < 12) return { cls: "badge-info", text: t.dli_bands.low };
    if (dli <= 18) return { cls: "badge-info", text: t.dli_bands.seedling };
    if (dli <= 40) return { cls: "badge-ok", text: t.dli_bands.veg };
    if (dli <= 50) return { cls: "badge-ok", text: t.dli_bands.flower };
    return { cls: "badge-warn", text: t.dli_bands.high };
  }

  _vpdStatus(vpd, t) {
    if (vpd < 0.4) return { cls: "badge-danger", text: t.vpd_bands.low };
    if (vpd <= 0.8) return { cls: "badge-info", text: t.vpd_bands.seedling };
    if (vpd <= 1.2) return { cls: "badge-ok", text: t.vpd_bands.veg };
    if (vpd <= 1.6) return { cls: "badge-ok", text: t.vpd_bands.flower };
    return { cls: "badge-warn", text: t.vpd_bands.high };
  }

  _moldStatus(spread, t) {
    if (spread >= 3.0) return { cls: "badge-ok", text: t.mold_safe };
    if (spread >= 2.0) return { cls: "badge-warn", text: t.mold_watch };
    return { cls: "badge-danger", text: t.mold_risk };
  }

  _renderDiagnostics(loc, lang) {
    const t = loc.ui;
    const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
    const zone = zones.find((z) => z.id === this._zoneId) || zones[0];
    if (!zone) return "";
    const symptom =
      zone.symptoms.find((s) => s.id === this._symptomId) || zone.symptoms[0];
    this._zoneId = zone.id;
    this._symptomId = symptom.id;

    const zonePills = zones
      .map(
        (z) =>
          `<button class="pill ${z.id === zone.id ? "active" : ""}" data-zone="${esc(z.id)}">${esc(z.label)}</button>`,
      )
      .join("");

    const symptomPills = zone.symptoms
      .map(
        (s) =>
          `<button class="pill pill-sub ${s.id === symptom.id ? "active" : ""}" data-symptom="${esc(s.id)}">${esc(s.label)}</button>`,
      )
      .join("");

    const checkItems = symptom.check
      .map((item) => `<li>${esc(item)}</li>`)
      .join("");
    const chFile = symptom.chapter;

    return `
      <div class="section-block">
        <div class="step-label">${esc(t.diag_step1)}</div>
        <div class="zone-picker-wrap">
          ${renderZoneSilhouetteSvg(zone.id)}
          <div class="pill-row" style="margin-bottom: 0; flex: 1;">${zonePills}</div>
        </div>
        <div class="step-label">${esc(t.diag_step2)}</div>
        <div class="pill-row">${symptomPills}</div>
        <div class="result-box">
          <div class="result-header">
            <div>
              <div class="eyebrow">${esc(t.diag_cause)}</div>
              <div class="result-title">${esc(symptom.cause)}</div>
            </div>
            <span class="badge badge-accent">${esc(symptom.tag)}</span>
          </div>
          <div class="diag-visual-row">
            <div class="symptom-svg-card">
              ${renderSymptomSvg(symptom.id)}
              <div class="symptom-svg-caption">${esc(t.diag_svg_caption)}</div>
            </div>
            <div style="flex: 1; min-width: 210px;">
              <p class="result-text" style="margin-top: 0;"><strong>${esc(t.diag_why)}:</strong> ${esc(symptom.why)}</p>
              <div class="result-subhead">${esc(t.diag_check)}</div>
              <div data-live-slot="diag-live">${this._renderDiagLiveHtml(symptom.id, t, lang)}</div>
              <ul class="clean-list">${checkItems}</ul>
            </div>
          </div>
          <div class="result-subhead">${esc(t.diag_action)}</div>
          <p class="result-text">${esc(symptom.action)}</p>
          ${
            symptom.confused
              ? `<p class="result-text"><strong>${esc(t.diag_confused)}:</strong> ${esc(symptom.confused)}</p>`
              : ""
          }
          <div class="result-footer">
            <span class="hint">${esc(t.diag_note)}</span>
            <a class="link-btn" href="${esc(this._docsUrl(chFile))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
          </div>
        </div>
        ${this._renderAiCheckHtml(t)}
      </div>
    `;
  }

  _renderAiCheckHtml(t) {
    const ctx = this._activeTent();
    if (!ctx || !ctx.ai_task_entity || !ctx.entities?.status) return "";
    const ai = this._aiState(ctx);
    let resultHtml = "";
    if (ai.error) {
      resultHtml = `<p class="hint" style="color: var(--error-color, #d9534f); margin-top: 8px;">${esc(t.ai_error)} ${esc(ai.error)}</p>`;
    } else if (ai.result) {
      const camLabel = ai.result.camera_attached
        ? t.ai_cam_yes
        : ai.result.camera_skipped_reason === "dark_period_guard"
          ? t.ai_cam_dark
          : t.ai_cam_no;
      resultHtml = `
        <div class="ai-result-box">
          <div class="status-row" style="margin-bottom: 6px;">
            <span class="badge badge-soft">${esc(ctx.name)}</span>
            <span class="badge ${ai.result.camera_attached ? "badge-ok" : "badge-soft"}">${esc(camLabel)}</span>
          </div>
          <pre class="ai-pre">${esc(ai.result.analysis || "")}</pre>
        </div>
      `;
    }
    return `
      <div class="panel-card" style="margin-top: 12px;">
        <div class="panel-title">✨ ${esc(t.ai_title)} · ${esc(ctx.name)}</div>
        <div class="ai-input-row">
          <input
            id="in-ai-focus"
            class="search-input"
            style="margin-bottom: 0; flex: 1;"
            type="text"
            aria-label="${esc(t.ai_focus_placeholder)}"
            placeholder="${esc(t.ai_focus_placeholder)}"
            value="${esc(ai.focus)}"
          />
          <button class="pill active" id="btn-run-ai" ${ai.busy ? "disabled" : ""}>
            ${esc(ai.busy ? t.ai_running : t.ai_run_btn)}
          </button>
        </div>
        ${resultHtml}
      </div>
    `;
  }

  _nightSpikeStatus(nightRh, t) {
    if (nightRh >= 75) return { text: t.calc_night_risk, cls: "badge-danger" };
    if (nightRh >= 62) return { text: t.calc_night_watch, cls: "badge-warn" };
    return { text: t.calc_night_safe, cls: "badge-ok" };
  }

  _intakeStatus(deltaAh, t) {
    if (deltaAh >= 1.0) return { text: t.calc_intake_dry, cls: "badge-ok" };
    if (deltaAh > 0.2) return { text: t.calc_intake_marginal, cls: "badge-warn" };
    return { text: t.calc_intake_wet, cls: "badge-danger" };
  }

  _renderCalculators(loc) {
    const t = loc.ui;
    const lang = this._lang;
    const locale = loc.number_locale || "en-US";
    const isRev = this._dliMode === "dli_to_ppfd";
    const dli = isRev
      ? this._targetDli
      : (this._ppfd * this._hours * 3600) / 1_000_000;
    const effPpfd = isRev
      ? Math.round((this._targetDli * 1_000_000) / (this._hours * 3600))
      : this._ppfd;
    const luxEst = Math.round(effPpfd / DEFAULT_LUX_FACTOR);
    const dliState = this._dliStatus(dli, t);
    const m = calcMetrics(this._airTemp, this._rh, this._leafOffset);
    const vpdState = this._vpdStatus(m.leafVpd, t);
    const moldState = this._moldStatus(m.spreadC, t);

    const nightRh = estimateRhAtTemp(this._airTemp, this._rh, this._nightTemp);
    const tentAh = absHumidityGm3(this._airTemp, this._rh);
    const roomAh = absHumidityGm3(this._roomTemp, this._roomRh);
    const deltaAh = tentAh - roomAh;
    const nightState = this._nightSpikeStatus(nightRh, t);
    const intakeState = this._intakeStatus(deltaAh, t);

    const ppm500 = Math.round(this._ecVal * 500);
    const ppm640 = Math.round(this._ecVal * 640);
    const ppm700 = Math.round(this._ecVal * 700);
    const mix = calcRoMix(this._tapEc, this._baseEc, this._mixLiters);
    const mixNote = mix.noRoNeeded
      ? t.calc_ro_none
      : t.calc_ro_ratio
          .replace("{tap}", String(mix.tapPct))
          .replace("{ro}", String(mix.roPct))
          .replace("{ec}", fmtNum(this._baseEc, lang, 2));

    const activeCtx = this._activeTent();
    const dliTentBadge = this._tentBandCompare(
      dli,
      activeCtx?.targets?.dli,
      "mol/m²/d",
      0,
      t,
      lang,
    );
    const vpdTentBadge = this._tentBandCompare(
      m.leafVpd,
      activeCtx?.targets?.vpd_kpa,
      "kPa",
      2,
      t,
      lang,
    );
    const hasLive = Boolean(
      activeCtx ||
        (this._config.live_telemetry &&
          typeof this._config.live_telemetry === "object" &&
          Object.keys(this._config.live_telemetry).length > 0),
    );
    const liveBtn = hasLive
      ? `<button class="mini-btn" id="btn-load-live">⚡ ${esc(t.calc_load_live)}</button>`
      : "";

    return `
      <div class="calc-grid">
        <div class="panel-card">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(t.calc_dli_title)}</div>
            <div class="preset-row" style="margin-bottom: 0;">
              <button class="mini-btn ${!isRev ? "active" : ""}" data-dlimode="ppfd_to_dli">${esc(t.calc_mode_ppfd)}</button>
              <button class="mini-btn ${isRev ? "active" : ""}" data-dlimode="dli_to_ppfd">${esc(t.calc_mode_dli)}</button>
            </div>
          </div>
          <div class="preset-row">
            <button class="mini-btn ${this._hours === 12 ? "active" : ""}" data-hours="12">${esc(t.calc_preset_12)}</button>
            <button class="mini-btn ${this._hours === 18 ? "active" : ""}" data-hours="18">${esc(t.calc_preset_18)}</button>
            <button class="mini-btn ${this._hours === 20 ? "active" : ""}" data-hours="20">${esc(t.calc_preset_20)}</button>
          </div>
          ${
            isRev
              ? `
                <label class="slider-row" for="in-target-dli">
                  <span>${esc(t.calc_target_dli)}</span>
                  <strong id="out-target-dli">${fmtNum(this._targetDli, lang, 0)} mol/m²/d</strong>
                </label>
                <input id="in-target-dli" type="range" min="10" max="60" step="1" value="${this._targetDli}" />
              `
              : `
                <label class="slider-row" for="in-ppfd">
                  <span>${esc(t.calc_ppfd)}</span>
                  <strong id="out-ppfd">${this._ppfd}</strong>
                </label>
                <input id="in-ppfd" type="range" min="100" max="1400" step="10" value="${this._ppfd}" />
              `
          }
          <label class="slider-row" for="in-hours">
            <span>${esc(t.calc_hours)}</span>
            <strong id="out-hours">${fmtNum(this._hours, lang)} h</strong>
          </label>
          <input id="in-hours" type="range" min="6" max="24" step="1" value="${this._hours}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(isRev ? t.calc_req_ppfd : t.calc_dli_out)}</div>
              <div class="metric-value" id="out-dli">${
                isRev
                  ? `${effPpfd} <small>µmol/m²/s</small>`
                  : `${fmtNum(dli, lang, 1)} <small>mol/m²/d</small>`
              }</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_lux_est)}</div>
              <div class="metric-value" id="out-lux">${luxEst.toLocaleString(locale)} <small>lx</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-dli-badge" class="badge ${dliState.cls}">${esc(dliState.text)}</span>
            ${
              dliTentBadge
                ? `<span id="out-dli-tent-badge" class="badge ${dliTentBadge.cls}">${esc(dliTentBadge.text)}</span>`
                : ""
            }
          </div>
        </div>

        <div class="panel-card">
          <div class="targets-bar">
            <div class="panel-title" style="margin-bottom: 0;">${esc(t.calc_vpd_title)}</div>
            ${liveBtn}
          </div>
          <label class="slider-row" for="in-air-temp">
            <span>${esc(t.calc_air_temp)}</span>
            <strong id="out-air-temp">${fmtNum(this._airTemp, lang, 1)} °C</strong>
          </label>
          <input id="in-air-temp" type="range" min="14" max="34" step="0.5" value="${this._airTemp}" />
          <label class="slider-row" for="in-rh">
            <span>${esc(t.calc_rh)}</span>
            <strong id="out-rh">${this._rh}%</strong>
          </label>
          <input id="in-rh" type="range" min="30" max="85" step="1" value="${this._rh}" />
          <label class="slider-row" for="in-leaf-offset">
            <span>${esc(t.calc_leaf_offset)}</span>
            <strong id="out-leaf-offset">${this._leafOffset > 0 ? "+" : ""}${fmtNum(this._leafOffset, lang, 1)} °C</strong>
          </label>
          <input id="in-leaf-offset" type="range" min="-3" max="1" step="0.5" value="${this._leafOffset}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_leaf_vpd)}</div>
              <div class="metric-value" id="out-vpd">${fmtNum(m.leafVpd, lang, 2)} <small>kPa</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_leaf_temp)}</div>
              <div class="metric-value" id="out-leaf-temp">${fmtNum(m.leafTempC, lang, 1)} <small>°C</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_dew_point)}</div>
              <div class="metric-value" id="out-dp">${fmtNum(m.dewPointC, lang, 1)} <small>°C</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_dp_spread)}</div>
              <div class="metric-value" id="out-spread">${fmtNum(m.spreadC, lang, 1)} <small>°C</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-vpd-badge" class="badge ${vpdState.cls}">${esc(vpdState.text)}</span>
            <span id="out-mold-badge" class="badge ${moldState.cls}">${esc(moldState.text)}</span>
            ${
              vpdTentBadge
                ? `<span id="out-vpd-tent-badge" class="badge ${vpdTentBadge.cls}">${esc(vpdTentBadge.text)}</span>`
                : ""
            }
          </div>
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_night_title)}</div>
          <label class="slider-row" for="in-night-temp">
            <span>${esc(t.calc_night_temp)}</span>
            <strong id="out-night-temp">${fmtNum(this._nightTemp, lang, 1)} °C</strong>
          </label>
          <input id="in-night-temp" type="range" min="14" max="26" step="0.5" value="${this._nightTemp}" />
          <label class="slider-row" for="in-room-temp">
            <span>${esc(t.calc_room_temp)}</span>
            <strong id="out-room-temp">${fmtNum(this._roomTemp, lang, 1)} °C</strong>
          </label>
          <input id="in-room-temp" type="range" min="12" max="30" step="0.5" value="${this._roomTemp}" />
          <label class="slider-row" for="in-room-rh">
            <span>${esc(t.calc_room_rh)}</span>
            <strong id="out-room-rh">${this._roomRh}%</strong>
          </label>
          <input id="in-room-rh" type="range" min="25" max="85" step="1" value="${this._roomRh}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_night_rh_out)}</div>
              <div class="metric-value" id="out-night-rh">${fmtNum(nightRh, lang, 1)} <small>%</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_delta_ah)}</div>
              <div class="metric-value" id="out-delta-ah">${deltaAh >= 0 ? "+" : ""}${fmtNum(deltaAh, lang, 1)} <small>g/m³</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_tent_ah)}</div>
              <div class="metric-value" id="out-tent-ah">${fmtNum(tentAh, lang, 1)} <small>g/m³</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_room_ah)}</div>
              <div class="metric-value" id="out-room-ah">${fmtNum(roomAh, lang, 1)} <small>g/m³</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-night-badge" class="badge ${nightState.cls}">${esc(nightState.text)}</span>
            <span id="out-intake-badge" class="badge ${intakeState.cls}">${esc(intakeState.text)}</span>
          </div>
        </div>

        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_ec_title)}</div>
          <label class="slider-row" for="in-ec">
            <span>${esc(t.calc_ec_in)}</span>
            <strong id="out-ec">${fmtNum(this._ecVal, lang, 2)} mS/cm</strong>
          </label>
          <input id="in-ec" type="range" min="0" max="3.2" step="0.05" value="${this._ecVal}" />
          <div class="metric-grid" style="grid-template-columns: repeat(3, minmax(0, 1fr));">
            <div class="metric-tile">
              <div class="metric-label">PPM 500</div>
              <div class="metric-value" id="out-ppm-500">${ppm500}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 640</div>
              <div class="metric-value" id="out-ppm-640">${ppm640}</div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">PPM 700</div>
              <div class="metric-value" id="out-ppm-700">${ppm700}</div>
            </div>
          </div>
          <label class="slider-row" for="in-tap-ec">
            <span>${esc(t.calc_tap_ec)}</span>
            <strong id="out-tap-ec">${fmtNum(this._tapEc, lang, 2)} mS/cm</strong>
          </label>
          <input id="in-tap-ec" type="range" min="0.1" max="1.5" step="0.05" value="${this._tapEc}" />
          <label class="slider-row" for="in-base-ec">
            <span>${esc(t.calc_base_ec)}</span>
            <strong id="out-base-ec">${fmtNum(this._baseEc, lang, 2)} mS/cm</strong>
          </label>
          <input id="in-base-ec" type="range" min="0.05" max="0.8" step="0.05" value="${this._baseEc}" />
          <label class="slider-row" for="in-mix-l">
            <span>${esc(t.calc_volume_l)}</span>
            <strong id="out-mix-l">${this._mixLiters} L</strong>
          </label>
          <input id="in-mix-l" type="range" min="1" max="100" step="1" value="${this._mixLiters}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_tap_out)}</div>
              <div class="metric-value" id="out-tap-l">${fmtNum(mix.tapL, lang, 1)} <small>L</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_ro_out)}</div>
              <div class="metric-value" id="out-ro-l">${fmtNum(mix.roL, lang, 1)} <small>L</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-mix-badge" class="badge badge-ok">${esc(mixNote)}</span>
          </div>
        </div>
      </div>
    `;
  }

  _updateCalcDom() {
    const root = this.shadowRoot;
    const loc = this._localeData();
    if (!root || !loc) return;
    const lang = this._lang;
    const locale = loc.number_locale || "en-US";
    const t = loc.ui;
    const isRev = this._dliMode === "dli_to_ppfd";
    const dli = isRev
      ? this._targetDli
      : (this._ppfd * this._hours * 3600) / 1_000_000;
    const effPpfd = isRev
      ? Math.round((this._targetDli * 1_000_000) / (this._hours * 3600))
      : this._ppfd;
    const luxEst = Math.round(effPpfd / DEFAULT_LUX_FACTOR);
    const dliState = this._dliStatus(dli, t);
    const m = calcMetrics(this._airTemp, this._rh, this._leafOffset);
    const vpdState = this._vpdStatus(m.leafVpd, t);
    const moldState = this._moldStatus(m.spreadC, t);

    const nightRh = estimateRhAtTemp(this._airTemp, this._rh, this._nightTemp);
    const tentAh = absHumidityGm3(this._airTemp, this._rh);
    const roomAh = absHumidityGm3(this._roomTemp, this._roomRh);
    const deltaAh = tentAh - roomAh;
    const nightState = this._nightSpikeStatus(nightRh, t);
    const intakeState = this._intakeStatus(deltaAh, t);

    const mix = calcRoMix(this._tapEc, this._baseEc, this._mixLiters);
    const mixNote = mix.noRoNeeded
      ? t.calc_ro_none
      : t.calc_ro_ratio
          .replace("{tap}", String(mix.tapPct))
          .replace("{ro}", String(mix.roPct))
          .replace("{ec}", fmtNum(this._baseEc, lang, 2));

    const setText = (id, text) => {
      const el = root.getElementById(id);
      if (el) el.textContent = text;
    };
    const setHtml = (id, html) => {
      const el = root.getElementById(id);
      if (el) el.innerHTML = html;
    };
    const setBadge = (id, st) => {
      const el = root.getElementById(id);
      if (el) {
        el.className = `badge ${st.cls}`;
        el.textContent = st.text;
      }
    };

    setText("out-ppfd", `${this._ppfd}`);
    setText("out-target-dli", `${fmtNum(this._targetDli, lang, 0)} mol/m²/d`);
    setText("out-hours", `${fmtNum(this._hours, lang)} h`);
    setHtml(
      "out-dli",
      isRev
        ? `${effPpfd} <small>µmol/m²/s</small>`
        : `${fmtNum(dli, lang, 1)} <small>mol/m²/d</small>`,
    );
    setHtml("out-lux", `${luxEst.toLocaleString(locale)} <small>lx</small>`);
    setBadge("out-dli-badge", dliState);
    const activeCtx = this._activeTent();
    const dliTentBadge = this._tentBandCompare(
      dli,
      activeCtx?.targets?.dli,
      "mol/m²/d",
      0,
      t,
      lang,
    );
    if (dliTentBadge) setBadge("out-dli-tent-badge", dliTentBadge);

    setText("out-air-temp", `${fmtNum(this._airTemp, lang, 1)} °C`);
    setText("out-rh", `${this._rh}%`);
    setText(
      "out-leaf-offset",
      `${this._leafOffset > 0 ? "+" : ""}${fmtNum(this._leafOffset, lang, 1)} °C`,
    );
    setHtml("out-vpd", `${fmtNum(m.leafVpd, lang, 2)} <small>kPa</small>`);
    setHtml("out-leaf-temp", `${fmtNum(m.leafTempC, lang, 1)} <small>°C</small>`);
    setHtml("out-dp", `${fmtNum(m.dewPointC, lang, 1)} <small>°C</small>`);
    setHtml("out-spread", `${fmtNum(m.spreadC, lang, 1)} <small>°C</small>`);
    setBadge("out-vpd-badge", vpdState);
    setBadge("out-mold-badge", moldState);
    const vpdTentBadge = this._tentBandCompare(
      m.leafVpd,
      activeCtx?.targets?.vpd_kpa,
      "kPa",
      2,
      t,
      lang,
    );
    if (vpdTentBadge) setBadge("out-vpd-tent-badge", vpdTentBadge);

    setText("out-night-temp", `${fmtNum(this._nightTemp, lang, 1)} °C`);
    setText("out-room-temp", `${fmtNum(this._roomTemp, lang, 1)} °C`);
    setText("out-room-rh", `${this._roomRh}%`);
    setHtml("out-night-rh", `${fmtNum(nightRh, lang, 1)} <small>%</small>`);
    setHtml(
      "out-delta-ah",
      `${deltaAh >= 0 ? "+" : ""}${fmtNum(deltaAh, lang, 1)} <small>g/m³</small>`,
    );
    setHtml("out-tent-ah", `${fmtNum(tentAh, lang, 1)} <small>g/m³</small>`);
    setHtml("out-room-ah", `${fmtNum(roomAh, lang, 1)} <small>g/m³</small>`);
    setBadge("out-night-badge", nightState);
    setBadge("out-intake-badge", intakeState);

    setText("out-ec", `${fmtNum(this._ecVal, lang, 2)} mS/cm`);
    setText("out-ppm-500", `${Math.round(this._ecVal * 500)}`);
    setText("out-ppm-640", `${Math.round(this._ecVal * 640)}`);
    setText("out-ppm-700", `${Math.round(this._ecVal * 700)}`);
    setText("out-tap-ec", `${fmtNum(this._tapEc, lang, 2)} mS/cm`);
    setText("out-base-ec", `${fmtNum(this._baseEc, lang, 2)} mS/cm`);
    setText("out-mix-l", `${this._mixLiters} L`);
    setHtml("out-tap-l", `${fmtNum(mix.tapL, lang, 1)} <small>L</small>`);
    setHtml("out-ro-l", `${fmtNum(mix.roL, lang, 1)} <small>L</small>`);
    setText("out-mix-badge", mixNote);

    root.querySelectorAll("[data-hours]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        Number(btn.getAttribute("data-hours")) === this._hours,
      );
    });
  }

  _renderTargets(t, lang) {
    const activePhase = this._config.active_phase || null;
    const activeSub = this._config.active_substrate || null;
    const activeEntries = Array.isArray(this._config.active_entries)
      ? this._config.active_entries
      : null;
    const isMultiTent = Boolean(activeEntries && activeEntries.length >= 2);
    const deviatingEntries = activeEntries
      ? activeEntries.filter(
          (e) => Array.isArray(e.deviations) && e.deviations.length > 0,
        )
      : [];
    const deviationsHtml =
      deviatingEntries.length > 0
        ? `
          <div class="deviations-box">
            <div class="panel-title" style="margin-bottom: 6px;">${esc(t.deviations_title)}</div>
            ${deviatingEntries
              .map((entry) => {
                const devItems = entry.deviations
                  .map((d) => {
                    const loc = d.i18n?.[lang] || d.i18n?.en || {};
                    const lbl = loc.label || "";
                    const cfg = loc.configured || "";
                    const rec = loc.recommended || "";
                    const src = loc.source || "";
                    return `<li><strong>${esc(lbl)}:</strong> <code>${esc(cfg)}</code> <span class="hint">(${esc(t.deviations_rec)} ${esc(rec)} · ${esc(src)})</span></li>`;
                  })
                  .join("");
                return `
                  <div class="deviation-group">
                    <div class="deviation-tent">${esc(entry.name)}</div>
                    <ul class="clean-list">${devItems}</ul>
                  </div>
                `;
              })
              .join("")}
          </div>
        `
        : "";
    const isAuto = this._genetics === "autoflower";
    const autoHrs = Number(this._config.autoflower_hours_on) || 18;
    const autoOff = Math.max(0, Math.round((24 - autoHrs) * 10) / 10);
    const autoSchedule = `${fmtNum(autoHrs, lang)}/${fmtNum(autoOff, lang)}`;
    const autoBtnLabel = t.targets_genetics_auto.replace("{sched}", autoSchedule);

    let anyAkfCap = false;
    const phaseRows = this._phases()
      .map((p) => {
        const matchedTents = activeEntries
          ? activeEntries.filter((e) => e.phase === p.phase).map((e) => e.name)
          : [];
        const isAct = activeEntries
          ? matchedTents.length > 0
          : p.phase === activePhase;
        const badgeText =
          isMultiTent && matchedTents.length > 0
            ? `${t.active_badge} · ${matchedTents.join(", ")}`
            : t.active_badge;
        const name = p.names?.[lang] || p.names?.en || p.phase;
        const light =
          p.photoperiod_h === 0
            ? "0/24"
            : isAuto
              ? autoSchedule
              : `${fmtNum(p.photoperiod_h, lang)}/${fmtNum(24 - p.photoperiod_h, lang)}`;
        const temp = `${fmtNum(p.day_temp_c[0], lang)}–${fmtNum(p.day_temp_c[1], lang)}° / ${fmtNum(p.night_temp_c[0], lang)}–${fmtNum(p.night_temp_c[1], lang)}°`;
        if (p.akf_rh_cap_active) anyAkfCap = true;
        const rh = `${fmtNum(p.target_rh_pct[0], lang)}–${fmtNum(p.target_rh_pct[1], lang)}%${p.akf_rh_cap_active ? "*" : ""}`;
        const vpd = p.leaf_vpd_kpa
          ? `${fmtNum(p.leaf_vpd_kpa[0], lang, 2)}–${fmtNum(p.leaf_vpd_kpa[1], lang, 2)}`
          : "—";
        const dli = p.dli_mol_m2_d
          ? `${fmtNum(p.dli_mol_m2_d[0], lang)}–${fmtNum(p.dli_mol_m2_d[1], lang)}`
          : "—";
        const ppfdPair = isAuto
          ? p.ppfd_auto || p.ppfd_18h
          : p.ppfd_12h || p.ppfd_18h;
        const ppfd = ppfdPair ? `${ppfdPair[0]}–${ppfdPair[1]}` : "—";
        return `
          <tr class="${isAct ? "row-active" : ""}">
            <td><strong>${esc(name)}</strong>${isAct ? ` <span class="badge badge-ok">${esc(badgeText)}</span>` : ""}</td>
            <td><code>${esc(light)}</code></td>
            <td>${esc(temp)}</td>
            <td>${esc(rh)}</td>
            <td>${esc(vpd)}</td>
            <td>${esc(dli)}</td>
            <td>${esc(ppfd)}</td>
          </tr>
        `;
      })
      .join("");

    const subRows = this._substrates()
      .map((s) => {
        const matchedTents = activeEntries
          ? activeEntries
              .filter(
                (e) =>
                  Array.isArray(e.substrates) &&
                  e.substrates.includes(s.substrate),
              )
              .map((e) => e.name)
          : [];
        const isAct = activeEntries
          ? matchedTents.length > 0
          : s.substrate === activeSub;
        const badgeText =
          isMultiTent && matchedTents.length > 0
            ? `${t.active_badge} · ${matchedTents.join(", ")}`
            : t.active_badge;
        const name = s.names?.[lang] || s.names?.en || s.substrate;
        const sLoc = s.i18n?.[lang] || s.i18n?.en || {};
        const ecVeg = sLoc.ec_veg || "";
        const ecFlw = sLoc.ec_flower || "";
        const ec = ecVeg === ecFlw ? ecVeg : `${ecVeg} / ${ecFlw}`;
        const ph = sLoc.ph_range || "";
        return `
          <tr class="${isAct ? "row-active" : ""}">
            <td><strong>${esc(name)}</strong>${isAct ? ` <span class="badge badge-ok">${esc(badgeText)}</span>` : ""}</td>
            <td>${fmtNum(s.veg_vwc_pct[0], lang)}–${fmtNum(s.veg_vwc_pct[1], lang)}% / ${fmtNum(s.flower_vwc_pct[0], lang)}–${fmtNum(s.flower_vwc_pct[1], lang)}%</td>
            <td>${s.pulse_seconds}s / ${s.soak_minutes}m</td>
            <td><code>${esc(ph)}</code></td>
            <td><code>${esc(ec)}</code></td>
          </tr>
        `;
      })
      .join("");

    const akfNoteHtml = anyAkfCap
      ? `<div class="hint" style="margin-top: 6px;">${esc(t.targets_akf_note)}</div>`
      : "";

    return `
      <div class="section-block">
        <div data-live-slot="targets-bar">${this._renderTargetsLiveHtml(t, lang)}</div>
        ${deviationsHtml}
        <div class="targets-bar">
          <div class="panel-title">${esc(t.targets_phases)}</div>
          <div class="preset-row">
            <button class="mini-btn ${!isAuto ? "active" : ""}" data-genetics="photoperiod">${esc(t.targets_genetics_photo)}</button>
            <button class="mini-btn ${isAuto ? "active" : ""}" data-genetics="autoflower">${esc(autoBtnLabel)}</button>
          </div>
        </div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t.col_phase)}</th>
                <th>${esc(t.col_light)}</th>
                <th>${esc(t.col_temp)}</th>
                <th>${esc(t.col_rh)}</th>
                <th>${esc(t.col_vpd)}</th>
                <th>${esc(t.col_dli)}</th>
                <th>${esc(t.col_ppfd)}</th>
              </tr>
            </thead>
            <tbody>${phaseRows}</tbody>
          </table>
        </div>
        ${akfNoteHtml}

        <div class="panel-title" style="margin-top: 16px;">${esc(t.targets_substrates)}</div>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>${esc(t.col_sub)}</th>
                <th>${esc(t.col_vwc)}</th>
                <th>${esc(t.col_pulse)}</th>
                <th>${esc(t.col_ph)}</th>
                <th>${esc(t.col_ec)}</th>
              </tr>
            </thead>
            <tbody>${subRows}</tbody>
          </table>
        </div>

        <div class="checklist-box">
          <div class="panel-title" style="margin-bottom: 4px;">${esc(t.drying_checklist_title)}</div>
          <div class="hint" style="margin-bottom: 6px;">${esc(t.drying_checklist_note)}</div>
          <ul class="clean-list">
            ${t.drying_checklist_items.map((item) => `<li>${esc(item)}</li>`).join("")}
          </ul>
        </div>
      </div>
    `;
  }

  _renderChapters(loc) {
    const t = loc.ui;
    const q = this._search.trim().toLowerCase();
    const isGlossary = this._handbookMode === "glossary";
    const toggleHtml = `
      <div class="pill-row" style="margin-bottom: 10px;">
        <button class="pill ${!isGlossary ? "active" : ""}" data-hbmode="chapters">${esc(t.hb_chapters)}</button>
        <button class="pill ${isGlossary ? "active" : ""}" data-hbmode="glossary">${esc(t.hb_glossary)}</button>
      </div>
    `;

    if (isGlossary) {
      const glossary = Array.isArray(loc.glossary) ? loc.glossary : [];
      const matchedTerms = glossary.filter((item) => {
        if (!q) return true;
        const hay = [item.term, item.def, item.cat].join(" ").toLowerCase();
        return hay.includes(q);
      });
      const glossFile = loc.glossary_file || "glossary.md";
      const rows =
        matchedTerms.length > 0
          ? matchedTerms
              .map(
                (item) => `
                  <div class="chapter-card">
                    <div class="chapter-head">
                      <strong>${esc(item.term)}</strong>
                      <span class="badge-soft">${esc(item.cat)}</span>
                    </div>
                    <p class="hint" style="margin: 4px 0 6px;">${esc(item.def)}</p>
                    <a class="link-btn" href="${esc(this._docsUrl(item.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
                  </div>
                `,
              )
              .join("")
          : `<p class="hint">${esc(t.no_glossary_matches)}</p>`;
      return `
        <div class="section-block">
          ${toggleHtml}
          <input
            id="in-search"
            class="search-input"
            type="search"
            aria-label="${esc(t.glossary_search_placeholder)}"
            placeholder="${esc(t.glossary_search_placeholder)}"
            value="${esc(this._search)}"
          />
          <div class="chapter-grid">${rows}</div>
          <p class="hint" style="margin-top: 10px;">
            <a class="link-btn" href="${esc(this._docsUrl(glossFile))}" target="_blank" rel="noopener noreferrer">${esc(t.open_glossary)} ↗</a>
          </p>
        </div>
      `;
    }

    const chapters = Array.isArray(loc.chapters) ? loc.chapters : [];
    const matched = chapters.filter((ch) => {
      if (!q) return true;
      const hay = [ch.num, ch.title, ch.keywords, ...(ch.points || [])]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const cards =
      matched.length > 0
        ? matched
            .map((ch) => {
              const points = (ch.points || [])
                .map((pt) => `<li>${esc(pt)}</li>`)
                .join("");
              return `
                <div class="chapter-card">
                  <div class="chapter-head">
                    <span class="chapter-num">${esc(ch.num)}</span>
                    <strong>${esc(ch.title)}</strong>
                  </div>
                  <ul class="clean-list">${points}</ul>
                  <a class="link-btn" href="${esc(this._docsUrl(ch.file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
                </div>
              `;
            })
            .join("")
        : `<p class="hint">${esc(t.no_matches)}</p>`;

    return `
      <div class="section-block">
        ${toggleHtml}
        <input
          id="in-search"
          class="search-input"
          type="search"
          aria-label="${esc(t.search_placeholder)}"
          placeholder="${esc(t.search_placeholder)}"
          value="${esc(this._search)}"
        />
        <div class="chapter-grid">${cards}</div>
      </div>
    `;
  }

  _render() {
    if (!this.shadowRoot) return;
    const loc = this._localeData();
    if (!loc) {
      this._ensureLocale(this._lang);
      const msg = this._localeError
        ? `Failed to load Field Guide translations (${esc(this._localeError)}).`
        : "Loading Kraut Field Guide…";
      this.shadowRoot.innerHTML = `<ha-card style="padding:16px;"><div style="font-size:0.9rem;color:var(--secondary-text-color);">${msg}</div></ha-card>`;
      return;
    }

    const lang = this._lang;
    const t = loc.ui;

    let body = "";
    if (this._tab === "diagnostics") {
      body = this._renderDiagnostics(loc, lang);
    } else if (this._tab === "calculators") {
      body = this._renderCalculators(loc);
    } else if (this._tab === "targets") {
      body = this._renderTargets(t, lang);
    } else {
      body = this._renderChapters(loc);
    }

    const tabsHtml = ["diagnostics", "calculators", "targets", "chapters"]
      .map(
        (key) =>
          `<button class="tab-btn ${this._tab === key ? "active" : ""}" role="tab" aria-selected="${this._tab === key ? "true" : "false"}" data-tab="${key}">${esc(t.tabs[key])}</button>`,
      )
      .join("");

    this.shadowRoot.innerHTML = `
      <style>
        :host { display: block; }
        ha-card {
          padding: 16px;
          color: var(--primary-text-color);
          background: var(--ha-card-background, var(--card-background-color, #fff));
        }
        .header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 12px;
        }
        .title {
          font-size: 1.2rem;
          font-weight: 600;
          line-height: 1.25;
        }
        .subtitle {
          font-size: 0.85rem;
          color: var(--secondary-text-color);
          margin-top: 2px;
        }
        .lang-switch {
          display: inline-flex;
          border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
          border-radius: 999px;
          overflow: hidden;
        }
        .lang-btn {
          border: 0;
          background: transparent;
          color: var(--secondary-text-color);
          padding: 5px 12px;
          font-size: 0.8rem;
          font-weight: 600;
          cursor: pointer;
        }
        .lang-btn.active {
          background: var(--primary-color, #03a9f4);
          color: var(--text-primary-color, #fff);
        }
        .tab-bar {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          border-bottom: 1px solid var(--divider-color, rgba(127,127,127,0.25));
          padding-bottom: 10px;
          margin-bottom: 14px;
        }
        .tab-btn {
          border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
          background: transparent;
          color: var(--primary-text-color);
          border-radius: 999px;
          padding: 7px 14px;
          font-size: 0.88rem;
          font-weight: 500;
          cursor: pointer;
          transition: background 0.15s ease;
        }
        .tab-btn.active {
          background: var(--primary-color, #03a9f4);
          border-color: var(--primary-color, #03a9f4);
          color: var(--text-primary-color, #fff);
        }
        .step-label {
          font-size: 0.84rem;
          font-weight: 600;
          color: var(--secondary-text-color);
          margin: 10px 0 6px;
        }
        .pill-row, .preset-row, .status-row {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-bottom: 8px;
        }
        .pill, .mini-btn {
          border: 1px solid var(--divider-color, rgba(127,127,127,0.3));
          background: var(--secondary-background-color, rgba(127,127,127,0.08));
          color: var(--primary-text-color);
          border-radius: 10px;
          padding: 7px 11px;
          font-size: 0.83rem;
          cursor: pointer;
          text-align: left;
        }
        .mini-btn { padding: 5px 10px; font-size: 0.78rem; }
        .pill.active, .mini-btn.active {
          border-color: var(--primary-color, #03a9f4);
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
          font-weight: 600;
        }
        .result-box, .panel-card, .chapter-card {
          border: 1px solid var(--divider-color, rgba(127,127,127,0.28));
          border-radius: 12px;
          padding: 14px;
          background: var(--secondary-background-color, rgba(127,127,127,0.05));
        }
        .result-box { margin-top: 10px; }
        .result-header {
          display: flex;
          justify-content: space-between;
          align-items: flex-start;
          gap: 10px;
          flex-wrap: wrap;
          margin-bottom: 8px;
        }
        .eyebrow {
          font-size: 0.74rem;
          text-transform: uppercase;
          letter-spacing: 0.04em;
          color: var(--secondary-text-color);
        }
        .result-title, .panel-title {
          font-size: 1.02rem;
          font-weight: 600;
        }
        .panel-title { margin-bottom: 10px; }
        .result-subhead {
          font-size: 0.84rem;
          font-weight: 600;
          margin: 10px 0 4px;
        }
        .result-text {
          margin: 4px 0;
          font-size: 0.9rem;
          line-height: 1.48;
        }
        .clean-list {
          margin: 4px 0 8px;
          padding-left: 18px;
          font-size: 0.88rem;
          line-height: 1.48;
        }
        .clean-list li { margin-bottom: 4px; }
        .result-footer {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
          margin-top: 12px;
          padding-top: 10px;
          border-top: 1px solid var(--divider-color, rgba(127,127,127,0.22));
        }
        .hint {
          font-size: 0.8rem;
          color: var(--secondary-text-color);
        }
        .link-btn {
          display: inline-block;
          color: var(--primary-color, #03a9f4);
          font-size: 0.84rem;
          font-weight: 600;
          text-decoration: none;
        }
        .link-btn:hover { text-decoration: underline; }
        .badge {
          display: inline-block;
          padding: 3px 9px;
          border-radius: 999px;
          font-size: 0.76rem;
          font-weight: 600;
        }
        .badge-accent {
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
          color: var(--primary-text-color);
        }
        .badge-ok {
          background: rgba(76, 175, 80, 0.2);
          color: var(--success-color, #4caf50);
        }
        .badge-info {
          background: rgba(33, 150, 243, 0.2);
          color: var(--info-color, #2196f3);
        }
        .badge-warn {
          background: rgba(255, 152, 0, 0.22);
          color: var(--warning-color, #ff9800);
        }
        .badge-danger {
          background: rgba(244, 67, 54, 0.22);
          color: var(--error-color, #f44336);
        }
        .calc-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
          gap: 14px;
        }
        .slider-row {
          display: flex;
          justify-content: space-between;
          font-size: 0.84rem;
          margin-top: 8px;
        }
        input[type="range"] {
          width: 100%;
          accent-color: var(--primary-color, #03a9f4);
          margin: 4px 0 2px;
        }
        .metric-grid {
          display: grid;
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 8px;
          margin: 12px 0 8px;
        }
        .metric-tile {
          border-radius: 10px;
          padding: 8px 10px;
          background: var(--ha-card-background, var(--card-background-color, #fff));
          border: 1px solid var(--divider-color, rgba(127,127,127,0.22));
        }
        .metric-label {
          font-size: 0.74rem;
          color: var(--secondary-text-color);
        }
        .metric-value {
          font-size: 1.05rem;
          font-weight: 700;
          margin-top: 2px;
        }
        .metric-value small {
          font-size: 0.74rem;
          font-weight: 500;
          color: var(--secondary-text-color);
        }
        .targets-bar {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 6px;
        }
        .table-wrap { overflow-x: auto; }
        table {
          width: 100%;
          border-collapse: collapse;
          font-size: 0.84rem;
        }
        th, td {
          padding: 7px 8px;
          text-align: left;
          border-bottom: 1px solid var(--divider-color, rgba(127,127,127,0.22));
          white-space: nowrap;
        }
        th {
          font-size: 0.78rem;
          color: var(--secondary-text-color);
          font-weight: 600;
        }
        tr.row-active {
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
        }
        .search-input {
          width: 100%;
          box-sizing: border-box;
          padding: 9px 12px;
          margin-bottom: 12px;
          border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(127,127,127,0.35));
          background: var(--ha-card-background, var(--card-background-color, #fff));
          color: var(--primary-text-color);
          font-size: 0.9rem;
        }
        .chapter-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
          gap: 10px;
        }
        .chapter-head {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 6px;
          font-size: 0.94rem;
        }
        .chapter-num {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 24px;
          height: 24px;
          border-radius: 6px;
          font-size: 0.76rem;
          font-weight: 700;
          background: var(--primary-color, #03a9f4);
          color: var(--text-primary-color, #fff);
        }
        .checklist-box {
          margin-top: 16px;
          padding: 12px 14px;
          border-radius: 10px;
          border: 1px solid var(--divider-color, rgba(127,127,127,0.22));
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 4%, transparent);
        }
        .deviations-box {
          margin-bottom: 14px;
          padding: 12px 14px;
          border-radius: 10px;
          border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 45%, transparent);
          background: color-mix(in srgb, var(--warning-color, #ff9800) 8%, transparent);
        }
        .deviation-group + .deviation-group {
          margin-top: 8px;
          padding-top: 8px;
          border-top: 1px solid var(--divider-color, rgba(127,127,127,0.2));
        }
        .deviation-tent {
          font-size: 0.86rem;
          font-weight: 700;
          margin-bottom: 4px;
        }
        .card-footer {
          margin-top: 14px;
          padding-top: 10px;
          border-top: 1px solid var(--divider-color, rgba(127,127,127,0.2));
          font-size: 0.78rem;
          color: var(--secondary-text-color);
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          align-items: center;
        }
        .footer-link {
          color: var(--secondary-text-color);
          text-decoration: underline;
          text-underline-offset: 2px;
        }
        .footer-link:hover {
          color: var(--primary-color, #03a9f4);
        }
        .header-controls {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-wrap: wrap;
        }
        .tent-select {
          border: 1px solid var(--divider-color, rgba(127,127,127,0.35));
          background: var(--secondary-background-color, rgba(127,127,127,0.08));
          color: var(--primary-text-color);
          border-radius: 999px;
          padding: 4px 10px;
          font-size: 0.8rem;
          font-weight: 600;
        }
        .live-box, .live-diag-box {
          margin-bottom: 12px;
          padding: 10px 12px;
          border-radius: 10px;
          border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 35%, transparent);
          background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, transparent);
        }
        .live-diag-box { margin: 6px 0 8px; }
        .live-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 8px;
        }
        .live-chip {
          padding: 6px 8px;
          border-radius: 8px;
          background: var(--ha-card-background, var(--card-background-color, rgba(127,127,127,0.08)));
          border: 1px solid var(--divider-color, rgba(127,127,127,0.2));
        }
        .live-chip-head {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 6px;
          font-size: 0.78rem;
          font-weight: 600;
        }
        .zone-picker-wrap {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 8px;
        }
        .zone-svg {
          flex-shrink: 0;
          border-radius: 8px;
          border: 1px solid var(--divider-color, rgba(127,127,127,0.25));
          background: var(--secondary-background-color, rgba(127,127,127,0.06));
          padding: 3px;
        }
        .diag-visual-row {
          display: flex;
          flex-wrap: wrap;
          gap: 14px;
          align-items: flex-start;
          margin: 8px 0;
        }
        .symptom-svg-card {
          width: 132px;
          flex-shrink: 0;
          text-align: center;
        }
        .symptom-svg {
          display: block;
          margin: 0 auto;
        }
        .symptom-svg-caption {
          font-size: 0.7rem;
          line-height: 1.25;
          color: var(--secondary-text-color);
          margin-top: 4px;
        }
        .ai-input-row {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          align-items: center;
        }
        .ai-result-box {
          margin-top: 10px;
          padding: 10px 12px;
          border-radius: 8px;
          border: 1px solid var(--divider-color, rgba(127,127,127,0.28));
          background: var(--ha-card-background, var(--card-background-color, rgba(127,127,127,0.06)));
        }
        .ai-pre {
          margin: 0;
          white-space: pre-wrap;
          font-family: inherit;
          font-size: 0.84rem;
          line-height: 1.45;
        }
      </style>
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${esc(t.title)}</div>
            <div class="subtitle">${esc(t.subtitle)}</div>
          </div>
          <div class="header-controls">
            ${
              this._tentContexts().length >= 2
                ? `<select id="sel-tent" class="tent-select" aria-label="${esc(t.tent_selector_label)}">${this._tentContexts()
                    .map(
                      (c, idx) =>
                        `<option value="${idx}" ${idx === this._selectedTentIdx ? "selected" : ""}>${esc(c.name)}</option>`,
                    )
                    .join("")}</select>`
                : ""
            }
            <div class="lang-switch" role="group" aria-label="Language">
              ${this._availableLocales()
                .map(
                  (code) =>
                    `<button class="lang-btn ${lang === code ? "active" : ""}" data-lang="${esc(code)}">${esc(code.toUpperCase())}</button>`,
                )
                .join("")}
            </div>
          </div>
        </div>
        <div class="tab-bar" role="tablist">${tabsHtml}</div>
        ${body}
        <div class="card-footer">
          <span>${esc(t.footer_prefix)}</span>
          <a class="footer-link" href="https://github.com/sponsors/manndreas" target="_blank" rel="noopener noreferrer">${esc(t.footer_sponsors)}</a>
          <span>·</span>
          <a class="footer-link" href="https://ko-fi.com/manndreas" target="_blank" rel="noopener noreferrer">${esc(t.footer_kofi)}</a>
        </div>
      </ha-card>
    `;

    this._bindEvents();
  }

  _bindEvents() {
    const root = this.shadowRoot;
    if (!root) return;

    root.querySelectorAll("[data-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-lang");
        if (next && this._availableLocales().includes(next)) {
          this._lang = next;
          this._langManual = true;
          this._ensureLocale(next);
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = btn.getAttribute("data-tab");
        if (next) {
          this._tab = next;
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-hbmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.getAttribute("data-hbmode");
        if (nextMode === "chapters" || nextMode === "glossary") {
          this._handbookMode = nextMode;
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-zone]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextZone = btn.getAttribute("data-zone");
        const zones = this._localeData()?.triage_zones || [];
        const found = zones.find((z) => z.id === nextZone);
        if (found) {
          this._zoneId = found.id;
          this._symptomId = found.symptoms[0].id;
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-symptom]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextSym = btn.getAttribute("data-symptom");
        if (nextSym) {
          this._symptomId = nextSym;
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-genetics]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextGen = btn.getAttribute("data-genetics");
        if (nextGen === "photoperiod" || nextGen === "autoflower") {
          this._genetics = nextGen;
          this._geneticsManual = true;
          this._render();
        }
      });
    });

    const selTent = root.getElementById("sel-tent");
    if (selTent) {
      selTent.addEventListener("change", () => {
        const idx = Number(selTent.value);
        if (Number.isInteger(idx) && idx >= 0) {
          this._selectedTentIdx = idx;
          const nextCtx = this._activeTent();
          if (!this._geneticsManual && nextCtx?.genetics) {
            this._genetics =
              nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
          }
          this._render();
        }
      });
    }

    const loadLiveBtn = root.getElementById("btn-load-live");
    if (loadLiveBtn) {
      loadLiveBtn.addEventListener("click", () => {
        const ctx = this._activeTent();
        const live = ctx ? this._readLive(ctx) : null;
        const fallback = this._config.live_telemetry || {};
        const clamp = (v, lo, hi, step) => {
          const snapped = Math.round(v / step) * step;
          return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
        };
        const airTemp = live?.temp ?? fallback.air_temp_c;
        const rhPct = live?.rh ?? fallback.rh_pct;
        const leafOffset = live?.leafOffset ?? fallback.leaf_offset_c;
        const ppfd = live?.ppfd ?? fallback.ppfd;
        const hoursOn = live?.hoursOn ?? fallback.hours_on;
        const roomTemp = live?.roomTemp ?? fallback.room_temp_c;
        const roomRh = live?.roomRh ?? fallback.room_rh_pct;
        if (Number.isFinite(airTemp)) {
          this._airTemp = clamp(airTemp, 14, 34, 0.5);
        }
        if (Number.isFinite(rhPct)) {
          this._rh = clamp(rhPct, 30, 85, 1);
        }
        if (Number.isFinite(leafOffset)) {
          this._leafOffset = clamp(leafOffset, -3, 1, 0.5);
        }
        if (Number.isFinite(ppfd)) {
          this._ppfd = clamp(ppfd, 100, 1400, 10);
        }
        if (Number.isFinite(hoursOn)) {
          this._hours = clamp(hoursOn, 6, 24, 1);
        }
        if (Number.isFinite(roomTemp)) {
          this._roomTemp = clamp(roomTemp, 12, 30, 0.5);
        }
        if (Number.isFinite(roomRh)) {
          this._roomRh = clamp(roomRh, 25, 85, 1);
        }
        this._render();
      });
    }

    root.querySelectorAll("[data-dlimode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.getAttribute("data-dlimode");
        if (mode === "ppfd_to_dli" || mode === "dli_to_ppfd") {
          this._dliMode = mode;
          this._render();
        }
      });
    });

    root.querySelectorAll("[data-hours]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const hrs = Number(btn.getAttribute("data-hours"));
        if (Number.isFinite(hrs)) {
          this._hours = hrs;
          const hoursInput = root.getElementById("in-hours");
          if (hoursInput) hoursInput.value = String(hrs);
          this._updateCalcDom();
        }
      });
    });

    const bindRange = (id, setter) => {
      const el = root.getElementById(id);
      if (el) {
        el.addEventListener("input", () => {
          setter(Number(el.value));
          this._updateCalcDom();
        });
      }
    };
    bindRange("in-ppfd", (v) => {
      this._ppfd = v;
    });
    bindRange("in-target-dli", (v) => {
      this._targetDli = v;
    });
    bindRange("in-hours", (v) => {
      this._hours = v;
    });
    bindRange("in-air-temp", (v) => {
      this._airTemp = v;
    });
    bindRange("in-rh", (v) => {
      this._rh = v;
    });
    bindRange("in-leaf-offset", (v) => {
      this._leafOffset = v;
    });
    bindRange("in-night-temp", (v) => {
      this._nightTemp = v;
    });
    bindRange("in-room-temp", (v) => {
      this._roomTemp = v;
    });
    bindRange("in-room-rh", (v) => {
      this._roomRh = v;
    });
    bindRange("in-ec", (v) => {
      this._ecVal = v;
    });
    bindRange("in-tap-ec", (v) => {
      this._tapEc = v;
    });
    bindRange("in-base-ec", (v) => {
      this._baseEc = v;
    });
    bindRange("in-mix-l", (v) => {
      this._mixLiters = v;
    });

    const aiFocusInput = root.getElementById("in-ai-focus");
    if (aiFocusInput) {
      aiFocusInput.addEventListener("input", () => {
        const ctx = this._activeTent();
        if (ctx) {
          this._aiState(ctx).focus = aiFocusInput.value;
        }
      });
    }

    const aiRunBtn = root.getElementById("btn-run-ai");
    if (aiRunBtn) {
      aiRunBtn.addEventListener("click", async () => {
        const ctx = this._activeTent();
        if (!ctx || !ctx.entities?.status || !this._hass) return;
        const ai = this._aiState(ctx);
        if (ai.busy) return;
        ai.busy = true;
        ai.error = null;
        this._render();
        try {
          const svcData = {};
          if (ai.focus.trim()) {
            svcData.focus = ai.focus.trim();
          }
          const resp = await this._hass.callWS({
            type: "call_service",
            domain: "kraut_control",
            service: "analyze_growbox",
            target: { entity_id: ctx.entities.status },
            service_data: svcData,
            return_response: true,
          });
          ai.result = resp?.response || resp || null;
        } catch (err) {
          ai.error = err?.message || String(err);
        } finally {
          ai.busy = false;
          this._render();
        }
      });
    }

    const searchInput = root.getElementById("in-search");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        const caret = searchInput.selectionStart;
        this._search = searchInput.value;
        this._render();
        const fresh = this.shadowRoot?.getElementById("in-search");
        if (fresh) {
          fresh.focus();
          if (caret !== null) {
            fresh.setSelectionRange(caret, caret);
          }
        }
      });
    }
  }
}

if (!customElements.get("kraut-control-field-guide-card")) {
  customElements.define(
    "kraut-control-field-guide-card",
    KrautControlFieldGuideCard,
  );
}

window.customCards = window.customCards || [];
if (
  !window.customCards.some((c) => c.type === "kraut-control-field-guide-card")
) {
  window.customCards.push({
    type: "kraut-control-field-guide-card",
    name: "KrautControl Field Guide",
    description:
      "Bilingual (EN/DE) interactive leaf-symptom triage, PPFD/DLI & Leaf-VPD calculators, and growing reference.",
  });
}
