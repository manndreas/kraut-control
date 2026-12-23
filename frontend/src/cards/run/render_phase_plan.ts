/**
 * Gradual lights-on shift badge and editable phase plan renderers for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { LightsOnShiftPayload, RunOverviewPayload, RunPhasePlanPayload } from "../../types.ts";
import type { RunTranslate } from "./render_energy.ts";

export interface RenderShiftRowContext {
  shift: LightsOnShiftPayload;
  hasTargetEntity: boolean;
  isConfirmingCancel: boolean;
  busy: boolean;
  t: RunTranslate;
  onRequestCancel: () => void;
  renderConfirmBar: () => TemplateResult | typeof nothing;
  renderActionError: () => TemplateResult | typeof nothing;
}

export function renderShiftRow(ctx: RenderShiftRowContext): TemplateResult {
  const {
    shift,
    hasTargetEntity,
    isConfirmingCancel,
    busy,
    t,
    onRequestCancel,
    renderConfirmBar,
    renderActionError,
  } = ctx;

  return html`
    <div class="run-shift-row" data-run-lights-on-shift="true">
      <span class="kc-chip run-shift-chip">
        <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
        <span>
          ${t("shift_badge", {
            current: shift.current_time,
            target: shift.target_time,
            done: shift.completed_steps,
            total: shift.total_steps,
          })}
        </span>
      </span>
      ${
        hasTargetEntity
          ? html`
              <button
                type="button"
                class="kc-btn-secondary run-shift-cancel-btn"
                data-run-cancel-shift="true"
                aria-expanded=${isConfirmingCancel ? "true" : "false"}
                ?disabled=${busy}
                @click=${onRequestCancel}
              >
                ${t("shift_cancel_btn")}
              </button>
            `
          : nothing
      }
    </div>
    ${renderConfirmBar()}
    ${renderActionError()}
  `;
}

export interface RenderPhasePlanContext {
  data: RunOverviewPayload;
  plan: RunPhasePlanPayload;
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
  renderActionError: () => TemplateResult | typeof nothing;
  renderConfirmBar: () => TemplateResult | typeof nothing;
}

export function renderPhasePlanBlock(ctx: RenderPhasePlanContext): TemplateResult {
  const {
    data,
    plan,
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
    renderActionError,
    renderConfirmBar,
  } = ctx;

  return html`
    <div class="run-section" data-phase-plan-block="true">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:calendar-range-outline" aria-hidden="true"></ha-icon>
          <span>${t("phase_plan_heading")}</span>
          <span class="run-plan-total kc-tabular">
            · ${t("phase_plan_total", { days: plan.total_planned_days })}
          </span>
        </span>
        ${
          hasTargetEntity
            ? html`
                <button
                  type="button"
                  class="kc-btn-secondary run-plan-edit-btn"
                  data-phase-plan-toggle="true"
                  aria-expanded=${editingPlan ? "true" : "false"}
                  @click=${onToggleEditor}
                >
                  <ha-icon
                    icon=${editingPlan ? "mdi:close" : "mdi:pencil-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${t(editingPlan ? "phase_plan_close_btn" : "phase_plan_edit_btn")}
                  </span>
                </button>
              `
            : nothing
        }
      </div>

      ${
        plan.active_phase_due && plan.active_planned_days
          ? html`
              <div class="kc-alert is-warn run-plan-due" role="status" data-phase-plan-due="true">
                <span class="kc-alert-body run-plan-due-body">
                  <ha-icon icon="mdi:calendar-check-outline" aria-hidden="true"></ha-icon>
                  <span>
                    <strong>
                      ${t("phase_plan_due_badge", {
                        day: data.phase_day ?? 1,
                        planned: plan.active_planned_days,
                      })}
                    </strong>
                    <span class="run-plan-due-note">${t("phase_plan_due_note")}</span>
                  </span>
                </span>
              </div>
            `
          : nothing
      }

      <div class="run-plan-track" role="list">
        ${plan.items.map((item) => {
          const daysText =
            item.status === "active" && item.actual_days != null
              ? t("phase_plan_day_ratio", {
                  day: item.actual_days,
                  planned: item.planned_days,
                })
              : t("phase_plan_days_short", { days: item.planned_days });
          return html`
            <span
              class="run-plan-step is-${item.status} ${item.due ? "is-due" : ""} ${item.is_custom ? "is-custom" : ""}"
              role="listitem"
              aria-current=${item.status === "active" ? "step" : nothing}
              data-plan-phase=${item.phase}
              data-plan-status=${item.status}
            >
              <span class="run-plan-step-name">${item.label}</span>
              <span class="run-plan-step-days kc-tabular">${daysText}</span>
            </span>
          `;
        })}
      </div>

      ${renderActionError()}

      ${
        editingPlan
          ? html`
              <form
                class="run-plan-editor"
                data-phase-plan-editor="true"
                @submit=${(ev: Event) => {
                  ev.preventDefault();
                  onSavePlan();
                }}
              >
                <div class="run-plan-editor-grid">
                  ${plan.items.map(
                    (item) => html`
                      <label class="run-plan-field">
                        <span class="run-plan-field-lbl">${item.label}</span>
                        <input
                          type="number"
                          class="run-plan-input kc-tabular"
                          min="1"
                          max="365"
                          step="1"
                          data-plan-input=${item.phase}
                          .value=${live(planDraft[item.phase] ?? String(item.planned_days))}
                          @input=${(ev: Event) => onPlanInput(item.phase, ev)}
                          @change=${(ev: Event) => onPlanInput(item.phase, ev)}
                          @blur=${() => onPlanBlur(item.phase, item.planned_days)}
                        />
                      </label>
                    `,
                  )}
                </div>
                <div class="run-plan-editor-actions">
                  <button
                    type="submit"
                    class="kc-btn-tonal"
                    data-phase-plan-save="true"
                    ?disabled=${savingPlan || busy}
                  >
                    ${t(savingPlan ? "phase_plan_saving" : "phase_plan_save_btn")}
                  </button>
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-phase-plan-reset="true"
                    aria-expanded=${isConfirmingReset ? "true" : "false"}
                    ?disabled=${savingPlan || busy}
                    @click=${onRequestReset}
                  >
                    ${t("phase_plan_reset_btn")}
                  </button>
                </div>
                ${renderConfirmBar()}
              </form>
            `
          : nothing
      }
    </div>
  `;
}
