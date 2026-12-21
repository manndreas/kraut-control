import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test, vi } from "vitest";

import { EscapeKeyController } from "../src/controllers/escape_key.ts";
import { IntervalController } from "../src/controllers/interval.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected = true;
  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }
  removeController(): void {}
  requestUpdate(): void {}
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
});
