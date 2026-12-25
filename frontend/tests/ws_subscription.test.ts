import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators/actuators-card.ts";
import { KrautControlJournalCard } from "../src/cards/journal/journal-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light_cycle/light-cycle-card.ts";
import { KrautControlNavCard } from "../src/cards/nav/nav-card.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type { HomeAssistant } from "../src/types.ts";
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

  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(subscribeCalls, 1);
  assert.equal(fallbackCalls, 0);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(received, [{ count: 1 }]);

  // Identical key + new hass reference does NOT re-subscribe
  widget.setHass({ ...hass });
  await Promise.resolve();
  assert.equal(subscribeCalls, 1);

  // Live push triggers exactly ONE requestUpdate() (no double-update from nested controllers)
  const updatesBeforePush = host.updateCount;
  pushCb!({ count: 2 });
  assert.deepEqual(received, [{ count: 1 }, { count: 2 }]);
  assert.equal(host.updateCount, updatesBeforePush + 1);

  // Param change re-subscribes and unsubscribes previous stream
  params = { growbox: "Tent 1", language: "de" };
  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 2);
  assert.equal(unsubCalls, 1);

  // Disconnect tears down cleanly and ignores late pushes
  widget.hostDisconnected();
  assert.equal(widget.isSubscribed, false);
  assert.equal(unsubCalls, 2);
  pushCb!({ count: 999 });
  assert.equal(received.length, 3);

  widget.hostConnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 3);
  assert.equal(widget.isSubscribed, true);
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
  widget.setHass(hassReject);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(widget.isSubscribed, false);
  assert.deepEqual(received, [{ v: "fallback-ok" }]);
  assert.equal(widget.error, null);

  // 2) Explicit refresh() sets error when callWS rejects
  key = "k2";
  const hassFail: HomeAssistant = {
    callWS: async () => {
      throw new Error("ws-down");
    },
  };
  widget.setHass(hassFail);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(widget.error, "ws-down");
  await widget.refresh();
  assert.equal(widget.error, "ws-down");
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

  const nav = await mountCard(KrautControlNavCard, {
    config: { growbox: "Tent 1" },
    hass: hass,
    settle: false,
  });

  const act = await mountCard(KrautControlActuatorsCard, {
    config: { growbox: "Tent 1" },
    hass: hass,
    settle: false,
  });

  const lc = await mountCard(KrautControlLightCycleCard, {
    config: { growbox: "Tent 1" },
    hass: hass,
    settle: false,
  });

  const jr = await mountCard(KrautControlJournalCard, {
    config: { growbox: "Tent 1" },
    hass: hass,
  });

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
  widget.setHass(liveHass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, true);
  assert.equal(subscribeCalls, 1);

  // Exact same hass ref + key is a no-op
  widget.sync(false);
  await Promise.resolve();
  assert.equal(subscribeCalls, 1);

  // hostConnected() while already subscribed is a no-op
  widget.hostConnected();
  assert.equal(subscribeCalls, 1);

  const updatesBefore = host.updateCount;
  await widget.refresh();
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
  widget.setHass(fallbackOnlyHass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, false);
  assert.equal(fallbackCalls, 1);
  assert.deepEqual(received, [{ n: 42 }, { n: 7 }]);

  // Passing null hass tears down cleanly (ignoring throwing unsub)
  growbox = "Tent 2";
  widget.setHass(liveHass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, true);
  widget.setHass(null);
  assert.equal(widget.isSubscribed, false);

  // Sync while disconnected defers start until hostConnected()
  widget.hostDisconnected();
  let deferredCalls = 0;
  const deferredHass: HomeAssistant = {
    callWS: async () => {
      deferredCalls += 1;
      return { n: 100 } as never;
    },
  };
  growbox = "Tent 3";
  widget.setHass(deferredHass);
  await Promise.resolve();
  assert.equal(deferredCalls, 0);
  widget.hostConnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(deferredCalls, 1);
  assert.deepEqual(received[received.length - 1], { n: 100 });

  // Hass without subscribeMessage and without callWS returns cleanly
  growbox = "Tent 4";
  const bareHass = {} as unknown as HomeAssistant;
  widget.setHass(bareHass);
  await Promise.resolve();
  await widget.refresh();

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
  growbox = "Tent 5";
  widget.setHass(staleSubHass);
  widget.hostDisconnected();
  resolveStaleSub(() => {
    staleUnsubCalled += 1;
    throw new Error("late unsub failure");
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(staleUnsubCalled, 1);
  assert.equal(widget.isSubscribed, false);

  // Stale subscribeMessage rejecting AFTER disconnect skips callWS fallback
  widget.hostConnected();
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
  growbox = "Tent 6";
  widget.setHass(staleRejectSubHass);
  widget.hostDisconnected();
  rejectStaleSub(new Error("aborted"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(skippedFallbackCalls, 0);

  // Stale fallback callWS resolving/rejecting AFTER disconnect is ignored
  widget.hostConnected();
  let resolveStaleWs!: (val: { n: number }) => void;
  const staleWsHass: HomeAssistant = {
    callWS: () =>
      new Promise((resolve) => {
        resolveStaleWs = resolve as (val: { n: number }) => void;
      }),
  };
  const countBeforeStale = received.length;
  growbox = "Tent 7";
  widget.setHass(staleWsHass);
  widget.hostDisconnected();
  resolveStaleWs({ n: 999 });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(received.length, countBeforeStale);

  // Stale fallback callWS rejecting AFTER disconnect does not set error
  widget.hostConnected();
  let rejectStaleWs!: (err: Error) => void;
  const staleWsErrHass: HomeAssistant = {
    callWS: () =>
      new Promise((_resolve, reject) => {
        rejectStaleWs = reject;
      }),
  };
  growbox = "Tent 8";
  widget.setHass(staleWsErrHass);
  widget.hostDisconnected();
  rejectStaleWs(new Error("late fail"));
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.error, null);

  // Stale refresh() resolving/rejecting AFTER disconnect is ignored
  widget.hostConnected();
  let resolveRefresh!: (val: { n: number }) => void;
  const slowRefreshHass: HomeAssistant = {
    callWS: () =>
      new Promise((resolve) => {
        resolveRefresh = resolve as (val: { n: number }) => void;
      }),
  };
  growbox = "Tent 9";
  widget.setHass(slowRefreshHass);
  const refreshPromise = widget.refresh();
  widget.hostDisconnected();
  resolveRefresh({ n: 555 });
  await refreshPromise;
  assert.equal(received.length, countBeforeStale);

  widget.hostConnected();
  let rejectRefresh!: (err: Error) => void;
  const failRefreshHass: HomeAssistant = {
    callWS: () =>
      new Promise((_resolve, reject) => {
        rejectRefresh = reject;
      }),
  };
  growbox = "Tent 10";
  widget.setHass(failRefreshHass);
  const failRefreshPromise = widget.refresh();
  widget.hostDisconnected();
  rejectRefresh(new Error("stale refresh fail"));
  await failRefreshPromise;
  assert.equal(widget.error, null);

  // subscribeMessage-only hass without callWS enters fallback cooldown cleanly on rejection
  widget.hostConnected();
  growbox = "Tent 11";
  widget.setHass({
    connection: {
      subscribeMessage: async () => {
        throw new Error("no sub");
      },
    },
  } as unknown as HomeAssistant);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, false);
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
    callWS: async () => ({ count: 0 }) as never,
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
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(received[0], { count: 1, labels: { title: "Growbox" } });

  // Subsequent push omits unchanged labels; controller reattaches cached labels transparently
  callbacks[0]?.({ count: 2 });
  assert.deepEqual(received[1], { count: 2, labels: { title: "Growbox" } });

  // Re-subscribing with new params clears cached labels so a new language starts fresh
  params = { growbox: "Tent 1", language: "de" };
  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(received[2], { count: 10, labels: { title: "Growbox DE" } });
  callbacks[1]?.({ count: 11 });
  assert.deepEqual(received[3], { count: 11, labels: { title: "Growbox DE" } });

  // Resubscribing into a stream without labels must NOT leak previous language's cached labels
  params = { growbox: "Tent 1", language: "nolabels" };
  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(received[4], { count: 20 });
});

test("WidgetDataController resubscribes on connection change, avoids in-flight livelock, and throttles fallback retries", async () => {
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

  widget.setHass(hassA1);
  widget.setHass(hassA2);
  widget.setHass({ ...hassA1 });
  assert.equal(subCalls, 1, "in-flight subscribe must not be cancelled by same-connection syncs");

  resolveSub(() => {
    unsubCalls += 1;
  });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, true);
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
  widget.setHass({ connection: connB, callWS: async () => ({ v: 0 }) as never });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(unsubCalls, 1, "old connection must be unsubscribed on reconnect");
  assert.equal(connBCalls, 1, "new connection must establish a fresh subscription");
  assert.equal(widget.isSubscribed, true);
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
    const buildFlakyHass = () =>
      createMockHass({
        subscribe: flakyConn,
        payload: () => {
          fallbackWsCalls += 1;
          return { v: fallbackWsCalls };
        },
      }).hass;

    widget.setHass(buildFlakyHass());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 1);
    assert.equal(fallbackWsCalls, 1);
    assert.equal(widget.isSubscribed, false);

    // Rapid hass ticks within 15s cooldown must NOT storm subscribeMessage or callWS
    widget.setHass(buildFlakyHass());
    widget.setHass(buildFlakyHass());
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 1);
    assert.equal(fallbackWsCalls, 1);

    // After 15s cooldown expires, sync retries cleanly
    fakeNow += 16_000;
    widget.setHass(buildFlakyHass());
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(rejectedSubCalls, 2);
    assert.equal(fallbackWsCalls, 2);
  } finally {
    nowSpy.mockRestore();
  }
});

test("WidgetDataController clears _fallbackInFlight even when refresh() overlaps _start() fallback", async () => {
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
    widget.setHass(hass);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(callCount, 1);

    // Manual refresh() overlaps the in-flight fallback and finishes first
    await widget.refresh();
    assert.deepEqual(received, [{ v: 2 }]);

    // Now the older _start() fallback settles: it must NOT deliver stale data AND must clear _fallbackInFlight
    resolveFirstFallback({ v: 1 });
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(received, [{ v: 2 }]);

    // After fallback cooldown expires, sync() MUST retry subscribeMessage instead of staying stuck
    fakeNow += 20_000;
    const retried = widget.sync(false);
    assert.equal(retried, true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(subAttempts, 2);
    assert.equal(widget.isSubscribed, true);
  } finally {
    nowSpy.mockRestore();
  }
});

test("WidgetDataController promotes to subscribed on first push before subscribeMessage resolves and clears state on null hass", async () => {
  const host = new FakeHost();
  const observedSubscribedInOnData: boolean[] = [];
  let resolveSub!: (unsub: () => void) => void;
  let subscribeCalls = 0;

  const widget = new WidgetDataController<{ v: number }>(host, {
    subscribeType: "kraut_control/sub_early",
    fallbackType: "kraut_control/get_early",
    getParams: () => ({ growbox: "Tent A" }),
    getWatchKey: () => "w",
    onData: () => {
      observedSubscribedInOnData.push(widget.isSubscribed);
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

  widget.setHass(hass);
  assert.deepEqual(observedSubscribedInOnData, [true]);
  assert.equal(widget.isSubscribed, true);
  resolveSub(() => {});
  await Promise.resolve();
  await Promise.resolve();

  // setHass(null) clears stored key/params so reconnecting does not resurrect old params.
  widget.setHass(null);
  assert.equal(widget.isSubscribed, false);
  widget.hostConnected();
  assert.equal(subscribeCalls, 1);

  // Setting hass again starts fresh rather than treating it as unchanged.
  widget.setHass(hass);
  assert.equal(subscribeCalls, 2);
  resolveSub(() => {});
  await Promise.resolve();
});

test("WidgetDataController avoids infinite loading on disconnect/cooldown, handles boundary refreshes, and tears down on resetForConfig", async () => {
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

    // Boundary refresh returns false before data is loaded
    assert.equal(widget.refreshIfBoundaryExpired("exp-1", 60_000, fakeNow), false);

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

    // 3) Live stream + refreshIfBoundaryExpired deduplication & cooldown
    let pushOld: ((payload: { growbox: string }) => void) | null = null;
    let unsubCount = 0;
    let boundaryRefreshes = 0;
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
      callWS: async () => {
        boundaryRefreshes += 1;
        return { growbox: "Tent A" } as never;
      },
    };
    widget.setHass(liveHass);
    await Promise.resolve();
    await Promise.resolve();
    assert.deepEqual(widget.data, { growbox: "Tent A" });

    // Null expiredKey is ignored
    assert.equal(widget.refreshIfBoundaryExpired(null, 60_000, fakeNow), false);
    // First expired key triggers refresh; repeat within cooldown is suppressed
    assert.equal(
      widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, fakeNow),
      true,
    );
    assert.equal(
      widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, fakeNow + 10_000),
      false,
    );
    // After cooldown expires (or on a new key), refresh fires again
    assert.equal(
      widget.refreshIfBoundaryExpired("dev-1@2026-01-01T00:00:00Z", 60_000, fakeNow + 65_000),
      true,
    );
    assert.equal(
      widget.refreshIfBoundaryExpired("dev-2@2026-01-01T00:05:00Z", 60_000, fakeNow + 65_000),
      true,
    );
    await Promise.resolve();
    assert.equal(boundaryRefreshes, 3);

    // 4) resetForConfig(true, false, { resync: false }) tears down previous growbox stream so late pushes cannot leak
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

test("WidgetDataController attaches ready listener for reconnect recovery, reports subscribe-only errors, and swallows async unsub rejections", async () => {
  const host = new FakeHost();
  const listeners = new Map<string, Set<() => void>>();
  let attempts = 0;
  let asyncUnsubCalls = 0;

  const conn = {
    subscribeMessage: async (cb: (payload: unknown) => void) => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error("socket closed");
      }
      cb({ ok: true });
      return (async () => {
        asyncUnsubCalls += 1;
        throw new Error("unsub on closed socket");
      }) as unknown as () => void;
    },
    addEventListener(event: string, listener: () => void) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    removeEventListener(event: string, listener: () => void) {
      listeners.get(event)?.delete(listener);
    },
  };

  const hass = {
    locale: { language: "en" },
    connection: conn,
    callWS: undefined,
  } as unknown as HomeAssistant;

  const widget = new WidgetDataController<{ ok: boolean }>(host, {
    subscribeType: "kraut_control/sub_ready",
    fallbackType: "kraut_control/get_ready",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "w",
  });

  // Subscribe failure without callWS reports subscribeErr and clears loading=false
  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.error, "socket closed");
  assert.equal(widget.loading, false);
  assert.equal(listeners.get("ready")?.size, 1);

  // HA "ready" event clears retry cooldown and immediately re-subscribes
  for (const fn of listeners.get("ready") ?? []) fn();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(attempts, 2);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(widget.data, { ok: true });
  assert.equal(widget.error, null);

  // Disconnect swallows rejected async unsub() promise cleanly and removes ready listener
  widget.hostDisconnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(asyncUnsubCalls, 1);
  assert.equal(listeners.get("ready")?.size ?? 0, 0);

  // Stale post-await subscribe resolving with rejecting async unsub also swallows cleanly
  let resolveLate!: (fn: () => void) => void;
  let lateUnsubCalls = 0;
  widget.hostConnected();
  widget.setHass({
    connection: {
      subscribeMessage: () =>
        new Promise<() => void>((resolve) => {
          resolveLate = resolve;
        }),
    },
    callWS: undefined,
  } as unknown as HomeAssistant);
  widget.hostDisconnected();
  resolveLate((async () => {
    lateUnsubCalls += 1;
    throw new Error("stale async unsub rejection");
  }) as unknown as () => void);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(lateUnsubCalls, 1);
});

test("WidgetDataController guards detached Element hosts, avoids loading-tick churn, and keeps ready listener across param resyncs", async () => {
  const addSpy = vi.fn();
  const removeSpy = vi.fn();
  let resolveSub!: (fn: () => void) => void;
  const subscribeSpy = vi.fn(
    () =>
      new Promise<() => void>((resolve) => {
        resolveSub = resolve;
      }),
  );
  const hass = {
    connection: {
      subscribeMessage: subscribeSpy,
      addEventListener: addSpy,
      removeEventListener: removeSpy,
    },
    callWS: async () => ({ ok: true }) as never,
  } as unknown as HomeAssistant;

  // Detached Element host defaults _connected = false and skips ready listener + subscribe
  const detachedEl = document.createElement("div") as unknown as HTMLElement &
    ReactiveControllerHost;
  let updates = 0;
  detachedEl.addController = () => {};
  detachedEl.removeController = () => {};
  detachedEl.requestUpdate = () => {
    updates += 1;
  };
  Object.defineProperty(detachedEl, "updateComplete", { value: Promise.resolve(true) });

  let growbox = "Tent 1";
  const widget = new WidgetDataController<{ ok: boolean }>(detachedEl, {
    subscribeType: "kraut_control/sub_detached",
    fallbackType: "kraut_control/get_detached",
    getParams: () => ({ growbox }),
    getWatchKey: () => "",
  });

  widget.setHass(hass);
  assert.equal(addSpy.mock.calls.length, 0);
  assert.equal(subscribeSpy.mock.calls.length, 0);
  assert.equal(widget.loading, false);
  assert.equal(widget.sync(false), false);

  // Connecting attaches ready listener once and starts loading once
  widget.hostConnected();
  assert.equal(addSpy.mock.calls.length, 1);
  assert.equal(removeSpy.mock.calls.length, 0);
  assert.equal(widget.loading, true);
  const updatesAfterStart = updates;

  // Repeated hass ticks during initial load do not trigger extra requestUpdate() calls
  widget.setHass(hass);
  widget.setHass(hass);
  assert.equal(updates, updatesAfterStart);
  assert.equal(addSpy.mock.calls.length, 1);
  assert.equal(removeSpy.mock.calls.length, 0);

  const firstUnsub = vi.fn();
  resolveSub(firstUnsub);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, true);

  // Param change on the same connection must not detach/re-attach ready listener
  growbox = "Tent 2";
  widget.setHass(hass);
  assert.equal(firstUnsub.mock.calls.length, 1);
  assert.equal(addSpy.mock.calls.length, 1);
  assert.equal(removeSpy.mock.calls.length, 0);

  widget.hostDisconnected();
  assert.equal(removeSpy.mock.calls.length, 1);
});

test("WidgetDataController avoids JSON.stringify on flat params, localizes empty errors, and handles transport loss mid-load", async () => {
  const host = new FakeHost();
  const hass: HomeAssistant = {
    locale: { language: "de-DE" },
    connection: {
      subscribeMessage: async (cb) => {
        (cb as (p: unknown) => void)({ ok: true });
        return () => {};
      },
    },
    callWS: async () => ({ ok: true }) as never,
  };

  let params: Record<string, unknown> = { growbox: "Tent 1", language: "de" };
  const widget = new WidgetDataController<{ ok: boolean }>(host, {
    subscribeType: "kraut_control/sub_params",
    fallbackType: "kraut_control/get_params",
    getParams: () => ({ ...params }),
    getWatchKey: () => "",
  });
  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.isSubscribed, true);

  // Repeated hass ticks with identical primitive params never invoke JSON.stringify
  const stringifySpy = vi.spyOn(JSON, "stringify");
  try {
    widget.setHass(hass);
    widget.setHass(hass);
    assert.equal(stringifySpy.mock.calls.length, 0);

    // Nested object values compare structurally via JSON.stringify fallback
    params = { growbox: "Tent 1", filter: { a: 1 } };
    widget.setHass(hass);
    params = { growbox: "Tent 1", filter: { a: 1 } };
    widget.setHass(hass);
    assert.ok(stringifySpy.mock.calls.length > 0);
    // Different key set or different primitive value triggers resync
    params = { other: "Tent 1", filter: { a: 1 } };
    widget.setHass(hass);
  } finally {
    stringifySpy.mockRestore();
  }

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
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(errWidget.error, "Unbekannter Fehler");

  // Cooldown check with unchanged primitive params also avoids JSON.stringify
  const cooldownSpy = vi.spyOn(JSON, "stringify");
  try {
    errWidget.setHass(errHass);
    assert.equal(cooldownSpy.mock.calls.length, 0);
  } finally {
    cooldownSpy.mockRestore();
  }

  // Losing transport mid-load clears loading so card does not trap in a skeleton
  const loadHost = new FakeHost();
  let resolveSlow!: (v: { ok: boolean }) => void;
  const loadWidget = new WidgetDataController<{ ok: boolean }>(loadHost, {
    subscribeType: "kraut_control/sub_loss",
    fallbackType: "kraut_control/get_loss",
    getParams: () => ({ growbox: "Tent 1" }),
    getWatchKey: () => "",
  });
  loadWidget.setHass({
    callWS: () =>
      new Promise<{ ok: boolean }>((resolve) => {
        resolveSlow = resolve;
      }),
  } as HomeAssistant);
  assert.equal(loadWidget.loading, true);
  loadWidget.setHass({} as HomeAssistant);
  assert.equal(loadWidget.loading, false);
  resolveSlow({ ok: true });
  await Promise.resolve();
  assert.equal(loadWidget.data, null);

  // sync(true) during fallback cooldown with callWS refreshes and resets loading; onFallbackHass/resetForConfig/invalidateWatchKey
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
    callWS: async () => {
      forceCalls += 1;
      if (failForce) throw new Error("busy");
      return { ok: true } as never;
    },
  };
  forceWidget.setHass(forceHass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(forceWidget.error, "busy");
  assert.equal(forceWidget.loading, false);
  assert.equal(forceWidget.sync(false), false);
  assert.equal(forceWidget.loading, false);

  failForce = false;
  assert.equal(forceWidget.sync(true), false);
  assert.equal(forceWidget.loading, true);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(forceWidget.data, { ok: true });
  assert.equal(forceWidget.loading, false);
  assert.equal(forceCalls, 2);

  forceWidget.invalidateWatchKey();
  forceWidget.setHass(forceHass);
  assert.equal(fallbackHandled, true);
  forceWidget.resetForConfig(false, true);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(forceCalls, 3);
});
