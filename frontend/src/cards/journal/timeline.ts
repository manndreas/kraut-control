/**
 * Pure grow-timeline, calendar-grid, and date-conversion helpers for
 * `custom:kraut-control-journal-card`.
 */

import { formatDateTime } from "../../shared/format.ts";
import { PHASE_COLORS, phaseAccentColor } from "../../shared/phases.ts";
import { matchesSearchTokens } from "../../shared/search.ts";
import type {
  JournalPhaseSegment,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../../types.ts";
import { isLongJournalContent } from "./formatters.ts";

export { PHASE_COLORS };

const DAY_MS = 86_400_000;
const MAX_DATE_MS = 8_640_000_000_000_000;
const MAX_PHASE_WEIGHT_DAYS = 36_500;

const _LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/i;
const _LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const _ISO_TZ_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-](\d{2}):?(\d{2}))$/i;
const _DATE_PREFIX_RE = /^(\d{4}-\d{2}-\d{2})/;

function _makeLocalDate(
  year: number,
  month0: number,
  day: number,
  hour: number,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  // Seed at local noon and use setFullYear so years 0..99 do not map to 1900..1999
  // and intermediate DST midnight gaps cannot skew the target day.
  const d = new Date(2000, 0, 1, 12, 0, 0, 0);
  d.setFullYear(year, month0, day);
  d.setHours(hour, minute, second, ms);
  return d;
}

function _formatLocalDateKey(d: Date): string {
  const year = d.getFullYear();
  const yyyy = year < 0 ? `-${String(-year).padStart(4, "0")}` : String(year).padStart(4, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function _parseFractionMs(frac: string | undefined): number {
  if (!frac) return 0;
  return Number(frac.slice(0, 3).padEnd(3, "0"));
}

function _parseIsoWithTzMatch(m: RegExpExecArray): number {
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const ms = _parseFractionMs(m[7]);
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, ms);
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    d.getUTCHours() !== hour ||
    d.getUTCMinutes() !== minute
  ) {
    return Number.NaN;
  }
  let offsetMs = 0;
  const tz = m[8];
  if (tz.length > 1) {
    const tzHour = Number(m[9]);
    const tzMin = Number(m[10]);
    if (tzHour > 23 || tzMin > 59) return Number.NaN;
    const sign = tz[0] === "-" ? -1 : 1;
    offsetMs = sign * (tzHour * 60 + tzMin) * 60_000;
  }
  return d.getTime() - offsetMs;
}

function _parseLocalDateTimeMatch(m: RegExpExecArray): Date | null {
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = m[6] ? Number(m[6]) : 0;
  const ms = _parseFractionMs(m[7]);
  const d = _makeLocalDate(year, month - 1, day, hour, minute, second, ms);
  // Reject JS Date rollover (e.g. Feb 31, 24:00, :60) and spring-forward DST gaps.
  if (
    d.getFullYear() !== year ||
    d.getMonth() !== month - 1 ||
    d.getDate() !== day ||
    d.getHours() !== hour ||
    d.getMinutes() !== minute
  ) {
    return null;
  }
  return d;
}

function _parseLocalDateMatch(m: RegExpExecArray, hour = 0): Date | null {
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = _makeLocalDate(year, month - 1, day, hour);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1) {
    return null;
  }
  return d;
}

function _parseTimestampMs(raw: string | null | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return Number.NaN;
  const tzMatch = _ISO_TZ_DATETIME_RE.exec(trimmed);
  if (tzMatch) return _parseIsoWithTzMatch(tzMatch);
  const localDtMatch = _LOCAL_DATETIME_RE.exec(trimmed);
  if (localDtMatch) {
    const d = _parseLocalDateTimeMatch(localDtMatch);
    return d ? d.getTime() : Number.NaN;
  }
  const localDateMatch = _LOCAL_DATE_RE.exec(trimmed);
  if (localDateMatch) {
    const d = _parseLocalDateMatch(localDateMatch);
    return d ? d.getTime() : Number.NaN;
  }
  const ms = Date.parse(trimmed);
  return Number.isFinite(ms) ? ms : Number.NaN;
}

/** Convert an ISO timestamp string to a local calendar key ``YYYY-MM-DD``. */
export function toLocalDateKey(iso: string | null | undefined): string {
  const trimmed = iso?.trim();
  if (!trimmed) return "";
  // Preserve date-only YYYY-MM-DD inputs as local calendar keys (Date.parse treats them as UTC).
  const dateMatch = _LOCAL_DATE_RE.exec(trimmed);
  if (dateMatch) {
    return _parseLocalDateMatch(dateMatch) ? trimmed : "";
  }
  const ms = _parseTimestampMs(trimmed);
  if (!Number.isFinite(ms)) {
    const m = _DATE_PREFIX_RE.exec(trimmed);
    return m ? m[1] : "";
  }
  return _formatLocalDateKey(new Date(ms));
}

/** Format a ``YYYY-MM-DD`` key concisely in the user's locale (e.g. ``14.06.`` or ``Jun 14``). */
export function formatShortDate(dateKey: string, lang: string): string {
  const m = _LOCAL_DATE_RE.exec(dateKey.trim());
  if (!m) return dateKey;
  // Anchor at local noon (not UTC or local 00:00) to avoid TZ and DST midnight day shifts.
  const d = _parseLocalDateMatch(m, 12);
  if (!d) return dateKey;
  return formatDateTime(d, { month: "short", day: "2-digit" }, lang);
}

/** Format month + year label for the calendar header (e.g. ``June 2026``). */
export function formatCalendarMonthLabel(year: number, month0: number, lang: string): string {
  if (!Number.isFinite(year) || !Number.isFinite(month0)) return "—";
  // Anchor at local noon so midnight DST transitions cannot shift the formatted month.
  const d = _makeLocalDate(Math.trunc(year), Math.trunc(month0), 1, 12);
  return formatDateTime(d, { month: "long", year: "numeric" }, lang);
}

/** Convert an ISO timestamp to an HTML ``<input type="datetime-local">`` value (``YYYY-MM-DDTHH:mm``). */
export function isoToDatetimeLocal(iso: string | null | undefined): string {
  const ms = _parseTimestampMs(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const year = d.getFullYear();
  // HTML `<input type="datetime-local">` requires a 4-digit non-negative year.
  if (year < 0 || year > 9999) return "";
  const yyyy = String(year).padStart(4, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

/** Convert an HTML ``datetime-local`` value (``YYYY-MM-DDTHH:mm``) into an ISO-8601 UTC string. */
export function datetimeLocalToIso(value: string | null | undefined): string | null {
  const raw = value?.trim();
  if (!raw) return null;

  const dtMatch = _LOCAL_DATETIME_RE.exec(raw);
  if (dtMatch) {
    const d = _parseLocalDateTimeMatch(dtMatch);
    return d ? d.toISOString() : null;
  }

  // Parse date-only inputs in local time (Date.parse treats YYYY-MM-DD as UTC midnight).
  const dateMatch = _LOCAL_DATE_RE.exec(raw);
  if (dateMatch) {
    const d = _parseLocalDateMatch(dateMatch);
    return d ? d.toISOString() : null;
  }

  // Strictly validate explicit-TZ ISO strings to reject V8 date rollovers and loose parses.
  const tzMatch = _ISO_TZ_DATETIME_RE.exec(raw);
  if (tzMatch) {
    const ms = _parseIsoWithTzMatch(tzMatch);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return null;
}

export interface DayClimateSummary {
  sampleCount: number;
  tempMin: number | null;
  tempAvg: number | null;
  tempMax: number | null;
  rhMin: number | null;
  rhAvg: number | null;
  rhMax: number | null;
  vpdMin: number | null;
  vpdAvg: number | null;
  vpdMax: number | null;
}

export interface MacroPhaseBarSegment {
  phase: string;
  phaseLabel: string;
  color: string;
  startedAt: string;
  endedAt: string | null;
  durationDays: number;
  startPct: number;
  widthPct: number;
}

export interface GrowDayBucket {
  dateKey: string;
  runDay: number;
  phase: string;
  phaseLabel: string;
  positionPct: number;
  photoCount: number;
  noteCount: number;
  hasMilestone: boolean;
  hasPhaseChange: boolean;
  snapshots: JournalSnapshotItem[];
  climateSummary: DayClimateSummary | null;
}

export interface MacroTimelineModel {
  startMs: number;
  endMs: number;
  startDateKey: string;
  endDateKey: string;
  totalDays: number;
  segments: MacroPhaseBarSegment[];
  days: GrowDayBucket[];
  daysByDate: Map<string, GrowDayBucket>;
}

function _computeStats(vals: readonly number[]): { min: number; avg: number; max: number } | null {
  if (!vals.length) return null;
  let min = vals[0] + 0;
  let max = vals[0] + 0;
  let sum = 0;
  for (const raw of vals) {
    const v = raw + 0;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  const rawAvg = Number.isFinite(sum)
    ? sum / vals.length
    : vals.reduce((acc, v) => acc + v / vals.length, 0);
  return { min, avg: rawAvg + 0, max };
}

function _normalizeFilterText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function _normalizeFilterKey(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase();
  return trimmed ? trimmed : null;
}

function _normalizeFilterTag(value: string | null | undefined): string | null {
  const trimmed = value?.normalize("NFC").trim().toLowerCase();
  return trimmed ? trimmed : null;
}

function _hasTag(tags: readonly string[] | null | undefined, targetTagKey: string): boolean {
  if (!tags || tags.length === 0) return false;
  return tags.some((t) => _normalizeFilterTag(t) === targetTagKey);
}

function _resolveTimelineBounds(
  run: JournalRunSummary,
  phases: readonly JournalPhaseSegment[],
  snapshots: readonly JournalSnapshotItem[],
  timeline: readonly JournalTimelineItem[],
  safeNowMs: number,
): { startMs: number; endMs: number; spanMs: number; totalDays: number } {
  const parsedStart = _parseTimestampMs(run.started_at);
  const parsedFinish = _parseTimestampMs(run.finished_at);

  let startMs = Number.isFinite(parsedStart) ? parsedStart : Number.NaN;
  let endMs = Number.isFinite(parsedFinish)
    ? parsedFinish
    : run.status === "active"
      ? safeNowMs
      : Number.NaN;

  // Track min/max event timestamps in one pass to avoid Math.min/max spread stack limits.
  let minEventMs = Number.POSITIVE_INFINITY;
  let maxEventMs = Number.NEGATIVE_INFINITY;
  const trackMs = (ms: number): void => {
    if (!Number.isFinite(ms)) return;
    if (ms < minEventMs) minEventMs = ms;
    if (ms > maxEventMs) maxEventMs = ms;
  };

  for (const ph of phases) {
    trackMs(_parseTimestampMs(ph.started_at));
    trackMs(_parseTimestampMs(ph.ended_at));
  }
  for (const item of timeline) {
    trackMs(_parseTimestampMs(item.timestamp_utc));
  }
  for (const snap of snapshots) {
    trackMs(_parseTimestampMs(snap.captured_at));
  }

  const hasEvents = Number.isFinite(minEventMs);
  if (!Number.isFinite(startMs)) {
    startMs = hasEvents ? minEventMs : Math.max(-MAX_DATE_MS, safeNowMs - DAY_MS);
  }
  if (!Number.isFinite(endMs)) {
    endMs = hasEvents ? Math.max(maxEventMs, Math.min(MAX_DATE_MS, startMs + DAY_MS)) : safeNowMs;
  }
  if (hasEvents) {
    if (maxEventMs > endMs) endMs = maxEventMs;
    if (minEventMs < startMs) startMs = minEventMs;
  }
  if (endMs < startMs) {
    endMs = startMs;
  }

  // Floor span at 1 day so brand-new or single-event runs avoid zero-width division.
  const spanMs = Math.max(DAY_MS, endMs - startMs);
  const explicitTotalDays =
    typeof run.total_days === "number" && Number.isFinite(run.total_days) && run.total_days > 0
      ? Math.round(run.total_days)
      : 0;
  const totalDays = Math.max(1, explicitTotalDays || Math.ceil(spanMs / DAY_MS));
  return { startMs, endMs, spanMs, totalDays };
}

function _buildPhaseSegments(
  run: JournalRunSummary,
  phases: readonly JournalPhaseSegment[],
  startMs: number,
  endMs: number,
  totalDays: number,
): MacroPhaseBarSegment[] {
  const activePhase = run.active_phase?.trim() || "";
  const rawPhases: JournalPhaseSegment[] = phases.length
    ? phases
        .map((ph, idx) => ({ ph, idx, startMs: _parseTimestampMs(ph.started_at) }))
        .sort((a, b) => {
          const aValid = Number.isFinite(a.startMs);
          const bValid = Number.isFinite(b.startMs);
          if (aValid !== bValid) return aValid ? 1 : -1;
          if (aValid && a.startMs !== b.startMs) return a.startMs - b.startMs;
          return a.idx - b.idx;
        })
        .map((entry) => entry.ph)
    : activePhase
      ? [
          {
            phase: activePhase,
            phase_label: run.active_phase_label?.trim() || activePhase,
            started_at: new Date(startMs).toISOString(),
            ended_at: run.finished_at,
            duration_days: totalDays,
          },
        ]
      : [];

  if (rawPhases.length === 0) return [];

  const rawWeights = rawPhases.map((ph, idx) => {
    const sMs = _parseTimestampMs(ph.started_at);
    const nextPh = rawPhases[idx + 1];
    const nextStartMs = nextPh ? _parseTimestampMs(nextPh.started_at) : Number.NaN;
    const eMs = ph.ended_at
      ? _parseTimestampMs(ph.ended_at)
      : Number.isFinite(nextStartMs)
        ? nextStartMs
        : endMs;
    const explicitDur =
      typeof ph.duration_days === "number" &&
      Number.isFinite(ph.duration_days) &&
      ph.duration_days > 0
        ? ph.duration_days
        : null;
    const hasValidWindow = Number.isFinite(sMs) && Number.isFinite(eMs);
    const fallbackWeight = Math.min(MAX_PHASE_WEIGHT_DAYS, Math.max(1, explicitDur ?? 1)) * DAY_MS;
    const segMs = hasValidWindow ? Math.max(DAY_MS * 0.5, eMs - sMs) : fallbackWeight;
    // Ongoing phases (ended_at == null) use 1-based day numbering (floor + 1) to match
    // backend `phase_day` / `run_day` sensors and `close_open_phase_record`.
    const elapsedDays = ph.ended_at
      ? Math.max(1, Math.round(segMs / DAY_MS))
      : hasValidWindow
        ? Math.max(1, Math.floor(Math.max(0, eMs - sMs) / DAY_MS) + 1)
        : 1;
    const durDays = explicitDur ?? elapsedDays;
    return { ph, weight: segMs, durDays };
  });

  const totalWeight = rawWeights.reduce((acc, w) => acc + w.weight, 0);
  // Floor segment widths (6% for <= 8 phases, else 3%) so brief phases stay clickable,
  // then re-normalize to 100%.
  const minWidth = rawWeights.length <= 8 ? 6 : 3;
  const rawPcts = rawWeights.map((w) => Math.max(minWidth, (w.weight / totalWeight) * 100));
  const pctSum = rawPcts.reduce((a, b) => a + b, 0);

  const segments: MacroPhaseBarSegment[] = [];
  let cursor = 0;
  for (let i = 0; i < rawWeights.length; i += 1) {
    const widthPct = (rawPcts[i] / pctSum) * 100;
    const item = rawWeights[i];
    segments.push({
      phase: item.ph.phase,
      phaseLabel: item.ph.phase_label || item.ph.phase,
      color: phaseAccentColor(item.ph.phase),
      startedAt: item.ph.started_at,
      endedAt: item.ph.ended_at,
      durationDays: item.durDays,
      startPct: cursor,
      widthPct,
    });
    cursor += widthPct;
  }
  return segments;
}

interface DayAcc {
  dateKey: string;
  runDay: number;
  hasExplicitRunDay: boolean;
  phase: string;
  phaseLabel: string;
  firstTsMs: number;
  hasFiniteTs: boolean;
  photoCount: number;
  noteCount: number;
  hasMilestone: boolean;
  hasPhaseChange: boolean;
  snapshots: JournalSnapshotItem[];
  temps: number[];
  rhs: number[];
  vpds: number[];
  seenClimateKeys: Set<string>;
}

function _buildDayBuckets(
  snapshots: readonly JournalSnapshotItem[],
  timeline: readonly JournalTimelineItem[],
  startMs: number,
  spanMs: number,
): { days: GrowDayBucket[]; daysByDate: Map<string, GrowDayBucket> } {
  const accMap = new Map<string, DayAcc>();

  const ensureDay = (
    dateKey: string,
    rawTsMs: number,
    runDayHint: number | undefined,
    phase: string,
    phaseLabel: string,
  ): DayAcc => {
    const isFiniteTs = Number.isFinite(rawTsMs);
    const tsMs = isFiniteTs ? rawTsMs : startMs;
    const hasExplicit =
      typeof runDayHint === "number" && Number.isFinite(runDayHint) && runDayHint > 0;
    const normalizedHint = hasExplicit ? Math.max(1, Math.round(runDayHint)) : 0;
    const derivedDay = hasExplicit
      ? normalizedHint
      : Math.max(1, Math.floor((tsMs - startMs) / DAY_MS) + 1);

    let acc = accMap.get(dateKey);
    if (!acc) {
      acc = {
        dateKey,
        runDay: derivedDay,
        hasExplicitRunDay: hasExplicit,
        phase,
        phaseLabel,
        firstTsMs: tsMs,
        hasFiniteTs: isFiniteTs,
        photoCount: 0,
        noteCount: 0,
        hasMilestone: false,
        hasPhaseChange: false,
        snapshots: [],
        temps: [],
        rhs: [],
        vpds: [],
        seenClimateKeys: new Set<string>(),
      };
      accMap.set(dateKey, acc);
    } else {
      if (isFiniteTs && (!acc.hasFiniteTs || tsMs < acc.firstTsMs)) {
        acc.firstTsMs = tsMs;
        acc.hasFiniteTs = true;
      }
      // Prefer backend-provided run_day over a timestamp-derived estimate for the same day.
      if (hasExplicit && !acc.hasExplicitRunDay) {
        acc.runDay = normalizedHint;
        acc.hasExplicitRunDay = true;
      }
      if (phase && !acc.phase) {
        acc.phase = phase;
        acc.phaseLabel = phaseLabel;
      } else if (phase && phase === acc.phase && phaseLabel && !acc.phaseLabel) {
        acc.phaseLabel = phaseLabel;
      }
    }
    return acc;
  };

  const recordClimate = (
    acc: DayAcc,
    dedupKeys: readonly string[],
    temp: number | null | undefined,
    rh: number | null | undefined,
    vpd: number | null | undefined,
  ): void => {
    const hasTemp = typeof temp === "number" && Number.isFinite(temp);
    const hasRh = typeof rh === "number" && Number.isFinite(rh);
    const hasVpd = typeof vpd === "number" && Number.isFinite(vpd);
    // Skip empty climate records so a null-climate snapshot never blocks a real reading.
    if (!hasTemp && !hasRh && !hasVpd) return;
    for (const key of dedupKeys) {
      if (acc.seenClimateKeys.has(key)) return;
    }
    for (const key of dedupKeys) {
      acc.seenClimateKeys.add(key);
    }
    if (hasTemp) acc.temps.push(temp);
    if (hasRh) acc.rhs.push(rh);
    if (hasVpd) acc.vpds.push(vpd);
  };

  for (const snap of snapshots) {
    const dk = toLocalDateKey(snap.captured_at);
    if (!dk) continue;
    const acc = ensureDay(
      dk,
      _parseTimestampMs(snap.captured_at),
      snap.run_day,
      snap.phase,
      snap.phase_label,
    );
    acc.photoCount += 1;
    acc.snapshots.push(snap);
    if (snap.starred || _hasTag(snap.tags, "milestone")) {
      acc.hasMilestone = true;
    }
    const snapKeys: string[] = [];
    if (snap.entry_id) snapKeys.push(`entry:${snap.entry_id}`);
    if (snap.file_path) snapKeys.push(`snap:${snap.file_path}`);
    recordClimate(acc, snapKeys, snap.canopy_temp_c, snap.canopy_rh_pct, snap.leaf_vpd_kpa);
  }

  for (const item of timeline) {
    const dk = toLocalDateKey(item.timestamp_utc);
    if (!dk) continue;
    const acc = ensureDay(
      dk,
      _parseTimestampMs(item.timestamp_utc),
      item.run_day,
      item.phase,
      item.phase_label,
    );
    const hasCuttingsCount =
      typeof item.cuttings_count === "number" &&
      Number.isFinite(item.cuttings_count) &&
      item.cuttings_count > 0;
    const hasTextOrStructured = Boolean(
      item.title?.trim() ||
        item.content?.trim() ||
        item.trichome_reading ||
        hasCuttingsCount ||
        item.ai_metadata,
    );
    if (hasTextOrStructured || !item.media?.length) {
      acc.noteCount += 1;
    }
    if (item.starred || _hasTag(item.tags, "milestone")) {
      acc.hasMilestone = true;
    }
    if (_hasTag(item.tags, "phase_change")) {
      acc.hasPhaseChange = true;
    }
    const itemKeys: string[] = [];
    const itemEntryId = item.entry_id || item.id;
    if (itemEntryId) itemKeys.push(`entry:${itemEntryId}`);
    if (item.media?.length === 1 && !hasTextOrStructured && item.media[0].file_path) {
      itemKeys.push(`snap:${item.media[0].file_path}`);
    }
    recordClimate(acc, itemKeys, item.canopy_temp_c, item.canopy_rh_pct, item.leaf_vpd_kpa);
  }

  const days: GrowDayBucket[] = [];
  const daysByDate = new Map<string, GrowDayBucket>();

  const sortedAcc = [...accMap.values()].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1));
  for (const acc of sortedAcc) {
    const rawPct = ((acc.firstTsMs - startMs) / spanMs) * 100;
    // Clamp to [2%, 98%] so translateX(-50%) marker dots do not clip at the bar edges.
    const positionPct = Math.max(2, Math.min(98, rawPct));
    const tStats = _computeStats(acc.temps);
    const rStats = _computeStats(acc.rhs);
    const vStats = _computeStats(acc.vpds);
    const sampleCount = Math.max(acc.temps.length, acc.rhs.length, acc.vpds.length);
    const climateSummary: DayClimateSummary | null =
      sampleCount > 0
        ? {
            sampleCount,
            tempMin: tStats ? tStats.min : null,
            tempAvg: tStats ? tStats.avg : null,
            tempMax: tStats ? tStats.max : null,
            rhMin: rStats ? rStats.min : null,
            rhAvg: rStats ? rStats.avg : null,
            rhMax: rStats ? rStats.max : null,
            vpdMin: vStats ? vStats.min : null,
            vpdAvg: vStats ? vStats.avg : null,
            vpdMax: vStats ? vStats.max : null,
          }
        : null;

    const bucket: GrowDayBucket = {
      dateKey: acc.dateKey,
      runDay: acc.runDay,
      phase: acc.phase,
      phaseLabel: acc.phaseLabel,
      positionPct,
      photoCount: acc.photoCount,
      noteCount: acc.noteCount,
      hasMilestone: acc.hasMilestone,
      hasPhaseChange: acc.hasPhaseChange,
      snapshots: acc.snapshots,
      climateSummary,
    };
    days.push(bucket);
    daysByDate.set(acc.dateKey, bucket);
  }

  return { days, daysByDate };
}

/** Build the two-level macro phase bar and per-day activity/climate buckets for a grow run. */
export function buildMacroTimeline(
  run: JournalRunSummary,
  phases: readonly JournalPhaseSegment[] | undefined,
  snapshots: readonly JournalSnapshotItem[] | undefined,
  timeline: readonly JournalTimelineItem[] | undefined,
  nowMs: number = Date.now(),
): MacroTimelineModel {
  const safePhases = phases ?? [];
  const safeSnaps = snapshots ?? [];
  const safeTimeline = timeline ?? [];
  const safeNowMs = Number.isFinite(nowMs) && Math.abs(nowMs) <= MAX_DATE_MS ? nowMs : Date.now();

  const { startMs, endMs, spanMs, totalDays } = _resolveTimelineBounds(
    run,
    safePhases,
    safeSnaps,
    safeTimeline,
    safeNowMs,
  );
  const segments = _buildPhaseSegments(run, safePhases, startMs, endMs, totalDays);
  const { days, daysByDate } = _buildDayBuckets(safeSnaps, safeTimeline, startMs, spanMs);

  return {
    startMs,
    endMs,
    startDateKey: _formatLocalDateKey(new Date(startMs)),
    endDateKey: _formatLocalDateKey(new Date(endMs)),
    totalDays,
    segments,
    days,
    daysByDate,
  };
}

export interface CalendarCell {
  dateKey: string | null;
  dayNum: number | null;
  inRunRange: boolean;
  bucket: GrowDayBucket | null;
}

/** Build a Monday-first calendar grid for ``(year, month0)`` annotated with grow-day buckets. */
export function buildCalendarMonthGrid(
  year: number,
  month0: number,
  daysByDate: ReadonlyMap<string, GrowDayBucket>,
  runStartKey: string,
  runEndKey: string,
): CalendarCell[] {
  if (!Number.isFinite(year) || !Number.isFinite(month0)) {
    return [];
  }
  const firstDay = _makeLocalDate(Math.trunc(year), Math.trunc(month0), 1, 12);
  if (!Number.isFinite(firstDay.getTime()) || firstDay.getFullYear() < 0) {
    return [];
  }
  const normYear = firstDay.getFullYear();
  const normMonth0 = firstDay.getMonth();
  const daysInMonth = _makeLocalDate(normYear, normMonth0 + 1, 0, 12).getDate();
  // JS getDay(): Sun=0, Mon=1..Sat=6 -> Monday-first offset: Mon=0..Sun=6
  const leadingBlanks = (firstDay.getDay() + 6) % 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ dateKey: null, dayNum: null, inRunRange: false, bucket: null });
  }

  const yyyy = String(normYear).padStart(4, "0");
  const mm = String(normMonth0 + 1).padStart(2, "0");
  const startBound = runStartKey.trim();
  const endBound = runEndKey.trim();
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dd = String(day).padStart(2, "0");
    const dateKey = `${yyyy}-${mm}-${dd}`;
    const inRunRange = (!startBound || dateKey >= startBound) && (!endBound || dateKey <= endBound);
    cells.push({
      dateKey,
      dayNum: day,
      inRunRange,
      bucket: daysByDate.get(dateKey) ?? null,
    });
  }

  const trailing = (7 - (cells.length % 7)) % 7;
  for (let i = 0; i < trailing; i += 1) {
    cells.push({ dateKey: null, dayNum: null, inRunRange: false, bucket: null });
  }
  return cells;
}

export interface TimelinePhaseGroup {
  key: string;
  phase: string;
  phaseLabel: string;
  color: string;
  durationDays: number | null;
  isOngoing: boolean;
  dateRange: string;
  /** Bare `phase_change` entry folded into this section's header (keeps unified edit/star/delete). */
  headerEntry: JournalTimelineItem | null;
  /** Standard timeline entries rendered beneath the phase header. */
  items: JournalTimelineItem[];
}

/** True when a `phase_change` entry has no media, rich/multiline content, trichomes, AI metadata, or extra tags. */
export function isCompactPhaseChangeEntry(item: JournalTimelineItem): boolean {
  const tags = item.tags || [];
  const trimmedTitle = item.title?.trim() ?? "";
  const trimmedContent = item.content?.trim() ?? "";
  const hasBothTitleAndContent = Boolean(trimmedTitle && trimmedContent);
  const hasMultilineOrLongContent =
    Boolean(trimmedContent) &&
    (/[\r\n]/.test(trimmedContent) || isLongJournalContent(trimmedContent));
  return (
    tags.length === 1 &&
    _normalizeFilterTag(tags[0]) === "phase_change" &&
    !(item.media && item.media.length > 0) &&
    !hasBothTitleAndContent &&
    !hasMultilineOrLongContent &&
    !item.trichome_reading &&
    !item.ai_metadata
  );
}

function _matchSegmentForGroup(
  phase: string,
  items: readonly JournalTimelineItem[],
  segments: readonly MacroPhaseBarSegment[],
): MacroPhaseBarSegment | null {
  if (!phase) return null;
  const candidates: Array<{ seg: MacroPhaseBarSegment; index: number }> = [];
  for (let i = 0; i < segments.length; i += 1) {
    if (segments[i].phase === phase) {
      candidates.push({ seg: segments[i], index: i });
    }
  }
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0].seg;

  let sampleMs: number | undefined;
  for (const it of items) {
    const ms = _parseTimestampMs(it.timestamp_utc);
    if (Number.isFinite(ms)) {
      sampleMs = ms;
      break;
    }
  }
  if (sampleMs !== undefined) {
    for (const { seg, index } of candidates) {
      const startMs = _parseTimestampMs(seg.startedAt);
      if (!Number.isFinite(startMs)) continue;
      if (seg.endedAt) {
        const endMs = _parseTimestampMs(seg.endedAt);
        if (sampleMs >= startMs && sampleMs <= endMs) {
          return seg;
        }
      } else {
        // Bound an unclosed earlier segment by the next segment's start so repeated
        // phases do not greedily match the first open record.
        const nextSeg = segments[index + 1];
        const nextStartMs = nextSeg ? _parseTimestampMs(nextSeg.startedAt) : Number.NaN;
        const endMs = Number.isFinite(nextStartMs) ? nextStartMs : Number.POSITIVE_INFINITY;
        if (sampleMs >= startMs && sampleMs < endMs) {
          return seg;
        }
      }
    }
  }
  return candidates[candidates.length - 1].seg;
}

/**
 * Group chronologically ordered timeline items into contiguous phase sections,
 * folding a single bare `phase_change` entry per section into the section header
 * so phase names never repeat on every row while keeping every entry editable.
 */
export function groupTimelineByPhase(
  items: readonly JournalTimelineItem[],
  macro: MacroTimelineModel,
  run: JournalRunSummary,
  lang: string,
  ongoingLabel: string,
): TimelinePhaseGroup[] {
  const rawGroups: Array<{ phase: string; phaseLabel: string; items: JournalTimelineItem[] }> = [];
  for (const item of items) {
    const phase = item.phase || "";
    const prev = rawGroups[rawGroups.length - 1];
    if (prev && prev.phase === phase) {
      prev.items.push(item);
      if (!prev.phaseLabel && item.phase_label) {
        prev.phaseLabel = item.phase_label;
      }
    } else {
      rawGroups.push({
        phase,
        phaseLabel: item.phase_label || "",
        items: [item],
      });
    }
  }

  return rawGroups.map((raw, idx) => {
    const seg = _matchSegmentForGroup(raw.phase, raw.items, macro.segments);
    const phaseLabel = raw.phaseLabel || seg?.phaseLabel || raw.phase;
    const isOngoing = Boolean(seg && seg.endedAt === null && run.status === "active");

    let headerEntry: JournalTimelineItem | null = null;
    const bodyItems: JournalTimelineItem[] = [];
    for (const item of raw.items) {
      if (!headerEntry && isCompactPhaseChangeEntry(item)) {
        headerEntry = item;
      } else {
        bodyItems.push(item);
      }
    }

    let dateRange = "";
    if (seg) {
      const startKey = toLocalDateKey(seg.startedAt);
      const endKey = toLocalDateKey(seg.endedAt);
      if (isOngoing) {
        dateRange = ongoingLabel;
      } else if (startKey && endKey && startKey !== endKey) {
        dateRange = `${formatShortDate(startKey, lang)} – ${formatShortDate(endKey, lang)}`;
      } else if (startKey || endKey) {
        dateRange = formatShortDate(startKey || endKey, lang);
      }
    }
    if (!isOngoing && !dateRange && headerEntry?.timestamp_utc) {
      const dk = toLocalDateKey(headerEntry.timestamp_utc);
      if (dk) dateRange = formatShortDate(dk, lang);
    }

    return {
      key: `${raw.phase || "none"}-${idx}`,
      phase: raw.phase,
      phaseLabel,
      color: phaseAccentColor(raw.phase),
      durationDays: seg ? seg.durationDays : null,
      isOngoing,
      dateRange,
      headerEntry,
      items: bodyItems,
    };
  });
}

export interface JournalFilterState {
  dateKey: string | null;
  phase: string | null;
  tag: string | null;
  cameraId: string | null;
  starredOnly: boolean;
  photosOnly: boolean;
  searchQuery: string;
}

export const DEFAULT_JOURNAL_FILTERS: Readonly<JournalFilterState> = Object.freeze({
  dateKey: null,
  phase: null,
  tag: null,
  cameraId: null,
  starredOnly: false,
  photosOnly: false,
  searchQuery: "",
});

/** True when `item` matches `searchQuery` across title, content, tags, cameras, and phase. */
function _matchesTimelineSearch(item: JournalTimelineItem, searchQuery: string): boolean {
  const camLabels = (item.media || []).map((m) => m.camera_label).filter(Boolean);
  const hay = [
    item.title,
    item.content,
    ...(item.tags || []),
    ...(item.tag_labels || []),
    ...camLabels,
    item.phase_label,
    item.phase,
  ]
    .filter(Boolean)
    .join(" ");
  return matchesSearchTokens(hay, searchQuery);
}

/** True when `snap` matches `searchQuery` across phase, day, slot, note, camera, and tags. */
function _matchesSnapshotSearch(snap: JournalSnapshotItem, searchQuery: string): boolean {
  const runDayText =
    typeof snap.run_day === "number" && Number.isFinite(snap.run_day) && snap.run_day > 0
      ? String(snap.run_day)
      : null;
  const hay = [
    snap.phase_label,
    snap.phase,
    runDayText,
    snap.slot_key,
    snap.note,
    snap.camera_label,
    ...(snap.tags || []),
  ]
    .filter(Boolean)
    .join(" ");
  return matchesSearchTokens(hay, searchQuery);
}

/** True when `item` passes all active timeline filters. */
export function matchesTimelineFilters(
  item: JournalTimelineItem,
  filters: Readonly<JournalFilterState>,
): boolean {
  const phase = _normalizeFilterText(filters.phase);
  if (phase && (item.phase?.trim() || "") !== phase) return false;
  const dateKey = _normalizeFilterText(filters.dateKey);
  if (dateKey && toLocalDateKey(item.timestamp_utc) !== dateKey) return false;
  const tagKey = _normalizeFilterTag(filters.tag);
  if (tagKey && !_hasTag(item.tags, tagKey)) return false;
  if (filters.photosOnly && !(item.media && item.media.length > 0)) return false;
  const cameraIdKey = _normalizeFilterKey(filters.cameraId);
  if (
    cameraIdKey &&
    !(item.media || []).some((m) => _normalizeFilterKey(m.camera_id) === cameraIdKey)
  ) {
    return false;
  }
  if (filters.starredOnly && !item.starred) return false;
  const q = filters.searchQuery.trim();
  if (q && !_matchesTimelineSearch(item, q)) return false;
  return true;
}

/** True when `snap` passes all active gallery filters. */
export function matchesSnapshotFilters(
  snap: JournalSnapshotItem,
  filters: Readonly<JournalFilterState>,
): boolean {
  const phase = _normalizeFilterText(filters.phase);
  if (phase && (snap.phase?.trim() || "") !== phase) return false;
  const dateKey = _normalizeFilterText(filters.dateKey);
  if (dateKey && toLocalDateKey(snap.captured_at) !== dateKey) return false;
  const tagKey = _normalizeFilterTag(filters.tag);
  if (tagKey && !_hasTag(snap.tags, tagKey)) return false;
  const cameraIdKey = _normalizeFilterKey(filters.cameraId);
  if (cameraIdKey && _normalizeFilterKey(snap.camera_id) !== cameraIdKey) return false;
  if (filters.starredOnly && !snap.starred) return false;
  const q = filters.searchQuery.trim();
  if (q && !_matchesSnapshotSearch(snap, q)) return false;
  return true;
}

/** Count currently active filters (for active-chips reset button & empty-state wording). */
export function countActiveFilters(filters: Readonly<JournalFilterState>): number {
  return (
    (_normalizeFilterText(filters.phase) ? 1 : 0) +
    (_normalizeFilterText(filters.dateKey) ? 1 : 0) +
    (_normalizeFilterTag(filters.tag) ? 1 : 0) +
    (_normalizeFilterKey(filters.cameraId) ? 1 : 0) +
    (filters.starredOnly ? 1 : 0) +
    (filters.photosOnly ? 1 : 0) +
    (filters.searchQuery.trim() ? 1 : 0)
  );
}

/** Return a copy of `filters` with any criterion that would hide `target` cleared. */
export function clearFiltersBlockingItem(
  filters: Readonly<JournalFilterState>,
  target: JournalTimelineItem,
): JournalFilterState {
  const phase = _normalizeFilterText(filters.phase);
  const dateKey = _normalizeFilterText(filters.dateKey);
  const tagKey = _normalizeFilterTag(filters.tag);
  const cameraIdKey = _normalizeFilterKey(filters.cameraId);
  const q = filters.searchQuery.trim();
  const hasMedia = Boolean(target.media && target.media.length > 0);
  return {
    phase: phase && (target.phase?.trim() || "") !== phase ? null : filters.phase,
    dateKey: dateKey && toLocalDateKey(target.timestamp_utc) !== dateKey ? null : filters.dateKey,
    tag: tagKey && !_hasTag(target.tags, tagKey) ? null : filters.tag,
    cameraId:
      cameraIdKey &&
      !(target.media || []).some((m) => _normalizeFilterKey(m.camera_id) === cameraIdKey)
        ? null
        : filters.cameraId,
    starredOnly: filters.starredOnly && !target.starred ? false : filters.starredOnly,
    photosOnly: filters.photosOnly && !hasMedia ? false : filters.photosOnly,
    searchQuery: q && !_matchesTimelineSearch(target, q) ? "" : filters.searchQuery,
  };
}
