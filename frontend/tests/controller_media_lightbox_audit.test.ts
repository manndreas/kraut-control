import type { ReactiveController, ReactiveControllerHost } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MediaLightboxController } from "../src/controllers/media_lightbox.ts";

class DeferredHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public isConnected = true;
  public shadowRoot: ShadowRoot | null = null;
  public updates = 0;
  private _pendingResolvers: Array<(value: boolean) => void> = [];
  private _deferred = false;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((item) => item !== controller);
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  setDeferred(deferred: boolean): void {
    this._deferred = deferred;
  }

  flushUpdates(): void {
    const resolvers = this._pendingResolvers.splice(0);
    for (const resolve of resolvers) {
      resolve(true);
    }
  }

  get updateComplete(): Promise<boolean> {
    if (!this._deferred) {
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      this._pendingResolvers.push(resolve);
    });
  }
}

interface TestDomFixture {
  host: DeferredHost;
  container: HTMLDivElement;
  shadow: ShadowRoot;
  dialog: HTMLDialogElement;
  triggerBtn: HTMLButtonElement;
  closeBtn: HTMLButtonElement;
  extraBtn: HTMLButtonElement;
  fallbackDisabledBtn: HTMLButtonElement;
  fallbackHiddenBtn: HTMLButtonElement;
  fallbackBtn: HTMLButtonElement;
  focused: string[];
  cleanup: () => void;
}

function createDomFixture(): TestDomFixture {
  const container = document.createElement("div");
  const shadow = container.attachShadow({ mode: "open" });
  const dialog = document.createElement("dialog");
  dialog.className = "kc-lightbox-dialog";

  const triggerBtn = document.createElement("button");
  triggerBtn.setAttribute("data-trigger", "true");
  const closeBtn = document.createElement("button");
  closeBtn.setAttribute("data-close-lightbox", "true");
  const extraBtn = document.createElement("button");
  extraBtn.setAttribute("data-extra", "true");

  const fallbackDisabledBtn = document.createElement("button");
  fallbackDisabledBtn.setAttribute("data-fallback", "true");
  fallbackDisabledBtn.disabled = true;

  const fallbackHiddenBtn = document.createElement("button");
  fallbackHiddenBtn.setAttribute("data-fallback", "true");
  fallbackHiddenBtn.hidden = true;

  const fallbackBtn = document.createElement("button");
  fallbackBtn.setAttribute("data-fallback", "true");

  dialog.append(closeBtn, extraBtn);
  shadow.append(triggerBtn, fallbackDisabledBtn, fallbackHiddenBtn, fallbackBtn, dialog);
  document.body.appendChild(container);

  const focused: string[] = [];
  triggerBtn.focus = () => {
    focused.push("trigger");
  };
  closeBtn.focus = () => {
    focused.push("close");
  };
  extraBtn.focus = () => {
    focused.push("extra");
  };
  fallbackDisabledBtn.focus = () => {
    focused.push("fallback-disabled");
  };
  fallbackHiddenBtn.focus = () => {
    focused.push("fallback-hidden");
  };
  fallbackBtn.focus = () => {
    focused.push("fallback");
  };

  const host = new DeferredHost();
  host.shadowRoot = shadow;

  return {
    host,
    container,
    shadow,
    dialog,
    triggerBtn,
    closeBtn,
    extraBtn,
    fallbackDisabledBtn,
    fallbackHiddenBtn,
    fallbackBtn,
    focused,
    cleanup: () => {
      container.remove();
    },
  };
}

function setActiveElement(target: object, element: Element | null): void {
  Object.defineProperty(target, "activeElement", {
    configurable: true,
    get: () => element,
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("MediaLightboxController lifecycle and listener cleanup", () => {
  it("attaches window capture keydown only while open and connected, and handles duplicate connects/disconnects", () => {
    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");

    const host = new DeferredHost();
    const lb = new MediaLightboxController<{ id: number }>(host);

    // Connecting while closed must not attach a global keydown listener
    lb.hostConnected();
    lb.hostConnected();
    expect(addSpy).not.toHaveBeenCalledWith("keydown", expect.any(Function), true);

    // Opening while disconnected does not attach until hostConnected() runs
    host.isConnected = false;
    lb.open({ id: 1 });
    expect(lb.isOpen).toBe(true);
    expect(addSpy).not.toHaveBeenCalledWith("keydown", expect.any(Function), true);

    // Connecting while open attaches exactly once even on repeated hostConnected() calls
    host.isConnected = true;
    lb.hostConnected();
    lb.hostConnected();
    expect(
      addSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
    ).toHaveLength(1);

    // Disconnecting removes the listener cleanly and is idempotent on repeated calls
    lb.hostDisconnected();
    lb.hostDisconnected();
    expect(
      removeSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
    ).toHaveLength(1);

    // Keyboard events while disconnected do not close the lightbox
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(lb.isOpen).toBe(true);

    // Reconnecting re-attaches the listener and Escape closes & detaches it
    lb.hostConnected();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(lb.isOpen).toBe(false);
    expect(
      removeSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
    ).toHaveLength(2);
  });

  it("detaches an attached listener if hostConnected runs while host.isConnected is false", () => {
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const host = new DeferredHost();
    const lb = new MediaLightboxController<string>(host);

    lb.open("item-1");
    host.isConnected = false;
    lb.hostConnected();

    expect(
      removeSpy.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true),
    ).toHaveLength(1);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(lb.isOpen).toBe(true);
  });

  it("tolerates SSR environments where window or document is undefined", () => {
    const host = new DeferredHost();
    const lb = new MediaLightboxController<string>(host);

    // Open while window exists, then lose window before disconnect to cover detach guard
    lb.open("live");
    vi.stubGlobal("window", undefined);
    vi.stubGlobal("document", undefined);

    expect(() => lb.hostDisconnected()).not.toThrow();
    expect(() => lb.hostConnected()).not.toThrow();
    expect(() => lb.close(false)).not.toThrow();
    expect(() => lb.open("ssr")).not.toThrow();
    expect(lb.isOpen).toBe(true);
    expect(() => lb.close(false)).not.toThrow();
    expect(lb.isOpen).toBe(false);
  });
});

describe("MediaLightboxController state guards and focus restoration", () => {
  it("guards update() and focusWhileOpen() when closed and keeps double close() idempotent", async () => {
    const fx = createDomFixture();
    try {
      fx.host.setDeferred(true);
      setActiveElement(fx.shadow, fx.triggerBtn);
      let onCloseCalls = 0;
      const lb = new MediaLightboxController<number>(fx.host, {
        returnFallbackSelector: '[data-fallback="true"]',
        onClose: () => {
          onCloseCalls += 1;
        },
      });

      // update(), focusWhileOpen(), and close() on a closed lightbox are clean no-ops
      lb.update(99);
      lb.focusWhileOpen('[data-extra="true"]');
      lb.close(true);
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(lb.isOpen).toBe(false);
      expect(lb.media).toBeNull();
      expect(fx.host.updates).toBe(0);
      expect(onCloseCalls).toBe(0);
      expect(fx.focused).toEqual([]);

      // Open with falsy non-null payload `0`, then double-close synchronously before render settles
      lb.open(0);
      expect(lb.isOpen).toBe(true);
      expect(lb.media).toBe(0);
      // Empty selector in focusWhileOpen is ignored without invalidating initial open focus
      lb.focusWhileOpen("");

      const updatesBeforeClose = fx.host.updates;
      lb.close(true);
      lb.close(true);
      expect(onCloseCalls).toBe(1);
      expect(fx.host.updates).toBe(updatesBeforeClose + 1);

      // Flush deferred microtasks: original trigger focus is preserved (not overwritten by fallback)
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual(["trigger"]);

      // reset() after close(true) cancels the pending focus restoration cleanly
      lb.open(1);
      fx.host.flushUpdates();
      await Promise.resolve();
      fx.focused.length = 0;

      lb.close(true);
      lb.reset();
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);
    } finally {
      fx.cleanup();
    }
  });

  it("cancels queued focus tasks on disconnect and skips non-interactive targets", async () => {
    const fx = createDomFixture();
    try {
      fx.host.setDeferred(true);
      setActiveElement(fx.shadow, fx.triggerBtn);
      const lb = new MediaLightboxController<string>(fx.host, {
        returnFallbackSelector: '[data-fallback="true"]',
      });

      // Disconnect invalidates queued open-focus even if host reconnects before updateComplete resolves
      lb.open("a");
      lb.hostDisconnected();
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);

      // Setting host.isConnected = false cancels pending focusWhileOpen and close focus restoration
      lb.hostConnected();
      lb.focusWhileOpen('[data-extra="true"]');
      fx.host.isConnected = false;
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);

      fx.host.isConnected = true;
      lb.close(true);
      fx.host.isConnected = false;
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);

      // focusWhileOpen skips disabled targets safely
      fx.host.isConnected = true;
      fx.extraBtn.disabled = true;
      lb.open("b");
      lb.focusWhileOpen('[data-extra="true"]');
      fx.host.flushUpdates();
      await Promise.resolve();
      expect(fx.focused).toEqual([]);
      lb.reset();
    } finally {
      fx.cleanup();
    }
  });

  it("captures triggers across nested Shadow DOM and light DOM, ignores document.body/html, and skips disabled/hidden fallbacks", async () => {
    const fx = createDomFixture();
    const externalBtn = document.createElement("button");
    document.body.appendChild(externalBtn);
    const nestedHost = document.createElement("div");
    const nestedShadow = nestedHost.attachShadow({ mode: "open" });
    const nestedBtn = document.createElement("button");
    nestedShadow.appendChild(nestedBtn);
    fx.shadow.appendChild(nestedHost);

    try {
      externalBtn.focus = () => {
        fx.focused.push("external");
      };
      nestedBtn.focus = () => {
        fx.focused.push("nested");
      };

      const lb = new MediaLightboxController<string>(fx.host, {
        returnFallbackSelector: '[data-fallback="true"]',
      });

      // 1) Nested Shadow DOM trigger is pierced and restored directly
      setActiveElement(fx.shadow, nestedHost);
      setActiveElement(nestedShadow, nestedBtn);
      lb.open("nested");
      await Promise.resolve();
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("nested");

      // 2) Disabled trigger falls back to first enabled, visible fallback (skipping disabled & hidden)
      setActiveElement(fx.shadow, fx.triggerBtn);
      lb.open("disabled-trigger");
      await Promise.resolve();
      fx.triggerBtn.disabled = true;
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("fallback");

      // 3) When shadow activeElement is null and document.activeElement is a light-DOM button, capture it
      setActiveElement(fx.shadow, null);
      setActiveElement(document, externalBtn);
      lb.open("external-trigger");
      await Promise.resolve();
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("external");

      // 4) When document.activeElement is document.body or document.documentElement, fall through to fallback
      setActiveElement(document, document.body);
      lb.open("body-active");
      await Promise.resolve();
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("fallback");

      setActiveElement(document, document.documentElement);
      lb.open("html-active");
      await Promise.resolve();
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.at(-1)).toBe("fallback");

      // 5) When all fallback candidates are disabled/hidden, close completes cleanly without focusing
      fx.fallbackBtn.disabled = true;
      const beforeNoFallback = fx.focused.length;
      lb.open("no-interactive-fallback");
      await Promise.resolve();
      lb.close(true);
      await Promise.resolve();
      expect(fx.focused.length).toBe(beforeNoFallback + 1); // only open's "close"

      // 6) Without returnFallbackSelector or with null shadowRoot, close finishes cleanly
      const bareHost = new DeferredHost();
      const bareLb = new MediaLightboxController<string>(bareHost);
      setActiveElement(document, null);
      bareLb.open("bare");
      await Promise.resolve();
      bareLb.close(true);
      await Promise.resolve();
      expect(bareLb.isOpen).toBe(false);
    } finally {
      externalBtn.remove();
      fx.cleanup();
    }
  });

  it("handles throwing activeElement getters, self-referential shadow mocks, and throwing onClose safely", async () => {
    const fx = createDomFixture();
    try {
      const brokenHost = new DeferredHost();
      brokenHost.shadowRoot = {
        get activeElement(): Element | null {
          throw new Error("ShadowRoot activeElement unavailable");
        },
        querySelector: () => null,
        querySelectorAll: () => [] as unknown as NodeListOf<Element>,
      } as unknown as ShadowRoot;

      const steps: number[] = [];
      const brokenLb = new MediaLightboxController<number>(brokenHost, {
        canStep: () => true,
        onStep: (delta) => steps.push(delta),
        onClose: () => {
          throw new Error("onClose failure");
        },
      });

      setActiveElement(document, document.body);
      brokenLb.open(0);
      expect(brokenLb.isOpen).toBe(true);

      // Arrow navigation still works when shadowRoot.activeElement throws
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      expect(steps).toEqual([1]);

      // Even if onClose throws, state is closed, listener is detached, and requestUpdate still ran
      const updatesBefore = brokenHost.updates;
      expect(() => brokenLb.close(true)).toThrow("onClose failure");
      expect(brokenLb.isOpen).toBe(false);
      expect(brokenHost.updates).toBe(updatesBefore + 1);

      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      expect(steps).toEqual([1]);

      // Self-referential shadowRoot.activeElement mock terminates without infinite recursion
      const cyclicEl = document.createElement("div");
      Object.defineProperty(cyclicEl, "shadowRoot", {
        configurable: true,
        get: () => ({ activeElement: cyclicEl }),
      });
      setActiveElement(fx.shadow, cyclicEl);
      const cyclicLb = new MediaLightboxController<string>(fx.host);
      cyclicLb.open("cyclic");
      expect(cyclicLb.isOpen).toBe(true);
      cyclicLb.reset();
    } finally {
      fx.cleanup();
    }
  });
});

describe("MediaLightboxController keyboard navigation and editable/modifier guards", () => {
  it("ignores IME composition, modifier combos, Shift+Arrow, unrelated keys, and missing dialog/onStep", () => {
    const fx = createDomFixture();
    try {
      const steps: Array<{ delta: -1 | 1; media: number }> = [];
      const lb = new MediaLightboxController<number>(fx.host, {
        canStep: () => true,
        onStep: (delta, media) => steps.push({ delta, media }),
      });
      setActiveElement(fx.shadow, fx.closeBtn);
      lb.open(0);

      // IME composition ignores Escape, Tab, and Arrow keys
      for (const key of ["Escape", "Tab", "ArrowLeft", "ArrowRight"]) {
        const ev = new KeyboardEvent("keydown", { key, isComposing: true, cancelable: true });
        window.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
      }
      expect(lb.isOpen).toBe(true);
      expect(steps).toEqual([]);

      // Modifier keys (alt/ctrl/meta) ignore Escape, Tab, and Arrows
      for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }] as const) {
        const escEv = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, ...mod });
        const tabEv = new KeyboardEvent("keydown", { key: "Tab", cancelable: true, ...mod });
        const arrEv = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true, ...mod });
        window.dispatchEvent(escEv);
        window.dispatchEvent(tabEv);
        window.dispatchEvent(arrEv);
        expect(escEv.defaultPrevented).toBe(false);
        expect(tabEv.defaultPrevented).toBe(false);
        expect(arrEv.defaultPrevented).toBe(false);
      }
      expect(lb.isOpen).toBe(true);

      // Shift+Arrow does not step (preserves text selection), while Shift+Tab still traps focus
      const shiftArrow = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        shiftKey: true,
        cancelable: true,
      });
      window.dispatchEvent(shiftArrow);
      expect(shiftArrow.defaultPrevented).toBe(false);
      expect(steps).toEqual([]);

      const shiftTab = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      });
      window.dispatchEvent(shiftTab);
      expect(shiftTab.defaultPrevented).toBe(true);

      // Unrelated keys are ignored without preventing default
      const enterEv = new KeyboardEvent("keydown", { key: "Enter", cancelable: true });
      window.dispatchEvent(enterEv);
      expect(enterEv.defaultPrevented).toBe(false);

      // Plain ArrowLeft/ArrowRight work even for falsy media payload `0` and stop propagation
      let docSawArrow = false;
      const onDocKey = (): void => {
        docSawArrow = true;
      };
      document.addEventListener("keydown", onDocKey);
      try {
        const leftEv = new KeyboardEvent("keydown", {
          key: "ArrowLeft",
          bubbles: true,
          cancelable: true,
        });
        document.dispatchEvent(leftEv);
        expect(leftEv.defaultPrevented).toBe(true);
        expect(docSawArrow).toBe(false);
        expect(steps).toEqual([{ delta: -1, media: 0 }]);
      } finally {
        document.removeEventListener("keydown", onDocKey);
      }

      // Tab with missing dialog or null shadowRoot does not throw or prevent default
      fx.dialog.remove();
      const tabNoDialog = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      window.dispatchEvent(tabNoDialog);
      expect(tabNoDialog.defaultPrevented).toBe(false);

      fx.host.shadowRoot = null;
      const tabNoShadow = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
      window.dispatchEvent(tabNoShadow);
      expect(tabNoShadow.defaultPrevented).toBe(false);

      // Escape still closes when media is `0`
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      expect(lb.isOpen).toBe(false);

      // canStep true without onStep must not call preventDefault
      const noStepLb = new MediaLightboxController<string>(fx.host, {
        canStep: () => true,
      });
      noStepLb.open("only");
      const arrowNoHandler = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
      window.dispatchEvent(arrowNoHandler);
      expect(arrowNoHandler.defaultPrevented).toBe(false);
      noStepLb.reset();
    } finally {
      fx.cleanup();
    }
  });

  it("suppresses arrow stepping in textarea, select, contenteditable, nested Shadow DOM inputs, and light-DOM inputs", () => {
    const fx = createDomFixture();
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editableDiv = document.createElement("div");
    editableDiv.setAttribute("contenteditable", "true");
    const nestedInputHost = document.createElement("div");
    const nestedShadow = nestedInputHost.attachShadow({ mode: "open" });
    const nestedInput = document.createElement("input");
    nestedShadow.appendChild(nestedInput);

    const lightInput = document.createElement("input");
    document.body.appendChild(lightInput);
    fx.dialog.append(textarea, select, editableDiv, nestedInputHost);

    try {
      const steps: number[] = [];
      const lb = new MediaLightboxController<string>(fx.host, {
        canStep: () => true,
        onStep: (delta) => steps.push(delta),
      });
      lb.open("photo-1");

      // Shadow DOM <textarea>, <select>, and [contenteditable="true"]
      for (const el of [textarea, select, editableDiv]) {
        setActiveElement(fx.shadow, el);
        const ev = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
        window.dispatchEvent(ev);
        expect(ev.defaultPrevented).toBe(false);
      }

      // Nested Shadow DOM <input>
      setActiveElement(fx.shadow, nestedInputHost);
      setActiveElement(nestedShadow, nestedInput);
      const nestedEv = new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true });
      window.dispatchEvent(nestedEv);
      expect(nestedEv.defaultPrevented).toBe(false);

      // Light-DOM <input> active when shadowRoot.activeElement is null
      setActiveElement(fx.shadow, null);
      setActiveElement(document, lightInput);
      const lightEv = new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true });
      window.dispatchEvent(lightEv);
      expect(lightEv.defaultPrevented).toBe(false);

      // Event dispatched directly on an unfocused <input> (composedPath[0])
      setActiveElement(document, document.body);
      const composedEv = new KeyboardEvent("keydown", {
        key: "ArrowLeft",
        bubbles: true,
        composed: true,
        cancelable: true,
      });
      nestedInput.dispatchEvent(composedEv);
      expect(composedEv.defaultPrevented).toBe(false);

      expect(steps).toEqual([]);
      lb.reset();
    } finally {
      lightInput.remove();
      fx.cleanup();
    }
  });
});
