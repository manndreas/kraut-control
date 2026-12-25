/**
 * Global Vitest setup for KrautControl Lit frontend tests.
 *
 * Vitest's `happy-dom` environment already exposes `window`, `document`,
 * `customElements`, `HTMLElement`, `ShadowRoot`, and `CSSStyleSheet`.
 * This setup installs the deterministic local `fetch` mock for Field Guide
 * locale JSON files and enforces strict LIFO teardown after every test.
 */

import { afterEach, vi } from "vitest";

import { dismissFallbackToast } from "../src/toast.ts";
import { cleanupDom, installLocaleFetchMock } from "./dom_helper.ts";

// happy-dom exposes a stub IntersectionObserver that never computes viewport
// geometry. Remove it by default so components fall back to eager hydration;
// tests verifying IntersectionObserver behavior install their own fake.
Reflect.deleteProperty(globalThis, "IntersectionObserver");

installLocaleFetchMock();

afterEach(() => {
  // Unmount tracked nodes, fallback toast, and untracked DOM first while fake
  // timers and global stubs are still active so `disconnectedCallback` tears
  // down cleanly (strict LIFO teardown).
  try {
    cleanupDom();
  } finally {
    const hadDoc = typeof document !== "undefined" && Boolean(document.body);
    dismissFallbackToast();
    if (hadDoc) {
      document.body.innerHTML = "";
    }
    vi.useRealTimers();
    vi.unstubAllGlobals();
    if (!hadDoc) {
      dismissFallbackToast();
      if (typeof document !== "undefined" && document.body) {
        document.body.innerHTML = "";
      }
    }
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
    vi.restoreAllMocks();
    window.localStorage?.clear();
    window.sessionStorage?.clear();
    installLocaleFetchMock();
  }
});
