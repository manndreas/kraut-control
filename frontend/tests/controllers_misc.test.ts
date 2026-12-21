import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { callHaService } from "../src/cards/shared.ts";
import { ConfirmActionController } from "../src/controllers/confirm_action.ts";
import { EscapeKeyController } from "../src/controllers/escape_key.ts";
import { IntervalController } from "../src/controllers/interval.ts";
import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type { HomeAssistant } from "../src/types.ts";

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

test("IntervalController ensures one interval, restarts on period change, and stops on disconnect", () => {
  vi.useFakeTimers();
  try {
    const host = new FakeHost();
    const timer = new IntervalController(host);
    let ticks = 0;
    assert.equal(timer.running, false);
    timer.ensure(() => {
      ticks += 1;
    }, 1000);
    timer.ensure(() => {
      ticks += 100;
    }, 1000);
    assert.equal(timer.running, true);
    assert.equal(timer.intervalMs, 1000);
    vi.advanceTimersByTime(2000);
    assert.equal(ticks, 2);
    timer.ensure(() => {
      ticks += 10;
    }, 500);
    assert.equal(timer.intervalMs, 500);
    vi.advanceTimersByTime(1000);
    assert.equal(ticks, 22);
    timer.hostDisconnected();
    assert.equal(timer.running, false);
    assert.equal(timer.intervalMs, 0);
    vi.advanceTimersByTime(5000);
    assert.equal(ticks, 22);
    timer.stop();
  } finally {
    vi.useRealTimers();
  }
});

test("EscapeKeyController attaches only while active and connected and stops propagation", () => {
  const host = new FakeHost();
  let active = false;
  let escapes = 0;
  const esc = new EscapeKeyController(host, {
    isActive: () => active,
    onEscape: () => {
      escapes += 1;
    },
  });
  const press = (key: string): void => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  };
  esc.sync();
  press("Escape");
  assert.equal(escapes, 0);

  active = true;
  esc.sync();
  esc.sync();
  press("Enter");
  assert.equal(escapes, 0);
  press("Escape");
  assert.equal(escapes, 1);

  active = false;
  esc.sync();
  press("Escape");
  assert.equal(escapes, 1);

  active = true;
  host.isConnected = false;
  esc.sync();
  press("Escape");
  assert.equal(escapes, 1);

  const loose = new EscapeKeyController(host, {
    isActive: () => true,
    onEscape: () => {
      escapes += 1;
    },
    requireConnected: false,
  });
  loose.sync();
  press("Escape");
  assert.equal(escapes, 2);
  loose.hostDisconnected();
  press("Escape");
  assert.equal(escapes, 2);
  loose.hostConnected();
  press("Escape");
  assert.equal(escapes, 3);
  loose.hostDisconnected();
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

  const hass: HomeAssistant = {
    language: "en",
    states: {},
    callWS: async <T>() => {
      calls += 1;
      if (shouldFail) throw new Error("boom");
      return { ok: true, server_now_utc: serverIso } as unknown as T;
    },
  };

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
});
