/**
 * Read-only Hardware Wiring Overview disclosure renderer for
 * `custom:kraut-control-settings-card` (strictly read-only; editing stays in
 * Home Assistant config & subentry flows per ADR-12 / ADR-13).
 */

import { html, nothing, type TemplateResult } from "lit";

import type {
  SensorPlacementKind,
  SettingsHardwareWiringSummary,
  SettingsWiringAmbiguousGroup,
  SettingsWiringBindingItem,
  SettingsWiringSensorItem,
  SettingsWiringSubentryItem,
} from "../../types.ts";
import type { SettingsTranslate } from "./portability_controller.ts";

export interface HardwareWiringRenderOptions {
  readonly lang?: string;
  readonly t: SettingsTranslate;
  readonly onDeepLinkClick: (ev: MouseEvent, path: string) => void;
}

interface WiringCopy {
  readonly title: string;
  readonly readOnly: string;
  readonly intro: string;
  readonly bindingsHeading: string;
  readonly sensorsHeading: string;
  readonly subentriesHeading: string;
  readonly groupedBadge: string;
  readonly crossDeviceBadge: string;
  readonly sharedBadge: string;
  readonly roleControl: string;
  readonly roleMode: string;
  readonly rolePowerSwitch: string;
  readonly rolePowerSensor: string;
  readonly actuatorCount: (n: number) => string;
  readonly sensorCount: (n: number) => string;
  readonly moduleCount: (n: number) => string;
  readonly ambiguousBadge: (n: number) => string;
  readonly ambiguousAlert: (n: number) => string;
  readonly ambiguousGuidance: string;
  readonly ambiguousReasonMultipleControls: string;
  readonly ambiguousReasonAuxiliaries: string;
  readonly metricTemp: string;
  readonly metricHumidity: string;
  readonly metricFireDetector: string;
}

function _resolveWiringCopy(t: SettingsTranslate): WiringCopy {
  return {
    title: t("wiring_title"),
    readOnly: t("wiring_read_only"),
    intro: t("wiring_intro"),
    bindingsHeading: t("wiring_bindings_heading"),
    sensorsHeading: t("wiring_sensors_heading"),
    subentriesHeading: t("wiring_subentries_heading"),
    groupedBadge: t("wiring_grouped_badge"),
    crossDeviceBadge: t("wiring_cross_device_badge"),
    sharedBadge: t("wiring_shared_badge"),
    roleControl: t("wiring_role_control"),
    roleMode: t("wiring_role_mode"),
    rolePowerSwitch: t("wiring_role_power_switch"),
    rolePowerSensor: t("wiring_role_power_sensor"),
    actuatorCount: (n) =>
      n === 1 ? t("wiring_actuator_count_one") : t("wiring_actuator_count_many", { count: n }),
    sensorCount: (n) =>
      n === 1 ? t("wiring_sensor_count_one") : t("wiring_sensor_count_many", { count: n }),
    moduleCount: (n) =>
      n === 1 ? t("wiring_module_count_one") : t("wiring_module_count_many", { count: n }),
    ambiguousBadge: (n) => t("wiring_ambiguous_badge", { count: n }),
    ambiguousAlert: (n) =>
      n === 1 ? t("wiring_ambiguous_alert_one") : t("wiring_ambiguous_alert_many", { count: n }),
    ambiguousGuidance: t("wiring_ambiguous_guidance"),
    ambiguousReasonMultipleControls: t("wiring_ambiguous_reason_multiple_controls"),
    ambiguousReasonAuxiliaries: t("wiring_ambiguous_reason_auxiliaries"),
    metricTemp: t("wiring_metric_temp"),
    metricHumidity: t("wiring_metric_humidity"),
    metricFireDetector: t("wiring_metric_fire_detector"),
  };
}

const _VALID_PLACEMENTS: ReadonlySet<SensorPlacementKind> = new Set([
  "canopy",
  "upper",
  "lower",
  "controller_probe",
  "monitor_only",
]);

const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

function _cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _safeNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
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

function _normalizePlacement(raw: unknown): SensorPlacementKind {
  if (typeof raw === "string" && _VALID_PLACEMENTS.has(raw as SensorPlacementKind)) {
    return raw as SensorPlacementKind;
  }
  return "canopy";
}

function _isGroupedBinding(binding: SettingsWiringBindingItem): boolean {
  return Boolean(
    _cleanString(binding.mode_select_entity_id) ||
      _cleanString(binding.power_switch_entity_id) ||
      _cleanString(binding.power_sensor_entity_id),
  );
}

function _renderWiringEntityChip(
  label: string,
  entityId: string,
  suffix?: string | null,
): TemplateResult {
  return html`
    <span class="sh-wiring-entity-chip">
      <span class="sh-wiring-entity-role">${label}</span>
      <code class="sh-wiring-entity-id">${entityId}</code>
      ${suffix ? html`<span class="sh-wiring-entity-note">${suffix}</span>` : nothing}
    </span>
  `;
}

function _renderBindingItem(
  binding: SettingsWiringBindingItem,
  copy: WiringCopy,
): TemplateResult | typeof nothing {
  const controlId = _cleanString(binding.control_entity_id);
  if (!controlId) return nothing;
  const roleLabel = _cleanString(binding.role_label) || _cleanString(binding.role);
  const controlName = _cleanString(binding.control_name) || controlId;
  const modeId = _cleanString(binding.mode_select_entity_id);
  const switchId = _cleanString(binding.power_switch_entity_id);
  const powerId = _cleanString(binding.power_sensor_entity_id);
  const isCrossDevice = binding.cross_device === true;
  const isGrouped = _isGroupedBinding(binding);

  return html`
    <li class="sh-wiring-item" data-wiring-binding=${_cleanString(binding.actuator_id) || controlId}>
      <div class="sh-wiring-item-head">
        ${roleLabel ? html`<span class="kc-chip is-compact is-info">${roleLabel}</span>` : nothing}
        <span class="sh-wiring-item-name">${controlName}</span>
        ${
          isCrossDevice
            ? html`<span class="kc-chip is-compact is-info" data-wiring-cross-device="true">
                <ha-icon icon="mdi:link-variant" aria-hidden="true"></ha-icon>
                <span>${copy.crossDeviceBadge}</span>
              </span>`
            : isGrouped
              ? html`<span class="kc-chip is-compact is-muted" data-wiring-grouped="true">${copy.groupedBadge}</span>`
              : nothing
        }
      </div>
      <div class="sh-wiring-entities">
        ${_renderWiringEntityChip(copy.roleControl, controlId)}
        ${modeId ? _renderWiringEntityChip(copy.roleMode, modeId) : nothing}
        ${switchId ? _renderWiringEntityChip(copy.rolePowerSwitch, switchId) : nothing}
        ${
          powerId
            ? _renderWiringEntityChip(
                copy.rolePowerSensor,
                powerId,
                binding.power_sensor_shared ? copy.sharedBadge : null,
              )
            : nothing
        }
      </div>
    </li>
  `;
}

function _renderSensorItem(
  sensor: SettingsWiringSensorItem,
  copy: WiringCopy,
): TemplateResult | typeof nothing {
  const entityId = _cleanString(sensor.entity_id);
  if (!entityId) return nothing;
  const name = _cleanString(sensor.name) || entityId;
  const placement = _normalizePlacement(sensor.placement);
  const placementLabel = _cleanString(sensor.placement_label) || placement;
  const isFire = sensor.metric === "fire_detector";
  const isHumidity = sensor.metric === "humidity";
  const metricIcon = isFire
    ? "mdi:smoke-detector-variant-alert"
    : isHumidity
      ? "mdi:water-percent"
      : "mdi:thermometer";
  const metricLabel = isFire
    ? copy.metricFireDetector
    : isHumidity
      ? copy.metricHumidity
      : copy.metricTemp;

  return html`
    <li class="sh-wiring-sensor-row" data-wiring-sensor=${entityId}>
      <div class="sh-wiring-sensor-main">
        <ha-icon
          class="sh-wiring-metric-icon"
          icon=${metricIcon}
          aria-hidden="true"
        ></ha-icon>
        <div class="sh-wiring-sensor-text">
          <span class="sh-wiring-item-name">
            ${name}
            <span class="kc-sr-only">(${metricLabel})</span>
          </span>
          <code class="sh-wiring-entity-id">${entityId}</code>
        </div>
      </div>
      <span class="kc-chip is-compact sh-placement-badge" data-wiring-placement=${placement}>
        <span class="sh-placement-dot is-placement-${placement}" aria-hidden="true"></span>
        <span>${placementLabel}</span>
      </span>
    </li>
  `;
}

function _renderSubentryItem(sub: SettingsWiringSubentryItem): TemplateResult | typeof nothing {
  const title = _cleanString(sub.title) || _cleanString(sub.subentry_id);
  if (!title) return nothing;
  const typeLabel = _cleanString(sub.subentry_type_label) || _cleanString(sub.subentry_type);
  const entityIds = Array.isArray(sub.entity_ids)
    ? sub.entity_ids.map(_cleanString).filter(Boolean)
    : [];

  return html`
    <li class="sh-wiring-item" data-wiring-subentry=${_cleanString(sub.subentry_id) || title}>
      <div class="sh-wiring-item-head">
        ${typeLabel ? html`<span class="kc-chip is-compact is-muted">${typeLabel}</span>` : nothing}
        <span class="sh-wiring-item-name">${title}</span>
      </div>
      ${
        entityIds.length > 0
          ? html`
              <div class="sh-wiring-entities">
                ${entityIds.map(
                  (eid) =>
                    html`<code class="sh-wiring-entity-chip sh-wiring-entity-id">${eid}</code>`,
                )}
              </div>
            `
          : nothing
      }
    </li>
  `;
}

function _renderAmbiguousGroupItem(
  group: SettingsWiringAmbiguousGroup,
  copy: WiringCopy,
): TemplateResult | typeof nothing {
  const entityIds = Array.isArray(group.entity_ids)
    ? group.entity_ids.map(_cleanString).filter(Boolean)
    : [];
  if (entityIds.length === 0) return nothing;
  const role = _cleanString(group.role);
  const roleLabel = _cleanString(group.role_label) || role;
  const reasonLabel =
    group.reason === "multiple_controls"
      ? copy.ambiguousReasonMultipleControls
      : copy.ambiguousReasonAuxiliaries;

  return html`
    <li class="sh-wiring-ambiguous-item" data-wiring-ambiguous-role=${role || nothing}>
      <div class="sh-wiring-ambiguous-head">
        ${roleLabel ? html`<span class="kc-chip is-compact sh-wiring-ambiguous-role">${roleLabel}</span>` : nothing}
        <span class="sh-wiring-ambiguous-reason">${reasonLabel}</span>
      </div>
      <div class="sh-wiring-entities">
        ${entityIds.map(
          (eid) => html`<code class="sh-wiring-entity-chip sh-wiring-entity-id">${eid}</code>`,
        )}
      </div>
    </li>
  `;
}

/**
 * Render the collapsible read-only Hardware Wiring Overview disclosure for one growbox,
 * or `nothing` when no wiring payload or entries exist.
 */
export function renderHardwareWiringOverview(
  wiring: SettingsHardwareWiringSummary | null | undefined,
  opts: HardwareWiringRenderOptions,
): TemplateResult | typeof nothing {
  if (!wiring || typeof wiring !== "object") return nothing;

  const bindings = Array.isArray(wiring.bindings) ? wiring.bindings : [];
  const sensors = Array.isArray(wiring.sensors) ? wiring.sensors : [];
  const subentries = Array.isArray(wiring.subentries) ? wiring.subentries : [];
  const ambiguousGroups = Array.isArray(wiring.ambiguous_groups)
    ? wiring.ambiguous_groups.filter((group): group is SettingsWiringAmbiguousGroup =>
        Boolean(
          group &&
            typeof group === "object" &&
            Array.isArray(group.entity_ids) &&
            group.entity_ids.some((eid) => Boolean(_cleanString(eid))),
        ),
      )
    : [];
  const ambiguousCount = Math.max(
    _safeNonNegativeInt(wiring.ambiguous_group_count),
    ambiguousGroups.length,
  );

  if (
    bindings.length === 0 &&
    sensors.length === 0 &&
    subentries.length === 0 &&
    ambiguousCount === 0
  ) {
    return nothing;
  }

  const copy = _resolveWiringCopy(opts.t);
  const safeHref = _safeDeepLinkHref(wiring.deep_link);
  const editLabel = opts.t("edit_in_integration");
  const summaryParts: string[] = [];
  if (bindings.length > 0) summaryParts.push(copy.actuatorCount(bindings.length));
  if (sensors.length > 0) summaryParts.push(copy.sensorCount(sensors.length));
  if (subentries.length > 0) summaryParts.push(copy.moduleCount(subentries.length));

  return html`
    <details class="sh-wiring-disclosure" data-hardware-wiring="true">
      <summary class="sh-wiring-summary">
        <span class="sh-wiring-summary-start">
          <ha-icon icon="mdi:connection" aria-hidden="true"></ha-icon>
          <span class="sh-wiring-title">${copy.title}</span>
          <span class="kc-chip is-compact is-muted sh-wiring-ro-chip">${copy.readOnly}</span>
        </span>
        <span class="sh-wiring-summary-end">
          ${
            summaryParts.length > 0
              ? html`<span class="sh-wiring-counts kc-tabular">${summaryParts.join(" · ")}</span>`
              : nothing
          }
          ${
            ambiguousCount > 0
              ? html`
                  <span class="kc-chip is-compact is-warn" data-wiring-ambiguous-badge>
                    <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                    <span>${copy.ambiguousBadge(ambiguousCount)}</span>
                  </span>
                `
              : nothing
          }
          <ha-icon class="sh-wiring-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
        </span>
      </summary>

      <div class="sh-wiring-body">
        <div class="sh-wiring-intro-row">
          <span class="sh-wiring-intro">${copy.intro}</span>
          ${
            safeHref
              ? html`
                  <a
                    class="kc-btn-secondary sh-link-btn"
                    href=${safeHref}
                    aria-label="${editLabel}: ${copy.title}"
                    data-wiring-deep-link
                    @click=${(ev: MouseEvent) => opts.onDeepLinkClick(ev, safeHref)}
                  >
                    <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                    <span>${editLabel}</span>
                  </a>
                `
              : nothing
          }
        </div>

        ${
          ambiguousCount > 0
            ? html`
                <div class="kc-alert is-warn sh-wiring-ambiguous" role="status" data-wiring-ambiguous-alert>
                  <span class="kc-alert-body">
                    <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                    <span>${copy.ambiguousAlert(ambiguousCount)}</span>
                  </span>
                  ${
                    ambiguousGroups.length > 0
                      ? html`
                          <ul class="sh-wiring-ambiguous-list" role="list" data-wiring-ambiguous-list>
                            ${ambiguousGroups.map((group) => _renderAmbiguousGroupItem(group, copy))}
                          </ul>
                          <span class="sh-wiring-ambiguous-guidance">${copy.ambiguousGuidance}</span>
                        `
                      : nothing
                  }
                </div>
              `
            : nothing
        }

        ${
          bindings.length > 0
            ? html`
                <div class="sh-wiring-section" data-wiring-bindings>
                  <div class="sh-wiring-section-label">${copy.bindingsHeading}</div>
                  <ul class="sh-wiring-list" role="list">
                    ${bindings.map((binding) => _renderBindingItem(binding, copy))}
                  </ul>
                </div>
              `
            : nothing
        }

        ${
          sensors.length > 0
            ? html`
                <div class="sh-wiring-section" data-wiring-sensors>
                  <div class="sh-wiring-section-label">${copy.sensorsHeading}</div>
                  <ul class="sh-wiring-list" role="list">
                    ${sensors.map((sensor) => _renderSensorItem(sensor, copy))}
                  </ul>
                </div>
              `
            : nothing
        }

        ${
          subentries.length > 0
            ? html`
                <div class="sh-wiring-section" data-wiring-subentries>
                  <div class="sh-wiring-section-label">${copy.subentriesHeading}</div>
                  <ul class="sh-wiring-list" role="list">
                    ${subentries.map((sub) => _renderSubentryItem(sub))}
                  </ul>
                </div>
              `
            : nothing
        }
      </div>
    </details>
  `;
}
