import type { ReactiveController } from "lit";
import { describe, expect, it, vi } from "vitest";

import {
  ConfirmActionController,
  type ConfirmActionHost,
  MAX_CONFIRM_TIMEOUT_MS,
} from "../src/controllers/confirm_action.ts";

class DeferredHost implements ConfirmActionHost {
  public readonly controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  private _pendingUpdates: Array<{
    resolve: (value: boolean) => void;
    reject: (reason?: unknown) => void;
  }> = [];
  private _deferredMode = false;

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

  setDeferred(enabled: boolean): void {
    this._deferredMode = enabled;
  }

  flushUpdates(value = true): void {
    const batch = this._pendingUpdates.splice(0);
    for (const item of batch) {
      item.resolve(value);
    }
  }

  rejectUpdates(err: Error): void {
    const batch = this._pendingUpdates.splice(0);
    for (const item of batch) {
      item.reject(err);
    }
  }

  get updateComplete(): Promise<boolean> {
    if (!this._deferredMode) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve, reject) => {
      this._pendingUpdates.push({ resolve, reject });
    });
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

function createShadowFixture(): {
  container: HTMLDivElement;
  shadow: ShadowRoot;
  cancelBtn: HTMLButtonElement;
  primaryBtn: HTMLButtonElement;
  fallbackBtn: HTMLButtonElement;
  focused: string[];
} {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const cancelBtn = document.createElement("button");
  cancelBtn.setAttribute("data-cancel", "1");
  const primaryBtn = document.createElement("button");
  primaryBtn.setAttribute("data-primary", "1");
  const fallbackBtn = document.createElement("button");
  fallbackBtn.setAttribute("data-fallback", "1");
  shadow.append(primaryBtn, fallbackBtn, cancelBtn);
  document.body.appendChild(container);

  const focused: string[] = [];
  cancelBtn.focus = () => {
    focused.push("cancel");
  };
  primaryBtn.focus = () => {
    focused.push("primary");
  };
  fallbackBtn.focus = () => {
    focused.push("fallback");
  };

  return { container, shadow, cancelBtn, primaryBtn, fallbackBtn, focused };
}

describe("ConfirmActionController", () => {
  it("guards in-flight busy actions against cancel, Escape, and toggle-close, then enables Escape once settled", () => {
    const host = new DeferredHost();
    let busy = true;
    const cancels: number[] = [];
    const closed: string[] = [];
    const ctrl = new ConfirmActionController<string>(host, {
      isBusy: () => busy,
      onCancel: () => cancels.push(1),
      onClose: (prev) => closed.push(prev),
    });

    // Opened while busy: document Escape listener must still attach so recovery works after settle
    expect(ctrl.open("finish_run")).toBe(true);
    expect(ctrl.isOpen).toBe(true);
    expect(ctrl.pending).toBe("finish_run");

    // Toggle-to-close on the active busy action must refuse and keep the bar open
    expect(ctrl.open("finish_run")).toBe(true);
    expect(ctrl.pending).toBe("finish_run");
    expect(closed).toEqual([]);

    // Explicit cancel(), Shadow DOM Escape, and document Escape are all ignored while busy
    ctrl.cancel();
    const shadowEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    ctrl.handleKeydown(shadowEv);
    const docEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(docEv);
    expect(shadowEv.defaultPrevented).toBe(false);
    expect(docEv.defaultPrevented).toBe(false);
    expect(ctrl.isOpen).toBe(true);
    expect(cancels).toEqual([]);
    expect(closed).toEqual([]);

    // Once the failed action clears busy, document Escape works immediately without hostConnected()
    busy = false;
    const settledEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(settledEv);
    expect(settledEv.defaultPrevented).toBe(true);
    expect(ctrl.isOpen).toBe(false);
    expect(cancels).toEqual([1]);
    expect(closed).toEqual(["finish_run"]);
  });

  it("supports switching directly to another action, notifies onClose(prev), and allows switching while another zone is busy", async () => {
    const fixture = createShadowFixture();
    try {
      const host = new DeferredHost();
      host.shadowRoot = fixture.shadow;
      host.setDeferred(true);

      const busyZones = new Set<string>(["z1"]);
      const closed: Array<{ zoneId: string; action: string }> = [];
      const ctrl = new ConfirmActionController<{ zoneId: string; action: string }>(host, {
        isEqual: (a, b) => a.zoneId === b.zoneId && a.action === b.action,
        isBusy: (pending) => busyZones.has(pending.zoneId),
        onClose: (prev) => closed.push(prev),
      });

      expect(
        ctrl.open(
          { zoneId: "z1", action: "water_now" },
          { open: '[data-cancel="1"]', returnPrimary: '[data-primary="1"]' },
        ),
      ).toBe(true);

      // Switching to another zone while z1 is in flight succeeds and closes z1 cleanly
      expect(
        ctrl.open(
          { zoneId: "z2", action: "water_now" },
          { open: '[data-fallback="1"]', returnPrimary: '[data-fallback="1"]' },
        ),
      ).toBe(true);
      expect(closed).toEqual([{ zoneId: "z1", action: "water_now" }]);
      expect(ctrl.is({ zoneId: "z2", action: "water_now" })).toBe(true);

      // Flushing deferred updates must only run z2's focus, never stale z1's focus
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback"]);

      ctrl.close(false);
      expect(closed).toEqual([
        { zoneId: "z1", action: "water_now" },
        { zoneId: "z2", action: "water_now" },
      ]);
    } finally {
      fixture.container.remove();
    }
  });

  it("handles falsy action keys (empty string, 0, false, NaN) and default constructor options", () => {
    const host = new DeferredHost();
    const ctrl = new ConfirmActionController<string | number | boolean>(host);

    for (const key of ["", 0, false, Number.NaN]) {
      expect(ctrl.open(key)).toBe(true);
      expect(ctrl.isOpen).toBe(true);
      expect(ctrl.is(key)).toBe(true);
      expect(Object.is(ctrl.pending, key)).toBe(true);
      expect(ctrl.open(key)).toBe(false);
      expect(ctrl.isOpen).toBe(false);
      expect(ctrl.pending).toBeNull();
    }
  });

  it("keeps closed-state cancel(), close(), and reconcile() idempotent", () => {
    const host = new DeferredHost();
    let cancels = 0;
    let closes = 0;
    let predicateCalls = 0;
    const ctrl = new ConfirmActionController<string>(host, {
      onCancel: () => {
        cancels += 1;
      },
      onClose: () => {
        closes += 1;
      },
    });

    ctrl.cancel();
    ctrl.close();
    ctrl.close(true);
    ctrl.reconcile(() => {
      predicateCalls += 1;
      return false;
    });

    expect(cancels).toBe(0);
    expect(closes).toBe(0);
    expect(predicateCalls).toBe(0);
    expect(host.updates).toBe(0);
  });

  it("handles re-entrant onClose/onCancel mutations and closes cleanly if onCancel throws", async () => {
    const fixture = createShadowFixture();
    try {
      const host = new DeferredHost();
      host.shadowRoot = fixture.shadow;

      // 1) Re-entrant onClose calling close() during open(b) returns false and aborts b's focus
      let mode: "none" | "close_on_switch" | "reopen_on_close" = "close_on_switch";
      const ctrl = new ConfirmActionController<string>(host, {
        onClose: (prev) => {
          if (mode === "close_on_switch" && prev === "a") {
            mode = "none";
            ctrl.close(false);
          } else if (mode === "reopen_on_close" && prev === "b") {
            mode = "none";
            ctrl.open("c", { open: '[data-cancel="1"]' });
          }
        },
      });

      ctrl.open("a", { returnPrimary: '[data-primary="1"]' });
      expect(ctrl.open("b", { open: '[data-fallback="1"]' })).toBe(false);
      expect(ctrl.isOpen).toBe(false);
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);

      // 2) Re-entrant onClose opening a replacement action during close(true) keeps replacement focus
      ctrl.open("b", { returnPrimary: '[data-primary="1"]' });
      mode = "reopen_on_close";
      ctrl.close(true);
      expect(ctrl.pending).toBe("c");
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["cancel"]);
      ctrl.close(false);

      // 3) Re-entrant onCancel opening a replacement action must not be closed by cancel()
      const ctrl2 = new ConfirmActionController<string>(host, {
        onCancel: () => {
          ctrl2.open("replacement");
        },
      });
      ctrl2.open("initial");
      ctrl2.cancel();
      expect(ctrl2.pending).toBe("replacement");
      ctrl2.close(false);

      // 4) Throwing onCancel still closes confirmation and detaches Escape listener
      const ctrl3 = new ConfirmActionController<string>(host, {
        onCancel: () => {
          throw new Error("cancel callback failure");
        },
      });
      ctrl3.open("boom");
      expect(() => ctrl3.cancel()).toThrow("cancel callback failure");
      expect(ctrl3.isOpen).toBe(false);
      expect(ctrl3.pending).toBeNull();
    } finally {
      fixture.container.remove();
    }
  });

  it("aborts stale open and close focus callbacks across disconnect/reconnect, re-open, and rejected updates", async () => {
    const fixture = createShadowFixture();
    try {
      const host = new DeferredHost();
      host.shadowRoot = fixture.shadow;
      host.setDeferred(true);

      const ctrl = new ConfirmActionController<string>(host);

      // Stale close(true) aborted when host is disconnected before updateComplete resolves
      ctrl.open("a", { returnPrimary: '[data-primary="1"]' });
      ctrl.close(true);
      host.isConnected = false;
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);

      // Stale close(true) aborted when host disconnects and immediately reconnects before flush
      host.isConnected = true;
      ctrl.open("b", { returnPrimary: '[data-primary="1"]' });
      ctrl.close(true);
      ctrl.hostDisconnected();
      ctrl.hostConnected();
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);

      // Stale close(true) aborted when superseded by a new open() before updateComplete resolves
      ctrl.open("c", { returnPrimary: '[data-primary="1"]' });
      ctrl.close(true);
      ctrl.open("d");
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);
      ctrl.close(false);

      // Stale close(true) aborted by subsequent close(false) before updateComplete resolves
      ctrl.open("e", { returnPrimary: '[data-primary="1"]' });
      ctrl.close(true);
      ctrl.close(false);
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);

      // Stale open() aborted when host disconnects before updateComplete resolves
      ctrl.open("f", { open: '[data-cancel="1"]' });
      ctrl.hostDisconnected();
      ctrl.hostConnected();
      host.flushUpdates();
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);
      ctrl.close(false);

      // Rejected host.updateComplete on both open() and close(true) never leaks unhandled rejections
      ctrl.open("g", { open: '[data-cancel="1"]', returnPrimary: '[data-primary="1"]' });
      host.rejectUpdates(new Error("render boom 1"));
      await flushMicrotasks();
      ctrl.close(true);
      host.rejectUpdates(new Error("render boom 2"));
      await flushMicrotasks();
      expect(fixture.focused).toEqual([]);
    } finally {
      fixture.container.remove();
    }
  });

  it("handles fallback-only, primary-only missing, disabled, non-focusable, and null-shadowRoot targets", async () => {
    const fixture = createShadowFixture();
    try {
      const host = new DeferredHost();
      host.shadowRoot = fixture.shadow;
      const ctrl = new ConfirmActionController<string>(host);

      // Fallback-only restore (returnPrimary omitted)
      ctrl.open("fallback-only", { returnFallback: '[data-fallback="1"]' });
      ctrl.close(true);
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback"]);

      // Primary missing and fallback omitted -> clean no-op
      ctrl.open("missing-primary", { returnPrimary: '[data-missing="1"]' });
      ctrl.close(true);
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback"]);

      // Disabled open selector is skipped without calling focus()
      fixture.cancelBtn.disabled = true;
      ctrl.open("disabled-open", { open: '[data-cancel="1"]' });
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback"]);
      ctrl.close(false);
      fixture.cancelBtn.disabled = false;

      // Primary without callable focus() falls back to fallbackBtn
      const nonFocusable = document.createElement("span");
      nonFocusable.setAttribute("data-non-focusable", "1");
      Object.defineProperty(nonFocusable, "focus", { configurable: true, value: undefined });
      fixture.shadow.appendChild(nonFocusable);
      ctrl.open("non-focusable", {
        returnPrimary: '[data-non-focusable="1"]',
        returnFallback: '[data-fallback="1"]',
      });
      ctrl.close(true);
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback", "fallback"]);

      // Both primary and fallback disabled -> no focus call
      fixture.primaryBtn.disabled = true;
      fixture.fallbackBtn.disabled = true;
      ctrl.open("all-disabled", {
        returnPrimary: '[data-primary="1"]',
        returnFallback: '[data-fallback="1"]',
      });
      ctrl.close(true);
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback", "fallback"]);

      // Null shadowRoot -> clean no-op
      host.shadowRoot = null;
      ctrl.open("no-shadow", {
        open: '[data-cancel="1"]',
        returnPrimary: '[data-primary="1"]',
      });
      await flushMicrotasks();
      ctrl.close(true);
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["fallback", "fallback"]);
    } finally {
      fixture.container.remove();
    }
  });

  it("ignores defaultPrevented, composing, and modifier-chord Escape events, and isolates sibling controllers", () => {
    const host1 = new DeferredHost();
    const host2 = new DeferredHost();
    const ctrl1 = new ConfirmActionController<string>(host1);
    const ctrl2 = new ConfirmActionController<string>(host2);

    ctrl1.open("first");
    ctrl2.open("second");

    // Pre-consumed Escape must be ignored by both Shadow DOM and document handlers
    const prevented = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    prevented.preventDefault();
    ctrl1.handleKeydown(prevented);
    document.dispatchEvent(prevented);
    expect(ctrl1.isOpen).toBe(true);
    expect(ctrl2.isOpen).toBe(true);

    // IME composition and OS modifier chords must not dismiss confirmation
    for (const init of [
      { key: "Escape", isComposing: true },
      { key: "Escape", altKey: true },
      { key: "Escape", ctrlKey: true },
      { key: "Escape", metaKey: true },
    ]) {
      const ev = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      ctrl1.handleKeydown(ev);
      document.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    }
    expect(ctrl1.isOpen).toBe(true);
    expect(ctrl2.isOpen).toBe(true);

    // Unmodified document Escape dismisses only the first open controller via stopImmediatePropagation
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(ctrl1.isOpen).toBe(false);
    expect(ctrl2.isOpen).toBe(true);

    // Second Escape dismisses the remaining controller
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(ctrl2.isOpen).toBe(false);
  });

  it("self-detaches document listener if host disconnects silently and handles missing document cleanly", () => {
    const host = new DeferredHost();
    const ctrl = new ConfirmActionController<string>(host);

    // Silent disconnect (isConnected -> false without hostDisconnected): document Escape self-detaches
    ctrl.open("silent-detach");
    host.isConnected = false;
    const detachedEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(detachedEv);
    expect(detachedEv.defaultPrevented).toBe(false);
    expect(ctrl.isOpen).toBe(true);

    // Listener was detached on the silent disconnect, so re-setting isConnected requires hostConnected()
    host.isConnected = true;
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(ctrl.isOpen).toBe(true);

    ctrl.hostConnected();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(ctrl.isOpen).toBe(false);

    // Missing document (non-DOM runtime) during open, close, and detach from previously captured document
    const removeSpy = vi.spyOn(document, "removeEventListener");
    try {
      ctrl.open("captured-doc");
      vi.stubGlobal("document", undefined);
      // Closing while document is undefined still detaches from the captured Document reference
      ctrl.close(false);
      expect(removeSpy).toHaveBeenCalledWith("keydown", expect.any(Function));

      // Opening and host lifecycle hooks while document is undefined never throw
      expect(ctrl.open("ssr-open")).toBe(true);
      ctrl.hostConnected();
      ctrl.hostDisconnected();
      ctrl.close(false);
    } finally {
      vi.unstubAllGlobals();
      removeSpy.mockRestore();
    }
  });

  it("supports autoDisarmMs (clamped + busy-guarded), reset(), selector arrays, handleKeydown return, and ownerDocument", async () => {
    vi.useFakeTimers();
    const fixture = createShadowFixture();
    try {
      const host = new DeferredHost();
      host.shadowRoot = fixture.shadow;
      let busy = false;
      const cancelled: string[] = [];
      const closed: string[] = [];

      const ctrl = new ConfirmActionController<string>(host, {
        autoDisarmMs: 5000,
        isBusy: () => busy,
        onCancel: (prev) => cancelled.push(prev),
        onClose: (prev) => closed.push(prev),
      });

      // Array open selectors fall through missing selector to valid Cancel button
      ctrl.open("act-1", {
        open: ["[data-missing]", '[data-cancel="1"]'],
        returnPrimary: "[data-missing]",
        returnFallback: ["[data-missing]", '[data-fallback="1"]'],
      });
      await flushMicrotasks();
      expect(fixture.focused).toEqual(["cancel"]);

      // Busy skips auto-disarm when timer fires
      busy = true;
      vi.advanceTimersByTime(5000);
      expect(ctrl.isOpen).toBe(true);

      // Non-busy auto-disarm closes confirmation cleanly
      busy = false;
      ctrl.open("act-2");
      vi.advanceTimersByTime(5000);
      expect(ctrl.isOpen).toBe(false);

      // handleKeydown returns true when consuming Escape and false otherwise
      ctrl.open("act-3", {
        returnPrimary: "[data-missing]",
        returnFallback: ['[data-fallback="1"]'],
      });
      expect(ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Enter" }))).toBe(false);
      expect(ctrl.handleKeydown(new KeyboardEvent("keydown", { key: "Escape" }))).toBe(true);
      await flushMicrotasks();
      expect(cancelled).toEqual(["act-3"]);
      expect(fixture.focused).toEqual(["cancel", "fallback"]);

      // reset() clears pending state silently without requesting a host update
      const clampedCtrl = new ConfirmActionController<string>(host, {
        autoDisarmMs: MAX_CONFIRM_TIMEOUT_MS + 10_000,
        onClose: (prev) => closed.push(`reset:${prev}`),
      });
      clampedCtrl.open("act-4");
      const updatesBeforeReset = host.updates;
      clampedCtrl.reset();
      expect(clampedCtrl.isOpen).toBe(false);
      expect(host.updates).toBe(updatesBeforeReset);
      expect(closed).toContain("reset:act-4");
    } finally {
      fixture.container.remove();
      vi.useRealTimers();
    }
  });
});
