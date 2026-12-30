import assert from "node:assert/strict";
import type { ReactiveControllerHost } from "lit";
import { afterEach, describe, it, vi } from "vitest";

import {
  isAbortError,
  runGrowboxAiAnalysis,
  saveAiCheckToJournal,
} from "../src/cards/field_guide/ai_client.ts";
import { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import { resizeImageFileToJpegBase64 } from "../src/cards/field_guide/image_resize.ts";
import type { AiAnalysisResult, AiPhotoDraft } from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, SaveAiCheckJournalPayload, TentContext } from "../src/types.ts";
import { createMockHass, loadFieldGuideLocale } from "./dom_helper.ts";

interface Deferred<T = void> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve: (value: T | PromiseLike<T>) => void = () => {};
  let reject: (reason?: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertRecord(value: unknown, label = "value"): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    assert.fail(`Expected ${label} to be a plain object`);
  }
  return value;
}

function getServiceData(msg: Record<string, unknown>): Record<string, unknown> {
  return assertRecord(msg.service_data, "service_data");
}

function getLastCall(calls: readonly Record<string, unknown>[]): Record<string, unknown> {
  const last = calls.at(-1);
  assert.ok(last !== undefined, "Expected at least one WS call");
  return last;
}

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

function makeHost(): ReactiveControllerHost & { updateCount: number } {
  const host = {
    updateCount: 0,
    addController() {},
    removeController() {},
    requestUpdate() {
      host.updateCount += 1;
    },
    updateComplete: Promise.resolve(true),
  };
  return host;
}

function makeHassWithWs(
  handler: (msg: Record<string, unknown>) => Promise<unknown>,
  extra: Partial<HomeAssistant> = {},
): {
  hass: HomeAssistant;
  callWS: ReturnType<typeof vi.fn<(msg: Record<string, unknown>) => Promise<unknown>>>;
} {
  const callWS = vi.fn(handler);
  const { hass } = createMockHass({
    callWS: <T = unknown>(msg: Record<string, unknown>) => callWS(msg) as Promise<T>,
  });
  if ("language" in extra && !("locale" in extra)) {
    hass.locale = undefined;
  }
  Object.assign(hass, extra);
  return { hass, callWS };
}

const restoreQueue: Array<() => void> = [];

function stubNavigatorClipboard(writeText: (text: string) => Promise<void>): void {
  const orig = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  restoreQueue.push(() => {
    if (orig) {
      Object.defineProperty(navigator, "clipboard", orig);
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });
}

function stubExecCommand(impl: (commandId: string) => boolean): void {
  const orig = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", {
    configurable: true,
    writable: true,
    value: impl,
  });
  restoreQueue.push(() => {
    if (orig) {
      Object.defineProperty(document, "execCommand", orig);
    } else {
      Reflect.deleteProperty(document, "execCommand");
    }
  });
}

afterEach(() => {
  while (restoreQueue.length > 0) {
    restoreQueue.pop()?.();
  }
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runGrowboxAiAnalysis", () => {
  it("uploads photos, filters selected sections, forwards initial camera_scope, and unwraps response envelope", async () => {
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
      statusEntityId: "  sensor.flower_tent_status  ",
      focus: "  Check lower leaf yellowing  ",
      selectedSections: ["climate", "camera", "unknown_section"],
      availableSections: ["climate", "statistics", "camera"],
      cameraScope: "all",
      cameraCount: 2,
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
    assert.deepEqual(callWS.mock.calls[1][0], {
      type: "kraut_control/ai_upload_photo",
      data: "PHOTO_NO_MIME",
    });
    assert.deepEqual(callWS.mock.calls[2][0], {
      type: "kraut_control/ai_upload_photo",
      data: "PHOTO_EMPTY_ID",
    });
    assert.deepEqual(callWS.mock.calls[3][0], {
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: "sensor.flower_tent_status" },
      service_data: {
        focus: "Check lower leaf yellowing",
        include_sections: ["climate", "camera"],
        camera_scope: "all",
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

  it("omits focus, section filters, camera_scope, and attachments when none are provided", async () => {
    const directResult: AiAnalysisResult = {
      analysis: "Wrapped response payload.",
    };
    const { hass, callWS } = makeHassWithWs(async () => ({ response: directResult }));

    const result = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.veg_tent_status",
      focus: "   ",
      selectedSections: null,
      availableSections: ["climate", "statistics", "camera"],
      cameraScope: "all",
      cameraCount: 1,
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

  it("sends only include_sections, unwraps multi-target results, and returns null on missing response envelope", async () => {
    const { hass, callWS } = makeHassWithWs(async () => null);

    const result = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.dry_tent_status",
      focus: "",
      selectedSections: ["statistics"],
      availableSections: ["climate", "statistics"],
      photos: [],
    });

    assert.equal(result, null);
    assert.equal(callWS.mock.calls.length, 1);
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "call_service",
      domain: "kraut_control",
      service: "analyze_growbox",
      target: { entity_id: "sensor.dry_tent_status" },
      service_data: {
        include_sections: ["statistics"],
      },
      return_response: true,
    });

    const { hass: multiHass } = makeHassWithWs(async () => ({
      response: {
        results: [
          {
            growbox: "Flower Tent",
            turn_number: 1,
            max_turns: 6,
            included_sections: ["statistics"],
            analysis: "Multi-target report",
          },
        ],
        analysis: "Multi-target report",
      },
    }));
    const multiResult = await runGrowboxAiAnalysis(multiHass, {
      statusEntityId: "sensor.dry_tent_status",
      focus: "",
      selectedSections: ["statistics"],
      availableSections: ["climate", "statistics"],
      photos: [],
    });
    assert.deepEqual(multiResult, {
      growbox: "Flower Tent",
      turn_number: 1,
      max_turns: 6,
      included_sections: ["statistics"],
      analysis: "Multi-target report",
    });
  });

  it("validates required inputs and photos, caps at 3 uploads, deduplicates media IDs, and blocks camera URIs", async () => {
    const { hass: enHass, callWS: enWs } = makeHassWithWs(async () => ({ response: {} }), {
      language: "en",
    });
    const { hass: deHass, callWS: deWs } = makeHassWithWs(async () => ({ response: {} }), {
      language: "de",
    });

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(enHass, {
          statusEntityId: "   ",
          focus: "check",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto()],
        }),
      (err: unknown) => err instanceof Error && err.message === "Missing growbox status entity.",
    );

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(enHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ base64: "data:image/svg+xml;base64,PHN2Zz4=" })],
        }),
      (err: unknown) =>
        err instanceof Error && err.message === "Unsupported image attachment format.",
    );

    const oversizedBase64 = "A".repeat(2_796_205);
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(deHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ base64: `data:image/png;base64,${oversizedBase64}` })],
        }),
      (err: unknown) =>
        err instanceof Error && err.message === "Bild überschreitet das Upload-Limit von 2 MB.",
    );
    assert.equal(enWs.mock.calls.length, 0);
    assert.equal(deWs.mock.calls.length, 0);

    const uploadResponses = [
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok1",
        media_content_type: "image/webp",
      },
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok1",
        media_content_type: "image/jpeg",
      },
      { media_content_id: "media-source://camera/camera.tent_1", media_content_type: "image/jpeg" },
    ];
    let uploadIdx = 0;
    const { hass: capHass, callWS: capWs } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        return uploadResponses[uploadIdx++];
      }
      return { response: { analysis: "Checked" } };
    });

    await runGrowboxAiAnalysis(capHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [
        makePhoto({ id: "p1", base64: "AAA" }),
        makePhoto({ id: "p2", base64: "BBB" }),
        makePhoto({ id: "p3", base64: "CCC" }),
        makePhoto({ id: "p4", base64: "OVER_CAP_FOURTH" }),
      ],
    });

    assert.equal(capWs.mock.calls.length, 4);
    assert.equal(capWs.mock.calls[0][0].data, "AAA");
    assert.equal(capWs.mock.calls[1][0].data, "BBB");
    assert.equal(capWs.mock.calls[2][0].data, "CCC");
    assert.deepEqual(getServiceData(capWs.mock.calls[3][0]), {
      attachments: [
        {
          media_content_id: "media-source://kraut_control/ai_upload/tok1",
          media_content_type: "image/webp",
        },
      ],
    });
  });

  it("skips null upload responses and normalizes HA, WebSocket, and synchronous errors", async () => {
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
      (err: unknown) => err instanceof Error && err.message === "Service call failed",
    );
    assert.equal(callWS.mock.calls.length, 2);
    assert.deepEqual(getServiceData(callWS.mock.calls[1][0]), {
      focus: "root check",
      include_sections: ["climate"],
    });

    const structuredCases: Array<{ thrown: unknown; expected: string; lang?: string }> = [
      {
        thrown: { code: "home_assistant_error", message: "Provider rate limit reached" },
        expected: "Provider rate limit reached",
      },
      {
        thrown: { error: { message: "Nested WS gateway error" } },
        expected: "Nested WS gateway error",
      },
      {
        thrown: { message: "[object Object]", code: "service_not_found" },
        expected: "service_not_found",
      },
      {
        thrown: {},
        expected: "Unbekannter Fehler",
        lang: "de",
      },
    ];

    for (const tc of structuredCases) {
      const { hass: errHass } = makeHassWithWs(
        () => {
          throw tc.thrown;
        },
        tc.lang ? { language: tc.lang } : { language: "en" },
      );
      await assert.rejects(
        () =>
          runGrowboxAiAnalysis(errHass, {
            statusEntityId: "sensor.tent_status",
            focus: "",
            selectedSections: null,
            availableSections: [],
            photos: [],
          }),
        (err: unknown) =>
          err instanceof Error &&
          err.message === tc.expected &&
          !err.message.includes("[object Object]"),
      );
    }
  });

  it("enforces timeoutMs with fake timers, interpolates localized templates, and shares budget across uploads", async () => {
    vi.useFakeTimers();

    const { hass } = makeHassWithWs(
      () =>
        new Promise(() => {
          // Intentionally never settles
        }),
      { language: "en" },
    );

    let settledEarly = false;
    const defaultTimeoutPromise = runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "check",
      selectedSections: null,
      availableSections: ["live_climate"],
      photos: [],
      timeoutMs: 25,
    });
    defaultTimeoutPromise.then(
      () => {
        settledEarly = true;
      },
      () => {
        settledEarly = true;
      },
    );

    await vi.advanceTimersByTimeAsync(24);
    assert.equal(settledEarly, false);

    const defaultCheck = assert.rejects(
      () => defaultTimeoutPromise,
      (err: unknown) =>
        err instanceof Error && err.message === "AI analysis timed out. Please try again.",
    );
    await vi.advanceTimersByTimeAsync(1);
    await defaultCheck;
    assert.equal(vi.getTimerCount(), 0);

    const deUi = loadFieldGuideLocale("de").ui;
    const { hass: deHass } = makeHassWithWs(() => new Promise(() => {}), { language: "de" });
    const localizedPromise = runGrowboxAiAnalysis(deHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [],
      timeoutMs: 10_000,
      timeoutMessage: deUi.ai_timeout_error,
    });
    const localizedCheck = assert.rejects(
      () => localizedPromise,
      (err: unknown) =>
        err instanceof Error &&
        err.message === deUi.ai_timeout_error.replaceAll("{seconds}", "10") &&
        err.message.includes("abgelaufen"),
    );
    await vi.advanceTimersByTimeAsync(10_000);
    await localizedCheck;
    assert.equal(vi.getTimerCount(), 0);

    // Exhausting the shared timeout budget during upload #1 prevents upload #2 and analyze_growbox.
    const { hass: budgetHass, callWS: budgetWs } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        vi.advanceTimersByTime(60);
        return { media_content_id: "media-source://kraut_control/ai_upload/p1" };
      }
      return { response: { analysis: "should-not-run" } };
    });
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(budgetHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ id: "p1", base64: "AAA" }), makePhoto({ id: "p2", base64: "BBB" })],
          timeoutMs: 50,
        }),
      (err: unknown) =>
        err instanceof Error && err.message === "AI analysis timed out. Please try again.",
    );
    assert.equal(budgetWs.mock.calls.length, 1);
  });

  it("handles pre-aborted, mid-upload, and post-analyze AbortSignal cancellation", async () => {
    const { hass: neverCalledHass, callWS: neverCalledWs } = makeHassWithWs(
      () => new Promise(() => {}),
    );
    const preAborted = new AbortController();
    preAborted.abort("cancelled_before_start");
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(neverCalledHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto()],
          signal: preAborted.signal,
        }),
      (err: unknown) =>
        isAbortError(err) && err instanceof Error && err.cause === "cancelled_before_start",
    );
    assert.equal(neverCalledWs.mock.calls.length, 0);

    const midUploadCtrl = new AbortController();
    const { hass: midUploadHass, callWS: midUploadWs } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        midUploadCtrl.abort("cancelled_mid_upload");
        return {
          media_content_id: "media-source://kraut_control/ai_upload/1",
          media_content_type: "image/jpeg",
        };
      }
      throw new Error("Should not call analyze_growbox after abort");
    });
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(midUploadHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ id: "u1", base64: "AAA" }), makePhoto({ id: "u2", base64: "BBB" })],
          signal: midUploadCtrl.signal,
        }),
      (err: unknown) =>
        isAbortError(err) && err instanceof Error && err.cause === "cancelled_mid_upload",
    );
    assert.equal(midUploadWs.mock.calls.length, 1);

    const postAnalyzeCtrl = new AbortController();
    const { hass: postAnalyzeHass, callWS: postAnalyzeWs } = makeHassWithWs(async () => {
      postAnalyzeCtrl.abort("cancelled_post_analyze");
      return { response: { analysis: "late" } };
    });
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(postAnalyzeHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
          signal: postAnalyzeCtrl.signal,
        }),
      (err: unknown) =>
        isAbortError(err) && err instanceof Error && err.cause === "cancelled_post_analyze",
    );
    assert.equal(postAnalyzeWs.mock.calls.length, 1);
  });

  it("sends history, frozenContext, refreshContext, and disables camera on follow-up turns", async () => {
    let turnCall = 0;
    const { hass, callWS } = makeHassWithWs(async () => {
      turnCall += 1;
      return {
        response: {
          analysis: turnCall === 1 ? "Follow-up answer" : "Refreshed answer",
          turn_number: turnCall + 1,
          context_refreshed: turnCall === 2,
        },
      };
    });

    const res1 = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "  Next check?  ",
      selectedSections: ["live_climate", "camera"],
      availableSections: ["live_climate", "energy", "camera"],
      cameraScope: "all",
      cameraCount: 2,
      photos: [],
      history: [
        { role: "user", content: "  Initial check  " },
        { role: "assistant", content: "All good" },
      ],
      frozenContext: "  ### Frozen  ",
      refreshContext: false,
    });
    assert.deepEqual(res1, {
      analysis: "Follow-up answer",
      turn_number: 2,
      context_refreshed: false,
    });
    assert.deepEqual(getServiceData(callWS.mock.calls[0][0]), {
      focus: "Next check?",
      include_sections: ["live_climate"],
      history: [
        { role: "user", content: "Initial check" },
        { role: "assistant", content: "All good" },
      ],
      frozen_context: "### Frozen",
    });

    const res2 = await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "Refresh now",
      selectedSections: null,
      availableSections: ["live_climate", "camera"],
      photos: [],
      history: [{ role: "user", content: "Initial check" }],
      frozenContext: "### Frozen",
      refreshContext: true,
    });
    assert.deepEqual(res2, {
      analysis: "Refreshed answer",
      turn_number: 3,
      context_refreshed: true,
    });
    assert.deepEqual(getServiceData(callWS.mock.calls[1][0]), {
      focus: "Refresh now",
      history: [{ role: "user", content: "Initial check" }],
      refresh_context: true,
    });
  });
});

describe("saveAiCheckToJournal", () => {
  it("submits save_ai_check_to_journal with optional fields and omits blank optional fields", async () => {
    const savedPayload: SaveAiCheckJournalPayload = {
      entry_id: "j1",
      run_id: "run-001",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 10,
      title: "Check summary",
      content: "### Body",
      snapshot_status: "captured",
      snapshot_paths: ["snapshots/a.jpg"],
    };
    const { hass, callWS } = makeHassWithWs(async () => savedPayload);

    const res = await saveAiCheckToJournal(hass, {
      growbox: "  Main Tent  ",
      entityId: "  sensor.main_status  ",
      title: "  Check summary  ",
      content: "  ### Body  ",
      aiMetadata: {
        source: "ai",
        ai_task_entity: "  ai_task.local  ",
        turn_count: 2,
      },
      attachCameraSnapshot: true,
      uploadedPhotos: [makePhoto({ base64: "IMG1" })],
    });
    assert.deepEqual(res, savedPayload);
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "kraut_control/save_ai_check_to_journal",
      growbox: "Main Tent",
      entity_id: "sensor.main_status",
      title: "Check summary",
      content: "### Body",
      ai_metadata: { source: "ai", ai_task_entity: "ai_task.local", turn_count: 2 },
      attach_camera_snapshot: true,
      uploaded_photos: ["IMG1"],
    });

    const { hass: minimalHass, callWS: minimalWs } = makeHassWithWs(async () => ({
      entry_id: "j2",
    }));
    const minimalRes = await saveAiCheckToJournal(minimalHass, {
      growbox: "   ",
      entityId: null,
      title: "Title only",
      content: "   ",
      aiMetadata: { source: "ai" },
    });
    assert.deepEqual(minimalWs.mock.calls[0][0], {
      type: "kraut_control/save_ai_check_to_journal",
      title: "Title only",
      content: "",
      ai_metadata: { source: "ai" },
      attach_camera_snapshot: false,
    });
    assert.deepEqual(minimalRes, {
      entry_id: "j2",
      run_id: "",
      timestamp_utc: "",
      run_day: 0,
      title: "Title only",
      content: "",
      snapshot_status: null,
      snapshot_paths: [],
    });
  });

  it("validates required content, malformed responses, errors, timeout, and AbortSignal", async () => {
    vi.useFakeTimers();

    const { hass: enHass, callWS: enWs } = makeHassWithWs(async () => ({}), { language: "en" });
    const { hass: deHass, callWS: deWs } = makeHassWithWs(async () => ({}), { language: "de" });

    await assert.rejects(
      () =>
        saveAiCheckToJournal(enHass, {
          title: "   ",
          content: "\n\t",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) =>
        err instanceof Error &&
        err.message === "Journal entry title and content cannot both be empty.",
    );
    await assert.rejects(
      () =>
        saveAiCheckToJournal(deHass, {
          title: "",
          content: "",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) =>
        err instanceof Error && err.message === "Journal-Eintrag darf nicht leer sein.",
    );
    assert.equal(enWs.mock.calls.length, 0);
    assert.equal(deWs.mock.calls.length, 0);

    // Malformed response missing entry_id throws localized error.
    await assert.rejects(
      () =>
        saveAiCheckToJournal(enHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) =>
        err instanceof Error &&
        err.message === "Invalid journal save response from Home Assistant.",
    );
    await assert.rejects(
      () =>
        saveAiCheckToJournal(deHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) =>
        err instanceof Error && err.message === "Ungültige Antwort beim Speichern ins Journal.",
    );

    // Structured HA error normalization.
    const { hass: errHass } = makeHassWithWs(async () => {
      throw { code: "unauthorized", message: "Journal write forbidden" };
    });
    await assert.rejects(
      () =>
        saveAiCheckToJournal(errHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) => err instanceof Error && err.message === "Journal write forbidden",
    );

    // Timeout with custom {seconds} template under fake timers.
    const { hass: hangingHass } = makeHassWithWs(() => new Promise(() => {}), { language: "en" });
    const timeoutPromise = saveAiCheckToJournal(hangingHass, {
      title: "Summary",
      content: "Body",
      aiMetadata: { source: "ai" },
      timeoutMs: 3_000,
      timeoutMessage: "Save timed out after {seconds}s",
    });
    const timeoutCheck = assert.rejects(
      () => timeoutPromise,
      (err: unknown) => err instanceof Error && err.message === "Save timed out after 3s",
    );
    await vi.advanceTimersByTimeAsync(3_000);
    await timeoutCheck;
    assert.equal(vi.getTimerCount(), 0);

    // In-flight AbortSignal cancellation.
    const abortCtrl = new AbortController();
    const pendingSave = saveAiCheckToJournal(hangingHass, {
      title: "Summary",
      content: "Body",
      aiMetadata: { source: "ai" },
      signal: abortCtrl.signal,
    });
    abortCtrl.abort("save_cancelled");
    await assert.rejects(
      () => pendingSave,
      (err: unknown) => isAbortError(err) && err instanceof Error && err.cause === "save_cancelled",
    );
    assert.equal(vi.getTimerCount(), 0);
  });
});

describe("FieldGuideAiController conversation and save flows", () => {
  it("covers save modes, opt-in camera/uploads, errors, per-bubble copy, turn limit, and restore", async () => {
    let failSave = false;
    let failFollowup = false;
    const wsCalls: Array<Record<string, unknown>> = [];
    const { hass } = makeHassWithWs(async (msg) => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        if (failSave) throw new Error("Save denied");
        return {
          entry_id: "saved-1",
          run_id: "run-001",
          timestamp_utc: "2026-06-15T12:00:00+00:00",
          run_day: 12,
          title: typeof msg.title === "string" ? msg.title : null,
          content: String(msg.content ?? ""),
          snapshot_status: "captured",
          snapshot_paths: ["snapshots/s1.jpg"],
        };
      }
      if (failFollowup) throw new Error("Followup timeout");
      const svcData = getServiceData(msg);
      return {
        response: {
          ai_task_entity: "ai_task.local",
          language: "en",
          focus: typeof svcData.focus === "string" ? svcData.focus : "",
          generated_at: "2026-06-15T12:00:00+00:00",
          turn_number: 2,
          max_turns: 6,
          context_refreshed: false,
          context_markdown: "### Fresh Context",
          analysis: "### Heading Title\n- Second turn details.",
        },
      };
    });

    const host = makeHost();
    const enLocale = loadFieldGuideLocale("en");
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "e1",
      name: "Tent 1",
      ai_task_entity: "ai_task.local",
      ai_sections: ["live_climate", "camera"],
      camera_count: 1,
      can_capture_snapshot_now: true,
      entities: { status: "sensor.t1_status" },
    };

    // Restore from legacy saved session with heading title & empty focus, plus empty-result tent
    ctrl.restore({
      e1: {
        focus: "",
        result: {
          analysis: `### ${"Long heading ".repeat(15)}`,
          camera_attached: true,
          camera_count_attached: 1,
          context_markdown: "### Turn 1 Ctx",
        },
        error: null,
        selectedSections: ["live_climate"],
        cameraScope: "all",
      },
      e2: {
        focus: "plain",
        result: null,
        error: null,
        selectedSections: null,
      },
    });
    const st = ctrl.stateFor(ctx);
    assert.equal(st.messages.length, 2);
    assert.equal(st.turnCount, 1);
    assert.deepEqual(st.selectedSections, ["live_climate"]);
    assert.equal(st.cameraScope, "all");
    assert.equal(ctrl.stateFor({ entry_id: "e2", name: "Tent 2", entities: {} }).focus, "plain");

    // Null-context & empty-question no-ops; refresh-context toggle and setter idempotency
    await ctrl.sendFollowup(null);
    await ctrl.saveToJournal(null);
    await ctrl.sendFollowup(ctx, "   ");
    assert.equal(wsCalls.length, 0);
    const updatesBeforeRefresh = host.updateCount;
    ctrl.setRefreshContext(ctx, true);
    ctrl.setRefreshContext(ctx, true);
    assert.equal(st.refreshContext, true);
    assert.equal(host.updateCount, updatesBeforeRefresh + 1);

    // Follow-up error surfaces in ai.error
    failFollowup = true;
    ctrl.setFollowupText(ctx, "Ask failing question");
    await ctrl.sendFollowup(ctx);
    assert.equal(st.error, "Followup timeout");
    failFollowup = false;

    // Successful follow-up + per-message copy + save single target message
    st.lastRunPhotos = [makePhoto({ base64: "UP1" })];
    await ctrl.sendFollowup(ctx, "A ".repeat(80));
    assert.equal(st.messages.length, 4);
    assert.equal(st.turnCount, 2);
    assert.equal(st.error, null);
    const secondAiId = st.messages[3].id;

    let copiedText = "";
    stubNavigatorClipboard(async (text) => {
      copiedText = text;
    });
    const copiedOk = await ctrl.copyResult(ctx, secondAiId);
    assert.equal(copiedOk, true);
    assert.equal(copiedText, "### Heading Title\n- Second turn details.");
    assert.equal(ctrl.copied, true);
    assert.equal(ctrl.copiedMessageId, secondAiId);
    ctrl.clearCopyState();
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);

    // Open save panel targeting a specific message, toggle modes, title, camera & upload opt-ins
    ctrl.openSavePanel(ctx, "latest", secondAiId);
    assert.equal(st.saveOpen, true);
    assert.equal(st.saveMode, "latest");
    assert.ok(st.saveTitle.endsWith("…"));
    assert.ok(st.saveTitle.length <= 120);
    ctrl.setSaveTitle(ctx, "Edited AI summary");
    assert.equal(st.saveTitle, "Edited AI summary");
    ctrl.setSaveMode(ctx, "thread");
    assert.equal(st.saveMode, "thread");
    assert.equal(st.saveTargetMessageId, secondAiId);
    ctrl.setSaveMode(ctx, "latest");
    assert.equal(st.saveMode, "latest");
    assert.equal(st.saveTargetMessageId, secondAiId);
    ctrl.setSaveMode(ctx, "thread");
    ctrl.setSaveCameraPhoto(ctx, true);
    ctrl.setSaveUploadedPhotos(ctx, true);
    assert.equal(st.saveCameraPhoto, true);
    assert.equal(st.saveUploadedPhotos, true);

    // Save error keeps panel open and records saveError
    failSave = true;
    await ctrl.saveToJournal(ctx);
    assert.equal(st.saveError, "Save denied");
    assert.equal(st.saveOpen, true);
    assert.equal(st.savedCurrentThread, false);

    // Successful thread save closes panel, clears opt-in flags, and updates savedEntry
    failSave = false;
    await ctrl.saveToJournal(ctx);
    assert.equal(st.saveOpen, false);
    assert.equal(st.saveError, null);
    assert.equal(st.saveCameraPhoto, false);
    assert.equal(st.saveUploadedPhotos, false);
    assert.equal(st.savedCurrentThread, true);
    assert.equal(st.savedEntry?.entry_id, "saved-1");
    const lastSaveCall = getLastCall(wsCalls);
    assert.equal(lastSaveCall.attach_camera_snapshot, true);
    assert.deepEqual(lastSaveCall.uploaded_photos, ["UP1"]);
    assert.equal(lastSaveCall.title, "Edited AI summary");
    assert.ok(
      typeof lastSaveCall.content === "string" &&
        lastSaveCall.content.includes("### Your question #1"),
    );
    assert.equal(assertRecord(lastSaveCall.ai_metadata, "ai_metadata").turn_count, 2);

    // Latest-only save mode sends single-turn metadata and no opt-in media by default
    ctrl.openSavePanel(ctx, "latest", secondAiId);
    await ctrl.saveToJournal(ctx);
    const latestSaveCall = getLastCall(wsCalls);
    assert.equal(assertRecord(latestSaveCall.ai_metadata, "ai_metadata").turn_count, 1);
    assert.equal(latestSaveCall.attach_camera_snapshot, false);
    assert.equal("uploaded_photos" in latestSaveCall, false);
    assert.equal(latestSaveCall.content, "### Heading Title\n- Second turn details.");

    // Turn-limit guard prevents sending follow-ups once maxTurns is reached
    const beforeCapCalls = wsCalls.length;
    st.turnCount = st.maxTurns;
    await ctrl.sendFollowup(ctx, "Over limit");
    assert.equal(wsCalls.length, beforeCapCalls);

    // Empty body is a safe no-op
    st.result = null;
    st.messages = [
      { id: "u1", role: "user", content: "", timestamp: "", isGeneralCheck: true },
      { id: "a1", role: "assistant", content: "   ", timestamp: "" },
    ];
    const beforeCalls = wsCalls.length;
    await ctrl.saveToJournal(ctx);
    assert.equal(wsCalls.length, beforeCalls);

    // Close save panel + fallback title when no focus and no heading
    st.messages[1].content = "Plain bullet without heading";
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveTitle, "AI Grow Check");
    ctrl.closeSavePanel(ctx);
    assert.equal(st.saveOpen, false);
    const updatesBeforeIdleCancel = host.updateCount;
    ctrl.cancelRequest(ctx);
    assert.equal(host.updateCount, updatesBeforeIdleCancel);
  });

  it("covers runCheck sparse/error/cancel, disconnect during save, and controller helpers", async () => {
    let mode: "sparse" | "error" | "hold" = "sparse";
    let holdStarted = createDeferred();
    let holdRelease = createDeferred();

    const { hass } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        holdStarted.resolve();
        await holdRelease.promise;
        return {
          entry_id: "late",
          run_id: "r1",
          timestamp_utc: "",
          run_day: 1,
          content: "late",
          snapshot_status: "none",
          snapshot_paths: [],
        };
      }
      if (mode === "error") throw new Error("AI backend unavailable");
      if (mode === "hold") {
        holdStarted.resolve();
        await holdRelease.promise;
        return { response: { analysis: "Late result" } };
      }
      return { response: {} };
    });

    const host = makeHost();
    let persistCount = 0;
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => null,
      persistSession: () => {
        persistCount += 1;
      },
    });
    const ctx: TentContext = {
      entry_id: "",
      name: "Fallback Tent",
      entities: { status: "sensor.fallback_status" },
    };

    // Helpers & guard branches with idempotency checks
    assert.deepEqual(ctrl.availableSections(ctx), ["live_climate", "statistics", "hardware"]);
    const updatesBeforeSources = host.updateCount;
    ctrl.setSourcesOpen(true);
    ctrl.setSourcesOpen(true);
    assert.equal(ctrl.sourcesOpen, true);
    assert.equal(host.updateCount, updatesBeforeSources + 1);

    const persistsBeforeScope = persistCount;
    ctrl.setCameraScope(ctx, "all");
    ctrl.setCameraScope(ctx, "all");
    assert.equal(ctrl.stateFor(ctx).cameraScope, "all");
    assert.equal(persistCount, persistsBeforeScope + 1);

    ctrl.toggleSection(ctx, "statistics");
    assert.deepEqual(ctrl.stateFor(ctx).selectedSections, ["live_climate", "hardware"]);
    ctrl.toggleSection(ctx, "statistics");
    assert.equal(ctrl.stateFor(ctx).selectedSections, null);

    ctrl.toggleSection(ctx, "hardware");
    assert.deepEqual(ctrl.stateFor(ctx).selectedSections, ["live_climate", "statistics"]);
    ctrl.resetSections(ctx);
    assert.equal(ctrl.stateFor(ctx).selectedSections, null);

    ctrl.stateFor(ctx).photos = [makePhoto({ id: "rm1" })];
    ctrl.removePhoto(ctx, "rm1");
    assert.equal(ctrl.stateFor(ctx).photos.length, 0);
    await ctrl.runCheck(null);
    assert.equal(ctrl.stateFor(ctx).turnCount, 0);

    // Sparse runCheck + awaited copy empty no-op + serialize/restore round-trip
    await ctrl.runCheck(ctx);
    const st = ctrl.stateFor(ctx);
    assert.equal(st.turnCount, 1);
    assert.equal(st.messages[0].isGeneralCheck, true);
    assert.equal(await ctrl.copyResult(ctx), false);
    assert.equal(ctrl.copied, false);
    const serialized = ctrl.serialize();
    assert.equal(serialized["Fallback Tent"]?.turnCount, 1);
    ctrl.restore(serialized);
    assert.equal(ctrl.stateFor(ctx).turnCount, 1);
    assert.equal(ctrl.stateFor(ctx).messages.length, 2);

    // Error runCheck
    mode = "error";
    await ctrl.runCheck(ctx);
    assert.equal(ctrl.stateFor(ctx).error, "AI backend unavailable");

    // Cancel in-flight runCheck blocks busy-guarded mutations and drops late response
    mode = "hold";
    holdStarted = createDeferred();
    holdRelease = createDeferred();
    const inflight = ctrl.runCheck(ctx);
    await holdStarted.promise;
    assert.equal(ctrl.stateFor(ctx).busy, true);
    ctrl.openSavePanel(ctx);
    assert.equal(ctrl.stateFor(ctx).saveOpen, false);
    const messagesBeforeBusyClear = ctrl.stateFor(ctx).messages.length;
    ctrl.clearResult(ctx);
    assert.equal(ctrl.stateFor(ctx).messages.length, messagesBeforeBusyClear);
    ctrl.cancelRequest(ctx);
    assert.equal(ctrl.stateFor(ctx).busy, false);
    holdRelease.resolve();
    await inflight;
    assert.notEqual(ctrl.stateFor(ctx).result?.analysis, "Late result");

    // Disconnect mid-save clears saving flag and ignores late response cleanly
    const st2 = ctrl.stateFor(ctx);
    st2.messages = [
      { id: "u1", role: "user", content: "Check", timestamp: "", isGeneralCheck: false },
      { id: "a1", role: "assistant", content: "Answer", timestamp: "" },
    ];
    st2.saveMode = "latest";
    st2.saveTitle = "";
    holdStarted = createDeferred();
    holdRelease = createDeferred();
    const savePromise = ctrl.saveToJournal(ctx);
    await holdStarted.promise;
    assert.equal(st2.saving, true);
    ctrl.hostDisconnected();
    assert.equal(st2.saving, false);
    holdRelease.resolve();
    await savePromise;
    assert.equal(st2.savedEntry, null);
  });

  it("aborts pending photo uploads before calling analyze_growbox and restores multi-turn sessions without context_markdown", async () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    let uploadCallCount = 0;
    const uploadStarted = createDeferred();
    const uploadRelease = createDeferred<unknown>();

    const { hass } = makeHassWithWs(async (msg) => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/ai_upload_photo") {
        uploadCallCount += 1;
        uploadStarted.resolve();
        return await uploadRelease.promise;
      }
      return {
        response: {
          analysis: `Turn ${wsCalls.length} answer`,
          ai_task_entity: "ai_task.llm",
          growbox: "Tent 1",
          context_markdown: "VERY_LARGE_CONTEXT_MARKDOWN",
          included_sections: ["live_climate"],
          camera_attached: false,
          user_photos_attached: 0,
          generated_at: "2026-06-15T12:00:00+00:00",
          turn_number: 1,
          max_turns: 5,
        },
      };
    });

    const host = makeHost();
    const enLocale = loadFieldGuideLocale("en");
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "tent_abort",
      name: "Abort Tent",
      entities: { status: "sensor.abort_status" },
    };

    // 1) Cancel mid-upload aborts before calling analyze_growbox
    ctrl.stateFor(ctx).photos = [
      makePhoto({ id: "p1", base64: "AAA" }),
      makePhoto({ id: "p2", base64: "BBB" }),
    ];
    const runPromise = ctrl.runCheck(ctx);
    await uploadStarted.promise;
    assert.equal(uploadCallCount, 1);
    ctrl.cancelRequest(ctx);
    uploadRelease.resolve({
      media_content_id: "media-source://kraut_control/ai_upload/up-1",
      media_content_type: "image/jpeg",
    });
    await runPromise;
    assert.equal(
      wsCalls.some((c) => c.service === "analyze_growbox"),
      false,
    );
    assert.equal(ctrl.stateFor(ctx).busy, false);
    assert.equal(ctrl.stateFor(ctx).error, null);

    // 2) Multi-turn 3-turn session serialize/restore strips context_markdown & restores turnCount=3
    ctrl.stateFor(ctx).photos = [];
    await ctrl.runCheck(ctx);
    const st = ctrl.stateFor(ctx);
    st.messages = [
      {
        id: "u1",
        role: "user",
        content: "Check 1",
        timestamp: "2026-06-15T12:00:00Z",
        isGeneralCheck: false,
      },
      { id: "a1", role: "assistant", content: "Ans 1", timestamp: "2026-06-15T12:00:01Z" },
      {
        id: "u2",
        role: "user",
        content: "Check 2",
        timestamp: "2026-06-15T12:01:00Z",
        isGeneralCheck: false,
      },
      { id: "a2", role: "assistant", content: "Ans 2", timestamp: "2026-06-15T12:01:01Z" },
      {
        id: "u3",
        role: "user",
        content: "Check 3",
        timestamp: "2026-06-15T12:02:00Z",
        isGeneralCheck: false,
      },
      { id: "a3", role: "assistant", content: "Ans 3", timestamp: "2026-06-15T12:02:01Z" },
    ];
    st.turnCount = 3;
    st.maxTurns = 5;
    st.savedEntry = {
      entry_id: "e1",
      timestamp_utc: "2026-06-15T12:00:00Z",
      run_day: 14,
      title: "Saved AI check",
      content: "Ans 3",
    };
    st.savedCurrentThread = true;

    const blob = ctrl.serialize();
    assert.equal(JSON.stringify(blob).includes("VERY_LARGE_CONTEXT_MARKDOWN"), false);
    const ctrl2 = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    ctrl2.restore(blob);
    const restored = ctrl2.stateFor(ctx);
    assert.equal(restored.turnCount, 3);
    assert.equal(restored.maxTurns, 5);
    assert.equal(restored.messages.length, 6);
    assert.equal(restored.messages[5].content, "Ans 3");
    assert.equal(restored.savedCurrentThread, false);

    // 3) Starting a new chat clears savedCurrentThread so unsaved chats never show saved banner
    restored.savedCurrentThread = true;
    ctrl2.clearResult(ctx);
    assert.equal(ctrl2.stateFor(ctx).savedCurrentThread, false);
    assert.equal(ctrl2.stateFor(ctx).messages.length, 0);

    // 4) Failed re-run preserves savedCurrentThread=true; succeeded re-run clears it
    let shouldFail = true;
    const { hass: retryHass } = makeHassWithWs(async (msg) => {
      if (msg.type === "call_service") {
        if (shouldFail) {
          throw new Error("Transient AI timeout");
        }
        return {
          response: {
            results: [{ analysis: "Fresh AI report", turn_number: 1, max_turns: 6 }],
          },
        };
      }
      return {};
    });
    const ctrl3 = new FieldGuideAiController(host, {
      getHass: () => retryHass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const st3 = ctrl3.stateFor(ctx);
    st3.savedCurrentThread = true;
    await ctrl3.runCheck(ctx);
    assert.equal(st3.savedCurrentThread, true);
    assert.equal(st3.error, "Transient AI timeout");

    shouldFail = false;
    await ctrl3.runCheck(ctx);
    assert.equal(st3.savedCurrentThread, false);
    assert.equal(st3.error, null);
    assert.equal(st3.result?.analysis, "Fresh AI report");
    assert.equal(st3.turnCount, 1);
  });

  it("aborts in-flight requests on resetScope and clears photoError idempotently", async () => {
    const enLocale = loadFieldGuideLocale("en");
    const wsStarted = createDeferred();
    const { hass } = makeHassWithWs(() => {
      wsStarted.resolve();
      return new Promise(() => {});
    });
    const host = makeHost();
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "tent_scope_reset",
      name: "Scope Tent",
      entities: { status: "sensor.scope_status" },
    };

    ctrl.stateFor(ctx).photoError = "Bad image";
    const updatesBeforeClear = host.updateCount;
    ctrl.clearPhotoError(ctx);
    assert.equal(ctrl.stateFor(ctx).photoError, null);
    assert.equal(host.updateCount, updatesBeforeClear + 1);
    ctrl.clearPhotoError(ctx);
    assert.equal(host.updateCount, updatesBeforeClear + 1);

    const runPromise = ctrl.runCheck(ctx);
    await wsStarted.promise;
    assert.equal(ctrl.stateFor(ctx).busy, true);
    ctrl.resetScope();
    await runPromise;
    assert.equal(ctrl.stateFor(ctx).busy, false);
    assert.equal(ctrl.stateFor(ctx).error, null);
  });

  it("copyResult resets after feedback timer, falls back to execCommand on clipboard rejection, and stays honest on failure", async () => {
    vi.useFakeTimers();

    const enLocale = loadFieldGuideLocale("en");
    const { hass } = makeHassWithWs(async () => ({}));
    const host = makeHost();
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "clip_tent",
      name: "Clip Tent",
      entities: { status: "sensor.clip_status" },
    };
    const st = ctrl.stateFor(ctx);
    st.messages = [
      { id: "u1", role: "user", content: "Check", timestamp: "" },
      { id: "a1", role: "assistant", content: "Healthy canopy", timestamp: "" },
    ];

    // 1. Clipboard API success sets copied + copiedMessageId and auto-resets after 2000 ms
    stubNavigatorClipboard(async () => {});
    assert.equal(await ctrl.copyResult(ctx, "a1"), true);
    assert.equal(ctrl.copied, true);
    assert.equal(ctrl.copiedMessageId, "a1");
    await vi.advanceTimersByTimeAsync(1999);
    assert.equal(ctrl.copied, true);
    await vi.advanceTimersByTimeAsync(1);
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);
    assert.equal(vi.getTimerCount(), 0);

    // 2. Both clipboard API rejection and execCommand failure keep copied = false
    stubNavigatorClipboard(async () => {
      throw new Error("Permission denied");
    });
    stubExecCommand(() => false);
    assert.equal(await ctrl.copyResult(ctx, "a1"), false);
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);

    // 3. execCommand fallback succeeds on HTTP LAN HA instances
    const execCommands: string[] = [];
    stubExecCommand((cmd) => {
      execCommands.push(cmd);
      return true;
    });
    assert.equal(await ctrl.copyResult(ctx, "a1"), true);
    assert.deepEqual(execCommands, ["copy"]);
    assert.equal(ctrl.copied, true);
    assert.equal(ctrl.copiedMessageId, "a1");
    ctrl.clearCopyState();
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);
    assert.equal(vi.getTimerCount(), 0);
  });

  it("guards saveToJournal across disconnect/reconnect and localizes raw image fallback size errors", async () => {
    const enLocale = loadFieldGuideLocale("en");
    const saveStarted = createDeferred();
    const saveRelease = createDeferred();
    const { hass } = makeHassWithWs(async () => {
      saveStarted.resolve();
      await saveRelease.promise;
      return {
        entry_id: "stale_save",
        run_id: "r1",
        timestamp_utc: "",
        run_day: 1,
        content: "stale",
        snapshot_status: "none",
        snapshot_paths: [],
      };
    });
    const host = makeHost();
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "disconnect_tent",
      name: "Disconnect Tent",
      entities: { status: "sensor.disconnect_status" },
    };
    const st = ctrl.stateFor(ctx);
    st.messages = [
      { id: "u1", role: "user", content: "Check", timestamp: "" },
      { id: "a1", role: "assistant", content: "Healthy canopy", timestamp: "" },
    ];

    // 1. hostDisconnected immediately clears saving and invalidates late saveToJournal responses
    ctrl.openSavePanel(ctx);
    const savePromise = ctrl.saveToJournal(ctx);
    await saveStarted.promise;
    assert.equal(st.saving, true);
    ctrl.hostDisconnected();
    assert.equal(st.saving, false);
    ctrl.hostConnected();
    saveRelease.resolve();
    await savePromise;
    assert.equal(st.savedEntry, null);
    assert.equal(st.savedCurrentThread, false);

    // 2. resizeImageFileToJpegBase64 raw fallback throws localized tooLarge error
    const hugeBlob = new Blob([new Uint8Array(2 * 1024 * 1024 + 32)], { type: "image/jpeg" });
    Object.defineProperty(hugeBlob, "size", { value: 1024 });
    vi.stubGlobal("FileReader", undefined);
    vi.stubGlobal("Image", undefined);
    vi.stubGlobal("createImageBitmap", undefined);
    await assert.rejects(
      () =>
        resizeImageFileToJpegBase64(hugeBlob, undefined, undefined, {
          tooLarge: "Bild zu groß (max. {max_mb} MB).",
        }),
      (err: unknown) => err instanceof Error && err.message === "Bild zu groß (max. 2 MB).",
    );
  });
});
