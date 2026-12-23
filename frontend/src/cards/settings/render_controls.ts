/**
 * De-noised inline live-entity controls, scalar option controls, paired Min/Max
 * & Start/End range rows, compact Hardware & Integration rows, and confirmation
 * bar renderers for `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type {
  HomeAssistant,
  SettingsEntityControl,
  SettingsOptionControl,
  SettingsRowItem,
} from "../../types.ts";
import {
  clampAndRoundNumber,
  isRowActiveLimit,
  isRowEditableInline,
  readLiveNumberValue,
  readLiveSelectValue,
  readLiveSwitchState,
  type SettingPairSpec,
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

export interface SettingsRowRenderContext {
  hass: HomeAssistant | null;
  busyIds: ReadonlySet<string>;
  pendingConfirm: PendingOptionConfirm | null;
  showExpert: boolean;
  t: SettingsTranslate;
  onOpenMoreInfo: (entityId: string) => void;
  onCallEntityControl: (
    row: SettingsRowItem,
    domain: string,
    service: string,
    serviceData: Record<string, unknown>,
  ) => void;
  onCommitNumber: (row: SettingsRowItem, ctrl: SettingsEntityControl, value: number) => void;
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

export interface RenderRowOptions {
  /** Suppress repeated passive info hints inside collapsed inactive blocks. */
  suppressInactiveInfoHint?: boolean;
  /** Compact read-only layout inside a Hardware & Integration block. */
  compactHardware?: boolean;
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
      class="sh-icon-btn"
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
      class="sh-icon-btn"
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
        class="sh-link-btn"
        aria-label=${t("disabled_entity_cta_for", { label: row.label })}
        data-open-entity=${ctrl.entity_id}
        @click=${() => ctx.onOpenMoreInfo(ctrl.entity_id)}
      >
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${t("disabled_entity_cta")}</span>
      </button>
    `;
  }

  if (ctrl.domain === "switch") {
    const isOn = readLiveSwitchState(ctx.hass, ctrl, row.value_display);
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          <button
            type="button"
            role="switch"
            class="sh-switch-btn ${isOn ? "is-on" : ""}"
            aria-checked=${isOn ? "true" : "false"}
            aria-label=${t("toggle_label", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-inline-switch=${ctrl.entity_id}
            @click=${() =>
              ctx.onCallEntityControl(row, "switch", isOn ? "turn_off" : "turn_on", {})}
          >
            <span class="sh-switch-thumb" aria-hidden="true"></span>
          </button>
          ${renderResetButton(ctx, row, () => ctx.onResetEntityRow(row))}
          ${renderMoreInfoButton(ctx, row, ctrl.entity_id)}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
  }

  if (ctrl.domain === "select") {
    const currentVal = readLiveSelectValue(ctx.hass, ctrl, row.value_display);
    const options = ctrl.options ?? [];
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          <select
            class="kc-select sh-select"
            aria-label=${t("select_label", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-inline-select=${ctrl.entity_id}
            .value=${live(currentVal)}
            @change=${(ev: Event) => {
              const val = (ev.target as HTMLSelectElement).value;
              if (val === currentVal) return;
              ctx.onCallEntityControl(row, "select", "select_option", { option: val });
            }}
          >
            ${options.map(
              (opt) => html`
                <option value=${opt.value} ?selected=${opt.value === currentVal}>
                  ${opt.label}
                </option>
              `,
            )}
          </select>
          ${renderResetButton(ctx, row, () => ctx.onResetEntityRow(row))}
          ${renderMoreInfoButton(ctx, row, ctrl.entity_id)}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
  }

  const currentNum = readLiveNumberValue(ctx.hass, ctrl, row.value_display);
  const step = typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1;
  const minVal = typeof ctrl.min === "number" ? ctrl.min : undefined;
  const maxVal = typeof ctrl.max === "number" ? ctrl.max : undefined;
  const atMin = currentNum !== null && minVal !== undefined && currentNum <= minVal;
  const atMax = currentNum !== null && maxVal !== undefined && currentNum >= maxVal;

  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        <div class="sh-num-ctrl">
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${t("decrease_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || currentNum === null || atMin}
            data-step-dec=${ctrl.entity_id}
            @click=${() => {
              if (currentNum !== null) {
                ctx.onCommitNumber(row, ctrl, currentNum - step);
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
            min=${minVal ?? nothing}
            max=${maxVal ?? nothing}
            step=${step}
            ?disabled=${busy}
            data-inline-number=${ctrl.entity_id}
            .value=${live(currentNum !== null ? String(currentNum) : "")}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              const raw = input.value.trim();
              const snapStr = currentNum !== null ? String(currentNum) : "";
              // Guard empty strings: Number("") === 0 would silently clobber live controls.
              if (!raw) {
                input.value = snapStr;
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed)) {
                input.value = snapStr;
                return;
              }
              const clamped = clampAndRoundNumber(parsed, minVal, maxVal, step);
              if (currentNum !== null && Math.abs(clamped - currentNum) <= 1e-9) {
                input.value = String(currentNum);
                return;
              }
              input.value = String(clamped);
              ctx.onCommitNumber(row, ctrl, clamped);
            }}
          />
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${t("increase_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || currentNum === null || atMax}
            data-step-inc=${ctrl.entity_id}
            @click=${() => {
              if (currentNum !== null) {
                ctx.onCommitNumber(row, ctrl, currentNum + step);
              }
            }}
          >
            +
          </button>
          ${ctrl.unit ? html`<span class="sh-unit-label">${ctrl.unit}</span>` : nothing}
        </div>
        ${renderResetButton(ctx, row, () => ctx.onResetEntityRow(row))}
        ${renderMoreInfoButton(ctx, row, ctrl.entity_id)}
      </div>
      ${renderModifiedDefaultCaption(ctx, row)}
    </div>
  `;
}

function renderOptionControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  ctrl: SettingsOptionControl,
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

  if (ctrl.value_type === "bool") {
    const isOn = pendingEdit ? Boolean(pendingEdit.nextValue) : Boolean(ctrl.raw_value);
    const showMixedRatio =
      ctrl.scope === "global" &&
      Boolean(row.value_display) &&
      row.value_display !== t("state_on") &&
      row.value_display !== t("state_off");
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          ${showMixedRatio ? html`<span class="sh-mixed-value" data-mixed-value>${row.value_display}</span>` : nothing}
          <button
            type="button"
            role="switch"
            class="sh-switch-btn ${isOn ? "is-on" : ""}"
            aria-checked=${isOn ? "true" : "false"}
            aria-label=${t("toggle_label", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-option-switch=${row.key}
            @click=${() => ctx.onRequestOptionChange(row, ctrl, !isOn, false)}
          >
            <span class="sh-switch-thumb" aria-hidden="true"></span>
          </button>
          ${resetBtn}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
  }

  if (ctrl.value_type === "select") {
    const currentVal = String(ctrl.raw_value);
    const displayVal = pendingEdit ? String(pendingEdit.nextValue) : currentVal;
    const options = ctrl.options ?? [];
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          <select
            class="kc-select sh-select"
            aria-label=${t("select_label", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-option-select=${row.key}
            .value=${live(displayVal)}
            @change=${(ev: Event) => {
              const val = (ev.target as HTMLSelectElement).value;
              if (!pendingEdit && val === currentVal) return;
              ctx.onRequestOptionChange(row, ctrl, val, false);
            }}
          >
            ${options.map(
              (opt) => html`
                <option value=${opt.value} ?selected=${opt.value === displayVal}>
                  ${opt.label}
                </option>
              `,
            )}
          </select>
          ${resetBtn}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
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
          ${resetBtn}
        </div>
        ${renderModifiedDefaultCaption(ctx, row)}
      </div>
    `;
  }

  const currentNum = Number(ctrl.raw_value);
  const validNum = Number.isFinite(currentNum);
  const displayNum = pendingEdit ? Number(pendingEdit.nextValue) : currentNum;
  const validDisplayNum = Number.isFinite(displayNum);
  const baseNum = validDisplayNum ? displayNum : currentNum;
  const validBase = Number.isFinite(baseNum);
  const step = typeof ctrl.step === "number" && ctrl.step > 0 ? ctrl.step : 1;
  const minVal = typeof ctrl.min === "number" ? ctrl.min : undefined;
  const maxVal = typeof ctrl.max === "number" ? ctrl.max : undefined;
  const atMin = validBase && minVal !== undefined && baseNum <= minVal;
  const atMax = validBase && maxVal !== undefined && baseNum >= maxVal;

  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        <div class="sh-num-ctrl">
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${t("decrease_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || !validBase || atMin}
            data-option-dec=${row.key}
            @click=${() => {
              if (validBase) {
                const clamped = clampAndRoundNumber(baseNum - step, minVal, maxVal, step);
                ctx.onRequestOptionChange(row, ctrl, clamped, false);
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
            min=${minVal ?? nothing}
            max=${maxVal ?? nothing}
            step=${step}
            ?disabled=${busy}
            data-option-number=${row.key}
            .value=${live(validDisplayNum ? String(displayNum) : "")}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              const raw = input.value.trim();
              const snapStr = validDisplayNum ? String(displayNum) : "";
              // Guard empty strings: Number("") === 0 would silently clobber scalar options.
              if (!raw) {
                input.value = snapStr;
                return;
              }
              const parsed = Number(raw);
              if (!Number.isFinite(parsed)) {
                input.value = snapStr;
                return;
              }
              const clamped = clampAndRoundNumber(parsed, minVal, maxVal, step);
              if (!pendingEdit && validNum && Math.abs(clamped - currentNum) <= 1e-9) {
                input.value = String(currentNum);
                return;
              }
              input.value = String(clamped);
              ctx.onRequestOptionChange(row, ctrl, clamped, false);
            }}
          />
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${t("increase_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy || !validBase || atMax}
            data-option-inc=${row.key}
            @click=${() => {
              if (validBase) {
                const clamped = clampAndRoundNumber(baseNum + step, minVal, maxVal, step);
                ctx.onRequestOptionChange(row, ctrl, clamped, false);
              }
            }}
          >
            +
          </button>
          ${ctrl.unit ? html`<span class="sh-unit-label">${ctrl.unit}</span>` : nothing}
        </div>
        ${resetBtn}
      </div>
      ${renderModifiedDefaultCaption(ctx, row)}
    </div>
  `;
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

export function renderSettingsRow(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  opts: RenderRowOptions = {},
): TemplateResult {
  const { t } = ctx;
  const pendingForRow =
    ctx.pendingConfirm && ctx.pendingConfirm.rowId === row.id ? ctx.pendingConfirm : null;

  if (opts.compactHardware && !row.entity_control && !row.option_control) {
    return html`
      <div class="sh-row is-hardware ${row.is_modified ? "is-modified" : ""}" data-row-key=${row.key}>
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
          ${renderRowHint(row, opts.suppressInactiveInfoHint)}
        </div>
        <div class="sh-row-control">
          <a
            class="sh-hw-link"
            href=${row.deep_link}
            aria-label=${t("open_integration_for", { label: row.label })}
            data-deep-link=${row.key}
            @click=${(ev: MouseEvent) => ctx.onDeepLinkClick(ev, row.deep_link)}
          >
            <span class="sh-hw-val-wrap">
              <span class="sh-value-text">${row.value_display}</span>
              ${renderModifiedDefaultCaption(ctx, row)}
            </span>
            <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
          </a>
        </div>
      </div>
    `;
  }

  return html`
    <div
      class="sh-row ${row.is_modified ? "is-modified" : ""} ${isRowActiveLimit(row) ? "is-limited" : ""}"
      data-row-key=${row.key}
    >
      <div class="sh-row-info">
        <div class="sh-row-label-line">
          <span class="sh-row-label">${row.label}</span>
          ${renderRowTooltip(row, t)}
          ${renderExceptionBadges(ctx, row)}
        </div>
        ${renderRowDescription(row)}
        ${renderRowHint(row, opts.suppressInactiveInfoHint)}
      </div>
      <div class="sh-row-control">
        ${
          row.entity_control
            ? renderInlineControl(ctx, row, row.entity_control)
            : row.option_control
              ? renderOptionControl(ctx, row, row.option_control)
              : html`
                  <a
                    class="sh-hw-link"
                    href=${row.deep_link}
                    aria-label=${t("open_integration_for", { label: row.label })}
                    data-deep-link=${row.key}
                    @click=${(ev: MouseEvent) => ctx.onDeepLinkClick(ev, row.deep_link)}
                  >
                    <span class="sh-hw-val-wrap">
                      <span class="sh-value-text">${row.value_display}</span>
                      ${renderModifiedDefaultCaption(ctx, row)}
                    </span>
                    <ha-icon class="kc-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                  </a>
                `
        }
      </div>
      ${pendingForRow ? renderOptionConfirmBar(ctx, pendingForRow) : nothing}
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
  return html`
    <div
      class="sh-pair-slot ${row.is_modified ? "is-modified" : ""} ${isRowActiveLimit(row) ? "is-limited" : ""}"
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
        <span class="sh-pair-summary kc-tabular">${first.value_display} – ${second.value_display}</span>
      </div>
      <div class="sh-pair-grid">
        ${renderPairedBoundSlot(ctx, first, t(spec.firstLabelKey))}
        ${renderPairedBoundSlot(ctx, second, t(spec.secondLabelKey))}
      </div>
    </div>
  `;
}
