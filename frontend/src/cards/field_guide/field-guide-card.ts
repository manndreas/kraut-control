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

import { type CSSResult, html, LitElement, nothing, type TemplateResult } from "lit";

import "../../components/tooltip.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import {
  KC_ALERT_STYLES,
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_INPUT_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type {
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
  TentContext,
  TriageSymptom,
} from "../../types.ts";
import { cardMeta } from "../meta.ts";
import { dispatchMoreInfo, navigateToLovelacePath } from "../shared.ts";
import { FieldGuideAiController } from "./ai_controller.ts";
import { FieldGuideCalcController } from "./calc_controller.ts";
import { buildSymptomPromptText } from "./constants.ts";
import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "./fallbacks.ts";
import { readLiveTent } from "./live.ts";
import { FieldGuideLocaleController } from "./locale_controller.ts";
import { ScrollStripController } from "./scroll_strip_controller.ts";
import {
  consumeFieldGuideDeepLink,
  type FieldGuideSessionSnapshot,
  normalizeScopeKey,
  readFieldGuideSession,
  VALID_FIELD_GUIDE_TABS,
  writeFieldGuideSession,
} from "./session_state.ts";
import { FIELD_GUIDE_STYLES } from "./styles.ts";

const DEFAULT_DOCS_BASE = "https://github.com/manndreas/kraut-control/blob/main/docs/guide";
const DEFAULT_HARDWARE_RECIPES_URL =
  "https://github.com/manndreas/kraut-control/blob/main/docs/HARDWARE_RECIPES.md";

type OptionalTabStyles<T> = Omit<T, "TAB_STYLES"> & { readonly TAB_STYLES?: CSSResult };

export interface FieldGuideTabModuleMap {
  diagnostics: OptionalTabStyles<typeof import("./tabs/diagnostics.ts")>;
  ai_check: OptionalTabStyles<typeof import("./tabs/ai_check.ts")>;
  calculators: OptionalTabStyles<typeof import("./tabs/calculators.ts")>;
  targets: OptionalTabStyles<typeof import("./tabs/targets.ts")>;
  setup: OptionalTabStyles<typeof import("./tabs/setup.ts")>;
  chapters: OptionalTabStyles<typeof import("./tabs/chapters.ts")>;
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

const _TAB_MODULE_CACHE: Partial<FieldGuideTabModuleMap> = {};
const _TAB_MODULE_INFLIGHT = new Map<FieldGuideTabKey, Promise<unknown>>();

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
    _liveTick: { state: true },
    _tabLoadTick: { state: true },
    _checklistOpenOverride: { state: true },
    _highlightedRecId: { state: true },
    _settingsFinderOpen: { state: true },
    _settingsFinderQuery: { state: true },
  };

  static _tabLoaders: FieldGuideTabLoaders = _DEFAULT_TAB_LOADERS;

  static _resetTabModuleCache(): void {
    for (const key of VALID_FIELD_GUIDE_TABS) {
      delete _TAB_MODULE_CACHE[key];
    }
    _TAB_MODULE_INFLIGHT.clear();
  }

  static getStubConfig(): FieldGuideConfig {
    return cardMeta("kraut-control-field-guide-card").stubConfig() as unknown as FieldGuideConfig;
  }

  private _rawConfig: FieldGuideConfig = {};
  private _pendingChapterNum: string | null = null;
  private _hass: HomeAssistant | null = null;
  private _geneticsManual = false;
  private _restoredTabFromSession = false;
  private _lastLiveSig = "";
  private _hydrated = false;
  private _hydrating = false;
  private _hydrateFailed = false;
  private _hydrateSeq = 0;
  private _disconnected = false;
  private _tabErrors = new Map<FieldGuideTabKey, string>();
  private _adoptedTabStyles = new Map<FieldGuideTabKey, CSSResult>();
  private _recHighlightTimer: ReturnType<typeof setTimeout> | null = null;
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

  declare private _config: FieldGuideConfig;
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
  declare private _liveTick: number;
  declare private _tabLoadTick: number;
  declare private _checklistOpenOverride: boolean | null;
  declare private _highlightedRecId: string | null;
  declare private _settingsFinderOpen: boolean;
  declare private _settingsFinderQuery: string;

  constructor() {
    super();
    this._config = {};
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
    this._liveTick = 0;
    this._tabLoadTick = 0;
    this._checklistOpenOverride = null;
    this._highlightedRecId = null;
    this._settingsFinderOpen = false;
    this._settingsFinderQuery = "";
    this._localeCtrl = new FieldGuideLocaleController(this, {
      getConfig: () => this._config,
      onLoaded: () => {
        if (this._tab === "targets") {
          void this.updateComplete.then(() => {
            if (!this._disconnected && this._tab === "targets") {
              this._centerActivePhaseChart();
            }
          });
        }
      },
    });
    this._aiCtrl = new FieldGuideAiController(this, {
      getHass: () => this._hass,
      getLocale: () => this._localeCtrl.data(),
      persistSession: () => this._persistSessionState(),
    });
    this._calcCtrl = new FieldGuideCalcController(this, {
      getLive: () => this._readLive(this._activeTent()),
      getFallbackTelemetry: () => this._config.live_telemetry,
      persistSession: () => this._persistSessionState(),
    });
    this._restoreSessionState();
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
    const restored = readFieldGuideSession(this._rawConfig.growbox, this._sessionSnapshot());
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
    writeFieldGuideSession(this._rawConfig.growbox, this._sessionSnapshot());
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
      this._localeCtrl.setLang(effectiveLang);
    }
    // Honor explicit YAML initial_tab, but let a restored session tab beat the "diagnostics"
    // stub default from getStubConfig() while ignoring backend-hydrated initial_tab values.
    if (
      config.initial_tab &&
      VALID_FIELD_GUIDE_TABS.includes(config.initial_tab) &&
      config.initial_tab === this._rawConfig.initial_tab &&
      (!this._restoredTabFromSession || config.initial_tab !== "diagnostics")
    ) {
      this._tab = config.initial_tab;
    }
    if (typeof config.growbox === "string" && config.growbox.trim()) {
      const target = normalizeScopeKey(config.growbox);
      const list = this._tentContexts();
      const idx = list.findIndex(
        (c) => c.entry_id === config.growbox || normalizeScopeKey(c.name || "") === target,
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
    if (!this._calcCtrl.dirty) {
      this._calcCtrl.syncLive();
    }
    this._localeCtrl.ensure();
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

  private _applyPendingDeepLink(): void {
    const link = consumeFieldGuideDeepLink();
    if (!link) return;
    this._tab = link.tab;
    this._restoredTabFromSession = true;
    if (link.handbookMode) {
      this._handbookMode = link.handbookMode;
    }
    if (link.chapterNum) {
      this._search = "";
      this._pendingChapterNum = link.chapterNum;
    }
    this._persistSessionState();
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this._disconnected = false;
    this._applyPendingDeepLink();
    if (!this._hydrated && this._hass && !this._hydrating) {
      this._hydrateFailed = false;
      void this._hydrateFromBackend();
    }
  }

  override disconnectedCallback(): void {
    this._disconnected = true;
    this._hydrateSeq += 1;
    this._hydrating = false;
    this._clearRecHighlight();
    super.disconnectedCallback();
  }

  setConfig(config: FieldGuideConfig): void {
    const prevScope = String(this._rawConfig.growbox || "").trim();
    this._rawConfig = config || {};
    if (String(this._rawConfig.growbox || "").trim() !== prevScope) {
      this._restoredTabFromSession = false;
      this._aiCtrl.resetScope();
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
    if (raw && this._localeCtrl.setLang(raw)) {
      if (!this._calcCtrl.dirty) {
        this._calcCtrl.syncLive();
      }
      this._localeCtrl.ensure();
      this._lastLiveSig = this._computeLiveSignature(hass);
      return;
    }
    const nextSig = this._computeLiveSignature(hass);
    if (nextSig !== this._lastLiveSig) {
      this._lastLiveSig = nextSig;
      if (!this._calcCtrl.dirty) {
        this._calcCtrl.syncLive();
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

  getGridOptions(): Record<string, unknown> {
    return { ...cardMeta("kraut-control-field-guide-card").gridOptions };
  }

  private _tentContexts(): TentContext[] {
    return Array.isArray(this._config.tent_contexts) ? this._config.tent_contexts : [];
  }

  private _withLivePhase(ctx: TentContext): TentContext {
    const phaseEid = ctx.entities?.phase;
    if (!phaseEid || !this._hass?.states) return ctx;
    const raw = this._hass.states[phaseEid]?.state;
    if (!raw || raw === "unavailable" || raw === "unknown" || raw === ctx.phase) {
      return ctx;
    }
    return { ...ctx, phase: raw };
  }

  private _activeTent(): TentContext | null {
    const list = this._tentContexts();
    if (!list.length) return null;
    const idx =
      this._selectedTentIdx >= list.length || this._selectedTentIdx < 0 ? 0 : this._selectedTentIdx;
    return this._withLivePhase(list[idx]);
  }

  private _readLive(ctx: TentContext | null): LiveTentReading | null {
    return readLiveTent(ctx, this._hass);
  }

  private _docsUrl(file: string): string {
    const loc = this._localeCtrl.data();
    const docsLang = loc?.docs_lang || this._localeCtrl.lang;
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

  private _allLiveEntries(): LiveEntryChartPoint[] {
    return this._tentContexts().map((rawCtx) => {
      const ctx = this._withLivePhase(rawCtx);
      return {
        name: ctx.name,
        phase: ctx.phase,
        live: this._readLive(ctx),
      };
    });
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

  private _withActiveTent(fn: (ctx: TentContext) => void): void {
    const ctx = this._activeTent();
    if (ctx) fn(ctx);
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
        if (this._disconnected || this._tab !== "ai_check") return;
        const input = this.shadowRoot?.getElementById("in-ai-focus");
        if (input && typeof input.focus === "function") {
          input.focus();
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
    this._aiCtrl.setSourcesOpen(false);
    this._aiCtrl.clearCopyState();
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
    const list = this._tentContexts();
    if (list.length > 0 && (this._selectedTentIdx >= list.length || this._selectedTentIdx < 0)) {
      this._selectedTentIdx = 0;
    }
    const activeTab = this._resolvedActiveTab();
    void this._ensureTabModule(activeTab);
    const loc = this._localeCtrl.data();
    if (!loc) {
      this._localeCtrl.ensure();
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
    if (this._tab === "calculators" && !this._calcCtrl.dirty) {
      this._calcCtrl.syncLive();
    }
  }

  /**
   * Adopt a lazy-loaded tab's `CSSResult` onto `shadowRoot.adoptedStyleSheets` (zero DOM overhead,
   * shared parsed sheet across instances), or append a `<style>` element at the end of `shadowRoot`
   * when constructable stylesheets are unavailable so tab rules stay *after* static sheets in the
   * cascade (unlike Lit template `<style>` nodes, which insert before `renderBefore`).
   */
  private _ensureTabStyleAdopted(tab: FieldGuideTabKey): void {
    const styles = _TAB_MODULE_CACHE[tab]?.TAB_STYLES;
    if (!styles) return;
    const root = this.shadowRoot;
    if (!root) return;
    if (this._adoptedTabStyles.get(tab) === styles) return;
    const sheet = styles.styleSheet;
    if (sheet && Array.isArray(root.adoptedStyleSheets)) {
      if (!root.adoptedStyleSheets.includes(sheet)) {
        root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
      }
      this._adoptedTabStyles.set(tab, styles);
      return;
    }
    let styleEl = root.querySelector<HTMLStyleElement>(`style[data-fg-tab-style="${tab}"]`);
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.dataset.fgTabStyle = tab;
      const nonce = (globalThis as { litNonce?: string }).litNonce;
      if (nonce !== undefined) {
        styleEl.setAttribute("nonce", nonce);
      }
      root.appendChild(styleEl);
    }
    styleEl.textContent = styles.cssText;
    this._adoptedTabStyles.set(tab, styles);
  }

  protected override updated(changed: Map<string, unknown>): void {
    this._ensureTabStyleAdopted(this._resolvedActiveTab());
    this._tabStrip.syncObserver();
    if (changed.has("_tab")) {
      this._tabStrip.scrollElementIntoView(this.shadowRoot?.getElementById(`tab-${this._tab}`), {
        inline: "nearest",
      });
    }

    this._symStrip.syncObserver();
    if (changed.has("_zoneId") || changed.has("_symptomId") || changed.has("_tabLoadTick")) {
      this._symStrip.scrollElementIntoView(
        this.shadowRoot?.querySelector<HTMLElement>(".diag-sym-list .diag-sym-item.active"),
        { inline: "center", requireOverflow: true },
      );
    }

    this._catStrip.syncObserver();
    if (
      changed.has("_glossaryCategoryIdx") ||
      changed.has("_handbookMode") ||
      changed.has("_tab") ||
      changed.has("_tabLoadTick")
    ) {
      this._catStrip.scrollElementIntoView(
        this.shadowRoot?.querySelector<HTMLElement>(".glossary-cat-pills .hb-cat-chip.is-active"),
        { inline: "center", requireOverflow: true, centerViaRect: true },
      );
    }
    if (
      this._tab === "targets" &&
      (changed.has("_tab") ||
        changed.has("_tabLoadTick") ||
        changed.has("_selectedTentIdx") ||
        changed.has("_phaseChartMetric"))
    ) {
      this._centerActivePhaseChart();
    }
    if (this._pendingChapterNum && this._tab === "chapters" && this._handbookMode === "chapters") {
      const chapterEl = this.shadowRoot?.querySelector<HTMLElement>(
        `[data-chapter-num="${this._pendingChapterNum}"]`,
      );
      if (chapterEl) {
        this._pendingChapterNum = null;
        if (typeof chapterEl.scrollIntoView === "function") {
          chapterEl.scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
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
    // Reference reactive counters so Lit tracks live/lazy-tab state changes.
    void this._liveTick;
    void this._tabLoadTick;

    const loc = this._localeCtrl.data();
    const lang = this._localeCtrl.lang;
    if (!loc) {
      const pre = lang === "de" ? _PRE_LOCALE_TEXT.de : _PRE_LOCALE_TEXT.en;
      if (this._localeCtrl.error) {
        return html`
          <ha-card>
            <div class="kc-error-box" role="alert">
              <span class="kc-error-msg">
                <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                <span>${pre.loadError} (${this._localeCtrl.error}).</span>
              </span>
              <button
                type="button"
                class="kc-retry-btn"
                @click=${() => this._localeCtrl.ensure(lang, true)}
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
      bodyTpl = mod.renderDiagnosticsTab({
        loc,
        zoneId: this._zoneId,
        symptomId: this._symptomId,
        search: this._diagSearch,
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
          onSearchInput: (val) => {
            this._diagSearch = val;
          },
          onClearSearch: () => {
            this._diagSearch = "";
          },
          onSelectSearchMatch: (zId, symId) => {
            this._zoneId = zId;
            this._symptomId = symId;
            this._diagSearch = "";
            this._persistSessionState();
          },
          onAskAiAboutSymptom: (symptom) => {
            this._askAiAboutSymptom(symptom);
          },
          onOpenEntity: (entityId) => {
            dispatchMoreInfo(this, entityId);
          },
          onScrollSymptoms: (direction) => {
            this._symStrip.scrollBy(direction);
          },
          onSymptomScroll: () => {
            this._symStrip.updateHints();
          },
        },
      });
    } else if (activeTab === "ai_check" && _TAB_MODULE_CACHE.ai_check) {
      const mod = _TAB_MODULE_CACHE.ai_check;
      bodyTpl = mod.renderAiCheckTab({
        loc,
        activeCtx,
        live,
        aiState: activeCtx ? this._aiCtrl.stateFor(activeCtx) : null,
        activeSymptom: this._activeSymptom(loc),
        sourcesOpen: this._aiCtrl.sourcesOpen,
        copied: this._aiCtrl.copied,
        copiedMessageId: this._aiCtrl.copiedMessageId,
        callbacks: {
          onAiFocusInput: (val) => {
            const ctx = this._activeTent();
            if (ctx) {
              this._aiCtrl.setFocus(ctx, val);
            }
          },
          onSelectAiPrompt: (promptText) => {
            const ctx = this._activeTent();
            if (ctx) {
              const ai = this._aiCtrl.stateFor(ctx);
              if (ai.busy) return;
              const isSame = ai.focus.trim() === promptText.trim();
              this._aiCtrl.setFocus(ctx, isSame ? "" : promptText);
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
              const ai = this._aiCtrl.stateFor(ctx);
              if (ai.busy) return;
              this._aiCtrl.setFocus(ctx, "");
              void this.updateComplete.then(() => {
                const input = this.shadowRoot?.getElementById("in-ai-focus");
                if (input && typeof input.focus === "function") {
                  input.focus();
                }
              });
            }
          },
          onToggleAiSourcesOpen: () => {
            this._aiCtrl.setSourcesOpen(!this._aiCtrl.sourcesOpen);
          },
          onCloseAiSources: () => {
            this._aiCtrl.setSourcesOpen(false);
            void this.updateComplete.then(() => {
              const btn = this.shadowRoot?.getElementById("btn-ai-sources");
              if (btn instanceof HTMLElement) btn.focus();
            });
          },
          onToggleAiSection: (sectionKey) =>
            this._withActiveTent((ctx) => this._aiCtrl.toggleSection(ctx, sectionKey)),
          onResetAiSections: () => this._withActiveTent((ctx) => this._aiCtrl.resetSections(ctx)),
          onSelectAiCameraScope: (scope) =>
            this._withActiveTent((ctx) => this._aiCtrl.setCameraScope(ctx, scope)),
          onAddAiPhotos: (files) =>
            this._withActiveTent((ctx) => void this._aiCtrl.addPhotos(ctx, files)),
          onRemoveAiPhoto: (photoId) =>
            this._withActiveTent((ctx) => this._aiCtrl.removePhoto(ctx, photoId)),
          onDismissPhotoError: () =>
            this._withActiveTent((ctx) => this._aiCtrl.clearPhotoError(ctx)),
          onRunAiCheck: () => {
            void this._runAiCheck();
          },
          onCancelAiRequest: () => this._withActiveTent((ctx) => this._aiCtrl.cancelRequest(ctx)),
          onFollowupInput: (val) =>
            this._withActiveTent((ctx) => this._aiCtrl.setFollowupText(ctx, val)),
          onSendFollowup: (explicitPrompt) =>
            this._withActiveTent((ctx) => void this._aiCtrl.sendFollowup(ctx, explicitPrompt)),
          onToggleRefreshContext: (refresh) =>
            this._withActiveTent((ctx) => this._aiCtrl.setRefreshContext(ctx, refresh)),
          onCopyAiResult: (messageId) =>
            this._withActiveTent((ctx) => this._aiCtrl.copyResult(ctx, messageId)),
          onClearAiResult: () => this._withActiveTent((ctx) => this._aiCtrl.clearResult(ctx)),
          onOpenSavePanel: (mode, targetMessageId) =>
            this._withActiveTent((ctx) => this._aiCtrl.openSavePanel(ctx, mode, targetMessageId)),
          onCloseSavePanel: () => this._withActiveTent((ctx) => this._aiCtrl.closeSavePanel(ctx)),
          onSelectSaveMode: (mode) =>
            this._withActiveTent((ctx) => this._aiCtrl.setSaveMode(ctx, mode)),
          onSaveTitleInput: (val) =>
            this._withActiveTent((ctx) => this._aiCtrl.setSaveTitle(ctx, val)),
          onToggleSaveCameraPhoto: (checked) =>
            this._withActiveTent((ctx) => this._aiCtrl.setSaveCameraPhoto(ctx, checked)),
          onToggleSaveUploadedPhotos: (checked) =>
            this._withActiveTent((ctx) => this._aiCtrl.setSaveUploadedPhotos(ctx, checked)),
          onConfirmSaveToJournal: () =>
            this._withActiveTent((ctx) => void this._aiCtrl.saveToJournal(ctx)),
          onOpenJournalView: (path) => {
            navigateToLovelacePath(path);
          },
        },
      });
    } else if (activeTab === "calculators" && _TAB_MODULE_CACHE.calculators) {
      const mod = _TAB_MODULE_CACHE.calculators;
      bodyTpl = mod.renderCalculatorsTab({
        loc,
        calcKind: this._calcCtrl.calcKind,
        inputs: this._calcCtrl.inputs(),
        activeCtx,
        hasLive: this._hasReadableLiveValues(activeCtx),
        calcDirty: this._calcCtrl.dirty,
        live,
        callbacks: {
          onSelectCalcKind: (kind) => this._calcCtrl.setKind(kind),
          onSliderInput: (key, value) => this._calcCtrl.setSliderValue(key, value),
          onSelectDliMode: (mode) => this._calcCtrl.setDliMode(mode),
          onSelectHoursPreset: (hrs) => this._calcCtrl.setHoursPreset(hrs),
          onResetLive: () => this._calcCtrl.resetToLive(),
          onEditDayBasis: () => {
            this._calcCtrl.setKind("vpd");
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
        settingsFinderOpen: this._settingsFinderOpen,
        settingsFinderQuery: this._settingsFinderQuery,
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
          onToggleSettingsFinder: (open) => {
            this._settingsFinderOpen = open;
          },
          onSettingsQueryInput: (value) => {
            this._settingsFinderQuery = value;
          },
          onClearSettingsQuery: () => {
            this._settingsFinderQuery = "";
            void this.updateComplete.then(() => {
              const input = this.shadowRoot?.getElementById("in-where-search");
              if (input && typeof input.focus === "function") {
                input.focus();
              }
            });
          },
          onOpenSettingsHub: () => {
            navigateToLovelacePath("settings");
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
            this._catStrip.scrollBy(direction);
          },
          onCategoryScroll: () => {
            this._catStrip.updateHints();
          },
        },
      });
    }

    const contexts = this._tentContexts();
    this._ensureTabStyleAdopted(activeTab);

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
            @click=${() => this._tabStrip.scrollBy(-1)}
          >
            <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
          </button>
          <div
            class="tab-bar"
            role="tablist"
            aria-label=${t.title}
            @scroll=${() => this._tabStrip.updateHints()}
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
                    this._aiCtrl.setSourcesOpen(false);
                    this._aiCtrl.clearCopyState();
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
            @click=${() => this._tabStrip.scrollBy(1)}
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
        <div class="kc-card-footer card-footer">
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

registerCustomCard(cardMeta("kraut-control-field-guide-card").card);
