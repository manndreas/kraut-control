/**
 * Pure Lit template renderers for `custom:kraut-control-actuators-card`:
 * - Limit & capacity transparency chips
 * - Inline pause/extend duration drawer
 * - Single & grouped actuator rows
 * - Climate probe / placement rows & loading skeleton
 */

import { html, nothing, type TemplateResult } from "lit";

import type { ActuatorsCardI18nKey } from "../../generated/i18n/actuators_card.ts";
import { formatCompactDecimal } from "../../shared/format.ts";
import type {
  ActuatorLimitKind,
  ActuatorOverviewDevice,
  ActuatorOverviewSensor,
  SensorPlacementKind,
} from "../../types.ts";
import {
  type DivergenceKind,
  formatDeviceStatusDisplay,
  formatRemainingUntil,
  isFaultDevice,
  type RoleGroupItem,
  resolveDeviceEntityId,
  roleAccentColor,
  shouldShowPriorityBadge,
} from "./helpers.ts";

export type ActuatorsLabelFn = (
  key: ActuatorsCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface PendingActuatorMenu {
  id: string;
  mode: "pause" | "extend";
}

export interface ActuatorRowRenderContext {
  lang: string;
  serverNowMs: number;
  canControl: boolean;
  resumingAll: boolean;
  busyIds: ReadonlySet<string>;
  pendingMenu: PendingActuatorMenu | null;
  entryId?: string;
  fieldGuidePath: string | null | undefined;
  lbl: ActuatorsLabelFn;
  onOpenMoreInfo: (entityId: string) => void;
  onOpenLimitedSettings?: () => void;
  onOpenSetupGuide?: () => void;
  onSetExclusion: (
    dev: ActuatorOverviewDevice,
    excluded: boolean,
    durationMinutes?: number,
    extend?: boolean,
    opts?: { showExtendedToast?: boolean; restoreFocusRowId?: string },
  ) => void;
  onToggleMenu: (actuatorId: string, mode: "pause" | "extend") => void;
  onCancelMenu: () => void;
}

interface DivergenceMeta {
  readonly icon: string | null;
  readonly prefixKey: ActuatorsCardI18nKey;
  readonly tipKey: ActuatorsCardI18nKey;
}

interface DurationPreset {
  readonly minutes: number | undefined;
  readonly allowExtend: boolean;
  readonly pauseKey: ActuatorsCardI18nKey;
  readonly extendKey: ActuatorsCardI18nKey;
}

const _DEFAULT_ACTUATOR_ICON = "mdi:cog-outline";

// Keep null-prototype frozen lookup tables so untrusted WS keys cannot hit Object.prototype.
const _LIMIT_LABEL_KEYS: Readonly<Record<ActuatorLimitKind, ActuatorsCardI18nKey>> = Object.freeze(
  Object.assign(Object.create(null) as Record<ActuatorLimitKind, ActuatorsCardI18nKey>, {
    user_max: "limit_user_max",
    user_min: "limit_user_min",
    quiet_hours: "limit_quiet_hours",
    drying_cap: "limit_drying_cap",
    lung_room_cap: "limit_lung_room_cap",
    light_max: "limit_light_max",
    light_min_dim: "limit_light_min_dim",
  } as const satisfies Readonly<Record<ActuatorLimitKind, ActuatorsCardI18nKey>>),
);

const _DIVERGENCE_META: Readonly<Record<Exclude<DivergenceKind, "none">, DivergenceMeta>> =
  Object.freeze(
    Object.assign(Object.create(null) as Record<Exclude<DivergenceKind, "none">, DivergenceMeta>, {
      held: Object.freeze({
        icon: "mdi:hand-back-left-outline",
        prefixKey: "status_held_prefix",
        tipKey: "status_held_tip",
      }),
      advisory: Object.freeze({
        icon: "mdi:eye-outline",
        prefixKey: "status_advisory_prefix",
        tipKey: "status_advisory_tip",
      }),
      fault: Object.freeze({
        icon: "mdi:alert-outline",
        prefixKey: "status_target_prefix",
        tipKey: "status_fault_tip",
      }),
      ramping: Object.freeze({
        icon: null,
        prefixKey: "status_target_prefix",
        tipKey: "status_ramping_tip",
      }),
    } as const satisfies Readonly<Record<Exclude<DivergenceKind, "none">, DivergenceMeta>>),
  );

const _KNOWN_PLACEMENTS: ReadonlySet<string> = new Set<SensorPlacementKind>([
  "canopy",
  "upper",
  "lower",
  "controller_probe",
  "monitor_only",
]);

const _DURATION_PRESETS: readonly DurationPreset[] = Object.freeze([
  Object.freeze({ minutes: 30, allowExtend: true, pauseKey: "opt_30m", extendKey: "opt_plus_30m" }),
  Object.freeze({ minutes: 120, allowExtend: true, pauseKey: "opt_2h", extendKey: "opt_plus_2h" }),
  Object.freeze({
    minutes: 1440,
    allowExtend: true,
    pauseKey: "opt_24h",
    extendKey: "opt_plus_24h",
  }),
  Object.freeze({
    minutes: undefined,
    allowExtend: false,
    pauseKey: "opt_indefinite",
    extendKey: "opt_indefinite",
  }),
]);

function _trimOrEmpty(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _isExcludedDevice(dev: ActuatorOverviewDevice): boolean {
  return dev.excluded === true || dev.control_state === "excluded";
}

function _clampRoundedPct(value: number): number {
  // Clamp to [0, 100] and normalize -0 to 0 to match backend limit serialization.
  return Math.round(Math.min(100, Math.max(0, value))) + 0;
}

function _lookupLimitLabelKey(kind: string): ActuatorsCardI18nKey {
  return Object.hasOwn(_LIMIT_LABEL_KEYS, kind)
    ? _LIMIT_LABEL_KEYS[kind as ActuatorLimitKind]
    : "limit_user_max";
}

function _lookupDivergenceMeta(kind: DivergenceKind): DivergenceMeta | null {
  return Object.hasOwn(_DIVERGENCE_META, kind)
    ? _DIVERGENCE_META[kind as Exclude<DivergenceKind, "none">]
    : null;
}

function _buildMenuId(rawId: string): string {
  // Hex-encode non-alphanumeric chars (including `_`) so distinct IDs like `fan.a` and `fan:a` never collide.
  return `ac-menu-${rawId.replace(/[^a-zA-Z0-9-]/g, (ch) => `_${ch.charCodeAt(0).toString(16)}_`)}`;
}

function _formatEntityTitle(prefix: string, entityId: string): string {
  const cleanPrefix = _trimOrEmpty(prefix);
  return cleanPrefix ? `${cleanPrefix} · ${entityId}` : entityId;
}

function _scopedControlLabel(actionLabel: string, itemName: string): string {
  const cleanAction = _trimOrEmpty(actionLabel);
  const cleanItem = _trimOrEmpty(itemName);
  if (cleanAction && cleanItem) return `${cleanAction}: ${cleanItem}`;
  return cleanAction || cleanItem;
}

function _disambiguatedButtonLabel(
  visibleLabel: string,
  itemName: string,
): string | typeof nothing {
  const cleanVisible = _trimOrEmpty(visibleLabel);
  const cleanItem = _trimOrEmpty(itemName);
  // Prefix with the exact visible label (WCAG 2.5.3) only when item context disambiguates repeated rows.
  return cleanVisible && cleanItem ? `${cleanVisible}: ${cleanItem}` : nothing;
}

function _iconStateClass(isFault: boolean, isPausedOrHold: boolean, isOff: boolean): string {
  if (isFault) return "is-error is-fault";
  if (isPausedOrHold) return "is-warn is-paused";
  if (isOff) return "is-muted is-off";
  return "";
}

function _renderPriorityBadge(
  priority: string,
  lang: string,
  fieldGuidePath: string | null | undefined,
  entryId?: string,
): TemplateResult {
  return html`
    <kc-priority-badge
      .priority=${priority}
      .lang=${lang}
      .fieldGuidePath=${fieldGuidePath}
      .entryId=${entryId}
    ></kc-priority-badge>
  `;
}

function _renderLimitChip(
  dev: ActuatorOverviewDevice,
  deviceName: string,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const lim = dev.limit;
  if (!lim || !Number.isFinite(lim.applied_pct) || !Number.isFinite(lim.unconstrained_pct)) {
    return nothing;
  }
  const isWarn = lim.safety_purge_capped === true;
  const applied = _clampRoundedPct(lim.applied_pct);
  const target = _clampRoundedPct(lim.unconstrained_pct);
  const rawKind = _trimOrEmpty(lim.kind);
  const labelKey = _lookupLimitLabelKey(rawKind);
  const chipLabel = ctx.lbl(labelKey, { pct: applied });
  const scopedLabel = _scopedControlLabel(chipLabel, deviceName);
  const buttonAriaLabel = _disambiguatedButtonLabel(chipLabel, deviceName);
  const tipText = ctx.lbl(isWarn ? "limit_safety_purge_tooltip" : "limit_tooltip", {
    target,
    applied,
  });
  const icon = isWarn ? "mdi:alert-circle-outline" : "mdi:tune-variant";
  const settingEid = _trimOrEmpty(lim.setting_entity_id);
  const toneCls = isWarn ? "is-warn is-warning" : "is-info";
  const settingsBtnTitle = _trimOrEmpty(ctx.lbl("open_settings_title")) || nothing;

  return html`
    <span
      class="ac-limit-wrap ${isWarn ? "is-warning" : ""}"
      data-limit-kind=${rawKind || nothing}
      data-limit-warning=${isWarn ? "true" : "false"}
    >
      ${
        settingEid
          ? html`
            <button
              type="button"
              class="kc-chip ac-limit-chip is-interactive ${toneCls}"
              aria-label=${buttonAriaLabel}
              title=${_formatEntityTitle(ctx.lbl("limit_open_setting"), settingEid)}
              @click=${() => ctx.onOpenMoreInfo(settingEid)}
            >
              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              <span>${chipLabel}</span>
              <ha-icon
                class="kc-drill-icon ac-limit-drill"
                icon="mdi:open-in-new"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `
          : ctx.onOpenLimitedSettings
            ? html`
              <button
                type="button"
                class="kc-chip ac-limit-chip is-interactive ${toneCls}"
                data-limit-settings="true"
                aria-label=${buttonAriaLabel}
                title=${settingsBtnTitle}
                @click=${ctx.onOpenLimitedSettings}
              >
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span>${chipLabel}</span>
                <ha-icon
                  class="kc-drill-icon ac-limit-drill"
                  icon="mdi:chevron-right"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
            : html`
              <span class="kc-chip ac-limit-chip ${toneCls}">
                <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                <span>${chipLabel}</span>
              </span>
            `
      }
      <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${scopedLabel}></kc-tooltip>
    </span>
  `;
}

function _renderCapacityChip(
  dev: ActuatorOverviewDevice,
  deviceName: string,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const cap = dev.capacity_state;
  // Skip "ok" and avoid duplicating "user_limited" when dev.limit already renders its limit chip.
  if (cap !== "at_capacity" && cap !== "idle_overshoot") return nothing;
  const isWarn = cap === "at_capacity";
  const chipLabel = ctx.lbl(isWarn ? "capacity_at_capacity" : "capacity_idle_overshoot");
  const scopedLabel = _scopedControlLabel(chipLabel, deviceName);
  const buttonAriaLabel = _disambiguatedButtonLabel(chipLabel, deviceName);
  const tipText = ctx.lbl(
    isWarn ? "capacity_at_capacity_tooltip" : "capacity_idle_overshoot_tooltip",
  );
  const icon = isWarn ? "mdi:gauge-full" : "mdi:chart-bell-curve";
  const guideTitle = _trimOrEmpty(ctx.lbl("capacity_open_guide")) || nothing;

  return html`
    <span
      class="ac-limit-wrap ac-capacity-wrap ${isWarn ? "is-warning" : ""}"
      data-capacity-state=${cap}
    >
      ${
        isWarn && ctx.onOpenSetupGuide
          ? html`
            <button
              type="button"
              class="kc-chip ac-limit-chip is-interactive is-warn is-warning"
              data-capacity-guide="true"
              aria-label=${buttonAriaLabel}
              title=${guideTitle}
              @click=${ctx.onOpenSetupGuide}
            >
              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              <span>${chipLabel}</span>
              <ha-icon
                class="kc-drill-icon ac-limit-drill"
                icon="mdi:chevron-right"
                aria-hidden="true"
              ></ha-icon>
            </button>
          `
          : html`
            <span class="kc-chip ac-limit-chip ${isWarn ? "is-warn is-warning" : "is-info"}">
              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              <span>${chipLabel}</span>
            </span>
          `
      }
      <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${scopedLabel}></kc-tooltip>
    </span>
  `;
}

function _renderBundledAuxChips(
  dev: ActuatorOverviewDevice,
  deviceName: string,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const modeSelectId = _trimOrEmpty(dev.mode_select_entity_id);
  const powerSwitchId = _trimOrEmpty(dev.power_switch_entity_id);
  // Keep simple single-entity rows free of extra DOM nodes when no bundled helpers exist.
  if (!modeSelectId && !powerSwitchId) {
    return nothing;
  }
  const openDetailsLabel = ctx.lbl("open_details");
  const isModeConflict = dev.control_state === "mode_conflict";
  const modeLabel = ctx.lbl("aux_mode_label");
  const plugIsOn = dev.power_switch_is_on;
  const plugLabel =
    plugIsOn === true
      ? ctx.lbl("aux_plug_on")
      : plugIsOn === false
        ? ctx.lbl("aux_plug_off")
        : ctx.lbl("aux_plug_unavailable");
  const plugIcon =
    plugIsOn === true
      ? "mdi:power-plug"
      : plugIsOn === false
        ? "mdi:power-plug-off-outline"
        : "mdi:alert-outline";
  const plugTone = plugIsOn === true ? "is-ok" : plugIsOn === false ? "is-muted" : "is-warn";
  const plugState = plugIsOn === true ? "on" : plugIsOn === false ? "off" : "unavailable";

  return html`
    <div
      class="ac-aux-chips"
      role="group"
      aria-label=${_scopedControlLabel(ctx.lbl("aux_group_label"), deviceName) || nothing}
    >
      ${
        modeSelectId
          ? html`
              <button
                type="button"
                class="kc-chip is-compact ac-aux-chip ${isModeConflict ? "is-error" : "is-muted"}"
                data-aux-kind="mode_select"
                aria-label=${_disambiguatedButtonLabel(modeLabel, deviceName)}
                title=${_formatEntityTitle(openDetailsLabel, modeSelectId)}
                @click=${() => ctx.onOpenMoreInfo(modeSelectId)}
              >
                <ha-icon
                  icon=${isModeConflict ? "mdi:alert-outline" : "mdi:tune-variant"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${modeLabel}</span>
                <ha-icon
                  class="kc-drill-icon ac-aux-drill"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
          : nothing
      }
      ${
        powerSwitchId
          ? html`
              <button
                type="button"
                class="kc-chip is-compact ac-aux-chip ${plugTone}"
                data-aux-kind="power_switch"
                data-plug-state=${plugState}
                aria-label=${_disambiguatedButtonLabel(plugLabel, deviceName)}
                title=${_formatEntityTitle(openDetailsLabel, powerSwitchId)}
                @click=${() => ctx.onOpenMoreInfo(powerSwitchId)}
              >
                <ha-icon icon=${plugIcon} aria-hidden="true"></ha-icon>
                <span>${plugLabel}</span>
                <ha-icon
                  class="kc-drill-icon ac-aux-drill"
                  icon="mdi:open-in-new"
                  aria-hidden="true"
                ></ha-icon>
              </button>
            `
          : nothing
      }
    </div>
  `;
}

function _renderOverridePill(
  dev: ActuatorOverviewDevice,
  isExcluded: boolean,
  isHold: boolean,
  excludedUntil: string,
  hasValidExcludedUntil: boolean,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const lessThanMin = ctx.lbl("less_than_minute");
  if (isExcluded) {
    const rem = hasValidExcludedUntil
      ? formatRemainingUntil(excludedUntil, ctx.serverNowMs, ctx.lang, lessThanMin)
      : null;
    // Keep timed pauses labeled as expiring (< 1 min) rather than misreporting as indefinite.
    const text = hasValidExcludedUntil
      ? ctx.lbl("paused_remaining", { duration: rem ?? lessThanMin })
      : ctx.lbl("paused_indefinite");
    return html`
      <span class="kc-chip is-compact is-warn ac-ctrl-pill">
        <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
        <span>${text}</span>
      </span>
    `;
  }
  if (isHold) {
    const holdUntil = _trimOrEmpty(dev.manual_hold_until);
    const hasValidHoldUntil = Boolean(holdUntil && Number.isFinite(Date.parse(holdUntil)));
    const rem = hasValidHoldUntil
      ? formatRemainingUntil(holdUntil, ctx.serverNowMs, ctx.lang, lessThanMin)
      : null;
    const text = hasValidHoldUntil
      ? ctx.lbl("hold_remaining", { duration: rem ?? lessThanMin })
      : _trimOrEmpty(dev.control_state_label) || dev.control_state;
    return html`
      <span class="kc-chip is-compact is-warn ac-ctrl-pill">
        <ha-icon icon="mdi:hand-back-left-outline" aria-hidden="true"></ha-icon>
        <span>${text}</span>
      </span>
    `;
  }
  return nothing;
}

function _renderDurationMenu(
  dev: ActuatorOverviewDevice,
  deviceName: string,
  menuTargetId: string,
  mode: "pause" | "extend",
  disabled: boolean,
  busy: boolean,
  menuId: string,
  ctx: ActuatorRowRenderContext,
): TemplateResult {
  const isExtend = mode === "extend";
  const menuTitle = _scopedControlLabel(
    isExtend ? ctx.lbl("extend_btn") : ctx.lbl("pause_btn"),
    deviceName,
  );
  const actionOpts = { showExtendedToast: isExtend, restoreFocusRowId: menuTargetId };
  return html`
    <div
      id=${menuId}
      class="ac-menu"
      role="region"
      aria-label=${menuTitle}
      data-menu-mode="${mode}"
    >
      <span class="ac-menu-label">
        ${isExtend ? ctx.lbl("extend_by_label") : ctx.lbl("pause_for_label")}
      </span>
      ${_DURATION_PRESETS.map(
        (preset) => html`
          <button
            type="button"
            class="kc-btn-secondary ac-menu-btn"
            ?disabled=${disabled}
            aria-busy=${busy ? "true" : nothing}
            @click=${() =>
              ctx.onSetExclusion(
                dev,
                true,
                preset.minutes,
                isExtend && preset.allowExtend,
                actionOpts,
              )}
          >
            <span>${ctx.lbl(isExtend ? preset.extendKey : preset.pauseKey)}</span>
          </button>
        `,
      )}
      <button
        type="button"
        class="kc-btn-secondary ac-menu-btn is-cancel"
        @click=${ctx.onCancelMenu}
      >
        <span>${ctx.lbl("cancel_btn")}</span>
      </button>
    </div>
  `;
}

function _renderRowActions(
  dev: ActuatorOverviewDevice,
  deviceName: string,
  menuTargetId: string,
  state: {
    readonly isPausedOrHold: boolean;
    readonly canExtend: boolean;
    readonly actionDisabled: boolean;
    readonly busy: boolean;
    readonly pauseMenuOpen: boolean;
    readonly extendMenuOpen: boolean;
    readonly menuId: string;
  },
  ctx: ActuatorRowRenderContext,
): TemplateResult {
  const pauseLabel = _trimOrEmpty(ctx.lbl("pause_btn"));
  const resumeLabel = _trimOrEmpty(ctx.lbl("resume_btn"));
  const extendLabel = _trimOrEmpty(ctx.lbl("extend_btn"));
  const ariaBusy = state.busy ? "true" : nothing;

  return html`
    <div class="ac-actions">
      ${
        state.isPausedOrHold
          ? html`
            ${
              state.canExtend
                ? html`
                  <button
                    type="button"
                    class="kc-icon-btn ac-icon-btn ac-extend-btn"
                    ?disabled=${state.actionDisabled}
                    aria-busy=${ariaBusy}
                    aria-label=${_scopedControlLabel(extendLabel, deviceName) || nothing}
                    title=${extendLabel || nothing}
                    aria-expanded=${state.extendMenuOpen ? "true" : "false"}
                    aria-controls=${state.extendMenuOpen ? state.menuId : nothing}
                    @click=${() => ctx.onToggleMenu(menuTargetId, "extend")}
                  >
                    <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
            <button
              type="button"
              class="kc-icon-btn ac-icon-btn is-resume ac-resume-btn"
              ?disabled=${state.actionDisabled}
              aria-busy=${ariaBusy}
              aria-label=${_scopedControlLabel(resumeLabel, deviceName) || nothing}
              title=${resumeLabel || nothing}
              @click=${() => ctx.onSetExclusion(dev, false)}
            >
              <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
            </button>
          `
          : html`
            <button
              type="button"
              class="kc-icon-btn ac-icon-btn ac-pause-btn"
              ?disabled=${state.actionDisabled}
              aria-busy=${ariaBusy}
              aria-label=${_scopedControlLabel(pauseLabel, deviceName) || nothing}
              title=${pauseLabel || nothing}
              aria-expanded=${state.pauseMenuOpen ? "true" : "false"}
              aria-controls=${state.pauseMenuOpen ? state.menuId : nothing}
              @click=${() => ctx.onToggleMenu(menuTargetId, "pause")}
            >
              <ha-icon icon="mdi:pause" aria-hidden="true"></ha-icon>
            </button>
          `
      }
    </div>
  `;
}

/** Render a single actuator row (standalone or grouped subrow). */
export function renderActuatorDeviceRow(
  dev: ActuatorOverviewDevice,
  ctx: ActuatorRowRenderContext,
  opts?: {
    isSubrow?: boolean;
    hideSharedReason?: boolean;
    hideSharedPrio?: boolean;
  },
): TemplateResult {
  const isSubrow = Boolean(opts?.isSubrow);
  const isExcluded = _isExcludedDevice(dev);
  const isHold = dev.control_state === "manual_hold";
  const isFault = isFaultDevice(dev);
  const isPausedOrHold = isExcluded || isHold;
  const excludedUntil = _trimOrEmpty(dev.excluded_until);
  const hasValidExcludedUntil = Boolean(
    excludedUntil && Number.isFinite(Date.parse(excludedUntil)),
  );
  // Only timed exclusions (or manual holds) can be extended; indefinite exclusions hide Extend (+).
  const canExtend = isPausedOrHold && (!isExcluded || hasValidExcludedUntil);
  const entityId = resolveDeviceEntityId(dev);
  const hasEntityId = Boolean(entityId);
  const menuTargetId = _trimOrEmpty(dev.actuator_id) || entityId;
  const deviceName = _trimOrEmpty(dev.name) || entityId;
  const roleLabel = _trimOrEmpty(dev.role_label);
  const deviceIcon = _trimOrEmpty(dev.icon) || _DEFAULT_ACTUATOR_ICON;

  const rowClasses = ["ac-row"];
  if (isSubrow) rowClasses.push("is-subrow");
  if (isFault) rowClasses.push("is-fault");
  else if (isExcluded) rowClasses.push("is-excluded");
  else if (isHold) rowClasses.push("is-hold");

  const busy = (hasEntityId && ctx.busyIds.has(entityId)) || ctx.resumingAll;
  const actionDisabled = busy || !ctx.canControl || !hasEntityId;
  const menuMatchesRow = Boolean(menuTargetId) && ctx.pendingMenu?.id === menuTargetId;
  // Mount the inline duration menu only when its matching trigger button is rendered.
  const pauseMenuOpen = !isPausedOrHold && menuMatchesRow && ctx.pendingMenu?.mode === "pause";
  const extendMenuOpen = canExtend && menuMatchesRow && ctx.pendingMenu?.mode === "extend";
  const activeMenuMode: "pause" | "extend" | null = pauseMenuOpen
    ? "pause"
    : extendMenuOpen
      ? "extend"
      : null;
  const menuId = _buildMenuId(menuTargetId);

  const isActualOn = dev.actual_is_on === true;
  const iconStateClass = _iconStateClass(isFault, isPausedOrHold, !isActualOn);

  const dotClasses = ["ac-dot"];
  if (isFault) dotClasses.push("is-fault");
  else if (isPausedOrHold) dotClasses.push("is-paused");
  else if (isActualOn) {
    dotClasses.push("is-on");
    if (dev.control_state === "active") {
      dotClasses.push("is-pulse");
    }
  }

  const ctrlPill = _renderOverridePill(
    dev,
    isExcluded,
    isHold,
    excludedUntil,
    hasValidExcludedUntil,
    ctx,
  );
  const status = formatDeviceStatusDisplay(dev);
  const divMeta = _lookupDivergenceMeta(status.divergenceKind);
  const divergenceTip =
    divMeta && status.target
      ? _trimOrEmpty(ctx.lbl(divMeta.tipKey, { actual: status.primary, target: status.target }))
      : "";
  const powerW =
    typeof dev.power_w === "number" && Number.isFinite(dev.power_w) ? dev.power_w : null;
  const powerSensorId = _trimOrEmpty(dev.power_sensor_entity_id);
  const powerText = powerW !== null ? `${formatCompactDecimal(powerW, 1, ctx.lang)} W` : "—";
  const reasonLabel = _trimOrEmpty(dev.reason_label);
  // Group headers hoist shared reason/priority, but paused/faulted subrows still show theirs.
  const showReason = Boolean(reasonLabel) && (!opts?.hideSharedReason || isPausedOrHold || isFault);
  const showPrio = shouldShowPriorityBadge(dev) && (!opts?.hideSharedPrio || isFault);
  const hidePrioPlaceholder = Boolean(opts?.hideSharedPrio && !isFault);
  const openDetailsLabel = ctx.lbl("open_details");

  return html`
    <div
      class="${rowClasses.join(" ")}"
      data-actuator-id=${menuTargetId || nothing}
      style="--ac-icon-color: ${roleAccentColor(dev.role)};"
    >
      <button
        type="button"
        class="ac-ident"
        ?disabled=${!hasEntityId}
        @click=${() => ctx.onOpenMoreInfo(entityId)}
        title=${hasEntityId ? _formatEntityTitle(openDetailsLabel, entityId) : nothing}
      >
        ${
          !isSubrow
            ? html`
              <span class="kc-icon-circle ac-icon-wrap ${iconStateClass}" aria-hidden="true">
                <ha-icon icon="${deviceIcon}" aria-hidden="true"></ha-icon>
              </span>
            `
            : nothing
        }
        <span class="ac-ident-text">
          <span class="ac-name-line">
            <span class="ac-name">${deviceName}</span>
            ${
              hasEntityId
                ? html`<ha-icon
                    class="kc-drill-icon ac-drill-icon"
                    icon="mdi:open-in-new"
                    aria-hidden="true"
                  ></ha-icon>`
                : nothing
            }
          </span>
          ${!isSubrow && roleLabel ? html`<span class="ac-sub">${roleLabel}</span>` : nothing}
        </span>
      </button>

      <div class="ac-meta">
        <div class="ac-telemetry">
          <div class="ac-status-cell">
            <span class="${dotClasses.join(" ")}" aria-hidden="true"></span>
            ${
              divMeta && status.target
                ? html`
                  <span
                    class="ac-status-pair is-${status.divergenceKind}"
                    role="group"
                    aria-label=${divergenceTip || nothing}
                    data-divergence=${status.divergenceKind}
                  >
                    <span class="ac-val-actual">${status.primary}</span>
                    <span class="ac-arrow" aria-hidden="true">→</span>
                    <span class="ac-val-target is-${status.divergenceKind}">
                      ${
                        divMeta.icon
                          ? html`<ha-icon
                              class="ac-target-icon"
                              icon=${divMeta.icon}
                              aria-hidden="true"
                            ></ha-icon>`
                          : nothing
                      }
                      <span class="ac-target-prefix">${ctx.lbl(divMeta.prefixKey)}</span>
                      <span>${status.target}</span>
                    </span>
                    <kc-tooltip
                      class="ac-val-tip"
                      .text=${divergenceTip}
                      .label=${_scopedControlLabel(ctx.lbl("status_value_tip_label"), deviceName)}
                    ></kc-tooltip>
                  </span>
                `
                : html`<span class="ac-val-actual">${status.primary}</span>`
            }
            ${status.hint ? html`<span class="ac-val-hint">${status.hint}</span>` : nothing}
          </div>

          <div class="ac-telemetry-right">
            ${
              powerW !== null && powerSensorId
                ? html`
                    <button
                      type="button"
                      class="ac-power-cell is-clickable"
                      data-power-sensor=${powerSensorId}
                      aria-label=${_scopedControlLabel(`${powerText} (${ctx.lbl("aux_power_label")})`, deviceName)}
                      title=${_formatEntityTitle(openDetailsLabel, powerSensorId)}
                      @click=${() => ctx.onOpenMoreInfo(powerSensorId)}
                    >
                      ${powerText}
                    </button>
                  `
                : html`
                    <div class="ac-power-cell ${powerW !== null ? "" : "is-empty"}">
                      ${powerText}
                    </div>
                  `
            }

            <div class="ac-prio-cell ${showPrio ? "" : "is-empty"}">
              ${
                showPrio && dev.priority
                  ? _renderPriorityBadge(dev.priority, ctx.lang, ctx.fieldGuidePath, ctx.entryId)
                  : hidePrioPlaceholder
                    ? nothing
                    : "—"
              }
            </div>
          </div>
        </div>

        <div class="ac-reason-cell">
          ${ctrlPill}${_renderLimitChip(dev, deviceName, ctx)}${_renderCapacityChip(dev, deviceName, ctx)}${showReason ? html`<span>${reasonLabel}</span>` : nothing}
        </div>
        ${_renderBundledAuxChips(dev, deviceName, ctx)}
      </div>

      ${_renderRowActions(
        dev,
        deviceName,
        menuTargetId,
        {
          isPausedOrHold,
          canExtend,
          actionDisabled,
          busy,
          pauseMenuOpen,
          extendMenuOpen,
          menuId,
        },
        ctx,
      )}

      ${
        activeMenuMode !== null
          ? _renderDurationMenu(
              dev,
              deviceName,
              menuTargetId,
              activeMenuMode,
              actionDisabled,
              busy,
              menuId,
              ctx,
            )
          : nothing
      }
    </div>
  `;
}

/** Render a grouped role block with shared header and subrows. */
export function renderActuatorRoleGroup(
  group: RoleGroupItem,
  ctx: ActuatorRowRenderContext,
): TemplateResult {
  const anyOn = group.devices.some((d) => d.actual_is_on === true);
  const anyFault = group.devices.some((d) => isFaultDevice(d));
  const allPaused =
    group.devices.length > 0 &&
    group.devices.every((d) => _isExcludedDevice(d) || d.control_state === "manual_hold");
  const iconStateClass = _iconStateClass(anyFault, allPaused, !anyOn);
  const groupRole = _trimOrEmpty(group.role);
  const groupRoleLabel = _trimOrEmpty(group.roleLabel) || groupRole;
  const groupIcon = _trimOrEmpty(group.icon) || _DEFAULT_ACTUATOR_ICON;
  const sharedReason = _trimOrEmpty(group.sharedReason);
  const sharedPriority = _trimOrEmpty(group.sharedPriority);

  return html`
    <div class="ac-group" data-role-group=${groupRole || nothing}>
      <div
        class="ac-group-head"
        style="--ac-icon-color: ${roleAccentColor(groupRole)};"
      >
        <div class="ac-group-ident">
          <span class="kc-icon-circle ac-icon-wrap ${iconStateClass}" aria-hidden="true">
            <ha-icon icon="${groupIcon}" aria-hidden="true"></ha-icon>
          </span>
          <span class="ac-group-title">${groupRoleLabel}</span>
          <span class="kc-chip is-compact is-muted">${group.devices.length}</span>
        </div>
        ${sharedReason ? html`<div class="ac-group-reason">${sharedReason}</div>` : nothing}
        ${
          sharedPriority
            ? html`
              <div class="ac-group-prio">
                ${_renderPriorityBadge(sharedPriority, ctx.lang, ctx.fieldGuidePath, ctx.entryId)}
              </div>
            `
            : nothing
        }
      </div>
      ${group.devices.map((dev) =>
        renderActuatorDeviceRow(dev, ctx, {
          isSubrow: true,
          hideSharedReason: Boolean(sharedReason),
          hideSharedPrio: Boolean(sharedPriority),
        }),
      )}
    </div>
  `;
}

/** Render the climate probes & placement transparency section. */
export function renderActuatorSensorsSection(
  sensors: readonly ActuatorOverviewSensor[],
  sensorsOnly: boolean,
  lbl: ActuatorsLabelFn,
  onOpenMoreInfo: (entityId: string) => void,
  onOpenCalibrationSettings?: () => void,
): TemplateResult {
  const openDetailsLabel = lbl("open_details");
  return html`
    <div
      class="ac-scope-section ac-sensors-section ${sensorsOnly ? "is-sensors-only" : ""}"
      data-scope="sensors"
    >
      <div class="ac-scope-heading">${lbl("sensors_heading")}</div>
      <div class="ac-sensor-list">
        ${sensors.map((sensor) => {
          const icon = sensor.metric === "temp" ? "mdi:thermometer" : "mdi:water-percent";
          const accent = sensor.metric === "temp" ? "#f59e0b" : "#3b82f6";
          const isImplausible = sensor.is_implausible === true;
          const isSensorFault =
            sensor.is_unavailable === true || sensor.is_stale === true || isImplausible;
          const isControl = sensor.is_control === true;
          const stateCls = _iconStateClass(isSensorFault, false, !isControl);
          const sensorEid = _trimOrEmpty(sensor.entity_id);
          const hasSensorEid = Boolean(sensorEid);
          const sensorName = _trimOrEmpty(sensor.name) || sensorEid;
          const placement = _trimOrEmpty(sensor.placement);
          const placementMod = _KNOWN_PLACEMENTS.has(placement) ? `is-${placement}` : "";
          const placementLabel = _trimOrEmpty(sensor.placement_label) || placement;
          const valueLabel = _trimOrEmpty(sensor.value_label) || "—";
          const calOffsetLabel = _trimOrEmpty(sensor.calibration_offset_label);
          const rawValueLabel = _trimOrEmpty(sensor.raw_value_label);
          const calibratedAt = _trimOrEmpty(sensor.calibrated_at);
          const calDue = sensor.calibration_due === true;
          const calBadgeText = calOffsetLabel
            ? lbl("sensor_cal_offset_badge", { offset: calOffsetLabel })
            : "";
          const calTooltipText = calOffsetLabel
            ? rawValueLabel
              ? `${lbl("sensor_cal_tooltip", {
                  raw: rawValueLabel,
                  corrected: valueLabel,
                  offset: calOffsetLabel,
                })}${calibratedAt ? ` · ${calibratedAt}` : ""}`
              : `${calBadgeText}${calibratedAt ? ` · ${calibratedAt}` : ""}`
            : "";
          const calDueText = calDue ? lbl("sensor_cal_due_badge") : "";
          const calDueTooltip = calDue
            ? lbl("sensor_cal_due_tooltip", { date: calibratedAt || "—" })
            : "";
          const implausibleBadgeText = isImplausible ? lbl("sensor_implausible_badge") : "";
          const implausibleReason = isImplausible
            ? _trimOrEmpty(sensor.plausibility_reason_label) ||
              _trimOrEmpty(sensor.plausibility_reason)
            : "";
          const implausibleTooltip = isImplausible
            ? lbl("sensor_implausible_tooltip", {
                reason: implausibleReason || implausibleBadgeText,
              })
            : "";
          return html`
            <div
              class="ac-sensor-row ${isControl ? "" : "is-monitor"}"
              data-sensor-id=${sensorEid || nothing}
              data-placement=${placement || nothing}
              style="--ac-icon-color:${accent};"
            >
              <div class="ac-sensor-ident">
                <button
                  type="button"
                  class="ac-name-btn"
                  ?disabled=${!hasSensorEid}
                  title=${hasSensorEid ? _formatEntityTitle(openDetailsLabel, sensorEid) : nothing}
                  @click=${() => onOpenMoreInfo(sensorEid)}
                >
                  <span class="kc-icon-circle ac-icon-wrap ${stateCls}" aria-hidden="true">
                    <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  </span>
                  <span class="ac-name-line">
                    <span class="ac-name">${sensorName}</span>
                    ${
                      hasSensorEid
                        ? html`<ha-icon
                            class="kc-drill-icon ac-drill-icon"
                            icon="mdi:open-in-new"
                            aria-hidden="true"
                          ></ha-icon>`
                        : nothing
                    }
                  </span>
                </button>
              </div>
              <div class="ac-sensor-meta">
                <span class="ac-sensor-placement">
                  ${
                    placementLabel
                      ? html`
                        <span class="kc-chip ac-placement-chip ${placementMod}">
                          <span class="kc-chip-truncate">${placementLabel}</span>
                        </span>
                      `
                      : nothing
                  }
                  ${
                    !isControl
                      ? html`<span class="ac-sensor-ui-note">${lbl("sensor_monitor_only_note")}</span>`
                      : nothing
                  }
                  ${
                    calOffsetLabel
                      ? html`
                          <span
                            class="kc-chip is-compact is-info has-tip ac-cal-chip"
                            data-sensor-cal=${sensorEid || nothing}
                          >
                            <span>${calBadgeText}</span>
                            <kc-tooltip
                              class="kc-chip-tip ac-val-tip"
                              .text=${calTooltipText}
                              .label=${_scopedControlLabel(calBadgeText, sensorName)}
                            ></kc-tooltip>
                          </span>
                        `
                      : nothing
                  }
                  ${
                    calDue
                      ? html`
                          ${
                            onOpenCalibrationSettings
                              ? html`
                                  <span
                                    class="kc-chip is-compact is-warn has-tip is-interactive ac-cal-due-chip"
                                    data-sensor-cal-due=${sensorEid || nothing}
                                  >
                                    <button
                                      type="button"
                                      class="kc-chip-main"
                                      data-action="open-calibration-settings"
                                      aria-label=${_disambiguatedButtonLabel(calDueText, sensorName)}
                                      title=${calDueTooltip || nothing}
                                      @click=${onOpenCalibrationSettings}
                                    >
                                      <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                      <span>${calDueText}</span>
                                      <ha-icon
                                        class="kc-drill-icon ac-limit-drill"
                                        icon="mdi:chevron-right"
                                        aria-hidden="true"
                                      ></ha-icon>
                                    </button>
                                    <kc-tooltip
                                      class="kc-chip-tip ac-val-tip"
                                      .text=${calDueTooltip}
                                      .label=${_scopedControlLabel(calDueText, sensorName)}
                                    ></kc-tooltip>
                                  </span>
                                `
                              : html`
                                  <span
                                    class="kc-chip is-compact is-warn has-tip ac-cal-due-chip"
                                    data-sensor-cal-due=${sensorEid || nothing}
                                  >
                                    <ha-icon icon="mdi:calendar-alert" aria-hidden="true"></ha-icon>
                                    <span>${calDueText}</span>
                                    <kc-tooltip
                                      class="kc-chip-tip ac-val-tip"
                                      .text=${calDueTooltip}
                                      .label=${_scopedControlLabel(calDueText, sensorName)}
                                    ></kc-tooltip>
                                  </span>
                                `
                          }
                        `
                      : nothing
                  }
                  ${
                    isImplausible
                      ? html`
                          <span
                            class="kc-chip is-compact is-error has-tip ac-implausible-chip"
                            data-sensor-implausible=${sensorEid || nothing}
                          >
                            <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                            <span>${implausibleBadgeText}</span>
                            <kc-tooltip
                              class="kc-chip-tip ac-val-tip"
                              .text=${implausibleTooltip}
                              .label=${_scopedControlLabel(implausibleBadgeText, sensorName)}
                            ></kc-tooltip>
                          </span>
                          ${
                            implausibleReason
                              ? html`<span class="ac-sensor-ui-note" data-sensor-implausible-reason>${implausibleReason}</span>`
                              : nothing
                          }
                        `
                      : nothing
                  }
                </span>
                <span class="ac-sensor-val ${isSensorFault ? "kc-chip is-compact is-error is-fault" : ""}">
                  ${
                    isSensorFault
                      ? html`<ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
                      : nothing
                  }
                  <span>${valueLabel}</span>
                </span>
              </div>
            </div>
          `;
        })}
      </div>
    </div>
  `;
}

/** Render the zero-CLS loading skeleton for the actuators card. */
export function renderActuatorsSkeleton(
  loadingLabel: string,
  options?: { showHeader?: boolean; header?: TemplateResult | typeof nothing },
): TemplateResult {
  const showHeader = options?.showHeader !== false;
  const cleanLabel = _trimOrEmpty(loadingLabel);
  return html`
    <ha-card class=${showHeader ? nothing : "no-header"}>
      ${showHeader && options?.header ? options.header : nothing}
      <div
        class="kc-skeleton"
        role="status"
        aria-busy="true"
        aria-label=${cleanLabel || nothing}
      >
        ${[0, 1, 2].map(
          (i) => html`
            <div class="ac-skel-row" aria-hidden="true">
              <div class="kc-skel-box kc-skel-circle ac-skel-circle"></div>
              <div class="kc-skel-lines">
                <div class="kc-skel-box" style="width: ${i === 1 ? "46%" : "58%"}; height: 14px;"></div>
                <div class="kc-skel-box" style="width: ${i === 2 ? "62%" : "38%"}; height: 12px;"></div>
              </div>
              <div class="kc-skel-box ac-skel-action"></div>
            </div>
          `,
        )}
      </div>
    </ha-card>
  `;
}
