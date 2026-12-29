/**
 * Per-tab render dispatch and shell/loading/error templates for the
 * KrautControl Interactive Field Guide card.
 */

import { type CSSResult, html, nothing, type TemplateResult } from "lit";

import { requestJournalHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import type {
  ActiveEntrySummary,
  FieldGuideConfig,
  FieldGuideTabKey,
  TentContext,
} from "../../types.ts";
import { dispatchMoreInfo, navigateToLovelacePath } from "../shared.ts";
import type { FieldGuideAiController } from "./ai_controller.ts";
import type { FieldGuideCalcController } from "./calc_controller.ts";
import type { FieldGuideHydrationController } from "./hydration_controller.ts";
import { readLiveTent } from "./live.ts";
import { findMatchingTent, prefersReducedMotion } from "./primitives.ts";
import type { ScrollStripController } from "./scroll_strip_controller.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  GeneticsMode,
  HandbookMode,
  LiveEntryChartPoint,
  LiveTentReading,
  PhaseChartMetric,
  SettingsFinderSource,
  TriageSymptom,
} from "./types.ts";

const TAB_ICONS: Record<FieldGuideTabKey, string> = {
  diagnostics: "mdi:stethoscope",
  ai_check: "mdi:creation",
  calculators: "mdi:calculator-variant-outline",
  targets: "mdi:target",
  setup: "mdi:wrench-outline",
  chapters: "mdi:book-open-page-variant-outline",
};

export const PRE_LOCALE_TEXT = {
  de: {
    loading: "Kraut-Guide wird geladen…",
    loadError: "Kraut-Guide-Übersetzungen konnten nicht geladen werden",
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

export type PreLocaleText = (typeof PRE_LOCALE_TEXT)["en" | "de"];

export interface FieldGuideUiState {
  zoneId: string;
  symptomId: string;
  diagSearch: string;
  genetics: GeneticsMode;
  phaseChartMetric: PhaseChartMetric;
  handbookMode: HandbookMode;
  search: string;
  chapterPartIdx: number | null;
  glossaryCategoryIdx: number | null;
  checklistOpenOverride: boolean | null;
  highlightedRecId: string | null;
  settingsFinderOpen: boolean;
  settingsFinderQuery: string;
  settingsFinderSource: SettingsFinderSource | null;
}

export const DEFAULT_FIELD_GUIDE_UI_STATE: Readonly<FieldGuideUiState> = {
  zoneId: "lower",
  symptomId: "n_def",
  diagSearch: "",
  genetics: "photoperiod",
  phaseChartMetric: "vpd",
  handbookMode: "chapters",
  search: "",
  chapterPartIdx: null,
  glossaryCategoryIdx: null,
  checklistOpenOverride: null,
  highlightedRecId: null,
  settingsFinderOpen: false,
  settingsFinderQuery: "",
  settingsFinderSource: null,
};

export interface FieldGuideTabModuleMap {
  diagnostics: Omit<typeof import("./tabs/diagnostics.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
  ai_check: Omit<typeof import("./tabs/ai_check.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
  calculators: Omit<typeof import("./tabs/calculators.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
  targets: Omit<typeof import("./tabs/targets.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
  setup: Omit<typeof import("./tabs/setup.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
  chapters: Omit<typeof import("./tabs/chapters.ts"), "TAB_STYLES"> & {
    readonly TAB_STYLES?: CSSResult;
  };
}

export interface ActiveTabPanelArgs {
  activeTab: FieldGuideTabKey;
  tabError: string | undefined;
  getTabModule: <K extends FieldGuideTabKey>(tab: K) => FieldGuideTabModuleMap[K] | undefined;
  ui: FieldGuideUiState;
  eventTarget: EventTarget;
  shadowRoot: ShadowRoot | null;
  hydration: FieldGuideHydrationController;
  aiCtrl: FieldGuideAiController;
  calcCtrl: FieldGuideCalcController;
  symStrip: ScrollStripController;
  catStrip: ScrollStripController;
  loc: FieldGuideLocale;
  lang: string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  pre: PreLocaleText;
  patchUi: (
    patch: Partial<FieldGuideUiState> & { geneticsManual?: boolean },
    persist?: boolean,
  ) => void;
  docsUrl: (file: string) => string;
  recipesUrl: () => string;
  focusId: (id: string) => void;
  focusSelectors: (selectors: readonly string[]) => void;
  askAiAboutSymptom: (symptom: TriageSymptom) => void;
  runAiCheck: () => void;
  openHandbookChapter: (chapterNum: string) => void;
  highlightRecommendation: (elementId: string) => void;
  onRetry: () => void;
}

function _activeSymptom(
  loc: FieldGuideLocale,
  zoneId: string,
  symptomId: string,
): TriageSymptom | null {
  const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
  const zone = zones.find((z) => z.id === zoneId) || zones[0];
  if (!zone) return null;
  const syms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
  return syms.find((s) => s.id === symptomId) || syms[0] || null;
}

function _allLiveEntries(hydration: FieldGuideHydrationController): LiveEntryChartPoint[] {
  return hydration.tentContexts().map((rawCtx) => {
    const ctx = hydration.withLivePhase(rawCtx);
    return { name: ctx.name, phase: ctx.phase, live: readLiveTent(ctx, hydration.hass) };
  });
}

function _syncActiveEntriesWithLivePhases(
  hydration: FieldGuideHydrationController,
  entries: readonly ActiveEntrySummary[] | null | undefined,
): ActiveEntrySummary[] | undefined {
  if (!Array.isArray(entries) || entries.length === 0) return undefined;
  const liveContexts = hydration.tentContexts().map((c) => hydration.withLivePhase(c));
  if (liveContexts.length === 0) return undefined;
  let changed = false;
  const next = entries.map((entry) => {
    const match = findMatchingTent(liveContexts, entry);
    if (match?.phase && match.phase !== entry.phase) {
      changed = true;
      return { ...entry, phase: match.phase };
    }
    return entry;
  });
  return changed ? next : undefined;
}

function _hasReadableLiveValues(
  hydration: FieldGuideHydrationController,
  activeCtx: TentContext | null,
): boolean {
  const live = activeCtx ? readLiveTent(activeCtx, hydration.hass) : null;
  const fallback = hydration.config.live_telemetry || {};
  const candidates = [
    live?.temp ?? fallback.air_temp_c,
    live?.rh ?? fallback.rh_pct,
    live?.ppfd ?? fallback.ppfd,
    live?.roomTemp ?? fallback.room_temp_c,
    live?.roomRh ?? fallback.room_rh_pct,
  ];
  return candidates.some((val) => typeof val === "number" && Number.isFinite(val));
}

function _renderRetryAlert(
  message: string,
  retryLabel: string,
  onRetry: () => void,
  extraClass = "",
): TemplateResult {
  const cls = extraClass ? `kc-error-box ${extraClass}` : "kc-error-box";
  return html`
    <div class=${cls} role="alert">
      <span class="kc-error-msg">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span>${message}</span>
      </span>
      <button type="button" class="kc-retry-btn" @click=${onRetry}>
        <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
        <span>${retryLabel}</span>
      </button>
    </div>
  `;
}

export function renderPreLocaleCard(
  lang: string,
  pre: PreLocaleText,
  localeError: string | null,
  onRetry: (lang: string) => void,
): TemplateResult {
  if (localeError) {
    return html`
      <ha-card>
        ${_renderRetryAlert(`${pre.loadError}: ${localeError}`, pre.retry, () => onRetry(lang))}
      </ha-card>
    `;
  }
  return html`
    <ha-card>
      <div class="kc-skeleton fg-skeleton" role="status" aria-busy="true" aria-label=${pre.loading}>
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

export function renderFieldGuideHeader(
  title: string,
  tentSelectorLabel: string,
  contexts: readonly TentContext[],
  selectedTentIdx: number,
  onTentSelectChange: (ev: Event) => void,
): TemplateResult {
  return html`
    <div class="fg-header">
      <div class="kc-card-title fg-title">
        <ha-icon icon="mdi:book-open-variant" aria-hidden="true"></ha-icon>
        <span>${title}</span>
      </div>
      ${
        contexts.length >= 2
          ? html`
            <select
              id="sel-tent"
              class="tent-select kc-select"
              aria-label=${tentSelectorLabel}
              .value=${String(selectedTentIdx)}
              @change=${onTentSelectChange}
            >
              ${contexts.map(
                (c, idx) => html`
                  <option value=${idx} ?selected=${idx === selectedTentIdx}>${c.name}</option>
                `,
              )}
            </select>
          `
          : nothing
      }
    </div>
  `;
}

export function renderFieldGuideTabBar(args: {
  title: string;
  tabLabels: FieldGuideUiStrings["tabs"];
  tabKeys: readonly FieldGuideTabKey[];
  activeTab: FieldGuideTabKey;
  pre: PreLocaleText;
  onScrollBy: (dir: -1 | 1) => void;
  onScroll: () => void;
  onSelectTab: (tab: FieldGuideTabKey) => void;
  onKeydown: (ev: KeyboardEvent) => void;
}): TemplateResult {
  return html`
    <div class="fg-scroll-strip fg-tab-bar-wrap">
      <button
        type="button"
        class="fg-scroll-strip-btn fg-scroll-strip-btn-left fg-tab-scroll fg-tab-scroll-left"
        tabindex="-1"
        aria-label=${args.pre.scrollLeft}
        @click=${() => args.onScrollBy(-1)}
      >
        <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
      </button>
      <div class="tab-bar" role="tablist" aria-label=${args.title} @scroll=${args.onScroll}>
        ${args.tabKeys.map((key) => {
          const active = args.activeTab === key;
          return html`
            <button
              type="button"
              class="tab-btn ${active ? "active" : ""}"
              id=${`tab-${key}`}
              role="tab"
              aria-selected=${active ? "true" : "false"}
              aria-controls=${active ? `panel-${key}` : nothing}
              tabindex=${active ? "0" : "-1"}
              data-tab=${key}
              @click=${() => args.onSelectTab(key)}
              @keydown=${args.onKeydown}
            >
              <ha-icon icon=${TAB_ICONS[key]} aria-hidden="true"></ha-icon>
              <span>${args.tabLabels[key]}</span>
            </button>
          `;
        })}
      </div>
      <button
        type="button"
        class="fg-scroll-strip-btn fg-scroll-strip-btn-right fg-tab-scroll fg-tab-scroll-right"
        tabindex="-1"
        aria-label=${args.pre.scrollRight}
        @click=${() => args.onScrollBy(1)}
      >
        <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
      </button>
    </div>
  `;
}

/**
 * Adopt a lazy-loaded tab's `CSSResult` onto `shadowRoot.adoptedStyleSheets`, or append a
 * trailing `<style>` element when constructable stylesheets are unavailable so tab rules
 * stay after static sheets in the cascade.
 */
export function adoptTabStyle(
  root: ShadowRoot | null,
  adoptedMap: Map<FieldGuideTabKey, CSSResult>,
  tab: FieldGuideTabKey,
  styles: CSSResult | undefined,
): void {
  if (!styles || !root || adoptedMap.get(tab) === styles) return;
  const sheet = styles.styleSheet;
  if (sheet && Array.isArray(root.adoptedStyleSheets)) {
    if (!root.adoptedStyleSheets.includes(sheet)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet];
    }
    adoptedMap.set(tab, styles);
    return;
  }
  let styleEl = root.querySelector<HTMLStyleElement>(`style[data-fg-tab-style="${tab}"]`);
  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.dataset.fgTabStyle = tab;
    const nonce = (globalThis as { litNonce?: string }).litNonce;
    if (nonce !== undefined) styleEl.setAttribute("nonce", nonce);
    root.appendChild(styleEl);
  }
  styleEl.textContent = styles.cssText;
  adoptedMap.set(tab, styles);
}

/** Center the horizontally scrollable Targets phase chart on the focused tent's active phase column. */
export function centerActivePhaseChart(root: ShadowRoot | null): void {
  const scroller = root?.querySelector<HTMLElement>(".targets-chart-scroll");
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
  scroller.scrollLeft = Math.max(
    0,
    Math.min(
      scroller.scrollWidth - scroller.clientWidth,
      colCenterInScroller - scroller.clientWidth / 2,
    ),
  );
}

/** Sync all Field Guide horizontal scroll strips, center the active phase column, and handle chapter deep-links. */
export function syncFieldGuideLayout(args: {
  root: ShadowRoot | null;
  changed: Map<string, unknown>;
  tab: FieldGuideTabKey;
  ui: FieldGuideUiState;
  tabStrip: ScrollStripController;
  symStrip: ScrollStripController;
  catStrip: ScrollStripController;
  pendingChapterNum: string | null;
  onChapterScrolled: () => void;
}): void {
  const { root, changed, tab, ui, tabStrip, symStrip, catStrip } = args;
  const prevUi = changed.get("_ui") as FieldGuideUiState | undefined;
  const uiChanged = <K extends keyof FieldGuideUiState>(key: K): boolean =>
    changed.has("_ui") && (!prevUi || prevUi[key] !== ui[key]);

  tabStrip.syncObserver();
  if (changed.has("_tab")) {
    tabStrip.scrollElementIntoView(root?.getElementById(`tab-${tab}`), { inline: "nearest" });
  }
  symStrip.syncObserver();
  if (uiChanged("zoneId") || uiChanged("symptomId") || changed.has("_tabLoadTick")) {
    symStrip.scrollElementIntoView(
      root?.querySelector<HTMLElement>(".diag-sym-list .diag-sym-item.active"),
      { inline: "center", requireOverflow: true },
    );
  }
  catStrip.syncObserver();
  if (
    uiChanged("chapterPartIdx") ||
    uiChanged("glossaryCategoryIdx") ||
    uiChanged("handbookMode") ||
    changed.has("_tab") ||
    changed.has("_tabLoadTick")
  ) {
    catStrip.scrollElementIntoView(
      root?.querySelector<HTMLElement>(".glossary-cat-pills .hb-cat-chip.is-active"),
      { inline: "center", requireOverflow: true, centerViaRect: true },
    );
  }
  if (
    tab === "targets" &&
    (changed.has("_tab") ||
      changed.has("_tabLoadTick") ||
      changed.has("_selectedTentIdx") ||
      uiChanged("phaseChartMetric"))
  ) {
    centerActivePhaseChart(root);
  }
  if (args.pendingChapterNum && tab === "chapters" && ui.handbookMode === "chapters") {
    const chapterEl = root?.querySelector<HTMLElement>(
      `[data-chapter-num="${args.pendingChapterNum}"]`,
    );
    if (chapterEl) {
      args.onChapterScrolled();
      chapterEl.scrollIntoView?.({
        behavior: prefersReducedMotion() ? "auto" : "smooth",
        block: "center",
      });
    }
  }
}

export function renderActiveTabPanel(args: ActiveTabPanelArgs): TemplateResult | typeof nothing {
  const { activeTab, pre } = args;
  if (args.tabError) {
    return _renderRetryAlert(
      `${pre.tabLoadError}: ${args.tabError}`,
      pre.retry,
      args.onRetry,
      "fg-tab-error",
    );
  }
  if (!args.getTabModule(activeTab)) {
    return html`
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
  }

  const { ui, hydration, loc, lang, activeCtx, live, patchUi } = args;
  if (activeTab === "diagnostics") {
    return args.getTabModule("diagnostics")!.renderDiagnosticsTab({
      loc,
      zoneId: ui.zoneId,
      symptomId: ui.symptomId,
      search: ui.diagSearch,
      docsUrl: args.docsUrl,
      activeCtx,
      live,
      canAskAi: Boolean(activeCtx?.ai_task_entity && activeCtx.entities?.status),
      scrollLabels: { left: pre.scrollSymLeft, right: pre.scrollSymRight },
      callbacks: {
        onSelectZone: (zoneId, symptomId) => patchUi({ zoneId, symptomId }, true),
        onSelectSymptom: (symptomId) => patchUi({ symptomId }, true),
        onSearchInput: (diagSearch) => patchUi({ diagSearch }),
        onClearSearch: () => {
          patchUi({ diagSearch: "" });
          args.focusId("in-diag-search");
        },
        onSelectSearchMatch: (zoneId, symptomId) =>
          patchUi({ zoneId, symptomId, diagSearch: "" }, true),
        onAskAiAboutSymptom: args.askAiAboutSymptom,
        onOpenEntity: (entityId) => dispatchMoreInfo(args.eventTarget, entityId),
        onOpenChapter: args.openHandbookChapter,
        onScrollSymptoms: (direction) => args.symStrip.scrollBy(direction),
        onSymptomScroll: () => args.symStrip.updateHints(),
      },
    });
  }
  if (activeTab === "ai_check") {
    const rawSettingsPath = hydration.config.settings_view_path;
    const settingsViewPath =
      typeof rawSettingsPath === "string" && rawSettingsPath.trim() ? rawSettingsPath.trim() : null;
    const isAdmin = hydration.hass?.user?.is_admin !== false;
    return args.getTabModule("ai_check")!.renderAiCheckTab({
      loc,
      activeCtx,
      live,
      aiCtrl: args.aiCtrl,
      activeSymptom: _activeSymptom(loc, ui.zoneId, ui.symptomId),
      actions: {
        onRunAiCheck: args.runAiCheck,
        onFocusId: args.focusId,
        onFocusSelectors: args.focusSelectors,
        onOpenJournalView: (path, entryKey) => {
          requestJournalHandoff({
            ...(activeCtx?.entry_id ? { entryId: activeCtx.entry_id } : {}),
            tab: "all",
            ...(entryKey ? { entryKey } : {}),
          });
          navigateToLovelacePath(path);
        },
        ...(isAdmin
          ? settingsViewPath !== null
            ? {
                aiSetupCtaKind: "settings" as const,
                onOpenAiSettings: () => {
                  requestSettingsHandoff({
                    ...(activeCtx?.entry_id ? { scopeId: activeCtx.entry_id } : {}),
                    groupKey: "auxiliary_safety",
                  });
                  navigateToLovelacePath(settingsViewPath);
                },
              }
            : {
                aiSetupCtaKind: "integration" as const,
                onOpenAiSettings: () => {
                  navigateToLovelacePath("/config/integrations/integration/kraut_control");
                },
              }
          : {}),
      },
    });
  }
  if (activeTab === "calculators") {
    return args.getTabModule("calculators")!.renderCalculatorsTab({
      loc,
      calcCtrl: args.calcCtrl,
      activeCtx,
      hasLive: _hasReadableLiveValues(hydration, activeCtx),
      live,
      onFocusId: args.focusId,
    });
  }
  if (activeTab === "targets") {
    const rawConfig: FieldGuideConfig = hydration.config;
    const syncedEntries = _syncActiveEntriesWithLivePhases(hydration, rawConfig.active_entries);
    const config: FieldGuideConfig = syncedEntries
      ? { ...rawConfig, active_entries: syncedEntries }
      : rawConfig;
    const effectivePhase = activeCtx?.phase || config.active_phase || null;
    const defaultChecklistOpen = effectivePhase === "drying" || effectivePhase === "curing";
    return args.getTabModule("targets")!.renderTargetsTab({
      loc,
      lang,
      config,
      genetics: ui.genetics,
      phaseMetric: ui.phaseChartMetric,
      phases: hydration.phases(),
      substrates: hydration.substrates(),
      activeCtx,
      live,
      liveEntries: _allLiveEntries(hydration),
      checklistOpen: ui.checklistOpenOverride ?? defaultChecklistOpen,
      callbacks: {
        onSelectPhaseMetric: (phaseChartMetric) => patchUi({ phaseChartMetric }, true),
        onSelectGenetics: (genetics) => patchUi({ genetics, geneticsManual: true }, true),
        onOpenEntity: (entityId) => dispatchMoreInfo(args.eventTarget, entityId),
        onToggleChecklist: (checklistOpenOverride) => patchUi({ checklistOpenOverride }),
      },
    });
  }
  if (activeTab === "setup") {
    const contexts = hydration.tentContexts();
    const rawSettingsPath = hydration.config.settings_view_path;
    const settingsViewPath =
      typeof rawSettingsPath === "string" && rawSettingsPath.trim() ? rawSettingsPath.trim() : null;
    const canOpenSettingsHub =
      hydration.hass?.user?.is_admin !== false && settingsViewPath !== null;
    return args.getTabModule("setup")!.renderSetupTab({
      loc,
      lang,
      reports: hydration.config.setup_advisor || [],
      activeEntryId: contexts.length >= 2 ? (activeCtx?.entry_id ?? null) : null,
      activeTentName: contexts.length >= 2 ? (activeCtx?.name ?? null) : null,
      highlightedRecId: ui.highlightedRecId,
      settingsFinderOpen: ui.settingsFinderOpen,
      settingsFinderQuery: ui.settingsFinderQuery,
      settingsFinderSource: ui.settingsFinderSource,
      recipesUrl: args.recipesUrl(),
      docsUrl: args.docsUrl,
      callbacks: {
        onScrollToRecommendation: (elementId) => {
          args.shadowRoot?.getElementById(elementId)?.scrollIntoView?.({
            behavior: prefersReducedMotion() ? "auto" : "smooth",
            block: "center",
          });
          args.highlightRecommendation(elementId);
        },
        onToggleSettingsFinder: (settingsFinderOpen) => patchUi({ settingsFinderOpen }),
        onSettingsQueryInput: (settingsFinderQuery) => patchUi({ settingsFinderQuery }),
        onClearSettingsQuery: () => {
          patchUi({ settingsFinderQuery: "" });
          args.focusId("in-where-search");
        },
        onSelectSettingsSource: (settingsFinderSource) => patchUi({ settingsFinderSource }),
        onOpenSettingsHub: canOpenSettingsHub
          ? () => {
              const query = ui.settingsFinderQuery.trim();
              requestSettingsHandoff({
                ...(activeCtx?.entry_id ? { scopeId: activeCtx.entry_id } : {}),
                ...(query ? { query } : {}),
              });
              navigateToLovelacePath(settingsViewPath);
            }
          : undefined,
        onOpenChapter: args.openHandbookChapter,
      },
    });
  }
  return args.getTabModule("chapters")!.renderChaptersTab({
    loc,
    handbookMode: ui.handbookMode,
    search: ui.search,
    chapterPartIdx: ui.chapterPartIdx,
    glossaryCategoryIdx: ui.glossaryCategoryIdx,
    docsUrl: args.docsUrl,
    scrollLabels: { left: pre.scrollCatLeft, right: pre.scrollCatRight },
    callbacks: {
      onSelectHandbookMode: (handbookMode) => patchUi({ handbookMode }, true),
      onSearchInput: (search) => patchUi({ search }, true),
      onClearSearch: () => {
        patchUi({ search: "" }, true);
        args.focusId("in-search");
      },
      onResetFilters: () => {
        const patch: Partial<FieldGuideUiState> = { search: "" };
        if (ui.handbookMode === "glossary") {
          patch.glossaryCategoryIdx = null;
        } else {
          patch.chapterPartIdx = null;
        }
        patchUi(patch, true);
        args.focusId("in-search");
      },
      onSelectChapterPart: (chapterPartIdx) => patchUi({ chapterPartIdx }, true),
      onSelectGlossaryCategory: (glossaryCategoryIdx) => patchUi({ glossaryCategoryIdx }, true),
      onScrollCategories: (direction) => args.catStrip.scrollBy(direction),
      onCategoryScroll: () => args.catStrip.updateHints(),
    },
  });
}
