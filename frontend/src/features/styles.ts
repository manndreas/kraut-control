/**
 * Shared Shadow-DOM styles for KrautControl native Home Assistant Tile Card
 * features (`kraut-control-mode-feature`, `kraut-control-climate-feature`).
 *
 * Uses inherited Home Assistant CSS custom properties mapped onto private
 * `--_*` shadow aliases on `:host` (never `:host-context()`), container-query
 * responsive reflow, WCAG 2.2 AA contrast & touch targets (`>= 36px`, `>= 40px`
 * on coarse pointers), reduced-motion gating, and `forced-colors: active`
 * system-color fallbacks.
 */

import { css } from "lit";

export const TILE_FEATURE_STYLES = css`
  :host {
    display: block;
    container-type: inline-size;
    font-family: var(--ha-font-family-body, var(--paper-font-body1_-_font-family, inherit));

    --_bg: var(--ha-card-background, var(--card-background-color, #ffffff));
    --_fg: var(--primary-text-color, #212121);
    --_muted: color-mix(in srgb, var(--secondary-text-color, #727272) 68%, var(--_fg));
    --_track: color-mix(in srgb, var(--_fg) 7%, var(--_bg));
    --_surface: color-mix(in srgb, var(--_fg) 7%, var(--_bg));
    --_surface-hover: color-mix(in srgb, var(--_fg) 13%, var(--_bg));
    --_divider: color-mix(in srgb, var(--_fg) 22%, var(--_bg));
    --_accent: color-mix(in srgb, var(--primary-color, #03a9f4) 68%, var(--_fg));
    /* High-contrast HA-native selected fill (>= 4.5:1 ink and >= 3.0:1 vs track in Light & Dark). */
    --_active-bg: color-mix(in srgb, var(--primary-color, #03a9f4) 60%, var(--_fg));
    --_active-bg-hover: color-mix(in srgb, var(--primary-color, #03a9f4) 52%, var(--_fg));
    --_active-fg: var(--_bg);
    --_error-bg: color-mix(in srgb, var(--error-color, #db4437) 14%, var(--_bg));
    --_error-accent: color-mix(in srgb, var(--error-color, #db4437) 80%, var(--_fg));
    --_radius: var(--ha-border-radius-md, 10px);
    --_radius-track: calc(var(--_radius) + 3px);
    --_radius-pill: var(--ha-border-radius-pill, 9999px);
    --_focus-ring: 2px solid var(--_accent);
  }

  *,
  *::before,
  *::after {
    box-sizing: border-box;
  }

  .kc-sr-only {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }

  .kcf-stack {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-inline-size: 0;
  }

  .kcf-fire-alert {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--_radius);
    background: var(--_error-bg);
    border: 1px solid var(--_error-accent);
    border-inline-start-width: 3px;
    color: var(--_fg);
    font-size: 12.5px;
    line-height: 1.35;
    min-inline-size: 0;
  }

  .kcf-fire-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 2px 6px;
    border-radius: var(--_radius-pill);
    background: var(--_error-accent);
    color: var(--_bg);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.03em;
    flex-shrink: 0;
  }

  .kcf-fire-text {
    min-inline-size: 0;
    overflow-wrap: anywhere;
    font-weight: 600;
  }

  .kcf-toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-inline-size: 0;
  }

  .kcf-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 3px;
    border-radius: var(--_radius-track);
    background: var(--_track);
    min-inline-size: 0;
    flex: 1 1 auto;
  }

  .kcf-sep {
    inline-size: 1px;
    block-size: 22px;
    background: transparent;
    border-inline-start: 1px solid var(--_divider);
    flex-shrink: 0;
  }

  .kcf-btn {
    appearance: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    margin: 0;
    padding: 6px 10px;
    min-inline-size: 36px;
    min-block-size: 36px;
    flex: 1 1 auto;
    border-radius: var(--_radius);
    border: 1px solid transparent;
    background: transparent;
    font: inherit;
    font-size: 12.5px;
    font-weight: 500;
    line-height: 1.2;
    color: var(--_fg);
    cursor: pointer;
    text-align: center;
    white-space: nowrap;
  }

  .kcf-btn[aria-pressed="true"] {
    background: var(--_active-bg);
    border-color: transparent;
    color: var(--_active-fg);
    font-weight: 600;
  }

  .kcf-btn[aria-disabled="true"] {
    cursor: not-allowed;
    border: 1px dashed var(--_divider);
    color: var(--_muted);
    background: transparent;
  }

  .kcf-btn[aria-pressed="true"][aria-disabled="true"] {
    background: var(--_muted);
    border: 1px dashed var(--_bg);
    color: var(--_bg);
  }

  .kcf-btn:focus-visible {
    outline: var(--_focus-ring);
    outline-offset: 2px;
  }

  @media (hover: hover) {
    .kcf-btn:hover:not([aria-disabled="true"]) {
      background: var(--_surface-hover);
    }

    .kcf-btn[aria-pressed="true"]:hover:not([aria-disabled="true"]) {
      background: var(--_active-bg-hover);
    }
  }

  @media (prefers-reduced-motion: no-preference) {
    .kcf-btn {
      transition:
        background-color 140ms ease,
        border-color 140ms ease,
        color 140ms ease;
    }
  }

  @media (pointer: coarse) {
    .kcf-btn {
      min-inline-size: 40px;
      min-block-size: 40px;
    }
  }

  @container (max-width: 480px) {
    .kcf-sep {
      display: none;
    }

    .kcf-group {
      flex-basis: 100%;
    }
  }

  @container (max-width: 310px) {
    .kcf-group--modes {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  /* Live climate read-only tonal pill row */
  .kcf-climate-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-inline-size: 0;
  }

  .kcf-pill {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    padding: 5px 10px;
    border-radius: var(--_radius-pill);
    background: var(--_surface);
    border: 1px solid transparent;
    color: var(--_fg);
    font-size: 12.5px;
    line-height: 1.25;
    min-inline-size: 0;
    max-inline-size: 100%;
  }

  .kcf-pill-label {
    color: var(--_muted);
    font-size: 12px;
    font-weight: 500;
  }

  .kcf-pill-value {
    color: var(--_fg);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .kcf-phase-dot {
    display: inline-block;
    inline-size: 8px;
    block-size: 8px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--kcf-phase-color, #10b981) 68%, var(--_fg));
    align-self: center;
    flex-shrink: 0;
  }

  @container (max-width: 260px) {
    .kcf-pill {
      padding: 4px 8px;
      font-size: 12px;
    }
  }

  @media (forced-colors: active) {
    .kcf-fire-alert {
      background: Canvas;
      color: CanvasText;
      border-color: CanvasText;
    }

    .kcf-fire-badge {
      background: Highlight;
      color: HighlightText;
      border: 1px solid CanvasText;
    }

    .kcf-group {
      background: Canvas;
      border: 1px solid CanvasText;
    }

    .kcf-btn {
      background: ButtonFace;
      color: ButtonText;
      border-color: ButtonText;
    }

    .kcf-btn[aria-pressed="true"] {
      background: Highlight;
      color: HighlightText;
      border-color: Highlight;
      outline: 2px solid CanvasText;
      outline-offset: -2px;
    }

    .kcf-btn[aria-disabled="true"],
    .kcf-btn[aria-pressed="true"][aria-disabled="true"] {
      color: GrayText;
      border-color: GrayText;
      background: Canvas;
      outline: none;
    }

    .kcf-btn:focus-visible {
      outline: 2px solid Highlight;
      outline-offset: 2px;
    }

    .kcf-pill {
      background: Canvas;
      color: CanvasText;
      border-color: CanvasText;
    }

    .kcf-pill-label,
    .kcf-pill-value {
      color: CanvasText;
    }

    .kcf-sep {
      background: transparent;
      border-inline-start-color: CanvasText;
    }
  }
`;
