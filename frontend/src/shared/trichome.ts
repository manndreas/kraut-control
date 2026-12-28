/**
 * Shared trichome split parsing, validation, and 3-segment readout bar used by
 * `custom:kraut-control-run-card` and `custom:kraut-control-journal-card`.
 */

import { css, html, nothing, type TemplateResult } from "lit";

export interface ParsedTrichomeSplit {
  clear: number;
  cloudy: number;
  amber: number;
  sum: number;
  valid: boolean;
}

export interface OptionalTrichomeDraftState extends ParsedTrichomeSplit {
  provided: boolean;
}

const _STRICT_NON_NEGATIVE_INT_RE = /^\d+$/;

function _parsePercentInt(raw: string): number | null {
  const trimmed = raw.trim();
  // Require unsigned ASCII decimal digits so "-0", "10.0", "1e2", and "0x10" never pass as percentages.
  if (!_STRICT_NON_NEGATIVE_INT_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  return n <= 100 ? n : null;
}

/** Parse and validate three required trichome percentage input strings (whole numbers summing to 100). */
export function parseTrichomeSplit(
  clearRaw: string,
  cloudyRaw: string,
  amberRaw: string,
): ParsedTrichomeSplit {
  const clear = _parsePercentInt(clearRaw);
  const cloudy = _parsePercentInt(cloudyRaw);
  const amber = _parsePercentInt(amberRaw);
  const safeClear = clear ?? 0;
  const safeCloudy = cloudy ?? 0;
  const safeAmber = amber ?? 0;
  const sum = safeClear + safeCloudy + safeAmber;
  const allValid = clear !== null && cloudy !== null && amber !== null;
  return {
    clear: safeClear,
    cloudy: safeCloudy,
    amber: safeAmber,
    sum,
    valid: allValid && sum === 100,
  };
}

/** Parse optional trichome percentage strings; valid when all empty or integer triple summing to 100. */
export function parseOptionalTrichomeDraft(
  clearRaw: string,
  cloudyRaw: string,
  amberRaw: string,
): OptionalTrichomeDraftState {
  if (!clearRaw.trim() && !cloudyRaw.trim() && !amberRaw.trim()) {
    return { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  }
  const clear = _parsePercentInt(clearRaw);
  const cloudy = _parsePercentInt(cloudyRaw);
  const amber = _parsePercentInt(amberRaw);
  if (clear === null || cloudy === null || amber === null) {
    return { provided: true, valid: false, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  }
  const sum = clear + cloudy + amber;
  return { provided: true, valid: sum === 100, sum, clear, cloudy, amber };
}

export interface TrichomeBarOptions {
  clearPct: number;
  cloudyPct: number;
  amberPct: number;
  ariaLabel?: string;
  barClass?: string;
}

function _clampBarPct(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.min(100, value);
}

function _normalizeBarWidths(
  clearPct: number,
  cloudyPct: number,
  amberPct: number,
): [number, number, number] {
  const clear = _clampBarPct(clearPct);
  const cloudy = _clampBarPct(cloudyPct);
  const amber = _clampBarPct(amberPct);
  const total = clear + cloudy + amber;
  // Scale proportionally when unvalidated inputs sum above 100% so segments fit inside the track.
  const scale = total > 100 ? 100 / total : 1;
  return [
    Number((clear * scale).toFixed(2)),
    Number((cloudy * scale).toFixed(2)),
    Number((amber * scale).toFixed(2)),
  ];
}

/** Render the 3-segment clear/cloudy/amber trichome maturity proportion bar. */
export function renderTrichomeBar(opts: TrichomeBarOptions): TemplateResult {
  const barClass = (opts.barClass ?? "").trim();
  const cls = barClass ? `kc-trichome-bar ${barClass}` : "kc-trichome-bar";
  const ariaLabel = (opts.ariaLabel ?? "").trim();
  const [clearWidth, cloudyWidth, amberWidth] = _normalizeBarWidths(
    opts.clearPct,
    opts.cloudyPct,
    opts.amberPct,
  );
  return html`
    <div
      class=${cls}
      role=${ariaLabel ? "img" : nothing}
      aria-label=${ariaLabel || nothing}
      aria-hidden=${ariaLabel ? nothing : "true"}
    >
      ${clearWidth > 0 ? html`<span class="kc-tri-seg is-clear" style="width: ${clearWidth}%"></span>` : nothing}
      ${cloudyWidth > 0 ? html`<span class="kc-tri-seg is-cloudy" style="width: ${cloudyWidth}%"></span>` : nothing}
      ${amberWidth > 0 ? html`<span class="kc-tri-seg is-amber" style="width: ${amberWidth}%"></span>` : nothing}
    </div>
  `;
}

/** Shared CSS for the 3-segment clear/cloudy/amber trichome proportion bar. */
export const KC_TRICHOME_STYLES = css`
  .kc-trichome-bar {
    display: flex;
    width: 100%;
    height: 7px;
    border-radius: var(--kc-radius-pill);
    overflow: hidden;
    background: var(--kc-surface-subtle);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-text-color) 20%, transparent);
    gap: 1px;
  }

  .kc-tri-seg {
    height: 100%;
    min-width: 0;
  }

  .kc-tri-seg.is-clear {
    background: color-mix(in srgb, #60a5fa 72%, var(--primary-text-color));
  }

  .kc-tri-seg.is-cloudy {
    background: color-mix(in srgb, #cbd5e1 58%, var(--primary-text-color));
  }

  .kc-tri-seg.is-amber {
    /* Mix at 72% so amber stays >= 3.0:1 WCAG AA contrast on Light --kc-surface-subtle tracks. */
    background: color-mix(in srgb, #f59e0b 72%, var(--primary-text-color));
  }
`;
