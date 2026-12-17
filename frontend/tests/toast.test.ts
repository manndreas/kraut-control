import assert from "node:assert/strict";
import { test, vi } from "vitest";

import { setupDom } from "./dom_helper.ts";

setupDom();

const { showToast, dismissFallbackToast } = await import("../src/toast.ts");

test("showToast dispatches native HA hass-notification event and uses non-HA fallback toast", async () => {
  dismissFallbackToast();
  const events: Array<{ message: string; duration: number }> = [];
  const onNotif = (ev: Event): void => {
    const detail = (ev as CustomEvent<{ message: string; duration: number }>).detail;
    events.push(detail);
  };
  window.addEventListener("hass-notification", onNotif);
  try {
    const host = document.createElement("div");
    document.body.appendChild(host);

    showToast("Downloaded report.md", {
      host,
      kind: "success",
      durationMs: 25,
    });

    assert.equal(events.length, 1);
    assert.equal(events[0].message, "Downloaded report.md");
    assert.equal(events[0].duration, 25);

    const fallback = document.getElementById("kc-fallback-toast");
    assert.ok(fallback, "expected floating fallback toast outside HA shell");
    assert.equal(fallback.textContent, "Downloaded report.md");
    assert.ok(fallback.classList.contains("is-success"));

    // Auto-dismisses after durationMs
    await new Promise((r) => setTimeout(r, 45));
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    // When <home-assistant> shell exists, do not duplicate with fallback DOM element
    const haShell = document.createElement("home-assistant");
    document.body.appendChild(haShell);
    showToast("Saved in HA", { host, kind: "info", durationMs: 4000 });
    assert.equal(events.length, 2);
    assert.equal(events[1].message, "Saved in HA");
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    // Blank messages are ignored
    showToast("   ", { host });
    assert.equal(events.length, 2);

    haShell.remove();
    host.remove();
  } finally {
    window.removeEventListener("hass-notification", onNotif);
    dismissFallbackToast();
  }
});

test("showToast supports all kinds, default options, window fallback dispatch, replacement, sticky duration, and disableFallback", () => {
  dismissFallbackToast();
  const winEvents: Array<{ message: string; duration: number }> = [];
  const onNotif = (ev: Event): void => {
    winEvents.push((ev as CustomEvent<{ message: string; duration: number }>).detail);
  };
  window.addEventListener("hass-notification", onNotif);

  try {
    // Default options (no host, default duration 4000, default kind "info") dispatches on window
    showToast("Default info toast");
    assert.equal(winEvents.length, 1);
    assert.deepEqual(winEvents[0], { message: "Default info toast", duration: 4000 });
    let fallback = document.getElementById("kc-fallback-toast");
    assert.ok(fallback?.classList.contains("is-info"));
    assert.ok(fallback?.style.cssText.includes("var(--primary-color"));

    // Replacing an active toast clears the previous timer and renders the new warning kind
    showToast("High humidity warning", { kind: "warning", durationMs: 5000 });
    fallback = document.getElementById("kc-fallback-toast");
    assert.equal(document.querySelectorAll("#kc-fallback-toast").length, 1);
    assert.equal(fallback?.textContent, "High humidity warning");
    assert.ok(fallback?.classList.contains("is-warning"));
    assert.ok(fallback?.style.cssText.includes("var(--warning-color"));

    // Error kind + negative or non-finite duration falls back to default 4000ms
    showToast("Export failed", { kind: "error", durationMs: -10 });
    assert.equal(winEvents[2].duration, 4000);
    showToast("Non-finite duration", { kind: "info", durationMs: Number.POSITIVE_INFINITY });
    assert.equal(winEvents[3].duration, 4000);
    showToast("Export failed", { kind: "error", durationMs: -10 });
    fallback = document.getElementById("kc-fallback-toast");
    assert.ok(fallback?.classList.contains("is-error"));
    assert.ok(fallback?.style.cssText.includes("var(--error-color"));

    // Manual dismiss clears active fallback and timer
    dismissFallbackToast();
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    // Sticky toast (durationMs: 0) does not schedule auto-dismiss
    showToast("Sticky notice", { kind: "info", durationMs: 0 });
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Sticky notice");
    dismissFallbackToast();

    // Disconnected DOM host dispatches on host AND falls back to window
    const detachedHost = document.createElement("div");
    const hostEvents: string[] = [];
    detachedHost.addEventListener("hass-notification", (ev: Event) => {
      hostEvents.push((ev as CustomEvent<{ message: string }>).detail.message);
    });
    showToast("From detached host", { host: detachedHost, disableFallback: true });
    assert.deepEqual(hostEvents, ["From detached host"]);
    assert.equal(winEvents[winEvents.length - 1].message, "From detached host");
    // disableFallback prevents fallback DOM element even without <home-assistant>
    assert.equal(document.getElementById("kc-fallback-toast"), null);

    // Nullish message coerces safely to empty and no-ops
    const beforeCount = winEvents.length;
    showToast(null as unknown as string);
    assert.equal(winEvents.length, beforeCount);
  } finally {
    window.removeEventListener("hass-notification", onNotif);
    dismissFallbackToast();
  }
});

test("showToast handles missing CustomEvent and missing document gracefully", () => {
  dismissFallbackToast();
  try {
    vi.stubGlobal("CustomEvent", undefined);
    const host = document.createElement("div");
    document.body.appendChild(host);
    showToast("No CustomEvent", { host, kind: "success", durationMs: 0 });
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "No CustomEvent");
    host.remove();
    dismissFallbackToast();
    vi.unstubAllGlobals();

    vi.stubGlobal("document", undefined);
    expectNoThrow(() => showToast("SSR toast"));
    expectNoThrow(() => dismissFallbackToast());
  } finally {
    vi.unstubAllGlobals();
    dismissFallbackToast();
  }
});

function expectNoThrow(fn: () => void): void {
  assert.doesNotThrow(fn);
}
