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
} from "../../types.ts";
import {
  type DeviceStatusDisplay,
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

const _LIMIT_LABEL_KEYS: Readonly<Record<ActuatorLimitKind, ActuatorsCardI18nKey>> = {
  user_max: "limit_user_max",
  user_min: "limit_user_min",
  quiet_hours: "limit_quiet_hours",
  drying_cap: "limit_drying_cap",
  lung_room_cap: "limit_lung_room_cap",
  light_max: "limit_light_max",
  light_min_dim: "limit_light_min_dim",
};

const _DIVERGENCE_META: Readonly<
  Record<
    Exclude<DivergenceKind, "none">,
    {
      icon: string | null;
      prefixKey: ActuatorsCardI18nKey;
      tipKey: ActuatorsCardI18nKey;
    }
  >
> = {
  held: {
    icon: "mdi:hand-back-left-outline",
    prefixKey: "status_held_prefix",
    tipKey: "status_held_tip",
  },
  advisory: {
    icon: "mdi:eye-outline",
    prefixKey: "status_advisory_prefix",
    tipKey: "status_advisory_tip",
  },
  fault: {
    icon: "mdi:alert-outline",
    prefixKey: "status_target_prefix",
    tipKey: "status_fault_tip",
  },
  ramping: {
    icon: null,
    prefixKey: "status_target_prefix",
    tipKey: "status_ramping_tip",
  },
};

const _DURATION_PRESETS: readonly {
  minutes: number | undefined;
  allowExtend: boolean;
  pauseKey: ActuatorsCardI18nKey;
  extendKey: ActuatorsCardI18nKey;
}[] = [
  { minutes: 30, allowExtend: true, pauseKey: "opt_30m", extendKey: "opt_plus_30m" },
  { minutes: 120, allowExtend: true, pauseKey: "opt_2h", extendKey: "opt_plus_2h" },
  { minutes: 1440, allowExtend: true, pauseKey: "opt_24h", extendKey: "opt_plus_24h" },
  {
    minutes: undefined,
    allowExtend: false,
    pauseKey: "opt_indefinite",
    extendKey: "opt_indefinite",
  },
];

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

function _divergenceSummary(status: DeviceStatusDisplay, lbl: ActuatorsLabelFn): string {
  if (!status.diverging || !status.target || status.divergenceKind === "none") return "";
  const meta = _DIVERGENCE_META[status.divergenceKind];
  return lbl(meta.tipKey, { actual: status.primary, target: status.target });
}

function _renderLimitChip(
  dev: ActuatorOverviewDevice,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const lim = dev.limit;
  if (!lim) return nothing;
  const isWarn = lim.safety_purge_capped === true;
  const applied = Math.round(lim.applied_pct);
  const target = Math.round(lim.unconstrained_pct);
  const labelKey = _LIMIT_LABEL_KEYS[lim.kind] ?? "limit_user_max";
  const chipLabel = ctx.lbl(labelKey, { pct: applied });
  const tipText = ctx.lbl(isWarn ? "limit_safety_purge_tooltip" : "limit_tooltip", {
    target,
    applied,
  });
  const icon = isWarn ? "mdi:alert-circle-outline" : "mdi:tune-variant";
  const settingEid = lim.setting_entity_id ?? null;
  const toneCls = isWarn ? "is-warn is-warning" : "is-info";

  return html`
    <span
      class="ac-limit-wrap ${isWarn ? "is-warning" : ""}"
      data-limit-kind=${lim.kind}
      data-limit-warning=${isWarn ? "true" : "false"}
    >
      ${
        settingEid
          ? html`
            <button
              type="button"
              class="kc-chip ac-limit-chip is-interactive ${toneCls}"
              title="${ctx.lbl("limit_open_setting")} · ${settingEid}"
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
                title=${ctx.lbl("open_settings_title")}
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
      <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${chipLabel}></kc-tooltip>
    </span>
  `;
}

function _renderCapacityChip(
  dev: ActuatorOverviewDevice,
  ctx: ActuatorRowRenderContext,
): TemplateResult | typeof nothing {
  const cap = dev.capacity_state;
  // Skip "ok" and avoid duplicating "user_limited" when dev.limit already renders its limit chip.
  if (cap !== "at_capacity" && cap !== "idle_overshoot") return nothing;
  const isWarn = cap === "at_capacity";
  const chipLabel = ctx.lbl(isWarn ? "capacity_at_capacity" : "capacity_idle_overshoot");
  const tipText = ctx.lbl(
    isWarn ? "capacity_at_capacity_tooltip" : "capacity_idle_overshoot_tooltip",
  );
  const icon = isWarn ? "mdi:gauge-full" : "mdi:chart-bell-curve";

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
              title=${ctx.lbl("capacity_open_guide")}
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
      <kc-tooltip class="ac-val-tip" .text=${tipText} .label=${chipLabel}></kc-tooltip>
    </span>
  `;
}

function _renderDurationMenu(
  dev: ActuatorOverviewDevice,
  mode: "pause" | "extend",
  disabled: boolean,
  menuId: string,
  ctx: ActuatorRowRenderContext,
): TemplateResult {
  const isExtend = mode === "extend";
  const menuTitle = `${isExtend ? ctx.lbl("extend_btn") : ctx.lbl("pause_btn")}: ${dev.name}`;
  const actionOpts = { showExtendedToast: isExtend, restoreFocusRowId: dev.actuator_id };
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
            @click=${() =>
              ctx.onSetExclusion(
                dev,
                true,
                preset.minutes,
                isExtend && preset.allowExtend,
                actionOpts,
              )}
          >
            ${ctx.lbl(isExtend ? preset.extendKey : preset.pauseKey)}
          </button>
        `,
      )}
      <button
        type="button"
        class="kc-btn-secondary ac-menu-btn is-cancel"
        @click=${ctx.onCancelMenu}
      >
        ${ctx.lbl("cancel_btn")}
      </button>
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
  const isExcluded = dev.excluded;
  const isHold = dev.control_state === "manual_hold";
  const isFault = isFaultDevice(dev);
  const isPausedOrHold = isExcluded || isHold;
  const canExtend = isPausedOrHold && !(isExcluded && !dev.excluded_until);
  const entityId = resolveDeviceEntityId(dev);

  const rowClasses = ["ac-row"];
  if (isSubrow) rowClasses.push("is-subrow");
  if (isFault) rowClasses.push("is-fault");
  else if (isExcluded) rowClasses.push("is-excluded");
  else if (isHold) rowClasses.push("is-hold");

  const busy = ctx.busyIds.has(entityId) || ctx.resumingAll;
  const actionDisabled = busy || !ctx.canControl;
  const menuOpen = ctx.pendingMenu?.id === dev.actuator_id;
  const pauseMenuOpen = menuOpen && ctx.pendingMenu?.mode === "pause";
  const extendMenuOpen = menuOpen && ctx.pendingMenu?.mode === "extend";
  const menuId = `ac-menu-${dev.actuator_id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;

  const iconStateClass = _iconStateClass(isFault, isPausedOrHold, !dev.actual_is_on);

  const dotClasses = ["ac-dot"];
  if (isFault) dotClasses.push("is-fault");
  else if (isPausedOrHold) dotClasses.push("is-paused");
  else if (dev.actual_is_on) {
    dotClasses.push("is-on");
    if (dev.control_state === "active") {
      dotClasses.push("is-pulse");
    }
  }

  const lessThanMin = ctx.lbl("less_than_minute");
  let ctrlPill: TemplateResult | typeof nothing = nothing;
  if (isExcluded) {
    const hasValidUntil = Boolean(
      dev.excluded_until && Number.isFinite(Date.parse(dev.excluded_until)),
    );
    const rem = hasValidUntil
      ? formatRemainingUntil(dev.excluded_until, ctx.serverNowMs, ctx.lang, lessThanMin)
      : null;
    // Keep timed pauses labeled as expiring (< 1 min) rather than misreporting as indefinite.
    const text = hasValidUntil
      ? ctx.lbl("paused_remaining", { duration: rem ?? lessThanMin })
      : ctx.lbl("paused_indefinite");
    ctrlPill = html`
      <span class="kc-chip is-compact is-warn ac-ctrl-pill">
        <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
        <span>${text}</span>
      </span>
    `;
  } else if (isHold) {
    const hasValidUntil = Boolean(
      dev.manual_hold_until && Number.isFinite(Date.parse(dev.manual_hold_until)),
    );
    const rem = hasValidUntil
      ? formatRemainingUntil(dev.manual_hold_until, ctx.serverNowMs, ctx.lang, lessThanMin)
      : null;
    const text = hasValidUntil
      ? ctx.lbl("hold_remaining", { duration: rem ?? lessThanMin })
      : dev.control_state_label;
    ctrlPill = html`
      <span class="kc-chip is-compact is-warn ac-ctrl-pill">
        <ha-icon icon="mdi:hand-back-left-outline" aria-hidden="true"></ha-icon>
        <span>${text}</span>
      </span>
    `;
  }

  const status = formatDeviceStatusDisplay(dev);
  const divergenceTip = _divergenceSummary(status, ctx.lbl);
  const divMeta = status.divergenceKind !== "none" ? _DIVERGENCE_META[status.divergenceKind] : null;
  const hasPower = typeof dev.power_w === "number";
  // Group headers hoist shared reason/priority, but paused/faulted subrows still show theirs.
  const showReason = !opts?.hideSharedReason || isPausedOrHold || isFault;
  const showPrio = shouldShowPriorityBadge(dev) && (!opts?.hideSharedPrio || isFault);
  const hidePrioPlaceholder = Boolean(opts?.hideSharedPrio && !isFault);

  const pauseLabel = ctx.lbl("pause_btn");
  const resumeLabel = ctx.lbl("resume_btn");
  const extendLabel = ctx.lbl("extend_btn");
  const openDetailsLabel = ctx.lbl("open_details");

  return html`
    <div
      class="${rowClasses.join(" ")}"
      data-actuator-id="${dev.actuator_id}"
      style="--ac-icon-color: ${roleAccentColor(dev.role)};"
    >
      <button
        type="button"
        class="ac-ident"
        @click=${() => ctx.onOpenMoreInfo(entityId)}
        title="${openDetailsLabel} · ${entityId}"
      >
        ${
          !isSubrow
            ? html`
              <span class="kc-icon-circle ac-icon-wrap ${iconStateClass}" aria-hidden="true">
                <ha-icon icon="${dev.icon}" aria-hidden="true"></ha-icon>
              </span>
            `
            : nothing
        }
        <span class="ac-ident-text">
          <span class="ac-name-line">
            <span class="ac-name">${dev.name}</span>
            <ha-icon class="kc-drill-icon ac-drill-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
          </span>
          ${!isSubrow ? html`<span class="ac-sub">${dev.role_label}</span>` : nothing}
        </span>
      </button>

      <div class="ac-meta">
        <div class="ac-telemetry">
          <div class="ac-status-cell">
            <span class="${dotClasses.join(" ")}" aria-hidden="true"></span>
            ${
              status.diverging && status.target && divMeta
                ? html`
                  <span
                    class="ac-status-pair is-${status.divergenceKind}"
                    role="group"
                    aria-label=${divergenceTip}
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
                      .label=${ctx.lbl("status_value_tip_label")}
                    ></kc-tooltip>
                  </span>
                `
                : html`<span class="ac-val-actual">${status.primary}</span>`
            }
            ${status.hint ? html`<span class="ac-val-hint">${status.hint}</span>` : nothing}
          </div>

          <div class="ac-telemetry-right">
            <div class="ac-power-cell ${hasPower ? "" : "is-empty"}">
              ${hasPower ? `${formatCompactDecimal(dev.power_w!, 1, ctx.lang)} W` : "—"}
            </div>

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
          ${ctrlPill}${_renderLimitChip(dev, ctx)}${_renderCapacityChip(dev, ctx)}${showReason ? html`<span>${dev.reason_label}</span>` : nothing}
        </div>
      </div>

      <div class="ac-actions">
        ${
          isPausedOrHold
            ? html`
              ${
                canExtend
                  ? html`
                    <button
                      type="button"
                      class="kc-icon-btn ac-icon-btn ac-extend-btn"
                      ?disabled=${actionDisabled}
                      aria-label="${extendLabel}: ${dev.name}"
                      title="${extendLabel}"
                      aria-expanded=${extendMenuOpen ? "true" : "false"}
                      aria-controls=${extendMenuOpen ? menuId : nothing}
                      @click=${() => ctx.onToggleMenu(dev.actuator_id, "extend")}
                    >
                      <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
              <button
                type="button"
                class="kc-icon-btn ac-icon-btn is-resume ac-resume-btn"
                ?disabled=${actionDisabled}
                aria-label="${resumeLabel}: ${dev.name}"
                title="${resumeLabel}"
                @click=${() => ctx.onSetExclusion(dev, false)}
              >
                <ha-icon icon="mdi:play" aria-hidden="true"></ha-icon>
              </button>
            `
            : html`
              <button
                type="button"
                class="kc-icon-btn ac-icon-btn ac-pause-btn"
                ?disabled=${actionDisabled}
                aria-label="${pauseLabel}: ${dev.name}"
                title="${pauseLabel}"
                aria-expanded=${pauseMenuOpen ? "true" : "false"}
                aria-controls=${pauseMenuOpen ? menuId : nothing}
                @click=${() => ctx.onToggleMenu(dev.actuator_id, "pause")}
              >
                <ha-icon icon="mdi:pause" aria-hidden="true"></ha-icon>
              </button>
            `
        }
      </div>

      ${
        menuOpen && ctx.pendingMenu
          ? _renderDurationMenu(dev, ctx.pendingMenu.mode, actionDisabled, menuId, ctx)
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
  const anyOn = group.devices.some((d) => d.actual_is_on);
  const anyFault = group.devices.some((d) => isFaultDevice(d));
  const allPaused = group.devices.every((d) => d.excluded || d.control_state === "manual_hold");
  const iconStateClass = _iconStateClass(anyFault, allPaused, !anyOn);

  return html`
    <div class="ac-group" data-role-group="${group.role}">
      <div
        class="ac-group-head"
        style="--ac-icon-color: ${roleAccentColor(group.role)};"
      >
        <div class="ac-group-ident">
          <span class="kc-icon-circle ac-icon-wrap ${iconStateClass}" aria-hidden="true">
            <ha-icon icon="${group.icon}" aria-hidden="true"></ha-icon>
          </span>
          <span class="ac-group-title">${group.roleLabel}</span>
          <span class="kc-chip is-compact is-muted">${group.devices.length}</span>
        </div>
        ${
          group.sharedReason
            ? html`<div class="ac-group-reason">${group.sharedReason}</div>`
            : nothing
        }
        ${
          group.sharedPriority
            ? html`
              <div class="ac-group-prio">
                ${_renderPriorityBadge(
                  group.sharedPriority,
                  ctx.lang,
                  ctx.fieldGuidePath,
                  ctx.entryId,
                )}
              </div>
            `
            : nothing
        }
      </div>
      ${group.devices.map((dev) =>
        renderActuatorDeviceRow(dev, ctx, {
          isSubrow: true,
          hideSharedReason: Boolean(group.sharedReason),
          hideSharedPrio: Boolean(group.sharedPriority),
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
          const isSensorFault = Boolean(sensor.is_unavailable || sensor.is_stale);
          const stateCls = _iconStateClass(isSensorFault, false, !sensor.is_control);
          return html`
            <div
              class="ac-sensor-row ${sensor.is_control ? "" : "is-monitor"}"
              data-sensor-id=${sensor.entity_id}
              data-placement=${sensor.placement}
              style="--ac-icon-color:${accent};"
            >
              <div class="ac-sensor-ident">
                <button
                  type="button"
                  class="ac-name-btn"
                  title="${openDetailsLabel} · ${sensor.entity_id}"
                  @click=${() => onOpenMoreInfo(sensor.entity_id)}
                >
                  <span class="kc-icon-circle ac-icon-wrap ${stateCls}" aria-hidden="true">
                    <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  </span>
                  <span class="ac-name-line">
                    <span class="ac-name">${sensor.name}</span>
                    <ha-icon
                      class="kc-drill-icon ac-drill-icon"
                      icon="mdi:open-in-new"
                      aria-hidden="true"
                    ></ha-icon>
                  </span>
                </button>
              </div>
              <div class="ac-sensor-meta">
                <span class="ac-sensor-placement">
                  <span class="kc-chip ac-placement-chip is-${sensor.placement}">
                    ${sensor.placement_label}
                  </span>
                  ${
                    !sensor.is_control
                      ? html`<span class="ac-sensor-ui-note">${lbl("sensor_monitor_only_note")}</span>`
                      : nothing
                  }
                </span>
                <span class="ac-sensor-val ${isSensorFault ? "kc-chip is-compact is-error is-fault" : ""}">
                  ${
                    isSensorFault
                      ? html`<ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>`
                      : nothing
                  }
                  <span>${sensor.value_label}</span>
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
  return html`
    <ha-card class=${showHeader ? "" : "no-header"}>
      ${showHeader && options?.header ? options.header : nothing}
      <div class="kc-skeleton" aria-busy="true" aria-label="${loadingLabel}">
        ${[0, 1, 2].map(
          (i) => html`
            <div class="ac-skel-row">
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
