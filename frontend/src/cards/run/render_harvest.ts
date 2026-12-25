/**
 * Decluttered advisory harvest readiness block (harvest window, unified target
 * day trigger, flat divider-separated trichome readout & quick logger, live
 * 2-item pre-harvest checklist, and segmented harvest-slot selector) for
 * `custom:kraut-control-run-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { RunCardI18nKey } from "../../generated/i18n/run_card.ts";
import { parseTrichomeSplit, renderTrichomeBar } from "../../shared/trichome.ts";
import type { HarvestSlotPreference, RunHarvestReadinessPayload } from "../../types.ts";
import {
  dryingReadinessLabelKey,
  formatDryingDetail,
  formatSlotWindowLocal,
  harvestWindowLabelKey,
  harvestWindowTone,
  parseHarvestTargetDay,
  trichomeStageLabelKey,
} from "./helpers.ts";
import type { RunTranslate } from "./render_energy.ts";

interface RenderHarvestReadinessContext {
  hr: RunHarvestReadinessPayload;
  lang: string;
  hasTargetEntity: boolean;
  editingHarvestTarget: boolean;
  harvestTargetDraft: string;
  savingHarvest: boolean;
  loggingTrichomes: boolean;
  trichomeDraft: {
    readonly clear: string;
    readonly cloudy: string;
    readonly amber: string;
    readonly note: string;
  };
  savingTrichomes: boolean;
  t: RunTranslate;
  onToggleHarvestTarget: () => void;
  onHarvestTargetInput: (value: string) => void;
  onSaveHarvestTarget: (clear: boolean) => void;
  onToggleTrichomeLogger: () => void;
  onTrichomeFieldChange: (field: "clear" | "cloudy" | "amber" | "note", value: string) => void;
  onSubmitTrichomeCheck: (ev: Event) => void;
  onSetHarvestSlotPreference: (pref: HarvestSlotPreference) => void;
  onToggleHarvestReady: (checked: boolean) => void;
  canFinishDrying: boolean;
  isConfirmingFinishDrying: boolean;
  busy: boolean;
  onRequestFinishDrying: () => void;
  finishConfirmBarTpl: TemplateResult | typeof nothing;
  lifecycleErrorTpl: TemplateResult | typeof nothing;
  actionErrorTpl: TemplateResult | typeof nothing;
}

export function renderHarvestReadinessBlock(ctx: RenderHarvestReadinessContext): TemplateResult {
  const {
    hr,
    lang,
    hasTargetEntity,
    editingHarvestTarget,
    harvestTargetDraft,
    savingHarvest,
    loggingTrichomes,
    trichomeDraft,
    savingTrichomes,
    t,
    onToggleHarvestTarget,
    onHarvestTargetInput,
    onSaveHarvestTarget,
    onToggleTrichomeLogger,
    onTrichomeFieldChange,
    onSubmitTrichomeCheck,
    onSetHarvestSlotPreference,
    onToggleHarvestReady,
    canFinishDrying,
    isConfirmingFinishDrying,
    busy,
    onRequestFinishDrying,
    finishConfirmBarTpl,
    lifecycleErrorTpl,
    actionErrorTpl,
  } = ctx;
  const {
    clear: trichomeClear,
    cloudy: trichomeCloudy,
    amber: trichomeAmber,
    note: trichomeNote,
  } = trichomeDraft;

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
  const dryingDetail = formatDryingDetail(hr.drying_room_temp_c, hr.drying_room_rh_pct, lang);
  const dryingLabel = t(dryingReadinessLabelKey(hr.drying_readiness_status), {
    detail: dryingDetail || "—",
  });
  const dryingOk = hr.drying_readiness_status === "ready";
  const dryingWarn =
    hr.drying_readiness_status === "warm" ||
    hr.drying_readiness_status === "humid" ||
    hr.drying_readiness_status === "dry" ||
    hr.drying_readiness_status === "cold";
  const slotWindowStr = formatSlotWindowLocal(hr.slot_start_utc, hr.slot_end_utc, lang);
  const split = parseTrichomeSplit(trichomeClear, trichomeCloudy, trichomeAmber);

  const targetState = parseHarvestTargetDay(harvestTargetDraft);
  const targetInvalid = !targetState.valid;
  const showTargetErr = !targetState.empty && targetInvalid;

  return html`
    <div class="run-tab-section" data-harvest-readiness="true" data-run-section="harvest">
      <div class="run-sec-head">
        <span class="run-sec-title">
          <ha-icon icon="mdi:flower-tulip-outline" aria-hidden="true"></ha-icon>
          <span>${t("harvest_heading")}</span>
          <kc-tooltip
            label=${t("harvest_tooltip_label")}
            text=${t("harvest_tooltip")}
          ></kc-tooltip>
        </span>
        <span
          class="kc-chip run-harvest-chip is-${winTone}"
          data-harvest-window-status=${hr.window_status}
        >
          ${t(harvestWindowLabelKey(hr.window_status))}
        </span>
      </div>

      <div class="run-harvest-window-row">
        <span class="run-harvest-day-lbl kc-tabular">${dayRatioText}</span>
        ${
          hasTargetEntity
            ? html`
                <button
                  type="button"
                  class="kc-btn-secondary run-compact-btn run-target-btn"
                  data-harvest-target-toggle="true"
                  data-expected-harvest-day=${hr.expected_harvest_day != null ? String(hr.expected_harvest_day) : nothing}
                  aria-expanded=${editingHarvestTarget ? "true" : "false"}
                  @click=${onToggleHarvestTarget}
                >
                  <ha-icon
                    icon=${editingHarvestTarget ? "mdi:close" : "mdi:calendar-edit-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span class="kc-tabular">
                    ${
                      editingHarvestTarget
                        ? t("harvest_target_close_btn")
                        : hr.expected_harvest_day != null
                          ? t("harvest_target_day_badge", { day: hr.expected_harvest_day })
                          : t("harvest_edit_target_btn")
                    }
                  </span>
                </button>
              `
            : hr.expected_harvest_day != null
              ? html`<span
                  class="kc-chip run-harvest-target-chip kc-tabular"
                  data-expected-harvest-day=${hr.expected_harvest_day}
                >
                  ${t("harvest_target_day_badge", { day: hr.expected_harvest_day })}
                </span>`
              : nothing
        }
      </div>

      <div
        class="run-akf-track"
        role="progressbar"
        aria-label=${dayRatioText}
        aria-valuemin="0"
        aria-valuemax="100"
        aria-valuenow=${Math.round(progressPct)}
      >
        <div
          class="run-akf-fill is-${winTone} ${progressPct > 0 ? "has-wear" : ""}"
          style="width: ${progressPct.toFixed(1)}%"
        ></div>
      </div>

      ${
        editingHarvestTarget
          ? html`
              <form
                class="run-harvest-inline-box"
                data-harvest-target-editor="true"
                @submit=${(ev: Event) => {
                  ev.preventDefault();
                  if (!savingHarvest && !targetInvalid) {
                    onSaveHarvestTarget(false);
                  }
                }}
              >
                <label class="run-plan-field-lbl" for="run-harvest-target-input">
                  ${t("harvest_target_label")}
                </label>
                <div class="run-harvest-inline-row">
                  <input
                    id="run-harvest-target-input"
                    type="number"
                    class="kc-input run-plan-input kc-tabular"
                    min="21"
                    max="240"
                    step="1"
                    data-harvest-target-input="true"
                    placeholder=${t("harvest_target_placeholder")}
                    aria-invalid=${showTargetErr ? "true" : "false"}
                    aria-describedby=${showTargetErr ? "run-harvest-target-err" : nothing}
                    .value=${live(harvestTargetDraft)}
                    @input=${(ev: Event) => {
                      onHarvestTargetInput((ev.target as HTMLInputElement).value);
                    }}
                  />
                  <button
                    type="submit"
                    class="kc-btn-tonal"
                    data-harvest-target-save="true"
                    ?disabled=${savingHarvest || targetInvalid}
                  >
                    ${t("harvest_target_save")}
                  </button>
                  ${
                    hr.expected_harvest_day != null
                      ? html`
                          <button
                            type="button"
                            class="kc-btn-secondary"
                            data-harvest-target-clear="true"
                            ?disabled=${savingHarvest}
                            @click=${() => onSaveHarvestTarget(true)}
                          >
                            ${t("harvest_target_clear")}
                          </button>
                        `
                      : nothing
                  }
                </div>
                <span
                  id="run-harvest-target-err"
                  class="run-trichome-err ${showTargetErr ? "" : "is-empty"}"
                  role=${showTargetErr ? "alert" : nothing}
                  aria-hidden=${showTargetErr ? nothing : "true"}
                  data-harvest-target-err=${showTargetErr ? "true" : nothing}
                >
                  ${showTargetErr ? t("harvest_target_range_error") : ""}
                </span>
              </form>
            `
          : nothing
      }

      <div class="run-harvest-group" data-trichome-summary="true">
        <div class="run-trichome-head">
          <span class="run-trichome-title">
            <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <span>${t("trichome_heading")}</span>
          </span>
          ${
            hasTargetEntity
              ? html`
                  <button
                    type="button"
                    class="kc-btn-secondary run-compact-btn"
                    data-trichome-log-toggle="true"
                    aria-expanded=${loggingTrichomes ? "true" : "false"}
                    @click=${onToggleTrichomeLogger}
                  >
                    <ha-icon icon=${loggingTrichomes ? "mdi:close" : "mdi:plus"} aria-hidden="true"></ha-icon>
                    <span>${t(loggingTrichomes ? "trichome_log_close" : "trichome_log_btn")}</span>
                  </button>
                `
              : nothing
          }
        </div>

        ${
          latest
            ? html`
                ${renderTrichomeBar({
                  clearPct: latest.clear_pct,
                  cloudyPct: latest.cloudy_pct,
                  amberPct: latest.amber_pct,
                  barClass: "run-trichome-bar",
                  ariaLabel: t("trichome_latest", {
                    clear: latest.clear_pct,
                    cloudy: latest.cloudy_pct,
                    amber: latest.amber_pct,
                    day: latest.run_day,
                  }),
                })}
                <div class="run-trichome-meta kc-tabular">
                  <span>${t("trichome_latest", {
                    clear: latest.clear_pct,
                    cloudy: latest.cloudy_pct,
                    amber: latest.amber_pct,
                    day: latest.run_day,
                  })}</span>
                  <span class="run-trichome-trend" data-trichome-trend="true">
                    ${
                      hr.estimated_days_to_target === 0
                        ? t("trichome_trend_ready")
                        : hr.estimated_days_to_target != null
                          ? t("trichome_trend_days", { days: hr.estimated_days_to_target })
                          : t(trichomeStageLabelKey(hr.trichome_stage))
                    }
                  </span>
                </div>
              `
            : html`<span class="run-harvest-muted">${t("trichome_none")}</span>`
        }

        ${
          loggingTrichomes
            ? html`
                <form
                  class="run-trichome-form"
                  data-trichome-log-form="true"
                  @submit=${onSubmitTrichomeCheck}
                >
                  <div class="run-trichome-inputs">
                    <label class="run-plan-field" for="run-tri-clear">
                      <span class="run-plan-field-lbl">${t("trichome_clear_lbl")}</span>
                      <input
                        id="run-tri-clear"
                        type="number"
                        class="kc-input run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="clear"
                        aria-invalid=${!split.valid ? "true" : "false"}
                        aria-describedby=${!split.valid ? "run-trichome-sum-err" : nothing}
                        .value=${live(trichomeClear)}
                        @input=${(ev: Event) => {
                          onTrichomeFieldChange("clear", (ev.target as HTMLInputElement).value);
                        }}
                      />
                    </label>
                    <label class="run-plan-field" for="run-tri-cloudy">
                      <span class="run-plan-field-lbl">${t("trichome_cloudy_lbl")}</span>
                      <input
                        id="run-tri-cloudy"
                        type="number"
                        class="kc-input run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="cloudy"
                        aria-invalid=${!split.valid ? "true" : "false"}
                        aria-describedby=${!split.valid ? "run-trichome-sum-err" : nothing}
                        .value=${live(trichomeCloudy)}
                        @input=${(ev: Event) => {
                          onTrichomeFieldChange("cloudy", (ev.target as HTMLInputElement).value);
                        }}
                      />
                    </label>
                    <label class="run-plan-field" for="run-tri-amber">
                      <span class="run-plan-field-lbl">${t("trichome_amber_lbl")}</span>
                      <input
                        id="run-tri-amber"
                        type="number"
                        class="kc-input run-plan-input kc-tabular"
                        min="0"
                        max="100"
                        step="1"
                        data-trichome-input="amber"
                        aria-invalid=${!split.valid ? "true" : "false"}
                        aria-describedby=${!split.valid ? "run-trichome-sum-err" : nothing}
                        .value=${live(trichomeAmber)}
                        @input=${(ev: Event) => {
                          onTrichomeFieldChange("amber", (ev.target as HTMLInputElement).value);
                        }}
                      />
                    </label>
                  </div>
                  <label class="run-plan-field" for="run-tri-note">
                    <span class="run-plan-field-lbl">${t("trichome_note_label")}</span>
                    <input
                      id="run-tri-note"
                      type="text"
                      class="kc-input run-plan-input"
                      maxlength="240"
                      data-trichome-note="true"
                      placeholder=${t("trichome_note_placeholder")}
                      .value=${live(trichomeNote)}
                      @input=${(ev: Event) => {
                        onTrichomeFieldChange("note", (ev.target as HTMLInputElement).value);
                      }}
                    />
                  </label>
                  <span
                    id="run-trichome-sum-err"
                    class="run-trichome-err ${split.valid ? "is-empty" : ""}"
                    role=${split.valid ? nothing : "alert"}
                    aria-hidden=${split.valid ? "true" : nothing}
                    data-trichome-sum-err=${split.valid ? nothing : "true"}
                  >
                    ${split.valid ? "" : t("trichome_sum_error", { sum: split.sum })}
                  </span>
                  <div class="run-plan-editor-actions">
                    <button
                      type="submit"
                      class="kc-btn-tonal"
                      data-trichome-save="true"
                      ?disabled=${!split.valid || savingTrichomes}
                    >
                      ${t(savingTrichomes ? "phase_plan_saving" : "trichome_save_btn")}
                    </button>
                  </div>
                </form>
              `
            : nothing
        }
      </div>

      <div class="run-harvest-group">
        <ul class="run-harvest-checklist" aria-label=${t("harvest_checklist_heading")}>
          <li class="run-harvest-check-item ${hr.trichome_count > 0 ? "is-done" : ""}">
            <ha-icon
              icon=${hr.trichome_count > 0 ? "mdi:check-circle" : "mdi:circle-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>
              ${
                hr.trichome_count === 1
                  ? t("harvest_check_trichomes_done_one")
                  : hr.trichome_count > 1
                    ? t("harvest_check_trichomes_done", { count: hr.trichome_count })
                    : t("harvest_check_trichomes_todo")
              }
            </span>
          </li>
          <li
            class="run-harvest-check-item ${dryingOk ? "is-done" : dryingWarn ? "is-warn" : ""}"
            data-drying-readiness=${hr.drying_readiness_status}
          >
            <ha-icon
              icon=${dryingOk ? "mdi:check-circle" : dryingWarn ? "mdi:alert-circle-outline" : "mdi:information-outline"}
              aria-hidden="true"
            ></ha-icon>
            <span>${dryingLabel}</span>
          </li>
        </ul>
      </div>

      <div class="run-harvest-group run-harvest-slot-box" data-harvest-slot-box="true">
        <div class="run-harvest-slot-controls">
          <div
            class="kc-segmented run-harvest-slot-seg"
            role="group"
            aria-label=${t("harvest_slot_heading")}
          >
            <button
              type="button"
              class="kc-seg-btn ${hr.harvest_slot_preference === "any_time" ? "is-active" : ""}"
              data-harvest-slot-pref="any_time"
              aria-pressed=${hr.harvest_slot_preference === "any_time" ? "true" : "false"}
              ?disabled=${!hasTargetEntity || savingHarvest}
              @click=${() => onSetHarvestSlotPreference("any_time")}
            >
              ${t("harvest_slot_any_time")}
            </button>
            <button
              type="button"
              class="kc-seg-btn ${hr.harvest_slot_preference === "end_of_dark_period" ? "is-active" : ""}"
              data-harvest-slot-pref="end_of_dark_period"
              aria-pressed=${hr.harvest_slot_preference === "end_of_dark_period" ? "true" : "false"}
              ?disabled=${!hasTargetEntity || savingHarvest}
              @click=${() => onSetHarvestSlotPreference("end_of_dark_period")}
            >
              ${t("harvest_slot_end_of_dark")}
            </button>
          </div>
          ${
            hasTargetEntity
              ? html`
                  <label class="run-harvest-ready-lbl">
                    <input
                      type="checkbox"
                      data-harvest-ready-toggle="true"
                      .checked=${hr.harvest_ready_marked}
                      ?disabled=${savingHarvest}
                      @change=${(ev: Event) =>
                        onToggleHarvestReady((ev.target as HTMLInputElement).checked)}
                    />
                    <span>${t("harvest_ready_toggle")}</span>
                  </label>
                `
              : nothing
          }
        </div>
        ${
          hr.harvest_slot_preference === "end_of_dark_period" && hr.slot_available && slotWindowStr
            ? html`
                <div
                  class="run-harvest-slot-hint kc-tabular ${hr.slot_open_now ? "is-open" : ""}"
                  data-harvest-slot-hint=${hr.slot_open_now ? "open" : "upcoming"}
                >
                  <ha-icon
                    icon=${hr.slot_open_now ? "mdi:weather-sunset-up" : "mdi:clock-outline"}
                    aria-hidden="true"
                  ></ha-icon>
                  <span>
                    ${t(hr.slot_open_now ? "harvest_slot_open_now" : "harvest_slot_next", {
                      window: slotWindowStr,
                    })}
                  </span>
                </div>
              `
            : nothing
        }
      </div>

      ${actionErrorTpl}

      ${
        canFinishDrying
          ? html`
              <div class="run-harvest-finish" data-harvest-finish-block="true">
                ${lifecycleErrorTpl}
                ${finishConfirmBarTpl}
                <div class="run-actions-row">
                  <button
                    type="button"
                    class="kc-btn-secondary run-action-btn ${isConfirmingFinishDrying ? "is-confirming" : ""}"
                    data-lifecycle-action="finish_drying"
                    data-harvest-finish-btn="true"
                    aria-expanded=${isConfirmingFinishDrying ? "true" : "false"}
                    ?disabled=${busy}
                    @click=${onRequestFinishDrying}
                  >
                    <ha-icon icon="mdi:flag-checkered" aria-hidden="true"></ha-icon>
                    <span>${t("btn_finish_drying")}</span>
                  </button>
                </div>
              </div>
            `
          : nothing
      }
    </div>
  `;
}
