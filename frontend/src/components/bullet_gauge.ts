/**
 * Shared horizontal target-band bullet-gauge template primitive built on
 * `KC_BULLET_GAUGE_STYLES` (`.kc-gauge-track`, `.kc-gauge-band`, `.kc-gauge-needle`).
 *
 * Used across Climate History, Irrigation VWC, and Curing RH cards so target
 * band geometry, clamped needle positioning, and clickable vs. read-only ARIA
 * semantics stay uniform.
 */

import { html, nothing, type TemplateResult } from "lit";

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
  /** Current value position in `%` (`null` hides the needle). */
  needlePct: number | null;
  /** Additional class(es) applied to `.kc-gauge-needle`. */
  needleClass?: string;
  /** Decimal precision for `%` inline styles (default `2`). */
  decimals?: number;
}

function _fmtPct(val: number, decimals: number): string {
  return `${val.toFixed(decimals)}%`;
}

/** Render a shared horizontal target-band bullet gauge (read-only `<div>` or clickable `<button>`). */
export function renderBulletGauge(opts: BulletGaugeOptions): TemplateResult {
  const decimals = opts.decimals ?? 2;
  const trackCls = opts.trackClass ? `kc-gauge-track ${opts.trackClass}` : "kc-gauge-track";
  const needleCls = opts.needleClass ? `kc-gauge-needle ${opts.needleClass}` : "kc-gauge-needle";
  const innerTicks = (opts.ticks ?? []).filter((t) => t.insideTrack);
  const outerTicks = (opts.ticks ?? []).filter((t) => !t.insideTrack);

  const inner = html`
    <span class=${trackCls}>
      ${(opts.zones ?? []).map((z) => {
        const parts: string[] = [];
        if (z.leftPct !== undefined) parts.push(`left:${_fmtPct(z.leftPct, decimals)}`);
        if (z.widthPct !== undefined) parts.push(`width:${_fmtPct(z.widthPct, decimals)}`);
        return html`<span class=${z.className} style=${parts.join(";")}></span>`;
      })}
      ${
        opts.band && opts.band.widthPct > 0
          ? html`
              <span
                class=${opts.band.className ? `kc-gauge-band ${opts.band.className}` : "kc-gauge-band"}
                style="left:${_fmtPct(opts.band.leftPct, decimals)};width:${_fmtPct(opts.band.widthPct, decimals)}"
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
        ></span>`,
    )}
    ${
      opts.needlePct !== null
        ? html`
            <span
              class=${needleCls}
              style="left:clamp(6px, ${_fmtPct(opts.needlePct, decimals)}, calc(100% - 6px))"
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
        class=${opts.wrapperClass}
        style=${opts.wrapperStyle ?? nothing}
        aria-label=${opts.ariaLabel}
        title=${opts.title ?? nothing}
        @click=${opts.onClick}
      >
        ${inner}
      </button>
    `;
  }

  return html`
    <div
      class=${opts.wrapperClass}
      style=${opts.wrapperStyle ?? nothing}
      role="img"
      aria-label=${opts.ariaLabel}
      title=${opts.title ?? nothing}
    >
      ${inner}
    </div>
  `;
}
