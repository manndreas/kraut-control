/**
 * Scoped Home Assistant-native Material 3 styles for `custom:kraut-control-overview-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md`:
 * - Borderless Material 3 tonal surfaces with retired outer `3px` card-edge status stripes
 * - Circular `36px` tinted header & controller status icon badges with decoupled state tones
 * - Hybrid Tier-1 alert rows (`--kc-tint-*` + `3px` `border-inline-start` from `KC_ALERT_ROW_STYLES`)
 * - Strict `>= 12px` (`--kc-font-xs`) text floor and WCAG 2.2 AA contrast in Light, Dark & Forced Colors
 * - Zero horizontal overflow down to `360px` container width
 */

import { css } from "lit";

export const OVERVIEW_CARD_STYLES = css`
  :host {
    /* Define container on :host so @container queries can adjust ha-card padding itself. */
    container-type: inline-size;
  }

  ha-card {
    container-type: normal;
    padding-block: 14px;
    padding-inline: 14px;
    /* Theme-adaptive WCAG 2.2 AA tokens: darken accents on light cards, brighten on dark cards. */
    --ov-text-secondary: var(--kc-subtle-muted);
    --ov-surface-kpi: var(--kc-surface-tonal);
    --ov-accent-primary: var(--kc-primary-accent);
    --ov-accent-ok: var(--kc-ok-accent);
    --ov-accent-info: var(--kc-info-accent);
    --ov-accent-warn: var(--kc-warn-accent);
    --ov-accent-error: var(--kc-error-accent);
    --ov-status-bg: var(--kc-surface-card);
    --ov-status-fg: var(--kc-subtle-muted);
  }

  /* Decoupled state-tone palette keeps the controller status icon circle truthful even when
     an active Tier-1 problem escalates the header badge tone. */
  ha-card.state-tone-green {
    --ov-status-bg: var(--kc-tint-ok);
    --ov-status-fg: var(--kc-ok-accent);
  }

  ha-card.state-tone-blue {
    --ov-status-bg: var(--kc-tint-info);
    --ov-status-fg: var(--kc-info-accent);
  }

  ha-card.state-tone-amber {
    --ov-status-bg: var(--kc-tint-warn);
    --ov-status-fg: var(--kc-warn-accent);
  }

  ha-card.state-tone-orange {
    --ov-status-bg: color-mix(in srgb, #fb8c00 14%, var(--kc-surface-card, #fff));
    --ov-status-fg: color-mix(in srgb, #fb8c00 72%, var(--primary-text-color, #212121));
  }

  ha-card.state-tone-red {
    --ov-status-bg: var(--kc-tint-error);
    --ov-status-fg: var(--kc-error-accent);
  }

  ha-card.state-tone-cyan {
    --ov-status-bg: color-mix(in srgb, #00acc1 14%, var(--kc-surface-card, #fff));
    --ov-status-fg: color-mix(in srgb, #00acc1 68%, var(--primary-text-color, #212121));
  }

  ha-card.state-tone-grey {
    --ov-status-bg: var(--kc-surface-card);
    --ov-status-fg: var(--kc-subtle-muted);
  }

  .ov-stack {
    --kc-stack-gap: 10px;
  }

  /* ── Tier 0: Unified Clickable Growbox Header + Circular 36px Icon Badge + Context Pills ── */
  .ov-head-block {
    padding-block-end: 10px;
    border-block-end: 1px solid var(--kc-divider);
  }

  .ov-head-heading {
    margin: 0;
    font: inherit;
  }

  .ov-head-btn {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    width: calc(100% + 8px);
    min-height: 44px;
    padding-block: 4px;
    padding-inline: 4px;
    margin-block: -4px;
    margin-inline: -4px;
    border: none;
    border-radius: var(--kc-radius-m);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-head-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .ov-head-btn:disabled {
    cursor: default;
  }

  .ov-head-badge {
    align-self: center;
  }

  .ov-head-main {
    display: flex;
    flex-direction: column;
    gap: 5px;
    min-width: 0;
    flex: 1 1 auto;
  }

  .ov-head-title-wrap {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .ov-tent-icon {
    --mdc-icon-size: 20px;
    color: currentColor;
    flex-shrink: 0;
  }

  .ov-title {
    font-size: var(--kc-card-title-size, 1rem);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-chevron {
    --mdc-icon-size: 20px;
    color: var(--ov-text-secondary);
    flex-shrink: 0;
    transition:
      translate var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-chevron.is-more-info {
    --mdc-icon-size: 14px;
  }

  .ov-head-btn:hover:not(:disabled) .ov-chevron {
    color: var(--ov-accent-primary);
  }

  /* Use individual translate so RTL scale: -1 1 mirroring composes cleanly on hover and reduced motion. */
  .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info) {
    translate: 2px 0;
  }

  :host(:dir(rtl)) .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info) {
    translate: -2px 0;
  }

  .ov-context-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .ov-phase-pill,
  .ov-mode-pill {
    gap: 5px;
    border: none;
    background: var(--ov-surface-kpi);
    font-weight: 500;
    min-width: 0;
  }

  .ov-phase-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: color-mix(
      in srgb,
      var(--ov-phase-color, var(--kc-accent-emerald, #10b981)) 68%,
      var(--primary-text-color, #212121)
    );
    flex-shrink: 0;
  }

  .ov-phase-text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }

  .ov-phase-day {
    color: var(--ov-text-secondary);
    font-weight: 600;
    flex-shrink: 0;
  }

  .ov-mode-pill {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-mode-pill.mode-autopilot ha-icon {
    color: color-mix(in srgb, #009688 78%, var(--primary-text-color, #212121));
  }

  .ov-mode-pill.mode-manual ha-icon {
    color: color-mix(in srgb, #f57c00 72%, var(--primary-text-color, #212121));
  }

  .ov-mode-pill.mode-advisor ha-icon {
    color: color-mix(in srgb, #00acc1 72%, var(--primary-text-color, #212121));
  }

  .ov-mode-pill.mode-standby ha-icon {
    color: var(--ov-text-secondary);
  }

  .ov-mother-pill {
    gap: 4px;
    border: none;
    background: var(--kc-tint-ok);
    color: var(--primary-text-color);
    font-weight: 600;
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-mother-pill ha-icon {
    color: var(--ov-accent-ok);
  }

  /* ── Tier 1: Compact Expandable Hybrid Alert Strip (builds on KC_ALERT_ROW_STYLES) ── */
  .ov-alert-wrap {
    display: flex;
    align-items: stretch;
    gap: 0;
    padding: 0;
    min-width: 0;
  }

  .ov-alert-wrap:has(.ov-alert-main:hover:not(:disabled)) {
    background: color-mix(
      in srgb,
      var(--kc-alert-color, var(--info-color, #039be5)) 20%,
      var(--kc-surface-card, #fff)
    );
  }

  .ov-alert-wrap.sev-error {
    --kc-alert-icon-color: var(--ov-accent-error);
  }

  .ov-alert-wrap.sev-warning {
    --kc-alert-icon-color: var(--ov-accent-warn);
  }

  .ov-alert-wrap.sev-info {
    --kc-alert-icon-color: var(--ov-accent-info);
  }

  .ov-alert-main {
    appearance: none;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 32px;
    margin: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding-block: 7px;
    padding-inline: 9px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--primary-text-color);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }

  .ov-alert-main:disabled {
    cursor: default;
  }

  .ov-alert-main .kc-alert-row-icon {
    align-self: flex-start;
  }

  .ov-alert-detail {
    line-height: 1.32;
    color: var(--ov-text-secondary);
  }

  .ov-alert-affordance {
    align-self: flex-start;
  }

  :host(:dir(rtl)) .ov-alert-affordance[icon="mdi:chevron-right"],
  :host(:dir(rtl)) .ov-chevron:not(.is-more-info),
  :host(:dir(rtl)) .ov-camera-badge ha-icon[icon="mdi:chevron-right"] {
    scale: -1 1;
  }

  .ov-alert-main:hover:not(:disabled) .ov-alert-affordance {
    opacity: 1;
    color: var(--ov-accent-primary);
  }

  /* Match .kc-chip.is-filter (0,2,0) specificity so primary text color and weight win. */
  .kc-chip.ov-alert-more {
    align-self: center;
    flex-shrink: 0;
    margin-block: 4px;
    margin-inline: 0 9px;
    border: none;
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font-weight: 600;
    white-space: nowrap;
  }

  .kc-chip.ov-alert-more.has-error {
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--error-color, #e53935) 55%, transparent);
  }

  .kc-chip.ov-alert-more:hover:not(:disabled) {
    background: color-mix(
      in srgb,
      var(--kc-alert-color, var(--info-color, #039be5)) 14%,
      var(--kc-surface-card, #fff)
    );
    color: var(--primary-text-color);
  }

  /* ── Tier 2: Material 3 Tonal Controller Status Panel + Override Chips ──── */
  .ov-status-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
    padding-block: 8px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
  }

  .ov-status-row.is-single-line {
    align-items: center;
  }

  .ov-status-btn {
    appearance: none;
    box-sizing: border-box;
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    display: flex;
    align-items: flex-start;
    gap: 10px;
    padding-block: 2px;
    padding-inline: 2px 6px;
    margin-block: -2px;
    margin-inline: -2px 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-status-btn:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .ov-status-btn:disabled {
    cursor: default;
  }

  .ov-status-icon {
    flex: 0 0 var(--kc-badge-size, 36px);
    width: var(--kc-badge-size, 36px);
    height: var(--kc-badge-size, 36px);
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ov-status-fg);
    background: var(--ov-status-bg);
    --mdc-icon-size: 20px;
  }

  .ov-status-icon ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 20px);
    height: var(--mdc-icon-size, 20px);
    line-height: 1;
    flex-shrink: 0;
  }

  .ov-status-text {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 36px;
    display: flex;
    flex-direction: column;
    justify-content: center;
  }

  .ov-status-title-line {
    display: block;
    max-width: 100%;
  }

  .ov-status-title {
    display: inline;
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.28;
    color: var(--primary-text-color);
    overflow-wrap: break-word;
  }

  .ov-title-tail {
    white-space: nowrap;
  }

  .ov-drill-icon {
    --mdc-icon-size: 11px;
  }

  .ov-status-btn .ov-drill-icon {
    margin-inline-start: 5px;
    vertical-align: middle;
  }

  .ov-status-btn:hover:not(:disabled) .ov-drill-icon,
  .ov-meta-btn:hover:not(:disabled) .ov-drill-icon,
  button.ov-chip:hover:not(:disabled) .ov-drill-icon {
    opacity: 1;
    color: var(--ov-accent-primary);
  }

  .ov-status-reason {
    font-size: var(--kc-font-xs);
    line-height: 1.32;
    color: var(--ov-text-secondary);
    overflow-wrap: anywhere;
  }

  .ov-chip {
    min-height: 26px;
  }

  button.ov-chip {
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 10px;
  }

  /* ── Tier 3: Borderless Target-Band Climate KPI Grid (builds on KC_KPI_TILE_STYLES) ── */
  .ov-kpi-grid {
    --kc-kpi-cols: 3;
    --kc-kpi-gap: 7px;
  }

  .ov-kpi {
    --kc-kpi-bg: var(--ov-surface-kpi);
    padding-block: 9px;
    padding-inline: 10px;
  }

  .ov-kpi.is-below {
    background: var(--kc-tint-info);
  }

  .ov-kpi.is-above {
    background: var(--kc-tint-warn);
  }

  .ov-kpi.is-above_ceiling {
    background: var(--kc-tint-error);
  }

  .ov-kpi-top {
    gap: 4px;
  }

  .ov-kpi-label {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    color: var(--ov-text-secondary);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .ov-kpi-status-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
  }

  .ov-kpi-status-icon.is-in_range {
    color: var(--ov-accent-ok);
  }

  .ov-kpi-status-icon.is-below {
    color: var(--ov-accent-info);
  }

  .ov-kpi-status-icon.is-above {
    color: var(--ov-accent-warn);
  }

  .ov-kpi-status-icon.is-above_ceiling {
    color: var(--ov-accent-error);
  }

  .ov-kpi-status-icon.is-unavailable {
    color: var(--ov-text-secondary);
  }

  .ov-kpi-val {
    font-size: 0.96rem;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-unavailable .ov-kpi-val {
    color: var(--ov-text-secondary);
    font-weight: 500;
  }

  .ov-kpi-target {
    font-size: var(--kc-font-xs);
    line-height: 1.2;
    color: var(--ov-text-secondary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .ov-kpi.is-above_ceiling .ov-kpi-target {
    color: color-mix(in srgb, var(--error-color, #db4437) 68%, var(--primary-text-color, #212121));
    font-weight: 600;
  }

  /* ── Meta Footer (Light / Drying / Curing + Stability) ─────────────────── */
  .ov-meta-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    row-gap: 8px;
    column-gap: 10px;
    flex-wrap: nowrap;
    min-width: 0;
    min-height: 28px;
    padding-block-start: 9px;
    border-block-start: 1px solid var(--kc-divider);
  }

  .ov-meta-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    min-height: 28px;
    padding-block: 4px;
    padding-inline: 6px;
    margin-block: -2px;
    margin-inline: -4px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: var(--ov-text-secondary);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.3;
    white-space: nowrap;
    --mdc-icon-size: 15px;
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-meta-btn > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    text-box: normal;
  }

  .ov-meta-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
    color: var(--primary-text-color);
  }

  .ov-meta-btn:disabled {
    cursor: default;
  }

  .ov-meta-light.is-on ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-light.is-off ha-icon:not(.ov-drill-icon) {
    color: var(--ov-text-secondary);
  }

  .ov-meta-light.is-dark ha-icon:not(.ov-drill-icon) {
    color: color-mix(in srgb, #5c6bc0 82%, var(--primary-text-color, #212121));
  }

  .ov-meta-light.is-unavail ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-drying.is-ready ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-ok);
  }

  .ov-meta-drying.is-holding ha-icon:not(.ov-drill-icon) {
    color: color-mix(in srgb, var(--kc-accent-violet, #8b5cf6) 82%, var(--primary-text-color, #212121));
  }

  .ov-meta-curing.is-burp ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-warn);
  }

  .ov-meta-curing.is-ok ha-icon:not(.ov-drill-icon) {
    color: var(--ov-accent-ok);
  }

  .ov-meta-curing.is-unavail ha-icon:not(.ov-drill-icon) {
    color: var(--ov-text-secondary);
  }

  .ov-meta-stability {
    margin-inline-start: auto;
    flex-shrink: 0;
  }

  .ov-stab-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
  }

  .ov-stab-icon.is-ok {
    color: var(--ov-accent-ok);
  }

  .ov-stab-icon.is-warn {
    color: var(--ov-accent-warn);
  }

  .ov-stab-icon.is-error {
    color: var(--ov-accent-error);
  }

  .ov-stab-icon.is-muted {
    color: var(--ov-text-secondary);
  }

  /* ── Tier 4: Integrated Responsive Camera Snapshot Preview ─────────────── */
  .ov-camera-skel {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
    max-height: 260px;
    border-radius: var(--kc-radius-m);
  }

  .ov-camera-btn {
    appearance: none;
    box-sizing: border-box;
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 16 / 9;
    max-height: 260px;
    margin: 0;
    padding: 0;
    border-radius: var(--kc-radius-m);
    border: none;
    background: #11161c;
    color: inherit;
    font: inherit;
    overflow: hidden;
    cursor: pointer;
    transition: box-shadow var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-camera-btn:hover:not(:disabled) {
    box-shadow: inset 0 0 0 2px var(--ov-accent-primary);
  }

  .ov-camera-btn:disabled {
    cursor: default;
  }

  .ov-camera-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: center;
    transition: transform var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-camera-img.is-dark-snapshot {
    filter: brightness(0.72);
  }

  .ov-camera-btn:hover:not(:disabled) .ov-camera-img {
    transform: scale(1.02);
  }

  /* Explicit dark-stage scrim keeps white overlay copy legible over bright and dark frames alike. */
  .ov-camera-pill {
    position: absolute;
    inset-inline-start: 8px;
    bottom: 8px;
    max-width: calc(100% - 16px);
    border: 1px solid rgba(255, 255, 255, 0.22);
    background: rgba(10, 14, 20, 0.82);
    color: #fff;
    font-weight: 500;
    pointer-events: none;
  }

  .ov-camera-btn:has(.ov-camera-badge) .ov-camera-pill {
    max-width: calc(100% - 48px);
  }

  .ov-camera-pill > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }

  .ov-camera-badge {
    box-sizing: border-box;
    position: absolute;
    inset-inline-end: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 26px;
    height: 26px;
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 50%;
    background: rgba(10, 14, 20, 0.82);
    color: #fff;
    --mdc-icon-size: 15px;
    pointer-events: none;
  }

  .ov-camera-unavail {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    width: 100%;
    min-width: 0;
    min-height: 52px;
    margin: 0;
    padding-block: 8px;
    padding-inline: 10px;
    border-radius: var(--kc-radius-m);
    border: 1px dashed var(--kc-divider);
    background: var(--ov-surface-kpi);
    color: var(--ov-text-secondary);
    font: inherit;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-tight);
    text-align: center;
    overflow-wrap: break-word;
    --mdc-icon-size: 16px;
    cursor: pointer;
    transition:
      border-color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .ov-camera-unavail ha-icon {
    flex-shrink: 0;
  }

  .ov-camera-unavail:hover:not(:disabled) {
    border-color: var(--ov-accent-primary);
    background: var(--kc-surface-tonal-hover);
    color: var(--primary-text-color);
  }

  .ov-camera-unavail:disabled {
    cursor: default;
  }

  .ov-camera-dark-placeholder ha-icon {
    color: var(--ov-accent-info);
  }

  /* ── Narrow Container Polish (1-col HA Sections & 360px Mobile) ────────── */
  /* Prioritize the hard ceiling (max 52%) over the normal target band when narrow tiles would clip it. */
  @container (max-width: 420px) {
    .ov-kpi-ceil-band,
    .ov-kpi-ceil-sep {
      display: none;
    }
  }

  @container (max-width: 360px) {
    ha-card {
      padding-block: 11px 12px;
      padding-inline: 11px;
    }

    .ov-kpi-grid {
      --kc-kpi-gap: 6px;
    }

    .ov-kpi {
      padding-block: 7px;
      padding-inline: 7px;
    }

    .ov-kpi-val {
      font-size: 0.9rem;
    }

    /* Value line above already carries °C / % / kPa; omit duplicate unit to avoid ellipsis. */
    .ov-kpi-target-unit {
      display: none;
    }
  }

  @media (forced-colors: active) {
    .ov-status-row,
    .ov-status-icon,
    .ov-camera-btn,
    .ov-camera-unavail {
      border: 1px solid CanvasText;
    }

    .ov-camera-btn,
    .ov-camera-unavail,
    .kc-chip.ov-alert-more {
      border: 1px solid ButtonBorder;
    }

    .ov-phase-dot {
      border: 1px solid CanvasText;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .ov-head-btn,
    .ov-chevron,
    .ov-status-btn,
    .ov-meta-btn,
    .ov-camera-btn,
    .ov-camera-img,
    .ov-camera-unavail {
      transition: none;
    }

    .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info),
    :host(:dir(rtl)) .ov-head-btn:hover:not(:disabled) .ov-chevron:not(.is-more-info) {
      translate: none;
    }

    .ov-camera-btn:hover:not(:disabled) .ov-camera-img {
      transform: none;
    }
  }
`;
