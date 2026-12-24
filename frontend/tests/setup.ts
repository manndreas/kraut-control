/**
 * Global Vitest setup for KrautControl Lit frontend tests.
 *
 * Vitest's `happy-dom` environment already exposes `window`, `document`,
 * `customElements`, `HTMLElement`, `ShadowRoot`, and `CSSStyleSheet`.
 * This setup installs the deterministic local `fetch` mock for Field Guide
 * locale JSON files.
 */

import { afterEach } from "vitest";

import { cleanupDom, installLocaleFetchMock } from "./dom_helper.ts";

// happy-dom exposes a stub IntersectionObserver that never computes viewport
// geometry. Remove it by default so components fall back to eager hydration;
// tests verifying IntersectionObserver behavior install their own fake.
Reflect.deleteProperty(globalThis, "IntersectionObserver");

installLocaleFetchMock();
afterEach(() => {
  cleanupDom();
});
