/**
 * Shared TypeScript interfaces for KrautControl's Lit frontend, Lovelace
 * strategies, and Home Assistant WebSocket payloads.
 */

export interface HassEntityState {
  state: string;
  attributes?: Record<string, unknown>;
  last_updated?: string;
  last_changed?: string;
}

export interface HomeAssistant {
  language?: string;
  locale?: {
    language?: string;
  };
  states?: Record<string, HassEntityState | undefined>;
  callWS<T = unknown>(msg: Record<string, unknown>): Promise<T>;
  fetchWithAuth?(path: string, init?: RequestInit): Promise<Response>;
  callService?(
    domain: string,
    service: string,
    serviceData?: Record<string, unknown>,
    target?: Record<string, unknown>,
  ): Promise<unknown>;
  formatEntityState?(stateObj: HassEntityState, state?: string): string;
}

export interface CustomCardRegistration {
  type: string;
  name: string;
  description: string;
  preview?: boolean;
  documentationURL?: string;
}

declare global {
  interface Window {
    customCards?: CustomCardRegistration[];
  }
}

export type NumberBand = readonly [number, number];

export type FieldGuideTabKey =
  | "diagnostics"
  | "ai_check"
  | "calculators"
  | "targets"
  | "setup"
  | "chapters";

export type CalculatorKey = "dli" | "vpd" | "night" | "ec";

export type HandbookMode = "chapters" | "glossary";
export type GeneticsMode = "photoperiod" | "autoflower";
export type PhaseChartMetric = "vpd" | "temp" | "rh" | "dli";
export type DliCalcMode = "ppfd_to_dli" | "dli_to_ppfd";
export type ReportFormat = "markdown" | "json";
export type ReportRunSelection = "current" | "latest" | "all";

export interface PhaseReference {
  phase: string;
  names?: Record<string, string>;
  photoperiod_h: number;
  autoflower_h?: number;
  day_temp_c: NumberBand;
  night_temp_c: NumberBand;
  target_rh_pct: NumberBand;
  unclipped_rh_pct?: NumberBand;
  akf_rh_cap_active?: boolean;
  hard_max_rh_pct: number;
  leaf_vpd_kpa: NumberBand | null;
  dli_mol_m2_d: NumberBand | null;
  ppfd_18h: NumberBand | null;
  ppfd_auto?: NumberBand | null;
  ppfd_12h: NumberBand | null;
  dew_point_spread_c: number;
  default_light_pct: number;
}

export interface SubstrateLocaleFields {
  ph_range?: string;
  ec_veg?: string;
  ec_flower?: string;
}

export interface SubstrateReference {
  substrate: string;
  names?: Record<string, string>;
  veg_vwc_pct: NumberBand;
  flower_vwc_pct: NumberBand;
  pulse_seconds: number;
  soak_minutes: number;
  lights_on_delay_min: number;
  lights_off_cutoff_min: number;
  i18n?: Record<string, SubstrateLocaleFields>;
}

export interface TentZoneEntityRef {
  name: string;
  substrate: string;
  vwc?: string | null;
  ec?: string | null;
  ph?: string | null;
  water_temp?: string | null;
}

export interface TentJarEntityRef {
  name: string;
  rh?: string | null;
  burp_threshold?: number;
}

export interface TentEntities {
  status?: string | null;
  phase?: string | null;
  temp?: string | null;
  rh?: string | null;
  vpd?: string | null;
  dp_spread?: string | null;
  condensation_risk?: string | null;
  dli?: string | null;
  ppfd?: string | null;
  drying_eq?: string | null;
  room_temp?: string | null;
  room_rh?: string | null;
  zones?: TentZoneEntityRef[];
  jars?: TentJarEntityRef[];
}

export interface TentTargets {
  day_temp_c?: NumberBand;
  night_temp_c?: NumberBand;
  rh_pct?: NumberBand;
  max_rh_pct?: number;
  vpd_kpa?: NumberBand;
  dli?: NumberBand;
  ppfd?: NumberBand;
  dp_spread_c?: number;
  hours_on?: number;
}

export interface LiveTelemetrySnapshot {
  air_temp_c?: number;
  rh_pct?: number;
  leaf_offset_c?: number;
  ppfd?: number;
  hours_on?: number;
  room_temp_c?: number;
  room_rh_pct?: number;
}

export interface TentContext {
  entry_id?: string;
  name: string;
  phase?: string;
  genetics?: string;
  is_lights_on?: boolean;
  day_leaf_offset_c?: number;
  night_leaf_offset_c?: number;
  ai_task_entity?: string | null;
  ai_sections?: string[];
  targets?: TentTargets;
  entities?: TentEntities;
  snapshot?: LiveTelemetrySnapshot;
}

export interface DeviationLocaleItem {
  label?: string;
  recommended?: string;
  configured?: string;
  source?: string;
}

export interface DeviationRecord {
  key: string;
  i18n?: Record<string, DeviationLocaleItem>;
}

export interface ActiveEntrySummary {
  name: string;
  phase: string;
  substrates?: string[];
  deviations?: DeviationRecord[];
}

export interface SetupCapabilityItem {
  subsystem?: string;
  label?: string;
  tier?: string;
  tier_code?: string;
  tier_label?: string;
  importance?: string;
  importance_label?: string;
  detail?: string;
  advisor_status?: string;
  advisor_status_label?: string;
  recommendation_code?: string | null;
}

export interface SetupRecommendationItem {
  code?: string;
  priority?: string;
  title?: string;
  reason?: string;
}

export interface SetupAdvisorLocaleData {
  setup_stage_label?: string;
  capabilities?: SetupCapabilityItem[];
  recommendations?: SetupRecommendationItem[];
}

export interface SetupAdvisorReport {
  growbox: string;
  status_entity_id?: string | null;
  setup_stage?: string;
  observed_hours?: number;
  warmup_hours?: number;
  warmup_complete?: boolean;
  i18n?: Record<string, SetupAdvisorLocaleData>;
  capabilities?: SetupCapabilityItem[];
  recommendations?: SetupRecommendationItem[];
  setup_stage_label?: string;
}

export interface FieldGuideConfig {
  type?: string;
  language?: string;
  available_locales?: string[];
  locale_base_url?: string;
  docs_base_url?: string;
  hardware_recipes_url?: string;
  initial_tab?: FieldGuideTabKey;
  growbox?: string;
  active_phase?: string;
  active_substrate?: string;
  active_genetics?: string;
  autoflower_hours_on?: number;
  active_entries?: ActiveEntrySummary[];
  live_telemetry?: LiveTelemetrySnapshot;
  tent_contexts?: TentContext[];
  setup_advisor?: SetupAdvisorReport[];
  phases?: PhaseReference[];
  substrates?: SubstrateReference[];
}

export interface TriageSymptom {
  id: string;
  label: string;
  cause: string;
  tag: string;
  why: string;
  check: string[];
  action: string;
  confused?: string;
  chapter: string;
}

export interface TriageZone {
  id: string;
  label: string;
  symptoms: TriageSymptom[];
}

export interface HandbookChapter {
  num: string;
  title: string;
  file: string;
  keywords?: string;
  points?: string[];
}

export interface GlossaryItem {
  term: string;
  cat: string;
  def: string;
  file: string;
}

export interface FieldGuideUiStrings {
  title: string;
  subtitle: string;
  tent_selector_label: string;
  lang_selector_label?: string;
  tabs: Record<string, string>;
  footer_prefix: string;
  footer_sponsors: string;
  footer_kofi: string;
  read_chapter: string;
  diag_step1: string;
  diag_step2: string;
  diag_cause: string;
  diag_svg_caption: string;
  diag_why: string;
  diag_check: string;
  diag_action: string;
  diag_confused: string;
  diag_note: string;
  diag_ask_ai_btn?: string;
  ai_title: string;
  ai_readonly_badge?: string;
  ai_setup_hint?: string;
  ai_focus_placeholder: string;
  ai_run_btn: string;
  ai_running: string;
  ai_error: string;
  ai_cam_yes: string;
  ai_cam_dark: string;
  ai_cam_no: string;
  ai_cam_disabled?: string;
  ai_photo_badge?: string;
  ai_prompts?: Record<string, string>;
  ai_sources_btn?: string;
  ai_sources_all?: string;
  ai_sources_title?: string;
  ai_sources?: Record<string, string>;
  ai_photo_btn?: string;
  ai_photo_btn_title?: string;
  ai_photo_remove?: string;
  ai_photo_limit?: string;
  ai_photo_error?: string;
  calc_reset_live?: string;
  calc_tabs?: Record<string, string>;
  calc_ec_ppm_heading?: string;
  calc_ec_mix_heading?: string;
  calc_dli_title: string;
  calc_mode_ppfd: string;
  calc_mode_dli: string;
  calc_preset_12: string;
  calc_preset_18: string;
  calc_preset_20: string;
  calc_target_dli: string;
  calc_ppfd: string;
  calc_hours: string;
  calc_req_ppfd: string;
  calc_dli_out: string;
  calc_lux_est: string;
  calc_vpd_title: string;
  calc_air_temp: string;
  calc_rh: string;
  calc_leaf_offset: string;
  calc_leaf_vpd: string;
  calc_leaf_temp: string;
  calc_dew_point: string;
  calc_dp_spread: string;
  calc_night_title: string;
  calc_night_temp: string;
  calc_room_temp: string;
  calc_room_rh: string;
  calc_night_rh_out: string;
  calc_delta_ah: string;
  calc_tent_ah: string;
  calc_room_ah: string;
  calc_night_risk: string;
  calc_night_watch: string;
  calc_night_safe: string;
  calc_intake_dry: string;
  calc_intake_marginal: string;
  calc_intake_wet: string;
  calc_ec_title: string;
  calc_ec_in: string;
  calc_tap_ec: string;
  calc_base_ec: string;
  calc_volume_l: string;
  calc_tap_out: string;
  calc_ro_out: string;
  calc_ro_none: string;
  calc_ro_ratio: string;
  calc_tent_low: string;
  calc_tent_high: string;
  calc_tent_in: string;
  dli_bands: Record<string, string>;
  vpd_bands: Record<string, string>;
  mold_safe: string;
  mold_watch: string;
  mold_risk: string;
  deviations_title: string;
  deviations_rec: string;
  targets_genetics_photo: string;
  targets_genetics_auto: string;
  targets_phases: string;
  targets_substrates: string;
  targets_akf_note: string;
  active_badge: string;
  col_phase: string;
  col_light: string;
  col_temp: string;
  col_rh: string;
  col_vpd: string;
  col_dli: string;
  col_ppfd: string;
  col_sub: string;
  col_vwc: string;
  col_pulse: string;
  col_ph: string;
  col_ec: string;
  drying_checklist_title: string;
  drying_checklist_note: string;
  drying_checklist_items: string[];
  live_target_prefix: string;
  live_actual_prefix?: string;
  live_now_title: string;
  live_substrate_title: string;
  live_postharvest_title: string;
  live_eq_ready: string;
  live_eq_pending: string;
  live_burp_due: string;
  live_jar_ok: string;
  live_diag_title: string;
  condensation_on: string;
  condensation_off: string;
  hb_chapters: string;
  hb_glossary: string;
  search_placeholder: string;
  glossary_search_placeholder: string;
  glossary_cat_all?: string;
  no_matches: string;
  no_glossary_matches: string;
  open_glossary: string;
  chart_metric_vpd?: string;
  chart_metric_temp?: string;
  chart_metric_rh?: string;
  chart_metric_dli?: string;
  chart_phase_title?: string;
  chart_day_temp?: string;
  chart_night_temp?: string;
  chart_target_band?: string;
  chart_rh_cap?: string;
  chart_live_marker?: string;
  chart_vpd_low?: string;
  chart_vpd_seedling?: string;
  chart_vpd_veg?: string;
  chart_vpd_flower?: string;
  chart_vpd_high?: string;
  chart_vpd_map_title?: string;
  chart_dli_band_title?: string;
  chart_night_title?: string;
  chart_night_rh_panel?: string;
  chart_day_short?: string;
  chart_night_short?: string;
  chart_ah_panel?: string;
  chart_tent_short?: string;
  chart_room_short?: string;
  chart_vwc_veg?: string;
  chart_vwc_flower?: string;
  chart_vwc_title?: string;
  setup_title: string;
  setup_legend_title?: string;
  setup_tiers?: Record<string, string>;
  setup_status_recs: string;
  setup_status_warmup: string;
  setup_status_ok: string;
  setup_row_see_rec?: string;
  setup_rec_heading: string;
  setup_warmup_note: string;
  setup_all_good: string;
  setup_col_importance?: string;
  setup_col_subsystem: string;
  setup_col_tier: string;
  setup_col_details: string;
  setup_recipes_link: string;
  setup_ch00_link: string;
}

export interface FieldGuideLocale {
  docs_lang?: string;
  decimal_sep?: string;
  number_locale?: string;
  glossary_file?: string;
  ui: FieldGuideUiStrings;
  triage_zones: TriageZone[];
  chapters: HandbookChapter[];
  glossary: GlossaryItem[];
}

export interface LiveZoneReading {
  name: string;
  label?: string;
  substrate: string;
  vwc: number | null;
  ec: number | null;
  ph: number | null;
  waterTemp: number | null;
}

export interface LiveJarReading {
  name: string;
  rh: number | null;
  burpThreshold: number;
}

export interface LiveTentReading {
  temp: number | null;
  rh: number | null;
  vpd: number | null;
  dpSpread: number | null;
  condRisk: boolean | null;
  dli: number | null;
  ppfd: number | null;
  dryingEq: boolean | null;
  roomTemp: number | null;
  roomRh: number | null;
  isLightsOn: boolean;
  leafOffset: number;
  hoursOn: number | null;
  zones: LiveZoneReading[];
  jars: LiveJarReading[];
  tentName?: string;
}

export interface LiveEntryChartPoint {
  name: string;
  phase?: string;
  live: LiveTentReading | null;
}

export interface AiAnalysisResult {
  camera_attached?: boolean;
  camera_skipped_reason?: string;
  user_photos_attached?: number;
  included_sections?: string[];
  analysis?: string;
}

export interface AiPhotoDraft {
  id: string;
  name: string;
  previewUrl: string;
  base64: string;
  mimeType: string;
}

export interface TentAiState {
  focus: string;
  busy: boolean;
  result: AiAnalysisResult | null;
  error: string | null;
  selectedSections: string[] | null;
  photos: AiPhotoDraft[];
}

export interface ReportDownloadUiState {
  scope: ReportRunSelection;
  busy: boolean;
  statusText: string;
  statusKind: "" | "is-ok" | "is-error";
}

export interface CalculatorInputs {
  dliMode: DliCalcMode;
  ppfd: number;
  targetDli: number;
  hours: number;
  airTemp: number;
  rh: number;
  leafOffset: number;
  nightTemp: number;
  roomTemp: number;
  roomRh: number;
  ecVal: number;
  tapEc: number;
  baseEc: number;
  mixLiters: number;
}

export interface BadgeState {
  cls: string;
  text: string;
}

export interface PhaseTipDeviation {
  label: string;
  configured: string;
  recommended: string;
  source: string;
}

export interface PhaseTipSubstrateNote {
  label: string;
  name: string;
  vwc_band: string;
  tip: string;
}

export interface PhaseTipPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_entity_id?: string | null;
  status_entity_id?: string | null;
  heading: string;
  phase_title?: string;
  targets_label?: string;
  targets_summary?: string;
  deviates_label?: string;
  rec_short?: string;
  deviations?: PhaseTipDeviation[];
  tips?: string[];
  substrate_tips?: PhaseTipSubstrateNote[];
  chapter_label?: string;
  chapter_url?: string;
  field_guide_path?: string;
  markdown?: string;
  empty_message?: string;
}

export type LightCycleMode = "normal" | "continuous_dark" | "continuous_light";

export interface LightCyclePayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_label?: string;
  genetics_type?: string | null;
  has_grow_light?: boolean;
  grow_light_entity_id?: string | null;
  is_dimmable?: boolean;
  status_entity_id?: string | null;
  phase_entity_id?: string | null;
  next_transition_entity_id?: string | null;
  quiet_hours_entity_id?: string | null;
  mode?: LightCycleMode;
  is_lights_on?: boolean;
  actual_light_is_on?: boolean | null;
  current_light_pct?: number | null;
  current_light_power_w?: number | null;
  light_power_sensor_entity_id?: string | null;
  lights_on_time?: string;
  lights_off_time?: string | null;
  lights_on_minutes?: number;
  lights_off_minutes?: number | null;
  hours_on?: number;
  hours_off?: number;
  lock_light_off?: boolean;
  next_transition_utc?: string | null;
  next_transition_local?: string | null;
  next_transition_action?: "on" | "off" | null;
  minutes_until_transition?: number | null;
  sunrise_ramp_minutes?: number;
  sunset_ramp_minutes?: number;
  pre_dark_purge_minutes?: number;
  in_pre_dark_purge?: boolean;
  quiet_hours_enabled?: boolean;
  quiet_hours_start?: string;
  quiet_hours_end?: string;
  quiet_hours_start_minutes?: number;
  quiet_hours_end_minutes?: number;
  dark_period_light_leak_guard?: boolean;
  inspection_light_active?: boolean;
  thermal_dimming_active?: boolean;
  thermal_shutoff_active?: boolean;
  server_now_utc?: string;
  server_local_minutes?: number;
  labels?: Record<string, string>;
  empty_message?: string;
}

export type ActuatorControlState =
  | "active"
  | "excluded"
  | "manual_hold"
  | "advisor"
  | "standby"
  | "unavailable"
  | "mode_conflict";

export type ActuatorCapabilityKind =
  | "binary"
  | "variable"
  | "humidity"
  | "temperature";

export interface ActuatorOverviewDevice {
  actuator_id: string;
  name: string;
  scope: "tent" | "irrigation" | "lung_room";
  scope_label: string;
  role: string;
  role_label: string;
  icon: string;
  capability_kind?: ActuatorCapabilityKind;
  actual_is_on: boolean;
  actual_level_pct: number | null;
  actual_label: string;
  is_unavailable: boolean;
  has_command: boolean;
  is_converged?: boolean;
  target_turn_on: boolean | null;
  target_level_pct: number | null;
  target_preset_mode: string | null;
  target_label: string;
  target_hint?: string | null;
  priority: string | null;
  reason_key: string | null;
  reason_label: string;
  control_state: ActuatorControlState;
  control_state_label: string;
  excluded: boolean;
  excluded_until: string | null;
  manual_hold_until: string | null;
  power_w: number | null;
  power_sensor_entity_id?: string | null;
  is_composite_ventilation?: boolean;
  extract_entity_id?: string | null;
  supply_level_pct?: number | null;
  extract_level_pct?: number | null;
  target_supply_pct?: number | null;
  target_extract_pct?: number | null;
}

export interface ActuatorOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  operating_mode?: string;
  status_entity_id?: string | null;
  lung_room_name?: string | null;
  lung_room_status_entity_id?: string | null;
  excluded_count?: number;
  manual_hold_count?: number;
  server_now_utc?: string;
  devices: ActuatorOverviewDevice[];
  labels?: Record<string, string>;
  empty_message?: string;
}

export interface JournalCategoryMeta {
  id: string;
  label: string;
  icon: string;
}

export interface JournalPhaseSegment {
  phase: string;
  phase_label: string;
  started_at: string;
  ended_at: string | null;
  duration_days: number | null;
  custom_recipe_name?: string | null;
}

export interface JournalRunSummary {
  run_id: string;
  run_number: number;
  run_name: string | null;
  status: "active" | "completed";
  active_phase: string | null;
  active_phase_label: string | null;
  genetics_type: string | null;
  cultivar?: string | null;
  breeder?: string | null;
  plant_count?: number | null;
  substrate_note?: string | null;
  dry_yield_grams?: number | null;
  yield_grams_per_kwh?: number | null;
  started_at: string | null;
  finished_at: string | null;
  total_days: number;
  flower_days: number;
  drying_days?: number | null;
  total_energy_kwh: number;
  estimated_cost: number | null;
  currency: string | null;
  average_stability_score: number | null;
  journal_count: number;
  snapshot_count: number;
  has_timelapse: boolean;
  timelapse_url: string | null;
  export_zip_url?: string | null;
  notes: string | null;
}

export interface JournalSnapshotItem {
  captured_at: string;
  file_path: string;
  image_url: string | null;
  run_day: number;
  phase: string;
  phase_label: string;
  phase_day: number;
  slot_key: string | null;
  canopy_temp_c: number | null;
  canopy_rh_pct: number | null;
  leaf_vpd_kpa: number | null;
}

export type JournalTimelineKind = "phase" | "journal" | "snapshot";

export interface JournalTimelineItem {
  id: string;
  kind: JournalTimelineKind;
  timestamp_utc: string;
  entry_id?: string;
  run_day?: number;
  phase: string;
  phase_label: string;
  phase_day?: number;
  duration_days?: number | null;
  ended_at?: string | null;
  custom_recipe_name?: string | null;
  category?: string;
  category_label?: string;
  category_icon?: string;
  text?: string;
  slot_key?: string | null;
  canopy_temp_c?: number | null;
  canopy_rh_pct?: number | null;
  leaf_vpd_kpa?: number | null;
  file_path?: string | null;
  snapshot_path?: string | null;
  image_url?: string | null;
}

export interface JournalPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  status_entity_id?: string | null;
  phase_entity_id?: string | null;
  has_camera?: boolean;
  is_lights_on?: boolean;
  dark_period_light_leak_guard?: boolean;
  can_capture_snapshot_now?: boolean;
  has_latest_snapshot?: boolean;
  runs: JournalRunSummary[];
  selected_run?: JournalRunSummary;
  export_zip_url?: string | null;
  export_zip_all_url?: string | null;
  phases?: JournalPhaseSegment[];
  snapshots: JournalSnapshotItem[];
  timeline: JournalTimelineItem[];
  categories?: JournalCategoryMeta[];
  labels?: Record<string, string>;
  empty_message?: string;
}

export interface NavSummaryPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  status_entity_id?: string | null;
  run_day_entity_id?: string | null;
  phase_entity_id?: string | null;
  run_day?: number;
  snapshot_count?: number;
  journal_count?: number;
  has_camera?: boolean;
  devices_total?: number;
  devices_active?: number;
  devices_paused?: number;
  devices_fault?: number;
  actuator_entity_ids?: string[];
  labels?: Record<string, string>;
  empty_message?: string;
}

export type ClimateChartMetric = "vpd" | "temp" | "rh";
export type ClimateChartRange = "6h" | "24h" | "7d";

export interface ClimateTimeInterval {
  startMs: number;
  endMs: number;
}

export interface ClimateChartPoint {
  t: number;
  v: number;
  min?: number;
  max?: number;
}

export interface ClimateTargetsBandConfig {
  vpd_kpa: NumberBand | null;
  day_temp_c: NumberBand;
  night_temp_c: NumberBand;
  rh_pct: NumberBand;
  hard_max_rh_pct: number;
  akf_cap_active?: boolean;
}

export interface ClimateTargetsPhotoperiod {
  mode: "normal" | "continuous_light" | "continuous_dark";
  is_lights_on: boolean;
  lights_on_minutes: number;
  hours_on: number;
  tz_offset_minutes?: number;
}

export interface ClimateTargetsPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_label?: string;
  entities?: {
    vpd?: string | null;
    temp?: string | null;
    rh?: string | null;
    status?: string | null;
    phase?: string | null;
  };
  live?: {
    vpd_kpa?: number | null;
    temp_c?: number | null;
    rh_pct?: number | null;
  };
  targets?: ClimateTargetsBandConfig;
  photoperiod?: ClimateTargetsPhotoperiod;
  dark_intervals?: Array<readonly [string, string]>;
  server_now_utc?: string;
  labels?: Record<string, string>;
  empty_message?: string;
}
