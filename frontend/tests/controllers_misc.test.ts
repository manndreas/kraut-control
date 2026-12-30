import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { afterEach, test, vi } from "vitest";

import { FieldGuideLocaleController } from "../src/cards/field_guide/locale_controller.ts";
import { ScrollStripController } from "../src/cards/field_guide/scroll_strip_controller.ts";
import { JournalComposerController } from "../src/cards/journal/composer_controller.ts";
import { JournalLightboxController } from "../src/cards/journal/lightbox_controller.ts";
import { callHaService } from "../src/cards/shared.ts";
import { ConfirmActionController } from "../src/controllers/confirm_action.ts";
import { IntervalController, MAX_INTERVAL_MS } from "../src/controllers/interval.ts";
import { MediaLightboxController } from "../src/controllers/media_lightbox.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import { JOURNAL_CARD_I18N } from "../src/generated/i18n/journal_card.ts";
import type { HassConnection, HassConnectionEvent, HomeAssistant } from "../src/types.ts";
import { createMockHass, settle } from "./dom_helper.ts";
import {
  makeJournalMediaItem,
  makeJournalPayload,
  makeJournalRunSummary,
  makeJournalSnapshotItem,
  makeJournalTimelineItem,
} from "./fixtures/payloads.ts";

class FakeHost extends EventTarget implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) {
      this.controllers.splice(idx, 1);
    }
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }

  disconnectAll(): void {
    this.isConnected = false;
    for (const ctrl of [...this.controllers]) {
      ctrl.hostDisconnected?.();
    }
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason: unknown) => void) | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveFn?.(value);
    },
    reject: (reason: unknown) => {
      rejectFn?.(reason);
    },
  };
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve();
  }
}

const noopWS: HomeAssistant["callWS"] = async <T = unknown>(): Promise<T> => ({}) as T;

const trackedHosts: FakeHost[] = [];
const propertyRestores: Array<() => void> = [];
let localeBaseSeq = 0;

function createHost(): FakeHost {
  const host = new FakeHost();
  trackedHosts.push(host);
  return host;
}

function nextLocaleBaseUrl(): string {
  localeBaseSeq += 1;
  return `/__ctrl_locale_${localeBaseSeq}`;
}

function overrideProperty(target: object, key: PropertyKey, descriptor: PropertyDescriptor): void {
  const original = Object.getOwnPropertyDescriptor(target, key);
  Object.defineProperty(target, key, { configurable: true, ...descriptor });
  propertyRestores.push(() => {
    if (original) {
      Object.defineProperty(target, key, original);
    } else {
      Reflect.deleteProperty(target, key);
    }
  });
}

afterEach(() => {
  while (trackedHosts.length > 0) {
    const host = trackedHosts.pop();
    host?.disconnectAll();
  }
  while (propertyRestores.length > 0) {
    const restore = propertyRestores.pop();
    restore?.();
  }
});

test("IntervalController updates callbacks in place without resetting phase, clamps max periods, guards disconnects, and swallows async rejections", async () => {
  vi.useFakeTimers();
  const host = createHost();
  const timer = new IntervalController(host);
  let ticks = 0;

  assert.equal(timer.running, false);
  assert.equal(timer.intervalMs, 0);

  timer.ensure(() => {
    ticks += 1;
  }, 1000);
  assert.equal(timer.running, true);
  assert.equal(timer.intervalMs, 1000);

  // Advance partway through the period and update callback at the same ms:
  // phase must be preserved so the new callback fires at t=1000ms, not t=1600ms.
  vi.advanceTimersByTime(600);
  timer.ensure(() => {
    ticks += 100;
  }, 1000);
  vi.advanceTimersByTime(400);
  assert.equal(ticks, 100);
  vi.advanceTimersByTime(1000);
  assert.equal(ticks, 200);

  // Period change replaces the handle cleanly
  timer.ensure(() => {
    ticks += 10;
  }, 500);
  assert.equal(timer.intervalMs, 500);
  vi.advanceTimersByTime(1000);
  assert.equal(ticks, 220);

  // Periods above the 32-bit timer ceiling clamp to MAX_INTERVAL_MS
  timer.ensure(() => {
    ticks += 1;
  }, MAX_INTERVAL_MS + 50_000);
  assert.equal(timer.running, true);
  assert.equal(timer.intervalMs, MAX_INTERVAL_MS);

  // Non-positive or non-finite periods stop the active timer cleanly
  for (const invalidMs of [0, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
    timer.ensure(() => {
      ticks += 1;
    }, 500);
    assert.equal(timer.running, true);
    timer.ensure(() => {
      ticks += 1;
    }, invalidMs);
    assert.equal(timer.running, false);
    assert.equal(timer.intervalMs, 0);
  }

  // Rejected async tick callbacks are swallowed and keep the timer alive
  let asyncTicks = 0;
  timer.ensure(async () => {
    asyncTicks += 1;
    throw new Error("transient tick error");
  }, 250);
  vi.advanceTimersByTime(500);
  await flushMicrotasks();
  assert.equal(asyncTicks, 2);
  assert.equal(timer.running, true);

  // Disconnecting stops the timer and refuses new schedules until reconnected
  timer.hostDisconnected();
  assert.equal(timer.running, false);
  assert.equal(timer.intervalMs, 0);
  timer.ensure(() => {
    ticks += 5;
  }, 500);
  assert.equal(timer.running, false);
  vi.advanceTimersByTime(5000);
  assert.equal(ticks, 220);

  // Reconnecting allows scheduling again; becoming disconnected mid-tick auto-stops
  timer.hostConnected();
  timer.ensure(() => {
    ticks += 7;
  }, 500);
  assert.equal(timer.running, true);
  host.isConnected = false;
  vi.advanceTimersByTime(500);
  assert.equal(ticks, 220);
  assert.equal(timer.running, false);
  timer.stop();
});

test("IntervalController pauses while hidden or visibilityState is hidden, updates visibility options at same ms, and detaches on stop", () => {
  vi.useFakeTimers();
  let hidden = true;
  let visibilityState: DocumentVisibilityState = "hidden";
  overrideProperty(document, "hidden", { get: () => hidden });
  overrideProperty(document, "visibilityState", { get: () => visibilityState });

  const host = createHost();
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

  // visibilityState === "hidden" alone also pauses ticks even if document.hidden is false
  hidden = false;
  vi.advanceTimersByTime(1000);
  assert.equal(ticks, 0);
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes, 0);

  // Waking the tab invokes onVisible immediately and resumes periodic ticks
  visibilityState = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes, 1);
  vi.advanceTimersByTime(2000);
  assert.equal(ticks, 2);

  // Omitting options at the same ms refreshes callback, clears pauseWhenHidden, and detaches visibility listener
  timer.ensure(() => {
    ticks += 10;
  }, 1000);
  hidden = true;
  visibilityState = "hidden";
  vi.advanceTimersByTime(1000);
  assert.equal(ticks, 12);
  hidden = false;
  visibilityState = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes, 1);

  // Re-attaching onVisible at same ms fires on visible and detaches cleanly on disconnect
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

  // Host becoming disconnected before visibilitychange auto-stops without firing onVisible
  host.isConnected = false;
  document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(resumes2, 1);
  assert.equal(timer.running, false);
});

test("ConfirmActionController attaches document Escape listener only while open and connected and guards modifiers", () => {
  const host = createHost();
  let cancels = 0;
  const ctrl = new ConfirmActionController<string>(host, {
    onCancel: () => {
      cancels += 1;
    },
  });
  const press = (key: string, init: KeyboardEventInit = {}): KeyboardEvent => {
    const ev = new KeyboardEvent("keydown", { key, cancelable: true, bubbles: true, ...init });
    document.dispatchEvent(ev);
    return ev;
  };

  // Closed -> Escape is ignored
  assert.equal(press("Escape").defaultPrevented, false);
  assert.equal(cancels, 0);

  // Open while connected -> ignores Enter, modified Escape, and already-prevented Escape
  ctrl.open("a");
  assert.equal(press("Enter").defaultPrevented, false);
  assert.equal(press("Escape", { ctrlKey: true }).defaultPrevented, false);
  assert.equal(press("Escape", { altKey: true }).defaultPrevented, false);
  assert.equal(press("Escape", { metaKey: true }).defaultPrevented, false);
  assert.equal(press("Escape", { isComposing: true }).defaultPrevented, false);
  const prePrevented = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
    bubbles: true,
  });
  prePrevented.preventDefault();
  document.dispatchEvent(prePrevented);
  assert.equal(cancels, 0);
  assert.equal(ctrl.isOpen, true);

  // Plain Escape cancels and prevents default
  assert.equal(press("Escape").defaultPrevented, true);
  assert.equal(cancels, 1);
  assert.equal(ctrl.isOpen, false);

  // Closed again -> subsequent Escape is ignored
  assert.equal(press("Escape").defaultPrevented, false);
  assert.equal(cancels, 1);

  // Disconnected host does not attach document listener when requireConnected defaults to true
  host.isConnected = false;
  ctrl.open("b");
  assert.equal(press("Escape").defaultPrevented, false);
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
  assert.equal(press("Escape").defaultPrevented, true);
  assert.equal(cancels, 2);
  loose.open("d");
  loose.hostDisconnected();
  assert.equal(press("Escape").defaultPrevented, false);
  assert.equal(cancels, 2);
  loose.hostConnected();
  assert.equal(press("Escape").defaultPrevented, true);
  assert.equal(cancels, 3);
  assert.equal(loose.isOpen, false);
});

test("ConfirmActionController manages toggle, custom equality, action switching, busy guards, cancel throw safety, reconcile, and focus return", async () => {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const primaryBtn = document.createElement("button");
  primaryBtn.setAttribute("data-primary", "1");
  const fallbackBtn = document.createElement("button");
  fallbackBtn.setAttribute("data-fallback", "1");
  const cancelBtn = document.createElement("button");
  cancelBtn.setAttribute("data-cancel", "1");
  const cancelBtn2 = document.createElement("button");
  cancelBtn2.setAttribute("data-cancel", "2");
  shadow.append(primaryBtn, fallbackBtn, cancelBtn, cancelBtn2);
  document.body.appendChild(container);

  const host = createHost();
  host.shadowRoot = shadow;
  const focused: string[] = [];
  primaryBtn.focus = () => {
    focused.push("primary");
  };
  fallbackBtn.focus = () => {
    focused.push("fallback");
  };
  cancelBtn.focus = () => {
    focused.push("cancel-1");
  };
  cancelBtn2.focus = () => {
    focused.push("cancel-2");
  };

  let busy = false;
  let cancelCalls = 0;
  let throwOnCancel = false;
  const closed: string[] = [];
  const ctrl = new ConfirmActionController<{ id: string }>(host, {
    isEqual: (a, b) => a.id === b.id,
    restoreFocusOnToggle: true,
    isBusy: () => busy,
    onCancel: () => {
      cancelCalls += 1;
      if (throwOnCancel) {
        throw new Error("cancel hook error");
      }
    },
    onClose: (prev) => {
      closed.push(prev.id);
    },
  });

  assert.equal(ctrl.isOpen, false);
  assert.equal(ctrl.pending, null);
  assert.equal(ctrl.is({ id: "a" }), false);

  // Open focuses Cancel button
  assert.equal(
    ctrl.open(
      { id: "a" },
      {
        open: '[data-cancel="1"]',
        returnPrimary: '[data-primary="1"]',
        returnFallback: '[data-fallback="1"]',
      },
    ),
    true,
  );
  assert.equal(ctrl.isOpen, true);
  assert.equal(ctrl.is({ id: "a" }), true);
  await flushMicrotasks();
  assert.deepEqual(focused, ["cancel-1"]);

  // Busy blocks both toggle-close and cancel()
  busy = true;
  assert.equal(ctrl.open({ id: "a" }), true);
  ctrl.cancel();
  assert.equal(ctrl.isOpen, true);
  assert.equal(cancelCalls, 0);
  busy = false;

  // Toggle same action closes and restores primary focus
  assert.equal(ctrl.open({ id: "a" }), false);
  assert.equal(ctrl.isOpen, false);
  assert.deepEqual(closed, ["a"]);
  await flushMicrotasks();
  assert.deepEqual(focused, ["cancel-1", "primary"]);

  // Switching directly from one pending action to another fires onClose for previous
  // and supersedes the previous queued focus callback
  ctrl.open({ id: "x" }, { open: '[data-cancel="1"]' });
  ctrl.open({ id: "y" }, { open: '[data-cancel="2"]', returnFallback: '[data-fallback="1"]' });
  assert.deepEqual(closed, ["a", "x"]);
  await flushMicrotasks();
  assert.deepEqual(focused, ["cancel-1", "primary", "cancel-2"]);
  ctrl.close(false);

  // Disabled primary -> fallback focus used on Escape via handleKeydown
  primaryBtn.disabled = true;
  ctrl.open(
    { id: "b" },
    {
      returnPrimary: '[data-primary="1"]',
      returnFallback: '[data-fallback="1"]',
    },
  );
  const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true, bubbles: true });
  ctrl.handleKeydown(enterEv);
  assert.equal(enterEv.defaultPrevented, false);
  assert.equal(ctrl.isOpen, true);

  const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
  ctrl.handleKeydown(escEv);
  assert.equal(escEv.defaultPrevented, true);
  assert.equal(ctrl.isOpen, false);
  assert.equal(cancelCalls, 1);
  await flushMicrotasks();
  assert.deepEqual(focused, ["cancel-1", "primary", "cancel-2", "fallback"]);

  // onCancel throwing still closes the bar via finally
  ctrl.open({ id: "err" }, { returnFallback: '[data-fallback="1"]' });
  throwOnCancel = true;
  assert.throws(() => ctrl.cancel(), /cancel hook error/);
  throwOnCancel = false;
  assert.equal(ctrl.isOpen, false);
  assert.equal(closed.at(-1), "err");
  await flushMicrotasks();
  assert.equal(focused.at(-1), "fallback");

  // Reconcile closes silently without restoring focus
  const focusCountBeforeReconcile = focused.length;
  ctrl.open({ id: "c" }, { returnFallback: '[data-fallback="1"]' });
  ctrl.reconcile((p) => p.id === "c");
  assert.equal(ctrl.isOpen, true);
  ctrl.reconcile(() => false);
  assert.equal(ctrl.isOpen, false);
  await flushMicrotasks();
  assert.equal(focused.length, focusCountBeforeReconcile);

  // Disconnect invalidates queued post-render focus callbacks
  ctrl.open({ id: "d" }, { open: '[data-cancel="1"]' });
  ctrl.hostDisconnected();
  await flushMicrotasks();
  assert.equal(focused.length, focusCountBeforeReconcile);
});

test("MediaLightboxController manages keyboard navigation, Tab/Shift+Tab focus trap, Escape interception, focus restore, and disconnect sequencing", async () => {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const triggerBtn = document.createElement("button");
  const disabledFallbackBtn = document.createElement("button");
  disabledFallbackBtn.setAttribute("data-lb-fallback", "1");
  disabledFallbackBtn.disabled = true;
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
  shadow.append(triggerBtn, disabledFallbackBtn, fallbackBtn, dialog);
  document.body.appendChild(container);

  const host = createHost();
  host.shadowRoot = shadow;
  let activeEl: Element | null = null;
  overrideProperty(shadow, "activeElement", { get: () => activeEl });

  const focused: string[] = [];
  triggerBtn.focus = () => {
    activeEl = triggerBtn;
    focused.push("trigger");
  };
  disabledFallbackBtn.focus = () => {
    activeEl = disabledFallbackBtn;
    focused.push("disabled-fallback");
  };
  fallbackBtn.focus = () => {
    activeEl = fallbackBtn;
    focused.push("fallback");
  };
  closeBtn.focus = () => {
    activeEl = closeBtn;
    focused.push("close");
  };
  extraBtn.focus = () => {
    activeEl = extraBtn;
    focused.push("extra");
  };
  noteInput.focus = () => {
    activeEl = noteInput;
    focused.push("note");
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

  // Closed state ignores keyboard events and no-ops update()
  assert.equal(lb.isOpen, false);
  assert.equal(lb.media, null);
  const updatesBeforeClosedUpdate = host.updates;
  lb.update({ id: 99, canStep: true });
  assert.equal(lb.isOpen, false);
  assert.equal(host.updates, updatesBeforeClosedUpdate);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(closedCount, 0);

  // Open captures trigger and focuses close button after updateComplete
  triggerBtn.focus();
  focused.length = 0;
  lb.open({ id: 1, canStep: true });
  assert.equal(lb.isOpen, true);
  assert.deepEqual(lb.media, { id: 1, canStep: true });
  await flushMicrotasks();
  assert.deepEqual(focused, ["close"]);

  // Opening while already open updates media without moving focus
  lb.open({ id: 2, canStep: true });
  await flushMicrotasks();
  assert.deepEqual(lb.media, { id: 2, canStep: true });
  assert.deepEqual(focused, ["close"]);

  // In-place update and focusWhileOpen
  lb.update({ id: 3, canStep: true });
  lb.focusWhileOpen('[data-lb-extra="true"]');
  await flushMicrotasks();
  assert.deepEqual(focused, ["close", "extra"]);

  // Arrow navigation works when not in input/modifier and canStep is true
  activeEl = closeBtn;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true, bubbles: true }),
  );
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", shiftKey: true, bubbles: true }),
  );
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true }),
  );
  assert.deepEqual(steps, [-1, 1]);

  // Typing inside an input suppresses Arrow stepping
  activeEl = noteInput;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
  assert.deepEqual(steps, [-1, 1]);

  // Tab on last focusable wraps to first focusable (closeBtn); Shift+Tab on first wraps to last (noteInput)
  activeEl = noteInput;
  const tabEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true, bubbles: true });
  window.dispatchEvent(tabEv);
  assert.equal(tabEv.defaultPrevented, true);
  assert.equal(focused.at(-1), "close");

  activeEl = closeBtn;
  const shiftTabEv = new KeyboardEvent("keydown", {
    key: "Tab",
    shiftKey: true,
    cancelable: true,
    bubbles: true,
  });
  window.dispatchEvent(shiftTabEv);
  assert.equal(shiftTabEv.defaultPrevented, true);
  assert.equal(focused.at(-1), "note");

  // canStep false ignores arrows
  activeEl = closeBtn;
  lb.update({ id: 4, canStep: false });
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  assert.deepEqual(steps, [-1, 1]);

  // First Escape is intercepted by onEscape -> stays open; second Escape closes & restores trigger
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(lb.isOpen, true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(lb.isOpen, false);
  assert.equal(closedCount, 1);
  await flushMicrotasks();
  assert.equal(focused.at(-1), "trigger");

  // Detached trigger skips disabled fallback candidate and focuses the enabled fallback
  const focusLenBeforeDetached = focused.length;
  activeEl = triggerBtn;
  lb.open({ id: 5, canStep: false });
  triggerBtn.remove();
  lb.close(true);
  await flushMicrotasks();
  // Synchronous close(true) cancels the queued open focus onto "close"
  assert.deepEqual(focused.slice(focusLenBeforeDetached), ["fallback"]);

  // reset() after close(true) cancels a still-pending focus restoration
  const focusCountBeforeCancelRestore = focused.length;
  lb.open({ id: 6, canStep: false });
  lb.close(true);
  lb.reset();
  await flushMicrotasks();
  assert.equal(lb.isOpen, false);
  assert.equal(focused.length, focusCountBeforeCancelRestore);

  // hostDisconnected detaches window key listener; hostConnected re-attaches while open
  lb.open({ id: 7, canStep: true });
  await flushMicrotasks();
  lb.hostDisconnected();
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  assert.deepEqual(steps, [-1, 1]);
  lb.hostConnected();
  activeEl = closeBtn;
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
  assert.deepEqual(steps, [-1, 1, 1]);
});

test("WidgetDataController tracks exact server clock offset, retry recovery, and disconnect loading reset", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));

  const host = createHost();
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
  await flushMicrotasks();
  assert.equal(widget.data?.ok, true);
  assert.equal(widget.loading, false);
  assert.equal(widget.error, null);
  assert.equal(widget.clockOffsetMs, 5_000);
  assert.equal(widget.serverNowMs(1_000), 6_000);

  // Error via refresh sets error & exact 30s retryAfterMs, then retry recovers
  shouldFail = true;
  await widget.refresh();
  assert.equal(widget.error, "boom");
  assert.equal(widget.retryAfterMs, Date.now() + 30_000);

  shouldFail = false;
  widget.retry();
  await flushMicrotasks();
  assert.equal(widget.error, null);
  assert.equal(widget.retryAfterMs, 0);

  // Disconnect mid-flight clears loading/isInFlight and drops late responses
  const pendingHost = createHost();
  const deferred = createDeferred<{ ok: boolean }>();
  const pendingWidget = new WidgetDataController<{ ok: boolean }>(pendingHost, {
    subscribeType: "kraut_control/sub_pending",
    fallbackType: "kraut_control/get_pending",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => "p",
  });
  const pendingHass = createMockHass({
    callWS: () => deferred.promise,
  }).hass;

  pendingWidget.setHass(pendingHass);
  assert.equal(pendingWidget.loading, true);
  assert.equal(pendingWidget.isInFlight, true);

  pendingWidget.hostDisconnected();
  assert.equal(pendingWidget.loading, false);
  assert.equal(pendingWidget.isInFlight, false);

  deferred.resolve({ ok: true });
  await flushMicrotasks();
  assert.equal(pendingWidget.data, null);

  pendingWidget.hostConnected();
  pendingWidget.setHass(null);
  assert.equal(pendingWidget.hass, null);
});

test("WidgetDataController skips watch-key scans while subscribed, hydrates static labels, and recovers during error backoff on language switch, reconnect, or ready event", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));

  const host = createHost();
  let watchCalls = 0;
  let subCalls = 0;
  const stream: {
    push?: (ev: { value?: number; labels?: Record<string, string> }) => void;
  } = {};
  const widget = new WidgetDataController<{
    value?: number;
    labels?: Record<string, string>;
  }>(host, {
    subscribeType: "kraut_control/sub_test",
    fallbackType: "kraut_control/get_test",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => {
      watchCalls += 1;
      return `w-${watchCalls}`;
    },
  });

  const conn1: HassConnection = {
    subscribeMessage: async <T>(cb: (ev: T) => void) => {
      subCalls += 1;
      stream.push = cb as (ev: { value?: number; labels?: Record<string, string> }) => void;
      cb({ value: 1, labels: { title: "Grow" } } as T);
      return () => {};
    },
  };
  widget.setHass({ connection: conn1, callWS: noopWS, states: {} });
  await flushMicrotasks();
  assert.equal(subCalls, 1);
  assert.equal(widget.isSubscribed, true);
  assert.deepEqual(widget.data, { value: 1, labels: { title: "Grow" } });

  // Subsequent push frames pass through verbatim without mutating fields
  assert.ok(stream.push);
  stream.push({ value: 2 });
  assert.deepEqual(widget.data, { value: 2 });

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

  // During 30s error backoff: same connection + same params stay throttled,
  // while language switch, new connection, or connection "ready" event recover immediately
  const failHost = createHost();
  let failLang = "en";
  let wsAttempts = 0;
  let shouldFailWs = true;
  const wsLanguages: string[] = [];
  const readyListeners = new Set<() => void>();
  const failWidget = new WidgetDataController<{ v: number }>(failHost, {
    subscribeType: "kraut_control/sub_fail",
    fallbackType: "kraut_control/get_fail",
    getParams: () => ({ language: failLang }),
    getWatchKey: () => "k",
  });
  const deadConn: HassConnection = {
    subscribeMessage: async () => {
      throw new Error("offline");
    },
    addEventListener: (eventType: HassConnectionEvent, cb: () => void) => {
      if (eventType === "ready") readyListeners.add(cb);
    },
    removeEventListener: (eventType: HassConnectionEvent, cb: () => void) => {
      if (eventType === "ready") readyListeners.delete(cb);
    },
  };
  const makeFailHass = (connection: HassConnection): HomeAssistant => ({
    connection,
    callWS: async <T>(msg: Record<string, unknown>): Promise<T> => {
      wsAttempts += 1;
      wsLanguages.push(String(msg.language ?? ""));
      if (shouldFailWs) throw new Error("boom");
      return { v: wsAttempts } as T;
    },
  });

  failWidget.setHass(makeFailHass(deadConn));
  await flushMicrotasks();
  assert.equal(failWidget.error, "boom");
  assert.equal(wsAttempts, 1);
  assert.equal(readyListeners.size, 1);

  // Same connection + same language stays throttled during 30s backoff
  failWidget.setHass(makeFailHass(deadConn));
  await flushMicrotasks();
  assert.equal(wsAttempts, 1);

  // Language switch breaks error backoff immediately even on the same connection
  failLang = "de";
  failWidget.setHass(makeFailHass(deadConn));
  await flushMicrotasks();
  assert.equal(wsAttempts, 2);
  assert.deepEqual(wsLanguages, ["en", "de"]);
  assert.equal(failWidget.error, "boom");

  // Connection "ready" event breaks backoff immediately without swapping connection object
  shouldFailWs = false;
  for (const cb of [...readyListeners]) {
    cb();
  }
  await flushMicrotasks();
  assert.equal(wsAttempts, 3);
  assert.equal(failWidget.error, null);
  assert.deepEqual(failWidget.data, { v: 3 });

  // Disconnect removes the "ready" listener cleanly
  failWidget.hostDisconnected();
  assert.equal(readyListeners.size, 0);

  // Reconnect with a fresh connection while in error backoff subscribes immediately
  const reconnectHost = createHost();
  const reconnectWidget = new WidgetDataController<{ v: number }>(reconnectHost, {
    subscribeType: "kraut_control/sub_reconnect",
    fallbackType: "kraut_control/get_reconnect",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => "r",
  });
  shouldFailWs = true;
  reconnectWidget.setHass(makeFailHass(deadConn));
  await flushMicrotasks();
  assert.equal(reconnectWidget.error, "boom");

  const freshConn: HassConnection = {
    subscribeMessage: async <T>(cb: (ev: T) => void) => {
      cb({ v: 99 } as T);
      return () => {};
    },
  };
  reconnectWidget.setHass({ connection: freshConn, callWS: noopWS, states: {} });
  await flushMicrotasks();
  assert.equal(reconnectWidget.error, null);
  assert.equal(reconnectWidget.isSubscribed, true);
  assert.deepEqual(reconnectWidget.data, { v: 99 });
});

test("WidgetDataController deduplicates boundary refreshes, isolates resetForConfig streams, and ignores stale out-of-order refreshes", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));

  const host = createHost();
  const firstRefresh = createDeferred<{ v: number }>();
  const secondRefresh = createDeferred<{ v: number }>();
  let callIndex = 0;

  const widget = new WidgetDataController<{ v: number; server_now_utc?: string }>(host, {
    subscribeType: "kraut_control/sub_race",
    fallbackType: "kraut_control/get_race",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => "race",
  });

  const { hass, wsCalls } = createMockHass({
    callWS: () => {
      callIndex += 1;
      if (callIndex === 1) {
        return { v: 1, server_now_utc: new Date(Date.now() + 2_000).toISOString() };
      }
      if (callIndex === 2) return firstRefresh.promise;
      if (callIndex === 3) return secondRefresh.promise;
      return { v: callIndex };
    },
  });

  widget.setHass(hass);
  await flushMicrotasks();
  assert.equal(widget.data?.v, 1);
  assert.equal(widget.clockOffsetMs, 2_000);

  // Overlapping refresh() calls serialize cleanly so the trailing refresh always wins
  const p1 = widget.refresh();
  const p2 = widget.refresh();
  assert.equal(p1, p2);
  assert.equal(callIndex, 2);
  firstRefresh.resolve({ v: 10 });
  await flushMicrotasks();
  assert.equal(callIndex, 3);
  assert.equal(widget.data?.v, 10);
  secondRefresh.resolve({ v: 20 });
  await p2;
  assert.equal(widget.data?.v, 20);

  // Boundary refresh deduplicates same key within cooldown and dispatches after cooldown or key change
  const callsBeforeBoundary = wsCalls.length;
  assert.equal(widget.refreshIfBoundaryExpired("hold:1", 60_000, Date.now()), true);
  assert.equal(widget.refreshIfBoundaryExpired("hold:1", 60_000, Date.now() + 30_000), false);
  await flushMicrotasks();
  assert.equal(widget.refreshIfBoundaryExpired("hold:2", 60_000, Date.now() + 30_000), true);
  await flushMicrotasks();
  assert.equal(widget.refreshIfBoundaryExpired("hold:2", 60_000, Date.now() + 90_000), true);
  await flushMicrotasks();
  assert.equal(wsCalls.length, callsBeforeBoundary + 3);

  // resetForConfig(true) unsubscribes old stream so late pushes cannot leak into cleared data
  const oldStream: { push?: (ev: { v: number }) => void } = {};
  let unsubscribed = false;
  const subHost = createHost();
  const subWidget = new WidgetDataController<{ v: number }>(subHost, {
    subscribeType: "kraut_control/sub_cfg",
    fallbackType: "kraut_control/get_cfg",
    getParams: () => ({ language: "en" }),
    getWatchKey: () => "cfg",
  });
  subWidget.setHass({
    connection: {
      subscribeMessage: async <T>(cb: (ev: T) => void) => {
        oldStream.push = cb as (ev: { v: number }) => void;
        cb({ v: 5 } as T);
        return () => {
          unsubscribed = true;
        };
      },
    },
    callWS: noopWS,
  });
  await flushMicrotasks();
  assert.equal(subWidget.data?.v, 5);

  subWidget.resetForConfig(true, false, { resync: false });
  assert.equal(unsubscribed, true);
  assert.equal(subWidget.data, null);
  assert.equal(subWidget.clockOffsetMs, 0);
  assert.ok(oldStream.push);
  oldStream.push({ v: 999 });
  assert.equal(subWidget.data, null);
});

test("callHaService prefers callService (with or without target), falls back to callWS, and localizes unavailable-transport errors", async () => {
  const serviceCalls: Array<{ argsLen: number; args: unknown[] }> = [];
  const wsCalls: Array<Record<string, unknown>> = [];

  const hassWithService: HomeAssistant = {
    states: {},
    callWS: noopWS,
    callService: async (...args) => {
      serviceCalls.push({ argsLen: args.length, args });
    },
  };

  await callHaService(
    hassWithService,
    "kraut_control",
    "finish_run",
    { next_phase: "drying" },
    { entity_id: "sensor.x" },
  );
  await callHaService(hassWithService, "button", "press", { entity_id: "button.resume" });

  assert.equal(serviceCalls.length, 2);
  assert.deepEqual(serviceCalls[0], {
    argsLen: 4,
    args: ["kraut_control", "finish_run", { next_phase: "drying" }, { entity_id: "sensor.x" }],
  });
  assert.deepEqual(serviceCalls[1], {
    argsLen: 3,
    args: ["button", "press", { entity_id: "button.resume" }],
  });

  const hassWsOnly: HomeAssistant = {
    states: {},
    callWS: async <T>(msg: Record<string, unknown>) => {
      wsCalls.push(msg);
      return {} as T;
    },
  };

  await callHaService(hassWsOnly, "button", "press", { entity_id: "button.resume" });
  assert.deepEqual(wsCalls[0], {
    type: "call_service",
    domain: "button",
    service: "press",
    service_data: { entity_id: "button.resume" },
  });

  await callHaService(
    hassWsOnly,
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

  // Rejects explicitly with localized message when neither callService nor callWS is present
  await assert.rejects(
    () =>
      callHaService({ states: {}, language: "en" } as unknown as HomeAssistant, "button", "press", {
        entity_id: "button.x",
      }),
    /service transport unavailable/,
  );
  await assert.rejects(
    () =>
      callHaService({ states: {}, language: "de" } as unknown as HomeAssistant, "button", "press", {
        entity_id: "button.x",
      }),
    /Diensttransport nicht verfügbar/,
  );
});

test("ConfirmActionController blocks Escape while busy and yields Escape priority to foreground JournalLightboxController and its inner delete confirm", () => {
  const host = createHost();
  let busy = true;
  const confirm = new ConfirmActionController<"start">(host, {
    isBusy: () => busy,
    requireConnected: false,
  });
  confirm.open("start");
  assert.equal(confirm.isOpen, true);

  // Escape while busy must NOT dismiss the confirm bar or prevent default
  const busyEsc = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, bubbles: true });
  confirm.handleKeydown(busyEsc);
  assert.equal(confirm.isOpen, true);
  assert.equal(busyEsc.defaultPrevented, false);

  // When not busy, foreground Lightbox (window capture) consumes Escape before sibling ConfirmActionController (document bubble)
  busy = false;
  const snap = makeJournalSnapshotItem({
    entry_id: "e1",
    file_path: "snapshots/main_tent/run_002/day010.jpg",
    image_url: "/api/snap1.jpg",
  });
  const payload = makeJournalPayload({
    selected_run: makeJournalRunSummary({
      run_id: "r1",
      status: "active",
      selector: "current",
      timelapse_url: "/api/tl.gif",
    }),
    snapshots: [snap],
  });
  const lbHost = createHost();
  const lightbox = new JournalLightboxController(lbHost, {
    getPayload: () => payload,
    getLang: () => "en",
    getLabels: () => JOURNAL_CARD_I18N.en,
    enqueueMediaFetch: () => {},
  });
  lightbox.hostConnected();
  lightbox.openSnapshot(0);
  lightbox.toggleConfirmDelete();
  assert.equal(lightbox.confirmDelete, true);
  confirm.hostConnected();

  // 1st Escape dismisses inner lightbox delete confirmation first
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(lightbox.confirmDelete, false, "inner lightbox delete confirm closes first");
  assert.notEqual(lightbox.media, null, "lightbox stays open after inner confirm closes");
  assert.equal(confirm.isOpen, true, "background confirm bar stays open");

  // 2nd Escape closes foreground lightbox while background confirm bar remains open
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(lightbox.media, null, "foreground lightbox closes second");
  assert.equal(confirm.isOpen, true, "background confirm bar remains open");

  // 3rd Escape closes background confirm bar
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(confirm.isOpen, false, "third Escape closes confirm bar");
});

test("JournalLightboxController skips unopenable snapshots on step and reconciles index shifts, dirty notes, and deletions", () => {
  const snap0 = makeJournalSnapshotItem({
    entry_id: "e0",
    file_path: "snapshots/a.jpg",
    image_url: "/api/a.jpg",
    note: "Initial",
  });
  const snapMissingUrl = makeJournalSnapshotItem({
    entry_id: "e1",
    file_path: "snapshots/missing.jpg",
    image_url: "",
  });
  const snap2 = makeJournalSnapshotItem({
    entry_id: "e2",
    file_path: "snapshots/c.jpg",
    image_url: "/api/c.jpg",
    note: "Third",
  });
  let currentPayload = makeJournalPayload({
    snapshots: [snap0, snapMissingUrl, snap2],
    timeline: [
      makeJournalTimelineItem({
        entry_id: "e0",
        content: "Initial",
        media: [makeJournalMediaItem({ file_path: "snapshots/a.jpg", image_url: "/api/a.jpg" })],
      }),
      makeJournalTimelineItem({
        entry_id: "e2",
        content: "Third",
        media: [makeJournalMediaItem({ file_path: "snapshots/c.jpg", image_url: "/api/c.jpg" })],
      }),
    ],
  });

  const fetched: string[] = [];
  const host = createHost();
  const lightbox = new JournalLightboxController(host, {
    getPayload: () => currentPayload,
    getLang: () => "en",
    getLabels: () => JOURNAL_CARD_I18N.en,
    enqueueMediaFetch: (path) => {
      fetched.push(path);
    },
  });
  lightbox.hostConnected();

  lightbox.openSnapshot(0);
  assert.equal(lightbox.media?.snapshotIndex, 0);
  assert.equal(lightbox.noteDraft, "Initial");

  // Stepping forward skips snapMissingUrl and lands on index 2; stepping again wraps to 0
  lightbox.step(1);
  assert.equal(lightbox.media?.snapshotIndex, 2);
  assert.equal(lightbox.media?.filePath, "snapshots/c.jpg");
  assert.equal(lightbox.noteDraft, "Third");
  lightbox.step(1);
  assert.equal(lightbox.media?.snapshotIndex, 0);
  assert.deepEqual(fetched, ["/api/a.jpg", "/api/c.jpg", "/api/a.jpg"]);

  // Dirty local caption survives reconcile while snapshotIndex shifts when a new snapshot is prepended
  lightbox.setNoteDraft("Unsaved caption edit");
  const snapNew = makeJournalSnapshotItem({
    entry_id: "e-new",
    file_path: "snapshots/new.jpg",
    image_url: "/api/new.jpg",
  });
  currentPayload = makeJournalPayload({
    snapshots: [snapNew, snap0, snap2],
    timeline: currentPayload.timeline,
  });
  lightbox.reconcile(currentPayload.snapshots, currentPayload.timeline);
  assert.equal(lightbox.media?.snapshotIndex, 1);
  assert.equal(lightbox.noteDraft, "Unsaved caption edit");

  // Removing the currently open snapshot closes the lightbox cleanly
  currentPayload = makeJournalPayload({
    snapshots: [snapNew, snap2],
    timeline: [],
  });
  lightbox.reconcile(currentPayload.snapshots, currentPayload.timeline);
  assert.equal(lightbox.media, null);
  assert.equal(lightbox.noteDraft, "");
});

test("FieldGuideLocaleController calls requestUpdate before onLoaded, recovers after disconnect mid-fetch, retries failures, falls back to English, and sanitizes base URLs", async () => {
  const firstFetch = createDeferred<Response>();
  let fetchCalls = 0;
  const requestedUrls: string[] = [];

  vi.stubGlobal("fetch", (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    requestedUrls.push(url);
    fetchCalls += 1;
    if (fetchCalls === 1) {
      return firstFetch.promise;
    }
    if (url.includes("/de.json")) {
      return Promise.resolve(new Response(null, { status: 404 }));
    }
    if (url.includes("/fail-once/en.json") && fetchCalls === 3) {
      return Promise.resolve(new Response(null, { status: 500 }));
    }
    return Promise.resolve(new Response(JSON.stringify({ title: "OK" }), { status: 200 }));
  });

  const events: string[] = [];
  const host = createHost();
  host.requestUpdate = () => {
    events.push("requestUpdate");
    host.updates += 1;
  };
  const baseUrl = nextLocaleBaseUrl();
  const ctrl = new FieldGuideLocaleController(host, {
    getConfig: () => ({ locale_base_url: baseUrl }),
    onLoaded: (lang) => events.push(`onLoaded:${lang}`),
  });

  // Disconnect while first fetch rejects -> must NOT set error or poison _failedKeys
  ctrl.ensure("en");
  ctrl.hostDisconnected();
  firstFetch.reject(new Error("aborted while disconnected"));
  await settle();
  assert.equal(ctrl.error, null);
  assert.deepEqual(events, []);

  // Reconnect triggers a fresh fetch and invokes requestUpdate strictly BEFORE onLoaded
  ctrl.hostConnected();
  await settle();
  assert.equal(ctrl.loadedLang, "en");
  assert.deepEqual(events, ["requestUpdate", "onLoaded:en"]);

  // Connected failure sets error, blocks automatic re-fetch, and recovers on forceRetry=true
  const failBase = `${nextLocaleBaseUrl()}/fail-once`;
  const retryHost = createHost();
  const retryCtrl = new FieldGuideLocaleController(retryHost, {
    getConfig: () => ({ locale_base_url: failBase }),
  });
  retryCtrl.ensure("en");
  await settle();
  assert.match(retryCtrl.error ?? "", /HTTP 500/);

  const callsAfterFail = fetchCalls;
  retryCtrl.ensure("en");
  await settle();
  assert.equal(fetchCalls, callsAfterFail);

  retryCtrl.ensure("en", true);
  await settle();
  assert.equal(retryCtrl.error, null);
  assert.equal(retryCtrl.loadedLang, "en");
  assert.equal(fetchCalls, callsAfterFail + 1);

  // Non-English 404 falls back cleanly to English on the same base URL
  const fbBase = nextLocaleBaseUrl();
  const fbHost = createHost();
  const fbCtrl = new FieldGuideLocaleController(fbHost, {
    getConfig: () => ({ locale_base_url: fbBase, available_locales: ["en", "de"] }),
  });
  assert.equal(fbCtrl.normalizeLang("de_AT"), "de");
  assert.equal(fbCtrl.normalizeLang("fr-CA"), "en");
  assert.equal(fbCtrl.setLang("de"), true);
  fbCtrl.ensure();
  await settle();
  assert.equal(fbCtrl.error, null);
  assert.equal(fbCtrl.loadedLang, "en");
  assert.ok(requestedUrls.some((u) => u.includes(`${fbBase}/de.json`)));
  assert.ok(requestedUrls.some((u) => u.includes(`${fbBase}/en.json`)));

  // Unsafe locale_base_url values fall back to default static path
  for (const unsafeBase of ["../secret", "//evil.example/locales", "javascript:alert(1)"]) {
    const unsafeHost = createHost();
    const unsafeCtrl = new FieldGuideLocaleController(unsafeHost, {
      getConfig: () => ({ locale_base_url: unsafeBase }),
    });
    assert.equal(unsafeCtrl.localeBaseUrl(), "/kraut_control_static/field_guide_locale");
  }
});

test("ScrollStripController manages ResizeObserver/resize fallback, rAF cleanup, LTR/RTL edge geometry, scrollBy clamping, and centerViaRect", () => {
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
  vi.stubGlobal("ResizeObserver", FakeRO);

  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const wrap = document.createElement("div");
  wrap.className = "w";
  const list = document.createElement("div");
  list.className = "l";
  const target = document.createElement("button");
  list.appendChild(target);
  wrap.appendChild(list);
  shadow.appendChild(wrap);
  document.body.appendChild(container);

  let scrollWidth = 200;
  const clientWidth = 100;
  let scrollLeft = 0;
  Object.defineProperties(list, {
    scrollWidth: { configurable: true, get: () => scrollWidth },
    clientWidth: { configurable: true, get: () => clientWidth },
    scrollLeft: {
      configurable: true,
      get: () => scrollLeft,
      set: (v: number) => {
        scrollLeft = v;
      },
    },
  });
  // Ensure list.scrollBy is absent so fallback clamping in scrollBy() is exercised deterministically
  Object.defineProperty(list, "scrollBy", { configurable: true, value: undefined });

  const host = createHost();
  host.shadowRoot = shadow;
  const strip = new ScrollStripController(host, {
    wrapSelector: ".w",
    listSelector: ".l",
    minStepPx: 40,
    stepRatio: 0.5,
  });

  // ResizeObserver lifecycle across disconnect / reconnect
  strip.syncObserver();
  assert.equal(observeCalls, 1);
  assert.equal(wrap.classList.contains("can-scroll-left"), false);
  assert.equal(wrap.classList.contains("can-scroll-right"), true);

  strip.hostDisconnected();
  assert.equal(disconnectCalls, 1);
  strip.hostConnected();
  assert.equal(observeCalls, 2);

  // LTR edge geometry: middle, within 2px subpixel threshold of right edge, and no overflow
  scrollLeft = 50;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), true);
  assert.equal(wrap.classList.contains("can-scroll-right"), true);

  scrollLeft = 98;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), true);
  assert.equal(wrap.classList.contains("can-scroll-right"), false);

  // scrollBy uses max(minStepPx=40, round(100 * 0.5)=50) and clamps to [0, maxScroll]
  scrollLeft = 70;
  strip.scrollBy(1);
  assert.equal(scrollLeft, 100);
  strip.scrollBy(-1);
  assert.equal(scrollLeft, 50);

  // centerViaRect centers target inside list and clamps cleanly
  list.getBoundingClientRect = () => new DOMRect(0, 0, 100, 40);
  target.getBoundingClientRect = () => new DOMRect(75, 0, 20, 40);
  scrollLeft = 10;
  strip.scrollElementIntoView(target, { centerViaRect: true });
  // target center = 85, list center = 50 -> delta = +35 -> scrollLeft = 45
  assert.equal(scrollLeft, 45);

  // No overflow clears both hints and requireOverflow skips scrollElementIntoView
  scrollWidth = 100;
  scrollLeft = 0;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), false);
  assert.equal(wrap.classList.contains("can-scroll-right"), false);
  strip.scrollElementIntoView(target, { centerViaRect: true, requireOverflow: true });
  assert.equal(scrollLeft, 0);

  // RTL edge geometry & clamping: scrollLeft in [-maxScroll, 0]
  scrollWidth = 200;
  list.setAttribute("dir", "rtl");
  scrollLeft = 0;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), true);
  assert.equal(wrap.classList.contains("can-scroll-right"), false);

  scrollLeft = -50;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), true);
  assert.equal(wrap.classList.contains("can-scroll-right"), true);

  scrollLeft = -100;
  strip.updateHints();
  assert.equal(wrap.classList.contains("can-scroll-left"), false);
  assert.equal(wrap.classList.contains("can-scroll-right"), true);

  strip.scrollBy(-1);
  assert.equal(scrollLeft, -100);
  strip.scrollBy(1);
  assert.equal(scrollLeft, -50);

  // Fallback to window resize listener + rAF cancellation when ResizeObserver is unavailable
  strip.hostDisconnected();
  vi.stubGlobal("ResizeObserver", undefined);
  const cancelledRafs: number[] = [];
  let nextRafId = 0;
  vi.stubGlobal("requestAnimationFrame", () => {
    nextRafId += 1;
    return nextRafId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    cancelledRafs.push(id);
  });

  strip.hostConnected();
  list.setAttribute("dir", "ltr");
  scrollLeft = 0;
  window.dispatchEvent(new Event("resize"));
  assert.equal(wrap.classList.contains("can-scroll-left"), false);
  assert.equal(wrap.classList.contains("can-scroll-right"), true);

  // Disconnecting cancels pending rAF and detaches window resize listener
  strip.hostDisconnected();
  assert.deepEqual(cancelledRafs, [nextRafId]);
  scrollLeft = 50;
  window.dispatchEvent(new Event("resize"));
  assert.equal(wrap.classList.contains("can-scroll-left"), false);
});

test("JournalComposerController enforces busy Escape guards, dark-period photo guard, reconcile pruning, and disconnect busy-flag reset", () => {
  const darkGuardedPayload = makeJournalPayload({
    is_lights_on: false,
    dark_period_light_leak_guard: true,
    // Even if can_capture_snapshot_now drifts true, composer must fail closed during flowering dark guard
    can_capture_snapshot_now: true,
  });
  let currentPayload = makeJournalPayload({
    is_lights_on: true,
    dark_period_light_leak_guard: false,
    can_capture_snapshot_now: true,
  });

  const host = createHost();
  const composer = new JournalComposerController(host, {
    getHass: () => null,
    getPayload: () => currentPayload,
    getFallbackEntity: () => undefined,
    getLabels: () => JOURNAL_CARD_I18N.en,
    isActiveMutationTarget: () => true,
    reloadRun: async () => {},
    setFeedback: () => {},
    onPanelOpen: () => {},
    onMediaRemoved: () => {},
  });

  composer.toggleConfirmDeleteEntry("entry-1");
  assert.equal(composer.confirmDeleteEntryId, "entry-1");

  // While submitting or updatingEntry, Escape must not close the inline confirm bar
  composer.submitting = true;
  const submittingEsc = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
    bubbles: true,
  });
  composer.handleConfirmKeydown(submittingEsc);
  assert.equal(submittingEsc.defaultPrevented, false);
  assert.equal(composer.confirmDeleteEntryId, "entry-1");

  composer.submitting = false;
  composer.updatingEntry = true;
  const updatingEsc = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
    bubbles: true,
  });
  composer.handleConfirmKeydown(updatingEsc);
  assert.equal(updatingEsc.defaultPrevented, false);
  assert.equal(composer.confirmDeleteEntryId, "entry-1");

  // Once idle, Escape dismisses the confirm bar and prevents default
  composer.updatingEntry = false;
  const idleEsc = new KeyboardEvent("keydown", {
    key: "Escape",
    cancelable: true,
    bubbles: true,
  });
  composer.handleConfirmKeydown(idleEsc);
  assert.equal(idleEsc.defaultPrevented, true);
  assert.equal(composer.confirmDeleteEntryId, null);

  // Dark-period light-leak guard forces photoMode back to "none" and rejects enabling "capture"
  composer.setPhotoMode("capture");
  assert.equal(composer.photoMode, "capture");
  composer.reconcilePhotoMode(darkGuardedPayload);
  assert.equal(composer.photoMode, "none");

  currentPayload = darkGuardedPayload;
  composer.setPhotoMode("capture");
  assert.equal(composer.photoMode, "none");

  // reconcile() prunes invalid snapshotPaths and closes deleted editingEntry & delete confirm
  const keepSnap = makeJournalSnapshotItem({ file_path: "snapshots/keep.jpg" });
  const entryA = makeJournalTimelineItem({ entry_id: "entry-a", content: "Hello" });
  composer.updateComposerDraft({
    snapshotPaths: ["snapshots/keep.jpg", "snapshots/deleted.jpg"],
  });
  composer.startEditEntry(entryA);
  assert.equal(composer.editingEntry?.entryId, "entry-a");

  composer.reconcile([keepSnap], []);
  assert.deepEqual(composer.composerDraft.snapshotPaths, ["snapshots/keep.jpg"]);
  assert.equal(composer.editingEntry, null);

  composer.toggleConfirmDeleteEntry("entry-gone");
  assert.equal(composer.confirmDeleteEntryId, "entry-gone");
  composer.reconcile([keepSnap], []);
  assert.equal(composer.confirmDeleteEntryId, null);

  // hostDisconnected clears busy flags, detaches Escape listener, and schedules update on reconnect
  composer.toggleConfirmDeleteEntry("entry-live");
  composer.submitting = true;
  composer.savingRun = true;
  composer.hostDisconnected();
  assert.equal(composer.submitting, false);
  assert.equal(composer.savingRun, false);
  // Document Escape is detached while disconnected
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(composer.confirmDeleteEntryId, "entry-live");

  const updatesBeforeReconnect = host.updates;
  composer.hostConnected();
  assert.equal(host.updates, updatesBeforeReconnect + 1);
  // Document Escape works again after reconnect
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  assert.equal(composer.confirmDeleteEntryId, null);
});
