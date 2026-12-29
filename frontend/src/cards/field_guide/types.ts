/**
 * Field-Guide-specific TypeScript interfaces (diagnostics triage, handbook,
 * glossary, calculators, live tent readings, and AI Grow Check chat state).
 */

import type { FieldGuideUiStrings } from "../../generated/i18n/field_guide_types.ts";
import type { LastAiCheckInfo } from "../../generated/ws_types.ts";
import type { HandbookMode } from "../../shared/field_guide_links.ts";

export type { FieldGuideUiStrings, HandbookMode };

export type CalculatorKey = keyof FieldGuideUiStrings["calc_tabs"];
export type GeneticsMode = "photoperiod" | "autoflower";
export type PhaseChartMetric = "vpd" | "temp" | "rh" | "dli";
export type DliCalcMode = "ppfd_to_dli" | "dli_to_ppfd";
export type AiCameraScope = "primary" | "all";
export type AiChatRole = "user" | "assistant";
export type BadgeToneClass =
  "badge-ok" | "badge-info" | "badge-warn" | "badge-danger" | "badge-soft";

// Locale JSON payloads are cached in a module-level singleton shared across all
// Field Guide card instances, so scalar fields are readonly; top-level arrays checked
// via `Array.isArray()` stay `T[]` so TS lib narrowing preserves element types.
export interface TriageSymptom {
  readonly id: string;
  readonly label: string;
  readonly cause: string;
  readonly tag: string;
  readonly why: string;
  readonly check: readonly string[];
  readonly action: string;
  readonly confused?: string;
  readonly chapter: string;
}

export interface TriageZone {
  readonly id: string;
  readonly label: string;
  readonly symptoms: TriageSymptom[];
}

export interface HandbookChapter {
  readonly num: string;
  readonly part?: string;
  readonly part_short?: string;
  readonly title: string;
  readonly file: string;
  readonly keywords?: string;
  readonly points?: readonly string[];
}

export interface GlossaryItem {
  readonly term: string;
  readonly cat: string;
  readonly def: string;
  readonly file: string;
}

export type SettingsFinderSource = keyof FieldGuideUiStrings["setup_where_sources"];

export interface SettingsFinderItem {
  readonly id: string;
  readonly topic: string;
  readonly source: SettingsFinderSource;
  readonly path: string;
  readonly examples: string;
  readonly keywords?: string;
  readonly effect: string;
}

export interface FieldGuideLocale {
  readonly docs_lang?: string;
  readonly decimal_sep?: string;
  readonly number_locale?: string;
  readonly glossary_file?: string;
  readonly ui: FieldGuideUiStrings;
  readonly triage_zones: TriageZone[];
  readonly chapters: HandbookChapter[];
  readonly glossary: GlossaryItem[];
  readonly settings_map?: SettingsFinderItem[];
}

export interface LiveZoneReading {
  readonly name: string;
  readonly label?: string;
  readonly substrate: string;
  readonly vwc: number | null;
  readonly ec: number | null;
  readonly ph: number | null;
  readonly waterTemp: number | null;
}

export interface LiveJarReading {
  readonly name: string;
  readonly rh: number | null;
  readonly burpThreshold: number;
}

export interface LiveTentReading {
  readonly temp: number | null;
  readonly rh: number | null;
  readonly vpd: number | null;
  readonly dpSpread: number | null;
  readonly condRisk: boolean | null;
  readonly dli: number | null;
  readonly ppfd: number | null;
  readonly dryingEq: boolean | null;
  readonly roomTemp: number | null;
  readonly roomRh: number | null;
  readonly isLightsOn: boolean;
  readonly statusState?: string | null;
  readonly leafOffset: number;
  readonly hoursOn: number | null;
  readonly zones: readonly LiveZoneReading[];
  readonly jars: readonly LiveJarReading[];
  readonly tentName?: string;
}

export interface LiveEntryChartPoint {
  readonly name: string;
  readonly phase?: string;
  readonly live: LiveTentReading | null;
}

export interface AiAnalysisResult {
  readonly growbox?: string;
  readonly ai_task_entity?: string;
  readonly language?: string;
  readonly focus?: string;
  readonly generated_at?: string;
  readonly turn_number?: number;
  readonly max_turns?: number;
  readonly context_refreshed?: boolean;
  readonly context_markdown?: string;
  readonly camera_attached?: boolean;
  readonly camera_count_attached?: number;
  readonly camera_scope?: AiCameraScope;
  readonly camera_skipped_reason?: string;
  readonly user_photos_attached?: number;
  readonly included_sections?: string[];
  readonly analysis?: string;
}

export interface AiChatMessage {
  id: string;
  role: AiChatRole;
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
  readonly id: string;
  readonly name: string;
  readonly previewUrl: string;
  readonly base64: string;
  readonly mimeType: string;
}

// Mutable per-tent controller state bag owned by `FieldGuideAiController`.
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
  readonly dliMode: DliCalcMode;
  readonly ppfd: number;
  readonly targetDli: number;
  readonly hours: number;
  readonly airTemp: number;
  readonly rh: number;
  readonly leafOffset: number;
  readonly nightTemp: number;
  readonly roomTemp: number;
  readonly roomRh: number;
  readonly ecVal: number;
  readonly tapEc: number;
  readonly baseEc: number;
  readonly mixLiters: number;
}

export interface BadgeState {
  readonly cls: BadgeToneClass;
  readonly text: string;
}
