/**
 * Unit tests for shared frontend test helpers (`helpers/async.ts` and `helpers/hass.ts`).
 */

import { describe, expect, it, vi } from "vitest";

import { captureEvents, createDeferred, settle } from "./helpers/async.ts";
import {
  makeMockConnection,
  makeMockHass,
  makeSubHass,
  mockCallService,
  mockCallWS,
} from "./helpers/hass.ts";

describe("helpers/async", () => {
  it("createDeferred resolves values, void defaults, and rejects errors", async () => {
    const valDeferred = createDeferred<number>();
    valDeferred.resolve(42);
    await expect(valDeferred.promise).resolves.toBe(42);

    const voidDeferred = createDeferred();
    voidDeferred.resolve();
    await expect(voidDeferred.promise).resolves.toBeUndefined();

    const errDeferred = createDeferred<string>();
    errDeferred.reject(new Error("boom"));
    await expect(errDeferred.promise).rejects.toThrow("boom");
  });

  it("captureEvents records CustomEvent details and raw events, clears, and stops idempotently", () => {
    const target = new EventTarget();
    const cap = captureEvents<{ entityId: string }>(target, "hass-more-info");

    target.dispatchEvent(
      new CustomEvent("hass-more-info", { detail: { entityId: "sensor.tent_vpd" } }),
    );
    target.dispatchEvent(
      new CustomEvent("hass-more-info", { detail: { entityId: "sensor.tent_temp" } }),
    );

    expect(cap.events).toEqual([{ entityId: "sensor.tent_vpd" }, { entityId: "sensor.tent_temp" }]);
    expect(cap.rawEvents).toHaveLength(2);
    expect(cap.rawEvents[0].type).toBe("hass-more-info");

    cap.clear();
    expect(cap.events).toEqual([]);
    expect(cap.rawEvents).toEqual([]);

    cap.stop();
    cap.stop(); // idempotent
    target.dispatchEvent(new CustomEvent("hass-more-info", { detail: { entityId: "ignored" } }));
    expect(cap.events).toEqual([]);
  });

  describe("captureEvents automatic onTestFinished cleanup", () => {
    let leakedCapture: ReturnType<typeof captureEvents<{ id: number }>> | null = null;

    it("attaches a window listener without calling stop()", () => {
      leakedCapture = captureEvents<{ id: number }>(window, "kc-helper-test-evt");
      window.dispatchEvent(new CustomEvent("kc-helper-test-evt", { detail: { id: 1 } }));
      expect(leakedCapture.events).toEqual([{ id: 1 }]);
    });

    it("detaches the listener automatically once the previous test finishes", () => {
      window.dispatchEvent(new CustomEvent("kc-helper-test-evt", { detail: { id: 2 } }));
      expect(leakedCapture?.events).toEqual([{ id: 1 }]);
    });
  });

  it("settle flushes microtasks, updateComplete, and a real macrotask even with fake timers", async () => {
    vi.useFakeTimers();
    let microtaskDone = false;
    let updateAwaited = false;
    const fakeEl = {
      updateComplete: Promise.resolve(true).then((ok) => {
        updateAwaited = true;
        return ok;
      }),
    };
    queueMicrotask(() => {
      microtaskDone = true;
    });

    await settle(fakeEl);
    expect(microtaskDone).toBe(true);
    expect(updateAwaited).toBe(true);
  });
});

describe("helpers/hass", () => {
  it("makeMockConnection tracks listeners, emits safely across mid-emit removal, and merges overrides", () => {
    const customSubscribe = vi.fn(async () => () => {});
    const handle = makeMockConnection({ subscribeMessage: customSubscribe });
    const calls: string[] = [];

    const second = (): void => {
      calls.push("second");
    };
    const first = (): void => {
      calls.push("first");
      handle.connection.removeEventListener?.("ready", second);
    };

    handle.connection.addEventListener?.("ready", first);
    handle.connection.addEventListener?.("ready", second);
    expect(handle.listenerCount("ready")).toBe(2);
    expect(handle.listenerCount("disconnected")).toBe(0);

    // Emitting "ready" invokes `first` which removes `second`; `second` must not run.
    handle.emit("ready");
    expect(calls).toEqual(["first"]);
    expect(handle.listenerCount("ready")).toBe(1);

    // Emitting an event with no listeners is a safe no-op.
    handle.emit("reconnect-error");
    expect(handle.connection.subscribeMessage).toBe(customSubscribe);
  });

  it("mockCallWS and mockCallService normalize sync values and sync throws to Promises", async () => {
    const ws = mockCallWS((msg) => {
      if (msg.type === "fail") throw new Error("ws-sync-fail");
      return { ok: msg.type };
    });
    await expect(ws({ type: "ping" })).resolves.toEqual({ ok: "ping" });
    await expect(ws({ type: "fail" })).rejects.toThrow("ws-sync-fail");
    expect(ws).toHaveBeenCalledTimes(2);

    const svc = mockCallService((domain, service) => {
      if (service === "boom") throw new Error("svc-sync-fail");
      return `${domain}.${service}`;
    });
    await expect(svc("kraut_control", "pause", { minutes: 10 })).resolves.toBe(
      "kraut_control.pause",
    );
    await expect(svc("kraut_control", "boom")).rejects.toThrow("svc-sync-fail");
    expect(svc).toHaveBeenCalledTimes(2);
  });

  it("makeMockHass preserves pre-built mocks and wraps plain implementations", async () => {
    const existingWs = mockCallWS(async () => ({ count: 3 }));
    const existingSvc = mockCallService(async () => "done");
    const hass = makeMockHass({
      language: "de",
      callWS: existingWs,
      callService: existingSvc,
    });
    expect(hass.language).toBe("de");
    expect(hass.callWS).toBe(existingWs);
    expect(hass.callService).toBe(existingSvc);
    await expect(hass.callWS({ type: "test" })).resolves.toEqual({ count: 3 });

    const minimal = makeMockHass();
    expect(minimal.language).toBe("en");
    expect(minimal.callService).toBeUndefined();
    await expect(minimal.callWS({ type: "default" })).resolves.toEqual({});
  });

  it("makeSubHass supports multi-subscriber push, idempotent unsubscribe, emitInitial=false, and connection events", async () => {
    const receivedA: Array<{ language: string; v: number }> = [];
    const receivedB: Array<{ language: string; v: number }> = [];
    const sub = makeSubHass({ language: "de", v: 1 });

    expect(sub.hass.language).toBe("de");
    const unsubA = await sub.hass.connection.subscribeMessage?.(
      (ev: { language: string; v: number }) => receivedA.push(ev),
      { type: "kraut_control/sub" },
    );
    const unsubB = await sub.hass.connection.subscribeMessage?.(
      (ev: { language: string; v: number }) => receivedB.push(ev),
      { type: "kraut_control/sub" },
    );

    expect(sub.subscriberCount()).toBe(2);
    expect(receivedA).toEqual([{ language: "de", v: 1 }]);
    expect(receivedB).toEqual([{ language: "de", v: 1 }]);

    sub.push({ language: "de", v: 2 });
    expect(receivedA).toHaveLength(2);
    expect(receivedB).toHaveLength(2);

    await unsubA?.();
    await unsubA?.(); // idempotent
    expect(sub.subscriberCount()).toBe(1);
    expect(sub.unsubscribe).toHaveBeenCalledTimes(1);

    sub.push({ language: "de", v: 3 });
    expect(receivedA).toHaveLength(2);
    expect(receivedB).toHaveLength(3);

    const onDisconnect = vi.fn();
    sub.hass.connection.addEventListener?.("disconnected", onDisconnect);
    sub.emitConnectionEvent("disconnected");
    expect(onDisconnect).toHaveBeenCalledTimes(1);

    await unsubB?.();
    expect(sub.subscriberCount()).toBe(0);

    // emitInitial: false waits for explicit push(), and throwing initial callbacks clean up.
    const manual = makeSubHass({ v: 10 }, { emitInitial: false });
    const manualReceived: Array<{ v: number }> = [];
    await manual.hass.connection.subscribeMessage?.(
      (ev: { v: number }) => manualReceived.push(ev),
      { type: "manual" },
    );
    expect(manualReceived).toEqual([]);
    manual.push({ v: 11 });
    expect(manualReceived).toEqual([{ v: 11 }]);

    const throwingSub = makeSubHass({ v: 1 });
    await expect(
      throwingSub.hass.connection.subscribeMessage?.(
        () => {
          throw new Error("bad-listener");
        },
        { type: "bad" },
      ),
    ).rejects.toThrow("bad-listener");
    expect(throwingSub.subscriberCount()).toBe(0);
  });
});
