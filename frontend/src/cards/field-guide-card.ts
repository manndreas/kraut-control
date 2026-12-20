/**
 * KrautControl Interactive Field Guide Lovelace Card (`custom:kraut-control-field-guide-card`).
 *
 * TypeScript + Lit component providing:
 * 1. Interactive Leaf-Symptom & Pest Triage (27 schematic-illustrated cases)
 * 2. Standalone Read-Only AI Grow Check tab with direct symptom handoff
 * 3. Four Switchable Auto-Live Calculators (PPFD <-> DLI, Leaf VPD / Dew-Point, Night-Spike / g/m³, EC / PPM / RO Mix)
 * 4. Phase & Substrate Target Matrix with inline active live chips & multi-tent charts
 * 5. 2-Axis My Setup & Hardware Advisor with T0–T4 color palette & SVG importance icons
 * 6. Searchable Single-Column 11-Chapter Handbook & Alphabetical 80-Term Glossary
 * 7. Zero-Config WebSocket hydration (`kraut_control/field_guide_config`) for custom user dashboards
 */

import { html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import {
  AI_MAX_PHOTOS,
  buildSymptomPromptText,
  type CalcSliderKey,
  VALID_CALC_KINDS,
} from "../field_guide/constants.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../field_guide/fallbacks.ts";
import { readLiveTent } from "../field_guide/live.ts";
import { FIELD_GUIDE_STYLES } from "../field_guide/styles.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import type {
  AiAnalysisResult,
  CalculatorInputs,
  CalculatorKey,
  DliCalcMode,
  FieldGuideConfig,
  FieldGuideLocale,
  FieldGuideTabKey,
  GeneticsMode,
  HandbookMode,
  HomeAssistant,
  LiveEntryChartPoint,
  LiveTentReading,
  LiveZoneReading,
  PhaseChartMetric,
  PhaseReference,
  SubstrateReference,
  TentAiState,
  TentContext,
  TriageSymptom,
} from "../types.ts";
import { cardMeta } from "./meta.ts";
import { dispatchMoreInfo } from "./shared.ts";

const DEFAULT_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";
const DEFAULT_LOCALE_BASE = "/kraut_control_static/field_guide_locale";
// Forward the bundle's cache-busting query string (?v=...) to static locale JSON fetches.
const _VERSION_QUERY =
  typeof import.meta !== "undefined" && import.meta.url ? new URL(import.meta.url).search : "";

export interface FieldGuideTabModuleMap {
  diagnostics: typeof import("../field_guide/tabs/diagnostics.ts");
  ai_check: typeof import("../field_guide/tabs/ai_check.ts");
  calculators: typeof import("../field_guide/tabs/calculators.ts");
  targets: typeof import("../field_guide/tabs/targets.ts");
  setup: typeof import("../field_guide/tabs/setup.ts");
  chapters: typeof import("../field_guide/tabs/chapters.ts");
}

export type FieldGuideTabLoaders = {
  [K in FieldGuideTabKey]: () => Promise<FieldGuideTabModuleMap[K]>;
};

const _DEFAULT_TAB_LOADERS: FieldGuideTabLoaders = {
  diagnostics: () => import("../field_guide/tabs/diagnostics.ts"),
  ai_check: () => import("../field_guide/tabs/ai_check.ts"),
  calculators: () => import("../field_guide/tabs/calculators.ts"),
  targets: () => import("../field_guide/tabs/targets.ts"),
  setup: () => import("../field_guide/tabs/setup.ts"),
  chapters: () => import("../field_guide/tabs/chapters.ts"),
};

const _TAB_MODULE_CACHE: Partial<FieldGuideTabModuleMap> = {};
const _TAB_MODULE_INFLIGHT = new Map<FieldGuideTabKey, Promise<unknown>>();

const _LOCALE_CACHE = new Map<string, FieldGuideLocale>();
const _LOCALE_INFLIGHT = new Map<string, Promise<FieldGuideLocale>>();
const _SESSION_STATE_KEY = "kraut_control_field_guide_state_v1";

const _VALID_TABS: readonly FieldGuideTabKey[] = [
  "diagnostics",
  "ai_check",
  "calculators",
  "targets",
  "chapters",
  "setup",
];

const _TAB_ICONS: Record<FieldGuideTabKey, string> = {
  diagnostics: "mdi:stethoscope",
  ai_check: "mdi:creation",
  calculators: "mdi:calculator-variant-outline",
  targets: "mdi:target",
  setup: "mdi:wrench-outline",
  chapters: "mdi:book-open-page-variant-outline",
};

const _PRE_LOCALE_TEXT = {
  de: {
    loading: "Kraut-Praxis-Guide wird geladen…",
    loadError: "Praxis-Guide-Übersetzungen konnten nicht geladen werden",
    tabLoading: "Bereich wird geladen…",
    tabLoadError: "Bereich konnte nicht geladen werden",
    retry: "Erneut versuchen",
    scrollLeft: "Tabs nach links scrollen",
    scrollRight: "Tabs nach rechts scrollen",
    scrollSymLeft: "Symptome nach links scrollen",
    scrollSymRight: "Symptome nach rechts scrollen",
    scrollCatLeft: "Kategorien nach links scrollen",
    scrollCatRight: "Kategorien nach rechts scrollen",
  },
  en: {
    loading: "Loading Kraut Field Guide…",
    loadError: "Failed to load Field Guide translations",
    tabLoading: "Loading section…",
    tabLoadError: "Failed to load section",
    retry: "Retry",
    scrollLeft: "Scroll tabs left",
    scrollRight: "Scroll tabs right",
    scrollSymLeft: "Scroll symptoms left",
    scrollSymRight: "Scroll symptoms right",
    scrollCatLeft: "Scroll categories left",
    scrollCatRight: "Scroll categories right",
  },
} as const;

function _normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export class KrautControlFieldGuideCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_SEGMENTED_STYLES,
    KC_SELECT_STYLES,
    KC_INPUT_STYLES,
    KC_ALERT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    FIELD_GUIDE_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _lang: { state: true },
    _loadedLang: { state: true },
    _localeError: { state: true },
    _tab: { state: true },
    _calcKind: { state: true },
    _handbookMode: { state: true },
    _glossaryCategoryIdx: { state: true },
    _selectedTentIdx: { state: true },
    _zoneId: { state: true },
    _symptomId: { state: true },
    _genetics: { state: true },
    _phaseChartMetric: { state: true },
    _search: { state: true },
    _dliMode: { state: true },
    _ppfd: { state: true },
    _targetDli: { state: true },
    _hours: { state: true },
    _airTemp: { state: true },
    _rh: { state: true },
    _leafOffset: { state: true },
    _nightTemp: { state: true },
    _roomTemp: { state: true },
    _roomRh: { state: true },
    _ecVal: { state: true },
    _tapEc: { state: true },
    _baseEc: { state: true },
    _mixLiters: { state: true },
    _calcDirty: { state: true },
    _liveTick: { state: true },
    _aiRev: { state: true },
    _tabLoadTick: { state: true },
    _aiSourcesOpen: { state: true },
    _aiCopied: { state: true },
    _checklistOpenOverride: { state: true },
    _highlightedRecId: { state: true },
  };

  static _tabLoaders: FieldGuideTabLoaders = _DEFAULT_TAB_LOADERS;

  static _resetTabModuleCache(): void {
    for (const key of _VALID_TABS) {
      delete _TAB_MODULE_CACHE[key];
    }
    _TAB_MODULE_INFLIGHT.clear();
  }

  static getStubConfig(): FieldGuideConfig {
    return cardMeta("kraut-control-field-guide-card").stubConfig() as unknown as FieldGuideConfig;
  }

  private _rawConfig: FieldGuideConfig = {};
  private _hass: HomeAssistant | null = null;
  private _geneticsManual = false;
  private _restoredTabFromSession = false;
  private _aiStateByTent: Record<string, TentAiState> = {};
  private _lastLiveSig = "";
  private _hydrated = false;
  private _hydrating = false;
  private _hydrateFailed = false;
  private _hydrateSeq = 0;
  private _disconnected = false;
  private _failedLocaleKeys = new Set<string>();
  private _tabErrors = new Map<FieldGuideTabKey, string>();
  private _tabResizeObserver: ResizeObserver | null = null;
  private _observedTabBar: HTMLElement | null = null;
  private _symResizeObserver: ResizeObserver | null = null;
  private _observedSymList: HTMLElement | null = null;
  private _catResizeObserver: ResizeObserver | null = null;
  private _observedCatStrip: HTMLElement | null = null;
  private _aiCopyTimer: ReturnType<typeof setTimeout> | null = null;
  private _recHighlightTimer: ReturnType<typeof setTimeout> | null = null;

  declare private _config: FieldGuideConfig;
  declare private _lang: string;
  declare private _loadedLang: string | null;
  declare private _localeError: string | null;
  declare private _tab: FieldGuideTabKey;
  declare private _calcKind: CalculatorKey;
  declare private _handbookMode: HandbookMode;
  declare private _glossaryCategoryIdx: number | null;
  declare private _selectedTentIdx: number;
  declare private _zoneId: string;
  declare private _symptomId: string;
  declare private _genetics: GeneticsMode;
  declare private _phaseChartMetric: PhaseChartMetric;
  declare private _search: string;
  declare private _ppfd: number;
  declare private _dliMode: DliCalcMode;
  declare private _targetDli: number;
  declare private _hours: number;
  declare private _airTemp: number;
  declare private _rh: number;
  declare private _leafOffset: number;
  declare private _nightTemp: number;
  declare private _roomTemp: number;
  declare private _roomRh: number;
  declare private _ecVal: number;
  declare private _tapEc: number;
  declare private _baseEc: number;
  declare private _mixLiters: number;
  declare private _calcDirty: boolean;
  declare private _liveTick: number;
  declare private _aiRev: number;
  declare private _tabLoadTick: number;
  declare private _aiSourcesOpen: boolean;
  declare private _aiCopied: boolean;
  declare private _checklistOpenOverride: boolean | null;
  declare private _highlightedRecId: string | null;

  constructor() {
    super();
    this._config = {};
    this._lang = "en";
    this._loadedLang = null;
    this._localeError = null;
    this._tab = "diagnostics";
    this._calcKind = "dli";
    this._handbookMode = "chapters";
    this._glossaryCategoryIdx = null;
    this._selectedTentIdx = 0;
    this._zoneId = "lower";
    this._symptomId = "n_def";
    this._genetics = "photoperiod";
    this._phaseChartMetric = "vpd";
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
    this._calcDirty = false;
    this._liveTick = 0;
    this._aiRev = 0;
    this._tabLoadTick = 0;
    this._aiSourcesOpen = false;
    this._aiCopied = false;
    this._checklistOpenOverride = null;
    this._highlightedRecId = null;
    this._restoreSessionState();
  }

  private _sessionStorageKey(): string {
    const scope = String(this._rawConfig.growbox || "").trim();
    return scope ? `${_SESSION_STATE_KEY}:${_normalizeKey(scope)}` : _SESSION_STATE_KEY;
  }

  private _restoreSessionState(): void {
    try {
      const storage = typeof window !== "undefined" ? window.sessionStorage : null;
      const raw = storage?.getItem?.(this._sessionStorageKey());
      if (!raw) return;
      const saved = JSON.parse(raw) as Record<string, unknown>;
      if (!saved || typeof saved !== "object") return;
      if (typeof saved.tab === "string" && _VALID_TABS.includes(saved.tab as FieldGuideTabKey)) {
        this._tab = saved.tab as FieldGuideTabKey;
        this._restoredTabFromSession = true;
      }
      if (
        typeof saved.calcKind === "string" &&
        VALID_CALC_KINDS.includes(saved.calcKind as CalculatorKey)
      ) {
        this._calcKind = saved.calcKind as CalculatorKey;
      }
      if (saved.handbookMode === "chapters" || saved.handbookMode === "glossary") {
        this._handbookMode = saved.handbookMode;
      }
      if (
        saved.glossaryCategoryIdx === null ||
        (typeof saved.glossaryCategoryIdx === "number" &&
          Number.isInteger(saved.glossaryCategoryIdx) &&
          saved.glossaryCategoryIdx >= 0)
      ) {
        this._glossaryCategoryIdx = saved.glossaryCategoryIdx;
      }
      if (
        typeof saved.selectedTentIdx === "number" &&
        Number.isInteger(saved.selectedTentIdx) &&
        saved.selectedTentIdx >= 0
      ) {
        this._selectedTentIdx = saved.selectedTentIdx;
      }
      if (typeof saved.zoneId === "string" && saved.zoneId) {
        this._zoneId = saved.zoneId;
      }
      if (typeof saved.symptomId === "string" && saved.symptomId) {
        this._symptomId = saved.symptomId;
      }
      if (typeof saved.search === "string") this._search = saved.search;
      if (
        saved.geneticsManual &&
        (saved.genetics === "photoperiod" || saved.genetics === "autoflower")
      ) {
        this._genetics = saved.genetics;
        this._geneticsManual = true;
      }
      if (saved.dliMode === "ppfd_to_dli" || saved.dliMode === "dli_to_ppfd") {
        this._dliMode = saved.dliMode;
      }
      if (
        saved.phaseChartMetric === "vpd" ||
        saved.phaseChartMetric === "temp" ||
        saved.phaseChartMetric === "rh" ||
        saved.phaseChartMetric === "dli"
      ) {
        this._phaseChartMetric = saved.phaseChartMetric;
      }
      if (typeof saved.calcDirty === "boolean") {
        this._calcDirty = saved.calcDirty;
      }
      if (this._calcDirty) {
        const clampedNum = (k: string, lo: number, hi: number, fallback: number): number => {
          const v = saved[k];
          return typeof v === "number" && Number.isFinite(v)
            ? Math.min(hi, Math.max(lo, v))
            : fallback;
        };
        this._ppfd = clampedNum("_ppfd", 100, 1400, this._ppfd);
        this._targetDli = clampedNum("_targetDli", 10, 60, this._targetDli);
        this._hours = clampedNum("_hours", 6, 24, this._hours);
        this._airTemp = clampedNum("_airTemp", 14, 34, this._airTemp);
        this._rh = clampedNum("_rh", 30, 85, this._rh);
        this._leafOffset = clampedNum("_leafOffset", -3, 1, this._leafOffset);
        this._nightTemp = clampedNum("_nightTemp", 14, 26, this._nightTemp);
        this._roomTemp = clampedNum("_roomTemp", 12, 30, this._roomTemp);
        this._roomRh = clampedNum("_roomRh", 25, 85, this._roomRh);
        this._ecVal = clampedNum("_ecVal", 0, 3.2, this._ecVal);
        this._tapEc = clampedNum("_tapEc", 0.1, 1.5, this._tapEc);
        this._baseEc = clampedNum("_baseEc", 0.05, 0.8, this._baseEc);
        this._mixLiters = clampedNum("_mixLiters", 1, 100, this._mixLiters);
      }
      if (saved.aiStateByTent && typeof saved.aiStateByTent === "object") {
        for (const [k, rawVal] of Object.entries(saved.aiStateByTent as Record<string, unknown>)) {
          if (rawVal && typeof rawVal === "object") {
            const v = rawVal as Record<string, unknown>;
            const validResult =
              v.result && typeof v.result === "object" && !Array.isArray(v.result)
                ? (v.result as AiAnalysisResult)
                : null;
            this._aiStateByTent[k] = {
              focus: typeof v.focus === "string" ? v.focus : "",
              busy: false,
              result: validResult,
              error: typeof v.error === "string" ? v.error : null,
              selectedSections: Array.isArray(v.selectedSections)
                ? v.selectedSections.filter((item): item is string => typeof item === "string")
                : null,
              photos: [],
            };
          }
        }
      }
    } catch {
      // Ignore storage access or malformed JSON errors in restricted environments.
    }
  }

  private _persistSessionState(): void {
    try {
      const storage = typeof window !== "undefined" ? window.sessionStorage : null;
      if (!storage?.setItem) return;
      // Exclude ephemeral base64 photo drafts so sessionStorage stays well below quota.
      const aiSafe: Record<
        string,
        {
          focus: string;
          result: AiAnalysisResult | null;
          error: string | null;
          selectedSections: string[] | null;
        }
      > = {};
      for (const [k, v] of Object.entries(this._aiStateByTent)) {
        aiSafe[k] = {
          focus: v.focus || "",
          result: v.result ?? null,
          error: v.error ?? null,
          selectedSections: v.selectedSections ? [...v.selectedSections] : null,
        };
      }
      const payload = {
        tab: this._tab,
        calcKind: this._calcKind,
        handbookMode: this._handbookMode,
        glossaryCategoryIdx: this._glossaryCategoryIdx,
        selectedTentIdx: this._selectedTentIdx,
        zoneId: this._zoneId,
        symptomId: this._symptomId,
        search: this._search,
        genetics: this._genetics,
        geneticsManual: this._geneticsManual,
        phaseChartMetric: this._phaseChartMetric,
        dliMode: this._dliMode,
        calcDirty: this._calcDirty,
        aiStateByTent: aiSafe,
        _ppfd: this._ppfd,
        _targetDli: this._targetDli,
        _hours: this._hours,
        _airTemp: this._airTemp,
        _rh: this._rh,
        _leafOffset: this._leafOffset,
        _nightTemp: this._nightTemp,
        _roomTemp: this._roomTemp,
        _roomRh: this._roomRh,
        _ecVal: this._ecVal,
        _tapEc: this._tapEc,
        _baseEc: this._baseEc,
        _mixLiters: this._mixLiters,
      };
      storage.setItem(this._sessionStorageKey(), JSON.stringify(payload));
    } catch {
      // Ignore storage quota or private-browsing exceptions.
    }
  }

  private _aiState(ctx: TentContext | null): TentAiState {
    const key = ctx?.entry_id || ctx?.name || "default";
    if (!this._aiStateByTent[key]) {
      this._aiStateByTent[key] = {
        focus: "",
        busy: false,
        result: null,
        error: null,
        selectedSections: null,
        photos: [],
      };
    }
    return this._aiStateByTent[key];
  }

  private _availableAiSections(ctx: TentContext): string[] {
    return Array.isArray(ctx.ai_sections) && ctx.ai_sections.length > 0
      ? ctx.ai_sections
      : ["live_climate", "statistics", "hardware"];
  }

  private _toggleAiSection(ctx: TentContext, sectionKey: string): void {
    const ai = this._aiState(ctx);
    const available = this._availableAiSections(ctx);
    const current = new Set(ai.selectedSections !== null ? ai.selectedSections : available);
    if (current.has(sectionKey)) {
      current.delete(sectionKey);
    } else {
      current.add(sectionKey);
    }
    const next = available.filter((sec) => current.has(sec));
    // Null means "use backend defaults (all sections)" so newly added sections stay enabled.
    ai.selectedSections = next.length === available.length ? null : next;
    this._persistSessionState();
    this._aiRev += 1;
  }

  private async _addAiPhotos(ctx: TentContext, files: FileList | File[]): Promise<void> {
    const ai = this._aiState(ctx);
    if (ai.busy || this._disconnected) return;
    const remaining = Math.max(0, AI_MAX_PHOTOS - ai.photos.length);
    if (remaining === 0) return;
    const list = Array.from(files).slice(0, remaining);
    const t = this._localeData()?.ui;
    const { resizeImageFileToJpegBase64 } = await import("../field_guide/image_resize.ts");
    if (this._disconnected || ai.busy) return;
    for (const file of list) {
      if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
      try {
        const prepared = await resizeImageFileToJpegBase64(file);
        // Re-check after async resize in case disconnect, AI run, or concurrent drops occurred.
        if (this._disconnected || ai.busy || ai.photos.length >= AI_MAX_PHOTOS) break;
        ai.photos.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          name: file.name || "photo.jpg",
          previewUrl: prepared.previewUrl,
          base64: prepared.base64,
          mimeType: prepared.mimeType,
        });
        ai.error = null;
      } catch (err) {
        if (this._disconnected) break;
        const msg = extractHaErrorMessage(err);
        ai.error = `${t?.ai_photo_error || "Could not attach photo:"} ${msg}`;
      }
    }
    if (!this._disconnected) {
      this._aiRev += 1;
    }
  }

  private _removeAiPhoto(ctx: TentContext, photoId: string): void {
    const ai = this._aiState(ctx);
    if (ai.busy) return;
    ai.photos = ai.photos.filter((p) => p.id !== photoId);
    this._aiRev += 1;
  }

  private _clearRecHighlight(): void {
    if (this._recHighlightTimer !== null) {
      clearTimeout(this._recHighlightTimer);
      this._recHighlightTimer = null;
    }
    this._highlightedRecId = null;
  }

  private _highlightRecommendation(elementId: string): void {
    this._clearRecHighlight();
    this._highlightedRecId = elementId;
    this._recHighlightTimer = setTimeout(() => {
      this._recHighlightTimer = null;
      if (!this._disconnected) {
        this._highlightedRecId = null;
      }
    }, 1800);
  }

  private _clearAiCopyState(): void {
    if (this._aiCopyTimer !== null) {
      clearTimeout(this._aiCopyTimer);
      this._aiCopyTimer = null;
    }
    this._aiCopied = false;
  }

  private _copyAiResult(ctx: TentContext): void {
    const text = this._aiState(ctx).result?.analysis?.trim();
    if (!text) return;
    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : null;
    if (clipboard && typeof clipboard.writeText === "function") {
      void clipboard.writeText(text).catch(() => {
        // Ignore clipboard permission errors in restricted contexts.
      });
    }
    this._clearAiCopyState();
    this._aiCopied = true;
    this._aiCopyTimer = setTimeout(() => {
      this._aiCopyTimer = null;
      if (!this._disconnected) {
        this._aiCopied = false;
      }
    }, 2000);
  }

  private _clearAiResult(ctx: TentContext): void {
    const ai = this._aiState(ctx);
    if (ai.busy) return;
    ai.result = null;
    ai.error = null;
    this._clearAiCopyState();
    this._persistSessionState();
    this._aiRev += 1;
  }

  private _resetAiSections(ctx: TentContext): void {
    const ai = this._aiState(ctx);
    if (ai.busy) return;
    ai.selectedSections = null;
    this._persistSessionState();
    this._aiRev += 1;
  }

  private _availableLocales(): string[] {
    if (
      Array.isArray(this._config.available_locales) &&
      this._config.available_locales.length > 0
    ) {
      return this._config.available_locales.map((code) => String(code).trim().toLowerCase());
    }
    return ["en", "de"];
  }

  private _normalizeLang(raw: string | null | undefined): string {
    const avail = this._availableLocales();
    const base = String(raw || "en")
      .trim()
      .toLowerCase()
      .replace("_", "-")
      .split("-")[0];
    return avail.includes(base) ? base : avail[0] || "en";
  }

  private _localeBaseUrl(): string {
    return String(this._config.locale_base_url || DEFAULT_LOCALE_BASE).replace(/\/+$/, "");
  }

  private _localeCacheKey(lang: string): string {
    return `${this._localeBaseUrl()}|${lang}`;
  }

  private _localeData(): FieldGuideLocale | null {
    return (
      _LOCALE_CACHE.get(this._localeCacheKey(this._lang)) ||
      (this._loadedLang ? _LOCALE_CACHE.get(this._localeCacheKey(this._loadedLang)) : null) ||
      _LOCALE_CACHE.get(this._localeCacheKey("en")) ||
      null
    );
  }

  private _ensureLocale(lang: string, forceRetry = false): void {
    const key = this._localeCacheKey(lang);
    if (_LOCALE_CACHE.has(key)) {
      this._loadedLang = lang;
      this._localeError = null;
      this._failedLocaleKeys.delete(key);
      return;
    }
    // Block repeated auto-fetches from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._failedLocaleKeys.has(key)) {
      return;
    }
    this._failedLocaleKeys.delete(key);
    let promise = _LOCALE_INFLIGHT.get(key);
    if (!promise) {
      const base = this._localeBaseUrl();
      const fetchJson = async (code: string): Promise<FieldGuideLocale> => {
        const url = `${base}/${encodeURIComponent(code)}.json${_VERSION_QUERY}`;
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`HTTP ${resp.status} (${code}.json)`);
        }
        return (await resp.json()) as FieldGuideLocale;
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
        if (this._disconnected) return;
        this._failedLocaleKeys.delete(key);
        if (this._lang === lang) {
          this._localeError = null;
          this._loadedLang = _LOCALE_CACHE.has(key) ? lang : "en";
        }
        this.requestUpdate();
      })
      .catch((err) => {
        this._failedLocaleKeys.add(key);
        if (this._disconnected || this._lang !== lang) return;
        this._localeError = extractHaErrorMessage(err);
        this.requestUpdate();
      });
  }

  private _needsConfigHydration(config: FieldGuideConfig): boolean {
    const hasTents = Array.isArray(config.tent_contexts) && config.tent_contexts.length > 0;
    const hasPhases = Array.isArray(config.phases) && config.phases.length > 0;
    return !hasTents && !hasPhases;
  }

  private _applyEffectiveConfig(config: FieldGuideConfig): void {
    this._config = config;
    const haLang = this._hass?.locale?.language || this._hass?.language;
    const effectiveLang = haLang || config.language;
    if (effectiveLang) {
      this._lang = this._normalizeLang(effectiveLang);
    }
    // Honor explicit YAML initial_tab, but let a restored session tab beat the "diagnostics"
    // stub default from getStubConfig() while ignoring backend-hydrated initial_tab values.
    if (
      config.initial_tab &&
      _VALID_TABS.includes(config.initial_tab) &&
      config.initial_tab === this._rawConfig.initial_tab &&
      (!this._restoredTabFromSession || config.initial_tab !== "diagnostics")
    ) {
      this._tab = config.initial_tab;
    }
    if (typeof config.growbox === "string" && config.growbox.trim()) {
      const target = _normalizeKey(config.growbox);
      const list = this._tentContexts();
      const idx = list.findIndex(
        (c) => c.entry_id === config.growbox || _normalizeKey(c.name || "") === target,
      );
      if (idx >= 0) {
        this._selectedTentIdx = idx;
      }
    }
    const activeCtx = this._activeTent();
    if (!this._geneticsManual) {
      const rawGen = activeCtx?.genetics || config.active_genetics;
      if (rawGen) {
        this._genetics = rawGen === "autoflower" ? "autoflower" : "photoperiod";
      }
    }
    if (!this._calcDirty) {
      this._syncLiveIntoCalculators();
    }
    this._ensureLocale(this._lang);
    void this._ensureTabModule(this._resolvedActiveTab());
  }

  private async _hydrateFromBackend(): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function" || this._hydrated) {
      return;
    }
    // Sequence token invalidates stale WS responses across setConfig() or disconnect cycles.
    const seq = ++this._hydrateSeq;
    this._hydrating = true;
    try {
      const wsMsg: Record<string, unknown> = {
        type: "kraut_control/field_guide_config",
      };
      const userLang =
        this._rawConfig.language || this._hass.locale?.language || this._hass.language;
      if (typeof userLang === "string" && userLang.trim()) {
        wsMsg.language = userLang.trim();
      }
      if (this._rawConfig.growbox) {
        wsMsg.growbox = this._rawConfig.growbox;
      }
      const hydrated = await this._hass.callWS<FieldGuideConfig>(wsMsg);
      if (seq !== this._hydrateSeq || this._disconnected) return;
      this._hydrated = true;
      this._hydrateFailed = false;
      if (hydrated && typeof hydrated === "object") {
        // Explicit YAML fields override hydrated backend defaults; omitted fields fall back.
        const merged: FieldGuideConfig = {
          ...hydrated,
          ...this._rawConfig,
          phases: this._rawConfig.phases ?? hydrated.phases,
          substrates: this._rawConfig.substrates ?? hydrated.substrates,
          tent_contexts: this._rawConfig.tent_contexts ?? hydrated.tent_contexts,
          setup_advisor: this._rawConfig.setup_advisor ?? hydrated.setup_advisor,
          active_entries: this._rawConfig.active_entries ?? hydrated.active_entries,
          live_telemetry: this._rawConfig.live_telemetry ?? hydrated.live_telemetry,
        };
        this._applyEffectiveConfig(merged);
        this._lastLiveSig = this._computeLiveSignature(this._hass);
      }
    } catch {
      if (seq !== this._hydrateSeq || this._disconnected) return;
      // Fall back cleanly to built-in offline FALLBACK_PHASES/FALLBACK_SUBSTRATES,
      // while allowing a retry on next connectedCallback() or setConfig().
      this._hydrateFailed = true;
    } finally {
      if (seq === this._hydrateSeq) {
        this._hydrating = false;
      }
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._disconnected = false;
    if (!this._hydrated && this._hass && !this._hydrating) {
      this._hydrateFailed = false;
      void this._hydrateFromBackend();
    }
  }

  override disconnectedCallback(): void {
    this._disconnected = true;
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._tabResizeObserver?.disconnect();
    this._tabResizeObserver = null;
    this._observedTabBar = null;
    this._symResizeObserver?.disconnect();
    this._symResizeObserver = null;
    this._observedSymList = null;
    this._catResizeObserver?.disconnect();
    this._catResizeObserver = null;
    this._observedCatStrip = null;
    this._clearAiCopyState();
    this._clearRecHighlight();
    super.disconnectedCallback();
  }

  setConfig(config: FieldGuideConfig): void {
    const prevScope = String(this._rawConfig.growbox || "").trim();
    this._rawConfig = config || {};
    if (String(this._rawConfig.growbox || "").trim() !== prevScope) {
      this._restoredTabFromSession = false;
      this._restoreSessionState();
    }
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._hydrateFailed = false;
    this._hydrated = !this._needsConfigHydration(this._rawConfig);
    this._applyEffectiveConfig(this._rawConfig);
    if (!this._hydrated && this._hass) {
      void this._hydrateFromBackend();
    }
  }

  // Flat signature of only card-relevant entities so set hass skips unrelated HA state ticks.
  private _computeLiveSignature(hass: HomeAssistant | null): string {
    if (!hass?.states) return "";
    const parts: string[] = [];
    for (const ctx of this._tentContexts()) {
      const e = ctx.entities;
      if (!e) continue;
      const ids: Array<string | null | undefined> = [
        e.status,
        e.phase,
        e.temp,
        e.rh,
        e.vpd,
        e.dp_spread,
        e.condensation_risk,
        e.dli,
        e.ppfd,
        e.drying_eq,
        e.room_temp,
        e.room_rh,
      ];
      for (const z of e.zones || []) {
        ids.push(z.vwc, z.ec, z.ph, z.water_temp);
      }
      for (const j of e.jars || []) {
        ids.push(j.rh);
      }
      for (const eid of ids) {
        if (!eid) continue;
        const st = hass.states[eid];
        const lights = eid === e.status ? String(st?.attributes?.is_lights_on ?? "") : "";
        parts.push(`${eid}=${st?.state ?? ""}:${lights}`);
      }
    }
    return parts.join("|");
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) {
      this._hydrateSeq += 1;
      this._hydrating = false;
      this._lastLiveSig = "";
      return;
    }
    // Skip retries on every hass tick after a failed WS hydration; reconnect/setConfig resets it.
    if (!this._hydrated && !this._hydrateFailed && !this._hydrating && !this._disconnected) {
      void this._hydrateFromBackend();
    }
    const raw = hass.locale?.language || hass.language;
    if (raw) {
      const detected = this._normalizeLang(raw);
      if (detected !== this._lang) {
        this._lang = detected;
        if (!this._calcDirty) {
          this._syncLiveIntoCalculators();
        }
        this._ensureLocale(this._lang);
        this._lastLiveSig = this._computeLiveSignature(hass);
        return;
      }
    }
    const nextSig = this._computeLiveSignature(hass);
    if (nextSig !== this._lastLiveSig) {
      this._lastLiveSig = nextSig;
      if (!this._calcDirty) {
        this._syncLiveIntoCalculators();
      }
      this._liveTick += 1;
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 7;
  }

  getGridOptions(): { columns: string; rows: string; min_columns: number } {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  private _tentContexts(): TentContext[] {
    return Array.isArray(this._config.tent_contexts) ? this._config.tent_contexts : [];
  }

  private _activeTent(): TentContext | null {
    const list = this._tentContexts();
    if (!list.length) return null;
    const idx =
      this._selectedTentIdx >= list.length || this._selectedTentIdx < 0 ? 0 : this._selectedTentIdx;
    return list[idx];
  }

  private _readLive(ctx: TentContext | null): LiveTentReading | null {
    return readLiveTent(ctx, this._hass);
  }

  private _docsUrl(file: string): string {
    const loc = this._localeData();
    const docsLang = loc?.docs_lang || this._lang;
    const rawBase = String(this._config.docs_base_url || DEFAULT_DOCS_BASE).replace(/\/+$/, "");
    // Restrict custom docs_base_url to http(s) to block javascript:/data: injection from YAML.
    const base = /^https?:\/\//i.test(rawBase) ? rawBase : DEFAULT_DOCS_BASE;
    return `${base}/${docsLang}/${file}`;
  }

  private _phases(): readonly PhaseReference[] {
    return Array.isArray(this._config.phases) && this._config.phases.length > 0
      ? this._config.phases
      : FALLBACK_PHASES;
  }

  private _substrates(): readonly SubstrateReference[] {
    return Array.isArray(this._config.substrates) && this._config.substrates.length > 0
      ? this._config.substrates
      : FALLBACK_SUBSTRATES;
  }

  private _calcInputs(): CalculatorInputs {
    return {
      dliMode: this._dliMode,
      ppfd: this._ppfd,
      targetDli: this._targetDli,
      hours: this._hours,
      airTemp: this._airTemp,
      rh: this._rh,
      leafOffset: this._leafOffset,
      nightTemp: this._nightTemp,
      roomTemp: this._roomTemp,
      roomRh: this._roomRh,
      ecVal: this._ecVal,
      tapEc: this._tapEc,
      baseEc: this._baseEc,
      mixLiters: this._mixLiters,
    };
  }

  private _allLiveEntries(): LiveEntryChartPoint[] {
    return this._tentContexts().map((ctx) => ({
      name: ctx.name,
      phase: ctx.phase,
      live: this._readLive(ctx),
    }));
  }

  private _allLiveZones(): LiveZoneReading[] {
    const contexts = this._tentContexts();
    const multi = contexts.length >= 2;
    const out: LiveZoneReading[] = [];
    for (const ctx of contexts) {
      const live = this._readLive(ctx);
      for (const z of live?.zones || []) {
        out.push({
          ...z,
          label: multi && ctx.name ? `${ctx.name} · ${z.name}` : z.name,
        });
      }
    }
    return out;
  }

  private _hasReadableLiveValues(activeCtx: TentContext | null): boolean {
    const live = activeCtx ? this._readLive(activeCtx) : null;
    const fallback = this._config.live_telemetry || {};
    const candidates = [
      live?.temp ?? fallback.air_temp_c,
      live?.rh ?? fallback.rh_pct,
      live?.ppfd ?? fallback.ppfd,
      live?.roomTemp ?? fallback.room_temp_c,
      live?.roomRh ?? fallback.room_rh_pct,
    ];
    return candidates.some((val) => typeof val === "number" && Number.isFinite(val));
  }

  private _hasAiTask(): boolean {
    return this._tentContexts().some((c) => Boolean(c.ai_task_entity && c.entities?.status));
  }

  private _hasSetupAdvisor(): boolean {
    return Array.isArray(this._config.setup_advisor) && this._config.setup_advisor.length > 0;
  }

  private _tabKeys(): FieldGuideTabKey[] {
    const keys: FieldGuideTabKey[] = ["diagnostics"];
    if (this._hasAiTask()) keys.push("ai_check");
    keys.push("calculators", "targets");
    if (this._hasSetupAdvisor()) keys.push("setup");
    keys.push("chapters");
    return keys;
  }

  private _resolvedActiveTab(): FieldGuideTabKey {
    const tabKeys = this._tabKeys();
    return tabKeys.includes(this._tab) ? this._tab : "diagnostics";
  }

  private _ensureTabModule<K extends FieldGuideTabKey>(
    tab: K,
    forceRetry = false,
  ): Promise<FieldGuideTabModuleMap[K] | null> {
    const cached = _TAB_MODULE_CACHE[tab];
    if (cached) {
      this._tabErrors.delete(tab);
      return Promise.resolve(cached);
    }
    // Block repeated auto-imports from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._tabErrors.has(tab)) {
      return Promise.resolve(null);
    }
    if (this._tabErrors.delete(tab) && !this._disconnected) {
      this._tabLoadTick += 1;
    }
    let pending = _TAB_MODULE_INFLIGHT.get(tab) as Promise<FieldGuideTabModuleMap[K]> | undefined;
    if (!pending) {
      const loader = KrautControlFieldGuideCard._tabLoaders[tab];
      pending = Promise.resolve()
        .then(() => loader())
        .then((mod) => {
          _TAB_MODULE_CACHE[tab] = mod;
          return mod;
        })
        .finally(() => {
          _TAB_MODULE_INFLIGHT.delete(tab);
        });
      _TAB_MODULE_INFLIGHT.set(tab, pending);
    }
    return pending
      .then((mod) => {
        this._tabErrors.delete(tab);
        if (!this._disconnected) {
          this._tabLoadTick += 1;
        }
        return mod;
      })
      .catch((err: unknown) => {
        this._tabErrors.set(tab, extractHaErrorMessage(err));
        if (!this._disconnected) {
          this._tabLoadTick += 1;
        }
        return null;
      });
  }

  private _activeSymptom(loc: FieldGuideLocale): TriageSymptom | null {
    const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
    const zone = zones.find((z) => z.id === this._zoneId) || zones[0];
    if (!zone) return null;
    const syms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
    return syms.find((s) => s.id === this._symptomId) || syms[0] || null;
  }

  private _askAiAboutSymptom(symptom: TriageSymptom): void {
    const ctx = this._activeTent();
    const loc = this._localeData();
    if (!ctx || !loc) return;
    this._aiState(ctx).focus = buildSymptomPromptText(symptom, loc.ui);
    this._tab = "ai_check";
    this._persistSessionState();
    this._aiRev += 1;
    void this._ensureTabModule("ai_check")
      .then(() => this.updateComplete)
      .then(() => {
        if (this._disconnected || this._tab !== "ai_check") return;
        const input = this.shadowRoot?.getElementById("in-ai-focus");
        if (input && typeof input.focus === "function") {
          input.focus();
        }
      });
  }

  private _syncLiveIntoCalculators(): boolean {
    const ctx = this._activeTent();
    const live = ctx ? this._readLive(ctx) : null;
    const fallback = this._config.live_telemetry || {};
    const clamp = (v: number, lo: number, hi: number, step: number): number => {
      const snapped = Math.round(v / step) * step;
      return Math.min(hi, Math.max(lo, Number(snapped.toFixed(2))));
    };
    let changed = false;
    const apply = (
      current: number,
      raw: number | null | undefined,
      lo: number,
      hi: number,
      step: number,
      setter: (v: number) => void,
    ): void => {
      if (typeof raw !== "number" || !Number.isFinite(raw)) return;
      const clamped = clamp(raw, lo, hi, step);
      if (current !== clamped) {
        setter(clamped);
        changed = true;
      }
    };

    apply(this._airTemp, live?.temp ?? fallback.air_temp_c, 14, 34, 0.5, (v) => {
      this._airTemp = v;
    });
    apply(this._rh, live?.rh ?? fallback.rh_pct, 30, 85, 1, (v) => {
      this._rh = v;
    });
    apply(this._leafOffset, live?.leafOffset ?? fallback.leaf_offset_c, -3, 1, 0.5, (v) => {
      this._leafOffset = v;
    });
    apply(this._ppfd, live?.ppfd ?? fallback.ppfd, 100, 1400, 10, (v) => {
      this._ppfd = v;
    });
    apply(this._hours, live?.hoursOn ?? fallback.hours_on, 6, 24, 1, (v) => {
      this._hours = v;
    });
    apply(this._roomTemp, live?.roomTemp ?? fallback.room_temp_c, 12, 30, 0.5, (v) => {
      this._roomTemp = v;
    });
    apply(this._roomRh, live?.roomRh ?? fallback.room_rh_pct, 25, 85, 1, (v) => {
      this._roomRh = v;
    });
    return changed;
  }

  private _resetCalculatorsToLive(): void {
    this._calcDirty = false;
    this._syncLiveIntoCalculators();
    this._persistSessionState();
  }

  private _setCalcSliderValue(key: CalcSliderKey, value: number): void {
    switch (key) {
      case "ppfd":
        this._ppfd = value;
        break;
      case "targetDli":
        this._targetDli = value;
        break;
      case "hours":
        this._hours = value;
        break;
      case "airTemp":
        this._airTemp = value;
        break;
      case "rh":
        this._rh = value;
        break;
      case "leafOffset":
        this._leafOffset = value;
        break;
      case "nightTemp":
        this._nightTemp = value;
        break;
      case "roomTemp":
        this._roomTemp = value;
        break;
      case "roomRh":
        this._roomRh = value;
        break;
      case "ecVal":
        this._ecVal = value;
        break;
      case "tapEc":
        this._tapEc = value;
        break;
      case "baseEc":
        this._baseEc = value;
        break;
      case "mixLiters":
        this._mixLiters = value;
        break;
    }
    this._calcDirty = true;
    this._persistSessionState();
  }

  async _runAiCheck(): Promise<void> {
    const ctx = this._activeTent();
    if (!ctx?.entities?.status || !this._hass) return;
    const ai = this._aiState(ctx);
    if (ai.busy) return;
    this._aiSourcesOpen = false;
    this._clearAiCopyState();
    const photosToUpload = [...ai.photos];
    const uploadedPhotoIds = new Set(photosToUpload.map((p) => p.id));
    ai.busy = true;
    ai.error = null;
    this._aiRev += 1;
    try {
      const { runGrowboxAiAnalysis } = await import("../field_guide/ai_client.ts");
      if (this._disconnected) return;
      ai.result = await runGrowboxAiAnalysis(this._hass, {
        statusEntityId: ctx.entities.status,
        focus: ai.focus,
        selectedSections: ai.selectedSections,
        availableSections: this._availableAiSections(ctx),
        photos: photosToUpload,
      });
      // Remove only the photos submitted in this run; retain drafts on error for easy retry.
      ai.photos = ai.photos.filter((p) => !uploadedPhotoIds.has(p.id));
    } catch (err) {
      ai.error = extractHaErrorMessage(err);
    } finally {
      ai.busy = false;
      this._persistSessionState();
      this._aiRev += 1;
    }
  }

  private _onTabKeydown(ev: KeyboardEvent): void {
    const target = ev.currentTarget as HTMLButtonElement | null;
    const keyAttr = target?.getAttribute("data-tab") as FieldGuideTabKey | null;
    if (!keyAttr) return;
    const keys = this._tabKeys();
    const idx = keys.indexOf(keyAttr);
    if (idx < 0) return;
    let nextIdx = -1;
    if (ev.key === "ArrowRight") nextIdx = (idx + 1) % keys.length;
    else if (ev.key === "ArrowLeft") nextIdx = (idx - 1 + keys.length) % keys.length;
    else if (ev.key === "Home") nextIdx = 0;
    else if (ev.key === "End") nextIdx = keys.length - 1;
    if (nextIdx < 0) return;
    ev.preventDefault();
    const nextTab = keys[nextIdx];
    this._tab = nextTab;
    this._aiSourcesOpen = false;
    this._clearAiCopyState();
    this._persistSessionState();
    void this.updateComplete.then(() => {
      const btn = this.shadowRoot?.getElementById(`tab-${nextTab}`);
      if (btn instanceof HTMLElement) btn.focus();
    });
  }

  private _onTentSelectChange(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    if (!sel) return;
    const idx = Number(sel.value);
    if (!Number.isInteger(idx) || idx < 0) return;
    this._selectedTentIdx = idx;
    this._calcDirty = false;
    this._aiSourcesOpen = false;
    this._checklistOpenOverride = null;
    this._clearAiCopyState();
    this._clearRecHighlight();
    const nextCtx = this._activeTent();
    if (!this._geneticsManual && nextCtx?.genetics) {
      this._genetics = nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
    }
    this._syncLiveIntoCalculators();
    this._persistSessionState();
  }

  protected override willUpdate(): void {
    const list = this._tentContexts();
    if (list.length > 0 && (this._selectedTentIdx >= list.length || this._selectedTentIdx < 0)) {
      this._selectedTentIdx = 0;
    }
    const activeTab = this._resolvedActiveTab();
    void this._ensureTabModule(activeTab);
    const loc = this._localeData();
    if (!loc) {
      this._ensureLocale(this._lang);
      return;
    }
    const zones = loc.triage_zones || [];
    if (zones.length > 0) {
      const zone = zones.find((z) => z.id === this._zoneId) || zones[0];
      if (zone.id !== this._zoneId) {
        this._zoneId = zone.id;
      }
      const syms = zone.symptoms || [];
      if (syms.length > 0 && !syms.some((s) => s.id === this._symptomId)) {
        this._symptomId = syms[0].id;
      }
    }
    if (this._tab === "calculators" && !this._calcDirty) {
      this._syncLiveIntoCalculators();
    }
  }

  private _updateTabScrollHints(): void {
    const wrap = this.shadowRoot?.querySelector<HTMLElement>(".fg-tab-bar-wrap");
    const bar = this.shadowRoot?.querySelector<HTMLElement>(".tab-bar");
    if (!wrap || !bar) return;
    const maxScroll = Math.max(0, bar.scrollWidth - bar.clientWidth);
    wrap.classList.toggle("can-scroll-left", bar.scrollLeft > 2);
    wrap.classList.toggle("can-scroll-right", maxScroll > 2 && bar.scrollLeft < maxScroll - 2);
  }

  private _scrollTabBarBy(direction: -1 | 1): void {
    const bar = this.shadowRoot?.querySelector<HTMLElement>(".tab-bar");
    if (!bar) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const step = Math.max(140, Math.round(bar.clientWidth * 0.65));
    if (typeof bar.scrollBy === "function") {
      bar.scrollBy({ left: direction * step, behavior: reduced ? "auto" : "smooth" });
    } else {
      bar.scrollLeft += direction * step;
    }
    this._updateTabScrollHints();
  }

  private _scrollActiveTabIntoView(): void {
    const btn = this.shadowRoot?.getElementById(`tab-${this._tab}`);
    if (!btn || typeof btn.scrollIntoView !== "function") return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    btn.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      inline: "nearest",
      block: "nearest",
    });
  }

  private _updateSymScrollHints(): void {
    const wrap = this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-strip-wrap");
    const list = this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-list");
    if (!wrap || !list) return;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    wrap.classList.toggle("can-scroll-left", maxScroll > 2 && list.scrollLeft > 2);
    wrap.classList.toggle("can-scroll-right", maxScroll > 2 && list.scrollLeft < maxScroll - 2);
  }

  private _scrollSymListBy(direction: -1 | 1): void {
    const list = this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-list");
    if (!list) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const step = Math.max(180, Math.round(list.clientWidth * 0.75));
    if (typeof list.scrollBy === "function") {
      list.scrollBy({ left: direction * step, behavior: reduced ? "auto" : "smooth" });
    } else {
      list.scrollLeft += direction * step;
    }
    this._updateSymScrollHints();
  }

  private _scrollActiveSymIntoView(): void {
    const list = this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-list");
    if (!list || list.scrollWidth <= list.clientWidth + 2) return;
    const btn = list.querySelector<HTMLElement>(".diag-sym-item.active");
    if (!btn || typeof btn.scrollIntoView !== "function") return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    btn.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      inline: "center",
      block: "nearest",
    });
  }

  private _updateCatScrollHints(): void {
    const wrap = this.shadowRoot?.querySelector<HTMLElement>(".hb-cat-strip-wrap");
    const list = this.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills");
    if (!wrap || !list) return;
    const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
    wrap.classList.toggle("can-scroll-left", maxScroll > 2 && list.scrollLeft > 2);
    wrap.classList.toggle("can-scroll-right", maxScroll > 2 && list.scrollLeft < maxScroll - 2);
  }

  private _scrollCatStripBy(direction: -1 | 1): void {
    const list = this.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills");
    if (!list) return;
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const step = Math.max(160, Math.round(list.clientWidth * 0.72));
    if (typeof list.scrollBy === "function") {
      list.scrollBy({ left: direction * step, behavior: reduced ? "auto" : "smooth" });
    } else {
      list.scrollLeft += direction * step;
    }
    this._updateCatScrollHints();
  }

  private _scrollActiveCatIntoView(): void {
    const list = this.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills");
    if (!list || list.scrollWidth <= list.clientWidth + 2) return;
    const btn = list.querySelector<HTMLElement>(".hb-cat-chip.is-active");
    if (!btn) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (btnRect.width > 0 && listRect.width > 0) {
      const btnCenter = btnRect.left - listRect.left + list.scrollLeft + btnRect.width / 2;
      const maxScroll = Math.max(0, list.scrollWidth - list.clientWidth);
      list.scrollLeft = Math.max(0, Math.min(maxScroll, btnCenter - list.clientWidth / 2));
      this._updateCatScrollHints();
      return;
    }
    if (typeof btn.scrollIntoView === "function") {
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      btn.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        inline: "center",
        block: "nearest",
      });
    }
  }

  protected override updated(changed: Map<string, unknown>): void {
    const bar = this.shadowRoot?.querySelector<HTMLElement>(".tab-bar") ?? null;
    if (bar !== this._observedTabBar) {
      this._tabResizeObserver?.disconnect();
      this._observedTabBar = bar;
      if (bar && typeof ResizeObserver === "function") {
        this._tabResizeObserver = new ResizeObserver(() => this._updateTabScrollHints());
        this._tabResizeObserver.observe(bar);
      }
    }
    this._updateTabScrollHints();
    if (changed.has("_tab")) {
      this._scrollActiveTabIntoView();
    }

    const symList = this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-list") ?? null;
    if (symList !== this._observedSymList) {
      this._symResizeObserver?.disconnect();
      this._observedSymList = symList;
      if (symList && typeof ResizeObserver === "function") {
        this._symResizeObserver = new ResizeObserver(() => this._updateSymScrollHints());
        this._symResizeObserver.observe(symList);
      }
    }
    this._updateSymScrollHints();
    if (changed.has("_zoneId") || changed.has("_symptomId") || changed.has("_tabLoadTick")) {
      this._scrollActiveSymIntoView();
    }

    const catStrip = this.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills") ?? null;
    if (catStrip !== this._observedCatStrip) {
      this._catResizeObserver?.disconnect();
      this._observedCatStrip = catStrip;
      if (catStrip && typeof ResizeObserver === "function") {
        this._catResizeObserver = new ResizeObserver(() => this._updateCatScrollHints());
        this._catResizeObserver.observe(catStrip);
      }
    }
    this._updateCatScrollHints();
    if (
      changed.has("_glossaryCategoryIdx") ||
      changed.has("_handbookMode") ||
      changed.has("_tab") ||
      changed.has("_tabLoadTick")
    ) {
      this._scrollActiveCatIntoView();
    }
    if (
      this._tab === "targets" &&
      (changed.has("_tab") ||
        changed.has("_tabLoadTick") ||
        changed.has("_loadedLang") ||
        changed.has("_selectedTentIdx") ||
        changed.has("_phaseChartMetric"))
    ) {
      this._centerActivePhaseChart();
    }
  }

  private _centerActivePhaseChart(): void {
    const scroller = this.shadowRoot?.querySelector<HTMLElement>(".targets-chart-scroll");
    if (!scroller || scroller.scrollWidth <= scroller.clientWidth + 2) return;
    const col =
      scroller.querySelector<SVGGraphicsElement>('[data-selected-phase-col="true"]') ||
      scroller.querySelector<SVGGraphicsElement>('[data-active-phase-col="true"]');
    if (!col) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const colRect = col.getBoundingClientRect();
    if (colRect.width <= 0) return;
    const colCenterInScroller =
      colRect.left - scrollerRect.left + scroller.scrollLeft + colRect.width / 2;
    const targetLeft = Math.max(
      0,
      Math.min(
        scroller.scrollWidth - scroller.clientWidth,
        colCenterInScroller - scroller.clientWidth / 2,
      ),
    );
    scroller.scrollLeft = targetLeft;
  }

  protected override render(): TemplateResult {
    // Reference reactive counters so Lit tracks AI/live/lazy-tab state changes.
    void this._liveTick;
    void this._aiRev;
    void this._tabLoadTick;

    const loc = this._localeData();
    if (!loc) {
      const pre = this._lang === "de" ? _PRE_LOCALE_TEXT.de : _PRE_LOCALE_TEXT.en;
      if (this._localeError) {
        return html`
          <ha-card>
            <div class="kc-error-box" role="alert">
              <span class="kc-error-msg">
                <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                <span>${pre.loadError} (${this._localeError}).</span>
              </span>
              <button
                type="button"
                class="kc-retry-btn"
                @click=${() => this._ensureLocale(this._lang, true)}
              >
                <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                <span>${pre.retry}</span>
              </button>
            </div>
          </ha-card>
        `;
      }
      return html`
        <ha-card>
          <div
            class="kc-skeleton fg-skeleton"
            role="status"
            aria-busy="true"
            aria-label=${pre.loading}
          >
            <div class="kc-skel-row">
              <div class="kc-skel-box" style="width:172px;height:20px"></div>
              <div class="kc-skel-box" style="width:128px;height:34px"></div>
            </div>
            <div class="fg-skel-tabs">
              <div class="kc-skel-box" style="width:86px;height:24px"></div>
              <div class="kc-skel-box" style="width:82px;height:24px"></div>
              <div class="kc-skel-box" style="width:80px;height:24px"></div>
              <div class="kc-skel-box" style="width:88px;height:24px"></div>
            </div>
            <div class="kc-skel-box" style="width:42%;height:14px"></div>
            <div class="kc-skel-box fg-skel-panel"></div>
          </div>
        </ha-card>
      `;
    }

    const lang = this._lang;
    const pre = lang === "de" ? _PRE_LOCALE_TEXT.de : _PRE_LOCALE_TEXT.en;
    const t = loc.ui;
    const tabKeys = this._tabKeys();
    const activeTab: FieldGuideTabKey = tabKeys.includes(this._tab) ? this._tab : "diagnostics";
    const activeCtx = this._activeTent();
    const live = this._readLive(activeCtx);

    let bodyTpl: TemplateResult | typeof nothing = nothing;
    const tabError = this._tabErrors.get(activeTab);
    if (tabError) {
      bodyTpl = html`
        <div class="kc-error-box fg-tab-error" role="alert">
          <span class="kc-error-msg">
            <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
            <span>${pre.tabLoadError} (${tabError}).</span>
          </span>
          <button
            type="button"
            class="kc-retry-btn"
            @click=${() => void this._ensureTabModule(activeTab, true)}
          >
            <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
            <span>${pre.retry}</span>
          </button>
        </div>
      `;
    } else if (!_TAB_MODULE_CACHE[activeTab]) {
      bodyTpl = html`
        <div
          class="kc-skeleton fg-tab-skeleton"
          role="status"
          aria-busy="true"
          aria-label=${pre.tabLoading}
        >
          <div class="kc-skel-box" style="width:42%;height:14px"></div>
          <div class="kc-skel-box fg-skel-panel"></div>
        </div>
      `;
    } else if (activeTab === "diagnostics" && _TAB_MODULE_CACHE.diagnostics) {
      const mod = _TAB_MODULE_CACHE.diagnostics;
      const canAskAi = Boolean(activeCtx?.ai_task_entity && activeCtx.entities?.status);
      const diag = mod.renderDiagnosticsTab({
        loc,
        zoneId: this._zoneId,
        symptomId: this._symptomId,
        docsUrl: (file) => this._docsUrl(file),
        activeCtx,
        live,
        canAskAi,
        scrollLabels: {
          left: pre.scrollSymLeft,
          right: pre.scrollSymRight,
        },
        callbacks: {
          onSelectZone: (zId, firstSym) => {
            this._zoneId = zId;
            this._symptomId = firstSym;
            this._persistSessionState();
          },
          onSelectSymptom: (symId) => {
            this._symptomId = symId;
            this._persistSessionState();
          },
          onAskAiAboutSymptom: (symptom) => {
            this._askAiAboutSymptom(symptom);
          },
          onOpenEntity: (entityId) => {
            dispatchMoreInfo(this, entityId);
          },
          onScrollSymptoms: (direction) => {
            this._scrollSymListBy(direction);
          },
          onSymptomScroll: () => {
            this._updateSymScrollHints();
          },
        },
      });
      bodyTpl = diag.template;
    } else if (activeTab === "ai_check" && _TAB_MODULE_CACHE.ai_check) {
      const mod = _TAB_MODULE_CACHE.ai_check;
      bodyTpl = mod.renderAiCheckTab({
        loc,
        activeCtx,
        aiState: activeCtx ? this._aiState(activeCtx) : null,
        activeSymptom: this._activeSymptom(loc),
        sourcesOpen: this._aiSourcesOpen,
        copied: this._aiCopied,
        callbacks: {
          onAiFocusInput: (val) => {
            const ctx = this._activeTent();
            if (ctx) {
              this._aiState(ctx).focus = val;
              this._persistSessionState();
              this._aiRev += 1;
            }
          },
          onSelectAiPrompt: (promptText) => {
            const ctx = this._activeTent();
            if (ctx) {
              const ai = this._aiState(ctx);
              if (ai.busy) return;
              const isSame = ai.focus.trim() === promptText.trim();
              ai.focus = isSame ? "" : promptText;
              this._persistSessionState();
              this._aiRev += 1;
              if (!isSame) {
                void this.updateComplete.then(() => {
                  const input = this.shadowRoot?.getElementById("in-ai-focus");
                  if (input && typeof input.focus === "function") {
                    input.focus();
                  }
                });
              }
            }
          },
          onClearAiFocus: () => {
            const ctx = this._activeTent();
            if (ctx) {
              const ai = this._aiState(ctx);
              if (ai.busy) return;
              ai.focus = "";
              this._persistSessionState();
              this._aiRev += 1;
              void this.updateComplete.then(() => {
                const input = this.shadowRoot?.getElementById("in-ai-focus");
                if (input && typeof input.focus === "function") {
                  input.focus();
                }
              });
            }
          },
          onToggleAiSourcesOpen: () => {
            this._aiSourcesOpen = !this._aiSourcesOpen;
          },
          onCloseAiSources: () => {
            this._aiSourcesOpen = false;
            void this.updateComplete.then(() => {
              const btn = this.shadowRoot?.getElementById("btn-ai-sources");
              if (btn instanceof HTMLElement) btn.focus();
            });
          },
          onToggleAiSection: (sectionKey) => {
            const ctx = this._activeTent();
            if (ctx) {
              this._toggleAiSection(ctx, sectionKey);
            }
          },
          onResetAiSections: () => {
            const ctx = this._activeTent();
            if (ctx) {
              this._resetAiSections(ctx);
            }
          },
          onAddAiPhotos: (files) => {
            const ctx = this._activeTent();
            if (ctx) {
              void this._addAiPhotos(ctx, files);
            }
          },
          onRemoveAiPhoto: (photoId) => {
            const ctx = this._activeTent();
            if (ctx) {
              this._removeAiPhoto(ctx, photoId);
            }
          },
          onRunAiCheck: () => {
            void this._runAiCheck();
          },
          onCopyAiResult: () => {
            const ctx = this._activeTent();
            if (ctx) {
              this._copyAiResult(ctx);
            }
          },
          onClearAiResult: () => {
            const ctx = this._activeTent();
            if (ctx) {
              this._clearAiResult(ctx);
            }
          },
        },
      });
    } else if (activeTab === "calculators" && _TAB_MODULE_CACHE.calculators) {
      const mod = _TAB_MODULE_CACHE.calculators;
      bodyTpl = mod.renderCalculatorsTab({
        loc,
        calcKind: this._calcKind,
        inputs: this._calcInputs(),
        activeCtx,
        hasLive: this._hasReadableLiveValues(activeCtx),
        calcDirty: this._calcDirty,
        live,
        callbacks: {
          onSelectCalcKind: (kind) => {
            this._calcKind = kind;
            this._persistSessionState();
          },
          onSliderInput: (key, value) => this._setCalcSliderValue(key, value),
          onSelectDliMode: (mode) => {
            this._dliMode = mode;
            this._persistSessionState();
          },
          onSelectHoursPreset: (hrs) => {
            this._hours = hrs;
            this._calcDirty = true;
            this._persistSessionState();
          },
          onResetLive: () => this._resetCalculatorsToLive(),
          onEditDayBasis: () => {
            this._calcKind = "vpd";
            this._persistSessionState();
            void this.updateComplete.then(() => {
              const input = this.shadowRoot?.getElementById("in-air-temp");
              if (input && typeof input.focus === "function") {
                input.focus();
              }
            });
          },
        },
      });
    } else if (activeTab === "targets" && _TAB_MODULE_CACHE.targets) {
      const mod = _TAB_MODULE_CACHE.targets;
      const effectivePhase = activeCtx?.phase || this._config.active_phase || null;
      const defaultChecklistOpen = effectivePhase === "drying" || effectivePhase === "curing";
      bodyTpl = mod.renderTargetsTab({
        loc,
        lang,
        config: this._config,
        genetics: this._genetics,
        phaseMetric: this._phaseChartMetric,
        phases: this._phases(),
        substrates: this._substrates(),
        activeCtx,
        live,
        liveEntries: this._allLiveEntries(),
        allLiveZones: this._allLiveZones(),
        checklistOpen: this._checklistOpenOverride ?? defaultChecklistOpen,
        callbacks: {
          onSelectPhaseMetric: (metric) => {
            this._phaseChartMetric = metric;
            this._persistSessionState();
          },
          onSelectGenetics: (gen) => {
            this._genetics = gen;
            this._geneticsManual = true;
            this._persistSessionState();
          },
          onOpenEntity: (entityId) => {
            dispatchMoreInfo(this, entityId);
          },
          onToggleChecklist: (open) => {
            this._checklistOpenOverride = open;
          },
        },
      });
    } else if (activeTab === "setup" && _TAB_MODULE_CACHE.setup) {
      const mod = _TAB_MODULE_CACHE.setup;
      const contexts = this._tentContexts();
      bodyTpl = mod.renderSetupTab({
        loc,
        lang,
        reports: this._config.setup_advisor || [],
        activeTentName: contexts.length >= 2 ? (activeCtx?.name ?? null) : null,
        highlightedRecId: this._highlightedRecId,
        recipesUrl: this._config.hardware_recipes_url || DEFAULT_HARDWARE_RECIPES_URL,
        docsUrl: (file) => this._docsUrl(file),
        callbacks: {
          onScrollToRecommendation: (elementId) => {
            const reduced =
              typeof window !== "undefined" &&
              window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
            this.shadowRoot
              ?.getElementById(elementId)
              ?.scrollIntoView?.({ behavior: reduced ? "auto" : "smooth", block: "center" });
            this._highlightRecommendation(elementId);
          },
        },
      });
    } else if (_TAB_MODULE_CACHE.chapters) {
      const mod = _TAB_MODULE_CACHE.chapters;
      bodyTpl = mod.renderChaptersTab({
        loc,
        handbookMode: this._handbookMode,
        search: this._search,
        glossaryCategoryIdx: this._glossaryCategoryIdx,
        docsUrl: (file) => this._docsUrl(file),
        scrollLabels: {
          left: pre.scrollCatLeft,
          right: pre.scrollCatRight,
        },
        callbacks: {
          onSelectHandbookMode: (mode) => {
            this._handbookMode = mode;
            this._persistSessionState();
          },
          onSearchInput: (value) => {
            this._search = value;
            this._persistSessionState();
          },
          onClearSearch: () => {
            this._search = "";
            this._persistSessionState();
            void this.updateComplete.then(() => {
              const input = this.shadowRoot?.getElementById("in-search");
              if (input && typeof input.focus === "function") {
                input.focus();
              }
            });
          },
          onResetFilters: () => {
            this._search = "";
            if (this._handbookMode === "glossary") {
              this._glossaryCategoryIdx = null;
            }
            this._persistSessionState();
            void this.updateComplete.then(() => {
              const input = this.shadowRoot?.getElementById("in-search");
              if (input && typeof input.focus === "function") {
                input.focus();
              }
            });
          },
          onSelectGlossaryCategory: (categoryIdx) => {
            this._glossaryCategoryIdx = categoryIdx;
            this._persistSessionState();
          },
          onScrollCategories: (direction) => {
            this._scrollCatStripBy(direction);
          },
          onCategoryScroll: () => {
            this._updateCatScrollHints();
          },
        },
      });
    }

    const contexts = this._tentContexts();

    return html`
      <ha-card>
        <div class="fg-header">
          <div class="kc-card-title fg-title">
            <ha-icon icon="mdi:book-open-variant" aria-hidden="true"></ha-icon>
            <span>${t.title}</span>
          </div>
          ${
            contexts.length >= 2
              ? html`
                <select
                  id="sel-tent"
                  class="tent-select kc-select"
                  aria-label=${t.tent_selector_label}
                  .value=${String(this._selectedTentIdx)}
                  @change=${this._onTentSelectChange}
                >
                  ${contexts.map(
                    (c, idx) => html`
                      <option
                        value=${idx}
                        ?selected=${idx === this._selectedTentIdx}
                      >
                        ${c.name}
                      </option>
                    `,
                  )}
                </select>
              `
              : nothing
          }
        </div>
        <div class="fg-tab-bar-wrap">
          <button
            type="button"
            class="fg-tab-scroll fg-tab-scroll-left"
            tabindex="-1"
            aria-label=${pre.scrollLeft}
            @click=${() => this._scrollTabBarBy(-1)}
          >
            <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
          </button>
          <div
            class="tab-bar"
            role="tablist"
            aria-label=${t.title}
            @scroll=${this._updateTabScrollHints}
          >
            ${tabKeys.map((key) => {
              const active = activeTab === key;
              return html`
                <button
                  type="button"
                  class="tab-btn ${active ? "active" : ""}"
                  id=${`tab-${key}`}
                  role="tab"
                  aria-selected=${active ? "true" : "false"}
                  aria-controls=${`panel-${key}`}
                  tabindex=${active ? "0" : "-1"}
                  data-tab=${key}
                  @click=${() => {
                    this._tab = key;
                    this._aiSourcesOpen = false;
                    this._clearAiCopyState();
                    this._clearRecHighlight();
                    this._persistSessionState();
                  }}
                  @keydown=${this._onTabKeydown}
                >
                  <ha-icon icon=${_TAB_ICONS[key]} aria-hidden="true"></ha-icon>
                  <span>${t.tabs[key]}</span>
                </button>
              `;
            })}
          </div>
          <button
            type="button"
            class="fg-tab-scroll fg-tab-scroll-right"
            tabindex="-1"
            aria-label=${pre.scrollRight}
            @click=${() => this._scrollTabBarBy(1)}
          >
            <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          </button>
        </div>
        <div
          id=${`panel-${activeTab}`}
          role="tabpanel"
          aria-labelledby=${`tab-${activeTab}`}
        >
          ${bodyTpl}
        </div>
        <div class="card-footer">
          <span class="fg-footer-text">${t.footer_prefix}</span>
          <span class="fg-footer-links">
            <a
              class="footer-link"
              href="https://github.com/sponsors/manndreas"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>${t.footer_sponsors}</span><ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
            </a>
            <span class="fg-footer-sep" aria-hidden="true">·</span>
            <a
              class="footer-link"
              href="https://ko-fi.com/manndreas"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>${t.footer_kofi}</span><ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
            </a>
          </span>
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-field-guide-card", KrautControlFieldGuideCard);

registerCustomCard({
  type: "kraut-control-field-guide-card",
  name: "KrautControl Field Guide",
  description:
    "Bilingual (EN/DE) interactive leaf-symptom triage, auto-live PPFD/DLI & Leaf-VPD calculators, setup advisor, and growing reference.",
  preview: true,
});
