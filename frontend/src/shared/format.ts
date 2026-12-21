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
  const trimmed =
    maxDecimals > 0 && Math.abs(value - Math.round(value)) < 1e-6
      ? String(Math.round(value))
      : maxDecimals === 2 && fixed.endsWith("0")
        ? fixed.slice(0, -1)
        : fixed;
  return isGermanLang(lang) ? trimmed.replace(".", ",") : trimmed;
}

/** Format a percentage with locale-appropriate spacing (`88.9%` EN, `88,9 %` DE). */
export function formatPercent(value: number, decimals: number, lang: string): string {
  if (!Number.isFinite(value)) return "—";
  const num = formatDecimal(value, decimals, lang);
  return isGermanLang(lang) ? `${num} %` : `${num}%`;
}
