/**
 * Shared horizontal target-band bullet-gauge template primitive built on
 * `KC_BULLET_GAUGE_STYLES` (`.kc-gauge-track`, `.kc-gauge-band`, `.kc-gauge-needle`).
 *
 * Used across Climate History, Irrigation VWC, and Curing RH cards so target
 * band geometry, clamped needle positioning, and clickable vs. read-only ARIA
 * semantics stay uniform.
 */

import { css, html, nothing, type TemplateResult } from "lit";

/**
 * Material 3 bullet-gauge polish layered over `KC_BULLET_GAUGE_STYLES`:
 * borderless recessed track, WCAG AA target-band boundaries in Light & Dark
 * modes, Forced Colors visibility, and smooth `--kc-dur-normal` motion.
 */
export const BULLET_GAUGE_STYLES = css`
  .kc-gauge-track {
    background: var(--kc-surface-recessed);
    border: none;
    box-shadow: none;
  }

  .kc-gauge-band {
    background: color-mix(in srgb, var(--success-color, #10b981) 28%, transparent);
    border-inline: 1.5px solid var(--kc-ok-accent);
  }

  .kc-gauge-needle {
    border: 2px solid var(--kc-surface-card);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.32);
    transition: left var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  @media (forced-colors: active) {
    .kc-gauge-track {
      border: 1px solid CanvasText;
    }

    .kc-gauge-band {
      border-inline: 2px solid Highlight;
    }

    .kc-gauge-needle {
      background: CanvasText;
      border-color: Canvas;
      box-shadow: none;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .kc-gauge-needle {
      transition: none;
    }
  }
`;

export interface BulletGaugeZone {
  /** Left offset in `%` (defaults to `0`). */
  leftPct?: number;
  /** Width in `%` (omit to stretch to right edge via `left`). */
  widthPct?: number;
  /** Additional CSS class(es) for zone coloring. */
  className: string;
}

export interface BulletGaugeTick {
  /** Left offset in `%`. */
  leftPct: number;
  /** CSS class for the tick line. */
  className: string;
  /** Place tick inside `.kc-gauge-track` (clipped) vs. overlay on wrapper (default `false`). */
  insideTrack?: boolean;
}

export interface BulletGaugeOptions {
  /** Outer wrapper class(es) (e.g. `"irr-gauge is-clickable"`). */
  wrapperClass: string;
  /** Optional inline style on outer wrapper (e.g. `"--cc-accent: ..."`). */
  wrapperStyle?: string;
  /** Accessible description for the gauge (`aria-label`). */
  ariaLabel: string;
  /** Optional tooltip text (`title`). */
  title?: string;
  /** Optional click handler; renders a `<button type="button">` when provided, `<div>` otherwise. */
  onClick?: () => void;
  /** Additional class(es) applied to `.kc-gauge-track`. */
  trackClass?: string;
  /** Colored background zones rendered inside `.kc-gauge-track`. */
  zones?: readonly BulletGaugeZone[];
  /** Optional target band rendered as `.kc-gauge-band` inside `.kc-gauge-track`. */
  band?: {
    leftPct: number;
    widthPct: number;
    className?: string;
  } | null;
  /** Optional threshold tick markers (e.g. hard-max ceiling or burp threshold). */
  ticks?: readonly BulletGaugeTick[];
  /** Current value position in `%` (`null` or non-finite hides the needle). */
  needlePct: number | null;
  /** Additional class(es) applied to `.kc-gauge-needle`. */
  needleClass?: string;
  /** Decimal precision for `%` inline styles (default `2`, clamped to `0..6`). */
  decimals?: number;
}

const _DEFAULT_DECIMALS = 2;
const _MAX_DECIMALS = 6;

interface NormalizedZone {
  className: string;
  style: string | null;
}

interface NormalizedBand {
  leftPct: number;
  widthPct: number;
  className: string;
}

interface NormalizedTick {
  leftPct: number;
  className: string;
}

// Guard `Number.prototype.toFixed()` against RangeError on out-of-range or non-finite precision.
function _normalizeDecimals(decimals: number | undefined): number {
  if (decimals === undefined || !Number.isFinite(decimals)) return _DEFAULT_DECIMALS;
  return Math.min(_MAX_DECIMALS, Math.max(0, Math.trunc(decimals)));
}

// Clamp to `[0, 100]` and normalize `-0` to `+0` so CSS never emits negative zeros or overflow offsets.
function _clampPct(val: number): number {
  if (val <= 0) return 0;
  if (val >= 100) return 100;
  return val;
}

function _fmtPct(val: number, decimals: number): string {
  return `${_clampPct(val).toFixed(decimals)}%`;
}

function _joinClass(base: string, extra: string | undefined): string {
  const trimmed = extra?.trim();
  return trimmed ? `${base} ${trimmed}` : base;
}

// Clip intervals against `[0, 100]` so overflowing bands keep both inline borders visible inside the track.
function _normalizeBand(band: BulletGaugeOptions["band"]): NormalizedBand | null {
  if (!band || !Number.isFinite(band.leftPct) || !Number.isFinite(band.widthPct)) return null;
  if (band.widthPct <= 0) return null;
  const start = _clampPct(band.leftPct);
  const widthPct = _clampPct(band.leftPct + band.widthPct) - start;
  if (widthPct <= 0) return null;
  return {
    leftPct: start,
    widthPct,
    className: _joinClass("kc-gauge-band", band.className),
  };
}

function _normalizeZone(zone: BulletGaugeZone, decimals: number): NormalizedZone | null {
  const { leftPct, widthPct } = zone;
  const className = zone.className.trim();
  if (leftPct !== undefined && widthPct !== undefined) {
    if (!Number.isFinite(leftPct) || !Number.isFinite(widthPct) || widthPct <= 0) return null;
    const start = _clampPct(leftPct);
    const width = _clampPct(leftPct + widthPct) - start;
    if (width <= 0) return null;
    return {
      className,
      style: `left:${_fmtPct(start, decimals)};width:${_fmtPct(width, decimals)}`,
    };
  }
  if (leftPct !== undefined) {
    if (!Number.isFinite(leftPct) || leftPct >= 100) return null;
    return { className, style: `left:${_fmtPct(leftPct, decimals)}` };
  }
  if (widthPct !== undefined) {
    if (!Number.isFinite(widthPct) || widthPct <= 0) return null;
    return { className, style: `width:${_fmtPct(widthPct, decimals)}` };
  }
  return { className, style: null };
}

/** Render a shared horizontal target-band bullet gauge (read-only `<div>` or clickable `<button>`). */
export function renderBulletGauge(opts: BulletGaugeOptions): TemplateResult {
  const decimals = _normalizeDecimals(opts.decimals);
  const wrapperClass = opts.wrapperClass.trim();
  const wrapperStyle = opts.wrapperStyle?.trim() || nothing;
  const ariaLabel = opts.ariaLabel.trim();
  const title = opts.title?.trim() || nothing;
  const trackCls = _joinClass("kc-gauge-track", opts.trackClass);
  const needleCls = _joinClass("kc-gauge-needle", opts.needleClass);
  const band = _normalizeBand(opts.band);
  const needlePct =
    opts.needlePct !== null && Number.isFinite(opts.needlePct) ? _clampPct(opts.needlePct) : null;

  const zones: NormalizedZone[] = [];
  for (const zone of opts.zones ?? []) {
    const normalized = _normalizeZone(zone, decimals);
    if (normalized) zones.push(normalized);
  }

  const innerTicks: NormalizedTick[] = [];
  const outerTicks: NormalizedTick[] = [];
  for (const tick of opts.ticks ?? []) {
    if (!Number.isFinite(tick.leftPct)) continue;
    const normalized: NormalizedTick = {
      leftPct: _clampPct(tick.leftPct),
      className: tick.className.trim(),
    };
    if (tick.insideTrack) {
      innerTicks.push(normalized);
    } else {
      outerTicks.push(normalized);
    }
  }

  // Keep all sub-elements as `<span>` (valid HTML5 phrasing content inside `<button>`) and hide decorative layers from AT.
  const inner = html`
    <span class=${trackCls} dir="ltr" aria-hidden="true">
      ${zones.map((z) => html`<span class=${z.className} style=${z.style ?? nothing}></span>`)}
      ${
        band
          ? html`
              <span
                class=${band.className}
                style="left:${_fmtPct(band.leftPct, decimals)};width:${_fmtPct(band.widthPct, decimals)}"
              ></span>
            `
          : nothing
      }
      ${innerTicks.map(
        (tick) =>
          html`<span
            class=${tick.className}
            style="left:${_fmtPct(tick.leftPct, decimals)}"
          ></span>`,
      )}
    </span>
    ${outerTicks.map(
      (tick) =>
        html`<span
          class=${tick.className}
          style="left:${_fmtPct(tick.leftPct, decimals)}"
          aria-hidden="true"
        ></span>`,
    )}
    ${
      needlePct !== null
        ? html`
            <span
              class=${needleCls}
              style="left:clamp(6px, ${_fmtPct(needlePct, decimals)}, calc(100% - 6px))"
              aria-hidden="true"
            ></span>
          `
        : nothing
    }
  `;

  if (opts.onClick) {
    return html`
      <button
        type="button"
        class=${wrapperClass}
        style=${wrapperStyle}
        aria-label=${ariaLabel || nothing}
        title=${title}
        @click=${opts.onClick}
      >
        ${inner}
      </button>
    `;
  }

  return html`
    <div
      class=${wrapperClass}
      style=${wrapperStyle}
      role=${ariaLabel ? "img" : nothing}
      aria-label=${ariaLabel || nothing}
      aria-hidden=${ariaLabel ? nothing : "true"}
      title=${title}
    >
      ${inner}
    </div>
  `;
}
