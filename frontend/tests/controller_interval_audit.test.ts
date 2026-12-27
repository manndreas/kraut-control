import assert from "node:assert/strict";
import { LitElement, type ReactiveController, type ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { IntervalController, MAX_INTERVAL_MS } from "../src/controllers/interval.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected: boolean;
  public updates = 0;

  constructor(isConnected = true) {
    this.isConnected = isConnected;
  }

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((c) => c !== controller);
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

class MinimalHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(): void {}

  requestUpdate(): void {}

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

class TestIntervalElement extends LitElement {
  public readonly timer = new IntervalController(this);
}

const TEST_TAG = "kc-test-interval-host";
if (typeof customElements !== "undefined" && !customElements.get(TEST_TAG)) {
  customElements.define(TEST_TAG, TestIntervalElement);
}

test("IntervalController refuses to schedule while disconnected and handles repeated connect/disconnect cycles", () => {
  vi.useFakeTimers();
  const addSpy = vi.spyOn(document, "addEventListener");
  const removeSpy = vi.spyOn(document, "removeEventListener");
  try {
    const el = document.createElement(TEST_TAG) as TestIntervalElement;
    let ticks = 0;
    let visibles = 0;

    // Unmounted LitElement refuses ensure() and treats stop() as a safe no-op
    assert.equal(el.isConnected, false);
    el.timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        onVisible: () => {
          visibles += 1;
        },
      },
    );
    assert.equal(el.timer.running, false);
    assert.equal(el.timer.intervalMs, 0);
    assert.equal(addSpy.mock.calls.filter(([t]) => t === "visibilitychange").length, 0);
    el.timer.stop();

    // First mount activates hostConnected() and allows scheduling
    document.body.appendChild(el);
    el.timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        onVisible: () => {
          visibles += 1;
        },
      },
    );
    assert.equal(el.timer.running, true);
    vi.advanceTimersByTime(1000);
    assert.equal(ticks, 2);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(visibles, 1);

    // Disconnect tears down timer & visibility listener and blocks further ensure() calls
    el.remove();
    assert.equal(el.timer.running, false);
    assert.equal(el.timer.intervalMs, 0);
    el.timer.ensure(
      () => {
        ticks += 100;
      },
      500,
      {
        onVisible: () => {
          visibles += 100;
        },
      },
    );
    assert.equal(el.timer.running, false);
    vi.advanceTimersByTime(2000);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(ticks, 2);
    assert.equal(visibles, 1);

    // Remounting re-enables scheduling cleanly with balanced add/remove counts
    document.body.appendChild(el);
    assert.equal(el.timer.running, false);
    el.timer.ensure(
      () => {
        ticks += 10;
      },
      500,
      {
        onVisible: () => {
          visibles += 10;
        },
      },
    );
    // Repeated hostConnected() while running is idempotent
    el.timer.hostConnected();
    vi.advanceTimersByTime(500);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(ticks, 12);
    assert.equal(visibles, 11);

    // Controller added to an already-connected LitElement receives immediate hostConnected()
    const lateTimer = new IntervalController(el);
    let lateTicks = 0;
    lateTimer.ensure(() => {
      lateTicks += 1;
    }, 250);
    vi.advanceTimersByTime(250);
    assert.equal(lateTicks, 1);

    el.remove();
    assert.equal(el.timer.running, false);
    assert.equal(lateTimer.running, false);
    // Repeated hostDisconnected() is idempotent
    el.timer.hostDisconnected();
    const addedVis = addSpy.mock.calls.filter(([t]) => t === "visibilitychange").length;
    const removedVis = removeSpy.mock.calls.filter(([t]) => t === "visibilitychange").length;
    assert.equal(addedVis, 2);
    assert.equal(removedVis, 2);
  } finally {
    document.querySelectorAll(TEST_TAG).forEach((node) => {
      node.remove();
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

test("IntervalController enforces hostDisconnected/hostConnected on minimal hosts and self-stops when host.isConnected drops", () => {
  vi.useFakeTimers();
  try {
    // Minimal ReactiveControllerHost without isConnected follows hostDisconnected/hostConnected
    const minimal = new MinimalHost();
    const minTimer = new IntervalController(minimal);
    let minTicks = 0;
    minTimer.ensure(() => {
      minTicks += 1;
    }, 200);
    vi.advanceTimersByTime(200);
    assert.equal(minTicks, 1);

    minTimer.hostDisconnected();
    minTimer.ensure(() => {
      minTicks += 1;
    }, 200);
    assert.equal(minTimer.running, false);
    vi.advanceTimersByTime(600);
    assert.equal(minTicks, 1);

    minTimer.hostConnected();
    minTimer.ensure(() => {
      minTicks += 1;
    }, 200);
    vi.advanceTimersByTime(200);
    assert.equal(minTicks, 2);
    minTimer.stop();

    // If host.isConnected flips to false before hostDisconnected(), tick and visibilitychange self-stop
    const host1 = new FakeHost(true);
    const tickTimer = new IntervalController(host1);
    let fired = 0;
    tickTimer.ensure(() => {
      fired += 1;
    }, 300);
    host1.isConnected = false;
    vi.advanceTimersByTime(600);
    assert.equal(fired, 0);
    assert.equal(tickTimer.running, false);

    const host2 = new FakeHost(true);
    const visTimer = new IntervalController(host2);
    let visFired = 0;
    visTimer.ensure(
      () => {
        fired += 1;
      },
      300,
      {
        onVisible: () => {
          visFired += 1;
        },
      },
    );
    host2.isConnected = false;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(visFired, 0);
    assert.equal(visTimer.running, false);

    // Calling ensure() on an active timer after host.isConnected drops stops the running timer
    const host3 = new FakeHost(true);
    const ensureTimer = new IntervalController(host3);
    ensureTimer.ensure(() => {
      fired += 1;
    }, 300);
    assert.equal(ensureTimer.running, true);
    host3.isConnected = false;
    ensureTimer.ensure(() => {
      fired += 1;
    }, 300);
    assert.equal(ensureTimer.running, false);
    vi.advanceTimersByTime(600);
    assert.equal(fired, 0);
  } finally {
    vi.useRealTimers();
  }
});

test("IntervalController clamps periods exceeding 32-bit timer limit, rejects invalid periods, and unrefs handles", () => {
  vi.useFakeTimers();
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;

    // Negative zero and negative infinity stop cleanly
    timer.ensure(() => {
      ticks += 1;
    }, 1000);
    timer.ensure(() => {
      ticks += 1;
    }, -0);
    assert.equal(timer.running, false);
    timer.ensure(() => {
      ticks += 1;
    }, Number.NEGATIVE_INFINITY);
    assert.equal(timer.running, false);

    // Values > MAX_INTERVAL_MS clamp to 2_147_483_647 so setInterval never overflows to 1 ms
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
    timer.ensure(() => {
      ticks += 1;
    }, MAX_INTERVAL_MS + 10_000);
    assert.equal(timer.running, true);
    assert.equal(timer.intervalMs, MAX_INTERVAL_MS);
    assert.equal(setIntervalSpy.mock.calls.at(-1)?.[1], MAX_INTERVAL_MS);

    // Another oversized period resolves to the same clamped ms and updates in place without resetting
    const callsBefore = setIntervalSpy.mock.calls.length;
    timer.ensure(() => {
      ticks += 5;
    }, Number.MAX_SAFE_INTEGER);
    assert.equal(setIntervalSpy.mock.calls.length, callsBefore);
    assert.equal(timer.intervalMs, MAX_INTERVAL_MS);

    vi.advanceTimersByTime(10_000);
    assert.equal(ticks, 0);
    vi.advanceTimersByTime(MAX_INTERVAL_MS - 10_000);
    assert.equal(ticks, 5);
    timer.stop();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }

  // Verify unrefTimer() invokes .unref() on Node-style timer handles and clearInterval clears the exact handle
  const unrefSpy = vi.fn();
  const fakeHandle = { unref: unrefSpy } as unknown as ReturnType<typeof setInterval>;
  let capturedTick: (() => void) | null = null;
  const setStub = vi.fn((fn: () => void) => {
    capturedTick = fn;
    return fakeHandle;
  });
  const clearStub = vi.fn();
  vi.stubGlobal("setInterval", setStub);
  vi.stubGlobal("clearInterval", clearStub);
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;
    timer.ensure(() => {
      ticks += 1;
    }, 1000);
    assert.equal(unrefSpy.mock.calls.length, 1);

    // Stale tick invoked after stop() is ignored by the generation guard
    const staleTick = capturedTick!;
    timer.stop();
    assert.equal(clearStub.mock.calls.length, 1);
    assert.equal(clearStub.mock.calls[0]?.[0], fakeHandle);
    staleTick();
    assert.equal(ticks, 0);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("IntervalController avoids duplicate visibilitychange listeners, handles missing/swapped document, and honors visibilityState", () => {
  vi.useFakeTimers();
  const origHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  const origVisState = Object.getOwnPropertyDescriptor(document, "visibilityState");
  const addSpy = vi.spyOn(document, "addEventListener");
  const removeSpy = vi.spyOn(document, "removeEventListener");
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;
    let vis1 = 0;
    let vis2 = 0;

    // Document hidden via visibilityState alone (hidden === false) pauses ticks and suppresses onVisible
    Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
    let visState: DocumentVisibilityState = "hidden";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visState,
    });

    timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        pauseWhenHidden: true,
        onVisible: () => {
          vis1 += 1;
        },
      },
    );
    vi.advanceTimersByTime(1000);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(ticks, 0);
    assert.equal(vis1, 0);

    // Replacing onVisible at same ms updates handler in place without registering a duplicate listener
    timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        pauseWhenHidden: true,
        onVisible: () => {
          vis2 += 1;
        },
      },
    );
    assert.equal(addSpy.mock.calls.filter(([t]) => t === "visibilitychange").length, 1);
    visState = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(vis1, 0);
    assert.equal(vis2, 1);
    vi.advanceTimersByTime(500);
    assert.equal(ticks, 1);

    // If global document disappears before stop(), listener is still detached from the original target
    const origDoc = document;
    vi.stubGlobal("document", undefined);
    timer.stop();
    assert.equal(removeSpy.mock.calls.filter(([t]) => t === "visibilitychange").length, 1);

    // Starting and stopping with document completely undefined works without errors and never pauses ticks
    timer.ensure(
      () => {
        ticks += 10;
      },
      500,
      {
        pauseWhenHidden: true,
        onVisible: () => {
          vis2 += 10;
        },
      },
    );
    vi.advanceTimersByTime(500);
    assert.equal(ticks, 11);
    timer.stop();

    // Swapping global document detaches listener from the previous document and attaches to the new one
    vi.stubGlobal("document", origDoc);
    timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        onVisible: () => {
          vis2 += 1;
        },
      },
    );
    const altDoc = new EventTarget() as unknown as Document;
    Object.defineProperty(altDoc, "hidden", { configurable: true, value: false });
    Object.defineProperty(altDoc, "visibilityState", { configurable: true, value: "visible" });
    const altAdd = vi.spyOn(altDoc, "addEventListener");
    const altRemove = vi.spyOn(altDoc, "removeEventListener");
    vi.stubGlobal("document", altDoc);
    timer.ensure(
      () => {
        ticks += 1;
      },
      500,
      {
        onVisible: () => {
          vis2 += 100;
        },
      },
    );
    assert.equal(altAdd.mock.calls.filter(([t]) => t === "visibilitychange").length, 1);
    origDoc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(vis2, 1);
    altDoc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(vis2, 101);
    timer.stop();
    assert.equal(altRemove.mock.calls.filter(([t]) => t === "visibilitychange").length, 1);
  } finally {
    vi.unstubAllGlobals();
    if (origHidden) {
      Object.defineProperty(document, "hidden", origHidden);
    } else {
      delete (document as unknown as Record<string, unknown>).hidden;
    }
    if (origVisState) {
      Object.defineProperty(document, "visibilityState", origVisState);
    } else {
      delete (document as unknown as Record<string, unknown>).visibilityState;
    }
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

test("IntervalController handles re-entrant stop(), ensure() period changes, and hostDisconnected() from tick and onVisible callbacks", () => {
  vi.useFakeTimers();
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    const events: string[] = [];

    // Re-entrant stop() inside tick callback stops cleanly without further ticks
    timer.ensure(() => {
      events.push("tick-stop");
      timer.stop();
    }, 200);
    vi.advanceTimersByTime(1000);
    assert.deepEqual(events, ["tick-stop"]);
    assert.equal(timer.running, false);

    // Re-entrant ensure() switching period inside tick callback replaces timer cleanly
    timer.ensure(() => {
      events.push("slow");
      timer.ensure(() => {
        events.push("fast");
      }, 100);
    }, 500);
    vi.advanceTimersByTime(500);
    assert.equal(timer.intervalMs, 100);
    vi.advanceTimersByTime(250);
    assert.deepEqual(events, ["tick-stop", "slow", "fast", "fast"]);

    // Re-entrant ensure() updating callback at same period inside tick callback
    timer.ensure(() => {
      events.push("same-1");
      timer.ensure(() => {
        events.push("same-2");
      }, 100);
    }, 100);
    vi.advanceTimersByTime(200);
    assert.deepEqual(events, ["tick-stop", "slow", "fast", "fast", "same-1", "same-2"]);

    // Re-entrant ensure() inside onVisible switches period and onVisible without double-firing
    timer.ensure(
      () => {
        events.push("before-vis");
      },
      1000,
      {
        onVisible: () => {
          events.push("vis-1");
          timer.ensure(
            () => {
              events.push("after-vis");
            },
            300,
            {
              onVisible: () => {
                events.push("vis-2");
                timer.stop();
              },
            },
          );
        },
      },
    );
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(timer.intervalMs, 300);
    vi.advanceTimersByTime(300);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(timer.running, false);
    document.dispatchEvent(new Event("visibilitychange"));
    // Re-entrant hostDisconnected() inside tick callback stops timer and blocks re-scheduling until hostConnected()
    timer.ensure(() => {
      events.push("tick-disconnect");
      timer.hostDisconnected();
      timer.ensure(() => {
        events.push("should-not-run");
      }, 100);
    }, 100);
    vi.advanceTimersByTime(300);
    assert.equal(timer.running, false);
    assert.deepEqual(events, [
      "tick-stop",
      "slow",
      "fast",
      "fast",
      "same-1",
      "same-2",
      "vis-1",
      "after-vis",
      "vis-2",
      "tick-disconnect",
    ]);
    timer.hostConnected();
  } finally {
    vi.useRealTimers();
  }
});

test("IntervalController preserves state across throwing sync callbacks and guards rejecting async callbacks", async () => {
  vi.useFakeTimers();
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);

    // Synchronous throw propagates without breaking subsequent ticks or stop()
    let syncTicks = 0;
    timer.ensure(() => {
      syncTicks += 1;
      if (syncTicks === 1) {
        throw new Error("sync tick boom");
      }
    }, 500);
    assert.throws(() => vi.advanceTimersByTime(500), /sync tick boom/);
    assert.equal(timer.running, true);
    assert.equal(timer.intervalMs, 500);
    vi.advanceTimersByTime(500);
    assert.equal(syncTicks, 2);

    // Non-thenable return values (null, plain object, non-function then) are ignored cleanly
    const nonThenables: unknown[] = [null, {}, JSON.parse('{"then":"not-a-function"}') as unknown];
    let idx = 0;
    timer.ensure((() => nonThenables[idx++]) as unknown as () => void, 500);
    vi.advanceTimersByTime(1500);
    assert.equal(idx, 3);

    // Rejecting and resolving async callbacks never trigger unhandled promise rejections
    let asyncTicks = 0;
    let asyncVisibles = 0;
    timer.ensure(
      async () => {
        asyncTicks += 1;
        if (asyncTicks === 1) {
          throw new Error("async tick failure");
        }
      },
      500,
      {
        onVisible: async () => {
          asyncVisibles += 1;
          throw new Error("async visible failure");
        },
      },
    );
    vi.advanceTimersByTime(1000);
    document.dispatchEvent(new Event("visibilitychange"));
    // Flush microtasks so rejected promises settle through the controller's rejection guard
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(asyncTicks, 2);
    assert.equal(asyncVisibles, 1);
    assert.equal(timer.running, true);
    timer.stop();
    assert.equal(timer.running, false);
  } finally {
    vi.useRealTimers();
  }
});
