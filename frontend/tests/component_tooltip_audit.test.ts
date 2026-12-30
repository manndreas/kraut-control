import { afterEach, describe, expect, it } from "vitest";

import "../src/components/tooltip.ts";
import type { KrautControlTooltip } from "../src/components/tooltip.ts";
import { cleanupDom, mountCard, settle } from "./dom_helper.ts";

function makeRect(partial: Partial<DOMRect> = {}): DOMRect {
  const left = partial.left ?? 100;
  const top = partial.top ?? 100;
  const width = partial.width ?? 160;
  const height = partial.height ?? 40;
  const right = partial.right ?? left + width;
  const bottom = partial.bottom ?? top + height;
  return {
    left,
    right,
    top,
    bottom,
    width,
    height,
    x: partial.x ?? left,
    y: partial.y ?? top,
    toJSON: () => ({}),
  } as DOMRect;
}

afterEach(() => {
  cleanupDom();
});

describe("kc-tooltip lifecycle, listener cleanup, and detached guards", () => {
  it("balances all document/window listeners across repeated connect/disconnect cycles and rejects detached opens", async () => {
    const counts = {
      docAdd: 0,
      docRemove: 0,
      docScrollAdd: 0,
      docScrollRemove: 0,
      winResizeAdd: 0,
      winResizeRemove: 0,
    };
    const origDocAdd = document.addEventListener.bind(document);
    const origDocRemove = document.removeEventListener.bind(document);
    const origWinAdd = window.addEventListener.bind(window);
    const origWinRemove = window.removeEventListener.bind(window);

    document.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (type === "pointerdown" || type === "keydown") counts.docAdd += 1;
      if (type === "scroll" && typeof options === "object" && options?.capture === true) {
        counts.docScrollAdd += 1;
      }
      return origDocAdd(type, listener, options);
    }) as typeof document.addEventListener;
    document.removeEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) => {
      if (type === "pointerdown" || type === "keydown") counts.docRemove += 1;
      if (
        type === "scroll" &&
        (options === true || (typeof options === "object" && options?.capture === true))
      ) {
        counts.docScrollRemove += 1;
      }
      return origDocRemove(type, listener, options);
    }) as typeof document.removeEventListener;
    window.addEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions,
    ) => {
      if (type === "resize") counts.winResizeAdd += 1;
      return origWinAdd(type, listener, options);
    }) as typeof window.addEventListener;
    window.removeEventListener = ((
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions,
    ) => {
      if (type === "resize") counts.winResizeRemove += 1;
      return origWinRemove(type, listener, options);
    }) as typeof window.removeEventListener;

    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.label = "Exhaust";
    tip.text = "Maintains negative pressure";
    try {
      for (let cycle = 0; cycle < 2; cycle += 1) {
        document.body.appendChild(tip);
        await settle(tip);
        const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
        expect(tip.hasAttribute("data-open")).toBe(false);

        btn.click();
        await settle(tip);
        expect(tip.hasAttribute("data-open")).toBe(true);
        expect(counts.docAdd - counts.docRemove).toBe(2);
        expect(counts.winResizeAdd - counts.winResizeRemove).toBe(1);
        expect(counts.docScrollAdd - counts.docScrollRemove).toBe(1);

        tip.remove();
        expect(tip.hasAttribute("data-open")).toBe(false);
        expect(counts.docAdd).toBe(counts.docRemove);
        expect(counts.winResizeAdd).toBe(counts.winResizeRemove);
        expect(counts.docScrollAdd).toBe(counts.docScrollRemove);
      }

      // Triggering events on a detached button must never open or leak global listeners
      const detachedBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
      const before = { ...counts };
      detachedBtn.dispatchEvent(new Event("mouseenter"));
      detachedBtn.dispatchEvent(new Event("focus"));
      detachedBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);
      expect(counts).toEqual(before);

      // Re-attach, open, then clear text synchronously and fire click before microtask settles
      document.body.appendChild(tip);
      await settle(tip);
      const reattachedBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
      reattachedBtn.dispatchEvent(new Event("mouseenter"));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);

      tip.text = "   ";
      reattachedBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);
      expect(tip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();
      expect(counts.docAdd).toBe(counts.docRemove);
      expect(counts.winResizeAdd).toBe(counts.winResizeRemove);
      expect(counts.docScrollAdd).toBe(counts.docScrollRemove);
    } finally {
      tip.remove();
      document.addEventListener = origDocAdd;
      document.removeEventListener = origDocRemove;
      window.addEventListener = origWinAdd;
      window.removeEventListener = origWinRemove;
    }
  });

  it("handles ownerDocument without defaultView, runtime non-string props, and rich->false cleanup", async () => {
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    (tip as unknown as { text: unknown }).text = undefined;
    (tip as unknown as { label: unknown }).label = "   ";
    await mountCard(tip);
    expect(tip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();

    // Rich mode opens even with non-string text and falls back to "Info" for whitespace/non-string label
    tip.rich = true;
    await settle(tip);
    const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    expect(btn.getAttribute("aria-label")).toBe("Info");

    (tip as unknown as { label: unknown }).label = undefined;
    await settle(tip);
    expect(btn.getAttribute("aria-label")).toBe("Info");

    btn.click();
    await settle(tip);
    expect(tip.hasAttribute("data-open")).toBe(true);

    // Turning off rich mode while open closes and removes data-open
    tip.rich = false;
    await settle(tip);
    expect(tip.hasAttribute("data-open")).toBe(false);
    expect(tip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();

    // Verify ownerDocument with defaultView === null never throws on open, resize/layout, or close
    tip.text = "Detached view tooltip";
    await settle(tip);
    const tipBtn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const viewlessDoc = document.implementation.createHTMLDocument("viewless");
    expect(viewlessDoc.defaultView).toBeNull();
    Object.defineProperty(tip, "ownerDocument", {
      configurable: true,
      get: () => viewlessDoc,
    });
    try {
      tipBtn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      expect(tipBtn.getAttribute("aria-expanded")).toBe("true");
      tip.close();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);
    } finally {
      Reflect.deleteProperty(tip, "ownerDocument");
    }
  });
});

describe("kc-tooltip viewport clamping, scroll tracking, and vertical flip", () => {
  it("guards NaN/zero/invalid viewports & rects, clamps subpixels at 360px, and tracks scroll", async () => {
    const scrollParent = document.createElement("div");
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.label = "VPD";
    tip.text = "Leaf vapor pressure deficit target range.";
    scrollParent.appendChild(tip);
    await mountCard(scrollParent);
    await settle(tip);

    const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const bubble = tip.shadowRoot!.querySelector<HTMLElement>("#kc-tip-bubble")!;
    const origInnerWidth = window.innerWidth;
    const origInnerHeight = window.innerHeight;
    const origBubbleRect = bubble.getBoundingClientRect.bind(bubble);
    const origHostRect = tip.getBoundingClientRect.bind(tip);

    try {
      // Non-finite or zero innerWidth skips clamping cleanly
      Object.defineProperty(window, "innerWidth", { configurable: true, value: Number.NaN });
      bubble.getBoundingClientRect = () => makeRect({ left: 300, width: 200 });
      btn.click();
      await settle(tip);
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

      Object.defineProperty(window, "innerWidth", { configurable: true, value: 0 });
      window.dispatchEvent(new Event("resize"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

      // Null / zero-width / NaN bubble rects never write NaNpx
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 0 });
      bubble.getBoundingClientRect = () => null as unknown as DOMRect;
      window.dispatchEvent(new Event("resize"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

      bubble.getBoundingClientRect = () => makeRect({ left: Number.NaN, width: 200 });
      window.dispatchEvent(new Event("resize"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

      bubble.getBoundingClientRect = () => makeRect({ width: 0 });
      window.dispatchEvent(new Event("resize"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

      // Zero innerHeight skips bottom-overflow flip cleanly
      tip.position = "bottom";
      bubble.getBoundingClientRect = () =>
        makeRect({ top: 500, bottom: 540, left: 40, width: 180 });
      await settle(tip);
      expect(bubble.classList.contains("is-bottom")).toBe(true);

      // Subpixel overflow at 360px clamps inward to integer pixels with zero overflow
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 640 });
      tip.position = "top";
      await settle(tip);
      bubble.getBoundingClientRect = () =>
        makeRect({ left: 100.3, right: 352.4, width: 252.1, top: 80, bottom: 120 });
      window.dispatchEvent(new Event("resize"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-1px");

      bubble.getBoundingClientRect = () =>
        makeRect({ left: 7.6, right: 207.6, width: 200, top: 80, bottom: 120 });
      // Ancestor non-bubbling scroll event triggers capture-phase re-clamp
      scrollParent.dispatchEvent(new Event("scroll", { bubbles: false }));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("1px");

      // Ultra-narrow viewport (< 32px) drops horizontal margin to 0
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 24 });
      bubble.getBoundingClientRect = () =>
        makeRect({ left: 4, right: 28, width: 24, top: 80, bottom: 120 });
      document.dispatchEvent(new Event("scroll"));
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-4px");

      // Smart vertical flip: short viewport keeps side with more available space
      Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 240 });
      // Trigger below vertical midpoint -> spaceAbove (142) > spaceBelow (64) -> stay top
      tip.getBoundingClientRect = () => makeRect({ left: 160, top: 150, width: 18, height: 18 });
      bubble.getBoundingClientRect = () =>
        makeRect({ left: 80, right: 260, width: 180, top: -20, bottom: 143 });
      document.dispatchEvent(new Event("scroll"));
      expect(bubble.classList.contains("is-top")).toBe(true);
      expect(bubble.classList.contains("is-bottom")).toBe(false);

      // Trigger near top edge -> spaceBelow (204) > spaceAbove (2) -> flip to bottom
      tip.getBoundingClientRect = () => makeRect({ left: 160, top: 10, width: 18, height: 18 });
      document.dispatchEvent(new Event("scroll"));
      expect(bubble.classList.contains("is-bottom")).toBe(true);
      expect(bubble.classList.contains("is-top")).toBe(false);

      // Bottom-positioned trigger above vertical midpoint -> spaceBelow (154) > spaceAbove (52) -> stay bottom
      tip.position = "bottom";
      tip.getBoundingClientRect = () => makeRect({ left: 160, top: 60, width: 18, height: 18 });
      bubble.getBoundingClientRect = () =>
        makeRect({ left: 80, right: 260, width: 180, top: 85, bottom: 260 });
      await settle(tip);
      expect(bubble.classList.contains("is-bottom")).toBe(true);
      expect(bubble.classList.contains("is-top")).toBe(false);

      // Bottom-positioned trigger near bottom edge -> spaceAbove (192) > spaceBelow (14) -> flip to top
      tip.getBoundingClientRect = () => makeRect({ left: 160, top: 200, width: 18, height: 18 });
      document.dispatchEvent(new Event("scroll"));
      expect(bubble.classList.contains("is-top")).toBe(true);
      expect(bubble.classList.contains("is-bottom")).toBe(false);

      // Non-finite host rect gracefully falls back to flipping
      tip.getBoundingClientRect = () => makeRect({ top: Number.NaN, bottom: Number.NaN });
      document.dispatchEvent(new Event("scroll"));
      expect(bubble.classList.contains("is-top")).toBe(true);

      // Closing detaches scroll listener so subsequent scrolls do not recalculate
      tip.close();
      await settle(tip);
      let rectCalls = 0;
      bubble.getBoundingClientRect = () => {
        rectCalls += 1;
        return makeRect({ left: 300, width: 200 });
      };
      scrollParent.dispatchEvent(new Event("scroll", { bubbles: false }));
      window.dispatchEvent(new Event("scroll"));
      expect(rectCalls).toBe(0);
    } finally {
      bubble.getBoundingClientRect = origBubbleRect;
      tip.getBoundingClientRect = origHostRect;
      Object.defineProperty(window, "innerWidth", { configurable: true, value: origInnerWidth });
      Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
    }
  });
});

describe("kc-tooltip accessibility, Escape isolation, focus return, and WCAG tokens", () => {
  it("consumes Escape before foreign dialogs/listeners without closing them and respects defaultPrevented/isComposing", async () => {
    const dialog = document.createElement("div");
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.label = "Safety";
    tip.text = "P0 thermal shutoff active.";
    dialog.appendChild(tip);
    await mountCard(dialog);
    await settle(tip);

    const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const bubble = tip.shadowRoot!.querySelector<HTMLElement>("#kc-tip-bubble")!;
    let dialogEscapes = 0;
    let docBubbleEscapes = 0;
    let winBubbleEscapes = 0;
    const onDialogEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") dialogEscapes += 1;
    };
    const onDocBubbleEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") docBubbleEscapes += 1;
    };
    const onWinBubbleEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") winBubbleEscapes += 1;
    };
    dialog.addEventListener("keydown", onDialogEsc);
    document.addEventListener("keydown", onDocBubbleEsc);
    window.addEventListener("keydown", onWinBubbleEsc);

    try {
      btn.click();
      await settle(tip);
      expect(btn.getAttribute("aria-describedby")).toBe("kc-tip-bubble");
      expect(btn.getAttribute("aria-controls")).toBeNull();
      expect(bubble.getAttribute("role")).toBe("tooltip");

      // IME composing Escape and already-defaultPrevented Escape must not dismiss tooltip
      const composingEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
        isComposing: true,
      });
      dialog.dispatchEvent(composingEsc);
      await settle(tip);
      expect(bubble.classList.contains("is-open")).toBe(true);

      const preventedEsc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      preventedEsc.preventDefault();
      dialog.dispatchEvent(preventedEsc);
      await settle(tip);
      expect(bubble.classList.contains("is-open")).toBe(true);

      dialogEscapes = 0;
      docBubbleEscapes = 0;
      winBubbleEscapes = 0;

      // Active Escape closes tooltip, sets defaultPrevented, and blocks foreign dialog/document/window listeners
      const esc = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(esc);
      await settle(tip);
      expect(esc.defaultPrevented).toBe(true);
      expect(bubble.classList.contains("is-open")).toBe(false);
      expect(dialogEscapes).toBe(0);
      expect(docBubbleEscapes).toBe(0);
      expect(winBubbleEscapes).toBe(0);
    } finally {
      dialog.removeEventListener("keydown", onDialogEsc);
      document.removeEventListener("keydown", onDocBubbleEsc);
      window.removeEventListener("keydown", onWinBubbleEsc);
    }
  });

  it("restores focus to trigger on Escape from rich slotted content (including inside Shadow DOM) and closes pinned rich tooltips on external Tab exit", async () => {
    const host = document.createElement("div");
    const hostShadow = host.attachShadow({ mode: "open" });
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.rich = true;
    tip.label = "Priority Stack";

    const nestedWidget = document.createElement("div");
    const nestedShadow = nestedWidget.attachShadow({ mode: "open" });
    const nestedBtn = document.createElement("button");
    nestedBtn.type = "button";
    nestedBtn.textContent = "Nested Shadow Action";
    nestedShadow.appendChild(nestedBtn);
    nestedWidget.slot = "content";

    const slotLink = document.createElement("a");
    slotLink.slot = "content";
    slotLink.href = "#ch10";
    slotLink.textContent = "Learn more";

    tip.append(nestedWidget, slotLink);
    const externalBtn = document.createElement("button");
    externalBtn.type = "button";
    hostShadow.append(tip, externalBtn);
    await mountCard(host);
    await settle(tip);

    const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const bubble = tip.shadowRoot!.querySelector<HTMLElement>("#kc-tip-bubble")!;

    // Rich mode statically wires aria-controls to the popover and omits aria-describedby
    expect(btn.getAttribute("aria-controls")).toBe("kc-tip-bubble");
    btn.click();
    await settle(tip);
    expect(btn.getAttribute("aria-controls")).toBe("kc-tip-bubble");
    expect(btn.getAttribute("aria-describedby")).toBeNull();
    expect(bubble.getAttribute("role")).toBe("region");

    // Focus entering nested shadow component inside slot="content" keeps tooltip open
    btn.dispatchEvent(new FocusEvent("blur", { relatedTarget: nestedBtn }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(true);

    // Focus leaving tooltip with relatedTarget === null (non-focusable click) keeps pinned rich tooltip open
    bubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: null }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(true);

    // Focusing slotted link and pressing Escape closes tooltip and returns focus to trigger without re-opening
    slotLink.focus();
    expect(hostShadow.activeElement).toBe(slotLink);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(false);
    expect(tip.shadowRoot!.activeElement).toBe(btn);

    // Subsequent normal focus on trigger still opens tooltip
    btn.dispatchEvent(new FocusEvent("focus"));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(true);

    // Escape while focus is already on trigger closes without stealing or re-opening
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(false);

    // Pinned rich tooltip closes when keyboard Tab/focus exits to an external focusable element
    btn.click();
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(true);
    bubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: externalBtn }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(false);

    // External shadow node is recognized as outside tooltip
    const outsideHost = document.createElement("div");
    const outsideShadow = outsideHost.attachShadow({ mode: "open" });
    const outsideShadowBtn = document.createElement("button");
    outsideShadow.appendChild(outsideShadowBtn);
    await mountCard(outsideHost);
    btn.click();
    await settle(tip);
    bubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: outsideShadowBtn }));
    await settle(tip);
    expect(bubble.classList.contains("is-open")).toBe(false);
  });

  it("prevents default summary toggling on trigger click and enforces WCAG contrast, border-box clamping, and reduced-motion styles", async () => {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.label = "Details help";
    tip.text = "Does not toggle parent summary.";
    summary.appendChild(tip);
    details.appendChild(summary);
    await mountCard(details);
    await settle(tip);

    const btn = tip.shadowRoot!.querySelector<HTMLButtonElement>("button.kc-tip-btn")!;
    const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    let summaryClicks = 0;
    summary.addEventListener("click", () => {
      summaryClicks += 1;
    });
    btn.dispatchEvent(clickEv);
    await settle(tip);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(summaryClicks).toBe(0);
    expect(btn.getAttribute("aria-expanded")).toBe("true");

    const styles = (
      customElements.get("kc-tooltip") as unknown as {
        styles: Array<{ cssText: string }>;
      }
    ).styles;
    const cssText = styles.map((s) => s.cssText).join("\n");
    expect(cssText).toContain("color: var(--kc-subtle-muted)");
    expect(cssText).toContain("border-color: var(--kc-primary-accent)");
    expect(cssText).toContain("box-sizing: border-box");
    expect(cssText).toContain("calc(var(--kc-tip-vp-width, 100vw) - 24px)");
    expect(cssText).toContain("@media (prefers-reduced-motion: reduce)");
    expect(cssText).toContain(".kc-tip-bubble.is-open");
  });
});
