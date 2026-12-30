/**
 * Per-tab render dispatch and shell/loading/error templates for the
 * KrautControl Interactive Field Guide card.
 */

import { type CSSResult, html, nothing, type TemplateResult } from "lit";
import { live as liveValue } from "lit/directives/live.js";

import { requestJournalHandoff, requestSettingsHandoff } from "../../shared/nav_handoff.ts";
import type {
  ActiveEntrySummary,
  FieldGuideConfig,
  FieldGuideTabKey,
  LiveTelemetrySnapshot,
  TentContext,
} from "../../types.ts";
import { renderCardHeader } from "../chrome.ts";
import { dispatchMoreInfo, escapeAttrValue, navigateToLovelacePath } from "../shared.ts";
import type { FieldGuideAiController } from "./ai_controller.ts";
import type { FieldGuideCalcController } from "./calc_controller.ts";
import type { FieldGuideHydrationController } from "./hydration_controller.ts";
import { readLiveTent } from "./live.ts";
import { clamp, findMatchingTent, prefersReducedMotion } from "./primitives.ts";
import type { ScrollStripController } from "./scroll_strip_controller.ts";
import type {
  FieldGuideLocale,
  FieldGuideUiStrings,
  GeneticsMode,
  HandbookMode,
  LiveEntryChartPoint,
  LiveTentReading,
  PhaseChartMetric,
  TriageSymptom,
} from "./types.ts";

const TAB_ICONS: Readonly<Record<FieldGuideTabKey, string>> = Object.freeze({
  diagnostics: "mdi:stethoscope",
  ai_check: "mdi:creation",
  calculators: "mdi:calculator-variant-outline",
  targets: "mdi:target",
  setup: "mdi:wrench-outline",
  chapters: "mdi:book-open-page-variant-outline",
});

// Reject ASCII/C1 control chars, whitespace, backslashes, HTML meta-chars, and URI schemes in view paths.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly block control characters in navigation paths
const _CONTROL_CHAR_RE = /[\u0000-\u001f\u007f-\u009f]/;
const _UNSAFE_PATH_CHAR_RE = /[\s\\<>"'`]/;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

interface LiveSyncField {
  readonly liveKey: keyof LiveTentReading;
  readonly fallbackKey: keyof LiveTelemetrySnapshot;
  readonly requirePositive: boolean;
}

// Mirrors `FieldGuideCalcController`'s live-sync bindings so `hasLive` matches synced slider fields.
const _LIVE_SYNC_FIELDS: readonly LiveSyncField[] = Object.freeze([
  Object.freeze({ liveKey: "temp", fallbackKey: "air_temp_c", requirePositive: false }),
  Object.freeze({ liveKey: "rh", fallbackKey: "rh_pct", requirePositive: false }),
  Object.freeze({ liveKey: "leafOffset", fallbackKey: "leaf_offset_c", requirePositive: false }),
  Object.freeze({ liveKey: "ppfd", fallbackKey: "ppfd", requirePositive: true }),
  Object.freeze({ liveKey: "hoursOn", fallbackKey: "hours_on", requirePositive: true }),
  Object.freeze({ liveKey: "roomTemp", fallbackKey: "room_temp_c", requirePositive: false }),
  Object.freeze({ liveKey: "roomRh", fallbackKey: "room_rh_pct", requirePositive: false }),
]);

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

export interface SetupResetTarget {
  readonly key: string;
  readonly entryId?: string;
  readonly growbox?: string;
  readonly statusEntityId?: string;
}

export interface SetupResetControllerBinding {
  readonly canReset: boolean;
  readonly pendingKey: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onRequestReset: (targetKey: string, triggerId: string) => void;
  readonly onCancelReset: () => void;
  readonly onConfirmReset: (target: SetupResetTarget) => void;
  readonly onDismissError: () => void;
}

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
  highlightedChapterNum: string | null;
}

export const DEFAULT_FIELD_GUIDE_UI_STATE: Readonly<FieldGuideUiState> = Object.freeze({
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
  highlightedChapterNum: null,
});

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
  chapterAnchor?: Readonly<{ chapterNum: string; anchor: string }> | null;
  docsUrl: (file: string) => string;
  recipesUrl: () => string;
  focusId: (id: string) => void;
  focusSelectors: (selectors: readonly string[]) => void;
  askAiAboutSymptom: (symptom: TriageSymptom) => void;
  runAiCheck: () => void;
  openHandbookChapter: (chapterNum: string) => void;
  highlightRecommendation: (elementId: string) => void;
  setupReset?: SetupResetControllerBinding;
  onRetry: () => void;
}

function _isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function _cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _readFiniteNumber(record: Record<string, unknown> | null, key: string): number | null {
  if (!record || !Object.hasOwn(record, key)) return null;
  let val: unknown;
  try {
    val = record[key];
  } catch {
    return null;
  }
  return typeof val === "number" && Number.isFinite(val) ? val + 0 : null;
}

function _resolveSettingsViewPath(config: FieldGuideConfig): string | null {
  const raw = config.settings_view_path;
  if (typeof raw !== "string" || _CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    _UNSAFE_PATH_CHAR_RE.test(trimmed) ||
    _URI_SCHEME_RE.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function _activeSymptom(
  loc: FieldGuideLocale,
  zoneId: string,
  symptomId: string,
): TriageSymptom | null {
  const zones = Array.isArray(loc.triage_zones) ? loc.triage_zones : [];
  const cleanZoneId = _cleanText(zoneId);
  const zone = zones.find((z) => _cleanText(z.id) === cleanZoneId) ?? zones[0];
  if (!zone) return null;
  const syms = Array.isArray(zone.symptoms) ? zone.symptoms : [];
  const cleanSymptomId = _cleanText(symptomId);
  return syms.find((s) => _cleanText(s.id) === cleanSymptomId) ?? syms[0] ?? null;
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
    const livePhase = _cleanText(match?.phase);
    if (livePhase && livePhase !== _cleanText(entry.phase)) {
      changed = true;
      return { ...entry, phase: livePhase };
    }
    return entry;
  });
  return changed ? next : undefined;
}

function _hasReadableLiveValues(
  live: LiveTentReading | null,
  fallbackTelemetry: FieldGuideConfig["live_telemetry"],
): boolean {
  const liveRec = _isRecord(live) ? live : null;
  const fallbackRec = _isRecord(fallbackTelemetry) ? fallbackTelemetry : null;
  if (!liveRec && !fallbackRec) return false;
  for (const { liveKey, fallbackKey, requirePositive } of _LIVE_SYNC_FIELDS) {
    const raw = _readFiniteNumber(liveRec, liveKey) ?? _readFiniteNumber(fallbackRec, fallbackKey);
    if (raw === null) continue;
    if (requirePositive && raw <= 0) continue;
    return true;
  }
  return false;
}

function _readComputedDirection(el: Element): string {
  try {
    const view = el.ownerDocument?.defaultView;
    const style =
      typeof view?.getComputedStyle === "function"
        ? view.getComputedStyle(el)
        : typeof globalThis.getComputedStyle === "function"
          ? globalThis.getComputedStyle(el)
          : null;
    return _cleanText(style?.direction).toLowerCase();
  } catch {
    return "";
  }
}

function _nextComposedParent(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const parent = el.parentNode;
  if (parent && "host" in parent) {
    const host = (parent as { readonly host?: unknown }).host;
    if (host instanceof Element && host !== el) {
      return host;
    }
  }
  return null;
}

/**
 * Resolve horizontal writing direction across Shadow DOM boundaries, matching
 * `ScrollStripController` for CSSOM View RTL `scrollLeft` clamping.
 */
function _isRtl(el: HTMLElement): boolean {
  if (_readComputedDirection(el) === "rtl") {
    return true;
  }
  let cur: Element | null = el;
  while (cur) {
    const inlineDir = _cleanText((cur as Partial<HTMLElement>).style?.direction).toLowerCase();
    const attrDir = _cleanText(cur.getAttribute("dir")).toLowerCase();
    const explicitDir =
      inlineDir === "rtl" || inlineDir === "ltr"
        ? inlineDir
        : attrDir === "rtl" || attrDir === "ltr"
          ? attrDir
          : "";
    if (explicitDir === "ltr") return false;
    if (explicitDir === "rtl") {
      return cur === el || _readComputedDirection(cur) !== "rtl";
    }
    cur = _nextComposedParent(cur);
  }
  return false;
}

/**
 * Move programmatic focus onto a scrolled-to target without aborting smooth scrolling
 * or inserting non-interactive elements into the sequential Tab order.
 */
function _focusScrolledTarget(el: HTMLElement): void {
  if (!el.hasAttribute("tabindex") && el.tabIndex < 0) {
    el.setAttribute("tabindex", "-1");
  }
  el.focus?.({ preventScroll: true });
}

function _scrollToPendingChapter(
  root: ShadowRoot | null,
  pendingChapterNum: string,
  onChapterScrolled: (matchedChapterNum: string | null) => void,
): void {
  const targetNum = _cleanText(pendingChapterNum);
  if (!targetNum) {
    onChapterScrolled(null);
    return;
  }
  if (!root) return;
  let chapterEl: HTMLElement | null = null;
  for (const row of root.querySelectorAll<HTMLElement>("[data-chapter-num]")) {
    if (row.dataset.chapterNum === targetNum) {
      chapterEl = row;
      break;
    }
  }
  if (chapterEl) {
    onChapterScrolled(targetNum);
    chapterEl.scrollIntoView?.({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "center",
    });
    const heading = chapterEl.querySelector<HTMLElement>(".chapter-heading");
    if (heading) {
      _focusScrolledTarget(heading);
    }
    return;
  }
  // Clear unmatched deep-links once `.chapter-list` has mounted (never while lazy skeleton renders).
  if (root.querySelector(".chapter-list")) {
    onChapterScrolled(null);
  }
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

function _renderTabLoadingSkeleton(pre: PreLocaleText): TemplateResult {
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

export function renderPreLocaleCard(
  lang: string,
  pre: PreLocaleText,
  localeError: string | null,
  onRetry: (lang: string) => void,
): TemplateResult {
  const cleanError = _cleanText(localeError);
  if (cleanError) {
    return html`
      <ha-card>
        ${_renderRetryAlert(`${pre.loadError}: ${cleanError}`, pre.retry, () => onRetry(lang))}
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
  let selectorTpl: TemplateResult | typeof nothing = nothing;
  if (contexts.length >= 2) {
    const safeIdx =
      Number.isInteger(selectedTentIdx) && selectedTentIdx >= 0 && selectedTentIdx < contexts.length
        ? selectedTentIdx
        : 0;
    selectorTpl = html`
      <select
        id="sel-tent"
        class="tent-select kc-select"
        aria-label=${tentSelectorLabel}
        .value=${liveValue(String(safeIdx))}
        @change=${onTentSelectChange}
      >
        ${contexts.map(
          (c, idx) => html`
            <option value=${String(idx)} ?selected=${idx === safeIdx}>${c.name}</option>
          `,
        )}
      </select>
    `;
  }
  return renderCardHeader({
    icon: "mdi:book-open-variant",
    badgeTone: "ok",
    title,
    trailing: selectorTpl,
  });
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
              class=${active ? "tab-btn active" : "tab-btn"}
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
  if (!styles || !root) return;
  const prev = adoptedMap.get(tab);
  if (prev === styles) return;
  const sheet = styles.styleSheet;
  if (sheet && Array.isArray(root.adoptedStyleSheets)) {
    const prevSheet = prev?.styleSheet;
    const base =
      prevSheet && prevSheet !== sheet
        ? root.adoptedStyleSheets.filter((s) => s !== prevSheet)
        : root.adoptedStyleSheets;
    if (!base.includes(sheet)) {
      root.adoptedStyleSheets = [...base, sheet];
    } else if (base !== root.adoptedStyleSheets) {
      root.adoptedStyleSheets = base;
    }
    adoptedMap.set(tab, styles);
    return;
  }
  let styleEl: HTMLStyleElement | null = null;
  for (const el of root.querySelectorAll<HTMLStyleElement>("style[data-fg-tab-style]")) {
    if (el.dataset.fgTabStyle === tab) {
      styleEl = el;
      break;
    }
  }
  if (!styleEl) {
    const doc = root.ownerDocument ?? document;
    styleEl = doc.createElement("style");
    styleEl.dataset.fgTabStyle = tab;
    const nonce = _cleanText((globalThis as { readonly litNonce?: unknown }).litNonce);
    if (nonce) styleEl.setAttribute("nonce", nonce);
    root.appendChild(styleEl);
  }
  styleEl.textContent = styles.cssText;
  adoptedMap.set(tab, styles);
}

/** Center the horizontally scrollable Targets phase chart on the focused tent's active phase column. */
export function centerActivePhaseChart(root: ShadowRoot | null): void {
  const scroller = root?.querySelector<HTMLElement>(".targets-chart-scroll");
  if (!scroller) return;
  const maxScroll = scroller.scrollWidth - scroller.clientWidth;
  if (!Number.isFinite(maxScroll) || maxScroll <= 2) return;
  const col =
    scroller.querySelector<SVGGraphicsElement>('[data-selected-phase-col="true"]') ||
    scroller.querySelector<SVGGraphicsElement>('[data-active-phase-col="true"]');
  if (!col) return;
  const scrollerRect = scroller.getBoundingClientRect();
  const colRect = col.getBoundingClientRect();
  if (
    !Number.isFinite(scrollerRect.left) ||
    !Number.isFinite(scrollerRect.width) ||
    scrollerRect.width <= 0 ||
    !Number.isFinite(colRect.left) ||
    !Number.isFinite(colRect.width) ||
    colRect.width <= 0
  ) {
    return;
  }
  const currentScrollLeft = Number.isFinite(scroller.scrollLeft) ? scroller.scrollLeft : 0;
  const deltaX = colRect.left + colRect.width / 2 - (scrollerRect.left + scrollerRect.width / 2);
  const target = currentScrollLeft + deltaX;
  scroller.scrollLeft = _isRtl(scroller)
    ? clamp(target, -maxScroll, 0)
    : clamp(target, 0, maxScroll);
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
  onChapterScrolled: (matchedChapterNum: string | null) => void;
}): void {
  const { root, changed, tab, ui, tabStrip, symStrip, catStrip } = args;
  const rawPrevUi = changed.get("_ui");
  const prevUi = _isRecord(rawPrevUi) ? (rawPrevUi as Partial<FieldGuideUiState>) : undefined;
  const uiChanged = <K extends keyof FieldGuideUiState>(key: K): boolean =>
    changed.has("_ui") && (!prevUi || prevUi[key] !== ui[key]);

  tabStrip.syncObserver();
  if (changed.has("_tab")) {
    tabStrip.scrollElementIntoView(root?.getElementById(`tab-${tab}`), { inline: "nearest" });
  }
  symStrip.syncObserver();
  if (
    uiChanged("zoneId") ||
    uiChanged("symptomId") ||
    changed.has("_tab") ||
    changed.has("_tabLoadTick")
  ) {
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
  if (args.pendingChapterNum !== null && tab === "chapters" && ui.handbookMode === "chapters") {
    _scrollToPendingChapter(root, args.pendingChapterNum, args.onChapterScrolled);
  }
}

function _renderDiagnosticsPanel(
  mod: FieldGuideTabModuleMap["diagnostics"],
  args: ActiveTabPanelArgs,
): TemplateResult | typeof nothing {
  const { ui, hydration, loc, activeCtx, live, pre, patchUi } = args;
  return mod.renderDiagnosticsTab({
    loc,
    zoneId: ui.zoneId,
    symptomId: ui.symptomId,
    search: ui.diagSearch,
    docsUrl: args.docsUrl,
    activeCtx,
    live,
    substrates: hydration.substrates(),
    canAskAi: Boolean(
      _cleanText(activeCtx?.ai_task_entity) && _cleanText(activeCtx?.entities?.status),
    ),
    scrollLabels: { left: pre.scrollSymLeft, right: pre.scrollSymRight },
    callbacks: {
      onSelectZone: (zoneId, symptomId) => patchUi({ zoneId, symptomId }, true),
      onSelectSymptom: (symptomId) => patchUi({ symptomId }, true),
      onSearchInput: (diagSearch) => patchUi({ diagSearch }),
      onClearSearch: () => {
        patchUi({ diagSearch: "" });
        args.focusId("in-diag-search");
      },
      onSelectSearchMatch: (zoneId, symptomId) => {
        patchUi({ zoneId, symptomId, diagSearch: "" }, true);
        const cleanSymptomId = _cleanText(symptomId);
        args.focusSelectors([
          ...(cleanSymptomId
            ? [`.diag-sym-item[data-symptom="${escapeAttrValue(cleanSymptomId)}"]`]
            : []),
          ".diag-sym-item.active",
          "#in-diag-search",
        ]);
      },
      onAskAiAboutSymptom: args.askAiAboutSymptom,
      onOpenEntity: (entityId) => dispatchMoreInfo(args.eventTarget, entityId),
      onOpenChapter: args.openHandbookChapter,
      onScrollSymptoms: (direction) => args.symStrip.scrollBy(direction),
      onSymptomScroll: () => args.symStrip.updateHints(),
      onFocusSymptomItem: (item) =>
        args.symStrip.scrollElementIntoView(item, {
          inline: "center",
          requireOverflow: true,
          centerViaRect: true,
        }),
    },
  });
}

function _renderAiCheckPanel(
  mod: FieldGuideTabModuleMap["ai_check"],
  args: ActiveTabPanelArgs,
): TemplateResult {
  const { ui, hydration, loc, activeCtx, live } = args;
  const settingsViewPath = _resolveSettingsViewPath(hydration.config);
  const isAdmin = hydration.hass?.user?.is_admin !== false;
  const entryId = _cleanText(activeCtx?.entry_id);
  return mod.renderAiCheckTab({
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
        const cleanEntryKey = _cleanText(entryKey);
        requestJournalHandoff({
          ...(entryId ? { entryId } : {}),
          tab: "all",
          ...(cleanEntryKey ? { entryKey: cleanEntryKey } : {}),
        });
        navigateToLovelacePath(path);
      },
      ...(isAdmin
        ? settingsViewPath !== null
          ? {
              aiSetupCtaKind: "settings" as const,
              onOpenAiSettings: () => {
                requestSettingsHandoff({
                  ...(entryId ? { scopeId: entryId } : {}),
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

function _renderCalculatorsPanel(
  mod: FieldGuideTabModuleMap["calculators"],
  args: ActiveTabPanelArgs,
): TemplateResult {
  const isAdmin = Boolean(
    args.hydration.config.is_admin ?? args.hydration.hass?.user?.is_admin === true,
  );
  return mod.renderCalculatorsTab({
    loc: args.loc,
    calcCtrl: args.calcCtrl,
    activeCtx: args.activeCtx,
    hasLive: _hasReadableLiveValues(args.live, args.hydration.config.live_telemetry),
    live: args.live,
    onFocusId: args.focusId,
    hass: args.hydration.hass,
    isAdmin,
    lang: args.lang,
    onCalibrationApplied: () => {
      void args.hydration.refreshFromBackend();
    },
  });
}

function _renderTargetsPanel(
  mod: FieldGuideTabModuleMap["targets"],
  args: ActiveTabPanelArgs,
): TemplateResult {
  const { ui, hydration, loc, lang, activeCtx, live, patchUi } = args;
  const rawConfig: FieldGuideConfig = hydration.config;
  const syncedEntries = _syncActiveEntriesWithLivePhases(hydration, rawConfig.active_entries);
  const config: FieldGuideConfig = syncedEntries
    ? { ...rawConfig, active_entries: syncedEntries }
    : rawConfig;
  const effectivePhase = _cleanText(activeCtx?.phase) || _cleanText(config.active_phase) || null;
  const defaultChecklistOpen = effectivePhase === "drying" || effectivePhase === "curing";
  return mod.renderTargetsTab({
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

function _renderSetupPanel(
  mod: FieldGuideTabModuleMap["setup"],
  args: ActiveTabPanelArgs,
): TemplateResult {
  const { ui, hydration, loc, lang, activeCtx } = args;
  const contexts = hydration.tentContexts();
  const isMultiTent = contexts.length >= 2;
  const entryId = _cleanText(activeCtx?.entry_id);
  const statusEntityId = _cleanText(activeCtx?.entities?.status);
  const tentName = _cleanText(activeCtx?.name);
  const settingsViewPath = _resolveSettingsViewPath(hydration.config);
  const canOpenSettingsHub = hydration.hass?.user?.is_admin !== false && settingsViewPath !== null;
  const setupReset = args.setupReset;
  return mod.renderSetupTab({
    loc,
    lang,
    reports: hydration.config.setup_advisor || [],
    activeEntryId: isMultiTent ? entryId || null : null,
    activeStatusEntityId: isMultiTent ? statusEntityId || null : null,
    activeTentName: isMultiTent ? tentName || null : null,
    highlightedRecId: ui.highlightedRecId,
    resetState: setupReset
      ? {
          canReset: setupReset.canReset,
          pendingKey: setupReset.pendingKey,
          busy: setupReset.busy,
          error: setupReset.error,
        }
      : undefined,
    recipesUrl: args.recipesUrl(),
    docsUrl: args.docsUrl,
    callbacks: {
      onScrollToRecommendation: (elementId) => {
        const cleanId = _cleanText(elementId);
        if (!cleanId) return;
        const target = args.shadowRoot?.getElementById(cleanId) ?? null;
        if (target) {
          target.scrollIntoView?.({
            behavior: prefersReducedMotion() ? "auto" : "smooth",
            block: "center",
          });
          _focusScrolledTarget(target);
        }
        args.highlightRecommendation(cleanId);
      },
      onOpenSettingsHub: canOpenSettingsHub
        ? () => {
            requestSettingsHandoff(entryId ? { scopeId: entryId } : {});
            navigateToLovelacePath(settingsViewPath);
          }
        : undefined,
      onOpenChapter: args.openHandbookChapter,
      ...(setupReset
        ? {
            onRequestReset: setupReset.onRequestReset,
            onCancelReset: setupReset.onCancelReset,
            onConfirmReset: setupReset.onConfirmReset,
            onDismissResetError: setupReset.onDismissError,
          }
        : {}),
    },
  });
}

function _renderChaptersPanel(
  mod: FieldGuideTabModuleMap["chapters"],
  args: ActiveTabPanelArgs,
): TemplateResult {
  const { ui, loc, pre, patchUi } = args;
  return mod.renderChaptersTab({
    loc,
    handbookMode: ui.handbookMode,
    search: ui.search,
    chapterPartIdx: ui.chapterPartIdx,
    glossaryCategoryIdx: ui.glossaryCategoryIdx,
    chapterAnchor: args.chapterAnchor,
    highlightedChapterNum: ui.highlightedChapterNum,
    docsUrl: args.docsUrl,
    scrollLabels: { left: pre.scrollCatLeft, right: pre.scrollCatRight },
    callbacks: {
      onSelectHandbookMode: (handbookMode) =>
        patchUi({ handbookMode, highlightedChapterNum: null }, true),
      onSearchInput: (search) => patchUi({ search, highlightedChapterNum: null }, true),
      onClearSearch: () => {
        patchUi({ search: "", highlightedChapterNum: null }, true);
        args.focusId("in-search");
      },
      onResetFilters: () => {
        const patch: Partial<FieldGuideUiState> = { search: "", highlightedChapterNum: null };
        if (ui.handbookMode === "glossary") {
          patch.glossaryCategoryIdx = null;
        } else {
          patch.chapterPartIdx = null;
        }
        patchUi(patch, true);
        args.focusId("in-search");
      },
      onSelectChapterPart: (chapterPartIdx) =>
        patchUi({ chapterPartIdx, highlightedChapterNum: null }, true),
      onSelectGlossaryCategory: (glossaryCategoryIdx) => patchUi({ glossaryCategoryIdx }, true),
      onScrollCategories: (direction) => args.catStrip.scrollBy(direction),
      onCategoryScroll: () => args.catStrip.updateHints(),
    },
  });
}

export function renderActiveTabPanel(args: ActiveTabPanelArgs): TemplateResult | typeof nothing {
  const { activeTab, pre } = args;
  const cleanTabError = _cleanText(args.tabError);
  if (cleanTabError) {
    return _renderRetryAlert(
      `${pre.tabLoadError}: ${cleanTabError}`,
      pre.retry,
      args.onRetry,
      "fg-tab-error",
    );
  }

  switch (activeTab) {
    case "diagnostics": {
      const mod = args.getTabModule("diagnostics");
      return mod ? _renderDiagnosticsPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    case "ai_check": {
      const mod = args.getTabModule("ai_check");
      return mod ? _renderAiCheckPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    case "calculators": {
      const mod = args.getTabModule("calculators");
      return mod ? _renderCalculatorsPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    case "targets": {
      const mod = args.getTabModule("targets");
      return mod ? _renderTargetsPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    case "setup": {
      const mod = args.getTabModule("setup");
      return mod ? _renderSetupPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    case "chapters": {
      const mod = args.getTabModule("chapters");
      return mod ? _renderChaptersPanel(mod, args) : _renderTabLoadingSkeleton(pre);
    }
    default:
      return nothing;
  }
}
