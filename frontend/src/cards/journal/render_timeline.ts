/**
 * Pure Lit template renderers for Grow Journal timeline, calendar & photo gallery views:
 * - Sleek pill-segmented Phase Progress Bar (`renderPhaseProgress`)
 * - Collapsible Monthly Calendar drawer with dot legend (`renderCalendarDrawer`)
 * - Selected Day Summary callout (`renderDaySummary`)
 * - Responsive Photo Grid Gallery with progressive pagination (`renderPhotoGallery`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { isGermanLang } from "../../shared/format.ts";
import type { JournalCameraMeta, JournalRunSummary, JournalSnapshotItem } from "../../types.ts";
import { handleRovingTabKeydown } from "../shared.ts";
import { formatClimateContext, formatRangeStat } from "./formatters.ts";
import {
  buildCalendarMonthGrid,
  type CalendarCell,
  formatCalendarMonthLabel,
  formatShortDate,
  type GrowDayBucket,
  type MacroTimelineModel,
} from "./timeline.ts";

const _DEFAULT_PHASE_COLOR = "#64748b";
const _HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const _FUNC_COLOR_RE = /^(?:rgba?|hsla?)\(\s*[0-9.%\s,/-]+\)$/i;
const _CSS_VAR_COLOR_RE =
  /^var\(\s*--[a-z0-9_-]+(?:\s*,\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8}))?\s*\)$/i;

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// malformed URLs cannot forge external origins or break out of attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

// Span all 7 columns inside `.jr-cal-grid` so semantic `role="row"` wrappers match its visual track geometry.
const _CALENDAR_ROW_STYLE =
  "grid-column:1/-1;display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px";

function _safeNonNegativeInt(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.trunc(value);
}

function _sanitizeCssColor(raw: string | null | undefined): string {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (
    trimmed &&
    (_HEX_COLOR_RE.test(trimmed) || _FUNC_COLOR_RE.test(trimmed) || _CSS_VAR_COLOR_RE.test(trimmed))
  ) {
    return trimmed;
  }
  return _DEFAULT_PHASE_COLOR;
}

function _isSafeMediaPath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || _UNSAFE_URL_CHARS_RE.test(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  if (rawPath.length < 2) {
    return false;
  }
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      _CONTROL_CHARS_RE.test(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return false;
    }
  }
  return true;
}

function _resolveSafeMediaSrc(raw: string): string | null {
  if (_UNSAFE_URL_CHARS_RE.test(raw)) return null;
  if (raw.startsWith("/")) {
    return _isSafeMediaPath(raw) ? raw : null;
  }
  if (/^blob:/i.test(raw) && raw.length > 5) return raw;
  if (_ABSOLUTE_HTTP_URL_RE.test(raw)) return raw;
  if (_SAFE_RASTER_DATA_URL_RE.test(raw)) return raw;
  return null;
}

function _resolveSafeTimelapseUrl(
  primary: string | null | undefined,
  fallback: string | null | undefined,
  allowFallback: boolean,
): string | null {
  const first = typeof primary === "string" ? primary.trim() : "";
  if (first && _isSafeMediaPath(first)) return first;
  if (!allowFallback) return null;
  const second = typeof fallback === "string" ? fallback.trim() : "";
  return second && _isSafeMediaPath(second) ? second : null;
}

function _isRtlElement(el: Element): boolean {
  if (getComputedStyle(el).direction === "rtl") return true;
  const dirAttr = (el.closest("[dir]")?.getAttribute("dir") ?? document.documentElement.dir)
    .trim()
    .toLowerCase();
  return dirAttr === "rtl";
}

function _focusButtonGroupOnKeydown(
  ev: KeyboardEvent,
  selector: string,
  onEscape?: () => void,
): void {
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  if (ev.key === "Escape" && onEscape) {
    ev.preventDefault();
    onEscape();
    return;
  }
  const container = ev.currentTarget as HTMLElement;
  const current = (ev.target as Element).closest<HTMLButtonElement>(selector);
  if (!current) return;
  const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(selector));
  if (buttons.length < 2) return;
  handleRovingTabKeydown(ev, buttons, current, (nextBtn) => nextBtn.focus(), "horizontal");
}

function _findCalendarTargetButton(
  key: string,
  buttons: readonly HTMLButtonElement[],
  curIdx: number,
  rtl: boolean,
): HTMLButtonElement | null {
  const nextHorizKey = rtl ? "ArrowLeft" : "ArrowRight";
  const prevHorizKey = rtl ? "ArrowRight" : "ArrowLeft";
  if (key === "Home") return buttons[0];
  if (key === "End") return buttons[buttons.length - 1];
  if (key === nextHorizKey) return buttons[Math.min(buttons.length - 1, curIdx + 1)];
  if (key === prevHorizKey) return buttons[Math.max(0, curIdx - 1)];
  if (key === "ArrowDown") {
    const curSlot = Number(buttons[curIdx].dataset.calSlot);
    return (
      buttons.find((btn) => Number(btn.dataset.calSlot) >= curSlot + 7) ??
      buttons[buttons.length - 1]
    );
  }
  if (key === "ArrowUp") {
    const curSlot = Number(buttons[curIdx].dataset.calSlot);
    for (let i = curIdx - 1; i >= 0; i -= 1) {
      if (Number(buttons[i].dataset.calSlot) <= curSlot - 7) {
        return buttons[i];
      }
    }
    return buttons[0];
  }
  return null;
}

function _onCalendarGridKeydown(
  ev: KeyboardEvent,
  selectedDateKey: string | null,
  onToggleDay: (dateKey: string) => void,
  onShiftCalendarMonth: (delta: number) => void,
): void {
  if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
  if (ev.key === "Escape" && selectedDateKey) {
    ev.preventDefault();
    onToggleDay(selectedDateKey);
    return;
  }
  if (ev.key === "PageUp") {
    ev.preventDefault();
    onShiftCalendarMonth(-1);
    return;
  }
  if (ev.key === "PageDown") {
    ev.preventDefault();
    onShiftCalendarMonth(1);
    return;
  }
  const grid = ev.currentTarget as HTMLElement;
  const buttons = Array.from(grid.querySelectorAll<HTMLButtonElement>("button[data-cal-day]"));
  const current = (ev.target as Element).closest<HTMLButtonElement>("button[data-cal-day]");
  const curIdx = current ? buttons.indexOf(current) : -1;
  if (curIdx < 0) return;
  const currentBtn = buttons[curIdx];
  const nextBtn = _findCalendarTargetButton(ev.key, buttons, curIdx, _isRtlElement(grid));
  if (!nextBtn) return;
  ev.preventDefault();
  if (nextBtn !== currentBtn) {
    currentBtn.tabIndex = -1;
    nextBtn.tabIndex = 0;
    nextBtn.focus();
  }
}

export interface PhaseProgressProps {
  model: MacroTimelineModel;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  selectedPhaseFilter: string | null;
  onTogglePhase: (phase: string) => void;
}

export function renderPhaseProgress(props: PhaseProgressProps): TemplateResult | typeof nothing {
  const { model, labels: L } = props;
  const validSegments = model.segments.filter(
    (seg) => typeof seg.widthPct === "number" && Number.isFinite(seg.widthPct) && seg.widthPct > 0,
  );
  if (!validSegments.length) return nothing;
  const daysUnit = L.days_unit;
  const selectedPhase = props.selectedPhaseFilter || null;

  return html`
    <div class="jr-phase-progress" data-macro-timeline="true">
      <div
        class="jr-macro-bar"
        role="group"
        aria-label=${L.timeline_bar_heading || nothing}
        @keydown=${(ev: KeyboardEvent) =>
          _focusButtonGroupOnKeydown(
            ev,
            "button.jr-macro-seg:not(:disabled)",
            selectedPhase ? () => props.onTogglePhase(selectedPhase) : undefined,
          )}
      >
        ${validSegments.map((seg) => {
          const isSelected = selectedPhase !== null && selectedPhase === seg.phase;
          const isDimmed = selectedPhase !== null && !isSelected;
          const widthPct = Math.min(100, seg.widthPct);
          const color = _sanitizeCssColor(seg.color);
          const phaseText = seg.phaseLabel.trim() || seg.phase.trim();
          const durationText =
            typeof seg.durationDays === "number" &&
            Number.isFinite(seg.durationDays) &&
            seg.durationDays > 0
              ? `${Math.max(1, Math.round(seg.durationDays))} ${daysUnit}`
              : "";
          const segTitle = [phaseText, durationText].filter(Boolean).join(" · ");
          const segCls = [
            "jr-macro-seg",
            isSelected ? "is-selected" : "",
            isDimmed ? "is-dimmed" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return html`
            <button
              type="button"
              class=${segCls}
              style="width:${widthPct.toFixed(2)}%;background:${color}"
              data-macro-phase=${seg.phase}
              aria-pressed=${isSelected ? "true" : "false"}
              aria-label=${segTitle || nothing}
              title=${segTitle || nothing}
              @click=${() => props.onTogglePhase(seg.phase)}
            ></button>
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

function _renderCalendarCell(
  cell: CalendarCell,
  slot: number,
  rovingTargetDateKey: string | null,
  props: CalendarDrawerProps,
): TemplateResult {
  if (!cell.dateKey || cell.dayNum === null) {
    return html`<div
      class="jr-cal-cell"
      role="gridcell"
      aria-disabled="true"
      style="box-sizing:border-box"
    ></div>`;
  }
  const { lang, labels: L } = props;
  const dateKey = cell.dateKey;
  const b = cell.bucket;
  const selected = Boolean(b) && props.selectedDateKey === dateKey;
  const cls = [
    "jr-cal-cell",
    cell.inRunRange ? "is-in-run" : "",
    b ? "has-activity" : "",
    selected ? "is-selected" : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (!b) {
    // Non-activity days stay plain gridcells rather than disabled buttons with toggle semantics.
    return html`
      <div
        class=${cls}
        role="gridcell"
        aria-disabled="true"
        style="box-sizing:border-box"
        data-cal-day=${dateKey}
        aria-label=${formatShortDate(dateKey, lang)}
      >
        <span>${cell.dayNum}</span>
      </div>
    `;
  }

  const runDay = _safeNonNegativeInt(b.runDay);
  const photoCount = _safeNonNegativeInt(b.photoCount);
  const noteCount = _safeNonNegativeInt(b.noteCount);
  const ariaParts = [formatShortDate(dateKey, lang)];
  if (runDay > 0) {
    ariaParts.push(`${L.day_prefix} ${runDay}`);
  }
  if (photoCount > 0) {
    ariaParts.push(L.day_photos_count.replaceAll("{count}", String(photoCount)));
  }
  if (noteCount > 0) {
    ariaParts.push(L.day_notes_count.replaceAll("{count}", String(noteCount)));
  }
  if (b.hasMilestone) {
    ariaParts.push(L.calendar_legend_milestone);
  }
  const hasDots = photoCount > 0 || noteCount > 0 || b.hasMilestone;

  return html`
    <div role="gridcell" aria-selected=${selected ? "true" : "false"} style="display:grid">
      <button
        type="button"
        class=${cls}
        data-cal-day=${dateKey}
        data-cal-slot=${String(slot)}
        tabindex=${rovingTargetDateKey === dateKey ? "0" : "-1"}
        aria-label=${ariaParts.join(" · ")}
        aria-pressed=${selected ? "true" : "false"}
        @click=${() => props.onToggleDay(dateKey)}
      >
        <span>${cell.dayNum}</span>
        ${
          hasDots
            ? html`
              <span class="jr-day-dots" aria-hidden="true">
                ${photoCount > 0 ? html`<span class="jr-mini-dot is-photo"></span>` : nothing}
                ${noteCount > 0 ? html`<span class="jr-mini-dot is-note"></span>` : nothing}
                ${b.hasMilestone ? html`<span class="jr-mini-dot is-milestone"></span>` : nothing}
              </span>
            `
            : nothing
        }
      </button>
    </div>
  `;
}

export function renderCalendarDrawer(props: CalendarDrawerProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const { model, lang, labels: L } = props;
  // Must stay Monday-first to match buildCalendarMonthGrid() column alignment.
  const weekdays = L.weekdays_short
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const monthLabel = formatCalendarMonthLabel(props.calendarYear, props.calendarMonth0, lang);
  const hasMonthLabel = Boolean(monthLabel && monthLabel !== "—");
  const calCells = buildCalendarMonthGrid(
    props.calendarYear,
    props.calendarMonth0,
    model.daysByDate,
    model.startDateKey,
    model.endDateKey,
  );
  const weeks: CalendarCell[][] = [];
  for (let i = 0; i < calCells.length; i += 7) {
    weeks.push(calCells.slice(i, i + 7));
  }
  const activeDateKeys = calCells
    .filter((cell): cell is CalendarCell & { dateKey: string } =>
      Boolean(cell.dateKey && cell.bucket),
    )
    .map((cell) => cell.dateKey);
  const rovingTargetDateKey =
    props.selectedDateKey && activeDateKeys.includes(props.selectedDateKey)
      ? props.selectedDateKey
      : (activeDateKeys[0] ?? null);

  return html`
    <div
      id="jr-calendar-drawer"
      class="jr-cal-wrap"
      role="region"
      aria-label=${L.calendar_toggle || nothing}
      data-calendar-grid="true"
    >
      <div class="jr-cal-nav">
        <button
          type="button"
          class="kc-icon-btn jr-cal-nav-btn"
          data-cal-prev="true"
          aria-label=${L.prev_month || nothing}
          title=${L.prev_month || nothing}
          @click=${() => props.onShiftCalendarMonth(-1)}
        >
          <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
        </button>
        <span
          id="jr-cal-month-title"
          class="jr-cal-month-title"
          aria-live="polite"
          aria-atomic="true"
        >
          ${monthLabel}
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-cal-nav-btn"
          data-cal-next="true"
          aria-label=${L.next_month || nothing}
          title=${L.next_month || nothing}
          @click=${() => props.onShiftCalendarMonth(1)}
        >
          <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
        </button>
      </div>
      <div
        class="jr-cal-grid"
        role="grid"
        aria-labelledby=${hasMonthLabel ? "jr-cal-month-title" : nothing}
        aria-label=${hasMonthLabel ? nothing : L.calendar_toggle || nothing}
        @keydown=${(ev: KeyboardEvent) =>
          _onCalendarGridKeydown(
            ev,
            props.selectedDateKey,
            props.onToggleDay,
            props.onShiftCalendarMonth,
          )}
      >
        ${
          weekdays.length > 0
            ? html`
              <div role="row" style=${_CALENDAR_ROW_STYLE}>
                ${weekdays.map((wd) => html`<div class="jr-cal-wd" role="columnheader">${wd}</div>`)}
              </div>
            `
            : nothing
        }
        ${weeks.map(
          (week, weekIdx) => html`
            <div role="row" style=${_CALENDAR_ROW_STYLE}>
              ${week.map((cell, dayIdx) =>
                _renderCalendarCell(cell, weekIdx * 7 + dayIdx, rovingTargetDateKey, props),
              )}
            </div>
          `,
        )}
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
  bucket: GrowDayBucket | null | undefined;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClearDayFilter: () => void;
}

export function renderDaySummary(props: DaySummaryProps): TemplateResult | typeof nothing {
  const { bucket, lang, labels: L } = props;
  if (!bucket) return nothing;
  const isDe = isGermanLang(lang);
  const c = bucket.climateSummary;
  const tempSuffix = isDe ? "\u00a0°C" : " °C";
  const rhSuffix = isDe ? `\u00a0% ${L.rh_unit}` : `% ${L.rh_unit}`;
  const vpdSuffix = isDe ? "\u00a0kPa" : " kPa";
  const tempStr = c ? formatRangeStat(c.tempMin, c.tempAvg, c.tempMax, 1, tempSuffix, lang) : null;
  const rhStr = c ? formatRangeStat(c.rhMin, c.rhAvg, c.rhMax, 0, rhSuffix, lang) : null;
  const vpdStr = c ? formatRangeStat(c.vpdMin, c.vpdAvg, c.vpdMax, 2, vpdSuffix, lang) : null;
  const runDay = _safeNonNegativeInt(bucket.runDay);
  const dayLabel = runDay > 0 ? `${L.day_prefix} ${runDay}` : "";
  const shortDate = formatShortDate(bucket.dateKey, lang).trim();
  const phaseLabel = bucket.phaseLabel.trim();
  const summaryHeading = [dayLabel, shortDate, phaseLabel].filter(Boolean).join(" · ");
  const photoCount = _safeNonNegativeInt(bucket.photoCount);
  const noteCount = _safeNonNegativeInt(bucket.noteCount);

  return html`
    <div
      class="jr-day-summary"
      role="region"
      aria-label=${summaryHeading || L.day_climate_label}
      data-day-summary="true"
    >
      <div class="jr-day-summary-head">
        <div class="jr-day-summary-title">
          <ha-icon icon="mdi:calendar-today" aria-hidden="true"></ha-icon>
          <span>${summaryHeading}</span>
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
          <strong>${L.day_photos_count.replaceAll("{count}", String(photoCount))}</strong>
          ·
          <strong>${L.day_notes_count.replaceAll("{count}", String(noteCount))}</strong>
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
  if (!Number.isFinite(props.shown) || !Number.isFinite(props.total)) return nothing;
  const shown = Math.max(0, Math.trunc(props.shown));
  const total = Math.max(0, Math.trunc(props.total));
  if (total <= shown) return nothing;
  const L = props.labels;
  return html`
    <div class="jr-pagination" data-journal-pagination="true">
      <span class="jr-pagination-info kc-tabular" aria-live="polite" aria-atomic="true">
        ${L.showing_count.replaceAll("{shown}", String(shown)).replaceAll("{total}", String(total))}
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

export interface PhotoGallerySnapshotEntry {
  readonly snap: JournalSnapshotItem;
  readonly globalIndex: number;
}

export interface PhotoGalleryProps {
  run: JournalRunSummary;
  cameras: readonly JournalCameraMeta[];
  selectedCameraId: string | null;
  timelapseEnabled?: boolean;
  snapshots: readonly PhotoGallerySnapshotEntry[];
  totalMatchingCount: number;
  totalSnapshotCount: number;
  hasActiveFilters: boolean;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  lang?: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onSelectCamera: (cameraId: string | null) => void;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenCameraTimelapse: (run: JournalRunSummary, camera: JournalCameraMeta) => void;
  onOpenSnapshot: (globalIndex: number) => void;
  onClearFilters: () => void;
  onLoadMore: () => void;
  onShowAll: () => void;
  onImageError: (path: string | null | undefined) => void;
}

function _renderCameraTabs(
  cameras: readonly JournalCameraMeta[],
  activeCameraId: string | null,
  totalSnapshotCount: number,
  labels: Readonly<Record<JournalCardI18nKey, string>>,
  onSelectCamera: (cameraId: string | null) => void,
): TemplateResult {
  const allCls = ["kc-btn-secondary", "jr-cam-tab", activeCameraId === null ? "is-active" : ""]
    .filter(Boolean)
    .join(" ");
  return html`
    <div
      class="jr-camera-tabs"
      role="group"
      aria-label=${labels.camera_filter_label || nothing}
      data-camera-tabs="true"
      @keydown=${(ev: KeyboardEvent) =>
        _focusButtonGroupOnKeydown(
          ev,
          "button.jr-cam-tab:not(:disabled)",
          activeCameraId !== null ? () => onSelectCamera(null) : undefined,
        )}
    >
      <button
        type="button"
        class=${allCls}
        data-camera-tab="all"
        aria-pressed=${activeCameraId === null ? "true" : "false"}
        @click=${() => onSelectCamera(null)}
      >
        <span>${labels.camera_all_tab}</span>
        <span class="jr-tab-count kc-tabular">${totalSnapshotCount}</span>
      </button>
      ${cameras.map((cam) => {
        const isCamActive = activeCameraId === cam.entity_id;
        const camCount = _safeNonNegativeInt(cam.snapshot_count);
        const camCls = ["kc-btn-secondary", "jr-cam-tab", isCamActive ? "is-active" : ""]
          .filter(Boolean)
          .join(" ");
        return html`
          <button
            type="button"
            class=${camCls}
            data-camera-tab=${cam.entity_id}
            aria-pressed=${isCamActive ? "true" : "false"}
            @click=${() => onSelectCamera(cam.entity_id)}
          >
            <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
            <span>${cam.label.trim() || cam.entity_id}</span>
            ${camCount > 0 ? html`<span class="jr-tab-count kc-tabular">${camCount}</span>` : nothing}
          </button>
        `;
      })}
    </div>
  `;
}

function _renderGalleryHeader(opts: {
  run: JournalRunSummary;
  activeCamera: JournalCameraMeta | null;
  playUrl: string | null;
  showNeedsPhotos: boolean;
  isFiltered: boolean;
  matchingCount: number;
  totalSnapshotCount: number;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onOpenTimelapse: (run: JournalRunSummary) => void;
  onOpenCameraTimelapse: (run: JournalRunSummary, camera: JournalCameraMeta) => void;
}): TemplateResult {
  const { run, activeCamera, playUrl, showNeedsPhotos, isFiltered, labels: L } = opts;
  return html`
    <div class="jr-gallery-head">
      <div class="jr-gallery-head-left">
        ${
          isFiltered
            ? html`
              <span class="jr-gallery-count kc-tabular">
                ${opts.matchingCount} / ${opts.totalSnapshotCount} ${L.photos_unit}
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
                  opts.onOpenCameraTimelapse(run, activeCamera);
                } else {
                  opts.onOpenTimelapse(run);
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
  `;
}

function _renderPhotoCard(
  entry: PhotoGallerySnapshotEntry,
  props: PhotoGalleryProps,
  multiCamera: boolean,
): TemplateResult {
  const { snap, globalIndex } = entry;
  const L = props.labels;
  // data-media-path lets MediaLoaderController lazy-hydrate mediaUrls for safe same-origin paths.
  const rawImagePath = typeof snap.image_url === "string" ? snap.image_url.trim() : "";
  const hasImagePath = rawImagePath.length > 0;
  const safeImagePath = hasImagePath && _isSafeMediaPath(rawImagePath) ? rawImagePath : null;
  const rawSrc =
    safeImagePath && Object.hasOwn(props.mediaUrls, safeImagePath)
      ? props.mediaUrls[safeImagePath]
      : null;
  const trimmedSrc = typeof rawSrc === "string" ? rawSrc.trim() : "";
  const safeSrc = trimmedSrc ? _resolveSafeMediaSrc(trimmedSrc) : null;
  const invalidPath = hasImagePath && !safeImagePath;
  const invalidSrc = trimmedSrc.length > 0 && !safeSrc;
  const failed = Boolean(props.isMediaFailed?.(snap.image_url)) || invalidPath || invalidSrc;
  const src = !failed ? safeSrc : null;

  const climate = formatClimateContext(snap, props.lang ?? "en", L.rh_unit);
  const runDay = _safeNonNegativeInt(snap.run_day);
  const runDayText = runDay > 0 ? `${L.day_prefix} ${runDay}` : "";
  const phaseLabel = snap.phase_label.trim();
  const cameraLabel = snap.camera_label?.trim() || "";
  const noteText = snap.note?.trim() || "";

  return html`
    <button
      type="button"
      class="jr-photo-card"
      data-snap-idx=${String(globalIndex)}
      data-media-path=${safeImagePath || nothing}
      @click=${() => props.onOpenSnapshot(globalIndex)}
    >
      <span class="jr-photo-media">
        ${
          src
            ? html`<img
              class="jr-photo-img"
              src=${src}
              alt=""
              decoding="async"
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
                      title=${L.filter_starred || nothing}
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
                      title=${L.excluded_from_timelapse_badge || nothing}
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
          ${
            runDayText || phaseLabel
              ? html`${runDayText ? html`<strong>${runDayText}</strong>` : nothing}${runDayText && phaseLabel ? " · " : ""}${phaseLabel}`
              : L.open_photo
          }
        </span>
        ${snap.starred ? html`<span class="kc-sr-only"> · ${L.filter_starred}</span>` : nothing}
        ${
          snap.exclude_from_timelapse
            ? html`<span class="kc-sr-only"> · ${L.excluded_from_timelapse_badge}</span>`
            : nothing
        }
        ${
          multiCamera && cameraLabel
            ? html`<span class="jr-photo-cam-label" data-snap-camera-label="true">
              ${cameraLabel}
            </span>`
            : nothing
        }
        ${
          noteText
            ? html`<span class="jr-photo-caption" data-snap-caption="true">${noteText}</span>`
            : nothing
        }
        ${climate ? html`<span class="jr-photo-climate kc-tabular">${climate}</span>` : nothing}
      </span>
    </button>
  `;
}

export function renderPhotoGallery(props: PhotoGalleryProps): TemplateResult {
  const { run, cameras, snapshots, labels: L } = props;
  const matchingCount = _safeNonNegativeInt(props.totalMatchingCount);
  const totalSnapshotCount = _safeNonNegativeInt(props.totalSnapshotCount);
  const isFiltered = matchingCount !== totalSnapshotCount;
  const timelapseEnabled = props.timelapseEnabled !== false;
  const multiCamera = cameras.length >= 2;
  const activeCamera =
    multiCamera && props.selectedCameraId
      ? (cameras.find((c) => c.entity_id === props.selectedCameraId) ?? null)
      : null;
  const playUrl = activeCamera
    ? _resolveSafeTimelapseUrl(
        activeCamera.timelapse_url,
        activeCamera.timelapse_generate_url,
        timelapseEnabled,
      )
    : _resolveSafeTimelapseUrl(run.timelapse_url, run.timelapse_generate_url, timelapseEnabled);
  const activeSnapCount = _safeNonNegativeInt(
    activeCamera ? activeCamera.snapshot_count : run.snapshot_count,
  );
  const showNeedsPhotos = !playUrl && timelapseEnabled && activeSnapCount >= 1;
  const showHeader = Boolean(playUrl) || showNeedsPhotos || isFiltered;

  return html`
    <div class="jr-gallery-wrap" data-photo-gallery="true">
      ${
        multiCamera
          ? _renderCameraTabs(
              cameras,
              activeCamera?.entity_id ?? null,
              totalSnapshotCount,
              L,
              props.onSelectCamera,
            )
          : nothing
      }

      ${
        showHeader
          ? _renderGalleryHeader({
              run,
              activeCamera,
              playUrl,
              showNeedsPhotos,
              isFiltered,
              matchingCount,
              totalSnapshotCount,
              labels: L,
              onOpenTimelapse: props.onOpenTimelapse,
              onOpenCameraTimelapse: props.onOpenCameraTimelapse,
            })
          : nothing
      }

      ${
        snapshots.length
          ? html`
            <div class="jr-photo-grid">
              ${snapshots.map((entry) => _renderPhotoCard(entry, props, multiCamera))}
            </div>
            ${renderPaginationFooter({
              shown: snapshots.length,
              total: matchingCount,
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
