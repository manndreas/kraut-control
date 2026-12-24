import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";

import { runGrowboxAiAnalysis, saveAiCheckToJournal } from "../src/cards/field_guide/ai_client.ts";
import { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import type {
  AiAnalysisResult,
  AiPhotoDraft,
  FieldGuideLocale,
} from "../src/cards/field_guide/types.ts";
import type { HomeAssistant, TentContext } from "../src/types.ts";
import { createMockHass, loadFieldGuideLocale } from "./dom_helper.ts";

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
  const { hass } = createMockHass({
    callWS: <T = unknown>(msg: Record<string, unknown>) => callWS(msg) as Promise<T>,
  });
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
      analysis: "Wrapped response payload.",
    };
    const { hass, callWS } = makeHassWithWs(async () => ({ response: directResult }));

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

  it("sends only include_sections and returns null on missing response envelope", async () => {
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
    assert.equal("include_camera" in svcCall.service_data, false);
    assert.equal("include_statistics" in svcCall.service_data, false);
    assert.deepEqual(svcCall.service_data.include_sections, ["climate"]);
  });

  it("rejects with a timeout error when callWS hangs past timeoutMs", async () => {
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

  it("sends history, frozenContext, refreshContext, and disables camera on follow-up turns", async () => {
    const { hass, callWS } = makeHassWithWs(async () => ({
      response: { analysis: "Follow-up answer", turn_number: 2 },
    }));

    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "Next check?",
      selectedSections: ["live_climate", "camera"],
      availableSections: ["live_climate", "energy", "camera"],
      cameraScope: "all",
      cameraCount: 2,
      photos: [],
      history: [
        { role: "user", content: "Initial check" },
        { role: "assistant", content: "All good" },
      ],
      frozenContext: "### Frozen",
      refreshContext: false,
    });
    const call1 = callWS.mock.calls[0][0] as { service_data: Record<string, unknown> };
    assert.deepEqual(call1.service_data.include_sections, ["live_climate"]);
    assert.equal("include_camera" in call1.service_data, false);
    assert.equal("camera_scope" in call1.service_data, false);
    assert.equal(call1.service_data.frozen_context, "### Frozen");

    await runGrowboxAiAnalysis(hass, {
      statusEntityId: "sensor.tent_status",
      focus: "Refresh now",
      selectedSections: null,
      availableSections: ["live_climate", "camera"],
      photos: [],
      history: [{ role: "user", content: "Initial check" }],
      frozenContext: "### Frozen",
      refreshContext: true,
    });
    const call2 = callWS.mock.calls[1][0] as { service_data: Record<string, unknown> };
    assert.equal(call2.service_data.refresh_context, true);
    assert.equal(call2.service_data.frozen_context, undefined);
    assert.equal(call2.service_data.include_sections, undefined);
    assert.equal("include_camera" in call2.service_data, false);
  });
});

describe("saveAiCheckToJournal", () => {
  it("submits save_ai_check_to_journal with optional growbox, entityId, and uploadedPhotos", async () => {
    const { hass, callWS } = makeHassWithWs(async () => ({
      entry_id: "j1",
      run_id: "run-001",
      timestamp_utc: "2026-06-15T12:00:00+00:00",
      run_day: 10,
      text: "Check summary",
      snapshot_status: "captured",
      snapshot_paths: ["snapshots/a.jpg"],
    }));

    const res = await saveAiCheckToJournal(hass, {
      growbox: "Main Tent",
      entityId: "sensor.main_status",
      text: "  Check summary  ",
      body: "  ### Body  ",
      aiMetadata: {
        source: "ai",
        ai_task_entity: "ai_task.local",
        turn_count: 2,
      },
      attachCameraSnapshot: true,
      uploadedPhotos: [makePhoto({ base64: "IMG1" })],
    });
    assert.equal(res.entry_id, "j1");
    assert.deepEqual(callWS.mock.calls[0][0], {
      type: "kraut_control/save_ai_check_to_journal",
      growbox: "Main Tent",
      entity_id: "sensor.main_status",
      text: "Check summary",
      body: "### Body",
      ai_metadata: { source: "ai", ai_task_entity: "ai_task.local", turn_count: 2 },
      attach_camera_snapshot: true,
      uploaded_photos: ["IMG1"],
    });
  });
});

describe("FieldGuideAiController conversation and save flows", () => {
  it("covers save modes, opt-in camera/uploads, errors, per-bubble copy, and restore", async () => {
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
          text: String(msg.text || ""),
          snapshot_status: "captured",
          snapshot_paths: ["snapshots/s1.jpg"],
        };
      }
      if (failFollowup) throw new Error("Followup timeout");
      return {
        response: {
          ai_task_entity: "ai_task.local",
          language: "en",
          focus: String((msg.service_data as Record<string, unknown>)?.focus || ""),
          generated_at: "2026-06-15T12:00:00+00:00",
          turn_number: 2,
          max_turns: 6,
          context_refreshed: false,
          context_markdown: "### Fresh Context",
          analysis: "### Heading Title\n- Second turn details.",
        },
      };
    });

    const host = {
      addController: () => {},
      removeController: () => {},
      requestUpdate: () => {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => ({ ui: { ai_title: "AI Grow Check" } }) as unknown as FieldGuideLocale,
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

    // Null-context & empty-question no-ops; refresh-context toggle and setter idempotency
    await ctrl.sendFollowup(null);
    await ctrl.saveToJournal(null);
    await ctrl.sendFollowup(ctx, "   ");
    assert.equal(wsCalls.length, 0);
    ctrl.setRefreshContext(ctx, true);
    ctrl.setRefreshContext(ctx, true);
    assert.equal(st.refreshContext, true);

    // Follow-up error surfaces in ai.error
    failFollowup = true;
    ctrl.setFollowupText(ctx, "Ask failing question");
    await ctrl.sendFollowup(ctx);
    assert.ok(st.error?.includes("Followup timeout"));
    failFollowup = false;

    // Successful follow-up + per-message copy + save single target message
    st.lastRunPhotos = [makePhoto({ base64: "UP1" })];
    await ctrl.sendFollowup(ctx, "A ".repeat(80));
    assert.equal(st.messages.length, 4);
    const secondAiId = st.messages[3].id;
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
    try {
      const copiedOk = await ctrl.copyResult(ctx, secondAiId);
      assert.equal(copiedOk, true);
      assert.equal(ctrl.copiedMessageId, secondAiId);
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
    }

    // Open save panel targeting a specific message, toggle modes, title, camera & upload opt-ins
    ctrl.openSavePanel(ctx, "latest", secondAiId);
    assert.equal(st.saveOpen, true);
    assert.ok(st.saveTitle.endsWith("…"));
    ctrl.setSaveTitle(ctx, "Edited AI summary");
    assert.equal(st.saveTitle, "Edited AI summary");
    ctrl.setSaveMode(ctx, "thread");
    assert.equal(st.saveTargetMessageId, secondAiId);
    ctrl.setSaveMode(ctx, "latest");
    assert.equal(st.saveTargetMessageId, secondAiId);
    ctrl.setSaveMode(ctx, "thread");
    ctrl.setSaveCameraPhoto(ctx, true);
    ctrl.setSaveUploadedPhotos(ctx, true);
    assert.equal(st.saveCameraPhoto, true);
    assert.equal(st.saveUploadedPhotos, true);

    // Save error keeps panel open and records saveError
    failSave = true;
    await ctrl.saveToJournal(ctx);
    assert.ok(st.saveError?.includes("Save denied"));
    assert.equal(st.saveOpen, true);

    // Successful thread save closes panel, clears opt-in flags, and updates savedEntry
    failSave = false;
    await ctrl.saveToJournal(ctx);
    assert.equal(st.saveOpen, false);
    assert.equal(st.saveCameraPhoto, false);
    assert.equal(st.saveUploadedPhotos, false);
    assert.equal(st.savedEntry?.entry_id, "saved-1");
    const lastSaveCall = wsCalls.at(-1)!;
    assert.equal(lastSaveCall.attach_camera_snapshot, true);
    assert.deepEqual(lastSaveCall.uploaded_photos, ["UP1"]);
    assert.ok(String(lastSaveCall.body).includes("### Question #1"));
    assert.equal((lastSaveCall.ai_metadata as Record<string, unknown>).turn_count, 2);

    // Also test latest-only save mode and turn-limit guard
    ctrl.openSavePanel(ctx, "latest", secondAiId);
    await ctrl.saveToJournal(ctx);
    const latestSaveCall = wsCalls.at(-1)!;
    assert.equal((latestSaveCall.ai_metadata as Record<string, unknown>).turn_count, 1);
    const beforeCapCalls = wsCalls.length;
    st.turnCount = st.maxTurns;
    await ctrl.sendFollowup(ctx, "Over limit");
    assert.equal(wsCalls.length, beforeCapCalls);

    // Empty body is a safe no-op; copy timer clears copied flag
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
    ctrl.cancelRequest(ctx); // no-op when not busy
    vi.useFakeTimers();
    const origClip2 = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
    try {
      assert.equal(await ctrl.copyResult(ctx, "a1"), true);
      assert.equal(ctrl.copied, true);
      vi.advanceTimersByTime(2100);
      assert.equal(ctrl.copied, false);
    } finally {
      if (origClip2) {
        Object.defineProperty(navigator, "clipboard", origClip2);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      vi.useRealTimers();
    }
    ctrl.hostConnected();
    ctrl.hostDisconnected();
    ctrl.resetScope();
  });

  it("covers runCheck sparse/error/cancel, disconnect during save, and controller helpers", async () => {
    let mode: "sparse" | "error" | "hold" = "sparse";
    let releaseHold: (() => void) | null = null;
    let notifyHeld: (() => void) | null = null;
    const waitUntilHeld = (): Promise<void> =>
      new Promise<void>((resolve) => {
        notifyHeld = resolve;
      });
    const { hass } = makeHassWithWs(async (msg) => {
      if (msg.type === "kraut_control/save_ai_check_to_journal") {
        await new Promise<void>((resolve) => {
          releaseHold = resolve;
          notifyHeld?.();
        });
        return {
          entry_id: "late",
          run_id: "r1",
          timestamp_utc: "",
          run_day: 1,
          text: "late",
          snapshot_status: "none",
          snapshot_paths: [],
        };
      }
      if (mode === "error") throw new Error("AI backend unavailable");
      if (mode === "hold") {
        await new Promise<void>((resolve) => {
          releaseHold = resolve;
          notifyHeld?.();
        });
        return { response: { analysis: "Late result" } };
      }
      // Sparse response exercises every fallback branch in buildTurnPair & runCheck
      return { response: {} };
    });

    const host = {
      addController: () => {},
      removeController: () => {},
      requestUpdate: () => {},
      updateComplete: Promise.resolve(true),
    };
    const ctrl = new FieldGuideAiController(host, {
      getHass: () => hass,
      getLocale: () => null,
      persistSession: () => {},
    });
    const ctx: TentContext = {
      entry_id: "",
      name: "Fallback Tent",
      entities: { status: "sensor.fallback_status" },
    };

    // Helpers & guard branches
    assert.deepEqual(ctrl.availableSections(ctx), ["live_climate", "statistics", "hardware"]);
    ctrl.setSourcesOpen(true);
    ctrl.setSourcesOpen(true);
    ctrl.setCameraScope(ctx, "all");
    ctrl.setCameraScope(ctx, "all");
    ctrl.toggleSection(ctx, "statistics");
    ctrl.toggleSection(ctx, "statistics"); // restores null (all sections)
    ctrl.resetSections(ctx);
    ctrl.stateFor(ctx).photos = [makePhoto({ id: "rm1" })];
    ctrl.removePhoto(ctx, "rm1");
    assert.equal(ctrl.stateFor(ctx).photos.length, 0);
    await ctrl.runCheck(null);

    // Sparse runCheck + copy empty no-op + serialize/restore over populated map
    await ctrl.runCheck(ctx);
    const st = ctrl.stateFor(ctx);
    assert.equal(st.turnCount, 1);
    assert.equal(st.messages[0].isGeneralCheck, true);
    ctrl.copyResult(ctx);
    assert.equal(ctrl.copied, false);
    const serialized = ctrl.serialize();
    ctrl.restore(serialized);

    // Error runCheck
    mode = "error";
    await ctrl.runCheck(ctx);
    assert.ok(ctrl.stateFor(ctx).error?.includes("AI backend unavailable"));

    // Cancel in-flight runCheck drops late response
    mode = "hold";
    let held = waitUntilHeld();
    const inflight = ctrl.runCheck(ctx);
    await held;
    // Calling busy-guarded operations while busy is a safe no-op
    ctrl.openSavePanel(ctx);
    ctrl.clearResult(ctx);
    ctrl.cancelRequest(ctx);
    assert.equal(ctrl.stateFor(ctx).busy, false);
    (releaseHold as (() => void) | null)?.();
    await inflight;

    // Disconnect mid-save ignores late response cleanly
    const st2 = ctrl.stateFor(ctx);
    st2.messages = [
      { id: "u1", role: "user", content: "Check", timestamp: "", isGeneralCheck: false },
      { id: "a1", role: "assistant", content: "Answer", timestamp: "" },
    ];
    st2.saveMode = "latest";
    st2.saveTitle = "";
    releaseHold = null;
    held = waitUntilHeld();
    const savePromise = ctrl.saveToJournal(ctx);
    await held;
    ctrl.hostDisconnected();
    (releaseHold as (() => void) | null)?.();
    await savePromise;
    assert.equal(st2.savedEntry, null);
  });

  it("aborts pending photo uploads before calling analyze_growbox and restores multi-turn sessions without context_markdown", async () => {
    const wsCalls: Array<Record<string, unknown>> = [];
    let uploadCallCount = 0;
    let resolveUpload: ((v: unknown) => void) | null = null;
    const hass: HomeAssistant = {
      language: "en",
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        if (msg.type === "kraut_control/ai_upload_photo") {
          uploadCallCount += 1;
          return (await new Promise<unknown>((res) => {
            resolveUpload = res;
          })) as T;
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
            turn_count: 1,
            max_turns: 5,
            conversation_id: "conv-multi",
          },
        } as T;
      },
    };
    const host = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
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
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(uploadCallCount, 1);
    ctrl.cancelRequest(ctx);
    (resolveUpload as ((v: unknown) => void) | null)?.({ upload_id: "up-1" });
    await runPromise;
    assert.equal(
      wsCalls.some((c) => c.service === "analyze_growbox"),
      false,
    );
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
      text: "Saved AI check",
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
    assert.equal(restored.messages.length, 6);
    assert.equal(restored.messages[5].content, "Ans 3");

    // 3) Starting a new chat clears savedCurrentThread so unsaved chats never show saved banner
    ctrl2.clearResult(ctx);
    assert.equal(ctrl2.stateFor(ctx).savedCurrentThread, false);

    // 4) A failed re-run keeps savedCurrentThread=true on the preserved thread; a succeeded re-run clears it
    let shouldFail = true;
    const retryHass: HomeAssistant = {
      language: "en",
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "call_service") {
          if (shouldFail) {
            throw new Error("Transient AI timeout");
          }
          return {
            response: {
              results: [{ analysis: "Fresh AI report", turn_number: 1, max_turns: 6 }],
            },
          } as T;
        }
        return {} as T;
      },
    };
    const ctrl3 = new FieldGuideAiController(host, {
      getHass: () => retryHass,
      getLocale: () => enLocale,
      persistSession: () => {},
    });
    const st3 = ctrl3.stateFor(ctx);
    st3.savedCurrentThread = true;
    await ctrl3.runCheck(ctx);
    assert.equal(st3.savedCurrentThread, true);
    assert.ok(st3.error?.includes("Transient AI timeout"));

    shouldFail = false;
    await ctrl3.runCheck(ctx);
    assert.equal(st3.savedCurrentThread, false);
    assert.equal(st3.error, null);
  });

  it("localizes timeout errors using FieldGuideUiStrings", async () => {
    const deUi = loadFieldGuideLocale("de").ui;
    const hass: HomeAssistant = {
      language: "de",
      callWS: () => new Promise(() => {}),
    };
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
          timeoutMs: 10,
          timeoutMessage: deUi.ai_timeout_error,
        }),
      (err: unknown) => err instanceof Error && err.message.includes("abgelaufen"),
    );

    // Pre-aborted signal rejects immediately before any WS call
    const preAborted = new AbortController();
    preAborted.abort();
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(hass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [],
          signal: preAborted.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );

    // Abort triggered during upload resolution rejects before analyze_growbox
    const midUploadCtrl = new AbortController();
    const midUploadHass: HomeAssistant = {
      language: "en",
      callWS: async <T>(msg: Record<string, unknown>) => {
        if (msg.type === "kraut_control/ai_upload_photo") {
          midUploadCtrl.abort();
          return { media_content_id: "media://1", media_content_type: "image/jpeg" } as T;
        }
        throw new Error("Should not call analyze_growbox after abort");
      },
    };
    await assert.rejects(
      () =>
        runGrowboxAiAnalysis(midUploadHass, {
          statusEntityId: "sensor.tent_status",
          focus: "",
          selectedSections: null,
          availableSections: [],
          photos: [makePhoto({ id: "u1" }), makePhoto({ id: "u2" })],
          signal: midUploadCtrl.signal,
        }),
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );

    // Abort triggered inside analyze_growbox resolution also throws AbortError
    const postAnalyzeCtrl = new AbortController();
    const postAnalyzeHass: HomeAssistant = {
      language: "en",
      callWS: async <T>() => {
        postAnalyzeCtrl.abort();
        return { response: { analysis: "late" } } as T;
      },
    };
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
      (err: unknown) => err instanceof Error && err.name === "AbortError",
    );
  });

  it("aborts in-flight requests on resetScope and clears photoError via dismissPhotoError", async () => {
    const enLocale = loadFieldGuideLocale("en");
    const hass: HomeAssistant = {
      language: "en",
      callWS: () => new Promise(() => {}),
    };
    const host = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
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
    ctrl.clearPhotoError(ctx);
    assert.equal(ctrl.stateFor(ctx).photoError, null);
    ctrl.clearPhotoError(ctx);

    const runPromise = ctrl.runCheck(ctx);
    await new Promise((r) => setTimeout(r, 0));
    ctrl.resetScope();
    await runPromise;
    assert.equal(ctrl.stateFor(ctx).busy, false);
  });

  it("copyResult falls back to execCommand when clipboard API rejects, stays honest on failure, and guards saveToJournal across disconnect/reconnect", async () => {
    const enLocale = loadFieldGuideLocale("en");
    const saveReleaseHolder: { resolve: (() => void) | null } = { resolve: null };
    const { hass } = makeHassWithWs(async () => {
      await new Promise<void>((resolve) => {
        saveReleaseHolder.resolve = resolve;
      });
      return {
        entry_id: "stale_save",
        run_id: "r1",
        timestamp_utc: "",
        run_day: 1,
        text: "stale",
        snapshot_status: "none",
        snapshot_paths: [],
      };
    });
    const host = {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    };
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

    const origClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const origExec = (document as unknown as Record<string, unknown>).execCommand;
    try {
      // 1. Both clipboard API rejection and execCommand failure keep copied = false
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("Permission denied");
          },
        },
      });
      (document as unknown as Record<string, unknown>).execCommand = () => false;
      assert.equal(await ctrl.copyResult(ctx, "a1"), false);
      assert.equal(ctrl.copied, false);

      // 2. execCommand fallback succeeds on HTTP LAN HA instances
      let execCalled = false;
      (document as unknown as Record<string, unknown>).execCommand = (cmd: string) => {
        execCalled = cmd === "copy";
        return true;
      };
      assert.equal(await ctrl.copyResult(ctx, "a1"), true);
      assert.equal(execCalled, true);
      assert.equal(ctrl.copied, true);
      ctrl.clearCopyState();
    } finally {
      if (origClipboard) {
        Object.defineProperty(navigator, "clipboard", origClipboard);
      } else {
        delete (navigator as unknown as Record<string, unknown>).clipboard;
      }
      if (origExec !== undefined) {
        (document as unknown as Record<string, unknown>).execCommand = origExec;
      } else {
        delete (document as unknown as Record<string, unknown>).execCommand;
      }
    }

    // 3. hostDisconnected immediately clears saving/busy and invalidates late saveToJournal responses
    ctrl.openSavePanel(ctx);
    const savePromise = ctrl.saveToJournal(ctx);
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(st.saving, true);
    ctrl.hostDisconnected();
    assert.equal(st.saving, false);
    ctrl.hostConnected();
    saveReleaseHolder.resolve?.();
    await savePromise;
    assert.equal(st.savedEntry, null);
    assert.equal(st.savedCurrentThread, false);

    // 4. resizeImageFileToJpegBase64 raw fallback throws localized errTooLarge instead of hardcoded English
    const { resizeImageFileToJpegBase64 } = await import(
      "../src/cards/field_guide/image_resize.ts"
    );
    const hugeFakeBlob = {
      size: 1024,
      type: "image/jpeg",
      arrayBuffer: async () => new Uint8Array(2 * 1024 * 1024 + 32).buffer,
    } as unknown as Blob;
    const origFileReader = globalThis.FileReader;
    const origImage = globalThis.Image;
    try {
      (globalThis as unknown as Record<string, unknown>).FileReader = undefined;
      (globalThis as unknown as Record<string, unknown>).Image = undefined;
      await assert.rejects(
        () =>
          resizeImageFileToJpegBase64(hugeFakeBlob, undefined, undefined, {
            tooLarge: "Bild zu groß (max. {max_mb} MB).",
          }),
        (err: unknown) => err instanceof Error && err.message === "Bild zu groß (max. 2 MB).",
      );
    } finally {
      (globalThis as unknown as Record<string, unknown>).FileReader = origFileReader;
      (globalThis as unknown as Record<string, unknown>).Image = origImage;
    }
  });
});
