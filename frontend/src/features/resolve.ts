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
  /_(?:climate|controller_status|status|operating_mode|growth_phase|canopy_temperature|canopy_humidity|leaf_vpd|phase_day|run_day|stability_score|climate_stability_score|maintenance_pause|resume_autopilot|inspection_light|fire_shutdown|emergency_fire_shutdown|dark_period_light_leak|condensation_risk|device_fault|run_plan)$/;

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
  readonly isFloweringDarkGuard: boolean;
  readonly isAdvisorMode: boolean;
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
    if (states[eid] !== undefined) return eid;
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
  const byKey = new Map<string, string>();
  const targetEntry = targetEntityId ? entities?.[targetEntityId] : undefined;
  const deviceId =
    typeof targetEntry?.device_id === "string" && targetEntry.device_id.trim()
      ? targetEntry.device_id.trim()
      : null;

  if (deviceId && entities) {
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
      if (!byKey.has(key)) {
        const resolvedId =
          typeof entry.entity_id === "string" && entry.entity_id.trim()
            ? entry.entity_id.trim()
            : eid;
        byKey.set(key, resolvedId);
      }
    }
  }

  // 2. Fallback path: derive growbox slug from `targetEntityId` and resolve standard entity IDs.
  const slug = targetEntityId ? _deriveSlugPrefix(targetEntityId) : null;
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
    slug ? [`button.${slug}_maintenance_pause`] : [],
  );
  const resumeAutopilotEntityId = resolveSibling(
    ["resume_autopilot"],
    slug ? [`button.${slug}_resume_autopilot`] : [],
  );
  const inspectionLightEntityId = resolveSibling(
    ["inspection_light"],
    slug ? [`button.${slug}_inspection_light`] : [],
  );
  const fireShutdownEntityId = resolveSibling(
    ["fire_shutdown"],
    slug
      ? [`binary_sensor.${slug}_fire_shutdown`, `binary_sensor.${slug}_emergency_fire_shutdown`]
      : [],
  );
  const darkLeakEntityId = resolveSibling(
    ["dark_period_light_leak"],
    slug ? [`binary_sensor.${slug}_dark_period_light_leak`] : [],
  );

  // 3. Parse live entity states and attributes safely.
  const statusStateObj = controllerStatusEntityId ? states?.[controllerStatusEntityId] : undefined;
  const statusAttrs = statusStateObj?.attributes;
  const controllerStatusRaw = _cleanState(statusStateObj);
  const controllerStatus = controllerStatusRaw ? controllerStatusRaw.toLowerCase() : null;

  const operatingMode =
    _parseOperatingMode(
      operatingModeEntityId ? states?.[operatingModeEntityId]?.state : undefined,
    ) ?? _parseOperatingMode(statusAttrs?.operating_mode);

  const phaseRaw = _cleanState(growthPhaseEntityId ? states?.[growthPhaseEntityId] : undefined);
  const phase = phaseRaw ? phaseRaw.toLowerCase() : null;

  const fireState = _cleanState(fireShutdownEntityId ? states?.[fireShutdownEntityId] : undefined);
  const isFireShutdown =
    fireState?.toLowerCase() === "on" || controllerStatus === "emergency_fire_shutdown";

  const isPausedMaintenance =
    controllerStatus === "paused_tending" ||
    controllerStatus === "paused_maintenance" ||
    statusAttrs?.maintenance_pause_active === true;

  const isAdvisorMode = operatingMode === "advisor" || controllerStatus === "advisor_observing";

  const darkLeakState = _cleanState(darkLeakEntityId ? states?.[darkLeakEntityId] : undefined);
  const isFloweringDarkGuard =
    statusAttrs?.dark_period_light_leak_guard === true ||
    darkLeakState?.toLowerCase() === "on" ||
    (statusAttrs?.is_lights_on === false && phase !== null && _FLOWERING_PHASES.has(phase));

  const inspectionStateObj = inspectionLightEntityId
    ? states?.[inspectionLightEntityId]
    : undefined;
  const hasInspectionLight =
    inspectionLightEntityId !== null &&
    inspectionStateObj !== undefined &&
    inspectionStateObj.state.trim().toLowerCase() !== "unavailable";

  const targetStateObj = targetEntityId ? states?.[targetEntityId] : undefined;
  const targetIsClimate = targetEntityId?.startsWith("climate.") === true;
  const tempStateObj = tempEntityId ? states?.[tempEntityId] : undefined;
  const rhStateObj = rhEntityId ? states?.[rhEntityId] : undefined;

  const tempC =
    _parseFiniteNumber(tempStateObj?.state) ??
    (targetIsClimate ? _parseFiniteNumber(targetStateObj?.attributes?.current_temperature) : null);

  const rawUnit = tempStateObj?.attributes?.unit_of_measurement;
  const tempUnit = typeof rawUnit === "string" && rawUnit.trim() ? rawUnit.trim() : "°C";

  const rhPct =
    _parseFiniteNumber(rhStateObj?.state) ??
    (targetIsClimate ? _parseFiniteNumber(targetStateObj?.attributes?.current_humidity) : null);

  const leafVpdKpa = _parseFiniteNumber(vpdEntityId ? states?.[vpdEntityId]?.state : undefined);
  const phaseDayRaw = _parseFiniteNumber(
    phaseDayEntityId ? states?.[phaseDayEntityId]?.state : undefined,
  );
  const runDayRaw = _parseFiniteNumber(
    runDayEntityId ? states?.[runDayEntityId]?.state : undefined,
  );
  const stabilityPct = _parseFiniteNumber(
    stabilityEntityId ? states?.[stabilityEntityId]?.state : undefined,
  );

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
    isFloweringDarkGuard,
    isAdvisorMode,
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
