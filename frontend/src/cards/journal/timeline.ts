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

export { PHASE_COLORS };

/** Convert an ISO timestamp string to a local calendar key ``YYYY-MM-DD``. */
export function toLocalDateKey(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(iso.trim());
    return m ? m[1] : "";
  }
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/** Format a ``YYYY-MM-DD`` key concisely in the user's locale (e.g. ``14.06.`` or ``Jun 14``). */
export function formatShortDate(dateKey: string, lang: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!m) return dateKey;
  // Anchor at local noon (not UTC or local 00:00) to avoid TZ and DST midnight day shifts.
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return formatDateTime(d, { month: "short", day: "2-digit" }, lang);
}

/** Format month + year label for the calendar header (e.g. ``June 2026``). */
export function formatCalendarMonthLabel(year: number, month0: number, lang: string): string {
  // Anchor at local noon so midnight DST transitions cannot shift the formatted month.
  const d = new Date(year, month0, 1, 12, 0, 0);
  return formatDateTime(d, { month: "long", year: "numeric" }, lang);
}

/** Convert an ISO timestamp to an HTML ``<input type="datetime-local">`` value (``YYYY-MM-DDTHH:mm``). */
export function isoToDatetimeLocal(iso: string | null | undefined): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}T${hh}:${mi}`;
}

const _LOCAL_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/;
const _LOCAL_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const _EXPLICIT_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Convert an HTML ``datetime-local`` value (``YYYY-MM-DDTHH:mm``) into an ISO-8601 UTC string. */
export function datetimeLocalToIso(value: string | null | undefined): string | null {
  const raw = String(value || "").trim();
  if (!raw) return null;

  const dtMatch = _LOCAL_DATETIME_RE.exec(raw);
  if (dtMatch) {
    const year = Number(dtMatch[1]);
    const month = Number(dtMatch[2]);
    const day = Number(dtMatch[3]);
    const hour = Number(dtMatch[4]);
    const minute = Number(dtMatch[5]);
    const second = dtMatch[6] ? Number(dtMatch[6]) : 0;
    const d = new Date(year, month - 1, day, hour, minute, second, 0);
    // Reject JS Date rollover (e.g. Feb 31) and nonexistent spring-forward DST local times.
    if (
      d.getFullYear() !== year ||
      d.getMonth() !== month - 1 ||
      d.getDate() !== day ||
      d.getHours() !== hour ||
      d.getMinutes() !== minute ||
      d.getSeconds() !== second
    ) {
      return null;
    }
    return d.toISOString();
  }

  // Parse date-only inputs in local time (Date.parse treats YYYY-MM-DD as UTC midnight).
  const dateMatch = _LOCAL_DATE_RE.exec(raw);
  if (dateMatch) {
    const year = Number(dateMatch[1]);
    const month = Number(dateMatch[2]);
    const day = Number(dateMatch[3]);
    const d = new Date(year, month - 1, day, 0, 0, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
      return null;
    }
    return d.toISOString();
  }

  // Only defer to Date.parse when an explicit offset/Z is present; reject ambiguous inputs.
  if (_EXPLICIT_TZ_RE.test(raw)) {
    const ms = Date.parse(raw);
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

const DAY_MS = 86_400_000;

function computeStats(vals: number[]): { min: number; avg: number; max: number } | null {
  if (!vals.length) return null;
  let min = vals[0];
  let max = vals[0];
  let sum = 0;
  for (const v of vals) {
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
  }
  return { min, avg: sum / vals.length, max };
}

/** Build the two-level macro phase bar and per-day activity/climate buckets for a grow run. */
export function buildMacroTimeline(
  run: JournalRunSummary,
  phases: readonly JournalPhaseSegment[] | undefined,
  snapshots: readonly JournalSnapshotItem[] | undefined,
  timeline: readonly JournalTimelineItem[] | undefined,
  nowMs: number = Date.now(),
): MacroTimelineModel {
  const safePhases = phases ? [...phases] : [];
  const safeSnaps = snapshots ? [...snapshots] : [];
  const safeTimeline = timeline ? [...timeline] : [];

  const parsedStart = run.started_at ? Date.parse(run.started_at) : Number.NaN;
  const parsedFinish = run.finished_at ? Date.parse(run.finished_at) : Number.NaN;

  let startMs = Number.isFinite(parsedStart) ? parsedStart : Number.NaN;
  let endMs = Number.isFinite(parsedFinish)
    ? parsedFinish
    : run.status === "active"
      ? nowMs
      : Number.NaN;

  // Collect all event timestamps to fill missing run bounds and cover backdated/late events.
  const allTimestamps: number[] = [];
  for (const ph of safePhases) {
    const s = Date.parse(ph.started_at);
    if (Number.isFinite(s)) allTimestamps.push(s);
    if (ph.ended_at) {
      const e = Date.parse(ph.ended_at);
      if (Number.isFinite(e)) allTimestamps.push(e);
    }
  }
  for (const item of safeTimeline) {
    const t = Date.parse(item.timestamp_utc);
    if (Number.isFinite(t)) allTimestamps.push(t);
  }
  for (const snap of safeSnaps) {
    const t = Date.parse(snap.captured_at);
    if (Number.isFinite(t)) allTimestamps.push(t);
  }

  if (!Number.isFinite(startMs)) {
    startMs = allTimestamps.length ? Math.min(...allTimestamps) : nowMs - DAY_MS;
  }
  if (!Number.isFinite(endMs)) {
    endMs = allTimestamps.length ? Math.max(...allTimestamps, startMs + DAY_MS) : nowMs;
  }
  if (allTimestamps.length) {
    const maxEvent = Math.max(...allTimestamps);
    if (maxEvent > endMs) endMs = maxEvent;
    const minEvent = Math.min(...allTimestamps);
    if (minEvent < startMs) startMs = minEvent;
  }
  // Floor span at 1 day so brand-new or single-event runs avoid zero-width division.
  const spanMs = Math.max(DAY_MS, endMs - startMs);
  const totalDays = Math.max(1, run.total_days || Math.ceil(spanMs / DAY_MS));

  // Build proportional macro phase segments
  const rawPhases: JournalPhaseSegment[] = safePhases.length
    ? [...safePhases].sort((a, b) => {
        const sa = Date.parse(a.started_at);
        const sb = Date.parse(b.started_at);
        return (Number.isFinite(sa) ? sa : 0) - (Number.isFinite(sb) ? sb : 0);
      })
    : run.active_phase
      ? [
          {
            phase: run.active_phase,
            phase_label: run.active_phase_label || run.active_phase,
            started_at: new Date(startMs).toISOString(),
            ended_at: run.finished_at,
            duration_days: totalDays,
          },
        ]
      : [];

  const rawWeights: Array<{
    ph: JournalPhaseSegment;
    weight: number;
    durDays: number;
  }> = rawPhases.map((ph, idx) => {
    const sMs = Date.parse(ph.started_at);
    const nextPh = rawPhases[idx + 1];
    const eMs = ph.ended_at
      ? Date.parse(ph.ended_at)
      : nextPh
        ? Date.parse(nextPh.started_at)
        : endMs;
    const segMs =
      Number.isFinite(sMs) && Number.isFinite(eMs)
        ? Math.max(DAY_MS * 0.5, eMs - sMs)
        : Math.max(1, ph.duration_days ?? 1) * DAY_MS;
    // Ongoing phases (ended_at == null) use 1-based day numbering (floor + 1) to match
    // backend `phase_day` / `run_day` sensors and `run_lifecycle._close_open_phase`.
    const elapsedDays = ph.ended_at
      ? Math.max(1, Math.round(segMs / DAY_MS))
      : Math.max(1, Math.floor(Math.max(0, eMs - sMs) / DAY_MS) + 1);
    const durDays =
      typeof ph.duration_days === "number" && ph.duration_days > 0 ? ph.duration_days : elapsedDays;
    return { ph, weight: segMs, durDays };
  });

  const totalWeight = rawWeights.reduce((acc, w) => acc + w.weight, 0) || 1;
  // Floor segment widths (6% for <= 8 phases, else 3%) so brief phases stay clickable,
  // then re-normalize to 100%.
  const minWidth = rawWeights.length <= 8 ? 6 : 3;
  const rawPcts = rawWeights.map((w) => Math.max(minWidth, (w.weight / totalWeight) * 100));
  const pctSum = rawPcts.reduce((a, b) => a + b, 0) || 100;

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

  // Group snapshots and timeline events into local calendar day buckets
  interface DayAcc {
    dateKey: string;
    runDay: number;
    hasExplicitRunDay: boolean;
    phase: string;
    phaseLabel: string;
    firstTsMs: number;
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

  const accMap = new Map<string, DayAcc>();

  const ensureDay = (
    dateKey: string,
    tsMs: number,
    runDayHint: number | undefined,
    phase: string,
    phaseLabel: string,
  ): DayAcc => {
    let acc = accMap.get(dateKey);
    const hasExplicit = typeof runDayHint === "number" && runDayHint > 0;
    const derivedDay = hasExplicit
      ? runDayHint
      : Math.max(1, Math.floor((tsMs - startMs) / DAY_MS) + 1);
    if (!acc) {
      acc = {
        dateKey,
        runDay: derivedDay,
        hasExplicitRunDay: hasExplicit,
        phase,
        phaseLabel,
        firstTsMs: tsMs,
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
      if (tsMs < acc.firstTsMs) acc.firstTsMs = tsMs;
      // Prefer backend-provided run_day over a timestamp-derived estimate for the same day.
      if (hasExplicit && !acc.hasExplicitRunDay) {
        acc.runDay = runDayHint;
        acc.hasExplicitRunDay = true;
      }
      if (phase && !acc.phase) {
        acc.phase = phase;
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
    for (const key of dedupKeys) {
      if (acc.seenClimateKeys.has(key)) return;
    }
    for (const key of dedupKeys) {
      acc.seenClimateKeys.add(key);
    }
    if (typeof temp === "number" && Number.isFinite(temp)) acc.temps.push(temp);
    if (typeof rh === "number" && Number.isFinite(rh)) acc.rhs.push(rh);
    if (typeof vpd === "number" && Number.isFinite(vpd)) acc.vpds.push(vpd);
  };

  for (const snap of safeSnaps) {
    const dk = toLocalDateKey(snap.captured_at);
    if (!dk) continue;
    const tsMs = Date.parse(snap.captured_at);
    const acc = ensureDay(
      dk,
      Number.isFinite(tsMs) ? tsMs : startMs,
      snap.run_day,
      snap.phase,
      snap.phase_label,
    );
    acc.photoCount += 1;
    acc.snapshots.push(snap);
    const snapKeys = snap.entry_id
      ? [`entry:${snap.entry_id}`, `snap:${snap.file_path}`]
      : [`snap:${snap.file_path}`];
    recordClimate(acc, snapKeys, snap.canopy_temp_c, snap.canopy_rh_pct, snap.leaf_vpd_kpa);
  }

  for (const item of safeTimeline) {
    const dk = toLocalDateKey(item.timestamp_utc);
    if (!dk) continue;
    const tsMs = Date.parse(item.timestamp_utc);
    const acc = ensureDay(
      dk,
      Number.isFinite(tsMs) ? tsMs : startMs,
      item.run_day,
      item.phase,
      item.phase_label,
    );
    const hasTextOrStructured = Boolean(
      item.text?.trim() || item.body?.trim() || item.trichome_reading,
    );
    if (hasTextOrStructured || !item.media?.length) {
      acc.noteCount += 1;
    }
    if (item.tags?.includes("milestone") || item.starred) {
      acc.hasMilestone = true;
    }
    if (item.tags?.includes("phase_change")) {
      acc.hasPhaseChange = true;
    }
    const entryKey = `entry:${item.entry_id || item.id}`;
    const itemKeys =
      item.media?.length === 1 && !hasTextOrStructured
        ? [entryKey, `snap:${item.media[0].file_path}`]
        : [entryKey];
    recordClimate(acc, itemKeys, item.canopy_temp_c, item.canopy_rh_pct, item.leaf_vpd_kpa);
  }

  const days: GrowDayBucket[] = [];
  const daysByDate = new Map<string, GrowDayBucket>();

  const sortedAcc = [...accMap.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey));
  for (const acc of sortedAcc) {
    const rawPct = ((acc.firstTsMs - startMs) / spanMs) * 100;
    // Clamp to [2%, 98%] so translateX(-50%) marker dots do not clip at the bar edges.
    const positionPct = Math.max(2, Math.min(98, rawPct));
    const tStats = computeStats(acc.temps);
    const rStats = computeStats(acc.rhs);
    const vStats = computeStats(acc.vpds);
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

  return {
    startMs,
    endMs,
    startDateKey: toLocalDateKey(new Date(startMs).toISOString()),
    endDateKey: toLocalDateKey(new Date(endMs).toISOString()),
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
  const firstDay = new Date(year, month0, 1);
  const daysInMonth = new Date(year, month0 + 1, 0).getDate();
  // JS getDay(): Sun=0, Mon=1..Sat=6 -> Monday-first offset: Mon=0..Sun=6
  const leadingBlanks = (firstDay.getDay() + 6) % 7;

  const cells: CalendarCell[] = [];
  for (let i = 0; i < leadingBlanks; i += 1) {
    cells.push({ dateKey: null, dayNum: null, inRunRange: false, bucket: null });
  }

  const mm = String(month0 + 1).padStart(2, "0");
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dd = String(day).padStart(2, "0");
    const dateKey = `${year}-${mm}-${dd}`;
    const inRunRange =
      (!runStartKey || dateKey >= runStartKey) && (!runEndKey || dateKey <= runEndKey);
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

/** True when a `phase_change` entry has no media, extended body, trichomes, or extra tags. */
export function isCompactPhaseChangeEntry(item: JournalTimelineItem): boolean {
  const tags = item.tags || [];
  return (
    tags.length === 1 &&
    tags[0] === "phase_change" &&
    !(item.media && item.media.length > 0) &&
    !(item.body && item.body.trim().length > 0) &&
    !item.trichome_reading
  );
}

function _matchSegmentForGroup(
  phase: string,
  items: readonly JournalTimelineItem[],
  segments: readonly MacroPhaseBarSegment[],
): MacroPhaseBarSegment | null {
  if (!phase) return null;
  const candidates = segments.filter((seg) => seg.phase === phase);
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const sampleMs = items
    .map((it) => Date.parse(it.timestamp_utc))
    .find((ms) => Number.isFinite(ms));
  if (sampleMs !== undefined) {
    for (const seg of candidates) {
      const startMs = Date.parse(seg.startedAt);
      const endMs = seg.endedAt ? Date.parse(seg.endedAt) : Number.POSITIVE_INFINITY;
      if (Number.isFinite(startMs) && sampleMs >= startMs && sampleMs <= endMs) {
        return seg;
      }
    }
  }
  return candidates[candidates.length - 1];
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
      } else if (startKey) {
        dateRange = formatShortDate(startKey, lang);
      }
    } else if (headerEntry?.timestamp_utc) {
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

export const DEFAULT_JOURNAL_FILTERS: Readonly<JournalFilterState> = {
  dateKey: null,
  phase: null,
  tag: null,
  cameraId: null,
  starredOnly: false,
  photosOnly: false,
  searchQuery: "",
};

/** True when `item` matches `searchQuery` across text, body, tags, cameras, and phase. */
export function matchesTimelineSearch(item: JournalTimelineItem, searchQuery: string): boolean {
  if (!searchQuery) return true;
  const camLabels = (item.media || []).map((m) => m.camera_label).filter(Boolean);
  const hay = [
    item.text,
    item.body,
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
export function matchesSnapshotSearch(snap: JournalSnapshotItem, searchQuery: string): boolean {
  if (!searchQuery) return true;
  const hay = [
    snap.phase_label,
    snap.phase,
    `${snap.run_day}`,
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
  filters: JournalFilterState,
): boolean {
  if (filters.phase && item.phase !== filters.phase) return false;
  if (filters.dateKey && toLocalDateKey(item.timestamp_utc) !== filters.dateKey) return false;
  const tagLower = filters.tag?.toLowerCase() ?? null;
  if (tagLower && !(item.tags || []).some((t) => t.toLowerCase() === tagLower)) return false;
  if (filters.photosOnly && !(item.media && item.media.length > 0)) return false;
  if (filters.cameraId && !(item.media || []).some((m) => m.camera_id === filters.cameraId)) {
    return false;
  }
  if (filters.starredOnly && !item.starred) return false;
  const q = filters.searchQuery.trim();
  if (q && !matchesTimelineSearch(item, q)) return false;
  return true;
}

/** True when `snap` passes all active gallery filters. */
export function matchesSnapshotFilters(
  snap: JournalSnapshotItem,
  filters: JournalFilterState,
): boolean {
  if (filters.phase && snap.phase !== filters.phase) return false;
  if (filters.dateKey && toLocalDateKey(snap.captured_at) !== filters.dateKey) return false;
  const tagLower = filters.tag?.toLowerCase() ?? null;
  if (tagLower && !(snap.tags || []).some((t) => t.toLowerCase() === tagLower)) return false;
  if (filters.cameraId && snap.camera_id !== filters.cameraId) return false;
  if (filters.starredOnly && !snap.starred) return false;
  const q = filters.searchQuery.trim();
  if (q && !matchesSnapshotSearch(snap, q)) return false;
  return true;
}

/** Count currently active filters (for active-chips reset button & empty-state wording). */
export function countActiveFilters(filters: JournalFilterState): number {
  return (
    (filters.phase ? 1 : 0) +
    (filters.dateKey ? 1 : 0) +
    (filters.tag ? 1 : 0) +
    (filters.cameraId ? 1 : 0) +
    (filters.starredOnly ? 1 : 0) +
    (filters.photosOnly ? 1 : 0) +
    (filters.searchQuery.trim() ? 1 : 0)
  );
}

/** Return a copy of `filters` with any criterion that would hide `target` cleared. */
export function clearFiltersBlockingItem(
  filters: JournalFilterState,
  target: JournalTimelineItem,
): JournalFilterState {
  const tagLower = filters.tag?.toLowerCase() ?? null;
  const q = filters.searchQuery.trim();
  return {
    phase: filters.phase && target.phase !== filters.phase ? null : filters.phase,
    dateKey:
      filters.dateKey && toLocalDateKey(target.timestamp_utc) !== filters.dateKey
        ? null
        : filters.dateKey,
    tag:
      tagLower && !(target.tags || []).some((t) => t.toLowerCase() === tagLower)
        ? null
        : filters.tag,
    cameraId:
      filters.cameraId && !(target.media || []).some((m) => m.camera_id === filters.cameraId)
        ? null
        : filters.cameraId,
    starredOnly: filters.starredOnly && !target.starred ? false : filters.starredOnly,
    photosOnly:
      filters.photosOnly && !(target.media && target.media.length > 0) ? false : filters.photosOnly,
    searchQuery: q && !matchesTimelineSearch(target, q) ? "" : filters.searchQuery,
  };
}
