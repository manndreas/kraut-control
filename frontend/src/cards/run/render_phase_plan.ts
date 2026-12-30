/**
 * Gradual lights-on shift badge and decluttered proportional phase plan
 * renderers for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type {
  LightsOnShiftPayload,
  RunPhasePlanItem,
  RunPhasePlanPayload,
  RunPhasePlanStatus,
} from "../../types.ts";
import { phaseAccentColor } from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

const _MIN_PLAN_DAYS = 1;
const _MAX_PLAN_DAYS = 365;
const _MAX_DIRECT_FLEX_WEIGHT = 10_000;
const _STRICT_UNSIGNED_INT_RE = /^\d+$/;

// Null-prototype frozen lookup ensures malformed status strings and Object.prototype keys never match.
const _VALID_PLAN_STATUSES: Readonly<Record<RunPhasePlanStatus, true>> = Object.freeze(
  Object.assign(Object.create(null) as Record<RunPhasePlanStatus, true>, {
    completed: true,
    active: true,
    upcoming: true,
  } as const satisfies Readonly<Record<RunPhasePlanStatus, true>>),
);

export interface ParsedPhasePlanDays {
  readonly empty: boolean;
  readonly valid: boolean;
  readonly value: number | null;
}

export interface RenderShiftRowContext {
  shift: LightsOnShiftPayload;
  hasTargetEntity: boolean;
  isConfirmingCancel: boolean;
  busy: boolean;
  t: RunTranslate;
  onRequestCancel: () => void;
  confirmBarTpl: TemplateResult | typeof nothing;
  actionErrorTpl: TemplateResult | typeof nothing;
}

export interface RenderPhasePlanContext {
  plan: RunPhasePlanPayload;
  isFirstInTab: boolean;
  hasTargetEntity: boolean;
  editingPlan: boolean;
  planDraft: Readonly<Record<string, string>>;
  savingPlan: boolean;
  busy: boolean;
  isConfirmingReset: boolean;
  t: RunTranslate;
  onToggleEditor: () => void;
  onPlanInput: (phase: string, ev: Event) => void;
  onPlanBlur: (phase: string, fallbackDays: number) => void;
  onSavePlan: () => void;
  onRequestReset: () => void;
  actionErrorTpl: TemplateResult | typeof nothing;
  confirmBarTpl: TemplateResult | typeof nothing;
}

interface NormalizedPhasePlanItem {
  readonly phase: string;
  readonly label: string;
  readonly color: string;
  readonly status: RunPhasePlanStatus;
  readonly due: boolean;
  readonly isCustom: boolean;
  readonly isActual: boolean;
  readonly plannedDays: number | null;
  readonly effectiveDays: number | null;
  readonly fallbackDays: number;
  readonly flexGrow: number;
  readonly daysText: string;
  readonly segTitle: string;
  readonly inputId: string | null;
  readonly draftValue: string;
  readonly draftState: ParsedPhasePlanDays;
  readonly showDraftError: boolean;
}

type EditablePhasePlanItem = NormalizedPhasePlanItem & { readonly inputId: string };

interface RenderPlanEditorOptions {
  editableItems: readonly EditablePhasePlanItem[];
  savingPlan: boolean;
  busy: boolean;
  isConfirmingReset: boolean;
  t: RunTranslate;
  onPlanInput: (phase: string, ev: Event) => void;
  onPlanBlur: (phase: string, fallbackDays: number) => void;
  onSavePlan: () => void;
  onRequestReset: () => void;
  confirmBarTpl: TemplateResult | typeof nothing;
}

function _optText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function _optAttr(value: string | null | undefined): string | typeof nothing {
  return _optText(value) ?? nothing;
}

function _nonNegativeFiniteInt(value: number | null | undefined): number | null {
  // Adding 0 normalizes -0 to +0 so downstream text and CSS attributes stay sign-clean.
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.round(value) + 0
    : null;
}

function _normalizePlanStatus(raw: string | null | undefined): RunPhasePlanStatus {
  return typeof raw === "string" && Object.hasOwn(_VALID_PLAN_STATUSES, raw)
    ? (raw as RunPhasePlanStatus)
    : "upcoming";
}

function _readDraftValue(
  planDraft: Readonly<Record<string, string>> | null | undefined,
  phase: string,
): string | undefined {
  if (!planDraft || typeof planDraft !== "object" || !Object.hasOwn(planDraft, phase)) {
    return undefined;
  }
  const value = planDraft[phase];
  return typeof value === "string" ? value : undefined;
}

function _buildInputId(phase: string, usedIds: Set<string>): string {
  const slug = phase
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = `run-plan-input-${slug || "phase"}`;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

/** Parse and validate a phase plan duration draft string (whole number in 1..365). */
export function parsePhasePlanDaysDraft(raw: string): ParsedPhasePlanDays {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return { empty: true, valid: false, value: null };
  // Require unsigned ASCII digits so "14.5", "1e2", "0x0f", and "+14" fail cleanly.
  if (!_STRICT_UNSIGNED_INT_RE.test(trimmed)) {
    return { empty: false, valid: false, value: null };
  }
  const parsed = Number(trimmed);
  const valid = parsed >= _MIN_PLAN_DAYS && parsed <= _MAX_PLAN_DAYS;
  return { empty: false, valid, value: valid ? parsed : null };
}

function _formatItemDaysText(
  status: RunPhasePlanStatus,
  plannedDays: number | null,
  actualDays: number | null,
  isActual: boolean,
  t: RunTranslate,
): string {
  if (status === "active" && actualDays !== null) {
    const planned = plannedDays ?? "—";
    return (
      _optText(
        t("phase_plan_day_ratio", {
          day: actualDays,
          planned,
        }),
      ) ?? `${actualDays}/${planned}`
    );
  }
  const displayDays = isActual ? (actualDays ?? plannedDays) : plannedDays;
  if (displayDays !== null) {
    return _optText(t("phase_plan_days_short", { days: displayDays })) ?? String(displayDays);
  }
  return "—";
}

function _isEditableItem(item: NormalizedPhasePlanItem): item is EditablePhasePlanItem {
  return item.inputId !== null;
}

function _normalizePhasePlanItems(
  rawItems: readonly RunPhasePlanItem[] | null | undefined,
  planDraft: Readonly<Record<string, string>> | null | undefined,
  t: RunTranslate,
): NormalizedPhasePlanItem[] {
  if (!Array.isArray(rawItems)) return [];

  const usedIds = new Set<string>();
  const staged: Array<{
    item: Omit<NormalizedPhasePlanItem, "flexGrow">;
    rawWeight: number;
  }> = [];
  let maxWeight = 1;

  for (const raw of rawItems) {
    if (!raw || typeof raw !== "object") continue;
    const phase = _optText(raw.phase) ?? "";
    const label = _optText(raw.label) ?? (phase ? phase.replaceAll("_", " ") : "—");
    const status = _normalizePlanStatus(raw.status);
    const due = status === "active" && raw.due === true;
    const isCustom = raw.is_custom === true;
    const plannedDays = _nonNegativeFiniteInt(raw.planned_days);
    const actualDays = _nonNegativeFiniteInt(raw.actual_days);
    const isActual =
      status === "completed" &&
      (raw.is_actual === true || (raw.is_actual === undefined && actualDays !== null));
    const effectiveDays = isActual ? (actualDays ?? plannedDays) : plannedDays;
    const fallbackDays =
      plannedDays !== null && plannedDays >= _MIN_PLAN_DAYS
        ? Math.min(_MAX_PLAN_DAYS, plannedDays)
        : _MIN_PLAN_DAYS;
    const rawWeight = effectiveDays !== null && effectiveDays > 0 ? effectiveDays : 1;
    if (rawWeight > maxWeight) maxWeight = rawWeight;

    const daysText = _formatItemDaysText(status, plannedDays, actualDays, isActual, t);
    const inputId = phase ? _buildInputId(phase, usedIds) : null;
    const draftValue = phase ? (_readDraftValue(planDraft, phase) ?? String(fallbackDays)) : "";
    const draftState = phase
      ? parsePhasePlanDaysDraft(draftValue)
      : { empty: true, valid: true, value: null };

    staged.push({
      rawWeight,
      item: {
        phase,
        label,
        color: phaseAccentColor(phase),
        status,
        due,
        isCustom,
        isActual,
        plannedDays,
        effectiveDays,
        fallbackDays,
        daysText,
        segTitle: `${label}: ${daysText}`,
        inputId,
        draftValue,
        draftState,
        showDraftError: phase !== "" && !draftState.empty && !draftState.valid,
      },
    });
  }

  return staged.map(({ item, rawWeight }) => ({
    ...item,
    // Scale extreme payloads relative to maxWeight so CSS flex-grow stays finite and proportional.
    flexGrow:
      maxWeight > _MAX_DIRECT_FLEX_WEIGHT
        ? Math.max(1, Math.round((rawWeight / maxWeight) * 1000))
        : rawWeight,
  }));
}

function _resolveTotalPlannedDays(
  plan: RunPhasePlanPayload,
  items: readonly NormalizedPhasePlanItem[],
): number | null {
  const explicit = _nonNegativeFiniteInt(plan.total_planned_days);
  if (explicit !== null) return explicit;
  let sum = 0;
  let hasAny = false;
  for (const item of items) {
    if (item.effectiveDays !== null) {
      sum += item.effectiveDays;
      hasAny = true;
    }
  }
  return hasAny && Number.isFinite(sum) ? sum + 0 : null;
}

function _buildBarAriaLabel(
  totalPlannedDays: number | null,
  items: readonly NormalizedPhasePlanItem[],
  t: RunTranslate,
): string {
  const base =
    totalPlannedDays !== null
      ? (_optText(t("phase_plan_bar_aria", { days: totalPlannedDays })) ??
        _optText(t("phase_plan_heading")))
      : _optText(t("phase_plan_heading"));
  const summary = items.map((item) => `${item.label} ${item.daysText}`).join(", ");
  return base ? `${base}: ${summary}` : summary;
}

function _renderPlanEditor(opts: RenderPlanEditorOptions): TemplateResult {
  const {
    editableItems,
    savingPlan,
    busy,
    isConfirmingReset,
    t,
    onPlanInput,
    onPlanBlur,
    onSavePlan,
    onRequestReset,
    confirmBarTpl,
  } = opts;

  const firstInvalidItem = editableItems.find((item) => !item.draftState.valid) ?? null;
  const invalidErrorItems = editableItems.filter((item) => item.showDraftError);
  const showEditorError = invalidErrorItems.length > 0;
  const rangeText =
    _optText(t("phase_plan_days_short", { days: `${_MIN_PLAN_DAYS}–${_MAX_PLAN_DAYS}` })) ??
    `${_MIN_PLAN_DAYS}–${_MAX_PLAN_DAYS}`;
  const editorErrorText = showEditorError
    ? `${invalidErrorItems.map((item) => item.label).join(", ")}: ${rangeText}`
    : "";
  const disabled = savingPlan || busy;

  return html`
    <form
      id="run-plan-editor"
      class="run-plan-editor"
      data-phase-plan-editor="true"
      aria-labelledby="run-plan-heading"
      aria-busy=${savingPlan ? "true" : nothing}
      novalidate
      @submit=${(ev: Event) => {
        ev.preventDefault();
        if (disabled) return;
        if (firstInvalidItem) {
          const form = ev.currentTarget as HTMLFormElement;
          const invalidInput = form.querySelector<HTMLInputElement>(`#${firstInvalidItem.inputId}`);
          invalidInput?.focus();
          return;
        }
        onSavePlan();
      }}
    >
      <div class="run-plan-editor-grid">
        ${editableItems.map(
          (item) => html`
            <label class="run-plan-field" for=${item.inputId}>
              <span class="run-plan-field-lbl">${item.label}</span>
              <input
                id=${item.inputId}
                name=${item.phase}
                type="number"
                inputmode="numeric"
                autocomplete="off"
                class="kc-input run-plan-input kc-tabular"
                min=${String(_MIN_PLAN_DAYS)}
                max=${String(_MAX_PLAN_DAYS)}
                step="1"
                data-plan-input=${item.phase}
                aria-invalid=${item.showDraftError ? "true" : "false"}
                aria-describedby=${item.showDraftError ? "run-plan-editor-err" : nothing}
                ?disabled=${disabled}
                .value=${live(item.draftValue)}
                @input=${(ev: Event) => onPlanInput(item.phase, ev)}
                @change=${(ev: Event) => onPlanInput(item.phase, ev)}
                @blur=${() => onPlanBlur(item.phase, item.fallbackDays)}
              />
            </label>
          `,
        )}
      </div>
      <div class="kc-live-region ${showEditorError ? "" : "is-empty"}" role="alert">
        ${
          showEditorError
            ? html`
                <span
                  id="run-plan-editor-err"
                  class="run-confirm-yield-err kc-tabular"
                  data-phase-plan-err="true"
                >
                  ${editorErrorText}
                </span>
              `
            : nothing
        }
      </div>
      <div class="run-plan-editor-actions">
        <button
          type="submit"
          class="kc-btn-tonal"
          data-phase-plan-save="true"
          aria-busy=${savingPlan ? "true" : nothing}
          ?disabled=${disabled || firstInvalidItem !== null}
        >
          ${t(savingPlan ? "phase_plan_saving" : "phase_plan_save_btn")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary"
          data-phase-plan-reset="true"
          aria-expanded=${isConfirmingReset ? "true" : "false"}
          aria-busy=${isConfirmingReset && busy ? "true" : nothing}
          ?disabled=${disabled}
          @click=${onRequestReset}
        >
          ${t("phase_plan_reset_btn")}
        </button>
      </div>
      ${confirmBarTpl}
    </form>
  `;
}

export function renderShiftRow(ctx: RenderShiftRowContext): TemplateResult {
  const {
    shift,
    hasTargetEntity,
    isConfirmingCancel,
    busy,
    t,
    onRequestCancel,
    confirmBarTpl,
    actionErrorTpl,
  } = ctx;

  const currentTime = _optText(shift.current_time) ?? "—";
  const targetTime = _optText(shift.target_time) ?? "—";
  const doneSteps = _nonNegativeFiniteInt(shift.completed_steps) ?? "—";
  const totalSteps = _nonNegativeFiniteInt(shift.total_steps) ?? "—";

  return html`
    <div class="run-shift-row" data-run-lights-on-shift="true">
      <span class="kc-chip run-shift-chip kc-tabular">
        <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
        <span>
          ${t("shift_badge", {
            current: currentTime,
            target: targetTime,
            done: doneSteps,
            total: totalSteps,
          })}
        </span>
      </span>
      ${
        hasTargetEntity
          ? html`
              <button
                type="button"
                class="kc-btn-secondary run-compact-btn run-shift-cancel-btn"
                data-run-cancel-shift="true"
                aria-expanded=${isConfirmingCancel ? "true" : "false"}
                aria-busy=${isConfirmingCancel && busy ? "true" : nothing}
                ?disabled=${busy}
                @click=${onRequestCancel}
              >
                ${t("shift_cancel_btn")}
              </button>
            `
          : nothing
      }
    </div>
    ${confirmBarTpl}
    ${actionErrorTpl}
  `;
}

export function renderPhasePlanBlock(ctx: RenderPhasePlanContext): TemplateResult {
  const {
    plan,
    isFirstInTab,
    hasTargetEntity,
    editingPlan,
    planDraft,
    savingPlan,
    busy,
    isConfirmingReset,
    t,
    onToggleEditor,
    onPlanInput,
    onPlanBlur,
    onSavePlan,
    onRequestReset,
    actionErrorTpl,
    confirmBarTpl,
  } = ctx;

  const items = _normalizePhasePlanItems(plan.items, planDraft, t);
  const editableItems = items.filter(_isEditableItem);
  const totalPlannedDays = _resolveTotalPlannedDays(plan, items);
  const totalText =
    totalPlannedDays !== null ? _optText(t("phase_plan_total", { days: totalPlannedDays })) : null;
  const showEditor = editingPlan && editableItems.length > 0;
  const showToggleBtn = hasTargetEntity && (editableItems.length > 0 || editingPlan);

  const headingText = _optText(t("phase_plan_heading"));
  const toggleText = t(editingPlan ? "phase_plan_close_btn" : "phase_plan_edit_btn");
  const cleanToggleText = _optText(toggleText);
  // Keep visible "Close" verbatim at the start of the accessible name (WCAG 2.5.3) while disambiguating multiple Close toggles on the Plan tab.
  const toggleAriaLabel =
    editingPlan && cleanToggleText && headingText ? `${cleanToggleText}: ${headingText}` : nothing;

  return html`
    <div
      class=${isFirstInTab ? "run-tab-section" : "run-section"}
      data-phase-plan-block="true"
      data-run-section="plan"
    >
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:calendar-range-outline" aria-hidden="true"></ha-icon>
          <span id="run-plan-heading">${t("phase_plan_heading")}</span>
          ${
            totalText !== null
              ? html`
                  <span class="run-plan-total kc-tabular">
                    <span aria-hidden="true">·</span>
                    ${totalText}
                  </span>
                `
              : nothing
          }
        </span>
        ${
          showToggleBtn
            ? html`
                <button
                  type="button"
                  class="kc-btn-secondary run-compact-btn run-plan-edit-btn"
                  data-phase-plan-toggle="true"
                  aria-expanded=${showEditor ? "true" : "false"}
                  aria-controls=${showEditor ? "run-plan-editor" : nothing}
                  aria-label=${toggleAriaLabel}
                  @click=${onToggleEditor}
                >
                  <ha-icon
                    icon=${editingPlan ? "mdi:close" : "mdi:pencil-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>${toggleText}</span>
                </button>
              `
            : nothing
        }
      </div>

      ${
        items.length > 0
          ? html`
              <div
                class="run-plan-bar"
                role="img"
                aria-label=${_buildBarAriaLabel(totalPlannedDays, items, t)}
              >
                ${items.map((item) => {
                  const segClass = [
                    "run-plan-bar-seg",
                    `is-${item.status}`,
                    item.due ? "is-due" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return html`
                    <span
                      class=${segClass}
                      style="flex: ${item.flexGrow} 0 0; --run-seg-color: ${item.color}"
                      title=${item.segTitle}
                      aria-hidden="true"
                    ></span>
                  `;
                })}
              </div>

              <div
                class="kc-divider-list run-plan-list"
                role="list"
                aria-labelledby="run-plan-heading"
              >
                ${items.map((item) => {
                  const rowClass = [
                    "kc-divider-item",
                    "run-plan-row",
                    `is-${item.status}`,
                    item.due ? "is-warn" : "",
                    item.isCustom ? "is-custom" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return html`
                    <div
                      class=${rowClass}
                      role="listitem"
                      aria-current=${item.status === "active" ? "step" : nothing}
                      data-plan-phase=${_optAttr(item.phase)}
                      data-plan-status=${item.status}
                      data-plan-actual=${item.isActual ? "true" : nothing}
                    >
                      <span class="run-plan-row-main">
                        <span
                          class="run-plan-dot"
                          style="--run-seg-color: ${item.color}"
                          aria-hidden="true"
                        ></span>
                        <span class="run-plan-step-name">${item.label}</span>
                        ${
                          item.isCustom
                            ? html`<span class="kc-badge run-plan-custom-tag">${t("phase_plan_custom_badge")}</span>`
                            : nothing
                        }
                      </span>
                      <span
                        class="run-plan-step-days kc-tabular ${item.status === "completed" && !item.isActual ? "is-unconfirmed" : ""}"
                      >
                        <span>${item.daysText}</span>
                        ${
                          item.isActual
                            ? html`<ha-icon
                                class="run-plan-done-icon"
                                icon="mdi:check"
                                aria-hidden="true"
                              ></ha-icon>`
                            : nothing
                        }
                      </span>
                    </div>
                  `;
                })}
              </div>
            `
          : nothing
      }

      ${actionErrorTpl}

      ${
        showEditor
          ? _renderPlanEditor({
              editableItems,
              savingPlan,
              busy,
              isConfirmingReset,
              t,
              onPlanInput,
              onPlanBlur,
              onSavePlan,
              onRequestReset,
              confirmBarTpl,
            })
          : confirmBarTpl
      }
    </div>
  `;
}
