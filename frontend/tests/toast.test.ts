import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { dismissFallbackToast, showToast, type ToastKind } from "../src/toast.ts";

interface NotificationRecord {
  message: string;
  duration: number;
  bubbles: boolean;
  composed: boolean;
}

const cleanups: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  cleanups.push(fn);
}

function listenWindowNotifications(): NotificationRecord[] {
  const records: NotificationRecord[] = [];
  const target = window;
  const onNotif = (ev: Event): void => {
    const custom = ev as CustomEvent<{ message: string; duration: number }>;
    records.push({
      message: custom.detail.message,
      duration: custom.detail.duration,
      bubbles: custom.bubbles,
      composed: custom.composed,
    });
  };
  target.addEventListener("hass-notification", onNotif);
  registerCleanup(() => target.removeEventListener("hass-notification", onNotif));
  return records;
}

function mountElement<K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K];
function mountElement(tag: string): HTMLElement;
function mountElement(tag: string): HTMLElement {
  const el = document.createElement(tag);
  document.body.appendChild(el);
  registerCleanup(() => el.remove());
  return el;
}

afterEach(() => {
  try {
    dismissFallbackToast();
    vi.useRealTimers();
  } finally {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    dismissFallbackToast();
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
  }
});

describe("showToast event dispatch and shell detection", () => {
  test("dispatches hass-notification from a connected host and auto-dismisses fallback toast at durationMs", () => {
    vi.useFakeTimers();
    const events = listenWindowNotifications();
    const host = mountElement("div");

    showToast("Downloaded report.md", {
      host,
      kind: "success",
      durationMs: 25,
    });

    assert.deepEqual(events, [
      {
        message: "Downloaded report.md",
        duration: 25,
        bubbles: true,
        composed: true,
      },
    ]);

    const fallback = document.getElementById("kc-fallback-toast");
    assert.ok(fallback, "expected floating fallback toast outside HA shell");
    assert.equal(fallback.textContent, "Downloaded report.md");
    assert.ok(fallback.classList.contains("is-success"));

    vi.advanceTimersByTime(24);
    assert.equal(document.getElementById("kc-fallback-toast"), fallback);

    vi.advanceTimersByTime(1);
    assert.equal(document.getElementById("kc-fallback-toast"), null);
  });

  test("suppresses fallback DOM banner when <home-assistant> shell is present", () => {
    const events = listenWindowNotifications();
    const host = mountElement("div");
    mountElement("home-assistant");

    showToast("Saved in HA", { host, kind: "info", durationMs: 4000 });

    assert.deepEqual(events, [
      {
        message: "Saved in HA",
        duration: 4000,
        bubbles: true,
        composed: true,
      },
    ]);
    assert.equal(document.getElementById("kc-fallback-toast"), null);
  });

  test("dispatches on window by default and falls back to window for detached or non-dispatchable hosts", () => {
    const winEvents = listenWindowNotifications();

    showToast("Default info toast");
    assert.deepEqual(winEvents, [
      {
        message: "Default info toast",
        duration: 4000,
        bubbles: true,
        composed: true,
      },
    ]);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Default info toast");
    dismissFallbackToast();

    const detachedHost = document.createElement("div");
    const hostEvents: string[] = [];
    detachedHost.addEventListener("hass-notification", (ev: Event) => {
      hostEvents.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    showToast("From detached host", { host: detachedHost, disableFallback: true });
    assert.deepEqual(hostEvents, ["From detached host"]);
    assert.equal(winEvents.length, 2);
    assert.equal(winEvents[1].message, "From detached host");
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    // Non-EventTarget host without callable dispatchEvent must still fall back to window.
    showToast("Invalid host fallback", {
      host: {} as unknown as EventTarget,
      disableFallback: true,
    });
    assert.equal(winEvents.length, 3);
    assert.equal(winEvents[2].message, "Invalid host fallback");
    assert.equal(document.getElementById("kc-fallback-toast"), null);
  });

  test("ignores empty, whitespace-only, and nullish messages without dispatching", () => {
    const events = listenWindowNotifications();
    const host = mountElement("div");

    showToast("", { host });
    showToast("   \t\n  ", { host });
    showToast(null as unknown as string);
    showToast(undefined as unknown as string);

    assert.equal(events.length, 0);
    assert.equal(document.getElementById("kc-fallback-toast"), null);
  });
});

describe("fallback toast styling, replacement, and timer lifecycle", () => {
  test("renders semantic accent tokens with logical border-inline-start and replaces prior fallback toast", () => {
    const cases: ReadonlyArray<{ kind: ToastKind; accent: string }> = [
      { kind: "info", accent: "var(--primary-color" },
      { kind: "success", accent: "var(--success-color" },
      { kind: "warning", accent: "var(--warning-color" },
      { kind: "error", accent: "var(--error-color" },
    ];

    for (const { kind, accent } of cases) {
      showToast(`Notice: ${kind}`, { kind, durationMs: 5000 });
      assert.equal(document.querySelectorAll("#kc-fallback-toast").length, 1);

      const fallback = document.getElementById("kc-fallback-toast");
      assert.ok(fallback, `expected fallback toast for kind "${kind}"`);
      assert.equal(fallback.textContent, `Notice: ${kind}`);
      assert.equal(fallback.className, `kc-fallback-toast is-${kind}`);
      assert.ok(fallback.style.cssText.includes(accent));
      assert.ok(fallback.style.cssText.includes("border-inline-start"));
      assert.ok(!fallback.style.cssText.includes("border-left"));
    }
  });

  test("falls back to 4000 ms for negative or non-finite durations and keeps sticky toasts mounted", () => {
    vi.useFakeTimers();
    const events = listenWindowNotifications();

    showToast("Export failed", { kind: "error", durationMs: -10 });
    assert.equal(events.length, 1);
    assert.equal(events[0].duration, 4000);
    vi.advanceTimersByTime(3999);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Export failed");
    vi.advanceTimersByTime(1);
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    showToast("Non-finite duration", { kind: "info", durationMs: Number.POSITIVE_INFINITY });
    assert.equal(events.length, 2);
    assert.equal(events[1].duration, 4000);
    vi.advanceTimersByTime(4000);
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    showToast("Sticky notice", { kind: "info", durationMs: 0 });
    assert.equal(events.length, 3);
    assert.equal(events[2].duration, 0);
    vi.advanceTimersByTime(60_000);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Sticky notice");
  });

  test("dismissFallbackToast cancels pending auto-dismiss timers and is idempotent", () => {
    vi.useFakeTimers();
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    showToast("Transient notice", { durationMs: 500 });
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Transient notice");

    vi.advanceTimersByTime(200);
    dismissFallbackToast();
    assert.equal(document.getElementById("kc-fallback-toast"), null);
    assert.equal(clearTimeoutSpy.mock.calls.length, 1);

    // Calling dismiss again with no active toast or timer must be a harmless no-op.
    dismissFallbackToast();
    assert.equal(clearTimeoutSpy.mock.calls.length, 1);

    // Advancing past the canceled deadline must not affect a subsequent sticky toast.
    showToast("New sticky notice", { durationMs: 0 });
    vi.advanceTimersByTime(500);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "New sticky notice");
  });
});

describe("non-browser and degraded runtime environments", () => {
  test("renders fallback toast when CustomEvent is unavailable", () => {
    vi.stubGlobal("CustomEvent", undefined);
    const host = mountElement("div");

    showToast("No CustomEvent", { host, kind: "success", durationMs: 0 });

    const fallback = document.getElementById("kc-fallback-toast");
    assert.ok(fallback);
    assert.equal(fallback.textContent, "No CustomEvent");
    assert.ok(fallback.classList.contains("is-success"));
  });

  test("handles missing document, missing window, and missing setTimeout gracefully", () => {
    const events = listenWindowNotifications();

    vi.stubGlobal("document", undefined);
    assert.doesNotThrow(() => showToast("SSR with window"));
    assert.equal(events.length, 1);
    assert.equal(events[0].message, "SSR with window");
    assert.doesNotThrow(() => dismissFallbackToast());

    vi.stubGlobal("window", undefined);
    assert.doesNotThrow(() => showToast("Pure SSR toast"));
    assert.doesNotThrow(() => dismissFallbackToast());
    vi.unstubAllGlobals();

    vi.stubGlobal("setTimeout", undefined);
    assert.doesNotThrow(() => showToast("No timer runtime", { durationMs: 1000 }));
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "No timer runtime");
  });
});
