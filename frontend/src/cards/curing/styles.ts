/**
 * Material 3 styles for `custom:kraut-control-curing-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, borderless Material 3 tonal container
 * cards & equilibrium check chips, symmetric pill padding with progressive
 * `text-box` trim, MDI-only icons, WCAG 2.2 AA contrast in Light, HA Core Light,
 * Unthemed, Dark, and Forced Colors themes, `>= 12px` typography floor,
 * `>= 24px` touch targets, RTL logical layout, `prefers-reduced-motion`, and
 * zero-overflow responsiveness down to `320px`/`360px`).
 */

import { css } from "lit";

export const CURING_CARD_STYLES = css`
  /* Keep secondary inline drill-down cues clearly visible at rest so touch users see clickability. */
  .cur-status-pill ha-icon.cur-drill-icon,
  .cur-jar-temp-btn ha-icon.cur-drill-icon {
    color: var(--kc-subtle-muted);
    opacity: 0.86;
  }

  .cur-status-pill:hover:not(:disabled) ha-icon.cur-drill-icon,
  .cur-status-pill:focus-visible ha-icon.cur-drill-icon,
  .cur-jar-temp-btn:hover:not(:disabled) ha-icon.cur-drill-icon,
  .cur-jar-temp-btn:focus-visible ha-icon.cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .cur-title-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    min-width: 0;
  }

  .cur-title-row kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
  }

  /* ── Top-First Burp Alert Banner ───────────────────────────────────────── */
  .cur-burp-banner {
    margin-top: 0;
    align-items: center;
    justify-content: flex-start;
  }

  .cur-burp-banner ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    line-height: 1;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }

  .cur-burp-banner-text {
    font-weight: 500;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* ── Drying 60/60 Equilibrium & Curing Context Blocks ──────────────────── */
  .cur-drying {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .cur-drying-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    min-width: 0;
  }

  .cur-drying-left {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    flex: 1 1 0%;
    min-width: 0;
  }

  .cur-drying-ident {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    max-width: 100%;
    min-height: 28px;
    padding-block: 2px;
    padding-inline: 0 6px;
    margin-block: -2px;
    margin-inline: 0;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: start;
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cur-drying-ident:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .cur-drying-ident:hover:not(:disabled) .cur-drill-icon,
  .cur-drying-ident:focus-visible .cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .cur-drying-ident:disabled {
    cursor: default;
  }

  .cur-drying-titles {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  .cur-drying-title {
    min-width: 0;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .cur-drying-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    min-height: 1.38em;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .cur-day-meta {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
    flex-shrink: 0;
    text-align: end;
    padding-top: 2px;
  }

  .cur-day-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: 1.25;
    color: var(--primary-text-color);
    white-space: nowrap;
  }

  .cur-day-ref {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
  }

  /* ── 24h Equilibrium Progress Row ──────────────────────────────────────── */
  .cur-eq-progress {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .cur-eq-track {
    box-sizing: border-box;
    flex: 1 1 0%;
    min-width: 60px;
    height: 8px;
    border: none;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    overflow: hidden;
  }

  .cur-eq-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: var(--kc-info-accent);
    transition: width var(--kc-dur-slow, 220ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cur-eq-fill.has-progress {
    min-width: 3px;
  }

  .cur-eq-fill.is-ok {
    background: var(--kc-ok-accent);
  }

  .cur-eq-fill.is-warn {
    background: var(--kc-warn-accent);
  }

  .cur-eq-fill.is-muted {
    background: var(--kc-subtle-muted);
  }

  .cur-eq-hours {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    min-width: 66px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Keep >= 4.5:1 AA contrast in Light & Dark themes by pairing primary text with an AA green icon. */
  .cur-eq-hours.is-ok {
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .cur-eq-hours.is-ok ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    line-height: 1;
    color: var(--kc-ok-accent);
    flex-shrink: 0;
  }

  /* ── 60/60 Target Check Chips (Borderless Material 3 tonal tiles) ──────── */
  .cur-checks {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .cur-check-chip {
    appearance: none;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-width: 0;
    min-height: 44px;
    margin: 0;
    padding: 8px 10px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    transition: background-color var(--kc-dur-normal, 160ms)
      var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cur-check-chip:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .cur-check-chip:disabled {
    cursor: default;
  }

  .cur-check-chip.is-ok {
    background: var(--kc-tint-ok);
  }

  .cur-check-chip.is-ok:hover:not(:disabled) {
    background: color-mix(in srgb, var(--success-color, #43a047) 20%, var(--kc-surface-card, #fff));
  }

  .cur-check-chip.is-low {
    background: var(--kc-tint-info);
  }

  .cur-check-chip.is-low:hover:not(:disabled) {
    background: color-mix(in srgb, var(--info-color, #039be5) 20%, var(--kc-surface-card, #fff));
  }

  .cur-check-chip.is-high {
    background: var(--kc-tint-warn);
  }

  .cur-check-chip.is-high:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, var(--kc-surface-card, #fff));
  }

  .cur-check-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    flex: 1 1 0%;
  }

  .cur-check-top {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    min-width: 0;
    flex-wrap: nowrap;
    white-space: nowrap;
    overflow: hidden;
  }

  .cur-check-lbl {
    font-weight: 600;
    color: var(--kc-subtle-muted);
    flex-shrink: 0;
  }

  .cur-check-val {
    font-size: var(--kc-font-s);
    font-weight: 600;
    color: var(--primary-text-color);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cur-check-band {
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cur-check-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    --mdc-icon-size: 16px;
    line-height: 1;
    flex-shrink: 0;
    color: var(--kc-subtle-muted);
  }

  .cur-check-chip.is-ok .cur-check-icon {
    color: var(--kc-ok-accent);
  }

  .cur-check-chip.is-low .cur-check-icon {
    color: var(--kc-info-accent);
  }

  .cur-check-chip.is-high .cur-check-icon {
    color: var(--kc-warn-accent);
  }

  .cur-next-step {
    display: flex;
    justify-content: flex-end;
  }

  .cur-next-chev {
    --mdc-icon-size: 15px;
    color: currentColor;
  }

  /* ── Section Divider & Containers Subheader ────────────────────────────── */
  .cur-section-sep {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-section-label {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--kc-subtle-muted);
  }

  .cur-empty-inline {
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-empty-actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }

  .cur-empty-jars-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px 10px;
    padding-top: 10px;
    border-top: 1px solid var(--kc-divider);
  }

  .cur-empty-jars-hint {
    flex: 1 1 180px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .cur-add-jar-btn {
    flex-shrink: 0;
  }

  .cur-add-jar-btn .kc-drill-icon {
    color: currentColor;
  }

  /* ── Curing Container Tonal Cards ──────────────────────────────────────── */
  .cur-jars {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }

  /* Identical padding & transparent 3px start border prevent RH-threshold CLS when burp alert triggers. */
  .cur-jar {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding-block: 10px;
    padding-inline: 9px 12px;
    border: none;
    border-inline-start: 3px solid transparent;
    border-radius: var(--kc-radius-m);
    background: var(--kc-surface-tonal);
  }

  .cur-jar.is-burp-needed {
    background: var(--kc-tint-warn);
    border-inline-start-color: var(--kc-warn-accent);
  }

  .cur-jar-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-width: 0;
  }

  .cur-jar-ident {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 0%;
    min-width: 0;
    font-size: var(--kc-font-m);
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
  }

  .cur-jar-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    --mdc-icon-size: 18px;
    line-height: 1;
    flex-shrink: 0;
    color: var(--kc-subtle-muted);
  }

  .cur-jar-icon.is-error {
    color: var(--kc-error-accent);
  }

  .cur-jar-icon.is-ok {
    color: var(--kc-ok-accent);
  }

  .cur-jar-icon.is-warn {
    color: var(--kc-warn-accent);
  }

  .cur-jar-icon.is-info {
    color: var(--kc-info-accent);
  }

  .cur-jar-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Semantic pill inherits borderless tints & symmetric padding from KC_CHIP_STYLES. */
  .cur-status-pill {
    gap: 4px;
    min-height: 28px;
    padding-inline: 10px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .cur-status-pill.is-muted {
    background: var(--kc-surface-card);
  }

  /* Lift burp-due status chip off the warm tinted jar card while keeping hover colors steady. */
  .cur-jar.is-burp-needed .cur-status-pill.is-warn {
    background: var(--kc-surface-card);
    box-shadow: inset 0 0 0 1px var(--kc-warn-accent);
  }

  /* ── Jar Reading + Target Row ──────────────────────────────────────────── */
  .cur-jar-metrics {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: nowrap;
    gap: 6px 10px;
    min-width: 0;
  }

  .cur-jar-left {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-width: 0;
  }

  .cur-jar-rh-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 28px;
    min-height: 30px;
    padding: 2px 6px;
    margin: 0;
    margin-inline-start: -6px;
    border: none;
    border-radius: var(--kc-radius-s);
    background: transparent;
    font: inherit;
    font-size: var(--kc-font-l);
    font-weight: 700;
    line-height: 1.2;
    color: var(--primary-text-color);
    cursor: pointer;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cur-jar-rh-btn:hover:not(:disabled) {
    background: var(--kc-state-hover);
  }

  .cur-jar-rh-btn:hover:not(:disabled) .cur-drill-icon,
  .cur-jar-rh-btn:focus-visible .cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-accent);
  }

  .cur-jar-rh-btn:disabled {
    cursor: default;
  }

  /* 55% error mix ensures >= 6.2:1 Dark and >= 7.4:1 Light WCAG AA contrast. */
  .cur-jar-rh-btn.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 55%, var(--primary-text-color, #212121));
  }

  .cur-jar-rh-btn.is-muted {
    color: var(--kc-subtle-muted);
  }

  /* Borderless Material 3 pill lifted onto the card surface with symmetric vertical padding. */
  .cur-jar-temp-btn {
    appearance: none;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 28px;
    max-width: 100%;
    margin: 0;
    padding: 4px 10px;
    border-radius: var(--kc-radius-pill);
    border: none;
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition:
      background-color var(--kc-dur-normal, 160ms)
        var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1)),
      color var(--kc-dur-normal, 160ms) var(--kc-ease-standard, cubic-bezier(0.2, 0, 0, 1));
  }

  .cur-jar-temp-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    flex-shrink: 0;
  }

  .cur-jar-temp-btn ha-icon:not(.cur-drill-icon) {
    color: var(--kc-subtle-muted);
  }

  .cur-jar-temp-btn.is-unavailable {
    color: var(--kc-subtle-muted);
    border: 1px dashed var(--kc-border-strong);
  }

  .cur-jar-temp-btn:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .cur-jar-temp-btn:disabled {
    cursor: default;
  }

  @supports (text-box: trim-both cap alphabetic) {
    .cur-jar-temp-btn > span:where(:not(.kc-sr-only):not(.kc-chip-truncate)) {
      text-box: trim-both cap alphabetic;
    }
  }

  .cur-jar-target {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 4px;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    line-height: 1.3;
    margin-inline-start: auto;
    white-space: nowrap;
  }

  .cur-jar-target-sep {
    opacity: 0.55;
  }

  .cur-jar-target-burp {
    font-weight: 600;
  }

  .cur-jar-target-burp.is-alert {
    color: color-mix(in srgb, var(--warning-color, #d97706) 42%, var(--primary-text-color, #212121));
  }

  /* ── Curing RH Bullet-Gauge (55% stall + 58–62% sweet spot + Burp marker) */
  .cur-gauge {
    position: relative;
    width: 100%;
    height: 16px;
    display: flex;
    align-items: center;
    user-select: none;
  }

  button.cur-gauge {
    appearance: none;
    box-sizing: border-box;
    height: auto;
    min-height: 24px;
    margin: 0;
    padding: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    border-radius: var(--kc-radius-pill);
  }

  .cur-gauge.is-clickable {
    cursor: pointer;
  }

  /* Physical left/right match bullet_gauge.ts LTR percentage coordinates. */
  .cur-gauge-too-dry {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    background: color-mix(in srgb, var(--warning-color, #ffa600) 20%, transparent);
  }

  .cur-gauge-danger {
    position: absolute;
    top: 0;
    bottom: 0;
    right: 0;
    background: color-mix(in srgb, var(--error-color, #e53935) 18%, transparent);
  }

  .cur-gauge-burp-tick {
    position: absolute;
    top: 50%;
    width: 2px;
    height: 14px;
    transform: translate(-50%, -50%);
    border-radius: 1px;
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 86%,
      var(--primary-text-color, #212121)
    );
    box-shadow: 0 0 0 1px var(--kc-surface-card);
    pointer-events: none;
    z-index: 1;
  }

  .cur-gauge-needle {
    background: var(--kc-subtle-muted);
  }

  /* Deepen mixes so needles clear >= 3:1 even directly over tinted optimal/danger/too-dry gauge zones. */
  .cur-gauge-needle.is-ok {
    background: color-mix(
      in srgb,
      var(--success-color, #10b981) 58%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-gauge-needle.is-error {
    background: color-mix(
      in srgb,
      var(--error-color, #e53935) 86%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-gauge-needle.is-warn {
    background: color-mix(
      in srgb,
      var(--warning-color, #ffa600) 50%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-gauge-needle.is-info {
    background: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color, #212121));
  }

  /* Borderless tonal legend row documenting every color drawn in the RH bullet gauge. */
  .cur-gauge-legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding-top: 2px;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--kc-subtle-muted);
  }

  .cur-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    white-space: nowrap;
  }

  .cur-legend-swatch {
    width: 10px;
    height: 6px;
    border-radius: 2px;
    flex-shrink: 0;
  }

  .cur-legend-swatch.is-too-dry {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 38%, transparent);
    border: 1px solid var(--kc-warn-accent);
  }

  .cur-legend-swatch.is-optimal {
    background: color-mix(in srgb, var(--success-color, #10b981) 42%, transparent);
    border: 1px solid
      color-mix(in srgb, var(--success-color, #10b981) 74%, var(--primary-text-color, #212121));
  }

  /* Physical border-left mirrors the burp tick on the left edge of the LTR danger zone. */
  .cur-legend-swatch.is-burp {
    background: color-mix(in srgb, var(--error-color, #e53935) 30%, transparent);
    border-left: 2px solid var(--error-color, #e53935);
  }

  .cur-jar-meta {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: var(--kc-font-xs);
    line-height: 1.35;
    color: var(--kc-subtle-muted);
  }

  .cur-jar-meta ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    --mdc-icon-size: 14px;
    line-height: 1;
    flex-shrink: 0;
  }

  .cur-jar-cal-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px 6px;
    min-width: 0;
  }

  .cur-cal-due-wrap {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
  }

  .cur-cal-chip,
  .cur-cal-due-chip {
    font-variant-numeric: tabular-nums;
    --mdc-icon-size: 13px;
  }

  button.cur-cal-due-chip.is-interactive {
    min-height: 24px;
    cursor: pointer;
  }

  button.cur-cal-due-chip.is-interactive:hover:not(:disabled) {
    background: color-mix(in srgb, var(--warning-color, #ffa600) 22%, var(--kc-surface-card, #fff));
  }

  button.cur-cal-due-chip.is-interactive:hover:not(:disabled) .kc-drill-icon {
    color: var(--kc-primary-accent);
  }

  .cur-cal-chip > span,
  .cur-cal-due-chip > span {
    text-box: normal;
  }

  .cur-jar-hint {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    line-height: 1.38;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }

  .cur-jar-hint ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 15px;
    height: 15px;
    --mdc-icon-size: 15px;
    line-height: 1;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* ── Inline Burp Selection & Confirmation Panel (Borderless M3 tonal surface) */
  .cur-burp-panel {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
    padding: 12px;
    border-radius: var(--kc-radius-m);
    border: none;
    background: var(--kc-surface-tonal);
    animation: kc-panel-in var(--kc-dur-enter, 180ms)
      var(--kc-ease-out, cubic-bezier(0, 0, 0.2, 1)) backwards;
  }

  .cur-burp-panel-title {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--primary-text-color);
  }

  .cur-burp-picks {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  /* Match .kc-chip.is-filter specificity (0,2,0) so 32px target height is not clobbered by tokens.ts. */
  .kc-chip.cur-burp-pick-chip {
    min-height: 32px;
    background: var(--kc-surface-card);
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .kc-chip.cur-burp-pick-chip > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-box: normal;
  }

  .kc-chip.cur-burp-pick-chip:hover:not(:disabled) {
    background: var(--kc-surface-tonal-hover);
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"] {
    background: var(--kc-active-fill);
    box-shadow: inset 0 0 0 1.5px var(--kc-primary-accent);
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"]:hover:not(:disabled) {
    background: var(--kc-active-fill-hover);
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"] ha-icon {
    color: var(--kc-primary-accent);
  }

  .kc-chip.cur-burp-pick-chip:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }

  .cur-burp-warn {
    margin-top: 0;
  }

  .cur-burp-preview {
    font-size: var(--kc-font-xs);
    line-height: 1.4;
    min-height: 1.4em;
    color: var(--kc-subtle-muted);
    overflow-wrap: anywhere;
  }

  .cur-burp-panel-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }

  /* ── Footer Action Row (builds on KC_CARD_CHROME_STYLES .kc-card-footer) ── */
  .cur-footer {
    flex-wrap: nowrap;
  }

  .cur-footer-hint {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-width: 0;
    font-size: var(--kc-font-xs);
    color: var(--kc-subtle-muted);
    --mdc-icon-size: 14px;
  }

  .cur-footer-hint > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cur-footer-hint ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 14px;
    height: 14px;
    line-height: 1;
    color: var(--kc-ok-accent);
    flex-shrink: 0;
  }

  /* Match 36px height across kc-btn-secondary (idle) and kc-btn-tonal (burp due) for 0px CLS. */
  .cur-burp-log-btn {
    margin-inline-start: auto;
    min-height: 36px;
    gap: 6px;
    white-space: nowrap;
    flex-shrink: 0;
  }

  .cur-action-error {
    margin-top: 0;
  }

  /* Avoid a dangling trailing separator dot when Target & Burp wrap on 1-col HA Sections cards. */
  @container (max-width: 460px) {
    .cur-jar-target {
      flex-direction: column;
      align-items: flex-end;
      gap: 1px;
      text-align: end;
    }

    .cur-jar-target-sep {
      display: none;
    }
  }

  /* Deterministic stacking below 320px inner width prevents target-row & footer wrap bounces on narrow mobile. */
  @container (max-width: 320px) {
    .cur-drying-sub {
      min-height: calc(2 * 1.38em);
    }

    .cur-jar-metrics {
      flex-direction: column;
      align-items: flex-start;
      gap: 4px;
    }

    .cur-jar-target {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 2px 10px;
      text-align: start;
      margin-inline-start: 0;
    }

    .cur-footer {
      flex-wrap: wrap;
      justify-content: stretch;
    }

    .cur-checks {
      grid-template-columns: 1fr;
    }

    .cur-burp-log-btn {
      width: 100%;
      margin-inline-start: 0;
      justify-content: center;
    }

    .cur-burp-panel-actions {
      justify-content: stretch;
    }

    .cur-burp-panel-actions > button {
      flex: 1 1 auto;
    }
  }

  @media (pointer: coarse) {
    .cur-burp-log-btn,
    .cur-add-jar-btn {
      min-height: 44px;
    }

    .kc-chip.cur-burp-pick-chip {
      min-height: 40px;
    }
  }

  @media (forced-colors: active) {
    .cur-check-chip,
    .cur-cal-chip,
    .cur-cal-due-chip,
    .cur-jar,
    .cur-burp-panel {
      border: 1px solid CanvasText;
    }

    .cur-jar.is-burp-needed {
      border-inline-start-width: 3px;
    }

    .cur-jar-temp-btn {
      border: 1px solid ButtonBorder;
    }

    .cur-eq-track {
      border: 1px solid CanvasText;
    }

    .cur-eq-fill {
      background: Highlight;
    }

    .cur-gauge-burp-tick {
      background: CanvasText;
    }

    .cur-gauge-needle {
      background: Highlight;
      border-color: Canvas;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .cur-burp-panel {
      animation: none;
    }

    .cur-drying-ident,
    .cur-eq-fill,
    .cur-check-chip,
    .cur-jar-rh-btn,
    .cur-jar-temp-btn {
      transition: none;
    }
  }
`;
