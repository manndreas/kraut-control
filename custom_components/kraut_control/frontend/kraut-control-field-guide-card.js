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

const UI = {
  en: {
    title: "Kraut Field Guide",
    subtitle: "Science-backed indoor cultivation reference",
    tabs: {
      diagnostics: "Diagnostics",
      calculators: "Calculators",
      targets: "Targets",
      chapters: "Handbook",
    },
    diag_step1: "1. Where did the symptom appear first?",
    diag_step2: "2. What matches best?",
    diag_cause: "Likely Cause",
    diag_why: "Physiology",
    diag_check: "Check First",
    diag_action: "Recommended Action",
    diag_confused: "Often confused with",
    diag_svg_caption: "Schematic pattern — real symptoms vary by cultivar and stage.",
    diag_note:
      "Tip: Old damaged leaves will not turn green again — always judge recovery on NEW growth.",
    read_chapter: "Read full chapter on GitHub",
    calc_dli_title: "PPFD ↔ DLI Light Calculator",
    calc_mode_ppfd: "PPFD → DLI",
    calc_mode_dli: "DLI → PPFD",
    calc_target_dli: "Target DLI (mol/m²/d)",
    calc_req_ppfd: "Required Canopy PPFD",
    calc_preset_12: "12h Photo",
    calc_preset_18: "18h Veg / Auto",
    calc_preset_20: "20h Auto",
    calc_load_live: "Load live tent values",
    calc_ppfd: "Canopy PPFD (µmol/m²/s)",
    calc_hours: "Photoperiod (hours/day)",
    calc_dli_out: "Daily Light Integral (DLI)",
    calc_lux_est: "Approx. White LED Lux",
    calc_vpd_title: "Leaf VPD & Dew-Point Calculator",
    calc_night_title: "Night-Spike & Air-Exchange (g/m³)",
    calc_night_temp: "Lights-off night temp (°C)",
    calc_room_temp: "Lung-Room intake temp (°C)",
    calc_room_rh: "Lung-Room intake RH (%)",
    calc_night_rh_out: "Predicted lights-off RH",
    calc_tent_ah: "Tent abs. humidity",
    calc_room_ah: "Room abs. humidity",
    calc_delta_ah: "Delta (Tent − Room)",
    calc_night_safe: "Night RH stays manageable",
    calc_night_watch: "Elevated night RH — use Pre-Dark Purge",
    calc_night_risk: "High condensation / Botrytis risk!",
    calc_intake_dry: "Exhaust can dry tent ✓ (room air drier)",
    calc_intake_marginal: "Marginal drying potential (small Δ g/m³)",
    calc_intake_wet: "Intake air too wet — dehumidifier needed",
    calc_ec_title: "EC ↔ PPM & Tap / RO Water Mix",
    calc_ec_in: "Solution EC (mS/cm)",
    calc_tap_ec: "Tap water EC (mS/cm)",
    calc_base_ec: "Target base EC (mS/cm)",
    calc_volume_l: "Batch volume (L)",
    calc_tap_out: "Tap water",
    calc_ro_out: "RO / distilled water",
    calc_ro_none: "Tap water is already ≤ target base EC (0 L RO needed)",
    calc_ro_ratio: "Mix {tap}% tap + {ro}% RO for {ec} mS/cm base",
    calc_air_temp: "Air Temperature (°C)",
    calc_rh: "Relative Humidity (%)",
    calc_leaf_offset: "Leaf Temp Offset (°C)",
    calc_leaf_temp: "Leaf Temp",
    calc_leaf_vpd: "Leaf VPD",
    calc_dew_point: "Dew Point",
    calc_dp_spread: "Dew-Point Spread",
    dli_bands: {
      low: "Low / Propagation",
      seedling: "Seedling / Clone (12–18)",
      veg: "Vegetative (20–40)",
      flower: "Peak Flower (40–50)",
      high: "Very High — needs top climate / CO₂ (50+)",
    },
    vpd_bands: {
      low: "Low VPD (< 0.4) — Mold / Ca Risk",
      seedling: "Seedling / Clone (0.4–0.8)",
      veg: "Vegetative (0.8–1.2)",
      flower: "Flowering (1.2–1.6)",
      high: "High VPD (> 1.6) — Transpiration Stress",
    },
    mold_safe: "Dew-Point Safe (≥ 3.0 °C)",
    mold_watch: "Tight Margin (2.0–3.0 °C)",
    mold_risk: "Condensation / Mold Risk (< 2.0 °C)",
    targets_phases: "Phase Targets",
    targets_substrates: "Substrates & pH/EC",
    targets_genetics_photo: "Photoperiod (12/12 Flower)",
    targets_genetics_auto: "Autoflower ({sched})",
    targets_akf_note:
      "*Up to 65–72% (75% max) with a propagation dome or without an activated carbon filter.",
    deviations_title: "Active tent overrides vs. built-in recommendations",
    deviations_rec: "rec.",
    active_badge: "Active",
    col_phase: "Phase",
    col_light: "Light",
    col_temp: "Day / Night",
    col_rh: "RH",
    col_vpd: "Leaf VPD",
    col_dli: "DLI",
    col_ppfd: "PPFD",
    col_sub: "Substrate",
    col_vwc: "Veg / Flower VWC",
    col_pulse: "Pulse / Soak",
    col_ph: "pH",
    col_ec: "EC (mS/cm)",
    drying_checklist_title: "Quick 60/60 Drying & Curing Checklist",
    drying_checklist_note:
      'Named after the classic US "60 °F (≈ 15.5 °C) / 60% RH" rule; KrautControl targets a practical indoor 18–20 °C & 55–60% RH.',
    drying_checklist_items: [
      "Drying: 18–20 °C · 55–60% RH · 0/24 darkness · gentle indirect airflow only · 10–14 days",
      "Ready to jar: Small stems snap cleanly & tent holds 58–62% RH steadily for 24 h",
      "Curing: 58–62% RH (aw 0.58–0.62) · burp airtight jars if ≥ 64% RH",
    ],
    search_placeholder: "Filter chapters (e.g. VPD, Cal-Mag, Botrytis, 60/60)...",
    glossary_search_placeholder: "Search 54 glossary terms (e.g. VPD, DIF, HLVd, KWL, 60/60)...",
    hb_chapters: "Chapters (11)",
    hb_glossary: "Glossary (54)",
    open_glossary: "Open full glossary on GitHub",
    no_matches: "No matching chapters found.",
    no_glossary_matches: "No matching glossary terms found.",
    footer_prefix: "KrautControl is free & open source · Support development:",
    footer_sponsors: "GitHub Sponsors",
    footer_kofi: "Ko-fi",
    tent_selector_label: "Live tent",
    live_now_title: "Live in {tent} vs. active target",
    live_diag_title: "Live readings for this check ({tent})",
    live_in_band: "In band",
    live_watch: "Borderline",
    live_out: "Out of band",
    live_target_prefix: "Target",
    live_substrate_title: "Live root-zone / reservoir probes",
    live_postharvest_title: "Live drying & curing telemetry",
    live_eq_ready: "Equilibrium reached ✓",
    live_eq_pending: "Drying in progress",
    live_burp_due: "Burp needed",
    live_jar_ok: "In curing range",
    calc_tent_in: "Matches {tent} target ({band}) ✓",
    calc_tent_low: "Below {tent} target ({band})",
    calc_tent_high: "Above {tent} target ({band})",
    condensation_on: "Condensation risk ACTIVE!",
    condensation_off: "No condensation risk",
    ai_title: "Advisory AI Grow Check (Read-Only)",
    ai_focus_placeholder: "Optional focus (e.g. check leaf tips or night RH spikes)...",
    ai_run_btn: "Run AI Grow Check",
    ai_running: "Analyzing telemetry...",
    ai_cam_yes: "Lights-on photo attached",
    ai_cam_dark: "Dark period — photo skipped",
    ai_cam_no: "Telemetry only (no camera)",
    ai_error: "AI Grow Check failed:",
  },
  de: {
    title: "Kraut-Praxis-Guide",
    subtitle: "Wissenschaftlich fundierte Indoor-Anbau-Referenz",
    tabs: {
      diagnostics: "Diagnose",
      calculators: "Rechner",
      targets: "Zielwerte",
      chapters: "Handbuch",
    },
    diag_step1: "1. Wo traten die Symptome zuerst auf?",
    diag_step2: "2. Welches Bild passt am besten?",
    diag_cause: "Wahrscheinliche Ursache",
    diag_why: "Hintergrund",
    diag_check: "Zuerst prüfen",
    diag_action: "Empfohlene Maßnahme",
    diag_confused: "Oft verwechselt mit",
    diag_svg_caption: "Schematische Darstellung — echte Symptome variieren je nach Sorte und Stadium.",
    diag_note:
      "Hinweis: Geschädigte alte Blätter werden nicht wieder grün — bewerte Besserung immer am NEUAUSTRIEB.",
    read_chapter: "Kapitel auf GitHub öffnen",
    calc_dli_title: "PPFD ↔ DLI Licht-Rechner",
    calc_mode_ppfd: "PPFD → DLI",
    calc_mode_dli: "DLI → PPFD",
    calc_target_dli: "Ziel-DLI (mol/m²/d)",
    calc_req_ppfd: "Benötigter PPFD",
    calc_preset_12: "12h Photo",
    calc_preset_18: "18h Vegi / Auto",
    calc_preset_20: "20h Auto",
    calc_load_live: "Live-Zeltwerte laden",
    calc_ppfd: "Blätterdach-PPFD (µmol/m²/s)",
    calc_hours: "Photoperiode (Stunden/Tag)",
    calc_dli_out: "Daily Light Integral (DLI)",
    calc_lux_est: "Ca. Weiß-LED-Lux",
    calc_vpd_title: "Blatt-VPD & Taupunkt-Rechner",
    calc_night_title: "Nacht-Spike & Zuluft-Check (g/m³)",
    calc_night_temp: "Nachttemperatur nach Licht-aus (°C)",
    calc_room_temp: "Lung-Room Zuluft-Temp. (°C)",
    calc_room_rh: "Lung-Room Zuluft-rF (%)",
    calc_night_rh_out: "Erwartete Nacht-rF",
    calc_tent_ah: "Zelt abs. Feuchte",
    calc_room_ah: "Raum abs. Feuchte",
    calc_delta_ah: "Delta (Zelt − Raum)",
    calc_night_safe: "Nacht-rF bleibt im grünen Bereich",
    calc_night_watch: "Erhöhte Nacht-rF — Pre-Dark Purge sinnvoll",
    calc_night_risk: "Hohes Kondensations-/Botrytis-Risiko!",
    calc_intake_dry: "Abluft kann Zelt trocknen ✓ (Raumluft trockener)",
    calc_intake_marginal: "Geringe Trocknungsreserve (kleines Δ g/m³)",
    calc_intake_wet: "Zuluft zu feucht — Entfeuchter erforderlich",
    calc_ec_title: "EC ↔ PPM & Leitungswasser/RO-Mix",
    calc_ec_in: "Nährlösungs-EC (mS/cm)",
    calc_tap_ec: "Leitungswasser-EC (mS/cm)",
    calc_base_ec: "Ziel-Basis-EC (mS/cm)",
    calc_volume_l: "Gesamtmenge (L)",
    calc_tap_out: "Leitungswasser",
    calc_ro_out: "Osmose- (RO-)Wasser",
    calc_ro_none: "Leitungswasser ist bereits ≤ Ziel-Basis-EC (0 L RO nötig)",
    calc_ro_ratio: "Mischung {tap}% Leitung + {ro}% RO für {ec} mS/cm Basis",
    calc_air_temp: "Lufttemperatur (°C)",
    calc_rh: "Relative Luftfeuchte (%)",
    calc_leaf_offset: "Blatttemperatur-Offset (°C)",
    calc_leaf_temp: "Blatttemp.",
    calc_leaf_vpd: "Blatt-VPD",
    calc_dew_point: "Taupunkt",
    calc_dp_spread: "Taupunktabstand",
    dli_bands: {
      low: "Niedrig / Anzucht",
      seedling: "Sämling / Steckling (12–18)",
      veg: "Wachstum / Vegi (20–40)",
      flower: "Hauptblüte (40–50)",
      high: "Sehr hoch — nur mit Top-Klima / CO₂ (50+)",
    },
    vpd_bands: {
      low: "VPD zu niedrig (< 0,4) — Schimmel/Ca-Risiko",
      seedling: "Sämling / Steckling (0,4–0,8)",
      veg: "Wachstum / Vegi (0,8–1,2)",
      flower: "Blüte (1,2–1,6)",
      high: "VPD zu hoch (> 1,6) — Trockenstress",
    },
    mold_safe: "Taupunkt sicher (≥ 3,0 °C)",
    mold_watch: "Knappe Reserve (2,0–3,0 °C)",
    mold_risk: "Kondensations-/Schimmelrisiko (< 2,0 °C)",
    targets_phases: "Phasen-Zielwerte",
    targets_substrates: "Substrate & pH/EC",
    targets_genetics_photo: "Photoperiodisch (12/12 Blüte)",
    targets_genetics_auto: "Autoflower ({sched})",
    targets_akf_note:
      "*Bis 65–72% (75% Max) mit Anzuchthaube oder ohne Aktivkohlefilter.",
    deviations_title: "Abweichende Konfigurationen deiner Zelte",
    deviations_rec: "Empf.",
    active_badge: "Aktiv",
    col_phase: "Phase",
    col_light: "Licht",
    col_temp: "Tag / Nacht",
    col_rh: "rF",
    col_vpd: "Blatt-VPD",
    col_dli: "DLI",
    col_ppfd: "PPFD",
    col_sub: "Substrat",
    col_vwc: "Vegi / Blüte VWC",
    col_pulse: "Puls / Soak",
    col_ph: "pH",
    col_ec: "EC (mS/cm)",
    drying_checklist_title: "Kurz-Checkliste 60/60-Trocknung & Curing",
    drying_checklist_note:
      'Benannt nach der US-Faustformel „60 °F (≈ 15,5 °C) / 60% rF“; KrautControl regelt wohnraumtauglich auf 18–20 °C & 55–60% rF.',
    drying_checklist_items: [
      "Trocknung: 18–20 °C · 55–60% rF · 0/24 dunkel · nur sanfte indirekte Umluft · 10–14 Tage",
      "Bereit fürs Glas: Kleine Stängel knacken sauber & Zelt hält 58–62% rF stabil über 24 h",
      "Curing: 58–62% rF (aw 0,58–0,62) · luftdichte Gläser lüften („Burpen“) ab ≥ 64% rF",
    ],
    search_placeholder: "Kapitel filtern (z. B. VPD, Cal-Mag, Botrytis, 60/60)...",
    glossary_search_placeholder: "54 Glossar-Begriffe durchsuchen (z. B. VPD, DIF, HLVd, KWL, 60/60)...",
    hb_chapters: "Kapitel (11)",
    hb_glossary: "Glossar (54)",
    open_glossary: "Vollständiges Glossar auf GitHub öffnen",
    no_matches: "Keine passenden Kapitel gefunden.",
    no_glossary_matches: "Keine passenden Glossar-Begriffe gefunden.",
    footer_prefix: "KrautControl ist kostenlos & Open Source · Entwicklung unterstützen:",
    footer_sponsors: "GitHub Sponsors",
    footer_kofi: "Ko-fi",
    tent_selector_label: "Live-Zelt",
    live_now_title: "Live in {tent} vs. aktives Ziel",
    live_diag_title: "Passende Live-Werte zum Prüfen ({tent})",
    live_in_band: "Im Band",
    live_watch: "Knapp",
    live_out: "Außerhalb",
    live_target_prefix: "Ziel",
    live_substrate_title: "Live-Wurzelzonen- & Tank-Sensoren",
    live_postharvest_title: "Live-Trocknung & Curing",
    live_eq_ready: "Gleichgewicht erreicht ✓",
    live_eq_pending: "Trocknung läuft",
    live_burp_due: "Lüften (Burp) nötig",
    live_jar_ok: "Im Curing-Fenster",
    calc_tent_in: "Im Zielband von {tent} ({band}) ✓",
    calc_tent_low: "Unter Zielband von {tent} ({band})",
    calc_tent_high: "Über Zielband von {tent} ({band})",
    condensation_on: "Kondensationsrisiko AKTIV!",
    condensation_off: "Kein Kondensationsrisiko",
    ai_title: "Optionaler AI Grow Check (Nur Lesen)",
    ai_focus_placeholder: "Optionaler Fokus (z. B. Blattspitzen oder Nacht-rF prüfen)...",
    ai_run_btn: "AI Grow Check starten",
    ai_running: "Analysiere Telemetrie...",
    ai_cam_yes: "Lichtphasen-Foto angehängt",
    ai_cam_dark: "Dunkelphase — Foto übersprungen",
    ai_cam_no: "Nur Telemetrie (keine Kamera)",
    ai_error: "AI Grow Check fehlgeschlagen:",
  },
};

const TRIAGE_ZONES = [
  {
    "id": "lower",
    "en": "Lower / Old Leaves",
    "de": "Untere / Alte Blätter",
    "symptoms": [
      {
        "id": "n_def",
        "tag": {
          "en": "Mobile Nutrient",
          "de": "Mobiler Nährstoff"
        },
        "label": {
          "en": "Uniform pale yellowing (bottom-up)",
          "de": "Gleichmäßig hellgelb von unten"
        },
        "cause": {
          "en": "Nitrogen (N) Deficiency",
          "de": "Stickstoff-Mangel (N)"
        },
        "why": {
          "en": "Nitrogen is mobile — the plant strips chlorophyll from older lower leaves to feed new upper shoots.",
          "de": "Stickstoff ist mobil — die Pflanze zieht Chlorophyll aus alten unteren Blättern in neue Triebe ab."
        },
        "check": {
          "en": [
            "Verify root-zone/feed pH (Soil 6.0–6.8, Coco 5.6–6.2).",
            "Check growth phase: mild lower fade in the last 2 weeks of flower is normal senescence."
          ],
          "de": [
            "Gieß-/Wurzel-pH prüfen (Erde 6,0–6,8 · Coco 5,6–6,2).",
            "Phase beachten: leichtes Aufhellen in den letzten 2 Blütewochen ist normale Reifung."
          ]
        },
        "action": {
          "en": "Increase balanced base nutrition slightly in Veg/Early Flower; avoid heavy nitrogen boosts in Late Flower.",
          "de": "Basisdünger in Vegi/Frühblüte moderat erhöhen; in der Spätblüte keinen starken Stickstoff-Schub mehr geben."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Normal late-flower fade (final 2 weeks) or Sulfur deficiency (which starts on NEW upper leaves, not old lower leaves).",
          "de": "Normales Herbsteln in den letzten 2 Blütewochen oder Schwefel-Mangel (startet an NEUEN oberen Blättern statt unten)."
        }
      },
      {
        "id": "mg_def",
        "tag": {
          "en": "Mobile Nutrient",
          "de": "Mobiler Nährstoff"
        },
        "label": {
          "en": "Yellow between green veins (interveinal)",
          "de": "Gelb zwischen grünen Blattadern"
        },
        "cause": {
          "en": "Magnesium (Mg) Deficiency",
          "de": "Magnesium-Mangel (Mg)"
        },
        "why": {
          "en": "Magnesium is the central atom of chlorophyll; high LED PPFD or excess Potassium (K) sharply increases Mg demand.",
          "de": "Magnesium ist das Zentralatom des Chlorophylls; hohe LED-PPFD oder zu viel Kalium (K) treiben den Bedarf hoch."
        },
        "check": {
          "en": [
            "Check pH (low pH < 6.0 in soil or < 5.6 in Coco locks out Mg).",
            "Check if PK boosters or hard Ca-heavy water are antagonizing Mg."
          ],
          "de": [
            "pH prüfen (unter 6,0 in Erde bzw. < 5,6 in Coco blockiert Mg).",
            "Prüfen, ob PK-Booster oder sehr kalkreiches Wasser Mg verdrängen."
          ]
        },
        "action": {
          "en": "Correct pH first, then supplement 0.5–1.0 g/L Epsom salt (MgSO₄) or balanced Cal-Mag.",
          "de": "Zuerst pH korrigieren, dann 0,5–1,0 g/L Bittersalz (MgSO₄) oder ausgewogenes Cal-Mag ergänzen."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Iron (Fe) lockout (bright yellow on NEW upper shoots, whereas Mg starts on older/mid leaves).",
          "de": "Eisen-Lockout (Fe — leuchtend gelb an NEUEN oberen Trieben, während Mg unten/in der Mitte startet)."
        }
      },
      {
        "id": "k_def",
        "tag": {
          "en": "Mobile Nutrient",
          "de": "Mobiler Nährstoff"
        },
        "label": {
          "en": "Brown/yellow scorched leaf edges",
          "de": "Braun/gelb verbrannte Blattränder"
        },
        "cause": {
          "en": "Potassium (K) Deficiency or Salt Lockout",
          "de": "Kalium-Mangel (K) oder Salzstau"
        },
        "why": {
          "en": "Potassium regulates stomata and water transport; true deficiency and high-EC root salt burn look very similar at leaf margins.",
          "de": "Kalium steuert Stomata und Wasserhaushalt; echter K-Mangel und hoher Salz-EC sehen an Blatträndern sehr ähnlich aus."
        },
        "check": {
          "en": [
            "Measure runoff EC vs. input EC before adding more K.",
            "Confirm substrate is not drying out too hard with elevated VPD."
          ],
          "de": [
            "Unbedingt Drain-EC gegen Gieß-EC messen, bevor mehr K gegeben wird.",
            "Prüfen, ob starkes Dryback + hoher VPD Salze aufkonzentrieren."
          ]
        },
        "action": {
          "en": "If runoff EC is > 0.6 mS/cm above input, lower feed EC with moderate runoff. Otherwise raise balanced bloom feed.",
          "de": "Liegt der Drain-EC > 0,6 mS/cm über dem Gieß-EC: milder mit leichtem Drain gießen. Sonst Blütedünger leicht anheben."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "High-EC nutrient/salt burn (always check runoff EC first!) or upper-canopy light stress.",
          "de": "EC-/Salzbrand durch Überdüngung (immer zuerst Drain-EC prüfen!) oder Lichtstress oben."
        }
      },
      {
        "id": "p_def",
        "tag": {
          "en": "Mobile / Root Temp",
          "de": "Mobil / Wurzeltemp."
        },
        "label": {
          "en": "Dark blue-green leaves + bronze/purple blotches",
          "de": "Dunkel-blaugrün + bronze/violette Flecken"
        },
        "cause": {
          "en": "Phosphorus (P) Deficiency or Cold Roots",
          "de": "Phosphor-Mangel (P) oder kalte Wurzeln"
        },
        "why": {
          "en": "Phosphorus uptake drops sharply when root-zone temperatures fall below 16 °C or pH drifts too low/high.",
          "de": "Die Phosphoraufnahme bricht unter 16 °C Wurzeltemperatur oder bei unpassendem pH stark ein."
        },
        "check": {
          "en": [
            "Check pot/root temperature (target 18–22 °C; lift pots off cold floors).",
            "Verify pH is inside your substrate window."
          ],
          "de": [
            "Topf-/Wurzeltemperatur prüfen (Ziel 18–22 °C; Töpfe von kaltem Boden isolieren).",
            "pH-Fenster des Substrats kontrollieren."
          ]
        },
        "action": {
          "en": "Warm root zone first and stabilize pH before increasing phosphorus feed.",
          "de": "Erst Wurzelraum wärmen und pH stabilisieren, bevor Phosphor erhöht wird."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Harmless genetic anthocyanin purpling triggered by cool nights (< 19 °C) with otherwise healthy vigor.",
          "de": "Harmlose genetische Violettfärbung (Anthocyane) bei kühlen Nächten (< 19 °C) ohne Vitalitätsverlust."
        }
      }
    ]
  },
  {
    "id": "upper",
    "en": "Upper / New Growth",
    "de": "Obere / Neue Triebe",
    "symptoms": [
      {
        "id": "ca_def",
        "tag": {
          "en": "Immobile + VPD",
          "de": "Immobil + VPD"
        },
        "label": {
          "en": "Rusty brown spots & twisted young leaves",
          "de": "Rostbraune Flecken & verdrehte junge Blätter"
        },
        "cause": {
          "en": "Calcium (Ca) Deficiency",
          "de": "Kalzium-Mangel (Ca)"
        },
        "why": {
          "en": "Calcium is immobile and travels solely with the transpiration stream — low VPD, soft/RO water, or unbuffered Coco trigger it fast.",
          "de": "Kalzium ist immobil und wandert nur mit dem Transpirationsstrom — niedriger VPD, weiches/RO-Wasser oder Coco lösen Mängel schnell aus."
        },
        "check": {
          "en": [
            "Check Leaf VPD (must stay ≥ 0.8 kPa so transpiration moves Ca upward).",
            "Check tap-water EC (< 0.2 mS/cm needs Cal-Mag remineralization)."
          ],
          "de": [
            "Blatt-VPD prüfen (mind. ≥ 0,8 kPa, sonst stockt der Ca-Transport).",
            "Ausgangs-EC prüfen (< 0,2 mS/cm braucht Cal-Mag-Aufhärtung)."
          ]
        },
        "action": {
          "en": "Bring Leaf VPD into range, verify pH (≥ 5.8 Coco / ≥ 6.2 Soil), and add Cal-Mag to 0.3–0.4 mS/cm base EC.",
          "de": "Blatt-VPD ins Zielband bringen, pH prüfen (≥ 5,8 Coco / ≥ 6,2 Erde) und Basiswasser mit Cal-Mag auf 0,3–0,4 mS/cm aufhärten."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Broad mites (check new shoots at 60×+), pH fluctuation/multi-lockout, or spider mite stippling.",
          "de": "Weichhautmilben (Neuaustrieb mit 60×+ prüfen), pH-Fluktuation/Multi-Lockout oder Spinnmilben-Saugpunkte."
        }
      },
      {
        "id": "fe_lock",
        "tag": {
          "en": "Immobile / High pH",
          "de": "Immobil / Hoher pH"
        },
        "label": {
          "en": "Bright yellow new shoots with crisp green veins",
          "de": "Leuchtend gelbe neue Triebe, scharf grüne Adern"
        },
        "cause": {
          "en": "Iron (Fe) Lockout (Usually High pH)",
          "de": "Eisen-Lockout (Fe — meist pH zu hoch)"
        },
        "why": {
          "en": "Iron precipitates rapidly at elevated root pH or in cold, waterlogged media.",
          "de": "Eisen fällt bei zu hohem Wurzel-pH oder in kalten, dauerfeuchten Töpfen rasch unlöslich aus."
        },
        "check": {
          "en": [
            "Calibrate your pH pen and test feed + runoff pH.",
            "Verify roots are not overwatered/cold."
          ],
          "de": [
            "pH-Messgerät kalibrieren und Gieß- sowie Drain-pH prüfen.",
            "Sicherstellen, dass Wurzeln nicht nasskalt stehen."
          ]
        },
        "action": {
          "en": "Lower feed pH back into target band (5.7–6.0 Coco / 6.2–6.5 Soil) — rarely requires extra iron once pH is fixed.",
          "de": "Gieß-pH ins Zielband senken (5,7–6,0 Coco / 6,2–6,5 Erde) — extra Eisen ist nach pH-Korrektur meist gar nicht nötig."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Sulfur (S) deficiency (uniform pale lime-green without sharp dark-green veins) or Mg deficiency (starts lower).",
          "de": "Schwefel-Mangel (S — gleichmäßig blass-hellgrün ohne messerscharf grüne Adern) oder Mg-Mangel (startet unten)."
        }
      },
      {
        "id": "light_stress",
        "tag": {
          "en": "Light / Heat",
          "de": "Licht / Hitze"
        },
        "label": {
          "en": "Bleached tops or upward-curling edges ('tacoing')",
          "de": "Gebleichte Spitzen oder hochgerollte Ränder („Tacoing“)"
        },
        "cause": {
          "en": "Excess DLI / PPFD or High Leaf VPD",
          "de": "Lichtstress (zu hoher DLI/PPFD) oder zu hoher VPD"
        },
        "why": {
          "en": "Top shoots directly beneath the LED receive peak photons and heat. When light exceeds what heat, VPD, nutrition, or the cultivar can handle — often around 1000+ µmol/m²/s on 12/12, far less at 18–20 h — the tops bleach.",
          "de": "Obere Spitzen direkt unter der LED erhalten maximale Photonen und Wärme. Übersteigt das Licht, was Hitze, VPD, Nährstoffe oder Sorte verkraften — oft ab ~1000 µmol/m²/s bei 12/12, bei 18–20 h deutlich früher —, bleichen die Spitzen aus."
        },
        "check": {
          "en": [
            "Measure canopy PPFD & calculate DLI (use Calculators tab).",
            "Check Leaf VPD (> 1.6 kPa intensifies curling)."
          ],
          "de": [
            "Blätterdach-PPFD messen & DLI im Rechner-Tab prüfen.",
            "Blatt-VPD prüfen (> 1,6 kPa verstärkt das Einrollen)."
          ]
        },
        "action": {
          "en": "Dim LED 10–15% or raise fixture 5–10 cm; verify KrautControl max_light_intensity and phase DLI target.",
          "de": "LED 10–15% dimmen oder 5–10 cm höher hängen; max_light_intensity und Ziel-DLI prüfen."
        },
        "chapter": {
          "en": "02-light-and-photosynthesis.md",
          "de": "02-licht-und-photosynthese.md"
        },
        "confused": {
          "en": "High-VPD heat stress without excess PPFD, or russet mites (check undersides/stems at 60×+).",
          "de": "Hitzestress/hoher VPD ohne zu hohe PPFD oder Rostmilben (Unterseiten/Stängel mit 60×+ prüfen)."
        }
      },
      {
        "id": "s_def",
        "tag": {
          "en": "Immobile Nutrient",
          "de": "Immobiler Nährstoff"
        },
        "label": {
          "en": "Uniform pale lime-green new upper shoots",
          "de": "Gleichmäßig blass-hellgrüne neue obere Triebe"
        },
        "cause": {
          "en": "Sulfur (S) Deficiency",
          "de": "Schwefel-Mangel (S)"
        },
        "why": {
          "en": "Sulfur is immobile and required for chlorophyll and terpene synthesis; unlike Nitrogen, yellowing begins at the newest top growth.",
          "de": "Schwefel ist immobil und nötig für Chlorophyll- und Terpenbildung; anders als bei Stickstoff startet das Vergilben an den neuesten oberen Trieben."
        },
        "check": {
          "en": [
            "Verify root-zone pH (excessively high pH or cold roots reduce sulfate uptake).",
            "Check if using pure RO water without Epsom salt (MgSO₄) or sulfur-containing base nutrients."
          ],
          "de": [
            "Wurzel-pH prüfen (zu hoher pH oder kalte Wurzeln hemmen die Sulfataufnahme).",
            "Prüfen, ob reines Osmosewasser ohne Bittersalz (MgSO₄) oder schwefelhaltigen Basisdünger genutzt wird."
          ]
        },
        "action": {
          "en": "Stabilize pH first, then add 0.5 g/L Epsom salt (magnesium sulfate) or a balanced complete base nutrient.",
          "de": "Zuerst pH stabilisieren, dann 0,5 g/L Bittersalz (Magnesiumsulfat) oder einen vollständigen Basisdünger ergänzen."
        },
        "confused": {
          "en": "Nitrogen (N) deficiency (starts on OLD lower leaves) or Iron (Fe) lockout (bright yellow with razor-sharp green veins).",
          "de": "Stickstoff-Mangel (N — startet an ALTEN unteren Blättern) oder Eisen-Lockout (Fe — scharf grüne Adern)."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        }
      },
      {
        "id": "ph_fluct",
        "tag": {
          "en": "Root-Zone pH",
          "de": "Wurzel-pH"
        },
        "label": {
          "en": "Patchy brown/yellow blotches & twisted leaves ('multiple deficiencies at once')",
          "de": "Unregelmäßige braun-gelbe Flecken & verdrehte Blätter („3 Mängel gleichzeitig“)"
        },
        "cause": {
          "en": "pH Fluctuation / Multi-Nutrient Lockout",
          "de": "pH-Fluktuation / Multi-Nährstoff-Lockout"
        },
        "why": {
          "en": "Rapid swings or out-of-band root-zone pH precipitate multiple macro- and micronutrients simultaneously, causing chaotic overlapping symptoms.",
          "de": "Starke Schwankungen oder falscher Wurzel-pH blockieren mehrere Nährstoffe gleichzeitig und erzeugen chaotische, überlappende Fleckenbilder."
        },
        "check": {
          "en": [
            "Calibrate your pH pen with fresh 4.01 / 7.01 buffer solutions immediately.",
            "Measure both input feed pH and runoff/slurry pH (Soil 6.0–6.8, Coco/Hydro 5.6–6.2)."
          ],
          "de": [
            "pH-Messgerät sofort mit frischen 4,01-/7,01-Pufferlösungen kalibrieren.",
            "Sowohl Gieß-pH als auch Drain-/Slurry-pH messen (Erde 6,0–6,8 · Coco/Hydro 5,6–6,2)."
          ]
        },
        "action": {
          "en": "Do NOT add extra boosters! Reset root-zone pH gently with a properly pH-adjusted, moderate-EC base feed and judge recovery on new growth.",
          "de": "KEINE extra Booster zugeben! Wurzel-pH ruhig mit sauber eingestellter, moderater Basis-Nährlösung zurückführen und Neuaustrieb beobachten."
        },
        "confused": {
          "en": "Calcium (Ca) + Magnesium (Mg) deficiency or potassium burn — fixing pH usually resolves all of them together.",
          "de": "Kalzium- + Magnesium-Mangel oder K-Brand — das Korrigieren des pH löst meist alle Symptome gemeinsam."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        }
      }
    ]
  },
  {
    "id": "whole",
    "en": "Whole Plant / Posture",
    "de": "Ganze Pflanze / Haltung",
    "symptoms": [
      {
        "id": "n_tox",
        "tag": {
          "en": "Toxicity",
          "de": "Überschuss"
        },
        "label": {
          "en": "Dark glossy green + downward 'claw' tips",
          "de": "Dunkel-glänzend grün + „Adlerkrallen“ abwärts"
        },
        "cause": {
          "en": "Nitrogen (N) Toxicity",
          "de": "Stickstoff-Überschuss (N)"
        },
        "why": {
          "en": "Excess nitrogen creates overly lush, weak tissue, inhibits dense flower formation, and invites pests.",
          "de": "Zu viel Stickstoff schwächt Zellwände, bremst die Blütenentwicklung und macht Pflanzen anfälliger für Schädlinge."
        },
        "check": {
          "en": [
            "Check runoff EC and total nitrogen in base + Cal-Mag (many Cal-Mag bottles contain N!)."
          ],
          "de": [
            "Drain-EC und Stickstoffanteil in Basisdünger + Cal-Mag prüfen (viele Cal-Mag-Produkte enthalten N!)."
          ]
        },
        "action": {
          "en": "Dial back nitrogen feed immediately and switch to bloom ratios after stretch.",
          "de": "Stickstoff sofort reduzieren und nach dem Stretch sauber auf Blüteverhältnis wechseln."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Wind burn (clawing ONLY on leaves directly in a clip fan's blast rather than uniformly across the canopy).",
          "de": "Windbrand (Krallen NUR an Blättern direkt im Luftstrahl eines Ventilators statt gleichmäßig im ganzen Zelt)."
        }
      },
      {
        "id": "overwater",
        "tag": {
          "en": "Root Hypoxia",
          "de": "Wurzelsauerstoff"
        },
        "label": {
          "en": "Heavy droopy curled leaves + wet/heavy pot",
          "de": "Schwere eingerollte hängende Blätter + nasser Topf"
        },
        "cause": {
          "en": "Overwatering / Root Oxygen Starvation",
          "de": "Überwässerung / Sauerstoffmangel im Wurzelraum"
        },
        "why": {
          "en": "Waterlogged pores block aerobic root respiration — roots cannot pull water even though the pot is soaked.",
          "de": "Dauernasse Poren verhindern die Wurzelatmung — die Pflanze lässt Blätter hängen, obwohl der Topf nass ist."
        },
        "check": {
          "en": [
            "Lift the pot or check Soil Moisture VWC trend (is dryback occurring?).",
            "Check drainage holes and pot elevation."
          ],
          "de": [
            "Topf anheben oder VWC-Verlauf prüfen (findet überhaupt Dryback statt?).",
            "Drainagelöcher und Untersetzer auf Staunässe kontrollieren."
          ]
        },
        "action": {
          "en": "Pause watering until VWC drops cleanly into the lower band; widen soak/dryback window in Irrigation Zone.",
          "de": "Gießen pausieren, bis VWC sauber ins untere Band fällt; Dryback-Fenster in der Bewässerungszone prüfen."
        },
        "chapter": {
          "en": "04-substrates-and-root-zone.md",
          "de": "04-substrate-und-wurzelzone.md"
        },
        "confused": {
          "en": "Underwatering (feather-light pot & thin papery leaves) or Pythium root rot (sudden daytime wilting + foul brown roots).",
          "de": "Unterwässerung (federleichter Topf & papierdünne Blätter) oder Pythium-Wurzelfäule (plötzliches Welken + faulige Wurzeln)."
        }
      },
      {
        "id": "ec_burn",
        "tag": {
          "en": "Osmotic Stress",
          "de": "Osmose-Stress"
        },
        "label": {
          "en": "Crisp burnt brown tips (1–3 mm+) across canopy",
          "de": "Verbrannte braune Blattspitzen (1–3 mm+) überall"
        },
        "cause": {
          "en": "Nutrient Burn / High EC",
          "de": "Überdüngung / Zu hoher EC"
        },
        "why": {
          "en": "Elevated root-zone salt concentration draws moisture back from leaf tips under transpiration.",
          "de": "Zu hohe Salzkonzentration im Wurzelraum erzeugt osmotischen Stress und trocknet Blattspitzen aus."
        },
        "check": {
          "en": [
            "Compare input EC vs. runoff EC (a rise > 0.5 mS/cm signals salt accumulation)."
          ],
          "de": [
            "Gieß-EC mit Drain-EC vergleichen (> 0,5 mS/cm Anstieg zeigt Salzstau)."
          ]
        },
        "action": {
          "en": "Reduce feed EC by 15–25%; in Coco/mineral soil irrigate with mild balanced solution to 15% runoff.",
          "de": "Gieß-EC um 15–25% senken; in Coco/mineralischer Erde mit milder Nährlösung auf ~15% Drain gießen."
        },
        "chapter": {
          "en": "05-nutrients-ph-and-ec.md",
          "de": "05-naehrstoffe-ph-und-ec.md"
        },
        "confused": {
          "en": "Potassium (K) deficiency (scorches entire leaf margins rather than just the outermost 1–3 mm tips).",
          "de": "Kalium-Mangel (K — verbrennt ganze Blattränder statt nur die äußersten 1–3 mm der Spitzen)."
        }
      },
      {
        "id": "underwater",
        "tag": {
          "en": "Water Deficit",
          "de": "Wassermangel"
        },
        "label": {
          "en": "Limp, thin papery drooping leaves + feather-light pot",
          "de": "Schlaffe, papierdünne hängende Blätter + federleichter Topf"
        },
        "cause": {
          "en": "Underwatering / Drought Stress",
          "de": "Unterwässerung / Trockenstress"
        },
        "why": {
          "en": "Loss of cell turgor pressure makes both petioles and leaf blades go limp; repeated severe drybacks also spike substrate EC.",
          "de": "Sinkender Zell-Turgor lässt Blattstiele und Blätter gleichzeitig erschlaffen; zu hartes Austrocknen treibt zudem den Substrat-EC hoch."
        },
        "check": {
          "en": [
            "Lift the pot (feels feather-light) or check VWC trend (dropped below target dryback floor).",
            "Check for hydrophobic dry pockets where water runs straight down pot walls."
          ],
          "de": [
            "Topf anheben (fühlt sich federleicht an) oder VWC-Verlauf prüfen (unter Ziel-Dryback gefallen).",
            "Auf hydrophobe Trockennester prüfen, bei denen Gießwasser sofort am Rand vorbeiläuft."
          ]
        },
        "action": {
          "en": "Re-wet slowly in 2–3 small staggered pulses so dry substrate re-absorbs evenly; plants typically perk back up within 1–3 hours.",
          "de": "Langsam in 2–3 kleinen zeitversetzten Pulsen wässern, damit das Substrat wieder gleichmäßig aufnimmt; Pflanzen richten sich meist binnen 1–3 h auf."
        },
        "confused": {
          "en": "Overwatering (heavy, soggy pot with stiff curved-down leaves) or Pythium root rot (wilting despite wet medium).",
          "de": "Überwässerung (schwerer nasser Topf mit prallen abwärts gekrümmten Blättern) oder Pythium-Wurzelfäule (Welken trotz nassem Topf)."
        },
        "chapter": {
          "en": "04-substrates-and-root-zone.md",
          "de": "04-substrate-und-wurzelzone.md"
        }
      },
      {
        "id": "pythium",
        "tag": {
          "en": "Root Pathogen",
          "de": "Wurzel-Erreger"
        },
        "label": {
          "en": "Sudden daytime wilting despite wet medium + slimy brown roots",
          "de": "Plötzliches Welken bei Licht trotz feuchtem Substrat + braune/schleimige Wurzeln"
        },
        "cause": {
          "en": "Root Rot (Pythium water mould)",
          "de": "Wurzelfäule (Pythium)"
        },
        "why": {
          "en": "Warm (> 24 °C), oxygen-starved root zones or light-leaking reservoirs let Pythium oomycetes destroy fine feeder roots so plants wilt under lights.",
          "de": "Warme (> 24 °C), sauerstoffarme Wurzelzonen oder Lichtlecks im Tank lassen Pythium-Eipilze die Feinwurzeln zerstören, sodass Pflanzen bei Licht welken."
        },
        "check": {
          "en": [
            "Inspect roots or reservoir water temperature (target 18–22 °C) and check for musty/rotten odor.",
            "Confirm hydro tanks are 100% light-proof and air stones run strongly."
          ],
          "de": [
            "Wurzeln und Wassertemperatur (Ziel 18–22 °C) sowie Geruch (faulig/muffig?) prüfen.",
            "Sicherstellen, dass Hydro-Tanks 100% lichtdicht sind und Ausströmer kräftig belüften."
          ]
        },
        "action": {
          "en": "Cool root zone/reservoir to 18–20 °C, maximize aeration and dryback, light-proof tanks, and inoculate with beneficial Bacillus amyloliquefaciens.",
          "de": "Wurzelraum/Tank auf 18–20 °C kühlen, Belüftung und Dryback maximieren, Tanks abdichten und nützliche Bacillus-amyloliquefaciens-Kulturen einsetzen."
        },
        "confused": {
          "en": "Simple overwatering (no foul odor or slimy brown root cortex) or underwatering (dry lightweight pot).",
          "de": "Einfache Überwässerung (kein fauliger Geruch, weiße Wurzeln) oder Unterwässerung (trockener leichter Topf)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      },
      {
        "id": "wind_burn",
        "tag": {
          "en": "Airflow Stress",
          "de": "Luftstrom-Stress"
        },
        "label": {
          "en": "Localized clawed/crumpled leaves right in front of a clip fan",
          "de": "Einseitig gekrallte/verknitterte Blätter direkt im Ventilatorstrahl"
        },
        "cause": {
          "en": "Wind Burn",
          "de": "Windbrand"
        },
        "why": {
          "en": "Constant direct fan blast strips the leaf boundary layer faster than roots can replenish water, causing localized clawing and dry spots.",
          "de": "Dauerhafter direkter Luftstrahl reißt die Blatt-Grenzschicht auf und trocknet Zellen lokal schneller aus, als die Wurzeln nachliefern können."
        },
        "check": {
          "en": [
            "Check if symptoms occur ONLY on the side facing a clip fan while sheltered branches look normal."
          ],
          "de": [
            "Prüfen, ob die Krallen NUR auf der dem Clip-Ventilator zugewandten Seite auftreten, während der Rest normal aussieht."
          ]
        },
        "action": {
          "en": "Aim circulation fans indirectly (bouncing off tent walls or sweeping above the canopy) and lower max_circulation_speed so leaves only rustle gently.",
          "de": "Umluft indirekt über Zeltwände oder über das Blätterdach richten und max_circulation_speed senken, sodass Blätter nur sanft rascheln."
        },
        "confused": {
          "en": "Nitrogen (N) toxicity (affects the ENTIRE canopy uniformly with dark glossy green foliage).",
          "de": "Stickstoff-Überschuss (N — betrifft die GESAMTE Pflanze gleichmäßig mit dunkel-glänzendem Laub)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      },
      {
        "id": "damping_off",
        "tag": {
          "en": "Seedling Pathogen",
          "de": "Sämlings-Krankheit"
        },
        "label": {
          "en": "Week-1 seedling stem pinches thin/brown at soil line and collapses",
          "de": "Sämling (Woche 1) schnürt am Boden braun/dünn ein und kippt um"
        },
        "cause": {
          "en": "Damping-Off (Seedling Stem Rot)",
          "de": "Umfallkrankheit (Damping-Off)"
        },
        "why": {
          "en": "Fungal/oomycete pathogens (Pythium, Fusarium) attack tender seedling stems in soaked, cool, stagnant media under closed humidity domes.",
          "de": "Pilze/Eipilze (Pythium, Fusarium) greifen zarte Sämlingsstiele in dauernassem, kühlem, stickigem Substrat unter geschlossenen Anzuchthauben an."
        },
        "check": {
          "en": [
            "Inspect the stem base right at the soil surface for a pinched, water-soaked brown constriction.",
            "Check if starter plugs or soil were kept saturated under a sealed dome."
          ],
          "de": [
            "Stängelbasis direkt an der Substratoberfläche auf eine dünne, braun eingeschnürte Stelle prüfen.",
            "Kontrollieren, ob Anzuchtwürfel/Erde unter geschlossener Haube dauerhaft tropfnass standen."
          ]
        },
        "action": {
          "en": "A collapsed damped-off seedling cannot be saved — start fresh with lightly moist (never soggy) sterile starter media, 24–25 °C warmth, and vented dome airflow.",
          "de": "Ein umgefallener Sämling ist nicht zu retten — sauber neu starten mit nur leicht feuchtem (nie nassem) Anzuchtsubstrat, 24–25 °C und belüfteter Haube."
        },
        "confused": {
          "en": "Leggy stretched seedling from weak/distant light (stem stays plump and green, just too tall to support itself).",
          "de": "Spargelnder Sämling durch schwaches/zu hohes Licht (Stiel bleibt prall und grün, kippt nur wegen Überlänge)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      }
    ]
  },
  {
    "id": "flowers",
    "en": "Flowers & Buds",
    "de": "Blüten & Colas",
    "symptoms": [
      {
        "id": "botrytis",
        "tag": {
          "en": "Urgent Pathogen",
          "de": "Akuter Pilz"
        },
        "label": {
          "en": "Grey-brown mushy inner bud / loose yellow sugar leaf",
          "de": "Graubraune Fäule innen / loses gelbes Zuckerblatt"
        },
        "cause": {
          "en": "Botrytis cinerea (Bud Rot)",
          "de": "Botrytis (Grauschimmel / Budrot)"
        },
        "why": {
          "en": "Nighttime dew-point condensation trapped inside dense colas germinates Botrytis spores rapidly.",
          "de": "Nächtliche Taupunkt-Kondensation im Inneren dichter Blüten lässt Botrytis-Sporen rasant auskeimen."
        },
        "check": {
          "en": [
            "Gently tug suspicious yellow sugar leaves — if they slide out effortlessly, split the cola gently to inspect.",
            "Review nighttime RH spikes and dew-point spread in KrautControl."
          ],
          "de": [
            "Vorsichtig an auffälligen gelben Zuckerblättern zupfen — lösen sie sich widerstandslos, Blüte innen prüfen.",
            "Nacht-rF-Spitzen und Taupunktabstand in KrautControl kontrollieren."
          ]
        },
        "action": {
          "en": "Turn off fans briefly, bag & cut out affected colas cleanly with 70% alcohol-sanitized shears, lower RH to 42–48%, and inspect daily.",
          "de": "Umluft kurz aus, befallene Blüten im Beutel mit desinfizierter Schere großzügig herausschneiden, rF auf 42–48% senken und täglich prüfen."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Normal late-flower leaf yellowing (healthy sugar leaves stay firmly attached and stems smell clean, never musty).",
          "de": "Normales spätes Vergilben (gesunde Zuckerblätter sitzen fest und riechen nie muffig/pilzig)."
        }
      },
      {
        "id": "hlvd",
        "tag": {
          "en": "Viroid",
          "de": "Viroid"
        },
        "label": {
          "en": "Stunted, brittle plant with small airy, less resinous buds",
          "de": "Gestauchte, spröde Pflanze mit kleinen, luftigen, harzarmen Blüten"
        },
        "cause": {
          "en": "Hop Latent Viroid (HLVd, \"dudding\")",
          "de": "Hop Latent Viroid (HLVd, „Dudding“)"
        },
        "why": {
          "en": "HLVd spreads through plant sap via tools, clones, and mother plants; alcohol does not inactivate it and infected plants cannot be cured.",
          "de": "HLVd verbreitet sich über Pflanzensaft durch Werkzeug, Stecklinge und Mutterpflanzen; Alkohol inaktiviert es nicht, befallene Pflanzen sind nicht heilbar."
        },
        "check": {
          "en": [
            "Rule out root, pH, and climate problems first — HLVd symptoms are unspecific.",
            "Have mother plants lab-tested (RT-PCR) if clones root poorly or vigor declines over generations."
          ],
          "de": [
            "Zuerst Wurzel-, pH- und Klimaprobleme ausschließen — die Symptome sind unspezifisch.",
            "Mutterpflanzen im Labor testen lassen (RT-PCR), wenn Stecklinge schlecht bewurzeln oder die Vitalität über Generationen nachlässt."
          ]
        },
        "action": {
          "en": "Discard positive plants, sanitize tools in bleach diluted to 0.5–1% sodium hypochlorite, and restart from tested stock or seed.",
          "de": "Positive Pflanzen entsorgen, Werkzeug in auf 0,5–1% Natriumhypochlorit verdünnter Bleichlauge desinfizieren und mit getestetem Material oder Samen neu starten."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Chronic root hypoxia / Pythium, prolonged pH lockout, or weak unverified clone stock.",
          "de": "Chronischer Wurzelsauerstoffmangel / Pythium, anhaltender pH-Lockout oder schwache Stecklingsgenetik."
        }
      },
      {
        "id": "pm",
        "tag": {
          "en": "Fungal Pathogen",
          "de": "Pilzkrankheit"
        },
        "label": {
          "en": "White flour-like dusty patches on leaves",
          "de": "Weißer mehlartiger Belag auf Blättern"
        },
        "cause": {
          "en": "Powdery Mildew (PM)",
          "de": "Echter Mehltau"
        },
        "why": {
          "en": "Spores arrive with clones, clothing, or intake air and thrive in dense, stagnant canopies. Unlike Botrytis, PM needs no free water and spreads even at moderate humidity; wide day/night swings help it along.",
          "de": "Sporen kommen mit Stecklingen, Kleidung oder Zuluft und gedeihen in dichtem, schlecht belüftetem Laub. Anders als Botrytis braucht Mehltau kein freies Wasser und breitet sich schon bei moderater Feuchte aus; große Tag/Nacht-Sprünge fördern ihn zusätzlich."
        },
        "check": {
          "en": [
            "Confirm patches wipe off faintly like flour (unlike dried water mineral rings).",
            "Check circulation coverage and Lung Room RH (≤ 62%)."
          ],
          "de": [
            "Prüfen, ob sich der Belag mehlartig abwischen lässt (im Gegensatz zu Kalkflecken).",
            "Umluft-Abdeckung und Lung-Room-rF (≤ 62%) prüfen."
          ]
        },
        "action": {
          "en": "Carefully remove & bag affected leaves, strengthen indirect airflow & exhaust, and never spray oils onto open flowers.",
          "de": "Befallene Blätter behutsam entfernen & eintüten, Umluft/Abluft verbessern und niemals Öle auf offene Blüten sprühen."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Dried hard-water or foliar-spray mineral rings (mineral spots do not wipe off like dusty flour or spread).",
          "de": "Eingetrocknete Kalk- oder Spritzflecken (lassen sich nicht mehlig abwischen und breiten sich nicht aus)."
        }
      },
      {
        "id": "hermie",
        "tag": {
          "en": "Pollination Risk",
          "de": "Bestäubungsrisiko"
        },
        "label": {
          "en": "Bright yellow 'nanners' inside buds or small pollen sacs at lower nodes",
          "de": "Hellgelbe „Bananen“ (Nanners) in Blüten oder Pollensäcke an unteren Nodien"
        },
        "cause": {
          "en": "Hermaphroditism (Light Leak or Stress Intersex)",
          "de": "Zwitterbildung (Störlicht- oder Stress-Zwitter)"
        },
        "why": {
          "en": "Interrupted photoperiod darkness (camera IR LEDs, pinholes, power-strip LEDs), severe heat/drought shock, or unstable genetics trigger male anthers on female plants.",
          "de": "Unterbrochene Dunkelphasen (Kamera-IR-LEDs, Lichtlecks, Steckerleisten-LEDs), starker Hitze-/Trockenstress oder instabile Genetik lösen männliche Pollensäcke aus."
        },
        "check": {
          "en": [
            "Sit inside the closed tent during dark period (or check KrautControl dark_period_light_leak alerts) to hunt for any glowing LEDs or zipper leaks.",
            "Distinguish true pollen sacs (smooth balls on tiny stalks, no white hairs) from swollen female bracts (teardrop with 2 pistils)."
          ],
          "de": [
            "In der Dunkelphase auf Störlicht prüfen (Kamera-IR, Status-LEDs, Reißverschluss, KrautControl-Lichtleck-Warnungen).",
            "Echte Pollensäcke (glatte Kügelchen an kleinem Stiel ohne weiße Härchen) sauber von geschwollenen weiblichen Brakteen unterscheiden."
          ]
        },
        "action": {
          "en": "Seal all light leaks immediately. Pluck isolated late-flower 'nanners' gently with wet tweezers; remove heavily affected plants if sacs appear early in flower to protect the rest of the tent.",
          "de": "Störlicht sofort abdichten. Einzelne späte „Bananen“ mit feuchter Pinzette entfernen; bei frühem, starkem Befall Pflanze aus dem Zelt nehmen, um die übrigen Pflanzen vor Samenbildung zu schützen."
        },
        "confused": {
          "en": "Swollen female bracts / calyxes at stem nodes (teardrop-shaped with white/orange pistils emerging — completely normal).",
          "de": "Geschwollene weibliche Brakteen an den Achseln (tropfenförmig mit zwei weißen/braunen Härchen — völlig normal)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      },
      {
        "id": "foxtailing",
        "tag": {
          "en": "Heat / Light / Genetics",
          "de": "Hitze / Licht / Genetik"
        },
        "label": {
          "en": "Stacked finger-like calyx spires shooting off top buds under LEDs",
          "de": "Turmartige fingerförmige Blüten-Auswüchse („Foxtails“) oben unter der LED"
        },
        "cause": {
          "en": "Heat / Light-Induced Foxtailing (vs. Genetic)",
          "de": "Hitze-/Licht-Foxtailing (vs. Genetik)"
        },
        "why": {
          "en": "Excessive radiant heat (> 28 °C) or late-flower PPFD directly under LEDs causes buds to keep throwing fresh white-pistil spires instead of ripening cleanly.",
          "de": "Hohe Strahlungswärme (> 28 °C) oder zu hohe Spätblüte-PPFD direkt unter der LED regen neue weiße Blüten-Türmchen an statt sauberer Abreife."
        },
        "check": {
          "en": [
            "Check if foxtails appear ONLY on the tallest colas closest to the LED (stress) or uniformly across lower shaded buds too (normal cultivar genetics).",
            "Verify Late-Flower canopy temp (22–24 °C) and DLI taper (35–45 mol/m²/d)."
          ],
          "de": [
            "Prüfen, ob Foxtails NUR an den höchsten Colas direkt unter der LED sitzen (Stress) oder gleichmäßig auch unten (normale Genetik).",
            "Spätblüte-Temperatur (22–24 °C) und DLI-Absenkung (35–45 mol/m²/d) prüfen."
          ]
        },
        "action": {
          "en": "If localized at the top, dim LED 10–15% and cool canopy to 22–24 °C. Judge harvest ripeness on older inner bracts rather than fresh foxtail tips.",
          "de": "Bei lokalen Spitzen-Foxtails LED um 10–15% dimmen und Zelt auf 22–24 °C kühlen. Erntereife an älteren inneren Brakteen statt an frischen Foxtail-Spitzen prüfen."
        },
        "confused": {
          "en": "Genetic foxtailing common in certain Haze/landrace cultivars (harmless and even across the whole plant).",
          "de": "Genetisches Foxtailing bei manchen Haze-/Landsorten-Genetiken (harmlos und gleichmäßig an der ganzen Pflanze)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      }
    ]
  },
  {
    "id": "pests",
    "en": "Pests & Surface",
    "de": "Schädlinge & Oberfläche",
    "symptoms": [
      {
        "id": "gnats",
        "tag": {
          "en": "Soil Pest",
          "de": "Substrat-Schädling"
        },
        "label": {
          "en": "Tiny black flies hovering over damp soil",
          "de": "Kleine schwarze Fliegen über feuchter Erde"
        },
        "cause": {
          "en": "Fungus Gnats (Bradysia)",
          "de": "Trauermücken (Bradysia)"
        },
        "why": {
          "en": "Adults lay eggs in constantly moist topsoil; larvae feed on delicate root hairs.",
          "de": "Erwachsene Fliegen legen Eier in dauerfeuchte Erde; die Larven fressen feine Wurzelhaare."
        },
        "check": {
          "en": [
            "Place yellow sticky cards at soil level to gauge population size."
          ],
          "de": [
            "Gelbtafeln direkt über dem Substrat platzieren, um den Befall abzuschätzen."
          ]
        },
        "action": {
          "en": "Apply BTI (Bacillus thuringiensis israelensis) or Steinernema feltiae nematodes in irrigation water and let topsoil dry slightly.",
          "de": "BTI (Bacillus thuringiensis israelensis) oder Steinernema-feltiae-Nematoden gießen und die Substratoberfläche leicht abtrocknen lassen."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Whiteflies (bright white moths on leaf undersides rather than dark flies over wet soil) or harmless fruit/shore flies.",
          "de": "Weiße Fliegen (weiße Motten an Blattunterseiten statt schwarzer Fliegen über feuchter Erde) oder Fruchtfliegen."
        }
      },
      {
        "id": "mites",
        "tag": {
          "en": "Urgent Pest",
          "de": "Akuter Schädling"
        },
        "label": {
          "en": "Fine pale stippling dots + tiny mites/webbing under leaves",
          "de": "Feine helle Saugpunkte + winzige Milben/Gespinste unten"
        },
        "cause": {
          "en": "Spider Mites",
          "de": "Spinnmilben"
        },
        "why": {
          "en": "Spider mites multiply explosively in warm (> 27 °C), dry air.",
          "de": "Spinnmilben vermehren sich in warmer (> 27 °C), trockener Luft explosionsartig."
        },
        "check": {
          "en": [
            "Inspect leaf undersides with a 30× loupe for moving dots and eggs."
          ],
          "de": [
            "Blattunterseiten mit 30×-Lupe auf bewegliche Punkte und Eier prüfen."
          ]
        },
        "action": {
          "en": "Cool canopy slightly and release predatory mites (Neoseiulus californicus in dry < 55% RH flower; Phytoseiulus persimilis at ≥ 55% RH). Never spray oils in flower.",
          "de": "Temperatur leicht senken und Raubmilben ausbringen (Neoseiulus californicus bei trockener Blüte < 55% rF; Phytoseiulus persimilis ab ≥ 55% rF). Keine Öle in der Blüte sprühen."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Thrips (silvery patches + black fecal dots instead of pin-prick stippling & fine webbing) or early Ca spotting.",
          "de": "Thripse (silbrige Fraßbahnen + schwarze Kotpünktchen statt feiner Saugpunkte & Gespinste) oder frühe Ca-Flecken."
        }
      },
      {
        "id": "thrips",
        "tag": {
          "en": "Foliar Pest",
          "de": "Blatt-Schädling"
        },
        "label": {
          "en": "Silvery shiny trails + tiny black fecal dots on leaves",
          "de": "Silbrig glänzende Fraßspuren + winzige schwarze Punkte"
        },
        "cause": {
          "en": "Thrips (Frankliniella)",
          "de": "Thripse (Frankliniella)"
        },
        "why": {
          "en": "Slender larvae rasp leaf surface cells (leaving silvery sheen) and drop into soil to pupate.",
          "de": "Längliche Larven saugen Blattzellen aus (silbriger Glanz) und verpuppen sich im Substrat."
        },
        "check": {
          "en": [
            "Hang blue sticky traps and inspect leaf midribs under magnification."
          ],
          "de": [
            "Blautafeln aufhängen und Blattmittelrippen mit der Lupe absuchen."
          ]
        },
        "action": {
          "en": "Combine Neoseiulus (Amblyseius) cucumeris (L1) / A. swirskii or Orius on foliage with Steinernema nematodes in substrate to break the lifecycle.",
          "de": "Neoseiulus (Amblyseius) cucumeris (L1) / A. swirskii bzw. Orius am Laub mit Steinernema-Nematoden im Substrat kombinieren, um den Zyklus zu brechen."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Spider mite stippling (smaller pinpoint dots without silvery trails) or powdery mildew patches.",
          "de": "Spinnmilben-Saugpunkte (feine Punkte ohne silbrige Bahnen) oder beginnender Echter Mehltau."
        }
      },
      {
        "id": "broad_mites",
        "tag": {
          "en": "Hidden Pest",
          "de": "Versteckter Schädling"
        },
        "label": {
          "en": "Glossy, twisted, stunted new growth or bronzed leaves curling up from below",
          "de": "Glänzend verdrehter, verkrüppelter Neuaustrieb oder von unten bronzefarbene, eingerollte Blätter"
        },
        "cause": {
          "en": "Broad Mites / Russet Mites",
          "de": "Weichhautmilben / Rostmilben"
        },
        "why": {
          "en": "These microscopic mites (Polyphagotarsonemus latus, Aculops cannabicola) are almost always introduced with clones; their damage mimics herbicide injury or calcium deficiency.",
          "de": "Diese mikroskopisch kleinen Milben (Polyphagotarsonemus latus, Aculops cannabicola) kommen fast immer mit Stecklingen; ihr Schadbild ähnelt Herbizidschäden oder Kalzium-Mangel."
        },
        "check": {
          "en": [
            "Inspect new growth and stems at 60×+ or with a USB microscope — a 30× loupe is usually not enough.",
            "Rule out pH/Ca issues first if no mites are visible."
          ],
          "de": [
            "Neuaustrieb und Stängel mit 60×+ oder USB-Mikroskop prüfen — eine 30×-Lupe reicht meist nicht.",
            "Ohne sichtbare Milben zuerst pH-/Ca-Probleme ausschließen."
          ]
        },
        "action": {
          "en": "Quarantine and remove heavily infested plants. In veg only: predatory mites (A. swirskii / N. californicus) or wettable sulfur — never sulfur in flower.",
          "de": "Isolieren und stark befallene Pflanzen entfernen. Nur in der Vegi: Raubmilben (A. swirskii / N. californicus) oder Netzschwefel — niemals Schwefel in der Blüte."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        },
        "confused": {
          "en": "Calcium (Ca) deficiency, pH fluctuation, or heat/light tacoing — always verify with 60×+ magnification.",
          "de": "Kalzium-Mangel (Ca), pH-Schwankung oder Hitze-Tacoing — immer mit 60×+-Vergrößerung abklären."
        }
      },
      {
        "id": "aphids",
        "tag": {
          "en": "Sap-Sucking Pest",
          "de": "Saug-Schädling"
        },
        "label": {
          "en": "Soft pear-shaped insect clusters on tender stems + sticky honeydew",
          "de": "Weiche birnenförmige Kolonien an zarten Trieben + klebriger Honigtau"
        },
        "cause": {
          "en": "Aphids",
          "de": "Blattläuse"
        },
        "why": {
          "en": "Aphids reproduce rapidly without mating on lush, high-nitrogen shoots, excreting sugary honeydew that can invite sooty mold.",
          "de": "Blattläuse vermehren sich auf weichen, stickstoffreichen Trieben explosionsartig und scheiden klebrigen Honigtau aus, der Pilze begünstigt."
        },
        "check": {
          "en": [
            "Inspect tender growing tips, stem junctions, and leaf undersides for green, black, or pale clusters and shed white skins."
          ],
          "de": [
            "Zarte Triebspitzen, Stängelgabelungen und Blattunterseiten auf grüne/schwarze Kolonien und weiße Häutungsreste prüfen."
          ]
        },
        "action": {
          "en": "Wipe or rinse colonies off manually, dial back excess nitrogen, release lacewing larvae (Chrysoperla carnea), or use potassium insecticidal soap in veg only.",
          "de": "Kolonien mechanisch abstreifen/abspülen, überschüssigen Stickstoff reduzieren, Florfliegenlarven (Chrysoperla carnea) einsetzen oder Kaliseife nur in der Vegi nutzen."
        },
        "confused": {
          "en": "Whitefly nymphs (flat translucent scales on undersides with fluttering white adult moths) or fungus gnats.",
          "de": "Weiße-Fliege-Larven (flache durchscheinende Schilde + auffliegende weiße Motten) oder Trauermücken."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      },
      {
        "id": "whiteflies",
        "tag": {
          "en": "Sap-Sucking Pest",
          "de": "Saug-Schädling"
        },
        "label": {
          "en": "Tiny white moths fluttering up when touched + sticky leaves",
          "de": "Winzige weiße Motten fliegen beim Schütteln auf + klebrige Blätter"
        },
        "cause": {
          "en": "Whiteflies",
          "de": "Weiße Fliege"
        },
        "why": {
          "en": "Adults and flat scale-like nymphs feed on leaf undersides in warm, still air, weakening leaves and coating them in sticky honeydew.",
          "de": "Erwachsene Motten und flache Larven saugen in warmer, stehender Luft an Blattunterseiten, schwächen das Laub und hinterlassen klebrigen Honigtau."
        },
        "check": {
          "en": [
            "Gently shake lower branches — whiteflies flutter upward immediately; check undersides for tiny oval eggs/nymphs."
          ],
          "de": [
            "Untere Zweige sanft schütteln — Weiße Fliegen fliegen sofort auf; Unterseiten auf winzige ovale Eier/Larven prüfen."
          ]
        },
        "action": {
          "en": "Hang yellow sticky cards at canopy height, improve airflow, and release Encarsia formosa parasitic wasps or A. swirskii (potassium soap in veg only).",
          "de": "Gelbtafeln auf Blätterdachhöhe aufhängen, Umluft verbessern und Schlupfwespen (Encarsia formosa) oder A. swirskii ausbringen (Kaliseife nur in der Vegi)."
        },
        "confused": {
          "en": "Fungus gnats (dark/black flies hovering over damp soil rather than bright white moths under leaves).",
          "de": "Trauermücken (schwarze Fliegen direkt über feuchter Erde statt weißer Motten unter den Blättern)."
        },
        "chapter": {
          "en": "07-diagnostics-pests-and-ipm.md",
          "de": "07-diagnose-schaedlinge-und-ipm.md"
        }
      }
    ]
  }
];

const CHAPTERS_QUICK = [
  {
    num: "00",
    en_file: "00-planning-and-setup-basics.md",
    de_file: "00-planung-und-setup-basics.md",
    en_title: "Planning & Setup Basics",
    de_title: "Planung & Setup-Basics",
    keywords: "planning setup tent growbox size height clearance lung room led watt exhaust akf starter zelt zeltgröße höhe planung abluft",
    en_points: [
      "Aim for 180–200 cm tent height — filter, LED, safe lamp gap, and pot quickly eat 80–100 cm.",
      "Size LEDs around 300–400 W/m² and oversize your EC exhaust fan so it runs quietly at 25–50%.",
      "Your Lung Room sets the intake climate floor; rectangular 120 × 60 cm tents keep every plant within easy reach.",
    ],
    de_points: [
      "Plane 180–200 cm Zelthöhe ein — AKF, LED, Lampenabstand und Topf beanspruchen schnell 80–100 cm.",
      "LED rund 300–400 W/m² wählen und EC-Abluft größer dimensionieren, damit sie leise bei 25–50% läuft.",
      "Der Lung Room bestimmt dein Klima-Fundament; 120 × 60 cm Zelte halten jede Pflanze bequem in Griffweite.",
    ],
  },
  {
    num: "01",
    en_file: "01-genetics-and-botany.md",
    de_file: "01-genetik-und-botanik.md",
    en_title: "Genetics & Botany",
    de_title: "Genetik & Botanik",
    keywords: "genotype phenotype chemotype photoperiod autoflower clone mother hermie stress genetics genetik phänotyp steckling",
    en_points: [
      "Phenotype = Genetics + Environment + G×E — identical clones express differently across climates.",
      "Photoperiod kraut flowers on uninterrupted 12/12 darkness; Autoflowers bloom by age (18/6 or 20/4).",
      "Eliminate dark-period light leaks before flipping photoperiod plants to prevent hermaphroditism.",
    ],
    de_points: [
      "Phänotyp = Genetik + Umwelt + G×E — identische Klone reagieren stark auf Klima und Licht.",
      "Photoperiodisches Kraut blüht bei 12/12 Dunkelheit; Autoflower blühen altersabhängig (18/6 oder 20/4).",
      "Störlicht vor der Umstellung auf 12/12 komplett ausschließen, um Zwitterbildung zu vermeiden.",
    ],
  },
  {
    num: "02",
    en_file: "02-light-and-photosynthesis.md",
    de_file: "02-licht-und-photosynthese.md",
    en_title: "Light & Photosynthesis",
    de_title: "Licht & Photosynthese",
    keywords: "light par ppfd dli spectrum led lux co2 saturation liebig licht spektrum",
    en_points: [
      "DLI (mol/m²/d) = PPFD × Hours_On × 0.0036 — autoflowers need lower PPFD than 12/12 plants for the same DLI.",
      "Full-spectrum white + 660 nm red LEDs deliver deep green canopy penetration and natural leaf color.",
      "Leaves saturate around 900–1000 µmol/m²/s, whole-plant yield can rise further — ~850–1000 µmol/m²/s on 12/12 is a sensible home sweet spot.",
    ],
    de_points: [
      "DLI (mol/m²/d) = PPFD × Stunden × 0,0036 — Autoflower brauchen weniger PPFD für denselben DLI.",
      "Vollspektrum-Weiß-LEDs mit 660 nm Rot durchdringen das Blätterdach tief und zeigen echte Blattfarben.",
      "Blätter sättigen um 900–1000 µmol/m²/s, der Pflanzenertrag kann weiter steigen — ~850–1000 µmol/m²/s bei 12/12 ist ein sinnvoller Home-Sweet-Spot.",
    ],
  },
  {
    num: "03",
    en_file: "03-climate-vpd-and-airflow.md",
    de_file: "03-klima-vpd-und-luftfuehrung.md",
    en_title: "Climate, VPD & Airflow",
    de_title: "Klima, VPD & Luftführung",
    keywords: "climate vpd leaf temp dew point airflow akf carbon filter mold lung room klima taupunkt abluft umluft",
    en_points: [
      "LED-lit leaves cool ~1.5 °C below tent air during lights-on and equalize near 0 °C offset at night.",
      "Keep dew-point spread ≥ 3.0 °C in flower (≥ 3.5 °C late flower) to stop night-spike condensation.",
      "Protect activated carbon filters by holding tent exhaust RH ≤ 68%.",
    ],
    de_points: [
      "Unter LEDs sind transpirierende Blätter tagsüber ~1,5 °C kühler als die Luft und nachts nahe 0 °C Differenz.",
      "Taupunktabstand in der Blüte ≥ 3,0 °C (Spätblüte ≥ 3,5 °C) verhindert Nacht-Kondensation.",
      "Aktivkohlefilter schützen: Abluft-rF dauerhaft ≤ 68% halten.",
    ],
  },
  {
    num: "04",
    en_file: "04-substrates-and-root-zone.md",
    de_file: "04-substrate-und-wurzelzone.md",
    en_title: "Substrates & Root Zone",
    de_title: "Substrate & Wurzelzone",
    keywords: "soil living soil coco rockwool hydro cec oxygen dryback crop steering vwc root erde steinwolle wurzel",
    en_points: [
      "Most overwatering is root oxygen starvation caused by watering too frequently.",
      "Living Soil prefers steady 45–60% VWC without runoff; Coco/Rockwool excels with Pulse & Soak dryback.",
      "Maintain root-zone & reservoir temperatures at 18–22 °C for high dissolved oxygen.",
    ],
    de_points: [
      "Überwässerung ist fast immer Wurzelsauerstoffmangel durch zu häufiges Gießen.",
      "Living Soil liebt gleichmäßige 45–60% VWC ohne Drain; Coco/Steinwolle glänzt mit Pulse-&-Soak-Dryback.",
      "Wurzel- und Tanktemperatur bei 18–22 °C für hohen gelösten Sauerstoff halten.",
    ],
  },
  {
    num: "05",
    en_file: "05-nutrients-ph-and-ec.md",
    de_file: "05-naehrstoffe-ph-und-ec.md",
    en_title: "Nutrients, pH & EC",
    de_title: "Nährstoffe, pH & EC",
    keywords: "nutrients npk calcium magnesium cal-mag calmag ph ec lockout osmosis mulder dünger nährstoffe",
    en_points: [
      "Check pH and runoff EC before adding fertilizer — most 'deficiencies' are lockout or salt buildup.",
      "Mobile elements (N, P, K, Mg) show on lower old leaves; immobile (Ca, Fe, S, B, Mn, Zn) show on upper new shoots.",
      "Soft/RO water (< 0.2 mS/cm) and Coco require reliable Cal-Mag baseline buffering.",
    ],
    de_points: [
      "Vor dem Nachdüngen immer pH und Drain-EC prüfen — meist liegt ein Lockout oder Salzstau vor.",
      "Mobile Nährstoffe (N, P, K, Mg) zeigen sich unten/alt; immobile (Ca, Fe, S, B, Mn, Zn) oben/jung.",
      "Weiches/Osmosewasser (< 0,2 mS/cm) und Coco brauchen zuverlässige Cal-Mag-Grundversorgung.",
    ],
  },
  {
    num: "06",
    en_file: "06-training-and-canopy.md",
    de_file: "06-training-und-pflanzenfuehrung.md",
    en_title: "Training & Canopy",
    de_title: "Training & Pflanzenführung",
    keywords: "training lst topping fim mainlining manifolding scrog sog lollipopping defoliation apical dominance canopy support net entlaubung stützen",
    en_points: [
      "A level canopy maximizes LED photon distribution across every main cola.",
      "LST works cleanly on both Photoperiod and Autoflower kraut with virtually zero recovery delay.",
      "Prune selectively for airflow (lollipop bottom 25–30% around flower day 18–21) — avoid stripping healthy solar leaves bare.",
    ],
    de_points: [
      "Ein ebenes Blätterdach hält alle Hauptblüten im selben produktiven Lichtband unter der LED.",
      "LST funktioniert bei Photoperiodisch und Autoflower nahezu ohne Erholungspause.",
      "Gezielt für Luftstrom auslichten (Lollipopping um Blütetag 18–21) — gesunde Lichtblätter nicht kahlrasieren.",
    ],
  },
  {
    num: "07",
    en_file: "07-diagnostics-pests-and-ipm.md",
    de_file: "07-diagnose-schaedlinge-und-ipm.md",
    en_title: "Diagnostics, Pests & IPM",
    de_title: "Diagnose, Schädlinge & IPM",
    keywords: "diagnostics pests ipm fungus gnats spider mites broad mites russet mites thrips whiteflies powdery mildew botrytis bud rot root rot hlvd viroid schädlinge schimmel trauermücken spinnmilben weichhautmilben rostmilben mehltau",
    en_points: [
      "Quarantine incoming clones 10–14 days and scout leaf undersides weekly with a 30× loupe.",
      "Never spray oils or pesticides onto open flowers — use predators (BTI, nematodes, predatory mites) & climate control.",
      "Cut and bag Botrytis colas immediately; drop late-flower RH to 42–48%.",
    ],
    de_points: [
      "Fremde Stecklinge 10–14 Tage isolieren und Blattunterseiten wöchentlich mit 30×-Lupe prüfen.",
      "Niemals Öle oder Spritzmittel auf offene Blüten — in der Blüte nur Nützlinge (BTI, Nematoden, Raubmilben) & Klima.",
      "Botrytis-Blüten sofort im Beutel herausschneiden und Spätblüte-rF auf 42–48% senken.",
    ],
  },
  {
    num: "08",
    en_file: "08-harvest-drying-and-curing.md",
    de_file: "08-ernte-trocknung-und-curing.md",
    en_title: "Harvest, Drying & Curing",
    de_title: "Ernte, Trocknung & Curing",
    keywords: "harvest trichomes drying 60/60 curing water activity burp jars storage terpenes ernte trocknung trichome lagerung",
    en_points: [
      "Inspect glandular trichomes on flower bracts (not sugar leaves): cloudy + 10–30% amber is the classic sweet spot.",
      "Slow 60/60 drying (US rule: 60 °F ≈ 15.5 °C / 60% RH; indoor target 18–20 °C, 55–60% RH, 0/24 dark, indirect air) over 10–14 days prevents hay smell.",
      "Cure sealed at 58–62% RH (aw 0.58–0.62) and burp jars whenever humidity reaches ≥ 64%.",
    ],
    de_points: [
      "Trichome auf den Brakteen („Kelchen“) prüfen, nicht auf Zuckerblättern: milchig + 10–30% bernstein ist der Klassiker.",
      "Langsame 60/60-Trocknung (US-Faustformel: 60 °F ≈ 15,5 °C / 60% rF; Wohnraum-Ziel 18–20 °C, 55–60% rF, 0/24 dunkel, indirekte Luft) über 10–14 Tage schützt Terpene.",
      "Curing bei 58–62% rF (aw 0,58–0,62); Gläser ab ≥ 64% rF regelmäßig kurz lüften.",
    ],
  },
  {
    num: "09",
    en_file: "09-science-vs-bro-science.md",
    de_file: "09-wissenschaft-vs-bro-science.md",
    en_title: "Science vs. Bro-Science",
    de_title: "Wissenschaft vs. Bro-Science",
    keywords: "science bro-science myth flush darkness ice water pk booster uv-b indica sativa wissenschaft mythos spülen dunkelheit",
    en_points: [
      "48–72 h pre-harvest darkness shows no proven resin boost while sharply increasing late Botrytis mold risk.",
      "A blind flushing trial found no benefit from 14-day water flushes — smoothness comes from patient 60/60 drying & curing.",
      "Taper EC gently in the last 7–10 days and focus on DLI, Leaf VPD, root oxygen, and post-harvest physics.",
    ],
    de_points: [
      "48–72 h Dunkelheit vor Ernte bringt keinen belegten Harz-Vorteil, erhöht aber das Botrytis-Risiko deutlich.",
      "Ein Blindversuch fand keinen Nutzen durch 14 Tage Spülen — Milde entsteht durch saubere 60/60-Trocknung & Curing.",
      "EC in den letzten 7–10 Tagen sanft absenken und auf DLI, Blatt-VPD, Wurzeln & Trocknung setzen.",
    ],
  },
  {
    num: "10",
    en_file: "10-physics-formulas-and-control-theory.md",
    de_file: "10-physik-formeln-und-regelungstechnik.md",
    en_title: "Physics, Formulas & Control Theory",
    de_title: "Physik, Formeln & Regelungstechnik",
    keywords: "physics math formulas magnus alduchov eskridge vpd dew point absolute humidity ideal gas pi controller anti windup fusion median akf wear deterministic offline physik formeln mathe regelungstechnik taupunkt",
    en_points: [
      "100% local, offline, deterministic psychrometrics (Alduchov-Eskridge 1996 Magnus, Leaf VPD, ideal-gas g/m³) — zero black-box AI in the control loop.",
      "Exhaust PI control freezes integral windup once tent temp or g/m³ reaches the physical Lung-Room intake floor.",
      "Median outlier filtering (≥ 3 probes), quadratic AKF wear above 60% RH, and linear thermal dimming (31–43 °C) are documented with worked examples.",
    ],
    de_points: [
      "100% lokale, offline-fähige, deterministische Psychrometrie (Alduchov-Eskridge 1996 Magnus, Blatt-VPD, ideales Gasgesetz g/m³) — null Black-Box-KI in der Regelung.",
      "Der PI-Abluftregler friert das Integral (Anti-Windup) ein, sobald Zelt-Temp oder g/m³ das physische Lung-Room-Limit erreichen.",
      "Median-Ausreißerfilter (≥ 3 Sensoren), quadratischer AKF-Verschleiß ab 60% rF und lineares Thermal Dimming (31–43 °C) mit Rechenbeispielen.",
    ],
  },
];

const GLOSSARY_TERMS = [
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Absolute Humidity (g/m³)",
    "de_term": "Absolute Luftfeuchtigkeit (g/m³)",
    "en_def": "Actual mass of water vapor per cubic meter of air, independent of temperature. Determines whether intake air can physically dry a warmer tent.",
    "de_def": "Tatsächliche Masse an Wasserdampf pro Kubikmeter Luft, unabhängig von der Temperatur. Entscheidet darüber, ob Zuluft ein wärmeres Zelt physikalisch überhaupt trocknen kann.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "AKF (Activated Carbon Filter)",
    "de_term": "AKF (Aktivkohlefilter)",
    "en_def": "Exhaust odor filter packed with microporous carbon. Above ~68% RH, water vapor clogs pores and accelerates filter wear.",
    "de_def": "Geruchsfilter an der Abluft mit mikroporöser Aktivkohle. Oberhalb von ~68% rF verstopft Wasserdampf die Poren und beschleunigt den Verschleiß.",
    "en_file": "00-planning-and-setup-basics.md",
    "de_file": "00-planung-und-setup-basics.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Dew Point & Dew-Point Spread (°C)",
    "de_term": "Taupunkt & Taupunktabstand (°C)",
    "en_def": "The temperature where air hits 100% RH and condenses into liquid water. Keeping T_leaf - T_dew_point above 2.5–3.5 °C prevents Botrytis condensation on buds.",
    "de_def": "Temperatur, bei der Luft 100% rF erreicht und flüssig kondensiert. Ein Abstand T_Blatt - T_Taupunkt über 2,5–3,5 °C verhindert Botrytis-Kondensation an Blüten.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "DIF (T_day - T_night)",
    "de_term": "DIF (T_Tag - T_Nacht)",
    "en_def": "Difference between daytime and nighttime canopy temperatures. A smaller or zero DIF during Stretch reduces excessive internode elongation.",
    "de_def": "Differenz zwischen Tag- und Nachttemperatur am Blätterdach. Ein geringer oder Null-DIF im Stretch bremst übermäßiges Höhenwachstum.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "KWL / HRV (Room Ventilation)",
    "de_term": "KWL (Kontrollierte Wohnraumlüftung)",
    "en_def": "Mechanical whole-room heat-recovery ventilation that exchanges indoor air with outdoor air, coordinated by KrautControl's Lung-Room arbiter.",
    "de_def": "Mechanische Raumlüftung mit Wärmerückgewinnung, die Raum- und Außenluft austauscht und vom KrautControl-Lung-Room-Arbiter gesteuert wird.",
    "en_file": "00-planning-and-setup-basics.md",
    "de_file": "00-planung-und-setup-basics.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Leaf VPD (kPa)",
    "de_term": "Blatt-VPD (kPa)",
    "en_def": "Vapor pressure deficit between the saturated leaf interior (at leaf temperature, typically ~1.5 °C cooler than air under LEDs) and surrounding tent air — the primary driver of transpiration.",
    "de_def": "Dampfdruckdefizit zwischen dem gesättigten Blattinneren (bei Blatttemperatur, unter LEDs meist ~1,5 °C kühler als Luft) und der Zeltluft — der Hauptantrieb der Transpiration.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Lung Room",
    "de_term": "Lung Room",
    "en_def": "The room surrounding your growbox that supplies intake air and receives tent exhaust; conditioning the Lung Room stabilizes one or multiple tents smoothly.",
    "de_def": "Der Raum rund um das Zelt, der Zuluft liefert und Abluft aufnimmt; seine Klimatisierung stabilisiert ein oder mehrere Zelte besonders ruhig.",
    "en_file": "00-planning-and-setup-basics.md",
    "de_file": "00-planung-und-setup-basics.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Magnus Equation",
    "de_term": "Magnus-Formel",
    "en_def": "Psychrometric formula (Alduchov-Eskridge constants) used by KrautControl to compute saturation vapor pressure, Leaf VPD, and dew point offline.",
    "de_def": "Psychrometrische Gleichung (Alduchov-Eskridge-Konstanten), mit der KrautControl Sättigungsdampfdruck, Blatt-VPD und Taupunkt lokal berechnet.",
    "en_file": "10-physics-formulas-and-control-theory.md",
    "de_file": "10-physik-formeln-und-regelungstechnik.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Negative Pressure",
    "de_term": "Unterdruck (Negative Pressure)",
    "en_def": "Slight vacuum inside the tent (walls pull gently inward) maintained by continuous minimum exhaust so all odor exits through the AKF.",
    "de_def": "Leichter Sog im Zelt (Wände ziehen sich leicht nach innen) durch dauerhafte Mindestabluft, damit alle Gerüche sicher durch den AKF laufen.",
    "en_file": "00-planning-and-setup-basics.md",
    "de_file": "00-planung-und-setup-basics.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Night RH Spike",
    "de_term": "Nacht-rF-Spike",
    "en_def": "Rapid jump in relative humidity after lights-off as cooling air holds less moisture at constant g/m³; mitigated by Pre-Dark Purge.",
    "de_def": "Rascher Anstieg der relativen Luftfeuchte nach Licht-aus, weil abkühlende Luft bei konstantem g/m³ weniger Wasser fasst; wird durch Pre-Dark Purge abgefedert.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Stomata",
    "de_term": "Stomata (Spaltöffnungen)",
    "en_def": "Microscopic pores on the underside of leaves that regulate CO₂ uptake and water transpiration; they open under light and close in darkness or extreme VPD.",
    "de_def": "Mikroskopische Poren auf der Blattunterseite für CO₂-Aufnahme und Wasserabgabe; sie öffnen sich bei Licht und schließen nachts oder bei extremem VPD.",
    "en_file": "02-light-and-photosynthesis.md",
    "de_file": "02-licht-und-photosynthese.md"
  },
  {
    "en_cat": "Climate, Psychrometrics & Airflow",
    "de_cat": "Klima, Psychrometrie & Luftführung",
    "en_term": "Transpiration",
    "de_term": "Transpiration",
    "en_def": "Evaporation of water through leaf stomata, pulling water and immobile nutrients like Calcium upward through the xylem while cooling the leaf.",
    "de_def": "Verdunstung von Wasser über die Stomata; zieht Wasser und immobile Nährstoffe wie Kalzium durch das Xylem nach oben und kühlt die Blätter.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "Autoflower",
    "de_term": "Autoflower",
    "en_def": "Day-neutral genetics that flower automatically by age (~3–4 weeks) rather than night length, keeping an 18/6 or 20/4 light schedule across bloom.",
    "de_def": "Tagneutrale Genetik, die automatisch nach Alter (~3–4 Wochen) blüht statt nach Nachtlänge und über die gesamte Blüte bei 18/6 oder 20/4 bleibt.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "DLI (Daily Light Integral, mol/m²/d)",
    "de_term": "DLI (Daily Light Integral, mol/m²/d)",
    "en_def": "Cumulative daily dose of photosynthetic photons hitting the canopy: PPFD × hours_on × 0.0036.",
    "de_def": "Gesamte tägliche Dosis photosynthetisch wirksamer Photonen am Blätterdach: PPFD × Lichtstunden × 0,0036.",
    "en_file": "02-light-and-photosynthesis.md",
    "de_file": "02-licht-und-photosynthese.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "PAR / ePAR (400–700 / 400–750 nm)",
    "de_term": "PAR / ePAR (400–700 / 400–750 nm)",
    "en_def": "Photosynthetically Active Radiation wavelength band driving plant photosynthesis; ePAR includes far-red (700–750 nm) Emerson enhancement.",
    "de_def": "Wellenlängenbereich für die Photosynthese; ePAR schließt Fernrot (700–750 nm, Emerson-Effekt) mit ein.",
    "en_file": "02-light-and-photosynthesis.md",
    "de_file": "02-licht-und-photosynthese.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "Photoperiodic",
    "de_term": "Photoperiodisch",
    "en_def": "Short-day genetics that remain vegetative under 18/6 light and initiate flowering once uninterrupted dark periods reach 12 h (12/12).",
    "de_def": "Kurztag-Genetik, die bei 18/6 vegetativ bleibt und die Blüte einleitet, sobald ununterbrochene Dunkelphasen 12 h (12/12) erreichen.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "PPFD (µmol/m²/s)",
    "de_term": "PPFD (µmol/m²/s)",
    "en_def": "Instantaneous photosynthetic photon flux density measured at canopy height; target values scale with photoperiod hours to hit daily DLI.",
    "de_def": "Momentane Photonenflussdichte auf Höhe des Blätterdachs; Zielwerte richten sich nach der täglichen Lichtdauer für das DLI-Ziel.",
    "en_file": "02-light-and-photosynthesis.md",
    "de_file": "02-licht-und-photosynthese.md"
  },
  {
    "en_cat": "Light & Photoperiod",
    "de_cat": "Licht & Photoperiode",
    "en_term": "Tacoing / Light Stress",
    "de_term": "Tacoing / Lichtstress",
    "en_def": "Upward curling (\"canoeing\") of upper leaf margins and pale tops caused by excessive PPFD, radiant heat, or high VPD.",
    "de_def": "Aufwärtsrollen der Blattränder („Kanu-Form“) und aufgehellte Spitzen durch zu hohe PPFD, Strahlungswärme oder zu hohen VPD.",
    "en_file": "02-light-and-photosynthesis.md",
    "de_file": "02-licht-und-photosynthese.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Apical Dominance",
    "de_term": "Apikaldominanz",
    "en_def": "Hormonal (auxin) suppression of lower side shoots by the main central tip; broken by LST or Topping to build an even multi-cola canopy.",
    "de_def": "Hormonelle (Auxin-)Hemmung unterer Seitentriebe durch den Haupttrieb; wird durch LST oder Topping gebrochen für ein gleichmäßiges Blätterdach.",
    "en_file": "06-training-and-canopy.md",
    "de_file": "06-training-und-pflanzenfuehrung.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Bracts",
    "de_term": "Brakteen",
    "en_def": "Small teardrop-shaped leaf structures enveloping each individual flower (often colloquially called \"calyxes\"); densest site of resin trichomes.",
    "de_def": "Kleine blattartige Hüllen um jede Einzelblüte (umgangssprachlich „Kelche“); dichtester Sitz der Harztrichome.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Chemotype",
    "de_term": "Chemotyp",
    "en_def": "A plant's measurable biochemical profile of resin compounds and terpenes — far more informative than broad \"Indica/Sativa\" folklore.",
    "de_def": "Messbares biochemisches Profil aus Harzbestandteilen und Terpenen — deutlich aussagekräftiger als pauschale „Indica/Sativa“-Etiketten.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Genotype vs. Phenotype",
    "de_term": "Genotyp vs. Phänotyp",
    "en_def": "Genotype (G) is the fixed DNA blueprint; Phenotype (P = G + E + G×E) is the actual plant expression shaped by your tent environment (E).",
    "de_def": "Genotyp (G) ist der feste DNA-Bauplan; Phänotyp (P = G + E + G×E) ist die tatsächliche Ausprägung unter deinem Zeltklima (E).",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Lollipopping",
    "de_term": "Lollipopping",
    "en_def": "Removing shaded, weak lower shoots around flowering day 18–21 to improve under-canopy airflow and concentrate resources into top colas.",
    "de_def": "Entfernen schwacher, beschatteter unterer Triebe um Blütetag 18–21 für bessere Luftzirkulation und Fokus auf die Hauptblüten.",
    "en_file": "06-training-and-canopy.md",
    "de_file": "06-training-und-pflanzenfuehrung.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "LST / Topping / Mainlining",
    "de_term": "LST / Topping / Mainlining",
    "en_def": "Low-Stress Training (gentle bending/tying), Topping (removing the main tip above a node), and Mainlining (symmetrical manifold framing).",
    "de_def": "Low-Stress-Training (sanftes Biegen/Binden), Topping (Kappen der Hauptspitze über einem Nodium) und Mainlining (symmetrischer Grundaufbau).",
    "en_file": "06-training-and-canopy.md",
    "de_file": "06-training-und-pflanzenfuehrung.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Node",
    "de_term": "Nodium (Blattknoten)",
    "en_def": "Point along the stem where fan leaves and lateral branches emerge; internode spacing reflects light intensity and DIF.",
    "de_def": "Stelle am Stängel, an der Blätter und Seitentriebe entspringen; der Internodienabstand spiegelt Lichtstärke und DIF wider.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "SCROG / SOG",
    "de_term": "SCROG / SOG",
    "en_def": "Screen of Green (weaving fewer plants horizontally under a trellis net) vs. Sea of Green (many small plants flipped early into single-cola bloom).",
    "de_def": "Screen of Green (wenige Pflanzen flächig unter einem Netz) vs. Sea of Green (viele kleine Pflanzen, früh als Einzeltriebe in die Blüte).",
    "en_file": "06-training-and-canopy.md",
    "de_file": "06-training-und-pflanzenfuehrung.md"
  },
  {
    "en_cat": "Botany & Canopy Training",
    "de_cat": "Botanik & Pflanzenführung",
    "en_term": "Stretch",
    "de_term": "Stretch",
    "en_def": "Rapid vertical stem elongation (1.5×–3×) driven by gibberellins during the first 2–3 weeks after switching to flowering.",
    "de_def": "Schnelles Höhenwachstum (1,5×–3×) durch Gibberelline in den ersten 2–3 Wochen nach Blüteeinleitung.",
    "en_file": "01-genetics-and-botany.md",
    "de_file": "01-genetik-und-botanik.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Cal-Mag",
    "de_term": "Cal-Mag",
    "en_def": "Supplemental Calcium (Ca) and Magnesium (Mg), commonly needed with soft/RO water, buffered coco coir, and intense full-spectrum LEDs.",
    "de_def": "Ergänzung mit Kalzium (Ca) und Magnesium (Mg), häufig nötig bei weichem/Osmosewasser, Coco-Substrat und starken Vollspektrum-LEDs.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "CEC (Cation Exchange Capacity)",
    "de_term": "KAK / CEC (Kationenaustauschkapazität)",
    "en_def": "A substrate's ability to hold and release positively charged nutrient ions (Ca²⁺, Mg²⁺, K⁺); high in soil/coco, near zero in rockwool.",
    "de_def": "Fähigkeit eines Substrats, positiv geladene Nährstoff-Ionen (Ca²⁺, Mg²⁺, K⁺) zu puffern; hoch in Erde/Coco, nahe null in Steinwolle.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Crop Steering",
    "de_term": "Crop Steering",
    "en_def": "Using irrigation timing, pulse volume, and dryback depth to steer plants toward vegetative growth (smaller drybacks) or generative flower stacking (deeper drybacks).",
    "de_def": "Gezielte Lenkung über Bewässerungszeiten, Pulsmengen und Dryback-Tiefe in Richtung vegetatives Wachstum oder generativen Blütenaufbau.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Dryback",
    "de_term": "Dryback",
    "en_def": "Controlled decline in substrate moisture (VWC) between irrigation events, pulling fresh oxygen into the root zone.",
    "de_def": "Kontrollierter Rückgang der Substratfeuchte (VWC) zwischen zwei Gießvorgängen, um frischen Sauerstoff an die Wurzeln zu ziehen.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "EC (mS/cm) & PPM",
    "de_term": "EC (mS/cm) & PPM",
    "en_def": "Electrical conductivity measuring total dissolved mineral salts; PPM scales vary by meter (500, 640, or 700 × EC), so EC is the universal standard.",
    "de_def": "Elektrische Leitfähigkeit als Maß für gelöste Nährsalze; PPM-Skalen unterscheiden sich je nach Messgerät (500, 640 oder 700 × EC), daher ist EC eindeutig.",
    "en_file": "05-nutrients-ph-and-ec.md",
    "de_file": "05-naehrstoffe-ph-und-ec.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Living Soil",
    "de_term": "Living Soil",
    "en_def": "Biologically active organic soil bed where microbes and mycorrhizae break down solid amendments; prefers steady moderate moisture (35–48% VWC) and zero runoff.",
    "de_def": "Biologisch aktives organisches Erdbeet, in dem Mikroben und Mykorrhiza feste Dünger aufschließen; bevorzugt gleichmäßige Feuchte (35–48% VWC) ohne Drain.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Lockout",
    "de_term": "Lockout (Nährstoffsperre)",
    "en_def": "Inability of roots to absorb nutrients that are physically present in the medium, usually caused by out-of-range pH, excess EC salt buildup, or mineral antagonism.",
    "de_def": "Wurzeln können vorhandene Nährstoffe nicht aufnehmen — meist durch falschen pH, zu hohe EC-Salzanreicherung oder Nährstoff-Antagonismus.",
    "en_file": "05-nutrients-ph-and-ec.md",
    "de_file": "05-naehrstoffe-ph-und-ec.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Mobile vs. Immobile Nutrients",
    "de_term": "Mobile vs. Immobile Nährstoffe",
    "en_def": "Mobile elements (N, P, K, Mg) relocate from older lower leaves to new growth (deficiencies start low); immobile elements (Ca, S, Fe) cannot relocate (deficiencies start high).",
    "de_def": "Mobile Elemente (N, P, K, Mg) wandern von alten Blättern nach oben (Mangel startet unten); immobile (Ca, S, Fe) wandern nicht (Mangel startet oben).",
    "en_file": "05-nutrients-ph-and-ec.md",
    "de_file": "05-naehrstoffe-ph-und-ec.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "pH",
    "de_term": "pH-Wert",
    "en_def": "Acidity/alkalinity of the root-zone solution (6.0–6.8 in soil, 5.6–6.2 in coco/hydro); outside this window key macro- and micronutrients precipitate out.",
    "de_def": "Säure-/Basengrad der Nährlösung (6,0–6,8 in Erde, 5,6–6,2 in Coco/Hydro); außerhalb dieses Fensters fallen wichtige Nährstoffe aus.",
    "en_file": "05-nutrients-ph-and-ec.md",
    "de_file": "05-naehrstoffe-ph-und-ec.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "RO (Reverse Osmosis) Water",
    "de_term": "RO- / Osmosewasser",
    "en_def": "Membrane-filtered water near 0.0 mS/cm EC; often blended with tap water to reach a clean 0.2–0.4 mS/cm base.",
    "de_def": "Membran-gefiltertes Wasser nahe 0,0 mS/cm EC; wird oft mit Leitungswasser auf eine saubere Basis von 0,2–0,4 mS/cm verschnitten.",
    "en_file": "05-nutrients-ph-and-ec.md",
    "de_file": "05-naehrstoffe-ph-und-ec.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "Runoff / Drain",
    "de_term": "Drain / Runoff",
    "en_def": "Excess nutrient solution draining from the bottom of mineral/coco pots (10–20%) to flush accumulated salts and measure root-zone EC/pH.",
    "de_def": "Überschüssige Nährlösung (10–20%), die bei Mineral-/Coco-Töpfen unten abläuft, um Salze auszuspülen und Wurzelzonen-EC/pH zu prüfen.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Substrates, Irrigation & Nutrients",
    "de_cat": "Substrate, Bewässerung & Nährstoffe",
    "en_term": "VWC (Volumetric Water Content, %)",
    "de_term": "VWC (Volumetrischer Wassergehalt, %)",
    "en_def": "Percentage of substrate volume occupied by water, measured by soil-moisture probes for Pulse & Soak automation.",
    "de_def": "Wasseranteil am Substratvolumen, gemessen durch Bodenfeuchtesonden für den Pulse-&-Soak-Autopiloten.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "60/60 Drying",
    "de_term": "60/60-Trocknung",
    "en_def": "Classic US rule of thumb (60 °F ≈ 15.5 °C / 60% RH) for slow 10–14 day drying; KrautControl targets a practical indoor 18–20 °C & 55–60% RH in the same drying-VPD window.",
    "de_def": "Klassische US-Faustformel (60 °F ≈ 15,5 °C / 60% rF) für langsames Trocknen über 10–14 Tage; KrautControl nutzt wohnraumtaugliche 18–20 °C & 55–60% rF im selben VPD-Fenster.",
    "en_file": "08-harvest-drying-and-curing.md",
    "de_file": "08-ernte-trocknung-und-curing.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "aw (Water Activity)",
    "de_term": "aw (Wasseraktivität)",
    "en_def": "Free, unbound moisture available to mold inside dried flowers (aw ≈ sealed jar RH / 100); target 0.58–0.62 (58–62% RH).",
    "de_def": "Freies, für Schimmel verfügbares Wasser in getrockneten Blüten (aw ≈ Glas-rF / 100); Zielbereich 0,58–0,62 (58–62% rF).",
    "en_file": "08-harvest-drying-and-curing.md",
    "de_file": "08-ernte-trocknung-und-curing.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "Botrytis (Bud Rot)",
    "de_term": "Botrytis (Grauschimmel / Budrot)",
    "en_def": "Aggressive gray mold thriving inside dense late-flower colas when RH exceeds ~60% or dew-point condensation occurs.",
    "de_def": "Aggressiver Schimmelpilz tief in dichten Spätblüte-Colas bei rF über ~60% oder Taupunkt-Kondensation.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "Burping",
    "de_term": "Burpen (Lüften)",
    "en_def": "Briefly opening airtight curing jars (5–15 min) during the first weeks whenever jar RH rises to >= 64% to vent excess moisture.",
    "de_def": "Kurzes Öffnen luftdichter Curing-Gläser (5–15 Min.) in den ersten Wochen, sobald die Glas-rF auf >= 64% steigt.",
    "en_file": "08-harvest-drying-and-curing.md",
    "de_file": "08-ernte-trocknung-und-curing.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "Case Hardening",
    "de_term": "Case Hardening",
    "en_def": "Rapid drying (< 5 days in dry/warm air) that crisps the outer bud shell while trapping moisture and harsh chlorophyll inside.",
    "de_def": "Zu schnelles Trocknen (< 5 Tage in warmer/trockener Luft), das die Außenschicht knusprig versiegelt, während innen Feuchte und Chlorophyll stecken bleiben.",
    "en_file": "08-harvest-drying-and-curing.md",
    "de_file": "08-ernte-trocknung-und-curing.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "HLVd (Hop Latent Viroid, HpLVd)",
    "de_term": "HLVd (Hop Latent Viroid, HpLVd)",
    "en_def": "Systemic viroid spread mainly via unsterilized shears or infected clones, causing brittle stems, stunted growth, and weak resin (\"dudding\").",
    "de_def": "Systemisches Viroid, übertragen v. a. über unsterile Scheren oder befallene Stecklinge; führt zu spröden Ästen, Kümmerwuchs und schwachem Harz.",
    "en_file": "07-diagnostics-pests-and-ipm.md",
    "de_file": "07-diagnose-schaedlinge-und-ipm.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "IPM (Integrated Pest Management)",
    "de_term": "IPM (Integrierter Pflanzenschutz)",
    "en_def": "Layered prevention routine — quarantine, clean tools, yellow/blue sticky traps, weekly leaf-underside scouting, and beneficial predators before sprays.",
    "de_def": "Gestufte Prävention aus Quarantäne, sauberen Werkzeugen, Gelb-/Blautafeln, wöchentlicher Blattunterseiten-Kontrolle und Nützlingen.",
    "en_file": "07-diagnostics-pests-and-ipm.md",
    "de_file": "07-diagnose-schaedlinge-und-ipm.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "Powdery Mildew (PM)",
    "de_term": "Echter Mehltau (PM)",
    "en_def": "Surface fungal pathogen forming white flour-like patches, favored by stagnant air and wide day/night RH swings.",
    "de_def": "Oberflächlicher Pilzbefall mit weißen mehlartigen Inseln, begünstigt durch stehende Luft und starke Tag-/Nacht-rF-Schwankungen.",
    "en_file": "07-diagnostics-pests-and-ipm.md",
    "de_file": "07-diagnose-schaedlinge-und-ipm.md"
  },
  {
    "en_cat": "Diagnostics, Pests & Harvest",
    "de_cat": "Diagnose, Schädlinge & Ernte",
    "en_term": "Trichomes",
    "de_term": "Trichome",
    "en_def": "Microscopic stalked resin glands on bracts and sugar leaves whose heads shift from clear → cloudy/milky → amber as harvest ripeness progresses.",
    "de_def": "Mikroskopische gestielte Harzdrüsen auf Brakteen und Zuckerblättern, deren Köpfe von klar → milchig → bernsteinfarben reifen.",
    "en_file": "08-harvest-drying-and-curing.md",
    "de_file": "08-ernte-trocknung-und-curing.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Advisor / Shadow Mode",
    "de_term": "Advisor- / Shadow-Modus",
    "en_def": "Risk-free observation mode where KrautControl runs the full physics engine and shows live recommendations without switching any hardware.",
    "de_def": "Risikofreier Beobachtungsmodus, in dem die komplette Physik-Engine Empfehlungen berechnet, ohne ein einziges Gerät zu schalten.",
    "en_file": "glossary.md",
    "de_file": "glossar.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Manual Override Hold",
    "de_term": "Manual Override Hold",
    "en_def": "Automatic pause window (default 30 min) triggered via Home Assistant event.context whenever you adjust a bound actuator manually.",
    "de_def": "Automatische Pausenzeit (Standard 30 Min.), die über Home Assistants event.context greift, sobald du einen Aktor manuell verstellst.",
    "en_file": "glossary.md",
    "de_file": "glossar.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Pre-Dark Purge",
    "de_term": "Pre-Dark Purge",
    "en_def": "Automatic exhaust boost during the final 20 min before lights-off (when intake air is drier in g/m³) to blunt the Night RH Spike.",
    "de_def": "Automatischer Abluft-Schub in den letzten 20 Min. vor Licht-aus (bei trockenerer Zuluft in g/m³), um den Nacht-rF-Spike abzufangen.",
    "en_file": "03-climate-vpd-and-airflow.md",
    "de_file": "03-klima-vpd-und-luftfuehrung.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Priority Stack (P0–P4)",
    "de_term": "Prioritäten-Hierarchie (P0–P4)",
    "en_def": "Strict deterministic safety hierarchy from P0 (leak/fire shutoffs) and P1 (mold/thermal dimming) down to P3 (VPD/climate) and P4 (quiet hours/comfort).",
    "de_def": "Strikte deterministische Sicherheitsordnung von P0 (Leck-/Überhitzungs-Notaus) und P1 (Schimmel/Dimmen) bis P3 (VPD/Klima) und P4 (Nachtruhe/Komfort).",
    "en_file": "glossary.md",
    "de_file": "glossar.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Pulse & Soak",
    "de_term": "Pulse & Soak",
    "en_def": "Closed-loop irrigation strategy firing short metered water pulses followed by mandatory soak pauses while verifying ΔVWC sensor response.",
    "de_def": "Regelkreis-Bewässerung mit kurzen dosierten Pulsen und Pflicht-Einwirkpausen inkl. ΔVWC-Reaktionsprüfung.",
    "en_file": "04-substrates-and-root-zone.md",
    "de_file": "04-substrate-und-wurzelzone.md"
  },
  {
    "en_cat": "KrautControl Concepts",
    "de_cat": "KrautControl-Konzepte",
    "en_term": "Tending / Maintenance Pause",
    "de_term": "Wartungs- / Pflegemodus (Tending)",
    "en_def": "Timed pause (30 min button or optional door contact) that suspends misting/CO₂, dims blinding LEDs to 15%, and holds gentle exhaust while you work in the tent.",
    "de_def": "Zeitgesteuerte Pause (30 Min.-Button oder optionaler Türkontakt), die Befeuchtung/CO₂ pausiert, grelle LEDs auf 15% dimmt und sanfte Abluft hält.",
    "en_file": "glossary.md",
    "de_file": "glossar.md"
  }
];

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

function fmtNum(val, lang, decimals = null) {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? "");
  let text;
  if (decimals !== null) {
    text = num.toFixed(decimals);
  } else {
    const rounded = Math.round(num * 10) / 10;
    text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
  }
  return lang === "de" ? text.replace(".", ",") : text;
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

  setConfig(config) {
    this._config = config || {};
    if (!this._langManual && this._config.language) {
      this._lang = String(this._config.language).toLowerCase().startsWith("de")
        ? "de"
        : "en";
    }
    if (!this._geneticsManual && this._config.active_genetics) {
      this._genetics =
        this._config.active_genetics === "autoflower"
          ? "autoflower"
          : "photoperiod";
    }
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    if (!this._langManual && !this._config.language && hass) {
      const raw = hass.locale?.language || hass.language || "en";
      const detected = String(raw).toLowerCase().startsWith("de") ? "de" : "en";
      if (detected !== this._lang) {
        this._lang = detected;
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
    if (!root) return;
    const lang = this._lang;
    const t = UI[lang];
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
    const base = String(this._config.docs_base_url || DEFAULT_DOCS_BASE).replace(
      /\/+$/,
      "",
    );
    return `${base}/${this._lang}/${file}`;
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

  _renderDiagnostics(t, lang) {
    const zone =
      TRIAGE_ZONES.find((z) => z.id === this._zoneId) || TRIAGE_ZONES[0];
    const symptom =
      zone.symptoms.find((s) => s.id === this._symptomId) || zone.symptoms[0];
    this._zoneId = zone.id;
    this._symptomId = symptom.id;

    const zonePills = TRIAGE_ZONES.map(
      (z) =>
        `<button class="pill ${z.id === zone.id ? "active" : ""}" data-zone="${esc(z.id)}">${esc(z[lang])}</button>`,
    ).join("");

    const symptomPills = zone.symptoms
      .map(
        (s) =>
          `<button class="pill pill-sub ${s.id === symptom.id ? "active" : ""}" data-symptom="${esc(s.id)}">${esc(s.label[lang])}</button>`,
      )
      .join("");

    const checkItems = symptom.check[lang]
      .map((item) => `<li>${esc(item)}</li>`)
      .join("");
    const chFile = symptom.chapter[lang];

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
              <div class="result-title">${esc(symptom.cause[lang])}</div>
            </div>
            <span class="badge badge-accent">${esc(symptom.tag[lang])}</span>
          </div>
          <div class="diag-visual-row">
            <div class="symptom-svg-card">
              ${renderSymptomSvg(symptom.id)}
              <div class="symptom-svg-caption">${esc(t.diag_svg_caption)}</div>
            </div>
            <div style="flex: 1; min-width: 210px;">
              <p class="result-text" style="margin-top: 0;"><strong>${esc(t.diag_why)}:</strong> ${esc(symptom.why[lang])}</p>
              <div class="result-subhead">${esc(t.diag_check)}</div>
              <div data-live-slot="diag-live">${this._renderDiagLiveHtml(symptom.id, t, lang)}</div>
              <ul class="clean-list">${checkItems}</ul>
            </div>
          </div>
          <div class="result-subhead">${esc(t.diag_action)}</div>
          <p class="result-text">${esc(symptom.action[lang])}</p>
          ${
            symptom.confused
              ? `<p class="result-text"><strong>${esc(t.diag_confused)}:</strong> ${esc(symptom.confused[lang])}</p>`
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

  _renderCalculators(t) {
    const lang = this._lang;
    const locale = lang === "de" ? "de-DE" : "en-US";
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
    if (!root) return;
    const lang = this._lang;
    const locale = lang === "de" ? "de-DE" : "en-US";
    const t = UI[lang];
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

  _renderChapters(t, lang) {
    const q = this._search.trim().toLowerCase();
    const isGlossary = this._handbookMode === "glossary";
    const toggleHtml = `
      <div class="pill-row" style="margin-bottom: 10px;">
        <button class="pill ${!isGlossary ? "active" : ""}" data-hbmode="chapters">${esc(t.hb_chapters)}</button>
        <button class="pill ${isGlossary ? "active" : ""}" data-hbmode="glossary">${esc(t.hb_glossary)}</button>
      </div>
    `;

    if (isGlossary) {
      const matchedTerms = GLOSSARY_TERMS.filter((item) => {
        if (!q) return true;
        const hay = [
          item.en_term,
          item.de_term,
          item.en_def,
          item.de_def,
          item.en_cat,
          item.de_cat,
        ]
          .join(" ")
          .toLowerCase();
        return hay.includes(q);
      });
      const glossFile = lang === "de" ? "glossar.md" : "glossary.md";
      const rows =
        matchedTerms.length > 0
          ? matchedTerms
              .map((item) => {
                const term = lang === "de" ? item.de_term : item.en_term;
                const def = lang === "de" ? item.de_def : item.en_def;
                const cat = lang === "de" ? item.de_cat : item.en_cat;
                const file = lang === "de" ? item.de_file : item.en_file;
                return `
                  <div class="chapter-card">
                    <div class="chapter-head">
                      <strong>${esc(term)}</strong>
                      <span class="badge-soft">${esc(cat)}</span>
                    </div>
                    <p class="hint" style="margin: 4px 0 6px;">${esc(def)}</p>
                    <a class="link-btn" href="${esc(this._docsUrl(file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
                  </div>
                `;
              })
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

    const matched = CHAPTERS_QUICK.filter((ch) => {
      if (!q) return true;
      const hay = [
        ch.num,
        ch.en_title,
        ch.de_title,
        ch.keywords,
        ...ch.en_points,
        ...ch.de_points,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });

    const cards =
      matched.length > 0
        ? matched
            .map((ch) => {
              const title = lang === "de" ? ch.de_title : ch.en_title;
              const file = lang === "de" ? ch.de_file : ch.en_file;
              const points = (lang === "de" ? ch.de_points : ch.en_points)
                .map((pt) => `<li>${esc(pt)}</li>`)
                .join("");
              return `
                <div class="chapter-card">
                  <div class="chapter-head">
                    <span class="chapter-num">${esc(ch.num)}</span>
                    <strong>${esc(title)}</strong>
                  </div>
                  <ul class="clean-list">${points}</ul>
                  <a class="link-btn" href="${esc(this._docsUrl(file))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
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
    const lang = this._lang;
    const t = UI[lang];

    let body = "";
    if (this._tab === "diagnostics") {
      body = this._renderDiagnostics(t, lang);
    } else if (this._tab === "calculators") {
      body = this._renderCalculators(t);
    } else if (this._tab === "targets") {
      body = this._renderTargets(t, lang);
    } else {
      body = this._renderChapters(t, lang);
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
              <button class="lang-btn ${lang === "en" ? "active" : ""}" data-lang="en">EN</button>
              <button class="lang-btn ${lang === "de" ? "active" : ""}" data-lang="de">DE</button>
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
        if (next === "en" || next === "de") {
          this._lang = next;
          this._langManual = true;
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
        const found = TRIAGE_ZONES.find((z) => z.id === nextZone);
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
