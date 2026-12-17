/**
 * Ephemeral photo upload and `kraut_control.analyze_growbox` WebSocket client
 * for the Field Guide AI Grow Check tab.
 */

import type { AiAnalysisResult, AiPhotoDraft, HomeAssistant } from "../types.ts";

export interface RunAiAnalysisOptions {
  statusEntityId: string;
  focus: string;
  selectedSections: string[] | null;
  availableSections: string[];
  photos: AiPhotoDraft[];
}

export async function runGrowboxAiAnalysis(
  hass: HomeAssistant,
  opts: RunAiAnalysisOptions,
): Promise<AiAnalysisResult | null> {
  const uploadedAttachments: Array<{
    media_content_id: string;
    media_content_type: string;
  }> = [];

  for (const photo of opts.photos) {
    const up = await hass.callWS<{
      media_content_id: string;
      media_content_type: string;
    }>({
      type: "kraut_control/ai_upload_photo",
      data: photo.base64,
    });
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
  if (opts.selectedSections !== null) {
    const picked = new Set(opts.selectedSections);
    const selected = opts.availableSections.filter((sec) => picked.has(sec));
    svcData.include_sections = selected;
    svcData.include_statistics = selected.includes("statistics");
    if (opts.availableSections.includes("camera")) {
      svcData.include_camera = selected.includes("camera");
    }
  }
  if (uploadedAttachments.length > 0) {
    svcData.attachments = uploadedAttachments;
  }

  const resp = await hass.callWS<{ response?: AiAnalysisResult } & AiAnalysisResult>({
    type: "call_service",
    domain: "kraut_control",
    service: "analyze_growbox",
    target: { entity_id: opts.statusEntityId },
    service_data: svcData,
    return_response: true,
  });
  return resp?.response || resp || null;
}
