/**
 * AUTO-GENERATED from `custom_components/kraut_control/frontend/schemas/`.
 *
 * Do NOT edit by hand — run `python3 tools/generate_ws_types.py` (or `make ws-types`).
 */

export type NumberBand = readonly [number, number];

export type FieldGuideTabKey = "diagnostics" | "ai_check" | "calculators" | "targets" | "setup" | "chapters";

export type LightCycleMode = "normal" | "continuous_dark" | "continuous_light";

export type ActuatorControlState = "active" | "excluded" | "manual_hold" | "advisor" | "standby" | "unavailable" | "mode_conflict";

export type ActuatorScope = "tent" | "irrigation" | "lung_room";

export type ActuatorLimitKind = "user_max" | "user_min" | "quiet_hours" | "drying_cap" | "lung_room_cap" | "light_max" | "light_min_dim";

export type ActuatorCapacityState = "ok" | "at_capacity" | "user_limited" | "idle_overshoot";

export type SensorPlacementKind = "canopy" | "upper" | "lower" | "controller_probe" | "monitor_only";

export type ClimateProbeMetric = "temp" | "rh";

export type CalibrationSensorScope = "tent" | "ir_leaf" | "lung_room" | "curing";

export interface CalibrationSensorInfo {
  entity_id: string;
  name: string;
  metric: ClimateProbeMetric;
  scope: CalibrationSensorScope;
  scope_label: string;
  raw_value: number | null;
  calibrated_value: number | null;
  offset: number | null;
  calibrated_at: string | null;
  calibration_due: boolean;
  age_days: number | null;
  is_unavailable: boolean;
  is_stale: boolean;
  is_implausible?: boolean;
  plausibility_reason_label?: string;
  unit: string;
  min_offset: number;
  max_offset: number;
  shared_tents?: string[];
}

export type ClimateTargetsScope = "growbox" | "lung_room";

export type JournalMediaSource = "camera" | "upload";

export type JournalRunStatus = "active" | "completed";

export type TransitionAction = "on" | "off";

export type IrrigationSeverity = "ok" | "active" | "info" | "warning" | "error";

export type IrrigationMetricStatus = "ok" | "low" | "high" | "unavailable";

export type IrrigationPulseCapReason = "budget" | "watchdog";

export type CuringEquilibriumState = "ready" | "holding" | "paused_intervention" | "reset_high_rh" | "waiting_rh" | "unavailable";

export type CuringJarRhStatus = "burp_needed" | "elevated" | "in_band" | "dry" | "too_dry" | "unavailable";

export type CuringMetricCheckStatus = "ok" | "low" | "high" | "unavailable";

export type RunStabilityLevel = "good" | "warn" | "poor" | "unknown";

export type RunLimitingFactor = "optimal" | "temperature" | "vpd" | "humidity" | "mold_risk" | "humidity_ceiling" | "sensor_unavailable";

export type RunCarbonFilterStatus = "ok" | "warning" | "replace";

export type RunCarbonFilterSeverity = "ok" | "warning" | "error";

export type RunTypeKind = "standard" | "mother";

export interface RunMotherOption {
  entry_id: string;
  run_id: string;
  growbox: string;
  display_name: string;
  cultivar?: string | null;
  label: string;
}

export type RunForecastMethod = "light_index" | "phase_history" | "dim_curve" | "actual_final" | "rolling_30d";

export type LightsOnShiftDirection = "later" | "earlier";

export type RunPhasePlanStatus = "completed" | "active" | "upcoming";

export type HarvestReferenceBasis = "flower_day" | "total_day";

export type HarvestWindowStatus = "early" | "in_window" | "past_window";

export type TrichomeStage = "none" | "immature" | "approaching" | "peak_window" | "late_amber";

export type HarvestSlotPreference = "any_time" | "end_of_dark_period";

export type DryingReadinessStatus = "ready" | "warm" | "humid" | "dry" | "cold" | "no_lung_room" | "unavailable";

export type OverviewMetricStatus = "in_range" | "below" | "above" | "above_ceiling" | "unavailable" | "neutral";

export type OverviewAlertSeverity = "error" | "warning" | "info";

export type OverviewAlertKind = "fire_shutdown" | "dark_period_light_leak" | "device_fault" | "condensation_risk" | "lung_room_mold_risk" | "irrigation_lockout" | "leak_sensor_unavailable" | "reservoir_nutrient_drift" | "sensor_degraded" | "curing_burp_needed" | "carbon_filter_replace";

export type FireShutdownOriginZoneKind = "growbox" | "lung_room" | "sibling_growbox";

export interface FireShutdownBannerPayload {
  active: boolean;
  triggered_at_utc: string | null;
  origin_zone: FireShutdownOriginZoneKind;
  triggered_by_names: string[];
  active_alarm_names: string[];
  unavailable_detector_names: string[];
  can_acknowledge: boolean;
  requires_unavailable_confirm: boolean;
  is_admin: boolean;
  entity_id?: string | null;
}

export interface AcknowledgeFireShutdownPayload {
  acknowledged: boolean;
}

export type OverviewTimerKind = "maintenance_pause" | "manual_hold" | "inspection_light";

export type CameraCaptureBlockReason = "dark_period_flowering" | "dark_period";

export type CameraViewMode = "auto" | "live";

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
  unclipped_hard_max_rh_pct?: number;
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
  day_temp_c?: NumberBand | null;
  night_temp_c?: NumberBand | null;
  rh_pct?: NumberBand | null;
  max_rh_pct?: number;
  vpd_kpa?: NumberBand | null;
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

export interface LastAiCheckInfo {
  entry_id: string;
  timestamp_utc: string;
  run_day: number;
  title?: string | null;
  content: string;
}

export interface TentContext {
  entry_id?: string;
  name: string;
  phase?: string;
  genetics?: string;
  autoflower_hours_on?: number;
  carbon_filter_installed?: boolean;
  propagation_dome_used?: boolean;
  substrates?: string[];
  is_lights_on?: boolean;
  day_leaf_offset_c?: number;
  night_leaf_offset_c?: number;
  ai_task_entity?: string | null;
  ai_sections?: string[];
  camera_count?: number;
  can_capture_snapshot_now?: boolean;
  dark_period_light_leak_guard?: boolean;
  journal_view_path?: string | null;
  last_ai_check?: LastAiCheckInfo | null;
  targets?: TentTargets;
  entities?: TentEntities;
  snapshot?: LiveTelemetrySnapshot;
  calibration_sensors?: CalibrationSensorInfo[];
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
  entry_id?: string;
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
  entry_id?: string;
  growbox: string;
  active_phase?: string;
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
  settings_view_path?: string | null;
  is_admin?: boolean;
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
  grid_options?: Record<string, string | number>;
}

export interface PhaseTipTarget {
  key: "temp" | "rh" | "vpd" | "dli";
  label: string;
  value: string;
  detail?: string;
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

export interface StatusAlertConfigPayload {
  entity: string;
  kind?: OverviewAlertKind;
  severity?: OverviewAlertSeverity;
  name?: string;
  context?: string;
  icon?: string;
  detail_attribute?: string;
  navigation_path?: string;
  active_state?: string;
  above?: number;
  error_above?: number;
}

export interface PhaseTipPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_entity_id?: string | null;
  status_entity_id?: string | null;
  resume_entity_id?: string | null;
  maintenance_pause_ends_entity_id?: string | null;
  manual_hold_ends_entity_id?: string | null;
  status_alerts?: StatusAlertConfigPayload[];
  heading: string;
  phase_title?: string;
  custom_recipe_name?: string | null;
  targets_label?: string;
  targets?: PhaseTipTarget[];
  deviates_label?: string;
  rec_short?: string;
  deviations?: PhaseTipDeviation[];
  tips?: string[];
  substrate_tips?: PhaseTipSubstrateNote[];
  chapter_label?: string;
  chapter_url?: string;
  field_guide_path?: string | null;
  empty_message?: string;
}

export interface LightsOnShiftPayload {
  start_time: string;
  current_time: string;
  target_time: string;
  max_minutes_per_day: number;
  direction: LightsOnShiftDirection;
  completed_steps: number;
  total_steps: number;
}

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
  actual_light_unavailable?: boolean;
  current_light_pct?: number | null;
  current_light_power_w?: number | null;
  light_power_sensor_entity_id?: string | null;
  lights_on_time?: string;
  lights_off_time?: string | null;
  lights_on_minutes?: number;
  hours_on?: number;
  effective_hours_on?: number;
  hours_off?: number;
  next_transition_utc?: string | null;
  next_transition_local?: string | null;
  next_transition_action?: TransitionAction | null;
  minutes_until_transition?: number | null;
  sunrise_ramp_minutes?: number;
  sunset_ramp_minutes?: number;
  pre_dark_purge_minutes?: number;
  in_pre_dark_purge?: boolean;
  quiet_hours_enabled?: boolean;
  quiet_hours_active_now?: boolean;
  quiet_hours_start?: string;
  quiet_hours_end?: string;
  quiet_hours_start_minutes?: number;
  quiet_hours_end_minutes?: number;
  dark_period_light_leak_guard?: boolean;
  inspection_light_active?: boolean;
  thermal_dimming_active?: boolean;
  thermal_shutoff_active?: boolean;
  lights_on_shift?: LightsOnShiftPayload | null;
  server_now_utc?: string;
  server_local_minutes?: number;
  empty_message?: string;
}

export interface ActuatorLimitInfo {
  kind: ActuatorLimitKind;
  unconstrained_pct: number;
  applied_pct: number;
  safety_purge_capped?: boolean;
  relevant?: boolean;
  setting_entity_id?: string | null;
}

export interface ActuatorOverviewDevice {
  actuator_id: string;
  entity_id?: string;
  name: string;
  scope: ActuatorScope;
  scope_label: string;
  role: string;
  role_label: string;
  icon: string;
  actual_is_on: boolean;
  actual_label: string;
  is_unavailable: boolean;
  has_command: boolean;
  is_converged?: boolean;
  target_turn_on: boolean | null;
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
  mode_select_entity_id?: string | null;
  power_switch_entity_id?: string | null;
  power_switch_is_on?: boolean | null;
  extract_entity_id?: string | null;
  limit?: ActuatorLimitInfo | null;
  capacity_state?: ActuatorCapacityState;
}

export interface ActuatorOverviewSensor {
  entity_id: string;
  name: string;
  metric: ClimateProbeMetric;
  placement: SensorPlacementKind;
  placement_label: string;
  is_control: boolean;
  value_label: string;
  is_unavailable: boolean;
  is_stale?: boolean;
  is_implausible?: boolean;
  plausibility_reason?: string | null;
  plausibility_reason_label?: string | null;
  raw_value_label?: string | null;
  calibration_offset_label?: string | null;
  calibrated_at?: string | null;
  calibration_due?: boolean;
  scope?: CalibrationSensorScope;
  scope_label?: string;
}

export interface ActuatorOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  operating_mode?: string;
  status_entity_id?: string | null;
  lung_room_status_entity_id?: string | null;
  devices_path?: string | null;
  settings_path?: string | null;
  field_guide_path?: string | null;
  excluded_count?: number;
  manual_hold_count?: number;
  server_now_utc?: string;
  devices: ActuatorOverviewDevice[];
  sensors?: ActuatorOverviewSensor[];
  empty_message?: string;
}

export type ActivityHistoryScope = "all" | "growbox" | "lung_room";

export type ActivityHistoryRange = "6h" | "24h" | "7d";

export type ActivityCategory = "safety" | "climate" | "irrigation" | "manual_lifecycle";

export type ActivityMarkerTone = "critical" | "warning" | "info" | "neutral";

export type ActivityZoneKind = "growbox" | "lung_room";

export interface ActivityCategoryCountsPayload {
  all: number;
  safety: number;
  climate: number;
  irrigation: number;
  manual_lifecycle: number;
}

export interface ActivityZoneOptionPayload {
  kind: ActivityZoneKind;
  id: string;
  name: string;
  entry_id?: string | null;
  room_key?: string | null;
}

export interface ActivityEventItemPayload {
  id: string;
  timestamp_utc: string;
  zone_kind: ActivityZoneKind;
  zone_id: string;
  zone_name: string;
  category: ActivityCategory;
  kind: string;
  reason_key: string;
  icon: string;
  message: string;
  priority?: string | null;
  role?: string | null;
  target_entity_id?: string | null;
  entity_id?: string | null;
  manual: boolean;
  is_marker: boolean;
  marker_tone?: ActivityMarkerTone | null;
}

export interface ActivityChartMarkerPayload {
  id: string;
  timestamp_utc: string;
  tone: ActivityMarkerTone;
  kind: string;
  reason_key: string;
  icon: string;
  message: string;
  zone_name: string;
  priority?: string | null;
}

export interface ActivityHistoryPayload {
  found: boolean;
  language: string;
  scope: ActivityHistoryScope;
  range: ActivityHistoryRange;
  entry_id?: string | null;
  growbox?: string | null;
  room_key?: string | null;
  room_name?: string | null;
  include_linked_lung_room: boolean;
  markers_only: boolean;
  recorder_unavailable: boolean;
  truncated: boolean;
  server_now_utc: string;
  empty_message?: string | null;
  category_counts: ActivityCategoryCountsPayload;
  zones: ActivityZoneOptionPayload[];
  items: ActivityEventItemPayload[];
  markers: ActivityChartMarkerPayload[];
}

export interface JournalTagMeta {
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
  selector: string;
  run_name: string | null;
  display_name?: string;
  status: JournalRunStatus;
  active_phase: string | null;
  active_phase_label: string | null;
  genetics_type: string | null;
  cultivar?: string | null;
  breeder?: string | null;
  plant_count?: number | null;
  substrate_note?: string | null;
  dry_yield_grams?: number | null;
  yield_grams_per_kwh?: number | null;
  expected_harvest_day?: number | null;
  harvest_slot_preference?: HarvestSlotPreference;
  run_type?: RunTypeKind;
  source_mother_entry_id?: string | null;
  source_mother_run_id?: string | null;
  source_mother_label?: string | null;
  total_cuttings_taken?: number;
  started_at: string | null;
  finished_at: string | null;
  total_days: number;
  flower_days: number;
  total_energy_kwh: number;
  currency: string | null;
  average_stability_score: number | null;
  journal_count: number;
  snapshot_count: number;
  has_timelapse: boolean;
  timelapse_url: string | null;
  timelapse_generate_url?: string | null;
  export_zip_url?: string | null;
  notes: string | null;
}

export interface JournalCameraMeta {
  entity_id: string;
  label: string;
  snapshot_count: number;
  has_timelapse: boolean;
  timelapse_url: string | null;
  timelapse_generate_url?: string | null;
}

export interface JournalMediaItem {
  file_path: string;
  image_url: string | null;
  captured_at: string;
  source: JournalMediaSource;
  camera_id?: string | null;
  camera_label?: string | null;
  slot_key?: string | null;
  exclude_from_timelapse: boolean;
}

export interface JournalSnapshotItem {
  entry_id: string;
  captured_at: string;
  file_path: string;
  image_url: string | null;
  source: JournalMediaSource;
  run_day: number;
  phase: string;
  phase_label: string;
  phase_day: number;
  slot_key: string | null;
  canopy_temp_c: number | null;
  canopy_rh_pct: number | null;
  leaf_vpd_kpa: number | null;
  camera_id?: string | null;
  camera_label?: string | null;
  note?: string | null;
  tags?: string[];
  starred?: boolean;
  exclude_from_timelapse?: boolean;
}

export interface JournalAiMetadata {
  source: "ai";
  ai_task_entity?: string | null;
  language?: string | null;
  focus?: string | null;
  included_sections?: string[];
  camera_attached?: boolean;
  user_photos_attached?: number;
  turn_count?: number;
}

export interface JournalTrichomeReading {
  clear_pct: number;
  cloudy_pct: number;
  amber_pct: number;
}

export interface JournalTimelineItem {
  id: string;
  entry_id: string;
  timestamp_utc: string;
  run_day: number;
  phase: string;
  phase_label: string;
  phase_day: number;
  tags: string[];
  tag_labels: string[];
  primary_tag: string;
  primary_icon: string;
  title?: string | null;
  content: string;
  starred: boolean;
  media: JournalMediaItem[];
  ai_metadata?: JournalAiMetadata | null;
  trichome_reading?: JournalTrichomeReading | null;
  cuttings_count?: number | null;
  canopy_temp_c: number | null;
  canopy_rh_pct: number | null;
  leaf_vpd_kpa: number | null;
}

export interface JournalPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  status_entity_id?: string | null;
  phase_entity_id?: string | null;
  has_camera?: boolean;
  cameras?: JournalCameraMeta[];
  is_lights_on?: boolean;
  dark_period_light_leak_guard?: boolean;
  can_capture_snapshot_now?: boolean;
  timelapse_enabled?: boolean;
  runs: JournalRunSummary[];
  selected_run?: JournalRunSummary;
  export_zip_all_url?: string | null;
  phases?: JournalPhaseSegment[];
  snapshots: JournalSnapshotItem[];
  timeline: JournalTimelineItem[];
  preset_tags?: JournalTagMeta[];
  available_mothers?: RunMotherOption[];
  empty_message?: string;
}

export interface NavSummaryPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  journal_path?: string | null;
  devices_path?: string | null;
  status_entity_id?: string | null;
  run_day_entity_id?: string | null;
  phase_entity_id?: string | null;
  run_day?: number;
  snapshot_count?: number;
  journal_count?: number;
  has_camera?: boolean;
  carbon_filter_status?: RunCarbonFilterStatus | null;
  carbon_filter_wear_pct?: number | null;
  carbon_filter_entity_id?: string | null;
  devices_total?: number;
  devices_active?: number;
  devices_paused?: number;
  devices_fault?: number;
  sensors_total?: number;
  actuator_entity_ids?: string[];
  empty_message?: string;
}

export interface ClimateTargetsEntities {
  vpd?: string | null;
  temp?: string | null;
  rh?: string | null;
  status?: string | null;
  phase?: string | null;
}

export interface ClimateTargetsLive {
  vpd_kpa?: number | null;
  temp_c?: number | null;
  rh_pct?: number | null;
}

export interface ClimateTargetsUnavailable {
  vpd?: boolean;
  temp?: boolean;
  rh?: boolean;
}

export interface ClimateTargetsBandConfig {
  vpd_kpa: NumberBand | null;
  day_temp_c: NumberBand | null;
  night_temp_c: NumberBand | null;
  rh_pct: NumberBand | null;
  hard_max_rh_pct: number;
  akf_cap_active?: boolean;
}

export interface ClimateTargetsPhotoperiod {
  mode: LightCycleMode;
  is_lights_on: boolean;
  lights_on_minutes: number;
  hours_on: number;
  tz_offset_minutes?: number;
}

export interface ClimateProbeInfo {
  entity_id: string;
  name: string;
  metric: ClimateProbeMetric;
  placement: SensorPlacementKind;
  placement_label: string;
  is_control: boolean;
  value?: number | null;
  unavailable?: boolean;
  stale?: boolean;
}

export interface ClimateStratificationInfo {
  temp_delta_c?: number | null;
  rh_delta_pct?: number | null;
  temp_top_c?: number | null;
  temp_bottom_c?: number | null;
  rh_top_pct?: number | null;
  rh_bottom_pct?: number | null;
  is_stratified: boolean;
}

export interface LungRoomMoistureDeltaItem {
  growbox: string;
  delta_g_m3: number | null;
  entity_id?: string | null;
}

export interface ClimateRoomDiagnostics {
  dew_point_c: number | null;
  dew_point_entity_id?: string | null;
  abs_humidity_g_m3: number | null;
  abs_humidity_entity_id?: string | null;
  moisture_deltas: LungRoomMoistureDeltaItem[];
}

export interface ClimateTargetsPayload {
  found: boolean;
  language: string;
  scope?: ClimateTargetsScope;
  entry_id?: string;
  growbox?: string;
  room_name?: string;
  phase?: string;
  phase_label?: string;
  entities?: ClimateTargetsEntities;
  live?: ClimateTargetsLive;
  unavailable?: ClimateTargetsUnavailable;
  targets?: ClimateTargetsBandConfig;
  photoperiod?: ClimateTargetsPhotoperiod;
  dark_intervals?: Array<readonly [string, string]>;
  probes?: ClimateProbeInfo[];
  stratification?: ClimateStratificationInfo | null;
  room_diagnostics?: ClimateRoomDiagnostics;
  server_now_utc?: string;
  empty_message?: string;
}

export interface AiUploadPhotoPayload {
  media_content_id: string;
  media_content_type: string;
  bytes: number;
}

export interface IrrigationMetricReading {
  value: number | null;
  min: number;
  max: number;
  unit: string;
  status: IrrigationMetricStatus;
  entity_id?: string | null;
}

export interface IrrigationZoneEntities {
  status?: string | null;
  soil_moisture?: string | null;
  daily_runtime?: string | null;
  lockout?: string | null;
  nutrient_drift?: string | null;
  water_now?: string | null;
  reset_lockout?: string | null;
  actuator?: string | null;
}

export interface IrrigationZonePayload {
  zone_id: string;
  name: string;
  substrate: string;
  substrate_label: string;
  mode: string;
  mode_label: string;
  status: string;
  status_label: string;
  severity: IrrigationSeverity;
  is_locked: boolean;
  lockout_reason?: string | null;
  lockout_condition_active?: boolean;
  is_pulsing: boolean;
  is_soaking: boolean;
  pulse_ends_at_iso?: string | null;
  soak_until_iso?: string | null;
  last_watered_iso?: string | null;
  next_interval_at_iso: string | null;
  pulses_in_cycle: number;
  advisor_recommendation?: string | null;
  has_vwc_sensor: boolean;
  vwc_pct: number | null;
  vwc_unavailable: boolean;
  target_vwc_band: NumberBand;
  custom_vwc_override?: boolean;
  daily_runtime_s: number;
  daily_max_s: number;
  daily_budget_pct: number;
  pulse_seconds: number;
  effective_pulse_seconds: number;
  pulse_cap_reason?: IrrigationPulseCapReason | null;
  nutrient_drift: boolean;
  reservoir_empty: boolean;
  leak_detected: boolean;
  leak_sensor_unavailable: boolean;
  actuator_unavailable?: boolean;
  actuator_excluded?: boolean;
  ec?: IrrigationMetricReading | null;
  ph?: IrrigationMetricReading | null;
  water_temp?: IrrigationMetricReading | null;
  entities: IrrigationZoneEntities;
  can_water_now: boolean;
  can_reset_lockout: boolean;
}

export interface IrrigationOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_label?: string;
  operating_mode?: string;
  operating_mode_entity_id?: string | null;
  phase_entity_id?: string | null;
  server_now_utc?: string;
  zones: IrrigationZonePayload[];
  empty_message?: string;
}

export interface CuringClimateCheck {
  value: number | null;
  band: NumberBand;
  unit: string;
  status: CuringMetricCheckStatus;
  entity_id?: string | null;
}

export interface CuringDryingPayload {
  drying_day: number;
  typical_days_band: NumberBand;
  planned_drying_days?: number | null;
  planned_drying_is_custom?: boolean;
  equilibrium_hours: number;
  equilibrium_target_hours: number;
  equilibrium_pct: number;
  equilibrium_ready: boolean;
  equilibrium_state: CuringEquilibriumState;
  equilibrium_rh_band: NumberBand;
  canopy_rh_pct: number | null;
  temp_check: CuringClimateCheck;
  rh_check: CuringClimateCheck;
  equilibrium_entity_id?: string | null;
}

export interface CuringContainerEntities {
  humidity?: string | null;
  burp_needed?: string | null;
  temperature?: string | null;
}

export interface CuringContainerPayload {
  container_id: string;
  name: string;
  humidity_pct: number | null;
  temperature_c: number | null;
  has_temp_sensor: boolean;
  target_rh_band: NumberBand;
  burp_alert_rh_pct: number;
  burp_needed: boolean;
  rh_status: CuringJarRhStatus;
  last_burped_at?: string | null;
  rh_raw_pct?: number | null;
  rh_calibration_offset?: number | null;
  temp_raw_c?: number | null;
  temp_calibration_offset?: number | null;
  calibration_due?: boolean;
  entities: CuringContainerEntities;
}

export interface CuringOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  phase?: string;
  phase_label?: string;
  phase_day?: number;
  operating_mode?: string;
  status_entity_id?: string | null;
  journal_path?: string | null;
  server_now_utc?: string;
  drying?: CuringDryingPayload | null;
  containers: CuringContainerPayload[];
  burp_needed_count?: number;
  empty_message?: string;
}

export interface RunEnergyRoleItem {
  role: string;
  label: string;
  kwh: number;
  pct: number;
}

export interface RunEnergyPayload {
  live_power_w: number | null;
  live_power_entity_id?: string | null;
  live_power_unavailable?: boolean;
  power_sensor_entity_ids?: string[];
  run_energy_kwh: number;
  lifetime_energy_kwh: number;
  run_cost: number;
  projected_cost: number | null;
  projected_cost_low?: number | null;
  projected_cost_high?: number | null;
  projected_total_kwh: number | null;
  forecast_method?: RunForecastMethod | null;
  role_breakdown?: RunEnergyRoleItem[];
  avg_daily_cost: number | null;
  assumed_remaining_days: number;
  warmup_complete: boolean;
  warmup_remaining_hours: number;
  currency: string;
  tariff_per_kwh: number;
  run_energy_entity_id?: string | null;
  lifetime_energy_entity_id?: string | null;
  run_cost_entity_id?: string | null;
  projected_cost_entity_id?: string | null;
}

export interface RunCarbonFilterPayload {
  wear_hours: number;
  max_hours: number;
  wear_pct: number;
  status: RunCarbonFilterStatus;
  severity?: RunCarbonFilterSeverity;
  current_multiplier: number;
  canopy_rh_pct: number | null;
  entity_id?: string | null;
}

export interface RunPhasePlanItem {
  phase: string;
  label: string;
  planned_days: number;
  actual_days?: number | null;
  is_actual?: boolean;
  status: RunPhasePlanStatus;
  is_custom: boolean;
  due: boolean;
}

export interface RunPhasePlanPayload {
  items: RunPhasePlanItem[];
  total_planned_days: number;
  is_custom: boolean;
  active_phase_due: boolean;
  active_planned_days?: number | null;
  phase_plan_due_entity_id?: string | null;
}

export interface RunLatestTrichomeReading {
  clear_pct: number;
  cloudy_pct: number;
  amber_pct: number;
  timestamp_utc: string;
  run_day: number;
}

export interface RunHarvestReadinessPayload {
  reference_basis: HarvestReferenceBasis;
  current_day: number;
  window_start_day: number;
  window_end_day: number;
  expected_harvest_day: number | null;
  window_status: HarvestWindowStatus;
  progress_pct: number;
  trichome_count: number;
  latest_trichomes?: RunLatestTrichomeReading | null;
  trichome_stage: TrichomeStage;
  estimated_days_to_target?: number | null;
  harvest_slot_preference: HarvestSlotPreference;
  harvest_ready_marked: boolean;
  slot_available: boolean;
  slot_open_now: boolean;
  slot_start_utc?: string | null;
  slot_end_utc?: string | null;
  drying_readiness_status: DryingReadinessStatus;
  drying_room_temp_c?: number | null;
  drying_room_rh_pct?: number | null;
  harvest_slot_entity_id?: string | null;
}

export interface RunOverviewEntities {
  status?: string | null;
  growth_phase?: string | null;
  phase_day?: string | null;
  run_day?: string | null;
  stability_score?: string | null;
}

export interface RunOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  run_id?: string;
  run_name?: string | null;
  display_name?: string;
  phase?: string;
  phase_label?: string;
  phase_day?: number;
  run_day?: number;
  genetics_type?: string;
  run_type?: RunTypeKind;
  source_mother_entry_id?: string | null;
  source_mother_run_id?: string | null;
  source_mother_label?: string | null;
  total_cuttings_taken?: number;
  available_mothers?: RunMotherOption[];
  stability_current_pct?: number | null;
  stability_run_avg_pct?: number | null;
  stability_level?: RunStabilityLevel;
  limiting_factor?: RunLimitingFactor;
  energy?: RunEnergyPayload | null;
  carbon_filter?: RunCarbonFilterPayload | null;
  phase_plan?: RunPhasePlanPayload | null;
  harvest_readiness?: RunHarvestReadinessPayload | null;
  lights_on_shift?: LightsOnShiftPayload | null;
  entities?: RunOverviewEntities;
  journal_entry_count?: number;
  journal_photo_count?: number;
  journal_path?: string | null;
  devices_path?: string | null;
  settings_path?: string | null;
  server_now_utc?: string;
  empty_message?: string;
}

export interface OverviewAlertItem {
  kind: OverviewAlertKind;
  severity: OverviewAlertSeverity;
  title: string;
  detail: string;
  entity_id?: string | null;
  navigation_path?: string | null;
}

export interface OverviewTimerItem {
  kind: OverviewTimerKind;
  ends_at_utc: string;
  entity_id?: string | null;
}

export type ClimateConflictKind = "cooling_vs_humidifying" | "heating_vs_dehumidifying" | "dehumidifying_heat_trap" | "drying_vs_hot_intake" | "shared_lung_room_priority";

export interface OverviewLimitedActuatorItem {
  actuator_id: string;
  role: string;
  role_label: string;
  kind: ActuatorLimitKind;
  unconstrained_pct: number;
  applied_pct: number;
  safety_purge_capped?: boolean;
}

export type OverviewActionHintSeverity = "info" | "warning";

export interface OverviewActionHintItem {
  code: string;
  severity: OverviewActionHintSeverity;
  title: string;
  detail: string;
  since?: string;
}

export interface OverviewStatusPayload {
  state: string;
  label: string;
  reason: string;
  priority?: string | null;
  climate_conflict?: ClimateConflictKind | null;
  limited_actuators?: OverviewLimitedActuatorItem[];
  action_hints?: OverviewActionHintItem[];
  advisor_recommendation?: string | null;
  startup_grace_active?: boolean;
  manual_override_names?: string[];
  excluded_actuators_count: number;
  excluded_actuator_names: string[];
  timers: OverviewTimerItem[];
}

export interface OverviewMetricPayload {
  value: number | null;
  unit: string;
  target_band: NumberBand | null;
  hard_max?: number | null;
  status: OverviewMetricStatus;
  entity_id?: string | null;
}

export interface OverviewMetricsPayload {
  temp: OverviewMetricPayload;
  rh: OverviewMetricPayload;
  vpd: OverviewMetricPayload;
}

export interface OverviewLightPayload {
  is_on: boolean;
  scheduled_is_on?: boolean;
  unavailable: boolean;
  is_dimmable: boolean;
  level_pct: number | null;
  entity_id?: string | null;
}

export interface OverviewDryingPayload {
  equilibrium_hours: number;
  equilibrium_target_hours: number;
  equilibrium_ready: boolean;
  entity_id?: string | null;
}

export interface OverviewCuringPayload {
  container_count: number;
  burp_needed_count: number;
  min_rh_pct: number | null;
  max_rh_pct: number | null;
  entity_id?: string | null;
}

export interface OverviewEntitiesPayload {
  status?: string | null;
  temp?: string | null;
  rh?: string | null;
  vpd?: string | null;
  operating_mode?: string | null;
  growth_phase?: string | null;
  stability_score?: string | null;
}

export interface GrowboxOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  navigation_path?: string | null;
  devices_path?: string | null;
  journal_path?: string | null;
  settings_path?: string | null;
  field_guide_path?: string | null;
  phase?: string;
  phase_label?: string;
  phase_day?: number;
  run_type?: RunTypeKind;
  operating_mode?: string;
  operating_mode_label?: string;
  status?: OverviewStatusPayload;
  alerts?: OverviewAlertItem[];
  fire_shutdown?: FireShutdownBannerPayload | null;
  metrics?: OverviewMetricsPayload;
  light?: OverviewLightPayload | null;
  drying?: OverviewDryingPayload | null;
  curing?: OverviewCuringPayload | null;
  is_dark_period?: boolean;
  dark_period_light_leak_guard?: boolean;
  stability_current_pct?: number | null;
  stability_level?: RunStabilityLevel | null;
  camera_entity_id?: string | null;
  last_snapshot_url?: string | null;
  entities?: OverviewEntitiesPayload;
  server_now_utc?: string;
  empty_message?: string;
}

export interface StatusActuatorChip {
  actuator_id: string;
  entity_id?: string;
  role: string;
  role_label: string;
  name: string;
  icon: string;
  actual_is_on: boolean;
  actual_label: string;
  control_state: ActuatorControlState;
  is_unavailable: boolean;
  is_limited?: boolean;
  safety_purge_capped?: boolean;
  at_capacity?: boolean;
  reason_label?: string;
}

export interface StatusLungRoomContext {
  room_name: string;
  temp_c: number | null;
  rh_pct: number | null;
  moisture_delta_g_m3: number | null;
  cooling_feasible?: boolean | null;
  drying_feasible?: boolean | null;
  status_entity_id?: string | null;
  navigation_path?: string | null;
}

export interface StatusCarbonFilterAlert {
  wear_hours: number;
  max_hours: number;
  wear_pct: number;
  status: "replace";
  severity: "warning" | "error";
  detail: string;
  entity_id?: string | null;
  navigation_path?: string | null;
}

export interface StatusDevicesNavSummary {
  path: string | null;
  active_count: number;
  paused_count: number;
  total_count: number;
  fault_count: number;
}

export interface StatusTelemetryPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  devices_path?: string | null;
  journal_path?: string | null;
  settings_path?: string | null;
  stability_current_pct?: number | null;
  stability_run_avg_pct?: number | null;
  stability_level?: RunStabilityLevel;
  limiting_factor?: RunLimitingFactor;
  stability_entity_id?: string | null;
  co2_ppm?: number | null;
  co2_unavailable?: boolean;
  co2_entity_id?: string | null;
  live_power_w?: number | null;
  live_power_unavailable?: boolean;
  live_power_entity_id?: string | null;
  quiet_hours_active?: boolean;
  quiet_hours_entity_id?: string | null;
  door_open?: boolean;
  door_entity_id?: string | null;
  lung_room?: StatusLungRoomContext | null;
  advisor_recommendation?: string | null;
  startup_grace_active?: boolean;
  devices_nav?: StatusDevicesNavSummary;
  alerts?: OverviewAlertItem[];
  fire_shutdown?: FireShutdownBannerPayload | null;
  carbon_filter_replace?: StatusCarbonFilterAlert | null;
  actuators?: StatusActuatorChip[];
  empty_message?: string;
}

export type SettingsSourceKind = "live_control" | "options" | "reconfigure" | "subentry";

export type SettingsControlDomain = "number" | "switch" | "select";

export type SettingsHintTone = "info" | "warn" | "ok";

export type SettingsInactiveGroup = "manual_targets" | "phase_offsets" | "leaf_temp_offsets";

export type SettingsOptionValueType = "number" | "int" | "bool" | "select" | "time";

export type SettingsOptionScope = "growbox" | "global";

export interface SettingsSelectOption {
  value: string;
  label: string;
}

export interface SettingsEntityControl {
  entity_id: string;
  domain: SettingsControlDomain;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  unit?: string | null;
  options?: SettingsSelectOption[];
  disabled_in_registry?: boolean;
  default_value?: number | boolean | string | null;
}

export interface SettingsOptionControl {
  value_type: SettingsOptionValueType;
  raw_value: number | boolean | string;
  default_value: number | boolean | string;
  min?: number | null;
  max?: number | null;
  step?: number | null;
  unit?: string | null;
  options?: SettingsSelectOption[];
  mid_run_risky: boolean;
  scope: SettingsOptionScope;
}

export interface SettingsRowItem {
  id: string;
  key: string;
  group: string;
  label: string;
  description: string;
  source: SettingsSourceKind;
  source_label: string;
  menu_path: string;
  deep_link: string;
  value_display: string;
  default_display?: string | null;
  unit?: string | null;
  is_modified: boolean;
  is_expert: boolean;
  requires_reload: boolean;
  is_active_limit?: boolean;
  inactive_group?: SettingsInactiveGroup | null;
  effective_hint?: string | null;
  effective_tone?: SettingsHintTone | null;
  keywords: string;
  entry_id?: string | null;
  can_reset?: boolean;
  entity_control?: SettingsEntityControl | null;
  option_control?: SettingsOptionControl | null;
  sub_block_id?: string | null;
  sub_block_label?: string | null;
}

export interface SettingsGroupPayload {
  key: string;
  title: string;
  icon: string;
  configured: boolean;
  modified_count: number;
  room_key?: string | null;
  shared_tents?: string[];
  add_hint?: string | null;
  deep_link: string;
  rows: SettingsRowItem[];
}

export interface SettingsWiringBindingItem {
  role: string;
  role_label: string;
  actuator_id: string;
  control_entity_id: string;
  control_name: string;
  mode_select_entity_id?: string | null;
  power_switch_entity_id?: string | null;
  power_sensor_entity_id?: string | null;
  power_sensor_shared: boolean;
  cross_device?: boolean;
}

export interface SettingsWiringAmbiguousGroup {
  role: string;
  role_label: string;
  entity_ids: string[];
  reason: "multiple_controls" | "ambiguous_auxiliaries";
}

export interface SettingsWiringSensorItem {
  entity_id: string;
  name: string;
  metric: "temperature" | "humidity" | "fire_detector";
  placement: SensorPlacementKind;
  placement_label: string;
}

export interface SettingsWiringSubentryItem {
  subentry_id: string;
  subentry_type: string;
  subentry_type_label: string;
  title: string;
  entity_ids: string[];
}

export interface SettingsHardwareWiringSummary {
  bindings: SettingsWiringBindingItem[];
  sensors: SettingsWiringSensorItem[];
  subentries: SettingsWiringSubentryItem[];
  ambiguous_group_count: number;
  ambiguous_groups?: SettingsWiringAmbiguousGroup[];
  deep_link: string;
}

export interface SettingsGrowboxPayload {
  entry_id: string;
  name: string;
  phase: string;
  phase_label: string;
  operating_mode: string;
  operating_mode_label: string;
  status_entity_id?: string | null;
  active_lights_on_shift?: LightsOnShiftPayload | null;
  view_path?: string | null;
  devices_path?: string | null;
  journal_path?: string | null;
  modified_count: number;
  groups: SettingsGroupPayload[];
  hardware_wiring?: SettingsHardwareWiringSummary;
  sensor_calibrations?: CalibrationSensorInfo[];
}

export interface SettingsCatalogPayload {
  found: boolean;
  language: string;
  scope: string;
  integration_url: string;
  lung_rooms_path?: string | null;
  settings_path?: string | null;
  global_group?: SettingsGroupPayload | null;
  growboxes: SettingsGrowboxPayload[];
  server_now_utc?: string;
  empty_message?: string;
}

export interface SettingsUpdateResultPayload {
  ok: boolean;
  entry_id: string;
  key: string;
  value: number | boolean | string;
  reloaded: boolean;
}

export interface SensorCalibrationUpdatePayload {
  ok: boolean;
  entry_id: string;
  entity_id: string;
  metric: ClimateProbeMetric;
  offset: number | null;
  calibrated_at: string | null;
  synced_entries: number;
}

export interface SettingsExportPayload {
  schema_version: number;
  exported_at_utc: string;
  growbox: string;
  entry_id: string;
  diff_count: number;
  diff: Record<string, number | boolean | string>;
  all_settings: Record<string, number | boolean | string>;
}

export interface SettingsImportDiffItem {
  key: string;
  label: string;
  current_display: string;
  next_display: string;
  mid_run_risky: boolean;
  requires_reload: boolean;
}

export interface SettingsImportResultPayload {
  ok: boolean;
  dry_run: boolean;
  entry_id: string;
  applied_count: number;
  skipped_keys: string[];
  invalid_keys: Record<string, string>;
  changes: SettingsImportDiffItem[];
  requires_reload: boolean;
  has_mid_run_risky: boolean;
}

export interface ResetSetupRecommendationsPayload {
  ok: boolean;
  entry_id: string;
  cleared_roles: number;
}

export interface IssueReportPayload {
  url: string;
  growbox_count: number;
}

export interface SaveAiCheckJournalPayload {
  entry_id: string;
  run_id: string;
  timestamp_utc: string;
  run_day: number;
  title?: string | null;
  content: string;
  snapshot_status: string | null;
  snapshot_paths: string[];
}

export interface CameraCardSnapshotItem {
  entry_id: string;
  captured_at: string;
  file_path: string;
  image_url: string | null;
  run_day: number;
  phase: string;
  phase_label: string;
  phase_day: number;
  canopy_temp_c: number | null;
  canopy_rh_pct: number | null;
  leaf_vpd_kpa: number | null;
  camera_id: string | null;
  camera_label: string | null;
  note: string | null;
  starred: boolean;
  exclude_from_timelapse: boolean;
}

export interface CameraCardCameraItem {
  entity_id: string;
  label: string;
  is_available: boolean;
  snapshot_count: number;
  last_captured_at: string | null;
  has_timelapse: boolean;
  timelapse_url: string | null;
  timelapse_generate_url: string | null;
  recent_snapshots: CameraCardSnapshotItem[];
  compare_snapshot: CameraCardSnapshotItem | null;
  compare_days_apart: number | null;
}

export interface CameraOverviewPayload {
  found: boolean;
  language: string;
  entry_id?: string;
  growbox?: string;
  status_entity_id?: string | null;
  phase_entity_id?: string | null;
  journal_path?: string | null;
  field_guide_path?: string | null;
  run_id?: string;
  run_day?: number;
  phase?: string;
  phase_label?: string;
  camera_view?: CameraViewMode;
  is_lights_on?: boolean;
  dark_period_light_leak_guard?: boolean;
  can_capture_snapshot_now?: boolean;
  capture_block_reason?: CameraCaptureBlockReason | null;
  timelapse_enabled?: boolean;
  max_snapshots_per_camera?: number;
  cameras: CameraCardCameraItem[];
  empty_message?: string;
}
