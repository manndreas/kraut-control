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
