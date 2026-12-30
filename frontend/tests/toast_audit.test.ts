import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  dismissFallbackToast,
  MAX_TOAST_DURATION_MS,
  showToast,
  type ToastKind,
  type ToastOptions,
} from "../src/toast.ts";

describe("toast event dispatch and host connectivity", () => {
  test("dispatches hass-notification with bubbles and composed once for window host", () => {
    const received: CustomEvent<{ message: string; duration: number }>[] = [];
    const onNotif = (ev: Event): void => {
      received.push(ev as CustomEvent<{ message: string; duration: number }>);
    };
    window.addEventListener("hass-notification", onNotif);
    try {
      showToast("  Saved settings  ", { host: window, disableFallback: true });
      assert.equal(received.length, 1);
      assert.equal(received[0].bubbles, true);
      assert.equal(received[0].composed, true);
      assert.deepEqual(received[0].detail, { message: "Saved settings", duration: 4000 });
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });

  test("does not double-dispatch when a listener disconnects host during event bubble", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const windowMessages: string[] = [];
    const onHostNotif = (): void => {
      host.remove();
    };
    const onWinNotif = (ev: Event): void => {
      windowMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    host.addEventListener("hass-notification", onHostNotif);
    window.addEventListener("hass-notification", onWinNotif);
    try {
      showToast("Closing dialog", { host, disableFallback: true });
      assert.equal(host.isConnected, false);
      assert.deepEqual(windowMessages, ["Closing dialog"]);
    } finally {
      host.removeEventListener("hass-notification", onHostNotif);
      window.removeEventListener("hass-notification", onWinNotif);
      host.remove();
    }
  });

  test("bubbles once from connected shadow DOM host and falls back to window for detached shadow host", () => {
    const card = document.createElement("div");
    const shadow = card.attachShadow({ mode: "open" });
    const inner = document.createElement("button");
    shadow.appendChild(inner);
    document.body.appendChild(card);

    const windowMessages: string[] = [];
    const innerMessages: string[] = [];
    const onWin = (ev: Event): void => {
      windowMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    const onInner = (ev: Event): void => {
      innerMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    window.addEventListener("hass-notification", onWin);
    inner.addEventListener("hass-notification", onInner);
    try {
      showToast("Connected shadow", { host: inner, disableFallback: true });
      assert.deepEqual(innerMessages, ["Connected shadow"]);
      assert.deepEqual(windowMessages, ["Connected shadow"]);

      card.remove();
      showToast("Detached shadow", { host: inner, disableFallback: true });
      assert.deepEqual(innerMessages, ["Connected shadow", "Detached shadow"]);
      assert.deepEqual(windowMessages, ["Connected shadow", "Detached shadow"]);
    } finally {
      window.removeEventListener("hass-notification", onWin);
      inner.removeEventListener("hass-notification", onInner);
      card.remove();
    }
  });

  test("falls back to window for non-DOM EventTarget host and handles null options", () => {
    const customTarget = new EventTarget();
    const targetMessages: string[] = [];
    const windowMessages: string[] = [];
    const onTarget = (ev: Event): void => {
      targetMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    const onWin = (ev: Event): void => {
      windowMessages.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    customTarget.addEventListener("hass-notification", onTarget);
    window.addEventListener("hass-notification", onWin);
    try {
      showToast("Custom target", { host: customTarget, disableFallback: true });
      assert.deepEqual(targetMessages, ["Custom target"]);
      assert.deepEqual(windowMessages, ["Custom target"]);

      showToast("Null options", null);
      assert.deepEqual(windowMessages, ["Custom target", "Null options"]);
      assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Null options");
    } finally {
      customTarget.removeEventListener("hass-notification", onTarget);
      window.removeEventListener("hass-notification", onWin);
    }
  });
});

describe("toast timer lifecycle and duration guards", () => {
  test("cancels prior timer on replacement and when transitioning to a sticky toast", () => {
    vi.useFakeTimers();
    showToast("First", { durationMs: 100 });
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "First");

    vi.advanceTimersByTime(60);
    showToast("Second", { durationMs: 300 });
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Second");

    // Past the first toast's original 100 ms deadline, the replacement must stay mounted.
    vi.advanceTimersByTime(100);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Second");

    // Replacing with a sticky toast clears the 300 ms timer as well.
    showToast("Sticky", { durationMs: 0 });
    vi.advanceTimersByTime(10_000);
    assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Sticky");

    dismissFallbackToast();
    assert.equal(document.getElementById("kc-fallback-toast"), null);
  });

  test("guards NaN, negative, -0, and oversized >32-bit durations against timer overflow", () => {
    vi.useFakeTimers();
    const durations: number[] = [];
    const onNotif = (ev: Event): void => {
      durations.push((ev as CustomEvent<{ duration: number }>).detail.duration);
    };
    window.addEventListener("hass-notification", onNotif);
    try {
      showToast("NaN duration", { durationMs: Number.NaN });
      showToast("Negative infinity", { durationMs: Number.NEGATIVE_INFINITY });
      showToast("Negative zero", { durationMs: -0 });
      assert.equal(durations[0], 4000);
      assert.equal(durations[1], 4000);
      assert.equal(Object.is(durations[2], 0), true);

      // Sticky -0 toast must not schedule auto-dismiss.
      vi.advanceTimersByTime(60_000);
      assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Negative zero");

      // > 2^31 - 1 ms must clamp to 2_147_483_647 instead of overflowing to 1 ms.
      showToast("Oversized duration", { durationMs: 3_000_000_000 });
      assert.equal(durations[3], 2_147_483_647);
      vi.advanceTimersByTime(10_000);
      assert.equal(document.getElementById("kc-fallback-toast")?.textContent, "Oversized duration");
    } finally {
      window.removeEventListener("hass-notification", onNotif);
    }
  });

  test("calls unref on Node-style timer handles and clears pending timer if document.body is absent", () => {
    const unrefSpy = vi.fn();
    const fakeHandle = { unref: unrefSpy } as unknown as ReturnType<typeof setTimeout>;
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout").mockReturnValue(fakeHandle);
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout").mockImplementation(() => {});

    showToast("Tracked timer", { durationMs: 2500 });
    assert.equal(setTimeoutSpy.mock.calls.length, 1);
    assert.equal(unrefSpy.mock.calls.length, 1);

    const bodySpy = vi
      .spyOn(document, "body", "get")
      .mockReturnValue(null as unknown as HTMLElement);
    showToast("No body", { durationMs: 1000 });
    assert.equal(clearTimeoutSpy.mock.calls.length, 1);
    assert.equal(clearTimeoutSpy.mock.calls[0][0], fakeHandle);
    bodySpy.mockRestore();
    setTimeoutSpy.mockRestore();
    clearTimeoutSpy.mockRestore();
  });

  test("does not let an outer showToast clobber re-entrant listener toasts or dismissals", () => {
    let triggerNested = true;
    const onNested = (): void => {
      if (triggerNested) {
        triggerNested = false;
        showToast("Inner priority error", { kind: "error", durationMs: 0 });
      }
    };
    window.addEventListener("hass-notification", onNested);
    try {
      showToast("Outer info", { kind: "info", durationMs: 1000 });
      const el = document.getElementById("kc-fallback-toast");
      assert.equal(el?.textContent, "Inner priority error");
      assert.ok(el?.classList.contains("is-error"));
    } finally {
      window.removeEventListener("hass-notification", onNested);
    }

    dismissFallbackToast();
    const onSuppress = (): void => {
      dismissFallbackToast();
    };
    window.addEventListener("hass-notification", onSuppress);
    try {
      showToast("Suppressed by listener");
      assert.equal(document.getElementById("kc-fallback-toast"), null);
    } finally {
      window.removeEventListener("hass-notification", onSuppress);
    }
  });
});

describe("toast DOM, accessibility, and XSS hardening", () => {
  test("applies appropriate ARIA live-region roles for polite tones vs error alerts", () => {
    for (const kind of ["info", "success", "warning"] as const) {
      showToast(`Tone ${kind}`, { kind, durationMs: 0 });
      const el = document.getElementById("kc-fallback-toast");
      assert.equal(el?.getAttribute("role"), "status");
      assert.equal(el?.getAttribute("aria-live"), "polite");
      assert.equal(el?.getAttribute("aria-atomic"), "true");
    }

    showToast("Hardware fault", { kind: "error", durationMs: 0 });
    const errEl = document.getElementById("kc-fallback-toast");
    assert.equal(errEl?.getAttribute("role"), "alert");
    assert.equal(errEl?.getAttribute("aria-live"), "assertive");
    assert.equal(errEl?.getAttribute("aria-atomic"), "true");
  });

  test("renders untrusted markup strictly as textContent and sanitizes unknown runtime kinds", () => {
    const payload = '<img src="x" onerror="alert(1)"><script>window.__xss = 1</script>';
    showToast(payload, {
      kind: "__proto__" as unknown as ToastKind,
      durationMs: 0,
    });
    const el = document.getElementById("kc-fallback-toast");
    assert.ok(el);
    const textSpan = el.querySelector<HTMLSpanElement>("span");
    const closeBtn = el.querySelector<HTMLButtonElement>("button.kc-fallback-toast-close");
    assert.ok(textSpan);
    assert.ok(closeBtn);
    assert.equal(textSpan.textContent, payload);
    assert.equal(el.querySelector("img"), null);
    assert.equal(el.querySelector("script"), null);
    assert.equal(el.className, "kc-fallback-toast is-info");
    assert.ok(el.style.cssText.includes("var(--primary-color"));
    assert.ok(el.style.cssText.includes("box-sizing: border-box"));
    assert.ok(el.style.cssText.includes("overflow-wrap: anywhere"));

    showToast("Injected class", {
      kind: "error injected-class" as unknown as ToastKind,
      durationMs: 0,
    });
    const nextEl = document.getElementById("kc-fallback-toast");
    assert.equal(nextEl?.className, "kc-fallback-toast is-info");

    // Empty or whitespace messages must not disturb an already-active fallback toast.
    showToast("   \n\t  ");
    showToast(undefined as unknown as string);
    assert.equal(
      document.getElementById("kc-fallback-toast")?.querySelector("span")?.textContent,
      "Injected class",
    );

    // Non-callable CustomEvent stub still renders fallback safely.
    vi.stubGlobal("CustomEvent", {} as unknown as typeof CustomEvent);
    showToast("Non-callable CustomEvent", { durationMs: 0 } satisfies ToastOptions);
    assert.equal(
      document.getElementById("kc-fallback-toast")?.querySelector("span")?.textContent,
      "Non-callable CustomEvent",
    );
  });

  test("pauses timer on hover/focus, supports close button and Escape, clamps 32-bit delays, and localizes labels", () => {
    vi.useFakeTimers();
    try {
      showToast("Gespeichert", { kind: "success", durationMs: 2500, lang: "de" });
      const live = document.getElementById("kc-fallback-toast-live");
      const toast = document.getElementById("kc-fallback-toast");
      assert.ok(live);
      assert.ok(toast);
      assert.equal(live.getAttribute("aria-label"), "Benachrichtigungen");
      assert.equal(live.getAttribute("aria-live"), "polite");
      const closeBtn = toast.querySelector<HTMLButtonElement>("button.kc-fallback-toast-close");
      assert.ok(closeBtn);
      assert.equal(closeBtn.getAttribute("aria-label"), "Schließen");

      // Hover pauses auto-dismiss; leaving resumes with >= 1000ms remaining
      vi.advanceTimersByTime(2000);
      toast.dispatchEvent(new MouseEvent("mouseenter"));
      vi.advanceTimersByTime(10_000);
      assert.ok(document.getElementById("kc-fallback-toast"));

      toast.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(900);
      assert.ok(document.getElementById("kc-fallback-toast"));
      vi.advanceTimersByTime(200);
      assert.equal(document.getElementById("kc-fallback-toast"), null);

      // Focus pauses auto-dismiss; internal focus transfer stays paused; external focusout resumes
      showToast("Focus pause test", { kind: "error", durationMs: 2000, lang: "en" });
      const liveEn = document.getElementById("kc-fallback-toast-live");
      const toastEn = document.getElementById("kc-fallback-toast");
      assert.ok(liveEn && toastEn);
      assert.equal(liveEn.getAttribute("aria-label"), "Notifications");
      assert.equal(liveEn.getAttribute("aria-live"), "assertive");
      const closeBtnEn = toastEn.querySelector<HTMLButtonElement>(
        "button.kc-fallback-toast-close",
      )!;
      assert.equal(closeBtnEn.getAttribute("aria-label"), "Close");

      toastEn.dispatchEvent(new FocusEvent("focusin"));
      vi.advanceTimersByTime(5000);
      assert.ok(document.getElementById("kc-fallback-toast"));
      toastEn.dispatchEvent(new FocusEvent("focusout", { relatedTarget: closeBtnEn }));
      vi.advanceTimersByTime(5000);
      assert.ok(document.getElementById("kc-fallback-toast"));

      // Moving focus outside the toast while not hovered resumes timer and dismisses
      toastEn.dispatchEvent(new FocusEvent("focusout", { relatedTarget: document.body }));
      vi.advanceTimersByTime(2500);
      assert.equal(document.getElementById("kc-fallback-toast"), null);

      // Hovering while focused: mouseleave stays paused until focus leaves; close button dismisses immediately
      document.documentElement.lang = "de-DE";
      showToast("Lang from document", { kind: "warning", durationMs: 2000 });
      const docLangToast = document.getElementById("kc-fallback-toast")!;
      assert.equal(
        docLangToast.querySelector("button.kc-fallback-toast-close")?.getAttribute("aria-label"),
        "Schließen",
      );
      docLangToast.dispatchEvent(new MouseEvent("mouseenter"));
      docLangToast.dispatchEvent(new FocusEvent("focusin"));
      docLangToast.dispatchEvent(new MouseEvent("mouseleave"));
      vi.advanceTimersByTime(5000);
      assert.ok(document.getElementById("kc-fallback-toast"));
      docLangToast.querySelector<HTMLButtonElement>("button.kc-fallback-toast-close")!.click();
      assert.equal(document.getElementById("kc-fallback-toast"), null);

      // Clicking toast body also dismisses immediately; host in viewless document dispatches cleanly
      const viewlessDoc = document.implementation.createHTMLDocument("viewless");
      const viewlessHost = viewlessDoc.createElement("div");
      viewlessDoc.body.appendChild(viewlessHost);
      showToast("Body click dismiss", { host: viewlessHost, durationMs: 0 });
      const bodyToast = viewlessDoc.getElementById("kc-fallback-toast")!;
      assert.ok(bodyToast);
      bodyToast.click();
      assert.equal(viewlessDoc.getElementById("kc-fallback-toast"), null);

      // Dispatching on an EventTarget when window is unavailable still delivers to host
      const orphanHost = new EventTarget();
      let orphanCount = 0;
      orphanHost.addEventListener("hass-notification", () => {
        orphanCount += 1;
      });
      const origWin = globalThis.window;
      vi.stubGlobal("window", undefined);
      try {
        showToast("Windowless dispatch", { host: orphanHost, disableFallback: true });
        assert.equal(orphanCount, 1);
      } finally {
        vi.stubGlobal("window", origWin);
      }
      document.documentElement.lang = "";

      // Escape dismisses active toast (ignoring modified Escape)
      showToast("Escape dismiss", { durationMs: MAX_TOAST_DURATION_MS + 10_000 });
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", shiftKey: true }));
      assert.ok(document.getElementById("kc-fallback-toast"));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
      assert.equal(document.getElementById("kc-fallback-toast"), null);

      // Re-entrant dismissal inside hass-notification listener prevents stale fallback mount
      const onNotif = (): void => {
        dismissFallbackToast();
      };
      window.addEventListener("hass-notification", onNotif);
      try {
        showToast("Suppressed by re-entrant dismiss", { durationMs: 0 });
        assert.equal(document.getElementById("kc-fallback-toast"), null);
      } finally {
        window.removeEventListener("hass-notification", onNotif);
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
