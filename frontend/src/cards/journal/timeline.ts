/**
 * Pure grow-timeline, calendar-grid, and date-conversion helpers for
 * `custom:kraut-control-journal-card`.
 */

import type {
  JournalPhaseSegment,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../../types.ts";

export const PHASE_COLORS: Readonly<Record<string, string>> = {
  seedling: "#84cc16",
  early_veg: "#22c55e",
  late_veg: "#10b981",
  stretch: "#0ea5e9",
  early_flower: "#f59e0b",
  late_flower: "#ec4899",
  drying: "#8b5cf6",
  curing: "#6366f1",
};

export function phaseColor(phase: string | null | undefined): string {
  if (!phase) return "#64748b";
  return PHASE_COLORS[phase] || "#64748b";
}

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
  try {
    return new Intl.DateTimeFormat(lang || "en", {
      month: "short",
      day: "2-digit",
    }).format(d);
  } catch {
    return `${m[3]}.${m[2]}.`;
  }
}

/** Format month + year label for the calendar header (e.g. ``June 2026``). */
export function formatCalendarMonthLabel(year: number, month0: number, lang: string): string {
  // Anchor at local noon so midnight DST transitions cannot shift the formatted month.
  const d = new Date(year, month0, 1, 12, 0, 0);
  try {
    return new Intl.DateTimeFormat(lang || "en", {
      month: "long",
      year: "numeric",
    }).format(d);
  } catch {
    return `${year}-${String(month0 + 1).padStart(2, "0")}`;
  }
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
      color: phaseColor(item.ph.phase),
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
    dedupKey: string,
    temp: number | null | undefined,
    rh: number | null | undefined,
    vpd: number | null | undefined,
  ): void => {
    if (acc.seenClimateKeys.has(dedupKey)) return;
    acc.seenClimateKeys.add(dedupKey);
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
    recordClimate(
      acc,
      `snap:${snap.file_path}`,
      snap.canopy_temp_c,
      snap.canopy_rh_pct,
      snap.leaf_vpd_kpa,
    );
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
    if (item.kind === "journal") {
      acc.noteCount += 1;
      if (item.category === "milestone") {
        acc.hasMilestone = true;
      }
      recordClimate(
        acc,
        `journal:${item.id}`,
        item.canopy_temp_c,
        item.canopy_rh_pct,
        item.leaf_vpd_kpa,
      );
    } else if (item.kind === "phase") {
      acc.hasPhaseChange = true;
    } else if (item.kind === "snapshot") {
      // Reuse snap: key so snapshots present in both arrays are not double-counted.
      const snapKey = item.file_path ? `snap:${item.file_path}` : `tl:${item.id}`;
      recordClimate(acc, snapKey, item.canopy_temp_c, item.canopy_rh_pct, item.leaf_vpd_kpa);
    }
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
