import type { ReactiveController } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  AnimationVisibilityController,
  type AnimationVisibilityHost,
} from "../src/controllers/animation_visibility.ts";

interface MockIntersectionObserverInstance {
  readonly callback: IntersectionObserverCallback;
  observed: Element[];
  disconnected: boolean;
}

function createFakeAnimationHost(): {
  host: AnimationVisibilityHost;
  updates: () => number;
  setOwnerDoc: (doc: Document | null) => void;
} {
  let updateCount = 0;
  let ownerDoc: Document | null = document;
  const el = document.createElement("div") as unknown as AnimationVisibilityHost;
  el.addController = (_c: ReactiveController) => {};
  el.removeController = (_c: ReactiveController) => {};
  el.requestUpdate = () => {
    updateCount += 1;
  };
  Object.defineProperty(el, "updateComplete", { value: Promise.resolve(true) });
  Object.defineProperty(el, "ownerDocument", {
    configurable: true,
    get: () => ownerDoc,
  });
  return {
    host: el,
    updates: () => updateCount,
    setOwnerDoc: (doc) => {
      ownerDoc = doc;
    },
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(document, "hidden", { configurable: true, value: false });
  Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
});

describe("AnimationVisibilityController", () => {
  it("pauses animations when off-screen or document hidden and resets cleanly on disconnect", () => {
    const instances: MockIntersectionObserverInstance[] = [];
    class FakeIntersectionObserver {
      public readonly callback: IntersectionObserverCallback;
      public observed: Element[] = [];
      public disconnected = false;

      constructor(cb: IntersectionObserverCallback) {
        this.callback = cb;
        instances.push(this);
      }

      observe(el: Element): void {
        this.observed.push(el);
      }

      disconnect(): void {
        this.disconnected = true;
      }
    }
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);

    const { host, updates } = createFakeAnimationHost();
    const ctrl = new AnimationVisibilityController(host);

    expect(ctrl.paused).toBe(false);
    ctrl.hostConnected();
    expect(instances).toHaveLength(1);
    expect(instances[0].observed).toEqual([host]);
    expect(ctrl.paused).toBe(false);
    expect(updates()).toBe(0);

    // Empty observer callback does not throw or flip state
    instances[0].callback([], instances[0] as unknown as IntersectionObserver);
    expect(ctrl.paused).toBe(false);

    // Scrolled off-screen -> paused
    instances[0].callback(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      instances[0] as unknown as IntersectionObserver,
    );
    expect(ctrl.paused).toBe(true);
    expect(updates()).toBe(1);

    // Document becomes hidden while already off-screen -> paused stays true (no extra requestUpdate)
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(ctrl.paused).toBe(true);
    expect(updates()).toBe(1);

    // Back in viewport while tab still hidden -> remains paused
    instances[0].callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      instances[0] as unknown as IntersectionObserver,
    );
    expect(ctrl.paused).toBe(true);
    expect(updates()).toBe(1);

    // Tab becomes visible -> resumes and requests update
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(ctrl.paused).toBe(false);
    expect(updates()).toBe(2);

    // Re-calling hostConnected() on same doc/observer is idempotent
    ctrl.hostConnected();
    expect(instances).toHaveLength(1);

    // Pause, then disconnect resets optimistic unpaused state and ignores stale observer callbacks
    instances[0].callback(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      instances[0] as unknown as IntersectionObserver,
    );
    expect(ctrl.paused).toBe(true);
    const stale = instances[0];
    ctrl.hostDisconnected();
    expect(stale.disconnected).toBe(true);
    expect(ctrl.paused).toBe(false);

    stale.callback(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      stale as unknown as IntersectionObserver,
    );
    expect(ctrl.paused).toBe(false);
  });

  it("handles missing IntersectionObserver, alternate ownerDocument, and null documents safely", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const { host, setOwnerDoc } = createFakeAnimationHost();
    const ctrl = new AnimationVisibilityController(host);

    const altDoc = document.implementation.createHTMLDocument("alt");
    Object.defineProperty(altDoc, "hidden", { configurable: true, value: true });
    setOwnerDoc(altDoc);
    ctrl.hostConnected();
    expect(ctrl.paused).toBe(true);

    // Switching ownerDocument detaches old listener and tracks new document
    const visibleDoc = document.implementation.createHTMLDocument("vis");
    Object.defineProperty(visibleDoc, "hidden", { configurable: true, value: false });
    Object.defineProperty(visibleDoc, "visibilityState", { configurable: true, value: "visible" });
    setOwnerDoc(visibleDoc);
    ctrl.hostConnected();
    expect(ctrl.paused).toBe(false);

    // Null document when global document is unavailable detaches cleanly
    setOwnerDoc(null);
    vi.stubGlobal("document", undefined);
    ctrl.hostConnected();
    expect(ctrl.paused).toBe(false);
    ctrl.hostDisconnected();
  });
});
