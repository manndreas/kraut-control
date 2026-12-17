/**
 * Grow Journal & Interactive Timeline Card (`custom:kraut-control-journal-card`).
 *
 * UI 2.0 (P6b — W-21, W-22, W-23, W-24, W-25, W-27, W-29, W-30, W-49, W-57):
 * - Container-query responsive wide subview layout (`>= 680 px`) & mobile stack
 * - Run switcher with inline "Edit run" metadata panel (name, cultivar, breeder,
 *   genetics, plant count, substrate, dry yield -> computed g/kWh)
 * - Visible Genetics badge (`Photoperiod` / `Autoflower`)
 * - Collapsed "+ New entry" composer with optional backdating (active & archived runs)
 * - Inline Edit & Delete with confirmation for journal entries
 * - Direct "Snapshot now" button (honoring Invariant #4 flowering dark guard + tooltip)
 *   and Snapshot delete in both Lightbox and timeline rows
 * - Two-level interactive Grow Timeline: color-segmented Macro Phase Bar with activity
 *   markers + clickable Day Strip & collapsible Monthly Calendar + Daily Summary card
 * - Bundled Export bar (`MD` · `JSON` · `ZIP`) with run/all scope & authenticated Blob ZIP
 */

import { css, html, LitElement, nothing, type TemplateResult } from "lit";

import "../components/tooltip.ts";
import { extractHaErrorMessage } from "../errors.ts";
import {
  buildCalendarMonthGrid,
  buildMacroTimeline,
  datetimeLocalToIso,
  formatCalendarMonthLabel,
  formatShortDate,
  isoToDatetimeLocal,
  toLocalDateKey,
  type GrowDayBucket,
  type MacroTimelineModel,
} from "../journal_timeline.ts";
import { defineElementOnce, registerCustomCard } from "../registry.ts";
import { downloadGrowReport, downloadGrowZip } from "../report_download.ts";
import {
  KC_ALERT_STYLES,
  KC_DIVIDER_LIST_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../styles/tokens.ts";
import { showToast } from "../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  ReportFormat,
} from "../types.ts";

export interface JournalCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  show_header?: boolean;
  language?: string;
}

export type TimelineFilter = "all" | "journal" | "phase" | "snapshot";
export type PhotoAttachMode = "none" | "capture" | "latest";
export type ExportScope = "run" | "all";

interface LightboxMedia {
  path: string;
  filePath: string | null;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
}

interface RunMetadataDraft {
  runName: string;
  cultivar: string;
  breeder: string;
  geneticsType: string;
  plantCount: string;
  substrateNote: string;
  dryYieldGrams: string;
}

interface EntryEditDraft {
  entryId: string;
  category: string;
  text: string;
  timestampLocal: string;
}

export const MAX_CONCURRENT_MEDIA_FETCHES = 4;
export const MAX_CACHED_OBJECT_URLS = 64;

const _SIGNED_URL_TTL_SECONDS = 300;
const _SIGNED_URL_REFRESH_BUFFER_MS = 20_000;

const _CAT_COLORS: Readonly<Record<string, string>> = {
  note: "#607d8b",
  watering_feeding: "#039be5",
  training: "#8e24aa",
  defoliation: "#43a047",
  transplant: "#8d6e63",
  ipm: "#fb8c00",
  milestone: "#fbc02d",
};

/** Format an ISO timestamp concisely in the user's locale (e.g. ``14.12., 18:30``). */
export function formatJournalTimestamp(
  iso: string | null | undefined,
  lang: string,
): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso.slice(0, 16).replace("T", " ");
  try {
    return new Intl.DateTimeFormat(lang || "en", {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

/** Build a compact climate-context summary string (``24.5 °C · 62% RH · 1.05 kPa``). */
export function formatClimateContext(item: {
  canopy_temp_c?: number | null;
  canopy_rh_pct?: number | null;
  leaf_vpd_kpa?: number | null;
}): string {
  const parts: string[] = [];
  if (typeof item.canopy_temp_c === "number" && Number.isFinite(item.canopy_temp_c)) {
    parts.push(`${item.canopy_temp_c.toFixed(1)} °C`);
  }
  if (typeof item.canopy_rh_pct === "number" && Number.isFinite(item.canopy_rh_pct)) {
    parts.push(`${Math.round(item.canopy_rh_pct)}% RH`);
  }
  if (typeof item.leaf_vpd_kpa === "number" && Number.isFinite(item.leaf_vpd_kpa)) {
    parts.push(`${item.leaf_vpd_kpa.toFixed(2)} kPa`);
  }
  return parts.join(" · ");
}

function formatRangeStat(
  min: number | null,
  avg: number | null,
  max: number | null,
  decimals: number,
  unit: string,
): string | null {
  if (avg === null) return null;
  const fmt = (v: number) => (decimals === 0 ? String(Math.round(v)) : v.toFixed(decimals));
  if (min !== null && max !== null && fmt(min) !== fmt(max)) {
    return `${fmt(min)}–${fmt(max)}${unit} (Ø ${fmt(avg)}${unit})`;
  }
  return `${fmt(avg)}${unit}`;
}

export class KrautControlJournalCard extends LitElement {
  static override styles = [
    KC_TOKENS,
    KC_SELECT_STYLES,
    KC_DIVIDER_LIST_STYLES,
    KC_ALERT_STYLES,
    css`
      ha-card {
        container-type: inline-size;
        padding: 14px 16px;
        color: var(--primary-text-color);
        background: var(--kc-surface-card);
      }
      ha-icon {
        --mdc-icon-size: 16px;
        flex-shrink: 0;
      }
      .jr-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-bottom: 10px;
        padding-bottom: 8px;
        border-bottom: 1px solid var(--kc-divider);
      }
      .jr-title {
        font-size: var(--kc-card-title-size, 1rem);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-toolbar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 10px;
      }
      .jr-run-controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        flex: 1 1 280px;
        min-width: 0;
      }
      .jr-select {
        flex: 1 1 200px;
        min-width: 0;
        font-weight: 600;
      }
      .jr-actions-right {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .jr-dl-group {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px;
      }
      .jr-chip-btn {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-subtle);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 5px 11px;
        min-height: 34px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: border-color 0.14s ease, color 0.14s ease, background-color 0.14s ease;
      }
      .jr-chip-btn:hover:not(:disabled) {
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-chip-btn.is-active {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-chip-btn.is-primary {
        background: var(--primary-color, #03a9f4);
        border-color: var(--primary-color, #03a9f4);
        color: var(--text-primary-color, #fff);
      }
      .jr-chip-btn.is-primary:hover:not(:disabled) {
        color: var(--text-primary-color, #fff);
        filter: brightness(1.06);
      }
      .jr-chip-btn.is-danger {
        color: var(--error-color, #d9534f);
        border-color: color-mix(in srgb, var(--error-color, #d9534f) 45%, transparent);
        background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
      }
      .jr-chip-btn.is-danger:hover:not(:disabled) {
        background: var(--error-color, #d9534f);
        color: #fff;
      }
      .jr-chip-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .jr-icon-btn {
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        border-radius: 50%;
        width: 32px;
        height: 32px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .jr-icon-btn:hover:not(:disabled) {
        background: var(--kc-hover-bg);
        color: var(--primary-text-color);
      }
      .jr-icon-btn.is-danger:hover:not(:disabled) {
        color: var(--error-color, #d9534f);
        background: color-mix(in srgb, var(--error-color, #d9534f) 12%, transparent);
      }
      .jr-icon-btn:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }
      .jr-kpis {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
      }
      .jr-kpi {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 9px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        border: 1px solid var(--kc-divider);
        font-variant-numeric: tabular-nums;
      }
      .jr-kpi ha-icon {
        --mdc-icon-size: 14px;
      }
      .jr-kpi.is-active-run {
        color: var(--success-color, #2e7d32);
        border-color: color-mix(in srgb, var(--success-color, #2e7d32) 45%, transparent);
        background: color-mix(in srgb, var(--success-color, #2e7d32) 10%, transparent);
      }
      .jr-kpi.is-genetics {
        color: var(--primary-text-color);
        border-color: color-mix(in srgb, #10b981 38%, transparent);
        background: color-mix(in srgb, #10b981 11%, transparent);
      }
      .jr-kpi.is-genetics.is-auto {
        border-color: color-mix(in srgb, #8b5cf6 42%, transparent);
        background: color-mix(in srgb, #8b5cf6 12%, transparent);
      }
      .jr-kpi.is-efficiency {
        color: var(--success-color, #2e7d32);
        border-color: color-mix(in srgb, #22c55e 45%, transparent);
        background: color-mix(in srgb, #22c55e 12%, transparent);
      }
      .jr-meta-line {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 12px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        margin-bottom: 10px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: var(--kc-surface-subtle);
      }
      .jr-meta-item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .jr-meta-item strong {
        color: var(--primary-text-color);
        font-weight: 600;
      }
      .jr-panel {
        padding: 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        margin-bottom: 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .jr-panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: var(--kc-font-s);
        font-weight: 600;
        color: var(--primary-text-color);
      }
      .jr-form-grid {
        display: grid;
        grid-template-columns: 1fr;
        gap: 8px 12px;
      }
      .jr-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .jr-field label {
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-input {
        width: 100%;
        box-sizing: border-box;
        min-height: 38px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
      }
      .jr-field-hint {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
      }
      .jr-cat-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .jr-cat-pill {
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--secondary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 4px 10px;
        min-height: 30px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .jr-cat-pill.is-selected {
        color: var(--primary-text-color);
        border-color: var(--cat-color, var(--primary-color, #03a9f4));
        background: color-mix(
          in srgb,
          var(--cat-color, var(--primary-color, #03a9f4)) 16%,
          transparent
        );
      }
      .jr-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--cat-color, var(--primary-color, #03a9f4));
        display: inline-block;
        flex-shrink: 0;
      }
      .jr-textarea {
        width: 100%;
        box-sizing: border-box;
        min-height: 62px;
        max-height: 180px;
        resize: vertical;
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border: 1px solid var(--kc-border-strong);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-s);
        line-height: 1.45;
      }
      .jr-composer-foot {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .jr-photo-opts {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
      }
      .jr-form-btns {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-left: auto;
      }
      .jr-guard-note {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        padding: 4px 9px;
        border-radius: var(--kc-radius-s);
        background: color-mix(in srgb, var(--warning-color, #ff9800) 12%, transparent);
        border: 1px solid color-mix(in srgb, var(--warning-color, #ff9800) 40%, transparent);
      }
      .jr-submit-btn {
        border: none;
        background: var(--primary-color, #03a9f4);
        color: var(--text-primary-color, #fff);
        border-radius: var(--kc-radius-pill);
        padding: 7px 15px;
        min-height: 36px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .jr-submit-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }
      .jr-feedback {
        font-size: var(--kc-font-xs);
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: var(--kc-surface-subtle);
        color: var(--secondary-text-color);
        margin-bottom: 10px;
      }
      .jr-feedback.is-ok {
        color: var(--success-color, #2e7d32);
      }
      .jr-feedback.is-warn {
        color: var(--warning-color, #e65100);
      }
      .jr-feedback.is-error {
        color: var(--error-color, #d9534f);
      }

      /* Two-level interactive Grow Timeline (W-27 / W-30) */
      .jr-macro-wrap {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
      }
      .jr-macro-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-macro-head-left {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-macro-bar-wrap {
        position: relative;
        padding-bottom: 16px;
      }
      .jr-macro-bar {
        display: flex;
        width: 100%;
        height: 28px;
        border-radius: 8px;
        overflow: hidden;
        background: var(--kc-divider);
        gap: 2px;
      }
      .jr-macro-seg {
        border: none;
        padding: 0 6px;
        height: 100%;
        color: #fff;
        font-family: inherit;
        font-size: 0.75rem;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        text-shadow: 0 1px 2px rgba(0, 0, 0, 0.35);
        transition: filter 0.14s ease, opacity 0.14s ease;
      }
      .jr-macro-seg:hover {
        filter: brightness(1.08);
      }
      .jr-macro-seg.is-dimmed {
        opacity: 0.38;
      }
      .jr-macro-seg.is-selected {
        box-shadow: inset 0 0 0 2px #fff;
      }
      .jr-macro-markers {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 14px;
      }
      .jr-marker-btn {
        position: absolute;
        top: 1px;
        transform: translateX(-50%);
        width: 12px;
        height: 12px;
        padding: 0;
        border-radius: 50%;
        border: 2px solid var(--kc-surface-card);
        background: var(--primary-color, #03a9f4);
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .jr-marker-btn:hover,
      .jr-marker-btn.is-selected {
        transform: translateX(-50%) scale(1.3);
        z-index: 2;
      }
      .jr-marker-btn.is-photo {
        background: #14b8a6;
      }
      .jr-marker-btn.is-milestone {
        background: #f59e0b;
        width: 14px;
        height: 14px;
        top: 0;
      }
      .jr-macro-legend {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 6px;
      }
      .jr-phase-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-card);
        color: var(--secondary-text-color);
        border-radius: var(--kc-radius-pill);
        padding: 2px 8px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
      }
      .jr-phase-pill.is-selected {
        color: var(--primary-text-color);
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-day-strip {
        display: flex;
        gap: 6px;
        overflow-x: auto;
        padding: 8px 0 2px;
        scrollbar-width: thin;
      }
      .jr-day-chip {
        flex: 0 0 auto;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        border-radius: var(--kc-radius-s);
        padding: 4px 9px;
        font-family: inherit;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-variant-numeric: tabular-nums;
      }
      .jr-day-chip:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-day-chip.is-selected {
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 16%, transparent);
        border-color: var(--primary-color, #03a9f4);
        color: var(--primary-color, #03a9f4);
      }
      .jr-day-dots {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      .jr-mini-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        display: inline-block;
      }
      .jr-mini-dot.is-photo {
        background: #14b8a6;
      }
      .jr-mini-dot.is-note {
        background: #03a9f4;
      }
      .jr-mini-dot.is-milestone {
        background: #f59e0b;
      }

      /* Collapsible Monthly Calendar (W-30) */
      .jr-cal-wrap {
        margin-top: 10px;
        padding-top: 10px;
        border-top: 1px solid var(--kc-divider);
      }
      .jr-cal-nav {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 6px;
        font-size: var(--kc-font-s);
        font-weight: 600;
      }
      .jr-cal-grid {
        display: grid;
        grid-template-columns: repeat(7, 1fr);
        gap: 4px;
      }
      .jr-cal-wd {
        text-align: center;
        font-size: var(--kc-font-xs);
        font-weight: 600;
        color: var(--secondary-text-color);
        padding: 2px 0;
      }
      .jr-cal-cell {
        min-height: 36px;
        border-radius: var(--kc-radius-s);
        border: 1px solid transparent;
        background: transparent;
        color: var(--secondary-text-color);
        font-family: inherit;
        font-size: var(--kc-font-xs);
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 2px;
        padding: 3px 2px;
        cursor: default;
        font-variant-numeric: tabular-nums;
      }
      .jr-cal-cell.is-in-run {
        background: var(--kc-surface-card);
        color: var(--primary-text-color);
        border-color: var(--kc-divider);
      }
      .jr-cal-cell.has-activity {
        cursor: pointer;
        font-weight: 700;
      }
      .jr-cal-cell.has-activity:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-cal-cell.is-selected {
        border-color: var(--primary-color, #03a9f4);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 18%, transparent);
        color: var(--primary-color, #03a9f4);
      }

      /* Daily Summary Card (W-30) */
      .jr-day-summary {
        margin-bottom: 12px;
        padding: 10px 12px;
        border-radius: var(--kc-radius-m);
        border: 1px solid color-mix(in srgb, var(--primary-color, #03a9f4) 40%, transparent);
        background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card));
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .jr-day-summary-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
      }
      .jr-day-summary-title {
        font-size: var(--kc-font-s);
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-day-climate-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 8px 16px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .jr-day-climate-grid strong {
        color: var(--primary-text-color);
      }

      /* Gallery & Snapshot strip */
      .jr-gallery-wrap {
        margin-bottom: 12px;
      }
      .jr-subhead {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
        font-size: var(--kc-font-s);
        font-weight: 600;
        color: var(--secondary-text-color);
      }
      .jr-subhead-title {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-subhead-actions {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
      }
      .jr-strip {
        display: flex;
        gap: 8px;
        overflow-x: auto;
        padding-bottom: 4px;
        scrollbar-width: thin;
      }
      .jr-thumb-card {
        flex: 0 0 118px;
        border-radius: 9px;
        overflow: hidden;
        border: 1px solid var(--kc-divider);
        background: var(--kc-surface-subtle);
        cursor: pointer;
        padding: 0;
        text-align: left;
        color: var(--primary-text-color);
      }
      .jr-thumb-card:hover {
        border-color: var(--primary-color, #03a9f4);
      }
      .jr-thumb-img {
        width: 100%;
        height: 80px;
        object-fit: cover;
        display: block;
        background: rgba(127, 127, 127, 0.15);
      }
      .jr-thumb-placeholder {
        width: 100%;
        height: 80px;
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        background: rgba(127, 127, 127, 0.12);
      }
      .jr-thumb-meta {
        padding: 4px 6px;
        font-size: 0.74rem;
        line-height: 1.25;
        color: var(--secondary-text-color);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .jr-run-notes {
        padding: 8px 10px;
        border-radius: var(--kc-radius-s);
        border-left: 3px solid var(--primary-color, #03a9f4);
        background: var(--kc-surface-subtle);
        font-size: var(--kc-font-s);
        margin-bottom: 10px;
        white-space: pre-wrap;
      }
      .jr-filters {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 8px;
      }
      .jr-filter-pills {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 5px;
      }
      .jr-timeline {
        display: flex;
        flex-direction: column;
        gap: 0;
        position: relative;
      }
      .jr-item {
        display: flex;
        gap: 10px;
        padding: 10px 8px 10px 11px;
        border-top: 1px solid var(--kc-divider);
        background: transparent;
        transition: background-color 0.15s ease;
      }
      .jr-item:first-child {
        border-top: none;
      }
      .jr-item:hover {
        background: var(--kc-hover-bg);
      }
      .jr-item.is-phase {
        border-left: 3px solid var(--success-color, #43a047);
      }
      .jr-item.is-journal {
        border-left: 3px solid var(--cat-color, var(--primary-color, #03a9f4));
      }
      .jr-item.is-snapshot {
        border-left: 3px solid #26a69a;
      }
      .jr-item-body {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .jr-item-top {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
      }
      .jr-item-right {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .jr-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 8px;
        border-radius: var(--kc-radius-pill);
        font-size: var(--kc-font-xs);
        font-weight: 600;
        background: var(--kc-surface-subtle);
        border: 1px solid var(--kc-divider);
        color: var(--primary-text-color);
      }
      .jr-badge ha-icon {
        --mdc-icon-size: 14px;
      }
      .jr-item-text {
        font-size: var(--kc-font-m);
        line-height: var(--kc-lh-normal);
        color: var(--primary-text-color);
        white-space: pre-wrap;
        word-break: break-word;
      }
      .jr-climate-line {
        font-size: var(--kc-font-xs);
        color: var(--secondary-text-color);
        font-variant-numeric: tabular-nums;
      }
      .jr-confirm-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-top: 4px;
        padding: 6px 10px;
        border-radius: var(--kc-radius-s);
        background: color-mix(in srgb, var(--error-color, #d9534f) 10%, transparent);
        border: 1px solid color-mix(in srgb, var(--error-color, #d9534f) 38%, transparent);
        font-size: var(--kc-font-xs);
        color: var(--primary-text-color);
      }
      .jr-confirm-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-inline-photo {
        flex: 0 0 76px;
        width: 76px;
        height: 56px;
        border-radius: 7px;
        overflow: hidden;
        border: 1px solid var(--kc-border-strong);
        padding: 0;
        cursor: pointer;
        background: rgba(127, 127, 127, 0.14);
        align-self: center;
      }
      .jr-inline-photo img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .jr-empty {
        padding: 16px 10px;
        text-align: center;
        font-size: var(--kc-font-s);
        color: var(--secondary-text-color);
      }
      .jr-lightbox-backdrop {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: rgba(0, 0, 0, 0.82);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
      }
      .jr-lightbox-dialog {
        max-width: min(920px, 96vw);
        max-height: 92vh;
        background: var(--ha-card-background, #1e1e1e);
        color: var(--primary-text-color, #fff);
        border-radius: 12px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        box-shadow: 0 12px 36px rgba(0, 0, 0, 0.55);
      }
      .jr-lightbox-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding: 10px 14px;
        border-bottom: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
      }
      .jr-lightbox-head-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .jr-lightbox-title {
        font-size: 0.92rem;
        font-weight: 600;
      }
      .jr-lightbox-sub {
        font-size: 0.78rem;
        color: var(--secondary-text-color);
      }
      .jr-lightbox-stage {
        background: #000;
        display: flex;
        align-items: center;
        justify-content: center;
        max-height: 70vh;
        overflow: hidden;
      }
      .jr-lightbox-stage img {
        max-width: 100%;
        max-height: 70vh;
        object-fit: contain;
        display: block;
      }
      .jr-lightbox-nav {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 8px 14px;
        gap: 8px;
      }
      .jr-lightbox-confirm {
        padding: 8px 14px;
        border-top: 1px solid var(--divider-color, rgba(255, 255, 255, 0.15));
      }
      @container (min-width: 680px) {
        .jr-form-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .jr-thumb-card {
          flex: 0 0 140px;
        }
        .jr-thumb-img,
        .jr-thumb-placeholder {
          height: 92px;
        }
        .jr-inline-photo {
          flex: 0 0 92px;
          width: 92px;
          height: 66px;
        }
      }
      button:focus-visible,
      select:focus-visible,
      input:focus-visible,
      textarea:focus-visible {
        outline: var(--kc-focus-ring);
        outline-offset: 2px;
      }
    `,
  ];

  static override properties = {
    _config: { state: true },
    _payload: { state: true },
    _selectedRunId: { state: true },
    _composerOpen: { state: true },
    _category: { state: true },
    _noteText: { state: true },
    _noteTimestamp: { state: true },
    _photoMode: { state: true },
    _filter: { state: true },
    _newestFirst: { state: true },
    _selectedDateKey: { state: true },
    _selectedPhaseFilter: { state: true },
    _calendarOpen: { state: true },
    _calendarYear: { state: true },
    _calendarMonth0: { state: true },
    _exportScope: { state: true },
    _editRunOpen: { state: true },
    _runDraft: { state: true },
    _savingRun: { state: true },
    _editingEntry: { state: true },
    _confirmDeleteEntryId: { state: true },
    _confirmDeleteSnapshotPath: { state: true },
    _confirmLightboxDelete: { state: true },
    _capturingSnapshot: { state: true },
    _submitting: { state: true },
    _downloading: { state: true },
    _feedbackText: { state: true },
    _feedbackKind: { state: true },
    _error: { state: true },
    _mediaUrls: { state: true },
    _lightbox: { state: true },
  };

  static getStubConfig(): JournalCardConfig {
    return { type: "custom:kraut-control-journal-card" };
  }

  private _hass: HomeAssistant | null = null;
  private _loading = false;
  private _fetchSeq = 0;
  private _lastSignature = "";
  private _retryAfterMs = 0;
  private _objectUrls = new Map<string, string>();
  private _mediaExpiry = new Map<string, number>();
  private _retriedPaths = new Set<string>();
  private _fetchQueue: string[] = [];
  private _queuedPaths = new Set<string>();
  private _inFlightPaths = new Set<string>();
  private _mediaGeneration = 0;
  private _visiblePaths = new Set<string>();
  private _intersectionObserver: IntersectionObserver | null = null;
  private _observedElementPaths = new WeakMap<Element, string>();
  private _lightboxTrigger: HTMLElement | null = null;
  private _onKeyDownBound = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._lightbox) {
      ev.preventDefault();
      this._closeLightbox();
    } else if (ev.key === "ArrowLeft" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(-1);
    } else if (ev.key === "ArrowRight" && this._lightbox?.snapshotIndex != null) {
      ev.preventDefault();
      this._stepLightbox(1);
    }
  };

  declare private _config: JournalCardConfig;
  declare private _payload: JournalPayload | null;
  declare private _selectedRunId: string | null;
  declare private _composerOpen: boolean;
  declare private _category: string;
  declare private _noteText: string;
  declare private _noteTimestamp: string;
  declare private _photoMode: PhotoAttachMode;
  declare private _filter: TimelineFilter;
  declare private _newestFirst: boolean;
  declare private _selectedDateKey: string | null;
  declare private _selectedPhaseFilter: string | null;
  declare private _calendarOpen: boolean;
  declare private _calendarYear: number;
  declare private _calendarMonth0: number;
  declare private _exportScope: ExportScope;
  declare private _editRunOpen: boolean;
  declare private _runDraft: RunMetadataDraft | null;
  declare private _savingRun: boolean;
  declare private _editingEntry: EntryEditDraft | null;
  declare private _confirmDeleteEntryId: string | null;
  declare private _confirmDeleteSnapshotPath: string | null;
  declare private _confirmLightboxDelete: boolean;
  declare private _capturingSnapshot: boolean;
  declare private _submitting: boolean;
  declare private _downloading: boolean;
  declare private _feedbackText: string;
  declare private _feedbackKind: "" | "is-ok" | "is-warn" | "is-error";
  declare private _error: string | null;
  declare private _mediaUrls: Record<string, string>;
  declare private _lightbox: LightboxMedia | null;

  constructor() {
    super();
    const now = new Date();
    this._config = {};
    this._payload = null;
    this._selectedRunId = null;
    this._composerOpen = false;
    this._category = "note";
    this._noteText = "";
    this._noteTimestamp = "";
    this._photoMode = "none";
    this._filter = "all";
    this._newestFirst = true;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._calendarOpen = false;
    this._calendarYear = now.getFullYear();
    this._calendarMonth0 = now.getMonth();
    this._exportScope = "run";
    this._editRunOpen = false;
    this._runDraft = null;
    this._savingRun = false;
    this._editingEntry = null;
    this._confirmDeleteEntryId = null;
    this._confirmDeleteSnapshotPath = null;
    this._confirmLightboxDelete = false;
    this._capturingSnapshot = false;
    this._submitting = false;
    this._downloading = false;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._error = null;
    this._mediaUrls = {};
    this._lightbox = null;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", this._onKeyDownBound);
    }
    if (this._payload?.found) {
      void this.updateComplete.then(() => {
        if (this.isConnected) {
          this._observeOrHydrateMedia();
        }
      });
    }
  }

  protected override updated(): void {
    if (this.isConnected && this._payload?.found) {
      this._observeOrHydrateMedia();
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    if (typeof window !== "undefined") {
      window.removeEventListener("keydown", this._onKeyDownBound);
    }
    this._teardownMediaLoader();
  }

  private _teardownMediaLoader(): void {
    this._mediaGeneration += 1;
    this._fetchQueue.length = 0;
    this._queuedPaths.clear();
    this._inFlightPaths.clear();
    this._retriedPaths.clear();
    this._visiblePaths.clear();
    if (this._intersectionObserver) {
      this._intersectionObserver.disconnect();
      this._intersectionObserver = null;
    }
    this._observedElementPaths = new WeakMap<Element, string>();
    this._revokeObjectUrls();
  }

  private _revokeObjectUrls(): void {
    if (this._objectUrls.size === 0) return;
    const nextMedia = { ...this._mediaUrls };
    for (const [path, blobUrl] of this._objectUrls.entries()) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(blobUrl);
      }
      if (nextMedia[path] === blobUrl) {
        delete nextMedia[path];
      }
      this._mediaExpiry.delete(path);
    }
    this._objectUrls.clear();
    this._mediaUrls = nextMedia;
  }

  setConfig(config: JournalCardConfig): void {
    this._config = config || {};
    this._lastSignature = "";
    this._retryAfterMs = 0;
    if (this._hass) {
      void this._loadJournal(undefined, true);
    }
  }

  set hass(hass: HomeAssistant | null) {
    this._hass = hass;
    if (!hass) return;
    const sig = this._stateSignature(hass);
    if (
      sig !== this._lastSignature ||
      (!this._payload && !this._loading && Date.now() >= this._retryAfterMs)
    ) {
      this._lastSignature = sig;
      void this._loadJournal();
    }
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  getCardSize(): number {
    return 6;
  }

  getGridOptions(): { columns: string; rows: string; min_columns: number } {
    return { columns: "full", rows: "auto", min_columns: 6 };
  }

  private _resolvedLang(): string {
    return (
      this._config.language ||
      this._hass?.locale?.language ||
      this._hass?.language ||
      "en"
    );
  }

  private _stateSignature(hass: HomeAssistant): string {
    const lang = this._resolvedLang();
    const statusEid = this._payload?.status_entity_id || this._config.entity || "";
    const phaseEid = this._payload?.phase_entity_id || "";
    const st = statusEid ? hass.states?.[statusEid]?.state || "" : "";
    const ph = phaseEid ? hass.states?.[phaseEid]?.state || "" : "";
    return `${lang}|${this._selectedRunId || ""}|${st}|${ph}`;
  }

  private _syncCalendarAnchor(run: JournalRunSummary): void {
    const anchorIso = run.finished_at || run.started_at;
    const ms = anchorIso ? Date.parse(anchorIso) : Date.now();
    const d = Number.isFinite(ms) ? new Date(ms) : new Date();
    this._calendarYear = d.getFullYear();
    this._calendarMonth0 = d.getMonth();
  }

  private async _loadJournal(
    runIdOverride?: string | null,
    force = false,
  ): Promise<void> {
    if (!this._hass || typeof this._hass.callWS !== "function") {
      return;
    }
    if (!force && this._loading && runIdOverride === undefined) {
      return;
    }
    const seq = ++this._fetchSeq;
    this._loading = true;
    try {
      const msg: Record<string, unknown> = {
        type: "kraut_control/journal",
        language: this._resolvedLang(),
      };
      if (this._config.growbox) msg.growbox = this._config.growbox;
      if (this._config.entity) msg.entity_id = this._config.entity;
      const targetRunId =
        runIdOverride !== undefined ? runIdOverride : this._selectedRunId;
      if (targetRunId) msg.run_id = targetRunId;

      const payload = await this._hass.callWS<JournalPayload>(msg);
      if (seq !== this._fetchSeq) return;
      const prevRunId = this._payload?.selected_run?.run_id || null;
      const nextRunId = payload.selected_run?.run_id || null;
      if (prevRunId && nextRunId && prevRunId !== nextRunId) {
        this._teardownMediaLoader();
        this._selectedDateKey = null;
        this._selectedPhaseFilter = null;
        this._editRunOpen = false;
        this._editingEntry = null;
        this._confirmDeleteEntryId = null;
        this._confirmDeleteSnapshotPath = null;
      }
      this._payload = payload;
      this._error = null;
      this._retryAfterMs = 0;
      if (payload.found && payload.selected_run) {
        this._selectedRunId = payload.selected_run.run_id;
        if (!prevRunId || prevRunId !== nextRunId) {
          this._syncCalendarAnchor(payload.selected_run);
        }
        if (!payload.can_capture_snapshot_now && this._photoMode === "capture") {
          this._photoMode = "none";
        }
        if (!payload.has_latest_snapshot && this._photoMode === "latest") {
          this._photoMode = "none";
        }
        if (typeof IntersectionObserver !== "function") {
          this._hydrateMediaUrls(payload);
        }
      }
      if (this._hass) {
        this._lastSignature = this._stateSignature(this._hass);
      }
    } catch (err) {
      if (seq !== this._fetchSeq) return;
      this._error = extractHaErrorMessage(err);
      this._retryAfterMs = Date.now() + 15000;
    } finally {
      if (seq === this._fetchSeq) {
        this._loading = false;
      }
    }
  }

  private _isMediaFresh(path: string): boolean {
    if (!this._mediaUrls[path]) return false;
    const exp = this._mediaExpiry.get(path);
    return exp === undefined || Date.now() < exp - _SIGNED_URL_REFRESH_BUFFER_MS;
  }

  private _touchObjectUrl(path: string): void {
    const existing = this._objectUrls.get(path);
    if (existing !== undefined) {
      this._objectUrls.delete(path);
      this._objectUrls.set(path, existing);
    }
  }

  private _storeObjectUrl(path: string, objUrl: string): void {
    const prevBlob = this._objectUrls.get(path);
    if (prevBlob) {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(prevBlob);
      }
      this._objectUrls.delete(path);
    }
    this._objectUrls.set(path, objUrl);
    const nextMedia: Record<string, string> = { ...this._mediaUrls, [path]: objUrl };
    const activeLightboxPath = this._lightbox?.path ?? null;

    while (this._objectUrls.size > MAX_CACHED_OBJECT_URLS) {
      let evictKey: string | null = null;
      for (const candidate of this._objectUrls.keys()) {
        if (
          candidate !== path &&
          candidate !== activeLightboxPath &&
          !this._visiblePaths.has(candidate)
        ) {
          evictKey = candidate;
          break;
        }
      }
      if (evictKey === null) {
        for (const candidate of this._objectUrls.keys()) {
          if (candidate !== path && candidate !== activeLightboxPath) {
            evictKey = candidate;
            break;
          }
        }
      }
      if (evictKey === null) break;
      const evictedUrl = this._objectUrls.get(evictKey);
      this._objectUrls.delete(evictKey);
      if (
        evictedUrl &&
        typeof URL !== "undefined" &&
        typeof URL.revokeObjectURL === "function"
      ) {
        URL.revokeObjectURL(evictedUrl);
      }
      if (nextMedia[evictKey] === evictedUrl) {
        delete nextMedia[evictKey];
      }
      this._mediaExpiry.delete(evictKey);
    }

    this._mediaExpiry.delete(path);
    this._retriedPaths.delete(path);
    this._mediaUrls = nextMedia;
  }

  private _ensureIntersectionObserver(): IntersectionObserver | null {
    if (typeof IntersectionObserver !== "function") {
      return null;
    }
    if (!this._intersectionObserver) {
      this._intersectionObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const path = entry.target.getAttribute("data-media-path");
            if (!path) continue;
            if (entry.isIntersecting) {
              this._visiblePaths.add(path);
              this._enqueueMediaFetch(path);
            } else {
              this._visiblePaths.delete(path);
            }
          }
        },
        { root: null, rootMargin: "200px 0px" },
      );
    }
    return this._intersectionObserver;
  }

  private _observeOrHydrateMedia(): void {
    if (!this.isConnected || !this._payload?.found) return;
    const observer = this._ensureIntersectionObserver();
    if (!observer) {
      this._hydrateMediaUrls(this._payload);
      return;
    }
    const nodes = this.shadowRoot?.querySelectorAll("[data-media-path]");
    if (!nodes) return;
    for (const el of nodes) {
      const path = el.getAttribute("data-media-path");
      if (!path) continue;
      const prevPath = this._observedElementPaths.get(el);
      if (prevPath !== path) {
        if (prevPath !== undefined) {
          observer.unobserve(el);
        }
        this._observedElementPaths.set(el, path);
        observer.observe(el);
      }
    }
  }

  private _hydrateMediaUrls(payload: JournalPayload): void {
    const paths = new Set<string>();
    for (const snap of payload.snapshots || []) {
      if (snap.image_url) paths.add(snap.image_url);
    }
    for (const item of payload.timeline || []) {
      if (item.image_url) paths.add(item.image_url);
    }
    for (const path of paths) {
      this._enqueueMediaFetch(path);
    }
  }

  private _enqueueMediaFetch(
    path: string,
    opts?: { priority?: boolean; forceRefresh?: boolean },
  ): void {
    if (!this._hass || !this.isConnected || !path) return;
    const priority = Boolean(opts?.priority);
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (!forceRefresh && this._isMediaFresh(path)) {
      this._touchObjectUrl(path);
      return;
    }
    if (this._inFlightPaths.has(path)) return;
    if (this._queuedPaths.has(path)) {
      if (priority) {
        const idx = this._fetchQueue.indexOf(path);
        if (idx > 0) {
          this._fetchQueue.splice(idx, 1);
          this._fetchQueue.unshift(path);
        }
      }
      return;
    }
    this._queuedPaths.add(path);
    if (priority) {
      this._fetchQueue.unshift(path);
    } else {
      this._fetchQueue.push(path);
    }
    this._drainFetchQueue();
  }

  private _drainFetchQueue(): void {
    if (!this._hass || !this.isConnected) return;
    while (
      this._inFlightPaths.size < MAX_CONCURRENT_MEDIA_FETCHES &&
      this._fetchQueue.length > 0
    ) {
      const path = this._fetchQueue.shift()!;
      this._queuedPaths.delete(path);
      if (this._inFlightPaths.has(path)) continue;
      this._inFlightPaths.add(path);
      const gen = this._mediaGeneration;
      void this._fetchMediaPath(path, gen).finally(() => {
        this._inFlightPaths.delete(path);
        if (gen === this._mediaGeneration && this.isConnected) {
          this._drainFetchQueue();
        }
      });
    }
  }

  private async _fetchMediaPath(
    path: string,
    gen: number,
  ): Promise<string | null> {
    if (!this._hass || gen !== this._mediaGeneration || !this.isConnected) {
      return null;
    }
    try {
      if (typeof this._hass.fetchWithAuth === "function") {
        const resp = await this._hass.fetchWithAuth(path);
        if (!resp.ok || gen !== this._mediaGeneration || !this.isConnected) {
          return null;
        }
        if (
          typeof URL === "undefined" ||
          typeof URL.createObjectURL !== "function"
        ) {
          return null;
        }
        const blob = await resp.blob();
        if (gen !== this._mediaGeneration || !this.isConnected) {
          return null;
        }
        const objUrl = URL.createObjectURL(blob);
        if (gen !== this._mediaGeneration || !this.isConnected) {
          if (typeof URL.revokeObjectURL === "function") {
            URL.revokeObjectURL(objUrl);
          }
          return null;
        }
        this._storeObjectUrl(path, objUrl);
        return objUrl;
      }

      if (typeof this._hass.callWS === "function") {
        const signed = await this._hass.callWS<{ path?: string }>({
          type: "auth/sign_path",
          path,
          expires: _SIGNED_URL_TTL_SECONDS,
        });
        if (
          gen === this._mediaGeneration &&
          this.isConnected &&
          signed &&
          typeof signed.path === "string" &&
          signed.path
        ) {
          this._mediaExpiry.set(path, Date.now() + _SIGNED_URL_TTL_SECONDS * 1000);
          this._retriedPaths.delete(path);
          this._mediaUrls = { ...this._mediaUrls, [path]: signed.path };
          return signed.path;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  private _onImageError(path: string | null | undefined): void {
    if (!path || this._retriedPaths.has(path)) return;
    this._retriedPaths.add(path);
    this._enqueueMediaFetch(path, { priority: true, forceRefresh: true });
  }

  private _onRunSwitch(ev: Event): void {
    const sel = ev.target as HTMLSelectElement | null;
    const nextRun = sel?.value || null;
    this._selectedRunId = nextRun;
    this._feedbackText = "";
    this._feedbackKind = "";
    this._composerOpen = false;
    this._editRunOpen = false;
    this._selectedDateKey = null;
    this._selectedPhaseFilter = null;
    this._editingEntry = null;
    this._confirmDeleteEntryId = null;
    this._confirmDeleteSnapshotPath = null;
    this._teardownMediaLoader();
    void this._loadJournal(nextRun, true);
  }

  private _toggleComposer(run: JournalRunSummary): void {
    this._composerOpen = !this._composerOpen;
    if (this._composerOpen) {
      this._editRunOpen = false;
      this._noteTimestamp =
        run.status === "completed"
          ? isoToDatetimeLocal(run.finished_at || run.started_at)
          : "";
      if (run.status === "completed") {
        this._photoMode = "none";
      }
    }
  }

  private _toggleEditRun(run: JournalRunSummary): void {
    this._editRunOpen = !this._editRunOpen;
    if (this._editRunOpen) {
      this._composerOpen = false;
      this._runDraft = {
        runName: run.run_name || "",
        cultivar: run.cultivar || "",
        breeder: run.breeder || "",
        geneticsType: run.genetics_type || "photoperiod",
        plantCount: run.plant_count != null ? String(run.plant_count) : "",
        substrateNote: run.substrate_note || "",
        dryYieldGrams:
          run.dry_yield_grams != null ? String(run.dry_yield_grams) : "",
      };
    }
  }

  private async _onSaveRunMetadata(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const draft = this._runDraft;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !draft || this._savingRun) return;

    this._savingRun = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const plantVal = draft.plantCount.trim();
      const yieldVal = draft.dryYieldGrams.trim();
      const serviceData: Record<string, unknown> = {
        run_id: run.run_id,
        run_name: draft.runName.trim(),
        cultivar: draft.cultivar.trim(),
        breeder: draft.breeder.trim(),
        genetics_type: draft.geneticsType || "photoperiod",
        substrate_note: draft.substrateNote.trim(),
        plant_count: plantVal === "" ? 0 : Math.max(0, Math.round(Number(plantVal))),
        dry_yield_grams: yieldVal === "" ? 0 : Math.max(0, Number(yieldVal)),
      };
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "update_run_metadata",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      });
      this._editRunOpen = false;
      showToast(L.run_updated || "Run metadata saved.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._savingRun = false;
    }
  }

  private async _onSubmitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const text = this._noteText.trim();
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !text || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const isoTs = datetimeLocalToIso(this._noteTimestamp);
      const isBackdatedOrArchived = run.status === "completed" || Boolean(isoTs);
      const serviceData: Record<string, unknown> = {
        text,
        category: this._category,
        attach_snapshot: !isBackdatedOrArchived && this._photoMode === "capture",
        use_latest_snapshot: !isBackdatedOrArchived && this._photoMode === "latest",
      };
      if (isoTs) {
        serviceData.timestamp = isoTs;
      }
      if (run.status === "completed") {
        serviceData.run_id = run.run_id;
      }

      const resp = (await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "add_journal_entry",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      })) as Record<string, unknown> | undefined;

      const inner = (resp?.response ?? resp ?? {}) as Record<string, unknown>;
      const entryObj = (inner.entry ?? {}) as Record<string, unknown>;
      const snapStatus = String(entryObj.snapshot_status || "");

      this._noteText = "";
      this._noteTimestamp = "";
      this._photoMode = "none";
      this._composerOpen = false;

      if (snapStatus === "dark_period_flowering_guard") {
        const warnMsg =
          L.saved_photo_blocked_flower ||
          "Entry saved — live photo blocked during flowering dark period.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "dark_period_guard") {
        const warnMsg =
          L.saved_photo_blocked_dark ||
          "Entry saved — live photo skipped during lights-off.";
        this._feedbackText = warnMsg;
        this._feedbackKind = "is-warn";
        showToast(warnMsg, { host: this, kind: "warning", durationMs: 5500 });
      } else if (snapStatus === "captured") {
        showToast(L.saved_with_photo || "Entry & photo saved.", {
          host: this,
          kind: "success",
        });
      } else if (snapStatus === "skipped_backdated" || isoTs) {
        showToast(L.saved_backdated || "Backdated journal entry saved.", {
          host: this,
          kind: "success",
        });
      } else {
        showToast(L.saved_ok || "Entry saved.", {
          host: this,
          kind: "success",
        });
      }

      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save entry:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private _startEditEntry(item: JournalTimelineItem): void {
    if (!item.entry_id) return;
    this._confirmDeleteEntryId = null;
    this._editingEntry = {
      entryId: item.entry_id,
      category: item.category || "note",
      text: item.text || "",
      timestampLocal: isoToDatetimeLocal(item.timestamp_utc),
    };
  }

  private async _onSaveEntryEdit(ev: Event): Promise<void> {
    ev.preventDefault();
    const payload = this._payload;
    const run = payload?.selected_run;
    const draft = this._editingEntry;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !draft || this._submitting) return;
    const trimmed = draft.text.trim();
    if (!trimmed) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      const serviceData: Record<string, unknown> = {
        entry_id: draft.entryId,
        run_id: run.run_id,
        text: trimmed,
        category: draft.category,
      };
      const isoTs = datetimeLocalToIso(draft.timestampLocal);
      if (isoTs) {
        serviceData.timestamp = isoTs;
      }
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "update_journal_entry",
        target: { entity_id: entityId },
        service_data: serviceData,
        return_response: true,
      });
      this._editingEntry = null;
      showToast(L.entry_updated || "Journal entry updated.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.save_error || "Could not save entry:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDeleteEntry(entryId: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "delete_journal_entry",
        target: { entity_id: entityId },
        service_data: {
          entry_id: entryId,
          run_id: run.run_id,
        },
        return_response: true,
      });
      this._confirmDeleteEntryId = null;
      if (this._editingEntry?.entryId === entryId) {
        this._editingEntry = null;
      }
      showToast(L.entry_deleted || "Journal entry deleted.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error || "Delete failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onCaptureSnapshotNow(): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (
      !this._hass ||
      !entityId ||
      !run ||
      !payload?.can_capture_snapshot_now ||
      this._capturingSnapshot
    ) {
      return;
    }

    this._capturingSnapshot = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "capture_snapshot",
        target: { entity_id: entityId },
        service_data: { allow_dark: false },
        return_response: true,
      });
      showToast(L.snapshot_captured || "Snapshot captured.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.snapshot_capture_error || "Snapshot failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._capturingSnapshot = false;
    }
  }

  private async _onDeleteSnapshot(filePath: string): Promise<void> {
    const payload = this._payload;
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._config.entity;
    const L = payload?.labels || {};
    if (!this._hass || !entityId || !run || !filePath || this._submitting) return;

    this._submitting = true;
    this._feedbackText = "";
    this._feedbackKind = "";
    try {
      await this._hass.callWS({
        type: "call_service",
        domain: "kraut_control",
        service: "delete_snapshot",
        target: { entity_id: entityId },
        service_data: {
          file_path: filePath,
          run_id: run.run_id,
        },
        return_response: true,
      });
      this._confirmDeleteSnapshotPath = null;
      this._confirmLightboxDelete = false;
      if (this._lightbox?.filePath === filePath) {
        this._closeLightbox();
      }
      showToast(L.snapshot_deleted || "Photo deleted.", {
        host: this,
        kind: "success",
      });
      await this._loadJournal(run.run_id, true);
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.delete_error || "Delete failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._submitting = false;
    }
  }

  private async _onDownloadReport(format: ReportFormat | "zip"): Promise<void> {
    const payload = this._payload;
    const entityId = payload?.status_entity_id || this._config.entity;
    const run = payload?.selected_run;
    const L = payload?.labels || {};
    if (!this._hass || !run || this._downloading) return;

    this._downloading = true;
    this._feedbackText = L.downloading || "Preparing report…";
    this._feedbackKind = "";
    try {
      const isAll = this._exportScope === "all" && (payload?.runs?.length ?? 0) > 1;
      const scope = isAll ? "all" : run.status === "active" ? "current" : run.run_id;
      let filename: string;
      if (format === "zip") {
        const zipUrl = isAll
          ? payload?.export_zip_all_url ||
            (payload?.entry_id
              ? `/api/kraut_control/export_zip/${payload.entry_id}/all`
              : "")
          : run.export_zip_url ||
            payload?.export_zip_url ||
            (payload?.entry_id
              ? `/api/kraut_control/export_zip/${payload.entry_id}/${run.run_id}`
              : "");
        const res = await downloadGrowZip(this._hass, {
          url: zipUrl,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
        });
        filename = res.filename;
      } else {
        if (!entityId) return;
        const res = await downloadGrowReport(this._hass, {
          entityId,
          growboxName: payload.growbox || "Growbox",
          runSelection: scope,
          format,
        });
        filename = res.filename;
      }
      const doneMsg = (L.downloaded || "Downloaded {filename}").replace(
        "{filename}",
        filename,
      );
      this._feedbackText = "";
      this._feedbackKind = "";
      showToast(doneMsg, { host: this, kind: "success" });
    } catch (err) {
      const msg = extractHaErrorMessage(err);
      this._feedbackText = `${L.download_error || "Download failed:"} ${msg}`;
      this._feedbackKind = "is-error";
    } finally {
      this._downloading = false;
    }
  }

  private _setLightbox(media: LightboxMedia): void {
    if (!this._lightbox) {
      const active =
        (this.shadowRoot?.activeElement as HTMLElement | null) ||
        (typeof document !== "undefined"
          ? (document.activeElement as HTMLElement | null)
          : null);
      this._lightboxTrigger = active;
    }
    this._confirmLightboxDelete = false;
    this._lightbox = media;
    void this.updateComplete.then(() => {
      const closeBtn = this.shadowRoot?.querySelector(
        '[data-close-lightbox="true"]',
      ) as HTMLElement | null;
      closeBtn?.focus?.();
    });
  }

  private _closeLightbox(): void {
    this._lightbox = null;
    this._confirmLightboxDelete = false;
    const prev = this._lightboxTrigger;
    this._lightboxTrigger = null;
    if (prev && typeof prev.focus === "function") {
      void this.updateComplete.then(() => prev.focus());
    }
  }

  private _openSnapshotLightbox(index: number): void {
    const snaps = this._payload?.snapshots || [];
    const snap = snaps[index];
    if (!snap || !snap.image_url) return;
    this._enqueueMediaFetch(snap.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(snap);
    const ts = formatJournalTimestamp(snap.captured_at, this._resolvedLang());
    this._setLightbox({
      path: snap.image_url,
      filePath: snap.file_path || null,
      title: `${dayPrefix} ${snap.run_day} · ${snap.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: index,
    });
  }

  private _openPhotoUrlLightbox(item: JournalTimelineItem): void {
    if (!item.image_url) return;
    const snaps = this._payload?.snapshots || [];
    const matchIdx = snaps.findIndex((s) => s.image_url === item.image_url);
    if (matchIdx >= 0) {
      this._openSnapshotLightbox(matchIdx);
      return;
    }
    this._enqueueMediaFetch(item.image_url, { priority: true });
    const L = this._payload?.labels || {};
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const ts = formatJournalTimestamp(item.timestamp_utc, this._resolvedLang());
    this._setLightbox({
      path: item.image_url,
      filePath: item.file_path || item.snapshot_path || null,
      title: `${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}`,
      subtitle: [ts, climate].filter(Boolean).join(" · "),
      snapshotIndex: null,
    });
  }

  private _openTimelapseLightbox(run: JournalRunSummary): void {
    if (!run.timelapse_url) return;
    this._enqueueMediaFetch(run.timelapse_url, { priority: true });
    const L = this._payload?.labels || {};
    this._setLightbox({
      path: run.timelapse_url,
      filePath: null,
      title: `${L.timelapse_title || "Run Timelapse"} · ${run.run_id}`,
      subtitle: `${run.snapshot_count} ${L.photos_unit || "photos"}`,
      snapshotIndex: null,
    });
  }

  private _stepLightbox(delta: number): void {
    const cur = this._lightbox;
    const snaps = this._payload?.snapshots || [];
    if (!cur || cur.snapshotIndex == null || snaps.length < 2) return;
    const nextIdx = (cur.snapshotIndex + delta + snaps.length) % snaps.length;
    this._openSnapshotLightbox(nextIdx);
  }

  private _runOptionLabel(run: JournalRunSummary, L: Record<string, string>): string {
    const statusText =
      run.status === "active"
        ? L.status_active || "Active"
        : L.status_completed || "Archived";
    const namePart = run.run_name ? ` — ${run.run_name}` : "";
    return `${run.run_id}${namePart} (${statusText} · ${run.total_days} ${L.days_unit || "d"})`;
  }

  private _geneticsLabel(genetics: string | null | undefined, L: Record<string, string>): string | null {
    const norm = String(genetics || "").trim().toLowerCase();
    if (!norm) return null;
    if (norm === "autoflower") return L.genetics_autoflower || "Autoflower";
    if (norm === "photoperiod") return L.genetics_photoperiod || "Photoperiod";
    return genetics || null;
  }

  private _shiftCalendarMonth(delta: number): void {
    const d = new Date(this._calendarYear, this._calendarMonth0 + delta, 1);
    this._calendarYear = d.getFullYear();
    this._calendarMonth0 = d.getMonth();
  }

  private _toggleDaySelection(dateKey: string): void {
    this._selectedDateKey = this._selectedDateKey === dateKey ? null : dateKey;
  }

  private _togglePhaseSelection(phase: string): void {
    this._selectedPhaseFilter = this._selectedPhaseFilter === phase ? null : phase;
  }

  private _renderEditRunPanel(
    run: JournalRunSummary,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    if (!this._editRunOpen || !this._runDraft) return nothing;
    const d = this._runDraft;
    const updateField = <K extends keyof RunMetadataDraft>(
      key: K,
      value: RunMetadataDraft[K],
    ): void => {
      if (!this._runDraft) return;
      this._runDraft = { ...this._runDraft, [key]: value };
    };

    return html`
      <form
        class="jr-panel"
        data-edit-run-panel="true"
        @submit=${this._onSaveRunMetadata}
      >
        <div class="jr-panel-head">
          <span>${L.edit_run_btn || "Edit run"} · ${run.run_id}</span>
          <button
            type="button"
            class="jr-icon-btn"
            aria-label=${L.close || "Close"}
            @click=${() => {
              this._editRunOpen = false;
            }}
          >
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>

        <div class="jr-form-grid">
          <div class="jr-field">
            <label for="jr-meta-name">${L.run_name_label || "Run name"}</label>
            <input
              id="jr-meta-name"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${d.runName}
              @input=${(ev: Event) =>
                updateField("runName", (ev.target as HTMLInputElement).value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-cultivar">${L.cultivar_label || "Cultivar / Strain"}</label>
            <input
              id="jr-meta-cultivar"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${d.cultivar}
              @input=${(ev: Event) =>
                updateField("cultivar", (ev.target as HTMLInputElement).value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-breeder">${L.breeder_label || "Breeder"}</label>
            <input
              id="jr-meta-breeder"
              class="jr-input"
              type="text"
              maxlength="120"
              .value=${d.breeder}
              @input=${(ev: Event) =>
                updateField("breeder", (ev.target as HTMLInputElement).value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-genetics">${L.genetics_label || "Genetics"}</label>
            <select
              id="jr-meta-genetics"
              class="kc-select"
              .value=${d.geneticsType}
              @change=${(ev: Event) =>
                updateField("geneticsType", (ev.target as HTMLSelectElement).value)}
            >
              <option value="photoperiod" ?selected=${d.geneticsType === "photoperiod"}>
                ${L.genetics_photoperiod || "Photoperiod"}
              </option>
              <option value="autoflower" ?selected=${d.geneticsType === "autoflower"}>
                ${L.genetics_autoflower || "Autoflower"}
              </option>
            </select>
          </div>
          <div class="jr-field">
            <label for="jr-meta-plants">${L.plant_count_label || "Plants"}</label>
            <input
              id="jr-meta-plants"
              class="jr-input"
              type="number"
              min="0"
              max="500"
              step="1"
              .value=${d.plantCount}
              @input=${(ev: Event) =>
                updateField("plantCount", (ev.target as HTMLInputElement).value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-substrate">${L.substrate_note_label || "Substrate / Pot"}</label>
            <input
              id="jr-meta-substrate"
              class="jr-input"
              type="text"
              maxlength="160"
              .value=${d.substrateNote}
              @input=${(ev: Event) =>
                updateField("substrateNote", (ev.target as HTMLInputElement).value)}
            />
          </div>
          <div class="jr-field">
            <label for="jr-meta-yield">${L.dry_yield_label || "Dry yield (g)"}</label>
            <input
              id="jr-meta-yield"
              class="jr-input"
              type="number"
              min="0"
              max="10000"
              step="0.1"
              .value=${d.dryYieldGrams}
              @input=${(ev: Event) =>
                updateField("dryYieldGrams", (ev.target as HTMLInputElement).value)}
            />
          </div>
        </div>

        <div class="jr-composer-foot">
          <div class="jr-form-btns">
            <button
              type="button"
              class="jr-chip-btn"
              @click=${() => {
                this._editRunOpen = false;
              }}
            >
              ${L.cancel_btn || "Cancel"}
            </button>
            <button
              type="submit"
              class="jr-submit-btn"
              data-save-run-meta="true"
              ?disabled=${this._savingRun}
            >
              ${this._savingRun
                ? L.saving || "Saving…"
                : L.save_changes_btn || "Save changes"}
            </button>
          </div>
        </div>
      </form>
    `;
  }

  private _renderComposer(
    payload: JournalPayload,
    run: JournalRunSummary,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    if (!this._composerOpen) return nothing;
    const categories = payload.categories || [];
    const isArchived = run.status === "completed";
    const isBackdated = isArchived || Boolean(this._noteTimestamp.trim());
    const canCapture = !isBackdated && Boolean(payload.can_capture_snapshot_now);
    const hasCamera = !isBackdated && Boolean(payload.has_camera);
    const hasLatest = !isBackdated && Boolean(payload.has_latest_snapshot);
    const entityId = payload.status_entity_id || this._config.entity;
    const submitDisabled = this._submitting || !this._noteText.trim() || !entityId;

    return html`
      <form class="jr-panel jr-composer" @submit=${this._onSubmitEntry}>
        <div class="jr-panel-head">
          <span>${L.new_entry_btn || "New entry"}</span>
          <button
            type="button"
            class="jr-icon-btn"
            aria-label=${L.close || "Close"}
            @click=${() => {
              this._composerOpen = false;
            }}
          >
            <ha-icon icon="mdi:close"></ha-icon>
          </button>
        </div>

        <div class="jr-cat-pills" role="group" aria-label=${L.category_label || "Category"}>
          ${categories.map((cat) => {
            const color = _CAT_COLORS[cat.id] || "#607d8b";
            const selected = this._category === cat.id;
            return html`
              <button
                type="button"
                class="jr-cat-pill ${selected ? "is-selected" : ""}"
                style="--cat-color: ${color}"
                data-journal-cat=${cat.id}
                aria-pressed=${selected ? "true" : "false"}
                @click=${() => {
                  this._category = cat.id;
                }}
              >
                <span class="jr-dot"></span>
                ${cat.label}
              </button>
            `;
          })}
        </div>

        <textarea
          class="jr-textarea"
          id="jr-note-input"
          aria-label=${L.note_placeholder || "Grow journal note"}
          maxlength="1000"
          placeholder=${L.note_placeholder || "Add a quick grow note (feeding, training, observation)…"}
          .value=${this._noteText}
          @input=${(ev: Event) => {
            this._noteText = (ev.target as HTMLTextAreaElement)?.value || "";
          }}
        ></textarea>

        <div class="jr-field">
          <label for="jr-composer-ts">
            ${L.date_time_label || "Date & time (optional, for backdating)"}
          </label>
          <input
            id="jr-composer-ts"
            class="jr-input"
            type="datetime-local"
            data-composer-timestamp="true"
            .value=${this._noteTimestamp}
            @input=${(ev: Event) => {
              this._noteTimestamp = (ev.target as HTMLInputElement)?.value || "";
              if (this._noteTimestamp.trim()) {
                this._photoMode = "none";
              }
            }}
          />
          <span class="jr-field-hint">
            ${isArchived
              ? L.backdate_archived_hint || "Select a date & time within this archived run"
              : L.date_time_now_hint || "Leave empty for now"}
          </span>
        </div>

        <div class="jr-composer-foot">
          <div class="jr-photo-opts">
            ${canCapture
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode === "capture" ? "is-active" : ""}"
                    data-photo-mode="capture"
                    aria-pressed=${this._photoMode === "capture" ? "true" : "false"}
                    @click=${() => {
                      this._photoMode = this._photoMode === "capture" ? "none" : "capture";
                    }}
                  >
                    <ha-icon icon="mdi:camera-outline"></ha-icon>
                    ${L.attach_live_photo || "Attach live photo"}
                  </button>
                `
              : hasCamera
                ? html`
                    <span class="jr-guard-note" data-dark-guard="true">
                      <ha-icon icon="mdi:weather-night"></ha-icon>
                      ${payload.dark_period_light_leak_guard
                        ? L.dark_guard_flowering ||
                          "Flowering dark period — live camera photo blocked"
                        : L.dark_guard_night || "Lights off — live photo disabled"}
                    </span>
                  `
                : nothing}
            ${hasLatest
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn ${this._photoMode === "latest" ? "is-active" : ""}"
                    data-photo-mode="latest"
                    aria-pressed=${this._photoMode === "latest" ? "true" : "false"}
                    @click=${() => {
                      this._photoMode = this._photoMode === "latest" ? "none" : "latest";
                    }}
                  >
                    <ha-icon icon="mdi:image-outline"></ha-icon>
                    ${L.link_latest_photo || "Link latest snapshot"}
                  </button>
                `
              : nothing}
          </div>

          <div class="jr-form-btns">
            <button
              type="button"
              class="jr-chip-btn"
              @click=${() => {
                this._composerOpen = false;
              }}
            >
              ${L.cancel_btn || "Cancel"}
            </button>
            <button type="submit" class="jr-submit-btn" ?disabled=${submitDisabled}>
              ${this._submitting ? L.saving || "Saving…" : L.add_btn || "Add entry"}
            </button>
          </div>
        </div>
      </form>
    `;
  }

  private _renderMacroTimeline(
    model: MacroTimelineModel,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    if (!model.segments.length && !model.days.length) return nothing;
    const lang = this._resolvedLang();
    const dayPrefix = L.day_prefix || "Day";
    const daysUnit = L.days_unit || "d";
    const weekdays = (L.weekdays_short || "Mo,Tu,We,Th,Fr,Sa,Su")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    const calCells = this._calendarOpen
      ? buildCalendarMonthGrid(
          this._calendarYear,
          this._calendarMonth0,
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
            class="jr-chip-btn ${this._calendarOpen ? "is-active" : ""}"
            data-toggle-calendar="true"
            aria-expanded=${this._calendarOpen ? "true" : "false"}
            @click=${() => {
              this._calendarOpen = !this._calendarOpen;
            }}
          >
            <ha-icon icon="mdi:calendar-month-outline"></ha-icon>
            ${L.calendar_toggle || "Calendar"}
          </button>
        </div>

        <div class="jr-macro-bar-wrap">
          <div class="jr-macro-bar" role="group" aria-label=${L.timeline_bar_heading || "Grow Timeline"}>
            ${model.segments.map((seg) => {
              const isSelected = this._selectedPhaseFilter === seg.phase;
              const isDimmed =
                this._selectedPhaseFilter !== null && !isSelected;
              return html`
                <button
                  type="button"
                  class="jr-macro-seg ${isSelected ? "is-selected" : ""} ${isDimmed ? "is-dimmed" : ""}"
                  style="width:${seg.widthPct.toFixed(2)}%;background:${seg.color}"
                  data-macro-phase=${seg.phase}
                  aria-pressed=${isSelected ? "true" : "false"}
                  title=${`${seg.phaseLabel} (${seg.durationDays} ${daysUnit})`}
                  @click=${() => this._togglePhaseSelection(seg.phase)}
                >
                  ${seg.widthPct >= 14 ? seg.phaseLabel : ""}
                </button>
              `;
            })}
          </div>

          ${model.days.length
            ? html`
                <div class="jr-macro-markers">
                  ${model.days.map((day) => {
                    const cls = day.hasMilestone
                      ? "is-milestone"
                      : day.photoCount > 0 && day.noteCount === 0
                        ? "is-photo"
                        : "";
                    const selected = this._selectedDateKey === day.dateKey;
                    const tip = `${dayPrefix} ${day.runDay} (${formatShortDate(day.dateKey, lang)}) · ${day.photoCount} 📷 · ${day.noteCount} 📝`;
                    return html`
                      <button
                        type="button"
                        class="jr-marker-btn ${cls} ${selected ? "is-selected" : ""}"
                        style="left:${day.positionPct.toFixed(2)}%"
                        data-macro-day=${day.dateKey}
                        aria-label=${tip}
                        title=${tip}
                        @click=${() => this._toggleDaySelection(day.dateKey)}
                      ></button>
                    `;
                  })}
                </div>
              `
            : nothing}
        </div>

        ${model.segments.length
          ? html`
              <div class="jr-macro-legend">
                ${model.segments.map((seg) => {
                  const selected = this._selectedPhaseFilter === seg.phase;
                  return html`
                    <button
                      type="button"
                      class="jr-phase-pill ${selected ? "is-selected" : ""}"
                      data-legend-phase=${seg.phase}
                      aria-pressed=${selected ? "true" : "false"}
                      @click=${() => this._togglePhaseSelection(seg.phase)}
                    >
                      <span class="jr-dot" style="--cat-color:${seg.color}"></span>
                      ${seg.phaseLabel} · ${seg.durationDays} ${daysUnit}
                    </button>
                  `;
                })}
              </div>
            `
          : nothing}

        ${model.days.length
          ? html`
              <div class="jr-day-strip" role="group" aria-label=${L.day_summary_heading || "Daily summary"}>
                ${model.days.map((day) => {
                  const selected = this._selectedDateKey === day.dateKey;
                  return html`
                    <button
                      type="button"
                      class="jr-day-chip ${selected ? "is-selected" : ""}"
                      data-day-chip=${day.dateKey}
                      aria-pressed=${selected ? "true" : "false"}
                      @click=${() => this._toggleDaySelection(day.dateKey)}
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
          : nothing}

        ${this._calendarOpen
          ? html`
              <div class="jr-cal-wrap" data-calendar-grid="true">
                <div class="jr-cal-nav">
                  <button
                    type="button"
                    class="jr-icon-btn"
                    data-cal-prev="true"
                    aria-label=${L.prev_month || "Previous month"}
                    @click=${() => this._shiftCalendarMonth(-1)}
                  >
                    <ha-icon icon="mdi:chevron-left"></ha-icon>
                  </button>
                  <span>
                    ${formatCalendarMonthLabel(this._calendarYear, this._calendarMonth0, lang)}
                  </span>
                  <button
                    type="button"
                    class="jr-icon-btn"
                    data-cal-next="true"
                    aria-label=${L.next_month || "Next month"}
                    @click=${() => this._shiftCalendarMonth(1)}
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
                    const selected = this._selectedDateKey === cell.dateKey;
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
                          if (b) this._toggleDaySelection(cell.dateKey!);
                        }}
                      >
                        <span>${cell.dayNum}</span>
                        ${b
                          ? html`
                              <span class="jr-day-dots">
                                ${b.photoCount > 0 ? html`<span class="jr-mini-dot is-photo"></span>` : nothing}
                                ${b.noteCount > 0 ? html`<span class="jr-mini-dot is-note"></span>` : nothing}
                                ${b.hasMilestone ? html`<span class="jr-mini-dot is-milestone"></span>` : nothing}
                              </span>
                            `
                          : nothing}
                      </button>
                    `;
                  })}
                </div>
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private _renderDaySummary(
    bucket: GrowDayBucket | undefined,
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
    if (!bucket) return nothing;
    const lang = this._resolvedLang();
    const dayPrefix = L.day_prefix || "Day";
    const c = bucket.climateSummary;
    const tempStr = c ? formatRangeStat(c.tempMin, c.tempAvg, c.tempMax, 1, " °C") : null;
    const rhStr = c ? formatRangeStat(c.rhMin, c.rhAvg, c.rhMax, 0, "% RH") : null;
    const vpdStr = c ? formatRangeStat(c.vpdMin, c.vpdAvg, c.vpdMax, 2, " kPa") : null;
    const allSnaps = this._payload?.snapshots || [];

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
            @click=${() => {
              this._selectedDateKey = null;
            }}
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
              ${(L.day_notes_count || "{count} note(s)").replace(
                "{count}",
                String(bucket.noteCount),
              )}
            </strong>
          </span>
          ${tempStr || rhStr || vpdStr
            ? html`
                <span>
                  ${L.day_climate_label || "Day climate"}:
                  ${[tempStr, rhStr, vpdStr].filter(Boolean).join(" · ")}
                </span>
              `
            : html`<span>${L.day_no_climate || "No climate samples recorded on this day."}</span>`}
        </div>

        ${bucket.snapshots.length
          ? html`
              <div class="jr-strip">
                ${bucket.snapshots.map((snap) => {
                  const globalIdx = allSnaps.findIndex(
                    (s) => s.file_path === snap.file_path,
                  );
                  const src = snap.image_url ? this._mediaUrls[snap.image_url] : null;
                  return html`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-media-path=${snap.image_url || nothing}
                      @click=${() => {
                        if (globalIdx >= 0) this._openSnapshotLightbox(globalIdx);
                      }}
                    >
                      ${src
                        ? html`<img
                            class="jr-thumb-img"
                            src=${src}
                            alt=${`${dayPrefix} ${snap.run_day}`}
                            @error=${() => this._onImageError(snap.image_url)}
                          />`
                        : html`<div class="jr-thumb-placeholder">
                            <ha-icon icon="mdi:camera-outline"></ha-icon>
                          </div>`}
                      <div class="jr-thumb-meta">
                        ${formatJournalTimestamp(snap.captured_at, lang)}
                      </div>
                    </button>
                  `;
                })}
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private _renderGallery(
    payload: JournalPayload,
    run: JournalRunSummary,
    snapshots: JournalSnapshotItem[],
    L: Record<string, string>,
  ): TemplateResult | typeof nothing {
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
            ${showCaptureBtn
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn"
                    data-capture-snapshot="true"
                    ?disabled=${!canCaptureNow || this._capturingSnapshot}
                    @click=${this._onCaptureSnapshotNow}
                  >
                    <ha-icon icon="mdi:camera-outline"></ha-icon>
                    ${this._capturingSnapshot
                      ? L.snapshot_capturing || "Capturing…"
                      : L.snapshot_now_btn || "Snapshot now"}
                  </button>
                  ${!canCaptureNow
                    ? html`
                        <kc-tooltip
                          label=${L.snapshot_now_btn || "Snapshot now"}
                          text=${guardTip}
                        ></kc-tooltip>
                      `
                    : nothing}
                `
              : nothing}
            ${run.timelapse_url
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn"
                    data-open-timelapse="true"
                    @click=${() => this._openTimelapseLightbox(run)}
                  >
                    <ha-icon icon="mdi:play-circle-outline"></ha-icon>
                    ${L.play_timelapse || "Play Timelapse GIF"}
                  </button>
                `
              : nothing}
          </div>
        </div>
        ${snapshots.length
          ? html`
              <div class="jr-strip">
                ${snapshots.map((snap, idx) => {
                  const src = snap.image_url ? this._mediaUrls[snap.image_url] : null;
                  const climate = formatClimateContext(snap);
                  return html`
                    <button
                      type="button"
                      class="jr-thumb-card"
                      data-snap-idx=${String(idx)}
                      data-media-path=${snap.image_url || nothing}
                      @click=${() => this._openSnapshotLightbox(idx)}
                    >
                      ${src
                        ? html`<img
                            class="jr-thumb-img"
                            src=${src}
                            alt=${`${dayPrefix} ${snap.run_day} ${snap.phase_label}`}
                            @error=${() => this._onImageError(snap.image_url)}
                          />`
                        : html`<div class="jr-thumb-placeholder">
                            <ha-icon icon="mdi:camera-outline"></ha-icon>
                          </div>`}
                      <div class="jr-thumb-meta">
                        <strong>${dayPrefix} ${snap.run_day}</strong> · ${snap.phase_label}
                      </div>
                      ${climate ? html`<div class="jr-thumb-meta">${climate}</div>` : nothing}
                    </button>
                  `;
                })}
              </div>
            `
          : nothing}
      </div>
    `;
  }

  private _renderTimelineItem(
    item: JournalTimelineItem,
    payload: JournalPayload,
    L: Record<string, string>,
  ): TemplateResult {
    const lang = this._resolvedLang();
    const ts = formatJournalTimestamp(item.timestamp_utc, lang);
    const dayPrefix = L.day_prefix || "Day";
    const climate = formatClimateContext(item);
    const thumbSrc = item.image_url ? this._mediaUrls[item.image_url] : null;

    if (item.kind === "phase") {
      const durText =
        item.duration_days != null
          ? `${item.duration_days} ${L.days_unit || "d"}`
          : L.phase_ongoing || "ongoing";
      return html`
        <div class="jr-item is-phase" data-timeline-kind="phase">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:sprout-outline"></ha-icon>
                ${item.phase_label} · ${durText}
              </span>
              <span>${ts}</span>
            </div>
            ${item.custom_recipe_name
              ? html`<div class="jr-climate-line">
                  ${L.recipe_label || "Recipe"}: ${item.custom_recipe_name}
                </div>`
              : nothing}
          </div>
        </div>
      `;
    }

    if (item.kind === "snapshot") {
      const fp = item.file_path || "";
      const isConfirmingSnap = Boolean(fp) && this._confirmDeleteSnapshotPath === fp;
      return html`
        <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
          <div class="jr-item-body">
            <div class="jr-item-top">
              <span class="jr-badge">
                <ha-icon icon="mdi:camera-outline"></ha-icon>
                ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
              </span>
              <span class="jr-item-right">
                <span>${ts}</span>
                ${fp
                  ? html`
                      <button
                        type="button"
                        class="jr-icon-btn is-danger"
                        data-delete-snapshot=${fp}
                        aria-label=${L.delete_snapshot_btn || "Delete photo"}
                        title=${L.delete_snapshot_btn || "Delete photo"}
                        @click=${() => {
                          this._confirmDeleteSnapshotPath = isConfirmingSnap ? null : fp;
                        }}
                      >
                        <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      </button>
                    `
                  : nothing}
              </span>
            </div>
            ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}
            ${isConfirmingSnap
              ? html`
                  <div class="jr-confirm-bar" data-confirm-delete-snapshot=${fp}>
                    <span>${L.confirm_delete_snapshot || "Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${() => {
                          this._confirmDeleteSnapshotPath = null;
                        }}
                      >
                        ${L.cancel_btn || "Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-snapshot-yes=${fp}
                        ?disabled=${this._submitting}
                        @click=${() => this._onDeleteSnapshot(fp)}
                      >
                        ${L.confirm_yes || "Delete"}
                      </button>
                    </span>
                  </div>
                `
              : nothing}
          </div>
          ${item.image_url
            ? html`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${item.image_url}
                  aria-label=${L.open_photo || "Open photo"}
                  @click=${() => this._openPhotoUrlLightbox(item)}
                >
                  ${thumbSrc
                    ? html`<img
                        src=${thumbSrc}
                        alt=${item.phase_label}
                        @error=${() => this._onImageError(item.image_url)}
                      />`
                    : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
                </button>
              `
            : nothing}
        </div>
      `;
    }

    const catColor = _CAT_COLORS[item.category || "note"] || "#607d8b";
    const entryId = item.entry_id || "";
    const isEditing = Boolean(entryId) && this._editingEntry?.entryId === entryId;
    const isConfirmingDel =
      Boolean(entryId) && this._confirmDeleteEntryId === entryId;
    const categories = payload.categories || [];

    return html`
      <div
        class="jr-item is-journal"
        style="--cat-color: ${catColor}"
        data-timeline-kind="journal"
        data-entry-id=${entryId || nothing}
      >
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <span class="jr-dot" style="--cat-color: ${catColor}"></span>
              ${item.category_label || item.category} · ${dayPrefix} ${item.run_day ?? 1} ·
              ${item.phase_label}
            </span>
            <span class="jr-item-right">
              <span>${ts}</span>
              ${entryId
                ? html`
                    <button
                      type="button"
                      class="jr-icon-btn"
                      data-edit-entry=${entryId}
                      aria-label=${L.edit_entry_btn || "Edit entry"}
                      title=${L.edit_entry_btn || "Edit entry"}
                      @click=${() => {
                        if (isEditing) {
                          this._editingEntry = null;
                        } else {
                          this._startEditEntry(item);
                        }
                      }}
                    >
                      <ha-icon icon="mdi:pencil-outline"></ha-icon>
                    </button>
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-entry=${entryId}
                      aria-label=${L.delete_entry_btn || "Delete entry"}
                      title=${L.delete_entry_btn || "Delete entry"}
                      @click=${() => {
                        this._editingEntry = null;
                        this._confirmDeleteEntryId = isConfirmingDel ? null : entryId;
                      }}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `
                : nothing}
            </span>
          </div>

          ${isEditing && this._editingEntry
            ? html`
                <form
                  class="jr-panel"
                  data-edit-entry-form=${entryId}
                  @submit=${this._onSaveEntryEdit}
                >
                  <div class="jr-cat-pills">
                    ${categories.map((cat) => {
                      const cColor = _CAT_COLORS[cat.id] || "#607d8b";
                      const sel = this._editingEntry?.category === cat.id;
                      return html`
                        <button
                          type="button"
                          class="jr-cat-pill ${sel ? "is-selected" : ""}"
                          style="--cat-color: ${cColor}"
                          data-edit-cat=${cat.id}
                          @click=${() => {
                            if (this._editingEntry) {
                              this._editingEntry = {
                                ...this._editingEntry,
                                category: cat.id,
                              };
                            }
                          }}
                        >
                          <span class="jr-dot"></span>
                          ${cat.label}
                        </button>
                      `;
                    })}
                  </div>
                  <textarea
                    class="jr-textarea"
                    data-edit-text=${entryId}
                    maxlength="1000"
                    .value=${this._editingEntry.text}
                    @input=${(ev: Event) => {
                      if (this._editingEntry) {
                        this._editingEntry = {
                          ...this._editingEntry,
                          text: (ev.target as HTMLTextAreaElement).value,
                        };
                      }
                    }}
                  ></textarea>
                  <div class="jr-field">
                    <label>${L.date_time_label || "Date & time"}</label>
                    <input
                      class="jr-input"
                      type="datetime-local"
                      data-edit-ts=${entryId}
                      .value=${this._editingEntry.timestampLocal}
                      @input=${(ev: Event) => {
                        if (this._editingEntry) {
                          this._editingEntry = {
                            ...this._editingEntry,
                            timestampLocal: (ev.target as HTMLInputElement).value,
                          };
                        }
                      }}
                    />
                  </div>
                  <div class="jr-composer-foot">
                    <div class="jr-form-btns">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${() => {
                          this._editingEntry = null;
                        }}
                      >
                        ${L.cancel_btn || "Cancel"}
                      </button>
                      <button
                        type="submit"
                        class="jr-submit-btn"
                        data-save-entry-edit=${entryId}
                        ?disabled=${this._submitting || !this._editingEntry.text.trim()}
                      >
                        ${L.save_changes_btn || "Save changes"}
                      </button>
                    </div>
                  </div>
                </form>
              `
            : html`<div class="jr-item-text">${item.text}</div>`}

          ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}

          ${isConfirmingDel
            ? html`
                <div class="jr-confirm-bar" data-confirm-delete-entry=${entryId}>
                  <span>${L.confirm_delete_entry || "Delete this journal entry?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${() => {
                        this._confirmDeleteEntryId = null;
                      }}
                    >
                      ${L.cancel_btn || "Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-entry-yes=${entryId}
                      ?disabled=${this._submitting}
                      @click=${() => this._onDeleteEntry(entryId)}
                    >
                      ${L.confirm_yes || "Delete"}
                    </button>
                  </span>
                </div>
              `
            : nothing}
        </div>
        ${item.image_url
          ? html`
              <button
                type="button"
                class="jr-inline-photo"
                data-media-path=${item.image_url}
                aria-label=${L.open_photo || "Open photo"}
                @click=${() => this._openPhotoUrlLightbox(item)}
              >
                ${thumbSrc
                  ? html`<img
                      src=${thumbSrc}
                      alt=${item.phase_label}
                      @error=${() => this._onImageError(item.image_url)}
                    />`
                  : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`}
              </button>
            `
          : nothing}
      </div>
    `;
  }

  private _renderLightbox(L: Record<string, string>): TemplateResult | typeof nothing {
    const lb = this._lightbox;
    if (!lb) return nothing;
    const snaps = this._payload?.snapshots || [];
    const canNav = lb.snapshotIndex != null && snaps.length > 1;
    const canDelete = Boolean(lb.filePath);

    return html`
      <div
        class="jr-lightbox-backdrop"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jr-lb-title"
        @click=${(ev: Event) => {
          if (ev.target === ev.currentTarget) this._closeLightbox();
        }}
      >
        <div class="jr-lightbox-dialog">
          <div class="jr-lightbox-head">
            <div>
              <div class="jr-lightbox-title" id="jr-lb-title">${lb.title}</div>
              ${lb.subtitle ? html`<div class="jr-lightbox-sub">${lb.subtitle}</div>` : nothing}
            </div>
            <div class="jr-lightbox-head-actions">
              ${canDelete
                ? html`
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-lightbox-delete="true"
                      aria-label=${L.delete_snapshot_btn || "Delete photo"}
                      @click=${() => {
                        this._confirmLightboxDelete = !this._confirmLightboxDelete;
                      }}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                      ${L.delete_snapshot_btn || "Delete photo"}
                    </button>
                  `
                : nothing}
              <button
                type="button"
                class="jr-chip-btn"
                data-close-lightbox="true"
                @click=${() => {
                  this._closeLightbox();
                }}
              >
                ✕ ${L.close || "Close"}
              </button>
            </div>
          </div>

          ${canDelete && this._confirmLightboxDelete
            ? html`
                <div class="jr-lightbox-confirm">
                  <div class="jr-confirm-bar" data-confirm-lightbox-delete="true">
                    <span>${L.confirm_delete_snapshot || "Delete this photo permanently?"}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="jr-chip-btn"
                        @click=${() => {
                          this._confirmLightboxDelete = false;
                        }}
                      >
                        ${L.cancel_btn || "Cancel"}
                      </button>
                      <button
                        type="button"
                        class="jr-chip-btn is-danger"
                        data-confirm-lightbox-yes="true"
                        ?disabled=${this._submitting}
                        @click=${() => {
                          if (lb.filePath) void this._onDeleteSnapshot(lb.filePath);
                        }}
                      >
                        ${L.confirm_yes || "Delete"}
                      </button>
                    </span>
                  </div>
                </div>
              `
            : nothing}

          <div class="jr-lightbox-stage">
            ${this._mediaUrls[lb.path]
              ? html`<img
                  src=${this._mediaUrls[lb.path]}
                  alt=${lb.title}
                  @error=${() => this._onImageError(lb.path)}
                />`
              : html`<div class="jr-thumb-placeholder">
                  <ha-icon icon="mdi:camera-outline"></ha-icon>
                </div>`}
          </div>
          ${canNav
            ? html`
                <div class="jr-lightbox-nav">
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${() => this._stepLightbox(-1)}
                  >
                    ← ${L.prev || "Previous"}
                  </button>
                  <span class="jr-lightbox-sub">
                    ${(lb.snapshotIndex ?? 0) + 1} / ${snaps.length}
                  </span>
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${() => this._stepLightbox(1)}
                  >
                    ${L.next || "Next"} →
                  </button>
                </div>
              `
            : nothing}
        </div>
      </div>
    `;
  }

  protected override render(): TemplateResult {
    const payload = this._payload;
    const L = payload?.labels || {};
    const showHeader = this._config.show_header !== false;

    if (this._error) {
      return html`<ha-card><div class="jr-empty" role="alert">${this._error}</div></ha-card>`;
    }
    if (!payload) {
      return html`<ha-card><div class="jr-empty">${L.loading || "Loading journal…"}</div></ha-card>`;
    }
    if (!payload.found || !payload.selected_run) {
      return html`
        <ha-card>
          <div class="jr-empty">
            ${payload.empty_message || L.empty_no_growbox || "No loaded KrautControl growbox found."}
          </div>
        </ha-card>
      `;
    }

    const run = payload.selected_run;
    const runs = payload.runs || [run];
    const macro = buildMacroTimeline(
      run,
      payload.phases,
      payload.snapshots,
      payload.timeline,
    );
    const activeDayBucket = this._selectedDateKey
      ? macro.daysByDate.get(this._selectedDateKey)
      : undefined;

    const allItems = payload.timeline || [];
    const filtered = allItems.filter((item) => {
      if (this._filter !== "all" && item.kind !== this._filter) return false;
      if (
        this._selectedPhaseFilter &&
        item.phase !== this._selectedPhaseFilter
      ) {
        return false;
      }
      if (
        this._selectedDateKey &&
        toLocalDateKey(item.timestamp_utc) !== this._selectedDateKey
      ) {
        return false;
      }
      return true;
    });
    const ordered = this._newestFirst ? filtered : [...filtered].reverse();

    const exportDisabled = this._downloading || !(payload.status_entity_id || this._config.entity);
    const zipAvailable = Boolean(
      run.export_zip_url || payload.export_zip_url || payload.entry_id,
    );
    const geneticsLabel = this._geneticsLabel(run.genetics_type, L);
    const isAuto = String(run.genetics_type || "").trim().toLowerCase() === "autoflower";

    const metaParts: TemplateResult[] = [];
    if (run.cultivar) {
      metaParts.push(html`<span class="jr-meta-item"><strong>${run.cultivar}</strong></span>`);
    }
    if (run.breeder) {
      metaParts.push(html`<span class="jr-meta-item">${run.breeder}</span>`);
    }
    if (typeof run.plant_count === "number" && run.plant_count > 0) {
      metaParts.push(
        html`<span class="jr-meta-item">${run.plant_count} ${L.plants_unit || "plants"}</span>`,
      );
    }
    if (run.substrate_note) {
      metaParts.push(html`<span class="jr-meta-item">${run.substrate_note}</span>`);
    }

    const selectedPhaseLabel = this._selectedPhaseFilter
      ? macro.segments.find((s) => s.phase === this._selectedPhaseFilter)?.phaseLabel ||
        this._selectedPhaseFilter
      : null;

    return html`
      <ha-card>
        ${showHeader
          ? html`
              <div class="jr-header">
                <div class="jr-title">
                  <ha-icon icon="mdi:notebook-edit-outline"></ha-icon>
                  ${L.title || "Grow Journal & Timeline"} · ${payload.growbox}
                </div>
              </div>
            `
          : nothing}

        <div class="jr-toolbar">
          <div class="jr-run-controls">
            <select
              class="jr-select kc-select"
              id="jr-run-select"
              aria-label=${L.run_switcher_label || "Select grow run"}
              .value=${run.run_id}
              @change=${this._onRunSwitch}
            >
              ${runs.map(
                (item) => html`
                  <option value=${item.run_id} ?selected=${item.run_id === run.run_id}>
                    ${this._runOptionLabel(item, L)}
                  </option>
                `,
              )}
            </select>

            <button
              type="button"
              class="jr-chip-btn ${this._editRunOpen ? "is-active" : ""}"
              data-toggle-edit-run="true"
              aria-expanded=${this._editRunOpen ? "true" : "false"}
              @click=${() => this._toggleEditRun(run)}
            >
              <ha-icon icon="mdi:pencil-outline"></ha-icon>
              ${L.edit_run_btn || "Edit run"}
            </button>
          </div>

          <div class="jr-actions-right">
            <button
              type="button"
              class="jr-chip-btn is-primary"
              data-toggle-composer="true"
              aria-expanded=${this._composerOpen ? "true" : "false"}
              @click=${() => this._toggleComposer(run)}
            >
              <ha-icon icon=${this._composerOpen ? "mdi:minus" : "mdi:plus"}></ha-icon>
              ${L.new_entry_btn || "New entry"}
            </button>

            <div class="jr-dl-group">
              ${runs.length > 1
                ? html`
                    <button
                      type="button"
                      class="jr-chip-btn ${this._exportScope === "all" ? "is-active" : ""}"
                      data-export-scope="true"
                      aria-pressed=${this._exportScope === "all" ? "true" : "false"}
                      @click=${() => {
                        this._exportScope = this._exportScope === "all" ? "run" : "all";
                      }}
                    >
                      ${this._exportScope === "all"
                        ? L.export_scope_all || "All runs"
                        : L.export_scope_run || "This run"}
                    </button>
                  `
                : nothing}
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="markdown"
                ?disabled=${exportDisabled}
                @click=${() => this._onDownloadReport("markdown")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                MD
              </button>
              <button
                type="button"
                class="jr-chip-btn"
                data-journal-export="json"
                ?disabled=${exportDisabled}
                @click=${() => this._onDownloadReport("json")}
              >
                <ha-icon icon="mdi:download-outline"></ha-icon>
                JSON
              </button>
              ${zipAvailable
                ? html`
                    <button
                      type="button"
                      class="jr-chip-btn"
                      data-journal-export="zip"
                      ?disabled=${this._downloading}
                      @click=${() => this._onDownloadReport("zip")}
                    >
                      <ha-icon icon="mdi:folder-zip-outline"></ha-icon>
                      ${L.export_zip_btn || "ZIP"}
                    </button>
                    <kc-tooltip
                      label=${L.export_zip_btn || "ZIP"}
                      text=${L.export_zip_tooltip ||
                        "ZIP bundle with Markdown, JSON, photos & timelapse"}
                    ></kc-tooltip>
                  `
                : nothing}
            </div>
          </div>
        </div>

        <div class="jr-kpis">
          <span class="jr-kpi ${run.status === "active" ? "is-active-run" : ""}">
            <ha-icon
              icon=${run.status === "active"
                ? "mdi:check-circle-outline"
                : "mdi:archive-check-outline"}
            ></ha-icon>
            ${run.status === "active"
              ? run.active_phase_label || L.status_active || "Active"
              : L.status_completed || "Archived"}
          </span>
          ${geneticsLabel
            ? html`
                <span
                  class="jr-kpi is-genetics ${isAuto ? "is-auto" : ""}"
                  data-genetics-badge="true"
                  data-genetics-type=${String(run.genetics_type || "")}
                >
                  <ha-icon
                    icon=${isAuto ? "mdi:sprout" : "mdi:sun-clock-outline"}
                  ></ha-icon>
                  ${geneticsLabel}
                </span>
              `
            : nothing}
          <span class="jr-kpi">${L.day_prefix || "Day"} ${run.total_days}</span>
          ${run.flower_days > 0
            ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:flower-outline"></ha-icon>
                  ${run.flower_days} ${L.days_unit || "d"}
                </span>
              `
            : nothing}
          <span class="jr-kpi">
            <ha-icon icon="mdi:flash-outline"></ha-icon>
            ${run.total_energy_kwh} kWh
          </span>
          ${typeof run.dry_yield_grams === "number" && run.dry_yield_grams > 0
            ? html`
                <span class="jr-kpi" data-yield-badge="true">
                  <ha-icon icon="mdi:scale-balance"></ha-icon>
                  ${run.dry_yield_grams} ${L.yield_unit || "g dry"}
                </span>
              `
            : nothing}
          ${typeof run.yield_grams_per_kwh === "number" &&
          Number.isFinite(run.yield_grams_per_kwh)
            ? html`
                <span class="jr-kpi is-efficiency" data-efficiency-badge="true">
                  ${run.yield_grams_per_kwh.toFixed(2)} g/kWh
                </span>
              `
            : nothing}
          ${run.average_stability_score != null
            ? html`
                <span class="jr-kpi">
                  <ha-icon icon="mdi:shield-check-outline"></ha-icon>
                  ${run.average_stability_score}%
                </span>
              `
            : nothing}
          <span class="jr-kpi">
            <ha-icon icon="mdi:note-text-outline"></ha-icon>
            ${run.journal_count}
          </span>
          <span class="jr-kpi">
            <ha-icon icon="mdi:camera-outline"></ha-icon>
            ${run.snapshot_count}
          </span>
        </div>

        ${metaParts.length
          ? html`<div class="jr-meta-line" data-run-meta-line="true">${metaParts}</div>`
          : nothing}

        ${this._renderEditRunPanel(run, L)}
        ${this._renderComposer(payload, run, L)}

        ${this._feedbackText &&
        (this._feedbackKind === "is-error" || this._feedbackKind === "is-warn")
          ? html`<div
              class="jr-feedback kc-alert ${this._feedbackKind}"
              role=${this._feedbackKind === "is-error" ? "alert" : "status"}
            >
              <span>${this._feedbackText}</span>
              <button
                type="button"
                class="kc-alert-dismiss"
                aria-label="Dismiss"
                @click=${() => {
                  this._feedbackText = "";
                  this._feedbackKind = "";
                }}
              >
                ✕
              </button>
            </div>`
          : this._feedbackText
            ? html`<div class="jr-feedback ${this._feedbackKind}" role="status">
                ${this._feedbackText}
              </div>`
            : nothing}

        ${this._renderMacroTimeline(macro, L)}
        ${this._renderDaySummary(activeDayBucket, L)}

        ${run.notes
          ? html`<div class="jr-run-notes">
              <strong>${L.closing_notes || "Closing notes"}:</strong> ${run.notes}
            </div>`
          : nothing}

        ${this._renderGallery(payload, run, payload.snapshots || [], L)}

        <div class="jr-filters">
          <div class="jr-filter-pills">
            ${(
              [
                ["all", L.filter_all || "All"],
                ["journal", L.filter_notes || "Notes"],
                ["phase", L.filter_phases || "Phases"],
                ["snapshot", L.filter_photos || "Photos"],
              ] as const
            ).map(
              ([key, label]) => html`
                <button
                  type="button"
                  class="jr-chip-btn ${this._filter === key ? "is-active" : ""}"
                  data-filter=${key}
                  aria-pressed=${this._filter === key ? "true" : "false"}
                  @click=${() => {
                    this._filter = key;
                  }}
                >
                  ${label}
                </button>
              `,
            )}
            ${selectedPhaseLabel
              ? html`
                  <button
                    type="button"
                    class="jr-chip-btn is-active"
                    data-clear-phase-filter="true"
                    @click=${() => {
                      this._selectedPhaseFilter = null;
                    }}
                  >
                    ${selectedPhaseLabel} ✕
                  </button>
                `
              : nothing}
          </div>
          <button
            type="button"
            class="jr-chip-btn"
            data-toggle-sort="true"
            aria-pressed=${this._newestFirst ? "true" : "false"}
            @click=${() => {
              this._newestFirst = !this._newestFirst;
            }}
          >
            ${this._newestFirst ? `↓ ${L.sort_newest || "Newest"}` : `↑ ${L.sort_oldest || "Oldest"}`}
          </button>
        </div>

        ${ordered.length
          ? html`
              <div class="jr-timeline">
                ${ordered.map((item) => this._renderTimelineItem(item, payload, L))}
              </div>
            `
          : html`<div class="jr-empty">${L.empty_timeline || "No journal entries or milestones yet."}</div>`}
      </ha-card>
      ${this._renderLightbox(L)}
    `;
  }
}

defineElementOnce("kraut-control-journal-card", KrautControlJournalCard);

registerCustomCard({
  type: "kraut-control-journal-card",
  name: "KrautControl Grow Journal & Photo Timeline",
  description:
    "Run switcher, editable run metadata, backdatable grow notes with automatic climate context, two-level interactive phase/calendar timeline, authenticated camera snapshot gallery, and MD/JSON/ZIP downloads.",
  preview: true,
});
