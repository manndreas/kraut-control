/**
 * Guarded lifecycle actions, contextual confirm bar, scoped action error
 * banner, and loading skeleton renderers for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { RunOverviewPayload } from "../../types.ts";
import {
  akfDisplayPercent,
  formatPercent,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  phaseIcon,
  type RunConfirmAction,
  resolveStabilityPresentation,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

export type RunActionScope = "akf" | "lifecycle" | "plan" | "shift" | "harvest";

export interface ScopedActionError {
  scope: RunActionScope;
  message: string;
}

export function renderActionErrorBanner(
  error: ScopedActionError | null,
  scope: RunActionScope,
  dismissLabel: string,
  onDismiss: () => void,
): TemplateResult | typeof nothing {
  if (!error || error.scope !== scope) return nothing;
  return html`
    <div class="kc-alert is-error run-action-error" role="alert" data-action-error-scope=${scope}>
      <span>${error.message}</span>
      <button
        type="button"
        class="kc-alert-dismiss"
        data-dismiss-action-error="true"
        aria-label=${dismissLabel}
        @click=${onDismiss}
      >
        <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
      </button>
    </div>
  `;
}

export interface RenderConfirmBarContext {
  data: RunOverviewPayload;
  fallbackGrowbox?: string;
  scope: "akf" | "lifecycle" | "plan" | "shift";
  pendingAction: RunConfirmAction | null;
  busyAction: RunConfirmAction | null;
  t: RunTranslate;
  onCancel: () => void;
  onConfirm: (action: RunConfirmAction) => void;
}

export function renderRunConfirmBar(ctx: RenderConfirmBarContext): TemplateResult | typeof nothing {
  const { data, fallbackGrowbox, scope, pendingAction, busyAction, t, onCancel, onConfirm } = ctx;
  if (!pendingAction) return nothing;
  if (scope === "akf" && pendingAction !== "reset_akf") return nothing;
  if (scope === "plan" && pendingAction !== "reset_plan") return nothing;
  if (scope === "shift" && pendingAction !== "cancel_shift") return nothing;
  if (
    scope === "lifecycle" &&
    (pendingAction === "reset_akf" ||
      pendingAction === "reset_plan" ||
      pendingAction === "cancel_shift")
  ) {
    return nothing;
  }

  const growboxName = data.growbox || fallbackGrowbox || "";
  let promptText = "";
  let confirmLabel = "";
  switch (pendingAction) {
    case "finish_drying":
      promptText = t("confirm_finish_drying", { growbox: growboxName });
      confirmLabel = t("confirm_finish_drying_yes");
      break;
    case "finish_curing":
      promptText = t("confirm_finish_curing", { growbox: growboxName });
      confirmLabel = t("confirm_finish_curing_yes");
      break;
    case "start_new":
      promptText = t("confirm_start_new", { growbox: growboxName });
      confirmLabel = t("confirm_start_new_yes");
      break;
    case "reset_akf":
      promptText = t("akf_reset_confirm", { growbox: growboxName });
      confirmLabel = t("akf_reset_confirm_yes");
      break;
    case "reset_plan":
      promptText = t("confirm_reset_plan", { growbox: growboxName });
      confirmLabel = t("confirm_reset_plan_yes");
      break;
    case "cancel_shift":
      promptText = t("confirm_cancel_shift", { growbox: growboxName });
      confirmLabel = t("confirm_cancel_shift_yes");
      break;
  }

  const busy = busyAction !== null;
  const destructive = isDestructiveConfirmAction(data.phase, pendingAction);
  const confirmBtnClass = destructive
    ? "kc-btn-secondary is-danger run-confirm-danger"
    : "kc-btn-tonal";

  return html`
    <div
      class="kc-confirm-bar run-confirm-bar ${destructive ? "is-danger" : "is-warn"}"
      role="alertdialog"
      aria-modal="false"
      aria-label=${promptText}
      data-confirm-action=${pendingAction}
    >
      <span class="kc-confirm-text run-confirm-text">
        <ha-icon
          icon=${destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline"}
          aria-hidden="true"
        ></ha-icon>
        <span>${promptText}</span>
      </span>
      <span class="kc-confirm-actions run-confirm-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-confirm-cancel="true"
          ?disabled=${busy}
          @click=${onCancel}
        >
          ${t("cancel_btn")}
        </button>
        <button
          type="button"
          class=${confirmBtnClass}
          data-confirm-yes=${pendingAction}
          ?disabled=${busy}
          @click=${() => onConfirm(pendingAction)}
        >
          ${busyAction === pendingAction ? t("working_btn") : confirmLabel}
        </button>
      </span>
    </div>
  `;
}

export interface RenderLifecycleBlockContext {
  phase: string | undefined;
  pendingAction: RunConfirmAction | null;
  busy: boolean;
  t: RunTranslate;
  onRequestConfirm: (action: RunConfirmAction) => void;
  renderActionError: () => TemplateResult | typeof nothing;
  renderConfirmBar: () => TemplateResult | typeof nothing;
}

export function renderLifecycleBlock(ctx: RenderLifecycleBlockContext): TemplateResult {
  const { phase, pendingAction, busy, t, onRequestConfirm, renderActionError, renderConfirmBar } =
    ctx;
  const showFinishDrying = phase !== "drying" && phase !== "curing";
  const showFinishCuring = phase === "drying";
  const btnClass = (action: "finish_drying" | "finish_curing" | "start_new") =>
    `${isPrimaryLifecycleAction(phase, action) ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${pendingAction === action ? "is-confirming" : ""}`;

  return html`
    <div class="run-section" data-lifecycle-block="true">
      ${renderActionError()}
      ${renderConfirmBar()}
      <div class="run-actions-row">
        ${
          showFinishDrying
            ? html`
                <button
                  type="button"
                  class=${btnClass("finish_drying")}
                  data-lifecycle-action="finish_drying"
                  aria-expanded=${pendingAction === "finish_drying" ? "true" : "false"}
                  ?disabled=${busy}
                  @click=${() => onRequestConfirm("finish_drying")}
                >
                  <ha-icon icon="mdi:flag-checkered" aria-hidden="true"></ha-icon>
                  <span>${t("btn_finish_drying")}</span>
                </button>
              `
            : nothing
        }
        ${
          showFinishCuring
            ? html`
                <button
                  type="button"
                  class=${btnClass("finish_curing")}
                  data-lifecycle-action="finish_curing"
                  aria-expanded=${pendingAction === "finish_curing" ? "true" : "false"}
                  ?disabled=${busy}
                  @click=${() => onRequestConfirm("finish_curing")}
                >
                  <ha-icon icon="mdi:bottle-tonic-outline" aria-hidden="true"></ha-icon>
                  <span>${t("btn_finish_curing")}</span>
                </button>
              `
            : nothing
        }
        <button
          type="button"
          class=${btnClass("start_new")}
          data-lifecycle-action="start_new"
          aria-expanded=${pendingAction === "start_new" ? "true" : "false"}
          ?disabled=${busy}
          @click=${() => onRequestConfirm("start_new")}
        >
          <ha-icon icon="mdi:sprout-outline" aria-hidden="true"></ha-icon>
          <span>${t("btn_start_new")}</span>
        </button>
      </div>
    </div>
  `;
}

export function renderRunSkeleton(): TemplateResult {
  return html`
    <div class="kc-skeleton" aria-hidden="true">
      <div class="kc-skel-row">
        <span class="kc-skel-box kc-skel-circle"></span>
        <div class="kc-skel-lines">
          <span class="kc-skel-box" style="width: 58%; height: 15px"></span>
          <span class="kc-skel-box" style="width: 42%; height: 12px"></span>
        </div>
        <span class="kc-skel-box" style="width: 96px; height: 22px; border-radius: 999px"></span>
      </div>
      <div class="kc-kpi-grid run-skel-grid">
        <span class="kc-skel-box run-skel-tile"></span>
        <span class="kc-skel-box run-skel-tile"></span>
      </div>
      <span class="kc-skel-box" style="width: 38%; height: 13px"></span>
      <div class="kc-kpi-grid run-skel-grid">
        <span class="kc-skel-box run-skel-tile"></span>
        <span class="kc-skel-box run-skel-tile"></span>
        <span class="kc-skel-box run-skel-tile"></span>
        <span class="kc-skel-box run-skel-tile"></span>
      </div>
      <span class="kc-skel-box" style="width: 100%; height: 12px; border-radius: 999px"></span>
      <div class="kc-kpi-grid run-skel-grid">
        <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
        <span class="kc-skel-box" style="height: 36px; border-radius: 999px"></span>
      </div>
    </div>
  `;
}

function renderDayTrigger(
  kind: "run_day" | "phase_day",
  label: string,
  entityId: string | null | undefined,
  openDetailsLabel: string,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult {
  if (!entityId) {
    return html`<span class="run-day-static" data-day-btn=${kind}>${label}</span>`;
  }
  return html`
    <button
      type="button"
      class="run-day-btn"
      data-day-btn=${kind}
      title=${openDetailsLabel}
      @click=${() => onOpenMoreInfo(entityId)}
    >
      ${label}
    </button>
  `;
}

export interface RenderRunOverviewTopContext {
  data: RunOverviewPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

export function renderRunOverviewTop(ctx: RenderRunOverviewTopContext): TemplateResult {
  const { data, lang, t, onOpenMoreInfo } = ctx;
  const stabPres = resolveStabilityPresentation(data.stability_level, data.limiting_factor);
  const stabHint = stabPres.factorKey
    ? t(stabPres.hintKey, { factor: t(stabPres.factorKey) })
    : t(stabPres.hintKey);
  const stabTileToneClass =
    stabPres.tone === "warn" || stabPres.tone === "error" ? `is-${stabPres.tone}` : "";
  const akfReplaceDue = data.carbon_filter?.status === "replace";
  const stabClickable = Boolean(data.entities?.stability_score);
  const openDetailsLabel = t("open_details");

  const hasCurrentStability =
    data.stability_current_pct !== null &&
    data.stability_current_pct !== undefined &&
    Number.isFinite(data.stability_current_pct);

  const stabilityCurrentContent = html`
    <span class="kc-kpi-top run-kpi-top">
      <span class="run-kpi-lbl">${t("stability_current_label")}</span>
      <span class="run-kpi-icons">
        <ha-icon
          class="run-status-icon is-${stabPres.tone}"
          icon=${stabPres.icon}
          aria-hidden="true"
        ></ha-icon>
        ${
          stabClickable
            ? html`<ha-icon
                class="kc-drill-icon run-open-icon"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </span>
    </span>
    ${
      hasCurrentStability
        ? html`
            <span class="kc-kpi-val run-kpi-val kc-tabular">
              ${formatPercent(data.stability_current_pct!, 1, lang)}
            </span>
          `
        : html`<span class="kc-kpi-val run-kpi-val is-muted">—</span>`
    }
    <span class="run-kpi-sub is-${stabPres.hintTone}">${stabHint}</span>
  `;

  const runDisplayName = data.display_name || data.run_name || "";
  const runTitleTooltip = data.run_id ? `${runDisplayName} (${data.run_id})` : runDisplayName;

  return html`
    ${
      akfReplaceDue && data.carbon_filter
        ? html`
            <!-- Run & Nav cards use 3-tier AKF error tone at >=95% while Overview keeps it warning below P0/P1. -->
            <div
              class="kc-alert is-error run-top-alert"
              role="status"
              aria-live="polite"
              data-akf-alert="replace"
            >
              <span class="kc-alert-body run-top-alert-body">
                <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                <span>
                  ${t("akf_alert_replace", {
                    pct: akfDisplayPercent(data.carbon_filter.wear_pct),
                  })}
                </span>
              </span>
            </div>
          `
        : nothing
    }

    <div class="run-head">
      <span class="run-icon-badge" aria-hidden="true">
        <ha-icon icon=${phaseIcon(data.phase)}></ha-icon>
      </span>
      <div class="run-titles">
        <div class="run-title-row">
          <span class="run-name" title=${runTitleTooltip}>${runDisplayName}</span>
          <span class="kc-chip run-phase-pill" title=${data.phase_label || ""}>
            <span class="run-phase-dot" aria-hidden="true"></span>
            <span class="run-phase-pill-text">${data.phase_label}</span>
          </span>
        </div>
        <span class="run-days-row kc-tabular">
          ${renderDayTrigger(
            "run_day",
            t("run_day_short", { day: data.run_day ?? 1 }),
            data.entities?.run_day,
            openDetailsLabel,
            onOpenMoreInfo,
          )}
          <span aria-hidden="true">·</span>
          ${renderDayTrigger(
            "phase_day",
            t("phase_day_short", { day: data.phase_day ?? 1 }),
            data.entities?.phase_day,
            openDetailsLabel,
            onOpenMoreInfo,
          )}
        </span>
      </div>
    </div>

    <div class="kc-kpi-grid run-kpi-grid">
      ${
        stabClickable
          ? html`
              <button
                type="button"
                class="kc-kpi-tile run-kpi-tile ${stabTileToneClass}"
                data-kpi="stability_current"
                title=${openDetailsLabel}
                @click=${() => onOpenMoreInfo(data.entities?.stability_score)}
              >
                ${stabilityCurrentContent}
              </button>
            `
          : html`
              <div
                class="kc-kpi-tile run-kpi-tile is-static ${stabTileToneClass}"
                data-kpi="stability_current"
              >
                ${stabilityCurrentContent}
              </div>
            `
      }

      <div class="kc-kpi-tile run-kpi-tile is-static" data-kpi="stability_run_avg">
        <span class="kc-kpi-top run-kpi-top">
          <span class="run-kpi-lbl">${t("stability_run_avg_label")}</span>
        </span>
        ${
          data.stability_run_avg_pct !== null && data.stability_run_avg_pct !== undefined
            ? html`
                <span class="kc-kpi-val run-kpi-val kc-tabular">
                  ${formatPercent(data.stability_run_avg_pct, 1, lang)}
                </span>
                <span class="run-kpi-sub">${t("stability_run_avg_hint")}</span>
              `
            : html`
                <span class="kc-kpi-val run-kpi-val is-muted">${t("stability_no_avg")}</span>
                <span class="run-kpi-sub">${t("stability_run_avg_hint")}</span>
              `
        }
      </div>
    </div>
  `;
}
