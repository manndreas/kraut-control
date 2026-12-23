/**
 * Pure Lit template renderers for Grow Journal timeline, calendar & photo gallery views:
 * - Sleek pill-segmented Phase Progress Bar & flat clickable legend (`renderPhaseProgress`)
 * - Collapsible Monthly Calendar drawer with dot legend (`renderCalendarDrawer`)
 * - Selected Day Summary callout (`renderDaySummary`)
 * - Responsive Photo Grid Gallery with progressive pagination (`renderPhotoGallery`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { isGermanLang } from "../../shared/format.ts";
import type { JournalCameraMeta, JournalRunSummary, JournalSnapshotItem } from "../../types.ts";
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
              <span>${seg.phaseLabel}</span>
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
    <div id="jr-calendar-drawer" class="jr-cal-wrap" data-calendar-grid="true">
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
  const tempStr = c ? formatRangeStat(c.tempMin, c.tempAvg, c.tempMax, 1, " °C", lang) : null;
  const rhSuffix = isGermanLang(lang) ? ` % ${L.rh_unit}` : `% ${L.rh_unit}`;
  const rhStr = c ? formatRangeStat(c.rhMin, c.rhAvg, c.rhMax, 0, rhSuffix, lang) : null;
  const vpdStr = c ? formatRangeStat(c.vpdMin, c.vpdAvg, c.vpdMax, 2, " kPa", lang) : null;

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
  cameras: readonly JournalCameraMeta[];
  selectedCameraId: string | null;
  starredOnly: boolean;
  starredCount: number;
  timelapseEnabled?: boolean;
  snapshots: Array<{ snap: JournalSnapshotItem; globalIndex: number }>;
  totalMatchingCount: number;
  totalSnapshotCount: number;
  hasActiveFilters: boolean;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  lang?: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onSelectCamera: (cameraId: string | null) => void;
  onToggleStarred: () => void;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenCameraTimelapse: (run: JournalRunSummary, camera: JournalCameraMeta) => void;
  onOpenSnapshot: (globalIndex: number) => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
  onShowAll: () => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderPhotoGallery(props: PhotoGalleryProps): TemplateResult {
  const { run, cameras, snapshots, labels: L } = props;
  const dayPrefix = L.day_prefix;
  const isFiltered = props.totalMatchingCount !== props.totalSnapshotCount;
  const timelapseEnabled = props.timelapseEnabled !== false;
  const multiCamera = cameras.length >= 2;
  const activeCamera =
    multiCamera && props.selectedCameraId
      ? cameras.find((c) => c.entity_id === props.selectedCameraId) || null
      : null;
  const playUrl = activeCamera
    ? activeCamera.timelapse_url || (timelapseEnabled ? activeCamera.timelapse_generate_url : null)
    : run.timelapse_url || (timelapseEnabled ? run.timelapse_generate_url : null);
  const activeSnapCount = activeCamera ? activeCamera.snapshot_count : run.snapshot_count;
  const showNeedsPhotos = !playUrl && timelapseEnabled && activeSnapCount >= 1;
  const showStarFilter = props.totalSnapshotCount > 0 || props.starredOnly;
  const showHeader = Boolean(playUrl) || showNeedsPhotos || isFiltered || showStarFilter;

  return html`
    <div class="jr-gallery-wrap" data-photo-gallery="true">
      ${
        multiCamera
          ? html`
            <div class="jr-camera-tabs" role="group" aria-label=${L.camera_filter_label} data-camera-tabs="true">
              <button
                type="button"
                class="kc-btn-secondary jr-cam-tab ${props.selectedCameraId === null ? "is-active" : ""}"
                data-camera-tab="all"
                aria-pressed=${props.selectedCameraId === null ? "true" : "false"}
                @click=${() => props.onSelectCamera(null)}
              >
                <span>${L.camera_all_tab}</span>
                <span class="jr-tab-count">${props.totalSnapshotCount}</span>
              </button>
              ${cameras.map(
                (cam) => html`
                  <button
                    type="button"
                    class="kc-btn-secondary jr-cam-tab ${props.selectedCameraId === cam.entity_id ? "is-active" : ""}"
                    data-camera-tab=${cam.entity_id}
                    aria-pressed=${props.selectedCameraId === cam.entity_id ? "true" : "false"}
                    @click=${() => props.onSelectCamera(cam.entity_id)}
                  >
                    <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                    <span>${cam.label}</span>
                    ${
                      cam.snapshot_count > 0
                        ? html`<span class="jr-tab-count">${cam.snapshot_count}</span>`
                        : nothing
                    }
                  </button>
                `,
              )}
            </div>
          `
          : nothing
      }

      ${
        showHeader
          ? html`
            <div class="jr-gallery-head">
              <div class="jr-gallery-head-left">
                ${
                  showStarFilter
                    ? html`
                      <button
                        type="button"
                        class="kc-btn-secondary jr-star-filter-btn ${props.starredOnly ? "is-active" : ""}"
                        data-filter-starred="true"
                        aria-pressed=${props.starredOnly ? "true" : "false"}
                        @click=${props.onToggleStarred}
                      >
                        <ha-icon
                          icon=${props.starredOnly ? "mdi:star" : "mdi:star-outline"}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>${L.filter_starred}</span>
                        ${
                          props.starredCount > 0
                            ? html`<span class="jr-tab-count">${props.starredCount}</span>`
                            : nothing
                        }
                      </button>
                    `
                    : nothing
                }
                ${
                  isFiltered
                    ? html`
                      <span class="jr-gallery-count kc-tabular">
                        ${props.totalMatchingCount} / ${props.totalSnapshotCount} ${L.photos_unit}
                      </span>
                    `
                    : nothing
                }
              </div>
              ${
                playUrl
                  ? html`
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-open-timelapse="true"
                      @click=${() => {
                        if (activeCamera) {
                          props.onOpenCameraTimelapse(run, activeCamera);
                        } else {
                          props.onOpenTimelapse(run);
                        }
                      }}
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
                const failed = Boolean(props.isMediaFailed?.(snap.image_url));
                const climate = formatClimateContext(snap, props.lang ?? "en", L.rh_unit);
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
                            <ha-icon
                              icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                              aria-hidden="true"
                            ></ha-icon>
                          </span>`
                      }
                      ${
                        snap.starred || snap.exclude_from_timelapse
                          ? html`
                            <span class="jr-photo-badges" aria-hidden="true">
                              ${
                                snap.starred
                                  ? html`<span
                                    class="jr-photo-badge is-star"
                                    data-snap-starred="true"
                                    title=${L.filter_starred}
                                  >
                                    <ha-icon icon="mdi:star" aria-hidden="true"></ha-icon>
                                  </span>`
                                  : nothing
                              }
                              ${
                                snap.exclude_from_timelapse
                                  ? html`<span
                                    class="jr-photo-badge is-excluded"
                                    data-snap-excluded="true"
                                    title=${L.excluded_from_timelapse_badge}
                                  >
                                    <ha-icon icon="mdi:movie-off-outline" aria-hidden="true"></ha-icon>
                                  </span>`
                                  : nothing
                              }
                            </span>
                          `
                          : nothing
                      }
                    </span>
                    <span class="jr-photo-meta">
                      <span class="jr-photo-title kc-tabular">
                        <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                      </span>
                      ${
                        snap.starred
                          ? html`<span class="jr-sr-only"> · ${L.filter_starred}</span>`
                          : nothing
                      }
                      ${
                        snap.exclude_from_timelapse
                          ? html`<span class="jr-sr-only"> · ${L.excluded_from_timelapse_badge}</span>`
                          : nothing
                      }
                      ${
                        multiCamera && snap.camera_label
                          ? html`<span class="jr-photo-cam-label" data-snap-camera-label="true">
                            ${snap.camera_label}
                          </span>`
                          : nothing
                      }
                      ${
                        snap.note
                          ? html`<span class="jr-photo-caption" data-snap-caption="true">${snap.note}</span>`
                          : nothing
                      }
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
