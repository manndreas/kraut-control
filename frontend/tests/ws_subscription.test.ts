import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../src/cards/nav/nav-card.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import { WsSubscriptionController } from "../src/controllers/ws_subscription.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle } from "./dom_helper.ts";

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

test("WsSubscriptionController subscribes via subscribeMessage, pushes updates, and cleans up on disconnect", async () => {
  const host = new FakeHost();
  const received: Array<{ count: number }> = [];
  const sub = new WsSubscriptionController<{ count: number }>(host, {
    subscribeType: "kraut_control/subscribe_nav_summary",
    fallbackType: "kraut_control/nav_summary",
    onData: (p) => received.push(p),
  });

  let pushCb: ((ev: { count: number }) => void) | null = null;
  let subscribeCalls = 0;
  let unsubCalls = 0;
  let fallbackCalls = 0;

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb) => {
        subscribeCalls += 1;
        pushCb = cb as (ev: { count: number }) => void;
        pushCb({ count: 1 });
        return () => {
          unsubCalls += 1;
        };
      },
    },
    callWS: async () => {
      fallbackCalls += 1;
      return { count: 99 } as never;
    },
  };

  sub.sync(hass, "tent-1|en", { growbox: "Tent 1", language: "en" });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(subscribeCalls, 1);
  assert.equal(fallbackCalls, 0);
  assert.equal(sub.isSubscribed, true);
  assert.deepEqual(received, [{ count: 1 }]);

  // Identical key + new hass reference does NOT re-subscribe
  sub.sync({ ...hass }, "tent-1|en", { growbox: "Tent 1", language: "en" });
  await Promise.resolve();
  assert.equal(subscribeCalls, 1);

  pushCb!({ count: 2 });
  assert.deepEqual(received, [{ count: 1 }, { count: 2 }]);

  // Key change re-subscribes and unsubscribes previous stream
  sub.sync(hass, "tent-1|de", { growbox: "Tent 1", language: "de" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 2);
  assert.equal(unsubCalls, 1);

  // Disconnect tears down cleanly and ignores late pushes
  sub.hostDisconnected();
  assert.equal(sub.isSubscribed, false);
  assert.equal(unsubCalls, 2);
  pushCb!({ count: 999 });
  assert.equal(received.length, 3);

  sub.hostConnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 3);
  assert.equal(sub.isSubscribed, true);
});

test("WsSubscriptionController falls back to callWS when subscribeMessage is missing or rejects", async () => {
  const host = new FakeHost();
  const received: Array<{ v: string }> = [];
  const errors: unknown[] = [];
  const sub = new WsSubscriptionController<{ v: string }>(host, {
    subscribeType: "kraut_control/subscribe_journal",
    fallbackType: "kraut_control/journal",
    onData: (p) => received.push(p),
    onError: (e) => errors.push(e),
  });

  // 1) subscribeMessage rejects -> transparent fallback to callWS
  const hassReject: HomeAssistant = {
    connection: {
      subscribeMessage: async () => {
        throw new Error("unknown_command");
      },
    },
    callWS: async (msg) => {
      assert.equal(msg.type, "kraut_control/journal");
      return { v: "fallback-ok" } as never;
    },
  };
  sub.sync(hassReject, "k1", { growbox: "Main" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sub.isSubscribed, false);
  assert.deepEqual(received, [{ v: "fallback-ok" }]);

  // 2) Explicit refresh() triggers onError if callWS rejects
  const hassFail: HomeAssistant = {
    callWS: async () => {
      throw new Error("ws-down");
    },
  };
  sub.sync(hassFail, "k2", { growbox: "Main" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(errors.length, 1);
  await sub.refresh();
  assert.equal(errors.length, 2);
});

test("Reactive cards activate push subscriptions when hass.connection.subscribeMessage is present", async () => {
  const subscribedTypes: string[] = [];
  const unsubCount = { value: 0 };

  const hass: HomeAssistant = {
    language: "en",
    connection: {
      subscribeMessage: async (cb, msg) => {
        const emit = cb as (payload: Record<string, unknown>) => void;
        const t = String(msg.type);
        subscribedTypes.push(t);
        if (t === "kraut_control/subscribe_nav_summary") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            journal_count: 3,
            snapshot_count: 5,
          });
        } else if (t === "kraut_control/subscribe_actuator_overview") {
          emit({ found: true, language: "en", growbox: "Tent 1", devices: [] });
        } else if (t === "kraut_control/subscribe_light_cycle") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            mode: "normal",
            hours_on: 18,
            hours_off: 6,
          });
        } else if (t === "kraut_control/subscribe_journal") {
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
          unsubCount.value += 1;
        };
      },
    },
    callWS: async () => ({ found: false, language: "en" }) as never,
  };

  const nav = new KrautControlNavCard();
  nav.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(nav);
  nav.hass = hass;

  const act = new KrautControlActuatorsCard();
  act.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(act);
  act.hass = hass;

  const lc = new KrautControlLightCycleCard();
  lc.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(lc);
  lc.hass = hass;

  const jr = new KrautControlJournalCard();
  jr.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(jr);
  jr.hass = hass;

  await settle(jr);

  assert.ok(subscribedTypes.includes("kraut_control/subscribe_nav_summary"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_actuator_overview"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_light_cycle"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_journal"));

  nav.remove();
  act.remove();
  lc.remove();
  jr.remove();
  assert.equal(unsubCount.value, 4);
});

test("WsSubscriptionController handles null hass, same-ref sync, disconnected sync, refresh, throwing unsub, and stale async races", async () => {
  const host = new FakeHost();
  const received: Array<{ n: number }> = [];
  const errors: unknown[] = [];
  const sub = new WsSubscriptionController<{ n: number }>(host, {
    subscribeType: "kraut_control/sub_test",
    fallbackType: "kraut_control/get_test",
    onData: (p) => received.push(p),
    onError: (e) => errors.push(e),
  });

  // refresh() and hostConnected() no-op before any hass/params are configured
  await sub.refresh();
  sub.hostConnected();
  assert.equal(received.length, 0);

  // Sync with live subscription whose unsub throws on teardown
  let subscribeCalls = 0;
  const liveHass: HomeAssistant = {
    connection: {
      subscribeMessage: async () => {
        subscribeCalls += 1;
        return () => {
          throw new Error("teardown race");
        };
      },
    },
    callWS: async () => ({ n: 42 }) as never,
  };
  sub.sync(liveHass, "k1", { growbox: "Tent 1" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sub.isSubscribed, true);
  assert.equal(subscribeCalls, 1);

  // Exact same hass ref + key is a no-op
  sub.sync(liveHass, "k1", { growbox: "Tent 1" });
  await Promise.resolve();
  assert.equal(subscribeCalls, 1);

  // hostConnected() while already subscribed is a no-op
  sub.hostConnected();
  assert.equal(subscribeCalls, 1);

  const updatesBefore = host.updateCount;
  await sub.refresh();
  assert.deepEqual(received, [{ n: 42 }]);
  assert.equal(host.updateCount, updatesBefore + 1);

  // Same key with new hass lacking subscribeMessage falls back to callWS
  let fallbackCalls = 0;
  const fallbackOnlyHass: HomeAssistant = {
    callWS: async () => {
      fallbackCalls += 1;
      return { n: 7 } as never;
    },
  };
  sub.sync(fallbackOnlyHass, "k1", { growbox: "Tent 1" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sub.isSubscribed, false);
  assert.equal(fallbackCalls, 1);
  assert.deepEqual(received, [{ n: 42 }, { n: 7 }]);

  // Passing null hass tears down cleanly (ignoring throwing unsub)
  sub.sync(liveHass, "k2", { growbox: "Tent 2" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sub.isSubscribed, true);
  sub.sync(null, "k2", { growbox: "Tent 2" });
  assert.equal(sub.isSubscribed, false);

  // Sync while disconnected defers start until hostConnected()
  sub.hostDisconnected();
  let deferredCalls = 0;
  const deferredHass: HomeAssistant = {
    callWS: async () => {
      deferredCalls += 1;
      return { n: 100 } as never;
    },
  };
  sub.sync(deferredHass, "k3", { growbox: "Tent 3" });
  await Promise.resolve();
  assert.equal(deferredCalls, 0);
  sub.hostConnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(deferredCalls, 1);
  assert.deepEqual(received[received.length - 1], { n: 100 });

  // Hass without subscribeMessage and without callWS returns cleanly
  const bareHass = {} as unknown as HomeAssistant;
  sub.sync(bareHass, "k4", { growbox: "Tent 4" });
  await Promise.resolve();
  await sub.refresh();

  // Stale subscribeMessage resolving after disconnect immediately unsubscribes (tolerates throw)
  let resolveStaleSub!: (unsub: () => void) => void;
  let staleUnsubCalled = 0;
  const staleSubHass: HomeAssistant = {
    connection: {
      subscribeMessage: () =>
        new Promise<() => void>((resolve) => {
          resolveStaleSub = resolve;
        }),
    },
    callWS: async () => ({ n: -1 }) as never,
  };
  sub.sync(staleSubHass, "k5", { growbox: "Tent 5" });
  sub.hostDisconnected();
  resolveStaleSub(() => {
    staleUnsubCalled += 1;
    throw new Error("late unsub failure");
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(staleUnsubCalled, 1);
  assert.equal(sub.isSubscribed, false);

  // Stale subscribeMessage rejecting AFTER disconnect skips callWS fallback
  sub.hostConnected();
  let rejectStaleSub!: (err: Error) => void;
  let skippedFallbackCalls = 0;
  const staleRejectSubHass: HomeAssistant = {
    connection: {
      subscribeMessage: () =>
        new Promise<() => void>((_resolve, reject) => {
          rejectStaleSub = reject;
        }),
    },
    callWS: async () => {
      skippedFallbackCalls += 1;
      return { n: -2 } as never;
    },
  };
  sub.sync(staleRejectSubHass, "k6", { growbox: "Tent 6" });
  sub.hostDisconnected();
  rejectStaleSub(new Error("aborted"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(skippedFallbackCalls, 0);

  // Stale fallback callWS resolving/rejecting AFTER disconnect is ignored
  sub.hostConnected();
  let resolveStaleWs!: (val: { n: number }) => void;
  const staleWsHass: HomeAssistant = {
    callWS: () =>
      new Promise((resolve) => {
        resolveStaleWs = resolve as (val: { n: number }) => void;
      }),
  };
  const countBeforeStale = received.length;
  sub.sync(staleWsHass, "k7", { growbox: "Tent 7" });
  sub.hostDisconnected();
  resolveStaleWs({ n: 999 });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, countBeforeStale);

  // Stale fallback callWS rejecting AFTER disconnect does not call onError
  sub.hostConnected();
  let rejectStaleWs!: (err: Error) => void;
  const staleWsErrHass: HomeAssistant = {
    callWS: () =>
      new Promise((_resolve, reject) => {
        rejectStaleWs = reject;
      }),
  };
  const errCountBefore = errors.length;
  sub.sync(staleWsErrHass, "k8", { growbox: "Tent 8" });
  sub.hostDisconnected();
  rejectStaleWs(new Error("late fail"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(errors.length, errCountBefore);

  // Stale refresh() resolving/rejecting AFTER disconnect is ignored
  sub.hostConnected();
  let resolveRefresh!: (val: { n: number }) => void;
  const slowRefreshHass: HomeAssistant = {
    callWS: () =>
      new Promise((resolve) => {
        resolveRefresh = resolve as (val: { n: number }) => void;
      }),
  };
  sub.sync(slowRefreshHass, "k9", { growbox: "Tent 9" });
  const refreshPromise = sub.refresh();
  sub.hostDisconnected();
  resolveRefresh({ n: 555 });
  await refreshPromise;
  assert.equal(received.length, countBeforeStale);

  sub.hostConnected();
  let rejectRefresh!: (err: Error) => void;
  const failRefreshHass: HomeAssistant = {
    callWS: () =>
      new Promise((_resolve, reject) => {
        rejectRefresh = reject;
      }),
  };
  sub.sync(failRefreshHass, "k10", { growbox: "Tent 10" });
  const failRefreshPromise = sub.refresh();
  sub.hostDisconnected();
  rejectRefresh(new Error("stale refresh fail"));
  await failRefreshPromise;
  assert.equal(errors.length, errCountBefore);

  // Controller without onError handles fallback and refresh errors silently
  const noErrSub = new WsSubscriptionController<{ n: number }>(host, {
    subscribeType: "kraut_control/sub_noerr",
    fallbackType: "kraut_control/get_noerr",
    onData: () => {},
  });
  noErrSub.sync(
    {
      callWS: async () => {
        throw new Error("ignored error");
      },
    },
    "k11",
    {},
  );
  await Promise.resolve();
  await Promise.resolve();
  await noErrSub.refresh();
});

test("WsSubscriptionController reattaches initial static labels when subsequent push frames omit them", async () => {
  const host = new FakeHost();
  const received: Array<{ count: number; labels?: Record<string, string> }> = [];
  const callbacks: Array<(msg: unknown) => void> = [];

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
    callWS: async () => ({ count: 0 }) as never,
  };

  const sub = new WsSubscriptionController<{ count: number; labels?: Record<string, string> }>(
    host,
    {
      subscribeType: "kraut_control/subscribe_nav_summary",
      fallbackType: "kraut_control/nav_summary",
      onData: (p) => received.push(p),
    },
  );
  sub.sync(hass, "labels-k1", { growbox: "Tent 1" });
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(received[0], { count: 1, labels: { title: "Growbox" } });

  // Subsequent push omits unchanged labels; controller reattaches cached labels transparently
  callbacks[0]?.({ count: 2 });
  assert.deepEqual(received[1], { count: 2, labels: { title: "Growbox" } });

  // Re-subscribing with new params clears cached labels so a new language starts fresh
  sub.sync(hass, "labels-k2", { growbox: "Tent 1", language: "de" });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(received[2], { count: 10, labels: { title: "Growbox DE" } });
  callbacks[1]?.({ count: 11 });
  assert.deepEqual(received[3], { count: 11, labels: { title: "Growbox DE" } });

  // Resubscribing into a stream without labels must NOT leak previous language's cached labels
  sub.sync(hass, "labels-k3", { growbox: "Tent 1", language: "nolabels" });
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(received[4], { count: 20 });
});

test("WsSubscriptionController resubscribes on connection change, avoids in-flight livelock, and throttles fallback retries", async () => {
  const host = new FakeHost();
  const received: Array<{ v: number }> = [];
  const sub = new WsSubscriptionController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_r11",
    fallbackType: "kraut_control/get_r11",
    onData: (p) => received.push(p),
  });

  // 1) In-flight subscribeMessage is NOT torn down by rapid hass updates on the same connection
  let subCalls = 0;
  let unsubCalls = 0;
  let resolveSub!: (unsub: () => void) => void;
  const connA = {
    subscribeMessage: () => {
      subCalls += 1;
      return new Promise<() => void>((resolve) => {
        resolveSub = resolve;
      });
    },
  };
  const hassA1: HomeAssistant = { connection: connA, callWS: async () => ({ v: 0 }) as never };
  const hassA2: HomeAssistant = { connection: connA, callWS: async () => ({ v: 0 }) as never };

  sub.sync(hassA1, "tent|en", { growbox: "Tent" });
  sub.sync(hassA2, "tent|en", { growbox: "Tent" });
  sub.sync({ ...hassA1 }, "tent|en", { growbox: "Tent" });
  assert.equal(subCalls, 1, "in-flight subscribe must not be cancelled by same-connection syncs");

  resolveSub(() => {
    unsubCalls += 1;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(sub.isSubscribed, true);
  assert.equal(unsubCalls, 0);

  // 2) Reconnect with a NEW hass.connection object MUST tear down old stream and resubscribe
  let connBCalls = 0;
  let pushB: ((ev: { v: number }) => void) | null = null;
  const connB = {
    subscribeMessage: async <T = unknown>(cb: (ev: T) => void) => {
      connBCalls += 1;
      pushB = cb as unknown as (ev: { v: number }) => void;
      return () => {
        unsubCalls += 1;
      };
    },
  };
  sub.sync({ connection: connB, callWS: async () => ({ v: 0 }) as never }, "tent|en", {
    growbox: "Tent",
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(unsubCalls, 1, "old connection must be unsubscribed on reconnect");
  assert.equal(connBCalls, 1, "new connection must establish a fresh subscription");
  assert.equal(sub.isSubscribed, true);
  pushB!({ v: 77 });
  assert.deepEqual(received, [{ v: 77 }]);

  // 3) Subscribe failure + callWS fallback applies 15s cooldown against hass-tick WS storms
  let fakeNow = 100_000;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
  try {
    let rejectedSubCalls = 0;
    let fallbackWsCalls = 0;
    const flakyConn = {
      subscribeMessage: async () => {
        rejectedSubCalls += 1;
        throw new Error("subscribe temporarily unavailable");
      },
    };
    const makeFlakyHass = (): HomeAssistant => ({
      connection: flakyConn,
      callWS: async () => {
        fallbackWsCalls += 1;
        return { v: fallbackWsCalls } as never;
      },
    });

    sub.sync(makeFlakyHass(), "tent|en", { growbox: "Tent" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 1);
    assert.equal(fallbackWsCalls, 1);
    assert.equal(sub.isSubscribed, false);

    // Rapid hass ticks within 15s cooldown must NOT storm subscribeMessage or callWS
    sub.sync(makeFlakyHass(), "tent|en", { growbox: "Tent" });
    sub.sync(makeFlakyHass(), "tent|en", { growbox: "Tent" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 1);
    assert.equal(fallbackWsCalls, 1);

    // After 15s cooldown expires, sync retries cleanly
    fakeNow += 16_000;
    sub.sync(makeFlakyHass(), "tent|en", { growbox: "Tent" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 2);
    assert.equal(fallbackWsCalls, 2);
  } finally {
    nowSpy.mockRestore();
  }
});

test("WsSubscriptionController clears _fallbackInFlight even when refresh() overlaps _start() fallback", async () => {
  const host = new FakeHost();
  const received: Array<{ v: number }> = [];
  const sub = new WsSubscriptionController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_overlap",
    fallbackType: "kraut_control/get_overlap",
    onData: (p) => received.push(p),
  });

  let fakeNow = 500_000;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
  try {
    let subAttempts = 0;
    let resolveFirstFallback!: (val: { v: number }) => void;
    let callCount = 0;
    const flakyConn = {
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
          return new Promise<T>((resolve) => {
            resolveFirstFallback = resolve as (val: { v: number }) => void;
          });
        }
        return Promise.resolve({ v: 2 } as T);
      },
    };

    // Start enters fallback mode with an in-flight callWS
    sub.sync(hass, "k1", { growbox: "Tent" });
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(callCount, 1);

    // Manual refresh() overlaps the in-flight fallback and finishes first
    await sub.refresh();
    assert.deepEqual(received, [{ v: 2 }]);

    // Now the older _start() fallback settles: it must NOT deliver stale data AND must clear _fallbackInFlight
    resolveFirstFallback({ v: 1 });
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(received, [{ v: 2 }]);

    // After fallback cooldown expires, sync() MUST retry subscribeMessage instead of staying stuck
    fakeNow += 20_000;
    const retried = sub.sync(hass, "k1", { growbox: "Tent" });
    assert.equal(retried, true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(subAttempts, 2);
    assert.equal(sub.isSubscribed, true);
  } finally {
    nowSpy.mockRestore();
  }
});

test("WsSubscriptionController promotes to subscribed on first push before subscribeMessage resolves and clears key/params on null sync", async () => {
  const host = new FakeHost();
  const observedSubscribedInOnData: boolean[] = [];
  let resolveSub!: (unsub: () => void) => void;
  let subscribeCalls = 0;

  const sub = new WsSubscriptionController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_early",
    fallbackType: "kraut_control/get_early",
    onData: () => {
      observedSubscribedInOnData.push(sub.isSubscribed);
    },
  });

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: (cb) => {
        subscribeCalls += 1;
        const push = cb as (payload: { v: number }) => void;
        return new Promise<() => void>((resolve) => {
          resolveSub = resolve;
          // Emit initial push before subscribeMessage() resolves (matches HA backend order).
          push({ v: 1 });
        });
      },
    },
    callWS: async () => ({ v: 0 }) as never,
  };

  sub.sync(hass, "tent-a|en", { growbox: "Tent A" });
  assert.deepEqual(observedSubscribedInOnData, [true]);
  assert.equal(sub.isSubscribed, true);
  resolveSub(() => {});
  await Promise.resolve();
  await Promise.resolve();

  // sync(null, ...) clears stored key and params so reconnecting does not resurrect old params.
  sub.sync(null, "", {});
  assert.equal(sub.isSubscribed, false);
  sub.hostConnected();
  assert.equal(subscribeCalls, 1);

  // Syncing again with the same key starts fresh rather than treating it as unchanged.
  const restarted = sub.sync(hass, "tent-a|en", { growbox: "Tent A" });
  assert.equal(restarted, true);
  assert.equal(subscribeCalls, 2);
  resolveSub(() => {});
  await Promise.resolve();
});

test("WidgetDataController avoids infinite loading on disconnect/cooldown and tears down stream on resetForConfig(true, ..., { resync: false })", async () => {
  const host = new FakeHost();
  let growbox = "Tent A";
  let fakeNow = 1_000_000;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

  try {
    const widget = new WidgetDataController<{ growbox: string }>(host, {
      subscribeType: "kraut_control/sub_widget",
      fallbackType: "kraut_control/get_widget",
      retryCooldownMs: 5_000,
      getParams: () => ({ growbox }),
      getWatchKey: () => growbox,
    });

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
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(callCount, 1);
    assert.equal(widget.loading, false);
    assert.equal(widget.error, "temporary failure");

    // Direct sync() while fallback cooldown is active returns false and keeps loading=false
    const startedDuringCooldown = widget.sync(false);
    assert.equal(startedDuringCooldown, false);
    assert.equal(widget.loading, false);

    // After aligned 5s cooldown expires, setHass retries cleanly
    fakeNow += 5_500;
    widget.setHass(failingHass);
    assert.equal(widget.loading, true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(callCount, 2);
    assert.equal(widget.loading, false);

    // 3) resetForConfig(true, false, { resync: false }) tears down previous growbox stream so late pushes cannot leak
    let pushOld: ((payload: { growbox: string }) => void) | null = null;
    let unsubCount = 0;
    const liveHass: HomeAssistant = {
      connection: {
        subscribeMessage: async (cb) => {
          pushOld = cb as (payload: { growbox: string }) => void;
          pushOld({ growbox: "Tent A" });
          return () => {
            unsubCount += 1;
          };
        },
      },
      callWS: async () => ({ growbox: "Tent A" }) as never,
    };
    widget.setHass(liveHass);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(widget.data, { growbox: "Tent A" });

    growbox = "Tent B";
    widget.resetForConfig(true, false, { resync: false });
    assert.equal(unsubCount, 1);
    assert.equal(widget.data, null);
    assert.equal(widget.loading, false);

    // Late push from previous growbox must be ignored
    pushOld!({ growbox: "Tent A" });
    assert.equal(widget.data, null);
  } finally {
    nowSpy.mockRestore();
  }
});
