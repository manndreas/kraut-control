/**
 * Tier-1 alerts, run identity header, segmented tab bar, overview teasers,
 * stability KPIs, guarded lifecycle actions, contextual confirm bar, scoped
 * action error banner, and loading skeleton renderers for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { formatDashSep, formatInteger } from "../../shared/format.ts";
import type {
  RunEnergyPayload,
  RunHarvestReadinessPayload,
  RunMotherOption,
  RunOverviewPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
  RunPhasePlanStatus,
  RunTypeKind,
} from "../../types.ts";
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
  START_NEW_INITIAL_PHASES,
  type StartNewInitialPhase,
  startNewInitialPhaseLabel,
  trichomeStageLabelKey,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

export type RunActionScope = "akf" | "lifecycle" | "plan" | "shift" | "harvest";
export type ConfirmBarScope = "akf" | "lifecycle" | "plan" | "shift";

type LifecycleAction = "finish_drying" | "finish_curing" | "start_new";

export interface ScopedActionError {
  scope: RunActionScope;
  message: string;
}

interface ConfirmActionSpec {
  readonly scope: ConfirmBarScope;
  readonly promptKey: RunCardI18nKey;
  readonly confirmKey: RunCardI18nKey;
}

const _CONFIRM_ACTION_RECORD: Readonly<Record<RunConfirmAction, ConfirmActionSpec>> = {
  finish_drying: {
    scope: "lifecycle",
    promptKey: "confirm_finish_drying",
    confirmKey: "confirm_finish_drying_yes",
  },
  finish_curing: {
    scope: "lifecycle",
    promptKey: "confirm_finish_curing",
    confirmKey: "confirm_finish_curing_yes",
  },
  start_new: {
    scope: "lifecycle",
    promptKey: "confirm_start_new",
    confirmKey: "confirm_start_new_yes",
  },
  reset_akf: {
    scope: "akf",
    promptKey: "akf_reset_confirm",
    confirmKey: "akf_reset_confirm_yes",
  },
  reset_plan: {
    scope: "plan",
    promptKey: "confirm_reset_plan",
    confirmKey: "confirm_reset_plan_yes",
  },
  cancel_shift: {
    scope: "shift",
    promptKey: "confirm_cancel_shift",
    confirmKey: "confirm_cancel_shift_yes",
  },
};

// Map lookups reject unknown runtime strings and Object.prototype keys cleanly.
const _CONFIRM_ACTION_SPECS: ReadonlyMap<string, ConfirmActionSpec> = new Map(
  Object.entries(_CONFIRM_ACTION_RECORD),
);

const _VALID_RUN_TABS: ReadonlySet<string> = new Set<RunCardTab>(["overview", "plan", "energy"]);

// Null-prototype frozen status map blocks Object.prototype leaks and arbitrary CSS class injection.
const _PLAN_STATUS_MAP: Readonly<Record<RunPhasePlanStatus, RunPhasePlanStatus>> = Object.freeze(
  Object.assign(Object.create(null) as Record<RunPhasePlanStatus, RunPhasePlanStatus>, {
    completed: "completed",
    active: "active",
    upcoming: "upcoming",
  } as const satisfies Readonly<Record<RunPhasePlanStatus, RunPhasePlanStatus>>),
);

function _optText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function _optAttr(value: string | null | undefined): string | typeof nothing {
  return _optText(value) ?? nothing;
}

function _optHandler<T extends (...args: never[]) => unknown>(
  handler: T | null | undefined,
): T | null {
  return typeof handler === "function" ? handler : null;
}

function _nonNegativeFinite(value: number | null | undefined): number | null {
  // Adding 0 normalizes -0 to +0 so downstream comparisons and formatters stay sign-clean.
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value + 0 : null;
}

function _nonNegativeInt(value: number | null | undefined): number | null {
  const num = _nonNegativeFinite(value);
  return num === null ? null : Math.round(num);
}

function _positiveInt(value: number | null | undefined): number | null {
  const num = _nonNegativeFinite(value);
  if (num === null || num === 0) return null;
  // Floor positive fractional targets to 1 so positive day counts never round down to 0.
  return Math.max(1, Math.round(num));
}

function _positiveCount(value: number | null | undefined): number | null {
  const num = _nonNegativeFinite(value);
  if (num === null || num < 1) return null;
  return Math.floor(num);
}

function _clampPercent(value: number | null | undefined): number {
  const num = _nonNegativeFinite(value);
  return num === null ? 0 : Math.min(100, num);
}

function _normalizePlanStatus(status: string | null | undefined): RunPhasePlanStatus {
  return typeof status === "string" && Object.hasOwn(_PLAN_STATUS_MAP, status)
    ? _PLAN_STATUS_MAP[status as RunPhasePlanStatus]
    : "upcoming";
}

function _disambiguatedButtonLabel(
  visibleLabel: string,
  contextLabel: string,
  lang: string,
): string | typeof nothing {
  const cleanVisible = _optText(visibleLabel);
  const cleanContext = _optText(contextLabel);
  if (!cleanVisible || !cleanContext) return nothing;
  // Leading visible text preserves WCAG 2.5.3 Label in Name while disambiguating sibling "Details" CTAs.
  return `${cleanVisible}${formatDashSep(lang)}${cleanContext}`;
}

function _resolveTeaserTitle(
  compact: boolean,
  compactTooltip: string | undefined,
  fullTitleKey: RunCardI18nKey,
  t: RunTranslate,
): string | null {
  return compact
    ? (_optText(compactTooltip) ?? _optText(t("compact_open_journal")))
    : _optText(t(fullTitleKey));
}

export function renderActionErrorBanner(
  error: ScopedActionError | null,
  scope: RunActionScope,
  dismissLabel: string,
  onDismiss: () => void,
): TemplateResult | typeof nothing {
  if (!error || error.scope !== scope) return nothing;
  const message = _optText(error.message);
  if (!message) return nothing;
  return renderDismissibleAlert({
    message,
    dismissLabel: _optText(dismissLabel) ?? "",
    onDismiss,
    extraClass: "run-action-error",
    dismissActionError: true,
    dataActionErrorScope: scope,
  });
}

export const CUSTOM_MOTHER_OPTION = "__custom__";
const _MAX_LINEAGE_LABEL_LENGTH = 128;

export interface StartNewRunDraft {
  runType: RunTypeKind;
  initialPhase: StartNewInitialPhase;
  sourceMotherEntryId: string;
  sourceMotherLabel: string;
}

/** Return a clean default draft for the Start New Run confirm form. */
export function createDefaultStartNewDraft(): StartNewRunDraft {
  return {
    runType: "standard",
    initialPhase: "seedling",
    sourceMotherEntryId: "",
    sourceMotherLabel: "",
  };
}

export interface RenderConfirmBarContext {
  data: RunOverviewPayload;
  lang?: string;
  fallbackGrowbox?: string;
  scope: ConfirmBarScope;
  pendingAction: RunConfirmAction | null;
  busyAction: RunConfirmAction | null;
  dryYieldDraft?: string;
  onDryYieldInput?: (value: string) => void;
  startNewDraft?: StartNewRunDraft;
  onStartNewChange?: (patch: Partial<StartNewRunDraft>) => void;
  t: RunTranslate;
  onCancel: () => void;
  onConfirm: (action: RunConfirmAction) => void;
}

function _renderStartNewFields(opts: {
  draft: StartNewRunDraft;
  mothers: readonly RunMotherOption[];
  lang: string;
  busy: boolean;
  t: RunTranslate;
  onChange: (patch: Partial<StartNewRunDraft>) => void;
}): TemplateResult {
  const { draft, mothers, lang, busy, t, onChange } = opts;
  const isMotherDraft = draft.runType === "mother";
  const hasMothers = mothers.length > 0;
  const rawMotherSel = draft.sourceMotherEntryId.trim();
  const selectMotherVal = hasMothers
    ? rawMotherSel === CUSTOM_MOTHER_OPTION
      ? CUSTOM_MOTHER_OPTION
      : mothers.some((mother) => mother.entry_id === rawMotherSel)
        ? rawMotherSel
        : ""
    : "";
  const showCustomMotherInput =
    !isMotherDraft && (!hasMothers || selectMotherVal === CUSTOM_MOTHER_OPTION);
  const motherOptions = hasMothers
    ? [
        { value: "", label: t("source_mother_none") },
        ...mothers.map((mother) => ({ value: mother.entry_id, label: mother.label })),
        { value: CUSTOM_MOTHER_OPTION, label: t("source_mother_custom") },
      ]
    : [];

  return html`
    <div class="run-start-new-fields" data-start-new-fields="true">
      <div class="run-start-new-field">
        <label class="run-plan-field-lbl" for="run-start-new-type">
          ${t("run_type_label")}
        </label>
        <select
          id="run-start-new-type"
          name="run_type"
          class="kc-select run-start-new-select"
          data-run-type-select="true"
          ?disabled=${busy}
          .value=${live(draft.runType)}
          @change=${(ev: Event) => {
            const nextType: RunTypeKind =
              (ev.currentTarget as HTMLSelectElement).value === "mother" ? "mother" : "standard";
            if (nextType === "mother") {
              onChange({
                runType: "mother",
                initialPhase: "early_veg",
                sourceMotherEntryId: "",
                sourceMotherLabel: "",
              });
            } else {
              onChange({
                runType: "standard",
                initialPhase: "seedling",
              });
            }
          }}
        >
          <option value="standard" ?selected=${!isMotherDraft}>${t("run_type_standard")}</option>
          <option value="mother" ?selected=${isMotherDraft}>${t("run_type_mother")}</option>
        </select>
      </div>

      <div class="run-start-new-field">
        <label class="run-plan-field-lbl" for="run-start-new-phase">
          ${t("initial_phase_label")}
        </label>
        <select
          id="run-start-new-phase"
          name="initial_phase"
          class="kc-select run-start-new-select"
          data-initial-phase-select="true"
          ?disabled=${busy}
          .value=${live(draft.initialPhase)}
          @change=${(ev: Event) => {
            const raw = (ev.currentTarget as HTMLSelectElement).value;
            const matched = START_NEW_INITIAL_PHASES.find((phase) => phase === raw);
            if (matched) {
              onChange({ initialPhase: matched });
            }
          }}
        >
          ${START_NEW_INITIAL_PHASES.map(
            (phase) => html`
              <option value=${phase} ?selected=${draft.initialPhase === phase}>
                ${startNewInitialPhaseLabel(phase, lang)}
              </option>
            `,
          )}
        </select>
      </div>

      ${
        !isMotherDraft && hasMothers
          ? html`
              <div class="run-start-new-field">
                <label class="run-plan-field-lbl" for="run-start-new-mother">
                  ${t("source_mother_label")}
                </label>
                <select
                  id="run-start-new-mother"
                  name="source_mother_entry_id"
                  class="kc-select run-start-new-select"
                  data-source-mother-select="true"
                  ?disabled=${busy}
                  .value=${live(selectMotherVal)}
                  @change=${(ev: Event) => {
                    const nextId = (ev.currentTarget as HTMLSelectElement).value;
                    onChange({
                      sourceMotherEntryId: nextId,
                      ...(nextId !== CUSTOM_MOTHER_OPTION ? { sourceMotherLabel: "" } : {}),
                    });
                  }}
                >
                  ${motherOptions.map(
                    (opt) => html`
                      <option
                        value=${opt.value}
                        ?selected=${selectMotherVal === opt.value}
                      >
                        ${opt.label}
                      </option>
                    `,
                  )}
                </select>
              </div>
            `
          : nothing
      }
      ${
        showCustomMotherInput
          ? html`
              <div class="run-start-new-field">
                <label class="run-plan-field-lbl" for="run-start-new-mother-label">
                  ${hasMothers ? t("source_mother_custom_label") : t("source_mother_label")}
                </label>
                <input
                  id="run-start-new-mother-label"
                  name="source_mother_label"
                  type="text"
                  maxlength=${_MAX_LINEAGE_LABEL_LENGTH}
                  autocomplete="off"
                  class="kc-input run-start-new-input"
                  data-source-mother-label-input="true"
                  placeholder=${_optAttr(t("source_mother_custom_placeholder"))}
                  ?disabled=${busy}
                  .value=${live(draft.sourceMotherLabel)}
                  @input=${(ev: Event) => {
                    onChange({
                      sourceMotherLabel: (ev.currentTarget as HTMLInputElement).value,
                    });
                  }}
                />
              </div>
            `
          : nothing
      }
    </div>
  `;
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
    startNewDraft,
    onStartNewChange,
    t,
    onCancel,
    onConfirm,
  } = ctx;
  if (!pendingAction) return nothing;
  const spec = _CONFIRM_ACTION_SPECS.get(pendingAction);
  if (!spec || spec.scope !== scope) return nothing;

  const lang = _optText(ctx.lang) ?? _optText(data.language) ?? "en";
  const growboxName = _optText(data.growbox) ?? _optText(fallbackGrowbox) ?? "";
  const promptKey: RunCardI18nKey =
    pendingAction === "start_new" && data.run_type === "mother"
      ? "confirm_retire_mother"
      : spec.promptKey;
  const promptText = t(promptKey, { growbox: growboxName });
  const cleanPrompt = _optText(promptText);
  const confirmLabel = t(spec.confirmKey);
  const confirmBarId = `run-confirm-bar-${pendingAction}`;
  const promptId = `run-confirm-prompt-${pendingAction}`;

  const busy = busyAction !== null;
  const isConfirmBusy = busyAction === pendingAction;
  const destructive = isDestructiveConfirmAction(data.phase, pendingAction);
  const confirmBtnClass = destructive
    ? "kc-btn-secondary is-danger run-confirm-danger"
    : "kc-btn-tonal";
  const onYieldInput = _optHandler(onDryYieldInput);
  const showDryYield = pendingAction === "finish_curing" && onYieldInput !== null;
  const yieldDraft = typeof dryYieldDraft === "string" ? dryYieldDraft : "";
  const dryYieldInvalid = showDryYield && !parseOptionalDryYield(yieldDraft).valid;
  const onStartNew = _optHandler(onStartNewChange);
  const showStartNewFields =
    pendingAction === "start_new" && startNewDraft !== undefined && onStartNew !== null;
  const availableMothers = Array.isArray(data.available_mothers) ? data.available_mothers : [];

  return html`
    <div
      id=${confirmBarId}
      class="kc-confirm-bar run-confirm-bar ${destructive ? "is-danger" : "is-warn"}"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby=${cleanPrompt ? promptId : nothing}
      data-confirm-action=${pendingAction}
    >
      <span class="kc-confirm-text">
        <ha-icon
          icon=${destructive ? "mdi:alert-octagon-outline" : "mdi:alert-outline"}
          aria-hidden="true"
        ></ha-icon>
        <span id=${promptId}>${promptText}</span>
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
                    autocorrect="off"
                    autocapitalize="none"
                    spellcheck="false"
                    enterkeyhint="done"
                    class="kc-input run-plan-input run-confirm-yield-input kc-tabular"
                    data-dry-yield-input="true"
                    placeholder=${_optAttr(t("dry_yield_placeholder"))}
                    ?disabled=${busy}
                    aria-invalid=${dryYieldInvalid ? "true" : "false"}
                    aria-describedby=${dryYieldInvalid ? "run-dry-yield-err" : nothing}
                    .value=${live(yieldDraft)}
                    @input=${(ev: Event) => {
                      onYieldInput((ev.currentTarget as HTMLInputElement).value);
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
      ${
        showStartNewFields
          ? _renderStartNewFields({
              draft: startNewDraft,
              mothers: availableMothers,
              lang,
              busy,
              t,
              onChange: onStartNew,
            })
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
          aria-busy=${isConfirmBusy ? "true" : nothing}
          ?disabled=${busy || dryYieldInvalid}
          @click=${() => onConfirm(pendingAction)}
        >
          ${isConfirmBusy ? t("working_btn") : confirmLabel}
        </button>
      </span>
    </div>
  `;
}

export interface RenderLifecycleBlockContext {
  phase: string | undefined;
  runType?: RunTypeKind;
  pendingAction: RunConfirmAction | null;
  busy: boolean;
  t: RunTranslate;
  onRequestConfirm: (action: RunConfirmAction) => void;
  actionErrorTpl: TemplateResult | typeof nothing;
  confirmBarTpl: TemplateResult | typeof nothing;
}

interface LifecycleActionButtonOptions {
  action: LifecycleAction;
  icon: string;
  label: string;
  primary: boolean;
  confirming: boolean;
  busy: boolean;
  onRequestConfirm: (action: RunConfirmAction) => void;
}

function _renderLifecycleActionButton(opts: LifecycleActionButtonOptions): TemplateResult {
  const { action, icon, label, primary, confirming, busy, onRequestConfirm } = opts;
  const toneClass = primary ? "kc-btn-tonal" : "kc-btn-secondary";
  return html`
    <button
      type="button"
      class="${toneClass} run-action-btn ${confirming ? "is-confirming" : ""}"
      data-lifecycle-action=${action}
      aria-expanded=${confirming ? "true" : "false"}
      aria-controls=${confirming ? `run-confirm-bar-${action}` : nothing}
      ?disabled=${busy}
      @click=${() => onRequestConfirm(action)}
    >
      <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
      <span>${label}</span>
    </button>
  `;
}

export function renderLifecycleBlock(ctx: RenderLifecycleBlockContext): TemplateResult {
  const {
    phase,
    runType,
    pendingAction,
    busy,
    t,
    onRequestConfirm,
    actionErrorTpl,
    confirmBarTpl,
  } = ctx;
  const isMother = runType === "mother";
  const showFinishDrying = !isMother && phase !== "drying" && phase !== "curing";
  const showFinishCuring = !isMother && phase === "drying";

  return html`
    <div class="run-section" data-lifecycle-block="true" data-run-section="lifecycle">
      ${actionErrorTpl}
      ${confirmBarTpl}
      <div class="run-actions-row">
        ${
          showFinishDrying
            ? _renderLifecycleActionButton({
                action: "finish_drying",
                icon: "mdi:flag-checkered",
                label: t("btn_finish_drying"),
                primary: isPrimaryLifecycleAction(phase, "finish_drying"),
                confirming: pendingAction === "finish_drying",
                busy,
                onRequestConfirm,
              })
            : nothing
        }
        ${
          showFinishCuring
            ? _renderLifecycleActionButton({
                action: "finish_curing",
                icon: "mdi:bottle-tonic-outline",
                label: t("btn_finish_curing"),
                primary: isPrimaryLifecycleAction(phase, "finish_curing"),
                confirming: pendingAction === "finish_curing",
                busy,
                onRequestConfirm,
              })
            : nothing
        }
        ${_renderLifecycleActionButton({
          action: "start_new",
          icon: "mdi:sprout-outline",
          label: isMother ? t("btn_retire_mother") : t("btn_start_new"),
          primary: isPrimaryLifecycleAction(phase, "start_new"),
          confirming: pendingAction === "start_new",
          busy,
          onRequestConfirm,
        })}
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

function _renderDayTrigger(
  kind: "run_day" | "phase_day",
  label: string,
  entityId: string | null,
  openDetailsAttr: string | typeof nothing,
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
      title=${openDetailsAttr}
      @click=${() => onOpenMoreInfo(entityId)}
    >
      ${label}
    </button>
  `;
}

export interface RenderTopAlertsContext {
  data: RunOverviewPayload;
  lang: string;
  activeTab: RunCardTab;
  t: RunTranslate;
  onSelectTab: (tab: RunCardTab) => void;
  compact?: boolean;
  onOpenPlan?: (() => void) | null;
}

export function renderRunTopAlerts(ctx: RenderTopAlertsContext): TemplateResult {
  const { data, lang, activeTab, t, onSelectTab, compact = false, onOpenPlan } = ctx;
  // Compact cockpit mode skips the duplicate AKF replace alert already shown in Status + Nav cards.
  const akf = !compact && data.carbon_filter?.status === "replace" ? data.carbon_filter : null;
  const plannedDays = data.phase_plan?.active_phase_due
    ? _positiveInt(activePlannedDays(data.phase_plan))
    : null;
  const hasAlerts = akf !== null || plannedDays !== null;
  const onOpenPlanClick = compact ? _optHandler(onOpenPlan) : () => onSelectTab("plan");
  const hidePlanCtaPlaceholder = !compact && activeTab === "plan";
  const planBtnLabel = t("harvest_slot_open_btn");
  const planCtaAriaLabel = hidePlanCtaPlaceholder
    ? nothing
    : _disambiguatedButtonLabel(planBtnLabel, t("phase_plan_heading"), lang);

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
                  akf
                    ? html`
                        <div
                          class="kc-alert ${akfTone(akf.status, akf.severity) === "error" ? "is-error" : "is-warn"} run-top-alert"
                          data-akf-alert="replace"
                        >
                          <span class="kc-alert-body run-top-alert-body">
                            <ha-icon icon="mdi:air-filter" aria-hidden="true"></ha-icon>
                            <span>
                              ${t("akf_alert_replace", {
                                pct: formatInteger(akfDisplayPercent(akf.wear_pct), lang),
                              })}
                            </span>
                          </span>
                        </div>
                      `
                    : nothing
                }

                ${
                  plannedDays !== null
                    ? html`
                        <div class="kc-alert is-warn run-top-alert run-plan-due" data-phase-plan-due="true">
                          <span class="kc-alert-body run-plan-due-body">
                            <ha-icon icon="mdi:calendar-check-outline" aria-hidden="true"></ha-icon>
                            <span>
                              <strong>
                                ${t("phase_plan_due_badge", {
                                  day: formatInteger(_positiveInt(data.phase_day) ?? 1, lang),
                                  planned: formatInteger(plannedDays, lang),
                                })}
                              </strong>
                              <span class="run-plan-due-note">${t("phase_plan_due_note")}</span>
                            </span>
                          </span>
                          ${
                            onOpenPlanClick
                              ? html`
                                  <button
                                    type="button"
                                    class="kc-btn-secondary run-alert-jump-btn ${hidePlanCtaPlaceholder ? "is-placeholder" : ""}"
                                    data-jump-tab="plan"
                                    aria-label=${planCtaAriaLabel}
                                    aria-hidden=${hidePlanCtaPlaceholder ? "true" : nothing}
                                    tabindex=${hidePlanCtaPlaceholder ? "-1" : nothing}
                                    ?disabled=${hidePlanCtaPlaceholder}
                                    @click=${onOpenPlanClick}
                                  >
                                    ${planBtnLabel}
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
  const slotWindowStr =
    (compact || activeTab !== "plan") &&
    hr &&
    hr.harvest_slot_preference === "end_of_dark_period" &&
    hr.slot_available &&
    hr.slot_open_now
      ? formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang)
      : "";
  const showOpenSlotBanner = Boolean(slotWindowStr);
  const onOpenPlanClick = compact ? _optHandler(onOpenPlan) : () => onSelectTab("plan");
  const slotBtnLabel = t("harvest_slot_open_btn");
  const slotCtaAriaLabel = _disambiguatedButtonLabel(slotBtnLabel, t("harvest_heading"), lang);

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
                  onOpenPlanClick
                    ? html`
                        <button
                          type="button"
                          class="kc-btn-secondary run-alert-jump-btn"
                          data-jump-tab="plan"
                          aria-label=${slotCtaAriaLabel}
                          @click=${onOpenPlanClick}
                        >
                          ${slotBtnLabel}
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

export interface RenderIdentityHeaderContext {
  data: RunOverviewPayload;
  lang?: string;
  t: RunTranslate;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  compact?: boolean;
  onOpenJournal?: (() => void) | null;
  compactTooltip?: string;
}

function _renderRunMetaChips(
  data: RunOverviewPayload,
  lang: string,
  t: RunTranslate,
): TemplateResult | typeof nothing {
  const isMother = data.run_type === "mother";
  const sourceMotherLabel = _optText(data.source_mother_label);
  const cuttingsTotal = _positiveCount(data.total_cuttings_taken);
  const showCuttingsChip = isMother || cuttingsTotal !== null;
  if (!isMother && sourceMotherLabel === null && !showCuttingsChip) {
    return nothing;
  }

  return html`
    <span class="run-meta-chips" data-run-meta-chips="true">
      ${
        isMother
          ? html`
              <span class="kc-chip is-compact run-mother-badge" data-mother-badge="true">
                <ha-icon icon="mdi:sprout" aria-hidden="true"></ha-icon>
                <span>${t("mother_badge")}</span>
              </span>
            `
          : nothing
      }
      ${
        sourceMotherLabel !== null
          ? html`
              <span
                class="kc-chip is-compact run-lineage-badge"
                data-lineage-badge="true"
                title=${sourceMotherLabel}
              >
                <ha-icon icon="mdi:source-branch" aria-hidden="true"></ha-icon>
                <span class="kc-chip-truncate">${t("lineage_badge", { mother: sourceMotherLabel })}</span>
              </span>
            `
          : nothing
      }
      ${
        showCuttingsChip
          ? html`
              <span
                class="kc-chip is-compact run-cuttings-badge kc-tabular"
                data-cuttings-total="true"
              >
                <ha-icon icon="mdi:content-cut" aria-hidden="true"></ha-icon>
                <span>${
                  (cuttingsTotal ?? 0) === 1
                    ? t("cuttings_total_value_one")
                    : t("cuttings_total_value", { count: formatInteger(cuttingsTotal ?? 0, lang) })
                }</span>
              </span>
            `
          : nothing
      }
    </span>
  `;
}

export function renderRunIdentityHeader(ctx: RenderIdentityHeaderContext): TemplateResult {
  const { data, t, onOpenMoreInfo, compact = false, onOpenJournal, compactTooltip } = ctx;
  const lang = _optText(ctx.lang) ?? _optText(data.language) ?? "en";
  const openDetailsAttr = _optAttr(t("open_details"));
  const runDisplayName = _optText(data.display_name) ?? _optText(data.run_name) ?? "";
  const runId = _optText(data.run_id);
  const runTitleTooltip =
    runDisplayName && runId ? `${runDisplayName} (${runId})` : runDisplayName || runId || null;
  const runDayStr = formatInteger(_positiveInt(data.run_day) ?? 1, lang);
  const phaseDayStr = formatInteger(_positiveInt(data.phase_day) ?? 1, lang);
  const plannedDays = _positiveInt(activePlannedDays(data.phase_plan));
  const runDayLabel = t("run_day_short", { day: runDayStr });
  const phaseDayLabel =
    plannedDays !== null
      ? t("phase_day_ratio_short", {
          day: phaseDayStr,
          planned: formatInteger(plannedDays, lang),
        })
      : t("phase_day_short", { day: phaseDayStr });
  const metaChipsTpl = _renderRunMetaChips(data, lang, t);

  if (compact) {
    // Compact cockpit mode omits the redundant phase pill (shown in Growth Phase tile above)
    // and dotted day links, making the entire identity header a clean 1-tap Journal jump.
    const journalBadges: Array<{ icon: string; text: string }> = [];
    const entryCount = _positiveCount(data.journal_entry_count);
    if (entryCount !== null) {
      journalBadges.push({
        icon: "mdi:notebook-outline",
        text:
          entryCount === 1
            ? t("journal_entries_one")
            : t("journal_entries_many", { count: formatInteger(entryCount, lang) }),
      });
    }
    const photoCount = _positiveCount(data.journal_photo_count);
    if (photoCount !== null) {
      journalBadges.push({
        icon: "mdi:image-outline",
        text:
          photoCount === 1
            ? t("journal_photos_one")
            : t("journal_photos_many", { count: formatInteger(photoCount, lang) }),
      });
    }
    const openJournal = _optHandler(onOpenJournal);
    const headTooltip = _optText(compactTooltip) ?? _optText(t("compact_open_journal"));
    const compactInner = html`
      <span class="run-icon-badge" aria-hidden="true">
        <ha-icon icon=${phaseIcon(data.phase)} aria-hidden="true"></ha-icon>
      </span>
      <span class="run-titles">
        <span class="run-title-row">
          <span class="run-name" title=${runTitleTooltip ?? nothing}>${runDisplayName}</span>
        </span>
        <span class="run-compact-meta-row">
          <span class="run-days-row kc-tabular">
            <span class="run-day-static" data-day-btn="run_day">${runDayLabel}</span>
            <span aria-hidden="true">·</span>
            <span class="run-day-static" data-day-btn="phase_day">${phaseDayLabel}</span>
          </span>
          ${
            journalBadges.length > 0
              ? html`<span class="run-compact-journal-row kc-tabular" data-compact-journal-counts="true">${journalBadges.map((badge, idx) => html`${idx > 0 ? html`<span class="kc-sr-only"> · </span>` : nothing}<span class="kc-chip is-compact run-compact-count-badge"><ha-icon icon=${badge.icon} aria-hidden="true"></ha-icon><span>${badge.text}</span></span>`)}</span>`
              : nothing
          }
        </span>
        ${metaChipsTpl}
      </span>
      ${
        openJournal
          ? html`<ha-icon
              class="kc-drill-icon run-head-chevron"
              icon="mdi:chevron-right"
              aria-hidden="true"
            ></ha-icon>`
          : nothing
      }
    `;

    if (openJournal) {
      return html`
        <button
          type="button"
          class="run-head is-clickable"
          data-run-head-nav="true"
          title=${headTooltip ?? nothing}
          @click=${openJournal}
        >
          ${compactInner}
        </button>
      `;
    }
    return html`<div class="run-head">${compactInner}</div>`;
  }

  const phaseLabel = _optText(data.phase_label);
  const runDayEntityId = _optText(data.entities?.run_day);
  const phaseDayEntityId = _optText(data.entities?.phase_day);

  return html`
    <div class="run-head">
      <span class="run-icon-badge" aria-hidden="true">
        <ha-icon icon=${phaseIcon(data.phase)} aria-hidden="true"></ha-icon>
      </span>
      <div class="run-titles">
        <div class="run-title-row">
          <span class="run-name" title=${runTitleTooltip ?? nothing}>${runDisplayName}</span>
          <span class="kc-chip run-phase-pill" title=${phaseLabel ?? nothing}>
            <span class="run-phase-dot" aria-hidden="true"></span>
            <span class="run-phase-pill-text">${phaseLabel ?? ""}</span>
          </span>
        </div>
        <span class="run-days-row kc-tabular ${runDayEntityId !== null ? "has-start-btn" : ""}">
          ${_renderDayTrigger(
            "run_day",
            runDayLabel,
            runDayEntityId,
            openDetailsAttr,
            onOpenMoreInfo,
          )}
          <span aria-hidden="true">·</span>
          ${_renderDayTrigger(
            "phase_day",
            phaseDayLabel,
            phaseDayEntityId,
            openDetailsAttr,
            onOpenMoreInfo,
          )}
        </span>
        ${metaChipsTpl}
      </div>
    </div>
  `;
}

export interface RenderTabsContext {
  data: RunOverviewPayload;
  tabs: readonly RunCardTab[];
  activeTab: RunCardTab;
  t: RunTranslate;
  onSelectTab: (tab: RunCardTab) => void;
  onTabKeyDown: (ev: KeyboardEvent, tab: RunCardTab) => void;
}

export function renderRunTabs(ctx: RenderTabsContext): TemplateResult | typeof nothing {
  const { data, tabs, activeTab, t, onSelectTab, onTabKeyDown } = ctx;
  const validTabs: RunCardTab[] = [];
  if (Array.isArray(tabs)) {
    for (const tab of tabs) {
      if (_VALID_RUN_TABS.has(tab) && !validTabs.includes(tab)) {
        validTabs.push(tab);
      }
    }
  }
  if (validTabs.length <= 1) return nothing;

  // Guarantee exactly one tab holds roving tabindex="0" even if activeTab drops out of the list.
  const effectiveActive = validTabs.includes(activeTab) ? activeTab : validTabs[0];

  const tabLabel = (tab: RunCardTab): string => {
    if (tab === "overview") return t("tab_overview");
    if (tab === "plan") return data.harvest_readiness ? t("tab_plan_harvest") : t("tab_plan");
    return t("tab_energy");
  };

  return html`
    <div class="kc-segmented run-tabs" role="tablist" aria-label=${_optAttr(t("tabs_label"))}>
      ${validTabs.map((tab) => {
        const selected = effectiveActive === tab;
        const badgeTone = resolveTabBadgeTone(tab, data);
        return html`
          <button
            type="button"
            id="run-tab-${tab}"
            class="kc-seg-btn run-tab-btn ${selected ? "is-active" : ""}"
            role="tab"
            aria-selected=${selected ? "true" : "false"}
            aria-controls=${selected ? `run-panel-${tab}` : nothing}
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

export interface RenderStabilityGridContext {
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
  const stabilityEntityId = _optText(data.entities?.stability_score);
  const openDetailsAttr = _optAttr(t("open_details"));
  const currentStability = _nonNegativeFinite(data.stability_current_pct);
  const runAvgStability = _nonNegativeFinite(data.stability_run_avg_pct);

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
          stabilityEntityId !== null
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
      currentStability !== null
        ? html`
            <span class="kc-kpi-val run-kpi-val kc-tabular">
              ${formatPercent(currentStability, 1, lang)}
            </span>
          `
        : html`<span class="kc-kpi-val run-kpi-val is-muted">—</span>`
    }
    <span class="run-kpi-sub is-${stabPres.hintTone}">${stabHint}</span>
  `;

  return html`
    <div class="kc-kpi-grid run-kpi-grid">
      ${
        stabilityEntityId !== null
          ? html`
              <button
                type="button"
                class="kc-kpi-tile run-kpi-tile ${stabTileToneClass}"
                data-kpi="stability_current"
                title=${openDetailsAttr}
                @click=${() => onOpenMoreInfo(stabilityEntityId)}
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
          runAvgStability !== null
            ? html`
                <span class="kc-kpi-val run-kpi-val kc-tabular">
                  ${formatPercent(runAvgStability, 1, lang)}
                </span>
              `
            : html`
                <span class="kc-kpi-val run-kpi-val is-muted">${t("stability_no_avg")}</span>
              `
        }
        <span class="run-kpi-sub">${t("stability_run_avg_hint")}</span>
      </div>
    </div>
  `;
}

export interface RenderOverviewTeasersContext {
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

interface TeaserRowOptions {
  teaserKey: "harvest" | "plan" | "energy";
  jumpTab: "plan" | "energy";
  onClick: (() => void) | null;
  title: string | null;
  content: TemplateResult;
}

function _renderTeaserRow(opts: TeaserRowOptions): TemplateResult {
  const { teaserKey, jumpTab, onClick, title, content } = opts;
  if (!onClick) {
    return html`
      <div class="kc-divider-item run-teaser-btn is-static" data-overview-teaser=${teaserKey}>
        ${content}
      </div>
    `;
  }
  return html`
    <button
      type="button"
      class="kc-divider-item run-teaser-btn"
      data-overview-teaser=${teaserKey}
      data-jump-tab=${jumpTab}
      title=${title ?? nothing}
      @click=${onClick}
    >
      ${content}
    </button>
  `;
}

function _renderHarvestTeaser(
  hr: RunHarvestReadinessPayload,
  lang: string,
  t: RunTranslate,
  compact: boolean,
  compactTooltip: string | undefined,
  onSelectTab: (tab: RunCardTab) => void,
  onOpenCompactHarvest?: (() => void) | null,
): TemplateResult {
  const winTone = harvestWindowTone(hr.window_status);
  const dayRatioKey: RunCardI18nKey =
    hr.reference_basis === "total_day" ? "harvest_total_day_ratio" : "harvest_flower_day_ratio";
  const currentDay = _nonNegativeInt(hr.current_day);
  const windowStart = _nonNegativeInt(hr.window_start_day);
  const windowEnd = _nonNegativeInt(hr.window_end_day);
  const dayRatioText =
    currentDay !== null && windowStart !== null && windowEnd !== null
      ? t(dayRatioKey, {
          day: formatInteger(currentDay, lang),
          start: formatInteger(windowStart, lang),
          end: formatInteger(windowEnd, lang),
        })
      : "—";
  const progressPct = _clampPercent(hr.progress_pct);
  const latest = hr.latest_trichomes ?? null;
  const clearPct = _nonNegativeInt(latest?.clear_pct);
  const cloudyPct = _nonNegativeInt(latest?.cloudy_pct);
  const amberPct = _nonNegativeInt(latest?.amber_pct);
  const triSummary =
    clearPct !== null && cloudyPct !== null && amberPct !== null
      ? `${t("trichome_compact", {
          clear: formatInteger(clearPct, lang),
          cloudy: formatInteger(cloudyPct, lang),
          amber: formatInteger(amberPct, lang),
        })} · ${t(trichomeStageLabelKey(hr.trichome_stage))}`
      : t("trichome_stage_none");
  const onClick = compact ? _optHandler(onOpenCompactHarvest) : () => onSelectTab("plan");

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
          onClick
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

  return _renderTeaserRow({
    teaserKey: "harvest",
    jumpTab: "plan",
    onClick,
    title: _resolveTeaserTitle(compact, compactTooltip, "teaser_open_plan", t),
    content,
  });
}

function _renderPhasePlanTeaser(
  plan: RunPhasePlanPayload,
  lang: string,
  t: RunTranslate,
  compact: boolean,
  compactTooltip: string | undefined,
  onSelectTab: (tab: RunCardTab) => void,
  onOpenCompactPhasePlan?: (() => void) | null,
): TemplateResult {
  const items = Array.isArray(plan.items)
    ? plan.items.filter((item): item is RunPhasePlanItem => Boolean(item))
    : [];
  const totalPlannedDays = _positiveInt(plan.total_planned_days);
  const totalPlannedText =
    totalPlannedDays !== null
      ? t("phase_plan_total", { days: formatInteger(totalPlannedDays, lang) })
      : "";
  let lastCompletedActual: { label: string; daysText: string } | null = null;
  for (const item of items) {
    if (_normalizePlanStatus(item.status) !== "completed" || item.is_actual !== true) continue;
    const compDays = _positiveInt(item.actual_days) ?? _positiveInt(item.planned_days);
    if (compDays === null) continue;
    const daysText = _optText(t("phase_plan_days_short", { days: formatInteger(compDays, lang) }));
    if (!daysText) continue;
    lastCompletedActual = {
      label: _optText(item.label) ?? "",
      daysText,
    };
  }
  const activeItem = items.find((item) => _normalizePlanStatus(item.status) === "active") ?? null;
  const activeActual = _nonNegativeInt(activeItem?.actual_days);
  const activePlanned = _positiveInt(activeItem?.planned_days);
  const activeLabel = _optText(activeItem?.label);
  let activeMeta = lastCompletedActual ? "" : totalPlannedText;
  if (activeActual !== null && activePlanned !== null) {
    const ratio = t("phase_plan_day_ratio", {
      day: formatInteger(activeActual, lang),
      planned: formatInteger(activePlanned, lang),
    });
    activeMeta = activeLabel ? `${activeLabel} · ${ratio}` : ratio;
  }
  const hasMeta = Boolean(lastCompletedActual || activeMeta);
  const onClick = compact ? _optHandler(onOpenCompactPhasePlan) : () => onSelectTab("plan");

  const content = html`
    <span class="run-teaser-top">
      <span class="run-teaser-title">
        <ha-icon icon="mdi:calendar-range-outline" aria-hidden="true"></ha-icon>
        <span>${t("phase_plan_heading")}</span>
      </span>
      <span class="run-teaser-end">
        ${
          totalPlannedText
            ? html`<span class="run-teaser-stat kc-tabular">${totalPlannedText}</span>`
            : nothing
        }
        ${
          onClick
            ? html`<ha-icon
                class="kc-drill-icon"
                icon="mdi:chevron-right"
                aria-hidden="true"
              ></ha-icon>`
            : nothing
        }
      </span>
    </span>
    ${
      items.length > 0
        ? html`
            <span class="run-mini-plan-bar" aria-hidden="true">
              ${items.map((item) => {
                const statusClass = _normalizePlanStatus(item.status);
                const isActualCompleted = statusClass === "completed" && item.is_actual === true;
                const flexWeight =
                  (isActualCompleted ? _positiveInt(item.actual_days) : null) ??
                  _positiveInt(item.planned_days) ??
                  1;
                return html`
                  <span
                    class="run-plan-bar-seg is-${statusClass} ${item.due ? "is-due" : ""}"
                    style="flex: ${flexWeight} 0 0; --run-seg-color: ${phaseAccentColor(item.phase)}"
                  ></span>
                `;
              })}
            </span>
          `
        : nothing
    }
    ${
      hasMeta
        ? html`
            <span class="run-teaser-meta kc-tabular">
              ${
                lastCompletedActual
                  ? html`
                      <span class="run-teaser-actual" data-teaser-actual="true">
                        <span>${lastCompletedActual.label ? `${lastCompletedActual.label} ${lastCompletedActual.daysText}` : lastCompletedActual.daysText}</span>
                        <ha-icon class="run-plan-done-icon" icon="mdi:check" aria-hidden="true"></ha-icon>
                      </span>
                      ${activeMeta ? html`<span aria-hidden="true">·</span>` : nothing}
                    `
                  : nothing
              }
              ${activeMeta ? html`<span>${activeMeta}</span>` : nothing}
            </span>
          `
        : nothing
    }
  `;

  return _renderTeaserRow({
    teaserKey: "plan",
    jumpTab: "plan",
    onClick,
    title: _resolveTeaserTitle(compact, compactTooltip, "teaser_open_phase_plan", t),
    content,
  });
}

function _renderEnergyTeaser(
  energy: RunEnergyPayload,
  lang: string,
  t: RunTranslate,
  compact: boolean,
  compactTooltip: string | undefined,
  onSelectTab: (tab: RunCardTab) => void,
  onOpenCompactEnergy?: (() => void) | null,
  isRolling30d = false,
): TemplateResult {
  const projectedCost = _nonNegativeFinite(energy.projected_cost);
  const warmupHours = _nonNegativeFinite(energy.warmup_remaining_hours);
  const isFinalTotal = !isRolling30d && _nonNegativeFinite(energy.assumed_remaining_days) === 0;
  let forecastPart: string;
  if (energy.warmup_complete && projectedCost !== null) {
    forecastPart = isFinalTotal
      ? t("cost_forecast_final")
      : isRolling30d
        ? `${t("cost_rolling_30d_title")} ${formatCurrency(projectedCost, energy.currency, lang)}`
        : t("teaser_forecast_short", {
            cost: formatCurrency(projectedCost, energy.currency, lang),
          });
  } else if (warmupHours !== null && warmupHours > 0) {
    forecastPart = t("cost_warmup", {
      hours: formatInteger(Math.ceil(warmupHours), lang),
    });
  } else {
    forecastPart = t("cost_no_usage");
  }

  const runCostFormatted = formatCurrency(
    _nonNegativeFinite(energy.run_cost) ?? Number.NaN,
    energy.currency,
    lang,
  );
  const runEnergyFormatted = formatEnergyKwh(
    _nonNegativeFinite(energy.run_energy_kwh) ?? Number.NaN,
    lang,
  );
  const runSummary = `${runCostFormatted} · ${runEnergyFormatted}`;
  const onClick = compact ? _optHandler(onOpenCompactEnergy) : () => onSelectTab("energy");

  // Compact cockpit mode omits live wattage here so Card 1 remains the single live-power readout.
  // Explicit backend unavailability takes precedence so stale or zero readings never mask an offline sensor.
  const showPowerError = !compact && Boolean(energy.live_power_unavailable);
  const livePowerW = !compact && !showPowerError ? _nonNegativeFinite(energy.live_power_w) : null;

  const content = html`
    <span class="run-teaser-top">
      <span class="run-teaser-title">
        <ha-icon icon="mdi:lightning-bolt-outline" aria-hidden="true"></ha-icon>
        <span>${t("energy_heading")}</span>
      </span>
      <span class="run-teaser-end">
        ${
          showPowerError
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
            : livePowerW !== null
              ? html`
                  <span class="run-teaser-watts kc-tabular">
                    ${formatWatts(livePowerW, lang)}
                  </span>
                `
              : nothing
        }
        ${
          onClick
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

  return _renderTeaserRow({
    teaserKey: "energy",
    jumpTab: "energy",
    onClick,
    title: _resolveTeaserTitle(compact, compactTooltip, "teaser_open_energy", t),
    content,
  });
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

  const planOrHarvestTpl = hr
    ? _renderHarvestTeaser(hr, lang, t, compact, compactTooltip, onSelectTab, onOpenCompactHarvest)
    : plan
      ? _renderPhasePlanTeaser(
          plan,
          lang,
          t,
          compact,
          compactTooltip,
          onSelectTab,
          onOpenCompactPhasePlan,
        )
      : nothing;

  const isRolling30d = energy?.forecast_method === "rolling_30d" || data.run_type === "mother";
  const energyTpl = energy
    ? _renderEnergyTeaser(
        energy,
        lang,
        t,
        compact,
        compactTooltip,
        onSelectTab,
        onOpenCompactEnergy,
        isRolling30d,
      )
    : nothing;

  return html`
    <div class="run-teaser-section" data-overview-teasers="true">
      <div class="kc-divider-list run-teaser-list">
        ${planOrHarvestTpl}
        ${energyTpl}
        ${trailingRowTpl}
      </div>
    </div>
  `;
}
