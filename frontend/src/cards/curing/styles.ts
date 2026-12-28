/**
 * Styles for `custom:kraut-control-curing-card`.
 *
 * Follows `docs/dev/UI_STYLE_GUIDE.md` (`KC_TOKENS`, `KC_CARD_CHROME_STYLES`,
 * `KC_BUTTON_STYLES`, `KC_ALERT_STYLES`, MDI-only icons, WCAG 2.1 AA contrast
 * in Light & Dark themes, `>= 12px` typography floor, `>= 24px` touch targets,
 * RTL logical layout, `prefers-reduced-motion`, `forced-colors`, and
 * zero-overflow responsiveness down to `360px`).
 */

import { css } from "lit";

export const CURING_CARD_STYLES = css`
  /* Keep secondary inline drill-down cues visible at rest (UI_STYLE_GUIDE §4) so touch users see clickability. */
  .cur-status-pill ha-icon.cur-drill-icon,
  .cur-jar-temp-btn ha-icon.cur-drill-icon {
    color: var(--kc-text-muted);
    opacity: 0.78;
    margin-inline-start: -1px;
  }

  .cur-status-pill:hover:not(:disabled) ha-icon.cur-drill-icon,
  .cur-status-pill:focus-visible ha-icon.cur-drill-icon,
  .cur-jar-temp-btn:hover:not(:disabled) ha-icon.cur-drill-icon,
  .cur-jar-temp-btn:focus-visible ha-icon.cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .cur-title-row {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
  }

  .cur-title-row kc-tooltip {
    --kc-tip-size: 16px;
    --kc-tip-font-size: 10px;
    --kc-tip-gap: 0px;
    --kc-tip-offset-y: -0.5px;
  }

  /* ── Top-First Burp Alert Banner ───────────────────────────────────────── */
  .cur-burp-banner {
    margin-top: 0;
    align-items: center;
    justify-content: flex-start;
  }

  .cur-burp-banner ha-icon {
    --mdc-icon-size: 18px;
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
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .cur-drying-ident:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-drying-ident:hover:not(:disabled) .cur-drill-icon,
  .cur-drying-ident:focus-visible .cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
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
    color: var(--secondary-text-color);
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
    color: var(--secondary-text-color);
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
    border-radius: var(--kc-radius-pill);
    background: var(--kc-surface-recessed);
    box-shadow: inset 0 0 0 1px var(--kc-divider);
    overflow: hidden;
  }

  .cur-eq-fill {
    height: 100%;
    border-radius: var(--kc-radius-pill);
    background: color-mix(
      in srgb,
      var(--info-color, #0ea5e9) 76%,
      var(--primary-text-color, #212121)
    );
    transition: width 0.25s ease;
  }

  .cur-eq-fill.has-progress {
    min-width: 3px;
  }

  .cur-eq-fill.is-ok {
    background: color-mix(
      in srgb,
      var(--success-color, #10b981) 74%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-eq-fill.is-warn {
    background: var(--kc-warn-accent);
  }

  .cur-eq-fill.is-muted {
    background: var(--kc-text-muted);
  }

  .cur-eq-hours {
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    min-width: 66px;
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--secondary-text-color);
    white-space: nowrap;
    flex-shrink: 0;
  }

  /* Keep >= 4.5:1 AA contrast in Light & Dark themes by pairing primary text with a darkened green icon. */
  .cur-eq-hours.is-ok {
    color: var(--primary-text-color);
    --mdc-icon-size: 15px;
  }

  .cur-eq-hours.is-ok ha-icon {
    color: color-mix(
      in srgb,
      var(--success-color, #10b981) 62%,
      var(--primary-text-color, #212121)
    );
    flex-shrink: 0;
  }

  /* ── 60/60 Target Check Chips ──────────────────────────────────────────── */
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
    padding: 6px 10px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    text-align: start;
    cursor: pointer;
    transition: background-color 0.15s ease, border-color 0.15s ease;
  }

  .cur-check-chip:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    border-color: var(--kc-primary-icon);
  }

  .cur-check-chip:disabled {
    cursor: default;
  }

  .cur-check-chip.is-ok {
    border-color: color-mix(in srgb, var(--success-color, #10b981) 36%, transparent);
    background: color-mix(in srgb, var(--success-color, #10b981) 9%, transparent);
  }

  .cur-check-chip.is-low {
    border-color: color-mix(in srgb, var(--info-color, #3b82f6) 40%, transparent);
    background: color-mix(in srgb, var(--info-color, #3b82f6) 10%, transparent);
  }

  .cur-check-chip.is-high {
    border-color: color-mix(in srgb, var(--warning-color, #f59e0b) 44%, transparent);
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 11%, transparent);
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
    color: var(--kc-text-muted);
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
    color: var(--kc-text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .cur-check-icon {
    --mdc-icon-size: 16px;
    flex-shrink: 0;
    color: var(--kc-text-muted);
  }

  .cur-check-chip.is-ok .cur-check-icon {
    color: color-mix(
      in srgb,
      var(--success-color, #10b981) 62%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-check-chip.is-low .cur-check-icon {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color, #212121));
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
    color: var(--secondary-text-color);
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
    color: var(--secondary-text-color);
    overflow-wrap: anywhere;
  }

  .cur-add-jar-btn {
    flex-shrink: 0;
  }

  .cur-add-jar-btn .kc-drill-icon {
    color: currentColor;
  }

  /* ── Curing Container Rows ─────────────────────────────────────────────── */
  .cur-jars {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  /* Identical padding & zero vertical margin across normal and burp-needed states prevent RH-threshold CLS. */
  .cur-jar {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
    padding: 10px 8px;
    margin-inline: -8px;
    border-radius: var(--kc-radius-s);
    border-top: 1px solid var(--kc-divider);
  }

  .cur-jar:first-child {
    border-top: none;
    padding-top: 6px;
  }

  .cur-jar:last-child {
    padding-bottom: 6px;
  }

  .cur-jar.is-burp-needed {
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 8%, transparent);
    border-top-color: transparent;
  }

  .cur-jar.is-burp-needed + .cur-jar {
    border-top-color: transparent;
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
    --mdc-icon-size: 18px;
    flex-shrink: 0;
    color: var(--kc-text-muted);
  }

  .cur-jar-icon.is-error {
    color: var(--error-color, #e53935);
  }

  .cur-jar-icon.is-ok {
    color: color-mix(
      in srgb,
      var(--success-color, #10b981) 62%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-jar-icon.is-warn {
    color: var(--kc-warn-accent);
  }

  .cur-jar-icon.is-info {
    color: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color, #212121));
  }

  .cur-jar-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Pill text stays in --primary-text-color for > 10:1 WCAG AA contrast (tints & optical block padding from KC_CHIP_STYLES). */
  .cur-status-pill {
    gap: 4px;
    min-height: 28px;
    padding-inline: 10px;
    white-space: nowrap;
    flex-shrink: 0;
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
    transition: background-color 0.15s ease, color 0.15s ease;
  }

  .cur-jar-rh-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
  }

  .cur-jar-rh-btn:hover:not(:disabled) .cur-drill-icon,
  .cur-jar-rh-btn:focus-visible .cur-drill-icon {
    opacity: 1;
    color: var(--kc-primary-icon);
  }

  .cur-jar-rh-btn:disabled {
    cursor: default;
  }

  /* 55% error mix ensures >= 6.2:1 Dark and >= 7.4:1 Light WCAG AA contrast. */
  .cur-jar-rh-btn.is-error {
    color: color-mix(in srgb, var(--error-color, #e53935) 55%, var(--primary-text-color, #212121));
  }

  .cur-jar-rh-btn.is-muted {
    color: var(--kc-text-muted);
  }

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
    /* +1px top / -1px bottom optical offset matches .kc-chip Roboto cap-height centering. */
    padding: 4px 10px 2px;
    border-radius: var(--kc-radius-pill);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font: inherit;
    font-size: var(--kc-font-xs);
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    --mdc-icon-size: 14px;
    transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
  }

  .cur-jar-temp-btn ha-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--mdc-icon-size, 14px);
    height: var(--mdc-icon-size, 14px);
    line-height: 1;
    transform: translateY(-1px);
    flex-shrink: 0;
  }

  .cur-jar-temp-btn ha-icon:not(.cur-drill-icon) {
    color: var(--kc-text-muted);
  }

  .cur-jar-temp-btn.is-unavailable {
    color: var(--kc-text-muted);
    border-style: dashed;
  }

  .cur-jar-temp-btn:hover:not(:disabled) {
    background: var(--kc-hover-bg);
    border-color: var(--kc-primary-icon);
  }

  .cur-jar-temp-btn:disabled {
    cursor: default;
  }

  .cur-jar-target {
    display: inline-flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 4px;
    font-size: var(--kc-font-xs);
    color: var(--kc-text-muted);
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
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 20%, transparent);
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
    background: var(--kc-text-muted);
  }

  /* Deepen mixes so needles clear >= 3:1 even directly over tinted optimal/danger/too-dry gauge zones. */
  .cur-gauge-needle.is-ok {
    background: color-mix(
      in srgb,
      var(--success-color, #10b981) 62%,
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
      var(--warning-color, #f59e0b) 52%,
      var(--primary-text-color, #212121)
    );
  }

  .cur-gauge-needle.is-info {
    background: color-mix(in srgb, var(--info-color, #3b82f6) 66%, var(--primary-text-color, #212121));
  }

  /* Flat unbordered legend row documenting every color drawn in the RH bullet gauge. */
  .cur-gauge-legend {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 12px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
    font-size: var(--kc-font-xs);
    line-height: 1.3;
    color: var(--secondary-text-color);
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
    background: color-mix(in srgb, var(--warning-color, #f59e0b) 38%, transparent);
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
    color: var(--kc-text-muted);
  }

  .cur-jar-meta ha-icon {
    --mdc-icon-size: 14px;
    flex-shrink: 0;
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
    --mdc-icon-size: 15px;
    color: var(--kc-warn-accent);
    flex-shrink: 0;
    margin-top: 1px;
  }

  /* ── Inline Burp Selection & Confirmation Panel ────────────────────────── */
  .cur-burp-panel {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid
      color-mix(
        in srgb,
        var(--primary-color, #03a9f4) 38%,
        var(--kc-divider, rgba(127, 127, 127, 0.24))
      );
    background: var(--kc-surface-recessed);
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
    border-color: var(--kc-border-strong);
    background: var(--kc-surface-card);
    --mdc-icon-size: 15px;
  }

  .kc-chip.cur-burp-pick-chip > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .kc-chip.cur-burp-pick-chip:hover:not(:disabled) {
    border-color: var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 8%, var(--kc-surface-card, #fff));
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"] {
    border-color: var(--kc-primary-icon);
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"]:hover:not(:disabled) {
    border-color: var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 20%, var(--kc-surface-card, #fff));
  }

  .kc-chip.cur-burp-pick-chip[aria-pressed="true"] ha-icon {
    color: var(--kc-primary-icon);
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
    color: var(--kc-text-muted);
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
    color: var(--secondary-text-color);
    --mdc-icon-size: 14px;
  }

  .cur-footer-hint > span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .cur-footer-hint ha-icon {
    color: color-mix(
      in srgb,
      var(--success-color, #10b981) 62%,
      var(--primary-text-color, #212121)
    );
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

  /* Deterministic stacking below 320px inner width prevents target-row & footer wrap bounces on narrow mobile while keeping 3-col desktop single-row. */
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

  @media (forced-colors: active) {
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
    .cur-drying-ident,
    .cur-eq-fill,
    .cur-check-chip,
    .cur-jar-rh-btn,
    .cur-jar-temp-btn {
      transition: none;
    }
  }
`;
