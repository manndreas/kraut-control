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

export function renderRunSummaryBlock(
  run: JournalRunSummary,
  L: Readonly<Record<JournalCardI18nKey, string>>,
  phaseProgressTpl: TemplateResult | typeof nothing,
  lang = "en",
): TemplateResult {
  const geneticsLabel = formatGeneticsLabel(run.genetics_type, L);
  const isAuto =
    String(run.genetics_type || "")
      .trim()
      .toLowerCase() === "autoflower";

  const identityItems: TemplateResult[] = [
    html`<span class="jr-status-inline">
      <span class="jr-status-dot ${run.status === "active" ? "is-active" : ""}" aria-hidden="true"></span>
      <span>${run.status === "active" ? run.active_phase_label || L.status_active : L.status_completed}</span>
    </span>`,
  ];
  if (geneticsLabel) {
    identityItems.push(html`
      <span
        class="jr-meta-inline jr-genetics-inline ${isAuto ? "is-auto" : ""}"
        data-genetics-badge="true"
        data-genetics-type=${String(run.genetics_type || "")}
      >
        <ha-icon icon=${isAuto ? "mdi:sprout" : "mdi:sun-clock-outline"} aria-hidden="true"></ha-icon>
        <span>${geneticsLabel}</span>
      </span>
    `);
  }
  if (run.cultivar) {
    identityItems.push(
      html`<span class="jr-meta-inline">
        <ha-icon icon="mdi:seed-outline" aria-hidden="true"></ha-icon>
        <span><strong>${run.cultivar}</strong>${run.breeder ? html` (${run.breeder})` : nothing}</span>
      </span>`,
    );
  } else if (run.breeder) {
    identityItems.push(
      html`<span class="jr-meta-inline">
        <ha-icon icon="mdi:seed-outline" aria-hidden="true"></ha-icon>
        <span>${run.breeder}</span>
      </span>`,
    );
  }
  if (typeof run.plant_count === "number" && run.plant_count > 0) {
    identityItems.push(
      html`<span class="jr-meta-inline kc-tabular">
        <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
        <span>${run.plant_count} ${L.plants_unit}</span>
      </span>`,
    );
  }
  if (run.substrate_note) {
    identityItems.push(
      html`<span class="jr-meta-inline">
        <ha-icon icon="mdi:pot-outline" aria-hidden="true"></ha-icon>
        <span>${run.substrate_note}</span>
      </span>`,
    );
  }

  const dayFactLabel =
    run.flower_days > 0
      ? `${L.day_prefix} ${run.total_days} (${L.flower_days_short.replace("{count}", String(run.flower_days))})`
      : `${L.day_prefix} ${run.total_days}`;
  const factItems: TemplateResult[] = [
    html`<span class="jr-fact">
      <ha-icon icon="mdi:calendar-range" aria-hidden="true"></ha-icon>
      <span>${dayFactLabel}</span>
    </span>`,
    html`<span class="jr-fact">
      <ha-icon icon="mdi:flash-outline" aria-hidden="true"></ha-icon>
      <span>${formatCompactDecimal(run.total_energy_kwh, 2, lang)}\u00a0kWh</span>
    </span>`,
  ];
  if (run.average_stability_score != null) {
    factItems.push(html`
      <span class="jr-fact">
        <ha-icon icon="mdi:shield-check-outline" aria-hidden="true"></ha-icon>
        <span>${L.stability_short.replace("{score}", formatCompactDecimal(run.average_stability_score, 1, lang))}</span>
      </span>
    `);
  }
  if (typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0) {
    factItems.push(html`
      <span class="jr-fact" data-yield-badge="true">
        <ha-icon icon="mdi:scale-balance" aria-hidden="true"></ha-icon>
        <span>${formatCompactDecimal(run.dry_yield_grams, 1, lang)} ${L.yield_unit}</span>
      </span>
    `);
  }
  if (typeof run.yield_grams_per_kwh === "number" && Number.isFinite(run.yield_grams_per_kwh)) {
    factItems.push(html`
      <span class="jr-fact is-efficiency" data-efficiency-badge="true">
        <ha-icon icon="mdi:leaf" aria-hidden="true"></ha-icon>
        <span>${formatDecimal(run.yield_grams_per_kwh, 2, lang)} g/kWh</span>
      </span>
    `);
  }

  return html`
    <div class="jr-run-summary">
      <div class="jr-run-identity" data-run-meta-line="true">
        ${identityItems}
      </div>
      <div class="jr-run-facts kc-tabular">
        ${factItems}
      </div>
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
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onQueryChange: (value: string) => void;
  onClearQuery: () => void;
  onToggleTag: (tagId: string) => void;
}

export function renderSearchBar(props: JournalSearchBarProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const L = props.labels;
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
        props.showTagFilters && props.filterTags.length > 0
          ? html`
            <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
              ${props.filterTags.map((tag) => {
                const color = tagColor(tag.id);
                const icon = tagIcon(tag.id, tag.icon);
                const selected = props.selectedTagFilter?.toLowerCase() === tag.id.toLowerCase();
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
