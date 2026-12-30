/**
 * Pure Lit template helpers for the Grow Journal top toolbar, run-summary
 * metadata strip, view-tab bar, search + tag filter drawer, and active filter chips.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import {
  formatCompactDecimal,
  formatDashSep,
  formatDecimal,
  formatGeneticsLabel,
  formatQuotes,
} from "../../shared/format.ts";
import type { JournalPayload, JournalRunSummary, JournalTagMeta } from "../../types.ts";
import { handleRovingTabKeydown } from "../shared.ts";
import type { JournalComposerController } from "./composer_controller.ts";
import type { JournalExportController } from "./export_controller.ts";
import { runDisplayLabel, type TimelineFilter, tagColor, tagIcon } from "./formatters.ts";

export type JournalToolbarComposer = Pick<
  JournalComposerController,
  "composerOpen" | "capturingSnapshot" | "toggleComposer" | "captureSnapshotNow"
>;

export type JournalToolbarExport = Pick<JournalExportController, "open" | "downloading">;

export interface JournalToolbarProps {
  payload: JournalPayload;
  run: JournalRunSummary;
  runs: readonly JournalRunSummary[];
  lang: string;
  selectedCameraId: string | null;
  composer: JournalToolbarComposer;
  exportCtrl: JournalToolbarExport;
  labels: JournalCardLabels;
  onRunSwitch: (ev: Event) => void;
  onToggleExport: () => void;
  onJumpToRun?: () => void;
}

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _nonEmptyAttr(value: string): string | typeof nothing {
  const trimmed = _trimStr(value);
  return trimmed || nothing;
}

function _joinClasses(...parts: readonly (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

function _safeNonNegativeIntOrNull(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  // Adding 0 normalizes -0 to +0.
  return Math.trunc(value) + 0;
}

function _safeNonNegativeInt(value: number | null | undefined): number {
  return _safeNonNegativeIntOrNull(value) ?? 0;
}

function _normalizeTagKey(value: string | null | undefined): string | null {
  const trimmed = _trimStr(value).normalize("NFC").toLowerCase();
  return trimmed || null;
}

function _chipClearLabel(visible: string, action: string, dashSep: string): string {
  const cleanAction = _trimStr(action);
  return cleanAction ? `${visible}${dashSep}${cleanAction}` : visible;
}

function _focusButtonGroupOnKeydown(ev: KeyboardEvent, selector: string): void {
  if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.isComposing) return;
  const container = ev.currentTarget as HTMLElement;
  const current =
    ev.target instanceof Element ? ev.target.closest<HTMLButtonElement>(selector) : null;
  if (!current) return;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(selector));
  if (buttons.length < 2) return;
  handleRovingTabKeydown(ev, buttons, current, (nextBtn) => nextBtn.focus(), "horizontal");
}

function _runOptionLabel(run: JournalRunSummary, L: JournalCardLabels): string {
  const label = runDisplayLabel(run);
  const statusText = _trimStr(run.status === "active" ? L.status_active : L.status_completed);
  const prefix = [label, statusText].filter(Boolean).join(" · ");
  const totalDays = _safeNonNegativeIntOrNull(run.total_days);
  if (totalDays === null) return prefix;
  const daysText = `${totalDays} ${L.days_unit}`;
  return prefix ? `${prefix} (${daysText})` : daysText;
}

export function renderJournalToolbar(props: JournalToolbarProps): TemplateResult {
  const { payload, run, runs, lang, composer, exportCtrl, labels: L } = props;
  const optionRuns = runs.some((item) => item.selector === run.selector) ? runs : [run, ...runs];
  const runLabel = runDisplayLabel(run);
  const runId = _trimStr(run.run_id);
  const selectTitle =
    runLabel && runId && runLabel !== runId ? `${runLabel} (${runId})` : runLabel || runId;

  const showCaptureBtn = run.status === "active" && Boolean(payload.has_camera);
  // Fail closed during flowering dark-period light-leak guard even if payload flags drift.
  const darkGuardBlocked =
    payload.is_lights_on === false && Boolean(payload.dark_period_light_leak_guard);
  const canCaptureNow =
    showCaptureBtn && Boolean(payload.can_capture_snapshot_now) && !darkGuardBlocked;
  const guardTip = payload.dark_period_light_leak_guard
    ? L.dark_guard_flowering
    : L.dark_guard_night;
  const captureBtnLabel = composer.capturingSnapshot
    ? L.snapshot_capturing
    : !canCaptureNow
      ? `${L.snapshot_now_btn}${formatDashSep(lang)}${guardTip}`
      : L.snapshot_now_btn;

  return html`
    <div class="jr-toolbar">
      <select
        class="jr-select kc-select"
        id="jr-run-select"
        aria-label=${_nonEmptyAttr(L.run_switcher_label)}
        title=${selectTitle || nothing}
        .value=${live(run.selector)}
        @change=${props.onRunSwitch}
      >
        ${optionRuns.map(
          (item) => html`
            <option value=${item.selector} ?selected=${item.selector === run.selector}>
              ${_runOptionLabel(item, L)}
            </option>
          `,
        )}
      </select>

      <div class="jr-toolbar-actions">
        <button
          type="button"
          class="kc-btn-tonal jr-new-entry-btn"
          data-toggle-composer="true"
          aria-expanded=${composer.composerOpen ? "true" : "false"}
          aria-controls=${composer.composerOpen ? "jr-composer-panel" : nothing}
          @click=${() => composer.toggleComposer(run)}
        >
          <ha-icon icon=${composer.composerOpen ? "mdi:minus" : "mdi:plus"} aria-hidden="true"></ha-icon>
          <span>${L.new_entry_btn}</span>
        </button>

        ${
          showCaptureBtn
            ? html`
              <span class="jr-snap-wrap">
                <button
                  type="button"
                  class="kc-icon-btn"
                  data-capture-snapshot="true"
                  aria-label=${_nonEmptyAttr(captureBtnLabel)}
                  title=${_nonEmptyAttr(captureBtnLabel)}
                  aria-busy=${composer.capturingSnapshot ? "true" : nothing}
                  ?disabled=${!canCaptureNow || composer.capturingSnapshot}
                  @click=${() => {
                    if (!canCaptureNow || composer.capturingSnapshot) return;
                    void composer.captureSnapshotNow(props.selectedCameraId);
                  }}
                >
                  <ha-icon
                    class=${composer.capturingSnapshot ? "jr-spin" : nothing}
                    icon=${composer.capturingSnapshot ? "mdi:loading" : "mdi:camera-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                </button>
                ${
                  !canCaptureNow
                    ? html`
                      <kc-tooltip
                        label=${L.snapshot_now_btn}
                        text=${guardTip}
                      ></kc-tooltip>
                    `
                    : nothing
                }
              </span>
            `
            : nothing
        }

        <button
          type="button"
          class=${_joinClasses("kc-icon-btn", exportCtrl.open && "is-active")}
          data-toggle-export="true"
          aria-label=${_nonEmptyAttr(L.export_btn)}
          title=${_nonEmptyAttr(L.export_btn)}
          aria-expanded=${exportCtrl.open ? "true" : "false"}
          aria-controls=${exportCtrl.open ? "jr-export-panel" : nothing}
          aria-busy=${exportCtrl.downloading ? "true" : nothing}
          @click=${props.onToggleExport}
        >
          <ha-icon
            class=${exportCtrl.downloading ? "jr-spin" : nothing}
            icon=${exportCtrl.downloading ? "mdi:loading" : "mdi:download-outline"}
            aria-hidden="true"
          ></ha-icon>
        </button>
      </div>
      ${
        props.onJumpToRun
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-jump-run-btn"
              data-jump-to-run="true"
              title=${_nonEmptyAttr(L.jump_to_run_aria)}
              @click=${props.onJumpToRun}
            >
              <span>${L.jump_to_run}</span>
              <ha-icon icon="mdi:arrow-down" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
    </div>
  `;
}

export interface JournalViewBarProps {
  activeTab: TimelineFilter;
  timelineCount: number;
  snapshotCount: number;
  showStarToggle: boolean;
  starredOnly: boolean;
  showCalendarToggle: boolean;
  calendarOpen: boolean;
  selectedDateKey: string | null;
  searchOpen: boolean;
  drawerFilterCount: number;
  newestFirst: boolean;
  labels: JournalCardLabels;
  onSelectTab: (tab: TimelineFilter) => void;
  onTabKeyDown: (ev: KeyboardEvent, tab: TimelineFilter) => void;
  onToggleStarred: () => void;
  onToggleCalendar: () => void;
  onToggleSearch: () => void;
  onToggleSort: () => void;
}

export function renderJournalViewBar(props: JournalViewBarProps): TemplateResult {
  const L = props.labels;
  // Normalize unknown runtime values so one tab always stays focusable (tabindex="0").
  const activeTab: TimelineFilter = props.activeTab === "photos" ? "photos" : "all";
  const timelineCount = _safeNonNegativeInt(props.timelineCount);
  const snapshotCount = _safeNonNegativeInt(props.snapshotCount);
  const drawerFilterCount = _safeNonNegativeInt(props.drawerFilterCount);
  const hasSelectedDate = Boolean(_trimStr(props.selectedDateKey));
  const searchToggleBase = _trimStr(L.search_toggle) || _trimStr(L.filter_btn);
  const searchToggleLabel =
    searchToggleBase && drawerFilterCount > 0
      ? `${searchToggleBase} (${drawerFilterCount})`
      : searchToggleBase;
  const sortLabel = `${L.sort_order_label}: ${props.newestFirst ? L.sort_newest : L.sort_oldest}`;

  return html`
    <div class="jr-view-bar">
      <div
        class="kc-segmented jr-tabs"
        role="tablist"
        aria-label=${_nonEmptyAttr(L.timeline_bar_heading)}
      >
        ${(
          [
            ["all", L.tab_timeline, timelineCount],
            ["photos", L.filter_photos, snapshotCount],
          ] as const
        ).map(([key, label, count]) => {
          const selected = activeTab === key;
          return html`
            <button
              type="button"
              id=${`jr-tab-${key}`}
              role="tab"
              class="kc-seg-btn"
              data-filter=${key}
              aria-selected=${selected ? "true" : "false"}
              aria-controls="jr-tabpanel"
              tabindex=${selected ? "0" : "-1"}
              @click=${() => props.onSelectTab(key)}
              @keydown=${(ev: KeyboardEvent) => props.onTabKeyDown(ev, key)}
            >
              <span>${label}</span>
              ${count > 0 ? html`<span class="jr-tab-count kc-tabular">${count}</span>` : nothing}
            </button>
          `;
        })}
      </div>

      <div class="jr-view-controls">
        ${
          props.showStarToggle
            ? html`
              <button
                type="button"
                class=${_joinClasses(
                  "kc-icon-btn",
                  "jr-toggle-icon",
                  props.starredOnly && "is-active is-starred",
                )}
                data-toggle-starred="true"
                aria-label=${_nonEmptyAttr(L.filter_starred)}
                title=${_nonEmptyAttr(L.filter_starred)}
                aria-pressed=${props.starredOnly ? "true" : "false"}
                @click=${props.onToggleStarred}
              >
                <ha-icon
                  icon=${props.starredOnly ? "mdi:star" : "mdi:star-outline"}
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
            : nothing
        }
        ${
          props.showCalendarToggle
            ? html`
              <button
                type="button"
                class=${_joinClasses(
                  "kc-icon-btn",
                  "jr-toggle-icon",
                  (props.calendarOpen || hasSelectedDate) && "is-active",
                )}
                data-toggle-calendar="true"
                aria-label=${_nonEmptyAttr(L.calendar_toggle)}
                title=${_nonEmptyAttr(L.calendar_toggle)}
                aria-expanded=${props.calendarOpen ? "true" : "false"}
                aria-controls=${props.calendarOpen ? "jr-calendar-drawer" : nothing}
                @click=${props.onToggleCalendar}
              >
                <ha-icon icon="mdi:calendar-month-outline" aria-hidden="true"></ha-icon>
                ${
                  !props.calendarOpen && hasSelectedDate
                    ? html`<span class="jr-active-dot" aria-hidden="true"></span>`
                    : nothing
                }
              </button>
            `
            : nothing
        }

        <button
          type="button"
          class=${_joinClasses(
            "kc-btn-secondary",
            "jr-filter-btn",
            "jr-search-toggle",
            (props.searchOpen || drawerFilterCount > 0) && "is-active",
          )}
          data-toggle-search="true"
          aria-label=${_nonEmptyAttr(searchToggleLabel)}
          title=${_nonEmptyAttr(searchToggleLabel)}
          aria-expanded=${props.searchOpen ? "true" : "false"}
          aria-controls=${props.searchOpen ? "jr-search-panel" : nothing}
          @click=${props.onToggleSearch}
        >
          <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
          <span>${L.filter_btn}</span>
          ${
            drawerFilterCount > 0
              ? html`<span class="jr-filter-badge kc-tabular" data-filter-badge="true" aria-hidden="true">${drawerFilterCount}</span>`
              : nothing
          }
        </button>

        <button
          type="button"
          class="kc-icon-btn jr-sort-icon-btn"
          data-toggle-sort="true"
          aria-label=${_nonEmptyAttr(sortLabel)}
          title=${_nonEmptyAttr(sortLabel)}
          @click=${props.onToggleSort}
        >
          <ha-icon
            icon=${props.newestFirst ? "mdi:sort-descending" : "mdi:sort-ascending"}
            aria-hidden="true"
          ></ha-icon>
        </button>
      </div>
    </div>
  `;
}

export interface RunSummaryProps {
  run: JournalRunSummary;
  labels: JournalCardLabels;
  phaseProgressTpl: TemplateResult | typeof nothing;
  lang?: string;
  /** Show day/energy/stability facts (archived runs or standalone cards without Run sidebar). */
  showFacts?: boolean;
  editRunOpen?: boolean;
  onToggleEditRun?: () => void;
}

function _joinWithMidDot(parts: readonly TemplateResult[]): TemplateResult[] {
  const out: TemplateResult[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    if (i > 0) {
      out.push(html`<span class="jr-meta-sep" aria-hidden="true">·</span>`);
    }
    out.push(parts[i]);
  }
  return out;
}

function _buildIdentityItems(run: JournalRunSummary, L: JournalCardLabels): TemplateResult[] {
  const cultivar = _trimStr(run.cultivar);
  const breeder = _trimStr(run.breeder);
  const geneticsType = _trimStr(run.genetics_type);
  const geneticsLabel = formatGeneticsLabel(geneticsType, L);
  const isAuto = geneticsType.toLowerCase() === "autoflower";
  const plantCount = _safeNonNegativeInt(run.plant_count);
  const substrateNote = _trimStr(run.substrate_note);
  const activePhaseLabel = _trimStr(run.active_phase_label);
  const isMother = run.run_type === "mother";
  const sourceMotherLabel = _trimStr(run.source_mother_label);

  const items: TemplateResult[] = [];
  if (isMother) {
    items.push(html`
      <span class="kc-chip is-compact jr-mother-badge" data-mother-badge="true">
        <ha-icon icon="mdi:sprout" aria-hidden="true"></ha-icon>
        <span>${L.mother_badge}</span>
      </span>
    `);
  }
  if (cultivar) {
    items.push(
      html`<span class="jr-meta-inline">
        <strong>${cultivar}</strong>${breeder ? html` (${breeder})` : nothing}
      </span>`,
    );
  } else if (breeder) {
    items.push(html`<span class="jr-meta-inline">${breeder}</span>`);
  }
  if (geneticsLabel) {
    items.push(html`
      <span
        class=${_joinClasses("jr-meta-inline", "jr-genetics-inline", isAuto && "is-auto")}
        data-genetics-badge="true"
        data-genetics-type=${geneticsType}
      >
        ${geneticsLabel}
      </span>
    `);
  }
  if (sourceMotherLabel) {
    items.push(html`
      <span class="jr-meta-inline jr-lineage-inline" data-lineage-badge="true">
        ${L.lineage_label.replaceAll("{mother}", () => sourceMotherLabel)}
      </span>
    `);
  }
  if (plantCount > 0) {
    items.push(html`<span class="jr-meta-inline kc-tabular">${plantCount} ${L.plants_unit}</span>`);
  }
  if (substrateNote) {
    items.push(html`<span class="jr-meta-inline">${substrateNote}</span>`);
  }
  if (items.length === 0) {
    const isActive = run.status === "active";
    items.push(
      html`<span class="jr-status-inline">
        <span class=${_joinClasses("jr-status-dot", isActive && "is-active")} aria-hidden="true"></span>
        <span>${isActive ? activePhaseLabel || L.status_active : L.status_completed}</span>
      </span>`,
    );
  }
  return items;
}

function _buildFactItems(
  run: JournalRunSummary,
  L: JournalCardLabels,
  lang: string,
  showFacts: boolean,
): TemplateResult[] {
  const items: TemplateResult[] = [];
  if (showFacts) {
    const totalDays = _safeNonNegativeIntOrNull(run.total_days);
    const flowerDays = _safeNonNegativeInt(run.flower_days);
    if (totalDays !== null) {
      const dayFactLabel =
        flowerDays > 0
          ? `${L.day_prefix} ${totalDays} (${L.flower_days_short.replaceAll("{count}", () => String(flowerDays))})`
          : `${L.day_prefix} ${totalDays}`;
      items.push(html`<span class="jr-fact">${dayFactLabel}</span>`);
    }
    if (
      typeof run.total_energy_kwh === "number" &&
      Number.isFinite(run.total_energy_kwh) &&
      run.total_energy_kwh >= 0
    ) {
      items.push(
        html`<span class="jr-fact">${formatCompactDecimal(run.total_energy_kwh, 2, lang)}\u00a0kWh</span>`,
      );
    }
    if (
      typeof run.average_stability_score === "number" &&
      Number.isFinite(run.average_stability_score) &&
      run.average_stability_score >= 0 &&
      run.average_stability_score <= 100
    ) {
      const stabilityScore = formatCompactDecimal(run.average_stability_score, 1, lang);
      items.push(html`
        <span class="jr-fact">
          ${L.stability_short.replaceAll("{score}", () => stabilityScore)}
        </span>
      `);
    }
  }
  if (
    typeof run.dry_yield_grams === "number" &&
    Number.isFinite(run.dry_yield_grams) &&
    run.dry_yield_grams > 0
  ) {
    items.push(html`
      <span class="jr-fact" data-yield-badge="true">
        ${formatCompactDecimal(run.dry_yield_grams, 1, lang)} ${L.yield_unit}
      </span>
    `);
  }
  if (
    typeof run.yield_grams_per_kwh === "number" &&
    Number.isFinite(run.yield_grams_per_kwh) &&
    run.yield_grams_per_kwh > 0
  ) {
    items.push(html`
      <span class="jr-fact is-efficiency" data-efficiency-badge="true">
        ${formatDecimal(run.yield_grams_per_kwh, 2, lang)} g/kWh
      </span>
    `);
  }
  const cuttingsTotal = _safeNonNegativeInt(run.total_cuttings_taken);
  if (cuttingsTotal > 0) {
    items.push(html`
      <span class="jr-fact jr-cuttings-fact" data-cuttings-total="true">
        ${
          cuttingsTotal === 1
            ? L.cuttings_total_kpi_one
            : L.cuttings_total_kpi.replaceAll("{count}", () => String(cuttingsTotal))
        }
      </span>
    `);
  }
  return items;
}

export function renderRunSummaryBlock(props: RunSummaryProps): TemplateResult {
  const { run, labels: L, phaseProgressTpl, lang = "en" } = props;
  const identityItems = _buildIdentityItems(run, L);
  const factItems = _buildFactItems(run, L, lang, Boolean(props.showFacts));

  return html`
    <div class="jr-run-summary">
      <div class="jr-run-identity-row">
        <div class="jr-run-identity" data-run-meta-line="true">
          ${_joinWithMidDot(identityItems)}
        </div>
        ${
          props.onToggleEditRun
            ? html`
              <button
                type="button"
                class=${_joinClasses(
                  "kc-icon-btn",
                  "jr-meta-edit-btn",
                  props.editRunOpen && "is-active",
                )}
                data-toggle-edit-run="true"
                aria-label=${_nonEmptyAttr(L.edit_run_btn)}
                title=${_nonEmptyAttr(L.edit_run_btn)}
                aria-expanded=${props.editRunOpen ? "true" : "false"}
                aria-controls=${props.editRunOpen ? "jr-edit-run-panel" : nothing}
                @click=${props.onToggleEditRun}
              >
                <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
      </div>
      ${
        factItems.length > 0
          ? html`<div class="jr-run-facts kc-tabular">${_joinWithMidDot(factItems)}</div>`
          : nothing
      }
      ${phaseProgressTpl}
    </div>
  `;
}

export interface JournalSearchBarProps {
  open: boolean;
  searchQuery: string;
  showTagFilters: boolean;
  filterTags: readonly JournalTagMeta[];
  selectedTagFilter: string | null;
  showPhotosOnlyToggle?: boolean;
  photosOnly?: boolean;
  labels: JournalCardLabels;
  onQueryChange: (value: string) => void;
  onClearQuery: () => void;
  onToggleTag: (tagId: string) => void;
  onTogglePhotosOnly?: () => void;
}

export function renderSearchBar(props: JournalSearchBarProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const L = props.labels;
  const searchQuery = typeof props.searchQuery === "string" ? props.searchQuery : "";
  const selectedTagKey = _normalizeTagKey(props.selectedTagFilter);
  const showPhotosOnly = Boolean(props.showPhotosOnlyToggle && props.onTogglePhotosOnly);
  const visibleTags: Array<{ id: string; label: string; icon: string; key: string }> = [];
  if (props.showTagFilters) {
    const seenKeys = new Set<string>();
    for (const tag of props.filterTags) {
      const cleanId = _trimStr(tag.id);
      const key = _normalizeTagKey(cleanId);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      visibleTags.push({
        id: cleanId,
        label: _trimStr(tag.label) || cleanId,
        icon: tagIcon(cleanId, tag.icon),
        key,
      });
    }
  }
  const showPillRow = visibleTags.length > 0 || showPhotosOnly;

  return html`
    <div
      id="jr-search-panel"
      class="jr-search-bar"
      role="search"
      aria-label=${_nonEmptyAttr(L.search_toggle)}
      data-search-panel="true"
    >
      <div class="jr-search-input-wrap">
        <ha-icon class="jr-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
        <input
          type="search"
          class="kc-input"
          autocomplete="off"
          enterkeyhint="search"
          data-journal-search="true"
          aria-label=${_nonEmptyAttr(L.search_placeholder)}
          placeholder=${L.search_placeholder}
          .value=${live(searchQuery)}
          @input=${(ev: Event) => {
            props.onQueryChange((ev.currentTarget as HTMLInputElement).value);
          }}
          @keydown=${(ev: KeyboardEvent) => {
            if (
              ev.key === "Escape" &&
              !ev.isComposing &&
              !ev.altKey &&
              !ev.ctrlKey &&
              !ev.metaKey &&
              searchQuery.length > 0
            ) {
              ev.preventDefault();
              ev.stopPropagation();
              props.onClearQuery();
            }
          }}
        />
        ${
          searchQuery
            ? html`
              <button
                type="button"
                class="kc-icon-btn jr-search-clear"
                data-clear-search="true"
                aria-label=${_nonEmptyAttr(L.search_clear)}
                title=${_nonEmptyAttr(L.search_clear)}
                @click=${props.onClearQuery}
              >
                <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              </button>
            `
            : nothing
        }
      </div>
      ${
        showPillRow
          ? html`
            <div
              class="jr-cat-pills"
              role="group"
              aria-label=${_nonEmptyAttr(L.tags_label)}
              @keydown=${(ev: KeyboardEvent) =>
                _focusButtonGroupOnKeydown(ev, "button.jr-cat-pill:not(:disabled)")}
            >
              ${
                showPhotosOnly
                  ? html`
                    <button
                      type="button"
                      class=${_joinClasses(
                        "kc-chip",
                        "is-filter",
                        "jr-cat-pill",
                        props.photosOnly && "is-selected",
                      )}
                      style="--cat-color: #00acc1"
                      data-toggle-photos-only="true"
                      aria-pressed=${props.photosOnly ? "true" : "false"}
                      @click=${props.onTogglePhotosOnly}
                    >
                      <ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>
                      <span class="kc-chip-truncate">${L.filter_has_photos}</span>
                    </button>
                  `
                  : nothing
              }
              ${visibleTags.map((tag) => {
                const color = tagColor(tag.id);
                const selected = selectedTagKey !== null && selectedTagKey === tag.key;
                return html`
                  <button
                    type="button"
                    class=${_joinClasses(
                      "kc-chip",
                      "is-filter",
                      "jr-cat-pill",
                      selected && "is-selected",
                    )}
                    style=${`--cat-color: ${color}`}
                    data-filter-tag=${tag.id}
                    aria-pressed=${selected ? "true" : "false"}
                    @click=${() => props.onToggleTag(tag.id)}
                  >
                    <ha-icon icon=${tag.icon} aria-hidden="true"></ha-icon>
                    <span class="kc-chip-truncate">${tag.label}</span>
                  </button>
                `;
              })}
            </div>
          `
          : nothing
      }
    </div>
  `;
}

export interface ActiveFiltersProps {
  lang?: string;
  selectedPhaseLabel: string | null;
  selectedTag: JournalTagMeta | null;
  selectedCameraLabel?: string | null;
  starredOnly?: boolean;
  photosOnly?: boolean;
  queryLower: string;
  searchQueryTrimmed: string;
  activeFilterCount: number;
  labels: JournalCardLabels;
  onClearPhase: () => void;
  onClearTag: () => void;
  onClearCamera?: () => void;
  onClearStarred?: () => void;
  onClearPhotosOnly?: () => void;
  onClearQuery: () => void;
  onClearAll: () => void;
}

export function renderActiveFilters(props: ActiveFiltersProps): TemplateResult | typeof nothing {
  const L = props.labels;
  const phaseLabel = _trimStr(props.selectedPhaseLabel);
  const tagId = _trimStr(props.selectedTag?.id);
  const tagLabel = _trimStr(props.selectedTag?.label) || tagId;
  const tagChip =
    props.selectedTag && tagLabel
      ? { label: tagLabel, icon: tagIcon(tagId, props.selectedTag.icon) }
      : null;
  const cameraLabel = props.onClearCamera ? _trimStr(props.selectedCameraLabel) : "";
  const hasStarredChip = Boolean(props.starredOnly && props.onClearStarred);
  const hasPhotosChip = Boolean(props.photosOnly && props.onClearPhotosOnly);
  const queryText = _trimStr(props.queryLower)
    ? _trimStr(props.searchQueryTrimmed) || _trimStr(props.queryLower)
    : "";

  const renderedChipCount =
    (phaseLabel ? 1 : 0) +
    (tagChip ? 1 : 0) +
    (cameraLabel ? 1 : 0) +
    (hasStarredChip ? 1 : 0) +
    (hasPhotosChip ? 1 : 0) +
    (queryText ? 1 : 0);
  if (renderedChipCount === 0) {
    return nothing;
  }

  const dashSep = formatDashSep(props.lang);
  const quotedQuery = queryText ? formatQuotes(queryText, props.lang) : "";
  const showClearAll =
    Math.max(renderedChipCount, _safeNonNegativeInt(props.activeFilterCount)) > 1;

  return html`
    <div
      class="jr-active-filters"
      role="group"
      aria-label=${_nonEmptyAttr(L.filter_btn)}
      data-active-filters="true"
      @keydown=${(ev: KeyboardEvent) => _focusButtonGroupOnKeydown(ev, "button:not(:disabled)")}
    >
      ${
        phaseLabel
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-phase-filter="true"
              aria-label=${_chipClearLabel(phaseLabel, L.clear_filters, dashSep)}
              title=${_chipClearLabel(phaseLabel, L.clear_filters, dashSep)}
              @click=${props.onClearPhase}
            >
              <span class="kc-chip-truncate">${phaseLabel}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        tagChip
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-tag-filter="true"
              aria-label=${_chipClearLabel(tagChip.label, L.clear_filters, dashSep)}
              title=${_chipClearLabel(tagChip.label, L.clear_filters, dashSep)}
              @click=${props.onClearTag}
            >
              <ha-icon icon=${tagChip.icon} aria-hidden="true"></ha-icon>
              <span class="kc-chip-truncate">${tagChip.label}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        cameraLabel
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-camera-filter="true"
              aria-label=${_chipClearLabel(cameraLabel, L.clear_filters, dashSep)}
              title=${_chipClearLabel(cameraLabel, L.clear_filters, dashSep)}
              @click=${props.onClearCamera}
            >
              <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
              <span class="kc-chip-truncate">${cameraLabel}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        hasStarredChip
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-starred-filter="true"
              aria-label=${_chipClearLabel(L.filter_starred, L.clear_filters, dashSep)}
              title=${_chipClearLabel(L.filter_starred, L.clear_filters, dashSep)}
              @click=${props.onClearStarred}
            >
              <ha-icon icon="mdi:star" aria-hidden="true"></ha-icon>
              <span>${L.filter_starred}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        hasPhotosChip
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-photos-filter="true"
              aria-label=${_chipClearLabel(L.filter_has_photos, L.clear_filters, dashSep)}
              title=${_chipClearLabel(L.filter_has_photos, L.clear_filters, dashSep)}
              @click=${props.onClearPhotosOnly}
            >
              <ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>
              <span>${L.filter_has_photos}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        quotedQuery
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-query-chip="true"
              aria-label=${_chipClearLabel(quotedQuery, L.search_clear, dashSep)}
              title=${_chipClearLabel(quotedQuery, L.search_clear, dashSep)}
              @click=${props.onClearQuery}
            >
              <span class="kc-chip-truncate">${quotedQuery}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        showClearAll
          ? html`
            <button
              type="button"
              class="jr-link-btn"
              data-clear-all-filters="true"
              @click=${props.onClearAll}
            >
              ${L.clear_filters}
            </button>
          `
          : nothing
      }
    </div>
  `;
}
