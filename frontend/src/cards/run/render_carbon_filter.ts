/**
 * Carbon filter (AKF) wear bar, humidity-acceleration readout, and reset
 * confirmation block renderers for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { formatDashSep } from "../../shared/format.ts";
import type { RunCarbonFilterPayload, RunOverviewPayload } from "../../types.ts";
import {
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  formatDecimal,
  formatHours,
  formatPercent,
  type RunTone,
  statusToneIcon,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

export interface RenderCarbonFilterContext {
  data?: RunOverviewPayload;
  akf: RunCarbonFilterPayload;
  lang: string;
  hasTargetEntity: boolean;
  isConfirmingReset: boolean;
  busy: boolean;
  t: RunTranslate;
  onRequestReset: () => void;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  actionErrorTpl: TemplateResult | typeof nothing;
  confirmBarTpl: TemplateResult | typeof nothing;
}

export interface RenderCompactCarbonFilterContext {
  akf: RunCarbonFilterPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  onOpenNav?: (() => void) | null;
  navTooltip?: string | null;
}

interface CarbonFilterViewModel {
  readonly tone: RunTone;
  readonly toneIcon: string;
  readonly barWidthPct: string;
  readonly hasWear: boolean;
  readonly displayPctText: string;
  readonly ariaValueNow: number;
  readonly ariaValueText: string | typeof nothing;
  readonly canReset: boolean;
  readonly maxText: string;
  readonly heading: string;
  readonly cleanHeading: string | null;
  readonly statusLabel: string;
  readonly progressText: string;
  readonly ariaProgress: string | typeof nothing;
  readonly entityId: string | null;
}

function _optText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function _optAttr(value: string | null | undefined): string | typeof nothing {
  return _optText(value) ?? nothing;
}

function _nonNegativeFinite(value: number | null | undefined): number | null {
  // Adding 0 normalizes -0 to +0 so downstream comparisons and formatters stay sign-clean.
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value + 0 : null;
}

function _positiveFinite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Clamp carbon-filter wear percentage to `[0, 100]` without `-0`, failing closed
 * to `0` on non-finite or non-positive inputs to match `akfDisplayPercent()`.
 */
export function clampCarbonFilterBarPercent(wearPct: number | null | undefined): number {
  if (typeof wearPct !== "number" || !Number.isFinite(wearPct) || wearPct <= 0) {
    return 0;
  }
  return Math.min(100, wearPct);
}

function _composeDisambiguatedLabel(
  visibleText: string,
  contextLabel: string | null,
  lang: string,
): string | typeof nothing {
  const cleanVisible = _optText(visibleText);
  if (!cleanVisible || !contextLabel) return nothing;
  // Prefix with the exact visible label so WCAG 2.5.3 Label in Name holds for voice control.
  return `${cleanVisible}${formatDashSep(lang)}${contextLabel}`;
}

function _buildCarbonFilterViewModel(
  akf: RunCarbonFilterPayload,
  lang: string,
  t: RunTranslate,
): CarbonFilterViewModel {
  const tone = akfTone(akf.status, akf.severity);
  const barPct = clampCarbonFilterBarPercent(akf.wear_pct);
  const displayPct = akfDisplayPercent(akf.wear_pct);
  const displayPctText = formatPercent(displayPct, 0, lang);
  const wearHours = _nonNegativeFinite(akf.wear_hours);
  const maxHours = _positiveFinite(akf.max_hours);
  const usedText = formatHours(wearHours ?? Number.NaN, lang);
  const maxText = formatHours(maxHours ?? Number.NaN, lang);
  const heading = t("akf_heading");
  const statusLabel = t(akfStatusLabelKey(akf.status));
  const progressText = t("akf_progress", { used: usedText, max: maxText });
  // Align aria-valuenow with the floored display % so assistive tech never crosses
  // 80%/95%/100% status thresholds early; convey >100% overflow via aria-valuetext.
  const ariaValueNow = Math.min(100, displayPct);
  const ariaValueText = displayPct > 100 ? displayPctText : nothing;
  const ariaProgress = _optAttr(
    t("akf_aria_progress", {
      used: usedText,
      max: maxText,
      pct: displayPct,
    }),
  );

  return {
    tone,
    toneIcon: statusToneIcon(tone),
    barWidthPct: `${barPct.toFixed(1)}%`,
    hasWear: barPct > 0,
    displayPctText,
    ariaValueNow,
    ariaValueText,
    canReset: wearHours !== null && wearHours > 0,
    maxText,
    heading,
    cleanHeading: _optText(heading),
    statusLabel,
    progressText,
    ariaProgress,
    entityId: _optText(akf.entity_id),
  };
}

export function renderCarbonFilterBlock(ctx: RenderCarbonFilterContext): TemplateResult {
  const {
    akf,
    lang,
    hasTargetEntity,
    isConfirmingReset,
    busy,
    t,
    onRequestReset,
    onOpenMoreInfo,
    actionErrorTpl,
    confirmBarTpl,
  } = ctx;

  const view = _buildCarbonFilterViewModel(akf, lang, t);
  const multiplier = _positiveFinite(akf.current_multiplier);
  const canopyRh = _nonNegativeFinite(akf.canopy_rh_pct);
  const multiplierHint =
    multiplier !== null && multiplier > 1.05 && canopyRh !== null && canopyRh <= 100
      ? _optText(
          t("akf_multiplier_hint", {
            mult: formatDecimal(multiplier, 1, lang),
            rh: formatPercent(canopyRh, 0, lang),
          }),
        )
      : null;

  const resetLabel = t("akf_reset_btn");
  const resetAriaLabel = _composeDisambiguatedLabel(resetLabel, view.cleanHeading, lang);
  const resetBtnClass = `${akf.status === "replace" ? "kc-btn-tonal" : "kc-btn-secondary"} run-compact-btn run-akf-reset-btn${isConfirmingReset ? " is-confirming" : ""}`;
  const hoursAriaLabel = _composeDisambiguatedLabel(view.progressText, view.cleanHeading, lang);
  const entityId = view.entityId;

  return html`
    <div class="run-section" data-akf-block="true" data-run-section="akf">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
          <span>${view.heading}</span>
          <kc-tooltip
            label=${t("akf_tooltip_label")}
            text=${t("akf_tooltip", { max: view.maxText })}
          ></kc-tooltip>
        </span>
        ${
          hasTargetEntity
            ? html`
                <button
                  type="button"
                  class=${resetBtnClass}
                  data-lifecycle-action="reset_akf"
                  aria-label=${resetAriaLabel}
                  aria-expanded=${isConfirmingReset ? "true" : "false"}
                  aria-busy=${busy && isConfirmingReset ? "true" : nothing}
                  ?disabled=${!view.canReset || busy}
                  @click=${onRequestReset}
                >
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${resetLabel}</span>
                </button>
              `
            : nothing
        }
      </div>

      <div class="run-akf-bar-row">
        <div
          class="run-akf-track"
          role="progressbar"
          aria-label=${view.ariaProgress}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${view.ariaValueNow}
          aria-valuetext=${view.ariaValueText}
        >
          <div
            class="run-akf-fill is-${view.tone}${view.hasWear ? " has-wear" : ""}"
            style="width: ${view.barWidthPct}"
          ></div>
        </div>
        ${
          entityId !== null
            ? html`
                <button
                  type="button"
                  class="run-akf-hours-btn kc-tabular"
                  aria-label=${hoursAriaLabel}
                  title=${_optAttr(t("open_details"))}
                  @click=${() => onOpenMoreInfo(entityId)}
                >
                  <span>${view.progressText}</span>
                  <ha-icon
                    class="kc-drill-icon run-open-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              `
            : html`
                <span class="run-akf-hours-static kc-tabular">
                  ${view.progressText}
                </span>
              `
        }
      </div>

      <div class="run-akf-meta">
        <span class="run-akf-status kc-tabular">
          <ha-icon
            class="run-status-icon is-${view.tone}"
            icon=${view.toneIcon}
            aria-hidden="true"
          ></ha-icon>
          <span>${view.statusLabel} · ${view.displayPctText}</span>
        </span>
        ${
          multiplierHint !== null
            ? html`
                <span class="run-akf-mult kc-tabular">
                  <ha-icon icon="mdi:water-alert-outline" aria-hidden="true"></ha-icon>
                  <span>${multiplierHint}</span>
                </span>
              `
            : nothing
        }
      </div>

      ${actionErrorTpl}
      ${confirmBarTpl}
    </div>
  `;
}

/** Render a slim read-only AKF progress row for compact cockpit mode (no reset control). */
export function renderCompactCarbonFilterRow(
  ctx: RenderCompactCarbonFilterContext,
): TemplateResult {
  const { akf, lang, t, onOpenMoreInfo, onOpenNav, navTooltip } = ctx;
  const view = _buildCarbonFilterViewModel(akf, lang, t);
  const navHandler = typeof onOpenNav === "function" ? onOpenNav : null;
  const entityId = view.entityId;
  const usesNav = navHandler !== null;
  const onCompactClick = navHandler
    ? () => navHandler()
    : entityId !== null
      ? () => onOpenMoreInfo(entityId)
      : null;
  const interactive = onCompactClick !== null;

  const fillTpl = html`
    <span
      class="run-akf-fill is-${view.tone}${view.hasWear ? " has-wear" : ""}"
      style="width: ${view.barWidthPct}"
    ></span>
  `;

  // Per WAI-ARIA 1.2 (button children are presentational), never nest role="progressbar"
  // inside <button>; attach progressbar semantics only on the static <div> branch.
  const trackTpl = interactive
    ? html`
        <span class="run-akf-track is-compact" aria-hidden="true">
          ${fillTpl}
        </span>
      `
    : html`
        <span
          class="run-akf-track is-compact"
          role="progressbar"
          aria-label=${view.ariaProgress}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${view.ariaValueNow}
          aria-valuetext=${view.ariaValueText}
        >
          ${fillTpl}
        </span>
      `;

  const inner = html`
    <span class="run-teaser-top">
      <span class="run-teaser-title">
        <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
        <span>${view.heading}</span>
      </span>
      <span class="run-teaser-end">
        <span class="run-compact-akf-stat kc-tabular">
          <ha-icon
            class="run-status-icon is-${view.tone}"
            icon=${view.toneIcon}
            aria-hidden="true"
          ></ha-icon>
          <span>${view.statusLabel} · ${view.displayPctText}</span>
        </span>
        ${
          interactive
            ? html`<ha-icon
                class="kc-drill-icon"
                icon=${usesNav ? "mdi:chevron-right" : "mdi:open-in-new"}
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </span>
    </span>
    ${trackTpl}
    <span class="run-teaser-meta kc-tabular">
      <span>${view.progressText}</span>
    </span>
  `;

  if (onCompactClick !== null) {
    const buttonTitle = usesNav
      ? (_optText(navTooltip) ?? _optText(t("compact_open_journal")))
      : _optText(t("open_details"));
    return html`
      <button
        type="button"
        class="kc-divider-item run-teaser-btn"
        data-compact-akf="true"
        title=${buttonTitle ?? nothing}
        @click=${onCompactClick}
      >
        ${inner}
      </button>
    `;
  }

  return html`
    <div class="kc-divider-item run-teaser-btn is-static" data-compact-akf="true">
      ${inner}
    </div>
  `;
}
