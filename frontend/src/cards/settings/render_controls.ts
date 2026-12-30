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
  SettingsHintTone,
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

interface NormalizedNumericBounds {
  min: number | undefined;
  max: number | undefined;
  step: number;
}

interface RowHintData {
  id: string;
  text: string;
  tone: SettingsHintTone;
}

interface RowTextSlot {
  id: string;
  text: string;
}

interface RowAriaMeta {
  rowToken: string;
  desc: RowTextSlot | null;
  hint: RowHintData | null;
  defaultCaption: RowTextSlot | null;
  describedBy: string | undefined;
}

// Match backend `settings_catalog/validation.py` float equality tolerance.
const _FLOAT_EQUALITY_TOLERANCE = 1e-6;
const _DECIMAL_NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const _HHMM_OPT_SECONDS_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/;
const _HORIZONTAL_TRIM_RE = /^[ \t]+|[ \t]+$/g;
const _SAFE_DOM_ID_RE = /^[a-zA-Z0-9_-]+$/;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const _HINT_TONE_ICONS: Readonly<Record<SettingsHintTone, string>> = {
  info: "mdi:information-outline",
  warn: "mdi:alert-outline",
  ok: "mdi:check-circle-outline",
};

function _domIdToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (_SAFE_DOM_ID_RE.test(trimmed)) return trimmed;
  const slug = trimmed.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "id";
  // Deterministic FNV-1a suffix keeps distinct raw IDs collision-free after sanitization.
  let hash = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i += 1) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${slug}-${(hash >>> 0).toString(36)}`;
}

function _joinAriaIds(...ids: Array<string | undefined>): string | undefined {
  const present = ids.filter((id): id is string => Boolean(id));
  return present.length > 0 ? present.join(" ") : undefined;
}

function _finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value === 0
      ? 0
      : value
    : undefined;
}

function _parseStrictFiniteNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? (value === 0 ? 0 : value) : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !_DECIMAL_NUMBER_RE.test(trimmed)) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? (parsed === 0 ? 0 : parsed) : null;
  }
  return null;
}

function _resolveNumericBounds(
  ctrl: { min?: number | null; max?: number | null; step?: number | null },
  integerOnly = false,
): NormalizedNumericBounds {
  let min = _finiteNumber(ctrl.min);
  let max = _finiteNumber(ctrl.max);
  if (min !== undefined && max !== undefined && min > max) {
    [min, max] = [max, min];
  }
  const rawStep = _finiteNumber(ctrl.step);
  let step = rawStep !== undefined && rawStep > 0 ? rawStep : 1;
  if (integerOnly) {
    step = Math.max(1, Math.round(step));
  }
  return { min, max, step };
}

function _normalizeTimeHHMM(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Strip horizontal spaces/tabs only so trailing newlines fail validation like validation.py.
  const match = _HHMM_OPT_SECONDS_RE.exec(raw.replace(_HORIZONTAL_TRIM_RE, ""));
  return match ? `${match[1]}:${match[2]}` : null;
}

function _resolveShiftStepMinutes(raw: unknown): number {
  return typeof raw === "number" &&
    Number.isInteger(raw) &&
    raw >= MIN_LIGHTS_ON_SHIFT_STEP_MINUTES &&
    raw <= MAX_LIGHTS_ON_SHIFT_STEP_MINUTES
    ? raw
    : DEFAULT_LIGHTS_ON_SHIFT_STEP_MINUTES;
}

function _finiteNonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
}

function _stringifyOptionValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  return "";
}

function _safeDeepLinkHref(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("//") || _URI_SCHEME_RE.test(trimmed) || /\s/.test(trimmed)) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return null;
    }
  }
  return trimmed;
}

function _resolveHintTone(raw: string | null | undefined): SettingsHintTone {
  return typeof raw === "string" && Object.hasOwn(_HINT_TONE_ICONS, raw)
    ? (raw as SettingsHintTone)
    : "info";
}

function _resolveRowHint(
  row: SettingsRowItem,
  rowToken: string,
  suppressInactiveInfoHint: boolean,
  hideDuplicateShiftHint: boolean,
): RowHintData | null {
  if (hideDuplicateShiftHint) return null;
  const text = row.effective_hint?.trim() ?? "";
  if (!text) return null;
  const tone = _resolveHintTone(row.effective_tone);
  if (suppressInactiveInfoHint && tone === "info" && !row.entity_control?.disabled_in_registry) {
    return null;
  }
  return { id: `sh-hint-${rowToken}`, text, tone };
}

function _prepareRowAria(
  row: SettingsRowItem,
  suppressInactiveInfoHint: boolean,
  hideDuplicateShiftHint: boolean,
): RowAriaMeta {
  const rowToken = _domIdToken(row.id || row.key);
  const descText = row.description.trim();
  const desc = descText ? { id: `sh-desc-${rowToken}`, text: descText } : null;
  const hint = _resolveRowHint(row, rowToken, suppressInactiveInfoHint, hideDuplicateShiftHint);
  const defaultText = row.is_modified ? (row.default_display?.trim() ?? "") : "";
  const defaultCaption = defaultText ? { id: `sh-def-${rowToken}`, text: defaultText } : null;
  return {
    rowToken,
    desc,
    hint,
    defaultCaption,
    describedBy: _joinAriaIds(desc?.id, hint?.id, defaultCaption?.id),
  };
}

function buildRowTooltipText(row: SettingsRowItem, t: SettingsTranslate): string {
  const entityId = row.entity_control?.entity_id.trim() ?? "";
  const entitySuffix = entityId ? ` (${entityId})` : "";
  const menuPath = row.menu_path.trim();
  if (menuPath) {
    return `${t("tooltip_source_prefix")} ${menuPath}${entitySuffix}`;
  }
  return row.description.trim();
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
  desc: RowTextSlot | null,
  className: string,
): TemplateResult | typeof nothing {
  if (!desc) return nothing;
  return html`<div id=${desc.id} class=${className} data-row-desc>${desc.text}</div>`;
}

function renderResetButton(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  onClick: () => void,
): TemplateResult | typeof nothing {
  if (!row.can_reset) return nothing;
  const busy = ctx.busyIds.has(row.id);
  const defaultDisplay = row.default_display?.trim() ?? "";
  const resetLabel = defaultDisplay
    ? ctx.t("reset_to_default_value", { label: row.label, value: defaultDisplay })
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
      @click=${busy ? nothing : onClick}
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
  defaultCaption: RowTextSlot | null,
): TemplateResult | typeof nothing {
  if (!defaultCaption) return nothing;
  return html`
    <span
      id=${defaultCaption.id}
      class="sh-default-text"
      data-default-caption
      data-modified-indicator
    >
      <span class="sh-changed-dot" aria-hidden="true"></span>
      <span>${ctx.t("default_prefix", { value: defaultCaption.text })}</span>
    </span>
  `;
}

function _splitHardwareValueChips(valueDisplay: string): string[] | null {
  if (!valueDisplay || valueDisplay.includes("(") || valueDisplay.includes(")")) {
    return null;
  }
  const parts = valueDisplay
    .split(", ")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length >= 2 ? parts : null;
}

function _renderHardwareValueDisplay(valueDisplay: string): TemplateResult {
  const chips = _splitHardwareValueChips(valueDisplay);
  if (chips) {
    return html`
      <span class="sh-value-text sh-entity-chips" data-entity-chips>
        ${chips.map((item) => html`<span class="sh-entity-chip">${item}</span>`)}
      </span>
    `;
  }
  return html`<span class="sh-value-text">${valueDisplay}</span>`;
}

function renderHardwareLink(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  aria: RowAriaMeta,
): TemplateResult {
  const safeHref = _safeDeepLinkHref(row.deep_link);
  if (!safeHref) {
    return html`
      <div class="sh-value-stack">
        ${_renderHardwareValueDisplay(row.value_display)}
        ${renderModifiedDefaultCaption(ctx, aria.defaultCaption)}
      </div>
    `;
  }
  return html`
    <a
      class="sh-hw-link"
      href=${safeHref}
      aria-label=${ctx.t("open_integration_for", { label: row.label })}
      aria-describedby=${aria.describedBy ?? nothing}
      data-deep-link=${row.key}
      @click=${(ev: MouseEvent) => ctx.onDeepLinkClick(ev, safeHref)}
    >
      <span class="sh-hw-val-wrap">
        ${_renderHardwareValueDisplay(row.value_display)}
        ${renderModifiedDefaultCaption(ctx, aria.defaultCaption)}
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
  describedBy?: string;
  defaultCaption: RowTextSlot | null;
  leading?: TemplateResult | typeof nothing;
  trailing: TemplateResult | typeof nothing;
  onToggle: () => void;
}): TemplateResult {
  const { ctx, row, mode, dataKey, isOn, busy, describedBy, defaultCaption } = opts;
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
          aria-describedby=${describedBy ?? nothing}
          aria-busy=${busy ? "true" : nothing}
          aria-disabled=${busy ? "true" : nothing}
          ?disabled=${busy}
          data-inline-switch=${mode === "inline" ? dataKey : nothing}
          data-option-switch=${mode === "option" ? dataKey : nothing}
          @click=${busy ? nothing : opts.onToggle}
        >
          <span class="sh-switch-thumb" aria-hidden="true"></span>
        </button>
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, defaultCaption)}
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
  describedBy?: string;
  defaultCaption: RowTextSlot | null;
  trailing: TemplateResult | typeof nothing;
  onChange: (nextVal: string) => void;
}): TemplateResult {
  const { ctx, row, mode, dataKey, displayVal, options, busy, describedBy, defaultCaption } = opts;
  const allowedValues = new Set(options.map((opt) => opt.value));
  const hasOptions = allowedValues.size > 0;
  const isInvalid = !hasOptions || !allowedValues.has(displayVal);
  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line is-select-line">
        <select
          class="kc-select sh-select"
          aria-label=${ctx.t("select_label", { label: row.label })}
          aria-describedby=${describedBy ?? nothing}
          aria-invalid=${isInvalid ? "true" : nothing}
          aria-busy=${busy ? "true" : nothing}
          ?disabled=${busy || !hasOptions}
          data-inline-select=${mode === "inline" ? dataKey : nothing}
          data-option-select=${mode === "option" ? dataKey : nothing}
          .value=${live(displayVal)}
          @change=${(ev: Event) => {
            const select = ev.target as HTMLSelectElement;
            if (busy || !allowedValues.has(select.value)) {
              select.value = displayVal;
              return;
            }
            opts.onChange(select.value);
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
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, defaultCaption)}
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
  invalidValue?: boolean;
  allowCommitSameAsCurrent?: boolean;
  describedBy?: string;
  defaultCaption: RowTextSlot | null;
  trailing: TemplateResult | typeof nothing;
  onCommit: (clamped: number) => void;
}): TemplateResult {
  const {
    ctx,
    row,
    mode,
    dataKey,
    currentNum,
    displayNum,
    min,
    max,
    step,
    busy,
    describedBy,
    defaultCaption,
  } = opts;
  const unit = opts.unit?.trim() ?? "";
  const baseNum = displayNum ?? currentNum;
  const atMin = baseNum !== null && min !== undefined && baseNum <= min + _FLOAT_EQUALITY_TOLERANCE;
  const atMax = baseNum !== null && max !== undefined && baseNum >= max - _FLOAT_EQUALITY_TOLERANCE;
  const isOutOfRange =
    displayNum !== null &&
    ((min !== undefined && displayNum < min - _FLOAT_EQUALITY_TOLERANCE) ||
      (max !== undefined && displayNum > max + _FLOAT_EQUALITY_TOLERANCE));
  const isInvalid = Boolean(opts.invalidValue || isOutOfRange);

  const canStep = !busy && baseNum !== null;
  const commitStep = canStep
    ? (delta: number): void => {
        const next = clampAndRoundNumber(baseNum + delta, min, max, step);
        if (
          !Number.isFinite(next) ||
          (!opts.allowCommitSameAsCurrent &&
            currentNum !== null &&
            Math.abs(next - currentNum) <= _FLOAT_EQUALITY_TOLERANCE)
        ) {
          return;
        }
        opts.onCommit(next);
      }
    : null;

  return html`
    <div class="sh-ctrl-col">
      <div class="sh-ctrl-line">
        <div class="sh-num-ctrl">
          <button
            type="button"
            class="sh-step-btn"
            aria-label=${ctx.t("decrease_value", { label: row.label })}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${!canStep || atMin}
            data-step-dec=${mode === "inline" ? dataKey : nothing}
            data-option-dec=${mode === "option" ? dataKey : nothing}
            @click=${commitStep ? () => commitStep(-step) : nothing}
          >
            −
          </button>
          <input
            type="number"
            dir="ltr"
            inputmode=${Number.isInteger(step) ? "numeric" : "decimal"}
            class="kc-input sh-num-input"
            aria-label=${row.label}
            aria-describedby=${describedBy ?? nothing}
            aria-invalid=${isInvalid ? "true" : nothing}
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
              const snapStr = displayNum !== null ? String(displayNum) : "";
              if (busy) {
                input.value = snapStr;
                return;
              }
              // Reject empty/non-decimal values so Number("") === 0 never clobbers live or option controls.
              const parsed = _parseStrictFiniteNumber(input.value);
              if (parsed === null) {
                input.value = snapStr;
                return;
              }
              const clamped = clampAndRoundNumber(parsed, min, max, step);
              if (
                !opts.allowCommitSameAsCurrent &&
                currentNum !== null &&
                Math.abs(clamped - currentNum) <= _FLOAT_EQUALITY_TOLERANCE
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
            ?disabled=${!canStep || atMax}
            data-step-inc=${mode === "inline" ? dataKey : nothing}
            data-option-inc=${mode === "option" ? dataKey : nothing}
            @click=${commitStep ? () => commitStep(step) : nothing}
          >
            +
          </button>
          ${unit ? html`<span class="sh-unit-label">${localizeSettingUnit(unit, ctx.lang)}</span>` : nothing}
        </div>
        ${opts.trailing}
      </div>
      ${renderModifiedDefaultCaption(ctx, defaultCaption)}
    </div>
  `;
}

function renderInlineControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  ctrl: SettingsEntityControl,
  aria: RowAriaMeta,
): TemplateResult {
  const { t } = ctx;
  const busy = ctx.busyIds.has(row.id);
  const entityId = ctrl.entity_id.trim();
  if (ctrl.disabled_in_registry) {
    return html`
      <div class="sh-value-stack">
        <span class="sh-value-text">${row.value_display}</span>
        ${renderModifiedDefaultCaption(ctx, aria.defaultCaption)}
      </div>
      <button
        type="button"
        class="kc-btn-secondary sh-link-btn"
        aria-label=${t("disabled_entity_cta_for", { label: row.label })}
        aria-describedby=${aria.describedBy ?? nothing}
        data-open-entity=${entityId}
        @click=${() => ctx.onOpenMoreInfo(entityId)}
      >
        <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
        <span>${t("disabled_entity_cta")}</span>
      </button>
    `;
  }

  const trailing = html`
    ${renderResetButton(ctx, row, () => ctx.onResetEntityRow(row))}
    ${renderMoreInfoButton(ctx, row, entityId)}
  `;

  if (ctrl.domain === "switch") {
    const isOn = readLiveSwitchState(ctx.hass, ctrl, row.value_display);
    return renderSwitchControl({
      ctx,
      row,
      mode: "inline",
      dataKey: entityId,
      isOn,
      busy,
      describedBy: aria.describedBy,
      defaultCaption: aria.defaultCaption,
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
      dataKey: entityId,
      displayVal: currentVal,
      options: ctrl.options ?? [],
      busy,
      describedBy: aria.describedBy,
      defaultCaption: aria.defaultCaption,
      trailing,
      onChange: (val) => {
        if (val !== currentVal) {
          ctx.onCallEntityControl(row, "select", "select_option", { option: val });
        }
      },
    });
  }

  if (ctrl.domain === "number") {
    const currentNum = readLiveNumberValue(ctx.hass, ctrl, row.value_display);
    const { min, max, step } = _resolveNumericBounds(ctrl);
    return renderNumberStepperControl({
      ctx,
      row,
      mode: "inline",
      dataKey: entityId,
      currentNum,
      displayNum: currentNum,
      min,
      max,
      step,
      unit: ctrl.unit,
      busy,
      describedBy: aria.describedBy,
      defaultCaption: aria.defaultCaption,
      trailing,
      onCommit: (clamped) => ctx.onCommitNumber(row, clamped),
    });
  }

  return renderHardwareLink(ctx, row, aria);
}

function renderOptionControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  ctrl: SettingsOptionControl,
  aria: RowAriaMeta,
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
    // Match helpers.ts / validation.py strict boolean check so strings like "false" never render ON.
    const isOn = pendingEdit ? pendingEdit.nextValue === true : ctrl.raw_value === true;
    const trimmedDisplay = row.value_display.trim();
    const showMixedRatio =
      ctrl.scope === "global" &&
      trimmedDisplay !== "" &&
      trimmedDisplay !== t("state_on") &&
      trimmedDisplay !== t("state_off");
    const mixedId = showMixedRatio ? `sh-mixed-${aria.rowToken}` : undefined;
    return renderSwitchControl({
      ctx,
      row,
      mode: "option",
      dataKey: row.key,
      isOn,
      busy,
      describedBy: _joinAriaIds(mixedId, aria.describedBy),
      defaultCaption: aria.defaultCaption,
      leading: mixedId
        ? html`<span id=${mixedId} class="sh-mixed-value" data-mixed-value>${trimmedDisplay}</span>`
        : nothing,
      trailing,
      onToggle: () => ctx.onRequestOptionChange(row, ctrl, !isOn, false),
    });
  }

  if (ctrl.value_type === "select") {
    const currentVal = _stringifyOptionValue(ctrl.raw_value);
    const displayVal = pendingEdit ? _stringifyOptionValue(pendingEdit.nextValue) : currentVal;
    return renderSelectControl({
      ctx,
      row,
      mode: "option",
      dataKey: row.key,
      displayVal,
      options: ctrl.options ?? [],
      busy,
      describedBy: aria.describedBy,
      defaultCaption: aria.defaultCaption,
      trailing,
      onChange: (val) => {
        if (!pendingEdit && val === currentVal) return;
        ctx.onRequestOptionChange(row, ctrl, val, false);
      },
    });
  }

  if (ctrl.value_type === "time") {
    const timeVal = _normalizeTimeHHMM(ctrl.raw_value) ?? "";
    const displayTime = pendingEdit ? (_normalizeTimeHHMM(pendingEdit.nextValue) ?? "") : timeVal;
    const isInvalidTime = displayTime === "";
    return html`
      <div class="sh-ctrl-col">
        <div class="sh-ctrl-line">
          <input
            type="time"
            dir="ltr"
            class="kc-input sh-time-input"
            aria-label=${t("time_label", { label: row.label })}
            aria-describedby=${aria.describedBy ?? nothing}
            aria-invalid=${isInvalidTime ? "true" : nothing}
            aria-busy=${busy ? "true" : nothing}
            ?disabled=${busy}
            data-option-time=${row.key}
            .value=${live(displayTime)}
            @change=${(ev: Event) => {
              const input = ev.target as HTMLInputElement;
              if (busy) {
                input.value = displayTime;
                return;
              }
              const normalized = _normalizeTimeHHMM(input.value);
              if (normalized === null) {
                input.value = displayTime;
                return;
              }
              if (!pendingEdit && normalized === timeVal) {
                input.value = timeVal;
                return;
              }
              input.value = normalized;
              ctx.onRequestOptionChange(row, ctrl, normalized, false);
            }}
          />
          ${trailing}
        </div>
        ${renderModifiedDefaultCaption(ctx, aria.defaultCaption)}
      </div>
    `;
  }

  if (ctrl.value_type === "number" || ctrl.value_type === "int") {
    const currentNum = _parseStrictFiniteNumber(ctrl.raw_value);
    const displayNum = pendingEdit ? _parseStrictFiniteNumber(pendingEdit.nextValue) : currentNum;
    const { min, max, step } = _resolveNumericBounds(ctrl, ctrl.value_type === "int");
    return renderNumberStepperControl({
      ctx,
      row,
      mode: "option",
      dataKey: row.key,
      currentNum,
      displayNum,
      min,
      max,
      step,
      unit: ctrl.unit,
      busy,
      invalidValue: displayNum === null,
      allowCommitSameAsCurrent: Boolean(pendingEdit),
      describedBy: aria.describedBy,
      defaultCaption: aria.defaultCaption,
      trailing,
      onCommit: (clamped) => ctx.onRequestOptionChange(row, ctrl, clamped, false),
    });
  }

  return renderHardwareLink(ctx, row, aria);
}

function renderRowControl(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  aria: RowAriaMeta,
  reserveMoreInfoSlot = false,
): TemplateResult {
  if (row.entity_control) {
    return renderInlineControl(ctx, row, row.entity_control, aria);
  }
  if (row.option_control) {
    return renderOptionControl(ctx, row, row.option_control, aria, reserveMoreInfoSlot);
  }
  return renderHardwareLink(ctx, row, aria);
}

function renderOptionConfirmBar(
  ctx: SettingsRowRenderContext,
  pending: PendingOptionConfirm,
): TemplateResult {
  const { t } = ctx;
  const busy = ctx.busyIds.has(pending.rowId);
  const confirmToken = _domIdToken(pending.rowId || pending.key);
  const titleId = `sh-confirm-title-${confirmToken}`;
  const midRunNoteId = pending.midRunRisky ? `sh-confirm-midrun-${confirmToken}` : undefined;
  const reloadNoteId = pending.requiresReload ? `sh-confirm-reload-${confirmToken}` : undefined;
  const describedBy = _joinAriaIds(midRunNoteId, reloadNoteId);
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
      aria-describedby=${describedBy ?? nothing}
      data-confirm-bar=${pending.key}
    >
      <div class="sh-confirm-text">
        <span id=${titleId} class="sh-confirm-title">${title}</span>
        ${
          midRunNoteId
            ? html`<span id=${midRunNoteId} class="sh-confirm-note">${t("confirm_mid_run_note")}</span>`
            : nothing
        }
        ${
          reloadNoteId
            ? html`<span id=${reloadNoteId} class="sh-confirm-note">${t("confirm_reload_note")}</span>`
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
          @click=${busy ? nothing : () => ctx.onApplyConfirmed(pending)}
        >
          ${t("confirm_apply")}
        </button>
        <button
          type="button"
          class="kc-btn-secondary"
          ?disabled=${busy}
          data-confirm-cancel
          @click=${busy ? nothing : ctx.onCancelConfirm}
        >
          ${t("confirm_cancel")}
        </button>
      </div>
    </div>
  `;
}

function renderRowHint(hint: RowHintData | null): TemplateResult | typeof nothing {
  if (!hint) return nothing;
  const icon = _HINT_TONE_ICONS[hint.tone];
  // Reserve colored accent boxes for active warnings/limits and active schedules/recipes;
  // render passive info notes calmly inline so inactive rows never shout over active ones.
  if (hint.tone === "info") {
    return html`
      <div id=${hint.id} class="sh-note-info" data-effective-hint>
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span>${hint.text}</span>
      </div>
    `;
  }
  return html`
    <div id=${hint.id} class="sh-hint is-${hint.tone}" data-effective-hint>
      <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
      <span>${hint.text}</span>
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
        ? html`<span class="kc-chip is-compact is-warn sh-badge is-limit" data-active-limit-badge>${t("badge_active_limit")}</span>`
        : nothing
    }
    ${
      row.is_expert && ctx.showExpert
        ? html`<span class="kc-chip is-compact is-muted sh-badge is-expert" data-expert-badge>${t("badge_expert")}</span>`
        : nothing
    }
  `;
}

function renderRowMeta(
  ctx: SettingsRowRenderContext,
  row: SettingsRowItem,
  aria: RowAriaMeta,
  compactHardware = false,
): TemplateResult | typeof nothing {
  const { t } = ctx;
  const showMidRun = Boolean(row.option_control?.mid_run_risky);
  const showReload = Boolean(row.requires_reload && (compactHardware || isRowEditableInline(row)));
  const showModifiedFallback = Boolean(row.is_modified && !aria.defaultCaption);

  if (!showMidRun && !showReload && !showModifiedFallback) {
    return nothing;
  }

  return html`
    <div class="sh-row-meta">
      ${
        showModifiedFallback
          ? html`
              <span class="sh-default-text" data-modified-indicator>
                <span class="sh-changed-dot" aria-hidden="true"></span>
                <span>${t("badge_modified")}</span>
              </span>
            `
          : nothing
      }
      ${
        showMidRun
          ? html`
              <span class="sh-meta-tag" data-meta-mid-run>
                <span class="kc-chip is-compact is-muted sh-badge is-mid-run">
                  <ha-icon icon="mdi:play-circle-outline" aria-hidden="true"></ha-icon>
                  <span>${t("badge_mid_run")}</span>
                </span>
                <kc-tooltip label=${t("badge_mid_run")} text=${t("confirm_mid_run_note")}></kc-tooltip>
              </span>
            `
          : nothing
      }
      ${
        showReload
          ? html`
              <span class="sh-meta-tag" data-meta-reload>
                <span class="kc-chip is-compact is-muted sh-badge is-reload">
                  <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                  <span>${t("badge_reload")}</span>
                </span>
                <kc-tooltip label=${t("badge_reload")} text=${t("confirm_reload_note")}></kc-tooltip>
              </span>
            `
          : nothing
      }
    </div>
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
  const activeCurrent = _normalizeTimeHHMM(active?.current_time);
  const activeTarget = _normalizeTimeHHMM(active?.target_time);
  const effectiveCurrent = activeCurrent ?? _normalizeTimeHHMM(row.value_display) ?? "06:00";
  const defaultTarget = activeTarget ?? effectiveCurrent;
  const defaultStep = _resolveShiftStepMinutes(active?.max_minutes_per_day);
  const validation = validateLightsOnShiftInput(
    shiftCtx.targetTime,
    shiftCtx.stepMinutes,
    effectiveCurrent,
  );
  const confirmedStepMinutes =
    shiftCtx.confirming && validation.valid ? validation.stepMinutes : null;
  const showTimeErr = !validation.timeValid;
  const showStepErr = !validation.stepValid;
  const showSameTimeNote = validation.timeValid && validation.stepValid && validation.sameAsCurrent;
  const entryToken = _domIdToken(shiftCtx.entryId || row.id);
  const panelId = `sh-lights-shift-panel-${entryToken}`;
  const targetTimeId = `sh-shift-target-time-${entryToken}`;
  const stepMinutesId = `sh-shift-step-minutes-${entryToken}`;
  const confirmTitleId = `sh-shift-confirm-title-${entryToken}`;
  const confirmDescId = `sh-shift-confirm-desc-${entryToken}`;
  const cancelConfirmBarId = `sh-shift-cancel-confirm-${entryToken}`;
  const cancelConfirmTitleId = `sh-shift-cancel-confirm-title-${entryToken}`;
  const cancelConfirmDescId = `sh-shift-cancel-confirm-desc-${entryToken}`;
  // Preserve stable live-region IDs for shift validation feedback (at most one shift panel opens per card).
  const timeErrId = "sh-shift-time-err";
  const stepErrId = "sh-shift-step-err";
  const sameTimeNoteId = "sh-shift-same-time-note";
  const activeSummary = active
    ? t("lights_on_shift_active_summary", {
        current: activeCurrent ?? effectiveCurrent,
        target: activeTarget ?? defaultTarget,
        done: _finiteNonNegativeInt(active.completed_steps),
        total: _finiteNonNegativeInt(active.total_steps),
        step: defaultStep,
      })
    : "";

  const handleTargetTimeEvent = (ev: Event): void => {
    shiftCtx.onTargetTimeChange((ev.target as HTMLInputElement).value);
  };
  const handleStepMinutesEvent = (ev: Event): void => {
    shiftCtx.onStepMinutesChange((ev.target as HTMLInputElement).value);
  };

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
                  aria-controls=${shiftCtx.cancelConfirming ? cancelConfirmBarId : nothing}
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
                        id=${cancelConfirmBarId}
                        class="kc-confirm-bar is-warn sh-confirm-bar"
                        role="alertdialog"
                        aria-modal="false"
                        aria-labelledby=${cancelConfirmTitleId}
                        aria-describedby=${cancelConfirmDescId}
                        data-shift-cancel-confirm-bar="true"
                      >
                        <div class="sh-confirm-text">
                          <span id=${cancelConfirmTitleId} class="sh-confirm-title">
                            ${t("lights_on_shift_cancel_btn")}?
                          </span>
                          <span id=${cancelConfirmDescId} class="sh-confirm-note">
                            ${activeSummary}
                          </span>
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
          aria-controls=${shiftCtx.open ? panelId : nothing}
          aria-busy=${shiftCtx.busy ? "true" : nothing}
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
                id=${panelId}
                class="sh-shift-panel"
                data-settings-shift-panel="true"
              >
                <p class="sh-shift-hint">${t("lights_on_shift_hint")}</p>
                <div class="sh-shift-inputs">
                  <div class="sh-shift-field">
                    <label class="sh-shift-field-lbl" for=${targetTimeId}>
                      ${t("lights_on_shift_target_label")}
                    </label>
                    <input
                      id=${targetTimeId}
                      type="time"
                      dir="ltr"
                      class="kc-input sh-time-input"
                      data-shift-target-time="true"
                      aria-busy=${shiftCtx.busy ? "true" : nothing}
                      ?disabled=${shiftCtx.busy}
                      aria-invalid=${showTimeErr ? "true" : "false"}
                      aria-describedby=${
                        showTimeErr ? timeErrId : showSameTimeNote ? sameTimeNoteId : nothing
                      }
                      .value=${live(shiftCtx.targetTime)}
                      @input=${handleTargetTimeEvent}
                      @change=${handleTargetTimeEvent}
                    />
                  </div>
                  <div class="sh-shift-field">
                    <label class="sh-shift-field-lbl" for=${stepMinutesId}>
                      ${t("lights_on_shift_step_label")}
                    </label>
                    <input
                      id=${stepMinutesId}
                      type="number"
                      dir="ltr"
                      inputmode="numeric"
                      class="kc-input sh-num-input"
                      min=${MIN_LIGHTS_ON_SHIFT_STEP_MINUTES}
                      max=${MAX_LIGHTS_ON_SHIFT_STEP_MINUTES}
                      step="1"
                      data-shift-step-minutes="true"
                      aria-busy=${shiftCtx.busy ? "true" : nothing}
                      ?disabled=${shiftCtx.busy}
                      aria-invalid=${showStepErr ? "true" : "false"}
                      aria-describedby=${showStepErr ? stepErrId : nothing}
                      .value=${live(shiftCtx.stepMinutes)}
                      @input=${handleStepMinutesEvent}
                      @change=${handleStepMinutesEvent}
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
                            id=${timeErrId}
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
                            id=${stepErrId}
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
                  id=${sameTimeNoteId}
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
                  confirmedStepMinutes !== null
                    ? html`
                        <div
                          class="kc-confirm-bar is-warn sh-confirm-bar"
                          role="alertdialog"
                          aria-modal="false"
                          aria-labelledby=${confirmTitleId}
                          aria-describedby=${confirmDescId}
                          data-shift-confirm-bar="true"
                        >
                          <div class="sh-confirm-text">
                            <span id=${confirmTitleId} class="sh-confirm-title">
                              ${t("lights_on_shift_confirm_title", {
                                current: effectiveCurrent,
                                target: validation.normalizedTarget,
                                step: confirmedStepMinutes,
                              })}
                            </span>
                            <span id=${confirmDescId} class="sh-confirm-note">
                              ${t("lights_on_shift_hint")}
                            </span>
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
                                  confirmedStepMinutes,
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
                            aria-busy=${shiftCtx.busy ? "true" : nothing}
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
  const aria = _prepareRowAria(row, Boolean(opts.suppressInactiveInfoHint), hideDuplicateShiftHint);

  if (opts.compactHardware && !row.entity_control && !row.option_control) {
    return html`
      <div class="sh-row is-hardware ${row.is_modified ? "is-modified" : ""} ${isHighlighted ? "is-highlighted" : ""}" data-row-key=${row.key}>
        <div class="sh-row-info">
          <div class="sh-row-label-line">
            <span class="sh-row-label">${row.label}</span>
            ${renderRowTooltip(row, t)}
          </div>
          ${renderRowDescription(aria.desc, "sh-row-desc")}
          ${renderRowMeta(ctx, row, aria, true)}
          ${renderRowHint(aria.hint)}
        </div>
        <div class="sh-row-control">
          ${renderHardwareLink(ctx, row, aria)}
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
        ${renderRowDescription(aria.desc, "sh-row-desc")}
        ${renderRowMeta(ctx, row, aria, false)}
        ${renderRowHint(aria.hint)}
      </div>
      <div class="sh-row-control">
        ${renderRowControl(ctx, row, aria, opts.reserveMoreInfoSlot)}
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
  const aria = _prepareRowAria(row, false, false);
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
      ${renderRowDescription(aria.desc, "sh-pair-slot-desc")}
      ${renderRowMeta(ctx, row, aria, false)}
      <div class="sh-pair-slot-ctrl">
        ${renderRowControl(ctx, row, aria)}
      </div>
      ${renderRowHint(aria.hint)}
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
          <bdi>${first.value_display}</bdi> – <bdi>${second.value_display}</bdi>
        </span>
      </div>
      <div class="sh-pair-grid">
        ${renderPairedBoundSlot(ctx, first, t(spec.firstLabelKey))}
        ${renderPairedBoundSlot(ctx, second, t(spec.secondLabelKey))}
      </div>
    </div>
  `;
}
