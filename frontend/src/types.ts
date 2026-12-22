/**
 * Shared TypeScript interfaces for KrautControl's Lit frontend, Lovelace
 * strategies, and Home Assistant WebSocket payloads.
 */

import type { LastAiCheckInfo } from "./generated/ws_types.ts";

export interface HassEntityState {
  state: string;
  attributes?: Record<string, unknown>;
  last_updated?: string;
  last_changed?: string;
}

export interface HassConnection {
  subscribeMessage?<T = unknown>(
    callback: (event: T) => void,
    subscribeMessage: Record<string, unknown>,
  ): Promise<() => void>;
}

export interface HassUser {
  id?: string;
  name?: string;
  is_admin?: boolean;
  is_owner?: boolean;
}

export interface HomeAssistant {
  language?: string;
  locale?: {
    language?: string;
  };
  user?: HassUser;
  states?: Record<string, HassEntityState | undefined>;
  connection?: HassConnection;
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
  const __KC_BUILD_VERSION__: string | undefined;
  interface Window {
    customCards?: CustomCardRegistration[];
  }
}

export type {
  ActiveEntrySummary,
  ActuatorControlState,
  ActuatorLimitInfo,
  ActuatorLimitKind,
  ActuatorOverviewDevice,
  ActuatorOverviewPayload,
  ActuatorOverviewSensor,
  ActuatorScope,
  AiUploadPhotoPayload,
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  CameraViewMode,
  ClimateProbeInfo,
  ClimateProbeMetric,
  ClimateStratificationInfo,
  ClimateTargetsBandConfig,
  ClimateTargetsEntities,
  ClimateTargetsLive,
  ClimateTargetsPayload,
  ClimateTargetsPhotoperiod,
  ClimateTargetsUnavailable,
  CuringClimateCheck,
  CuringContainerEntities,
  CuringContainerPayload,
  CuringDryingPayload,
  CuringEquilibriumState,
  CuringJarRhStatus,
  CuringMetricCheckStatus,
  CuringOverviewPayload,
  DeviationLocaleItem,
  DeviationRecord,
  DryingReadinessStatus,
  FieldGuideConfig,
  FieldGuideTabKey,
  GrowboxOverviewPayload,
  HarvestReferenceBasis,
  HarvestSlotPreference,
  HarvestWindowStatus,
  IrrigationMetricReading,
  IrrigationMetricStatus,
  IrrigationOverviewPayload,
  IrrigationPulseCapReason,
  IrrigationSeverity,
  IrrigationZoneEntities,
  IrrigationZonePayload,
  JournalAiMetadata,
  JournalCameraMeta,
  JournalCategoryMeta,
  JournalPayload,
  JournalPhaseSegment,
  JournalRunStatus,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  JournalTimelineKind,
  JournalTrichomeReading,
  LastAiCheckInfo,
  LightCycleMode,
  LightCyclePayload,
  LightsOnShiftDirection,
  LightsOnShiftPayload,
  LiveTelemetrySnapshot,
  NavSummaryPayload,
  NumberBand,
  OverviewAlertItem,
  OverviewAlertKind,
  OverviewAlertSeverity,
  OverviewDryingPayload,
  OverviewEntitiesPayload,
  OverviewLightPayload,
  OverviewLimitedActuatorItem,
  OverviewMetricPayload,
  OverviewMetricStatus,
  OverviewMetricsPayload,
  OverviewStatusPayload,
  OverviewTimerItem,
  OverviewTimerKind,
  PhaseReference,
  PhaseTipDeviation,
  PhaseTipPayload,
  PhaseTipSubstrateNote,
  PhaseTipTarget,
  RunCarbonFilterPayload,
  RunCarbonFilterStatus,
  RunEnergyPayload,
  RunHarvestReadinessPayload,
  RunLatestTrichomeReading,
  RunLimitingFactor,
  RunOverviewEntities,
  RunOverviewPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
  RunPhasePlanStatus,
  RunStabilityLevel,
  SaveAiCheckJournalPayload,
  SensorPlacementKind,
  SettingsCatalogPayload,
  SettingsControlDomain,
  SettingsEntityControl,
  SettingsExportPayload,
  SettingsGroupPayload,
  SettingsGrowboxPayload,
  SettingsHintTone,
  SettingsImportDiffItem,
  SettingsImportResultPayload,
  SettingsOptionControl,
  SettingsOptionScope,
  SettingsOptionValueType,
  SettingsRowItem,
  SettingsSelectOption,
  SettingsSourceKind,
  SettingsUpdateResultPayload,
  SetupAdvisorLocaleData,
  SetupAdvisorReport,
  SetupCapabilityItem,
  SetupRecommendationItem,
  SubstrateLocaleFields,
  SubstrateReference,
  TentContext,
  TentEntities,
  TentJarEntityRef,
  TentTargets,
  TentZoneEntityRef,
  TransitionAction,
  TrichomeStage,
} from "./generated/ws_types.ts";

export type CalculatorKey = "dli" | "vpd" | "night" | "ec";

export type HandbookMode = "chapters" | "glossary";
export type GeneticsMode = "photoperiod" | "autoflower";
export type PhaseChartMetric = "vpd" | "temp" | "rh" | "dli";
export type DliCalcMode = "ppfd_to_dli" | "dli_to_ppfd";
export type ReportFormat = "markdown" | "json";
export type StatisticsResolution = "day" | "hour";
export type ReportRunSelection = "current" | "latest" | "all";
export type ClimateChartMetric = "vpd" | "temp" | "rh";
export type ClimateChartRange = "6h" | "24h" | "7d";
export type AiCameraScope = "primary" | "all";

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

export type SettingsFinderSource =
  "live_control" | "options" | "reconfigure" | "subentry" | "dashboard";

export interface SettingsFinderItem {
  id: string;
  topic: string;
  source: SettingsFinderSource;
  path: string;
  examples: string;
  keywords?: string;
  effect: string;
}

export interface FieldGuideUiStrings {
  title: string;
  tent_selector_label: string;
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
  diag_search_placeholder?: string;
  diag_search_clear?: string;
  diag_search_no_matches?: string;
  ai_title: string;
  ai_readonly_badge?: string;
  ai_readonly_tip?: string;
  ai_prompts_label?: string;
  ai_setup_hint?: string;
  ai_focus_placeholder: string;
  ai_focus_clear?: string;
  ai_run_btn: string;
  ai_running: string;
  ai_running_hint?: string;
  ai_error: string;
  ai_retry_btn?: string;
  ai_copy_btn?: string;
  ai_copied?: string;
  ai_clear_result?: string;
  ai_close_btn?: string;
  ai_timeout_error?: string;
  ai_cam_yes: string;
  ai_cam_yes_multi?: string;
  ai_cam_dark: string;
  ai_cam_no: string;
  ai_cam_disabled?: string;
  ai_cam_unavailable?: string;
  ai_camera_scope_label?: string;
  ai_camera_scope_primary?: string;
  ai_camera_scope_all?: string;
  ai_photo_badge?: string;
  ai_prompts?: Record<string, string>;
  ai_sources_btn?: string;
  ai_sources_all?: string;
  ai_sources_title?: string;
  ai_sources_reset_all?: string;
  ai_sources?: Record<string, string>;
  ai_photo_btn?: string;
  ai_photo_btn_title?: string;
  ai_photo_ephemeral?: string;
  ai_photo_remove?: string;
  ai_photo_error?: string;
  ai_photo_err_empty?: string;
  ai_photo_err_read?: string;
  ai_photo_err_decode?: string;
  ai_photo_err_type?: string;
  ai_photo_err_type_hint?: string;
  ai_photo_err_too_large?: string;
  ai_photo_err_encode?: string;
  ai_user_label?: string;
  ai_general_check_label?: string;
  ai_assistant_label?: string;
  ai_generated_badge?: string;
  ai_sections_count?: string;
  ai_turn_budget?: string;
  ai_turn_limit_reached?: string;
  ai_new_chat_btn?: string;
  ai_cancel_btn?: string;
  ai_followup_placeholder?: string;
  ai_followup_send_btn?: string;
  ai_followups?: Record<string, string>;
  ai_refresh_context_label?: string;
  ai_refresh_context_hint?: string;
  ai_context_refreshed_chip?: string;
  ai_context_frozen_chip?: string;
  ai_cloud_privacy_note?: string;
  ai_save_btn?: string;
  ai_save_single_btn?: string;
  ai_save_panel_title?: string;
  ai_save_scope_latest?: string;
  ai_save_scope_selected?: string;
  ai_save_scope_thread?: string;
  ai_save_title_label?: string;
  ai_save_title_placeholder?: string;
  ai_save_cam_label?: string;
  ai_save_cam_dark_hint?: string;
  ai_save_uploads_label?: string;
  ai_save_uploads_hint?: string;
  ai_save_confirm_btn?: string;
  ai_saving?: string;
  ai_saved_ok?: string;
  ai_saved_open_journal?: string;
  ai_save_error?: string;
  ai_last_saved_today?: string;
  ai_last_saved_days?: string;
  calc_reset_live?: string;
  calc_live_synced?: string;
  calc_sim_active?: string;
  calc_dli_mode_label?: string;
  calc_tabs?: Record<string, string>;
  calc_ec_ppm_heading?: string;
  calc_ec_mix_heading?: string;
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
  calc_lux_tip?: string;
  calc_air_temp: string;
  calc_rh: string;
  calc_leaf_offset: string;
  calc_leaf_offset_tip?: string;
  calc_leaf_vpd: string;
  calc_leaf_temp: string;
  calc_dew_point: string;
  calc_dp_spread: string;
  calc_night_basis_label?: string;
  calc_night_basis_edit?: string;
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
  calc_ec_in: string;
  calc_ppm_500_sub?: string;
  calc_ppm_640_sub?: string;
  calc_ppm_700_sub?: string;
  calc_tap_ec: string;
  calc_base_ec: string;
  calc_volume_l: string;
  calc_tap_out: string;
  calc_ro_out: string;
  calc_mix_legend_tap?: string;
  calc_mix_legend_ro?: string;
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
  targets_veg_short?: string;
  targets_flower_short?: string;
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
  live_open_details?: string;
  live_dew_mold?: string;
  live_eq_ready: string;
  live_eq_pending: string;
  live_burp_due: string;
  live_jar_ok: string;
  live_diag_title: string;
  condensation_on: string;
  condensation_off: string;
  hb_chapters: string;
  hb_glossary: string;
  hb_search_clear?: string;
  hb_reset_filters?: string;
  hb_chapter_link?: string;
  hb_chapter_short?: string;
  hb_glossary_short?: string;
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
  chart_sim_marker?: string;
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
  setup_devices_hint_title?: string;
  setup_devices_hint_body?: string;
  setup_tiers?: Record<string, string>;
  setup_status_rec_one?: string;
  setup_status_recs: string;
  setup_status_warmup: string;
  setup_status_ok: string;
  setup_row_see_rec?: string;
  setup_rec_heading: string;
  setup_warmup_title?: string;
  setup_warmup_note: string;
  setup_all_good: string;
  setup_empty?: string;
  setup_col_importance?: string;
  setup_col_subsystem: string;
  setup_col_tier: string;
  setup_col_details: string;
  setup_recipes_link: string;
  setup_ch00_link: string;
  setup_where_title?: string;
  setup_where_intro?: string;
  setup_where_search_placeholder?: string;
  setup_where_search_clear?: string;
  setup_where_empty?: string;
  setup_where_open_hub?: string;
  setup_where_reset?: string;
  setup_where_sources?: Partial<Record<SettingsFinderSource, string>>;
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
  settings_map?: SettingsFinderItem[];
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
  growbox?: string;
  ai_task_entity?: string;
  language?: string;
  focus?: string;
  generated_at?: string;
  turn_number?: number;
  max_turns?: number;
  context_refreshed?: boolean;
  context_markdown?: string;
  camera_attached?: boolean;
  camera_count_attached?: number;
  camera_scope?: AiCameraScope;
  camera_skipped_reason?: string;
  user_photos_attached?: number;
  included_sections?: string[];
  analysis?: string;
}

export interface AiChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: string;
  isGeneralCheck?: boolean;
  includedSections?: string[];
  cameraAttached?: boolean;
  cameraCountAttached?: number;
  cameraSkippedReason?: string;
  userPhotosAttached?: number;
  aiTaskEntity?: string;
  language?: string;
  contextRefreshed?: boolean;
}

export type AiSaveMode = "latest" | "thread";

export interface AiPhotoDraft {
  id: string;
  name: string;
  previewUrl: string;
  base64: string;
  mimeType: string;
}

export interface TentAiState {
  focus: string;
  followupText: string;
  busy: boolean;
  result: AiAnalysisResult | null;
  messages: AiChatMessage[];
  frozenContext: string | null;
  refreshContext: boolean;
  turnCount: number;
  maxTurns: number;
  error: string | null;
  photoError: string | null;
  selectedSections: string[] | null;
  cameraScope: AiCameraScope;
  photos: AiPhotoDraft[];
  lastRunPhotos: AiPhotoDraft[];
  saveOpen: boolean;
  saveMode: AiSaveMode;
  saveTargetMessageId: string | null;
  saveTitle: string;
  saveCameraPhoto: boolean;
  saveUploadedPhotos: boolean;
  saving: boolean;
  saveError: string | null;
  savedEntry: LastAiCheckInfo | null;
  savedCurrentThread: boolean;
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
