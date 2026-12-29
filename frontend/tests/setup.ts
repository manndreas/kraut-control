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

function readDocument(): Document | null {
  try {
    return typeof document !== "undefined" && document !== null ? document : null;
  } catch {
    return null;
  }
}

function readBody(doc: Document | null): HTMLElement | null {
  if (!doc) return null;
  try {
    return doc.body ?? null;
  } catch {
    return null;
  }
}

function clearStorage(key: "localStorage" | "sessionStorage"): void {
  const host = typeof window !== "undefined" && window !== null ? window : globalThis;
  const storage = host[key];
  if (typeof storage?.clear === "function") {
    storage.clear();
  }
}

afterEach(() => {
  let hasErr = false;
  let firstErr: unknown;
  const recordError = (err: unknown): void => {
    if (!hasErr) {
      hasErr = true;
      firstErr = err;
    }
  };
  const runStep = (fn: () => void): void => {
    try {
      fn();
    } catch (err) {
      recordError(err);
    }
  };

  // Unmount tracked nodes, fallback toast, and untracked DOM first while fake
  // timers and global stubs are still active so `disconnectedCallback` tears
  // down cleanly (strict LIFO teardown).
  runStep(cleanupDom);

  const preDoc = readDocument();
  const preBody = readBody(preDoc);
  let preToastFailed = false;
  let hasPreBodyErr = false;
  let preBodyErr: unknown;

  try {
    dismissFallbackToast();
  } catch {
    preToastFailed = true;
  }
  if (preBody) {
    try {
      preBody.innerHTML = "";
    } catch (err) {
      hasPreBodyErr = true;
      preBodyErr = err;
    }
  }

  // Restore timers, global stubs, and spies in isolated steps so a failure in
  // one teardown hook can never poison subsequent tests in the same worker.
  runStep(() => {
    vi.useRealTimers();
  });
  runStep(() => {
    vi.unstubAllGlobals();
  });
  runStep(() => {
    vi.restoreAllMocks();
  });
  runStep(() => {
    Reflect.deleteProperty(globalThis, "IntersectionObserver");
  });

  // Re-run fallback toast & body cleanup if `document` or `document.body` was
  // stubbed/spied during the test or if pre-unstub cleanup threw against stubs.
  const postDoc = readDocument();
  const postBody = readBody(postDoc);
  if (preToastFailed || postDoc !== preDoc) {
    runStep(dismissFallbackToast);
  }
  if (postBody && postBody !== preBody) {
    runStep(() => {
      postBody.innerHTML = "";
    });
  } else if (hasPreBodyErr) {
    recordError(preBodyErr);
    if (postBody && postBody.childNodes.length > 0) {
      runStep(() => {
        postBody.innerHTML = "";
      });
    }
  }

  runStep(() => {
    clearStorage("localStorage");
  });
  runStep(() => {
    clearStorage("sessionStorage");
  });
  runStep(() => {
    installLocaleFetchMock();
  });

  if (hasErr) {
    throw firstErr;
  }
});
