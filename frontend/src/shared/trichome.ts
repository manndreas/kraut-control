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

function _parsePercentInt(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return Number.NaN;
  const n = Number(trimmed);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : Number.NaN;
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
  const safeClear = Number.isFinite(clear) ? clear : 0;
  const safeCloudy = Number.isFinite(cloudy) ? cloudy : 0;
  const safeAmber = Number.isFinite(amber) ? amber : 0;
  const sum = safeClear + safeCloudy + safeAmber;
  const allFinite = Number.isFinite(clear) && Number.isFinite(cloudy) && Number.isFinite(amber);
  return {
    clear: safeClear,
    cloudy: safeCloudy,
    amber: safeAmber,
    sum,
    valid: allFinite && sum === 100,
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
  if (!Number.isFinite(clear) || !Number.isFinite(cloudy) || !Number.isFinite(amber)) {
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

/** Render the 3-segment clear/cloudy/amber trichome maturity proportion bar. */
export function renderTrichomeBar(opts: TrichomeBarOptions): TemplateResult {
  const cls = opts.barClass ? `kc-trichome-bar ${opts.barClass}` : "kc-trichome-bar";
  return html`
    <div
      class=${cls}
      role=${opts.ariaLabel ? "img" : nothing}
      aria-label=${opts.ariaLabel || nothing}
      aria-hidden=${opts.ariaLabel ? nothing : "true"}
    >
      ${opts.clearPct > 0 ? html`<span class="kc-tri-seg is-clear" style="width: ${opts.clearPct}%"></span>` : nothing}
      ${opts.cloudyPct > 0 ? html`<span class="kc-tri-seg is-cloudy" style="width: ${opts.cloudyPct}%"></span>` : nothing}
      ${opts.amberPct > 0 ? html`<span class="kc-tri-seg is-amber" style="width: ${opts.amberPct}%"></span>` : nothing}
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
  }

  .kc-tri-seg.is-clear {
    background: color-mix(in srgb, #60a5fa 72%, var(--primary-text-color));
  }

  .kc-tri-seg.is-cloudy {
    background: color-mix(in srgb, #cbd5e1 58%, var(--primary-text-color));
  }

  .kc-tri-seg.is-amber {
    background: color-mix(in srgb, #f59e0b 78%, var(--primary-text-color));
  }
`;
