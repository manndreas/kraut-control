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
  VALID_FIELD_GUIDE_TABS,
} from "../../shared/field_guide_links.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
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
import { FieldGuideAiController } from "./ai_controller.ts";
import { FieldGuideCalcController } from "./calc_controller.ts";
import { buildSymptomPromptText } from "./constants.ts";
import { FieldGuideHydrationController } from "./hydration_controller.ts";
import { readLiveTent } from "./live.ts";
import { FieldGuideLocaleController } from "./locale_controller.ts";
import { renderExternalLink } from "./primitives.ts";
import {
  adoptTabStyle,
  centerActivePhaseChart,
  type FieldGuideRenderHost,
  type FieldGuideTabModuleMap,
  type FieldGuideUiState,
  PRE_LOCALE_TEXT,
  renderActiveTabPanel,
  renderFieldGuideHeader,
  renderFieldGuideTabBar,
  renderPreLocaleCard,
  resolveTabKeyNav,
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
import type {
  GeneticsMode,
  HandbookMode,
  LiveTentReading,
  PhaseChartMetric,
  SettingsFinderSource,
  TriageSymptom,
} from "./types.ts";

const DEFAULT_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";

export type { FieldGuideTabModuleMap };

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

const _TAB_MODULE_CACHE: Partial<FieldGuideTabModuleMap> = {};
const _TAB_MODULE_INFLIGHT = new Map<FieldGuideTabKey, Promise<unknown>>();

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
    KC_DIVIDER_LIST_STYLES,
    FIELD_GUIDE_PRIMITIVE_STYLES,
    FIELD_GUIDE_STYLES,
  ];

  static override properties = {
    _tab: { state: true },
    _handbookMode: { state: true },
    _glossaryCategoryIdx: { state: true },
    _selectedTentIdx: { state: true },
    _zoneId: { state: true },
    _symptomId: { state: true },
    _diagSearch: { state: true },
    _genetics: { state: true },
    _phaseChartMetric: { state: true },
    _search: { state: true },
    _tabLoadTick: { state: true },
    _checklistOpenOverride: { state: true },
    _highlightedRecId: { state: true },
    _settingsFinderOpen: { state: true },
    _settingsFinderQuery: { state: true },
    _settingsFinderSource: { state: true },
  };

  static _tabLoaders: FieldGuideTabLoaders = _DEFAULT_TAB_LOADERS;

  static _resetTabModuleCache(): void {
    for (const key of VALID_FIELD_GUIDE_TABS) {
      delete _TAB_MODULE_CACHE[key];
    }
    _TAB_MODULE_INFLIGHT.clear();
  }

  static getStubConfig(): FieldGuideConfig {
    return cardMeta("kraut-control-field-guide-card").stubConfig();
  }

  static getConfigForm(): Record<string, unknown> {
    return cardConfigForm("kraut-control-field-guide-card");
  }

  private _pendingChapterNum: string | null = null;
  private _geneticsManual = false;
  private _restoredTabFromSession = false;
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
  declare private _handbookMode: HandbookMode;
  declare private _glossaryCategoryIdx: number | null;
  declare private _selectedTentIdx: number;
  declare private _zoneId: string;
  declare private _symptomId: string;
  declare private _diagSearch: string;
  declare private _genetics: GeneticsMode;
  declare private _phaseChartMetric: PhaseChartMetric;
  declare private _search: string;
  declare private _tabLoadTick: number;
  declare private _checklistOpenOverride: boolean | null;
  declare private _highlightedRecId: string | null;
  declare private _settingsFinderOpen: boolean;
  declare private _settingsFinderQuery: string;
  declare private _settingsFinderSource: SettingsFinderSource | null;

  private readonly _renderHostRef: FieldGuideRenderHost;

  constructor() {
    super();
    this._tab = "diagnostics";
    this._handbookMode = "chapters";
    this._glossaryCategoryIdx = null;
    this._selectedTentIdx = 0;
    this._zoneId = "lower";
    this._symptomId = "n_def";
    this._diagSearch = "";
    this._genetics = "photoperiod";
    this._phaseChartMetric = "vpd";
    this._search = "";
    this._tabLoadTick = 0;
    this._checklistOpenOverride = null;
    this._highlightedRecId = null;
    this._settingsFinderOpen = false;
    this._settingsFinderQuery = "";
    this._settingsFinderSource = null;

    this._hydration = new FieldGuideHydrationController(this, {
      onScopeChanged: () => {
        this._restoredTabFromSession = false;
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
      persistSession: () => this._persistSessionState(),
    });
    this._calcCtrl = new FieldGuideCalcController(this, {
      getLive: () => this._readLive(this._activeTent()),
      getFallbackTelemetry: () => this._hydration.config.live_telemetry,
      persistSession: () => this._persistSessionState(),
    });
    const card = this;
    this._renderHostRef = {
      eventTarget: card,
      get shadowRoot() {
        return card.shadowRoot;
      },
      hydration: card._hydration,
      aiCtrl: card._aiCtrl,
      calcCtrl: card._calcCtrl,
      symStrip: card._symStrip,
      catStrip: card._catStrip,
      get state(): FieldGuideUiState {
        return {
          zoneId: card._zoneId,
          symptomId: card._symptomId,
          diagSearch: card._diagSearch,
          genetics: card._genetics,
          phaseChartMetric: card._phaseChartMetric,
          handbookMode: card._handbookMode,
          search: card._search,
          glossaryCategoryIdx: card._glossaryCategoryIdx,
          checklistOpenOverride: card._checklistOpenOverride,
          highlightedRecId: card._highlightedRecId,
          settingsFinderOpen: card._settingsFinderOpen,
          settingsFinderQuery: card._settingsFinderQuery,
          settingsFinderSource: card._settingsFinderSource,
        };
      },
      patchState: (patch, persist) => card._patchUiState(patch, persist),
      docsUrl: (file) => card._docsUrl(file),
      recipesUrl: () => card._recipesUrl(),
      withActiveTent: (fn) => card._withActiveTent(fn),
      focusShadowId: (id) => card._focusShadowId(id),
      focusShadowSelector: (selector, fallbackSelector) =>
        card._focusShadowSelector(selector, fallbackSelector),
      askAiAboutSymptom: (s) => card._askAiAboutSymptom(s),
      runAiCheck: () => card._runAiCheck(),
      highlightRecommendation: (id) => card._highlightRecommendation(id),
    };
    this._restoreSessionState();
  }

  private _patchUiState(
    patch: Partial<FieldGuideUiState> & { geneticsManual?: boolean },
    persist = false,
  ): void {
    if (patch.zoneId !== undefined) this._zoneId = patch.zoneId;
    if (patch.symptomId !== undefined) this._symptomId = patch.symptomId;
    if (patch.diagSearch !== undefined) this._diagSearch = patch.diagSearch;
    if (patch.genetics !== undefined) this._genetics = patch.genetics;
    if (patch.geneticsManual !== undefined) this._geneticsManual = patch.geneticsManual;
    if (patch.phaseChartMetric !== undefined) this._phaseChartMetric = patch.phaseChartMetric;
    if (patch.handbookMode !== undefined) this._handbookMode = patch.handbookMode;
    if (patch.search !== undefined) this._search = patch.search;
    if (patch.glossaryCategoryIdx !== undefined)
      this._glossaryCategoryIdx = patch.glossaryCategoryIdx;
    if (patch.checklistOpenOverride !== undefined)
      this._checklistOpenOverride = patch.checklistOpenOverride;
    if (patch.highlightedRecId !== undefined) this._highlightedRecId = patch.highlightedRecId;
    if (patch.settingsFinderOpen !== undefined) this._settingsFinderOpen = patch.settingsFinderOpen;
    if (patch.settingsFinderQuery !== undefined)
      this._settingsFinderQuery = patch.settingsFinderQuery;
    if (patch.settingsFinderSource !== undefined)
      this._settingsFinderSource = patch.settingsFinderSource;
    if (persist) this._persistSessionState();
  }

  private _sessionSnapshot(): FieldGuideSessionSnapshot {
    return {
      tab: this._tab,
      handbookMode: this._handbookMode,
      glossaryCategoryIdx: this._glossaryCategoryIdx,
      selectedTentIdx: this._selectedTentIdx,
      zoneId: this._zoneId,
      symptomId: this._symptomId,
      search: this._search,
      genetics: this._genetics,
      geneticsManual: this._geneticsManual,
      phaseChartMetric: this._phaseChartMetric,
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
    if (p.handbookMode !== undefined) this._handbookMode = p.handbookMode;
    if (p.glossaryCategoryIdx !== undefined) this._glossaryCategoryIdx = p.glossaryCategoryIdx;
    if (p.selectedTentIdx !== undefined) this._selectedTentIdx = p.selectedTentIdx;
    if (p.zoneId !== undefined) this._zoneId = p.zoneId;
    if (p.symptomId !== undefined) this._symptomId = p.symptomId;
    if (p.search !== undefined) this._search = p.search;
    if (p.genetics !== undefined) this._genetics = p.genetics;
    if (p.geneticsManual !== undefined) this._geneticsManual = p.geneticsManual;
    if (p.phaseChartMetric !== undefined) this._phaseChartMetric = p.phaseChartMetric;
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
    this._highlightedRecId = null;
  }

  private _highlightRecommendation(elementId: string): void {
    this._clearRecHighlight();
    this._highlightedRecId = elementId;
    this._recHighlightTimer = setTimeout(() => {
      this._recHighlightTimer = null;
      if (!this._hydration.disconnected) this._highlightedRecId = null;
    }, 1800);
  }

  private _onConfigApplied(config: FieldGuideConfig, rawConfig: FieldGuideConfig): void {
    const haLang = this._hydration.hass?.locale?.language || this._hydration.hass?.language;
    const effectiveLang = haLang || config.language;
    if (effectiveLang) this._localeCtrl.setLang(effectiveLang);

    // Honor explicit YAML initial_tab, but let a restored session tab beat the "diagnostics"
    // stub default from getStubConfig() while ignoring backend-hydrated initial_tab values.
    if (
      config.initial_tab &&
      VALID_FIELD_GUIDE_TABS.includes(config.initial_tab) &&
      config.initial_tab === rawConfig.initial_tab &&
      (!this._restoredTabFromSession || config.initial_tab !== "diagnostics")
    ) {
      this._tab = config.initial_tab;
    }
    if (typeof config.growbox === "string" && config.growbox.trim()) {
      const target = normalizeScopeKey(config.growbox);
      const idx = this._hydration
        .tentContexts()
        .findIndex(
          (c) => c.entry_id === config.growbox || normalizeScopeKey(c.name || "") === target,
        );
      if (idx >= 0) this._selectedTentIdx = idx;
    }
    const activeCtx = this._activeTent();
    if (!this._geneticsManual) {
      const rawGen = activeCtx?.genetics || config.active_genetics;
      if (rawGen) this._genetics = rawGen === "autoflower" ? "autoflower" : "photoperiod";
    }
    if (!this._calcCtrl.dirty) this._calcCtrl.syncLive();
    this._localeCtrl.ensure();
    void this._ensureTabModule(this._resolvedActiveTab());
  }

  private _applyPendingDeepLink(): void {
    const link = consumeFieldGuideDeepLink();
    if (!link) return;
    this._tab = link.tab;
    this._restoredTabFromSession = true;
    if (link.handbookMode) this._handbookMode = link.handbookMode;
    if (link.chapterNum) {
      this._search = "";
      this._pendingChapterNum = link.chapterNum;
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
    if (!forceRetry && this._tabErrors.has(tab)) return Promise.resolve(null);
    if (this._tabErrors.delete(tab) && !this._hydration.disconnected) this._tabLoadTick += 1;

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
        if (!this._hydration.disconnected) this._tabLoadTick += 1;
        return mod;
      })
      .catch((err: unknown) => {
        this._tabErrors.set(tab, extractHaErrorMessage(err));
        if (!this._hydration.disconnected) this._tabLoadTick += 1;
        return null;
      });
  }

  private _withActiveTent(fn: (ctx: TentContext) => void): void {
    const ctx = this._activeTent();
    if (ctx) fn(ctx);
  }

  private _focusShadowId(id: string): void {
    void this.updateComplete.then(() => {
      if (this._hydration.disconnected) return;
      const el = this.shadowRoot?.getElementById(id);
      if (el && typeof el.focus === "function") el.focus();
    });
  }

  private _focusShadowSelector(selector: string, fallbackSelector?: string): void {
    void this.updateComplete.then(() => {
      if (this._hydration.disconnected) return;
      const el =
        this.shadowRoot?.querySelector<HTMLElement>(selector) ??
        (fallbackSelector ? this.shadowRoot?.querySelector<HTMLElement>(fallbackSelector) : null);
      if (el && typeof el.focus === "function") el.focus();
    });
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
          this._focusShadowId("in-ai-focus");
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
    const nextTab = resolveTabKeyNav(this._tabKeys(), keyAttr, ev.key);
    if (!nextTab) return;
    ev.preventDefault();
    this._tab = nextTab;
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    this._persistSessionState();
    this._focusShadowId(`tab-${nextTab}`);
  }

  private _onTentSelectChange(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    if (!sel) return;
    const idx = Number(sel.value);
    if (!Number.isInteger(idx) || idx < 0) return;
    this._selectedTentIdx = idx;
    this._aiCtrl.setSourcesOpen(false);
    this._checklistOpenOverride = null;
    this._aiCtrl.clearCopyState();
    this._clearRecHighlight();
    const nextCtx = this._activeTent();
    if (!this._geneticsManual && nextCtx?.genetics) {
      this._genetics = nextCtx.genetics === "autoflower" ? "autoflower" : "photoperiod";
    }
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
      const zone = zones.find((z) => z.id === this._zoneId) || zones[0];
      if (zone.id !== this._zoneId) this._zoneId = zone.id;
      const syms = zone.symptoms || [];
      if (syms.length > 0 && !syms.some((s) => s.id === this._symptomId)) {
        this._symptomId = syms[0].id;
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
      _TAB_MODULE_CACHE[activeTab]?.TAB_STYLES,
    );
    syncFieldGuideLayout({
      root: this.shadowRoot,
      changed,
      tab: this._tab,
      handbookMode: this._handbookMode,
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
    if (!loc) {
      return renderPreLocaleCard(lang, pre, this._localeCtrl.error, (l) =>
        this._localeCtrl.ensure(l, true),
      );
    }

    const t = loc.ui;
    const tabKeys = this._tabKeys();
    const activeTab: FieldGuideTabKey = tabKeys.includes(this._tab) ? this._tab : "diagnostics";
    const activeCtx = this._activeTent();
    const live = this._readLive(activeCtx);
    adoptTabStyle(
      this.shadowRoot,
      this._adoptedTabStyles,
      activeTab,
      _TAB_MODULE_CACHE[activeTab]?.TAB_STYLES,
    );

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
          onSelectTab: (key) => {
            this._tab = key;
            this._aiCtrl.setSourcesOpen(false);
            this._aiCtrl.clearCopyState();
            this._clearRecHighlight();
            this._persistSessionState();
          },
          onKeydown: (ev) => this._onTabKeydown(ev),
        })}
        <div id=${`panel-${activeTab}`} role="tabpanel" aria-labelledby=${`tab-${activeTab}`}>
          ${renderActiveTabPanel({
            activeTab,
            tabError: this._tabErrors.get(activeTab),
            cache: _TAB_MODULE_CACHE,
            host: this._renderHostRef,
            loc,
            lang,
            activeCtx,
            live,
            pre,
            onRetry: () => void this._ensureTabModule(activeTab, true),
          })}
        </div>
        <div class="kc-card-footer card-footer">
          <span>${t.footer_prefix}</span>
          <span class="fg-footer-links">
            ${renderExternalLink("https://github.com/sponsors/manndreas", t.footer_sponsors, {
              className: "footer-link",
            })}
            <span class="fg-footer-sep" aria-hidden="true">·</span>
            ${renderExternalLink("https://ko-fi.com/manndreas", t.footer_kofi, {
              className: "footer-link",
            })}
          </span>
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-field-guide-card", KrautControlFieldGuideCard);

registerCustomCard(cardMeta("kraut-control-field-guide-card").card);
