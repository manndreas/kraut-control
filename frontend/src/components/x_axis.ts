/**
 * Shared pixel-aligned horizontal tick & axis-label row built on
 * `KC_X_AXIS_STYLES` (`.kc-x-ticks`, `.kc-x-tick`, `.kc-x-axis`, `.kc-x-lbl`).
 *
 * Used by Climate History and 24h Light Cycle cards so edge-aligned ticks and
 * labels stay uniform without SVG aspect-ratio distortion.
 */

import { html, type TemplateResult } from "lit";

export interface HorizontalAxisTick {
  pct: number;
  label: string;
  align: "start" | "mid" | "end";
}

/** Render the two-row pixel-aligned horizontal tick marks and HTML labels. */
export function renderHorizontalAxis(ticks: readonly HorizontalAxisTick[]): TemplateResult {
  return html`
    <div class="kc-x-ticks" aria-hidden="true">
      ${ticks.map(
        (tk) => html`
          <span
            class="kc-x-tick ${tk.align === "end" ? "is-end" : ""}"
            style="left:${tk.pct.toFixed(1)}%"
          ></span>
        `,
      )}
    </div>
    <div class="kc-x-axis" aria-hidden="true">
      ${ticks.map(
        (tk) => html`
          <span
            class="kc-x-lbl is-${tk.align}"
            style=${tk.align === "mid" ? `left:${tk.pct.toFixed(1)}%` : ""}
          >
            ${tk.label}
          </span>
        `,
      )}
    </div>
  `;
}
