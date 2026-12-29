/**
 * KrautControl Interactive Field Guide Lovelace Card (`custom:kraut-control-field-guide-card`).
 *
 * TypeScript + Lit component providing:
 * 1. Interactive Leaf-Symptom & Pest Triage with botanical vector illustrations
 * 2. Standalone Read-Only AI Grow Check tab with direct symptom handoff
 * 3. Switchable Auto-Live Calculators (PPFD <-> DLI, Leaf VPD / Dew-Point, Night-Spike / g/m³, EC / PPM / RO Mix)
 * 4. Phase & Substrate Target Matrix with inline active live chips & multi-tent charts
 * 5. 2-Axis My Setup & Hardware Advisor with T0–T4 palette, importance icons & Settings Finder
 * 6. Searchable Single-Column Handbook & Alphabetical Glossary
 * 7. Zero-Config WebSocket hydration (`kraut_control/field_guide_config`) for custom user dashboards
 */

import { type CSSResult, html, LitElement, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { isSafeHttpUrl } from "../../markdown.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  consumeFieldGuideDeepLink,
  readLastActiveGrowbox,
  rememberActiveGrowbox,
  VALID_FIELD_GUIDE_TABS,
} from "../../shared/nav_handoff.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_INPUT_STYLES,
  KC_MARKDOWN_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
  FieldGuideConfig,
  FieldGuideTabKey,
  HomeAssistant,
  TentContext,
} from "../../types.ts";
import { cardConfigForm, cardMeta } from "../meta.ts";
import { focusAfterUpdate, focusFirstAvailable, handleRovingTabKeydown } from "../shared.ts";
import { FieldGuideAiController } from "./ai_controller.ts";
import { AsyncCacheLoader } from "./async_cache.ts";
import { FieldGuideCalcController } from "./calc_controller.ts";
import { buildSymptomPromptText, VALID_CALC_KINDS } from "./constants.ts";
import { FieldGuideHydrationController } from "./hydration_controller.ts";
import { readLiveTent } from "./live.ts";
import { FieldGuideLocaleController } from "./locale_controller.ts";
import { renderExternalLink } from "./primitives.ts";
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

const DEFAULT_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";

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
    KC_MARKDOWN_STYLES,
    FIELD_GUIDE_PRIMITIVE_STYLES,
    FIELD_GUIDE_STYLES,
  ];

  static override properties = {
    _tab: { state: true },
    _selectedTentIdx: { state: true },
    _tabLoadTick: { state: true },
    _ui: { state: true },
  };

  static _tabLoaders: FieldGuideTabLoaders = _DEFAULT_TAB_LOADERS;

  static _resetTabModuleCache(): void {
    _TAB_MODULE_LOADER.clear();
  }

  static getStubConfig(): FieldGuideConfig {
    return cardMeta("kraut-control-field-guide-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-field-guide-card");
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
  private _adoptedTabStyles = new Map<FieldGuideTabKey, CSSResult>();
  private _recHighlightTimer: ReturnType<typeof setTimeout> | null = null;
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

  constructor() {
    super();
    this._tab = "diagnostics";
    this._selectedTentIdx = 0;
    this._tabLoadTick = 0;
    this._ui = { ...DEFAULT_FIELD_GUIDE_UI_STATE };

    this._hydration = new FieldGuideHydrationController(this, {
      onScopeChanged: () => {
        this._restoredTabFromSession = false;
        this._appliedDeepLink = false;
        this._manualTentSelection = false;
        this._aiCtrl.resetScope();
        this._restoreSessionState();
      },
      onConfigApplied: (config, rawConfig) => this._onConfigApplied(config, rawConfig),
      onLanguageChanged: (rawLang) => {
        if (!this._localeCtrl.setLang(rawLang)) return false;
        if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
        this._localeCtrl.ensure();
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
          void this.updateComplete.then(() => {
            if (!this._hydration.disconnected && this._tab === "targets") {
              centerActivePhaseChart(this.shadowRoot);
            }
          });
        }
      },
    });
    this._aiCtrl = new FieldGuideAiController(this, {
      getHass: () => this._hydration.hass,
      getLocale: () => this._localeCtrl.data(),
      getLang: () => this._localeCtrl.lang,
      persistSession: () => this._persistSessionState(),
    });
    this._calcCtrl = new FieldGuideCalcController(this, {
      getLive: () => this._readLive(this._activeTent()),
      getFallbackTelemetry: () => this._hydration.config.live_telemetry,
      persistSession: () => this._persistSessionState(),
    });
    this._restoreSessionState();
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

  private _sessionSnapshot(): FieldGuideSessionSnapshot {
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
      aiStateByTent: this._aiCtrl.serialize(),
      ...this._calcCtrl.toSessionFields(),
    };
  }

  private _restoreSessionState(): void {
    const restored = readFieldGuideSession(
      this._hydration.rawConfig.growbox,
      this._sessionSnapshot(),
    );
    if (!restored) return;
    const p = restored.patch;
    if (p.tab !== undefined) this._tab = p.tab;
    if (restored.restoredTab) this._restoredTabFromSession = true;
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
      if (!this._hydration.disconnected) {
        this._ui = { ...this._ui, highlightedRecId: null };
      }
    }, 1800);
  }

  private _selectTab(tab: FieldGuideTabKey): void {
    this._tab = tab;
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    this._persistSessionState();
  }

  private _findTentIndex(
    contexts: readonly TentContext[],
    target: { entryId?: string | null; growbox?: string | null },
  ): number {
    const entryId = target.entryId?.trim();
    if (entryId) {
      const byId = contexts.findIndex((c) => c.entry_id === entryId);
      if (byId >= 0) return byId;
    }
    const rawName = target.growbox?.trim();
    if (rawName) {
      const norm = normalizeScopeKey(rawName);
      const byName = contexts.findIndex(
        (c) => c.entry_id === rawName || normalizeScopeKey(c.name || "") === norm,
      );
      if (byName >= 0) return byName;
    }
    return -1;
  }

  private _resolveTentSelection(config: FieldGuideConfig): void {
    const contexts = this._hydration.tentContexts();
    if (contexts.length === 0) return;

    if (typeof config.growbox === "string" && config.growbox.trim()) {
      const idx = this._findTentIndex(contexts, {
        entryId: config.growbox,
        growbox: config.growbox,
      });
      if (idx >= 0) {
        this._selectedTentIdx = idx;
        this._selectedTentEntryId = contexts[idx]?.entry_id ?? null;
        return;
      }
    }

    if (this._pendingDeepLinkTent) {
      const idx = this._findTentIndex(contexts, this._pendingDeepLinkTent);
      this._pendingDeepLinkTent = null;
      if (idx >= 0) {
        this._selectedTentIdx = idx;
        this._selectedTentEntryId = contexts[idx]?.entry_id ?? null;
        if (this._selectedTentEntryId) {
          rememberActiveGrowbox(this._selectedTentEntryId, contexts[idx]?.name);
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
          this._selectedTentIdx = idx;
          this._selectedTentEntryId = contexts[idx]?.entry_id ?? null;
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

    if (this._selectedTentIdx >= contexts.length || this._selectedTentIdx < 0) {
      this._selectedTentIdx = 0;
    }
    this._selectedTentEntryId = contexts[this._selectedTentIdx]?.entry_id ?? null;
  }

  private _openHandbookChapter(chapterNum: string): void {
    this._tab = "chapters";
    this._pendingChapterNum = chapterNum;
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    this._ui = { ...this._ui, handbookMode: "chapters", search: "", chapterPartIdx: null };
    this._persistSessionState();
    void this._ensureTabModule("chapters");
  }

  private _onConfigApplied(config: FieldGuideConfig, rawConfig: FieldGuideConfig): void {
    const haLang = this._hydration.hass?.locale?.language || this._hydration.hass?.language;
    const effectiveLang = haLang || config.language;
    if (effectiveLang) this._localeCtrl.setLang(effectiveLang);

    // Honor explicit YAML initial_tab, but let an active deep-link or restored session tab
    // win (without letting backend-hydrated initial_tab overwrite local state).
    if (
      !this._appliedDeepLink &&
      config.initial_tab &&
      VALID_FIELD_GUIDE_TABS.includes(config.initial_tab) &&
      config.initial_tab === rawConfig.initial_tab &&
      (!this._restoredTabFromSession || config.initial_tab !== "diagnostics")
    ) {
      this._tab = config.initial_tab;
    }
    this._resolveTentSelection(config);
    const activeCtx = this._activeTent();
    if (!this._geneticsManual) {
      const rawGen = activeCtx?.genetics || config.active_genetics;
      if (rawGen) {
        const nextGenetics = rawGen === "autoflower" ? "autoflower" : "photoperiod";
        if (this._ui.genetics !== nextGenetics) {
          this._ui = { ...this._ui, genetics: nextGenetics };
        }
      }
    }
    if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
    this._localeCtrl.ensure();
    void this._ensureTabModule(this._resolvedActiveTab());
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
      this._pendingChapterNum = link.chapterNum;
    }
    if (link.entryId || link.growbox) {
      this._pendingDeepLinkTent = {
        ...(link.entryId ? { entryId: link.entryId } : {}),
        ...(link.growbox ? { growbox: link.growbox } : {}),
      };
      this._resolveTentSelection(this._hydration.config);
    }
    if (link.symptomId) {
      this._pendingSymptomId = link.symptomId;
    }
    if (link.calcKind && VALID_CALC_KINDS.includes(link.calcKind as CalculatorKey)) {
      this._calcCtrl.setKind(link.calcKind as CalculatorKey);
    }
    if (Object.keys(uiPatch).length > 0) {
      this._ui = { ...this._ui, ...uiPatch };
    }
    this._persistSessionState();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._applyPendingDeepLink();
  }

  override disconnectedCallback(): void {
    this._clearRecHighlight();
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
    return 7;
  }

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-field-guide-card").gridOptions };
  }

  private _activeTent(): TentContext | null {
    const list = this._hydration.tentContexts();
    if (!list.length) return null;
    const idx =
      this._selectedTentIdx >= list.length || this._selectedTentIdx < 0 ? 0 : this._selectedTentIdx;
    return this._hydration.withLivePhase(list[idx]);
  }

  private _readLive(ctx: TentContext | null): LiveTentReading | null {
    return readLiveTent(ctx, this._hydration.hass);
  }

  private _docsUrl(file: string): string {
    const loc = this._localeCtrl.data();
    const docsLang = loc?.docs_lang || this._localeCtrl.lang;
    const rawBase = String(this._hydration.config.docs_base_url || DEFAULT_DOCS_BASE).replace(
      /\/+$/,
      "",
    );
    const base = isSafeHttpUrl(rawBase) ? rawBase : DEFAULT_DOCS_BASE;
    return `${base}/${docsLang}/${file}`;
  }

  private _recipesUrl(): string {
    const raw = String(this._hydration.config.hardware_recipes_url || "").trim();
    return isSafeHttpUrl(raw) ? raw : DEFAULT_HARDWARE_RECIPES_URL;
  }

  private _tabKeys(): FieldGuideTabKey[] {
    const keys: FieldGuideTabKey[] = ["diagnostics"];
    if (this._hydration.tentContexts().some((c) => Boolean(c.ai_task_entity && c.entities?.status)))
      keys.push("ai_check");
    keys.push("calculators", "targets");
    const reports = this._hydration.config.setup_advisor;
    if (Array.isArray(reports) && reports.length > 0) keys.push("setup");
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
    const cached = this._getCachedTabModule(tab);
    if (cached) {
      this._tabErrors.delete(tab);
      return Promise.resolve(cached);
    }
    // Block repeated auto-imports from willUpdate/render after a failure until manual retry.
    if (!forceRetry && this._tabErrors.has(tab)) return Promise.resolve(null);
    if (this._tabErrors.delete(tab) && !this._hydration.disconnected) this._tabLoadTick += 1;

    return _TAB_MODULE_LOADER
      .load(tab, () => KrautControlFieldGuideCard._tabLoaders[tab]())
      .then((mod) => {
        this._tabErrors.delete(tab);
        if (!this._hydration.disconnected) this._tabLoadTick += 1;
        return mod as FieldGuideTabModuleMap[K];
      })
      .catch((err: unknown) => {
        this._tabErrors.set(tab, extractHaErrorMessage(err, undefined, this._localeCtrl.lang));
        if (!this._hydration.disconnected) this._tabLoadTick += 1;
        return null;
      });
  }

  private _focusId(id: string): void {
    focusAfterUpdate(this, `#${id}`, () => !this._hydration.disconnected);
  }

  private _focusSelectors(selectors: readonly string[]): void {
    focusFirstAvailable(this, selectors, () => !this._hydration.disconnected);
  }

  private _askAiAboutSymptom(symptom: TriageSymptom): void {
    const ctx = this._activeTent();
    const loc = this._localeCtrl.data();
    if (!ctx || !loc) return;
    this._aiCtrl.setFocus(ctx, buildSymptomPromptText(symptom, loc.ui));
    this._tab = "ai_check";
    this._persistSessionState();
    void this._ensureTabModule("ai_check")
      .then(() => this.updateComplete)
      .then(() => {
        if (!this._hydration.disconnected && this._tab === "ai_check") {
          this.shadowRoot?.getElementById("in-ai-focus")?.focus?.();
        }
      });
  }

  async _runAiCheck(): Promise<void> {
    await this._aiCtrl.runCheck(this._activeTent());
  }

  private _onTabKeydown(ev: KeyboardEvent): void {
    const target = ev.currentTarget as HTMLButtonElement | null;
    const keyAttr = target?.getAttribute("data-tab") as FieldGuideTabKey | null;
    if (!keyAttr) return;
    handleRovingTabKeydown(ev, this._tabKeys(), keyAttr, (nextTab) => {
      this._selectTab(nextTab);
      this._focusId(`tab-${nextTab}`);
    });
  }

  private _onTentSelectChange(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    if (!sel) return;
    const idx = Number(sel.value);
    if (!Number.isInteger(idx) || idx < 0) return;
    this._manualTentSelection = true;
    this._selectedTentIdx = idx;
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    const nextCtx = this._activeTent();
    this._selectedTentEntryId = nextCtx?.entry_id ?? null;
    if (nextCtx?.entry_id) {
      rememberActiveGrowbox(nextCtx.entry_id, nextCtx.name);
    }
    const uiPatch: Partial<FieldGuideUiState> = { checklistOpenOverride: null };
    if (!this._geneticsManual && nextCtx?.genetics) {
      uiPatch.genetics = nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
    }
    this._ui = { ...this._ui, ...uiPatch };
    this._calcCtrl.clearDirtyAndSync();
    this._persistSessionState();
  }

  protected override willUpdate(): void {
    const list = this._hydration.tentContexts();
    if (list.length > 0 && (this._selectedTentIdx >= list.length || this._selectedTentIdx < 0)) {
      this._selectedTentIdx = 0;
    }
    void this._ensureTabModule(this._resolvedActiveTab());
    const loc = this._localeCtrl.data();
    if (!loc) {
      this._localeCtrl.ensure();
      return;
    }
    const zones = loc.triage_zones || [];
    if (zones.length > 0) {
      if (this._pendingSymptomId) {
        const targetSym = this._pendingSymptomId;
        this._pendingSymptomId = null;
        for (const z of zones) {
          if ((z.symptoms || []).some((s) => s.id === targetSym)) {
            this._ui = { ...this._ui, zoneId: z.id, symptomId: targetSym };
            break;
          }
        }
      }
      const zone = zones.find((z) => z.id === this._ui.zoneId) || zones[0];
      const syms = zone.symptoms || [];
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
      tab: this._tab,
      ui: this._ui,
      tabStrip: this._tabStrip,
      symStrip: this._symStrip,
      catStrip: this._catStrip,
      pendingChapterNum: this._pendingChapterNum,
      onChapterScrolled: () => {
        this._pendingChapterNum = null;
      },
    });
  }

  protected override render(): TemplateResult {
    void this._hydration.liveTick;
    void this._tabLoadTick;

    const loc = this._localeCtrl.data();
    const lang = this._localeCtrl.lang;
    const pre = lang === "de" ? PRE_LOCALE_TEXT.de : PRE_LOCALE_TEXT.en;
    if (!loc || this._hydration.isHydrating) {
      return renderPreLocaleCard(lang, pre, this._localeCtrl.error, (l) =>
        this._localeCtrl.ensure(l, true),
      );
    }

    const t = loc.ui;
    const tabKeys = this._tabKeys();
    const activeTab: FieldGuideTabKey = tabKeys.includes(this._tab) ? this._tab : "diagnostics";
    const activeCtx = this._activeTent();
    const live = this._readLive(activeCtx);

    return html`
      <ha-card>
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
        <div id=${`panel-${activeTab}`} role="tabpanel" aria-labelledby=${`tab-${activeTab}`}>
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
            docsUrl: (file) => this._docsUrl(file),
            recipesUrl: () => this._recipesUrl(),
            focusId: (id) => this._focusId(id),
            focusSelectors: (selectors) => this._focusSelectors(selectors),
            askAiAboutSymptom: (s) => this._askAiAboutSymptom(s),
            runAiCheck: () => void this._runAiCheck(),
            openHandbookChapter: (chapterNum) => this._openHandbookChapter(chapterNum),
            highlightRecommendation: (id) => this._highlightRecommendation(id),
            onRetry: () => void this._ensureTabModule(activeTab, true),
          })}
        </div>
        <div class="kc-card-footer card-footer">
          <span>${t.footer_prefix}</span>
          <span class="fg-footer-links">
            ${renderExternalLink("https://github.com/sponsors/manndreas", t.footer_sponsors, {
              className: "footer-link",
              externalSuffix: t.external_link_suffix,
            })}
            <span class="fg-footer-sep" aria-hidden="true">·</span>
            ${renderExternalLink("https://ko-fi.com/manndreas", t.footer_kofi, {
              className: "footer-link",
              externalSuffix: t.external_link_suffix,
            })}
          </span>
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-field-guide-card", KrautControlFieldGuideCard);

registerCustomCard(cardMeta("kraut-control-field-guide-card").card);
