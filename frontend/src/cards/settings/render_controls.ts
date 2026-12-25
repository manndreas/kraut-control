/**
 * De-noised inline live-entity controls, scalar option controls, paired Min/Max
 * & Start/End range rows, compact Hardware & Integration rows, and confirmation
 * bar renderers for `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type {
  HomeAssistant,
  LightsOnShiftPayload,
  SettingsEntityControl,
  SettingsOptionControl,
  SettingsRowItem,
} from "../../types.ts";
import {
  clampAndRoundNumber,
  DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES,
  isRowActiveLimit,
  isRowEditableInline,
  localizeSettingUnit,
  MAX_LIGHTS_ON_SHIFT_STEP_MINUTES,
  MIN_LIGHTS_ON_SHIFT_STEP_MINUTES,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
  type SettingPairSpec,
  validateLightsOnShiftInput,
} from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";

export interface PendingOptionConfirm {
  rowId: string;
  entryId: string;
  key: string;
  label: string;
  currentDisplay: string;
  currentRawValue: unknown;
  nextDisplay: string;
  nextValue: number | boolean | string;
  reset: boolean;
  midRunRisky: boolean;
  requiresReload: boolean;
}

export interface SettingsLightsOnShiftContext {
  entryId: string;
  statusEntityId: string;
  activeShift: LightsOnShiftPayload | null;
  open: boolean;
  targetTime: string;
  stepMinutes: string;
  confirming: boolean;
  cancelConfirming: boolean;
  busy: boolean;
  onToggleOpen: (defaultTargetTime: string, defaultStepMinutes: number) => void;
  onTargetTimeChange: (value: string) => void;
  onStepMinutesChange: (value: string) => void;
  onRequestConfirm: () => void;
  onCancelConfirm: () => void;
  onConfirmShift: (targetTime: string, stepMinutes: number, currentTime: string) => void;
  onRequestCancelActiveShift: () => void;
  onDismissCancelConfirm: () => void;
  onConfirmCancelActiveShift: () => void;
}

export interface SettingsRowRenderContext {
  hass: HomeAssistant | null;
  lang?: string;
  busyIds: ReadonlySet<string>;
  pendingConfirm: PendingOptionConfirm | null;
  showExpert: boolean;
  highlightedRowKey?: string | null;
  lightsOnShift?: SettingsLightsOnShiftContext | null;
  getLightsOnShift?: (entryId: string) => SettingsLightsOnShiftContext | null;
  t: SettingsTranslate;
  onOpenMoreInfo: (entityId: string) => void;
  onCallEntityControl: (
    row: SettingsRowItem,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
  ) => void;
  onCommitNumber: (row: SettingsRowItem, value: number) => void;
  onResetEntityRow: (row: SettingsRowItem) => void;
  onRequestOptionChange: (
    row: SettingsRowItem,
    ctrl: SettingsOptionControl,
    nextValue: number | boolean | string,
    reset: boolean,
  ) => void;
  onApplyConfirmed: (pending: PendingOptionConfirm) => void;
  onCancelConfirm: () => void;
  onDeepLinkClick: (ev: MouseEvent, path: string) => void;
}

interface RenderRowOptions {
  /** Suppress repeated passive info hints inside collapsed inactive blocks. */
  suppressInactiveInfoHint?: boolean;
  /** Compact read-only layout inside a Hardware & Integration block. */
  compactHardware?: boolean;
  /** Reserve trailing 36px spacer on desktop option rows when sibling rows render `[↗]` more-info. */
  reserveMoreInfoSlot?: boolean;
}

function buildRowTooltipText(row: SettingsRowItem, t: SettingsTranslate): string {
  const entitySuffix = row.entity_control?.entity_id ? ` (${row.entity_control.entity_id})` : "";
  if (row.menu_path) {
    return `${t("tooltip_source_prefix")} ${row.menu_path}${entitySuffix}`;
  }
  return row.description;
}

function renderRowTooltip(
  row: SettingsRowItem,
  t: SettingsTranslate,
): TemplateResult | typeof nothing {
  const text = buildRowTooltipText(row, t);
  if (!text) return nothing;
  return html`<kc-tooltip label=${row.label} text=${text}></kc-tooltip>`;
}

function renderRowDescription(
  row: SettingsRowItem,
  className = "sh-row-desc",
): TemplateResult | typeof nothing {
  if (!row.description) return nothing;
  return html`<div class=${className} data-row-desc>${row.description}</div>`;
}

function renderResetButton(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  onClick: () => void,
): TemplateResult | typeof nothing {
  if (!row.can_reset) return nothing;
  const busy = ctx.busyIds.has(row.id);
  const resetLabel = row.default_display
    ? ctx.t("reset_to_default_value", { label: row.label, value: row.default_display })
    : ctx.t("reset_to_default", { label: row.label });
  return html`
    <button
      type="button"
      class="kc-icon-btn sh-icon-btn sh-reset-btn"
      aria-label=${resetLabel}
      title=${resetLabel}
      aria-busy=${busy ? "true" : nothing}
      ?disabled=${busy}
      data-reset-row=${row.key}
      @click=${onClick}
    >
      <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
    </button>
  `;
}

function renderMoreInfoButton(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  entityId: string,
): TemplateResult {
  const detailsLabel = ctx.t("open_entity_details_for", { label: row.label });
  return html`
    <button
      type="button"
      class="kc-icon-btn sh-icon-btn"
      aria-label=${detailsLabel}
      title=${detailsLabel}
      data-more-info=${entityId}
      @click=${() => ctx.onOpenMoreInfo(entityId)}
    >
      <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
    </button>
  `;
}

function renderModifiedDefaultCaption(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
): TemplateResult | typeof nothing {
  if (!row.is_modified || !row.default_display) return nothing;
  return html`
    <span class="sh-default-text" data-default-caption>
      ${ctx.t("default_prefix", { value: row.default_display })}
    </span>
  `;
}

function renderHardwareLink(ctx: SettingsRowRenderContext, row: SettingsRowItem): TemplateResult {
  return html`
    <a
      class="sh-hw-link"
      href=${row.deep_link}
      aria-label=${ctx.t("open_integration_for", { label: row.label })}
      data-deep-link=${row.key}
      @click=${(ev: MouseEvent) => ctx.onDeepLinkClick(ev, row.deep_link)}
    >
      <span class="sh-hw-val-wrap">
        <span class="sh-value-text">${row.value_display}</span>
        ${renderModifiedDefaultCaption(ctx, row)}
      </span>
      <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
    </a>
  `;
}

function renderSwitchControl(opts: {
  ctx: SettingsRowRenderContext;
  row: SettingsRowItem;
  mode: "inline" | "option";
  dataKey: string;
  isOn: boolean;
  busy: boolean;
  leading?: TemplateResult | typeof nothing;
  trailing: TemplateResult | typeof nothing;
  onToggle: () => void;
}): TemplateResult {
  const { ctx, row, mode, dataKey, isOn, busy } = opts;
  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        ${opts.leading ?? nothing}
        <button
          type="button"
          role="switch"
          class="sh-switch-btn ${isOn ? "is-on" : ""}"
          aria-checked=${isOn ? "true" : "false"}
          aria-label=${ctx.t("toggle_label", { label: row.label })}
          aria-busy=${busy ? "true" : nothing}
          ?disabled=${busy}
          data-inline-switch=${mode === "inline" ? dataKey : nothing}
          data-option-switch=${mode === "option" ? dataKey : nothing}
          @click=${opts.onToggle}
        >
          <span class="sh-switch-thumb" aria-hidden="true"></span>
        </button>
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, row)}
    </div>
  `;
}

function renderSelectControl(opts: {
  ctx: SettingsRowRenderContext;
  row: SettingsRowItem;
  mode: "inline" | "option";
  dataKey: string;
  displayVal: string;
  options: readonly { value: string; label: string }[];
  busy: boolean;
  trailing: TemplateResult | typeof nothing;
  onChange: (nextVal: string) => void;
}): TemplateResult {
  const { ctx, row, mode, dataKey, displayVal, options, busy } = opts;
  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        <select
          class="kc-select sh-select"
          aria-label=${ctx.t("select_label", { label: row.label })}
          aria-busy=${busy ? "true" : nothing}
          ?disabled=${busy}
          data-inline-select=${mode === "inline" ? dataKey : nothing}
          data-option-select=${mode === "option" ? dataKey : nothing}
          .value=${live(displayVal)}
          @change=${(ev: Event) => opts.onChange((ev.target as HTMLSelectElement).value)}
        >
          ${options.map(
            (opt) => html`
              <option value=${opt.value} ?selected=${opt.value === displayVal}>
                ${opt.label}
              </option>
            `,
          )}
        </select>
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, row)}
    </div>
  `;
}

function renderNumberStepperControl(opts: {
  ctx: SettingsRowRenderContext;
  row: SettingsRowItem;
  mode: "inline" | "option";
  dataKey: string;
  currentNum: number | null;
  displayNum: number | null;
  min?: number;
  max?: number;
  step: number;
  unit?: string | null;
  busy: boolean;
  allowCommitSameAsCurrent?: boolean;
  trailing: TemplateResult | typeof nothing;
  onCommit: (clamped: number) => void;
}): TemplateResult {
  const { ctx, row, mode, dataKey, currentNum, displayNum, min, max, step, unit, busy } = opts;
  const baseNum = displayNum ?? currentNum;
  const atMin = baseNum !== null && min !== undefined && baseNum <= min;
  const atMax = baseNum !== null && max !== undefined && baseNum >= max;

  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        <div class="sh-num-ctrl">
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${ctx.t("decrease_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || baseNum === null || atMin}
            data-step-dec=${mode === "inline" ? dataKey : nothing}
            data-option-dec=${mode === "option" ? dataKey : nothing}
            @click=${() => {
              if (baseNum !== null) {
                opts.onCommit(clampAndRoundNumber(baseNum - step, min, max, step));
              }
            }}
          >
            −
          </button>
          <input
            type="number"
            class="kc-input sh-num-input"
            aria-label=${row.label}
            aria-busy=${busy ? "true" : nothing}
            min=${min ?? nothing}
            max=${max ?? nothing}
            step=${step}
            ?disabled=${busy}
            data-inline-number=${mode === "inline" ? dataKey : nothing}
            data-option-number=${mode === "option" ? dataKey : nothing}
            .value=${live(displayNum !== null ? String(displayNum) : "")}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              const raw = input.value.trim();
              const snapStr = displayNum !== null ? String(displayNum) : "";
              // Guard empty strings: Number("") === 0 would silently clobber live/option controls.
              if (!raw) {
                input.value = snapStr;
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed)) {
                input.value = snapStr;
                return;
              }
              const clamped = clampAndRoundNumber(parsed, min, max, step);
              if (
                !opts.allowCommitSameAsCurrent &&
                currentNum !== null &&
                Math.abs(clamped - currentNum) <= 1e-9
              ) {
                input.value = String(currentNum);
                return;
              }
              input.value = String(clamped);
              opts.onCommit(clamped);
            }}
          />
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${ctx.t("increase_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || baseNum === null || atMax}
            data-step-inc=${mode === "inline" ? dataKey : nothing}
            data-option-inc=${mode === "option" ? dataKey : nothing}
            @click=${() => {
              if (baseNum !== null) {
                opts.onCommit(clampAndRoundNumber(baseNum + step, min, max, step));
              }
            }}
          >
            +
          </button>
          ${unit ? html`<span class="sh-unit-label">${localizeSettingUnit(unit, ctx.lang)}</span>` : nothing}
        </div>
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, row)}
    </div>
  `;
}

function renderInlineControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  ctrl: SettingsEntityControl,
): TemplateResult {
  const { t } = ctx;
  const busy = ctx.busyIds.has(row.id);
  if (ctrl.disabled_in_registry) {
    return html`
      <div class="sh-value-stack">
        <span class="sh-value-text">${row.value_display}</span>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
      <button
        type="button"
        class="kc-btn-secondary sh-link-btn"
        aria-label=${t("disabled_entity_cta_for", { label: row.label })}
        data-open-entity=${ctrl.entity_id}
        @click=${() => ctx.onOpenMoreInfo(ctrl.entity_id)}
      >
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${t("disabled_entity_cta")}</span>
      </button>
    `;
  }

  const trailing = html`
    ${renderResetButton(ctx, row, () => ctx.onResetEntityRow(row))}
    ${renderMoreInfoButton(ctx, row, ctrl.entity_id)}
  `;

  if (ctrl.domain === "switch") {
    const isOn = readLiveSwitchState(ctx.hass, ctrl, row.value_display);
    return renderSwitchControl({
      ctx,
      row,
      mode: "inline",
      dataKey: ctrl.entity_id,
      isOn,
      busy,
      trailing,
      onToggle: () => ctx.onCallEntityControl(row, "switch", isOn ? "turn_off" : "turn_on", {}),
    });
  }

  if (ctrl.domain === "select") {
    const currentVal = readLiveSelectValue(ctx.hass, ctrl, row.value_display);
    return renderSelectControl({
      ctx,
      row,
      mode: "inline",
      dataKey: ctrl.entity_id,
      displayVal: currentVal,
      options: ctrl.options ?? [],
      busy,
      trailing,
      onChange: (val) => {
        if (val !== currentVal) {
          ctx.onCallEntityControl(row, "select", "select_option", { option: val });
        }
      },
    });
  }

  const currentNum = readLiveNumberValue(ctx.hass, ctrl, row.value_display);
  return renderNumberStepperControl({
    ctx,
    row,
    mode: "inline",
    dataKey: ctrl.entity_id,
    currentNum,
    displayNum: currentNum,
    min: typeof ctrl.min === "number" ? ctrl.min : undefined,
    max: typeof ctrl.max === "number" ? ctrl.max : undefined,
    step: typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1,
    unit: ctrl.unit,
    busy,
    trailing,
    onCommit: (clamped) => ctx.onCommitNumber(row, clamped),
  });
}

function renderOptionControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  ctrl: SettingsOptionControl,
  reserveMoreInfoSlot = false,
): TemplateResult {
  const { t } = ctx;
  const busy = ctx.busyIds.has(row.id);
  // Keep candidate value visible while inline confirm is open; live() snaps DOM back on Cancel.
  const pendingEdit =
    ctx.pendingConfirm && ctx.pendingConfirm.rowId === row.id && !ctx.pendingConfirm.reset
      ? ctx.pendingConfirm
      : null;
  const resetBtn = renderResetButton(ctx, row, () =>
    ctx.onRequestOptionChange(row, ctrl, ctrl.default_value, true),
  );
  const trailing = reserveMoreInfoSlot
    ? html`${resetBtn}<span class="sh-ctrl-spacer" aria-hidden="true"></span>`
    : resetBtn;

  if (ctrl.value_type === "bool") {
    const isOn = pendingEdit ? Boolean(pendingEdit.nextValue) : Boolean(ctrl.raw_value);
    const showMixedRatio =
      ctrl.scope === "global" &&
      Boolean(row.value_display) &&
      row.value_display !== t("state_on") &&
      row.value_display !== t("state_off");
    return renderSwitchControl({
      ctx,
      row,
      mode: "option",
      dataKey: row.key,
      isOn,
      busy,
      leading: showMixedRatio
        ? html`<span class="sh-mixed-value" data-mixed-value>${row.value_display}</span>`
        : nothing,
      trailing,
      onToggle: () => ctx.onRequestOptionChange(row, ctrl, !isOn, false),
    });
  }

  if (ctrl.value_type === "select") {
    const currentVal = String(ctrl.raw_value);
    const displayVal = pendingEdit ? String(pendingEdit.nextValue) : currentVal;
    return renderSelectControl({
      ctx,
      row,
      mode: "option",
      dataKey: row.key,
      displayVal,
      options: ctrl.options ?? [],
      busy,
      trailing,
      onChange: (val) => {
        if (!pendingEdit && val === currentVal) return;
        ctx.onRequestOptionChange(row, ctrl, val, false);
      },
    });
  }

  if (ctrl.value_type === "time") {
    const timeVal = String(ctrl.raw_value).slice(0, 5);
    const displayTime = pendingEdit ? String(pendingEdit.nextValue).slice(0, 5) : timeVal;
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          <input
            type="time"
            class="kc-input sh-time-input"
            aria-label=${t("time_label", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-option-time=${row.key}
            .value=${live(displayTime)}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              const nextVal = input.value.trim();
              if (!nextVal) {
                input.value = displayTime;
                return;
              }
              if (!pendingEdit && nextVal === timeVal) {
                input.value = timeVal;
                return;
              }
              ctx.onRequestOptionChange(row, ctrl, nextVal, false);
            }}
          />
          ${trailing}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
  }

  const rawNum = Number(ctrl.raw_value);
  const currentNum = Number.isFinite(rawNum) ? rawNum : null;
  const rawDisplay = pendingEdit ? Number(pendingEdit.nextValue) : rawNum;
  const displayNum = Number.isFinite(rawDisplay) ? rawDisplay : null;
  return renderNumberStepperControl({
    ctx,
    row,
    mode: "option",
    dataKey: row.key,
    currentNum,
    displayNum,
    min: typeof ctrl.min === "number" ? ctrl.min : undefined,
    max: typeof ctrl.max === "number" ? ctrl.max : undefined,
    step: typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1,
    unit: ctrl.unit,
    busy,
    allowCommitSameAsCurrent: Boolean(pendingEdit),
    trailing,
    onCommit: (clamped) => ctx.onRequestOptionChange(row, ctrl, clamped, false),
  });
}

function renderOptionConfirmBar(
  ctx: SettingsRowRenderContext,
  pending: PendingOptionConfirm,
): TemplateResult {
  const { t } = ctx;
  const busy = ctx.busyIds.has(pending.rowId);
  const titleId = `sh-confirm-title-${pending.key}`;
  const title = pending.reset
    ? t("confirm_reset_title", { label: pending.label, next: pending.nextDisplay })
    : t("confirm_change_title", {
        label: pending.label,
        current: pending.currentDisplay,
        next: pending.nextDisplay,
      });
  return html`
    <div
      class="kc-confirm-bar is-warn sh-confirm-bar"
      role="alertdialog"
      aria-modal="false"
      aria-labelledby=${titleId}
      data-confirm-bar=${pending.key}
    >
      <div class="sh-confirm-text">
        <span id=${titleId} class="sh-confirm-title">${title}</span>
        ${
          pending.midRunRisky
            ? html`<span class="sh-confirm-note">${t("confirm_mid_run_note")}</span>`
            : nothing
        }
        ${
          pending.requiresReload
            ? html`<span class="sh-confirm-note">${t("confirm_reload_note")}</span>`
            : nothing
        }
      </div>
      <div class="kc-confirm-actions">
        <button
          type="button"
          class="kc-btn-tonal"
          aria-busy=${busy ? "true" : nothing}
          ?disabled=${busy}
          data-confirm-apply
          @click=${() => ctx.onApplyConfirmed(pending)}
        >
          ${t("confirm_apply")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary"
          ?disabled=${busy}
          data-confirm-cancel
          @click=${ctx.onCancelConfirm}
        >
          ${t("confirm_cancel")}
        </button>
      </div>
    </div>
  `;
}

function renderRowHint(
  row: SettingsRowItem,
  suppressInactiveInfoHint = false,
): TemplateResult | typeof nothing {
  if (!row.effective_hint) return nothing;
  const tone = row.effective_tone || "info";
  if (suppressInactiveInfoHint && tone === "info" && !row.entity_control?.disabled_in_registry) {
    return nothing;
  }
  // Reserve colored accent boxes for active warnings/limits and active schedules/recipes;
  // render passive info notes calmly inline so inactive rows never shout over active ones.
  if (tone === "info") {
    return html`
      <div class="sh-note-info" data-effective-hint>
        <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
        <span>${row.effective_hint}</span>
      </div>
    `;
  }
  const hintIcon = tone === "warn" ? "mdi:alert-outline" : "mdi:check-circle-outline";
  return html`
    <div class="sh-hint is-${tone}" data-effective-hint>
      <ha-icon icon=${hintIcon} aria-hidden="true"></ha-icon>
      <span>${row.effective_hint}</span>
    </div>
  `;
}

function renderExceptionBadges(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
): TemplateResult {
  const { t } = ctx;
  return html`
    ${
      isRowActiveLimit(row)
        ? html`<span class="kc-chip is-compact sh-badge is-limit" data-active-limit-badge>${t("badge_active_limit")}</span>`
        : nothing
    }
    ${
      row.is_modified
        ? html`<span class="kc-chip is-compact sh-badge is-modified" data-modified-badge>${t("badge_modified")}</span>`
        : nothing
    }
    ${
      row.is_expert && ctx.showExpert
        ? html`<span class="kc-chip is-compact sh-badge is-expert" data-expert-badge>${t("badge_expert")}</span>`
        : nothing
    }
    ${
      row.option_control?.mid_run_risky
        ? html`<span class="kc-chip is-compact sh-badge is-mid-run">${t("badge_mid_run")}</span>`
        : nothing
    }
    ${
      row.requires_reload && isRowEditableInline(row)
        ? html`<span class="kc-chip is-compact sh-badge is-reload">${t("badge_reload")}</span>`
        : nothing
    }
  `;
}

function resolveRowShiftContext(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
): SettingsLightsOnShiftContext | null {
  if (row.key !== "lights_on_time") return null;
  const shiftCtx =
    row.entry_id && ctx.getLightsOnShift
      ? ctx.getLightsOnShift(row.entry_id)
      : (ctx.lightsOnShift ?? null);
  if (!shiftCtx) return null;
  if (row.entry_id && row.entry_id !== shiftCtx.entryId) return null;
  return shiftCtx;
}

function renderLightsOnShiftSection(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  shiftCtx: SettingsLightsOnShiftContext | null,
): TemplateResult | typeof nothing {
  if (!shiftCtx) return nothing;

  const { t } = ctx;
  const active = shiftCtx.activeShift;
  const effectiveCurrent =
    active?.current_time ||
    (row.value_display && /^\d{2}:\d{2}/.test(row.value_display.trim())
      ? row.value_display.trim().slice(0, 5)
      : "06:00");
  const defaultTarget = active?.target_time || effectiveCurrent;
  const defaultStep = active?.max_minutes_per_day ?? DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES;
  const validation = validateLightsOnShiftInput(
    shiftCtx.targetTime,
    shiftCtx.stepMinutes,
    effectiveCurrent,
  );
  const showTimeErr = !validation.timeValid;
  const showStepErr = !validation.stepValid;
  const showSameTimeNote = validation.timeValid && validation.stepValid && validation.sameAsCurrent;
  const confirmTitleId = "sh-shift-confirm-title";
  const cancelConfirmTitleId = "sh-shift-cancel-confirm-title";
  const activeSummary = active
    ? t("lights_on_shift_active_summary", {
        current: active.current_time,
        target: active.target_time,
        done: active.completed_steps,
        total: active.total_steps,
        step: active.max_minutes_per_day,
      })
    : "";

  return html`
    <div
      class="sh-shift-wrap"
      data-lights-on-shift-controls="true"
      data-shift-entry=${shiftCtx.entryId}
    >
      ${
        active
          ? html`
              <div class="sh-shift-active" data-settings-active-shift="true">
                <span class="sh-shift-active-text kc-tabular">
                  <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
                  <span>${activeSummary}</span>
                </span>
                <button
                  type="button"
                  class="kc-btn-secondary sh-shift-cancel-btn"
                  data-settings-cancel-shift="true"
                  aria-expanded=${shiftCtx.cancelConfirming ? "true" : "false"}
                  aria-busy=${shiftCtx.busy ? "true" : nothing}
                  ?disabled=${shiftCtx.busy}
                  @click=${shiftCtx.onRequestCancelActiveShift}
                >
                  <ha-icon icon="mdi:close-circle-outline" aria-hidden="true"></ha-icon>
                  <span>${t("lights_on_shift_cancel_btn")}</span>
                </button>
              </div>
              ${
                shiftCtx.cancelConfirming
                  ? html`
                      <div
                        class="kc-confirm-bar is-warn sh-confirm-bar"
                        role="alertdialog"
                        aria-modal="false"
                        aria-labelledby=${cancelConfirmTitleId}
                        data-shift-cancel-confirm-bar="true"
                      >
                        <div class="sh-confirm-text">
                          <span id=${cancelConfirmTitleId} class="sh-confirm-title">
                            ${t("lights_on_shift_cancel_btn")}?
                          </span>
                          <span class="sh-confirm-note">${activeSummary}</span>
                        </div>
                        <div class="kc-confirm-actions">
                          <button
                            type="button"
                            class="kc-btn-secondary"
                            data-shift-cancel-confirm-cancel="true"
                            ?disabled=${shiftCtx.busy}
                            @click=${shiftCtx.onDismissCancelConfirm}
                          >
                            ${t("confirm_cancel")}
                          </button>
                          <button
                            type="button"
                            class="kc-btn-tonal"
                            data-shift-cancel-confirm-yes="true"
                            aria-busy=${shiftCtx.busy ? "true" : nothing}
                            ?disabled=${shiftCtx.busy}
                            @click=${shiftCtx.onConfirmCancelActiveShift}
                          >
                            ${t("lights_on_shift_cancel_btn")}
                          </button>
                        </div>
                      </div>
                    `
                  : nothing
              }
            `
          : nothing
      }

      <div class="sh-shift-trigger-row">
        <button
          type="button"
          class="kc-btn-secondary sh-shift-toggle-btn ${shiftCtx.open ? "is-active" : ""}"
          data-settings-shift-toggle="true"
          aria-expanded=${shiftCtx.open ? "true" : "false"}
          aria-controls=${shiftCtx.open ? "sh-lights-shift-panel" : nothing}
          ?disabled=${shiftCtx.busy}
          @click=${() => shiftCtx.onToggleOpen(defaultTarget, defaultStep)}
        >
          <ha-icon
            icon=${shiftCtx.open ? "mdi:close" : "mdi:sun-clock-outline"}
            aria-hidden="true"
          ></ha-icon>
          <span>${t(shiftCtx.open ? "lights_on_shift_close" : "lights_on_shift_toggle")}</span>
        </button>
      </div>

      ${
        shiftCtx.open
          ? html`
              <div
                id="sh-lights-shift-panel"
                class="sh-shift-panel"
                data-settings-shift-panel="true"
              >
                <p class="sh-shift-hint">${t("lights_on_shift_hint")}</p>
                <div class="sh-shift-inputs">
                  <div class="sh-shift-field">
                    <label class="sh-shift-field-lbl" for="sh-shift-target-time">
                      ${t("lights_on_shift_target_label")}
                    </label>
                    <input
                      id="sh-shift-target-time"
                      type="time"
                      class="kc-input sh-time-input"
                      data-shift-target-time="true"
                      ?disabled=${shiftCtx.busy}
                      aria-invalid=${showTimeErr ? "true" : "false"}
                      aria-describedby=${
                        showTimeErr
                          ? "sh-shift-time-err"
                          : showSameTimeNote
                            ? "sh-shift-same-time-note"
                            : nothing
                      }
                      .value=${live(shiftCtx.targetTime)}
                      @input=${(ev: Event) =>
                        shiftCtx.onTargetTimeChange((ev.target as HTMLInputElement).value)}
                      @change=${(ev: Event) =>
                        shiftCtx.onTargetTimeChange((ev.target as HTMLInputElement).value)}
                    />
                  </div>
                  <div class="sh-shift-field">
                    <label class="sh-shift-field-lbl" for="sh-shift-step-minutes">
                      ${t("lights_on_shift_step_label")}
                    </label>
                    <input
                      id="sh-shift-step-minutes"
                      type="number"
                      class="kc-input sh-num-input"
                      min=${MIN_LIGHTS_ON_SHIFT_STEP_MINUTES}
                      max=${MAX_LIGHTS_ON_SHIFT_STEP_MINUTES}
                      step="1"
                      data-shift-step-minutes="true"
                      ?disabled=${shiftCtx.busy}
                      aria-invalid=${showStepErr ? "true" : "false"}
                      aria-describedby=${showStepErr ? "sh-shift-step-err" : nothing}
                      .value=${live(shiftCtx.stepMinutes)}
                      @input=${(ev: Event) =>
                        shiftCtx.onStepMinutesChange((ev.target as HTMLInputElement).value)}
                      @change=${(ev: Event) =>
                        shiftCtx.onStepMinutesChange((ev.target as HTMLInputElement).value)}
                    />
                  </div>
                </div>

                <div
                  class="kc-live-region sh-shift-feedback ${showTimeErr || showStepErr ? "" : "is-empty"}"
                  role="alert"
                  aria-live="assertive"
                  aria-atomic="true"
                >
                  ${
                    showTimeErr
                      ? html`
                          <span
                            id="sh-shift-time-err"
                            class="sh-shift-error"
                            data-shift-error="true"
                            data-shift-time-error="true"
                          >
                            ${t("lights_on_shift_time_error")}
                          </span>
                        `
                      : nothing
                  }
                  ${
                    showStepErr
                      ? html`
                          <span
                            id="sh-shift-step-err"
                            class="sh-shift-error"
                            data-shift-error="true"
                            data-shift-step-error="true"
                          >
                            ${t("lights_on_shift_step_error")}
                          </span>
                        `
                      : nothing
                  }
                </div>

                <div
                  id="sh-shift-same-time-note"
                  class="kc-live-region ${showSameTimeNote ? "" : "is-empty"}"
                  role="status"
                  aria-live="polite"
                >
                  ${
                    showSameTimeNote
                      ? html`
                          <span class="sh-note-info" data-shift-same-time="true">
                            <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
                            <span>${t("lights_on_shift_same_time")}</span>
                          </span>
                        `
                      : nothing
                  }
                </div>

                ${
                  shiftCtx.confirming && validation.valid && validation.stepMinutes !== null
                    ? html`
                        <div
                          class="kc-confirm-bar is-warn sh-confirm-bar"
                          role="alertdialog"
                          aria-modal="false"
                          aria-labelledby=${confirmTitleId}
                          data-shift-confirm-bar="true"
                        >
                          <div class="sh-confirm-text">
                            <span id=${confirmTitleId} class="sh-confirm-title">
                              ${t("lights_on_shift_confirm_title", {
                                current: effectiveCurrent,
                                target: validation.normalizedTarget,
                                step: validation.stepMinutes,
                              })}
                            </span>
                            <span class="sh-confirm-note">${t("lights_on_shift_hint")}</span>
                          </div>
                          <div class="kc-confirm-actions">
                            <button
                              type="button"
                              class="kc-btn-secondary"
                              data-shift-confirm-cancel="true"
                              ?disabled=${shiftCtx.busy}
                              @click=${shiftCtx.onCancelConfirm}
                            >
                              ${t("confirm_cancel")}
                            </button>
                            <button
                              type="button"
                              class="kc-btn-tonal"
                              data-shift-confirm-yes="true"
                              aria-busy=${shiftCtx.busy ? "true" : nothing}
                              ?disabled=${shiftCtx.busy}
                              @click=${() =>
                                shiftCtx.onConfirmShift(
                                  validation.normalizedTarget,
                                  validation.stepMinutes!,
                                  effectiveCurrent,
                                )}
                            >
                              ${t("lights_on_shift_confirm_yes")}
                            </button>
                          </div>
                        </div>
                      `
                    : html`
                        <div class="sh-shift-actions">
                          <button
                            type="button"
                            class="kc-btn-tonal"
                            data-shift-schedule-btn="true"
                            ?disabled=${!validation.valid || shiftCtx.busy}
                            @click=${shiftCtx.onRequestConfirm}
                          >
                            <ha-icon icon="mdi:sun-clock-outline" aria-hidden="true"></ha-icon>
                            <span>${t("lights_on_shift_submit")}</span>
                          </button>
                        </div>
                      `
                }
              </div>
            `
          : nothing
      }
    </div>
  `;
}

export function renderSettingsRow(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  opts: RenderRowOptions = {},
): TemplateResult {
  const { t } = ctx;
  const pendingForRow =
    ctx.pendingConfirm && ctx.pendingConfirm.rowId === row.id ? ctx.pendingConfirm : null;

  const isHighlighted = ctx.highlightedRowKey === row.key;
  const rowShiftCtx = resolveRowShiftContext(ctx, row);
  const lightsOnShiftTpl = renderLightsOnShiftSection(ctx, row, rowShiftCtx);
  const hideDuplicateShiftHint = row.key === "lights_on_time" && Boolean(rowShiftCtx?.activeShift);

  if (opts.compactHardware && !row.entity_control && !row.option_control) {
    return html`
      <div class="sh-row is-hardware ${row.is_modified ? "is-modified" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-row-key=${row.key}>
        <div class="sh-row-info">
          <div class="sh-row-label-line">
            <span class="sh-row-label">${row.label}</span>
            ${renderRowTooltip(row, t)}
            ${
              row.is_modified
                ? html`<span class="kc-chip is-compact sh-badge is-modified" data-modified-badge>${t("badge_modified")}</span>`
                : nothing
            }
            ${
              row.requires_reload
                ? html`<span class="kc-chip is-compact sh-badge is-reload">${t("badge_reload")}</span>`
                : nothing
            }
          </div>
          ${renderRowDescription(row)}
          ${hideDuplicateShiftHint ? nothing : renderRowHint(row, opts.suppressInactiveInfoHint)}
        </div>
        <div class="sh-row-control">
          ${renderHardwareLink(ctx, row)}
        </div>
        ${lightsOnShiftTpl}
      </div>
    `;
  }

  return html`
    <div
      class="sh-row ${row.is_modified ? "is-modified" : ""} ${isRowActiveLimit(row) ? "is-limited" : ""} ${isHighlighted ? "is-highlighted" : ""}"
      data-row-key=${row.key}
    >
      <div class="sh-row-info">
        <div class="sh-row-label-line">
          <span class="sh-row-label">${row.label}</span>
          ${renderRowTooltip(row, t)}
          ${renderExceptionBadges(ctx, row)}
        </div>
        ${renderRowDescription(row)}
        ${hideDuplicateShiftHint ? nothing : renderRowHint(row, opts.suppressInactiveInfoHint)}
      </div>
      <div class="sh-row-control">
        ${
          row.entity_control
            ? renderInlineControl(ctx, row, row.entity_control)
            : row.option_control
              ? renderOptionControl(ctx, row, row.option_control, opts.reserveMoreInfoSlot)
              : renderHardwareLink(ctx, row)
        }
      </div>
      ${pendingForRow ? renderOptionConfirmBar(ctx, pendingForRow) : nothing}
      ${lightsOnShiftTpl}
    </div>
  `;
}

function renderPairedBoundSlot(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  slotLabel: string,
): TemplateResult {
  const pendingForRow =
    ctx.pendingConfirm && ctx.pendingConfirm.rowId === row.id ? ctx.pendingConfirm : null;
  const isHighlighted = ctx.highlightedRowKey === row.key;
  return html`
    <div
      class="sh-pair-slot ${row.is_modified ? "is-modified" : ""} ${isRowActiveLimit(row) ? "is-limited" : ""} ${isHighlighted ? "is-highlighted" : ""}"
      data-row-key=${row.key}
    >
      <div class="sh-pair-slot-head">
        <span class="sh-pair-slot-label">${slotLabel}</span>
        ${renderRowTooltip(row, ctx.t)}
        ${renderExceptionBadges(ctx, row)}
      </div>
      ${renderRowDescription(row, "sh-pair-slot-desc")}
      <div class="sh-pair-slot-ctrl">
        ${
          row.entity_control
            ? renderInlineControl(ctx, row, row.entity_control)
            : row.option_control
              ? renderOptionControl(ctx, row, row.option_control)
              : nothing
        }
      </div>
      ${renderRowHint(row)}
      ${pendingForRow ? renderOptionConfirmBar(ctx, pendingForRow) : nothing}
    </div>
  `;
}

/** Render a coupled Min/Max or Start/End range pair with clean individual controls & hints. */
export function renderPairedSettingsRow(
  ctx: SettingsRowRenderContext,
  spec: SettingPairSpec,
  first: SettingsRowItem,
  second: SettingsRowItem,
): TemplateResult {
  const { t } = ctx;
  const anyModified = first.is_modified || second.is_modified;
  const anyLimited = isRowActiveLimit(first) || isRowActiveLimit(second);
  return html`
    <div
      class="sh-pair-row ${anyModified ? "is-modified" : ""} ${anyLimited ? "is-limited" : ""}"
      data-pair-id=${spec.id}
    >
      <div class="sh-pair-head">
        <span class="sh-row-label">${t(spec.titleKey)}</span>
        <span class="sh-pair-summary kc-tabular">
          ${first.value_display} – ${second.value_display}
        </span>
      </div>
      <div class="sh-pair-grid">
        ${renderPairedBoundSlot(ctx, first, t(spec.firstLabelKey))}
        ${renderPairedBoundSlot(ctx, second, t(spec.secondLabelKey))}
      </div>
    </div>
  `;
}
