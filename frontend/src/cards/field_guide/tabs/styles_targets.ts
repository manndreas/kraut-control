/**
 * Lazy-loaded CSS for the Field Guide Phase & Substrate Targets tab.
 */

import { css } from "lit";

export const TARGETS_TAB_STYLES = css`
  .targets-workspace {
    min-width: 0;
    --tg-primary-border: color-mix(
      in srgb,
      var(--kc-primary-icon, #0d7db0) 86%,
      var(--kc-surface-card, #fff)
    );
    --tg-warn-border: color-mix(
      in srgb,
      var(--kc-warn-accent, #af760c) 90%,
      var(--kc-surface-card, #fff)
    );
  }
  .targets-section {
    min-width: 0;
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--kc-divider);
  }
  .targets-bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px 12px;
    margin-bottom: 8px;
  }
  .targets-sec-head {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    max-width: 100%;
    font-size: var(--kc-font-subhead);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
    --mdc-icon-size: 18px;
  }
  .targets-sec-head ha-icon {
    color: var(--kc-primary-icon);
    flex-shrink: 0;
  }
  .targets-metric-seg .kc-seg-btn,
  .targets-genetics-seg .kc-seg-btn {
    min-width: 24px;
    min-height: 30px;
    font-size: var(--kc-font-xs);
    white-space: nowrap;
  }
  .phase-chart-box {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    margin: 0;
    padding: 10px 12px 9px;
  }
  .phase-chart-head {
    margin-bottom: 2px;
  }
  .phase-chart-box .calc-chart-title,
  .vwc-chart-box .calc-chart-title,
  .phase-chart-box .chart-legend,
  .vwc-chart-box .chart-legend {
    color: var(--kc-text-muted);
  }
  .targets-chart-scroll {
    max-width: 100%;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
  }
  .targets-chart-scroll:focus-visible,
  .targets-table-wrap:focus-visible {
    outline: var(--kc-focus-ring);
    outline-offset: 2px;
    border-radius: var(--kc-radius-s);
  }
  /* Override inline SVG presentation attributes so axis ticks, labels, and the RH cap meet AA contrast. */
  .phase-chart-box .guide-svg-chart text[text-anchor="end"],
  .phase-chart-box .guide-svg-chart text[font-weight="500"] {
    fill: var(--kc-text-muted);
  }
  .phase-chart-box .guide-svg-chart text[font-weight="700"] {
    fill: var(--primary-text-color, #212121);
  }
  .phase-chart-box .guide-svg-chart polyline {
    stroke: var(--error-color, #db4437);
  }
  .targets-table-wrap {
    max-width: 100%;
    margin-top: 2px;
    overscroll-behavior-x: contain;
    scrollbar-width: thin;
  }
  .targets-table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--kc-font-s);
    font-variant-numeric: tabular-nums;
  }
  .targets-table th,
  .targets-table td {
    padding: 8px 5px;
    border-bottom: 1px solid var(--kc-divider);
    text-align: start;
    white-space: nowrap;
    vertical-align: top;
  }
  .targets-table th:first-child,
  .targets-table td:first-child {
    padding-inline-start: 6px;
  }
  .targets-table th:last-child,
  .targets-table td:last-child {
    padding-inline-end: 6px;
  }
  .targets-table th {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
  }
  .targets-table tbody tr:last-child td {
    border-bottom: none;
  }
  /* 1px row height gives percentage-height cells a definite block basis so bottom live chips align across columns. */
  .targets-phase-table tbody tr {
    height: 1px;
  }
  .targets-phase-table td.targets-cell-metric {
    height: 100%;
  }
  .targets-cell-inner {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    height: 100%;
  }
  .targets-name-stack {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 3px;
    min-width: 0;
    max-width: 100%;
    white-space: normal;
  }
  .targets-name {
    font-size: var(--kc-font-m);
    font-weight: 600;
    line-height: 1.25;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }
  .targets-active-pill {
    border-color: var(--tg-primary-border, var(--kc-primary-icon, #0d7db0));
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 13%, var(--kc-surface-card, #fff));
    white-space: nowrap;
  }
  .targets-light-pill {
    display: inline-flex;
    align-items: center;
    padding-block: 3px 1px;
    padding-inline: 7px;
    border-radius: var(--kc-radius-s);
    border: 1px solid var(--kc-divider);
    background: var(--kc-surface-recessed);
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    line-height: 1.2;
    white-space: nowrap;
  }
  .targets-dual-val {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    max-width: 100%;
  }
  .targets-dual-sep {
    display: none;
  }
  .targets-val-primary {
    font-weight: 500;
    line-height: 1.3;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }
  .targets-val-sub {
    font-size: var(--kc-font-xs);
    line-height: 1.25;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .targets-val-tag {
    font-weight: 500;
    color: var(--kc-text-muted);
  }
  .target-live-row {
    min-width: 0;
    max-width: 100%;
    margin-top: auto;
    padding-top: 5px;
  }
  .targets-live-chip {
    min-width: 24px;
    min-height: 24px;
    max-width: 100%;
    text-align: start;
  }
  .targets-akf-note {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    min-width: 0;
    margin-top: 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
    --mdc-icon-size: 15px;
  }
  .targets-akf-note ha-icon {
    flex-shrink: 0;
    margin-top: 1px;
    opacity: 0.85;
  }
  .targets-extra-live {
    margin-top: 10px;
  }
  .targets-extra-tent {
    font-weight: 600;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .targets-extra-item {
    max-width: 100%;
    text-align: start;
  }
  .vwc-chart-box {
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
    margin: 0 0 12px;
    padding: 10px 12px 9px;
  }
  .vwc-chart-box .calc-chart-head {
    flex-wrap: wrap;
    gap: 4px 8px;
  }
  .vwc-axis-unit {
    font-size: var(--kc-font-xs);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    white-space: nowrap;
  }
  .vwc-rows {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin-top: 4px;
  }
  .vwc-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    padding: 5px 8px;
    border-radius: var(--kc-radius-s);
  }
  .vwc-row.is-active {
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 10%, transparent);
  }
  .vwc-row-label {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    text-align: end;
    min-width: 0;
  }
  .vwc-sub-name {
    font-size: var(--kc-font-s);
    font-weight: 500;
    line-height: 1.25;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .vwc-row.is-active .vwc-sub-name {
    font-weight: 700;
    color: var(--primary-text-color);
  }
  .vwc-sub-ranges {
    display: none;
    max-width: 100%;
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    white-space: nowrap;
    overflow-wrap: anywhere;
  }
  /* Lock the 0-100% corridor track and axis to LTR so inline left:% dots and ticks align with SVG x coordinates in RTL locales. */
  .vwc-track-wrap {
    position: relative;
    min-width: 0;
    height: 24px;
    border-radius: var(--kc-radius-s);
    background: var(--kc-surface-recessed);
    direction: ltr;
    overflow: visible;
  }
  .vwc-track-svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .vwc-track-svg rect:first-of-type {
    stroke: color-mix(
      in srgb,
      var(--success-color, #43a047) 72%,
      var(--primary-text-color, #212121)
    );
  }
  .vwc-track-svg rect:last-of-type {
    stroke: var(--kc-warn-accent);
  }
  .vwc-live-dot {
    --vwc-dot-ink: color-mix(
      in srgb,
      var(--dot-color, var(--kc-primary-icon, #0d7db0)) 74%,
      var(--primary-text-color, #212121)
    );
    position: absolute;
    box-sizing: border-box;
    width: 11px;
    height: 11px;
    border-radius: 999px;
    background: var(--vwc-dot-ink);
    border: 2px solid var(--kc-surface-card, #fff);
    box-shadow: 0 0 0 1px var(--vwc-dot-ink);
    transform: translate(-50%, -50%);
  }
  .vwc-axis-row {
    display: grid;
    grid-template-columns: 152px minmax(0, 1fr);
    gap: 12px;
    padding: 3px 8px 0;
  }
  .vwc-axis {
    position: relative;
    min-width: 0;
    min-height: 1.35em;
    font-size: var(--kc-font-xs);
    direction: ltr;
  }
  .vwc-tick {
    position: absolute;
    top: 0;
    transform: translateX(-50%);
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    line-height: 1.25;
    white-space: nowrap;
  }
  .vwc-tick.is-start {
    transform: none;
  }
  .vwc-tick.is-end {
    transform: translateX(-100%);
  }
  .targets-checklist {
    margin-top: 16px;
  }
  .targets-checklist.is-active {
    border-color: var(--tg-primary-border, var(--kc-primary-icon, #0d7db0));
    border-inline-start: 3px solid var(--kc-primary-icon);
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 6%, var(--kc-surface-card, #fff));
  }
  .targets-check-summary {
    box-sizing: border-box;
    min-height: 40px;
  }
  .targets-check-body {
    padding-top: 0;
  }
  .targets-check-note {
    margin: 10px 0 8px;
    font-size: var(--kc-font-xs);
    line-height: var(--kc-lh-normal);
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }
  .targets-check-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .targets-check-item {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    font-size: var(--kc-font-s);
    line-height: var(--kc-lh-normal);
    color: var(--primary-text-color);
  }
  .targets-check-step {
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.67em;
    min-height: 1.67em;
    padding-inline: 0.25em;
    margin-top: 1px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--primary-color, #03a9f4) 14%, var(--kc-surface-card, #fff));
    border: 1px solid var(--tg-primary-border, var(--kc-primary-icon, #0d7db0));
    color: var(--primary-text-color);
    font-size: var(--kc-font-xs);
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .targets-check-text {
    min-width: 0;
    flex: 1;
    overflow-wrap: anywhere;
  }
  .deviations-box {
    box-sizing: border-box;
    max-width: 100%;
    margin-bottom: 14px;
    padding: 10px 12px;
    border-radius: var(--kc-radius-m);
    border: 1px solid var(--tg-warn-border, var(--kc-warn-accent, #af760c));
    border-inline-start: 3px solid var(--kc-warn-accent);
    background: color-mix(in srgb, var(--warning-color, #ffa600) 9%, var(--kc-surface-card, #fff));
    color: var(--primary-text-color);
  }
  .targets-dev-head {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
    font-size: var(--kc-font-s);
    font-weight: 600;
    line-height: var(--kc-lh-tight);
    color: var(--primary-text-color);
    margin-bottom: 8px;
    overflow-wrap: anywhere;
    --mdc-icon-size: 17px;
  }
  .targets-dev-head ha-icon {
    color: var(--kc-warn-accent);
    flex-shrink: 0;
  }
  .deviation-group + .deviation-group {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--kc-divider);
  }
  .deviation-tent {
    font-size: var(--kc-font-xs);
    font-weight: 600;
    color: var(--kc-text-muted);
    margin-bottom: 4px;
    overflow-wrap: anywhere;
  }
  .targets-dev-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
  }
  .targets-dev-item {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 2px 10px;
    min-width: 0;
    padding: 4px 0;
    border-top: 1px solid
      color-mix(in srgb, var(--kc-divider, rgba(127, 127, 127, 0.24)) 75%, transparent);
    font-size: var(--kc-font-s);
    line-height: 1.4;
  }
  .targets-dev-item:first-child {
    border-top: none;
    padding-top: 0;
  }
  .targets-dev-item:last-child {
    padding-bottom: 0;
  }
  .targets-dev-main {
    display: inline-flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 6px;
    min-width: 0;
  }
  .targets-dev-label {
    color: var(--primary-text-color);
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  .targets-dev-val {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--primary-text-color);
    overflow-wrap: anywhere;
  }
  .targets-dev-meta {
    font-size: var(--kc-font-xs);
    font-variant-numeric: tabular-nums;
    color: var(--kc-text-muted);
    overflow-wrap: anywhere;
  }

  @container (max-width: 640px) {
    .targets-table-wrap {
      overflow-x: visible;
    }
    .targets-table,
    .targets-table tbody {
      display: block;
      width: 100%;
    }
    .targets-table thead {
      display: none;
    }
    .targets-phase-table tbody tr {
      height: auto;
    }
    .targets-phase-table td.targets-cell-metric {
      height: auto;
    }
    .targets-cell-inner {
      display: contents;
    }
    .targets-table tbody tr {
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 3px;
      padding: 10px 4px;
      border-bottom: 1px solid var(--kc-divider);
    }
    .targets-table tbody tr:last-child {
      border-bottom: none;
    }
    .targets-table tbody tr.row-active {
      margin: 6px 0;
      padding: 10px;
      border-radius: var(--kc-radius-m);
      border: 1px solid var(--tg-primary-border, var(--kc-primary-icon, #0d7db0));
      background: color-mix(in srgb, var(--primary-color, #03a9f4) 9%, var(--kc-surface-card, #fff));
    }
    .targets-table td {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      padding: 0;
      border-bottom: none;
      white-space: normal;
      min-width: 0;
    }
    /* Match desktop :first-child/:last-child specificity so stacked card rows stay flush. */
    .targets-table td:first-child,
    .targets-table td:last-child {
      padding-inline: 0;
    }
    .targets-table td.is-empty {
      display: none;
    }
    .targets-active-pill {
      white-space: normal;
      overflow-wrap: anywhere;
      text-align: center;
    }
    .targets-phase-table td.targets-cell-name {
      padding-inline-end: 5.5em;
      margin-bottom: 4px;
    }
    .targets-phase-table td.targets-cell-light {
      position: absolute;
      top: 10px;
      inset-inline-end: 4px;
    }
    .targets-phase-table tbody tr.row-active td.targets-cell-light {
      top: 10px;
      inset-inline-end: 10px;
    }
    .targets-sub-table td.targets-cell-name {
      margin-bottom: 4px;
    }
    .targets-table td.targets-cell-metric {
      flex-direction: row;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 3px 8px;
      padding: 2px 0;
    }
    .targets-table td.targets-cell-metric::before {
      content: attr(data-label);
      margin-inline-end: auto;
      max-width: 100%;
      font-size: var(--kc-font-xs);
      font-weight: 500;
      color: var(--kc-text-muted);
      line-height: 1.3;
      overflow-wrap: anywhere;
    }
    .targets-dual-val {
      flex-direction: row;
      align-items: baseline;
      flex-wrap: wrap;
      justify-content: flex-end;
      gap: 0 4px;
    }
    .targets-dual-sep {
      display: inline;
      color: var(--kc-text-muted);
      font-size: var(--kc-font-xs);
    }
    .targets-mobile-hide-tag {
      display: none;
    }
    .targets-val-sub {
      font-size: var(--kc-font-s);
      font-weight: 500;
      color: var(--primary-text-color);
      line-height: 1.3;
    }
    .target-live-row {
      margin-top: 0;
      padding-top: 0;
    }
    .targets-live-chip {
      white-space: normal;
      flex-wrap: wrap;
      overflow-wrap: anywhere;
      max-width: 100%;
    }
  }

  @container (max-width: 520px) {
    .targets-metric-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-genetics-seg {
      width: 100%;
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 2px;
    }
    .targets-metric-seg .kc-seg-btn,
    .targets-genetics-seg .kc-seg-btn {
      min-width: 0;
      padding-inline: 6px;
      text-align: center;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.2;
    }
    .targets-chart-scroll .guide-svg-chart {
      min-width: 500px;
    }
    .vwc-row {
      grid-template-columns: minmax(0, 1fr);
      gap: 4px;
      padding: 6px;
    }
    .vwc-row-label {
      flex-direction: row;
      align-items: baseline;
      justify-content: space-between;
      flex-wrap: wrap;
      text-align: start;
      gap: 2px 8px;
    }
    .vwc-sub-ranges {
      display: inline;
      white-space: normal;
    }
    .vwc-axis-row {
      grid-template-columns: minmax(0, 1fr);
      padding: 4px 6px 0;
    }
    .vwc-axis-spacer {
      display: none;
    }
  }

  @container (max-width: 340px) {
    .targets-metric-seg {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }

  @container (max-width: 280px) {
    .targets-genetics-seg {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  @media (forced-colors: active) {
    .targets-metric-seg .kc-seg-btn.is-active,
    .targets-genetics-seg .kc-seg-btn.is-active {
      border-color: Highlight;
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .targets-chart-scroll:focus-visible,
    .targets-table-wrap:focus-visible,
    .targets-check-summary:focus-visible {
      outline: 2px solid Highlight;
    }
    .phase-chart-box .guide-svg-chart line,
    .vwc-track-svg line {
      stroke: GrayText;
    }
    .phase-chart-box .guide-svg-chart text {
      fill: CanvasText;
    }
    .phase-chart-box .guide-svg-chart polyline {
      stroke: Highlight;
    }
    .phase-chart-box .guide-svg-chart rect[data-active-phase-col="true"] {
      fill: Highlight;
      fill-opacity: 0.22;
      stroke: Highlight;
      stroke-width: 1;
    }
    .phase-chart-box .guide-svg-chart > rect:not([data-active-phase-col]) {
      fill: Canvas;
      stroke: CanvasText;
      stroke-width: 1.4;
    }
    .phase-chart-box .guide-svg-chart polygon {
      fill: Highlight;
      fill-opacity: 0.18;
    }
    .phase-chart-box .guide-svg-chart g rect {
      fill: Canvas;
      fill-opacity: 1;
      stroke: CanvasText;
      stroke-width: 1;
    }
    .phase-chart-box .guide-svg-chart g circle {
      fill: Canvas;
      stroke: Highlight;
    }
    .phase-chart-box .guide-svg-chart g circle:last-of-type {
      fill: Highlight;
      stroke: none;
    }
    .targets-table tbody tr.row-active {
      border-color: Highlight;
      outline: 2px solid Highlight;
      outline-offset: -2px;
    }
    .targets-active-pill,
    .targets-check-step {
      border-color: Highlight;
    }
    .targets-light-pill,
    .vwc-track-wrap {
      border: 1px solid CanvasText;
    }
    .vwc-row.is-active {
      outline: 2px solid Highlight;
      outline-offset: -1px;
    }
    .vwc-track-svg rect:first-of-type {
      fill: Highlight;
      stroke: Highlight;
    }
    .vwc-track-svg rect:last-of-type {
      fill: Canvas;
      stroke: CanvasText;
      stroke-width: 1.5;
    }
    .vwc-live-dot {
      background: Highlight;
      border-color: Canvas;
      outline: 1px solid CanvasText;
    }
    .targets-checklist.is-active,
    .deviations-box {
      border-color: CanvasText;
      border-inline-start-color: Highlight;
    }
  }
`;
