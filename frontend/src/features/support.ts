/**
 * Lightweight, Lit-free support predicate for KrautControl Home Assistant
 * Tile Card features (`window.customCardFeatures[*].isSupported`).
 *
 * Kept dependency-free so the eager entrypoint (`kraut-control-strategy.js`)
 * stays tiny while Home Assistant's Tile Feature Picker can evaluate support
 * synchronously on any entity.
 */

import type { CustomCardFeatureContext, HomeAssistant } from "../types.ts";

const _CONTROLLER_STATUSES = new Set([
  "optimal",
  "cooling_active",
  "cooling_passive",
  "heating",
  "dehumidifying",
  "humidifying",
  "pre_dark_purge",
  "paused_tending",
  "paused_maintenance",
  "standby",
  "advisor_observing",
  "emergency_thermal_cutoff",
  "emergency_leak_lockout",
  "emergency_fire_shutdown",
  "sensor_fault",
]);

const _GROWBOX_SUFFIX_RE =
  /_(?:climate|controller_status|status|operating_mode|growth_phase|canopy_temperature|canopy_humidity|leaf_vpd|phase_day|run_day|stability_score|climate_stability_score|maintenance_pause|resume_autopilot|inspection_light|fire_shutdown|emergency_fire_shutdown|dark_period_light_leak|condensation_risk|device_fault|run_plan)$/;

function _extractSlug(entityId: string): string | null {
  const dotIdx = entityId.indexOf(".");
  if (dotIdx <= 0) return null;
  const objectId = entityId.slice(dotIdx + 1);
  if (!_GROWBOX_SUFFIX_RE.test(objectId)) return null;
  const slug = objectId.replace(_GROWBOX_SUFFIX_RE, "");
  return slug || null;
}

function _isKrautOperatingModeState(
  states: Readonly<
    Record<string, { readonly attributes?: Readonly<Record<string, unknown>> } | undefined>
  >,
  entityId: string,
): boolean {
  const opts = states[entityId]?.attributes?.options;
  return Array.isArray(opts) && opts.includes("autopilot") && opts.includes("standby");
}

function _isKrautStatusState(
  stateObj:
    | { readonly state: string; readonly attributes?: Readonly<Record<string, unknown>> }
    | undefined,
): boolean {
  if (!stateObj) return false;
  const attrs = stateObj.attributes;
  if (_CONTROLLER_STATUSES.has(stateObj.state.trim().toLowerCase())) return true;
  if (
    Array.isArray(attrs?.options) &&
    attrs.options.includes("optimal") &&
    attrs.options.includes("standby")
  ) {
    return true;
  }
  return typeof attrs?.operating_mode === "string" && typeof attrs?.active_priority === "string";
}

function _hasGrowboxSibling(
  states: Readonly<
    Record<
      string,
      | { readonly state: string; readonly attributes?: Readonly<Record<string, unknown>> }
      | undefined
    >
  >,
  slug: string,
): boolean {
  if (_isKrautOperatingModeState(states, `select.${slug}_operating_mode`)) return true;
  if (states[`sensor.${slug}_canopy_temperature`] !== undefined) return true;
  if (_isKrautStatusState(states[`sensor.${slug}_controller_status`])) return true;
  return _isKrautStatusState(states[`sensor.${slug}_status`]);
}

/**
 * Return `true` when `context.entity_id` belongs to a KrautControl growbox.
 *
 * Uses `hass.entities[entity_id].platform === "kraut_control"` when the entity
 * registry display map is present, and falls back to recognizable KrautControl
 * entity shapes / sibling states when `hass.entities` is absent.
 */
export function isKrautControlFeatureSupported(
  hass: HomeAssistant | null | undefined,
  context: CustomCardFeatureContext | null | undefined,
): boolean {
  const rawEid = context?.entity_id;
  if (typeof rawEid !== "string") return false;
  const eid = rawEid.trim();
  if (!eid) return false;

  const regEntry = hass?.entities?.[eid];
  if (regEntry !== undefined) {
    return regEntry.platform === "kraut_control";
  }

  const states = hass?.states;
  if (!states) return false;
  const stateObj = states[eid];
  if (!stateObj) return false;

  if (eid.startsWith("select.") && eid.endsWith("_operating_mode")) {
    return _isKrautOperatingModeState(states, eid);
  }
  if (
    eid.startsWith("sensor.") &&
    (eid.endsWith("_controller_status") || eid.endsWith("_status"))
  ) {
    return _isKrautStatusState(stateObj);
  }
  if (eid.startsWith("climate.") && eid.endsWith("_climate")) {
    const attrs = stateObj.attributes;
    if (attrs && "current_humidity" in attrs && Array.isArray(attrs.hvac_modes)) {
      return true;
    }
  }

  const slug = _extractSlug(eid);
  return slug !== null && _hasGrowboxSibling(states, slug);
}
