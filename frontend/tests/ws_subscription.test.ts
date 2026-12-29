import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { afterEach, test, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../src/cards/nav/nav-card.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type {
  HassConnection,
  HassConnectionEvent,
  HassUnsubscribeFunc,
  HomeAssistant,
} from "../src/types.ts";
import { createMockHass, mountCard } from "./dom_helper.ts";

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

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T | PromiseLike<T>) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  if (!resolveFn || !rejectFn) {
    throw new Error("Promise executor did not initialize deferred handlers");
  }
  return { promise, resolve: resolveFn, reject: rejectFn };
}

async function flushMicrotasks(rounds = 4): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

/**
 * Construct a deliberately partial `HomeAssistant` object (e.g. missing `callWS`
 * or `connection`) for negative transport-loss and subscribe-only tests.
 */
function makePartialHass(partial: Partial<HomeAssistant>): HomeAssistant {
  return partial as HomeAssistant;
}

function createPushCapture<T>(): {
  capture: (cb: (ev: unknown) => void) => void;
  emit: (payload: T) => void;
} {
  let latest: ((payload: T) => void) | null = null;
  return {
    capture(cb) {
      latest = cb as (payload: T) => void;
    },
    emit(payload) {
      assert.ok(latest, "expected subscription push callback to be registered");
      latest(payload);
    },
  };
}

function createReadyConnection(subscribeMessage?: HassConnection["subscribeMessage"]): {
  conn: HassConnection;
  listeners: Map<HassConnectionEvent, Set<() => void>>;
  readonly addCalls: number;
  readonly removeCalls: number;
  emitReady: () => void;
} {
  const listeners = new Map<HassConnectionEvent, Set<() => void>>();
  let addCalls = 0;
  let removeCalls = 0;
  const conn: HassConnection = {
    ...(subscribeMessage ? { subscribeMessage } : {}),
    addEventListener(eventType: HassConnectionEvent, listener: () => void): void {
      addCalls += 1;
      const set = listeners.get(eventType) ?? new Set<() => void>();
      set.add(listener);
      listeners.set(eventType, set);
    },
    removeEventListener(eventType: HassConnectionEvent, listener: () => void): void {
      removeCalls += 1;
      listeners.get(eventType)?.delete(listener);
    },
  };
  return {
    conn,
    listeners,
    get addCalls() {
      return addCalls;
    },
    get removeCalls() {
      return removeCalls;
    },
    emitReady() {
      for (const fn of [...(listeners.get("ready") ?? [])]) {
        fn();
      }
    },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

test("WidgetDataController subscribes via subscribeMessage, pushes with a single requestUpdate, and cleans up on disconnect", async () => {
  const host = new FakeHost();
  const received: Array<{ count: number }> = [];
  let params: Record<string, unknown> = { growbox: "Tent 1", language: "en" };
  const widget = new WidgetDataController<{ count: number }>(host, {
    subscribeType: "kraut_control/subscribe_nav_summary",
    fallbackType: "kraut_control/nav_summary",
    getParams: () => params,
    getWatchKey: () => "w",
    onData: (p) => received.push(p),
  });
  assert.equal(host.controllers.length, 1, "single consolidated ReactiveController");

  const pushCallbacks: Array<(ev: { count: number }) => void> = [];
  const subscribeMessages: Array<Record<string, unknown>> = [];
  let unsubCalls = 0;
  let fallbackCalls = 0;

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb, msg) => {
        subscribeMessages.push(msg);
        const push = cb as (ev: { count: number }) => void;
        pushCallbacks.push(push);
        push({ count: subscribeMessages.length * 10 });
        return () => {
          unsubCalls += 1;
        };
      },
    },
    callWS: async <T>() => {
      fallbackCalls += 1;
      return { count: 99 } as T;
    },
  };

  widget.setHass(hass);
  await flushMicrotasks();

  assert.equal(subscribeMessages.length, 1);
  assert.deepEqual(subscribeMessages[0], {
    growbox: "Tent 1",
    language: "en",
    type: "kraut_control/subscribe_nav_summary",
  });
  assert.equal(fallbackCalls, 0);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(received, [{ count: 10 }]);

  // Identical key + new hass reference sharing the same connection does NOT re-subscribe
  widget.setHass({ ...hass });
  await flushMicrotasks();
  assert.equal(subscribeMessages.length, 1);

  // Live push triggers exactly ONE requestUpdate() (no double-update from nested controllers)
  const updatesBeforePush = host.updateCount;
  const firstPush = pushCallbacks[0];
  assert.ok(firstPush, "first subscription callback must be registered");
  firstPush({ count: 11 });
  assert.deepEqual(received, [{ count: 10 }, { count: 11 }]);
  assert.equal(host.updateCount, updatesBeforePush + 1);

  // Param change re-subscribes, unsubscribes previous stream, and ignores stale pushes on stream 1
  params = { growbox: "Tent 1", language: "de" };
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(subscribeMessages.length, 2);
  assert.deepEqual(subscribeMessages[1], {
    growbox: "Tent 1",
    language: "de",
    type: "kraut_control/subscribe_nav_summary",
  });
  assert.equal(unsubCalls, 1);
  assert.deepEqual(received, [{ count: 10 }, { count: 11 }, { count: 20 }]);

  firstPush({ count: 888 });
  assert.deepEqual(received, [{ count: 10 }, { count: 11 }, { count: 20 }]);

  // Disconnect tears down cleanly and ignores late pushes from stream 2
  widget.hostDisconnected();
  assert.equal(widget.isSubscribed, false);
  assert.equal(unsubCalls, 2);
  const secondPush = pushCallbacks[1];
  assert.ok(secondPush, "second subscription callback must be registered");
  secondPush({ count: 999 });
  assert.deepEqual(received, [{ count: 10 }, { count: 11 }, { count: 20 }]);

  // Reconnecting re-establishes subscription and delivers live pushes again
  widget.hostConnected();
  await flushMicrotasks();
  assert.equal(subscribeMessages.length, 3);
  assert.equal(widget.isSubscribed, true);
  const thirdPush = pushCallbacks[2];
  assert.ok(thirdPush, "third subscription callback must be registered");
  thirdPush({ count: 31 });
  assert.deepEqual(received, [
    { count: 10 },
    { count: 11 },
    { count: 20 },
    { count: 30 },
    { count: 31 },
  ]);

  widget.hostDisconnected();
  assert.equal(unsubCalls, 3);
});

test("WidgetDataController falls back to callWS when subscribeMessage is missing or rejects", async () => {
  const host = new FakeHost();
  const received: Array<{ v: string }> = [];
  let key = "k1";
  const widget = new WidgetDataController<{ v: string }>(host, {
    subscribeType: "kraut_control/subscribe_journal",
    fallbackType: "kraut_control/journal",
    getParams: () => ({ growbox: key }),
    getWatchKey: () => key,
    onData: (p) => received.push(p),
  });

  // 1) subscribeMessage rejects -> transparent fallback to callWS
  const fallbackMessages: Array<Record<string, unknown>> = [];
  const hassReject: HomeAssistant = {
    connection: {
      subscribeMessage: async () => {
        throw new Error("unknown_command");
      },
    },
    callWS: async <T>(msg: Record<string, unknown>) => {
      fallbackMessages.push(msg);
      return { v: "fallback-ok" } as T;
    },
  };
  widget.setHass(hassReject);
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.loading, false);
  assert.deepEqual(fallbackMessages, [{ growbox: "k1", type: "kraut_control/journal" }]);
  assert.deepEqual(received, [{ v: "fallback-ok" }]);
  assert.deepEqual(widget.data, { v: "fallback-ok" });
  assert.equal(widget.error, null);

  // 2) Missing subscribeMessage + failing callWS records error, and explicit refresh() retries callWS
  key = "k2";
  let failCalls = 0;
  const hassFail: HomeAssistant = {
    callWS: async () => {
      failCalls += 1;
      throw new Error(`ws-down-${failCalls}`);
    },
  };
  widget.setHass(hassFail);
  await flushMicrotasks();
  assert.equal(failCalls, 1);
  assert.equal(widget.error, "ws-down-1");
  assert.ok(widget.retryAfterMs > 0);

  await widget.refresh();
  assert.equal(failCalls, 2);
  assert.equal(widget.error, "ws-down-2");
});

test("Reactive cards activate push subscriptions when hass.connection.subscribeMessage is present", async () => {
  const subscribedTypes: string[] = [];
  let callWSCalls = 0;
  let unsubCount = 0;

  const hass: HomeAssistant = {
    language: "en",
    connection: {
      subscribeMessage: async (cb, msg) => {
        const emit = cb as (payload: Record<string, unknown>) => void;
        const type = String(msg.type);
        subscribedTypes.push(type);
        if (type === "kraut_control/subscribe_nav_summary") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            journal_count: 3,
            snapshot_count: 5,
          });
        } else if (type === "kraut_control/subscribe_actuator_overview") {
          emit({ found: true, language: "en", growbox: "Tent 1", devices: [] });
        } else if (type === "kraut_control/subscribe_light_cycle") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            mode: "normal",
            hours_on: 18,
            hours_off: 6,
          });
        } else if (type === "kraut_control/subscribe_journal") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            runs: [],
            snapshots: [],
            timeline: [],
          });
        }
        return () => {
          unsubCount += 1;
        };
      },
    },
    callWS: async <T>() => {
      callWSCalls += 1;
      return { found: false, language: "en" } as T;
    },
  };

  const nav = await mountCard(KrautControlNavCard, {
    config: { growbox: "Tent 1" },
    hass,
  });

  const act = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Tent 1" },
    hass,
  });

  const lc = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Tent 1" },
    hass,
  });

  const jr = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Tent 1" },
    hass,
  });

  assert.deepEqual(subscribedTypes, [
    "kraut_control/subscribe_nav_summary",
    "kraut_control/subscribe_actuator_overview",
    "kraut_control/subscribe_light_cycle",
    "kraut_control/subscribe_journal",
  ]);
  assert.equal(callWSCalls, 0);

  nav.remove();
  act.remove();
  lc.remove();
  jr.remove();
  assert.equal(unsubCount, 4);
});

test("WidgetDataController handles null hass, same-ref sync, disconnected sync, refresh, throwing unsub, and stale async races", async () => {
  const host = new FakeHost();
  const received: Array<{ n: number }> = [];
  let growbox = "Tent 1";
  const widget = new WidgetDataController<{ n: number }>(host, {
    subscribeType: "kraut_control/sub_test",
    fallbackType: "kraut_control/get_test",
    getParams: () => ({ growbox }),
    getWatchKey: () => growbox,
    onData: (p) => received.push(p),
  });

  // refresh() and hostConnected() no-op before any hass is configured
  await widget.refresh();
  widget.hostConnected();
  assert.equal(received.length, 0);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.loading, false);
  assert.equal(widget.error, null);

  // Sync with live subscription whose unsub throws on teardown
  let subscribeCalls = 0;
  let throwingUnsubCalls = 0;
  const liveHass: HomeAssistant = {
    connection: {
      subscribeMessage: async () => {
        subscribeCalls += 1;
        return () => {
          throwingUnsubCalls += 1;
          throw new Error("teardown race");
        };
      },
    },
    callWS: async <T>() => ({ n: 42 }) as T,
  };
  widget.setHass(liveHass);
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);
  assert.equal(subscribeCalls, 1);

  // Exact same hass ref + key is a no-op
  assert.equal(widget.sync(false), false);
  await flushMicrotasks();
  assert.equal(subscribeCalls, 1);

  // hostConnected() while already subscribed is a no-op
  widget.hostConnected();
  assert.equal(subscribeCalls, 1);

  const updatesBefore = host.updateCount;
  await widget.refresh();
  assert.deepEqual(received, [{ n: 42 }]);
  assert.equal(host.updateCount, updatesBefore + 1);

  // Same key with new hass lacking subscribeMessage tears down live stream and falls back to callWS
  let fallbackCalls = 0;
  const fallbackOnlyHass: HomeAssistant = {
    callWS: async <T>() => {
      fallbackCalls += 1;
      return { n: 7 } as T;
    },
  };
  widget.setHass(fallbackOnlyHass);
  await flushMicrotasks();
  assert.equal(throwingUnsubCalls, 1);
  assert.equal(widget.isSubscribed, false);
  assert.equal(fallbackCalls, 1);
  assert.deepEqual(received, [{ n: 42 }, { n: 7 }]);

  // Passing null hass tears down cleanly (ignoring throwing unsub)
  growbox = "Tent 2";
  widget.setHass(liveHass);
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);
  widget.setHass(null);
  assert.equal(throwingUnsubCalls, 2);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.hass, null);

  // Sync while disconnected defers start until hostConnected()
  widget.hostDisconnected();
  let deferredCalls = 0;
  const deferredHass: HomeAssistant = {
    callWS: async <T>() => {
      deferredCalls += 1;
      return { n: 100 } as T;
    },
  };
  growbox = "Tent 3";
  widget.setHass(deferredHass);
  await flushMicrotasks();
  assert.equal(deferredCalls, 0);
  widget.hostConnected();
  await flushMicrotasks();
  assert.equal(deferredCalls, 1);
  assert.deepEqual(received[received.length - 1], { n: 100 });

  // Hass without subscribeMessage and without callWS leaves controller idle without error
  const receivedCountBeforeBare = received.length;
  growbox = "Tent 4";
  widget.setHass(makePartialHass({}));
  await flushMicrotasks();
  await widget.refresh();
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.loading, false);
  assert.equal(widget.isInFlight, false);
  assert.equal(widget.error, null);
  assert.equal(received.length, receivedCountBeforeBare);

  // Stale subscribeMessage resolving after disconnect immediately unsubscribes (tolerates throw) and ignores late push
  const staleSubDeferred = createDeferred<HassUnsubscribeFunc>();
  const stalePush = createPushCapture<{ n: number }>();
  let staleUnsubCalled = 0;
  const staleSubHass: HomeAssistant = {
    connection: {
      subscribeMessage: (cb) => {
        stalePush.capture(cb as (ev: unknown) => void);
        return staleSubDeferred.promise;
      },
    },
    callWS: async <T>() => ({ n: -1 }) as T,
  };
  growbox = "Tent 5";
  widget.setHass(staleSubHass);
  widget.hostDisconnected();
  staleSubDeferred.resolve(() => {
    staleUnsubCalled += 1;
    throw new Error("late unsub failure");
  });
  await flushMicrotasks();
  assert.equal(staleUnsubCalled, 1);
  assert.equal(widget.isSubscribed, false);
  stalePush.emit({ n: -99 });
  assert.equal(received.length, receivedCountBeforeBare);

  // Stale subscribeMessage rejecting AFTER disconnect skips callWS fallback and leaves error null
  widget.hostConnected();
  const staleRejectSub = createDeferred<HassUnsubscribeFunc>();
  let skippedFallbackCalls = 0;
  const staleRejectSubHass: HomeAssistant = {
    connection: {
      subscribeMessage: () => staleRejectSub.promise,
    },
    callWS: async <T>() => {
      skippedFallbackCalls += 1;
      return { n: -2 } as T;
    },
  };
  growbox = "Tent 6";
  widget.setHass(staleRejectSubHass);
  widget.hostDisconnected();
  staleRejectSub.reject(new Error("aborted"));
  await flushMicrotasks();
  assert.equal(skippedFallbackCalls, 0);
  assert.equal(widget.error, null);
  assert.equal(widget.loading, false);

  // Stale fallback callWS resolving AFTER disconnect is ignored
  widget.hostConnected();
  const staleWsResolve = createDeferred<{ n: number }>();
  const staleWsHass: HomeAssistant = {
    callWS: <T>() => staleWsResolve.promise as Promise<T>,
  };
  const countBeforeStale = received.length;
  growbox = "Tent 7";
  widget.setHass(staleWsHass);
  widget.hostDisconnected();
  staleWsResolve.resolve({ n: 999 });
  await flushMicrotasks();
  assert.equal(received.length, countBeforeStale);
  assert.equal(widget.isInFlight, false);

  // Stale fallback callWS rejecting AFTER disconnect does not set error
  widget.hostConnected();
  const staleWsReject = createDeferred<{ n: number }>();
  const staleWsErrHass: HomeAssistant = {
    callWS: <T>() => staleWsReject.promise as Promise<T>,
  };
  growbox = "Tent 8";
  widget.setHass(staleWsErrHass);
  widget.hostDisconnected();
  staleWsReject.reject(new Error("late fail"));
  await flushMicrotasks();
  assert.equal(widget.error, null);
  assert.equal(widget.isInFlight, false);

  // Stale refresh() resolving AFTER disconnect is ignored (both _start fallback and refresh promises settle cleanly)
  widget.hostConnected();
  const slowResolveCalls: Array<Deferred<{ n: number }>> = [];
  const slowRefreshHass: HomeAssistant = {
    callWS: <T>() => {
      const d = createDeferred<{ n: number }>();
      slowResolveCalls.push(d);
      return d.promise as Promise<T>;
    },
  };
  growbox = "Tent 9";
  widget.setHass(slowRefreshHass);
  const refreshPromise = widget.refresh();
  assert.equal(slowResolveCalls.length, 2);
  widget.hostDisconnected();
  slowResolveCalls[0]?.resolve({ n: 554 });
  slowResolveCalls[1]?.resolve({ n: 555 });
  await refreshPromise;
  await flushMicrotasks();
  assert.equal(received.length, countBeforeStale);
  assert.equal(widget.isInFlight, false);

  // Stale refresh() rejecting AFTER disconnect does not set error
  widget.hostConnected();
  const slowRejectCalls: Array<Deferred<{ n: number }>> = [];
  const failRefreshHass: HomeAssistant = {
    callWS: <T>() => {
      const d = createDeferred<{ n: number }>();
      slowRejectCalls.push(d);
      return d.promise as Promise<T>;
    },
  };
  growbox = "Tent 10";
  widget.setHass(failRefreshHass);
  const failRefreshPromise = widget.refresh();
  assert.equal(slowRejectCalls.length, 2);
  widget.hostDisconnected();
  slowRejectCalls[0]?.reject(new Error("stale fallback fail"));
  slowRejectCalls[1]?.reject(new Error("stale refresh fail"));
  await failRefreshPromise;
  await flushMicrotasks();
  assert.equal(widget.error, null);
  assert.equal(widget.isInFlight, false);

  // subscribeMessage-only hass without callWS reports error and enters fallback cooldown on rejection
  widget.hostConnected();
  growbox = "Tent 11";
  let subOnlyCalls = 0;
  widget.setHass(
    makePartialHass({
      connection: {
        subscribeMessage: async () => {
          subOnlyCalls += 1;
          throw new Error("no sub");
        },
      },
    }),
  );
  await flushMicrotasks();
  assert.equal(subOnlyCalls, 1);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.loading, false);
  assert.equal(widget.error, "no sub");
  assert.ok(widget.retryAfterMs > 0);
  assert.equal(widget.sync(false), false);
  assert.equal(subOnlyCalls, 1);
});

test("WidgetDataController reattaches initial static labels when subsequent push frames omit them", async () => {
  const host = new FakeHost();
  const received: Array<{ count: number; labels?: Record<string, string> }> = [];
  const callbacks: Array<(msg: unknown) => void> = [];
  let params: Record<string, unknown> = { growbox: "Tent 1" };

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb, msg) => {
        const push = cb as (msg: unknown) => void;
        callbacks.push(push);
        const lang = (msg as { language?: string }).language;
        if (lang === "de") {
          push({ count: 10, labels: { title: "Growbox DE" } });
        } else if (lang === "nolabels") {
          push({ count: 20 });
        } else {
          push({ count: 1, labels: { title: "Growbox" } });
        }
        return () => {};
      },
    },
    callWS: async <T>() => ({ count: 0 }) as T,
  };

  const widget = new WidgetDataController<{ count: number; labels?: Record<string, string> }>(
    host,
    {
      subscribeType: "kraut_control/subscribe_nav_summary",
      fallbackType: "kraut_control/nav_summary",
      getParams: () => params,
      getWatchKey: () => "k",
      onData: (p) => received.push(p),
    },
  );
  widget.setHass(hass);
  await flushMicrotasks();

  assert.deepEqual(received[0], { count: 1, labels: { title: "Growbox" } });

  // Subsequent push omits unchanged labels; controller reattaches cached labels transparently
  const pushEn = callbacks[0];
  assert.ok(pushEn, "initial subscription callback must be registered");
  pushEn({ count: 2 });
  assert.deepEqual(received[1], { count: 2, labels: { title: "Growbox" } });

  // Pushing updated labels replaces the cache for subsequent frameless pushes
  pushEn({ count: 3, labels: { title: "Growbox v2" } });
  pushEn({ count: 4 });
  assert.deepEqual(received[2], { count: 3, labels: { title: "Growbox v2" } });
  assert.deepEqual(received[3], { count: 4, labels: { title: "Growbox v2" } });

  // Re-subscribing with new params clears cached labels so a new language starts fresh
  params = { growbox: "Tent 1", language: "de" };
  widget.setHass(hass);
  await flushMicrotasks();
  assert.deepEqual(received[4], { count: 10, labels: { title: "Growbox DE" } });
  const pushDe = callbacks[1];
  assert.ok(pushDe, "re-subscribed German callback must be registered");
  pushDe({ count: 11 });
  assert.deepEqual(received[5], { count: 11, labels: { title: "Growbox DE" } });

  // Resubscribing into a stream without labels must NOT leak previous language's cached labels
  params = { growbox: "Tent 1", language: "nolabels" };
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(received.length, 7);
  assert.deepEqual(received[6], { count: 20 });
  assert.equal("labels" in received[6], false);
});

test("WidgetDataController resubscribes on connection change, avoids in-flight livelock, and throttles fallback retries", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(100_000);

  const host = new FakeHost();
  const received: Array<{ v: number }> = [];
  const widget = new WidgetDataController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_r11",
    fallbackType: "kraut_control/get_r11",
    retryCooldownMs: 15_000,
    getParams: () => ({ growbox: "Tent" }),
    getWatchKey: () => "w",
    onData: (p) => received.push(p),
  });

  // 1) In-flight subscribeMessage is NOT torn down by rapid hass updates on the same connection
  let subCalls = 0;
  let unsubCalls = 0;
  const subADeferred = createDeferred<HassUnsubscribeFunc>();
  const pushA = createPushCapture<{ v: number }>();
  const connA: HassConnection = {
    subscribeMessage: (cb) => {
      subCalls += 1;
      pushA.capture(cb as (ev: unknown) => void);
      return subADeferred.promise;
    },
  };
  const hassA1: HomeAssistant = { connection: connA, callWS: async <T>() => ({ v: 0 }) as T };
  const hassA2: HomeAssistant = { connection: connA, callWS: async <T>() => ({ v: 0 }) as T };

  widget.setHass(hassA1);
  widget.setHass(hassA2);
  widget.setHass({ ...hassA1 });
  assert.equal(subCalls, 1, "in-flight subscribe must not be cancelled by same-connection syncs");
  assert.equal(widget.isInFlight, true);

  subADeferred.resolve(() => {
    unsubCalls += 1;
  });
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);
  assert.equal(widget.isInFlight, false);
  assert.equal(unsubCalls, 0);

  // 2) Reconnect with a NEW hass.connection object MUST tear down old stream, ignore stale pushes, and resubscribe
  let connBCalls = 0;
  const pushB = createPushCapture<{ v: number }>();
  const connB: HassConnection = {
    subscribeMessage: async (cb) => {
      connBCalls += 1;
      pushB.capture(cb as (ev: unknown) => void);
      return () => {
        unsubCalls += 1;
      };
    },
  };
  widget.setHass({ connection: connB, callWS: async <T>() => ({ v: 0 }) as T });
  await flushMicrotasks();
  assert.equal(unsubCalls, 1, "old connection must be unsubscribed on reconnect");
  assert.equal(connBCalls, 1, "new connection must establish a fresh subscription");
  assert.equal(widget.isSubscribed, true);

  pushA.emit({ v: -1 });
  assert.deepEqual(received, []);

  pushB.emit({ v: 77 });
  assert.deepEqual(received, [{ v: 77 }]);

  // 3) Subscribe failure + callWS fallback applies 15s cooldown against hass-tick WS storms
  let rejectedSubCalls = 0;
  let fallbackWsCalls = 0;
  const flakyConn: HassConnection = {
    subscribeMessage: async () => {
      rejectedSubCalls += 1;
      throw new Error("subscribe temporarily unavailable");
    },
  };
  const buildFlakyHass = (): HomeAssistant =>
    createMockHass({
      subscribe: flakyConn,
      payload: () => {
        fallbackWsCalls += 1;
        return { v: fallbackWsCalls };
      },
    }).hass;

  widget.setHass(buildFlakyHass());
  await flushMicrotasks();
  assert.equal(unsubCalls, 2);
  assert.equal(rejectedSubCalls, 1);
  assert.equal(fallbackWsCalls, 1);
  assert.equal(widget.isSubscribed, false);
  assert.deepEqual(received, [{ v: 77 }, { v: 1 }]);

  // Rapid hass ticks within 15s cooldown must NOT storm subscribeMessage or callWS
  widget.setHass(buildFlakyHass());
  widget.setHass(buildFlakyHass());
  await flushMicrotasks();
  assert.equal(rejectedSubCalls, 1);
  assert.equal(fallbackWsCalls, 1);

  // After 15s cooldown expires, sync retries cleanly
  vi.advanceTimersByTime(16_000);
  widget.setHass(buildFlakyHass());
  await flushMicrotasks();
  assert.equal(rejectedSubCalls, 2);
  assert.equal(fallbackWsCalls, 2);
  assert.deepEqual(received, [{ v: 77 }, { v: 1 }, { v: 2 }]);
});

test("WidgetDataController clears _fallbackInFlight even when refresh() overlaps _start() fallback", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(500_000);

  const host = new FakeHost();
  const received: Array<{ v: number }> = [];
  const widget = new WidgetDataController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_overlap",
    fallbackType: "kraut_control/get_overlap",
    retryCooldownMs: 15_000,
    getParams: () => ({ growbox: "Tent" }),
    getWatchKey: () => "w",
    onData: (p) => received.push(p),
  });

  let subAttempts = 0;
  const firstFallback = createDeferred<{ v: number }>();
  let callCount = 0;
  const flakyConn: HassConnection = {
    subscribeMessage: async () => {
      subAttempts += 1;
      if (subAttempts === 1) {
        throw new Error("temporary subscribe failure");
      }
      return () => {};
    },
  };
  const hass: HomeAssistant = {
    connection: flakyConn,
    callWS: <T>() => {
      callCount += 1;
      if (callCount === 1) {
        return firstFallback.promise as Promise<T>;
      }
      return Promise.resolve({ v: 2 } as T);
    },
  };

  // Start enters fallback mode with an in-flight callWS
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(callCount, 1);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.isInFlight, true);

  // Manual refresh() overlaps the in-flight fallback and finishes first
  await widget.refresh();
  assert.deepEqual(received, [{ v: 2 }]);
  assert.equal(widget.isInFlight, true);

  // Now the older _start() fallback settles: it must NOT deliver stale data AND must clear _fallbackInFlight
  firstFallback.resolve({ v: 1 });
  await flushMicrotasks();
  assert.deepEqual(received, [{ v: 2 }]);
  assert.equal(widget.isInFlight, false);

  // After fallback cooldown expires, sync() MUST retry subscribeMessage instead of staying stuck
  vi.advanceTimersByTime(20_000);
  const retried = widget.sync(false);
  assert.equal(retried, true);
  await flushMicrotasks();
  assert.equal(subAttempts, 2);
  assert.equal(widget.isSubscribed, true);
});

test("WidgetDataController promotes to subscribed on first push before subscribeMessage resolves, handles unsub-before-resolve, and clears state on null hass", async () => {
  const host = new FakeHost();
  const observedSubscribedInOnData: boolean[] = [];
  const received: Array<{ v: number }> = [];
  const pendingSubs: Array<{
    deferred: Deferred<HassUnsubscribeFunc>;
    push: (payload: { v: number }) => void;
  }> = [];

  const widget = new WidgetDataController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_early",
    fallbackType: "kraut_control/get_early",
    getParams: () => ({ growbox: "Tent A" }),
    getWatchKey: () => "w",
    onData: (payload) => {
      observedSubscribedInOnData.push(widget.isSubscribed);
      received.push(payload);
    },
  });

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: (cb) => {
        const push = cb as (payload: { v: number }) => void;
        const deferred = createDeferred<HassUnsubscribeFunc>();
        pendingSubs.push({ deferred, push });
        // Emit initial push before subscribeMessage() resolves (matches HA backend order).
        push({ v: pendingSubs.length });
        return deferred.promise;
      },
    },
    callWS: async <T>() => ({ v: 0 }) as T,
  };

  widget.setHass(hass);
  assert.deepEqual(observedSubscribedInOnData, [true]);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(received, [{ v: 1 }]);

  const unsub1 = vi.fn();
  const firstSub = pendingSubs[0];
  assert.ok(firstSub, "first subscription must be pending");
  firstSub.deferred.resolve(unsub1);
  await flushMicrotasks();

  // setHass(null) unsubscribes and clears stored key/params so reconnecting does not resurrect old params.
  widget.setHass(null);
  assert.equal(unsub1.mock.calls.length, 1);
  assert.equal(widget.isSubscribed, false);
  widget.hostConnected();
  assert.equal(pendingSubs.length, 1);

  // Setting hass again starts fresh; disconnecting BEFORE subscribeMessage resolves must immediately
  // call the late-resolving unsub handle and ignore any further pushes on that stream.
  widget.setHass(hass);
  assert.equal(pendingSubs.length, 2);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(received, [{ v: 1 }, { v: 2 }]);

  widget.hostDisconnected();
  assert.equal(widget.isSubscribed, false);

  const unsub2 = vi.fn();
  const secondSub = pendingSubs[1];
  assert.ok(secondSub, "second subscription must be pending");
  secondSub.deferred.resolve(unsub2);
  await flushMicrotasks();
  assert.equal(unsub2.mock.calls.length, 1);

  secondSub.push({ v: 999 });
  assert.deepEqual(received, [{ v: 1 }, { v: 2 }]);
});

test("WidgetDataController avoids infinite loading on disconnect/cooldown, handles boundary refreshes, and tears down on resetForConfig", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);

  const host = new FakeHost();
  let growbox = "Tent A";
  const widget = new WidgetDataController<{ growbox: string; server_now_utc?: string }>(host, {
    subscribeType: "kraut_control/sub_widget",
    fallbackType: "kraut_control/get_widget",
    retryCooldownMs: 5_000,
    getParams: () => ({ growbox }),
    getWatchKey: () => growbox,
  });

  // Boundary refresh returns false before data is loaded
  assert.equal(widget.refreshIfBoundaryExpired("exp-1", 60_000, Date.now()), false);

  // 1) Disconnected host must not enter infinite loading skeleton
  for (const c of host.controllers) c.hostDisconnected?.();
  let callCount = 0;
  const failingHass: HomeAssistant = {
    callWS: async () => {
      callCount += 1;
      throw new Error("temporary failure");
    },
  };
  widget.setHass(failingHass);
  assert.equal(callCount, 0);
  assert.equal(widget.loading, false);

  // 2) Reconnect starts fetch, failure aligns cooldowns, and calling sync() during cooldown does not freeze loading
  for (const c of host.controllers) c.hostConnected?.();
  assert.equal(widget.loading, true);
  await flushMicrotasks();
  assert.equal(callCount, 1);
  assert.equal(widget.loading, false);
  assert.equal(widget.error, "temporary failure");

  // Direct sync() while fallback cooldown is active returns false and keeps loading=false
  assert.equal(widget.sync(false), false);
  assert.equal(widget.loading, false);

  // After aligned 5s cooldown expires, setHass retries cleanly
  vi.advanceTimersByTime(5_500);
  widget.setHass(failingHass);
  assert.equal(widget.loading, true);
  await flushMicrotasks();
  assert.equal(callCount, 2);
  assert.equal(widget.loading, false);

  // 3) Live stream + refreshIfBoundaryExpired deduplication, cooldown, and error-backoff suppression
  const pushOld = createPushCapture<{ growbox: string; server_now_utc?: string }>();
  let unsubCount = 0;
  let boundaryRefreshes = 0;
  let failBoundary = false;
  const liveHass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb) => {
        pushOld.capture(cb as (ev: unknown) => void);
        pushOld.emit({
          growbox: "Tent A",
          server_now_utc: new Date(Date.now() + 2_000).toISOString(),
        });
        return () => {
          unsubCount += 1;
        };
      },
    },
    callWS: async <T>() => {
      boundaryRefreshes += 1;
      if (failBoundary) {
        throw new Error("boundary fail");
      }
      return { growbox: "Tent A" } as T;
    },
  };
  widget.setHass(liveHass);
  await flushMicrotasks();
  assert.equal(widget.data?.growbox, "Tent A");
  assert.equal(widget.clockOffsetMs, 2_000);

  const nowMs = Date.now();
  // Null expiredKey is ignored
  assert.equal(widget.refreshIfBoundaryExpired(null, 60_000, nowMs), false);
  // First expired key triggers refresh; repeat within cooldown is suppressed
  assert.equal(widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, nowMs), true);
  assert.equal(
    widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, nowMs + 10_000),
    false,
  );
  // After cooldown expires (or on a new key), refresh fires again
  assert.equal(
    widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, nowMs + 65_000),
    true,
  );
  assert.equal(
    widget.refreshIfBoundaryExpired("dev-2@2026-01-01T00:05:00Z", 60_000, nowMs + 65_000),
    true,
  );
  await flushMicrotasks();
  assert.equal(boundaryRefreshes, 3);

  // Boundary refresh is suppressed while error backoff is active
  failBoundary = true;
  await widget.refresh();
  assert.equal(widget.error, "boundary fail");
  assert.equal(
    widget.refreshIfBoundaryExpired("dev-3@2026-01-01T00:10:00Z", 60_000, Date.now()),
    false,
  );
  assert.equal(boundaryRefreshes, 4);

  // 4) resetForConfig(true, false, { resync: false }) tears down previous growbox stream so late pushes cannot leak
  growbox = "Tent B";
  widget.resetForConfig(true, false, { resync: false });
  assert.equal(unsubCount, 1);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.data, null);
  assert.equal(widget.clockOffsetMs, 0);
  assert.equal(widget.error, null);
  assert.equal(widget.loading, false);

  // Late push from previous growbox must be ignored
  pushOld.emit({ growbox: "Tent A" });
  assert.equal(widget.data, null);
});

test("WidgetDataController attaches ready listener for reconnect recovery, handles fallback-to-push upgrade, reports subscribe-only errors, and swallows async unsub rejections", async () => {
  const host = new FakeHost();
  let attempts = 0;
  let asyncUnsubCalls = 0;

  const readyConn = createReadyConnection(async (cb) => {
    attempts += 1;
    if (attempts === 1) {
      throw new Error("socket closed");
    }
    (cb as (payload: { ok: boolean }) => void)({ ok: true });
    const unsub: HassUnsubscribeFunc = async () => {
      asyncUnsubCalls += 1;
      throw new Error("unsub on closed socket");
    };
    return unsub;
  });

  const hass = makePartialHass({
    locale: { language: "en" },
    connection: readyConn.conn,
  });

  const widget = new WidgetDataController<{ ok: boolean }>(host, {
    subscribeType: "kraut_control/sub_ready",
    fallbackType: "kraut_control/get_ready",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "w",
  });

  // Subscribe failure without callWS reports subscribeErr and clears loading=false
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(widget.error, "socket closed");
  assert.equal(widget.loading, false);
  assert.equal(readyConn.listeners.get("ready")?.size, 1);

  // HA "ready" event clears retry cooldown and immediately re-subscribes
  readyConn.emitReady();
  await flushMicrotasks();
  assert.equal(attempts, 2);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(widget.data, { ok: true });
  assert.equal(widget.error, null);

  // Redundant "ready" while already subscribed is a no-op
  readyConn.emitReady();
  await flushMicrotasks();
  assert.equal(attempts, 2);
  assert.equal(asyncUnsubCalls, 0);

  // Disconnect swallows rejected async unsub() promise cleanly and removes ready listener
  widget.hostDisconnected();
  await flushMicrotasks();
  assert.equal(asyncUnsubCalls, 1);
  assert.equal(readyConn.listeners.get("ready")?.size ?? 0, 0);

  // "ready" while disconnected does not re-subscribe
  readyConn.emitReady();
  await flushMicrotasks();
  assert.equal(attempts, 2);

  // "ready" during in-flight fallback callWS tears down stale fallback and upgrades immediately to push
  const staleFallback = createDeferred<{ ok: boolean }>();
  let upgradeAttempts = 0;
  const upgradeConn = createReadyConnection(async (cb) => {
    upgradeAttempts += 1;
    if (upgradeAttempts === 1) {
      throw new Error("initial sub failed");
    }
    (cb as (payload: { ok: boolean }) => void)({ ok: true });
    return () => {};
  });
  const upgradeHass: HomeAssistant = {
    connection: upgradeConn.conn,
    callWS: <T>() => staleFallback.promise as Promise<T>,
  };
  widget.hostConnected();
  widget.setHass(upgradeHass);
  await flushMicrotasks();
  assert.equal(upgradeAttempts, 1);
  assert.equal(widget.isSubscribed, false);
  assert.equal(widget.isInFlight, true);

  upgradeConn.emitReady();
  await flushMicrotasks();
  assert.equal(upgradeAttempts, 2);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(widget.data, { ok: true });

  // Stale fallback settling after upgrade must NOT overwrite live push state
  staleFallback.resolve({ ok: false });
  await flushMicrotasks();
  assert.deepEqual(widget.data, { ok: true });

  // Stale post-await subscribe resolving with rejecting async unsub also swallows cleanly
  const lateSubDeferred = createDeferred<HassUnsubscribeFunc>();
  let lateUnsubCalls = 0;
  widget.setHass(
    makePartialHass({
      connection: {
        subscribeMessage: () => lateSubDeferred.promise,
      },
    }),
  );
  widget.hostDisconnected();
  const lateUnsub: HassUnsubscribeFunc = async () => {
    lateUnsubCalls += 1;
    throw new Error("stale async unsub rejection");
  };
  lateSubDeferred.resolve(lateUnsub);
  await flushMicrotasks();
  assert.equal(lateUnsubCalls, 1);
});

test("WidgetDataController guards detached Element hosts, activates attached Element hosts, avoids loading-tick churn, and keeps ready listener across param resyncs", async () => {
  const pendingSubs: Array<Deferred<HassUnsubscribeFunc>> = [];
  const subscribeSpy = vi.fn(() => {
    const d = createDeferred<HassUnsubscribeFunc>();
    pendingSubs.push(d);
    return d.promise;
  });
  const readyConn = createReadyConnection(subscribeSpy);
  const hass: HomeAssistant = {
    connection: readyConn.conn,
    callWS: async <T>() => ({ ok: true }) as T,
  };

  // Detached Element host defaults _connected = false and skips ready listener + subscribe
  let updates = 0;
  const detachedEl: HTMLElement & ReactiveControllerHost = Object.assign(
    document.createElement("div"),
    {
      addController() {},
      removeController() {},
      requestUpdate() {
        updates += 1;
      },
      updateComplete: Promise.resolve(true),
    },
  );

  let growbox = "Tent 1";
  const widget = new WidgetDataController<{ ok: boolean }>(detachedEl, {
    subscribeType: "kraut_control/sub_detached",
    fallbackType: "kraut_control/get_detached",
    getParams: () => ({ growbox }),
    getWatchKey: () => "",
  });

  widget.setHass(hass);
  assert.equal(readyConn.addCalls, 0);
  assert.equal(subscribeSpy.mock.calls.length, 0);
  assert.equal(widget.loading, false);
  assert.equal(widget.sync(false), false);

  // Connecting attaches ready listener once and starts loading once
  widget.hostConnected();
  assert.equal(readyConn.addCalls, 1);
  assert.equal(readyConn.removeCalls, 0);
  assert.equal(widget.loading, true);
  const updatesAfterStart = updates;

  // Repeated hass ticks during initial load do not trigger extra requestUpdate() calls
  widget.setHass(hass);
  widget.setHass(hass);
  assert.equal(updates, updatesAfterStart);
  assert.equal(readyConn.addCalls, 1);
  assert.equal(readyConn.removeCalls, 0);

  const firstUnsub = vi.fn();
  const firstSub = pendingSubs[0];
  assert.ok(firstSub, "first subscription must be pending");
  firstSub.resolve(firstUnsub);
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);

  // Param change on the same connection must not detach/re-attach ready listener
  growbox = "Tent 2";
  widget.setHass(hass);
  assert.equal(subscribeSpy.mock.calls.length, 2);
  assert.equal(firstUnsub.mock.calls.length, 1);
  assert.equal(readyConn.addCalls, 1);
  assert.equal(readyConn.removeCalls, 0);

  // Disconnecting before the 2nd subscribe resolves removes ready listener and immediately unsubscribes on late resolve
  widget.hostDisconnected();
  assert.equal(readyConn.removeCalls, 1);
  const secondUnsub = vi.fn();
  const secondSub = pendingSubs[1];
  assert.ok(secondSub, "second subscription must be pending");
  secondSub.resolve(secondUnsub);
  await flushMicrotasks();
  assert.equal(secondUnsub.mock.calls.length, 1);

  // Attached Element host initializes _connected = true and subscribes immediately on setHass
  const attachedEl: HTMLElement & ReactiveControllerHost = Object.assign(
    document.createElement("div"),
    {
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
    },
  );
  document.body.appendChild(attachedEl);
  const attachedWidget = new WidgetDataController<{ ok: boolean }>(attachedEl, {
    subscribeType: "kraut_control/sub_attached",
    fallbackType: "kraut_control/get_attached",
    getParams: () => ({ growbox: "Tent 3" }),
    getWatchKey: () => "",
  });
  attachedWidget.setHass(hass);
  assert.equal(subscribeSpy.mock.calls.length, 3);
  attachedWidget.hostDisconnected();
  attachedEl.remove();
});

test("WidgetDataController avoids JSON.stringify on flat params, localizes empty errors, and handles transport loss mid-load", async () => {
  const host = new FakeHost();
  let subscribeCalls = 0;
  const hass: HomeAssistant = {
    locale: { language: "de-DE" },
    connection: {
      subscribeMessage: async (cb) => {
        subscribeCalls += 1;
        (cb as (p: unknown) => void)({ ok: true });
        return () => {};
      },
    },
    callWS: async <T>() => ({ ok: true }) as T,
  };

  let params: Record<string, unknown> = { growbox: "Tent 1", language: "de" };
  const widget = new WidgetDataController<{ ok: boolean }>(host, {
    subscribeType: "kraut_control/sub_params",
    fallbackType: "kraut_control/get_params",
    getParams: () => ({ ...params }),
    getWatchKey: () => "",
  });
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);
  assert.equal(subscribeCalls, 1);

  // Repeated hass ticks with identical primitive params never invoke JSON.stringify
  const stringifySpy = vi.spyOn(JSON, "stringify");
  widget.setHass(hass);
  widget.setHass(hass);
  assert.equal(stringifySpy.mock.calls.length, 0);
  assert.equal(subscribeCalls, 1);

  // Nested object values compare structurally via JSON.stringify fallback and deduplicate identical graphs
  params = { growbox: "Tent 1", filter: { a: 1 } };
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(subscribeCalls, 2);

  params = { growbox: "Tent 1", filter: { a: 1 } };
  widget.setHass(hass);
  assert.ok(stringifySpy.mock.calls.length > 0);
  assert.equal(subscribeCalls, 2);

  // Different key set triggers resync
  params = { other: "Tent 1", filter: { a: 1 } };
  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(subscribeCalls, 3);
  stringifySpy.mockRestore();

  // Localized German fallback error when error payload is null/empty
  const errHost = new FakeHost();
  const errHass: HomeAssistant = {
    locale: { language: "de" },
    callWS: async () => {
      throw null;
    },
  };
  const errWidget = new WidgetDataController<{ ok: boolean }>(errHost, {
    subscribeType: "kraut_control/sub_err_de",
    fallbackType: "kraut_control/get_err_de",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "",
  });
  errWidget.setHass(errHass);
  await flushMicrotasks();
  assert.equal(errWidget.error, "Unbekannter Fehler");

  // Cooldown check with unchanged primitive params also avoids JSON.stringify
  const cooldownSpy = vi.spyOn(JSON, "stringify");
  errWidget.setHass(errHass);
  assert.equal(cooldownSpy.mock.calls.length, 0);
  cooldownSpy.mockRestore();

  // Losing transport mid-load clears loading so card does not trap in a skeleton
  const loadHost = new FakeHost();
  const slowDeferred = createDeferred<{ ok: boolean }>();
  const loadWidget = new WidgetDataController<{ ok: boolean }>(loadHost, {
    subscribeType: "kraut_control/sub_loss",
    fallbackType: "kraut_control/get_loss",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "",
  });
  loadWidget.setHass({
    callWS: <T>() => slowDeferred.promise as Promise<T>,
  });
  assert.equal(loadWidget.loading, true);
  loadWidget.setHass(makePartialHass({}));
  assert.equal(loadWidget.loading, false);
  slowDeferred.resolve({ ok: true });
  await flushMicrotasks();
  assert.equal(loadWidget.data, null);

  // sync(true) during fallback cooldown with callWS refreshes (returning false for started since cooldown covers _start)
  let failForce = true;
  let forceCalls = 0;
  let fallbackHandled = false;
  const forceHost = new FakeHost();
  const forceWidget = new WidgetDataController<{ ok: boolean }>(forceHost, {
    subscribeType: "kraut_control/sub_force",
    fallbackType: "kraut_control/get_force",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "wk",
    onFallbackHass: () => {
      fallbackHandled = true;
      return true;
    },
  });
  const forceHass: HomeAssistant = {
    callWS: async <T>() => {
      forceCalls += 1;
      if (failForce) throw new Error("busy");
      return { ok: true } as T;
    },
  };
  forceWidget.setHass(forceHass);
  await flushMicrotasks();
  assert.equal(forceWidget.error, "busy");
  assert.equal(forceWidget.loading, false);
  assert.equal(forceWidget.sync(false), false);
  assert.equal(forceWidget.loading, false);

  failForce = false;
  assert.equal(forceWidget.sync(true), false);
  assert.equal(forceWidget.loading, true);
  await flushMicrotasks();
  assert.deepEqual(forceWidget.data, { ok: true });
  assert.equal(forceWidget.loading, false);
  assert.equal(forceCalls, 2);

  forceWidget.setHass(forceHass);
  assert.equal(fallbackHandled, true);
  forceWidget.resetForConfig(false, true);
  await flushMicrotasks();
  assert.equal(forceCalls, 3);
});

test("WidgetDataController error cooldown bypasses on param or connection change, and retry() clears backoff and boundary cache", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(2_000_000);

  const host = new FakeHost();
  let growbox = "Tent 1";
  let shouldFail = true;
  let wsCalls = 0;
  const conn1: HassConnection = {};
  const conn2: HassConnection = {};

  const widget = new WidgetDataController<{ growbox: string }>(host, {
    subscribeType: "kraut_control/sub_retry",
    fallbackType: "kraut_control/get_retry",
    retryCooldownMs: 10_000,
    getParams: () => ({ growbox }),
    getWatchKey: () => growbox,
  });

  const makeHass = (connection: HassConnection): HomeAssistant => ({
    connection,
    callWS: async <T>() => {
      wsCalls += 1;
      if (shouldFail) {
        throw new Error(`err-${wsCalls}`);
      }
      return { growbox } as T;
    },
  });

  // Initial failure establishes 10s error cooldown
  widget.setHass(makeHass(conn1));
  await flushMicrotasks();
  assert.equal(wsCalls, 1);
  assert.equal(widget.error, "err-1");
  assert.equal(widget.retryAfterMs, 2_010_000);

  // Same connection + same params stays suppressed during cooldown
  widget.setHass(makeHass(conn1));
  await flushMicrotasks();
  assert.equal(wsCalls, 1);

  // Param change immediately bypasses error cooldown
  growbox = "Tent 2";
  widget.setHass(makeHass(conn1));
  await flushMicrotasks();
  assert.equal(wsCalls, 2);
  assert.equal(widget.error, "err-2");

  // New connection immediately bypasses error cooldown even with unchanged params
  widget.setHass(makeHass(conn2));
  await flushMicrotasks();
  assert.equal(wsCalls, 3);
  assert.equal(widget.error, "err-3");

  // retry() clears error & backoff immediately, re-fetches, and clears boundary dedup cache
  shouldFail = false;
  widget.retry();
  await flushMicrotasks();
  assert.equal(wsCalls, 4);
  assert.equal(widget.error, null);
  assert.equal(widget.retryAfterMs, 0);
  assert.deepEqual(widget.data, { growbox: "Tent 2" });

  assert.equal(widget.refreshIfBoundaryExpired("deadline-1", 60_000, Date.now()), true);
  assert.equal(widget.refreshIfBoundaryExpired("deadline-1", 60_000, Date.now() + 1_000), false);
  await flushMicrotasks();
  assert.equal(wsCalls, 5);

  // retry() clears boundary refresh dedup key so the same key can fire again once reloaded
  widget.retry();
  await flushMicrotasks();
  assert.equal(wsCalls, 6);
  assert.equal(widget.refreshIfBoundaryExpired("deadline-1", 60_000, Date.now() + 1_000), true);
  await flushMicrotasks();
  assert.equal(wsCalls, 7);
});

test("WidgetDataController tracks server_now_utc clock offset, dispatches onSubscribedHass/admin updates, handles mid-load callWS swaps, and refreshes on fallback watch-key changes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-06-15T12:00:00.000Z"));

  const host = new FakeHost();
  let watchKey = "wk-1";
  let subscribedHassTicks = 0;
  let watchChanges = 0;

  const widget = new WidgetDataController<{ v: number; server_now_utc?: string }>(host, {
    subscribeType: "kraut_control/sub_hooks",
    fallbackType: "kraut_control/get_hooks",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => watchKey,
    onSubscribedHass: () => {
      subscribedHassTicks += 1;
    },
    onWatchChange: () => {
      watchChanges += 1;
    },
  });

  // 1) Mid-load callWS swap while loading in fallback mode triggers refresh on the new transport
  const slowFirstCall = createDeferred<{ v: number; server_now_utc?: string }>();
  let secondWsCalls = 0;
  const hassFirstWs: HomeAssistant = {
    user: { is_admin: true },
    callWS: <T>() => slowFirstCall.promise as Promise<T>,
  };
  const hassSecondWs: HomeAssistant = {
    user: { is_admin: true },
    callWS: async <T>() => {
      secondWsCalls += 1;
      return {
        v: secondWsCalls,
        server_now_utc: "2026-06-15T12:00:05.000Z",
      } as T;
    },
  };

  widget.setHass(hassFirstWs);
  assert.equal(widget.loading, true);
  widget.setHass(hassSecondWs);
  await flushMicrotasks();
  assert.equal(secondWsCalls, 1);
  assert.equal(widget.data?.v, 1);
  assert.equal(widget.clockOffsetMs, 5_000);
  assert.equal(widget.serverNowMs(Date.now()), Date.parse("2026-06-15T12:00:05.000Z"));

  // Late resolution of replaced callWS is ignored
  slowFirstCall.resolve({ v: 999, server_now_utc: "2026-06-15T13:00:00.000Z" });
  await flushMicrotasks();
  assert.equal(widget.data?.v, 1);
  assert.equal(widget.clockOffsetMs, 5_000);

  // 2) Fallback watch-key change and invalidateWatchKey() trigger onWatchChange + refresh()
  watchKey = "wk-2";
  widget.setHass(hassSecondWs);
  await flushMicrotasks();
  assert.equal(watchChanges, 1);
  assert.equal(secondWsCalls, 2);
  assert.equal(widget.data?.v, 2);

  // Unchanged watchKey does not trigger refresh
  widget.setHass(hassSecondWs);
  await flushMicrotasks();
  assert.equal(watchChanges, 1);
  assert.equal(secondWsCalls, 2);

  // invalidateWatchKey() forces next tick to refresh even when getWatchKey() value is unchanged
  widget.invalidateWatchKey();
  widget.setHass(hassSecondWs);
  await flushMicrotasks();
  assert.equal(watchChanges, 2);
  assert.equal(secondWsCalls, 3);

  // 3) Live push invokes onSubscribedHass on ticks, requests update on admin change, and resets clockOffsetMs on invalid timestamp
  let pushLive: ((payload: { v: number; server_now_utc?: string }) => void) | null = null;
  const liveConn: HassConnection = {
    subscribeMessage: async (cb) => {
      pushLive = cb as (payload: { v: number; server_now_utc?: string }) => void;
      pushLive({ v: 10, server_now_utc: "not-a-timestamp" });
      return () => {};
    },
  };
  widget.setHass({
    user: { is_admin: true },
    connection: liveConn,
    callWS: async <T>() => ({ v: 0 }) as T,
  });
  await flushMicrotasks();
  assert.equal(widget.isSubscribed, true);
  assert.equal(widget.clockOffsetMs, 0);

  const updatesBeforeTick = host.updateCount;
  widget.setHass({
    user: { is_admin: true },
    connection: liveConn,
    callWS: async <T>() => ({ v: 0 }) as T,
  });
  assert.equal(subscribedHassTicks, 1);
  assert.equal(host.updateCount, updatesBeforeTick);

  // Admin status flip triggers host.requestUpdate() and still calls onSubscribedHass
  widget.setHass({
    user: { is_admin: false },
    connection: liveConn,
    callWS: async <T>() => ({ v: 0 }) as T,
  });
  assert.equal(subscribedHassTicks, 2);
  assert.equal(host.updateCount, updatesBeforeTick + 1);
});

test("WidgetDataController schedules host.requestUpdate() before onData and handles setHass(null) during subscribe rejection", async () => {
  const order: string[] = [];
  const renderState: { pending: Deferred<boolean> | null } = { pending: null };
  let observedPendingInOnData = false;
  let postRenderRan = false;

  const finishRender = (): void => {
    const active = renderState.pending;
    renderState.pending = null;
    active?.resolve(true);
  };

  const host: ReactiveControllerHost = {
    addController() {},
    removeController() {},
    requestUpdate() {
      order.push("requestUpdate");
      if (!renderState.pending) {
        renderState.pending = createDeferred<boolean>();
      }
    },
    get updateComplete(): Promise<boolean> {
      return renderState.pending ? renderState.pending.promise : Promise.resolve(true);
    },
  };

  let watchKey = "initial";
  const widget = new WidgetDataController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_order",
    fallbackType: "kraut_control/get_order",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => {
      order.push(`getWatchKey:${watchKey}`);
      return watchKey;
    },
    onData: (payload) => {
      order.push(`onData:${payload.v}`);
      watchKey = `after-${payload.v}`;
      observedPendingInOnData = renderState.pending !== null;
      void host.updateComplete.then(() => {
        postRenderRan = true;
      });
    },
  });

  // 1) Fallback callWS cold start: skeleton render finishes (pending cleared), then payload arrives
  const wsDeferred = createDeferred<{ v: number }>();
  widget.setHass({
    callWS: <T>() => wsDeferred.promise as Promise<T>,
  });
  assert.equal(widget.loading, true);
  finishRender();
  order.length = 0;

  wsDeferred.resolve({ v: 1 });
  await flushMicrotasks();
  assert.deepEqual(order, ["requestUpdate", "onData:1", "getWatchKey:after-1"]);
  assert.equal(observedPendingInOnData, true);
  assert.equal(postRenderRan, false, "updateComplete callback must wait for the new render");

  finishRender();
  await flushMicrotasks();
  assert.equal(postRenderRan, true);

  // 2) Live push also invokes requestUpdate() before onData and getWatchKey() after onData
  const pushCapture = createPushCapture<{ v: number }>();
  const liveHass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb) => {
        pushCapture.capture(cb as (ev: unknown) => void);
        return () => {};
      },
    },
    callWS: async <T>() => ({ v: 0 }) as T,
  };
  widget.setHass(liveHass);
  await flushMicrotasks();

  order.length = 0;
  observedPendingInOnData = false;
  postRenderRan = false;
  pushCapture.emit({ v: 2 });
  assert.deepEqual(order, ["requestUpdate", "onData:2", "getWatchKey:after-2"]);
  assert.equal(observedPendingInOnData, true);
  await flushMicrotasks();
  assert.equal(postRenderRan, false);
  finishRender();
  await flushMicrotasks();
  assert.equal(postRenderRan, true);

  // 3) setHass(null) while subscribeMessage is pending skips fallback when the subscription rejects
  const pendingReject = createDeferred<HassUnsubscribeFunc>();
  let fallbackAfterNullCalls = 0;
  widget.setHass({
    connection: {
      subscribeMessage: () => pendingReject.promise,
    },
    callWS: async <T>() => {
      fallbackAfterNullCalls += 1;
      return { v: 99 } as T;
    },
  });
  widget.setHass(null);
  pendingReject.reject(new Error("closed on logout"));
  await flushMicrotasks();
  assert.equal(fallbackAfterNullCalls, 0);
  assert.equal(widget.error, null);
});
