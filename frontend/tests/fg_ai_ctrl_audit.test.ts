import assert from "node:assert/strict";
import type { ReactiveControllerHost } from "lit";
import { afterEach, describe, expectTypeOf, it, vi } from "vitest";

import type { AiHistoryTurnPayload } from "../src/cards/field_guide/ai_client.ts";
import {
  type CameraSkippedReason,
  FieldGuideAiController,
  type SerializedTentAiState,
} from "../src/cards/field_guide/ai_controller.ts";
import { AI_MAX_PHOTOS, AI_MAX_TURNS } from "../src/cards/field_guide/constants.ts";
import type {
  AiAnalysisResult,
  AiPhotoDraft,
  FieldGuideLocale,
  TentAiState,
} from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, TentContext } from "../src/types.ts";
import { createMockHass } from "./dom_helper.ts";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeHost(): {
  host: ReactiveControllerHost;
  requestUpdate: ReturnType<typeof vi.fn<() => void>>;
} {
  const requestUpdate = vi.fn<() => void>();
  const host: ReactiveControllerHost = {
    addController() {},
    removeController() {},
    requestUpdate,
    updateComplete: Promise.resolve(true),
  };
  return { host, requestUpdate };
}

function makeLocale(overrides: Partial<FieldGuideLocale["ui"]> = {}): FieldGuideLocale {
  return {
    number_locale: "en-US",
    ui: {
      ai_title: "AI Grow Check",
      ai_user_label: "Question",
      ai_general_check_label: "General check",
      ai_assistant_label: "AI Grow Check",
      ai_timeout_error: "Timed out after {seconds}s.",
      ai_photo_error: "Photo failed:",
      ai_photo_err_empty: "Empty file.",
      ai_photo_err_read: "Read failed.",
      ai_photo_err_decode: "Decode failed.",
      ai_photo_err_type: "Bad type ({type}).",
      ai_photo_err_type_hint: "Use JPEG/PNG/WebP.",
      ai_photo_err_too_large: "Too large ({max_mb} MB).",
      ai_photo_err_encode: "Encode failed.",
      ...overrides,
    },
    triage_zones: [],
    chapters: [],
    glossary: [],
  } as unknown as FieldGuideLocale;
}

function makeCtx(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "tent_1",
    name: "Flower Tent",
    ai_task_entity: "ai_task.local_llm",
    ai_sections: ["live_climate", "statistics", "hardware", "camera"],
    camera_count: 1,
    can_capture_snapshot_now: true,
    is_lights_on: true,
    entities: { status: "sensor.tent_1_status" },
    ...overrides,
  };
}

function makePhoto(overrides: Partial<AiPhotoDraft> = {}): AiPhotoDraft {
  return {
    id: "ph-1",
    name: "leaf.jpg",
    previewUrl: "data:image/jpeg;base64,AAAA",
    base64: "AAAA",
    mimeType: "image/jpeg",
    ...overrides,
  };
}

function makeJpegFile(name = "leaf.jpg"): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], name, {
    type: "image/jpeg",
  });
}

function makeHass(
  handler: (msg: Record<string, unknown>) => Promise<unknown> | unknown,
  states: HomeAssistant["states"] = {
    "sensor.tent_1_status": { state: "optimal", attributes: { is_lights_on: true } },
  },
): {
  hass: HomeAssistant;
  callWS: ReturnType<typeof vi.fn<(msg: Record<string, unknown>) => Promise<unknown>>>;
} {
  const callWS = vi.fn((msg: Record<string, unknown>) => Promise.resolve(handler(msg)));
  const { hass } = createMockHass({
    states,
    callWS: <T = unknown>(msg: Record<string, unknown>) => callWS(msg) as Promise<T>,
  });
  return { hass, callWS };
}

function makeController(opts?: {
  hass?: HomeAssistant | null;
  locale?: FieldGuideLocale | null;
  lang?: string;
}) {
  const { host, requestUpdate } = makeHost();
  const persistSession = vi.fn<() => void>();
  let currentHass: HomeAssistant | null = opts?.hass ?? null;
  let currentLocale: FieldGuideLocale | null =
    opts && "locale" in opts ? (opts.locale ?? null) : makeLocale();
  const ctrl = new FieldGuideAiController(host, {
    getHass: () => currentHass,
    getLocale: () => currentLocale,
    ...(opts?.lang !== undefined ? { getLang: () => opts.lang as string } : {}),
    persistSession,
  });
  return {
    ctrl,
    host,
    requestUpdate,
    persistSession,
    setHass: (next: HomeAssistant | null) => {
      currentHass = next;
    },
    setLocale: (next: FieldGuideLocale | null) => {
      currentLocale = next;
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("../src/cards/field_guide/ai_client.ts");
  vi.doUnmock("../src/cards/field_guide/image_resize.ts");
  vi.doUnmock("../src/shared/clipboard.ts");
});

describe("type contracts and Map-backed tent key isolation", () => {
  it("exports CameraSkippedReason matching backend values and isolates prototype-colliding tent keys", () => {
    expectTypeOf<CameraSkippedReason>().toEqualTypeOf<
      "disabled" | "no_camera" | "dark_period_guard" | "camera_unavailable"
    >();
    expectTypeOf<readonly AiHistoryTurnPayload[]>().toExtend<
      readonly { readonly role: "user" | "assistant"; readonly content: string }[]
    >();

    const { ctrl } = makeController();
    const protoCtx = makeCtx({ entry_id: "__proto__", name: "Proto Tent" });
    const ctorCtx = makeCtx({ entry_id: "constructor", name: "Ctor Tent" });
    const toStringCtx = makeCtx({ entry_id: "toString", name: "ToString Tent" });
    const nameFallbackCtx = makeCtx({ entry_id: "   ", name: "  Named Tent  " });
    const blankCtx = makeCtx({ entry_id: "  ", name: "   " });

    const defaultState = ctrl.stateFor(null);
    assert.strictEqual(ctrl.stateFor(blankCtx), defaultState);
    assert.strictEqual(ctrl.stateFor(nameFallbackCtx), ctrl.stateFor(nameFallbackCtx));

    ctrl.setFocus(protoCtx, "Proto focus");
    ctrl.setFocus(ctorCtx, "Ctor focus");
    ctrl.setFocus(toStringCtx, "ToString focus");

    assert.equal(ctrl.stateFor(protoCtx).focus, "Proto focus");
    assert.equal(ctrl.stateFor(ctorCtx).focus, "Ctor focus");
    assert.equal(ctrl.stateFor(toStringCtx).focus, "ToString focus");
    assert.equal(Object.hasOwn(Object.prototype, "focus"), false);

    const serialized = ctrl.serialize();
    assert.equal(Object.getPrototypeOf(serialized), Object.prototype);
    assert.equal(Object.hasOwn(serialized, "__proto__"), true);
    assert.equal(Object.hasOwn(serialized, "constructor"), true);
    assert.equal(Object.hasOwn(serialized, "toString"), true);
    const ctorEntry = Object.getOwnPropertyDescriptor(serialized, "constructor")?.value as
      | SerializedTentAiState
      | undefined;
    assert.equal(ctorEntry?.focus, "Ctor focus");

    const { ctrl: restoredCtrl } = makeController();
    restoredCtrl.restore(serialized);
    assert.equal(restoredCtrl.stateFor(protoCtx).focus, "Proto focus");
    assert.equal(restoredCtrl.stateFor(ctorCtx).focus, "Ctor focus");
    assert.equal(restoredCtrl.stateFor(toStringCtx).focus, "ToString focus");
  });
});

describe("controller setters, section selection, and busy/saving guards", () => {
  it("enforces idempotency, validation, and busy/saving guards across setters", () => {
    const { ctrl, requestUpdate, persistSession } = makeController();
    const ctx = makeCtx();
    const st = ctrl.stateFor(ctx);

    assert.deepEqual(ctrl.availableSections(ctx), [
      "live_climate",
      "statistics",
      "hardware",
      "camera",
    ]);

    // setFocus
    ctrl.setFocus(ctx, "Check VPD");
    assert.equal(st.focus, "Check VPD");
    assert.equal(persistSession.mock.calls.length, 1);
    ctrl.setFocus(ctx, "Check VPD");
    assert.equal(persistSession.mock.calls.length, 1);
    st.busy = true;
    ctrl.setFocus(ctx, "Ignored while busy");
    assert.equal(st.focus, "Check VPD");
    st.busy = false;

    // setFollowupText
    ctrl.setFollowupText(ctx, "Next step?");
    assert.equal(st.followupText, "Next step?");
    const updatesAfterFollowup = requestUpdate.mock.calls.length;
    ctrl.setFollowupText(ctx, "Next step?");
    assert.equal(requestUpdate.mock.calls.length, updatesAfterFollowup);
    st.saving = true;
    ctrl.setFollowupText(ctx, "Blocked while saving");
    assert.equal(st.followupText, "Next step?");
    st.saving = false;
    st.busy = true;
    ctrl.setFollowupText(ctx, "Blocked while busy");
    assert.equal(st.followupText, "Next step?");
    st.busy = false;

    // setRefreshContext
    ctrl.setRefreshContext(ctx, true);
    assert.equal(st.refreshContext, true);
    ctrl.setRefreshContext(ctx, true);
    st.saving = true;
    ctrl.setRefreshContext(ctx, false);
    assert.equal(st.refreshContext, true);
    st.saving = false;
    st.busy = true;
    ctrl.setRefreshContext(ctx, false);
    assert.equal(st.refreshContext, true);
    st.busy = false;

    // setCameraScope
    ctrl.setCameraScope(ctx, "all");
    assert.equal(st.cameraScope, "all");
    ctrl.setCameraScope(ctx, "all");
    ctrl.setCameraScope(ctx, "invalid" as unknown as "primary");
    assert.equal(st.cameraScope, "all");
    st.busy = true;
    ctrl.setCameraScope(ctx, "primary");
    assert.equal(st.cameraScope, "all");
    st.busy = false;
    ctrl.setCameraScope(ctx, "primary");
    assert.equal(st.cameraScope, "primary");

    // setSourcesOpen
    ctrl.setSourcesOpen(true);
    assert.equal(ctrl.sourcesOpen, true);
    const updatesAfterSources = requestUpdate.mock.calls.length;
    ctrl.setSourcesOpen(true);
    assert.equal(requestUpdate.mock.calls.length, updatesAfterSources);

    // toggleSection & resetSections
    ctrl.resetSections(ctx); // no-op when already null
    ctrl.toggleSection(ctx, "unknown_section");
    assert.equal(st.selectedSections, null);
    ctrl.toggleSection(ctx, "camera");
    assert.deepEqual(st.selectedSections, ["live_climate", "statistics", "hardware"]);
    st.busy = true;
    ctrl.toggleSection(ctx, "camera");
    ctrl.resetSections(ctx);
    assert.deepEqual(st.selectedSections, ["live_climate", "statistics", "hardware"]);
    st.busy = false;
    ctrl.toggleSection(ctx, "camera");
    assert.equal(st.selectedSections, null);
    ctrl.toggleSection(ctx, "hardware");
    ctrl.resetSections(ctx);
    assert.equal(st.selectedSections, null);

    // clearPhotoError & removePhoto
    ctrl.clearPhotoError(ctx);
    st.photoError = "Bad image";
    ctrl.clearPhotoError(ctx);
    assert.equal(st.photoError, null);

    st.photos = [makePhoto({ id: "p1" }), makePhoto({ id: "p2" })];
    const updatesBeforeRemove = requestUpdate.mock.calls.length;
    ctrl.removePhoto(ctx, "missing");
    assert.equal(requestUpdate.mock.calls.length, updatesBeforeRemove);
    st.busy = true;
    ctrl.removePhoto(ctx, "p1");
    st.busy = false;
    st.saving = true;
    ctrl.removePhoto(ctx, "p1");
    st.saving = false;
    assert.equal(st.photos.length, 2);
    ctrl.removePhoto(ctx, "p1");
    assert.deepEqual(
      st.photos.map((p) => p.id),
      ["p2"],
    );
  });
});

describe("photo uploads, caps, mixed-batch errors, and async race protection", () => {
  it("enforces photo limits, preserves mixed-batch errors, and clears photoError on clean batches", async () => {
    const { ctrl, setLocale } = makeController();
    const ctx = makeCtx();
    const st = ctrl.stateFor(ctx);

    // Guard clauses: null files, empty files, disconnected, busy, saving
    await ctrl.addPhotos(ctx, null as unknown as File[]);
    await ctrl.addPhotos(ctx, []);
    ctrl.hostDisconnected();
    await ctrl.addPhotos(ctx, [makeJpegFile()]);
    ctrl.hostConnected();
    st.busy = true;
    await ctrl.addPhotos(ctx, [makeJpegFile()]);
    st.busy = false;
    st.saving = true;
    await ctrl.addPhotos(ctx, [makeJpegFile()]);
    st.saving = false;
    assert.equal(st.photos.length, 0);

    // Mixed batch: [bad, good] keeps bad-file error while attaching good photo; unnamed file gets fallback name
    const badFile = new File(["plain text"], "bad.txt", { type: "text/plain" });
    const unnamedGood = makeJpegFile("   ");
    await ctrl.addPhotos(ctx, [badFile, unnamedGood]);
    assert.equal(st.photos.length, 1);
    assert.equal(st.photos[0].name, "photo.jpg");
    assert.ok(st.photoError?.startsWith("Photo failed:"));

    // Clean subsequent batch clears prior photoError and caps at AI_MAX_PHOTOS
    setLocale(null);
    await ctrl.addPhotos(ctx, [
      makeJpegFile("two.jpg"),
      makeJpegFile("three.jpg"),
      makeJpegFile("four.jpg"),
    ]);
    assert.equal(st.photos.length, AI_MAX_PHOTOS);
    assert.equal(st.photoError, null);

    // Already at AI_MAX_PHOTOS -> early no-op
    await ctrl.addPhotos(ctx, [makeJpegFile("five.jpg")]);
    assert.equal(st.photos.length, AI_MAX_PHOTOS);

    // Null locale error prefix fallback
    st.photos = [];
    await ctrl.addPhotos(ctx, [badFile]);
    const fallbackPhotoErr: string | null = ctrl.stateFor(ctx).photoError;
    assert.ok(fallbackPhotoErr?.startsWith("Could not attach photo:"));
  });

  it("drops stale photo resizes across disconnect, reconnect, resetScope, busy/saving, and concurrent cap overflow", async () => {
    const deferreds: Array<Deferred<{ base64: string; previewUrl: string; mimeType: string }>> = [];
    vi.doMock("../src/cards/field_guide/image_resize.ts", () => ({
      resizeImageFileToJpegBase64: vi.fn(() => {
        const d = makeDeferred<{ base64: string; previewUrl: string; mimeType: string }>();
        deferreds.push(d);
        return d.promise;
      }),
    }));
    const { FieldGuideAiController: FreshCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );

    const { host, requestUpdate } = makeHost();
    const ctrl = new FreshCtrl(host, {
      getHass: () => null,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    const ctx = makeCtx();

    // 1. Stale after resize resolves due to hostDisconnected() + hostConnected() (disconnectSeq mismatch)
    const p1 = ctrl.addPhotos(ctx, [makeJpegFile("a.jpg"), makeJpegFile("b.jpg")]);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    const updatesBefore = requestUpdate.mock.calls.length;
    deferreds.shift()?.resolve({
      base64: "AAA",
      previewUrl: "data:image/jpeg;base64,AAA",
      mimeType: "image/jpeg",
    });
    await p1;
    assert.equal(ctrl.stateFor(ctx).photos.length, 0);
    assert.equal(requestUpdate.mock.calls.length, updatesBefore);

    // 2. Stale error after disconnect is ignored
    const pErr = ctrl.addPhotos(ctx, [makeJpegFile("err.jpg")]);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.hostDisconnected();
    deferreds.shift()?.reject(new Error("decode fail"));
    await pErr;
    assert.equal(ctrl.stateFor(ctx).photoError, null);
    ctrl.hostConnected();

    // 3. Stale after resetScope() replaces TentAiState mid-resize
    const pScope = ctrl.addPhotos(ctx, [makeJpegFile("s.jpg")]);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.resetScope();
    deferreds.shift()?.resolve({
      base64: "BBB",
      previewUrl: "data:image/jpeg;base64,BBB",
      mimeType: "image/jpeg",
    });
    await pScope;
    assert.equal(ctrl.stateFor(ctx).photos.length, 0);

    // 4. Busy starting mid-batch breaks before second file
    const st = ctrl.stateFor(ctx);
    const pBusy = ctrl.addPhotos(ctx, [makeJpegFile("f1.jpg"), makeJpegFile("f2.jpg")]);
    await new Promise((r) => setTimeout(r, 0));
    deferreds.shift()?.resolve({
      base64: "C1",
      previewUrl: "data:image/jpeg;base64,C1",
      mimeType: "image/jpeg",
    });
    await new Promise((r) => setTimeout(r, 0));
    st.busy = true;
    deferreds.shift()?.resolve({
      base64: "C2",
      previewUrl: "data:image/jpeg;base64,C2",
      mimeType: "image/jpeg",
    });
    await pBusy;
    assert.equal(st.photos.length, 1);
    st.busy = false;

    // 5. Concurrent addPhotos filling up to AI_MAX_PHOTOS breaks loop on cap (pre-resize and post-resize)
    st.photos = [makePhoto({ id: "exist-1" })];
    const pCapA = ctrl.addPhotos(ctx, [makeJpegFile("ca1.jpg"), makeJpegFile("ca2.jpg")]);
    const pCapB = ctrl.addPhotos(ctx, [makeJpegFile("cb1.jpg"), makeJpegFile("cb2.jpg")]);
    await new Promise((r) => setTimeout(r, 0));
    // Resolve first deferred from A -> pushes photo #2 and starts ca2.jpg (deferreds[2])
    deferreds.shift()?.resolve({
      base64: "D1",
      previewUrl: "data:image/jpeg;base64,D1",
      mimeType: "image/jpeg",
    });
    await new Promise((r) => setTimeout(r, 0));
    // Resolve first deferred from B -> pushes photo #3 (reaches AI_MAX_PHOTOS), B breaks before cb2.jpg
    deferreds.shift()?.resolve({
      base64: "D2",
      previewUrl: "data:image/jpeg;base64,D2",
      mimeType: "image/jpeg",
    });
    await new Promise((r) => setTimeout(r, 0));
    // Resolve A's in-flight ca2.jpg -> hits post-resize AI_MAX_PHOTOS cap break
    deferreds.shift()?.resolve({
      base64: "D3",
      previewUrl: "data:image/jpeg;base64,D3",
      mimeType: "image/jpeg",
    });
    await Promise.all([pCapA, pCapB]);
    assert.equal(st.photos.length, AI_MAX_PHOTOS);

    // 6. Stale after dynamic import resolves (saving becomes true during import)
    st.photos = [];
    const pSaving = ctrl.addPhotos(ctx, [makeJpegFile("sav.jpg")]);
    st.saving = true;
    await pSaving;
    assert.equal(st.photos.length, 0);
    st.saving = false;
  });

  it("handles dynamic import failure of image_resize.ts safely when active or stale", async () => {
    vi.resetModules();
    vi.doMock("../src/cards/field_guide/image_resize.ts", async () => {
      throw new Error("chunk load failed");
    });
    const { FieldGuideAiController: FreshCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const { host, requestUpdate } = makeHost();
    const ctrl = new FreshCtrl(host, {
      getHass: () => null,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    const ctx = makeCtx();

    await ctrl.addPhotos(ctx, [makeJpegFile("a.jpg")]);
    assert.ok(ctrl.stateFor(ctx).photoError?.startsWith("Photo failed: "));
    assert.ok(requestUpdate.mock.calls.length >= 1);

    // Disconnect before import rejection settles -> ignored cleanly
    ctrl.stateFor(ctx).photoError = null;
    const pStale = ctrl.addPhotos(ctx, [makeJpegFile("b.jpg")]);
    ctrl.hostDisconnected();
    await pStale;
    assert.equal(ctrl.stateFor(ctx).photoError, null);
  });
});

describe("clipboard copy, error resilience, sequence guards, and timer cleanup", () => {
  it("handles targeted/fallback copy, clipboard rejections, superseding calls, and disconnect cleanup", async () => {
    const clipDeferreds: Array<Deferred<boolean>> = [];
    let throwNext = false;
    vi.doMock("../src/shared/clipboard.ts", () => ({
      writeTextToClipboard: vi.fn(async () => {
        if (throwNext) {
          throwNext = false;
          throw new Error("clipboard crashed");
        }
        const d = makeDeferred<boolean>();
        clipDeferreds.push(d);
        return d.promise;
      }),
    }));
    const { FieldGuideAiController: FreshCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const { host, requestUpdate } = makeHost();
    const ctrl = new FreshCtrl(host, {
      getHass: () => null,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    const ctx = makeCtx();
    const st = ctrl.stateFor(ctx);
    st.result = { analysis: "Summary analysis" };
    st.messages = [
      { id: "u1", role: "user", content: "Q1", timestamp: "" },
      { id: "a1", role: "assistant", content: "   ", timestamp: "" },
      { id: "a2", role: "assistant", content: "Answer 2", timestamp: "" },
    ];

    // Disconnected copy returns false immediately
    ctrl.hostDisconnected();
    assert.equal(await ctrl.copyResult(ctx, "a2"), false);
    ctrl.hostConnected();

    // Targeted blank or unknown messageId never falls back to ai.result.analysis
    assert.equal(await ctrl.copyResult(ctx, "a1"), false);
    assert.equal(await ctrl.copyResult(ctx, "missing-id"), false);

    // Clipboard throwing returns false cleanly
    throwNext = true;
    assert.equal(await ctrl.copyResult(ctx, "a2"), false);
    assert.equal(ctrl.copied, false);

    // Clipboard returning false keeps copied false
    const pFalse = ctrl.copyResult(ctx);
    clipDeferreds.shift()?.resolve(false);
    assert.equal(await pFalse, false);
    assert.equal(ctrl.copied, false);

    // Untargeted copy falls back to latest assistant message when ai.result is null
    st.result = null;
    vi.useFakeTimers();
    const pFallback = ctrl.copyResult(ctx);
    clipDeferreds.shift()?.resolve(true);
    assert.equal(await pFallback, true);
    assert.equal(ctrl.copied, true);
    assert.equal(ctrl.copiedMessageId, null);

    // Explicit clearCopyState while connected resets copied state and notifies host
    const updatesBeforeClear = requestUpdate.mock.calls.length;
    ctrl.clearCopyState();
    assert.equal(ctrl.copied, false);
    assert.equal(requestUpdate.mock.calls.length, updatesBeforeClear + 1);

    // Timer expires cleanly after 2s
    const pTimed = ctrl.copyResult(ctx);
    clipDeferreds.shift()?.resolve(true);
    assert.equal(await pTimed, true);
    vi.advanceTimersByTime(2000);
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);

    // Superseded copy: second call invalidates first pending promise
    const pFirst = ctrl.copyResult(ctx, "a2");
    const pSecond = ctrl.copyResult(ctx, "a2");
    clipDeferreds.shift()?.resolve(true);
    clipDeferreds.shift()?.resolve(true);
    assert.equal(await pFirst, false);
    assert.equal(await pSecond, true);
    assert.equal(ctrl.copied, true);

    // hostDisconnected cancels active copy timer without calling requestUpdate() while disconnected
    const updatesBeforeDisconnect = requestUpdate.mock.calls.length;
    ctrl.hostDisconnected();
    assert.equal(ctrl.copied, false);
    assert.equal(ctrl.copiedMessageId, null);
    assert.equal(requestUpdate.mock.calls.length, updatesBeforeDisconnect);
    vi.advanceTimersByTime(5000);
    assert.equal(requestUpdate.mock.calls.length, updatesBeforeDisconnect);

    // Disconnecting while clipboard write is still pending returns false
    ctrl.hostConnected();
    const pPending = ctrl.copyResult(ctx, "a2");
    ctrl.hostDisconnected();
    clipDeferreds.shift()?.resolve(true);
    assert.equal(await pPending, false);

    // Empty state returns false
    ctrl.hostConnected();
    st.messages = [];
    assert.equal(await ctrl.copyResult(ctx), false);
  });
});

describe("analyze turn lifecycle, camera_skipped_reason normalization, and cancellation", () => {
  it("normalizes camera_skipped_reason allowlist, bounds turn/photo counts, and runs multi-turn follow-ups", async () => {
    const responses: Array<Record<string, unknown>> = [
      // Turn 1: contradictory camera_attached:true + camera_skipped_reason -> reason stripped; >3 photos capped
      {
        response: {
          growbox: "Flower Tent",
          ai_task_entity: "ai_task.local_llm",
          language: "en",
          focus: "  ",
          generated_at: "2026-06-15T12:00:00Z",
          turn_number: 1,
          max_turns: 6,
          context_refreshed: true,
          context_markdown: "### Frozen Ctx 1",
          camera_attached: true,
          camera_count_attached: 2,
          camera_scope: "all",
          camera_skipped_reason: "dark_period_guard",
          user_photos_attached: 9,
          included_sections: ["live_climate", "camera"],
          analysis: "### Turn 1 Report",
        },
      },
      // Turn 2: follow-up with valid context_markdown update & turn_number fallback
      {
        response: {
          focus: "Check night RH",
          generated_at: "2026-06-15T12:05:00Z",
          context_refreshed: true,
          context_markdown: "### Frozen Ctx 2",
          analysis: "Keep night RH under 55%.",
        },
      },
      // Turn 3: follow-up without context_markdown (retains previous frozenContext) & custom max_turns
      {
        response: {
          turn_number: 3,
          max_turns: 4,
          analysis: "Done.",
        },
      },
    ];
    const wsCalls: Array<Record<string, unknown>> = [];
    const { hass } = makeHass(async (msg) => {
      wsCalls.push(msg);
      if (msg.type === "kraut_control/ai_upload_photo") {
        return {
          media_content_id: `media-source://kraut_control/ai_upload/${wsCalls.length}`,
          media_content_type: "image/jpeg",
          bytes: 16,
        };
      }
      return responses.shift() ?? { response: {} };
    });

    const { ctrl, setLocale } = makeController({ hass, lang: "en" });
    const ctx = makeCtx();
    const st = ctrl.stateFor(ctx);

    // Pre-guards: disconnected, null ctx, missing status, null hass, busy, saving
    ctrl.hostDisconnected();
    await ctrl.runCheck(ctx);
    await ctrl.sendFollowup(ctx, "Ignored");
    ctrl.hostConnected();
    await ctrl.runCheck(null);
    await ctrl.runCheck(makeCtx({ entities: { status: "   " } }));
    await ctrl.sendFollowup(null, "x");
    await ctrl.sendFollowup(makeCtx({ entities: { status: "" } }), "x");
    st.busy = true;
    await ctrl.runCheck(ctx);
    await ctrl.sendFollowup(ctx, "x");
    st.busy = false;
    st.saving = true;
    await ctrl.runCheck(ctx);
    await ctrl.sendFollowup(ctx, "x");
    st.saving = false;
    assert.equal(wsCalls.length, 0);

    // Turn 1 with 4 photos manually injected -> capped to AI_MAX_PHOTOS (3), remaining 4th stays in drafts
    st.photos = [
      makePhoto({ id: "p1" }),
      makePhoto({ id: "p2" }),
      makePhoto({ id: "p3" }),
      makePhoto({ id: "p4" }),
    ];
    st.focus = "Check canopy";
    await ctrl.runCheck(ctx);
    assert.equal(st.result?.camera_skipped_reason, undefined);
    assert.equal(st.result?.user_photos_attached, AI_MAX_PHOTOS);
    assert.equal(st.messages[0].content, "Check canopy");
    assert.equal(st.messages[0].cameraAttached, true);
    assert.equal(st.messages[0].cameraCountAttached, 2);
    assert.equal(st.messages[0].cameraSkippedReason, undefined);
    assert.equal(st.messages[0].userPhotosAttached, AI_MAX_PHOTOS);
    assert.equal(st.lastRunPhotos.length, AI_MAX_PHOTOS);
    assert.deepEqual(
      st.photos.map((p) => p.id),
      ["p4"],
    );

    // Turn 2 follow-up: make user message 0 a blank general check to test history generalLabel mapping
    st.messages[0].isGeneralCheck = false;
    st.messages[0].content = "   ";
    st.refreshContext = true;
    await ctrl.sendFollowup(ctx, "Check night RH");
    assert.equal(st.turnCount, 2);
    assert.equal(st.frozenContext, "### Frozen Ctx 2");
    assert.equal(st.refreshContext, false);
    const turn2Svc = wsCalls.filter((c) => c.service === "analyze_growbox")[1]
      .service_data as Record<string, unknown>;
    const sentHistory = turn2Svc.history as readonly AiHistoryTurnPayload[];
    assert.equal(sentHistory[0].content, "General check");

    // Turn 3 without context_markdown preserves Frozen Ctx 2 and updates maxTurns=4; null locale uses fallback label
    setLocale(null);
    ctrl.setFollowupText(ctx, "Any mold risk?");
    await ctrl.sendFollowup(ctx);
    assert.equal(st.turnCount, 3);
    assert.equal(st.maxTurns, 4);
    assert.equal(st.frozenContext, "### Frozen Ctx 2");
    setLocale(makeLocale());

    // Non-finite turnCount/maxTurns fail closed
    st.turnCount = Number.NaN;
    const beforeNan = wsCalls.length;
    await ctrl.sendFollowup(ctx, "Should not run");
    st.turnCount = 1;
    st.maxTurns = Number.POSITIVE_INFINITY;
    await ctrl.sendFollowup(ctx, "Should not run");
    assert.equal(wsCalls.length, beforeNan);

    // Blank question or null hass -> no-op without mutating followupText
    st.maxTurns = 6;
    await ctrl.sendFollowup(ctx, "   ");
    const { ctrl: noHassCtrl } = makeController({ hass: null });
    await noHassCtrl.runCheck(ctx);
    await noHassCtrl.sendFollowup(ctx, "Should not mutate");
    assert.equal(noHassCtrl.stateFor(ctx).followupText, "");
  });

  it("normalizes all 4 valid camera_skipped_reason values, drops invalid ones, and handles null analysis responses", async () => {
    const skipCases: Array<[unknown, CameraSkippedReason | undefined]> = [
      ["  DISABLED ", "disabled"],
      ["no_camera", "no_camera"],
      ["DARK_PERIOD_GUARD", "dark_period_guard"],
      ["camera_unavailable", "camera_unavailable"],
      [null, undefined],
      ["unexpected_reason", undefined],
    ];
    let idx = 0;
    const { hass } = makeHass(async () => {
      if (idx === skipCases.length) {
        idx += 1;
        // camera_attached: true with omitted camera_count_attached defaults to 0
        return { response: { camera_attached: true, analysis: "Attached without count" } };
      }
      if (idx > skipCases.length) {
        // Non-response payload causes runGrowboxAiAnalysis to return null
        return {};
      }
      const [rawReason] = skipCases[idx++];
      return {
        response: {
          camera_attached: false,
          camera_count_attached: 3,
          camera_skipped_reason: rawReason,
          analysis: "Ok",
        },
      };
    });
    const { ctrl } = makeController({ hass, locale: null });
    const ctx = makeCtx({ ai_task_entity: null, camera_count: undefined });

    for (const [, expected] of skipCases) {
      await ctrl.runCheck(ctx);
      const st = ctrl.stateFor(ctx);
      assert.equal(st.result?.camera_skipped_reason, expected);
      assert.equal(st.result?.camera_count_attached, 0);
      assert.equal(st.messages[0].cameraSkippedReason, expected);
      assert.equal(st.messages[0].cameraCountAttached, 0);
    }

    // camera_attached: true without camera_count_attached falls back to 0
    await ctrl.runCheck(ctx);
    assert.equal(ctrl.stateFor(ctx).messages[0].cameraAttached, true);
    assert.equal(ctrl.stateFor(ctx).messages[0].cameraCountAttached, 0);

    // Null analysis result (empty WS envelope) still produces safe fallback turn pair
    await ctrl.runCheck(ctx);
    const st = ctrl.stateFor(ctx);
    assert.equal(st.result, null);
    assert.equal(st.messages.length, 2);
    assert.equal(st.messages[1].content, "");
    assert.equal(st.turnCount, 1);
    assert.equal(st.maxTurns, AI_MAX_TURNS);
  });

  it("aborts analyze requests on cancelRequest, hostDisconnected, resetScope, restore, and handles missing AbortController and import failures", async () => {
    const capturedSignals: Array<AbortSignal | undefined> = [];
    let pendingCall: Deferred<AiAnalysisResult | null> | null = null;
    let shouldRejectAfterStale = false;

    vi.doMock("../src/cards/field_guide/ai_client.ts", () => ({
      isAbortError: (err: unknown) => err instanceof Error && err.name === "AbortError",
      runGrowboxAiAnalysis: vi.fn(async (_h: HomeAssistant, opts: { signal?: AbortSignal }) => {
        capturedSignals.push(opts.signal);
        pendingCall = makeDeferred<AiAnalysisResult | null>();
        return pendingCall.promise;
      }),
      saveAiCheckToJournal: vi.fn(),
    }));

    const { FieldGuideAiController: FreshCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const { hass } = makeHass(async () => ({}));
    const { host } = makeHost();
    const ctrl = new FreshCtrl(host, {
      getHass: () => hass,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    const ctx = makeCtx();

    // No-op cancelRequest when null / unknown / not busy
    ctrl.cancelRequest(null);
    ctrl.cancelRequest(ctx);

    // 1. Cancel aborts signal and ignores late AbortError
    const p1 = ctrl.runCheck(ctx);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(capturedSignals[0]?.aborted, false);
    ctrl.cancelRequest(ctx);
    assert.equal(capturedSignals[0]?.aborted, true);
    assert.equal(ctrl.stateFor(ctx).busy, false);
    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    (pendingCall as Deferred<AiAnalysisResult | null> | null)?.reject(abortErr);
    await p1;
    assert.equal(ctrl.stateFor(ctx).error, null);

    // 2. Stale non-abort rejection after hostDisconnected is ignored
    const p2 = ctrl.runCheck(ctx);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.hostDisconnected();
    assert.equal(capturedSignals[1]?.aborted, true);
    (pendingCall as Deferred<AiAnalysisResult | null> | null)?.reject(new Error("late failure"));
    await p2;
    assert.equal(ctrl.stateFor(ctx).error, null);
    ctrl.hostConnected();

    // 3. Stale resolution after restore() is ignored and does not clobber restored state
    const p3 = ctrl.runCheck(ctx);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.restore({
      tent_1: {
        focus: "Restored",
        result: null,
        error: null,
        selectedSections: null,
      },
    });
    assert.equal(capturedSignals[2]?.aborted, true);
    (pendingCall as Deferred<AiAnalysisResult | null> | null)?.resolve({ analysis: "Stale" });
    await p3;
    assert.equal(ctrl.stateFor(ctx).focus, "Restored");
    assert.equal(ctrl.stateFor(ctx).result, null);

    // 4. Stale right after dynamic import resolves (cancelled before import settles)
    const pStaleImport = ctrl.runCheck(ctx);
    ctrl.cancelRequest(ctx);
    await pStaleImport;
    assert.equal(capturedSignals.length, 3);

    // 5. Environment without global AbortController runs and completes cleanly
    const origAbortController = globalThis.AbortController;
    try {
      (globalThis as unknown as Record<string, unknown>).AbortController = undefined;
      const pNoAbort = ctrl.runCheck(ctx);
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(capturedSignals[3], undefined);
      (pendingCall as Deferred<AiAnalysisResult | null> | null)?.resolve({ analysis: "Works" });
      await pNoAbort;
      assert.equal(ctrl.stateFor(ctx).result?.analysis, "Works");
    } finally {
      (globalThis as unknown as Record<string, unknown>).AbortController = origAbortController;
    }

    // 6. Dynamic import failure of ai_client.ts sets ai.error when active and ignores when stale
    vi.resetModules();
    vi.doMock("../src/cards/field_guide/ai_client.ts", async () => {
      if (shouldRejectAfterStale) {
        throw new Error("stale chunk err");
      }
      throw new Error("ai_client chunk missing");
    });
    const { FieldGuideAiController: BrokenCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const broken = new BrokenCtrl(host, {
      getHass: () => hass,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    await broken.runCheck(ctx);
    assert.ok((broken.stateFor(ctx).error ?? "").length > 0);

    shouldRejectAfterStale = true;
    broken.stateFor(ctx).error = null;
    const pBrokenStale = broken.runCheck(ctx);
    broken.cancelRequest(ctx);
    await pBrokenStale;
    assert.equal(broken.stateFor(ctx).error, null);
  });
});

describe("Save-to-Journal panel, dark-period camera guard, and AbortSignal cancellation", () => {
  it("derives surrogate-safe titles, guards dark-period camera opt-in, and formats thread/single saves", async () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    const states: Record<string, { state: string; attributes?: Record<string, unknown> }> = {
      "sensor.tent_1_status": { state: "optimal", attributes: { is_lights_on: true } },
    };
    const { hass } = makeHass(async (msg) => {
      wsCalls.push(msg);
      return {
        entry_id: "j-1",
        run_id: "r-1",
        timestamp_utc: "2026-06-15T12:00:00Z",
        run_day: 20,
        text: String(msg.text || ""),
        snapshot_status: null,
        snapshot_paths: [],
      };
    }, states);

    const { ctrl, setLocale } = makeController({ hass });
    const ctx = makeCtx({ entry_id: "  ", name: "Named Box", entities: {} });
    const st = ctrl.stateFor(ctx);

    // openSavePanel guards while busy or saving, and derives heading / short / empty-state titles
    st.busy = true;
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveOpen, false);
    st.busy = false;
    st.saving = true;
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveOpen, false);
    st.saving = false;

    // Empty messages with result.analysis derives heading title; empty messages + null result falls back
    st.messages = [];
    st.result = { analysis: "### **Climate Check**\nDetails" };
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveTitle, "Climate Check");
    st.result = null;
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveTitle, "AI Grow Check");
    // Empty body in latest mode when both messages and result are empty is a safe no-op
    const beforeEmptyLatest = wsCalls.length;
    await ctrl.saveToJournal(ctx);
    assert.equal(wsCalls.length, beforeEmptyLatest);

    // Long ASCII & high-BMP titles (>120 chars) truncate at 117 chars; surrogate pair trims back to 116
    st.messages = [
      { id: "u1", role: "user", content: `${"x".repeat(130)}`, timestamp: "" },
      { id: "a1", role: "assistant", content: "Body", timestamp: "" },
    ];
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveTitle, `${"x".repeat(117)}…`);

    st.messages = [
      {
        id: "u1",
        role: "user",
        content: `${"a".repeat(116)}\uFB01${"z".repeat(20)}`,
        timestamp: "",
      },
      { id: "a1", role: "assistant", content: "Body", timestamp: "" },
    ];
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveTitle, `${"a".repeat(116)}\uFB01…`);

    // Surrogate pair straddling index 116-117 must not emit lone high surrogate
    const emojiTitle = `${"a".repeat(116)}🌿extra text beyond 120 chars`;
    st.messages = [
      { id: "u1", role: "user", content: emojiTitle, timestamp: "" },
      { id: "a1", role: "assistant", content: "### **Heading**", timestamp: "" },
    ];
    ctrl.openSavePanel(ctx, undefined, "missing-id");
    const safeSaveTitle: string = ctrl.stateFor(ctx).saveTitle;
    assert.equal(safeSaveTitle.endsWith("…"), true);
    const beforeEllipsis = safeSaveTitle.charCodeAt(safeSaveTitle.length - 2);
    assert.equal(beforeEllipsis >= 0xd800 && beforeEllipsis <= 0xdbff, false);

    // Close panel guards: no-op while saving, clears when open, no-op when already closed
    st.saving = true;
    ctrl.closeSavePanel(ctx);
    ctrl.setSaveMode(ctx, "thread");
    ctrl.setSaveTitle(ctx, "Blocked");
    ctrl.setSaveCameraPhoto(ctx, true);
    ctrl.setSaveUploadedPhotos(ctx, true);
    assert.equal(st.saveOpen, true);
    st.saving = false;
    ctrl.closeSavePanel(ctx);
    assert.equal(st.saveOpen, false);
    ctrl.closeSavePanel(ctx); // already closed & no saveError -> no-op

    // Symbol-only heading and blank user message fall back cleanly to fallbackTitle
    st.focus = "";
    st.result = { analysis: "### ***\nBody", focus: "" };
    st.messages = [
      { id: "u1", role: "user", content: "   ", timestamp: "", isGeneralCheck: false },
      { id: "a1", role: "assistant", content: "### ***\nPlain body", timestamp: "" },
      { id: "a2", role: "assistant", content: "Second assistant without user", timestamp: "" },
    ];
    setLocale(null);
    ctrl.openSavePanel(ctx);
    assert.equal(st.saveMode, "thread");
    assert.equal(st.saveTitle, "AI Grow Check");

    // setSaveMode / setSaveTitle / setSaveUploadedPhotos updates, validation, and idempotency
    ctrl.setSaveMode(ctx, "bad" as unknown as "latest");
    ctrl.setSaveMode(ctx, "thread"); // same mode -> no-op
    ctrl.setSaveMode(ctx, "latest");
    assert.equal(st.saveMode, "latest");
    ctrl.setSaveMode(ctx, "thread");
    assert.equal(st.saveMode, "thread");
    ctrl.setSaveTitle(ctx, "AI Grow Check"); // same title -> no-op
    ctrl.setSaveTitle(ctx, "   "); // whitespace title triggers fallbackTitle on saveToJournal
    assert.equal(st.saveTitle, "   ");
    ctrl.setSaveUploadedPhotos(ctx, true); // no lastRunPhotos -> stays false
    assert.equal(st.saveUploadedPhotos, false);
    st.lastRunPhotos = [
      makePhoto({ id: "u1" }),
      makePhoto({ id: "u2" }),
      makePhoto({ id: "u3" }),
      makePhoto({ id: "u4" }),
    ];
    ctrl.setSaveUploadedPhotos(ctx, true);
    assert.equal(st.saveUploadedPhotos, true);
    ctrl.setSaveUploadedPhotos(ctx, true);

    // Dark-period camera guard: enable while lights ON, then lights turn OFF before saveToJournal
    const liveCtx = makeCtx({ can_capture_snapshot_now: true, is_lights_on: true });
    const liveSt = ctrl.stateFor(liveCtx);
    liveSt.messages = [
      {
        id: "u1",
        role: "user",
        content: "Line 1\r\nLine 2\nLine 3",
        timestamp: "",
        includedSections: ["live_climate"],
      },
      {
        id: "a1",
        role: "assistant",
        content: "Answer 1",
        timestamp: "",
        includedSections: ["live_climate"],
        userPhotosAttached: 2,
      },
      { id: "u2", role: "user", content: "", timestamp: "", isGeneralCheck: true },
      { id: "a2", role: "assistant", content: "Answer 2", timestamp: "" },
    ];
    liveSt.lastRunPhotos = [makePhoto({ id: "up1" })];
    ctrl.openSavePanel(liveCtx);
    ctrl.setSaveCameraPhoto(liveCtx, true);
    assert.equal(liveSt.saveCameraPhoto, true);
    ctrl.setSaveCameraPhoto(liveCtx, true); // idempotent

    // Lights go OFF before clicking Save -> saveToJournal MUST re-check and send attach_camera_snapshot: false!
    states["sensor.tent_1_status"] = { state: "optimal", attributes: { is_lights_on: false } };
    await ctrl.saveToJournal(liveCtx);
    const saveMsg = wsCalls.at(-1);
    assert.ok(saveMsg);
    assert.equal(saveMsg.attach_camera_snapshot, false);
    assert.ok(String(saveMsg.content).includes("> Line 1\n> Line 2\n> Line 3"));
    assert.ok(String(saveMsg.content).includes("> General check"));
    assert.equal((saveMsg.ai_metadata as Record<string, unknown>).turn_count, 2);

    // Thread mode with only blank assistant messages is a safe no-op
    liveSt.saveMode = "thread";
    liveSt.messages = [
      { id: "u1", role: "user", content: "Hello", timestamp: "" },
      { id: "a1", role: "assistant", content: "   ", timestamp: "" },
    ];
    const beforeEmptyThread = wsCalls.length;
    await ctrl.saveToJournal(liveCtx);
    assert.equal(wsCalls.length, beforeEmptyThread);

    // Save with ctx.entry_id blank (uses ctx.name), entityId omitted, uploadedPhotos capped at AI_MAX_PHOTOS
    st.saveMode = "latest";
    st.saveTargetMessageId = "a2";
    await ctrl.saveToJournal(ctx);
    const namedSave = wsCalls.at(-1);
    assert.ok(namedSave);
    assert.equal(namedSave.growbox, "Named Box");
    assert.equal(namedSave.entity_id, undefined);
    assert.equal((namedSave.uploaded_photos as unknown[]).length, AI_MAX_PHOTOS);
    assert.equal((namedSave.ai_metadata as Record<string, unknown>).user_photos_attached, 3);

    // Single-save fallback to result.analysis when no messages exist, and user_photos_attached from targetMsg vs result
    st.messages = [];
    st.result = {
      analysis: "Standalone result",
      ai_task_entity: "ai_task.r",
      language: "de",
      included_sections: ["hardware"],
      user_photos_attached: 1,
    };
    st.saveMode = "latest";
    st.saveTitle = "Standalone";
    await ctrl.saveToJournal(ctx);
    const standaloneSave = wsCalls.at(-1);
    assert.ok(standaloneSave);
    assert.equal((standaloneSave.ai_metadata as Record<string, unknown>).user_photos_attached, 1);

    // Target message userPhotosAttached takes precedence when saveUploadedPhotos is false
    st.messages = [
      { id: "u1", role: "user", content: "Q", timestamp: "" },
      { id: "a1", role: "assistant", content: "Ans", timestamp: "", userPhotosAttached: 2 },
    ];
    st.saveTargetMessageId = "a1";
    await ctrl.saveToJournal(ctx);
    const targetedSave = wsCalls.at(-1);
    assert.ok(targetedSave);
    assert.equal((targetedSave.ai_metadata as Record<string, unknown>).user_photos_attached, 2);

    // Entry guards: disconnected, busy, saving
    ctrl.hostDisconnected();
    const beforeGuarded = wsCalls.length;
    await ctrl.saveToJournal(ctx);
    ctrl.hostConnected();
    st.busy = true;
    await ctrl.saveToJournal(ctx);
    st.busy = false;
    st.saving = true;
    await ctrl.saveToJournal(ctx);
    st.saving = false;
    assert.equal(wsCalls.length, beforeGuarded);
  });

  it("passes AbortSignal to saveAiCheckToJournal and aborts cleanly on cancelSave, hostDisconnected, resetScope, restore, and import failures", async () => {
    const saveSignals: Array<AbortSignal | undefined> = [];
    type SavePayload = {
      entry_id: string;
      run_id: string;
      timestamp_utc: string;
      run_day: number;
      text: string;
      snapshot_status: string | null;
      snapshot_paths: string[];
    };
    const pendingSaves: Array<Deferred<SavePayload>> = [];

    vi.doMock("../src/cards/field_guide/ai_client.ts", () => ({
      isAbortError: (err: unknown) => err instanceof Error && err.name === "AbortError",
      runGrowboxAiAnalysis: vi.fn(),
      saveAiCheckToJournal: vi.fn(async (_h: HomeAssistant, opts: { signal?: AbortSignal }) => {
        saveSignals.push(opts.signal);
        const d = makeDeferred<SavePayload>();
        pendingSaves.push(d);
        return d.promise;
      }),
    }));

    const { FieldGuideAiController: FreshCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const { hass } = makeHass(async () => ({}));
    const { host } = makeHost();
    const ctrl = new FreshCtrl(host, {
      getHass: () => hass,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    const ctx = makeCtx();
    const seedState = (target: TentAiState) => {
      target.messages = [
        { id: "u1", role: "user", content: "Q", timestamp: "" },
        { id: "a1", role: "assistant", content: "Saved answer", timestamp: "" },
      ];
      target.saveOpen = true;
      target.saveTitle = "Title";
    };

    // No-op cancelSave when null / unknown / not saving
    ctrl.cancelSave(null);
    ctrl.cancelSave(ctx);

    // 1. cancelSave aborts signal and ignores late AbortError
    seedState(ctrl.stateFor(ctx));
    const s1 = ctrl.saveToJournal(ctx);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(saveSignals[0]?.aborted, false);
    ctrl.cancelSave(ctx);
    assert.equal(saveSignals[0]?.aborted, true);
    assert.equal(ctrl.stateFor(ctx).saving, false);
    const abortErr = new Error("aborted");
    abortErr.name = "AbortError";
    pendingSaves.shift()?.reject(abortErr);
    await s1;
    assert.equal(ctrl.stateFor(ctx).saveError, null);

    // 2. hostDisconnected aborts save signal and ignores late non-abort error
    const s2 = ctrl.saveToJournal(ctx);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.hostDisconnected();
    assert.equal(saveSignals[1]?.aborted, true);
    pendingSaves.shift()?.reject(new Error("late save error"));
    await s2;
    assert.equal(ctrl.stateFor(ctx).saveError, null);
    ctrl.hostConnected();

    // 3. resetScope aborts save signal and clears saving on old state
    const oldState = ctrl.stateFor(ctx);
    const s3 = ctrl.saveToJournal(ctx);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.resetScope();
    assert.equal(saveSignals[2]?.aborted, true);
    assert.equal(oldState.saving, false);
    pendingSaves.shift()?.resolve({
      entry_id: "late",
      run_id: "r1",
      timestamp_utc: "",
      run_day: 1,
      text: "late",
      snapshot_status: null,
      snapshot_paths: [],
    });
    await s3;
    assert.equal(ctrl.stateFor(ctx).savedEntry, null);

    // 4. Stale right after dynamic import resolves (cancelSave before import settles)
    seedState(ctrl.stateFor(ctx));
    const sStaleImport = ctrl.saveToJournal(ctx);
    ctrl.cancelSave(ctx);
    await sStaleImport;
    assert.equal(saveSignals.length, 3);

    // 5. Missing global AbortController completes cleanly
    const origAbort = globalThis.AbortController;
    try {
      (globalThis as unknown as Record<string, unknown>).AbortController = undefined;
      const sNoAbort = ctrl.saveToJournal(ctx);
      await new Promise((r) => setTimeout(r, 0));
      assert.equal(saveSignals[3], undefined);
      pendingSaves.shift()?.resolve({
        entry_id: "ok-1",
        run_id: "r1",
        timestamp_utc: "2026-06-15T12:00:00Z",
        run_day: 5,
        text: "Title",
        snapshot_status: null,
        snapshot_paths: [],
      });
      await sNoAbort;
      assert.equal(ctrl.stateFor(ctx).savedEntry?.entry_id, "ok-1");
    } finally {
      (globalThis as unknown as Record<string, unknown>).AbortController = origAbort;
    }

    // 6. Dynamic import failure of ai_client.ts during saveToJournal
    vi.resetModules();
    vi.doMock("../src/cards/field_guide/ai_client.ts", async () => {
      throw new Error("save chunk failed");
    });
    const { FieldGuideAiController: BrokenCtrl } = await import(
      "../src/cards/field_guide/ai_controller.ts"
    );
    const broken = new BrokenCtrl(host, {
      getHass: () => hass,
      getLocale: () => makeLocale(),
      persistSession: () => {},
    });
    seedState(broken.stateFor(ctx));
    await broken.saveToJournal(ctx);
    assert.ok((broken.stateFor(ctx).saveError ?? "").length > 0);

    broken.stateFor(ctx).saveError = null;
    const sBrokenStale = broken.saveToJournal(ctx);
    broken.cancelSave(ctx);
    await sBrokenStale;
    assert.equal(broken.stateFor(ctx).saveError, null);
  });
});

describe("restore and serialize fail-safe hardening against corrupt/hostile payloads", () => {
  it("guards restore against non-records, throwing getters, bad bounds, invalid roles, and injected photos", () => {
    const { ctrl } = makeController();
    const ctx = makeCtx();

    // Non-record payloads clear prior state without throwing
    ctrl.setFocus(ctx, "Existing");
    ctrl.restore(null as unknown as Record<string, SerializedTentAiState>);
    assert.equal(ctrl.stateFor(ctx).focus, "");
    ctrl.restore(["bad"] as unknown as Record<string, SerializedTentAiState>);

    // Hostile getter and corrupt tent entries
    const hostileTent: Record<string, unknown> = {
      focus: 123,
      error: "   ",
      selectedSections: [
        "LIVE_CLIMATE",
        "live_climate",
        "__proto__",
        "prototype",
        "toString",
        "",
        42,
        "camera",
      ],
      cameraScope: "bogus",
      maxTurns: Number.POSITIVE_INFINITY,
      turnCount: Number.NaN,
      // Hostile injected photos must never be restored
      photos: [makePhoto({ base64: "LEAKED" })],
      lastRunPhotos: [makePhoto({ base64: "LEAKED2" })],
      result: {
        growbox: "Flower Tent",
        ai_task_entity: "ai_task.x",
        language: "en",
        focus: "f",
        generated_at: "2026-06-15T12:00:00Z",
        context_markdown: "### Ctx",
        analysis: "Report",
        context_refreshed: true,
        camera_attached: false,
        camera_count_attached: 5,
        camera_scope: "primary",
        camera_skipped_reason: "NO_CAMERA",
        user_photos_attached: 10,
        turn_number: 2,
        max_turns: 5,
        included_sections: ["hardware", "toString"],
      },
      messages: [
        null,
        { role: "system", content: "injected system prompt" },
        { role: "user", content: 42 },
        {
          id: "dup",
          role: "user",
          content: "",
          timestamp: 12345,
          includedSections: ["live_climate", "__proto__"],
          cameraAttached: false,
          cameraCountAttached: 4,
          cameraSkippedReason: "dark_period_guard",
          userPhotosAttached: 99,
          aiTaskEntity: "ai_task.m",
          language: "de",
          contextRefreshed: true,
          injectedExtra: "must be stripped",
        },
        {
          id: "dup", // duplicate id must be regenerated
          role: "assistant",
          content: "Valid answer",
          timestamp: "2026-06-15T12:00:01Z",
          cameraAttached: true,
          cameraCountAttached: 2,
          cameraSkippedReason: "disabled", // omitted because cameraAttached is true
        },
        {
          id: "   ", // blank id regenerated as usr-...
          role: "user",
          content: "Second question",
          isGeneralCheck: false,
          cameraCountAttached: -1,
          cameraSkippedReason: "unknown_junk",
        },
      ],
    };
    Object.defineProperty(hostileTent, "throwingField", {
      enumerable: true,
      get() {
        throw new Error("getter boom");
      },
    });

    const payload: Record<string, unknown> = {
      "   ": { focus: "blank key ignored" },
      bad_entry: "not an object",
      tent_1: hostileTent,
      // Explicitly empty selectedSections [] stays [] (distinct from null)
      tent_empty_sec: {
        focus: "Keep empty sections",
        result: null,
        error: "Stored error",
        selectedSections: [],
        cameraScope: "all",
      },
      // Out-of-bounds floats, negatives, >maxTurns, and >maxTurns*2 messages
      tent_bounds: {
        focus: "Bounds",
        result: "not-a-record",
        error: 999,
        selectedSections: "not-an-array",
        maxTurns: 2,
        turnCount: 1.5,
        messages: [
          { id: "u1", role: "user", content: "Q1", timestamp: "" },
          { id: "a1", role: "assistant", content: "A1", timestamp: "" },
          { id: "u2", role: "user", content: "Q2", timestamp: "" },
          { id: "a2", role: "assistant", content: "A2", timestamp: "" },
          { id: "u3", role: "user", content: "Q3 overflow", timestamp: "" },
          { id: "a3", role: "assistant", content: "A3 overflow", timestamp: "" },
        ],
      },
      // Legacy result-only restore with oversized turn_number & valid result max_turns
      tent_legacy: {
        focus: "Legacy focus",
        result: {
          analysis: "Legacy report",
          turn_number: 99,
          max_turns: 4,
          camera_attached: false,
          camera_skipped_reason: "camera_unavailable",
        },
        error: null,
        selectedSections: null,
      },
      // Legacy result-only restore without turn_number falls back to 1
      tent_legacy_default_turn: {
        focus: "Legacy default",
        result: { analysis: "Legacy report 2" },
        error: null,
        selectedSections: null,
      },
      // Valid explicit turnCount and maxTurns preserved cleanly
      tent_valid_turns: {
        focus: "Multi",
        result: null,
        error: null,
        selectedSections: null,
        turnCount: 3,
        maxTurns: 5,
        messages: [
          { id: "u1", role: "user", content: "Q1", timestamp: "" },
          { id: "a1", role: "assistant", content: "A1", timestamp: "" },
        ],
      },
    };
    Object.defineProperty(payload, "throwing_tent", {
      enumerable: true,
      get() {
        throw new Error("tent getter boom");
      },
    });

    ctrl.restore(payload as unknown as Record<string, SerializedTentAiState>);

    const t1 = ctrl.stateFor(ctx);
    assert.equal(t1.focus, "");
    assert.equal(t1.error, null);
    assert.deepEqual(t1.selectedSections, ["live_climate", "camera"]);
    assert.equal(t1.cameraScope, "primary");
    assert.deepEqual(t1.photos, []);
    assert.deepEqual(t1.lastRunPhotos, []);
    assert.equal(t1.maxTurns, 5); // fell back from Infinity to sanitizedResult.max_turns
    assert.equal(t1.turnCount, 1); // fell back from NaN to minTurns
    assert.equal(t1.result?.camera_count_attached, 0);
    assert.equal(t1.result?.camera_skipped_reason, "no_camera");
    assert.equal(t1.result?.user_photos_attached, AI_MAX_PHOTOS);
    assert.deepEqual(t1.result?.included_sections, ["hardware"]);
    assert.equal(t1.messages.length, 3);
    assert.equal(t1.messages[0].id, "dup");
    assert.equal(t1.messages[0].isGeneralCheck, true);
    assert.equal(t1.messages[0].timestamp, "");
    assert.deepEqual(t1.messages[0].includedSections, ["live_climate"]);
    assert.equal(t1.messages[0].cameraCountAttached, 0);
    assert.equal(t1.messages[0].cameraSkippedReason, "dark_period_guard");
    assert.equal(t1.messages[0].userPhotosAttached, AI_MAX_PHOTOS);
    assert.equal("injectedExtra" in t1.messages[0], false);
    assert.notEqual(t1.messages[1].id, "dup");
    assert.ok(t1.messages[1].id.startsWith("ai-"));
    assert.equal(t1.messages[1].cameraCountAttached, 2);
    assert.equal(t1.messages[1].cameraSkippedReason, undefined);
    assert.ok(t1.messages[2].id.startsWith("usr-"));
    assert.equal(t1.messages[2].cameraCountAttached, undefined);
    assert.equal(t1.messages[2].cameraSkippedReason, undefined);

    const tEmpty = ctrl.stateFor(makeCtx({ entry_id: "tent_empty_sec" }));
    assert.deepEqual(tEmpty.selectedSections, []);
    assert.equal(tEmpty.error, "Stored error");
    assert.equal(tEmpty.cameraScope, "all");

    const tBounds = ctrl.stateFor(makeCtx({ entry_id: "tent_bounds" }));
    assert.equal(tBounds.result, null);
    assert.equal(tBounds.selectedSections, null);
    assert.equal(tBounds.maxTurns, 2);
    assert.equal(tBounds.turnCount, 2);
    assert.equal(tBounds.messages.length, 4); // capped to maxTurns * 2

    const tLegacy = ctrl.stateFor(makeCtx({ entry_id: "tent_legacy" }));
    assert.equal(tLegacy.maxTurns, 4);
    assert.equal(tLegacy.turnCount, 4);
    assert.equal(tLegacy.messages.length, 2);
    assert.equal(tLegacy.messages[0].cameraSkippedReason, "camera_unavailable");

    const tLegacyDef = ctrl.stateFor(makeCtx({ entry_id: "tent_legacy_default_turn" }));
    assert.equal(tLegacyDef.turnCount, 1);
    assert.equal(tLegacyDef.maxTurns, AI_MAX_TURNS);

    const tValidTurns = ctrl.stateFor(makeCtx({ entry_id: "tent_valid_turns" }));
    assert.equal(tValidTurns.turnCount, 3);
    assert.equal(tValidTurns.maxTurns, 5);
    const validDump = ctrl.serialize();
    assert.equal(validDump.tent_valid_turns.turnCount, 3);
    assert.equal(validDump.tent_valid_turns.maxTurns, 5);

    // Hostile throwing getter inside result object is caught cleanly
    const throwingResult: Record<string, unknown> = {};
    Object.defineProperty(throwingResult, "analysis", {
      enumerable: true,
      get() {
        throw new Error("analysis boom");
      },
    });
    ctrl.restore({
      tent_throw_res: {
        focus: "ok",
        result: throwingResult as unknown as AiAnalysisResult,
        error: null,
        selectedSections: null,
      },
    });
    assert.equal(
      ctrl.stateFor(makeCtx({ entry_id: "tent_throw_res" })).result?.analysis,
      undefined,
    );

    // serialize() strips context_markdown, clones arrays, handles invalid mutated turnCount/maxTurns/result
    const stSer = ctrl.stateFor(makeCtx({ entry_id: "tent_ser" }));
    stSer.focus = "Serialize me";
    stSer.selectedSections = ["live_climate"];
    stSer.cameraScope = "all";
    stSer.result = { analysis: "OK", context_markdown: "HUGE_CTX", included_sections: ["camera"] };
    stSer.messages = [
      { id: "u1", role: "user", content: "Q", timestamp: "", includedSections: ["live_climate"] },
      { id: "a1", role: "assistant", content: "A", timestamp: "" },
    ];
    stSer.turnCount = Number.NaN;
    stSer.maxTurns = Number.NaN;
    const dumped = ctrl.serialize();
    assert.equal(dumped.tent_ser.turnCount, undefined);
    assert.equal(dumped.tent_ser.maxTurns, undefined);
    assert.equal("context_markdown" in (dumped.tent_ser.result ?? {}), false);
    assert.notStrictEqual(dumped.tent_ser.selectedSections, stSer.selectedSections);
    assert.notStrictEqual(
      dumped.tent_ser.messages?.[0].includedSections,
      stSer.messages[0].includedSections,
    );

    // clearResult resets state when idle and is a no-op when saving
    stSer.saving = true;
    ctrl.clearResult(makeCtx({ entry_id: "tent_ser" }));
    assert.equal(stSer.messages.length, 2);
    stSer.saving = false;
    ctrl.clearResult(makeCtx({ entry_id: "tent_ser" }));
    assert.equal(stSer.messages.length, 0);
    assert.equal(stSer.result, null);
    assert.equal(stSer.turnCount, 0);
  });
});
