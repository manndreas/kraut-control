/**
 * Ephemeral photo upload and `kraut_control.analyze_growbox` WebSocket client
 * for the Field Guide AI Grow Check tab.
 */

import type {
  AiAnalysisResult,
  AiCameraScope,
  AiPhotoDraft,
  AiUploadPhotoPayload,
  HomeAssistant,
} from "../../types.ts";

// Shared deadline covering all sequential photo uploads plus vision-LLM inference latency.
export const AI_ANALYSIS_TIMEOUT_MS = 120_000;

export interface RunAiAnalysisOptions {
  statusEntityId: string;
  focus: string;
  selectedSections: string[] | null;
  availableSections: string[];
  cameraScope?: AiCameraScope;
  cameraCount?: number;
  photos: AiPhotoDraft[];
  timeoutMs?: number;
}

async function callWithTimeout<T>(
  promise: Promise<T>,
  remainingMs: number,
  timeoutMessage: string,
): Promise<T> {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
    throw new Error(timeoutMessage);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), remainingMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function runGrowboxAiAnalysis(
  hass: HomeAssistant,
  opts: RunAiAnalysisOptions,
): Promise<AiAnalysisResult | null> {
  const timeoutMs =
    typeof opts.timeoutMs === "number" && Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : AI_ANALYSIS_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  const timeoutMsg = "AI analysis timed out. Please try again.";

  const uploadedAttachments: Array<{
    media_content_id: string;
    media_content_type: string;
  }> = [];

  for (const photo of opts.photos) {
    const up = await callWithTimeout(
      hass.callWS<AiUploadPhotoPayload>({
        type: "kraut_control/ai_upload_photo",
        data: photo.base64,
      }),
      deadline - Date.now(),
      timeoutMsg,
    );
    if (up?.media_content_id) {
      uploadedAttachments.push({
        media_content_id: up.media_content_id,
        media_content_type: up.media_content_type || photo.mimeType,
      });
    }
  }

  const svcData: Record<string, unknown> = {};
  if (opts.focus.trim()) {
    svcData.focus = opts.focus.trim();
  }
  // Omit section flags when null so backend defaults apply; mirror legacy boolean flags too.
  if (opts.selectedSections !== null) {
    const picked = new Set(opts.selectedSections);
    const selected = opts.availableSections.filter((sec) => picked.has(sec));
    svcData.include_sections = selected;
    svcData.include_statistics = selected.includes("statistics");
    if (opts.availableSections.includes("camera")) {
      svcData.include_camera = selected.includes("camera");
    }
  }
  const cameraIncluded =
    opts.availableSections.includes("camera") &&
    (opts.selectedSections === null || opts.selectedSections.includes("camera"));
  if (cameraIncluded && (opts.cameraCount ?? 0) >= 2 && opts.cameraScope) {
    svcData.camera_scope = opts.cameraScope;
  }
  if (uploadedAttachments.length > 0) {
    svcData.attachments = uploadedAttachments;
  }

  const resp = await callWithTimeout(
    hass.callWS<{ response?: AiAnalysisResult } & AiAnalysisResult>({
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: opts.statusEntityId },
      service_data: svcData,
      return_response: true,
    }),
    deadline - Date.now(),
    timeoutMsg,
  );
  // HA call_service with return_response wraps payloads in resp.response (flat in mocks/older HA).
  return resp?.response || resp || null;
}
