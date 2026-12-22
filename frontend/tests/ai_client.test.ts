import assert from "node:assert/strict";
import { describe, it, vi } from "vitest";

import { runGrowboxAiAnalysis, saveAiCheckToJournal } from "../src/cards/field_guide/ai_client.ts";
import { FieldGuideAiController } from "../src/cards/field_guide/ai_controller.ts";
import type {
  AiAnalysisResult,
  AiPhotoDraft,
  FieldGuideLocale,
  HomeAssistant,
  TentContext,
} from "../src/types.ts";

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
    ctrl.copyResult(ctx, secondAiId);
    assert.equal(ctrl.copiedMessageId, secondAiId);

    // Open save panel targeting a specific message, toggle modes, title, camera & upload opt-ins
    ctrl.openSavePanel(ctx, "latest", secondAiId);
    assert.equal(st.saveOpen, true);
    assert.ok(st.saveTitle.endsWith("…"));
    ctrl.setSaveTitle(ctx, "Edited AI summary");
    assert.equal(st.saveTitle, "Edited AI summary");
    ctrl.setSaveMode(ctx, "thread");
    assert.equal(st.saveTargetMessageId, null);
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
    ctrl.copyResult(ctx, "a1");
    assert.equal(ctrl.copied, true);
    vi.advanceTimersByTime(2100);
    assert.equal(ctrl.copied, false);
    vi.useRealTimers();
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
});
