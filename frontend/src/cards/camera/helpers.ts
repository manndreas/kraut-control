/**
 * Pure state, guard, URL, and formatting helpers for `custom:kraut-control-camera-card`.
 */

import { resolveCameraPreviewUrl } from "../../shared/camera.ts";
import { formatClimateContext, formatJournalTimestamp } from "../../shared/format.ts";
import { lookupOwnState } from "../../shared/guards.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  HassEntityState,
  HomeAssistant,
} from "../../types.ts";

export { formatJournalTimestamp, resolveCameraPreviewUrl };

export interface CameraCardConfig {
  type?: string;
  growbox?: string;
  entity?: string;
  journal_path?: string | null;
  field_guide_path?: string | null;
  show_header?: boolean;
  language?: string;
}

export interface CameraLightboxState {
  kind: "snapshot" | "timelapse";
  source?: "strip" | "compare";
  compareSide?: "earlier" | "latest" | null;
  path: string;
  entryId: string | null;
  filePath: string | null;
  title: string;
  subtitle: string;
  snapshotIndex: number | null;
  starred: boolean;
  note: string | null;
  cameraLabel: string | null;
}

export const SNAPSHOT_COOLDOWN_SECONDS = 5;

// Match ASCII HA `camera.<object_id>` without `/u` so non-ASCII case folds (e.g. Kelvin sign) cannot pass.
const _POLLABLE_CAMERA_ENTITY_RE = /^camera\.[a-z0-9_]+$/i;

function _normalizeEntityId(raw: string | null | undefined): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

/** Prototype-safe entity state lookup with trimmed lowercase fallback. */
export function lookupCameraEntityState(
  states: HomeAssistant["states"] | null | undefined,
  entityId: string,
): HassEntityState | undefined {
  if (!states || typeof states !== "object") return undefined;
  if (Object.hasOwn(states, entityId)) {
    const direct = states[entityId];
    if (direct != null) return direct;
  }
  const normalizedId = _normalizeEntityId(entityId);
  return normalizedId !== entityId ? lookupOwnState(states, normalizedId) : undefined;
}

/**
 * Determine whether live camera preview/streaming may run right now.
 *
 * Flowering dark-period guard (Invariant #4) and any unrecognized block reason
 * fail closed so live streams or camera proxy polls never trigger auto-IR LEDs
 * during protected nights; only non-flowering `"dark_period"` allows opt-in.
 */
export function canLiveViewNow(
  captureBlockReason: CameraCaptureBlockReason | null | undefined,
  allowDarkLiveOptIn: boolean,
): boolean {
  if (captureBlockReason == null) return true;
  if (typeof captureBlockReason !== "string") return false;
  const reason = captureBlockReason.trim().toLowerCase();
  if (!reason) return true;
  if (reason === "dark_period") return allowDarkLiveOptIn === true;
  return false;
}

/** Return true when periodic proxy frame polling should run for the active camera. */
export function shouldPollCameraCard(
  cameraEntityId: string | null | undefined,
  canLive: boolean,
  isHidden: boolean,
  useNativeStream: boolean,
): boolean {
  if (
    canLive !== true ||
    isHidden !== false ||
    useNativeStream !== false ||
    typeof cameraEntityId !== "string"
  ) {
    return false;
  }
  return _POLLABLE_CAMERA_ENTITY_RE.test(cameraEntityId.trim());
}

/** Resolve the currently selected camera item, falling back to the primary (first) camera. */
export function resolveActiveCamera(
  cameras: readonly CameraCardCameraItem[] | null | undefined,
  selectedEntityId?: string | null,
): CameraCardCameraItem | null {
  if (!Array.isArray(cameras) || cameras.length === 0) return null;
  const targetId = _normalizeEntityId(selectedEntityId);
  if (targetId) {
    const matched = cameras.find((cam) => _normalizeEntityId(cam?.entity_id) === targetId);
    if (matched) return matched;
  }
  return cameras.find((cam) => Boolean(cam)) ?? null;
}

/** Format compact climate context for a snapshot (`24.5 °C · 58% · 1.15 kPa`). */
export function formatSnapshotClimate(
  snap:
    | Pick<CameraCardSnapshotItem, "canopy_temp_c" | "canopy_rh_pct" | "leaf_vpd_kpa">
    | null
    | undefined,
  lang?: string | null,
): string {
  if (!snap) return "";
  return formatClimateContext(snap, lang, "");
}

/** Check whether an entity state object represents an available camera/image entity. */
export function isCameraStateAvailable(stateObj: HassEntityState | null | undefined): boolean {
  if (!stateObj || typeof stateObj.state !== "string") return false;
  const state = stateObj.state.trim().toLowerCase();
  return Boolean(state) && state !== "unavailable" && state !== "unknown";
}

/** Resolve live availability of a camera from HA state (falling back to backend payload). */
export function isCameraAvailable(
  cam: Pick<CameraCardCameraItem, "entity_id" | "is_available"> | null | undefined,
  hass: HomeAssistant | null | undefined,
): boolean {
  if (!cam) return false;
  const normalizedId = _normalizeEntityId(cam.entity_id);
  if (!normalizedId) return false;
  const stateObj = lookupCameraEntityState(hass?.states, cam.entity_id);
  return stateObj != null ? isCameraStateAvailable(stateObj) : cam.is_available === true;
}
