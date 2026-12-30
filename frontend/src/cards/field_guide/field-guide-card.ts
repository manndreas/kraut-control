/**
 * KrautControl Interactive Field Guide Lovelace Card (`custom:kraut-control-field-guide-card`).
 *
 * TypeScript + Lit component providing:
 * 1. Interactive Leaf-Symptom & Pest Triage with botanical vector illustrations
 * 2. Standalone Read-Only AI Grow Check tab with direct symptom handoff
 * 3. Switchable Auto-Live Calculators (PPFD <-> DLI, Leaf VPD / Dew-Point, Night-Spike / g/m³, EC / PPM / RO Mix)
 * 4. Phase & Substrate Target Matrix with inline active live chips & multi-tent charts
 * 5. 2-Axis My Setup & Hardware Advisor with T0–T4 palette & importance icons
 * 6. Searchable Single-Column Handbook & Alphabetical Glossary
 * 7. Zero-Config WebSocket hydration (`kraut_control/field_guide_config`) for custom user dashboards
 */

import { type CSSResult, html, LitElement, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { isSafeHttpUrl } from "../../markdown.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { isGermanLang } from "../../shared/format.ts";
import {
  consumeFieldGuideDeepLink,
  readLastActiveGrowbox,
  rememberActiveGrowbox,
  VALID_FIELD_GUIDE_TABS,
} from "../../shared/nav_handoff.ts";
import { unrefTimer } from "../../shared/runtime.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_CONFIRM_BAR_STYLES,
  KC_EXTERNAL_LINK_STYLES,
  KC_INPUT_STYLES,
  KC_MARKDOWN_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import { showToast } from "../../toast.ts";
import type {
  FieldGuideConfig,
  FieldGuideTabKey,
  HomeAssistant,
  TentContext,
} from "../../types.ts";
import { renderExternalLink as renderChromeExternalLink } from "../chrome.ts";
import { cardConfigForm, cardMeta, resolveCardSize, resolveGridOptions } from "../meta.ts";
import { focusFirstAvailable, handleRovingTabKeydown } from "../shared.ts";
import { FieldGuideAiController } from "./ai_controller.ts";
import { AsyncCacheLoader } from "./async_cache.ts";
import { FieldGuideCalcController } from "./calc_controller.ts";
import { buildSymptomPromptText, CALC_SLIDER_LIST, VALID_CALC_KINDS } from "./constants.ts";
import { FieldGuideHydrationController } from "./hydration_controller.ts";
import { readLiveTent } from "./live.ts";
import { FieldGuideLocaleController } from "./locale_controller.ts";
import { prefersReducedMotion } from "./primitives.ts";
import {
  adoptTabStyle,
  centerActivePhaseChart,
  DEFAULT_FIELD_GUIDE_UI_STATE,
  type FieldGuideTabModuleMap,
  type FieldGuideUiState,
  PRE_LOCALE_TEXT,
  renderActiveTabPanel,
  renderFieldGuideHeader,
  renderFieldGuideTabBar,
  renderPreLocaleCard,
  type SetupResetTarget,
  syncFieldGuideLayout,
} from "./render_tabs.ts";
import { ScrollStripController } from "./scroll_strip_controller.ts";
import {
  type FieldGuideSessionSnapshot,
  normalizeScopeKey,
  readFieldGuideSession,
  writeFieldGuideSession,
} from "./session_state.ts";
import { FIELD_GUIDE_STYLES } from "./styles.ts";
import { FIELD_GUIDE_PRIMITIVE_STYLES } from "./styles_primitives.ts";
import type { CalculatorKey, LiveTentReading, TriageSymptom } from "./types.ts";

const CARD_TAG = "kraut-control-field-guide-card" as const;
const DEFAULT_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";
const REC_HIGHLIGHT_MS = 1800;
const CHAPTER_HIGHLIGHT_MS = 4000;
const CHAPTER_SCROLL_SETTLE_MS = 180;

// RFC 5646 lowercase tag for doc path segments (blocks traversal, queries, and fragments).
const SAFE_DOCS_LANG_RE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/;
// Relative doc path with alphanumeric-leading segments and optional `#anchor` (blocks `..`, `/`, `?`, `%`, `\`).
const SAFE_DOC_FILE_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*(?:#[A-Za-z0-9._-]+)?$/;

function _isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _isValidTabKey(value: unknown): value is FieldGuideTabKey {
  return typeof value === "string" && VALID_FIELD_GUIDE_TABS.some((k) => k === value);
}

function _isValidCalcKind(value: unknown): value is CalculatorKey {
  return typeof value === "string" && VALID_CALC_KINDS.some((k) => k === value);
}

function _hasAiCheckTarget(ctx: unknown): boolean {
  if (!_isRecord(ctx)) return false;
  return (
    _cleanText(ctx.ai_task_entity).length > 0 &&
    _isRecord(ctx.entities) &&
    _cleanText(ctx.entities.status).length > 0
  );
}

export type FieldGuideTabLoaders = {
  [K in FieldGuideTabKey]: () => Promise<FieldGuideTabModuleMap[K]>;
};

const _DEFAULT_TAB_LOADERS: FieldGuideTabLoaders = {
  diagnostics: () => import("./tabs/diagnostics.ts"),
  ai_check: () => import("./tabs/ai_check.ts"),
  calculators: () => import("./tabs/calculators.ts"),
  targets: () => import("./tabs/targets.ts"),
  setup: () => import("./tabs/setup.ts"),
  chapters: () => import("./tabs/chapters.ts"),
};

type AnyTabModule = FieldGuideTabModuleMap[FieldGuideTabKey];
interface InflightTabLoad {
  readonly raw: Promise<AnyTabModule>;
  readonly handled: Promise<AnyTabModule | null>;
}

const _TAB_MODULE_LOADER = new AsyncCacheLoader<FieldGuideTabKey, AnyTabModule>();

export class KrautControlFieldGuideCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_SELECT_STYLES,
    KC_INPUT_STYLES,
    KC_ALERT_STYLES,
    KC_CONFIRM_BAR_STYLES,
    KC_EXTERNAL_LINK_STYLES,
    KC_MARKDOWN_STYLES,
    FIELD_GUIDE_PRIMITIVE_STYLES,
    FIELD_GUIDE_STYLES,
  ];

  static override properties = {
    _tab: { state: true },
    _selectedTentIdx: { state: true },
    _tabLoadTick: { state: true },
    _ui: { state: true },
    _setupResetBusy: { state: true },
    _setupResetError: { state: true },
  };

  static _tabLoaders: FieldGuideTabLoaders = _DEFAULT_TAB_LOADERS;

  static _resetTabModuleCache(): void {
    _TAB_MODULE_LOADER.clear();
  }

  static getStubConfig(): FieldGuideConfig {
    return cardMeta(CARD_TAG).stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm(CARD_TAG);
  }

  private _pendingChapterNum: string | null = null;
  private _pendingSymptomId: string | null = null;
  private _pendingDeepLinkTent: { entryId?: string; growbox?: string } | null = null;
  private _selectedTentEntryId: string | null = null;
  private _manualTentSelection = false;
  private _geneticsManual = false;
  private _restoredTabFromSession = false;
  private _appliedDeepLink = false;
  private _tabErrors = new Map<FieldGuideTabKey, string>();
  private _chapterSectionAnchor: Readonly<{ chapterNum: string; anchor: string }> | null = null;
  private _tabLoadGen = 0;
  private _tabLoadSeqByTab = new Map<FieldGuideTabKey, number>();
  private _tabInflight = new Map<FieldGuideTabKey, InflightTabLoad>();
  private _adoptedTabStyles = new Map<FieldGuideTabKey, CSSResult>();
  private _recHighlightTimer: ReturnType<typeof setTimeout> | null = null;
  private _chapterHighlightTimer: ReturnType<typeof setTimeout> | null = null;
  private _chapterScrollRaf: number | null = null;
  private _chapterScrollTimer: ReturnType<typeof setTimeout> | null = null;
  private _setupResetSeq = 0;
  private readonly _onLocationChanged = (): void => {
    this._applyPendingDeepLink();
  };
  private readonly _setupResetConfirm: ConfirmActionController<string>;
  private readonly _hydration: FieldGuideHydrationController;
  private readonly _localeCtrl: FieldGuideLocaleController;
  private readonly _aiCtrl: FieldGuideAiController;
  private readonly _calcCtrl: FieldGuideCalcController;
  private readonly _tabStrip = new ScrollStripController(this, {
    wrapSelector: ".fg-tab-bar-wrap",
    listSelector: ".tab-bar",
    minStepPx: 140,
    stepRatio: 0.65,
    requireOverflowForLeft: false,
  });
  private readonly _symStrip = new ScrollStripController(this, {
    wrapSelector: ".diag-sym-strip-wrap",
    listSelector: ".diag-sym-list",
    minStepPx: 180,
    stepRatio: 0.75,
  });
  private readonly _catStrip = new ScrollStripController(this, {
    wrapSelector: ".hb-cat-strip-wrap",
    listSelector: ".glossary-cat-pills",
    minStepPx: 160,
    stepRatio: 0.72,
  });

  declare private _tab: FieldGuideTabKey;
  declare private _selectedTentIdx: number;
  declare private _tabLoadTick: number;
  declare private _ui: FieldGuideUiState;
  declare private _setupResetBusy: boolean;
  declare private _setupResetError: string | null;

  constructor() {
    super();
    this._tab = "diagnostics";
    this._selectedTentIdx = 0;
    this._tabLoadTick = 0;
    this._ui = { ...DEFAULT_FIELD_GUIDE_UI_STATE };
    this._setupResetBusy = false;
    this._setupResetError = null;
    this._setupResetConfirm = new ConfirmActionController<string>(this, {
      isBusy: () => this._setupResetBusy,
    });

    this._hydration = new FieldGuideHydrationController(this, {
      onScopeChanged: () => {
        this._clearRecHighlight();
        this._clearChapterHighlight();
        this._clearPendingChapterFollowup();
        this._clearSetupResetState();
        this._pendingChapterNum = null;
        this._chapterSectionAnchor = null;
        this._pendingSymptomId = null;
        this._pendingDeepLinkTent = null;
        this._tab = "diagnostics";
        this._selectedTentIdx = 0;
        this._selectedTentEntryId = null;
        this._ui = { ...DEFAULT_FIELD_GUIDE_UI_STATE };
        this._geneticsManual = false;
        this._restoredTabFromSession = false;
        this._appliedDeepLink = false;
        this._manualTentSelection = false;
        this._resetCalcState();
        this._aiCtrl.resetScope();
        this._restoreSessionState();
        if (this.isConnected) {
          this._applyPendingDeepLink();
        }
      },
      onConfigApplied: (config, rawConfig) => this._onConfigApplied(config, rawConfig),
      onLanguageChanged: (rawLang) => {
        if (!this._localeCtrl.setLang(rawLang)) return false;
        if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
        if (this.isConnected) this._localeCtrl.ensure();
        return true;
      },
      onLiveChanged: () => {
        if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
      },
    });
    this._localeCtrl = new FieldGuideLocaleController(this, {
      getConfig: () => this._hydration.config,
      onLoaded: () => {
        if (this._tab === "targets") {
          this._afterConnectedUpdate(() => {
            if (this._tab === "targets") {
              centerActivePhaseChart(this.shadowRoot);
            }
          });
        }
      },
    });
    this._aiCtrl = new FieldGuideAiController(this, {
      getHass: () => this._hydration.hass,
      getLocale: () => this._localeCtrl.data(),
      getLang: () => this._effectiveLang(),
      persistSession: () => this._persistSessionState(),
    });
    this._calcCtrl = new FieldGuideCalcController(this, {
      getLive: () => this._readLive(this._activeTent()),
      getFallbackTelemetry: () => this._hydration.config.live_telemetry,
      persistSession: () => this._persistSessionState(),
    });
    this._restoreSessionState();
  }

  private _effectiveLang(): string {
    return this._localeCtrl.loadedLang ?? this._localeCtrl.lang;
  }

  private _clampedTentIdx(count: number): number {
    return this._selectedTentIdx >= count || this._selectedTentIdx < 0 ? 0 : this._selectedTentIdx;
  }

  private _setSelectedTent(contexts: readonly TentContext[], idx: number): TentContext {
    this._selectedTentIdx = idx;
    const ctx = contexts[idx];
    this._selectedTentEntryId = _cleanText(ctx.entry_id) || null;
    return ctx;
  }

  private _resetCalcState(): void {
    this._calcCtrl.calcKind = "dli";
    this._calcCtrl.dliMode = "ppfd_to_dli";
    this._calcCtrl.dirty = false;
    for (const spec of CALC_SLIDER_LIST) {
      this._calcCtrl[spec.key] = spec.defaultVal;
    }
  }

  private _afterConnectedUpdate(callback: () => void): void {
    void this.updateComplete.then(
      () => {
        if (this.isConnected) {
          callback();
        }
      },
      () => {
        // Ignore rejected Lit update cycles so post-render callbacks never leak unhandled rejections.
      },
    );
  }

  private _focusElementById(id: string): void {
    const el = this.shadowRoot?.getElementById(id);
    if (el && typeof el.focus === "function") {
      el.focus();
    }
  }

  private _syncAutoGenetics(config: FieldGuideConfig): void {
    if (this._geneticsManual) return;
    const rawGen = _cleanText(this._activeTent()?.genetics) || _cleanText(config.active_genetics);
    if (!rawGen) return;
    const nextGenetics = rawGen === "autoflower" ? "autoflower" : "photoperiod";
    if (this._ui.genetics !== nextGenetics) {
      this._ui = { ...this._ui, genetics: nextGenetics };
    }
  }

  private _patchUiState(
    patch: Partial<FieldGuideUiState> & { geneticsManual?: boolean },
    persist = false,
  ): void {
    const { geneticsManual, ...uiPatch } = patch;
    if (geneticsManual !== undefined) this._geneticsManual = geneticsManual;
    this._ui = { ...this._ui, ...uiPatch };
    if (persist) this._persistSessionState();
  }

  private _sessionSnapshot(includeAiState = true): FieldGuideSessionSnapshot {
    return {
      tab: this._tab,
      handbookMode: this._ui.handbookMode,
      chapterPartIdx: this._ui.chapterPartIdx,
      glossaryCategoryIdx: this._ui.glossaryCategoryIdx,
      selectedTentIdx: this._selectedTentIdx,
      selectedTentEntryId: this._selectedTentEntryId,
      zoneId: this._ui.zoneId,
      symptomId: this._ui.symptomId,
      search: this._ui.search,
      genetics: this._ui.genetics,
      geneticsManual: this._geneticsManual,
      phaseChartMetric: this._ui.phaseChartMetric,
      aiStateByTent: includeAiState ? this._aiCtrl.serialize() : {},
      ...this._calcCtrl.toSessionFields(),
    };
  }

  private _restoreSessionState(): void {
    const restored = readFieldGuideSession(
      this._hydration.rawConfig.growbox,
      this._sessionSnapshot(false),
    );
    if (!restored) return;
    const p = restored.patch;
    if (p.tab !== undefined) {
      this._tab = p.tab;
      this._restoredTabFromSession = true;
    }
    if (p.selectedTentIdx !== undefined) this._selectedTentIdx = p.selectedTentIdx;
    if (p.selectedTentEntryId !== undefined) this._selectedTentEntryId = p.selectedTentEntryId;
    if (p.geneticsManual !== undefined) this._geneticsManual = p.geneticsManual;

    const uiPatch: Partial<FieldGuideUiState> = {};
    if (p.handbookMode !== undefined) uiPatch.handbookMode = p.handbookMode;
    if (p.chapterPartIdx !== undefined) uiPatch.chapterPartIdx = p.chapterPartIdx;
    if (p.glossaryCategoryIdx !== undefined) uiPatch.glossaryCategoryIdx = p.glossaryCategoryIdx;
    if (p.zoneId !== undefined) uiPatch.zoneId = p.zoneId;
    if (p.symptomId !== undefined) uiPatch.symptomId = p.symptomId;
    if (p.search !== undefined) uiPatch.search = p.search;
    if (p.genetics !== undefined) uiPatch.genetics = p.genetics;
    if (p.phaseChartMetric !== undefined) uiPatch.phaseChartMetric = p.phaseChartMetric;
    if (Object.keys(uiPatch).length > 0) {
      this._ui = { ...this._ui, ...uiPatch };
    }
    this._calcCtrl.restoreFromSession(p);
    if (restored.aiStateByTent) this._aiCtrl.restore(restored.aiStateByTent);
  }

  private _persistSessionState(): void {
    writeFieldGuideSession(this._hydration.rawConfig.growbox, this._sessionSnapshot());
  }

  private _clearRecHighlight(): void {
    if (this._recHighlightTimer !== null) {
      clearTimeout(this._recHighlightTimer);
      this._recHighlightTimer = null;
    }
    if (this._ui.highlightedRecId !== null) {
      this._ui = { ...this._ui, highlightedRecId: null };
    }
  }

  private _highlightRecommendation(elementId: string): void {
    this._clearRecHighlight();
    this._ui = { ...this._ui, highlightedRecId: elementId };
    this._recHighlightTimer = setTimeout(() => {
      this._recHighlightTimer = null;
      if (this.isConnected) {
        this._ui = { ...this._ui, highlightedRecId: null };
      }
    }, REC_HIGHLIGHT_MS);
    unrefTimer(this._recHighlightTimer);
  }

  private _clearChapterHighlight(): void {
    if (this._chapterHighlightTimer !== null) {
      clearTimeout(this._chapterHighlightTimer);
      this._chapterHighlightTimer = null;
    }
    if (this._ui.highlightedChapterNum !== null) {
      this._ui = { ...this._ui, highlightedChapterNum: null };
    }
  }

  private _highlightChapter(chapterNum: string): void {
    if (this._chapterHighlightTimer !== null) {
      clearTimeout(this._chapterHighlightTimer);
      this._chapterHighlightTimer = null;
    }
    if (this._ui.highlightedChapterNum !== chapterNum) {
      this._ui = { ...this._ui, highlightedChapterNum: chapterNum };
    }
    this._chapterHighlightTimer = setTimeout(() => {
      this._chapterHighlightTimer = null;
      if (this.isConnected && this._ui.highlightedChapterNum === chapterNum) {
        this._ui = { ...this._ui, highlightedChapterNum: null };
      }
    }, CHAPTER_HIGHLIGHT_MS);
    unrefTimer(this._chapterHighlightTimer);
  }

  private _clearPendingChapterFollowup(): void {
    if (this._chapterScrollRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(this._chapterScrollRaf);
    }
    this._chapterScrollRaf = null;
    if (this._chapterScrollTimer !== null) {
      clearTimeout(this._chapterScrollTimer);
      this._chapterScrollTimer = null;
    }
  }

  private _scheduleChapterScrollFollowup(chapterNum: string): void {
    this._clearPendingChapterFollowup();
    const runFollowup = (): void => {
      if (!this.isConnected || this._tab !== "chapters" || this._ui.handbookMode !== "chapters") {
        return;
      }
      const root = this.shadowRoot;
      if (!root) return;
      let chapterEl: HTMLElement | null = null;
      for (const row of root.querySelectorAll<HTMLElement>("[data-chapter-num]")) {
        if (row.dataset.chapterNum === chapterNum) {
          chapterEl = row;
          break;
        }
      }
      if (!chapterEl || typeof chapterEl.scrollIntoView !== "function") return;
      const rect =
        typeof chapterEl.getBoundingClientRect === "function"
          ? chapterEl.getBoundingClientRect()
          : null;
      const viewportH = typeof window !== "undefined" ? window.innerHeight : 0;
      // Re-scroll only if HA's Lovelace view router or lazy sibling cards pushed the chapter out of view.
      if (rect && rect.height > 0 && viewportH > 0 && (rect.top < 0 || rect.bottom > viewportH)) {
        chapterEl.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
      }
    };
    const armTimer = (): void => {
      this._chapterScrollRaf = null;
      this._chapterScrollTimer = setTimeout(() => {
        this._chapterScrollTimer = null;
        runFollowup();
      }, CHAPTER_SCROLL_SETTLE_MS);
      unrefTimer(this._chapterScrollTimer);
    };
    if (typeof requestAnimationFrame === "function") {
      this._chapterScrollRaf = requestAnimationFrame(armTimer);
    } else {
      armTimer();
    }
  }

  private _clearSetupResetState(): void {
    this._setupResetSeq += 1;
    this._setupResetBusy = false;
    this._setupResetError = null;
    this._setupResetConfirm.reset();
  }

  private _canResetSetupRecommendations(): boolean {
    const hass = this._hydration.hass;
    return Boolean(hass && typeof hass.callWS === "function" && hass.user?.is_admin !== false);
  }

  private _requestSetupReset(targetKey: string, triggerId: string): void {
    if (!this._canResetSetupRecommendations() || this._setupResetBusy) return;
    this._setupResetError = null;
    const cleanTriggerId = _cleanText(triggerId);
    this._setupResetConfirm.open(targetKey, {
      open: "[data-setup-reset-cancel]",
      returnPrimary: cleanTriggerId ? `#${cleanTriggerId}` : null,
      returnFallback: "[data-setup-reset-btn]",
    });
  }

  private async _confirmSetupReset(target: SetupResetTarget): Promise<void> {
    const hass = this._hydration.hass;
    if (!this._canResetSetupRecommendations() || !hass?.callWS || this._setupResetBusy) return;

    const seq = ++this._setupResetSeq;
    const lang = this._effectiveLang();
    this._setupResetBusy = true;
    this._setupResetError = null;

    const payload: Record<string, unknown> = {
      type: "kraut_control/reset_setup_recommendations",
      language: lang,
    };
    const entryId = _cleanText(target.entryId);
    const statusEntityId = _cleanText(target.statusEntityId);
    const growbox = _cleanText(target.growbox);
    if (entryId) {
      payload.entry_id = entryId;
    } else if (statusEntityId) {
      payload.entity_id = statusEntityId;
    } else if (growbox) {
      payload.growbox = growbox;
    }

    try {
      await hass.callWS(payload);
      if (!this.isConnected || seq !== this._setupResetSeq) return;
      this._setupResetConfirm.close(false);
      showToast(
        isGermanLang(lang) ? "Setup-Empfehlungen zurückgesetzt." : "Setup recommendations reset.",
        { host: this, kind: "success", lang },
      );
      await this._hydration.refreshFromBackend();
    } catch (err: unknown) {
      if (!this.isConnected || seq !== this._setupResetSeq) return;
      this._setupResetError = extractHaErrorMessage(err, undefined, lang);
    } finally {
      if (seq === this._setupResetSeq) {
        this._setupResetBusy = false;
      }
    }
  }

  private _selectTab(tab: FieldGuideTabKey): void {
    this._tab = tab;
    this._restoredTabFromSession = true;
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    if (tab !== "chapters") {
      this._clearChapterHighlight();
      this._clearPendingChapterFollowup();
    }
    if (tab !== "setup" && !this._setupResetBusy) {
      this._setupResetConfirm.close(false);
      this._setupResetError = null;
    }
    this._persistSessionState();
  }

  private _findTentIndex(
    contexts: readonly TentContext[],
    target: { entryId?: string | null; growbox?: string | null },
  ): number {
    const entryId = _cleanText(target.entryId);
    if (entryId) {
      const byId = contexts.findIndex((c) => _cleanText(c.entry_id) === entryId);
      if (byId >= 0) return byId;
    }
    const rawName = _cleanText(target.growbox);
    if (rawName) {
      const norm = normalizeScopeKey(rawName);
      const lowerRawName = rawName.toLowerCase();
      const byName = contexts.findIndex(
        (c) =>
          _cleanText(c.entry_id) === rawName ||
          (norm
            ? normalizeScopeKey(_cleanText(c.name)) === norm
            : _cleanText(c.name).toLowerCase() === lowerRawName),
      );
      if (byName >= 0) return byName;
    }
    return -1;
  }

  private _resolveTentSelection(config: FieldGuideConfig): void {
    const contexts = this._hydration.tentContexts();
    if (contexts.length === 0) return;

    const scopedGrowbox = _cleanText(config.growbox);
    if (scopedGrowbox) {
      const idx = this._findTentIndex(contexts, {
        entryId: scopedGrowbox,
        growbox: scopedGrowbox,
      });
      if (idx >= 0) {
        this._pendingDeepLinkTent = null;
        this._setSelectedTent(contexts, idx);
        return;
      }
    }

    if (this._pendingDeepLinkTent) {
      const idx = this._findTentIndex(contexts, this._pendingDeepLinkTent);
      this._pendingDeepLinkTent = null;
      if (idx >= 0) {
        const matched = this._setSelectedTent(contexts, idx);
        if (this._selectedTentEntryId) {
          rememberActiveGrowbox(this._selectedTentEntryId, matched.name);
        }
        this._calcCtrl.clearDirtyAndSync();
        this._persistSessionState();
        return;
      }
    }

    if (!this._manualTentSelection) {
      const lastActive = readLastActiveGrowbox();
      if (lastActive) {
        const idx = this._findTentIndex(contexts, lastActive);
        if (idx >= 0) {
          this._setSelectedTent(contexts, idx);
          return;
        }
      }
    }

    if (this._selectedTentEntryId) {
      const idx = this._findTentIndex(contexts, { entryId: this._selectedTentEntryId });
      if (idx >= 0) {
        this._selectedTentIdx = idx;
        return;
      }
    }

    this._setSelectedTent(contexts, this._clampedTentIdx(contexts.length));
  }

  private _openHandbookChapter(chapterNum: string): void {
    const cleanNum = _cleanText(chapterNum) || null;
    this._pendingChapterNum = cleanNum;
    this._chapterSectionAnchor = null;
    this._ui = {
      ...this._ui,
      handbookMode: "chapters",
      search: "",
      chapterPartIdx: null,
      highlightedChapterNum: cleanNum,
    };
    this._selectTab("chapters");
    void this._ensureTabModule("chapters");
  }

  private _onConfigApplied(config: FieldGuideConfig, rawConfig: FieldGuideConfig): void {
    const haLang =
      _cleanText(this._hydration.hass?.locale?.language) ||
      _cleanText(this._hydration.hass?.language);
    const effectiveLang = haLang || _cleanText(config.language) || undefined;
    // Always re-normalize so clearing config.language or narrowing available_locales takes effect.
    this._localeCtrl.setLang(effectiveLang);

    // Honor explicit YAML initial_tab, but let an active deep-link or restored session tab
    // win (without letting backend-hydrated initial_tab overwrite local state).
    if (
      !this._appliedDeepLink &&
      _isValidTabKey(config.initial_tab) &&
      config.initial_tab === rawConfig.initial_tab &&
      (!this._restoredTabFromSession || config.initial_tab !== "diagnostics")
    ) {
      this._tab = config.initial_tab;
    }
    this._resolveTentSelection(config);
    this._syncAutoGenetics(config);
    if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
    if (this.isConnected) {
      this._localeCtrl.ensure();
      void this._ensureTabModule(this._resolvedActiveTab());
    }
  }

  private _applyPendingDeepLink(): void {
    const link = consumeFieldGuideDeepLink();
    if (!link) return;
    this._appliedDeepLink = true;
    this._tab = link.tab;
    this._restoredTabFromSession = true;
    const uiPatch: Partial<FieldGuideUiState> = {};
    if (link.handbookMode) {
      uiPatch.handbookMode = link.handbookMode;
    } else if (link.chapterNum) {
      uiPatch.handbookMode = "chapters";
    }
    if (link.chapterNum) {
      uiPatch.search = "";
      uiPatch.chapterPartIdx = null;
      uiPatch.highlightedChapterNum = link.chapterNum;
      this._pendingChapterNum = link.chapterNum;
      this._chapterSectionAnchor = link.sectionAnchor
        ? { chapterNum: link.chapterNum, anchor: link.sectionAnchor }
        : null;
    }
    if (link.entryId || link.growbox) {
      this._pendingDeepLinkTent = {
        entryId: link.entryId,
        growbox: link.growbox,
      };
      this._resolveTentSelection(this._hydration.config);
      this._syncAutoGenetics(this._hydration.config);
    }
    if (link.symptomId) {
      this._pendingSymptomId = link.symptomId;
    }
    if (_isValidCalcKind(link.calcKind)) {
      this._calcCtrl.setKind(link.calcKind);
    }
    if (Object.keys(uiPatch).length > 0) {
      this._ui = { ...this._ui, ...uiPatch };
    }
    if (this.isConnected) {
      void this._ensureTabModule(this._resolvedActiveTab());
    }
    this._persistSessionState();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      window.addEventListener("location-changed", this._onLocationChanged);
    }
    this._applyPendingDeepLink();
    void this._ensureTabModule(this._resolvedActiveTab());
  }

  override disconnectedCallback(): void {
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("location-changed", this._onLocationChanged);
    }
    this._clearRecHighlight();
    this._clearChapterHighlight();
    this._clearPendingChapterFollowup();
    this._clearSetupResetState();
    this._tabLoadGen += 1;
    this._tabLoadSeqByTab.clear();
    this._tabInflight.clear();
    super.disconnectedCallback();
  }

  setConfig(config: FieldGuideConfig): void {
    this._hydration.setConfig(config);
  }

  set hass(hass: HomeAssistant | null) {
    this._hydration.setHass(hass);
  }

  get hass(): HomeAssistant | null {
    return this._hydration.hass;
  }

  getCardSize(): number {
    return resolveCardSize(cardMeta(CARD_TAG), this._hydration.config);
  }

  getGridOptions(): Record<string, unknown> {
    return resolveGridOptions(cardMeta(CARD_TAG), this._hydration.config);
  }

  private _activeTent(): TentContext | null {
    const list = this._hydration.tentContexts();
    if (!list.length) return null;
    return this._hydration.withLivePhase(list[this._clampedTentIdx(list.length)]);
  }

  private _readLive(ctx: TentContext | null): LiveTentReading | null {
    return readLiveTent(ctx, this._hydration.hass);
  }

  private _docsUrl(file: string): string {
    const cleanFile = _cleanText(file);
    if (!SAFE_DOC_FILE_RE.test(cleanFile)) {
      return "";
    }
    const loc = this._localeCtrl.data();
    const rawDocsLang = _cleanText(loc?.docs_lang).toLowerCase().replaceAll("_", "-");
    const docsLang = SAFE_DOCS_LANG_RE.test(rawDocsLang) ? rawDocsLang : this._effectiveLang();
    const rawBase = _cleanText(this._hydration.config.docs_base_url).replace(/\/+$/, "");
    const base =
      rawBase && !/[?#]/.test(rawBase) && isSafeHttpUrl(rawBase) ? rawBase : DEFAULT_DOCS_BASE;
    return `${base}/${docsLang}/${cleanFile}`;
  }

  private _recipesUrl(): string {
    const raw = _cleanText(this._hydration.config.hardware_recipes_url);
    return isSafeHttpUrl(raw) ? raw : DEFAULT_HARDWARE_RECIPES_URL;
  }

  private _tabKeys(): FieldGuideTabKey[] {
    const keys: FieldGuideTabKey[] = ["diagnostics"];
    if (this._hydration.tentContexts().some(_hasAiCheckTarget)) {
      keys.push("ai_check");
    }
    keys.push("calculators", "targets");
    const reports = this._hydration.config.setup_advisor;
    if (Array.isArray(reports) && reports.some(_isRecord)) {
      keys.push("setup");
    }
    keys.push("chapters");
    return keys;
  }

  private _resolvedActiveTab(): FieldGuideTabKey {
    const tabKeys = this._tabKeys();
    return tabKeys.includes(this._tab) ? this._tab : "diagnostics";
  }

  private _getCachedTabModule<K extends FieldGuideTabKey>(
    tab: K,
  ): FieldGuideTabModuleMap[K] | undefined {
    return _TAB_MODULE_LOADER.get(tab) as FieldGuideTabModuleMap[K] | undefined;
  }

  private _ensureTabModule<K extends FieldGuideTabKey>(
    tab: K,
    forceRetry = false,
  ): Promise<FieldGuideTabModuleMap[K] | null> {
    if (!this.isConnected) {
      return Promise.resolve(null);
    }
    const cached = this._getCachedTabModule(tab);
    if (cached) {
      if (this._tabErrors.delete(tab)) {
        this._tabLoadTick += 1;
      }
      return Promise.resolve(cached);
    }
    // Block repeated auto-imports from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._tabErrors.has(tab)) {
      return Promise.resolve(null);
    }
    if (this._tabErrors.delete(tab)) {
      this._tabLoadTick += 1;
    }

    const loadPromise = _TAB_MODULE_LOADER.load(tab, () =>
      KrautControlFieldGuideCard._tabLoaders[tab](),
    );
    const existing = this._tabInflight.get(tab);
    if (existing && existing.raw === loadPromise) {
      return existing.handled as Promise<FieldGuideTabModuleMap[K] | null>;
    }

    const gen = ++this._tabLoadGen;
    this._tabLoadSeqByTab.set(tab, gen);

    const handled = loadPromise
      .then((mod) => {
        if (!this.isConnected || this._tabLoadSeqByTab.get(tab) !== gen) {
          return null;
        }
        this._tabErrors.delete(tab);
        this._tabLoadTick += 1;
        return mod as FieldGuideTabModuleMap[K];
      })
      .catch((err: unknown) => {
        if (!this.isConnected || this._tabLoadSeqByTab.get(tab) !== gen) {
          return null;
        }
        this._tabErrors.set(tab, extractHaErrorMessage(err, undefined, this._effectiveLang()));
        this._tabLoadTick += 1;
        return null;
      })
      .finally(() => {
        if (this._tabInflight.get(tab)?.raw === loadPromise) {
          this._tabInflight.delete(tab);
        }
      });

    this._tabInflight.set(tab, { raw: loadPromise, handled });
    return handled;
  }

  private _focusId(id: string): void {
    const cleanId = _cleanText(id);
    if (!cleanId) return;
    this._afterConnectedUpdate(() => {
      this._focusElementById(cleanId);
    });
  }

  private _focusSelectors(selectors: readonly string[]): void {
    focusFirstAvailable(this, selectors);
  }

  private _askAiAboutSymptom(symptom: TriageSymptom): void {
    const ctx = this._activeTent();
    const loc = this._localeCtrl.data();
    if (!ctx || !loc) return;
    this._aiCtrl.setFocus(ctx, buildSymptomPromptText(symptom, loc.ui));
    this._selectTab("ai_check");
    void this._ensureTabModule("ai_check").then((mod) => {
      if (!mod || this._tab !== "ai_check") return;
      this._afterConnectedUpdate(() => {
        if (this._tab === "ai_check") {
          this._focusElementById("in-ai-focus");
        }
      });
    });
  }

  async _runAiCheck(): Promise<void> {
    await this._aiCtrl.runCheck(this._activeTent());
  }

  private _onTabKeydown(ev: KeyboardEvent): void {
    const target = ev.currentTarget instanceof Element ? ev.currentTarget : null;
    const keyAttr = target?.getAttribute("data-tab");
    if (!_isValidTabKey(keyAttr)) return;
    handleRovingTabKeydown(ev, this._tabKeys(), keyAttr, (nextTab) => {
      this._selectTab(nextTab);
      this._focusId(`tab-${nextTab}`);
    });
  }

  private _onTentSelectChange(ev: Event): void {
    if (!(ev.target instanceof HTMLSelectElement)) return;
    const rawValue = _cleanText(ev.target.value);
    if (!rawValue) return;
    const idx = Number(rawValue);
    const contexts = this._hydration.tentContexts();
    if (!Number.isInteger(idx) || idx < 0 || idx >= contexts.length) return;

    const prevCtx = contexts[this._clampedTentIdx(contexts.length)];
    this._aiCtrl.cancelSave(prevCtx);
    this._aiCtrl.closeSavePanel(prevCtx);

    this._manualTentSelection = true;
    const nextCtx = this._setSelectedTent(contexts, idx);
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    this._clearSetupResetState();
    if (this._selectedTentEntryId) {
      rememberActiveGrowbox(this._selectedTentEntryId, nextCtx.name);
    }
    const uiPatch: Partial<FieldGuideUiState> = { checklistOpenOverride: null };
    const nextGenetics = _cleanText(nextCtx.genetics);
    if (!this._geneticsManual && nextGenetics) {
      uiPatch.genetics = nextGenetics === "autoflower" ? "autoflower" : "photoperiod";
    }
    this._ui = { ...this._ui, ...uiPatch };
    this._calcCtrl.clearDirtyAndSync();
    this._persistSessionState();
  }

  protected override willUpdate(): void {
    const list = this._hydration.tentContexts();
    if (list.length > 0) {
      this._selectedTentIdx = this._clampedTentIdx(list.length);
    }
    void this._ensureTabModule(this._resolvedActiveTab());
    const loc = this._localeCtrl.data();
    if (!loc) {
      if (this.isConnected) this._localeCtrl.ensure();
      return;
    }
    const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
    if (zones.length > 0) {
      if (this._pendingSymptomId) {
        const targetSym = this._pendingSymptomId;
        this._pendingSymptomId = null;
        for (const z of zones) {
          if (Array.isArray(z.symptoms) && z.symptoms.some((s) => s.id === targetSym)) {
            this._ui = { ...this._ui, zoneId: z.id, symptomId: targetSym };
            break;
          }
        }
      }
      const zone = zones.find((z) => z.id === this._ui.zoneId) ?? zones[0];
      const syms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
      const nextSymptomId =
        syms.length > 0 && !syms.some((s) => s.id === this._ui.symptomId)
          ? syms[0].id
          : this._ui.symptomId;
      if (zone.id !== this._ui.zoneId || nextSymptomId !== this._ui.symptomId) {
        this._ui = { ...this._ui, zoneId: zone.id, symptomId: nextSymptomId };
      }
    }
    if (this._tab === "calculators" && !this._calcCtrl.dirty) this._calcCtrl.syncLive();
  }

  protected override updated(changed: Map<string, unknown>): void {
    const activeTab = this._resolvedActiveTab();
    adoptTabStyle(
      this.shadowRoot,
      this._adoptedTabStyles,
      activeTab,
      this._getCachedTabModule(activeTab)?.TAB_STYLES,
    );
    syncFieldGuideLayout({
      root: this.shadowRoot,
      changed,
      tab: activeTab,
      ui: this._ui,
      tabStrip: this._tabStrip,
      symStrip: this._symStrip,
      catStrip: this._catStrip,
      pendingChapterNum: this._pendingChapterNum,
      onChapterScrolled: (matchedChapterNum) => {
        this._pendingChapterNum = null;
        if (matchedChapterNum) {
          this._highlightChapter(matchedChapterNum);
          this._scheduleChapterScrollFollowup(matchedChapterNum);
        }
      },
    });
  }

  protected override render(): TemplateResult {
    void this._hydration.liveTick;
    void this._tabLoadTick;

    const loc = this._localeCtrl.data();
    const requestedLang = this._localeCtrl.lang;
    if (!loc || this._hydration.isHydrating) {
      const pre = requestedLang === "de" ? PRE_LOCALE_TEXT.de : PRE_LOCALE_TEXT.en;
      return renderPreLocaleCard(requestedLang, pre, this._localeCtrl.error, (l) =>
        this._localeCtrl.ensure(l, true),
      );
    }

    const lang = this._effectiveLang();
    const pre = lang === "de" ? PRE_LOCALE_TEXT.de : PRE_LOCALE_TEXT.en;
    const t = loc.ui;
    const tabKeys = this._tabKeys();
    const activeTab: FieldGuideTabKey = tabKeys.includes(this._tab) ? this._tab : "diagnostics";
    const activeCtx = this._activeTent();
    const live = this._readLive(activeCtx);

    return html`
      <ha-card lang=${lang} @keydown=${this._setupResetConfirm.handleKeydown}>
        ${renderFieldGuideHeader(
          t.title,
          t.tent_selector_label,
          this._hydration.tentContexts(),
          this._selectedTentIdx,
          (ev) => this._onTentSelectChange(ev),
        )}
        ${renderFieldGuideTabBar({
          title: t.title,
          tabLabels: t.tabs,
          tabKeys,
          activeTab,
          pre,
          onScrollBy: (dir) => this._tabStrip.scrollBy(dir),
          onScroll: () => this._tabStrip.updateHints(),
          onSelectTab: (key) => this._selectTab(key),
          onKeydown: (ev) => this._onTabKeydown(ev),
        })}
        <div
          id=${`panel-${activeTab}`}
          class="fg-tabpanel"
          role="tabpanel"
          aria-labelledby=${`tab-${activeTab}`}
        >
          ${renderActiveTabPanel({
            activeTab,
            tabError: this._tabErrors.get(activeTab),
            getTabModule: (tab) => this._getCachedTabModule(tab),
            ui: this._ui,
            eventTarget: this,
            shadowRoot: this.shadowRoot,
            hydration: this._hydration,
            aiCtrl: this._aiCtrl,
            calcCtrl: this._calcCtrl,
            symStrip: this._symStrip,
            catStrip: this._catStrip,
            loc,
            lang,
            activeCtx,
            live,
            pre,
            patchUi: (patch, persist) => this._patchUiState(patch, persist),
            chapterAnchor: this._chapterSectionAnchor,
            docsUrl: (file) => this._docsUrl(file),
            recipesUrl: () => this._recipesUrl(),
            focusId: (id) => this._focusId(id),
            focusSelectors: (selectors) => this._focusSelectors(selectors),
            askAiAboutSymptom: (s) => this._askAiAboutSymptom(s),
            runAiCheck: () => void this._runAiCheck(),
            openHandbookChapter: (chapterNum) => this._openHandbookChapter(chapterNum),
            highlightRecommendation: (id) => this._highlightRecommendation(id),
            setupReset: {
              canReset: this._canResetSetupRecommendations(),
              pendingKey: this._setupResetConfirm.pending,
              busy: this._setupResetBusy,
              error: this._setupResetError,
              onRequestReset: (targetKey, triggerId) =>
                this._requestSetupReset(targetKey, triggerId),
              onCancelReset: () => this._setupResetConfirm.cancel(),
              onConfirmReset: (target) => void this._confirmSetupReset(target),
              onDismissError: () => {
                this._setupResetError = null;
              },
            },
            onRetry: () => void this._ensureTabModule(activeTab, true),
          })}
        </div>
        <div class="kc-card-footer card-footer">
          <span>${t.footer_prefix}</span>
          <span class="fg-footer-links">
            ${renderChromeExternalLink({
              href: "https://github.com/sponsors/manndreas",
              label: t.footer_sponsors,
              newTabLabel: t.external_link_suffix,
              extraClass: "footer-link",
            })}
            <span class="fg-footer-sep" aria-hidden="true">·</span>
            ${renderChromeExternalLink({
              href: "https://ko-fi.com/manndreas",
              label: t.footer_kofi,
              newTabLabel: t.external_link_suffix,
              extraClass: "footer-link",
            })}
          </span>
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce(CARD_TAG, KrautControlFieldGuideCard);

registerCustomCard(cardMeta(CARD_TAG).card);
