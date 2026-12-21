import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";

import { runGrowboxAiAnalysis } from "../src/cards/field_guide/ai_client.ts";
import type { AiAnalysisResult, AiPhotoDraft, HomeAssistant } from "../src/types.ts";

function makePhoto(overrides: Partial<AiPhotoDraft> = {}): AiPhotoDraft {
  return {
    id: "p1",
    name: "leaf.jpg",
    previewUrl: "data:image/jpeg;base64,AAAA",
    base64: "AAAA",
    mimeType: "image/jpeg",
    ...overrides,
  };
}

function makeHassWithWs(handler: (msg: Record<string, unknown>) => Promise<unknown>): {
  hass: HomeAssistant;
  callWS: ReturnType<typeof vi.fn<(msg: Record<string, unknown>) => Promise<unknown>>>;
} {
  const callWS = vi.fn(handler);
  const hass: HomeAssistant = {
    callWS: <T = unknown>(msg: Record<string, unknown>) => callWS(msg) as Promise<T>,
  };
  return { hass, callWS };
}

describe("runGrowboxAiAnalysis", () => {
  it("uploads photos, filters selected sections, and unwraps response envelope", async () => {
    const { hass, callWS } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        if (msg.data === "PHOTO_WITH_MIME") {
          return {
            media_content_id: "media-source://kraut/1",
            media_content_type: "image/webp",
          };
        }
        if (msg.data === "PHOTO_NO_MIME") {
          return {
            media_content_id: "media-source://kraut/2",
            media_content_type: "",
          };
        }
        return { media_content_id: "", media_content_type: "" };
      }
      const res: { response: AiAnalysisResult } = {
        response: {
          camera_attached: true,
          user_photos_attached: 2,
          analysis: "Looks healthy.",
        },
      };
      return res;
    });

    const result = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.flower_tent_status",
      focus: "  Check lower leaf yellowing  ",
      selectedSections: ["climate", "camera", "unknown_section"],
      availableSections: ["climate", "statistics", "camera"],
      photos: [
        makePhoto({ base64: "PHOTO_WITH_MIME", mimeType: "image/jpeg" }),
        makePhoto({ id: "p2", base64: "PHOTO_NO_MIME", mimeType: "image/png" }),
        makePhoto({ id: "p3", base64: "PHOTO_EMPTY_ID", mimeType: "image/jpeg" }),
      ],
    });

    assert.deepEqual(result, {
      camera_attached: true,
      user_photos_attached: 2,
      analysis: "Looks healthy.",
    });

    assert.equal(callWS.mock.calls.length, 4);
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "kraut_control/ai_upload_photo",
      data: "PHOTO_WITH_MIME",
    });
    assert.deepEqual(callWS.mock.calls[3][0], {
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: "sensor.flower_tent_status" },
      service_data: {
        focus: "Check lower leaf yellowing",
        include_sections: ["climate", "camera"],
        include_statistics: false,
        include_camera: true,
        attachments: [
          {
            media_content_id: "media-source://kraut/1",
            media_content_type: "image/webp",
          },
          {
            media_content_id: "media-source://kraut/2",
            media_content_type: "image/png",
          },
        ],
      },
      return_response: true,
    });
  });

  it("omits focus, section filters, and attachments when none are provided", async () => {
    const directResult: AiAnalysisResult = {
      analysis: "Direct payload without wrapper.",
    };
    const { hass, callWS } = makeHassWithWs(async () => directResult);

    const result = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.veg_tent_status",
      focus: "   ",
      selectedSections: null,
      availableSections: ["climate", "statistics"],
      photos: [],
    });

    assert.deepEqual(result, directResult);
    assert.equal(callWS.mock.calls.length, 1);
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: "sensor.veg_tent_status" },
      service_data: {},
      return_response: true,
    });
  });

  it("omits include_camera when camera is not in availableSections and handles null WS response", async () => {
    const { hass, callWS } = makeHassWithWs(async () => null);

    const result = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.dry_tent_status",
      focus: "",
      selectedSections: ["statistics"],
      availableSections: ["climate", "statistics"],
      photos: [],
    });

    assert.equal(result, null);
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: "sensor.dry_tent_status" },
      service_data: {
        include_sections: ["statistics"],
        include_statistics: true,
      },
      return_response: true,
    });
  });

  it("skips null upload responses and propagates WebSocket errors", async () => {
    const { hass, callWS } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        return null;
      }
      throw new Error("Service call failed");
    });

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "root check",
          selectedSections: ["climate"],
          availableSections: ["climate", "camera"],
          photos: [makePhoto()],
        }),
      /Service call failed/,
    );
    assert.equal(callWS.mock.calls.length, 2);
    const svcCall = callWS.mock.calls[1][0] as { service_data: Record<string, unknown> };
    assert.equal("attachments" in svcCall.service_data, false);
    assert.equal(svcCall.service_data.include_camera, false);
  });

  it("rejects with a timeout error when callWS hangs past timeoutMs (R14-03)", async () => {
    const { hass } = makeHassWithWs(
      () =>
        new Promise(() => {
          // Intentionally never resolves
        }),
    );

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "check",
          selectedSections: null,
          availableSections: ["live_climate"],
          photos: [],
          timeoutMs: 25,
        }),
      /timed out/i,
    );
  });
});
