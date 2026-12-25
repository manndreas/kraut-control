/**
 * Carbon filter (AKF) wear bar & reset confirmation block renderer for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { RunCarbonFilterPayload, RunOverviewPayload } from "../../types.ts";
import {
  akfDisplayPercent,
  akfStatusLabelKey,
  akfTone,
  formatDecimal,
  formatHours,
  formatPercent,
  statusToneIcon,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

interface RenderCarbonFilterContext {
  data: RunOverviewPayload;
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

  const tone = akfTone(akf.status, akf.severity);
  const barPct = Math.max(0, Math.min(100, akf.wear_pct));
  const displayPct = akfDisplayPercent(akf.wear_pct);
  const usedStr = formatHours(akf.wear_hours, lang);
  const maxStr = formatHours(akf.max_hours, lang);
  const statusLabel = t(akfStatusLabelKey(akf.status));
  const ariaProgress = t("akf_aria_progress", {
    used: usedStr,
    max: maxStr,
    pct: displayPct,
  });
  const showMultiplier = akf.current_multiplier > 1.05 && akf.canopy_rh_pct !== null;
  const resetBtnClass =
    akf.status === "replace"
      ? `kc-btn-tonal run-compact-btn run-akf-reset-btn ${isConfirmingReset ? "is-confirming" : ""}`
      : `kc-btn-secondary run-compact-btn run-akf-reset-btn ${isConfirmingReset ? "is-confirming" : ""}`;

  return html`
    <div class="run-section" data-akf-block="true" data-run-section="akf">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
          <span>${t("akf_heading")}</span>
          <kc-tooltip
            label=${t("akf_tooltip_label")}
            text=${t("akf_tooltip", { max: maxStr })}
          ></kc-tooltip>
        </span>
        ${
          hasTargetEntity
            ? html`
                <button
                  type="button"
                  class=${resetBtnClass}
                  data-lifecycle-action="reset_akf"
                  aria-expanded=${isConfirmingReset ? "true" : "false"}
                  ?disabled=${akf.wear_hours <= 0 || busy}
                  @click=${onRequestReset}
                >
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${t("akf_reset_btn")}</span>
                </button>
              `
            : nothing
        }
      </div>

      <div class="run-akf-bar-row">
        <div
          class="run-akf-track"
          role="progressbar"
          aria-label=${ariaProgress}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${Math.min(100, Math.round(barPct))}
        >
          <div
            class="run-akf-fill is-${tone} ${barPct > 0 ? "has-wear" : ""}"
            style="width: ${barPct.toFixed(1)}%"
          ></div>
        </div>
        ${
          akf.entity_id
            ? html`
                <button
                  type="button"
                  class="run-akf-hours-btn kc-tabular"
                  title=${t("open_details")}
                  @click=${() => onOpenMoreInfo(akf.entity_id)}
                >
                  <span>${t("akf_progress", { used: usedStr, max: maxStr })}</span>
                  <ha-icon
                    class="kc-drill-icon run-open-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon>
                </button>
              `
            : html`
                <span class="run-akf-hours-static kc-tabular">
                  ${t("akf_progress", { used: usedStr, max: maxStr })}
                </span>
              `
        }
      </div>

      <div class="run-akf-meta">
        <span class="run-akf-status kc-tabular">
          <ha-icon
            class="run-status-icon is-${tone}"
            icon=${statusToneIcon(tone)}
            aria-hidden="true"
          ></ha-icon>
          <span>${statusLabel} · ${formatPercent(displayPct, 0, lang)}</span>
        </span>
        ${
          showMultiplier
            ? html`
                <span class="run-akf-mult kc-tabular">
                  <ha-icon icon="mdi:water-alert-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${t("akf_multiplier_hint", {
                      mult: formatDecimal(akf.current_multiplier, 1, lang),
                      rh: formatPercent(akf.canopy_rh_pct!, 0, lang),
                    })}
                  </span>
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

interface RenderCompactCarbonFilterContext {
  akf: RunCarbonFilterPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  onOpenNav?: (() => void) | null;
  navTooltip?: string;
}

/** Render a slim read-only AKF progress row for compact cockpit mode (no reset control). */
export function renderCompactCarbonFilterRow(
  ctx: RenderCompactCarbonFilterContext,
): TemplateResult {
  const { akf, lang, t, onOpenMoreInfo, onOpenNav, navTooltip } = ctx;
  const tone = akfTone(akf.status, akf.severity);
  const barPct = Math.max(0, Math.min(100, akf.wear_pct));
  const displayPct = akfDisplayPercent(akf.wear_pct);
  const usedStr = formatHours(akf.wear_hours, lang);
  const maxStr = formatHours(akf.max_hours, lang);
  const statusLabel = t(akfStatusLabelKey(akf.status));
  const ariaProgress = t("akf_aria_progress", {
    used: usedStr,
    max: maxStr,
    pct: displayPct,
  });
  const usesNav = Boolean(onOpenNav);
  const usesMoreInfo = !usesNav && Boolean(akf.entity_id);
  const interactive = usesNav || usesMoreInfo;

  // Per WAI-ARIA 1.2 (button children are presentational), never nest role="progressbar"
  // inside <button>; attach progressbar semantics only on the static <div> branch.
  const trackTpl = interactive
    ? html`
        <span class="run-akf-track is-compact" aria-hidden="true">
          <span
            class="run-akf-fill is-${tone} ${barPct > 0 ? "has-wear" : ""}"
            style="width: ${barPct.toFixed(1)}%"
          ></span>
        </span>
      `
    : html`
        <span
          class="run-akf-track is-compact"
          role="progressbar"
          aria-label=${ariaProgress}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuenow=${Math.min(100, Math.round(barPct))}
        >
          <span
            class="run-akf-fill is-${tone} ${barPct > 0 ? "has-wear" : ""}"
            style="width: ${barPct.toFixed(1)}%"
          ></span>
        </span>
      `;

  const inner = html`
    <span class="run-teaser-top">
      <span class="run-teaser-title">
        <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
        <span>${t("akf_heading")}</span>
      </span>
      <span class="run-teaser-end">
        <span class="run-compact-akf-stat kc-tabular">
          <ha-icon
            class="run-status-icon is-${tone}"
            icon=${statusToneIcon(tone)}
            aria-hidden="true"
          ></ha-icon>
          <span>${statusLabel} · ${formatPercent(displayPct, 0, lang)}</span>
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
      <span>${t("akf_progress", { used: usedStr, max: maxStr })}</span>
    </span>
  `;

  if (interactive) {
    return html`
      <button
        type="button"
        class="kc-divider-item run-teaser-btn"
        data-compact-akf="true"
        title=${usesNav ? (navTooltip ?? t("compact_open_journal")) : t("open_details")}
        @click=${() => (usesNav ? onOpenNav!() : onOpenMoreInfo(akf.entity_id))}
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
