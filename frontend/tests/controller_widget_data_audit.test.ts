import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { describe, test, vi } from "vitest";

import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type {
  HassConnection,
  HassConnectionEvent,
  HassUnsubscribeFunc,
  HomeAssistant,
} from "../src/types.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public updateCount = 0;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((c) => c !== controller);
  }

  requestUpdate(): void {
    this.updateCount += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

function createEventConnection(
  subscribeMessage?: HassConnection["subscribeMessage"],
  options?: { omitRemove?: boolean },
): {
  conn: HassConnection;
  listeners: Map<HassConnectionEvent, Set<() => void>>;
  addCalls: number;
  removeCalls: number;
  emitReady: () => void;
} {
  const listeners = new Map<HassConnectionEvent, Set<() => void>>();
  const state = {
    addCalls: 0,
    removeCalls: 0,
  };
  const conn: HassConnection = {
    ...(subscribeMessage ? { subscribeMessage } : {}),
    addEventListener(eventType: HassConnectionEvent, callback: () => void): void {
      state.addCalls += 1;
      const set = listeners.get(eventType) ?? new Set<() => void>();
      set.add(callback);
      listeners.set(eventType, set);
    },
    ...(options?.omitRemove
      ? {}
      : {
          removeEventListener(eventType: HassConnectionEvent, callback: () => void): void {
            state.removeCalls += 1;
            listeners.get(eventType)?.delete(callback);
          },
        }),
  };
  return {
    conn,
    listeners,
    get addCalls() {
      return state.addCalls;
    },
    get removeCalls() {
      return state.removeCalls;
    },
    emitReady() {
      for (const fn of [...(listeners.get("ready") ?? [])]) {
        fn();
      }
    },
  };
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("WidgetDataController audit", () => {
  test("compares nested/circular/NaN params safely and protects WS command type precedence", async () => {
    const host = new FakeHost();
    const sentMessages: Array<Record<string, unknown>> = [];
    let params: Record<string, unknown> = {
      type: "evil/override",
      growbox: "Tent 1",
      filter: { a: 1 },
      nanVal: Number.NaN,
    };

    const widget = new WidgetDataController<{ ok: boolean }>(host, {
      subscribeType: "kraut_control/sub_params_guard",
      fallbackType: "kraut_control/get_params_guard",
      getParams: () => ({ ...params }),
      getWatchKey: () => "wk",
    });

    const hass: HomeAssistant = {
      connection: {
        subscribeMessage: async (cb, msg) => {
          sentMessages.push(msg);
          (cb as (p: { ok: boolean }) => void)({ ok: true });
          return () => {};
        },
      },
      callWS: async (msg) => {
        sentMessages.push(msg);
        return { ok: true } as never;
      },
    };

    widget.setHass(hass);
    await flushMicrotasks();
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].type, "kraut_control/sub_params_guard");

    // NaN and identical nested object must NOT re-subscribe
    params = {
      type: "evil/override",
      growbox: "Tent 1",
      filter: { a: 1 },
      nanVal: Number.NaN,
    };
    widget.setHass(hass);
    await flushMicrotasks();
    assert.equal(sentMessages.length, 1);

    // Different nested object value triggers resync
    params = {
      type: "evil/override",
      growbox: "Tent 1",
      filter: { a: 2 },
      nanVal: Number.NaN,
    };
    widget.setHass(hass);
    await flushMicrotasks();
    assert.equal(sentMessages.length, 2);

    // Circular nested object with matching key set does not throw in JSON.stringify and triggers resync
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    params = {
      type: "evil/override",
      growbox: "Tent 1",
      filter: circular,
      nanVal: Number.NaN,
    };
    widget.setHass(hass);
    await flushMicrotasks();
    assert.equal(sentMessages.length, 3);

    // Fallback refresh() also preserves fallbackType over any stray params.type
    params = { type: "evil/override", growbox: "Tent 2" };
    widget.setHass(hass);
    await flushMicrotasks();
    await widget.refresh();
    assert.equal(sentMessages[sentMessages.length - 1].type, "kraut_control/get_params_guard");
  });

  test("tracks server_now_utc clock offset, retryAfterMs, admin changes, and retry() updates", async () => {
    const host = new FakeHost();
    const fakeNow = Date.parse("2026-06-01T12:00:00Z");
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    try {
      let pushCb: ((payload: unknown) => void) | null = null;
      let shouldFailSub = true;
      let resolveSub: ((fn: HassUnsubscribeFunc) => void) | null = null;
      const ev = createEventConnection((cb) => {
        if (shouldFailSub) {
          return Promise.reject(new Error("sub unavailable"));
        }
        pushCb = cb as (payload: unknown) => void;
        return new Promise<HassUnsubscribeFunc>((resolve) => {
          resolveSub = resolve;
        });
      });

      let onSubCalls = 0;
      const widget = new WidgetDataController<{ server_now_utc?: unknown; count?: number }>(host, {
        subscribeType: "kraut_control/sub_clock",
        fallbackType: "kraut_control/get_clock",
        retryCooldownMs: 10_000,
        getParams: () => ({ growbox: "Tent 1" }),
        getWatchKey: () => "w",
        onSubscribedHass: () => {
          onSubCalls += 1;
        },
      });

      const hass: HomeAssistant = {
        user: { is_admin: true },
        connection: ev.conn,
        callWS: async () => {
          throw new Error("fallback down");
        },
      };

      widget.setHass(hass);
      await flushMicrotasks();
      assert.equal(widget.error, "fallback down");
      assert.equal(widget.retryAfterMs, fakeNow + 10_000);
      assert.equal(widget.clockOffsetMs, 0);
      assert.equal(widget.serverNowMs(), fakeNow);

      // retry() preserves the ready listener on the same connection and loads fresh data
      shouldFailSub = false;
      const updatesBeforeRetry = host.updateCount;
      widget.retry();
      assert.equal(widget.loading, true);
      assert.equal(widget.retryAfterMs, 0);
      assert.equal(ev.addCalls, 1);
      assert.equal(ev.removeCalls, 0);
      // loading transitioned false -> true inside sync(), so retry() avoids a double requestUpdate()
      assert.equal(host.updateCount, updatesBeforeRetry + 1);
      pushCb!({ server_now_utc: "2026-06-01T12:00:05Z", count: 1 });
      resolveSub!(() => {});
      await flushMicrotasks();

      assert.equal(widget.isSubscribed, true);
      assert.equal(widget.clockOffsetMs, 5_000);
      assert.equal(widget.serverNowMs(), fakeNow + 5_000);
      assert.equal(widget.serverNowMs(fakeNow + 1_000), fakeNow + 6_000);

      // Invalid, non-string, and missing server_now_utc reset clockOffsetMs to 0
      pushCb!({ server_now_utc: "not-a-date", count: 2 });
      assert.equal(widget.clockOffsetMs, 0);
      pushCb!({ server_now_utc: 12345, count: 3 });
      assert.equal(widget.clockOffsetMs, 0);
      pushCb!({ count: 4 });
      assert.equal(widget.clockOffsetMs, 0);

      // Flipping user.is_admin triggers requestUpdate() even while subscribed with cached data
      const updatesBeforeAdminFlip = host.updateCount;
      widget.setHass({ ...hass, user: { is_admin: false } });
      assert.equal(host.updateCount, updatesBeforeAdminFlip + 1);
      assert.equal(onSubCalls, 1);

      // retry() when data is already loaded keeps loading=false and explicitly calls requestUpdate()
      const updatesBeforeLoadedRetry = host.updateCount;
      widget.retry();
      assert.equal(widget.loading, false);
      assert.equal(host.updateCount, updatesBeforeLoadedRetry + 1);
      resolveSub!(() => {});
      await flushMicrotasks();

      // retry() works cleanly on a callWS-only hass (no connection) and when hass is null
      let wsOnlyRetryCalls = 0;
      widget.setHass({
        callWS: async () => {
          wsOnlyRetryCalls += 1;
          return { count: 9 } as never;
        },
      });
      await flushMicrotasks();
      widget.retry();
      await flushMicrotasks();
      assert.equal(wsOnlyRetryCalls, 2);

      widget.setHass(null);
      widget.retry();
      assert.equal(widget.error, null);
    } finally {
      nowSpy.mockRestore();
    }
  });

  test("handles non-object, array, and malformed labels payloads safely in _hydrateLabels", async () => {
    const host = new FakeHost();
    let pushCb: ((payload: unknown) => void) | null = null;
    const widget = new WidgetDataController<unknown>(host, {
      subscribeType: "kraut_control/sub_labels",
      fallbackType: "kraut_control/get_labels",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "k",
    });

    const hass: HomeAssistant = {
      connection: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (payload: unknown) => void;
          return () => {};
        },
      },
      callWS: async () => ({}) as never,
    };

    widget.setHass(hass);
    await flushMicrotasks();

    // Non-object and array payloads pass through untouched
    pushCb!(null);
    assert.equal(widget.data, null);
    pushCb!([1, 2, 3]);
    assert.deepEqual(widget.data, [1, 2, 3]);
    pushCb!("raw");
    assert.equal(widget.data, "raw");

    // Array or object labels pass through untouched without mutating subsequent frames
    pushCb!({ count: 1, labels: ["bad"] });
    pushCb!({ count: 2 });
    assert.deepEqual(widget.data, { count: 2 });

    pushCb!({ count: 3, labels: { heading: "Tent" } });
    pushCb!({ count: 4 });
    assert.deepEqual(widget.data, { count: 4 });
    pushCb!({ count: 5, labels: null });
    assert.deepEqual(widget.data, { count: 5, labels: null });
  });

  test("never traps in infinite loading on null subscribe rejections, synchronous throws, or forceRefresh without callWS", async () => {
    // 1) subscribeMessage-only hass rejecting with null sets localized error and clears loading
    const host1 = new FakeHost();
    const w1 = new WidgetDataController<{ ok: boolean }>(host1, {
      subscribeType: "kraut_control/sub_null_err",
      fallbackType: "kraut_control/get_null_err",
      getParams: () => ({ growbox: "Tent 1", language: "de" }),
      getWatchKey: () => "w",
    });
    w1.setHass({
      connection: {
        subscribeMessage: () => Promise.reject(null),
      },
    } as unknown as HomeAssistant);
    assert.equal(w1.loading, true);
    await flushMicrotasks();
    assert.equal(w1.loading, false);
    assert.equal(w1.error, "Unbekannter Fehler");

    // sync(true) during fallback cooldown without callWS stays non-loading and returns false
    assert.equal(w1.sync(true), false);
    assert.equal(w1.loading, false);

    // 2) Synchronous throw inside subscribeMessage (no callWS) does not leave loading=true
    const host2 = new FakeHost();
    const w2 = new WidgetDataController<{ ok: boolean }>(host2, {
      subscribeType: "kraut_control/sub_sync_throw",
      fallbackType: "kraut_control/get_sync_throw",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w2.setHass({
      language: "en",
      connection: {
        subscribeMessage: () => {
          throw new Error("sync sub crash");
        },
      },
    } as unknown as HomeAssistant);
    assert.equal(w2.loading, false);
    assert.equal(w2.error, "sync sub crash");
    assert.equal(w2.isInFlight, false);

    // 3) Synchronous throw inside callWS (no subscribeMessage) does not leave loading=true
    const host3 = new FakeHost();
    const w3 = new WidgetDataController<{ ok: boolean }>(host3, {
      subscribeType: "kraut_control/sub_ws_sync",
      fallbackType: "kraut_control/get_ws_sync",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w3.setHass({
      language: "en",
      callWS: () => {
        throw { code: "ws_sync_err", message: "sync callWS crash" };
      },
    } as unknown as HomeAssistant);
    assert.equal(w3.loading, false);
    assert.equal(w3.error, "sync callWS crash");
    assert.equal(w3.isInFlight, false);

    // 4) sync(true) while subscribeMessage handshake is in flight does not fire parallel callWS
    const host4 = new FakeHost();
    let parallelWsCalls = 0;
    let resolveSub!: (fn: HassUnsubscribeFunc) => void;
    const w4 = new WidgetDataController<{ ok: boolean }>(host4, {
      subscribeType: "kraut_control/sub_in_flight",
      fallbackType: "kraut_control/get_in_flight",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w4.setHass({
      connection: {
        subscribeMessage: () =>
          new Promise<HassUnsubscribeFunc>((resolve) => {
            resolveSub = resolve;
          }),
      },
      callWS: async () => {
        parallelWsCalls += 1;
        return { ok: true } as never;
      },
    });
    assert.equal(w4.isInFlight, true);
    assert.equal(w4.sync(true), false);
    assert.equal(parallelWsCalls, 0);
    // Non-function unsub handle from a faulty mock is ignored safely on teardown
    resolveSub(null as unknown as HassUnsubscribeFunc);
    await flushMicrotasks();
    w4.hostDisconnected();
  });

  test("guards re-entrant unsub() callbacks that disconnect or resync during _start() and transport loss", async () => {
    // 1) Re-entrant unsub() calling hostDisconnected() during param-change _start()
    const host1 = new FakeHost();
    let box1 = "Tent A";
    let subCalls1 = 0;
    const ev1 = createEventConnection(async () => {
      subCalls1 += 1;
      return () => {
        w1.hostDisconnected();
      };
    });
    const w1 = new WidgetDataController<{ ok: boolean }>(host1, {
      subscribeType: "kraut_control/sub_reentrant_disc",
      fallbackType: "kraut_control/get_reentrant_disc",
      getParams: () => ({ growbox: box1 }),
      getWatchKey: () => box1,
    });
    const hass1: HomeAssistant = {
      connection: ev1.conn,
      callWS: async () => ({ ok: true }) as never,
    };
    w1.setHass(hass1);
    await flushMicrotasks();
    assert.equal(subCalls1, 1);

    box1 = "Tent B";
    w1.setHass(hass1);
    await flushMicrotasks();
    assert.equal(subCalls1, 1, "aborted _start() must not open a subscription while disconnected");
    assert.equal(w1.loading, false);
    assert.equal(ev1.listeners.get("ready")?.size ?? 0, 0);

    // 2) Re-entrant unsub() calling setHass(newerHass) during _start() lets newer generation win
    const host2 = new FakeHost();
    let box2 = "Tent A";
    const subscribedBoxes: string[] = [];
    let w2Ref: WidgetDataController<{ box: string }> | null = null;
    const newerHass: HomeAssistant = {
      connection: {
        subscribeMessage: async (cb, msg) => {
          subscribedBoxes.push(`new:${String(msg.growbox)}`);
          (cb as (p: { box: string }) => void)({ box: "from-new" });
          return () => {};
        },
      },
      callWS: async () => ({ box: "fallback" }) as never,
    };
    const oldHass: HomeAssistant = {
      connection: {
        subscribeMessage: async (_cb, msg) => {
          subscribedBoxes.push(`old:${String(msg.growbox)}`);
          return () => {
            if (box2 === "Tent B") {
              box2 = "Tent C";
              w2Ref?.setHass(newerHass);
            }
          };
        },
      },
      callWS: async () => ({ box: "fallback" }) as never,
    };
    w2Ref = new WidgetDataController<{ box: string }>(host2, {
      subscribeType: "kraut_control/sub_reentrant_switch",
      fallbackType: "kraut_control/get_reentrant_switch",
      getParams: () => ({ growbox: box2 }),
      getWatchKey: () => box2,
    });
    w2Ref.setHass(oldHass);
    await flushMicrotasks();
    assert.deepEqual(subscribedBoxes, ["old:Tent A"]);

    box2 = "Tent B";
    w2Ref.setHass(oldHass);
    await flushMicrotasks();
    assert.deepEqual(subscribedBoxes, ["old:Tent A", "new:Tent C"]);
    assert.deepEqual(w2Ref.data, { box: "from-new" });
    assert.equal(w2Ref.isSubscribed, true);

    // 3) Re-entrant unsub() calling hostDisconnected() during transport loss (!hasTransport)
    const host3 = new FakeHost();
    const w3 = new WidgetDataController<{ ok: boolean }>(host3, {
      subscribeType: "kraut_control/sub_reentrant_notransport",
      fallbackType: "kraut_control/get_reentrant_notransport",
      getParams: () => ({ growbox: "Tent A" }),
      getWatchKey: () => "a",
    });
    const stubEv = createEventConnection(undefined);
    w3.setHass({
      connection: {
        subscribeMessage: async () => () => {
          w3.hostDisconnected();
        },
      },
      callWS: async () => ({ ok: true }) as never,
    });
    await flushMicrotasks();
    assert.equal(w3.isSubscribed, true);

    w3.setHass({ connection: stubEv.conn } as unknown as HomeAssistant);
    assert.equal(stubEv.listeners.get("ready")?.size ?? 0, 0);
    assert.equal(w3.loading, false);
  });

  test("handles reconnect ready events across disconnected, healthy, errored-subscribed, in-flight fallback, callWS-only, and idle states", async () => {
    // 1) Connection without removeEventListener firing "ready" after disconnect & setHass(null) is ignored
    const host1 = new FakeHost();
    let subCalls1 = 0;
    const noRemoveEv = createEventConnection(
      async (cb) => {
        subCalls1 += 1;
        (cb as (p: { n: number }) => void)({ n: subCalls1 });
        return () => {};
      },
      { omitRemove: true },
    );
    const w1 = new WidgetDataController<{ n: number }>(host1, {
      subscribeType: "kraut_control/sub_noremove",
      fallbackType: "kraut_control/get_noremove",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    const hass1: HomeAssistant = {
      connection: noRemoveEv.conn,
      callWS: async () => {
        throw new Error("manual refresh failed");
      },
    };
    w1.setHass(hass1);
    await flushMicrotasks();
    assert.equal(subCalls1, 1);

    // Firing "ready" while healthy & subscribed is a no-op
    noRemoveEv.emitReady();
    await flushMicrotasks();
    assert.equal(subCalls1, 1);

    // Failed manual refresh while subscribed preserves stale data and sets error without fallback cooldown
    await w1.refresh();
    assert.deepEqual(w1.data, { n: 1 });
    assert.equal(w1.error, "manual refresh failed");
    assert.equal(w1.isSubscribed, true);

    // Firing "ready" while subscribed with an error forces a fresh subscribe and clears the error
    noRemoveEv.emitReady();
    await flushMicrotasks();
    assert.equal(subCalls1, 2);
    assert.equal(w1.error, null);
    assert.deepEqual(w1.data, { n: 2 });

    // Firing "ready" after hostDisconnected() is ignored
    w1.hostDisconnected();
    noRemoveEv.emitReady();
    await flushMicrotasks();
    assert.equal(subCalls1, 2);

    // Firing "ready" after setHass(null) while connected is ignored
    w1.setHass(null);
    w1.hostConnected();
    noRemoveEv.emitReady();
    await flushMicrotasks();
    assert.equal(subCalls1, 2);

    // 2) "ready" while in-flight fallback callWS on push-capable connection upgrades immediately
    const host2 = new FakeHost();
    let subAttempts2 = 0;
    let resolveStaleFallback!: (val: { v: string }) => void;
    const ev2 = createEventConnection(async (cb) => {
      subAttempts2 += 1;
      if (subAttempts2 === 1) {
        throw new Error("socket reconnecting");
      }
      (cb as (p: { v: string }) => void)({ v: "live-push" });
      return () => {};
    });
    const w2 = new WidgetDataController<{ v: string }>(host2, {
      subscribeType: "kraut_control/sub_upgrade",
      fallbackType: "kraut_control/get_upgrade",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w2.setHass({
      connection: ev2.conn,
      callWS: () =>
        new Promise<{ v: string }>((resolve) => {
          resolveStaleFallback = resolve;
        }) as never,
    });
    await flushMicrotasks();
    assert.equal(subAttempts2, 1);
    assert.equal(w2.isSubscribed, false);
    assert.equal(w2.isInFlight, true);

    // Socket emits "ready" before stale fallback callWS resolves
    ev2.emitReady();
    await flushMicrotasks();
    assert.equal(subAttempts2, 2);
    assert.equal(w2.isSubscribed, true);
    assert.deepEqual(w2.data, { v: "live-push" });

    // Stale fallback resolving later is discarded
    resolveStaleFallback({ v: "stale-fallback" });
    await flushMicrotasks();
    assert.deepEqual(w2.data, { v: "live-push" });

    // 3) "ready" on callWS-only connection with addEventListener: retries in cooldown, preserves in-flight
    const host3 = new FakeHost();
    let wsCalls3 = 0;
    let resolveInFlightWs!: (val: { n: number }) => void;
    const ev3 = createEventConnection(undefined);
    const w3 = new WidgetDataController<{ n: number }>(host3, {
      subscribeType: "kraut_control/sub_ws_ready",
      fallbackType: "kraut_control/get_ws_ready",
      retryCooldownMs: 30_000,
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w3.setHass({
      connection: ev3.conn,
      callWS: () => {
        wsCalls3 += 1;
        if (wsCalls3 === 1) {
          return Promise.resolve({ n: 1 }) as never;
        }
        return new Promise<{ n: number }>((resolve) => {
          resolveInFlightWs = resolve;
        }) as never;
      },
    });
    await flushMicrotasks();
    assert.equal(wsCalls3, 1);
    assert.deepEqual(w3.data, { n: 1 });

    // "ready" breaks fallback cooldown and starts a fresh callWS
    ev3.emitReady();
    assert.equal(wsCalls3, 2);
    assert.equal(w3.isInFlight, true);
    // Another "ready" while healthy callWS is already in flight does not duplicate it
    ev3.emitReady();
    assert.equal(wsCalls3, 2);
    resolveInFlightWs({ n: 2 });
    await flushMicrotasks();
    assert.deepEqual(w3.data, { n: 2 });

    // 4) "ready" while _state === "idle" (transport initially absent, then attached to same connection)
    const host4 = new FakeHost();
    let subCalls4 = 0;
    const ev4 = createEventConnection(undefined);
    const w4 = new WidgetDataController<{ ok: boolean }>(host4, {
      subscribeType: "kraut_control/sub_idle",
      fallbackType: "kraut_control/get_idle",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w4.setHass({ connection: ev4.conn } as unknown as HomeAssistant);
    assert.equal(ev4.listeners.get("ready")?.size, 1);
    // Attach subscribeMessage on the same connection object and emit "ready"
    ev4.conn.subscribeMessage = async (cb) => {
      subCalls4 += 1;
      (cb as (p: { ok: boolean }) => void)({ ok: true });
      return () => {};
    };
    ev4.emitReady();
    await flushMicrotasks();
    assert.equal(subCalls4, 1);
    assert.equal(w4.isSubscribed, true);

    // Switching connection detaches listener from previous connection; clearing connection detaches cleanly
    const ev5 = createEventConnection(async () => () => {});
    w4.setHass({ connection: ev5.conn, callWS: async () => ({ ok: true }) as never });
    assert.equal(ev4.listeners.get("ready")?.size ?? 0, 0);
    assert.equal(ev5.listeners.get("ready")?.size, 1);
    w4.setHass({ callWS: async () => ({ ok: true }) as never });
    assert.equal(ev5.listeners.get("ready")?.size ?? 0, 0);
  });

  test("uses latest hass.callWS after subscribeMessage rejection and protects overlapping refresh() from premature fallback teardown", async () => {
    // 1) hass updates on the same connection during subscribeMessage; fallback uses latest callWS
    const host1 = new FakeHost();
    let rejectSub!: (err: Error) => void;
    const conn = {
      subscribeMessage: () =>
        new Promise<HassUnsubscribeFunc>((_resolve, reject) => {
          rejectSub = reject;
        }),
    };
    const w1 = new WidgetDataController<{ src: string }>(host1, {
      subscribeType: "kraut_control/sub_latest_hass",
      fallbackType: "kraut_control/get_latest_hass",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    w1.setHass({ connection: conn } as unknown as HomeAssistant);
    w1.setHass({
      connection: conn,
      callWS: async () => ({ src: "newer-callWS" }) as never,
    });
    rejectSub(new Error("no subscribe"));
    await flushMicrotasks();
    assert.deepEqual(w1.data, { src: "newer-callWS" });

    // 2) Mid-load callWS swap triggers refresh(); old fallback settling first does not clear isInFlight or allow sync() to abort refresh()
    const host2 = new FakeHost();
    let resolveInitialFallback!: (val: { v: number }) => void;
    let resolveReplacementRefresh!: (val: { v: number }) => void;
    let replacementCalls = 0;
    const w2 = new WidgetDataController<{ v: number }>(host2, {
      subscribeType: "kraut_control/sub_swap",
      fallbackType: "kraut_control/get_swap",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "w",
    });
    const hassA: HomeAssistant = {
      callWS: () =>
        new Promise<{ v: number }>((resolve) => {
          resolveInitialFallback = resolve;
        }) as never,
    };
    const hassB: HomeAssistant = {
      callWS: () => {
        replacementCalls += 1;
        return new Promise<{ v: number }>((resolve) => {
          resolveReplacementRefresh = resolve;
        }) as never;
      },
    };

    w2.setHass(hassA);
    assert.equal(w2.loading, true);
    assert.equal(w2.isInFlight, true);

    // Swapping callWS mid-load dispatches replacement refresh()
    w2.setHass(hassB);
    assert.equal(replacementCalls, 1);

    // Initial fallback finishes first -> ignored, but replacement refresh() is STILL in flight
    resolveInitialFallback({ v: 1 });
    await flushMicrotasks();
    assert.equal(w2.data, null);
    assert.equal(w2.isInFlight, true);

    // Unrelated hass tick while replacement refresh() is in flight must NOT start another request
    w2.setHass({ ...hassB });
    assert.equal(replacementCalls, 1);

    resolveReplacementRefresh({ v: 2 });
    await flushMicrotasks();
    assert.deepEqual(w2.data, { v: 2 });
    assert.equal(w2.isInFlight, false);
    assert.equal(w2.loading, false);
  });

  test("skips fallback polling while subscribing or idle, blocks disconnected refresh/boundary calls, and handles clock jumps & connected Element hosts", async () => {
    // 1) Connected Element host initializes _connected = true
    const connectedEl = document.createElement("div") as unknown as HTMLElement &
      ReactiveControllerHost;
    connectedEl.addController = () => {};
    connectedEl.removeController = () => {};
    connectedEl.requestUpdate = () => {};
    Object.defineProperty(connectedEl, "updateComplete", { value: Promise.resolve(true) });
    document.body.appendChild(connectedEl);

    try {
      let lang = "en";
      let watch = "w1";
      let subCount = 0;
      let resolveSecondSub!: (fn: HassUnsubscribeFunc) => void;
      let fallbackHassCalls = 0;
      let watchChangeCalls = 0;
      let wsCalls = 0;

      const widget = new WidgetDataController<{ lang: string }>(connectedEl, {
        subscribeType: "kraut_control/sub_mid_handshake",
        fallbackType: "kraut_control/get_mid_handshake",
        getParams: () => ({ language: lang }),
        getWatchKey: () => watch,
        onFallbackHass: () => {
          fallbackHassCalls += 1;
          return false;
        },
        onWatchChange: () => {
          watchChangeCalls += 1;
        },
      });

      const hass: HomeAssistant = {
        connection: {
          subscribeMessage: (cb) => {
            subCount += 1;
            if (subCount === 1) {
              (cb as (p: { lang: string }) => void)({ lang: "en" });
              return Promise.resolve(() => {});
            }
            return new Promise<HassUnsubscribeFunc>((resolve) => {
              resolveSecondSub = resolve;
            });
          },
        },
        callWS: async () => {
          wsCalls += 1;
          return { lang } as never;
        },
      };

      widget.setHass(hass);
      await flushMicrotasks();
      assert.equal(widget.isSubscribed, true);
      assert.deepEqual(widget.data, { lang: "en" });

      // Language switch starts a second subscribeMessage ("subscribing") while stale data remains visible
      lang = "de";
      widget.setHass(hass);
      assert.equal(subCount, 2);
      assert.equal(widget.isSubscribed, false);
      assert.equal(widget.isInFlight, true);

      // Entity state ticks mid-handshake must NOT invoke onFallbackHass, onWatchChange, or callWS
      watch = "w2";
      widget.setHass({ ...hass });
      assert.equal(fallbackHassCalls, 0);
      assert.equal(watchChangeCalls, 0);
      assert.equal(wsCalls, 0);

      // Transport loss while stale data is visible puts state to "idle" and skips fallback callbacks
      widget.setHass({} as unknown as HomeAssistant);
      assert.equal(fallbackHassCalls, 0);
      assert.equal(wsCalls, 0);
      resolveSecondSub(() => {});
      await flushMicrotasks();

      // Switch to callWS-only fallback, verify watch-key change invokes onWatchChange + refresh()
      const wsOnlyHass: HomeAssistant = {
        callWS: async () => {
          wsCalls += 1;
          return { lang: `ws-${wsCalls}` } as never;
        },
      };
      widget.setHass(wsOnlyHass);
      await flushMicrotasks();
      const wsAfterLoad = wsCalls;
      watch = "w3";
      widget.setHass({ ...wsOnlyHass });
      await flushMicrotasks();
      assert.equal(fallbackHassCalls, 1);
      assert.equal(watchChangeCalls, 1);
      assert.equal(wsCalls, wsAfterLoad + 1);

      // Overlapping refresh() calls serialize cleanly and coalesce to a single trailing fetch
      let resolveFirstRefresh!: (v: { lang: string }) => void;
      let resolveSecondRefresh!: (v: { lang: string }) => void;
      let overlapCount = 0;
      const overlapHass: HomeAssistant = {
        callWS: () => {
          overlapCount += 1;
          return new Promise<{ lang: string }>((resolve) => {
            if (overlapCount === 1) {
              resolveFirstRefresh = resolve;
            } else {
              resolveSecondRefresh = resolve;
            }
          }) as never;
        },
      };
      widget.setHass(overlapHass);
      const r1 = widget.refresh();
      const r2 = widget.refresh();
      const r3 = widget.refresh();
      assert.equal(r1, r2);
      assert.equal(r2, r3);
      assert.equal(overlapCount, 1);
      assert.equal(widget.isInFlight, true);
      resolveFirstRefresh({ lang: "first-r1" });
      await flushMicrotasks();
      assert.equal(overlapCount, 2);
      assert.deepEqual(widget.data, { lang: "first-r1" });
      assert.equal(widget.isInFlight, true);
      resolveSecondRefresh({ lang: "fresh-r2" });
      await r2;
      assert.deepEqual(widget.data, { lang: "fresh-r2" });
      assert.equal(widget.isInFlight, false);

      // Boundary refresh with default cooldownMs/nowMs and backwards clock jump recovery
      widget.setHass(wsOnlyHass);
      await flushMicrotasks();
      const wsBeforeBoundary = wsCalls;
      assert.equal(widget.refreshIfBoundaryExpired("timer-1"), true);
      await flushMicrotasks();
      assert.equal(wsCalls, wsBeforeBoundary + 1);
      // Backwards system clock jump allows immediate refresh instead of stalling for hours
      assert.equal(widget.refreshIfBoundaryExpired("timer-1", 60_000, 1_000), true);
      await flushMicrotasks();
      assert.equal(wsCalls, wsBeforeBoundary + 2);

      // resetForConfig(false, false, { resync: false }) keeps data and does not fetch
      widget.resetForConfig(false, false, { resync: false });
      assert.notEqual(widget.data, null);
      assert.equal(wsCalls, wsBeforeBoundary + 2);

      // Disconnected host refuses refresh() and refreshIfBoundaryExpired() without sending callWS or poisoning cooldown
      widget.hostDisconnected();
      await widget.refresh();
      assert.equal(widget.refreshIfBoundaryExpired("timer-disconnected", 60_000, 5_000), false);
      assert.equal(wsCalls, wsBeforeBoundary + 2);

      // Reconnecting allows "timer-disconnected" to dispatch immediately
      widget.hostConnected();
      await flushMicrotasks();
      const wsAfterReconnect = wsCalls;
      assert.equal(widget.refreshIfBoundaryExpired("timer-disconnected", 60_000, 5_000), true);
      await flushMicrotasks();
      assert.equal(wsCalls, wsAfterReconnect + 1);
    } finally {
      connectedEl.remove();
    }
  });
});
