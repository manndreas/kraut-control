/**
 * Typed Home Assistant service action helpers for `custom:kraut-control-journal-card`.
 */

import type { HomeAssistant } from "../../types.ts";
import { callHaService } from "../shared.ts";
import {
  type EntryEditDraft,
  type PhotoAttachMode,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
} from "./formatters.ts";
import { datetimeLocalToIso } from "./timeline.ts";

async function callKrautServiceWithResponse(
  hass: HomeAssistant,
  service: string,
  entityId: string,
  serviceData: Record<string, unknown>,
): Promise<Record<string, unknown> | undefined> {
  return (await hass.callWS({
    type: "call_service",
    domain: "kraut_control",
    service,
    target: { entity_id: entityId },
    service_data: serviceData,
    return_response: true,
  })) as Record<string, unknown> | undefined;
}

function parseClampedNumber(
  raw: string,
  opts: { min: number; max: number; integer?: boolean },
): number {
  // Accept European decimal commas (e.g. "120,5"); blank/invalid inputs clear to 0.
  const cleaned = raw.trim().replace(",", ".");
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed)) return 0;
  const normalized = opts.integer ? Math.round(parsed) : parsed;
  return Math.min(opts.max, Math.max(opts.min, normalized));
}

export async function saveRunMetadataService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  draft: RunMetadataDraft,
): Promise<void> {
  const rawHarvestDay = draft.expectedHarvestDay.trim();
  const harvestDay = rawHarvestDay
    ? parseClampedNumber(rawHarvestDay, { min: 21, max: 240, integer: true })
    : 0;
  await callHaService(
    hass,
    "kraut_control",
    "update_run_metadata",
    {
      run_id: runId,
      run_name: draft.runName.trim(),
      cultivar: draft.cultivar.trim(),
      breeder: draft.breeder.trim(),
      genetics_type: draft.geneticsType || "photoperiod",
      substrate_note: draft.substrateNote.trim(),
      plant_count: parseClampedNumber(draft.plantCount, { min: 0, max: 500, integer: true }),
      dry_yield_grams: parseClampedNumber(draft.dryYieldGrams, { min: 0, max: 10_000 }),
      expected_harvest_day: harvestDay,
      harvest_slot_preference:
        draft.harvestSlotPreference === "end_of_dark_period" ? "end_of_dark_period" : "any_time",
    },
    { entity_id: entityId },
  );
}

export async function addJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  opts: {
    runId: string;
    isArchivedRun: boolean;
    text: string;
    body?: string;
    tags: readonly string[];
    starred?: boolean;
    noteTimestamp: string;
    photoMode: PhotoAttachMode;
    snapshotPaths?: readonly string[];
    trichomeReading?: { clear: number; cloudy: number; amber: number } | null;
  },
): Promise<{ snapshotStatus: string; isoTimestamp: string | null }> {
  const isoTs = datetimeLocalToIso(opts.noteTimestamp);
  const linkedPaths = (opts.snapshotPaths || []).map((p) => p.trim()).filter(Boolean);
  // Never attach live camera snapshots to backdated or archived entries; omit run_id for
  // active runs so the backend resolves the current run automatically.
  const isBackdatedOrArchived = opts.isArchivedRun || Boolean(isoTs);
  const hasExplicitPhotos = linkedPaths.length > 0;
  const serviceData: Record<string, unknown> = {
    text: opts.text,
    tags: [...opts.tags],
    attach_snapshot: !isBackdatedOrArchived && !hasExplicitPhotos && opts.photoMode === "capture",
    use_latest_snapshot:
      !isBackdatedOrArchived && !hasExplicitPhotos && opts.photoMode === "latest",
  };
  if (opts.body?.trim()) {
    serviceData.body = opts.body.trim();
  }
  if (opts.starred) {
    serviceData.starred = true;
  }
  if (opts.trichomeReading) {
    serviceData.trichome_clear_pct = opts.trichomeReading.clear;
    serviceData.trichome_cloudy_pct = opts.trichomeReading.cloudy;
    serviceData.trichome_amber_pct = opts.trichomeReading.amber;
  }
  if (hasExplicitPhotos) {
    serviceData.snapshot_paths = linkedPaths;
  }
  if (isoTs) {
    serviceData.timestamp = isoTs;
  }
  if (opts.isArchivedRun) {
    serviceData.run_id = opts.runId;
  }
  const resp = await callKrautServiceWithResponse(hass, "add_journal_entry", entityId, serviceData);
  // HA WS call_service wraps return_response payloads under `.response`; mocks may return flat.
  const inner = (resp?.response ?? resp ?? {}) as Record<string, unknown>;
  const entryObj = (inner.entry ?? {}) as Record<string, unknown>;
  return {
    snapshotStatus: String(entryObj.snapshot_status || ""),
    isoTimestamp: isoTs,
  };
}

export async function updateJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  draft: EntryEditDraft,
  trimmedText: string,
): Promise<void> {
  const serviceData: Record<string, unknown> = {
    entry_id: draft.entryId,
    run_id: runId,
    text: trimmedText,
    body: draft.body.trim() ? draft.body.trim() : null,
    tags: [...draft.tags],
    snapshot_paths: [...draft.snapshotPaths],
  };
  const tlMap: Record<string, boolean> = {};
  for (const fp of draft.snapshotPaths) {
    if (fp in draft.mediaTimelapseExclusions) {
      tlMap[fp] = Boolean(draft.mediaTimelapseExclusions[fp]);
    }
  }
  if (Object.keys(tlMap).length > 0) {
    serviceData.media_exclude_from_timelapse = tlMap;
  }
  if (draft.showTrichomes || draft.hadTrichomeReading) {
    const parsedTri = parseOptionalTrichomeDraft(
      draft.trichomeClear,
      draft.trichomeCloudy,
      draft.trichomeAmber,
    );
    if (parsedTri.provided && parsedTri.valid) {
      serviceData.trichome_clear_pct = parsedTri.clear;
      serviceData.trichome_cloudy_pct = parsedTri.cloudy;
      serviceData.trichome_amber_pct = parsedTri.amber;
    } else if (!parsedTri.provided && draft.hadTrichomeReading) {
      serviceData.trichome_clear_pct = null;
      serviceData.trichome_cloudy_pct = null;
      serviceData.trichome_amber_pct = null;
    }
  }
  if (draft.timestampLocal !== draft.initialTimestampLocal) {
    const isoTs = datetimeLocalToIso(draft.timestampLocal);
    if (isoTs) {
      serviceData.timestamp = isoTs;
    }
  }
  await callHaService(hass, "kraut_control", "update_journal_entry", serviceData, {
    entity_id: entityId,
  });
}

export async function patchJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  entryId: string,
  patch: {
    text?: string;
    starred?: boolean;
    snapshotPaths?: readonly string[];
    mediaExcludeFromTimelapse?: Readonly<Record<string, boolean>>;
  },
): Promise<void> {
  const data: Record<string, unknown> = {
    entry_id: entryId,
    run_id: runId,
  };
  if (patch.text !== undefined) {
    data.text = patch.text;
  }
  if (patch.starred !== undefined) {
    data.starred = patch.starred;
  }
  if (patch.snapshotPaths !== undefined) {
    data.snapshot_paths = [...patch.snapshotPaths];
  }
  if (patch.mediaExcludeFromTimelapse !== undefined) {
    data.media_exclude_from_timelapse = { ...patch.mediaExcludeFromTimelapse };
  }
  await callHaService(hass, "kraut_control", "update_journal_entry", data, {
    entity_id: entityId,
  });
}

export async function deleteJournalEntryService(
  hass: HomeAssistant,
  entityId: string,
  runId: string,
  entryId: string,
): Promise<void> {
  await callHaService(
    hass,
    "kraut_control",
    "delete_journal_entry",
    {
      entry_id: entryId,
      run_id: runId,
    },
    { entity_id: entityId },
  );
}

export async function captureSnapshotService(
  hass: HomeAssistant,
  entityId: string,
  cameraEntityId?: string | null,
): Promise<void> {
  // Invariant #4: manual UI captures must never bypass the flowering dark-period guard.
  const data: Record<string, unknown> = { allow_dark: false };
  if (cameraEntityId?.trim()) {
    data.camera_entity_id = cameraEntityId.trim();
  }
  await callHaService(hass, "kraut_control", "capture_snapshot", data, { entity_id: entityId });
}
