/**
 * Pure state, guard, URL, and formatting helpers for `custom:kraut-control-camera-card`.
 */

import { resolveCameraPreviewUrl } from "../../shared/camera.ts";
import { formatDecimal, formatJournalTimestamp, formatPercent } from "../../shared/format.ts";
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
  journal_path?: string;
  show_header?: boolean;
  language?: string;
}

export interface CameraLightboxState {
  kind: "snapshot" | "timelapse";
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

/**
 * Determine whether live camera preview/streaming may run right now.
 *
 * Flowering dark-period guard (Invariant #4) is unconditional so live streams
 * or camera proxy polls never trigger auto-IR LEDs during flowering nights.
 */
export function canLiveViewNow(
  captureBlockReason: CameraCaptureBlockReason | null | undefined,
  allowDarkLiveOptIn: boolean,
): boolean {
  if (!captureBlockReason) return true;
  if (captureBlockReason === "dark_period_flowering") return false;
  return allowDarkLiveOptIn;
}

/** Return true when periodic proxy frame polling should run for the active camera. */
export function shouldPollCameraCard(
  cameraEntityId: string | null | undefined,
  canLive: boolean,
  isHidden: boolean,
  useNativeStream: boolean,
): boolean {
  if (!cameraEntityId || !canLive || isHidden || useNativeStream) return false;
  return !cameraEntityId.startsWith("image.");
}

/** Resolve the currently selected camera item, falling back to the primary (first) camera. */
export function resolveActiveCamera(
  cameras: readonly CameraCardCameraItem[],
  selectedEntityId: string | null,
): CameraCardCameraItem | null {
  if (cameras.length === 0) return null;
  if (selectedEntityId) {
    const matched = cameras.find((cam) => cam.entity_id === selectedEntityId);
    if (matched) return matched;
  }
  return cameras[0] ?? null;
}

/** Format compact climate context for a snapshot (`24.5 °C · 58% · 1.15 kPa`). */
export function formatSnapshotClimate(
  snap: Pick<CameraCardSnapshotItem, "canopy_temp_c" | "canopy_rh_pct" | "leaf_vpd_kpa">,
  lang: string,
): string {
  const parts: string[] = [];
  if (typeof snap.canopy_temp_c === "number" && Number.isFinite(snap.canopy_temp_c)) {
    parts.push(`${formatDecimal(snap.canopy_temp_c, 1, lang)} °C`);
  }
  if (typeof snap.canopy_rh_pct === "number" && Number.isFinite(snap.canopy_rh_pct)) {
    parts.push(formatPercent(Math.round(snap.canopy_rh_pct), 0, lang));
  }
  if (typeof snap.leaf_vpd_kpa === "number" && Number.isFinite(snap.leaf_vpd_kpa)) {
    parts.push(`${formatDecimal(snap.leaf_vpd_kpa, 2, lang)} kPa`);
  }
  return parts.join(" · ");
}

/** Check whether an entity state object represents an available camera/image entity. */
export function isCameraStateAvailable(stateObj: HassEntityState | undefined): boolean {
  if (!stateObj) return false;
  return stateObj.state !== "unavailable" && stateObj.state !== "unknown";
}

/** Resolve live availability of a camera from HA state (falling back to backend payload). */
export function isCameraAvailable(
  cam: Pick<CameraCardCameraItem, "entity_id" | "is_available">,
  hass: HomeAssistant | null | undefined,
): boolean {
  const stateObj = hass?.states?.[cam.entity_id];
  return stateObj ? isCameraStateAvailable(stateObj) : cam.is_available;
}
