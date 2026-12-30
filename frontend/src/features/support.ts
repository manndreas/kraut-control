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
  "out_of_range",
  "cooling_passive",
  "cooling_active",
  "heating",
  "humidifying",
  "dehumidifying",
  "pre_dark_purge",
  "paused_door_open",
  "paused_window_open",
  "paused_tending",
  "paused_maintenance",
  "inspection_light",
  "manual_override",
  "advisor_observing",
  "standby",
  "fault_empty_tank",
  "emergency_thermal_cutoff",
  "emergency_leak_lockout",
  "emergency_fire_shutdown",
  "sensor_fault",
]);

export const GROWBOX_TRANSLATION_KEYS: ReadonlySet<string> = new Set([
  "operating_mode",
  "status",
  "growbox_climate",
  "canopy_temperature",
  "growth_phase",
]);

const _GROWBOX_SUFFIX_RE =
  /_(?:climate|(?:controller_)?status|operating_mode|growth_phase|canopy_(?:temperature|humidity)|leaf_vpd|(?:phase|run)_day|(?:climate_)?stability_score|maintenance_pause(?:_30_min)?|resume_autopilot|inspection_light(?:_10_min)?|(?:emergency_)?fire_shutdown|(?:flowering_)?dark_period_light_leak|condensation_(?:mold_)?risk|device_(?:or_sensor_)?fault|run_plan)$/;

/** Null-safe, prototype-pollution-safe own-property lookup. */
export function ownGet<T>(
  map: Readonly<Record<string, T | undefined>> | null | undefined,
  key: string | null | undefined,
): T | undefined {
  return map && typeof map === "object" && key && Object.hasOwn(map, key) ? map[key] : undefined;
}

/** Return `true` when `deviceId` is marked as a child device (`via_device_id`) in `hass.devices`. */
export function isSubentryChildDevice(
  hass: HomeAssistant | null | undefined,
  deviceId: string | null | undefined,
): boolean {
  if (!deviceId || !hass || typeof hass !== "object" || !Object.hasOwn(hass, "devices")) {
    return false;
  }
  const devs = (
    hass as {
      readonly devices?: Readonly<Record<string, { readonly via_device_id?: string | null }>>;
    }
  ).devices;
  const via = ownGet(devs, deviceId)?.via_device_id;
  return typeof via === "string" && via.trim().length > 0;
}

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
  const opts = ownGet(states, entityId)?.attributes?.options;
  return Array.isArray(opts) && opts.includes("autopilot") && opts.includes("standby");
}

function _isKrautStatusState(
  stateObj:
    | { readonly state: string; readonly attributes?: Readonly<Record<string, unknown>> }
    | undefined,
): boolean {
  if (!stateObj) return false;
  const attrs = stateObj.attributes;
  if (
    typeof stateObj.state === "string" &&
    _CONTROLLER_STATUSES.has(stateObj.state.trim().toLowerCase())
  ) {
    return true;
  }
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
  if (ownGet(states, `sensor.${slug}_canopy_temperature`) !== undefined) return true;
  if (_isKrautStatusState(ownGet(states, `sensor.${slug}_controller_status`))) return true;
  return _isKrautStatusState(ownGet(states, `sensor.${slug}_status`));
}

/**
 * Return `true` when `context.entity_id` belongs to a KrautControl growbox.
 *
 * Uses `hass.entities[entity_id]` when the entity registry display map is
 * present (verifying `platform === "kraut_control"`, rejecting subentry child
 * devices with `via_device_id`, and confirming the device owns at least one
 * growbox-level `translation_key`), and falls back to recognizable KrautControl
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

  const entities = hass?.entities;
  const regEntry = ownGet(entities, eid);
  if (regEntry !== undefined) {
    if (regEntry.platform !== "kraut_control") return false;
    const deviceId =
      typeof regEntry.device_id === "string" && regEntry.device_id.trim()
        ? regEntry.device_id.trim()
        : null;
    if (deviceId) {
      if (isSubentryChildDevice(hass, deviceId)) return false;
      if (entities) {
        for (const entry of Object.values(entities)) {
          if (
            entry?.platform === "kraut_control" &&
            entry.device_id === deviceId &&
            typeof entry.translation_key === "string" &&
            GROWBOX_TRANSLATION_KEYS.has(entry.translation_key.trim())
          ) {
            return true;
          }
        }
      }
      return false;
    }
    return (
      typeof regEntry.translation_key === "string" &&
      GROWBOX_TRANSLATION_KEYS.has(regEntry.translation_key.trim())
    );
  }

  const states = hass?.states;
  if (!states) return false;
  const stateObj = ownGet(states, eid);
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
    if (attrs && Object.hasOwn(attrs, "current_humidity") && Array.isArray(attrs.hvac_modes)) {
      return true;
    }
  }

  const slug = _extractSlug(eid);
  return slug !== null && _hasGrowboxSibling(states, slug);
}
