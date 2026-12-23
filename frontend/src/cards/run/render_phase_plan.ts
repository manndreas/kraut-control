/**
 * Gradual lights-on shift badge and decluttered proportional phase plan
 * renderers for `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { LightsOnShiftPayload, RunPhasePlanPayload } from "../../types.ts";
import { phaseAccentColor } from "./helpers.ts";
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
                class="kc-btn-secondary run-compact-btn run-shift-cancel-btn"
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
  renderActionError: () => TemplateResult | typeof nothing;
  renderConfirmBar: () => TemplateResult | typeof nothing;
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
    renderActionError,
    renderConfirmBar,
  } = ctx;

  return html`
    <div
      class=${isFirstInTab ? "run-tab-section" : "run-section"}
      data-phase-plan-block="true"
    >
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
                  class="kc-btn-secondary run-compact-btn run-plan-edit-btn"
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

      <div
        class="run-plan-bar"
        role="img"
        aria-label=${t("phase_plan_bar_aria", { days: plan.total_planned_days })}
      >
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
              class="run-plan-bar-seg is-${item.status} ${item.due ? "is-due" : ""}"
              style="flex: ${Math.max(1, item.planned_days)} 0 0; --run-seg-color: ${phaseAccentColor(item.phase)}"
              title="${item.label}: ${daysText}"
            ></span>
          `;
        })}
      </div>

      <div class="kc-divider-list run-plan-list" role="list">
        ${plan.items.map((item) => {
          const daysText =
            item.status === "active" && item.actual_days != null
              ? t("phase_plan_day_ratio", {
                  day: item.actual_days,
                  planned: item.planned_days,
                })
              : t("phase_plan_days_short", { days: item.planned_days });
          const rowStateClass =
            item.status === "active" ? (item.due ? "is-warn" : "is-active") : "";
          return html`
            <div
              class="kc-divider-item run-plan-row is-${item.status} ${rowStateClass} ${item.is_custom ? "is-custom" : ""}"
              role="listitem"
              aria-current=${item.status === "active" ? "step" : nothing}
              data-plan-phase=${item.phase}
              data-plan-status=${item.status}
            >
              <span class="run-plan-row-main">
                <span
                  class="run-plan-dot"
                  style="--run-seg-color: ${phaseAccentColor(item.phase)}"
                  aria-hidden="true"
                ></span>
                <span class="run-plan-step-name">${item.label}</span>
                ${
                  item.is_custom
                    ? html`<span class="kc-badge run-plan-custom-tag">${t("phase_plan_custom_badge")}</span>`
                    : nothing
                }
              </span>
              <span class="run-plan-step-days kc-tabular">
                ${
                  item.status === "completed"
                    ? html`<ha-icon
                        class="run-plan-done-icon"
                        icon="mdi:check"
                        aria-hidden="true"
                      ></ha-icon>`
                    : nothing
                }
                <span>${daysText}</span>
              </span>
            </div>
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
