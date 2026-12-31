/**
 * Pure state, config normalization, dark-period block resolution, watch-key
 * computation, and lightbox/compare payload helpers for `custom:kraut-control-camera-card`.
 */

import type { CameraCardI18nKey } from "../../generated/i18n/camera_card.ts";
import { cleanString, isPlainRecord } from "../../shared/guards.ts";
import type {
  CameraCaptureBlockReason,
  CameraCardCameraItem,
  CameraCardSnapshotItem,
  CameraOverviewPayload,
  HomeAssistant,
} from "../../types.ts";
import {
  type CameraCardConfig,
  type CameraLightboxState,
  formatJournalTimestamp,
  formatSnapshotClimate,
  lookupCameraEntityState,
} from "./helpers.ts";

export const DEFAULT_MAX_SNAPSHOTS = 500;
export const DEFAULT_COMPARE_DAYS_APART = 7;

// Match ASCII HA `camera.<object_id>` without `/u` so non-ASCII case folds cannot pass.
export const CAMERA_ENTITY_RE = /^camera\.[a-z0-9_]+$/i;

export type CameraCardTranslator = (
  key: CameraCardI18nKey,
  params?: Readonly<Record<string, string | number>>,
) => string;

export interface EffectiveBlockState {
  readonly rawForGuard: CameraCaptureBlockReason | null | undefined;
  readonly normalized: string;
  readonly isFlowering: boolean;
}

export interface CompareLightboxEntry {
  readonly side: "earlier" | "latest";
  readonly snap: CameraCardSnapshotItem;
  readonly caption: string;
  readonly path: string;
}

/** Return a non-blank raw media path string without altering leading/trailing characters, or `null`. */
export function rawMediaPath(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw : null;
}

/** Round a finite number to a positive integer (`>= 1`), or return `null`. */
export function normalizePositiveInt(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 1 ? rounded : null;
}

/** Round a finite number to a non-negative integer (`>= 0`), defaulting invalid inputs to `0`. */
export function normalizeNonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.round(value));
}

/** Normalize raw Lovelace card config into a clean `CameraCardConfig` object. */
export function normalizeCameraConfig(raw: unknown): CameraCardConfig {
  if (!isPlainRecord(raw)) {
    return {};
  }
  const next: CameraCardConfig = {};
  if (Object.hasOwn(raw, "type")) {
    const type = cleanString(raw.type);
    if (type) next.type = type;
  }
  if (Object.hasOwn(raw, "growbox")) {
    const growbox = cleanString(raw.growbox);
    if (growbox) next.growbox = growbox;
  }
  if (Object.hasOwn(raw, "entity")) {
    const entity = cleanString(raw.entity);
    if (entity) next.entity = entity;
  }
  if (Object.hasOwn(raw, "language")) {
    const language = cleanString(raw.language);
    if (language) next.language = language;
  }
  if (Object.hasOwn(raw, "show_header") && typeof raw.show_header === "boolean") {
    next.show_header = raw.show_header;
  }
  if (Object.hasOwn(raw, "journal_path") && raw.journal_path !== undefined) {
    next.journal_path = typeof raw.journal_path === "string" ? raw.journal_path.trim() : null;
  }
  if (Object.hasOwn(raw, "field_guide_path") && raw.field_guide_path !== undefined) {
    next.field_guide_path =
      typeof raw.field_guide_path === "string" ? raw.field_guide_path.trim() : null;
  }
  return next;
}

/** Read an own attribute value without inheriting `Object.prototype` properties. */
export function readOwnAttr(
  attrs: Readonly<Record<string, unknown>> | null | undefined,
  key: string,
): unknown {
  return attrs && typeof attrs === "object" && Object.hasOwn(attrs, key) ? attrs[key] : undefined;
}

/** Collect valid snapshot records from a possibly sparse/untrusted payload array. */
export function collectSnapshots(
  snapshots: readonly CameraCardSnapshotItem[] | null | undefined,
): CameraCardSnapshotItem[] {
  if (!Array.isArray(snapshots)) return [];
  const items: CameraCardSnapshotItem[] = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    if (isPlainRecord(snap as unknown)) {
      items.push(snap);
    }
  }
  return items;
}

/** Collect valid camera items with non-empty `entity_id` from a payload array. */
export function collectCameras(
  cameras: readonly CameraCardCameraItem[] | null | undefined,
): CameraCardCameraItem[] {
  if (!Array.isArray(cameras)) return [];
  const items: CameraCardCameraItem[] = [];
  for (let i = 0; i < cameras.length; i += 1) {
    const cam = cameras[i];
    if (isPlainRecord(cam as unknown) && cleanString(cam.entity_id)) {
      items.push(cam);
    }
  }
  return items;
}

/** Resolve the preferred timelapse media path for a camera item. */
export function resolveTimelapseUrl(cam: CameraCardCameraItem): string | null {
  return rawMediaPath(cam.timelapse_url) ?? rawMediaPath(cam.timelapse_generate_url);
}

/**
 * Resolve effective dark-period protection aligned strictly with `render_stage.ts` & `helpers.ts`.
 *
 * Invariant #4: fails closed on unknown/non-string block reasons and whenever
 * `dark_period_light_leak_guard && is_lights_on === false`, preventing live opt-in,
 * proxy polling, snapshot capture, or native fullscreen `more-info` streams.
 */
export function resolveEffectiveBlockReason(
  data: Pick<
    CameraOverviewPayload,
    "capture_block_reason" | "dark_period_light_leak_guard" | "is_lights_on"
  >,
): EffectiveBlockState {
  const raw = data.capture_block_reason;
  const guardActive = data.dark_period_light_leak_guard === true;
  const floweringDarkActive = guardActive && data.is_lights_on === false;

  if (raw != null && typeof raw !== "string") {
    return {
      rawForGuard: raw,
      normalized: floweringDarkActive ? "dark_period_flowering" : "",
      isFlowering: guardActive,
    };
  }

  const trimmed = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!trimmed) {
    return floweringDarkActive
      ? {
          rawForGuard: "dark_period_flowering",
          normalized: "dark_period_flowering",
          isFlowering: true,
        }
      : { rawForGuard: null, normalized: "", isFlowering: false };
  }

  // Invariant #4: never permit dark-period opt-in while the flowering light-leak guard is active.
  if (trimmed === "dark_period_flowering" || (guardActive && trimmed === "dark_period")) {
    return {
      rawForGuard: "dark_period_flowering",
      normalized: "dark_period_flowering",
      isFlowering: true,
    };
  }

  return {
    rawForGuard: trimmed as CameraCaptureBlockReason,
    normalized: trimmed,
    isFlowering: guardActive,
  };
}

/** Build a local camera-entity watch key tracking availability and active `entity_picture` token. */
export function computeCameraWatchKey(
  hass: HomeAssistant | null | undefined,
  data: CameraOverviewPayload | null | undefined,
  activeCam: CameraCardCameraItem | null,
): string {
  if (!hass?.states || !data?.found || !activeCam) return "";
  const parts: string[] = [];
  for (const cam of collectCameras(data.cameras)) {
    const st = lookupCameraEntityState(hass.states, cam.entity_id);
    const stateText = typeof st?.state === "string" ? st.state : "";
    const rawPic =
      cam.entity_id === activeCam.entity_id ? readOwnAttr(st?.attributes, "entity_picture") : null;
    const pic = typeof rawPic === "string" ? rawPic : "";
    parts.push(`${cam.entity_id}:${stateText}:${pic}`);
  }
  return parts.join("|");
}

/** Build the card-level watch key tracking language, status/lights/mode, and phase changes. */
export function computeCardWatchKey(
  hass: HomeAssistant | null | undefined,
  data: CameraOverviewPayload | null | undefined,
  lang: string,
): string {
  if (!hass?.states || !data?.found) return lang;
  const parts = [lang];
  const statusId = cleanString(data.status_entity_id);
  if (statusId) {
    const st = lookupCameraEntityState(hass.states, statusId);
    const stateText = typeof st?.state === "string" ? st.state : "";
    parts.push(
      stateText,
      String(readOwnAttr(st?.attributes, "is_lights_on") ?? ""),
      String(readOwnAttr(st?.attributes, "operating_mode") ?? ""),
    );
  }
  const phaseId = cleanString(data.phase_entity_id);
  if (phaseId) {
    const st = lookupCameraEntityState(hass.states, phaseId);
    parts.push(typeof st?.state === "string" ? st.state : "");
  }
  return parts.join("|");
}

/** Format a localized lightbox title for a camera snapshot. */
export function formatSnapshotTitle(snap: CameraCardSnapshotItem, t: CameraCardTranslator): string {
  const phaseText = cleanString(snap.phase_label) || cleanString(snap.phase);
  const runDay = normalizePositiveInt(snap.run_day);
  if (runDay !== null) {
    return phaseText
      ? t("day_phase", { day: runDay, phase: phaseText })
      : t("day_short", { day: runDay });
  }
  return phaseText || t("heading");
}

/** Format a localized timestamp + climate subtitle for a camera snapshot. */
export function formatSnapshotSubtitle(snap: CameraCardSnapshotItem, lang: string): string {
  const climate = formatSnapshotClimate(snap, lang);
  const capturedAt = cleanString(snap.captured_at);
  const ts = capturedAt ? formatJournalTimestamp(capturedAt, lang) : "";
  return [ts, climate].filter(Boolean).join(" · ");
}

/** Build title, pacing subtitle, and optional camera label metadata for timelapse lightbox state. */
export function buildTimelapseMeta(
  cam: CameraCardCameraItem,
  t: CameraCardTranslator,
): { title: string; subtitle: string; cameraLabel: string | null } {
  const camLabel = cleanString(cam.label);
  return {
    title: camLabel ? `${t("timelapse_title")} · ${camLabel}` : t("timelapse_title"),
    subtitle: t("timelapse_pacing_subtitle", {
      count: normalizeNonNegInt(cam.snapshot_count),
    }),
    cameraLabel: camLabel || null,
  };
}

/** Build ordered Earlier/Latest compare lightbox entries for `cam`. */
export function collectCompareEntries(
  cam: CameraCardCameraItem,
  t: CameraCardTranslator,
): CompareLightboxEntry[] {
  const daysApart = normalizePositiveInt(cam.compare_days_apart) ?? DEFAULT_COMPARE_DAYS_APART;
  const entries: CompareLightboxEntry[] = [];
  const earlier = isPlainRecord(cam.compare_snapshot) ? cam.compare_snapshot : null;
  const earlierPath = rawMediaPath(earlier?.image_url);
  if (earlier && earlierPath) {
    const earlierDay = normalizePositiveInt(earlier.run_day) ?? 1;
    entries.push({
      side: "earlier",
      snap: earlier,
      caption: t("compare_earlier", { days: daysApart, day: earlierDay }),
      path: earlierPath,
    });
  }
  const latest = collectSnapshots(cam.recent_snapshots)[0] ?? null;
  const latestPath = rawMediaPath(latest?.image_url);
  if (latest && latestPath) {
    const latestDay = normalizePositiveInt(latest.run_day) ?? 1;
    entries.push({
      side: "latest",
      snap: latest,
      caption: t("compare_latest", { day: latestDay }),
      path: latestPath,
    });
  }
  return entries;
}

/** Build a strip snapshot lightbox state payload, or `null` if the snapshot has no image URL. */
export function buildSnapshotLightboxState(
  snap: CameraCardSnapshotItem,
  index: number,
  lang: string,
  t: CameraCardTranslator,
): CameraLightboxState | null {
  const imgUrl = rawMediaPath(snap.image_url);
  if (!imgUrl) return null;
  return {
    kind: "snapshot",
    source: "strip",
    compareSide: null,
    path: imgUrl,
    entryId: cleanString(snap.entry_id) || null,
    filePath: cleanString(snap.file_path) || null,
    title: formatSnapshotTitle(snap, t),
    subtitle: formatSnapshotSubtitle(snap, lang),
    snapshotIndex: index,
    starred: snap.starred === true,
    note: cleanString(snap.note) || null,
    cameraLabel: cleanString(snap.camera_label) || null,
  };
}

/** Build a compare-mode lightbox state + sibling preload paths, or `null` when unavailable. */
export function buildCompareLightboxSelection(
  cam: CameraCardCameraItem,
  preferredSide: "earlier" | "latest" | undefined,
  lang: string,
  t: CameraCardTranslator,
): { state: CameraLightboxState; siblingPaths: string[] } | null {
  const entries = collectCompareEntries(cam, t);
  if (entries.length === 0) return null;
  const matchedIdx = preferredSide ? entries.findIndex((entry) => entry.side === preferredSide) : 0;
  const index = Math.max(matchedIdx, 0);
  const entry = entries[index];
  return {
    state: {
      kind: "snapshot",
      source: "compare",
      compareSide: entry.side,
      path: entry.path,
      entryId: cleanString(entry.snap.entry_id) || null,
      filePath: cleanString(entry.snap.file_path) || null,
      title: entry.caption,
      subtitle: formatSnapshotSubtitle(entry.snap, lang),
      snapshotIndex: index,
      starred: entry.snap.starred === true,
      note: cleanString(entry.snap.note) || null,
      cameraLabel: cleanString(entry.snap.camera_label) || null,
    },
    siblingPaths: entries
      .filter((sibling) => sibling.path !== entry.path)
      .map((sibling) => sibling.path),
  };
}

/** Build a timelapse lightbox state payload, or `null` when the camera has no timelapse URL. */
export function buildTimelapseLightboxState(
  cam: CameraCardCameraItem,
  t: CameraCardTranslator,
): CameraLightboxState | null {
  const url = resolveTimelapseUrl(cam);
  if (!url) return null;
  return {
    kind: "timelapse",
    source: undefined,
    compareSide: null,
    path: url,
    entryId: null,
    filePath: null,
    ...buildTimelapseMeta(cam, t),
    snapshotIndex: null,
    starred: false,
    note: null,
  };
}

export type SyncedLightboxOutcome =
  | { readonly action: "close" }
  | {
      readonly action: "update";
      readonly next: CameraLightboxState;
      readonly enqueuePath: string | null;
      readonly forceRefresh?: boolean;
    };

/** Reconcile an open lightbox against an incoming camera payload update. */
export function resolveSyncedLightboxState(
  lb: CameraLightboxState,
  cam: CameraCardCameraItem | null,
  payload: CameraOverviewPayload,
  lang: string,
  t: CameraCardTranslator,
): SyncedLightboxOutcome {
  if (!payload.found || !cam) {
    return { action: "close" };
  }
  if (lb.kind === "timelapse") {
    const url = resolveTimelapseUrl(cam);
    if (!url) return { action: "close" };
    return {
      action: "update",
      next: { ...lb, path: url, ...buildTimelapseMeta(cam, t) },
      enqueuePath: url !== lb.path ? url : null,
      forceRefresh: true,
    };
  }
  if (lb.source === "compare") {
    if (!isPlainRecord(cam.compare_snapshot)) {
      return { action: "close" };
    }
    const entries = collectCompareEntries(cam, t);
    if (entries.length === 0) {
      return { action: "close" };
    }
    const lbFilePath = cleanString(lb.filePath);
    let idx = lb.compareSide ? entries.findIndex((entry) => entry.side === lb.compareSide) : -1;
    if (idx === -1 && lbFilePath) {
      idx = entries.findIndex((entry) => cleanString(entry.snap.file_path) === lbFilePath);
    }
    if (idx === -1) {
      idx = entries.findIndex((entry) => cleanString(entry.path) === cleanString(lb.path));
    }
    if (idx === -1) {
      idx = 0;
    }
    const activeEntry = entries[idx];
    return {
      action: "update",
      next: {
        ...lb,
        source: "compare",
        compareSide: activeEntry.side,
        path: activeEntry.path,
        entryId: cleanString(activeEntry.snap.entry_id) || null,
        filePath: cleanString(activeEntry.snap.file_path) || null,
        title: activeEntry.caption,
        subtitle: formatSnapshotSubtitle(activeEntry.snap, lang),
        snapshotIndex: idx,
        starred: activeEntry.snap.starred === true,
        note: cleanString(activeEntry.snap.note) || null,
        cameraLabel: cleanString(activeEntry.snap.camera_label) || null,
      },
      enqueuePath: activeEntry.path !== lb.path ? activeEntry.path : null,
    };
  }
  const snaps = collectSnapshots(cam.recent_snapshots);
  const lbFilePath = cleanString(lb.filePath);
  const idx = lbFilePath
    ? snaps.findIndex((s) => cleanString(s.file_path) === lbFilePath)
    : snaps.findIndex((s) => cleanString(s.image_url) === cleanString(lb.path));
  if (idx === -1) {
    return { action: "close" };
  }
  const snap = snaps[idx];
  const snapUrl = rawMediaPath(snap.image_url);
  if (!snapUrl) {
    return { action: "close" };
  }
  return {
    action: "update",
    next: {
      ...lb,
      path: snapUrl,
      entryId: cleanString(snap.entry_id) || null,
      filePath: cleanString(snap.file_path) || null,
      title: formatSnapshotTitle(snap, t),
      subtitle: formatSnapshotSubtitle(snap, lang),
      snapshotIndex: idx,
      starred: snap.starred === true,
      note: cleanString(snap.note) || null,
      cameraLabel: cleanString(snap.camera_label) || null,
    },
    enqueuePath: snapUrl !== lb.path ? snapUrl : null,
  };
}
