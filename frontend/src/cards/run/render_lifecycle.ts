/**
 * Tier-1 alerts, run identity header, segmented tab bar, overview teasers,
 * stability KPIs, guarded lifecycle actions, contextual confirm bar, scoped
 * action error banner, and loading skeleton renderers for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import type { RunOverviewPayload } from "../../types.ts";
import { renderDismissibleAlert } from "../shared.ts";
import {
  activePlannedDays,
  akfDisplayPercent,
  akfTone,
  formatCurrency,
  formatEnergyKwh,
  formatPercent,
  formatSlotWindowLocal,
  formatWatts,
  harvestWindowLabelKey,
  harvestWindowTone,
  isDestructiveConfirmAction,
  isPrimaryLifecycleAction,
  parseOptionalDryYield,
  phaseAccentColor,
  phaseIcon,
  type RunCardTab,
  type RunConfirmAction,
  resolveStabilityPresentation,
  resolveTabBadgeTone,
  trichomeStageLabelKey,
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
  return renderDismissibleAlert({
    message: error.message,
    dismissLabel,
    onDismiss,
    extraClass: "run-action-error",
    dismissActionError: true,
    dataActionErrorScope: scope,
  });
}

interface RenderConfirmBarContext {
  data: RunOverviewPayload;
  fallbackGrowbox?: string;
  scope: "akf" | "lifecycle" | "plan" | "shift";
  pendingAction: RunConfirmAction | null;
  busyAction: RunConfirmAction | null;
  dryYieldDraft?: string;
  onDryYieldInput?: (value: string) => void;
  t: RunTranslate;
  onCancel: () => void;
  onConfirm: (action: RunConfirmAction) => void;
}

export function renderRunConfirmBar(ctx: RenderConfirmBarContext): TemplateResult | typeof nothing {
  const {
    data,
    fallbackGrowbox,
    scope,
    pendingAction,
    busyAction,
    dryYieldDraft = "",
    onDryYieldInput,
    t,
    onCancel,
    onConfirm,
  } = ctx;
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
  const showDryYield = pendingAction === "finish_curing" && Boolean(onDryYieldInput);
  const dryYieldState = showDryYield
    ? parseOptionalDryYield(dryYieldDraft)
    : { empty: true, valid: true, value: null };
  const dryYieldInvalid = showDryYield && !dryYieldState.valid;

  return html`
    <div
      class="kc-confirm-bar run-confirm-bar ${destructive ? "is-danger" : "is-warn"}"
      role="alertdialog"
      aria-modal="false"
      aria-label=${promptText}
      data-confirm-action=${pendingAction}
    >
      <span class="kc-confirm-text">
        <ha-icon
          icon=${destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline"}
          aria-hidden="true"
        ></ha-icon>
        <span>${promptText}</span>
      </span>
      ${
        showDryYield
          ? html`
              <div class="run-confirm-yield-field" data-dry-yield-field="true">
                <div class="run-confirm-yield-row">
                  <label class="run-plan-field-lbl" for="run-dry-yield-input">
                    ${t("dry_yield_label")}
                  </label>
                  <input
                    id="run-dry-yield-input"
                    type="text"
                    inputmode="decimal"
                    autocomplete="off"
                    class="kc-input run-plan-input run-confirm-yield-input kc-tabular"
                    data-dry-yield-input="true"
                    placeholder=${t("dry_yield_placeholder")}
                    ?disabled=${busy}
                    aria-invalid=${dryYieldInvalid ? "true" : "false"}
                    aria-describedby=${dryYieldInvalid ? "run-dry-yield-err" : nothing}
                    .value=${live(dryYieldDraft)}
                    @input=${(ev: Event) => {
                      onDryYieldInput?.((ev.target as HTMLInputElement).value);
                    }}
                  />
                </div>
                <div
                  class="kc-live-region ${dryYieldInvalid ? "" : "is-empty"}"
                  role="alert"
                >
                  ${
                    dryYieldInvalid
                      ? html`
                          <span
                            id="run-dry-yield-err"
                            class="run-confirm-yield-err"
                            data-dry-yield-err="true"
                          >
                            ${t("dry_yield_range_error")}
                          </span>
                        `
                      : nothing
                  }
                </div>
              </div>
            `
          : nothing
      }
      <span class="kc-confirm-actions">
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
          aria-busy=${busyAction === pendingAction ? "true" : nothing}
          ?disabled=${busy || dryYieldInvalid}
          @click=${() => onConfirm(pendingAction)}
        >
          ${busyAction === pendingAction ? t("working_btn") : confirmLabel}
        </button>
      </span>
    </div>
  `;
}

interface RenderLifecycleBlockContext {
  phase: string | undefined;
  pendingAction: RunConfirmAction | null;
  busy: boolean;
  t: RunTranslate;
  onRequestConfirm: (action: RunConfirmAction) => void;
  actionErrorTpl: TemplateResult | typeof nothing;
  confirmBarTpl: TemplateResult | typeof nothing;
}

export function renderLifecycleBlock(ctx: RenderLifecycleBlockContext): TemplateResult {
  const { phase, pendingAction, busy, t, onRequestConfirm, actionErrorTpl, confirmBarTpl } = ctx;
  const showFinishDrying = phase !== "drying" && phase !== "curing";
  const showFinishCuring = phase === "drying";
  const btnClass = (action: "finish_drying" | "finish_curing" | "start_new") =>
    `${isPrimaryLifecycleAction(phase, action) ? "kc-btn-tonal" : "kc-btn-secondary"} run-action-btn ${pendingAction === action ? "is-confirming" : ""}`;

  return html`
    <div class="run-section" data-lifecycle-block="true" data-run-section="lifecycle">
      ${actionErrorTpl}
      ${confirmBarTpl}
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

export function renderRunSkeleton(compact = false): TemplateResult {
  if (compact) {
    return html`
      <div class="kc-skeleton" aria-hidden="true">
        <div class="kc-skel-row">
          <span class="kc-skel-box kc-skel-circle"></span>
          <div class="kc-skel-lines">
            <span class="kc-skel-box" style="width: 58%; height: 15px"></span>
            <span class="kc-skel-box" style="width: 46%; height: 12px"></span>
          </div>
          <span class="kc-skel-box" style="width: 96px; height: 22px; border-radius: 999px"></span>
        </div>
        <span class="kc-skel-box" style="width: 100%; height: 42px; border-radius: 6px"></span>
        <span class="kc-skel-box" style="width: 100%; height: 32px; border-radius: 6px"></span>
      </div>
    `;
  }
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
      <span class="kc-skel-box" style="width: 100%; height: 38px; border-radius: 10px"></span>
      <div class="kc-kpi-grid run-skel-grid">
        <span class="kc-skel-box run-skel-tile"></span>
        <span class="kc-skel-box run-skel-tile"></span>
      </div>
      <span class="kc-skel-box" style="width: 100%; height: 42px; border-radius: 6px"></span>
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

interface RenderTopAlertsContext {
  data: RunOverviewPayload;
  lang: string;
  activeTab: RunCardTab;
  t: RunTranslate;
  onSelectTab: (tab: RunCardTab) => void;
  compact?: boolean;
  onOpenPlan?: (() => void) | null;
}

export function renderRunTopAlerts(ctx: RenderTopAlertsContext): TemplateResult {
  const { data, activeTab, t, onSelectTab, compact = false, onOpenPlan } = ctx;
  // Compact cockpit mode skips the duplicate AKF replace alert already shown in Status + Nav cards.
  const akfReplaceDue = !compact && data.carbon_filter?.status === "replace";
  const phasePlanDue = Boolean(
    data.phase_plan?.active_phase_due && data.phase_plan.active_planned_days,
  );
  const hasAlerts = akfReplaceDue || phasePlanDue;
  const showPlanCta = compact ? Boolean(onOpenPlan) : true;
  const hidePlanCtaPlaceholder = !compact && activeTab === "plan";

  return html`
    <div
      class="kc-live-region ${hasAlerts ? "" : "is-empty"}"
      role="status"
      aria-live="polite"
    >
      ${
        hasAlerts
          ? html`
              <div class="run-top-alerts" data-run-top-alerts="true">
                ${
                  akfReplaceDue && data.carbon_filter
                    ? html`
                        <div
                          class="kc-alert ${akfTone(data.carbon_filter.status, data.carbon_filter.severity) === "error" ? "is-error" : "is-warn"} run-top-alert"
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

                ${
                  phasePlanDue && data.phase_plan?.active_planned_days
                    ? html`
                        <div class="kc-alert is-warn run-top-alert run-plan-due" data-phase-plan-due="true">
                          <span class="kc-alert-body run-plan-due-body">
                            <ha-icon icon="mdi:calendar-check-outline" aria-hidden="true"></ha-icon>
                            <span>
                              <strong>
                                ${t("phase_plan_due_badge", {
                                  day: data.phase_day ?? 1,
                                  planned: data.phase_plan.active_planned_days,
                                })}
                              </strong>
                              <span class="run-plan-due-note">${t("phase_plan_due_note")}</span>
                            </span>
                          </span>
                          ${
                            showPlanCta
                              ? html`
                                  <button
                                    type="button"
                                    class="kc-btn-secondary run-alert-jump-btn ${hidePlanCtaPlaceholder ? "is-placeholder" : ""}"
                                    data-jump-tab="plan"
                                    aria-hidden=${hidePlanCtaPlaceholder ? "true" : nothing}
                                    tabindex=${hidePlanCtaPlaceholder ? "-1" : nothing}
                                    ?disabled=${hidePlanCtaPlaceholder}
                                    @click=${() => (compact && onOpenPlan ? onOpenPlan() : onSelectTab("plan"))}
                                  >
                                    ${t("harvest_slot_open_btn")}
                                  </button>
                                `
                              : nothing
                          }
                        </div>
                      `
                    : nothing
                }
              </div>
            `
          : nothing
      }
    </div>
  `;
}

/** Render tab-conditional harvest slot callout *below* `.run-tabs` so clicking Plan never shifts tabs. */
export function renderHarvestSlotAlert(ctx: RenderTopAlertsContext): TemplateResult {
  const { data, lang, activeTab, t, onSelectTab, compact = false, onOpenPlan } = ctx;
  const hr = data.harvest_readiness;
  const slotWindowStr = hr ? formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang) : "";
  const showOpenSlotBanner = Boolean(
    (compact || activeTab !== "plan") &&
      hr &&
      hr.harvest_slot_preference === "end_of_dark_period" &&
      hr.slot_available &&
      hr.slot_open_now &&
      slotWindowStr,
  );
  const showSlotCta = compact ? Boolean(onOpenPlan) : true;
  return html`
    <div
      class="kc-live-region ${showOpenSlotBanner ? "" : "is-empty"}"
      role="status"
      aria-live="polite"
      data-harvest-slot-region="true"
    >
      ${
        showOpenSlotBanner
          ? html`
              <div
                class="kc-alert is-info run-top-alert run-slot-alert"
                data-harvest-slot-alert="open"
              >
                <span class="kc-alert-body">
                  <ha-icon icon="mdi:weather-sunset-up" aria-hidden="true"></ha-icon>
                  <span class="kc-tabular">${t("harvest_slot_open_now", { window: slotWindowStr })}</span>
                </span>
                ${
                  showSlotCta
                    ? html`
                        <button
                          type="button"
                          class="kc-btn-secondary run-alert-jump-btn"
                          data-jump-tab="plan"
                          @click=${() => (compact && onOpenPlan ? onOpenPlan() : onSelectTab("plan"))}
                        >
                          ${t("harvest_slot_open_btn")}
                        </button>
                      `
                    : nothing
                }
              </div>
            `
          : nothing
      }
    </div>
  `;
}

interface RenderIdentityHeaderContext {
  data: RunOverviewPayload;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  compact?: boolean;
  onOpenJournal?: (() => void) | null;
  compactTooltip?: string;
}

export function renderRunIdentityHeader(ctx: RenderIdentityHeaderContext): TemplateResult {
  const { data, t, onOpenMoreInfo, compact = false, onOpenJournal, compactTooltip } = ctx;
  const openDetailsLabel = t("open_details");
  const runDisplayName = data.display_name || data.run_name || "";
  const runTitleTooltip = data.run_id ? `${runDisplayName} (${data.run_id})` : runDisplayName;
  const plannedDays = activePlannedDays(data.phase_plan);
  const phaseDayLabel =
    plannedDays != null
      ? t("phase_day_ratio_short", { day: data.phase_day ?? 1, planned: plannedDays })
      : t("phase_day_short", { day: data.phase_day ?? 1 });

  if (compact) {
    // Compact cockpit mode omits the redundant phase pill (shown in Growth Phase tile above)
    // and dotted day links, making the entire identity header a clean 1-tap Journal jump.
    const journalParts: string[] = [];
    if (typeof data.journal_entry_count === "number" && data.journal_entry_count > 0) {
      journalParts.push(
        data.journal_entry_count === 1
          ? t("journal_entries_one")
          : t("journal_entries_many", { count: data.journal_entry_count }),
      );
    }
    if (typeof data.journal_photo_count === "number" && data.journal_photo_count > 0) {
      journalParts.push(
        data.journal_photo_count === 1
          ? t("journal_photos_one")
          : t("journal_photos_many", { count: data.journal_photo_count }),
      );
    }
    const compactInner = html`
      <span class="run-icon-badge" aria-hidden="true">
        <ha-icon icon=${phaseIcon(data.phase)}></ha-icon>
      </span>
      <span class="run-titles">
        <span class="run-title-row">
          <span class="run-name" title=${runTitleTooltip}>${runDisplayName}</span>
        </span>
        <span class="run-days-row kc-tabular">
          <span class="run-day-static" data-day-btn="run_day">
            ${t("run_day_short", { day: data.run_day ?? 1 })}
          </span>
          <span aria-hidden="true">·</span>
          <span class="run-day-static" data-day-btn="phase_day">${phaseDayLabel}</span>
        </span>
        ${
          journalParts.length > 0
            ? html`
                <span
                  class="run-compact-journal-row kc-tabular"
                  data-compact-journal-counts="true"
                >
                  ${journalParts.join(" · ")}
                </span>
              `
            : nothing
        }
      </span>
      ${
        onOpenJournal
          ? html`<ha-icon
              class="kc-drill-icon run-head-chevron"
              icon="mdi:chevron-right"
              aria-hidden="true"
            ></ha-icon>`
          : nothing
      }
    `;

    if (onOpenJournal) {
      return html`
        <button
          type="button"
          class="run-head is-clickable"
          data-run-head-nav="true"
          title=${compactTooltip ?? t("compact_open_journal")}
          @click=${onOpenJournal}
        >
          ${compactInner}
        </button>
      `;
    }
    return html`<div class="run-head">${compactInner}</div>`;
  }

  const hasClickableRunDay = Boolean(data.entities?.run_day);

  return html`
    <div class="run-head">
      <span class="run-icon-badge" aria-hidden="true">
        <ha-icon icon=${phaseIcon(data.phase)}></ha-icon>
      </span>
      <div class="run-titles">
        <div class="run-title-row">
          <span class="run-name" title=${runTitleTooltip}>${runDisplayName}</span>
          <span class="kc-chip run-phase-pill" title=${data.phase_label || nothing}>
            <span class="run-phase-dot" aria-hidden="true"></span>
            <span class="run-phase-pill-text">${data.phase_label}</span>
          </span>
        </div>
        <span class="run-days-row kc-tabular ${hasClickableRunDay ? "has-start-btn" : ""}">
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
            phaseDayLabel,
            data.entities?.phase_day,
            openDetailsLabel,
            onOpenMoreInfo,
          )}
        </span>
      </div>
    </div>
  `;
}

interface RenderTabsContext {
  data: RunOverviewPayload;
  tabs: readonly RunCardTab[];
  activeTab: RunCardTab;
  t: RunTranslate;
  onSelectTab: (tab: RunCardTab) => void;
  onTabKeyDown: (ev: KeyboardEvent, tab: RunCardTab) => void;
}

export function renderRunTabs(ctx: RenderTabsContext): TemplateResult | typeof nothing {
  const { data, tabs, activeTab, t, onSelectTab, onTabKeyDown } = ctx;
  if (tabs.length <= 1) return nothing;

  const tabLabel = (tab: RunCardTab): string => {
    if (tab === "overview") return t("tab_overview");
    if (tab === "plan") return data.harvest_readiness ? t("tab_plan_harvest") : t("tab_plan");
    return t("tab_energy");
  };

  return html`
    <div class="kc-segmented run-tabs" role="tablist" aria-label=${t("tabs_label")}>
      ${tabs.map((tab) => {
        const selected = activeTab === tab;
        const badgeTone = resolveTabBadgeTone(tab, data);
        return html`
          <button
            type="button"
            id="run-tab-${tab}"
            class="kc-seg-btn run-tab-btn ${selected ? "is-active" : ""}"
            role="tab"
            aria-selected=${selected ? "true" : "false"}
            aria-controls="run-panel-${tab}"
            tabindex=${selected ? "0" : "-1"}
            data-run-tab=${tab}
            @click=${() => onSelectTab(tab)}
            @keydown=${(ev: KeyboardEvent) => onTabKeyDown(ev, tab)}
          >
            <span class="run-tab-lbl">${tabLabel(tab)}</span>
            ${
              badgeTone
                ? html`<span
                    class="run-tab-dot is-${badgeTone}"
                    data-tab-dot=${badgeTone}
                    aria-hidden="true"
                  ></span>`
                : nothing
            }
          </button>
        `;
      })}
    </div>
  `;
}

interface RenderStabilityGridContext {
  data: RunOverviewPayload;
  lang: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
}

export function renderStabilityGrid(ctx: RenderStabilityGridContext): TemplateResult {
  const { data, lang, t, onOpenMoreInfo } = ctx;
  const stabPres = resolveStabilityPresentation(data.stability_level, data.limiting_factor);
  const stabHint = stabPres.factorKey
    ? t(stabPres.hintKey, { factor: t(stabPres.factorKey) })
    : t(stabPres.hintKey);
  const stabTileToneClass =
    stabPres.tone === "warn" || stabPres.tone === "error" ? `is-${stabPres.tone}` : "";
  const stabClickable = Boolean(data.entities?.stability_score);
  const openDetailsLabel = t("open_details");

  const hasCurrentStability =
    data.stability_current_pct !== null &&
    data.stability_current_pct !== undefined &&
    Number.isFinite(data.stability_current_pct);

  const stabilityCurrentContent = html`
    <span class="kc-kpi-top">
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

  return html`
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
        <span class="kc-kpi-top">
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

interface RenderOverviewTeasersContext {
  data: RunOverviewPayload;
  lang: string;
  t: RunTranslate;
  onSelectTab: (tab: RunCardTab) => void;
  compact?: boolean;
  onOpenCompactHarvest?: (() => void) | null;
  onOpenCompactPhasePlan?: (() => void) | null;
  onOpenCompactEnergy?: (() => void) | null;
  compactTooltip?: string;
  trailingRowTpl?: TemplateResult | typeof nothing;
}

export function renderOverviewTeasers(
  ctx: RenderOverviewTeasersContext,
): TemplateResult | typeof nothing {
  const {
    data,
    lang,
    t,
    onSelectTab,
    compact = false,
    onOpenCompactHarvest,
    onOpenCompactPhasePlan,
    onOpenCompactEnergy,
    compactTooltip,
    trailingRowTpl = nothing,
  } = ctx;
  const hr = data.harvest_readiness ?? null;
  // Post-harvest phases (drying/curing) show dedicated 60/60 & curing cards; omit the phase-plan bar in compact mode.
  const isPostHarvest = data.phase === "drying" || data.phase === "curing";
  const plan = compact && isPostHarvest ? null : (data.phase_plan ?? null);
  const energy = data.energy ?? null;

  if (!hr && !plan && !energy && trailingRowTpl === nothing) return nothing;

  const renderPlanOrHarvestTeaser = (): TemplateResult | typeof nothing => {
    if (hr) {
      const winTone = harvestWindowTone(hr.window_status);
      const dayRatioKey: RunCardI18nKey =
        hr.reference_basis === "total_day" ? "harvest_total_day_ratio" : "harvest_flower_day_ratio";
      const dayRatioText = t(dayRatioKey, {
        day: hr.current_day,
        start: hr.window_start_day,
        end: hr.window_end_day,
      });
      const progressPct = Math.max(0, Math.min(100, hr.progress_pct));
      const latest = hr.latest_trichomes ?? null;
      const triSummary = latest
        ? `${t("trichome_compact", {
            clear: latest.clear_pct,
            cloudy: latest.cloudy_pct,
            amber: latest.amber_pct,
          })} · ${t(trichomeStageLabelKey(hr.trichome_stage))}`
        : t("trichome_stage_none");
      const canAct = !compact || Boolean(onOpenCompactHarvest);

      const content = html`
        <span class="run-teaser-top">
          <span class="run-teaser-title">
            <ha-icon icon="mdi:flower-tulip-outline" aria-hidden="true"></ha-icon>
            <span>${t("harvest_heading")}</span>
          </span>
          <span class="run-teaser-end">
            <span class="kc-chip is-compact run-harvest-chip is-${winTone}">
              ${t(harvestWindowLabelKey(hr.window_status))}
            </span>
            ${
              canAct
                ? html`<ha-icon
                    class="kc-drill-icon"
                    icon="mdi:chevron-right"
                    aria-hidden="true"
                  ></ha-icon>`
                : nothing
            }
          </span>
        </span>
        <span class="run-akf-track is-compact" aria-hidden="true">
          <span
            class="run-akf-fill is-${winTone} ${progressPct > 0 ? "has-wear" : ""}"
            style="width: ${progressPct.toFixed(1)}%"
          ></span>
        </span>
        <span class="run-teaser-meta run-teaser-meta-split kc-tabular">
          <span>${dayRatioText}</span>
          <span>${triSummary}</span>
        </span>
      `;

      if (!canAct) {
        return html`
          <div class="kc-divider-item run-teaser-btn is-static" data-overview-teaser="harvest">
            ${content}
          </div>
        `;
      }

      return html`
        <button
          type="button"
          class="kc-divider-item run-teaser-btn"
          data-overview-teaser="harvest"
          data-jump-tab="plan"
          title=${compact ? (compactTooltip ?? t("compact_open_journal")) : t("teaser_open_plan")}
          @click=${() => (compact && onOpenCompactHarvest ? onOpenCompactHarvest() : onSelectTab("plan"))}
        >
          ${content}
        </button>
      `;
    }

    if (plan) {
      const activeItem = plan.items.find((item) => item.status === "active");
      const activeMeta =
        activeItem && activeItem.actual_days != null
          ? `${activeItem.label} · ${t("phase_plan_day_ratio", {
              day: activeItem.actual_days,
              planned: activeItem.planned_days,
            })}`
          : t("phase_plan_total", { days: plan.total_planned_days });
      const canAct = !compact || Boolean(onOpenCompactPhasePlan);

      const content = html`
        <span class="run-teaser-top">
          <span class="run-teaser-title">
            <ha-icon icon="mdi:calendar-range-outline" aria-hidden="true"></ha-icon>
            <span>${t("phase_plan_heading")}</span>
          </span>
          <span class="run-teaser-end">
            <span class="run-teaser-stat kc-tabular">
              ${t("phase_plan_total", { days: plan.total_planned_days })}
            </span>
            ${
              canAct
                ? html`<ha-icon
                    class="kc-drill-icon"
                    icon="mdi:chevron-right"
                    aria-hidden="true"
                  ></ha-icon>`
                : nothing
            }
          </span>
        </span>
        <span class="run-mini-plan-bar" aria-hidden="true">
          ${plan.items.map(
            (item) => html`
              <span
                class="run-plan-bar-seg is-${item.status} ${item.due ? "is-due" : ""}"
                style="flex: ${Math.max(1, item.planned_days)} 0 0; --run-seg-color: ${phaseAccentColor(item.phase)}"
              ></span>
            `,
          )}
        </span>
        <span class="run-teaser-meta kc-tabular">${activeMeta}</span>
      `;

      if (!canAct) {
        return html`
          <div class="kc-divider-item run-teaser-btn is-static" data-overview-teaser="plan">
            ${content}
          </div>
        `;
      }

      return html`
        <button
          type="button"
          class="kc-divider-item run-teaser-btn"
          data-overview-teaser="plan"
          data-jump-tab="plan"
          title=${compact ? (compactTooltip ?? t("compact_open_journal")) : t("teaser_open_phase_plan")}
          @click=${() => (compact && onOpenCompactPhasePlan ? onOpenCompactPhasePlan() : onSelectTab("plan"))}
        >
          ${content}
        </button>
      `;
    }

    return nothing;
  };

  const renderEnergyTeaser = (): TemplateResult | typeof nothing => {
    if (!energy) return nothing;
    let forecastPart = "";
    if (energy.warmup_complete && energy.projected_cost !== null) {
      forecastPart =
        energy.assumed_remaining_days === 0
          ? t("cost_forecast_final")
          : t("teaser_forecast_short", {
              cost: formatCurrency(energy.projected_cost, energy.currency, lang),
            });
    } else if (energy.warmup_remaining_hours > 0) {
      forecastPart = t("cost_warmup", {
        hours: Math.max(1, Math.ceil(energy.warmup_remaining_hours)),
      });
    } else {
      forecastPart = t("cost_no_usage");
    }

    const runSummary = `${formatCurrency(energy.run_cost, energy.currency, lang)} · ${formatEnergyKwh(energy.run_energy_kwh, lang)}`;
    const canAct = !compact || Boolean(onOpenCompactEnergy);

    // Compact cockpit mode omits live wattage here so Card 1 remains the single live-power readout.
    const showLiveWatts = !compact && energy.live_power_w !== null;
    const showPowerError =
      !compact && energy.live_power_w === null && energy.live_power_unavailable;

    const content = html`
      <span class="run-teaser-top">
        <span class="run-teaser-title">
          <ha-icon icon="mdi:lightning-bolt-outline" aria-hidden="true"></ha-icon>
          <span>${t("energy_heading")}</span>
        </span>
        <span class="run-teaser-end">
          ${
            showLiveWatts
              ? html`
                  <span class="run-teaser-watts kc-tabular">
                    ${formatWatts(energy.live_power_w!, lang)}
                  </span>
                `
              : showPowerError
                ? html`
                    <span class="run-teaser-watts is-error">
                      <ha-icon
                        class="run-watt-icon is-error"
                        icon="mdi:flash-off"
                        aria-hidden="true"
                      ></ha-icon>
                      <span>${t("live_power_unavailable")}</span>
                    </span>
                  `
                : nothing
          }
          ${
            canAct
              ? html`<ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`
              : nothing
          }
        </span>
      </span>
      <span class="run-teaser-meta kc-tabular">
        <span>${runSummary}</span>
        <span aria-hidden="true">·</span>
        <span>${forecastPart}</span>
      </span>
    `;

    if (!canAct) {
      return html`
        <div class="kc-divider-item run-teaser-btn is-static" data-overview-teaser="energy">
          ${content}
        </div>
      `;
    }

    return html`
      <button
        type="button"
        class="kc-divider-item run-teaser-btn"
        data-overview-teaser="energy"
        data-jump-tab="energy"
        title=${compact ? (compactTooltip ?? t("compact_open_journal")) : t("teaser_open_energy")}
        @click=${() =>
          compact && onOpenCompactEnergy ? onOpenCompactEnergy() : onSelectTab("energy")}
      >
        ${content}
      </button>
    `;
  };

  return html`
    <div class="run-teaser-section" data-overview-teasers="true">
      <div class="kc-divider-list run-teaser-list">
        ${renderPlanOrHarvestTeaser()}
        ${renderEnergyTeaser()}
        ${trailingRowTpl}
      </div>
    </div>
  `;
}
