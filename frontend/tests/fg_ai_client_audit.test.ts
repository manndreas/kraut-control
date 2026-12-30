import assert from "node:assert/strict";
import vm from "node:vm";
import { afterEach, describe, expectTypeOf, it, vi } from "vitest";

import {
  type AiHistoryTurnPayload,
  isAbortError,
  runGrowboxAiAnalysis,
  saveAiCheckToJournal,
} from "../src/cards/field_guide/ai_client.ts";
import type { AiChatRole, AiPhotoDraft } from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, JournalAiMetadata } from "../src/types.ts";
import { createMockHass } from "./dom_helper.ts";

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

function makeHass(
  handler: (msg: Record<string, unknown>) => Promise<unknown> | unknown,
  extra: Partial<HomeAssistant> = {},
): {
  hass: HomeAssistant;
  callWS: ReturnType<typeof vi.fn<(msg: Record<string, unknown>) => Promise<unknown>>>;
} {
  const callWS = vi.fn((msg: Record<string, unknown>) => handler(msg) as Promise<unknown>);
  const { hass } = createMockHass({
    callWS: <T = unknown>(msg: Record<string, unknown>) => callWS(msg) as Promise<T>,
  });
  if ("language" in extra && !("locale" in extra)) {
    hass.locale = undefined;
  }
  Object.assign(hass, extra);
  return { hass, callWS };
}

function validSavePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    entry_id: "entry-1",
    run_id: "run-001",
    timestamp_utc: "2026-06-15T12:00:00+00:00",
    run_day: 14,
    title: "Saved check",
    content: "### Saved check",
    snapshot_status: "captured",
    snapshot_paths: ["snapshots/a.jpg"],
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ai_client type contracts and isAbortError", () => {
  it("reuses AiChatRole for AiHistoryTurnPayload.role", () => {
    expectTypeOf<AiHistoryTurnPayload["role"]>().toEqualTypeOf<AiChatRole>();
  });

  it("identifies abort errors across native, DOMException, cross-realm, and hostile inputs", async () => {
    const preAborted = new AbortController();
    preAborted.abort("user_cancel");
    const { hass } = makeHass(async () => ({ response: { analysis: "ok" } }));
    let caughtAbort: unknown;
    try {
      await runGrowboxAiAnalysis(hass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
        signal: preAborted.signal,
      });
    } catch (err) {
      caughtAbort = err;
    }
    assert.equal(isAbortError(caughtAbort), true);
    assert.ok(caughtAbort instanceof Error);
    assert.equal(caughtAbort.cause, "user_cancel");

    // Legacy AbortSignal without a `reason` property constructs AiAbortError with no `cause` property.
    const legacySignal = {
      aborted: true,
      reason: undefined,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as AbortSignal;
    let legacyAbort: unknown;
    try {
      await runGrowboxAiAnalysis(hass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
        signal: legacySignal,
      });
    } catch (err) {
      legacyAbort = err;
    }
    assert.equal(isAbortError(legacyAbort), true);
    assert.ok(legacyAbort instanceof Error);
    assert.equal("cause" in legacyAbort, false);

    const nativeAbort = new Error("aborted");
    nativeAbort.name = "AbortError";
    assert.equal(isAbortError(nativeAbort), true);
    assert.equal(isAbortError(new Error("other")), false);
    assert.equal(isAbortError(new DOMException("aborted", "AbortError")), true);
    assert.equal(isAbortError(new DOMException("other", "TimeoutError")), false);

    // Cross-realm Error fails instanceof Error in V8, so toStringTag must still match.
    const crossRealmAbort = vm.runInNewContext(
      "(() => { const e = new Error('x'); e.name = 'AbortError'; return e; })()",
    );
    assert.equal(crossRealmAbort instanceof Error, false);
    assert.equal(isAbortError(crossRealmAbort), true);

    // Non-Error DOMException-tagged object (e.g. older WebViews or cross-realm DOMException).
    const domLikeAbort = {
      [Symbol.toStringTag]: "DOMException",
      name: "AbortError",
    };
    assert.equal(isAbortError(domLikeAbort), true);

    // Plain objects, primitives, and nullish values must never spoof an AbortError.
    assert.equal(isAbortError({ name: "AbortError" }), false);
    assert.equal(isAbortError("AbortError"), false);
    assert.equal(isAbortError(null), false);
    assert.equal(isAbortError(undefined), false);
    assert.equal(isAbortError(0), false);

    // Hostile getter throwing during inspection must fail closed to false.
    const hostile = Object.defineProperty(new Error("x"), "name", {
      get() {
        throw new Error("getter exploded");
      },
    });
    assert.equal(isAbortError(hostile), false);
  });
});

describe("transport, required-field, and photo attachment validation", () => {
  it("rejects missing WS transport and missing required fields with EN and DE messages", async () => {
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(null as unknown as HomeAssistant, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        }),
      /WebSocket connection unavailable/i,
    );

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis({ language: "de" } as unknown as HomeAssistant, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        }),
      /WebSocket-Verbindung nicht verfügbar/i,
    );

    const { hass: enHass, callWS: enWs } = makeHass(async () => ({}), {
      locale: { language: "en-US" },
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
      /Missing growbox status entity/i,
    );
    assert.equal(enWs.mock.calls.length, 0);

    const { hass: deHass } = makeHass(async () => ({}), {
      locale: { language: "de-DE" },
    });
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(deHass, {
          statusEntityId: "",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        }),
      /Statusentität fehlt/i,
    );

    await assert.rejects(
      () =>
        saveAiCheckToJournal(enHass, {
          title: "   ",
          content: "\n\t ",
          aiMetadata: { source: "ai" },
        }),
      /cannot both be empty/i,
    );
    await assert.rejects(
      () =>
        saveAiCheckToJournal(deHass, {
          title: "",
          content: "",
          aiMetadata: { source: "ai" },
        }),
      /darf nicht leer sein/i,
    );
    await assert.rejects(
      () =>
        saveAiCheckToJournal({ locale: { language: "de" } } as unknown as HomeAssistant, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      /WebSocket-Verbindung nicht verfügbar/i,
    );
  });

  it("validates data-URI and raw base64 photos, caps at 3 photos, and sanitizes upload responses", async () => {
    const { hass, callWS } = makeHass(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        if (msg.data === "data:image/jpeg;base64,VALID_DATA") {
          return {
            media_content_id: "  media-source://kraut_control/ai_upload/tok_1  ",
            media_content_type: "IMAGE/WEBP; charset=binary",
          };
        }
        if (msg.data === "DUP_PHOTO") {
          return {
            media_content_id: "media-source://kraut_control/ai_upload/tok_1",
            media_content_type: "image/jpeg",
          };
        }
        if (msg.data === "FALLBACK_MIME") {
          return {
            media_content_id: "media-source://kraut_control/ai_upload/tok_2",
            media_content_type: "image/svg+xml",
          };
        }
        return { media_content_id: "media-source://kraut_control/ai_upload/tok_3" };
      }
      return { response: { analysis: "ok" } };
    });

    const inheritedPhoto = Object.create({ base64: "INHERITED", mimeType: "image/png" });
    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "  sensor.tent_status  ",
      focus: "check",
      selectedSections: null,
      availableSections: [],
      photos: [
        null as unknown as AiPhotoDraft,
        inheritedPhoto as AiPhotoDraft,
        makePhoto({ base64: "   " }),
        makePhoto({
          id: "p1",
          base64: "  data:image/jpeg;base64,   VALID_DATA  ",
          mimeType: "image/jpeg",
        }),
        makePhoto({ id: "p2", base64: "DUP_PHOTO", mimeType: "image/png" }),
        makePhoto({ id: "p3", base64: "FALLBACK_MIME", mimeType: "image/svg+xml" }),
        makePhoto({ id: "p4", base64: "OVER_CAP_FOURTH", mimeType: "image/jpeg" }),
      ],
    });

    // Only 3 valid photos uploaded (blank/inherited skipped, 4th capped before WS call).
    const uploadCalls = callWS.mock.calls.filter(
      ([m]) => m.type === "kraut_control/ai_upload_photo",
    );
    assert.equal(uploadCalls.length, 3);
    assert.equal(uploadCalls[0][0].data, "data:image/jpeg;base64,VALID_DATA");
    assert.equal(uploadCalls[1][0].data, "DUP_PHOTO");
    assert.equal(uploadCalls[2][0].data, "FALLBACK_MIME");

    const svcCall = callWS.mock.calls.at(-1)?.[0] as {
      target: { entity_id: string };
      service_data: Record<string, unknown>;
    };
    assert.equal(svcCall.target.entity_id, "sensor.tent_status");
    // Duplicate media_content_id deduplicated; invalid upload/photo MIME fell back to image/jpeg.
    assert.deepEqual(svcCall.service_data.attachments, [
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok_1",
        media_content_type: "image/webp",
      },
      {
        media_content_id: "media-source://kraut_control/ai_upload/tok_2",
        media_content_type: "image/jpeg",
      },
    ]);
  });

  it("rejects disguised SVG/HTML/malformed data URIs and oversized payloads before any WS call", async () => {
    const { hass: enHass, callWS: enWs } = makeHass(async () => ({ response: {} }), {
      language: "en",
    });
    const { hass: deHass, callWS: deWs } = makeHass(async () => ({ response: {} }), {
      language: "de",
    });
    const oversizedBase64 = "A".repeat(2_796_205);

    const invalidDataUris = [
      "data:image/svg+xml;base64,PHN2Zz4=",
      "data:text/html;base64,PHNjcmlwdD4=",
      "data:image/jpeg,not-base64",
      "data:image/jpeg;base64,   ",
      `data:${"a".repeat(140)};base64,AAAA`,
      "data:image/jpeg;charset=utf-8\u00e9;base64,AAAA",
    ];
    for (const bad of invalidDataUris) {
      await assert.rejects(
        () =>
          runGrowboxAiAnalysis(enHass, {
            statusEntityId: "sensor.tent_status",
            focus: "",
            selectedSections: null,
            availableSections: [],
            photos: [makePhoto({ base64: "VALID_FIRST" }), makePhoto({ base64: bad })],
          }),
        /Unsupported image attachment format/i,
      );
    }

    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(deHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ base64: "data:image/svg+xml;base64,PHN2Zz4=" })],
        }),
      /Ungültiges Bildformat/i,
    );

    // Oversized raw base64 and oversized data-URI body rejected in EN and DE.
    for (const big of [oversizedBase64, `data:image/png;base64,${oversizedBase64}`]) {
      await assert.rejects(
        () =>
          runGrowboxAiAnalysis(enHass, {
            statusEntityId: "sensor.tent_status",
            focus: "",
            selectedSections: null,
            availableSections: [],
            photos: [makePhoto({ base64: big })],
          }),
        /2 MB upload limit/i,
      );
      await assert.rejects(
        () =>
          saveAiCheckToJournal(deHass, {
            title: "Title",
            content: "Body",
            aiMetadata: { source: "ai" },
            uploadedPhotos: [makePhoto({ base64: big })],
          }),
        /Upload-Limit von 2 MB/i,
      );
    }

    assert.equal(enWs.mock.calls.length, 0);
    assert.equal(deWs.mock.calls.length, 0);
  });

  it("drops camera/image URIs and control-char IDs returned by upload endpoint", async () => {
    const responses = [
      { media_content_id: "media-source://camera/camera.tent_1", media_content_type: "image/jpeg" },
      { media_content_id: "MEDIA-SOURCE://IMAGE/image.tent_2", media_content_type: "image/jpeg" },
      { media_content_id: "media-source://kraut_control/ai_upload/bad\nid" },
    ];
    let idx = 0;
    const { hass, callWS } = makeHass(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        return responses[idx++];
      }
      return { response: { analysis: "clean" } };
    });

    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [
        makePhoto({ id: "1", base64: "AAA" }),
        makePhoto({ id: "2", base64: "BBB" }),
        makePhoto({ id: "3", base64: "CCC" }),
      ],
    });

    const svcCall = callWS.mock.calls.at(-1)?.[0] as { service_data: Record<string, unknown> };
    assert.equal("attachments" in svcCall.service_data, false);
  });
});

describe("WS payload construction and prototype-safe response parsing", () => {
  it("sanitizes sections, non-finite cameraCount, invalid cameraScope, and malformed history", async () => {
    const { hass, callWS } = makeHass(async () => ({ response: { analysis: "ok" } }));
    const inheritedTurn = Object.create({ role: "user", content: "spoofed" });

    // Blank/invalid/prototype-inherited history items do not force follow-up mode.
    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: null as unknown as string,
      selectedSections: ["climate", "climate", "  ", "camera"],
      availableSections: ["climate", "climate", "camera", ""],
      cameraCount: Number.POSITIVE_INFINITY,
      cameraScope: "all",
      photos: null as unknown as AiPhotoDraft[],
      history: [
        null as unknown as AiHistoryTurnPayload,
        inheritedTurn as AiHistoryTurnPayload,
        { role: "system" as AiChatRole, content: "inject" },
        { role: "user", content: "   " },
      ],
    });

    const call1 = callWS.mock.calls[0][0] as { service_data: Record<string, unknown> };
    assert.deepEqual(call1.service_data.include_sections, ["climate", "camera"]);
    assert.equal("camera_scope" in call1.service_data, false);
    assert.equal("history" in call1.service_data, false);
    assert.equal("focus" in call1.service_data, false);

    // Invalid cameraScope or non-finite NaN cameraCount omits camera_scope; valid scope sends it.
    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: ["camera"],
      cameraCount: 2,
      cameraScope: "invalid" as unknown as "primary",
      photos: [],
    });
    const call2 = callWS.mock.calls[1][0] as { service_data: Record<string, unknown> };
    assert.equal("camera_scope" in call2.service_data, false);

    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: null as unknown as string[],
      cameraCount: Number.NaN,
      cameraScope: "primary",
      photos: [],
      history: [{ role: "user", content: "  Keep context?  " }],
      frozenContext: "   ",
      refreshContext: false,
    });
    const call3 = callWS.mock.calls[2][0] as { service_data: Record<string, unknown> };
    assert.deepEqual(call3.service_data.history, [{ role: "user", content: "Keep context?" }]);
    assert.equal("frozen_context" in call3.service_data, false);
    assert.equal("include_sections" in call3.service_data, false);
  });

  it("parses and validates all AiAnalysisResult fields, unwraps multi-target results, and rejects prototype pollution", async () => {
    const pollutedResp = Object.create({
      response: { analysis: "from-proto" },
    });
    const { hass: protoHass } = makeHass(async () => pollutedResp);
    assert.equal(
      await runGrowboxAiAnalysis(protoHass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
      }),
      null,
    );

    // Non-record response envelopes return null.
    for (const malformed of [null, "text", 42, [], { response: "bad" }, { response: [] }]) {
      const { hass } = makeHass(async () => malformed);
      assert.equal(
        await runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        }),
        null,
      );
    }

    // Full field parsing drops non-finite, negative, wrong-type, and inherited fields.
    const inner = Object.assign(Object.create({ growbox: "ProtoTent", analysis: "proto" }), {
      growbox: "Flower Tent",
      ai_task_entity: "ai_task.local",
      language: "en",
      focus: "Check VPD",
      generated_at: "2026-06-15T12:00:00Z",
      turn_number: 2.9,
      max_turns: 6,
      context_refreshed: true,
      context_markdown: "### Context",
      camera_attached: false,
      camera_count_attached: -0,
      camera_scope: "all",
      camera_skipped_reason: null,
      user_photos_attached: 2,
      included_sections: ["live_climate", "  ", 123, "live_climate", "hardware"],
      analysis: "Healthy canopy.",
      unexpected_extra: "stripped",
    });
    const { hass: fullHass } = makeHass(async () => ({ response: inner }));
    const parsed = await runGrowboxAiAnalysis(fullHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [],
    });
    assert.deepEqual(parsed, {
      growbox: "Flower Tent",
      ai_task_entity: "ai_task.local",
      language: "en",
      focus: "Check VPD",
      generated_at: "2026-06-15T12:00:00Z",
      turn_number: 2,
      max_turns: 6,
      context_refreshed: true,
      context_markdown: "### Context",
      camera_attached: false,
      camera_count_attached: 0,
      camera_scope: "all",
      user_photos_attached: 2,
      included_sections: ["live_climate", "hardware"],
      analysis: "Healthy canopy.",
    });
    assert.equal(Object.is(parsed?.camera_count_attached, 0), true);

    // Invalid numeric/scope values are omitted cleanly.
    const { hass: badValsHass } = makeHass(async () => ({
      response: {
        turn_number: 0,
        max_turns: Number.NaN,
        camera_count_attached: Number.POSITIVE_INFINITY,
        user_photos_attached: -3,
        camera_scope: "wide",
        context_refreshed: "yes",
        included_sections: "not-array",
      },
    }));
    assert.deepEqual(
      await runGrowboxAiAnalysis(badValsHass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
      }),
      {},
    );

    // Multi-target results[] unwraps the first valid entry and falls back when results[0] is non-record.
    const { hass: multiHass } = makeHass(async () => ({
      response: {
        results: [{ growbox: "Tent A", turn_number: 1, max_turns: 6, analysis: "Report A" }],
        analysis: "Report A",
      },
    }));
    assert.deepEqual(
      await runGrowboxAiAnalysis(multiHass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
      }),
      { growbox: "Tent A", turn_number: 1, max_turns: 6, analysis: "Report A" },
    );

    const { hass: emptyMultiHass } = makeHass(async () => ({
      response: { results: [null], analysis: "Fallback" },
    }));
    assert.deepEqual(
      await runGrowboxAiAnalysis(emptyMultiHass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
      }),
      { analysis: "Fallback" },
    );
  });

  it("sanitizes saveAiCheckToJournal payloads and validates response payloads", async () => {
    const { hass, callWS } = makeHass(async () => ({
      entry_id: "  saved-42  ",
      run_id: "  run-7  ",
      timestamp_utc: 12345,
      run_day: Number.NaN,
      title: null,
      content: null,
      snapshot_status: 99,
      snapshot_paths: ["snapshots/1.jpg", " ", 42, "snapshots/1.jpg"],
    }));

    const res = await saveAiCheckToJournal(hass, {
      growbox: "   ",
      entityId: "   ",
      title: "  Saved Title  ",
      content: "  ### Body  ",
      aiMetadata: {
        source: "ai",
        ai_task_entity: "  ai_task.local  ",
        language: null,
        focus: "   ",
        included_sections: ["live_climate", "live_climate", ""],
        camera_attached: true,
        user_photos_attached: Number.POSITIVE_INFINITY,
        turn_count: 0,
      },
      uploadedPhotos: [makePhoto({ base64: "   " })],
    });

    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "kraut_control/save_ai_check_to_journal",
      title: "Saved Title",
      content: "### Body",
      ai_metadata: {
        source: "ai",
        ai_task_entity: "ai_task.local",
        language: null,
        focus: null,
        included_sections: ["live_climate"],
        camera_attached: true,
      },
      attach_camera_snapshot: false,
    });
    assert.deepEqual(res, {
      entry_id: "saved-42",
      run_id: "run-7",
      timestamp_utc: "",
      run_day: 0,
      content: "### Body",
      snapshot_status: null,
      snapshot_paths: ["snapshots/1.jpg"],
    });

    // Non-record aiMetadata defaults cleanly to { source: "ai" } and sparse response defaults fields.
    const { hass: sparseHass, callWS: sparseWs } = makeHass(async () => ({
      entry_id: "e-sparse",
    }));
    const sparseRes = await saveAiCheckToJournal(sparseHass, {
      title: "",
      content: "Body only",
      aiMetadata: null as unknown as JournalAiMetadata,
    });
    assert.deepEqual(sparseWs.mock.calls[0][0].ai_metadata, { source: "ai" });
    assert.equal("title" in sparseWs.mock.calls[0][0], false);
    assert.deepEqual(sparseRes, {
      entry_id: "e-sparse",
      run_id: "",
      timestamp_utc: "",
      run_day: 0,
      content: "Body only",
      snapshot_status: null,
      snapshot_paths: [],
    });

    // Malformed / prototype-inherited save responses throw localized errors.
    const protoEntry = Object.create({ entry_id: "from-proto" });
    for (const badResp of [null, "ok", [], {}, { entry_id: "   " }, protoEntry]) {
      const { hass: badHass } = makeHass(async () => badResp, { language: "en" });
      await assert.rejects(
        () =>
          saveAiCheckToJournal(badHass, {
            title: "Summary",
            content: "Body",
            aiMetadata: { source: "ai" },
          }),
        /Invalid journal save response/i,
      );
    }
    const { hass: badDeHass } = makeHass(async () => ({}), { language: "de" });
    await assert.rejects(
      () =>
        saveAiCheckToJournal(badDeHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      /Ungültige Antwort beim Speichern ins Journal/i,
    );
  });
});

describe("error normalization, timeouts, and AbortSignal cancellation", () => {
  it("normalizes HA error objects, nested errors, strings, nullish values, and prevents [object Object]", async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    const cases: Array<{ thrown: unknown; expected: string; lang?: string }> = [
      {
        thrown: { code: "home_assistant_error", message: "Max output tokens reached" },
        expected: "Max output tokens reached",
      },
      {
        thrown: { error: { message: "Nested HA failure" } },
        expected: "Nested HA failure",
      },
      {
        thrown: { message: "[object Object]", code: "bad_gateway" },
        expected: "bad_gateway",
      },
      {
        thrown: { message: "[object Object]" },
        expected: "Unknown error",
      },
      {
        thrown: new Error("[object Object]"),
        expected: "Error",
      },
      {
        thrown: new Error("  trimmed error  "),
        expected: "trimmed error",
      },
      {
        thrown: "Rate limited by provider",
        expected: "Rate limited by provider",
      },
      {
        thrown: "   ",
        expected: "Unknown error",
      },
      {
        thrown: null,
        expected: "Unknown error",
      },
      {
        thrown: undefined,
        expected: "Unbekannter Fehler",
        lang: "de",
      },
      {
        thrown: circular,
        expected: "Unbekannter Fehler",
        lang: "de-AT",
      },
    ];

    for (const tc of cases) {
      const { hass } = makeHass(
        async () => {
          throw tc.thrown;
        },
        tc.lang ? { language: tc.lang } : {},
      );
      let caught: unknown;
      try {
        await runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof Error);
      assert.equal(caught.message, tc.expected);
      assert.equal(caught.message.includes("[object Object]"), false);
    }

    // Preserves Error instance identity when message is already normalized, and preserves DOMException AbortError.
    const exactErr = new Error("Exact backend message");
    const { hass: exactHass } = makeHass(async () => {
      throw exactErr;
    });
    await assert.rejects(
      () =>
        saveAiCheckToJournal(exactHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) => err === exactErr,
    );

    const domAbort = new DOMException("Socket closed", "AbortError");
    const { hass: abortHass } = makeHass(async () => {
      throw domAbort;
    });
    await assert.rejects(
      () =>
        saveAiCheckToJournal(abortHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
        }),
      (err: unknown) => err === domAbort && isAbortError(err),
    );
  });

  it("handles synchronous throws from callWS and synchronous abort before throw or rejection", async () => {
    // 1) Synchronous throw from callWS normalizes into Error.
    const syncThrowHass: HomeAssistant = {
      language: "en",
      callWS: () => {
        throw { code: "ws_closed", message: "Socket not open" };
      },
    };
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(syncThrowHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
        }),
      (err: unknown) => err instanceof Error && err.message === "Socket not open",
    );

    // 2) Synchronous abort followed by synchronous throw yields AbortError.
    const syncAbortThrowCtrl = new AbortController();
    const syncAbortThrowHass: HomeAssistant = {
      language: "en",
      callWS: () => {
        syncAbortThrowCtrl.abort("cancelled_sync");
        throw new Error("should be masked by abort");
      },
    };
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(syncAbortThrowHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
          signal: syncAbortThrowCtrl.signal,
        }),
      (err: unknown) => isAbortError(err) && (err as Error).cause === "cancelled_sync",
    );

    // 3) Synchronous abort followed by rejecting promise suppresses unhandled rejection.
    const syncAbortRejCtrl = new AbortController();
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      const syncAbortRejHass: HomeAssistant = {
        language: "en",
        callWS: () => {
          syncAbortRejCtrl.abort();
          return Promise.reject(new Error("late failure after sync abort"));
        },
      };
      await assert.rejects(
        () =>
          runGrowboxAiAnalysis(syncAbortRejHass, {
            statusEntityId: "sensor.tent_status",
            focus: "",
            selectedSections: null,
            availableSections: [],
            photos: [],
            signal: syncAbortRejCtrl.signal,
          }),
        (err: unknown) => isAbortError(err),
      );
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(unhandled.length, 0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("handles async abort, timeout clamping, expired sequential budget, and late promise settlement", async () => {
    vi.useFakeTimers();

    // 1) Huge finite timeoutMs clamps to 2^31 - 1 ms instead of overflowing setTimeout to 1 ms.
    let resolveHuge: ((val: unknown) => void) | null = null;
    const { hass: hugeHass } = makeHass(
      () =>
        new Promise((resolve) => {
          resolveHuge = resolve;
        }),
    );
    const hugePromise = runGrowboxAiAnalysis(hugeHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [],
      timeoutMs: Number.MAX_SAFE_INTEGER,
    });
    vi.advanceTimersByTime(5_000);
    (resolveHuge as ((val: unknown) => void) | null)?.({ response: { analysis: "survived" } });
    assert.deepEqual(await hugePromise, { analysis: "survived" });

    // 2) Non-finite/non-positive timeoutMs falls back to default, and localized timeout formats all {seconds} tokens.
    let rejectLateTimeout: ((err: unknown) => void) | null = null;
    const { hass: timeoutDeHass } = makeHass(
      () =>
        new Promise((_resolve, reject) => {
          rejectLateTimeout = reject;
        }),
      { language: "de" },
    );
    const defaultDeTimeout = runGrowboxAiAnalysis(timeoutDeHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [],
      timeoutMs: Number.NaN,
      timeoutMessage: "   ",
    });
    const defaultDeCheck = assert.rejects(() => defaultDeTimeout, /KI-Analyse abgelaufen/i);
    vi.advanceTimersByTime(120_000);
    await defaultDeCheck;
    // Late rejection after timeout must be swallowed cleanly without unhandledRejection.
    (rejectLateTimeout as ((err: unknown) => void) | null)?.(new Error("late rejection"));

    // Custom template replaces all {seconds} occurrences and trims surrounding whitespace.
    let resolveLateSave: ((val: unknown) => void) | null = null;
    const { hass: saveTimeoutHass } = makeHass(
      () =>
        new Promise((resolve) => {
          resolveLateSave = resolve;
        }),
      { language: "de" },
    );
    const saveCustomTimeout = saveAiCheckToJournal(saveTimeoutHass, {
      title: "Title",
      content: "Body",
      aiMetadata: { source: "ai" },
      timeoutMs: 2_500,
      timeoutMessage: "  Limit {seconds}s ({seconds} sec)  ",
    });
    const saveCustomCheck = assert.rejects(
      () => saveCustomTimeout,
      (err: unknown) => err instanceof Error && err.message === "Limit 3s (3 sec)",
    );
    vi.advanceTimersByTime(2_500);
    await saveCustomCheck;
    // Late resolution after timeout is safely ignored.
    (resolveLateSave as ((val: unknown) => void) | null)?.(validSavePayload());

    // Default German & English save timeout messages.
    const saveDeDefault = saveAiCheckToJournal(saveTimeoutHass, {
      title: "Title",
      content: "Body",
      aiMetadata: { source: "ai" },
      timeoutMs: -1,
    });
    const saveDeCheck = assert.rejects(() => saveDeDefault, /Speichern ins Journal abgelaufen/i);
    vi.advanceTimersByTime(60_000);
    await saveDeCheck;

    const { hass: saveEnHass } = makeHass(() => new Promise(() => {}), { language: "en" });
    const saveEnDefault = saveAiCheckToJournal(saveEnHass, {
      title: "Title",
      content: "Body",
      aiMetadata: { source: "ai" },
      timeoutMs: 50,
    });
    const saveEnCheck = assert.rejects(
      () => saveEnDefault,
      /Saving AI check to journal timed out/i,
    );
    vi.advanceTimersByTime(50);
    await saveEnCheck;

    // 3) Async abort on saveAiCheckToJournal and pre-aborted signal on saveAiCheckToJournal.
    const preAbortedSave = new AbortController();
    preAbortedSave.abort();
    await assert.rejects(
      () =>
        saveAiCheckToJournal(saveEnHass, {
          title: "Title",
          content: "Body",
          aiMetadata: { source: "ai" },
          signal: preAbortedSave.signal,
        }),
      (err: unknown) => isAbortError(err),
    );

    const asyncSaveAbort = new AbortController();
    const pendingSave = saveAiCheckToJournal(saveEnHass, {
      title: "Title",
      content: "Body",
      aiMetadata: { source: "ai" },
      signal: asyncSaveAbort.signal,
    });
    asyncSaveAbort.abort("navigated_away");
    await assert.rejects(
      () => pendingSave,
      (err: unknown) => isAbortError(err) && (err as Error).cause === "navigated_away",
    );

    // 4) Budget exhausted during photo 1 upload stops before photo 2 or analyze_growbox is invoked.
    const { hass: budgetHass, callWS: budgetWs } = makeHass(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        vi.advanceTimersByTime(100);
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
      /timed out/i,
    );
    // Only the first upload ran; the expired budget prevented a second WS call.
    assert.equal(budgetWs.mock.calls.length, 1);

    // 5) Abort triggered asynchronously between photo 1 upload and photo 2 upload skips photo 2.
    const betweenUploadsCtrl = new AbortController();
    let resolveUpload1: ((val: unknown) => void) | null = null;
    const { hass: betweenHass, callWS: betweenWs } = makeHass((msg) => {
      if (msg.type === "kraut_control/ai_upload_photo" && msg.data === "AAA") {
        return new Promise((resolve) => {
          resolveUpload1 = resolve;
        });
      }
      return Promise.resolve({ response: { analysis: "should-not-run" } });
    });
    const betweenPromise = runGrowboxAiAnalysis(betweenHass, {
      statusEntityId: "sensor.tent_status",
      focus: "",
      selectedSections: null,
      availableSections: [],
      photos: [makePhoto({ id: "p1", base64: "AAA" }), makePhoto({ id: "p2", base64: "BBB" })],
      signal: betweenUploadsCtrl.signal,
    });
    await Promise.resolve();
    betweenUploadsCtrl.abort();
    (resolveUpload1 as ((val: unknown) => void) | null)?.({
      media_content_id: "media-source://kraut_control/ai_upload/p1",
    });
    await assert.rejects(
      () => betweenPromise,
      (err: unknown) => isAbortError(err),
    );
    assert.equal(betweenWs.mock.calls.length, 1);
  });

  it("falls back to Date.now when performance.now is unavailable and respects abort triggered between uploads", async () => {
    const origPerf = Object.getOwnPropertyDescriptor(globalThis, "performance");
    Object.defineProperty(globalThis, "performance", {
      configurable: true,
      value: undefined,
    });
    try {
      const { hass } = makeHass(async () => ({ response: { analysis: "date-now-ok" } }));
      const res = await runGrowboxAiAnalysis(hass, {
        statusEntityId: "sensor.tent_status",
        focus: "",
        selectedSections: null,
        availableSections: [],
        photos: [],
      });
      assert.deepEqual(res, { analysis: "date-now-ok" });
    } finally {
      if (origPerf) {
        Object.defineProperty(globalThis, "performance", origPerf);
      }
    }

    // Abort flipped after photo 1 settles (before callWithTimeout runs for photo 2).
    const stepCtrl = new AbortController();
    const { hass: stepHass, callWS: stepWs } = makeHass(async (msg) => {
      if (msg.type === "kraut_control/ai_upload_photo") {
        // Trigger abort when the upload response is inspected, right before photo 2 begins.
        return {
          get media_content_id() {
            stepCtrl.abort("between_uploads");
            return "media-source://kraut_control/ai_upload/p1";
          },
          media_content_type: "image/jpeg",
        };
      }
      return { response: { analysis: "never" } };
    });
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(stepHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ id: "p1", base64: "AAA" }), makePhoto({ id: "p2", base64: "BBB" })],
          signal: stepCtrl.signal,
        }),
      (err: unknown) => isAbortError(err) && (err as Error).cause === "between_uploads",
    );
    assert.equal(stepWs.mock.calls.length, 1);

    // Explicit language override wins over hass.language for localized error & timeout messages.
    const { hass: overrideHass } = makeHass(
      async () => {
        throw null;
      },
      { language: "en" },
    );
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(overrideHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
          language: "de",
        }),
      (err: unknown) => err instanceof Error && err.message === "Unbekannter Fehler",
    );
    await assert.rejects(
      () =>
        saveAiCheckToJournal(overrideHass, {
          title: "Summary",
          content: "Body",
          aiMetadata: { source: "ai" },
          language: "de",
        }),
      (err: unknown) => err instanceof Error && err.message === "Unbekannter Fehler",
    );
  });
});
