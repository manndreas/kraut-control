/**
 * Pure Lit template renderers for Grow Journal timeline & photo gallery views:
 * - Sleek Macro Phase Bar, flat legend & collapsible Calendar (`renderMacroTimeline`)
 * - Selected Day Summary callout (`renderDaySummary`)
 * - Responsive Photo Grid Gallery (`renderPhotoGallery`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../generated/card_i18n.ts";
import type { JournalRunSummary, JournalSnapshotItem } from "../types.ts";
import { formatClimateContext, formatRangeStat } from "./formatters.ts";
import {
  buildCalendarMonthGrid,
  formatCalendarMonthLabel,
  formatShortDate,
  type GrowDayBucket,
  type MacroTimelineModel,
} from "./timeline.ts";

export interface MacroTimelineProps {
  model: MacroTimelineModel;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  calendarOpen: boolean;
  calendarYear: number;
  calendarMonth0: number;
  selectedPhaseFilter: string | null;
  selectedDateKey: string | null;
  onToggleCalendar: () => void;
  onTogglePhase: (phase: string) => void;
  onToggleDay: (dateKey: string) => void;
  onShiftCalendarMonth: (delta: number) => void;
}

export function renderMacroTimeline(props: MacroTimelineProps): TemplateResult | typeof nothing {
  const { model, lang, labels: L } = props;
  if (!model.segments.length && !model.days.length) return nothing;
  const dayPrefix = L.day_prefix;
  const daysUnit = L.days_unit;
  // Must stay Monday-first to match buildCalendarMonthGrid() column alignment.
  const weekdays = L.weekdays_short
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const calCells = props.calendarOpen
    ? buildCalendarMonthGrid(
        props.calendarYear,
        props.calendarMonth0,
        model.daysByDate,
        model.startDateKey,
        model.endDateKey,
      )
    : [];

  return html`
    <section class="jr-macro-wrap" data-macro-timeline="true" aria-label=${L.timeline_bar_heading}>
      <div class="jr-macro-head">
        <span class="jr-macro-head-left">
          <ha-icon icon="mdi:chart-timeline-variant" aria-hidden="true"></ha-icon>
          <span>${L.timeline_bar_heading}</span>
          <span class="jr-macro-span jr-tabular">· ${dayPrefix} 1–${model.totalDays}</span>
        </span>
        <button
          type="button"
          class="kc-btn-secondary jr-cal-toggle ${props.calendarOpen ? "is-active" : ""}"
          data-toggle-calendar="true"
          aria-expanded=${props.calendarOpen ? "true" : "false"}
          @click=${props.onToggleCalendar}
        >
          <ha-icon icon="mdi:calendar-month-outline" aria-hidden="true"></ha-icon>
          <span>${L.calendar_toggle}</span>
        </button>
      </div>

      ${
        model.segments.length
          ? html`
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
                    <span class="jr-phase-legend-dur jr-tabular">${seg.durationDays} ${daysUnit}</span>
                  </button>
                `;
              })}
            </div>
          `
          : nothing
      }

      ${
        props.calendarOpen
          ? html`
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
          `
          : nothing
      }
    </section>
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

      <div class="jr-day-climate-grid jr-tabular">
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

export interface PhotoGalleryProps {
  run: JournalRunSummary;
  snapshots: Array<{ snap: JournalSnapshotItem; globalIndex: number }>;
  totalSnapshotCount: number;
  hasActiveFilters: boolean;
  mediaUrls: Record<string, string>;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenSnapshot: (globalIndex: number) => void;
  onClearFilters: () => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderPhotoGallery(props: PhotoGalleryProps): TemplateResult {
  const { run, snapshots, labels: L } = props;
  const dayPrefix = L.day_prefix;

  return html`
    <div class="jr-gallery-wrap" data-photo-gallery="true">
      ${
        run.timelapse_url || snapshots.length !== props.totalSnapshotCount
          ? html`
            <div class="jr-gallery-head">
              <span class="jr-gallery-count jr-tabular">
                ${
                  snapshots.length !== props.totalSnapshotCount
                    ? `${snapshots.length} / ${props.totalSnapshotCount} ${L.photos_unit}`
                    : `${snapshots.length} ${L.photos_unit}`
                }
              </span>
              ${
                run.timelapse_url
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
                      <span class="jr-photo-title jr-tabular">
                        <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                      </span>
                      ${
                        climate
                          ? html`<span class="jr-photo-climate jr-tabular">${climate}</span>`
                          : nothing
                      }
                    </span>
                  </button>
                `;
              })}
            </div>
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
