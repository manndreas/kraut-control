/**
 * Pure Lit template helpers for the Grow Journal run-summary metadata strip,
 * search + tag filter drawer, and active filter chips.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { formatCompactDecimal, formatDecimal, formatQuotes } from "../../shared/format.ts";
import type { JournalRunSummary, JournalTagMeta } from "../../types.ts";
import { tagColor, tagIcon } from "./formatters.ts";

export function formatGeneticsLabel(
  genetics: string | null | undefined,
  L: Readonly<Record<JournalCardI18nKey, string>>,
): string | null {
  const norm = String(genetics || "")
    .trim()
    .toLowerCase();
  if (!norm) return null;
  if (norm === "autoflower") return L.genetics_autoflower;
  if (norm === "photoperiod") return L.genetics_photoperiod;
  return genetics || null;
}

export interface RunSummaryProps {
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

export interface JournalSearchBarProps {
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
