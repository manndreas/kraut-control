/** Locale-aware number formatters shared by all cards (EN `.`/`65.2%`, DE `,`/`65,2 %`). */

/** Return true when a language tag targets German (`de`, `de-DE`, `de_DE`). */
export function isGermanLang(lang: string | null | undefined): boolean {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .replace("_", "-")
    .split("-")[0];
  return base === "de";
}

/** Resolve a canonical BCP-47 Intl locale (`de-DE` or `en-GB`) for numbers and 24-hour times. */
export function resolveIntlLocale(lang: string | null | undefined): "de-DE" | "en-GB" {
  return isGermanLang(lang) ? "de-DE" : "en-GB";
}

/** Format a numeric value with locale-appropriate decimal separator; `—` when not finite. */
export function formatDecimal(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(decimals);
  return isGermanLang(lang) ? fixed.replace(".", ",") : fixed;
}

/** Format a compact number trimming trailing `.0` / `,0` for crisp target labels. */
export function formatCompactDecimal(value: number, maxDecimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const fixed = value.toFixed(maxDecimals);
  const trimmed = fixed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  const normalized = trimmed === "-0" ? "0" : trimmed;
  return isGermanLang(lang) ? normalized.replace(".", ",") : normalized;
}

/** Format a percentage with locale-appropriate spacing (`88.9%` EN, `88,9 %` DE). */
export function formatPercent(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const num = formatDecimal(value, decimals, lang);
  return isGermanLang(lang) ? `${num} %` : `${num}%`;
}

/**
 * Floor carbon-filter wear percentage to a non-negative integer so displayed `%`
 * never crosses the 80% / 95% status thresholds prematurely and stays honest above 100%.
 */
export function akfDisplayPercent(wearPct: number): number {
  if (!Number.isFinite(wearPct)) return 0;
  return Math.max(0, Math.floor(wearPct));
}

export interface FormatDurationOptions {
  /** `"spaced"` uses `1 h 42 min` (EN) / `1 Std. 42 Min.` (DE); `"compact"` uses `1h 42m` (EN). */
  style?: "spaced" | "compact";
  /** Include remainder seconds for durations under 1 hour (or `< 60 s`). */
  includeSeconds?: boolean;
  /** Roll hours `>= 24` into days (`1 d 3 h` / `1 T 3 Std.`). */
  includeDays?: boolean;
}

const _DURATION_UNITS = {
  en: {
    spaced: { d: " d", h: " h", m: " min", s: " s" },
    compact: { d: "d", h: "h", m: "m", s: "s" },
  },
  de: {
    spaced: { d: " T", h: " Std.", m: " Min.", s: " s" },
    compact: { d: " T", h: " Std.", m: " Min.", s: " s" },
  },
} as const;

/**
 * Format a non-negative duration in seconds with localized units.
 *
 * Centralizes duration unit formatting across actuator holds, irrigation
 * countdowns, and interval forecasts so cards never inline `isDe ? "Min." : "min"`.
 */
export function formatDuration(
  seconds: number,
  lang: string | null | undefined,
  options?: FormatDurationOptions,
): string {
  const safeSec = Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;
  const locale = isGermanLang(lang) ? "de" : "en";
  const style = options?.style ?? "spaced";
  const units = _DURATION_UNITS[locale][style];
  const includeSeconds = options?.includeSeconds ?? false;
  const includeDays = options?.includeDays ?? false;

  if (includeSeconds && safeSec < 60) {
    return `${safeSec} s`;
  }

  const totalMin = includeSeconds ? Math.floor(safeSec / 60) : Math.max(1, Math.ceil(safeSec / 60));
  const remSec = safeSec % 60;

  if (totalMin < 60) {
    if (includeSeconds && remSec > 0) {
      return `${totalMin}${units.m} ${remSec}${units.s}`;
    }
    return `${totalMin}${units.m}`;
  }

  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (!includeDays || hours < 24) {
    return mins > 0 ? `${hours}${units.h} ${mins}${units.m}` : `${hours}${units.h}`;
  }

  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}${units.d} ${remH}${units.h}` : `${days}${units.d}`;
}

export interface RelativeAgeTemplates {
  justNow: string;
  minutes: string;
  hours: string;
  hoursMinutes?: string;
  days: string;
}

/**
 * Format an ISO past timestamp as a concise localized relative age string using
 * card-provided `{m}`, `{h}`, `{d}` templates.
 */
export function formatRelativeAge(
  iso: string | null | undefined,
  nowMs: number,
  templates: RelativeAgeTemplates,
): string | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const elapsedSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (elapsedSec < 60) return templates.justNow;
  const mins = Math.floor(elapsedSec / 60);
  if (mins < 60) return templates.minutes.replaceAll("{m}", String(mins));
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) {
    const remMins = mins % 60;
    if (templates.hoursMinutes && remMins > 0) {
      return templates.hoursMinutes
        .replaceAll("{h}", String(hrs))
        .replaceAll("{m}", String(remMins));
    }
    return templates.hours.replaceAll("{h}", String(hrs));
  }
  const days = Math.floor(hrs / 24);
  return templates.days.replaceAll("{d}", String(days));
}

/** Format an ISO timestamp concisely in the user's locale (e.g. `14.12., 18:30`). */
export function formatJournalTimestamp(iso: string | null | undefined, lang: string): string {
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
