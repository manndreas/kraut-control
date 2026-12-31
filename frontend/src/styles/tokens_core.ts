/**
 * Core KrautControl Material 3 design tokens, motion keyframes, focus-visible
 * rings, and screen-reader-only utility shared across all Lit cards (ADR-19).
 */

import { css } from "lit";

/** Visually hide assistive-technology text while keeping it in the accessibility tree. */
export const KC_SR_ONLY_STYLES = css`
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
`;

/**
 * Core CSS custom properties, motion keyframes, RTL helpers, and accessible
 * `:focus-visible` ring. Include as the first entry in
 * `static override styles = [KC_TOKENS, ...]`.
 */
export const KC_TOKENS = css`
  :host {
    display: block;

    /* === Shared Core Material 3 Design Tokens (ADR-19 prefix-normalized parity) === */

    /* HA-native typography scale with readable >= 12px floor */
    --kc-font-xs: max(12px, var(--ha-font-size-s, 0.78rem));
    --kc-font-s: max(12.5px, var(--ha-font-size-s, 0.8125rem));
    --kc-font-m: var(--ha-font-size-m, 0.875rem);
    --kc-font-subhead: max(0.9375rem, var(--ha-font-size-m, 0.9375rem));
    --kc-font-l: var(--ha-font-size-l, 1rem);
    --kc-font-kpi: 1.25rem;
    --kc-font-hero: 1.5rem;
    --kc-card-title-size: var(--ha-font-size-l, 1rem);

    --kc-lh-tight: var(--ha-line-height-condensed, 1.28);
    --kc-lh-normal: var(--ha-line-height-normal, 1.45);

    /* Spacing, badge & elevation tokens */
    --kc-space-1: 4px;
    --kc-space-2: 8px;
    --kc-space-3: 12px;
    --kc-space-4: 16px;
    --kc-space-5: 20px;
    --kc-card-pad: 16px;
    --kc-badge-size: 36px;
    --kc-shadow-popover: 0 4px 16px rgba(0, 0, 0, 0.22);

    /* Material 3 radii aligned with HA public border-radius tokens */
    --kc-radius-s: var(--ha-border-radius-md, 8px);
    --kc-radius-m: var(--ha-border-radius-lg, 12px);
    --kc-radius-l: var(--ha-border-radius-xl, 16px);
    --kc-radius-card: var(--ha-card-border-radius, var(--ha-border-radius-lg, 12px));
    --kc-radius-pill: var(--ha-border-radius-pill, 9999px);

    /* Dividers & form control borders */
    --kc-divider: var(--divider-color, rgba(127, 127, 127, 0.24));
    --kc-border-strong: color-mix(
      in srgb,
      var(--kc-divider) 84%,
      var(--primary-text-color, #212121)
    );
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 form control boundary (Light ~3.59:1, Dark ~4.68:1). */
    --kc-control-border: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 54%,
      var(--kc-surface-card)
    );

    /* Theme-safe Material 3 tonal surface ramp derived from public HA variables */
    --kc-surface-card: var(--ha-card-background, var(--card-background-color, #fff));
    --kc-surface-tonal: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 6%,
      var(--kc-surface-card)
    );
    --kc-surface-tonal-hover: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 11%,
      var(--kc-surface-card)
    );
    --kc-surface-recessed: color-mix(
      in srgb,
      var(--primary-text-color, #212121) 9%,
      var(--kc-surface-card)
    );
    --kc-state-hover: color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent);
    --kc-state-pressed: color-mix(in srgb, var(--primary-text-color, #212121) 10%, transparent);
    --kc-active-fill: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 15%,
      var(--kc-surface-card)
    );
    --kc-active-fill-hover: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 22%,
      var(--kc-surface-card)
    );

    /* WCAG 2.1 AA accent & muted tokens: darken bright HA accents on light cards, brighten on dark cards. */
    --kc-warn-accent: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 64%,
      var(--primary-text-color, #212121)
    );
    --kc-error-accent: color-mix(
      in srgb,
      var(--error-color, #e53935) 80%,
      var(--primary-text-color, #212121)
    );
    --kc-info-accent: color-mix(
      in srgb,
      var(--info-color, #039be5) 72%,
      var(--primary-text-color, #212121)
    );
    --kc-ok-accent: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-accent: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 68%,
      var(--primary-text-color, #212121)
    );
    --kc-primary-ink: color-mix(
      in srgb,
      var(--primary-color, #03a9f4) 52%,
      var(--primary-text-color, #212121)
    );
    /* WCAG 2.1 SC 1.4.11 >= 3.0:1 focus ring across Light, Dark, and dark media stages. */
    --kc-focus-ring: 2px solid var(--kc-primary-accent);
    /* Primary filled CTA surface: >= 4.5:1 with white text AND >= 3.0:1 vs Light and Dark card surfaces. */
    --kc-primary-fill: color-mix(in srgb, var(--primary-color, #03a9f4) 74%, #000);
    --kc-subtle-muted: color-mix(
      in srgb,
      var(--secondary-text-color, #727272) 70%,
      var(--primary-text-color, #212121)
    );

    /* Semantic tinted surface fills (14% semantic color into card surface) */
    --kc-tint-ok: color-mix(in srgb, var(--success-color, #43a047) 14%, var(--kc-surface-card));
    --kc-tint-info: color-mix(in srgb, var(--info-color, #039be5) 14%, var(--kc-surface-card));
    --kc-tint-warn: color-mix(in srgb, var(--warning-color, #ffa600) 14%, var(--kc-surface-card));
    --kc-tint-error: color-mix(in srgb, var(--error-color, #e53935) 14%, var(--kc-surface-card));

    /* Shared motion durations & easing curves */
    --kc-dur-fast: 120ms;
    --kc-dur-normal: 160ms;
    --kc-dur-slow: 220ms;
    --kc-dur-enter: 180ms;
    --kc-ease-standard: cubic-bezier(0.2, 0, 0, 1);
    --kc-ease-out: cubic-bezier(0, 0, 0.2, 1);

    /* Semantic scrim & overlay alpha ramps */
    --kc-scrim-light: rgba(0, 0, 0, 0.28);
    --kc-scrim-medium: rgba(0, 0, 0, 0.56);
    --kc-scrim-heavy: rgba(0, 0, 0, 0.78);
    --kc-scrim-backdrop: rgba(0, 0, 0, 0.86);

    /* Backward-compatible token aliases for cards migrating incrementally */
    --kc-surface-subtle: var(--kc-surface-tonal);
    --kc-surface-input: var(--kc-surface-tonal);
    --kc-hover-bg: var(--kc-state-hover);
    --kc-primary-icon: var(--kc-primary-accent);
    --kc-primary-text: var(--kc-primary-ink);
    --kc-text-muted: var(--kc-subtle-muted);

    /* === KrautControl Domain-Specific Palettes === */
    /* Shared semantic accent palette for charts, phases, telemetry badges, and timelines. */
    --kc-accent-amber: #f59e0b;
    --kc-accent-violet: #8b5cf6;
    --kc-accent-indigo: #6366f1;
    --kc-accent-orange: #f97316;
    --kc-accent-cyan: #06b6d4;
    --kc-accent-emerald: #10b981;
    --kc-accent-sky: #0ea5e9;
    --kc-accent-purple: #a855f7;

    /* Shared sensor-placement palette (Climate History probes + Regulated Devices chips). */
    --kc-placement-canopy: #10b981;
    --kc-placement-upper: #ef4444;
    --kc-placement-lower: #6366f1;
    --kc-placement-controller-probe: #a855f7;
    --kc-placement-monitor-only: #9ca3af;
  }

  @keyframes kc-panel-in {
    from {
      opacity: 0.25;
      transform: translateY(-4px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }

  /* Elevate active card above grid siblings (z-index: auto/0) while staying below HA's sticky top bar (z-index: 4). */
  :host(:hover),
  :host(:focus-within),
  :host(:has(kc-tooltip[data-open])) {
    position: relative;
    z-index: 2;
  }

  :focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
  }

  ${KC_SR_ONLY_STYLES}

  @media (forced-colors: active) {
    :focus-visible {
      outline: 2px solid Highlight;
    }
  }
`;
