/**
 * Per-tab render builders and loading/error/shell templates for the
 * KrautControl Interactive Field Guide card.
 */

import { type CSSResult, html, nothing, type TemplateResult } from "lit";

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
import { prefersReducedMotion } from "./primitives.ts";
import type { ScrollStripController } from "./scroll_strip_controller.ts";
import type {
  FieldGuideLocale,
  GeneticsMode,
  HandbookMode,
  LiveEntryChartPoint,
  LiveTentReading,
  PhaseChartMetric,
  SettingsFinderSource,
  TriageSymptom,
} from "./types.ts";

export const TAB_ICONS: Record<FieldGuideTabKey, string> = {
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
  glossaryCategoryIdx: number | null;
  checklistOpenOverride: boolean | null;
  highlightedRecId: string | null;
  settingsFinderOpen: boolean;
  settingsFinderQuery: string;
  settingsFinderSource: SettingsFinderSource | null;
}

export interface FieldGuideRenderHost {
  readonly eventTarget: EventTarget;
  readonly shadowRoot: ShadowRoot | null;
  readonly hydration: FieldGuideHydrationController;
  readonly aiCtrl: FieldGuideAiController;
  readonly calcCtrl: FieldGuideCalcController;
  readonly symStrip: ScrollStripController;
  readonly catStrip: ScrollStripController;
  readonly state: FieldGuideUiState;
  patchState: (
    patch: Partial<FieldGuideUiState> & { geneticsManual?: boolean },
    persist?: boolean,
  ) => void;
  docsUrl: (file: string) => string;
  recipesUrl: () => string;
  withActiveTent: (fn: (ctx: TentContext) => void) => void;
  focusShadowId: (id: string) => void;
  focusShadowSelector: (selector: string, fallbackSelector?: string) => void;
  askAiAboutSymptom: (symptom: TriageSymptom) => void;
  runAiCheck: () => Promise<void>;
  highlightRecommendation: (elementId: string) => void;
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
    const match =
      (entry.entry_id ? liveContexts.find((c) => c.entry_id === entry.entry_id) : undefined) ??
      liveContexts.find(
        (c) =>
          String(c.name || "")
            .trim()
            .toLowerCase() ===
          String(entry.name || "")
            .trim()
            .toLowerCase(),
      );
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

export function renderPreLocaleCard(
  lang: string,
  pre: PreLocaleText,
  localeError: string | null,
  onRetry: (lang: string) => void,
): TemplateResult {
  if (localeError) {
    return html`
      <ha-card>
        <div class="kc-error-box" role="alert">
          <span class="kc-error-msg">
            <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
            <span>${pre.loadError} (${localeError}).</span>
          </span>
          <button type="button" class="kc-retry-btn" @click=${() => onRetry(lang)}>
            <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
            <span>${pre.retry}</span>
          </button>
        </div>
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

export function renderTabLoadError(
  pre: PreLocaleText,
  tabError: string,
  onRetry: () => void,
): TemplateResult {
  return html`
    <div class="kc-error-box fg-tab-error" role="alert">
      <span class="kc-error-msg">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span>${pre.tabLoadError} (${tabError}).</span>
      </span>
      <button type="button" class="kc-retry-btn" @click=${onRetry}>
        <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
        <span>${pre.retry}</span>
      </button>
    </div>
  `;
}

export function renderTabLoadingSkeleton(pre: PreLocaleText): TemplateResult {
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
  tabLabels: Record<string, string>;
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

export function buildDiagnosticsTabBody(
  mod: { renderDiagnosticsTab: typeof import("./tabs/diagnostics.ts").renderDiagnosticsTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  activeCtx: TentContext | null,
  live: LiveTentReading | null,
  pre: PreLocaleText,
): TemplateResult | typeof nothing {
  return mod.renderDiagnosticsTab({
    loc,
    zoneId: host.state.zoneId,
    symptomId: host.state.symptomId,
    search: host.state.diagSearch,
    docsUrl: host.docsUrl,
    activeCtx,
    live,
    canAskAi: Boolean(activeCtx?.ai_task_entity && activeCtx.entities?.status),
    scrollLabels: { left: pre.scrollSymLeft, right: pre.scrollSymRight },
    callbacks: {
      onSelectZone: (zoneId, symptomId) => host.patchState({ zoneId, symptomId }, true),
      onSelectSymptom: (symptomId) => host.patchState({ symptomId }, true),
      onSearchInput: (diagSearch) => host.patchState({ diagSearch }),
      onClearSearch: () => {
        host.patchState({ diagSearch: "" });
        host.focusShadowId("in-diag-search");
      },
      onSelectSearchMatch: (zoneId, symptomId) =>
        host.patchState({ zoneId, symptomId, diagSearch: "" }, true),
      onAskAiAboutSymptom: (symptom) => host.askAiAboutSymptom(symptom),
      onOpenEntity: (entityId) => dispatchMoreInfo(host.eventTarget, entityId),
      onScrollSymptoms: (direction) => host.symStrip.scrollBy(direction),
      onSymptomScroll: () => host.symStrip.updateHints(),
    },
  });
}

export function buildAiCheckTabBody(
  mod: { renderAiCheckTab: typeof import("./tabs/ai_check.ts").renderAiCheckTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  activeCtx: TentContext | null,
  live: LiveTentReading | null,
): TemplateResult | typeof nothing {
  const { aiCtrl } = host;
  return mod.renderAiCheckTab({
    loc,
    activeCtx,
    live,
    aiState: activeCtx ? aiCtrl.stateFor(activeCtx) : null,
    activeSymptom: _activeSymptom(loc, host.state.zoneId, host.state.symptomId),
    sourcesOpen: aiCtrl.sourcesOpen,
    copied: aiCtrl.copied,
    copiedMessageId: aiCtrl.copiedMessageId,
    callbacks: {
      onAiFocusInput: (val) => host.withActiveTent((ctx) => aiCtrl.setFocus(ctx, val)),
      onSelectAiPrompt: (promptText) =>
        host.withActiveTent((ctx) => {
          const ai = aiCtrl.stateFor(ctx);
          if (ai.busy) return;
          const isSame = ai.focus.trim() === promptText.trim();
          aiCtrl.setFocus(ctx, isSame ? "" : promptText);
          if (!isSame) host.focusShadowId("in-ai-focus");
        }),
      onClearAiFocus: () =>
        host.withActiveTent((ctx) => {
          if (aiCtrl.stateFor(ctx).busy) return;
          aiCtrl.setFocus(ctx, "");
          host.focusShadowId("in-ai-focus");
        }),
      onToggleAiSourcesOpen: () => aiCtrl.setSourcesOpen(!aiCtrl.sourcesOpen),
      onCloseAiSources: () => {
        aiCtrl.setSourcesOpen(false);
        host.focusShadowId("btn-ai-sources");
      },
      onToggleAiSection: (key) => host.withActiveTent((ctx) => aiCtrl.toggleSection(ctx, key)),
      onResetAiSections: () => host.withActiveTent((ctx) => aiCtrl.resetSections(ctx)),
      onSelectAiCameraScope: (scope) =>
        host.withActiveTent((ctx) => aiCtrl.setCameraScope(ctx, scope)),
      onAddAiPhotos: (files) => host.withActiveTent((ctx) => void aiCtrl.addPhotos(ctx, files)),
      onRemoveAiPhoto: (id) => host.withActiveTent((ctx) => aiCtrl.removePhoto(ctx, id)),
      onDismissPhotoError: () => host.withActiveTent((ctx) => aiCtrl.clearPhotoError(ctx)),
      onRunAiCheck: () => void host.runAiCheck(),
      onCancelAiRequest: () => host.withActiveTent((ctx) => aiCtrl.cancelRequest(ctx)),
      onFollowupInput: (val) => host.withActiveTent((ctx) => aiCtrl.setFollowupText(ctx, val)),
      onSendFollowup: (prompt) =>
        host.withActiveTent((ctx) => void aiCtrl.sendFollowup(ctx, prompt)),
      onToggleRefreshContext: (refresh) =>
        host.withActiveTent((ctx) => aiCtrl.setRefreshContext(ctx, refresh)),
      onCopyAiResult: (msgId) => host.withActiveTent((ctx) => void aiCtrl.copyResult(ctx, msgId)),
      onClearAiResult: () => host.withActiveTent((ctx) => aiCtrl.clearResult(ctx)),
      onOpenSavePanel: (mode, msgId) =>
        host.withActiveTent((ctx) => {
          aiCtrl.openSavePanel(ctx, mode, msgId);
          host.focusShadowId("in-ai-save-title");
        }),
      onCloseSavePanel: () =>
        host.withActiveTent((ctx) => {
          const targetId = aiCtrl.stateFor(ctx).saveTargetMessageId;
          aiCtrl.closeSavePanel(ctx);
          if (targetId) {
            const safeId =
              typeof CSS !== "undefined" && typeof CSS.escape === "function"
                ? CSS.escape(targetId)
                : targetId.replace(/["\\]/g, "\\$&");
            host.focusShadowSelector(`[data-ai-save-msg="${safeId}"]`, "[data-ai-save-open]");
          } else {
            host.focusShadowSelector("[data-ai-save-open]");
          }
        }),
      onSelectSaveMode: (mode) => host.withActiveTent((ctx) => aiCtrl.setSaveMode(ctx, mode)),
      onSaveTitleInput: (val) => host.withActiveTent((ctx) => aiCtrl.setSaveTitle(ctx, val)),
      onToggleSaveCameraPhoto: (checked) =>
        host.withActiveTent((ctx) => aiCtrl.setSaveCameraPhoto(ctx, checked)),
      onToggleSaveUploadedPhotos: (checked) =>
        host.withActiveTent((ctx) => aiCtrl.setSaveUploadedPhotos(ctx, checked)),
      onConfirmSaveToJournal: () => host.withActiveTent((ctx) => void aiCtrl.saveToJournal(ctx)),
      onOpenJournalView: (path) => navigateToLovelacePath(path),
    },
  });
}

export function buildCalculatorsTabBody(
  mod: { renderCalculatorsTab: typeof import("./tabs/calculators.ts").renderCalculatorsTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  activeCtx: TentContext | null,
  live: LiveTentReading | null,
): TemplateResult | typeof nothing {
  const { calcCtrl } = host;
  return mod.renderCalculatorsTab({
    loc,
    calcKind: calcCtrl.calcKind,
    inputs: calcCtrl.inputs(),
    activeCtx,
    hasLive: _hasReadableLiveValues(host.hydration, activeCtx),
    calcDirty: calcCtrl.dirty,
    live,
    callbacks: {
      onSelectCalcKind: (kind) => calcCtrl.setKind(kind),
      onSliderInput: (key, value) => calcCtrl.setSliderValue(key, value),
      onSelectDliMode: (mode) => calcCtrl.setDliMode(mode),
      onSelectHoursPreset: (hrs) => calcCtrl.setHoursPreset(hrs),
      onResetLive: () => calcCtrl.resetToLive(),
      onEditDayBasis: () => {
        calcCtrl.setKind("vpd");
        host.focusShadowId("in-air-temp");
      },
    },
  });
}

export function buildTargetsTabBody(
  mod: { renderTargetsTab: typeof import("./tabs/targets.ts").renderTargetsTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  lang: string,
  activeCtx: TentContext | null,
  live: LiveTentReading | null,
): TemplateResult | typeof nothing {
  const rawConfig: FieldGuideConfig = host.hydration.config;
  const syncedEntries = _syncActiveEntriesWithLivePhases(host.hydration, rawConfig.active_entries);
  const config: FieldGuideConfig = syncedEntries
    ? { ...rawConfig, active_entries: syncedEntries }
    : rawConfig;
  const effectivePhase = activeCtx?.phase || config.active_phase || null;
  const defaultChecklistOpen = effectivePhase === "drying" || effectivePhase === "curing";
  return mod.renderTargetsTab({
    loc,
    lang,
    config,
    genetics: host.state.genetics,
    phaseMetric: host.state.phaseChartMetric,
    phases: host.hydration.phases(),
    substrates: host.hydration.substrates(),
    activeCtx,
    live,
    liveEntries: _allLiveEntries(host.hydration),
    checklistOpen: host.state.checklistOpenOverride ?? defaultChecklistOpen,
    callbacks: {
      onSelectPhaseMetric: (phaseChartMetric) => host.patchState({ phaseChartMetric }, true),
      onSelectGenetics: (genetics) => host.patchState({ genetics, geneticsManual: true }, true),
      onOpenEntity: (entityId) => dispatchMoreInfo(host.eventTarget, entityId),
      onToggleChecklist: (checklistOpenOverride) => host.patchState({ checklistOpenOverride }),
    },
  });
}

export function buildSetupTabBody(
  mod: { renderSetupTab: typeof import("./tabs/setup.ts").renderSetupTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  lang: string,
  activeCtx: TentContext | null,
): TemplateResult | typeof nothing {
  const contexts = host.hydration.tentContexts();
  const rawSettingsPath = host.hydration.config.settings_view_path;
  const settingsViewPath =
    typeof rawSettingsPath === "string" && rawSettingsPath.trim() ? rawSettingsPath.trim() : null;
  const canOpenSettingsHub =
    host.hydration.hass?.user?.is_admin !== false && settingsViewPath !== null;
  return mod.renderSetupTab({
    loc,
    lang,
    reports: host.hydration.config.setup_advisor || [],
    activeEntryId: contexts.length >= 2 ? (activeCtx?.entry_id ?? null) : null,
    activeTentName: contexts.length >= 2 ? (activeCtx?.name ?? null) : null,
    highlightedRecId: host.state.highlightedRecId,
    settingsFinderOpen: host.state.settingsFinderOpen,
    settingsFinderQuery: host.state.settingsFinderQuery,
    settingsFinderSource: host.state.settingsFinderSource,
    recipesUrl: host.recipesUrl(),
    docsUrl: host.docsUrl,
    callbacks: {
      onScrollToRecommendation: (elementId) => {
        host.shadowRoot?.getElementById(elementId)?.scrollIntoView?.({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
          block: "center",
        });
        host.highlightRecommendation(elementId);
      },
      onToggleSettingsFinder: (settingsFinderOpen) => host.patchState({ settingsFinderOpen }),
      onSettingsQueryInput: (settingsFinderQuery) => host.patchState({ settingsFinderQuery }),
      onClearSettingsQuery: () => {
        host.patchState({ settingsFinderQuery: "" });
        host.focusShadowId("in-where-search");
      },
      onSelectSettingsSource: (settingsFinderSource) => host.patchState({ settingsFinderSource }),
      onOpenSettingsHub: canOpenSettingsHub
        ? () => navigateToLovelacePath(settingsViewPath)
        : undefined,
    },
  });
}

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

/** Resolve the target tab key for Arrow/Home/End keyboard navigation, or null if unhandled. */
export function resolveTabKeyNav(
  keys: readonly FieldGuideTabKey[],
  current: FieldGuideTabKey,
  evKey: string,
): FieldGuideTabKey | null {
  const idx = keys.indexOf(current);
  if (idx < 0) return null;
  if (evKey === "ArrowRight") return keys[(idx + 1) % keys.length];
  if (evKey === "ArrowLeft") return keys[(idx - 1 + keys.length) % keys.length];
  if (evKey === "Home") return keys[0];
  if (evKey === "End") return keys[keys.length - 1];
  return null;
}

/** Sync all Field Guide horizontal scroll strips, center the active phase column, and handle chapter deep-links. */
export function syncFieldGuideLayout(args: {
  root: ShadowRoot | null;
  changed: Map<string, unknown>;
  tab: FieldGuideTabKey;
  handbookMode: HandbookMode;
  tabStrip: ScrollStripController;
  symStrip: ScrollStripController;
  catStrip: ScrollStripController;
  pendingChapterNum: string | null;
  onChapterScrolled: () => void;
}): void {
  const { root, changed, tab, handbookMode, tabStrip, symStrip, catStrip } = args;
  tabStrip.syncObserver();
  if (changed.has("_tab")) {
    tabStrip.scrollElementIntoView(root?.getElementById(`tab-${tab}`), { inline: "nearest" });
  }
  symStrip.syncObserver();
  if (changed.has("_zoneId") || changed.has("_symptomId") || changed.has("_tabLoadTick")) {
    symStrip.scrollElementIntoView(
      root?.querySelector<HTMLElement>(".diag-sym-list .diag-sym-item.active"),
      { inline: "center", requireOverflow: true },
    );
  }
  catStrip.syncObserver();
  if (
    changed.has("_glossaryCategoryIdx") ||
    changed.has("_handbookMode") ||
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
      changed.has("_phaseChartMetric"))
  ) {
    centerActivePhaseChart(root);
  }
  if (args.pendingChapterNum && tab === "chapters" && handbookMode === "chapters") {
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

export function renderActiveTabPanel(args: {
  activeTab: FieldGuideTabKey;
  tabError: string | undefined;
  cache: Partial<FieldGuideTabModuleMap>;
  host: FieldGuideRenderHost;
  loc: FieldGuideLocale;
  lang: string;
  activeCtx: TentContext | null;
  live: LiveTentReading | null;
  pre: PreLocaleText;
  onRetry: () => void;
}): TemplateResult | typeof nothing {
  if (args.tabError) return renderTabLoadError(args.pre, args.tabError, args.onRetry);
  const { activeTab, cache, host, loc, lang, activeCtx, live, pre } = args;
  if (!cache[activeTab]) return renderTabLoadingSkeleton(pre);
  if (activeTab === "diagnostics" && cache.diagnostics) {
    return buildDiagnosticsTabBody(cache.diagnostics, host, loc, activeCtx, live, pre);
  }
  if (activeTab === "ai_check" && cache.ai_check) {
    return buildAiCheckTabBody(cache.ai_check, host, loc, activeCtx, live);
  }
  if (activeTab === "calculators" && cache.calculators) {
    return buildCalculatorsTabBody(cache.calculators, host, loc, activeCtx, live);
  }
  if (activeTab === "targets" && cache.targets) {
    return buildTargetsTabBody(cache.targets, host, loc, lang, activeCtx, live);
  }
  if (activeTab === "setup" && cache.setup) {
    return buildSetupTabBody(cache.setup, host, loc, lang, activeCtx);
  }
  if (cache.chapters) {
    return buildChaptersTabBody(cache.chapters, host, loc, pre);
  }
  return nothing;
}

export function buildChaptersTabBody(
  mod: { renderChaptersTab: typeof import("./tabs/chapters.ts").renderChaptersTab },
  host: FieldGuideRenderHost,
  loc: FieldGuideLocale,
  pre: PreLocaleText,
): TemplateResult | typeof nothing {
  return mod.renderChaptersTab({
    loc,
    handbookMode: host.state.handbookMode,
    search: host.state.search,
    glossaryCategoryIdx: host.state.glossaryCategoryIdx,
    docsUrl: host.docsUrl,
    scrollLabels: { left: pre.scrollCatLeft, right: pre.scrollCatRight },
    callbacks: {
      onSelectHandbookMode: (handbookMode) => host.patchState({ handbookMode }, true),
      onSearchInput: (search) => host.patchState({ search }, true),
      onClearSearch: () => {
        host.patchState({ search: "" }, true);
        host.focusShadowId("in-search");
      },
      onResetFilters: () => {
        const patch: Partial<FieldGuideUiState> = { search: "" };
        if (host.state.handbookMode === "glossary") patch.glossaryCategoryIdx = null;
        host.patchState(patch, true);
        host.focusShadowId("in-search");
      },
      onSelectGlossaryCategory: (glossaryCategoryIdx) =>
        host.patchState({ glossaryCategoryIdx }, true),
      onScrollCategories: (direction) => host.catStrip.scrollBy(direction),
      onCategoryScroll: () => host.catStrip.updateHints(),
    },
  });
}
