/** Locale-aware number & date formatters shared by all cards (EN `.`/`65.2%`, DE `,`/`65,2\u00a0%`). */

const _MAX_INTL_CACHE = 64;
const _numberFmtCache = new Map<string, Intl.NumberFormat>();
const _dateFmtCache = new Map<string, Intl.DateTimeFormat>();

/** Return true when a language tag targets German (`de`, `de-DE`, `de_DE`). */
export function isGermanLang(lang: string | null | undefined): boolean {
  const base = String(lang || "")
    .trim()
    .toLowerCase()
    .replaceAll("_", "-")
    .split("-")[0];
  return base === "de";
}

export interface DetectLangOptions {
  /** Also check `document.documentElement.lang` and `navigator.language` when explicit inputs are blank. */
  readonly includeBrowser?: boolean;
}

function _trimLangValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/**
 * Resolve the effective BCP-47 language tag across config, HA `hass`, fallback,
 * and optional browser globals (`document.documentElement.lang` / `navigator.language`).
 */
export function detectLang(
  hass?: {
    readonly locale?: { readonly language?: unknown };
    readonly language?: unknown;
  } | null,
  configLang?: unknown,
  fallback?: unknown,
  options?: DetectLangOptions,
): string {
  const fromConfig = _trimLangValue(configLang);
  if (fromConfig) return fromConfig;
  const fromLocale = _trimLangValue(hass?.locale?.language);
  if (fromLocale) return fromLocale;
  const fromHass = _trimLangValue(hass?.language);
  if (fromHass) return fromHass;
  const fromFallback = _trimLangValue(fallback);
  if (fromFallback) return fromFallback;
  if (options?.includeBrowser) {
    if (typeof document !== "undefined") {
      const haEl = document.querySelector("home-assistant") as {
        hass?: { locale?: { language?: unknown }; language?: unknown };
      } | null;
      const fromShell =
        _trimLangValue(haEl?.hass?.locale?.language) || _trimLangValue(haEl?.hass?.language);
      if (fromShell) return fromShell;
      const fromDoc = _trimLangValue(document.documentElement?.lang);
      if (fromDoc) return fromDoc;
    }
    if (typeof navigator !== "undefined") {
      const fromNav = _trimLangValue(navigator.language);
      if (fromNav) return fromNav;
    }
  }
  return "en";
}

/** Resolve a canonical BCP-47 Intl locale (`de` -> `de-DE`, `en` -> `en-GB`), preserving regional subtags. */
export function resolveIntlLocale(lang: string | null | undefined): string {
  const raw = String(lang || "")
    .trim()
    .replaceAll("_", "-");
  if (!raw) return "en-GB";
  if (isGermanLang(raw)) {
    return raw.includes("-") ? raw : "de-DE";
  }
  if (raw.toLowerCase() === "en") return "en-GB";
  return raw;
}

function _fallbackIntlLocale(lang: string | null | undefined): "de-DE" | "en-GB" {
  return isGermanLang(lang) ? "de-DE" : "en-GB";
}

/** Return a locale-appropriate parenthetical dash separator (` – ` in DE per DIN 5008, ` — ` in EN). */
export function formatDashSep(lang: string | null | undefined): string {
  return isGermanLang(lang) ? " – " : " — ";
}

/** Wrap text in locale-appropriate typographic quotation marks (`„…“` in DE, `“…”` in EN). */
export function formatQuotes(text: string, lang: string | null | undefined): string {
  return isGermanLang(lang) ? `„${text}“` : `“${text}”`;
}

function _normalizeMinus(text: string): string {
  return text.startsWith("-") ? `−${text.slice(1)}` : text;
}

function _normalizeDecimals(decimals: number): number {
  if (!Number.isFinite(decimals)) return 0;
  return Math.min(100, Math.max(0, Math.trunc(decimals)));
}

function _intlDigitSignature(parts: readonly Intl.NumberFormatPart[]): string {
  let digits = "";
  for (const part of parts) {
    if (part.type === "integer" || part.type === "fraction") {
      digits += part.value;
    }
  }
  return digits;
}

/** Format a number using a cached `Intl.NumberFormat` instance (normalized minus, zero `-0`). */
export function formatNumberIntl(
  value: number,
  options: Intl.NumberFormatOptions,
  lang: string | null | undefined,
): string {
  if (!Number.isFinite(value)) return "—";
  const locale = resolveIntlLocale(lang);
  const cacheKey = `${locale}|${JSON.stringify(options)}`;
  let fmt = _numberFmtCache.get(cacheKey);
  if (!fmt) {
    if (_numberFmtCache.size >= _MAX_INTL_CACHE) {
      _numberFmtCache.clear();
    }
    try {
      fmt = new Intl.NumberFormat(locale, options);
    } catch {
      fmt = new Intl.NumberFormat(_fallbackIntlLocale(lang), options);
    }
    _numberFmtCache.set(cacheKey, fmt);
  }
  if (value === 0) return fmt.format(0);
  if (value > 0) return fmt.format(value);
  // Use formatToParts so rounded negative zero (e.g. -0.001 -> "0.00") drops its minus sign
  // and locales placing the sign after a currency prefix (e.g. de-CH "CHF-59.07") still get `−`.
  const parts = fmt.formatToParts(value);
  if (_intlDigitSignature(parts) === _intlDigitSignature(fmt.formatToParts(0))) {
    return fmt.format(0);
  }
  return parts.map((part) => (part.type === "minusSign" ? "−" : part.value)).join("");
}

/** Format an integer with locale grouping (`1,400` EN, `1.400` DE); `—` when not finite. */
export function formatInteger(
  value: number | null | undefined,
  lang: string | null | undefined,
): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return formatNumberIntl(value, { maximumFractionDigits: 0 }, lang);
}

/** Format a date/timestamp using a cached `Intl.DateTimeFormat` instance (`de-DE` / `en-GB`). */
export function formatDateTime(
  value: Date | number,
  options: Intl.DateTimeFormatOptions,
  lang: string | null | undefined,
): string {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  const locale = resolveIntlLocale(lang);
  const cacheKey = `${locale}|${JSON.stringify(options)}`;
  let fmt = _dateFmtCache.get(cacheKey);
  if (!fmt) {
    if (_dateFmtCache.size >= _MAX_INTL_CACHE) {
      _dateFmtCache.clear();
    }
    try {
      fmt = new Intl.DateTimeFormat(locale, options);
    } catch {
      fmt = new Intl.DateTimeFormat(_fallbackIntlLocale(lang), options);
    }
    _dateFmtCache.set(cacheKey, fmt);
  }
  return fmt.format(date);
}

/** Format a numeric value with locale-appropriate decimal separator and typographic minus; `—` when not finite. */
export function formatDecimal(
  value: number,
  decimals: number,
  lang: string | null | undefined,
): string {
  if (!Number.isFinite(value)) return "—";
  const safeDecimals = _normalizeDecimals(decimals);
  const fixed = value.toFixed(safeDecimals);
  const normalized = Number(fixed) === 0 ? (0).toFixed(safeDecimals) : _normalizeMinus(fixed);
  return isGermanLang(lang) ? normalized.replace(".", ",") : normalized;
}

/** Format a compact number trimming trailing `.0` / `,0` with typographic minus and zero `-0`. */
export function formatCompactDecimal(
  value: number,
  maxDecimals: number,
  lang: string | null | undefined,
): string {
  if (!Number.isFinite(value)) return "—";
  const safeMax = _normalizeDecimals(maxDecimals);
  const fixed = value.toFixed(safeMax);
  const trimmed = fixed.replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
  const normalized = trimmed === "-0" ? "0" : _normalizeMinus(trimmed);
  return isGermanLang(lang) ? normalized.replace(".", ",") : normalized;
}

/** Format a percentage with locale-appropriate spacing (`88.9%` EN, `88,9\u00a0%` DE per DIN 5008). */
export function formatPercent(
  value: number,
  decimals: number,
  lang: string | null | undefined,
): string {
  if (!Number.isFinite(value)) return "—";
  const num = formatDecimal(value, decimals, lang);
  return isGermanLang(lang) ? `${num}\u00a0%` : `${num}%`;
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
  /** Roll hours `>= 24` into days (`1 d 3 h` / `1 T. 3 Std.`). */
  includeDays?: boolean;
}

const _DURATION_UNITS = {
  en: {
    spaced: { d: " d", h: " h", m: " min", s: " s" },
    compact: { d: "d", h: "h", m: "m", s: "s" },
  },
  de: {
    spaced: { d: "\u00a0T.", h: "\u00a0Std.", m: "\u00a0Min.", s: "\u00a0s" },
    compact: { d: "\u00a0T.", h: "\u00a0Std.", m: "\u00a0Min.", s: "\u00a0s" },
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
    return locale === "de" ? `${safeSec}\u00a0s` : `${safeSec} s`;
  }

  const totalMin = includeSeconds ? Math.floor(safeSec / 60) : Math.ceil(safeSec / 60);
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
  if (!iso || !Number.isFinite(nowMs)) return null;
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
export function formatJournalTimestamp(
  iso: string | null | undefined,
  lang: string | null | undefined,
): string {
  const trimmed = iso?.trim();
  if (!trimmed) return "";
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return trimmed.slice(0, 16).replace("T", " ");
  return formatDateTime(
    ms,
    {
      month: "short",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    },
    lang,
  );
}

export interface FormatRemainingFromIsoOptions extends FormatDurationOptions {
  /** Optional label returned when `0 < remaining < 60 s` (e.g. `< 1 min` or `"soon"`). */
  lessThanMinuteLabel?: string;
}

/**
 * Format remaining duration until a future ISO UTC timestamp using localized
 * units, or `null` when the timestamp is missing, invalid, or already elapsed.
 */
export function formatRemainingFromIso(
  isoUntil: string | null | undefined,
  nowMs: number,
  lang?: string | null,
  options?: FormatRemainingFromIsoOptions,
): string | null {
  if (!isoUntil) return null;
  const targetMs = Date.parse(isoUntil);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return null;
  if (options?.lessThanMinuteLabel && diffMs < 60_000) {
    return options.lessThanMinuteLabel;
  }
  const remSec = Math.ceil(diffMs / 1000);
  return formatDuration(remSec, lang, options);
}

/** Build a compact localized climate-context summary (`24.5 °C · 62% RH · 1.05 kPa`). */
export function formatClimateContext(
  item: {
    canopy_temp_c?: number | null;
    canopy_rh_pct?: number | null;
    leaf_vpd_kpa?: number | null;
  },
  lang: string | null | undefined = "en",
  rhUnit?: string,
): string {
  const parts: string[] = [];
  if (typeof item.canopy_temp_c === "number" && Number.isFinite(item.canopy_temp_c)) {
    parts.push(`${formatDecimal(item.canopy_temp_c, 1, lang)}\u00a0°C`);
  }
  if (typeof item.canopy_rh_pct === "number" && Number.isFinite(item.canopy_rh_pct)) {
    const unit = rhUnit !== undefined ? rhUnit : isGermanLang(lang) ? "rF" : "RH";
    const pct = formatPercent(Math.round(item.canopy_rh_pct), 0, lang);
    parts.push(unit ? `${pct} ${unit}` : pct);
  }
  if (typeof item.leaf_vpd_kpa === "number" && Number.isFinite(item.leaf_vpd_kpa)) {
    parts.push(`${formatDecimal(item.leaf_vpd_kpa, 2, lang)}\u00a0kPa`);
  }
  return parts.join(" · ");
}

/** Split a multi-word title so its trailing word stays bound to an inline drill-down icon. */
export function splitTrailingWordForWrap(text: string): { prefix: string; tail: string } {
  const trimmed = String(text || "").trim();
  if (!trimmed) return { prefix: "", tail: "" };
  const match = /^(.*\s)(\S+)$/s.exec(trimmed);
  return match ? { prefix: match[1], tail: match[2] } : { prefix: "", tail: trimmed };
}

/** Format a normalized genetics identifier (`autoflower` / `photoperiod`) with localized labels. */
export function formatGeneticsLabel(
  geneticsType: string | null | undefined,
  labels: { readonly genetics_autoflower: string; readonly genetics_photoperiod: string },
): string | null {
  const trimmed = String(geneticsType || "").trim();
  if (!trimmed) return null;
  const norm = trimmed.toLowerCase();
  if (norm === "autoflower") return labels.genetics_autoflower;
  if (norm === "photoperiod") return labels.genetics_photoperiod;
  return trimmed;
}
