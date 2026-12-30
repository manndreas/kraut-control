/**
 * Global Vitest setup for KrautControl Lit frontend tests.
 *
 * Vitest's `happy-dom` environment already exposes `window`, `document`,
 * `customElements`, `HTMLElement`, `ShadowRoot`, and `CSSStyleSheet`.
 * This setup installs the deterministic local `fetch` mock for Field Guide
 * locale JSON files and enforces fault-isolated LIFO teardown after every
 * test so a failure in one cleanup step never skips remaining restorations
 * or poisons subsequent tests in the same worker.
 */

import { afterEach, vi } from "vitest";

import { dismissFallbackToast } from "../src/toast.ts";
import { cleanupDom, installLocaleFetchMock } from "./dom_helper.ts";

// happy-dom exposes a stub IntersectionObserver that never computes viewport
// geometry. Remove it by default so components fall back to eager hydration;
// tests verifying IntersectionObserver behavior install their own fake.
Reflect.deleteProperty(globalThis, "IntersectionObserver");

const _initialDocument = document;
const _initialHref = window.location.href;
const _initialUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
const _initialHistoryState: unknown = window.history.state;
const _initialDocLang = document.documentElement.getAttribute("lang");
const _initialHiddenDesc = Object.getOwnPropertyDescriptor(document, "hidden");
const _initialVisibilityDesc = Object.getOwnPropertyDescriptor(document, "visibilityState");

installLocaleFetchMock();

function _readDocument(): Document | null {
  try {
    return typeof document !== "undefined" && document !== null ? document : null;
  } catch {
    return null;
  }
}

function _readBody(doc: Document | null): HTMLElement | null {
  if (!doc) return null;
  try {
    return doc.body ?? null;
  } catch {
    return null;
  }
}

function _clearBody(body: HTMLElement): void {
  if (typeof body.replaceChildren === "function") {
    body.replaceChildren();
  } else {
    body.innerHTML = "";
  }
}

function _restoreOwnProperty(
  target: object,
  key: PropertyKey,
  original: PropertyDescriptor | undefined,
): void {
  if (original) {
    Object.defineProperty(target, key, original);
  } else if (Object.hasOwn(target, key)) {
    Reflect.deleteProperty(target, key);
  }
}

function _clearStorage(key: "localStorage" | "sessionStorage"): void {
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

  // 1. Unmount tracked nodes, fallback toast, and untracked DOM first while fake
  // timers and global stubs are still active so `disconnectedCallback` tears
  // down cleanly (strict LIFO teardown).
  runStep(cleanupDom);

  const preDoc = _readDocument();
  const preBody = _readBody(preDoc);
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
      _clearBody(preBody);
    } catch (err) {
      hasPreBodyErr = true;
      preBodyErr = err;
    }
  }

  // 2. Restore timers, global stubs, spies, and IntersectionObserver in isolated steps.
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

  // 3. Re-run fallback toast & body cleanup if `document` or `document.body` was
  // stubbed/spied during the test or if pre-unstub cleanup threw against stubs.
  const postDoc = _readDocument();
  const postBody = _readBody(postDoc);
  if (preToastFailed || postDoc !== preDoc) {
    runStep(dismissFallbackToast);
  }
  if (postBody && postBody !== preBody) {
    runStep(() => {
      _clearBody(postBody);
    });
  } else if (hasPreBodyErr) {
    recordError(preBodyErr);
    if (postBody && postBody.childNodes.length > 0) {
      runStep(() => {
        _clearBody(postBody);
      });
    }
  }
  if (postDoc !== _initialDocument) {
    runStep(() => {
      const initialBody = _readBody(_initialDocument);
      if (initialBody) {
        _clearBody(initialBody);
      }
    });
  }

  // 4. Restore document visibility properties, `<html lang>`, history state, Web Storage,
  // and the deterministic Field Guide locale `fetch` mock.
  runStep(() => {
    _restoreOwnProperty(_initialDocument, "hidden", _initialHiddenDesc);
  });
  runStep(() => {
    _restoreOwnProperty(_initialDocument, "visibilityState", _initialVisibilityDesc);
  });
  runStep(() => {
    if (_initialDocLang === null) {
      _initialDocument.documentElement.removeAttribute("lang");
    } else {
      _initialDocument.documentElement.setAttribute("lang", _initialDocLang);
    }
  });
  runStep(() => {
    if (window.location.href !== _initialHref || window.history.state !== _initialHistoryState) {
      window.history.replaceState(_initialHistoryState, "", _initialUrl);
    }
  });
  runStep(() => {
    _clearStorage("localStorage");
  });
  runStep(() => {
    _clearStorage("sessionStorage");
  });
  runStep(() => {
    installLocaleFetchMock();
  });

  if (hasErr) {
    throw firstErr;
  }
});
