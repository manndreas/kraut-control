/**
 * Scoped Home Assistant-native styles for `custom:kraut-control-status-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Tier 1 active problem stack at top (0 px when healthy)
 * - WCAG 2.1 AA contrast in Light & Dark modes (`--primary-text-color` on tinted surfaces)
 * - Single keyboard-accessible primary status surface + optically aligned `<kc-tooltip>`
 * - Responsive `@container` layout with zero horizontal overflow at `360px`
 */

import { css } from "lit";

export const STATUS_CARD_STYLES = css`
  ha-card {
    /* Exact HA hui-tile-card baseline: 10px start + 36px icon + 10px gap = 56px text X-edge. */
    padding-block: 10px;
    padding-inline: 10px 12px;
  }

  /* Tier 1 — Active Problem Stack (builds on KC_ALERT_STYLES .kc-alert-stack / .kc-alert-row) */
  .st-alerts-stack {
    margin-bottom: 10px;
    padding-inline-start: 2px;
  }

  /* Outer ha-card::before already renders the 3px status accent bar; keep inner alerts
     on a clean 1px perimeter border so parallel 3px vertical stripes never stack. */
  .st-alert-item {
    appearance: none;
    width: 100%;
    text-align: start;
    font-family: inherit;
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 7px 10px;
    border-color: color-mix(in srgb, var(--kc-alert-color) 38%, transparent);
    cursor: pointer;
  }

  .st-alert-item.is-static {
    cursor: default;
  }

  button.st-alert-item:hover {
    background: color-mix(in srgb, var(--kc-alert-color) 17%, transparent);
    border-color: color-mix(in srgb, var(--kc-alert-color) 52%, transparent);
  }

  .st-alert-icon {
    --mdc-icon-size: 18px;
  }

  .st-alert-affordance {
    opacity: 0.8;
  }

  :host(:dir(rtl)) .st-alert-affordance[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  button.st-alert-item:hover .st-alert-affordance {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  /* Tier 2 — Primary Controller Status (matched to native HA tile metrics) */
  .st-main {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .st-primary-btn {
    appearance: none;
    flex: 1 1 auto;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    /* Symmetrical 4px horizontal hover/focus breathing room while keeping exact 56px text edge. */
    padding-block: 2px;
    padding-inline: 4px 6px;
    margin-block: -2px;
    margin-inline: -4px 0;
    border: none;
    border-radius: var(--kc-radius-m, 10px);
    background: transparent;
    color: inherit;
    font-family: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease;
  }

  .st-primary-btn:hover {
    background: var(--kc-hover-bg);
  }

  .st-icon-wrap {
    flex: 0 0 36px;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    /* WCAG 2.1 Non-Text Contrast >= 3:1 across Light & Dark tinted circles. */
    color: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 72%,
      var(--primary-text-color)
    );
    background: color-mix(
      in srgb,
      var(--kc-state-accent, var(--kc-status-accent)) 16%,
      transparent
    );
    --mdc-icon-size: 22px;
  }

  ha-card.state-tone-amber .st-icon-wrap {
    color: var(--kc-warn-accent);
  }

  .st-text-col {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .st-title-line {
    display: block;
    max-width: 100%;
    line-height: 20px;
  }

  .st-state-title {
    display: inline;
    font-size: var(--kc-font-m, 0.875rem);
    font-weight: var(--ha-font-weight-medium, 500);
    line-height: 20px;
    letter-spacing: 0.1px;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .st-title-tail {
    white-space: nowrap;
  }

  .st-drill-icon {
    --mdc-icon-size: 11px;
    opacity: 0.8;
    margin-inline-start: 5px;
    vertical-align: -1px;
  }

  .st-primary-btn:hover .st-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .st-reason {
    display: block;
    margin-top: 0;
    font-size: var(--kc-font-xs, 0.75rem);
    font-weight: 400;
    line-height: 16px;
    color: var(--secondary-text-color);
    white-space: normal;
    overflow-wrap: break-word;
  }

  .st-meta-badges {
    flex: 0 0 auto;
    min-height: 36px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  /* Display-only linked growbox pill bar (Zero-WS Lung Room status card) */
  .st-context-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 9px;
    padding-top: 8px;
    padding-inline-start: 2px;
    border-top: 1px solid var(--kc-divider);
    min-width: 0;
  }

  .kc-chip.st-context-link-btn {
    min-height: 26px;
    font-weight: 500;
    background: var(--kc-surface-recessed);
    border-color: color-mix(in srgb, var(--primary-text-color) 14%, var(--kc-divider));
    color: var(--primary-text-color);
  }

  .kc-chip.st-context-link-btn > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-primary-icon);
  }

  button.kc-chip.st-context-link-btn:hover {
    border-color: var(--primary-color, #03a9f4);
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  button.kc-chip.st-context-link-btn:hover .st-context-link-chev {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .st-context-link-chev {
    --mdc-icon-size: 13px;
    margin-inline-start: -1px;
  }

  /* Tier 3 — Active Context Chips (Timers & Paused Devices) + Resume Action */
  .st-footer {
    margin-top: 10px;
    flex-direction: column;
    align-items: stretch;
    justify-content: flex-start;
    gap: 8px;
  }

  .st-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .st-resume-btn:disabled {
    cursor: wait;
  }

  /* Avoid double start bar on inline resume errors inside status-card. */
  .kc-alert.is-error {
    border-inline-start-width: 1px;
  }

  /* Skeleton geometry matching Tier 2 status height to avoid CLS */
  .st-skel-wrap {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  /* Tier 4 — Optional Cockpit Telemetry, Active Climate Actuators & Lung-Room Footer */
  .st-telemetry-block {
    margin-top: 10px;
    padding-top: 9px;
    padding-inline-start: 2px;
    border-top: 1px solid var(--kc-divider);
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  .st-telemetry-row,
  .st-actuators-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  /* Keep passive read-only sensor telemetry calm and neutral (matching KC_CHIP_STYLES
     (0,2,0) specificity) so colored fills/borders remain reserved for active actuators
     and genuine warnings/faults. */
  .kc-chip.st-metric-chip,
  .kc-chip.st-metric-chip.is-ok,
  .kc-chip.st-metric-chip.is-info,
  .kc-chip.st-metric-chip.is-quiet {
    background: var(--kc-surface-recessed);
    border-color: color-mix(in srgb, var(--primary-text-color) 14%, var(--kc-divider));
    font-weight: 500;
  }

  .kc-chip.st-metric-chip.is-ok > ha-icon:not(.kc-drill-icon) {
    color: color-mix(in srgb, #10b981 74%, var(--primary-text-color));
  }

  .kc-chip.st-metric-chip.is-info > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-primary-icon);
  }

  .kc-chip.st-metric-chip.is-quiet > ha-icon:not(.kc-drill-icon) {
    color: color-mix(in srgb, #8b5cf6 74%, var(--primary-text-color));
  }

  .kc-chip.st-metric-chip[data-telemetry="co2"] > ha-icon {
    --mdc-icon-size: 16px;
  }

  .kc-chip.st-metric-chip.is-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
  }

  .kc-chip.st-metric-chip.is-warn > ha-icon:not(.kc-drill-icon) {
    color: var(--kc-warn-accent);
  }

  button.kc-chip.st-metric-chip.is-warn:hover {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 18%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 62%, transparent);
  }

  .kc-chip.st-metric-chip.is-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 44%, transparent);
  }

  .kc-chip.st-metric-chip.is-error > ha-icon:not(.kc-drill-icon) {
    color: var(--error-color, #e53935);
  }

  button.kc-chip.st-metric-chip.is-error:hover {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 62%, transparent);
  }

  .st-metric-lbl {
    color: var(--kc-text-muted);
    font-weight: 500;
  }

  .st-metric-val {
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .st-metric-sub {
    color: var(--kc-text-muted);
    font-weight: 400;
  }

  /* Lung-Room intake footer row (sibling <kc-tooltip> keeps >= 8px clearance for touch halo) */
  .st-lung-wrap {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  .st-lung-wrap.has-divider {
    padding-top: 6px;
    border-top: 1px solid var(--kc-divider);
  }

  .st-lung-row {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex: 1 1 auto;
    width: calc(100% + 12px);
    min-height: 28px;
    margin: 0;
    margin-inline: -6px;
    padding: 4px 6px;
    border: none;
    border-radius: var(--kc-radius-s, 6px);
    background: transparent;
    color: var(--primary-text-color);
    font-family: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease;
    min-width: 0;
  }

  .st-lung-wrap.has-tip .st-lung-row {
    width: auto;
    margin-inline: -6px 0;
    padding-inline: 6px 2px;
  }

  .st-lung-tip {
    --kc-tip-size: 15px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: 0px;
    flex-shrink: 0;
  }

  .st-lung-row.is-static {
    cursor: default;
  }

  button.st-lung-row:hover {
    background: var(--kc-hover-bg);
  }

  button.st-lung-row:hover .st-lung-chevron {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .st-lung-main {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .st-lung-icon {
    --mdc-icon-size: 15px;
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }

  .st-lung-name {
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .st-lung-vals {
    color: var(--kc-text-muted);
  }

  .st-lung-end {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }

  .st-lung-chevron {
    --mdc-icon-size: 16px;
    color: var(--secondary-text-color);
    opacity: 0.82;
    transition: opacity 0.15s ease, color 0.15s ease;
  }

  .st-lung-chevron[icon="mdi:chevron-right"] {
    margin-inline-end: -2px;
  }

  :host(:dir(rtl)) .st-lung-chevron[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  /* Live climate actuator chips */
  .kc-chip.st-act-chip {
    min-height: 26px;
    font-weight: 500;
  }

  .kc-chip.st-act-chip.tone-active {
    background: color-mix(in srgb, var(--st-act-accent, #06b6d4) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--st-act-accent, #06b6d4) 38%, transparent);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-active > ha-icon {
    color: color-mix(in srgb, var(--st-act-accent, #06b6d4) 72%, var(--primary-text-color));
  }

  button.kc-chip.st-act-chip.tone-active:hover {
    background: color-mix(in srgb, var(--st-act-accent, #06b6d4) 18%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--st-act-accent, #06b6d4) 58%, transparent);
  }

  .kc-chip.st-act-chip.tone-idle {
    background: var(--kc-surface-recessed);
    border-color: color-mix(in srgb, var(--primary-text-color) 18%, var(--kc-divider));
    color: var(--kc-text-muted);
  }

  .kc-chip.st-act-chip.tone-idle > ha-icon {
    color: var(--secondary-text-color);
  }

  button.kc-chip.st-act-chip.tone-idle:hover {
    border-color: color-mix(in srgb, var(--primary-color, #03a9f4) 55%, var(--kc-divider));
    background: var(--kc-hover-bg);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-warn {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 13%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-warn > ha-icon {
    color: var(--kc-warn-accent);
  }

  button.kc-chip.st-act-chip.tone-warn:hover {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 19%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 62%, transparent);
  }

  .kc-chip.st-act-chip.tone-info {
    background: color-mix(in srgb, var(--info-color, #039be5) 11%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--info-color, #039be5) 38%, transparent);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-info > ha-icon {
    color: var(--kc-primary-icon);
  }

  button.kc-chip.st-act-chip.tone-info:hover {
    background: color-mix(in srgb, var(--info-color, #039be5) 17%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--info-color, #039be5) 58%, transparent);
  }

  .kc-chip.st-act-chip.tone-error {
    background: color-mix(in srgb, var(--error-color, #e53935) 12%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 44%, transparent);
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-error > ha-icon {
    color: var(--error-color, #e53935);
  }

  button.kc-chip.st-act-chip.tone-error:hover {
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, var(--kc-surface-card));
    border-color: color-mix(in srgb, var(--error-color, #e53935) 62%, transparent);
  }

  .st-act-val {
    flex-shrink: 0;
    white-space: nowrap;
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .kc-chip.st-act-chip.tone-idle .st-act-val {
    font-weight: 500;
    color: var(--kc-text-muted);
  }

  .st-act-status-icon {
    --mdc-icon-size: 13px;
    flex-shrink: 0;
  }

  .st-telemetry-error {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-text-muted);
  }

  .st-telemetry-error-msg {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .st-telemetry-error-msg ha-icon {
    --mdc-icon-size: 15px;
    flex-shrink: 0;
  }

  .st-telemetry-error .kc-retry-btn {
    min-height: 26px;
    padding: 4px 9px 2px;
  }

  .st-telemetry-skel {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .st-telemetry-skel-pill {
    display: inline-block;
    height: 26px;
    border-radius: var(--kc-radius-pill);
  }

  @container (max-width: 400px) {
    ha-card {
      padding: 10px;
    }
    .st-main {
      gap: 6px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .st-primary-btn,
    .st-resume-btn,
    .st-lung-row,
    .st-lung-chevron {
      transition: none;
    }
  }
`;
