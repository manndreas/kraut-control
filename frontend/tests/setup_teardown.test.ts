/**
 * Verification tests for global Vitest teardown guarantees in `setup.ts`.
 *
 * Each sequential pair mutates global DOM, document, history, storage, or
 * `fetch` state in the first test and verifies clean automatic restoration
 * at the start of the immediately following test.
 */

import { describe, expect, it, vi } from "vitest";

const BASELINE_HREF = window.location.href;
const BASELINE_STATE: unknown = window.history.state;
const BASELINE_LANG = document.documentElement.getAttribute("lang");
const BASELINE_HIDDEN_DESC = Object.getOwnPropertyDescriptor(document, "hidden");
const BASELINE_VISIBILITY_DESC = Object.getOwnPropertyDescriptor(document, "visibilityState");

describe("Global setup.ts LIFO teardown restoration", () => {
  it("mutates document visibility descriptors, html lang, history, storage, fetch, and stubbed document", () => {
    const marker = document.createElement("div");
    marker.id = "leaked-initial-body-node";
    document.body.appendChild(marker);

    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
    document.documentElement.setAttribute("lang", "de-DE");
    window.history.pushState({ probe: "mutated" }, "", "/kraut-control/mutated?tab=1#top");
    localStorage.setItem("kc_setup_probe", "1");
    sessionStorage.setItem("kc_setup_probe", "2");
    vi.stubGlobal("IntersectionObserver", class FakeIO {});
    globalThis.fetch = vi.fn(async () => new Response("override", { status: 500 }));

    // Stub `document` so pre-unstub body cleanup sees a synthetic document while the
    // real initial document still holds `#leaked-initial-body-node`.
    const fakeBody = {
      childNodes: [],
      replaceChildren: vi.fn(),
    };
    vi.stubGlobal("document", { body: fakeBody });

    expect(window.location.pathname).toBe("/kraut-control/mutated");
    expect(window.history.state).toEqual({ probe: "mutated" });
  });

  it("restores visibility descriptors, html lang, location/history, body, storage, IntersectionObserver, and locale fetch", async () => {
    expect(document.getElementById("leaked-initial-body-node")).toBeNull();
    expect(document.body.childNodes.length).toBe(0);

    expect(Object.getOwnPropertyDescriptor(document, "hidden")).toEqual(BASELINE_HIDDEN_DESC);
    expect(Object.getOwnPropertyDescriptor(document, "visibilityState")).toEqual(
      BASELINE_VISIBILITY_DESC,
    );
    expect(document.hidden).toBe(false);
    expect(document.visibilityState).toBe("visible");

    expect(document.documentElement.getAttribute("lang")).toBe(BASELINE_LANG);
    expect(window.location.href).toBe(BASELINE_HREF);
    expect(window.history.state).toEqual(BASELINE_STATE);

    expect(localStorage.getItem("kc_setup_probe")).toBeNull();
    expect(sessionStorage.getItem("kc_setup_probe")).toBeNull();
    expect("IntersectionObserver" in globalThis).toBe(false);

    const localeRes = await fetch("/kraut_control_static/locale/field_guide/en.json");
    expect(localeRes.status).toBe(200);
  });

  it("clears initial document.body even if globalThis.document stays replaced without vi.stubGlobal", () => {
    const marker = document.createElement("span");
    marker.id = "direct-doc-override-node";
    document.body.appendChild(marker);

    // Replace `document` using vi.stubGlobal + also mutate history state only (same URL).
    window.history.replaceState({ onlyStateChanged: true }, "");
    vi.stubGlobal("document", { body: null });
    expect(window.history.state).toEqual({ onlyStateChanged: true });
  });

  it("restores history.state-only mutations and cleans initial document.body after null-body stub", () => {
    expect(document.getElementById("direct-doc-override-node")).toBeNull();
    expect(document.body.childNodes.length).toBe(0);
    expect(window.history.state).toEqual(BASELINE_STATE);
    expect(window.location.href).toBe(BASELINE_HREF);
  });
});
