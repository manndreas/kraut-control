/**
 * Pure Lit template renderers for Grow Journal timeline, calendar & photo gallery views:
 * - Sleek pill-segmented Phase Progress Bar & flat clickable legend (`renderPhaseProgress`)
 * - Collapsible Monthly Calendar drawer with dot legend (`renderCalendarDrawer`)
 * - Selected Day Summary callout (`renderDaySummary`)
 * - Responsive Photo Grid Gallery with progressive pagination (`renderPhotoGallery`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/card_i18n.ts";
import type { JournalRunSummary, JournalSnapshotItem } from "../../types.ts";
import { formatClimateContext, formatRangeStat } from "./formatters.ts";
import {
  buildCalendarMonthGrid,
  formatCalendarMonthLabel,
  formatShortDate,
  type GrowDayBucket,
  type MacroTimelineModel,
} from "./timeline.ts";

export interface PhaseProgressProps {
  model: MacroTimelineModel;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  selectedPhaseFilter: string | null;
  onTogglePhase: (phase: string) => void;
}

export function renderPhaseProgress(props: PhaseProgressProps): TemplateResult | typeof nothing {
  const { model, labels: L } = props;
  if (!model.segments.length) return nothing;
  const daysUnit = L.days_unit;

  return html`
    <div class="jr-phase-progress" data-macro-timeline="true">
      <div class="jr-macro-bar" role="group" aria-label=${L.timeline_bar_heading}>
        ${model.segments.map((seg) => {
          const isSelected = props.selectedPhaseFilter === seg.phase;
          const isDimmed = props.selectedPhaseFilter !== null && !isSelected;
          const segTitle = `${seg.phaseLabel} · ${seg.durationDays} ${daysUnit}`;
          return html`
            <button
              type="button"
              class="jr-macro-seg ${isSelected ? "is-selected" : ""} ${isDimmed ? "is-dimmed" : ""}"
              style="width:${seg.widthPct.toFixed(2)}%;background:${seg.color}"
              data-macro-phase=${seg.phase}
              aria-pressed=${isSelected ? "true" : "false"}
              aria-label=${segTitle}
              title=${segTitle}
              @click=${() => props.onTogglePhase(seg.phase)}
            ></button>
          `;
        })}
      </div>

      <div class="jr-macro-legend">
        ${model.segments.map((seg) => {
          const selected = props.selectedPhaseFilter === seg.phase;
          const dimmed = props.selectedPhaseFilter !== null && !selected;
          return html`
            <button
              type="button"
              class="jr-phase-legend-btn ${selected ? "is-selected" : ""} ${dimmed ? "is-dimmed" : ""}"
              data-legend-phase=${seg.phase}
              aria-pressed=${selected ? "true" : "false"}
              @click=${() => props.onTogglePhase(seg.phase)}
            >
              <span class="jr-dot" style="--cat-color:${seg.color}" aria-hidden="true"></span>
              <span class="jr-phase-legend-name">${seg.phaseLabel}</span>
              <span class="jr-phase-legend-dur kc-tabular">${seg.durationDays} ${daysUnit}</span>
            </button>
          `;
        })}
      </div>
    </div>
  `;
}

export interface CalendarDrawerProps {
  open: boolean;
  model: MacroTimelineModel;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  calendarYear: number;
  calendarMonth0: number;
  selectedDateKey: string | null;
  onToggleDay: (dateKey: string) => void;
  onShiftCalendarMonth: (delta: number) => void;
}

export function renderCalendarDrawer(props: CalendarDrawerProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const { model, lang, labels: L } = props;
  const dayPrefix = L.day_prefix;
  // Must stay Monday-first to match buildCalendarMonthGrid() column alignment.
  const weekdays = L.weekdays_short
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const calCells = buildCalendarMonthGrid(
    props.calendarYear,
    props.calendarMonth0,
    model.daysByDate,
    model.startDateKey,
    model.endDateKey,
  );

  return html`
    <div class="jr-cal-wrap" data-calendar-grid="true">
      <div class="jr-cal-nav">
        <button
          type="button"
          class="kc-icon-btn jr-cal-nav-btn"
          data-cal-prev="true"
          aria-label=${L.prev_month}
          @click=${() => props.onShiftCalendarMonth(-1)}
        >
          <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
        </button>
        <span class="jr-cal-month-title">
          ${formatCalendarMonthLabel(props.calendarYear, props.calendarMonth0, lang)}
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-cal-nav-btn"
          data-cal-next="true"
          aria-label=${L.next_month}
          @click=${() => props.onShiftCalendarMonth(1)}
        >
          <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
        </button>
      </div>
      <div class="jr-cal-grid">
        ${weekdays.map((wd) => html`<div class="jr-cal-wd">${wd}</div>`)}
        ${calCells.map((cell) => {
          if (!cell.dateKey || cell.dayNum === null) {
            return html`<div class="jr-cal-cell" aria-hidden="true"></div>`;
          }
          const b = cell.bucket;
          const selected = props.selectedDateKey === cell.dateKey;
          const cls = [
            "jr-cal-cell",
            cell.inRunRange ? "is-in-run" : "",
            b ? "has-activity" : "",
            selected ? "is-selected" : "",
          ]
            .filter(Boolean)
            .join(" ");
          const ariaParts = [formatShortDate(cell.dateKey, lang)];
          if (b) {
            ariaParts.push(`${dayPrefix} ${b.runDay}`);
            if (b.photoCount > 0) {
              ariaParts.push(L.day_photos_count.replace("{count}", String(b.photoCount)));
            }
            if (b.noteCount > 0) {
              ariaParts.push(L.day_notes_count.replace("{count}", String(b.noteCount)));
            }
          }
          return html`
            <button
              type="button"
              class=${cls}
              ?disabled=${!b}
              data-cal-day=${cell.dateKey}
              aria-label=${ariaParts.join(" · ")}
              aria-pressed=${selected ? "true" : "false"}
              @click=${() => {
                if (b) props.onToggleDay(cell.dateKey!);
              }}
            >
              <span>${cell.dayNum}</span>
              ${
                b
                  ? html`
                    <span class="jr-day-dots" aria-hidden="true">
                      ${b.photoCount > 0 ? html`<span class="jr-mini-dot is-photo"></span>` : nothing}
                      ${b.noteCount > 0 ? html`<span class="jr-mini-dot is-note"></span>` : nothing}
                      ${b.hasMilestone ? html`<span class="jr-mini-dot is-milestone"></span>` : nothing}
                    </span>
                  `
                  : nothing
              }
            </button>
          `;
        })}
      </div>
      <div class="jr-cal-legend">
        <span class="jr-cal-legend-item">
          <span class="jr-mini-dot is-photo" aria-hidden="true"></span>
          ${L.calendar_legend_photo}
        </span>
        <span class="jr-cal-legend-item">
          <span class="jr-mini-dot is-note" aria-hidden="true"></span>
          ${L.calendar_legend_note}
        </span>
        <span class="jr-cal-legend-item">
          <span class="jr-mini-dot is-milestone" aria-hidden="true"></span>
          ${L.calendar_legend_milestone}
        </span>
      </div>
    </div>
  `;
}

export interface DaySummaryProps {
  bucket: GrowDayBucket | undefined;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClearDayFilter: () => void;
}

export function renderDaySummary(props: DaySummaryProps): TemplateResult | typeof nothing {
  const { bucket, lang, labels: L } = props;
  if (!bucket) return nothing;
  const dayPrefix = L.day_prefix;
  const c = bucket.climateSummary;
  const tempStr = c ? formatRangeStat(c.tempMin, c.tempAvg, c.tempMax, 1, " °C") : null;
  const rhStr = c ? formatRangeStat(c.rhMin, c.rhAvg, c.rhMax, 0, "% RH") : null;
  const vpdStr = c ? formatRangeStat(c.vpdMin, c.vpdAvg, c.vpdMax, 2, " kPa") : null;

  return html`
    <div class="jr-day-summary" data-day-summary="true">
      <div class="jr-day-summary-head">
        <div class="jr-day-summary-title">
          <ha-icon icon="mdi:calendar-today" aria-hidden="true"></ha-icon>
          <span>
            ${dayPrefix} ${bucket.runDay} · ${formatShortDate(bucket.dateKey, lang)}
            ${bucket.phaseLabel ? ` · ${bucket.phaseLabel}` : ""}
          </span>
        </div>
        <button
          type="button"
          class="kc-btn-secondary jr-clear-chip"
          data-clear-day-filter="true"
          @click=${props.onClearDayFilter}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          <span>${L.clear_filters}</span>
        </button>
      </div>

      <div class="jr-day-climate-grid kc-tabular">
        <span>
          <strong>${L.day_photos_count.replace("{count}", String(bucket.photoCount))}</strong>
          ·
          <strong>${L.day_notes_count.replace("{count}", String(bucket.noteCount))}</strong>
        </span>
        ${
          tempStr || rhStr || vpdStr
            ? html`
              <span>
                ${L.day_climate_label}:
                ${[tempStr, rhStr, vpdStr].filter(Boolean).join(" · ")}
              </span>
            `
            : html`<span>${L.day_no_climate}</span>`
        }
      </div>
    </div>
  `;
}

export interface PaginationProps {
  shown: number;
  total: number;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onLoadMore: () => void;
  onShowAll: () => void;
}

export function renderPaginationFooter(props: PaginationProps): TemplateResult | typeof nothing {
  if (props.total <= props.shown) return nothing;
  const L = props.labels;
  return html`
    <div class="jr-pagination" data-journal-pagination="true">
      <span class="jr-pagination-info kc-tabular">
        ${L.showing_count.replace("{shown}", String(props.shown)).replace("{total}", String(props.total))}
      </span>
      <div class="jr-pagination-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-load-more="true"
          @click=${props.onLoadMore}
        >
          <ha-icon icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
          <span>${L.load_more}</span>
        </button>
        <button
          type="button"
          class="jr-link-btn"
          data-show-all="true"
          @click=${props.onShowAll}
        >
          ${L.show_all}
        </button>
      </div>
    </div>
  `;
}

export interface PhotoGalleryProps {
  run: JournalRunSummary;
  timelapseEnabled?: boolean;
  snapshots: Array<{ snap: JournalSnapshotItem; globalIndex: number }>;
  totalMatchingCount: number;
  totalSnapshotCount: number;
  hasActiveFilters: boolean;
  mediaUrls: Record<string, string>;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenSnapshot: (globalIndex: number) => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
  onShowAll: () => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderPhotoGallery(props: PhotoGalleryProps): TemplateResult {
  const { run, snapshots, labels: L } = props;
  const dayPrefix = L.day_prefix;
  const isFiltered = props.totalMatchingCount !== props.totalSnapshotCount;
  const timelapseEnabled = props.timelapseEnabled !== false;
  const playUrl = run.timelapse_url || (timelapseEnabled ? run.timelapse_generate_url : null);
  const showNeedsPhotos = !playUrl && timelapseEnabled && run.snapshot_count === 1;
  const showHeader = Boolean(playUrl) || showNeedsPhotos || isFiltered;

  return html`
    <div class="jr-gallery-wrap" data-photo-gallery="true">
      ${
        showHeader
          ? html`
            <div class="jr-gallery-head">
              ${
                isFiltered
                  ? html`
                    <span class="jr-gallery-count kc-tabular">
                      ${props.totalMatchingCount} / ${props.totalSnapshotCount} ${L.photos_unit}
                    </span>
                  `
                  : html`<span></span>`
              }
              ${
                playUrl
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-open-timelapse="true"
                      @click=${() => props.onOpenTimelapse(run)}
                    >
                      <ha-icon icon="mdi:play-circle-outline" aria-hidden="true"></ha-icon>
                      <span>${L.play_timelapse}</span>
                    </button>
                  `
                  : showNeedsPhotos
                    ? html`
                      <span class="jr-timelapse-wrap">
                        <button
                          type="button"
                          class="kc-btn-secondary"
                          data-timelapse-unavailable="true"
                          disabled
                        >
                          <ha-icon icon="mdi:play-circle-outline" aria-hidden="true"></ha-icon>
                          <span>${L.play_timelapse}</span>
                        </button>
                        <kc-tooltip
                          label=${L.play_timelapse}
                          text=${L.timelapse_needs_photos}
                        ></kc-tooltip>
                      </span>
                    `
                    : nothing
              }
            </div>
          `
          : nothing
      }

      ${
        snapshots.length
          ? html`
            <div class="jr-photo-grid">
              ${snapshots.map(({ snap, globalIndex }) => {
                // data-media-path lets JournalMediaLoader lazy-hydrate mediaUrls.
                const src = snap.image_url ? props.mediaUrls[snap.image_url] : null;
                const climate = formatClimateContext(snap);
                return html`
                  <button
                    type="button"
                    class="jr-photo-card"
                    data-snap-idx=${String(globalIndex)}
                    data-media-path=${snap.image_url || nothing}
                    @click=${() => props.onOpenSnapshot(globalIndex)}
                  >
                    <span class="jr-photo-media">
                      ${
                        src
                          ? html`<img
                            class="jr-photo-img"
                            src=${src}
                            alt=${`${dayPrefix} ${snap.run_day} ${snap.phase_label}`}
                            @error=${() => props.onImageError(snap.image_url)}
                          />`
                          : html`<span class="jr-thumb-placeholder">
                            <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                          </span>`
                      }
                    </span>
                    <span class="jr-photo-meta">
                      <span class="jr-photo-title kc-tabular">
                        <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                      </span>
                      ${
                        climate
                          ? html`<span class="jr-photo-climate kc-tabular">${climate}</span>`
                          : nothing
                      }
                    </span>
                  </button>
                `;
              })}
            </div>
            ${renderPaginationFooter({
              shown: snapshots.length,
              total: props.totalMatchingCount,
              labels: L,
              onLoadMore: props.onLoadMore,
              onShowAll: props.onShowAll,
            })}
          `
          : html`
            <div class="kc-empty-state jr-empty-block">
              <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
              <span>${props.hasActiveFilters ? L.empty_filtered : L.empty_photos}</span>
              ${
                props.hasActiveFilters
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      @click=${props.onClearFilters}
                    >
                      ${L.clear_filters}
                    </button>
                  `
                  : nothing
              }
            </div>
          `
      }
    </div>
  `;
}
