/**
 * Shared camera snapshot URL resolver for Overview and Camera cards.
 */

import type { HassEntityState } from "../types.ts";

/** Build a safe, cache-busted Home Assistant camera snapshot URL from `entity_picture`. */
export function resolveCameraPreviewUrl(
  stateObj: HassEntityState | undefined,
  refreshTick: number,
): string | null {
  if (!stateObj || stateObj.state === "unavailable" || stateObj.state === "unknown") {
    return null;
  }
  const raw = stateObj.attributes?.entity_picture;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed.startsWith("//") ||
    (!trimmed.startsWith("/") && !trimmed.startsWith("https://") && !trimmed.startsWith("http://"))
  ) {
    return null;
  }
  if (refreshTick <= 0) return trimmed;
  const sep = trimmed.includes("?") ? "&" : "?";
  return `${trimmed}${sep}_kc_ts=${refreshTick}`;
}
