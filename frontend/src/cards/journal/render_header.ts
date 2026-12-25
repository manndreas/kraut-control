/**
 * Pure Lit template helpers for the Grow Journal top toolbar, run-summary
 * metadata strip, view-tab bar, search + tag filter drawer, and active filter chips.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import {
  formatCompactDecimal,
  formatDashSep,
  formatDecimal,
  formatGeneticsLabel,
  formatQuotes,
} from "../../shared/format.ts";
import type { JournalPayload, JournalRunSummary, JournalTagMeta } from "../../types.ts";
import type { JournalComposerController } from "./composer_controller.ts";
import type { JournalExportController } from "./export_controller.ts";
import { runDisplayLabel, type TimelineFilter, tagColor, tagIcon } from "./formatters.ts";

interface JournalToolbarProps {
  payload: JournalPayload;
  run: JournalRunSummary;
  runs: readonly JournalRunSummary[];
  lang: string;
  selectedCameraId: string | null;
  composer: JournalComposerController;
  exportCtrl: JournalExportController;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onRunSwitch: (ev: Event) => void;
  onToggleExport: () => void;
  onJumpToRun?: () => void;
}

function _runOptionLabel(
  run: JournalRunSummary,
  L: Readonly<Record<JournalCardI18nKey, string>>,
): string {
  const statusText = run.status === "active" ? L.status_active : L.status_completed;
  return `${runDisplayLabel(run)} · ${statusText} (${run.total_days} ${L.days_unit})`;
}

export function renderJournalToolbar(props: JournalToolbarProps): TemplateResult {
  const { payload, run, runs, lang, composer, exportCtrl, labels: L } = props;
  const showCaptureBtn = run.status === "active" && Boolean(payload.has_camera);
  const canCaptureNow = Boolean(payload.can_capture_snapshot_now);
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
        aria-label=${L.run_switcher_label}
        title=${`${runDisplayLabel(run)} (${run.run_id})`}
        .value=${run.selector}
        @change=${props.onRunSwitch}
      >
        ${runs.map(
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
                  aria-label=${captureBtnLabel}
                  title=${captureBtnLabel}
                  ?disabled=${!canCaptureNow || composer.capturingSnapshot}
                  @click=${() => void composer.captureSnapshotNow(props.selectedCameraId)}
                >
                  <ha-icon
                    class=${composer.capturingSnapshot ? "jr-spin" : ""}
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
          class="kc-icon-btn ${exportCtrl.open ? "is-active" : ""}"
          data-toggle-export="true"
          aria-label=${L.export_btn}
          title=${L.export_btn}
          aria-expanded=${exportCtrl.open ? "true" : "false"}
          aria-controls=${exportCtrl.open ? "jr-export-panel" : nothing}
          @click=${props.onToggleExport}
        >
          <ha-icon icon="mdi:download-outline" aria-hidden="true"></ha-icon>
        </button>
      </div>
      ${
        props.onJumpToRun
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-jump-run-btn"
              data-jump-to-run="true"
              title=${L.jump_to_run_aria}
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

interface JournalViewBarProps {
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
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onSelectTab: (tab: TimelineFilter) => void;
  onTabKeyDown: (ev: KeyboardEvent, tab: TimelineFilter) => void;
  onToggleStarred: () => void;
  onToggleCalendar: () => void;
  onToggleSearch: () => void;
  onToggleSort: () => void;
}

export function renderJournalViewBar(props: JournalViewBarProps): TemplateResult {
  const L = props.labels;
  const sortLabel = `${L.sort_order_label}: ${props.newestFirst ? L.sort_newest : L.sort_oldest}`;

  return html`
    <div class="jr-view-bar">
      <div class="kc-segmented jr-tabs" role="tablist" aria-label=${L.timeline_bar_heading}>
        ${(
          [
            ["all", L.tab_timeline, props.timelineCount],
            ["photos", L.filter_photos, props.snapshotCount],
          ] as const
        ).map(([key, label, count]) => {
          const selected = props.activeTab === key;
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
              ${count > 0 ? html`<span class="jr-tab-count">${count}</span>` : nothing}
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
                class="kc-icon-btn jr-toggle-icon ${props.starredOnly ? "is-active is-starred" : ""}"
                data-toggle-starred="true"
                aria-label=${L.filter_starred}
                title=${L.filter_starred}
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
                class="kc-icon-btn jr-toggle-icon ${props.calendarOpen || props.selectedDateKey ? "is-active" : ""}"
                data-toggle-calendar="true"
                aria-label=${L.calendar_toggle}
                title=${L.calendar_toggle}
                aria-expanded=${props.calendarOpen ? "true" : "false"}
                aria-controls=${props.calendarOpen ? "jr-calendar-drawer" : nothing}
                @click=${props.onToggleCalendar}
              >
                <ha-icon icon="mdi:calendar-month-outline" aria-hidden="true"></ha-icon>
                ${
                  !props.calendarOpen && props.selectedDateKey
                    ? html`<span class="jr-active-dot" aria-hidden="true"></span>`
                    : nothing
                }
              </button>
            `
            : nothing
        }

        <button
          type="button"
          class="kc-btn-secondary jr-filter-btn jr-search-toggle ${props.searchOpen || props.drawerFilterCount > 0 ? "is-active" : ""}"
          data-toggle-search="true"
          aria-label=${L.search_toggle}
          title=${L.search_toggle}
          aria-expanded=${props.searchOpen ? "true" : "false"}
          aria-controls=${props.searchOpen ? "jr-search-panel" : nothing}
          @click=${props.onToggleSearch}
        >
          <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
          <span>${L.filter_btn}</span>
          ${
            props.drawerFilterCount > 0
              ? html`<span class="jr-filter-badge kc-tabular" data-filter-badge="true">${props.drawerFilterCount}</span>`
              : nothing
          }
        </button>

        <button
          type="button"
          class="kc-icon-btn jr-sort-icon-btn"
          data-toggle-sort="true"
          aria-label=${sortLabel}
          title=${sortLabel}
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

interface RunSummaryProps {
  run: JournalRunSummary;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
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

export function renderRunSummaryBlock(props: RunSummaryProps): TemplateResult {
  const { run, labels: L, phaseProgressTpl, lang = "en" } = props;
  const geneticsLabel = formatGeneticsLabel(run.genetics_type, L);
  const isAuto =
    String(run.genetics_type || "")
      .trim()
      .toLowerCase() === "autoflower";

  const identityItems: TemplateResult[] = [];
  if (run.cultivar) {
    identityItems.push(
      html`<span class="jr-meta-inline">
        <strong>${run.cultivar}</strong>${run.breeder ? html` (${run.breeder})` : nothing}
      </span>`,
    );
  } else if (run.breeder) {
    identityItems.push(html`<span class="jr-meta-inline">${run.breeder}</span>`);
  }
  if (geneticsLabel) {
    identityItems.push(html`
      <span
        class="jr-meta-inline jr-genetics-inline ${isAuto ? "is-auto" : ""}"
        data-genetics-badge="true"
        data-genetics-type=${String(run.genetics_type || "")}
      >
        ${geneticsLabel}
      </span>
    `);
  }
  if (typeof run.plant_count === "number" && run.plant_count > 0) {
    identityItems.push(
      html`<span class="jr-meta-inline kc-tabular">${run.plant_count} ${L.plants_unit}</span>`,
    );
  }
  if (run.substrate_note) {
    identityItems.push(html`<span class="jr-meta-inline">${run.substrate_note}</span>`);
  }
  if (identityItems.length === 0) {
    identityItems.push(
      html`<span class="jr-status-inline">
        <span class="jr-status-dot ${run.status === "active" ? "is-active" : ""}" aria-hidden="true"></span>
        <span>${run.status === "active" ? run.active_phase_label || L.status_active : L.status_completed}</span>
      </span>`,
    );
  }

  const factItems: TemplateResult[] = [];
  if (props.showFacts) {
    const dayFactLabel =
      run.flower_days > 0
        ? `${L.day_prefix} ${run.total_days} (${L.flower_days_short.replace("{count}", String(run.flower_days))})`
        : `${L.day_prefix} ${run.total_days}`;
    factItems.push(
      html`<span class="jr-fact">${dayFactLabel}</span>`,
      html`<span class="jr-fact">${formatCompactDecimal(run.total_energy_kwh, 2, lang)}\u00a0kWh</span>`,
    );
    if (run.average_stability_score != null) {
      factItems.push(html`
        <span class="jr-fact">
          ${L.stability_short.replace("{score}", formatCompactDecimal(run.average_stability_score, 1, lang))}
        </span>
      `);
    }
  }
  if (typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0) {
    factItems.push(html`
      <span class="jr-fact" data-yield-badge="true">
        ${formatCompactDecimal(run.dry_yield_grams, 1, lang)} ${L.yield_unit}
      </span>
    `);
  }
  if (typeof run.yield_grams_per_kwh === "number" && Number.isFinite(run.yield_grams_per_kwh)) {
    factItems.push(html`
      <span class="jr-fact is-efficiency" data-efficiency-badge="true">
        ${formatDecimal(run.yield_grams_per_kwh, 2, lang)} g/kWh
      </span>
    `);
  }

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
                class="kc-icon-btn jr-meta-edit-btn ${props.editRunOpen ? "is-active" : ""}"
                data-toggle-edit-run="true"
                aria-label=${L.edit_run_btn}
                title=${L.edit_run_btn}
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

interface JournalSearchBarProps {
  open: boolean;
  searchQuery: string;
  showTagFilters: boolean;
  filterTags: readonly JournalTagMeta[];
  selectedTagFilter: string | null;
  showPhotosOnlyToggle?: boolean;
  photosOnly?: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onQueryChange: (value: string) => void;
  onClearQuery: () => void;
  onToggleTag: (tagId: string) => void;
  onTogglePhotosOnly?: () => void;
}

export function renderSearchBar(props: JournalSearchBarProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const L = props.labels;
  const showPillRow =
    (props.showTagFilters && props.filterTags.length > 0) ||
    Boolean(props.showPhotosOnlyToggle && props.onTogglePhotosOnly);
  return html`
    <div id="jr-search-panel" class="jr-search-bar" data-search-panel="true">
      <div class="jr-search-input-wrap">
        <ha-icon class="jr-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
        <input
          type="search"
          class="kc-input"
          data-journal-search="true"
          aria-label=${L.search_placeholder}
          placeholder=${L.search_placeholder}
          .value=${props.searchQuery}
          @input=${(ev: Event) => {
            props.onQueryChange((ev.target as HTMLInputElement)?.value || "");
          }}
        />
        ${
          props.searchQuery
            ? html`
              <button
                type="button"
                class="kc-icon-btn jr-search-clear"
                data-clear-search="true"
                aria-label=${L.search_clear}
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
            <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
              ${
                props.showPhotosOnlyToggle && props.onTogglePhotosOnly
                  ? html`
                    <button
                      type="button"
                      class="kc-chip is-filter jr-cat-pill ${props.photosOnly ? "is-selected" : ""}"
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
              ${
                props.showTagFilters
                  ? props.filterTags.map((tag) => {
                      const color = tagColor(tag.id);
                      const icon = tagIcon(tag.id, tag.icon);
                      const selected =
                        props.selectedTagFilter?.toLowerCase() === tag.id.toLowerCase();
                      return html`
                        <button
                          type="button"
                          class="kc-chip is-filter jr-cat-pill ${selected ? "is-selected" : ""}"
                          style="--cat-color: ${color}"
                          data-filter-tag=${tag.id}
                          aria-pressed=${selected ? "true" : "false"}
                          @click=${() => props.onToggleTag(tag.id)}
                        >
                          <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                          <span class="kc-chip-truncate">${tag.label}</span>
                        </button>
                      `;
                    })
                  : nothing
              }
            </div>
          `
          : nothing
      }
    </div>
  `;
}

interface ActiveFiltersProps {
  lang?: string;
  selectedPhaseLabel: string | null;
  selectedTag: JournalTagMeta | null;
  selectedCameraLabel?: string | null;
  starredOnly?: boolean;
  photosOnly?: boolean;
  queryLower: string;
  searchQueryTrimmed: string;
  activeFilterCount: number;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClearPhase: () => void;
  onClearTag: () => void;
  onClearCamera?: () => void;
  onClearStarred?: () => void;
  onClearPhotosOnly?: () => void;
  onClearQuery: () => void;
  onClearAll: () => void;
}

export function renderActiveFilters(props: ActiveFiltersProps): TemplateResult | typeof nothing {
  if (
    !props.selectedPhaseLabel &&
    !props.selectedTag &&
    !props.selectedCameraLabel &&
    !props.starredOnly &&
    !props.photosOnly &&
    !props.queryLower
  ) {
    return nothing;
  }
  const L = props.labels;
  return html`
    <div class="jr-active-filters" data-active-filters="true">
      ${
        props.selectedPhaseLabel
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-phase-filter="true"
              @click=${props.onClearPhase}
            >
              <span class="kc-chip-truncate">${props.selectedPhaseLabel}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        props.selectedTag
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-tag-filter="true"
              @click=${props.onClearTag}
            >
              <ha-icon
                icon=${tagIcon(props.selectedTag.id, props.selectedTag.icon)}
                aria-hidden="true"
              ></ha-icon>
              <span class="kc-chip-truncate">${props.selectedTag.label}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        props.selectedCameraLabel && props.onClearCamera
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-camera-filter="true"
              @click=${props.onClearCamera}
            >
              <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
              <span class="kc-chip-truncate">${props.selectedCameraLabel}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        props.starredOnly && props.onClearStarred
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-starred-filter="true"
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
        props.photosOnly && props.onClearPhotosOnly
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-photos-filter="true"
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
        props.queryLower
          ? html`
            <button
              type="button"
              class="kc-btn-secondary jr-filter-chip"
              data-clear-query-chip="true"
              @click=${props.onClearQuery}
            >
              <span class="kc-chip-truncate">${formatQuotes(props.searchQueryTrimmed, props.lang)}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `
          : nothing
      }
      ${
        props.activeFilterCount > 1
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
