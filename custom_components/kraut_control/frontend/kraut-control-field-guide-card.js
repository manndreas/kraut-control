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
const DEFAULT_LUX_FACTOR = 0.0185;

const FALLBACK_PHASES = [
  {
    phase: "seedling",
    en_name: "Seedling / Clone",
    de_name: "Sämling / Steckling",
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
    en_name: "Early Veg",
    de_name: "Frühe Vegi",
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
    en_name: "Late Veg",
    de_name: "Späte Vegi",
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
    en_name: "Stretch / Transition",
    de_name: "Stretch / Übergang",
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
    en_name: "Early / Mid Flower",
    de_name: "Frühe / Mittlere Blüte",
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
    en_name: "Late Flower / Ripening",
    de_name: "Späte Blüte / Reife",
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
    en_name: "Drying (60/60)",
    de_name: "Trocknung (60/60)",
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
    en_name: "Curing / Standby",
    de_name: "Curing / Standby",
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
    en_name: "Standard Soil",
    de_name: "Standard-Erde",
    veg_vwc_pct: [38, 62],
    flower_vwc_pct: [32, 58],
    pulse_seconds: 20,
    soak_minutes: 5,
    lights_on_delay_min: 30,
    lights_off_cutoff_min: 120,
    ph_range: "6.0–6.8",
    de_ph_range: "6,0–6,8",
    ec_veg: "0.8–1.5",
    ec_flower: "1.2–2.0",
    de_ec_veg: "0,8–1,5",
    de_ec_flower: "1,2–2,0",
  },
  {
    substrate: "living_soil",
    en_name: "Living Soil",
    de_name: "Living Soil",
    veg_vwc_pct: [48, 60],
    flower_vwc_pct: [45, 56],
    pulse_seconds: 15,
    soak_minutes: 8,
    lights_on_delay_min: 30,
    lights_off_cutoff_min: 150,
    ph_range: "6.2–6.8",
    de_ph_range: "6,2–6,8",
    ec_veg: "Water / Organic",
    ec_flower: "Water / Organic",
    de_ec_veg: "Wasser / Organisch",
    de_ec_flower: "Wasser / Organisch",
  },
  {
    substrate: "coco_rockwool",
    en_name: "Coco / Rockwool",
    de_name: "Coco / Steinwolle",
    veg_vwc_pct: [50, 68],
    flower_vwc_pct: [35, 62],
    pulse_seconds: 12,
    soak_minutes: 4,
    lights_on_delay_min: 90,
    lights_off_cutoff_min: 180,
    ph_range: "5.6–6.2",
    de_ph_range: "5,6–6,2",
    ec_veg: "1.0–1.8",
    ec_flower: "1.6–2.4",
    de_ec_veg: "1,0–1,8",
    de_ec_flower: "1,6–2,4",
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
    diag_note:
      "Tip: Old damaged leaves will not turn green again — always judge recovery on NEW growth.",
    read_chapter: "Read full chapter on GitHub",
    calc_dli_title: "PPFD ↔ DLI Light Calculator",
    calc_preset_12: "12h Photo",
    calc_preset_18: "18h Veg / Auto",
    calc_preset_20: "20h Auto",
    calc_load_live: "Load live tent values",
    calc_ppfd: "Canopy PPFD (µmol/m²/s)",
    calc_hours: "Photoperiod (hours/day)",
    calc_dli_out: "Daily Light Integral (DLI)",
    calc_lux_est: "Approx. White LED Lux",
    calc_vpd_title: "Leaf VPD & Dew-Point Calculator",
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
    no_matches: "No matching chapters found.",
    footer_prefix: "KrautControl is free & open source · Support development:",
    footer_sponsors: "GitHub Sponsors",
    footer_kofi: "Ko-fi",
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
    diag_note:
      "Hinweis: Geschädigte alte Blätter werden nicht wieder grün — bewerte Besserung immer am NEUAUSTRIEB.",
    read_chapter: "Kapitel auf GitHub öffnen",
    calc_dli_title: "PPFD ↔ DLI Licht-Rechner",
    calc_preset_12: "12h Photo",
    calc_preset_18: "18h Vegi / Auto",
    calc_preset_20: "20h Auto",
    calc_load_live: "Live-Zeltwerte laden",
    calc_ppfd: "Blätterdach-PPFD (µmol/m²/s)",
    calc_hours: "Photoperiode (Stunden/Tag)",
    calc_dli_out: "Daily Light Integral (DLI)",
    calc_lux_est: "Ca. Weiß-LED-Lux",
    calc_vpd_title: "Blatt-VPD & Taupunkt-Rechner",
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
    no_matches: "Keine passenden Kapitel gefunden.",
    footer_prefix: "KrautControl ist kostenlos & Open Source · Entwicklung unterstützen:",
    footer_sponsors: "GitHub Sponsors",
    footer_kofi: "Ko-fi",
  },
};

const TRIAGE_ZONES = [
  {
    id: "lower",
    en: "Lower / Old Leaves",
    de: "Untere / Alte Blätter",
    symptoms: [
      {
        id: "n_def",
        tag: { en: "Mobile Nutrient", de: "Mobiler Nährstoff" },
        label: {
          en: "Uniform pale yellowing (bottom-up)",
          de: "Gleichmäßig hellgelb von unten",
        },
        cause: { en: "Nitrogen (N) Deficiency", de: "Stickstoff-Mangel (N)" },
        why: {
          en: "Nitrogen is mobile — the plant strips chlorophyll from older lower leaves to feed new upper shoots.",
          de: "Stickstoff ist mobil — die Pflanze zieht Chlorophyll aus alten unteren Blättern in neue Triebe ab.",
        },
        check: {
          en: [
            "Verify root-zone/feed pH (Soil 6.0–6.8, Coco 5.6–6.2).",
            "Check growth phase: mild lower fade in the last 2 weeks of flower is normal senescence.",
          ],
          de: [
            "Gieß-/Wurzel-pH prüfen (Erde 6,0–6,8 · Coco 5,6–6,2).",
            "Phase beachten: leichtes Aufhellen in den letzten 2 Blütewochen ist normale Reifung.",
          ],
        },
        action: {
          en: "Increase balanced base nutrition slightly in Veg/Early Flower; avoid heavy nitrogen boosts in Late Flower.",
          de: "Basisdünger in Vegi/Frühblüte moderat erhöhen; in der Spätblüte keinen starken Stickstoff-Schub mehr geben.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
      {
        id: "mg_def",
        tag: { en: "Mobile Nutrient", de: "Mobiler Nährstoff" },
        label: {
          en: "Yellow between green veins (interveinal)",
          de: "Gelb zwischen grünen Blattadern",
        },
        cause: { en: "Magnesium (Mg) Deficiency", de: "Magnesium-Mangel (Mg)" },
        why: {
          en: "Magnesium is the central atom of chlorophyll; high LED PPFD or excess Potassium (K) sharply increases Mg demand.",
          de: "Magnesium ist das Zentralatom des Chlorophylls; hohe LED-PPFD oder zu viel Kalium (K) treiben den Bedarf hoch.",
        },
        check: {
          en: [
            "Check pH (low pH < 6.0 in soil or < 5.6 in Coco locks out Mg).",
            "Check if PK boosters or hard Ca-heavy water are antagonizing Mg.",
          ],
          de: [
            "pH prüfen (unter 6,0 in Erde bzw. < 5,6 in Coco blockiert Mg).",
            "Prüfen, ob PK-Booster oder sehr kalkreiches Wasser Mg verdrängen.",
          ],
        },
        action: {
          en: "Correct pH first, then supplement 0.5–1.0 g/L Epsom salt (MgSO₄) or balanced Cal-Mag.",
          de: "Zuerst pH korrigieren, dann 0,5–1,0 g/L Bittersalz (MgSO₄) oder ausgewogenes Cal-Mag ergänzen.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
      {
        id: "k_def",
        tag: { en: "Mobile Nutrient", de: "Mobiler Nährstoff" },
        label: {
          en: "Brown/yellow scorched leaf edges",
          de: "Braun/gelb verbrannte Blattränder",
        },
        cause: {
          en: "Potassium (K) Deficiency or Salt Lockout",
          de: "Kalium-Mangel (K) oder Salzstau",
        },
        why: {
          en: "Potassium regulates stomata and water transport; true deficiency and high-EC root salt burn look very similar at leaf margins.",
          de: "Kalium steuert Stomata und Wasserhaushalt; echter K-Mangel und hoher Salz-EC sehen an Blatträndern sehr ähnlich aus.",
        },
        check: {
          en: [
            "Measure runoff EC vs. input EC before adding more K.",
            "Confirm substrate is not drying out too hard with elevated VPD.",
          ],
          de: [
            "Unbedingt Drain-EC gegen Gieß-EC messen, bevor mehr K gegeben wird.",
            "Prüfen, ob starkes Dryback + hoher VPD Salze aufkonzentrieren.",
          ],
        },
        action: {
          en: "If runoff EC is > 0.6 mS/cm above input, lower feed EC with moderate runoff. Otherwise raise balanced bloom feed.",
          de: "Liegt der Drain-EC > 0,6 mS/cm über dem Gieß-EC: milder mit leichtem Drain gießen. Sonst Blütedünger leicht anheben.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
      {
        id: "p_def",
        tag: { en: "Mobile / Root Temp", de: "Mobil / Wurzeltemp." },
        label: {
          en: "Dark blue-green leaves + bronze/purple blotches",
          de: "Dunkel-blaugrün + bronze/violette Flecken",
        },
        cause: {
          en: "Phosphorus (P) Deficiency or Cold Roots",
          de: "Phosphor-Mangel (P) oder kalte Wurzeln",
        },
        why: {
          en: "Phosphorus uptake drops sharply when root-zone temperatures fall below 16 °C or pH drifts too low/high.",
          de: "Die Phosphoraufnahme bricht unter 16 °C Wurzeltemperatur oder bei unpassendem pH stark ein.",
        },
        check: {
          en: [
            "Check pot/root temperature (target 18–22 °C; lift pots off cold floors).",
            "Verify pH is inside your substrate window.",
          ],
          de: [
            "Topf-/Wurzeltemperatur prüfen (Ziel 18–22 °C; Töpfe von kaltem Boden isolieren).",
            "pH-Fenster des Substrats kontrollieren.",
          ],
        },
        action: {
          en: "Warm root zone first and stabilize pH before increasing phosphorus feed.",
          de: "Erst Wurzelraum wärmen und pH stabilisieren, bevor Phosphor erhöht wird.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
    ],
  },
  {
    id: "upper",
    en: "Upper / New Growth",
    de: "Obere / Neue Triebe",
    symptoms: [
      {
        id: "ca_def",
        tag: { en: "Immobile + VPD", de: "Immobil + VPD" },
        label: {
          en: "Rusty brown spots & twisted young leaves",
          de: "Rostbraune Flecken & verdrehte junge Blätter",
        },
        cause: { en: "Calcium (Ca) Deficiency", de: "Kalzium-Mangel (Ca)" },
        why: {
          en: "Calcium is immobile and travels solely with the transpiration stream — low VPD, soft/RO water, or unbuffered Coco trigger it fast.",
          de: "Kalzium ist immobil und wandert nur mit dem Transpirationsstrom — niedriger VPD, weiches/RO-Wasser oder Coco lösen Mängel schnell aus.",
        },
        check: {
          en: [
            "Check Leaf VPD (must stay ≥ 0.8 kPa so transpiration moves Ca upward).",
            "Check tap-water EC (< 0.2 mS/cm needs Cal-Mag remineralization).",
          ],
          de: [
            "Blatt-VPD prüfen (mind. ≥ 0,8 kPa, sonst stockt der Ca-Transport).",
            "Ausgangs-EC prüfen (< 0,2 mS/cm braucht Cal-Mag-Aufhärtung).",
          ],
        },
        action: {
          en: "Bring Leaf VPD into range, verify pH (≥ 5.8 Coco / ≥ 6.2 Soil), and add Cal-Mag to 0.3–0.4 mS/cm base EC.",
          de: "Blatt-VPD ins Zielband bringen, pH prüfen (≥ 5,8 Coco / ≥ 6,2 Erde) und Basiswasser mit Cal-Mag auf 0,3–0,4 mS/cm aufhärten.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
      {
        id: "fe_lock",
        tag: { en: "Immobile / High pH", de: "Immobil / Hoher pH" },
        label: {
          en: "Bright yellow new shoots with crisp green veins",
          de: "Leuchtend gelbe neue Triebe, scharf grüne Adern",
        },
        cause: {
          en: "Iron (Fe) Lockout (Usually High pH)",
          de: "Eisen-Lockout (Fe — meist pH zu hoch)",
        },
        why: {
          en: "Iron precipitates rapidly at elevated root pH or in cold, waterlogged media.",
          de: "Eisen fällt bei zu hohem Wurzel-pH oder in kalten, dauerfeuchten Töpfen rasch unlöslich aus.",
        },
        check: {
          en: [
            "Calibrate your pH pen and test feed + runoff pH.",
            "Verify roots are not overwatered/cold.",
          ],
          de: [
            "pH-Messgerät kalibrieren und Gieß- sowie Drain-pH prüfen.",
            "Sicherstellen, dass Wurzeln nicht nasskalt stehen.",
          ],
        },
        action: {
          en: "Lower feed pH back into target band (5.7–6.0 Coco / 6.2–6.5 Soil) — rarely requires extra iron once pH is fixed.",
          de: "Gieß-pH ins Zielband senken (5,7–6,0 Coco / 6,2–6,5 Erde) — extra Eisen ist nach pH-Korrektur meist gar nicht nötig.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
      {
        id: "light_stress",
        tag: { en: "Light / Heat", de: "Licht / Hitze" },
        label: {
          en: "Bleached tops or upward-curling edges ('tacoing')",
          de: "Gebleichte Spitzen oder hochgerollte Ränder („Tacoing“)",
        },
        cause: {
          en: "Excess DLI / PPFD or High Leaf VPD",
          de: "Lichtstress (zu hoher DLI/PPFD) oder zu hoher VPD",
        },
        why: {
          en: "Top shoots directly beneath the LED receive peak photons and heat. When light exceeds what heat, VPD, nutrition, or the cultivar can handle — often around 1000+ µmol/m²/s on 12/12, far less at 18–20 h — the tops bleach.",
          de: "Obere Spitzen direkt unter der LED erhalten maximale Photonen und Wärme. Übersteigt das Licht, was Hitze, VPD, Nährstoffe oder Sorte verkraften — oft ab ~1000 µmol/m²/s bei 12/12, bei 18–20 h deutlich früher —, bleichen die Spitzen aus.",
        },
        check: {
          en: [
            "Measure canopy PPFD & calculate DLI (use Calculators tab).",
            "Check Leaf VPD (> 1.6 kPa intensifies curling).",
          ],
          de: [
            "Blätterdach-PPFD messen & DLI im Rechner-Tab prüfen.",
            "Blatt-VPD prüfen (> 1,6 kPa verstärkt das Einrollen).",
          ],
        },
        action: {
          en: "Dim LED 10–15% or raise fixture 5–10 cm; verify KrautControl max_light_intensity and phase DLI target.",
          de: "LED 10–15% dimmen oder 5–10 cm höher hängen; max_light_intensity und Ziel-DLI prüfen.",
        },
        chapter: {
          en: "02-light-and-photosynthesis.md",
          de: "02-licht-und-photosynthese.md",
        },
      },
    ],
  },
  {
    id: "whole",
    en: "Whole Plant / Posture",
    de: "Ganze Pflanze / Haltung",
    symptoms: [
      {
        id: "n_tox",
        tag: { en: "Toxicity", de: "Überschuss" },
        label: {
          en: "Dark glossy green + downward 'claw' tips",
          de: "Dunkel-glänzend grün + „Adlerkrallen“ abwärts",
        },
        cause: { en: "Nitrogen (N) Toxicity", de: "Stickstoff-Überschuss (N)" },
        why: {
          en: "Excess nitrogen creates overly lush, weak tissue, inhibits dense flower formation, and invites pests.",
          de: "Zu viel Stickstoff schwächt Zellwände, bremst die Blütenentwicklung und macht Pflanzen anfälliger für Schädlinge.",
        },
        check: {
          en: [
            "Check runoff EC and total nitrogen in base + Cal-Mag (many Cal-Mag bottles contain N!).",
          ],
          de: [
            "Drain-EC und Stickstoffanteil in Basisdünger + Cal-Mag prüfen (viele Cal-Mag-Produkte enthalten N!).",
          ],
        },
        action: {
          en: "Dial back nitrogen feed immediately and switch to bloom ratios after stretch.",
          de: "Stickstoff sofort reduzieren und nach dem Stretch sauber auf Blüteverhältnis wechseln.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "overwater",
        tag: { en: "Root Hypoxia", de: "Wurzelsauerstoff" },
        label: {
          en: "Heavy droopy curled leaves + wet/heavy pot",
          de: "Schwere eingerollte hängende Blätter + nasser Topf",
        },
        cause: {
          en: "Overwatering / Root Oxygen Starvation",
          de: "Überwässerung / Sauerstoffmangel im Wurzelraum",
        },
        why: {
          en: "Waterlogged pores block aerobic root respiration — roots cannot pull water even though the pot is soaked.",
          de: "Dauernasse Poren verhindern die Wurzelatmung — die Pflanze lässt Blätter hängen, obwohl der Topf nass ist.",
        },
        check: {
          en: [
            "Lift the pot or check Soil Moisture VWC trend (is dryback occurring?).",
            "Check drainage holes and pot elevation.",
          ],
          de: [
            "Topf anheben oder VWC-Verlauf prüfen (findet überhaupt Dryback statt?).",
            "Drainagelöcher und Untersetzer auf Staunässe kontrollieren.",
          ],
        },
        action: {
          en: "Pause watering until VWC drops cleanly into the lower band; widen soak/dryback window in Irrigation Zone.",
          de: "Gießen pausieren, bis VWC sauber ins untere Band fällt; Dryback-Fenster in der Bewässerungszone prüfen.",
        },
        chapter: {
          en: "04-substrates-and-root-zone.md",
          de: "04-substrate-und-wurzelzone.md",
        },
      },
      {
        id: "ec_burn",
        tag: { en: "Osmotic Stress", de: "Osmose-Stress" },
        label: {
          en: "Crisp burnt brown tips (1–3 mm+) across canopy",
          de: "Verbrannte braune Blattspitzen (1–3 mm+) überall",
        },
        cause: { en: "Nutrient Burn / High EC", de: "Überdüngung / Zu hoher EC" },
        why: {
          en: "Elevated root-zone salt concentration draws moisture back from leaf tips under transpiration.",
          de: "Zu hohe Salzkonzentration im Wurzelraum erzeugt osmotischen Stress und trocknet Blattspitzen aus.",
        },
        check: {
          en: [
            "Compare input EC vs. runoff EC (a rise > 0.5 mS/cm signals salt accumulation).",
          ],
          de: [
            "Gieß-EC mit Drain-EC vergleichen (> 0,5 mS/cm Anstieg zeigt Salzstau).",
          ],
        },
        action: {
          en: "Reduce feed EC by 15–25%; in Coco/mineral soil irrigate with mild balanced solution to 15% runoff.",
          de: "Gieß-EC um 15–25% senken; in Coco/mineralischer Erde mit milder Nährlösung auf ~15% Drain gießen.",
        },
        chapter: {
          en: "05-nutrients-ph-and-ec.md",
          de: "05-naehrstoffe-ph-und-ec.md",
        },
      },
    ],
  },
  {
    id: "flowers",
    en: "Flowers & Buds",
    de: "Blüten & Colas",
    symptoms: [
      {
        id: "botrytis",
        tag: { en: "Urgent Pathogen", de: "Akuter Pilz" },
        label: {
          en: "Grey-brown mushy inner bud / loose yellow sugar leaf",
          de: "Graubraune Fäule innen / loses gelbes Zuckerblatt",
        },
        cause: {
          en: "Botrytis cinerea (Bud Rot)",
          de: "Botrytis (Grauschimmel / Budrot)",
        },
        why: {
          en: "Nighttime dew-point condensation trapped inside dense colas germinates Botrytis spores rapidly.",
          de: "Nächtliche Taupunkt-Kondensation im Inneren dichter Blüten lässt Botrytis-Sporen rasant auskeimen.",
        },
        check: {
          en: [
            "Gently tug suspicious yellow sugar leaves — if they slide out effortlessly, split the cola gently to inspect.",
            "Review nighttime RH spikes and dew-point spread in KrautControl.",
          ],
          de: [
            "Vorsichtig an auffälligen gelben Zuckerblättern zupfen — lösen sie sich widerstandslos, Blüte innen prüfen.",
            "Nacht-rF-Spitzen und Taupunktabstand in KrautControl kontrollieren.",
          ],
        },
        action: {
          en: "Turn off fans briefly, bag & cut out affected colas cleanly with 70% alcohol-sanitized shears, lower RH to 42–48%, and inspect daily.",
          de: "Umluft kurz aus, befallene Blüten im Beutel mit desinfizierter Schere großzügig herausschneiden, rF auf 42–48% senken und täglich prüfen.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "hlvd",
        tag: { en: "Viroid", de: "Viroid" },
        label: {
          en: "Stunted, brittle plant with small airy, less resinous buds",
          de: "Gestauchte, spröde Pflanze mit kleinen, luftigen, harzarmen Blüten",
        },
        cause: {
          en: "Hop Latent Viroid (HLVd, \"dudding\")",
          de: "Hop Latent Viroid (HLVd, „Dudding“)",
        },
        why: {
          en: "HLVd spreads through plant sap via tools, clones, and mother plants; alcohol does not inactivate it and infected plants cannot be cured.",
          de: "HLVd verbreitet sich über Pflanzensaft durch Werkzeug, Stecklinge und Mutterpflanzen; Alkohol inaktiviert es nicht, befallene Pflanzen sind nicht heilbar.",
        },
        check: {
          en: [
            "Rule out root, pH, and climate problems first — HLVd symptoms are unspecific.",
            "Have mother plants lab-tested (RT-PCR) if clones root poorly or vigor declines over generations.",
          ],
          de: [
            "Zuerst Wurzel-, pH- und Klimaprobleme ausschließen — die Symptome sind unspezifisch.",
            "Mutterpflanzen im Labor testen lassen (RT-PCR), wenn Stecklinge schlecht bewurzeln oder die Vitalität über Generationen nachlässt.",
          ],
        },
        action: {
          en: "Discard positive plants, sanitize tools in bleach diluted to 0.5–1% sodium hypochlorite, and restart from tested stock or seed.",
          de: "Positive Pflanzen entsorgen, Werkzeug in auf 0,5–1% Natriumhypochlorit verdünnter Bleichlauge desinfizieren und mit getestetem Material oder Samen neu starten.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "pm",
        tag: { en: "Fungal Pathogen", de: "Pilzkrankheit" },
        label: {
          en: "White flour-like dusty patches on leaves",
          de: "Weißer mehlartiger Belag auf Blättern",
        },
        cause: { en: "Powdery Mildew (PM)", de: "Echter Mehltau" },
        why: {
          en: "Spores arrive with clones, clothing, or intake air and thrive in dense, stagnant canopies. Unlike Botrytis, PM needs no free water and spreads even at moderate humidity; wide day/night swings help it along.",
          de: "Sporen kommen mit Stecklingen, Kleidung oder Zuluft und gedeihen in dichtem, schlecht belüftetem Laub. Anders als Botrytis braucht Mehltau kein freies Wasser und breitet sich schon bei moderater Feuchte aus; große Tag/Nacht-Sprünge fördern ihn zusätzlich.",
        },
        check: {
          en: [
            "Confirm patches wipe off faintly like flour (unlike dried water mineral rings).",
            "Check circulation coverage and Lung Room RH (≤ 62%).",
          ],
          de: [
            "Prüfen, ob sich der Belag mehlartig abwischen lässt (im Gegensatz zu Kalkflecken).",
            "Umluft-Abdeckung und Lung-Room-rF (≤ 62%) prüfen.",
          ],
        },
        action: {
          en: "Carefully remove & bag affected leaves, strengthen indirect airflow & exhaust, and never spray oils onto open flowers.",
          de: "Befallene Blätter behutsam entfernen & eintüten, Umluft/Abluft verbessern und niemals Öle auf offene Blüten sprühen.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
    ],
  },
  {
    id: "pests",
    en: "Pests & Surface",
    de: "Schädlinge & Oberfläche",
    symptoms: [
      {
        id: "gnats",
        tag: { en: "Soil Pest", de: "Substrat-Schädling" },
        label: {
          en: "Tiny black flies hovering over damp soil",
          de: "Kleine schwarze Fliegen über feuchter Erde",
        },
        cause: { en: "Fungus Gnats (Bradysia)", de: "Trauermücken (Bradysia)" },
        why: {
          en: "Adults lay eggs in constantly moist topsoil; larvae feed on delicate root hairs.",
          de: "Erwachsene Fliegen legen Eier in dauerfeuchte Erde; die Larven fressen feine Wurzelhaare.",
        },
        check: {
          en: ["Place yellow sticky cards at soil level to gauge population size."],
          de: ["Gelbtafeln direkt über dem Substrat platzieren, um den Befall abzuschätzen."],
        },
        action: {
          en: "Apply BTI (Bacillus thuringiensis israelensis) or Steinernema feltiae nematodes in irrigation water and let topsoil dry slightly.",
          de: "BTI (Bacillus thuringiensis israelensis) oder Steinernema-feltiae-Nematoden gießen und die Substratoberfläche leicht abtrocknen lassen.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "mites",
        tag: { en: "Urgent Pest", de: "Akuter Schädling" },
        label: {
          en: "Fine pale stippling dots + tiny mites/webbing under leaves",
          de: "Feine helle Saugpunkte + winzige Milben/Gespinste unten",
        },
        cause: { en: "Spider Mites", de: "Spinnmilben" },
        why: {
          en: "Spider mites multiply explosively in warm (> 27 °C), dry air.",
          de: "Spinnmilben vermehren sich in warmer (> 27 °C), trockener Luft explosionsartig.",
        },
        check: {
          en: ["Inspect leaf undersides with a 30× loupe for moving dots and eggs."],
          de: ["Blattunterseiten mit 30×-Lupe auf bewegliche Punkte und Eier prüfen."],
        },
        action: {
          en: "Cool canopy slightly and release predatory mites (Neoseiulus californicus in dry < 55% RH flower; Phytoseiulus persimilis at ≥ 55% RH). Never spray oils in flower.",
          de: "Temperatur leicht senken und Raubmilben ausbringen (Neoseiulus californicus bei trockener Blüte < 55% rF; Phytoseiulus persimilis ab ≥ 55% rF). Keine Öle in der Blüte sprühen.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "thrips",
        tag: { en: "Foliar Pest", de: "Blatt-Schädling" },
        label: {
          en: "Silvery shiny trails + tiny black fecal dots on leaves",
          de: "Silbrig glänzende Fraßspuren + winzige schwarze Punkte",
        },
        cause: { en: "Thrips (Frankliniella)", de: "Thripse (Frankliniella)" },
        why: {
          en: "Slender larvae rasp leaf surface cells (leaving silvery sheen) and drop into soil to pupate.",
          de: "Längliche Larven saugen Blattzellen aus (silbriger Glanz) und verpuppen sich im Substrat.",
        },
        check: {
          en: ["Hang blue sticky traps and inspect leaf midribs under magnification."],
          de: ["Blautafeln aufhängen und Blattmittelrippen mit der Lupe absuchen."],
        },
        action: {
          en: "Combine Neoseiulus (Amblyseius) cucumeris (L1) / A. swirskii or Orius on foliage with Steinernema nematodes in substrate to break the lifecycle.",
          de: "Neoseiulus (Amblyseius) cucumeris (L1) / A. swirskii bzw. Orius am Laub mit Steinernema-Nematoden im Substrat kombinieren, um den Zyklus zu brechen.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
      {
        id: "broad_mites",
        tag: { en: "Hidden Pest", de: "Versteckter Schädling" },
        label: {
          en: "Glossy, twisted, stunted new growth or bronzed leaves curling up from below",
          de: "Glänzend verdrehter, verkrüppelter Neuaustrieb oder von unten bronzefarbene, eingerollte Blätter",
        },
        cause: {
          en: "Broad Mites / Russet Mites",
          de: "Weichhautmilben / Rostmilben",
        },
        why: {
          en: "These microscopic mites (Polyphagotarsonemus latus, Aculops cannabicola) are almost always introduced with clones; their damage mimics herbicide injury or calcium deficiency.",
          de: "Diese mikroskopisch kleinen Milben (Polyphagotarsonemus latus, Aculops cannabicola) kommen fast immer mit Stecklingen; ihr Schadbild ähnelt Herbizidschäden oder Kalzium-Mangel.",
        },
        check: {
          en: [
            "Inspect new growth and stems at 60×+ or with a USB microscope — a 30× loupe is usually not enough.",
            "Rule out pH/Ca issues first if no mites are visible.",
          ],
          de: [
            "Neuaustrieb und Stängel mit 60×+ oder USB-Mikroskop prüfen — eine 30×-Lupe reicht meist nicht.",
            "Ohne sichtbare Milben zuerst pH-/Ca-Probleme ausschließen.",
          ],
        },
        action: {
          en: "Quarantine and remove heavily infested plants. In veg only: predatory mites (A. swirskii / N. californicus) or wettable sulfur — never sulfur in flower.",
          de: "Isolieren und stark befallene Pflanzen entfernen. Nur in der Vegi: Raubmilben (A. swirskii / N. californicus) oder Netzschwefel — niemals Schwefel in der Blüte.",
        },
        chapter: {
          en: "07-diagnostics-pests-and-ipm.md",
          de: "07-diagnose-schaedlinge-und-ipm.md",
        },
      },
    ],
  },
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
    this._zoneId = "lower";
    this._symptomId = "n_def";
    this._genetics = "photoperiod";
    this._search = "";
    this._ppfd = 750;
    this._hours = 12;
    this._airTemp = 24.5;
    this._rh = 52;
    this._leafOffset = -1.5;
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
      }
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
        <div class="pill-row">${zonePills}</div>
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
          <p class="result-text"><strong>${esc(t.diag_why)}:</strong> ${esc(symptom.why[lang])}</p>
          <div class="result-subhead">${esc(t.diag_check)}</div>
          <ul class="clean-list">${checkItems}</ul>
          <div class="result-subhead">${esc(t.diag_action)}</div>
          <p class="result-text">${esc(symptom.action[lang])}</p>
          <div class="result-footer">
            <span class="hint">${esc(t.diag_note)}</span>
            <a class="link-btn" href="${esc(this._docsUrl(chFile))}" target="_blank" rel="noopener noreferrer">${esc(t.read_chapter)} ↗</a>
          </div>
        </div>
      </div>
    `;
  }

  _renderCalculators(t) {
    const lang = this._lang;
    const locale = lang === "de" ? "de-DE" : "en-US";
    const dli = (this._ppfd * this._hours * 3600) / 1_000_000;
    const luxEst = Math.round(this._ppfd / DEFAULT_LUX_FACTOR);
    const dliState = this._dliStatus(dli, t);
    const m = calcMetrics(this._airTemp, this._rh, this._leafOffset);
    const vpdState = this._vpdStatus(m.leafVpd, t);
    const moldState = this._moldStatus(m.spreadC, t);
    const hasLive =
      this._config.live_telemetry &&
      typeof this._config.live_telemetry === "object" &&
      Object.keys(this._config.live_telemetry).length > 0;
    const liveBtn = hasLive
      ? `<button class="mini-btn" id="btn-load-live">⚡ ${esc(t.calc_load_live)}</button>`
      : "";

    return `
      <div class="calc-grid">
        <div class="panel-card">
          <div class="panel-title">${esc(t.calc_dli_title)}</div>
          <div class="preset-row">
            <button class="mini-btn ${this._hours === 12 ? "active" : ""}" data-hours="12">${esc(t.calc_preset_12)}</button>
            <button class="mini-btn ${this._hours === 18 ? "active" : ""}" data-hours="18">${esc(t.calc_preset_18)}</button>
            <button class="mini-btn ${this._hours === 20 ? "active" : ""}" data-hours="20">${esc(t.calc_preset_20)}</button>
          </div>
          <label class="slider-row" for="in-ppfd">
            <span>${esc(t.calc_ppfd)}</span>
            <strong id="out-ppfd">${this._ppfd}</strong>
          </label>
          <input id="in-ppfd" type="range" min="100" max="1400" step="10" value="${this._ppfd}" />
          <label class="slider-row" for="in-hours">
            <span>${esc(t.calc_hours)}</span>
            <strong id="out-hours">${fmtNum(this._hours, lang)} h</strong>
          </label>
          <input id="in-hours" type="range" min="6" max="24" step="1" value="${this._hours}" />
          <div class="metric-grid">
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_dli_out)}</div>
              <div class="metric-value" id="out-dli">${fmtNum(dli, lang, 1)} <small>mol/m²/d</small></div>
            </div>
            <div class="metric-tile">
              <div class="metric-label">${esc(t.calc_lux_est)}</div>
              <div class="metric-value" id="out-lux">${luxEst.toLocaleString(locale)} <small>lx</small></div>
            </div>
          </div>
          <div class="status-row">
            <span id="out-dli-badge" class="badge ${dliState.cls}">${esc(dliState.text)}</span>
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
    const dli = (this._ppfd * this._hours * 3600) / 1_000_000;
    const luxEst = Math.round(this._ppfd / DEFAULT_LUX_FACTOR);
    const dliState = this._dliStatus(dli, t);
    const m = calcMetrics(this._airTemp, this._rh, this._leafOffset);
    const vpdState = this._vpdStatus(m.leafVpd, t);
    const moldState = this._moldStatus(m.spreadC, t);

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
    setText("out-hours", `${fmtNum(this._hours, lang)} h`);
    setHtml("out-dli", `${fmtNum(dli, lang, 1)} <small>mol/m²/d</small>`);
    setHtml("out-lux", `${luxEst.toLocaleString(locale)} <small>lx</small>`);
    setBadge("out-dli-badge", dliState);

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
                    const lbl = lang === "de" ? d.de_label : d.en_label;
                    const cfg =
                      lang === "de" ? d.de_configured : d.en_configured;
                    const rec =
                      lang === "de" ? d.de_recommended : d.en_recommended;
                    const src = lang === "de" ? d.de_source : d.en_source;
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
        const name = lang === "de" ? p.de_name : p.en_name;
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
        const name = lang === "de" ? s.de_name : s.en_name;
        const ecVeg = lang === "de" && s.de_ec_veg ? s.de_ec_veg : s.ec_veg;
        const ecFlw =
          lang === "de" && s.de_ec_flower ? s.de_ec_flower : s.ec_flower;
        const ec = ecVeg === ecFlw ? ecVeg : `${ecVeg} / ${ecFlw}`;
        const ph = lang === "de" && s.de_ph_range ? s.de_ph_range : s.ph_range;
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
      </style>
      <ha-card>
        <div class="header">
          <div>
            <div class="title">${esc(t.title)}</div>
            <div class="subtitle">${esc(t.subtitle)}</div>
          </div>
          <div class="lang-switch" role="group" aria-label="Language">
            <button class="lang-btn ${lang === "en" ? "active" : ""}" data-lang="en">EN</button>
            <button class="lang-btn ${lang === "de" ? "active" : ""}" data-lang="de">DE</button>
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

    const loadLiveBtn = root.getElementById("btn-load-live");
    if (loadLiveBtn) {
      loadLiveBtn.addEventListener("click", () => {
        const live = this._config.live_telemetry;
        if (!live || typeof live !== "object") return;
        const clamp = (v, lo, hi, step) => {
          const snapped = Math.round(v / step) * step;
          return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
        };
        if (Number.isFinite(live.air_temp_c)) {
          this._airTemp = clamp(live.air_temp_c, 14, 34, 0.5);
        }
        if (Number.isFinite(live.rh_pct)) {
          this._rh = clamp(live.rh_pct, 30, 85, 1);
        }
        if (Number.isFinite(live.leaf_offset_c)) {
          this._leafOffset = clamp(live.leaf_offset_c, -3, 1, 0.5);
        }
        if (Number.isFinite(live.ppfd)) {
          this._ppfd = clamp(live.ppfd, 100, 1400, 10);
        }
        if (Number.isFinite(live.hours_on)) {
          this._hours = clamp(live.hours_on, 6, 24, 1);
        }
        this._render();
      });
    }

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
