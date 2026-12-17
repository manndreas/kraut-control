import assert from "node:assert/strict";
import { test } from "vitest";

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
