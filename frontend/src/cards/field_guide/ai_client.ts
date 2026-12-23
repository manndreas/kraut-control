/**
 * Ephemeral photo upload, stateless `kraut_control.analyze_growbox` conversation,
 * and `kraut_control/save_ai_check_to_journal` WebSocket client for the Field Guide AI tab.
 */

import type {
  AiUploadPhotoPayload,
  HomeAssistant,
  JournalAiMetadata,
  SaveAiCheckJournalPayload,
} from "../../types.ts";
import type { AiAnalysisResult, AiCameraScope, AiPhotoDraft } from "./types.ts";

// Shared deadline covering all sequential photo uploads plus vision-LLM inference latency.
const AI_ANALYSIS_TIMEOUT_MS = 120_000;

export interface AiHistoryTurnPayload {
  role: "user" | "assistant";
  content: string;
}

export class AiAbortError extends Error {
  constructor() {
    super("AI request aborted");
    this.name = "AbortError";
  }
}

export function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

export interface RunAiAnalysisOptions {
  statusEntityId: string;
  focus: string;
  selectedSections: string[] | null;
  availableSections: string[];
  cameraScope?: AiCameraScope;
  cameraCount?: number;
  photos: AiPhotoDraft[];
  history?: AiHistoryTurnPayload[];
  frozenContext?: string | null;
  refreshContext?: boolean;
  timeoutMs?: number;
  timeoutMessage?: string;
  signal?: AbortSignal;
}

export interface SaveAiCheckJournalOptions {
  growbox?: string;
  entityId?: string | null;
  text: string;
  body: string;
  aiMetadata: JournalAiMetadata;
  attachCameraSnapshot?: boolean;
  uploadedPhotos?: AiPhotoDraft[];
}

async function callWithTimeout<T>(
  promise: Promise<T>,
  remainingMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    throw new AiAbortError();
  }
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    throw new Error(timeoutMessage);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), remainingMs);
        if (signal) {
          onAbort = () => reject(new AiAbortError());
          signal.addEventListener("abort", onAbort, { once: true });
        }
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (signal && onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

export async function runGrowboxAiAnalysis(
  hass: HomeAssistant,
  opts: RunAiAnalysisOptions,
): Promise<AiAnalysisResult | null> {
  if (opts.signal?.aborted) {
    throw new AiAbortError();
  }
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : AI_ANALYSIS_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const timeoutSeconds = Math.max(1, Math.round(timeoutMs / 1000));
  const timeoutMsg = opts.timeoutMessage?.trim()
    ? opts.timeoutMessage.replace("{seconds}", String(timeoutSeconds))
    : "AI analysis timed out. Please try again.";

  const uploadedAttachments: Array<{
    media_content_id: string;
    media_content_type: string;
  }> = [];

  for (const photo of opts.photos) {
    if (opts.signal?.aborted) {
      throw new AiAbortError();
    }
    const up = await callWithTimeout(
      hass.callWS<AiUploadPhotoPayload>({
        type: "kraut_control/ai_upload_photo",
        data: photo.base64,
      }),
      deadline - Date.now(),
      timeoutMsg,
      opts.signal,
    );
    if (opts.signal?.aborted) {
      throw new AiAbortError();
    }
    if (up?.media_content_id) {
      uploadedAttachments.push({
        media_content_id: up.media_content_id,
        media_content_type: up.media_content_type || photo.mimeType,
      });
    }
  }

  if (opts.signal?.aborted) {
    throw new AiAbortError();
  }

  const isFollowup = Array.isArray(opts.history) && opts.history.length > 0;
  const svcData: Record<string, unknown> = {};
  if (opts.focus.trim()) {
    svcData.focus = opts.focus.trim();
  }
  const cameraIncluded =
    !isFollowup &&
    opts.availableSections.includes("camera") &&
    (opts.selectedSections === null || opts.selectedSections.includes("camera"));
  // Send canonical include_sections when user customized sources; never include "camera" on follow-ups.
  if (opts.selectedSections !== null) {
    const picked = new Set(opts.selectedSections);
    const selected = opts.availableSections.filter(
      (sec) => picked.has(sec) && (sec !== "camera" || cameraIncluded),
    );
    svcData.include_sections = selected;
  }
  if (cameraIncluded && (opts.cameraCount ?? 0) >= 2 && opts.cameraScope) {
    svcData.camera_scope = opts.cameraScope;
  }
  if (uploadedAttachments.length > 0) {
    svcData.attachments = uploadedAttachments;
  }
  if (isFollowup && opts.history) {
    svcData.history = opts.history;
    if (opts.refreshContext) {
      svcData.refresh_context = true;
    } else if (opts.frozenContext?.trim()) {
      svcData.frozen_context = opts.frozenContext;
    }
  }

  const resp = await callWithTimeout(
    hass.callWS<{ response?: AiAnalysisResult }>({
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: opts.statusEntityId },
      service_data: svcData,
      return_response: true,
    }),
    deadline - Date.now(),
    timeoutMsg,
    opts.signal,
  );
  if (opts.signal?.aborted) {
    throw new AiAbortError();
  }
  return resp?.response ?? null;
}

export async function saveAiCheckToJournal(
  hass: HomeAssistant,
  opts: SaveAiCheckJournalOptions,
): Promise<SaveAiCheckJournalPayload> {
  const msg: Record<string, unknown> = {
    type: "kraut_control/save_ai_check_to_journal",
    text: opts.text.trim(),
    body: opts.body.trim(),
    ai_metadata: opts.aiMetadata,
    attach_camera_snapshot: Boolean(opts.attachCameraSnapshot),
  };
  if (opts.growbox) {
    msg.growbox = opts.growbox;
  }
  if (opts.entityId) {
    msg.entity_id = opts.entityId;
  }
  if (opts.uploadedPhotos && opts.uploadedPhotos.length > 0) {
    msg.uploaded_photos = opts.uploadedPhotos.map((p) => p.base64);
  }
  return hass.callWS<SaveAiCheckJournalPayload>(msg);
}
