/**
 * Zero-WebSocket-roundtrip sibling entity resolver for KrautControl Home
 * Assistant Tile Card features.
 *
 * Resolves a growbox's live operating mode, controller status, safety guards,
 * tending buttons, and canopy climate readings instantaneously from
 * `hass.entities` (preferred, matched by `device_id` + `translation_key`) with
 * a slug-prefix fallback over `hass.states`.
 */

import type { CustomCardFeatureContext, HassEntityState, HomeAssistant } from "../types.ts";
import { GROWBOX_TRANSLATION_KEYS, isSubentryChildDevice, ownGet } from "./support.ts";

export { isKrautControlFeatureSupported } from "./support.ts";

export type OperatingMode = "autopilot" | "manual" | "advisor" | "standby";

export const OPERATING_MODES: readonly OperatingMode[] = Object.freeze([
  "autopilot",
  "manual",
  "advisor",
  "standby",
]);

const _OPERATING_MODE_SET = new Set<string>(OPERATING_MODES);
const _FLOWERING_PHASES = new Set<string>(["stretch", "early_flower", "late_flower"]);
const _UNAVAILABLE_STATES = new Set<string>(["", "unknown", "unavailable", "none"]);

const _KNOWN_SUFFIX_RE =
  /_(?:climate|controller_status|status|operating_mode|growth_phase|canopy_temperature|canopy_humidity|leaf_vpd|phase_day|run_day|climate_stability_score|stability_score|maintenance_pause_30_min|maintenance_pause|resume_autopilot|inspection_light_10_min|inspection_light|emergency_fire_shutdown|fire_shutdown|flowering_dark_period_light_leak|dark_period_light_leak|condensation_mold_risk|condensation_risk|device_or_sensor_fault|device_fault|run_plan)$/;

export interface GrowboxTileSnapshot {
  readonly targetEntityId: string | null;
  readonly operatingModeEntityId: string | null;
  readonly growthPhaseEntityId: string | null;
  readonly controllerStatusEntityId: string | null;
  readonly maintenancePauseEntityId: string | null;
  readonly resumeAutopilotEntityId: string | null;
  readonly inspectionLightEntityId: string | null;
  readonly operatingMode: OperatingMode | null;
  readonly controllerStatus: string | null;
  readonly isPausedMaintenance: boolean;
  readonly isFireShutdown: boolean;
  readonly isEmergencyLockout: boolean;
  readonly isFloweringDarkGuard: boolean;
  readonly isAdvisorMode: boolean;
  readonly isStandbyMode: boolean;
  readonly isInspectionLightActive: boolean;
  readonly hasResumableState: boolean;
  readonly hasInspectionLight: boolean;
  readonly tempC: number | null;
  readonly tempUnit: string;
  readonly rhPct: number | null;
  readonly leafVpdKpa: number | null;
  readonly phase: string | null;
  readonly phaseDay: number | null;
  readonly runDay: number | null;
  readonly stabilityPct: number | null;
}

/** Resolve the target entity ID from modern `context.entity_id` or legacy `stateObj.entity_id`. */
export function resolveTargetEntityId(
  context: CustomCardFeatureContext | null | undefined,
  stateObj: HassEntityState | null | undefined,
): string | null {
  const fromContext = typeof context?.entity_id === "string" ? context.entity_id.trim() : "";
  if (fromContext) return fromContext;
  const fromState = typeof stateObj?.entity_id === "string" ? stateObj.entity_id.trim() : "";
  return fromState || null;
}

function _cleanState(stateObj: HassEntityState | undefined): string | null {
  if (!stateObj || typeof stateObj.state !== "string") return null;
  const trimmed = stateObj.state.trim();
  if (_UNAVAILABLE_STATES.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function _parseFiniteNumber(raw: unknown): number | null {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? raw : null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed || _UNAVAILABLE_STATES.has(trimmed.toLowerCase())) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function _parseOperatingMode(raw: unknown): OperatingMode | null {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  return _OPERATING_MODE_SET.has(normalized) ? (normalized as OperatingMode) : null;
}

function _deriveSlugPrefix(entityId: string): string | null {
  const dotIdx = entityId.indexOf(".");
  if (dotIdx <= 0) return null;
  const objectId = entityId.slice(dotIdx + 1).trim();
  if (!objectId) return null;
  const stripped = objectId.replace(_KNOWN_SUFFIX_RE, "");
  return stripped || null;
}

function _pickFirstExisting(
  states: Readonly<Record<string, HassEntityState | undefined>> | undefined,
  candidates: readonly string[],
): string | null {
  if (!states) return null;
  for (const eid of candidates) {
    if (ownGet(states, eid) !== undefined) return eid;
  }
  return null;
}

/**
 * Resolve a complete immutable `GrowboxTileSnapshot` for `entityId` from `hass.entities`
 * and `hass.states` without issuing any WebSocket request.
 */
export function resolveGrowboxTileSnapshot(
  hass: HomeAssistant | null | undefined,
  entityId: string | null | undefined,
): GrowboxTileSnapshot {
  const targetEntityId = typeof entityId === "string" && entityId.trim() ? entityId.trim() : null;
  const states = hass?.states;
  const entities = hass?.entities;

  // 1. Preferred path: gather all sibling entities sharing `device_id` on platform `kraut_control`.
  //    Once `targetEntityId` is present in `hass.entities`, global slug fallback is disabled so a
  //    growbox missing optional entities (e.g. a drying tent without an inspection light or fire
  //    sensor) or a subentry child device (Curing Jar, Irrigation Zone, Lung Room) never cross-wires
  //    to another device's entities.
  const byKey = new Map<string, string>();
  const targetEntry = ownGet(entities, targetEntityId);
  const deviceId =
    targetEntry?.platform === "kraut_control" &&
    typeof targetEntry.device_id === "string" &&
    targetEntry.device_id.trim()
      ? targetEntry.device_id.trim()
      : null;

  let isGrowboxDevice = false;
  if (deviceId && entities && !isSubentryChildDevice(hass, deviceId)) {
    for (const [eid, entry] of Object.entries(entities)) {
      if (
        entry?.platform !== "kraut_control" ||
        entry.device_id !== deviceId ||
        typeof entry.translation_key !== "string"
      ) {
        continue;
      }
      const key = entry.translation_key.trim();
      if (!key) continue;
      if (GROWBOX_TRANSLATION_KEYS.has(key)) {
        isGrowboxDevice = true;
      }
      if (!byKey.has(key)) {
        const resolvedId =
          typeof entry.entity_id === "string" && entry.entity_id.trim()
            ? entry.entity_id.trim()
            : eid;
        byKey.set(key, resolvedId);
      }
    }
    if (!isGrowboxDevice) {
      byKey.clear();
    }
  }

  // 2. Fallback path: derive growbox slug from `targetEntityId` only when `targetEntityId` is not
  //    present in `hass.entities` (e.g., legacy/minimal environments without entity registry data).
  const allowSlugFallback = targetEntry === undefined;
  const slug = allowSlugFallback && targetEntityId ? _deriveSlugPrefix(targetEntityId) : null;
  const resolveSibling = (
    keys: readonly string[],
    fallbackIds: readonly string[],
  ): string | null => {
    for (const key of keys) {
      const fromReg = byKey.get(key);
      if (fromReg) return fromReg;
    }
    return slug ? _pickFirstExisting(states, fallbackIds) : null;
  };

  const operatingModeEntityId = resolveSibling(
    ["operating_mode"],
    slug ? [`select.${slug}_operating_mode`] : [],
  );
  const growthPhaseEntityId = resolveSibling(
    ["growth_phase"],
    slug ? [`select.${slug}_growth_phase`] : [],
  );
  const controllerStatusEntityId = resolveSibling(
    ["status", "controller_status"],
    slug ? [`sensor.${slug}_controller_status`, `sensor.${slug}_status`] : [],
  );
  const tempEntityId = resolveSibling(
    ["canopy_temperature"],
    slug ? [`sensor.${slug}_canopy_temperature`] : [],
  );
  const rhEntityId = resolveSibling(
    ["canopy_humidity"],
    slug ? [`sensor.${slug}_canopy_humidity`] : [],
  );
  const vpdEntityId = resolveSibling(["leaf_vpd"], slug ? [`sensor.${slug}_leaf_vpd`] : []);
  const phaseDayEntityId = resolveSibling(["phase_day"], slug ? [`sensor.${slug}_phase_day`] : []);
  const runDayEntityId = resolveSibling(["run_day"], slug ? [`sensor.${slug}_run_day`] : []);
  const stabilityEntityId = resolveSibling(
    ["stability_score"],
    slug ? [`sensor.${slug}_stability_score`, `sensor.${slug}_climate_stability_score`] : [],
  );
  const maintenancePauseEntityId = resolveSibling(
    ["maintenance_pause"],
    slug ? [`button.${slug}_maintenance_pause_30_min`, `button.${slug}_maintenance_pause`] : [],
  );
  const resumeAutopilotEntityId = resolveSibling(
    ["resume_autopilot"],
    slug ? [`button.${slug}_resume_autopilot`] : [],
  );
  const inspectionLightEntityId = resolveSibling(
    ["inspection_light"],
    slug ? [`button.${slug}_inspection_light_10_min`, `button.${slug}_inspection_light`] : [],
  );
  const fireShutdownEntityId = resolveSibling(
    ["fire_shutdown"],
    slug
      ? [`binary_sensor.${slug}_emergency_fire_shutdown`, `binary_sensor.${slug}_fire_shutdown`]
      : [],
  );
  const darkLeakEntityId = resolveSibling(
    ["dark_period_light_leak"],
    slug
      ? [
          `binary_sensor.${slug}_flowering_dark_period_light_leak`,
          `binary_sensor.${slug}_dark_period_light_leak`,
        ]
      : [],
  );

  // 3. Parse live entity states and attributes safely.
  const statusStateObj = ownGet(states, controllerStatusEntityId);
  const statusAttrs = statusStateObj?.attributes;
  const controllerStatusRaw = _cleanState(statusStateObj);
  const controllerStatus = controllerStatusRaw ? controllerStatusRaw.toLowerCase() : null;

  const operatingMode =
    _parseOperatingMode(ownGet(states, operatingModeEntityId)?.state) ??
    _parseOperatingMode(statusAttrs?.operating_mode);

  const selectPhaseRaw = _cleanState(ownGet(states, growthPhaseEntityId));
  const selectPhaseLower = selectPhaseRaw ? selectPhaseRaw.toLowerCase() : null;
  const statusActivePhaseRaw =
    typeof statusAttrs?.active_phase === "string" ? statusAttrs.active_phase.trim() : "";
  const statusActivePhase =
    statusActivePhaseRaw && !_UNAVAILABLE_STATES.has(statusActivePhaseRaw.toLowerCase())
      ? statusActivePhaseRaw.toLowerCase()
      : null;
  const phase = selectPhaseLower?.startsWith("recipe:")
    ? (statusActivePhase ?? selectPhaseLower)
    : (selectPhaseLower ?? (growthPhaseEntityId === null ? statusActivePhase : null));

  const fireState = _cleanState(ownGet(states, fireShutdownEntityId));
  const isFireShutdown =
    fireState?.toLowerCase() === "on" || controllerStatus === "emergency_fire_shutdown";

  const isEmergencyLockout =
    isFireShutdown ||
    controllerStatus === "emergency_thermal_cutoff" ||
    controllerStatus === "emergency_leak_lockout";

  const isPausedMaintenance =
    controllerStatus === "paused_tending" ||
    controllerStatus === "paused_maintenance" ||
    statusAttrs?.maintenance_pause_active === true;

  const isAdvisorMode = operatingMode === "advisor" || controllerStatus === "advisor_observing";
  const isStandbyMode = operatingMode === "standby" || controllerStatus === "standby";

  const isInspectionLightActive =
    statusAttrs?.inspection_light_active === true || controllerStatus === "inspection_light";

  const excludedActuatorsCount = _parseFiniteNumber(statusAttrs?.excluded_actuators_count);
  const hasResumableState =
    isPausedMaintenance ||
    isInspectionLightActive ||
    statusAttrs?.manual_override_active === true ||
    (excludedActuatorsCount !== null && excludedActuatorsCount > 0);

  const darkLeakState = _cleanState(ownGet(states, darkLeakEntityId));
  const darkLeakActive = darkLeakState?.toLowerCase() === "on";
  const isFloweringDarkGuard =
    typeof statusAttrs?.dark_period_light_leak_guard === "boolean"
      ? (statusAttrs.dark_period_light_leak_guard && statusAttrs?.is_lights_on === false) ||
        darkLeakActive
      : darkLeakActive ||
        (statusAttrs?.is_lights_on === false && phase !== null && _FLOWERING_PHASES.has(phase));

  const inspectionStateObj = ownGet(states, inspectionLightEntityId);
  const inspectionCleanState = _cleanState(inspectionStateObj);
  const inspectionIsNeverPressedButton =
    typeof inspectionStateObj?.state === "string" &&
    inspectionStateObj.state.trim().toLowerCase() === "unknown";
  const hasInspectionLight =
    inspectionLightEntityId !== null &&
    inspectionStateObj !== undefined &&
    (inspectionCleanState !== null || inspectionIsNeverPressedButton);

  const targetStateObj = ownGet(states, targetEntityId);
  const targetIsClimate =
    targetEntityId?.startsWith("climate.") === true && (allowSlugFallback || isGrowboxDevice);
  const tempStateObj = ownGet(states, tempEntityId);
  const rhStateObj = ownGet(states, rhEntityId);

  const tempC =
    _parseFiniteNumber(tempStateObj?.state) ??
    (targetIsClimate ? _parseFiniteNumber(targetStateObj?.attributes?.current_temperature) : null);

  const rawUnit = tempStateObj?.attributes?.unit_of_measurement;
  const tempUnit = typeof rawUnit === "string" && rawUnit.trim() ? rawUnit.trim() : "°C";

  const rhPct =
    _parseFiniteNumber(rhStateObj?.state) ??
    (targetIsClimate ? _parseFiniteNumber(targetStateObj?.attributes?.current_humidity) : null);

  const leafVpdKpa = _parseFiniteNumber(ownGet(states, vpdEntityId)?.state);
  const phaseDayRaw = _parseFiniteNumber(ownGet(states, phaseDayEntityId)?.state);
  const runDayRaw = _parseFiniteNumber(ownGet(states, runDayEntityId)?.state);
  const stabilityPct = _parseFiniteNumber(ownGet(states, stabilityEntityId)?.state);

  return Object.freeze({
    targetEntityId,
    operatingModeEntityId,
    growthPhaseEntityId,
    controllerStatusEntityId,
    maintenancePauseEntityId,
    resumeAutopilotEntityId,
    inspectionLightEntityId,
    operatingMode,
    controllerStatus,
    isPausedMaintenance,
    isFireShutdown,
    isEmergencyLockout,
    isFloweringDarkGuard,
    isAdvisorMode,
    isStandbyMode,
    isInspectionLightActive,
    hasResumableState,
    hasInspectionLight,
    tempC,
    tempUnit,
    rhPct,
    leafVpdKpa,
    phase,
    phaseDay: phaseDayRaw !== null ? Math.max(0, Math.round(phaseDayRaw)) : null,
    runDay: runDayRaw !== null ? Math.max(0, Math.round(runDayRaw)) : null,
    stabilityPct,
  });
}
