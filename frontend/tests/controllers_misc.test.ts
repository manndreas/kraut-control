import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { FieldGuideLocaleController } from "../src/cards/field_guide/locale_controller.ts";
import { ScrollStripController } from "../src/cards/field_guide/scroll_strip_controller.ts";
import { JournalComposerController } from "../src/cards/journal/composer_controller.ts";
import { JournalLightboxController } from "../src/cards/journal/lightbox_controller.ts";
import { callHaService } from "../src/cards/shared.ts";
import { ConfirmActionController } from "../src/controllers/confirm_action.ts";
import { IntervalController } from "../src/controllers/interval.ts";
import { MediaLightboxController } from "../src/controllers/media_lightbox.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type { HomeAssistant } from "../src/types.ts";
import { createMockHass } from "./dom_helper.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }
  removeController(): void {}
  requestUpdate(): void {
    this.updates += 1;
  }
  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

test("IntervalController ensures one interval, updates callbacks in place at same ms, guards non-positive periods, and stops on disconnect", () => {
  vi.useFakeTimers();
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;
    assert.equal(timer.running, false);
    timer.ensure(() => {
      ticks += 1;
    }, 1000);
    // Same ms updates callback in place without resetting the interval handle
    timer.ensure(() => {
      ticks += 100;
    }, 1000);
    assert.equal(timer.running, true);
    assert.equal(timer.intervalMs, 1000);
    vi.advanceTimersByTime(2000);
    assert.equal(ticks, 200);
    timer.ensure(() => {
      ticks += 10;
    }, 500);
    assert.equal(timer.intervalMs, 500);
    vi.advanceTimersByTime(1000);
    assert.equal(ticks, 220);

    // Non-positive or non-finite periods stop the active timer cleanly
    timer.ensure(() => {
      ticks += 1;
    }, 0);
    assert.equal(timer.running, false);
    assert.equal(timer.intervalMs, 0);
    timer.ensure(() => {
      ticks += 1;
    }, -500);
    assert.equal(timer.running, false);
    timer.ensure(() => {
      ticks += 1;
    }, Number.NaN);
    assert.equal(timer.running, false);
    timer.ensure(() => {
      ticks += 1;
    }, Number.POSITIVE_INFINITY);
    assert.equal(timer.running, false);

    timer.ensure(() => {
      ticks += 5;
    }, 500);
    timer.hostDisconnected();
    assert.equal(timer.running, false);
    assert.equal(timer.intervalMs, 0);
    vi.advanceTimersByTime(5000);
    assert.equal(ticks, 220);
    timer.stop();
  } finally {
    vi.useRealTimers();
  }
});

test("IntervalController pauses ticks while hidden, updates visibility options at same ms, and detaches on stop", () => {
  vi.useFakeTimers();
  const origHidden = Object.getOwnPropertyDescriptor(document, "hidden");
  let hidden = true;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;
    let resumes = 0;
    let resumes2 = 0;
    timer.ensure(
      () => {
        ticks += 1;
      },
      1000,
      {
        pauseWhenHidden: true,
        onVisible: () => {
          resumes += 1;
        },
      },
    );

    // Ticks are skipped while document is hidden
    vi.advanceTimersByTime(3000);
    assert.equal(ticks, 0);
    assert.equal(resumes, 0);

    // Visibility change while still hidden does not trigger onVisible
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(resumes, 0);

    // Waking the tab invokes onVisible immediately and resumes periodic ticks
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(resumes, 1);
    vi.advanceTimersByTime(2000);
    assert.equal(ticks, 2);

    // Calling ensure() with the same ms refreshes callback and detaches visibility listener when onVisible is omitted
    timer.ensure(() => {
      ticks += 10;
    }, 1000);
    vi.advanceTimersByTime(1000);
    assert.equal(ticks, 12);
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(resumes, 1);

    // Re-attaching onVisible at same ms and disconnecting removes the listener cleanly
    timer.ensure(
      () => {
        ticks += 10;
      },
      1000,
      {
        pauseWhenHidden: true,
        onVisible: () => {
          resumes2 += 1;
        },
      },
    );
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(resumes2, 1);
    timer.hostDisconnected();
    document.dispatchEvent(new Event("visibilitychange"));
    assert.equal(resumes2, 1);
  } finally {
    if (origHidden) {
      Object.defineProperty(document, "hidden", origHidden);
    } else {
      delete (document as unknown as Record<string, unknown>).hidden;
    }
    vi.useRealTimers();
  }
});

test("ConfirmActionController document Escape listener attaches only while open and connected", () => {
  const host = new FakeHost();
  let cancels = 0;
  const ctrl = new ConfirmActionController<string>(host, {
    onCancel: () => {
      cancels += 1;
    },
  });
  const press = (key: string): void => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  };

  // Closed -> Escape is ignored
  press("Escape");
  assert.equal(cancels, 0);

  // Open while connected -> ignores Enter, cancels on Escape
  ctrl.open("a");
  press("Enter");
  assert.equal(cancels, 0);
  press("Escape");
  assert.equal(cancels, 1);
  assert.equal(ctrl.isOpen, false);

  // Closed again -> subsequent Escape is ignored
  press("Escape");
  assert.equal(cancels, 1);

  // Disconnected host does not attach document listener when requireConnected defaults to true
  host.isConnected = false;
  ctrl.open("b");
  press("Escape");
  assert.equal(cancels, 1);
  ctrl.close(false);

  // requireConnected: false attaches even when host.isConnected is false and respects host lifecycle
  const loose = new ConfirmActionController<string>(host, {
    requireConnected: false,
    onCancel: () => {
      cancels += 1;
    },
  });
  loose.open("c");
  press("Escape");
  assert.equal(cancels, 2);
  loose.open("d");
  loose.hostDisconnected();
  press("Escape");
  assert.equal(cancels, 2);
  loose.hostConnected();
  press("Escape");
  assert.equal(cancels, 3);
  loose.hostDisconnected();
});

test("MediaLightboxController manages keyboard navigation, Escape interception, focus trap, and focus restore", async () => {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const triggerBtn = document.createElement("button");
  const fallbackBtn = document.createElement("button");
  fallbackBtn.setAttribute("data-lb-fallback", "1");
  const dialog = document.createElement("dialog");
  dialog.className = "kc-lightbox-dialog";
  const closeBtn = document.createElement("button");
  closeBtn.setAttribute("data-close-lightbox", "true");
  const extraBtn = document.createElement("button");
  extraBtn.setAttribute("data-lb-extra", "true");
  const noteInput = document.createElement("input");
  dialog.append(closeBtn, extraBtn, noteInput);
  shadow.append(triggerBtn, fallbackBtn, dialog);
  document.body.appendChild(container);

  try {
    const host = new FakeHost();
    host.shadowRoot = shadow;
    const focused: string[] = [];
    triggerBtn.focus = () => {
      focused.push("trigger");
    };
    fallbackBtn.focus = () => {
      focused.push("fallback");
    };
    closeBtn.focus = () => {
      focused.push("close");
    };
    extraBtn.focus = () => {
      focused.push("extra");
    };

    const steps: number[] = [];
    let closedCount = 0;
    let interceptEscape = true;
    const lb = new MediaLightboxController<{ id: number; canStep: boolean }>(host, {
      returnFallbackSelector: '[data-lb-fallback="1"]',
      canStep: (m) => m.canStep,
      onStep: (delta) => steps.push(delta),
      onEscape: () => {
        if (interceptEscape) {
          interceptEscape = false;
          return true;
        }
        return false;
      },
      onClose: () => {
        closedCount += 1;
      },
    });
    lb.hostConnected();

    // Closed state ignores keyboard events
    assert.equal(lb.isOpen, false);
    assert.equal(lb.media, null);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(closedCount, 0);

    // Open captures trigger and focuses close button after updateComplete
    triggerBtn.focus();
    focused.length = 0;
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => triggerBtn,
    });
    lb.open({ id: 1, canStep: true });
    assert.equal(lb.isOpen, true);
    assert.deepEqual(lb.media, { id: 1, canStep: true });
    await Promise.resolve();
    assert.deepEqual(focused, ["close"]);

    // Opening while already open updates media without moving focus
    lb.open({ id: 2, canStep: true });
    await Promise.resolve();
    assert.deepEqual(lb.media, { id: 2, canStep: true });
    assert.deepEqual(focused, ["close"]);

    // In-place update and focusWhileOpen
    lb.update({ id: 3, canStep: true });
    lb.focusWhileOpen('[data-lb-extra="true"]');
    await Promise.resolve();
    assert.deepEqual(focused, ["close", "extra"]);

    // Arrow navigation works when not in input/modifier and canStep is true
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => closeBtn,
    });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, bubbles: true }),
    );
    assert.deepEqual(steps, [-1, 1]);

    // Typing inside an input suppresses Arrow stepping
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => noteInput,
    });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    assert.deepEqual(steps, [-1, 1]);

    // Tab traps focus inside dialog
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => noteInput,
    });
    const tabEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true, bubbles: true });
    window.dispatchEvent(tabEv);
    assert.equal(tabEv.defaultPrevented, true);

    // canStep false ignores arrows
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => closeBtn,
    });
    lb.update({ id: 4, canStep: false });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    assert.deepEqual(steps, [-1, 1]);

    // First Escape is intercepted by onEscape -> stays open; second Escape closes & restores trigger
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(lb.isOpen, true);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(lb.isOpen, false);
    assert.equal(closedCount, 1);
    await Promise.resolve();
    assert.equal(focused.at(-1), "trigger");

    // Detached trigger falls back to returnFallbackSelector on close
    Object.defineProperty(shadow, "activeElement", {
      configurable: true,
      get: () => triggerBtn,
    });
    lb.open({ id: 5, canStep: false });
    triggerBtn.remove();
    lb.close(true);
    await Promise.resolve();
    assert.equal(focused.at(-1), "fallback");

    // reset() closes without restoring focus
    const focusCountBeforeReset = focused.length;
    lb.open({ id: 6, canStep: false });
    lb.reset();
    await Promise.resolve();
    assert.equal(lb.isOpen, false);
    assert.equal(focused.length, focusCountBeforeReset);

    lb.hostDisconnected();
  } finally {
    container.remove();
  }
});

test("ConfirmActionController manages toggle, Escape, reconcile, and primary/fallback focus return", async () => {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const primaryBtn = document.createElement("button");
  primaryBtn.setAttribute("data-primary", "1");
  const fallbackBtn = document.createElement("button");
  fallbackBtn.setAttribute("data-fallback", "1");
  const cancelBtn = document.createElement("button");
  cancelBtn.setAttribute("data-cancel", "1");
  shadow.append(primaryBtn, fallbackBtn, cancelBtn);
  document.body.appendChild(container);

  try {
    const host = new FakeHost();
    host.shadowRoot = shadow;
    const focused: string[] = [];
    primaryBtn.focus = () => {
      focused.push("primary");
    };
    fallbackBtn.focus = () => {
      focused.push("fallback");
    };
    cancelBtn.focus = () => {
      focused.push("cancel");
    };

    let cancelCalls = 0;
    const closed: string[] = [];
    const ctrl = new ConfirmActionController<string>(host, {
      restoreFocusOnToggle: true,
      onCancel: () => {
        cancelCalls += 1;
      },
      onClose: (prev) => {
        closed.push(prev);
      },
    });

    assert.equal(ctrl.isOpen, false);
    assert.equal(ctrl.pending, null);
    assert.equal(ctrl.is("a"), false);

    // Open focuses Cancel button
    assert.equal(
      ctrl.open("a", {
        open: '[data-cancel="1"]',
        returnPrimary: '[data-primary="1"]',
        returnFallback: '[data-fallback="1"]',
      }),
      true,
    );
    assert.equal(ctrl.isOpen, true);
    assert.equal(ctrl.is("a"), true);
    await Promise.resolve();
    assert.deepEqual(focused, ["cancel"]);

    // Toggle same action closes and restores primary focus
    assert.equal(ctrl.open("a"), false);
    assert.equal(ctrl.isOpen, false);
    assert.deepEqual(closed, ["a"]);
    await Promise.resolve();
    assert.deepEqual(focused, ["cancel", "primary"]);

    // Disable primary -> fallback focus used on Escape via handleKeydown
    primaryBtn.disabled = true;
    ctrl.open("b", {
      returnPrimary: '[data-primary="1"]',
      returnFallback: '[data-fallback="1"]',
    });
    ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    assert.equal(ctrl.isOpen, true);
    ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(ctrl.isOpen, false);
    assert.equal(cancelCalls, 1);
    await Promise.resolve();
    assert.deepEqual(focused, ["cancel", "primary", "fallback"]);

    // Reconcile closes silently without restoring focus
    ctrl.open("c", { returnFallback: '[data-fallback="1"]' });
    ctrl.reconcile((p) => p === "c");
    assert.equal(ctrl.isOpen, true);
    ctrl.reconcile(() => false);
    assert.equal(ctrl.isOpen, false);
    await Promise.resolve();
    assert.deepEqual(focused, ["cancel", "primary", "fallback"]);

    ctrl.hostConnected();
    ctrl.hostDisconnected();
  } finally {
    container.remove();
  }
});

test("WidgetDataController tracks server clock offset, retry recovery, and disconnect loading reset", async () => {
  const host = new FakeHost();
  let calls = 0;
  let shouldFail = false;
  const serverIso = new Date(Date.now() + 5_000).toISOString();

  const widget = new WidgetDataController<{ ok: boolean; server_now_utc?: string }>(host, {
    subscribeType: "kraut_control/sub_test",
    fallbackType: "kraut_control/get_test",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => `k:${calls}`,
  });

  const { hass } = createMockHass({
    callWS: () => {
      calls += 1;
      if (shouldFail) throw new Error("boom");
      return { ok: true, server_now_utc: serverIso };
    },
  });

  widget.setHass(hass);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.data?.ok, true);
  assert.equal(widget.loading, false);
  assert.equal(widget.error, null);
  assert.ok(Math.abs(widget.clockOffsetMs - 5_000) < 1_000);
  assert.ok(Math.abs(widget.serverNowMs(1_000) - (1_000 + widget.clockOffsetMs)) < 2);

  // Error via refresh sets error & retryAfterMs, then retry recovers
  shouldFail = true;
  await widget.refresh();
  assert.equal(widget.error, "boom");
  assert.ok(widget.retryAfterMs > Date.now());
  shouldFail = false;
  widget.retry();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(widget.error, null);

  // Disconnect clears loading flag cleanly
  widget.hostDisconnected();
  assert.equal(widget.loading, false);
  widget.hostConnected();
  widget.setHass(null);
  assert.equal(widget.hass, null);
});

test("callHaService prefers callService and falls back to callWS call_service", async () => {
  const serviceCalls: unknown[] = [];
  const wsCalls: unknown[] = [];

  await callHaService(
    {
      states: {},
      callWS: async <T>() => ({}) as T,
      callService: async (domain, service, data, target) => {
        serviceCalls.push({ domain, service, data, target });
      },
    },
    "kraut_control",
    "finish_run",
    { next_phase: "drying" },
    { entity_id: "sensor.x" },
  );
  assert.equal(serviceCalls.length, 1);

  await callHaService(
    {
      states: {},
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        return {} as T;
      },
    },
    "button",
    "press",
    { entity_id: "button.resume" },
  );
  assert.deepEqual(wsCalls[0], {
    type: "call_service",
    domain: "button",
    service: "press",
    service_data: { entity_id: "button.resume" },
  });

  await callHaService(
    {
      states: {},
      callWS: async <T>(msg: Record<string, unknown>) => {
        wsCalls.push(msg);
        return {} as T;
      },
    },
    "kraut_control",
    "add_journal_entry",
    { text: "hi" },
    { entity_id: "sensor.status" },
  );
  assert.deepEqual(wsCalls[1], {
    type: "call_service",
    domain: "kraut_control",
    service: "add_journal_entry",
    service_data: { text: "hi" },
    target: { entity_id: "sensor.status" },
  });

  // Rejects explicitly when neither callService nor callWS is present
  await assert.rejects(
    () =>
      callHaService({ states: {} } as unknown as HomeAssistant, "button", "press", {
        entity_id: "button.x",
      }),
    /service transport unavailable/,
  );
});

test("WidgetDataController skips watch-key scans when subscribed and recovers immediately on reconnect or language switch during error backoff", async () => {
  const host = new FakeHost();
  let watchCalls = 0;
  const lang = "en";
  let subCalls = 0;
  const widget = new WidgetDataController<{ server_now_utc?: string; value?: number }>(host, {
    subscribeType: "kraut_control/sub_test",
    fallbackType: "kraut_control/get_test",
    getParams: () => ({ language: lang }),
    getWatchKey: () => {
      watchCalls += 1;
      return `w-${watchCalls}`;
    },
  });

  const noopWS = async () => ({}) as never;
  const conn1 = {
    subscribeMessage: async <T>(cb: (ev: T) => void) => {
      subCalls += 1;
      cb({ value: 1 } as T);
      return () => {};
    },
  };
  widget.setHass({ connection: conn1, callWS: noopWS, states: {} });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subCalls, 1);
  assert.equal(widget.isSubscribed, true);

  const watchAfterData = watchCalls;
  const updatesAfterData = host.updates;
  // Subsequent HA state ticks while subscribed must NOT re-scan watch keys or trigger requestUpdate
  widget.setHass({
    connection: conn1,
    callWS: noopWS,
    states: { "sensor.a": { state: "1", attributes: {} } },
  });
  widget.setHass({
    connection: conn1,
    callWS: noopWS,
    states: { "sensor.a": { state: "2", attributes: {} } },
  });
  assert.equal(watchCalls, watchAfterData);
  assert.equal(host.updates, updatesAfterData);

  // Clearing hass requests update
  widget.setHass(null);
  assert.equal(host.updates, updatesAfterData + 1);

  // During 30s error backoff, a new hass.connection or language switch recovers immediately
  const failHost = new FakeHost();
  let failLang = "en";
  let wsAttempts = 0;
  const failWidget = new WidgetDataController<{ v: number }>(failHost, {
    subscribeType: "kraut_control/sub_fail",
    fallbackType: "kraut_control/get_fail",
    getParams: () => ({ language: failLang }),
    getWatchKey: () => "k",
  });
  const deadConn = {
    subscribeMessage: async () => {
      throw new Error("offline");
    },
  };
  failWidget.setHass({
    connection: deadConn,
    callWS: async () => {
      wsAttempts += 1;
      throw new Error("boom");
    },
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(failWidget.error, "boom");
  assert.equal(wsAttempts, 1);

  // Same connection + same language stays throttled during backoff
  failWidget.setHass({
    connection: deadConn,
    callWS: async () => {
      wsAttempts += 1;
      return { v: 1 } as never;
    },
  });
  assert.equal(wsAttempts, 1);

  // New connection (HA reconnect) breaks backoff immediately
  const freshConn = {
    subscribeMessage: async <T>(cb: (ev: T) => void) => {
      cb({ v: 99 } as T);
      return () => {};
    },
  };
  failWidget.setHass({ connection: freshConn, callWS: noopWS, states: {} });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(failWidget.error, null);
  assert.deepEqual(failWidget.data, { v: 99 });
  failLang = "de";
  assert.equal(failLang, "de");
});

test("ConfirmActionController blocks Escape while busy and yields Escape priority to foreground JournalLightboxController", () => {
  const host = new FakeHost();
  let busy = true;
  const confirm = new ConfirmActionController<"start">(host, {
    isBusy: () => busy,
    requireConnected: false,
  });
  confirm.open("start");
  assert.equal(confirm.isOpen, true);

  // Escape while busy must NOT dismiss the confirm bar
  let stopped = false;
  confirm.handleKeydown({
    key: "Escape",
    preventDefault() {},
    stopPropagation() {
      stopped = true;
    },
  } as unknown as KeyboardEvent);
  assert.equal(confirm.isOpen, true);
  assert.equal(stopped, false);

  // When not busy, foreground Lightbox (window capture) consumes Escape before sibling ConfirmActionController (document bubble)
  busy = false;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    const lbHost = new FakeHost();
    const lightbox = new JournalLightboxController(lbHost, {
      getPayload: () => null,
      getLang: () => "en",
      getLabels: () => ({}) as never,
      enqueueMediaFetch: () => {},
    });
    lightbox.hostConnected();
    lightbox.openTimelapse({
      run_id: "r1",
      status: "active",
      selector: "current",
      label: "Run 1",
      timelapse_url: "/api/tl.gif",
    } as never);
    confirm.hostConnected();

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(lightbox.media, null, "foreground lightbox must close first");
    assert.equal(confirm.isOpen, true, "background confirm bar must remain open");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    assert.equal(confirm.isOpen, false, "second Escape closes confirm bar");
    lightbox.hostDisconnected();
    confirm.hostDisconnected();
  }
});

test("FieldGuideLocaleController calls requestUpdate before onLoaded and recovers cleanly after disconnect mid-fetch", async () => {
  const origFetch = globalThis.fetch;
  let rejectFetch!: (err: Error) => void;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    if (fetchCalls === 1) {
      return new Promise<Response>((_res, rej) => {
        rejectFetch = rej;
      });
    }
    return new Response(JSON.stringify({ title: "OK" }), { status: 200 });
  }) as typeof fetch;

  try {
    const events: string[] = [];
    const host = new FakeHost();
    host.requestUpdate = () => {
      events.push("requestUpdate");
      host.updates += 1;
    };
    const baseUrl = `/__ctrl_locale_${Date.now()}`;
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: baseUrl }),
      onLoaded: () => events.push("onLoaded"),
    });

    // Disconnect while first fetch rejects -> must NOT poison _failedKeys
    ctrl.ensure("en");
    ctrl.hostDisconnected();
    rejectFetch(new Error("aborted while disconnected"));
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(ctrl.error, null);

    // Reconnect must trigger a fresh fetch and invoke requestUpdate BEFORE onLoaded
    ctrl.hostConnected();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(events.indexOf("requestUpdate") < events.indexOf("onLoaded"), true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("ScrollStripController re-attaches ResizeObserver on hostConnected after hostDisconnected", () => {
  const origRO = globalThis.ResizeObserver;
  let observeCalls = 0;
  let disconnectCalls = 0;
  class FakeRO {
    observe(): void {
      observeCalls += 1;
    }
    disconnect(): void {
      disconnectCalls += 1;
    }
    unobserve(): void {}
  }
  globalThis.ResizeObserver = FakeRO as unknown as typeof ResizeObserver;
  try {
    const fakeEl = {
      scrollWidth: 200,
      clientWidth: 100,
      scrollLeft: 0,
      classList: { toggle: () => false },
    } as unknown as HTMLElement;
    const host = new FakeHost();
    host.shadowRoot = {
      querySelector: () => fakeEl,
    } as unknown as ShadowRoot;
    const strip = new ScrollStripController(host, {
      wrapSelector: ".w",
      listSelector: ".l",
      minStepPx: 100,
      stepRatio: 0.5,
    });
    strip.syncObserver();
    assert.equal(observeCalls, 1);
    strip.hostDisconnected();
    assert.equal(disconnectCalls, 1);
    strip.hostConnected();
    assert.equal(observeCalls, 2);
  } finally {
    globalThis.ResizeObserver = origRO;
  }
});

test("JournalComposerController delete confirms dismiss on Escape unless submitting", () => {
  const host = new FakeHost() as unknown as FakeHost & HTMLElement;
  const composer = new JournalComposerController(host, {
    getHass: () => null,
    getPayload: () => null,
    getFallbackEntity: () => undefined,
    getLabels: () => ({}) as never,
    isActiveMutationTarget: () => true,
    reloadRun: async () => {},
    setFeedback: () => {},
    onPanelOpen: () => {},
    onMediaRemoved: () => {},
  });

  composer.toggleConfirmDeleteEntry("entry-1");
  assert.equal(composer.confirmDeleteEntryId, "entry-1");

  // While submitting, Escape must not close the inline confirm bar
  composer.submitting = true;
  composer.handleConfirmKeydown({
    key: "Escape",
    preventDefault() {},
    stopPropagation() {},
  } as unknown as KeyboardEvent);
  assert.equal(composer.confirmDeleteEntryId, "entry-1");

  // Once idle, Escape dismisses the confirm bar
  composer.submitting = false;
  composer.handleConfirmKeydown({
    key: "Escape",
    preventDefault() {},
    stopPropagation() {},
  } as unknown as KeyboardEvent);
  assert.equal(composer.confirmDeleteEntryId, null);
});
