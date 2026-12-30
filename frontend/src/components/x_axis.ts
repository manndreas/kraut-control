/**
 * Shared pixel-aligned horizontal tick & axis-label row built on
 * `KC_X_AXIS_STYLES` (`.kc-x-ticks`, `.kc-x-tick`, `.kc-x-axis`, `.kc-x-lbl`).
 *
 * Used by Climate History and 24h Light Cycle cards so edge-aligned ticks and
 * labels stay uniform without SVG aspect-ratio distortion.
 */

import { css, html, nothing, type TemplateResult } from "lit";

/**
 * Material 3 horizontal-axis polish layered over `KC_X_AXIS_STYLES`:
 * crisp `--kc-border-strong` tick marks, `--kc-subtle-muted` labels, and
 * Forced Colors visibility in High Contrast mode.
 */
export const X_AXIS_STYLES = css`
  .kc-x-tick {
    background: var(--kc-border-strong);
  }

  .kc-x-axis {
    color: var(--kc-subtle-muted);
  }

  @media (forced-colors: active) {
    .kc-x-tick {
      background: CanvasText;
    }

    .kc-x-axis {
      color: CanvasText;
    }
  }
`;

export interface HorizontalAxisTick {
  pct: number;
  label: string;
  align: "start" | "mid" | "end";
}

interface NormalizedAxisTick {
  pct: number;
  pctKey: string;
  align: HorizontalAxisTick["align"];
  label: string;
  posDelta: number;
}

function _resolveAlign(
  pct: number,
  align: HorizontalAxisTick["align"],
): HorizontalAxisTick["align"] {
  // Anchor edge ticks flush inside [0%, 100%] so labels and 1px tick hairlines never overflow.
  if (pct <= 0) return "start";
  if (pct >= 100) return "end";
  return align === "start" || align === "end" ? align : "mid";
}

function _normalizeTicks(ticks: readonly HorizontalAxisTick[]): NormalizedAxisTick[] {
  const byPos = new Map<string, NormalizedAxisTick>();
  for (const tk of ticks) {
    if (!Number.isFinite(tk.pct)) continue;
    const clamped = Math.min(100, Math.max(0, tk.pct));
    const pct = Math.round(clamped * 10) / 10;
    const pctKey = pct.toFixed(1);
    const posDelta = Math.abs(tk.pct - pct);
    const label = tk.label.trim();
    const prev = byPos.get(pctKey);
    // Deduplicate colliding 0.1% slots, preferring ticks closer to the rendered slot and non-empty labels.
    if (
      !prev ||
      posDelta < prev.posDelta ||
      (posDelta === prev.posDelta && !prev.label && label.length > 0)
    ) {
      byPos.set(pctKey, {
        pct,
        pctKey,
        align: _resolveAlign(pct, tk.align),
        label,
        posDelta,
      });
    }
  }
  return Array.from(byPos.values()).sort((a, b) => a.pct - b.pct);
}

function _labelStyle(tk: NormalizedAxisTick): string | typeof nothing {
  if (tk.align === "start") {
    return tk.pct > 0 ? `left:${tk.pctKey}%` : nothing;
  }
  if (tk.align === "end") {
    return tk.pct < 100 ? `right:${(100 - tk.pct).toFixed(1)}%` : nothing;
  }
  return `left:${tk.pctKey}%`;
}

/** Render the two-row pixel-aligned horizontal tick marks and HTML labels. */
export function renderHorizontalAxis(ticks: readonly HorizontalAxisTick[]): TemplateResult {
  const normalized = _normalizeTicks(ticks);
  const labeled = normalized.filter((tk) => tk.label.length > 0);
  // Both rows stay physically LTR and aria-hidden because host charts expose full summaries via role="img" and live scrubbers.
  return html`
    <div class="kc-x-ticks" dir="ltr" aria-hidden="true">
      ${normalized.map(
        (tk) => html`
          <span
            class=${tk.align === "end" ? "kc-x-tick is-end" : "kc-x-tick"}
            style="left:${tk.pctKey}%"
          ></span>
        `,
      )}
    </div>
    <div class="kc-x-axis" dir="ltr" aria-hidden="true">
      ${labeled.map(
        (tk) => html`
          <span class="kc-x-lbl is-${tk.align}" style=${_labelStyle(tk)}>${tk.label}</span>
        `,
      )}
    </div>
  `;
}
