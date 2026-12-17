/**
 * Pure Lit template renderers for Grow Journal timeline & gallery views:
 * - Macro Phase Bar & collapsible Calendar (`renderMacroTimeline`)
 * - Selected Day Summary card (`renderDaySummary`)
 * - Photo Timeline strip & Snapshot-Now header (`renderGallery`)
 */

import { html, nothing, type TemplateResult } from "lit";
import type { JournalPayload, JournalRunSummary, JournalSnapshotItem } from "../types.ts";
import { formatClimateContext, formatJournalTimestamp, formatRangeStat } from "./formatters.ts";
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
  labels: Record<string, string>;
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
  const dayPrefix = L.day_prefix || "Day";
  const daysUnit = L.days_unit || "d";
  const weekdays = (L.weekdays_short || "Mo,Tu,We,Th,Fr,Sa,Su")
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
    <div class="jr-macro-wrap" data-macro-timeline="true">
      <div class="jr-macro-head">
        <span class="jr-macro-head-left">
          <ha-icon icon="mdi:chart-timeline-variant"></ha-icon>
          ${L.timeline_bar_heading || "Grow Timeline"} · ${dayPrefix} 1–${model.totalDays}
        </span>
        <button
          type="button"
          class="jr-chip-btn ${props.calendarOpen ? "is-active" : ""}"
          data-toggle-calendar="true"
          aria-expanded=${props.calendarOpen ? "true" : "false"}
          @click=${props.onToggleCalendar}
        >
          <ha-icon icon="mdi:calendar-month-outline"></ha-icon>
          ${L.calendar_toggle || "Calendar"}
        </button>
      </div>

      <div class="jr-macro-bar-wrap">
        <div class="jr-macro-bar" role="group" aria-label=${L.timeline_bar_heading || "Grow Timeline"}>
          ${model.segments.map((seg) => {
            const isSelected = props.selectedPhaseFilter === seg.phase;
            const isDimmed = props.selectedPhaseFilter !== null && !isSelected;
            return html`
              <button
                type="button"
                class="jr-macro-seg ${isSelected ? "is-selected" : ""} ${isDimmed ? "is-dimmed" : ""}"
                style="width:${seg.widthPct.toFixed(2)}%;background:${seg.color}"
                data-macro-phase=${seg.phase}
                aria-pressed=${isSelected ? "true" : "false"}
                title=${`${seg.phaseLabel} (${seg.durationDays} ${daysUnit})`}
                @click=${() => props.onTogglePhase(seg.phase)}
              >
                ${seg.widthPct >= 14 ? seg.phaseLabel : ""}
              </button>
            `;
          })}
        </div>

        ${
          model.days.length
            ? html`
              <div class="jr-macro-markers">
                ${model.days.map((day) => {
                  const cls = day.hasMilestone
                    ? "is-milestone"
                    : day.photoCount > 0 && day.noteCount === 0
                      ? "is-photo"
                      : "";
                  const selected = props.selectedDateKey === day.dateKey;
                  const tip = `${dayPrefix} ${day.runDay} (${formatShortDate(day.dateKey, lang)}) · ${day.photoCount} 📷 · ${day.noteCount} 📝`;
                  return html`
                    <button
                      type="button"
                      class="jr-marker-btn ${cls} ${selected ? "is-selected" : ""}"
                      style="left:${day.positionPct.toFixed(2)}%"
                      data-macro-day=${day.dateKey}
                      aria-label=${tip}
                      title=${tip}
                      @click=${() => props.onToggleDay(day.dateKey)}
                    ></button>
                  `;
                })}
              </div>
            `
            : nothing
        }
      </div>

      ${
        model.segments.length
          ? html`
            <div class="jr-macro-legend">
              ${model.segments.map((seg) => {
                const selected = props.selectedPhaseFilter === seg.phase;
                return html`
                  <button
                    type="button"
                    class="jr-phase-pill ${selected ? "is-selected" : ""}"
                    data-legend-phase=${seg.phase}
                    aria-pressed=${selected ? "true" : "false"}
                    @click=${() => props.onTogglePhase(seg.phase)}
                  >
                    <span class="jr-dot" style="--cat-color:${seg.color}"></span>
                    ${seg.phaseLabel} · ${seg.durationDays} ${daysUnit}
                  </button>
                `;
              })}
            </div>
          `
          : nothing
      }

      ${
        model.days.length
          ? html`
            <div class="jr-day-strip" role="group" aria-label=${L.day_summary_heading || "Daily summary"}>
              ${model.days.map((day) => {
                const selected = props.selectedDateKey === day.dateKey;
                return html`
                  <button
                    type="button"
                    class="jr-day-chip ${selected ? "is-selected" : ""}"
                    data-day-chip=${day.dateKey}
                    aria-pressed=${selected ? "true" : "false"}
                    @click=${() => props.onToggleDay(day.dateKey)}
                  >
                    <span>${dayPrefix} ${day.runDay} · ${formatShortDate(day.dateKey, lang)}</span>
                    <span class="jr-day-dots">
                      ${day.photoCount > 0 ? html`<span class="jr-mini-dot is-photo"></span>` : nothing}
                      ${day.noteCount > 0 ? html`<span class="jr-mini-dot is-note"></span>` : nothing}
                      ${day.hasMilestone ? html`<span class="jr-mini-dot is-milestone"></span>` : nothing}
                    </span>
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
                  class="jr-icon-btn"
                  data-cal-prev="true"
                  aria-label=${L.prev_month || "Previous month"}
                  @click=${() => props.onShiftCalendarMonth(-1)}
                >
                  <ha-icon icon="mdi:chevron-left"></ha-icon>
                </button>
                <span>
                  ${formatCalendarMonthLabel(props.calendarYear, props.calendarMonth0, lang)}
                </span>
                <button
                  type="button"
                  class="jr-icon-btn"
                  data-cal-next="true"
                  aria-label=${L.next_month || "Next month"}
                  @click=${() => props.onShiftCalendarMonth(1)}
                >
                  <ha-icon icon="mdi:chevron-right"></ha-icon>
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
                  return html`
                    <button
                      type="button"
                      class=${cls}
                      ?disabled=${!b}
                      data-cal-day=${cell.dateKey}
                      aria-pressed=${selected ? "true" : "false"}
                      @click=${() => {
                        if (b) props.onToggleDay(cell.dateKey!);
                      }}
                    >
                      <span>${cell.dayNum}</span>
                      ${
                        b
                          ? html`
                            <span class="jr-day-dots">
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
            </div>
          `
          : nothing
      }
    </div>
  `;
}

export interface DaySummaryProps {
  bucket: GrowDayBucket | undefined;
  allSnapshots: JournalSnapshotItem[];
  mediaUrls: Record<string, string>;
  lang: string;
  labels: Record<string, string>;
  onClearDayFilter: () => void;
  onOpenSnapshot: (globalIndex: number) => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderDaySummary(props: DaySummaryProps): TemplateResult | typeof nothing {
  const { bucket, lang, labels: L } = props;
  if (!bucket) return nothing;
  const dayPrefix = L.day_prefix || "Day";
  const c = bucket.climateSummary;
  const tempStr = c ? formatRangeStat(c.tempMin, c.tempAvg, c.tempMax, 1, " °C") : null;
  const rhStr = c ? formatRangeStat(c.rhMin, c.rhAvg, c.rhMax, 0, "% RH") : null;
  const vpdStr = c ? formatRangeStat(c.vpdMin, c.vpdAvg, c.vpdMax, 2, " kPa") : null;

  return html`
    <div class="jr-day-summary" data-day-summary="true">
      <div class="jr-day-summary-head">
        <div class="jr-day-summary-title">
          <ha-icon icon="mdi:calendar-today"></ha-icon>
          <span>
            ${dayPrefix} ${bucket.runDay} · ${formatShortDate(bucket.dateKey, lang)}
            ${bucket.phaseLabel ? ` · ${bucket.phaseLabel}` : ""}
          </span>
        </div>
        <button
          type="button"
          class="jr-chip-btn is-active"
          data-clear-day-filter="true"
          @click=${props.onClearDayFilter}
        >
          ${L.all_days_label || "All days"} ✕
        </button>
      </div>

      <div class="jr-day-climate-grid">
        <span>
          <strong>
            ${(L.day_photos_count || "{count} photo(s)").replace(
              "{count}",
              String(bucket.photoCount),
            )}
          </strong>
          ·
          <strong>
            ${(L.day_notes_count || "{count} note(s)").replace("{count}", String(bucket.noteCount))}
          </strong>
        </span>
        ${
          tempStr || rhStr || vpdStr
            ? html`
              <span>
                ${L.day_climate_label || "Day climate"}:
                ${[tempStr, rhStr, vpdStr].filter(Boolean).join(" · ")}
              </span>
            `
            : html`<span>${L.day_no_climate || "No climate samples recorded on this day."}</span>`
        }
      </div>

      ${
        bucket.snapshots.length
          ? html`
            <div class="jr-strip">
              ${bucket.snapshots.map((snap) => {
                const globalIdx = props.allSnapshots.findIndex(
                  (s) => s.file_path === snap.file_path,
                );
                const src = snap.image_url ? props.mediaUrls[snap.image_url] : null;
                return html`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-media-path=${snap.image_url || nothing}
                    @click=${() => {
                      if (globalIdx >= 0) props.onOpenSnapshot(globalIdx);
                    }}
                  >
                    ${
                      src
                        ? html`<img
                          class="jr-thumb-img"
                          src=${src}
                          alt=${`${dayPrefix} ${snap.run_day}`}
                          @error=${() => props.onImageError(snap.image_url)}
                        />`
                        : html`<span class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </span>`
                    }
                    <span class="jr-thumb-meta">
                      ${formatJournalTimestamp(snap.captured_at, lang)}
                    </span>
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

export interface GalleryProps {
  payload: JournalPayload;
  run: JournalRunSummary;
  snapshots: JournalSnapshotItem[];
  mediaUrls: Record<string, string>;
  capturingSnapshot: boolean;
  labels: Record<string, string>;
  onCaptureSnapshotNow: () => void;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenSnapshot: (index: number) => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderGallery(props: GalleryProps): TemplateResult | typeof nothing {
  const { payload, run, snapshots, labels: L } = props;
  const showCaptureBtn = run.status === "active" && Boolean(payload.has_camera);
  if (!snapshots.length && !run.timelapse_url && !showCaptureBtn) return nothing;
  const dayPrefix = L.day_prefix || "Day";
  const canCaptureNow = Boolean(payload.can_capture_snapshot_now);
  const guardTip = payload.dark_period_light_leak_guard
    ? L.dark_guard_flowering || "Flowering dark period — live camera photo blocked"
    : L.dark_guard_night || "Lights off — live camera photo disabled";

  return html`
    <div class="jr-gallery-wrap">
      <div class="jr-subhead">
        <span class="jr-subhead-title">
          <ha-icon icon="mdi:camera-burst"></ha-icon>
          ${L.photos_heading || "Photo Timeline"} (${snapshots.length})
        </span>
        <div class="jr-subhead-actions">
          ${
            showCaptureBtn
              ? html`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-capture-snapshot="true"
                  ?disabled=${!canCaptureNow || props.capturingSnapshot}
                  @click=${props.onCaptureSnapshotNow}
                >
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                  ${
                    props.capturingSnapshot
                      ? L.snapshot_capturing || "Capturing…"
                      : L.snapshot_now_btn || "Snapshot now"
                  }
                </button>
                ${
                  !canCaptureNow
                    ? html`
                      <kc-tooltip
                        label=${L.snapshot_now_btn || "Snapshot now"}
                        text=${guardTip}
                      ></kc-tooltip>
                    `
                    : nothing
                }
              `
              : nothing
          }
          ${
            run.timelapse_url
              ? html`
                <button
                  type="button"
                  class="jr-chip-btn"
                  data-open-timelapse="true"
                  @click=${() => props.onOpenTimelapse(run)}
                >
                  <ha-icon icon="mdi:play-circle-outline"></ha-icon>
                  ${L.play_timelapse || "Play Timelapse GIF"}
                </button>
              `
              : nothing
          }
        </div>
      </div>
      ${
        snapshots.length
          ? html`
            <div class="jr-strip">
              ${snapshots.map((snap, idx) => {
                const src = snap.image_url ? props.mediaUrls[snap.image_url] : null;
                const climate = formatClimateContext(snap);
                return html`
                  <button
                    type="button"
                    class="jr-thumb-card"
                    data-snap-idx=${String(idx)}
                    data-media-path=${snap.image_url || nothing}
                    @click=${() => props.onOpenSnapshot(idx)}
                  >
                    ${
                      src
                        ? html`<img
                          class="jr-thumb-img"
                          src=${src}
                          alt=${`${dayPrefix} ${snap.run_day} ${snap.phase_label}`}
                          @error=${() => props.onImageError(snap.image_url)}
                        />`
                        : html`<span class="jr-thumb-placeholder">
                          <ha-icon icon="mdi:camera-outline"></ha-icon>
                        </span>`
                    }
                    <span class="jr-thumb-meta">
                      <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                    </span>
                    ${climate ? html`<span class="jr-thumb-meta">${climate}</span>` : nothing}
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
