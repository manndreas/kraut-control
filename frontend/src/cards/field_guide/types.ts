/**
 * Field-Guide-specific TypeScript interfaces (diagnostics triage, handbook,
 * glossary, calculators, live tent readings, and AI Grow Check chat state).
 */

import type { FieldGuideUiStrings } from "../../generated/i18n/field_guide_types.ts";
import type { LastAiCheckInfo } from "../../generated/ws_types.ts";
import type { HandbookMode } from "../../shared/field_guide_links.ts";

export type { FieldGuideUiStrings, HandbookMode };

export type CalculatorKey = "dli" | "vpd" | "night" | "ec";
export type GeneticsMode = "photoperiod" | "autoflower";
export type PhaseChartMetric = "vpd" | "temp" | "rh" | "dli";
export type DliCalcMode = "ppfd_to_dli" | "dli_to_ppfd";
export type AiCameraScope = "primary" | "all";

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

export type SettingsFinderSource = keyof FieldGuideUiStrings["setup_where_sources"];

export interface SettingsFinderItem {
  id: string;
  topic: string;
  source: SettingsFinderSource;
  path: string;
  examples: string;
  keywords?: string;
  effect: string;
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
  statusState?: string | null;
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
