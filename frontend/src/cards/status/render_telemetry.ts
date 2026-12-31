/**
 * Mobile compact climate strip and Tier-4 cockpit telemetry renderers
 * (stability, CO2, power, quiet hours, door status, actuator pills,
 * Lung Room bridge, and Devices & Control navigation) for
 * `custom:kraut-control-status-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import { NAV_CARD_I18N } from "../../generated/i18n/nav_card.ts";
import { OVERVIEW_CARD_I18N } from "../../generated/i18n/overview_card.ts";
import { formatDashSep, formatInteger, formatPercent, isGermanLang } from "../../shared/format.ts";
import { cleanString, optText, safeNonNegativeInt } from "../../shared/guards.ts";
import type { StatusLocaleStrings } from "../../shared/status.ts";
import type {
  HassEntityState,
  StatusActuatorChip,
  StatusDevicesNavSummary,
  StatusLungRoomContext,
  StatusTelemetryPayload,
} from "../../types.ts";
import { roleAccentColor } from "../actuators/helpers.ts";
import { navigateToLovelacePath, resolveCardLabels } from "../shared.ts";
import {
  formatLungRoomSummary,
  groupActuatorChips,
  hasTelemetryContent,
  type MobileClimateEntityOverrides,
  resolveActuatorChipStatusIcon,
  resolveActuatorChipStatusTag,
  resolveActuatorGroupLabel,
  resolveActuatorGroupTooltip,
  resolveLungRoomFeasibilityHint,
  resolveMobileClimateReadings,
  resolveStatusStabilityPresentation,
  type StatusActuatorGroup,
} from "./helpers.ts";

interface MetricChipOptions {
  telemetryKind: string;
  toneClass: string;
  entityId: string | null;
  icon: string;
  content: TemplateResult;
  buttonAriaLabel?: string;
  staticSrPrefix?: string;
  staticSrSuffix?: string;
  buttonTitle: string;
  staticTitle?: string;
}

export interface RenderMobileClimateStripContext {
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined;
  overrides: MobileClimateEntityOverrides;
  lang: string;
  t: StatusLocaleStrings;
  onOpenMoreInfo: (entityId: string) => void;
}

export interface RenderStatusTelemetryContext {
  data: StatusTelemetryPayload | null;
  loading: boolean;
  error: string | null;
  statusState: string;
  lang: string;
  t: StatusLocaleStrings;
  resolveDevicesPath: (tel: StatusTelemetryPayload | null) => string;
  resolveDevicesNavPath: (tel: StatusTelemetryPayload | null) => string;
  resolveLungRoomPath: (room: StatusLungRoomContext | null | undefined) => string;
  onRetryTelemetry: () => void;
  onOpenMoreInfo: (entityId: string | null | undefined) => void;
  onDevicesNavClick: (navPath: string) => void;
}

function _isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Render the mobile-only above-the-fold Leaf VPD / Temp / RH climate strip. */
export function renderMobileClimateStrip(
  ctx: RenderMobileClimateStripContext,
): TemplateResult | typeof nothing {
  const { states, overrides, lang, t, onOpenMoreInfo } = ctx;
  const readings = resolveMobileClimateReadings(states, overrides, lang);
  if (readings.length === 0) return nothing;
  const ovLabels = resolveCardLabels(OVERVIEW_CARD_I18N, lang);
  const labelFor = (kind: "vpd" | "temp" | "rh"): string =>
    kind === "vpd" ? ovLabels.kpi_vpd : kind === "temp" ? ovLabels.kpi_temp : ovLabels.kpi_rh;
  return html`
    <div
      class="st-mobile-climate"
      data-mobile-climate="true"
      role="group"
      aria-label=${t.telemetry_region_label}
    >
      ${readings.map((item) => {
        const lbl = labelFor(item.kind);
        return html`
          <button
            type="button"
            class="st-climate-tile kind-${item.kind}${item.unavailable ? " is-unavail" : ""}"
            data-climate-metric=${item.kind}
            title=${`${lbl} · ${t.open_details}`}
            aria-label=${`${lbl} ${item.valueText}`}
            @click=${() => onOpenMoreInfo(item.entityId)}
          >
            <span class="st-climate-lbl">
              <ha-icon icon=${item.icon} aria-hidden="true"></ha-icon>
              <span>${lbl}</span>
            </span>
            <span class="st-climate-val kc-tabular">${item.valueText}</span>
          </button>
        `;
      })}
    </div>
  `;
}

function _renderDevicesNavRow(
  nav: StatusDevicesNavSummary,
  navPath: string,
  lang: string,
  onDevicesNavClick: (navPath: string) => void,
): TemplateResult {
  const navLabels = resolveCardLabels(NAV_CARD_I18N, lang);
  const total = safeNonNegativeInt(nav.total_count);
  const active = Math.min(total, safeNonNegativeInt(nav.active_count));
  const paused = safeNonNegativeInt(nav.paused_count);
  const faults = safeNonNegativeInt(nav.fault_count);
  const summaryText =
    total === 0
      ? navLabels.no_devices
      : navLabels.active_of_total
          .replace("{active}", String(active))
          .replace("{total}", String(total));
  const faultBadgeLabel =
    faults > 0
      ? (faults === 1 ? navLabels.fault_badge_singular : navLabels.fault_badge_plural).replace(
          "{count}",
          String(faults),
        )
      : "";
  const pausedBadgeLabel =
    paused > 0 ? navLabels.paused_badge.replace("{count}", String(paused)) : "";
  const iconToneCls = faults > 0 ? " is-error" : paused > 0 ? " is-warn" : "";

  return html`
    <button
      type="button"
      class="st-devices-nav-row"
      data-telemetry="devices-nav"
      @click=${() => onDevicesNavClick(navPath)}
    >
      <span class="st-devices-nav-main">
        <ha-icon
          class="st-devices-nav-icon${iconToneCls}"
          icon="mdi:devices"
          aria-hidden="true"
        ></ha-icon>
        <span class="st-devices-nav-title">${navLabels.devices_title}</span>
        <span class="st-devices-nav-sep" aria-hidden="true">·</span>
        <span class="st-devices-nav-meta kc-tabular">${summaryText}</span>
      </span>
      <span class="st-devices-nav-end">
        ${
          faults > 0
            ? html`
                <span
                  class="kc-chip is-compact is-error st-devices-nav-badge"
                  data-devices-fault=${String(faults)}
                >
                  <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                  <span>${faultBadgeLabel}</span>
                </span>
              `
            : nothing
        }
        ${
          paused > 0
            ? html`
                <span
                  class="kc-chip is-compact is-warn st-devices-nav-badge"
                  data-devices-paused=${String(paused)}
                >
                  <ha-icon icon="mdi:pause-circle-outline" aria-hidden="true"></ha-icon>
                  <span>${pausedBadgeLabel}</span>
                </span>
              `
            : nothing
        }
        <ha-icon
          class="kc-drill-icon st-devices-nav-chevron"
          icon="mdi:chevron-right"
          aria-hidden="true"
        ></ha-icon>
      </span>
    </button>
  `;
}

function _renderLungRoomRow(
  room: StatusLungRoomContext,
  navPath: string,
  lang: string,
  t: StatusLocaleStrings,
  hasDivider: boolean,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult {
  const roomName = optText(room.room_name) ?? "";
  const summary = formatLungRoomSummary(room, lang);
  const statusEid = optText(room.status_entity_id);
  const feasHint = resolveLungRoomFeasibilityHint(room, t);
  const clickable = Boolean(navPath || statusEid);
  const tooltipParts = [feasHint, navPath ? t.open_lung_rooms : statusEid ? t.open_details : ""]
    .filter(Boolean)
    .join(" · ");
  const ariaLabel = [roomName, summary, feasHint].filter(Boolean).join(" · ");

  const inner = html`
    <span class="st-lung-main">
      <ha-icon
        class="st-lung-icon"
        icon="mdi:home-thermometer-outline"
        aria-hidden="true"
      ></ha-icon>
      <span class="st-lung-name">${roomName}</span>
      ${summary ? html`<span class="st-lung-vals kc-tabular">${summary}</span>` : nothing}
    </span>
    ${
      clickable && !feasHint
        ? html`
            <span class="st-lung-end">
              <ha-icon
                class="st-lung-chevron"
                icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                aria-hidden="true"
              ></ha-icon>
            </span>
          `
        : nothing
    }
  `;

  const onLungClick = () => (navPath ? navigateToLovelacePath(navPath) : onOpenMoreInfo(statusEid));

  const rowTpl = clickable
    ? html`
        <button
          type="button"
          class="st-lung-row"
          data-telemetry="lung-room"
          aria-label=${ariaLabel || nothing}
          title=${tooltipParts}
          @click=${onLungClick}
        >
          ${inner}
        </button>
      `
    : html`
        <div
          class="st-lung-row is-static"
          data-telemetry="lung-room"
          title=${tooltipParts || nothing}
        >
          ${inner}
        </div>
      `;

  return html`
    <div
      class="st-lung-wrap ${hasDivider ? "has-divider" : ""} ${feasHint ? "has-tip" : ""} ${clickable ? "is-interactive" : "is-static"}"
    >
      ${rowTpl}
      ${
        feasHint
          ? html`<kc-tooltip
              class="st-lung-tip"
              .text=${feasHint}
              .label=${roomName}
            ></kc-tooltip>`
          : nothing
      }
      ${
        clickable && feasHint
          ? html`
              <span
                class="st-lung-end st-lung-end-btn"
                aria-hidden="true"
                @click=${onLungClick}
              >
                <ha-icon
                  class="st-lung-chevron"
                  icon=${navPath ? "mdi:chevron-right" : "mdi:open-in-new"}
                  aria-hidden="true"
                ></ha-icon>
              </span>
            `
          : nothing
      }
    </div>
  `;
}

function _renderActuatorGroupChip(
  group: StatusActuatorGroup,
  roleCounts: ReadonlyMap<string, number>,
  devicesPath: string,
  lang: string,
  t: StatusLocaleStrings,
  onDevicesNavClick: (navPath: string) => void,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult {
  const chip = group.representative;
  const tone = group.tone;
  const label = resolveActuatorGroupLabel(group, roleCounts);
  const tooltip = resolveActuatorGroupTooltip(group, t, lang);
  const statusTag = group.count === 1 ? resolveActuatorChipStatusTag(chip, t) : "";
  const statusIcon = group.count === 1 ? resolveActuatorChipStatusIcon(chip) : null;
  const accent = roleAccentColor(chip.role);
  const eid = optText(chip.entity_id);
  const actualLabel = cleanString(chip.actual_label);
  const visibleSummary = [label, actualLabel].filter(Boolean).join(" ");
  const ariaLabel = statusTag ? `${visibleSummary}${formatDashSep(lang)}${statusTag}` : undefined;
  const isMerged = group.count > 1;
  const onActivate =
    isMerged && devicesPath
      ? () => onDevicesNavClick(devicesPath)
      : eid
        ? () => onOpenMoreInfo(eid)
        : null;

  const content = html`
    <span class="kc-chip-truncate st-act-lbl">${label}</span>
    ${actualLabel ? html`<span class="st-act-val kc-tabular">${actualLabel}</span>` : nothing}
    ${
      statusIcon
        ? html`<ha-icon
            class="st-act-status-icon"
            icon=${statusIcon}
            aria-hidden="true"
          ></ha-icon>`
        : nothing
    }
  `;

  if (onActivate) {
    return html`
      <button
        type="button"
        class="st-act-chip tone-${tone}"
        style="--st-act-accent: ${accent};"
        data-actuator-role=${chip.role}
        data-actuator-tone=${tone}
        data-actuator-count=${isMerged ? String(group.count) : nothing}
        aria-label=${ariaLabel ?? nothing}
        title=${tooltip || nothing}
        @click=${onActivate}
      >
        ${content}
      </button>
    `;
  }
  return html`
    <span
      class="st-act-chip tone-${tone}"
      style="--st-act-accent: ${accent};"
      data-actuator-role=${chip.role}
      data-actuator-tone=${tone}
      data-actuator-count=${isMerged ? String(group.count) : nothing}
      title=${tooltip || nothing}
    >
      ${content}
      ${statusTag ? html`<span class="kc-sr-only">${formatDashSep(lang)}${statusTag}</span>` : nothing}
    </span>
  `;
}

function _renderMetricChip(
  opts: MetricChipOptions,
  onOpenMoreInfo: (entityId: string | null | undefined) => void,
): TemplateResult {
  const chipCls = opts.toneClass ? `st-metric-chip ${opts.toneClass}` : "st-metric-chip";
  const eid = opts.entityId;
  if (eid) {
    return html`
      <button
        type="button"
        class=${chipCls}
        data-telemetry=${opts.telemetryKind}
        aria-label=${opts.buttonAriaLabel ?? nothing}
        title=${opts.buttonTitle}
        @click=${() => onOpenMoreInfo(eid)}
      >
        <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
        ${opts.content}
      </button>
    `;
  }
  return html`
    <span
      class=${chipCls}
      data-telemetry=${opts.telemetryKind}
      title=${opts.staticTitle || nothing}
    >
      <ha-icon icon=${opts.icon} aria-hidden="true"></ha-icon>
      ${opts.staticSrPrefix ? html`<span class="kc-sr-only">${opts.staticSrPrefix}</span>` : nothing}
      ${opts.content}
      ${opts.staticSrSuffix ? html`<span class="kc-sr-only">${opts.staticSrSuffix}</span>` : nothing}
    </span>
  `;
}

/** Render the optional Tier-4 telemetry metrics, actuator pills, Lung Room, and Devices navigation. */
export function renderStatusTelemetrySection(
  ctx: RenderStatusTelemetryContext,
): TemplateResult | typeof nothing {
  const {
    data,
    loading,
    error,
    statusState,
    lang,
    t,
    resolveDevicesPath,
    resolveDevicesNavPath,
    resolveLungRoomPath,
    onRetryTelemetry,
    onOpenMoreInfo,
    onDevicesNavClick,
  } = ctx;

  if (!data) {
    if (loading) {
      return html`
        <div
          class="st-telemetry-block"
          role="group"
          aria-busy="true"
          aria-label=${t.telemetry_region_label}
        >
          <div class="st-telemetry-skel">
            <span class="kc-skel-box st-telemetry-skel-pill" style="width: 118px;"></span>
            <span class="kc-skel-box st-telemetry-skel-pill" style="width: 74px;"></span>
            <span class="kc-skel-box st-telemetry-skel-pill" style="width: 96px;"></span>
          </div>
        </div>
      `;
    }
    if (error) {
      return html`
        <div class="st-telemetry-block" data-telemetry-error="true">
          <div class="st-telemetry-error" role="status" aria-live="polite">
            <span class="st-telemetry-error-msg" title=${error}>
              <ha-icon icon="mdi:sync-off" aria-hidden="true"></ha-icon>
              <span>${t.telemetry_error}</span>
            </span>
            <button
              type="button"
              class="kc-retry-btn"
              data-action="retry-telemetry"
              @click=${onRetryTelemetry}
            >
              <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
              <span>${t.retry_btn}</span>
            </button>
          </div>
        </div>
      `;
    }
    return nothing;
  }
  if (!hasTelemetryContent(data, statusState)) return nothing;

  const sp = isGermanLang(lang) ? "\u00a0" : " ";
  const metricChips: TemplateResult[] = [];

  const stabilityPct = _isFiniteNumber(data.stability_current_pct)
    ? data.stability_current_pct
    : null;
  const stabilityOffline = data.limiting_factor === "sensor_unavailable";
  if (stabilityPct !== null || stabilityOffline) {
    const stabPres = resolveStatusStabilityPresentation(
      data.stability_level,
      data.limiting_factor,
      t,
    );
    const toneClass = stabPres.tone === "muted" ? "" : `is-${stabPres.tone}`;
    const stabilityAvgPct = _isFiniteNumber(data.stability_run_avg_pct)
      ? data.stability_run_avg_pct
      : null;
    const avgText =
      stabilityAvgPct !== null
        ? t.stability_avg_short.replace("{pct}", () => formatPercent(stabilityAvgPct, 1, lang))
        : "";
    const stabValText =
      stabilityPct !== null ? formatPercent(stabilityPct, 1, lang) : t.factor_sensor_unavailable;
    const stabVisibleSummary = avgText
      ? `${t.stability_label} ${stabValText} · ${avgText}`
      : `${t.stability_label} ${stabValText}`;
    const stabTipTitle = `${t.stability_label}: ${stabPres.tooltip}`;
    const stabTipSuffix = `${formatDashSep(lang)}${stabPres.tooltip}`;
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "stability",
          toneClass,
          entityId: optText(data.stability_entity_id),
          icon: stabPres.icon,
          buttonAriaLabel: `${stabVisibleSummary}${stabTipSuffix}`,
          staticSrSuffix: stabTipSuffix,
          buttonTitle: stabTipTitle,
          staticTitle: stabTipTitle,
          content: html`
            <span class="st-metric-lbl">${t.stability_label}</span>
            <span class="st-metric-val kc-tabular">${stabValText}</span>
            ${avgText ? html`<span class="st-metric-sub kc-tabular">· ${avgText}</span>` : nothing}
          `,
        },
        onOpenMoreInfo,
      ),
    );
  }

  if (_isFiniteNumber(data.co2_ppm)) {
    const co2Val = `${formatInteger(data.co2_ppm, lang)}${sp}ppm`;
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "co2",
          toneClass: "is-info",
          entityId: optText(data.co2_entity_id),
          icon: "mdi:molecule-co2",
          buttonAriaLabel: `${t.co2_label} ${co2Val}`,
          staticSrPrefix: `${t.co2_label} `,
          buttonTitle: `${t.co2_label} · ${t.open_details}`,
          content: html`<span class="st-metric-val kc-tabular">${co2Val}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  } else if (data.co2_unavailable) {
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "co2",
          toneClass: "is-error",
          entityId: optText(data.co2_entity_id),
          icon: "mdi:molecule-co2",
          buttonTitle: t.open_details,
          content: html`<span>${t.co2_unavailable}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  }

  if (_isFiniteNumber(data.live_power_w)) {
    const pwrVal = `${formatInteger(data.live_power_w, lang)}${sp}W`;
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "power",
          toneClass: "is-info",
          entityId: optText(data.live_power_entity_id),
          icon: "mdi:flash-outline",
          buttonAriaLabel: `${t.power_label} ${pwrVal}`,
          staticSrPrefix: `${t.power_label} `,
          buttonTitle: `${t.power_label} · ${t.open_details}`,
          content: html`<span class="st-metric-val kc-tabular">${pwrVal}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  } else if (data.live_power_unavailable) {
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "power",
          toneClass: "is-error",
          entityId: optText(data.live_power_entity_id),
          icon: "mdi:flash-off",
          buttonTitle: t.open_details,
          content: html`<span>${t.power_unavailable}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  }

  if (data.quiet_hours_active) {
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "quiet-hours",
          toneClass: "is-quiet",
          entityId: optText(data.quiet_hours_entity_id),
          icon: "mdi:weather-night",
          buttonTitle: t.open_details,
          content: html`<span>${t.quiet_hours_active}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  }

  // Avoid duplicating "Door open" directly below Tier 2's "Paused (door open)" status.
  if (data.door_open && statusState !== "paused_door_open") {
    metricChips.push(
      _renderMetricChip(
        {
          telemetryKind: "door-open",
          toneClass: "is-warn",
          entityId: optText(data.door_entity_id),
          icon: "mdi:door-open",
          buttonTitle: t.open_details,
          content: html`<span>${t.door_open}</span>`,
        },
        onOpenMoreInfo,
      ),
    );
  }

  const actuators = Array.isArray(data.actuators)
    ? data.actuators.filter((item): item is StatusActuatorChip =>
        Boolean(item && typeof item === "object"),
      )
    : [];
  const roleCounts = new Map<string, number>();
  for (const act of actuators) {
    roleCounts.set(act.role, (roleCounts.get(act.role) ?? 0) + 1);
  }
  const actuatorGroups = groupActuatorChips(actuators);
  const devicesNavPath = data.devices_nav ? resolveDevicesNavPath(data) : "";
  const devicesPath = devicesNavPath || resolveDevicesPath(data);
  const hasTentRows = metricChips.length > 0 || actuatorGroups.length > 0;
  const hasDevicesNav = Boolean(data.devices_nav && devicesNavPath);
  if (!hasTentRows && !data.lung_room && !hasDevicesNav) return nothing;

  const renderActuatorRow = (embedded: boolean): TemplateResult => html`
    <div
      class="st-actuators-row${embedded ? " is-embedded" : ""}"
      role="group"
      aria-label=${t.actuators_region_label}
    >
      ${actuatorGroups.map(
        (group, idx) => html`
          ${idx > 0 ? html`<span class="st-act-sep" aria-hidden="true">·</span>` : nothing}
          ${_renderActuatorGroupChip(
            group,
            roleCounts,
            devicesPath,
            lang,
            t,
            onDevicesNavClick,
            onOpenMoreInfo,
          )}
        `,
      )}
    </div>
  `;

  const hasNavStack = Boolean(data.lung_room || hasDevicesNav);

  return html`
    <div class="st-telemetry-block" data-telemetry-block="true">
      ${
        metricChips.length > 0
          ? html`
              <div class="st-telemetry-row" role="group" aria-label=${t.telemetry_region_label}>
                ${metricChips}
              </div>
            `
          : nothing
      }
      ${!hasDevicesNav && actuatorGroups.length > 0 ? renderActuatorRow(false) : nothing}
      ${
        hasNavStack
          ? html`
              <div class="st-nav-stack${metricChips.length > 0 || (!hasDevicesNav && actuatorGroups.length > 0) ? " has-divider" : ""}">
                ${
                  data.lung_room
                    ? _renderLungRoomRow(
                        data.lung_room,
                        resolveLungRoomPath(data.lung_room),
                        lang,
                        t,
                        false,
                        onOpenMoreInfo,
                      )
                    : nothing
                }
                ${
                  hasDevicesNav && data.devices_nav
                    ? html`
                        <div class="st-devices-block${actuatorGroups.length > 0 ? " has-actuators" : ""}">
                          ${_renderDevicesNavRow(
                            data.devices_nav,
                            devicesNavPath,
                            lang,
                            onDevicesNavClick,
                          )}
                          ${actuatorGroups.length > 0 ? renderActuatorRow(true) : nothing}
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
