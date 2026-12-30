import { afterEach, describe, expect, it, vi } from "vitest";

import { KrautControlTooltip } from "../src/components/tooltip.ts";
import { cleanupDom, mountCard, settle } from "./dom_helper.ts";

interface TooltipParts {
  root: ShadowRoot;
  btn: HTMLButtonElement;
  bubble: HTMLElement;
}

interface MountTooltipOptions {
  text?: string;
  label?: string;
  position?: "top" | "bottom";
  rich?: boolean;
  children?: Node[];
  parent?: HTMLElement;
}

const extraCleanups: Array<() => void> = [];

function registerCleanup(fn: () => void): void {
  extraCleanups.push(fn);
}

afterEach(() => {
  try {
    cleanupDom();
  } finally {
    while (extraCleanups.length > 0) {
      extraCleanups.pop()?.();
    }
    vi.restoreAllMocks();
  }
});

async function mountTooltip(options: MountTooltipOptions = {}): Promise<KrautControlTooltip> {
  const tip = new KrautControlTooltip();
  if (options.text !== undefined) tip.text = options.text;
  if (options.label !== undefined) tip.label = options.label;
  if (options.position !== undefined) tip.position = options.position;
  if (options.rich !== undefined) tip.rich = options.rich;
  if (options.children) {
    tip.append(...options.children);
  }
  if (options.parent) {
    options.parent.appendChild(tip);
    await mountCard(options.parent, { settle: false });
    await settle(tip);
    return tip;
  }
  await mountCard(tip);
  return tip;
}

function getTooltipParts(tip: KrautControlTooltip): TooltipParts {
  const root = tip.shadowRoot;
  if (!root) {
    throw new Error("Expected kc-tooltip to render a shadowRoot");
  }
  const btn = root.querySelector<HTMLButtonElement>("button.kc-tip-btn");
  if (!btn) {
    throw new Error("Expected button.kc-tip-btn inside kc-tooltip shadowRoot");
  }
  const bubble = root.querySelector<HTMLElement>("#kc-tip-bubble");
  if (!bubble) {
    throw new Error("Expected #kc-tip-bubble inside kc-tooltip shadowRoot");
  }
  return { root, btn, bubble };
}

function expectOpenState(
  tip: KrautControlTooltip,
  btn: HTMLButtonElement,
  bubble: HTMLElement,
  open: boolean,
  mode: "plain" | "rich" = "plain",
): void {
  expect(tip.hasAttribute("data-open")).toBe(open);
  expect(btn.getAttribute("aria-expanded")).toBe(open ? "true" : "false");
  expect(bubble.classList.contains("is-open")).toBe(open);
  expect(bubble.getAttribute("popover")).toBe("manual");
  expect(bubble.getAttribute("aria-hidden")).toBeNull();
  if (mode === "rich") {
    expect(btn.getAttribute("aria-controls")).toBe("kc-tip-bubble");
    expect(btn.getAttribute("aria-describedby")).toBeNull();
  } else {
    expect(btn.getAttribute("aria-describedby")).toBe("kc-tip-bubble");
    expect(btn.getAttribute("aria-controls")).toBeNull();
  }
}

function stubViewport(width: number, height: number): void {
  const origWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const origHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: height });
  registerCleanup(() => {
    if (origWidth) {
      Object.defineProperty(window, "innerWidth", origWidth);
    }
    if (origHeight) {
      Object.defineProperty(window, "innerHeight", origHeight);
    }
  });
}

function mockElementRect(el: Element, getter: () => DOMRect): void {
  vi.spyOn(el, "getBoundingClientRect").mockImplementation(getter);
}

describe("kc-tooltip rendering, slots, and ARIA semantics", () => {
  it("registers kc-tooltip and renders nothing for empty or whitespace-only text", async () => {
    expect(customElements.get("kc-tooltip")).toBe(KrautControlTooltip);

    const emptyTip = await mountTooltip();
    expect(emptyTip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();
    expect(emptyTip.shadowRoot?.querySelector("#kc-tip-bubble")).toBeNull();

    emptyTip.text = "   \n\t  ";
    await settle(emptyTip);
    expect(emptyTip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();
  });

  it("renders default trigger fallback, trimmed aria-label, plain copy, and position fallback", async () => {
    const tip = await mountTooltip({
      label: "  Pre-Dark Purge  ",
      text: "Boosts exhaust before lights-off to reduce humidity spikes.",
    });
    const { btn, bubble } = getTooltipParts(tip);

    expect(btn.textContent?.trim()).toBe("?");
    expect(btn.getAttribute("aria-label")).toBe("Pre-Dark Purge");
    expect(bubble.getAttribute("role")).toBe("tooltip");
    expect(bubble.getAttribute("aria-label")).toBeNull();
    expect(bubble.textContent?.trim()).toBe(
      "Boosts exhaust before lights-off to reduce humidity spikes.",
    );
    expect(bubble.classList.contains("is-top")).toBe(true);
    expect(bubble.classList.contains("is-bottom")).toBe(false);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Blank label falls back to "Info"
    tip.label = "   ";
    await settle(tip);
    expect(btn.getAttribute("aria-label")).toBe("Info");

    // Bottom placement applies .is-bottom; invalid runtime attribute falls back to .is-top
    tip.position = "bottom";
    await settle(tip);
    expect(bubble.classList.contains("is-bottom")).toBe(true);
    expect(bubble.classList.contains("is-top")).toBe(false);

    tip.setAttribute("position", "left");
    await settle(tip);
    expect(bubble.classList.contains("is-top")).toBe(true);
    expect(bubble.classList.contains("is-bottom")).toBe(false);

    // Custom trigger slot projects light-DOM label inside button
    const customIcon = document.createElement("span");
    customIcon.textContent = "i";
    const customTip = await mountTooltip({
      text: "Custom trigger tooltip",
      children: [customIcon],
    });
    const customSlot =
      customTip.shadowRoot?.querySelector<HTMLSlotElement>("button.kc-tip-btn slot");
    expect(customSlot?.assignedNodes()).toContain(customIcon);
  });

  it("uses KC_TOKENS and logical directional CSS properties", () => {
    const styles = KrautControlTooltip.styles;
    expect(Array.isArray(styles)).toBe(true);
    expect(styles).toHaveLength(2);
    const cssText = styles.map((sheet) => sheet.cssText).join("\n");
    expect(cssText).toContain("margin-inline-start");
    expect(cssText).toContain("text-align: start");
    expect(cssText).not.toContain("margin-left");
    expect(cssText).not.toContain("text-align: left");
  });
});

describe("kc-tooltip hover, pointer, and tap-to-pin interactions", () => {
  it("opens on hover, stays open across trigger-bubble transitions (WCAG 1.4.13), and closes on external leave", async () => {
    const externalBtn = await mountCard(document.createElement("button"), { settle: false });
    const tip = await mountTooltip({
      label: "Pre-Dark Purge",
      text: "Boosts exhaust before lights-off to reduce humidity spikes.",
    });
    const { btn, bubble } = getTooltipParts(tip);

    btn.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Moving pointer from trigger into bubble and back to trigger keeps tooltip open
    btn.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: bubble }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    bubble.dispatchEvent(new MouseEvent("mouseenter"));
    bubble.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: btn }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Leaving bubble to an external element closes unpinned tooltip
    bubble.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: externalBtn }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Leaving trigger with null relatedTarget also closes unpinned tooltip
    btn.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(tip);
    btn.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: null }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");
  });

  it("pins on click from hovered or closed state, ignores mouseleave while pinned, and unpins on second click", async () => {
    const tip = await mountTooltip({ text: "Pin behavior copy" });
    const { btn, bubble } = getTooltipParts(tip);

    // Realistic desktop sequence: hover opens, clicking pins instead of closing
    btn.dispatchEvent(new MouseEvent("mouseenter"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    const addDocSpy = vi.spyOn(document, "addEventListener");
    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");
    // Global listeners were already attached on hover, so pinning must not re-register them
    expect(addDocSpy).not.toHaveBeenCalled();

    btn.dispatchEvent(new MouseEvent("mouseleave"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Second click unpins and closes
    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Touch/mobile tap directly from closed state pins open
    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");
    btn.dispatchEvent(new MouseEvent("mouseleave"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");
  });

  it("dismisses pinned tooltip on outside pointerdown (capture phase), ignores inside pointerdown, and handles missing composedPath", async () => {
    const outsideContainer = document.createElement("div");
    const outsideChild = document.createElement("span");
    outsideContainer.appendChild(outsideChild);
    // Stop bubble-phase propagation to confirm tooltip listens in capture phase
    outsideContainer.addEventListener("pointerdown", (ev) => {
      ev.stopPropagation();
    });
    await mountCard(outsideContainer, { settle: false });

    const tip = await mountTooltip({ text: "Outside dismiss copy" });
    const { btn, bubble } = getTooltipParts(tip);

    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Pointerdown inside trigger or bubble keeps tooltip open
    btn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    bubble.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Pointerdown outside dismisses even when container stops bubble-phase propagation
    outsideChild.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Event lacking composedPath() is safely treated as outside
    const capturedListeners: EventListener[] = [];
    const origAdd = document.addEventListener.bind(document);
    vi.spyOn(document, "addEventListener").mockImplementation((type, listener, options) => {
      if (type === "pointerdown" && typeof listener === "function") {
        capturedListeners.push(listener);
      }
      return origAdd(type, listener, options);
    });

    btn.click();
    await settle(tip);
    expect(capturedListeners).toHaveLength(1);
    const syntheticEvent = new Event("pointerdown");
    Object.defineProperty(syntheticEvent, "composedPath", {
      configurable: true,
      value: undefined,
    });
    capturedListeners[0](syntheticEvent);
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");
  });

  it("dismisses an open tooltip when pointer-tapping a second tooltip", async () => {
    const tipA = await mountTooltip({ label: "First", text: "First tip" });
    const tipB = await mountTooltip({ label: "Second", text: "Second tip" });
    const partsA = getTooltipParts(tipA);
    const partsB = getTooltipParts(tipB);

    partsA.btn.click();
    await settle(tipA);
    expectOpenState(tipA, partsA.btn, partsA.bubble, true, "plain");

    // Real tap dispatches pointerdown before click on the second trigger
    partsB.btn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
    partsB.btn.click();
    await Promise.all([settle(tipA), settle(tipB)]);

    expectOpenState(tipA, partsA.btn, partsA.bubble, false, "plain");
    expectOpenState(tipB, partsB.btn, partsB.bubble, true, "plain");
  });
});

describe("kc-tooltip keyboard navigation and focus management", () => {
  it("opens on focus, closes on unpinned blur, and closes pinned tooltip only when focus moves externally", async () => {
    const externalBtn = await mountCard(document.createElement("button"), { settle: false });
    const tip = await mountTooltip({ text: "Keyboard focus tooltip" });
    const { btn, bubble } = getTooltipParts(tip);

    btn.dispatchEvent(new FocusEvent("focus"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Non-Escape key leaves tooltip open
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Unpinned blur closes tooltip
    btn.dispatchEvent(new FocusEvent("blur"));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Pinned tooltip stays open on blur with null relatedTarget
    btn.click();
    await settle(tip);
    btn.dispatchEvent(new FocusEvent("blur", { relatedTarget: null }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Pinned tooltip closes when focus moves to an external control
    btn.dispatchEvent(new FocusEvent("blur", { relatedTarget: externalBtn }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");
  });

  it("stops Enter/Space/click propagation to interactive ancestors, closes plain tooltip on Tab, and dismisses on Escape", async () => {
    const host = document.createElement("div");
    const parentKeys: string[] = [];
    let parentClicks = 0;
    host.addEventListener("keydown", (ev) => {
      parentKeys.push(ev.key);
    });
    host.addEventListener("click", () => {
      parentClicks += 1;
    });
    const tip = await mountTooltip({ text: "Interactive row tooltip", parent: host });
    const { btn, bubble } = getTooltipParts(tip);

    // Enter & Space do not bubble to parent interactive wrappers, while other keys still bubble
    btn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }),
    );
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
    btn.dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, composed: true }),
    );
    expect(parentKeys).toEqual(["ArrowDown"]);

    // Click prevents default and stops propagation so enclosing clickable rows stay idle
    const clickEv = new MouseEvent("click", { bubbles: true, cancelable: true, composed: true });
    btn.dispatchEvent(clickEv);
    await settle(tip);
    expect(clickEv.defaultPrevented).toBe(true);
    expect(parentClicks).toBe(0);
    expectOpenState(tip, btn, bubble, true, "plain");

    // Tab closes open non-rich tooltip
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Tab while closed is a no-op
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");

    // Escape closes pinned tooltip and marks event defaultPrevented
    btn.click();
    await settle(tip);
    const escEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escEv);
    await settle(tip);
    expect(escEv.defaultPrevented).toBe(true);
    expectOpenState(tip, btn, bubble, false, "plain");
  });
});

describe("kc-tooltip rich mode", () => {
  it("exposes region semantics, supports fallback text, preserves Tab/internal focus, and stops bubble clicks", async () => {
    // Rich mode without slot="content" falls back to `text`
    const fallbackRich = await mountTooltip({
      rich: true,
      label: "Fallback Rich",
      text: "Fallback rich copy",
    });
    const fallbackParts = getTooltipParts(fallbackRich);
    expect(fallbackParts.bubble.getAttribute("role")).toBe("region");
    expect(fallbackParts.bubble.getAttribute("aria-label")).toBe("Fallback Rich");
    expect(fallbackParts.bubble.textContent?.trim()).toBe("Fallback rich copy");

    // Rich mode with interactive slotted link
    const host = document.createElement("div");
    let parentClicks = 0;
    host.addEventListener("click", () => {
      parentClicks += 1;
    });
    const externalBtn = await mountCard(document.createElement("button"), { settle: false });
    const slotLink = document.createElement("a");
    slotLink.slot = "content";
    slotLink.href = "#details";
    slotLink.textContent = "Details";

    const richTip = await mountTooltip({
      rich: true,
      label: "Rich info",
      children: [slotLink],
      parent: host,
    });
    const { btn, bubble } = getTooltipParts(richTip);

    expect(bubble.classList.contains("is-rich")).toBe(true);
    expect(bubble.getAttribute("role")).toBe("region");
    expect(bubble.getAttribute("aria-label")).toBe("Rich info");
    expectOpenState(richTip, btn, bubble, false, "rich");

    btn.click();
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, true, "rich");

    // Tab and focus transfer into slotted interactive link keep rich tooltip open
    btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    btn.dispatchEvent(new FocusEvent("blur", { relatedTarget: slotLink }));
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, true, "rich");

    // Focus returning from bubble to trigger keeps rich tooltip open
    bubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: btn }));
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, true, "rich");

    // Clicking inside rich bubble does not bubble to parent interactive wrapper
    bubble.click();
    expect(parentClicks).toBe(0);

    // Focusing out to external control closes rich tooltip
    bubble.dispatchEvent(new FocusEvent("focusout", { relatedTarget: externalBtn }));
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, false, "rich");

    // Public close() closes an open tooltip and is idempotent when already closed
    btn.click();
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, true, "rich");
    richTip.close();
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, false, "rich");
    richTip.close();
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, false, "rich");
  });

  it("restores focus to trigger on Escape from slotted content without re-opening", async () => {
    const slotLink = document.createElement("a");
    slotLink.slot = "content";
    slotLink.href = "#guide";
    slotLink.textContent = "Guide";

    const richTip = await mountTooltip({
      rich: true,
      label: "Rich Escape",
      children: [slotLink],
    });
    const { root, btn, bubble } = getTooltipParts(richTip);

    btn.click();
    await settle(richTip);
    slotLink.focus();
    expect(document.activeElement).toBe(slotLink);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(richTip);
    expectOpenState(richTip, btn, bubble, false, "rich");
    expect(root.activeElement).toBe(btn);
  });
});

describe("kc-tooltip viewport clamping, flipping, and RTL layout", () => {
  it("clamps right/left overflow, pins start edge when wider than viewport, and resets shift across opens", async () => {
    stubViewport(360, 640);
    const tip = await mountTooltip({ text: "Edge tooltip" });
    const { btn, bubble } = getTooltipParts(tip);

    // Right overflow shifts left by (360 - 8 - 440) = -88px
    let rect = new DOMRect(220, 20, 220, 40);
    mockElementRect(bubble, () => rect);

    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-88px");
    expect(bubble.classList.contains("is-top")).toBe(true);

    // Closing resets shift so reopening centered does not compound prior shift
    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

    rect = new DOMRect(80, 100, 200, 40);
    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

    // Left overflow shifts right by (8 - (-40)) = 48px
    btn.click();
    await settle(tip);
    rect = new DOMRect(-40, 100, 200, 40);
    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("48px");

    // Bubble wider than viewport pins left edge to margin (8 - 100 = -92px)
    btn.click();
    await settle(tip);
    rect = new DOMRect(100, 100, 400, 40);
    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-92px");
  });

  it("flips top/bottom placement near viewport edges and restores base placement when room returns", async () => {
    stubViewport(360, 640);
    const tip = await mountTooltip({ text: "Flip tooltip" });
    const { btn, bubble } = getTooltipParts(tip);

    // Top overflow (top < 8) flips default top tooltip to .is-bottom
    let rect = new DOMRect(-40, -12, 200, 40);
    mockElementRect(bubble, () => rect);

    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("48px");
    expect(bubble.classList.contains("is-bottom")).toBe(true);
    expect(bubble.classList.contains("is-top")).toBe(false);

    // Bottom overflow (bottom > 640 - 8) flips position="bottom" tooltip to .is-top
    btn.click();
    await settle(tip);
    tip.position = "bottom";
    await settle(tip);
    rect = new DOMRect(40, 605, 200, 50);
    btn.click();
    await settle(tip);
    expect(bubble.classList.contains("is-top")).toBe(true);
    expect(bubble.classList.contains("is-bottom")).toBe(false);

    // Reopening with ample space restores base position="bottom"
    btn.click();
    await settle(tip);
    rect = new DOMRect(40, 120, 200, 50);
    btn.click();
    await settle(tip);
    expect(bubble.classList.contains("is-bottom")).toBe(true);
    expect(bubble.classList.contains("is-top")).toBe(false);
  });

  it("recalculates clamping on window resize, ancestor scroll, and dynamic text updates while open", async () => {
    stubViewport(360, 640);
    const scrollParent = document.createElement("div");
    const tip = await mountTooltip({ text: "Short copy", parent: scrollParent });
    const { btn, bubble } = getTooltipParts(tip);

    let rect = new DOMRect(100, 100, 160, 40);
    mockElementRect(bubble, () => rect);

    btn.click();
    await settle(tip);
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

    // Window resize re-clamps open bubble
    rect = new DOMRect(260, 100, 140, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-48px");

    // Non-bubbling scroll on ancestor container triggers capture-phase re-clamp
    rect = new DOMRect(-10, 100, 140, 40);
    scrollParent.dispatchEvent(new Event("scroll", { bubbles: false }));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("18px");

    // Updating text while open keeps tooltip open, updates content, and re-clamps
    rect = new DOMRect(200, 100, 200, 40);
    tip.text = "Much longer updated copy";
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");
    expect(bubble.textContent?.trim()).toBe("Much longer updated copy");
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-48px");
  });

  it("operates cleanly inside RTL containers and pins the right inline-start edge on over-wide overflow", async () => {
    stubViewport(360, 640);
    const rtlContainer = document.createElement("div");
    rtlContainer.dir = "rtl";
    // happy-dom does not map the HTML dir="rtl" attribute to computed CSS direction; set it explicitly.
    rtlContainer.style.direction = "rtl";
    const tip = await mountTooltip({
      label: "RTL info",
      text: "Logical alignment tooltip",
      parent: rtlContainer,
    });
    const { btn, bubble } = getTooltipParts(tip);

    // Left-only overflow fits within viewport and shifts right to keep left margin (8 - (-20) = 28px)
    let rect = new DOMRect(-20, 80, 180, 40);
    mockElementRect(bubble, () => rect);
    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("28px");

    // Centered bubble in RTL needs zero horizontal shift
    rect = new DOMRect(80, 80, 180, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("0px");

    // Right-only overflow shifts left to keep right margin (352 - 420 = -68px)
    rect = new DOMRect(220, 80, 200, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-68px");

    // Over-wide bubble (width 400 > 344) pins right inline-start edge to vw - margin (352 - 500 = -148px)
    rect = new DOMRect(100, 100, 400, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-148px");

    // Over-wide bubble starting past left edge clamps left first, then pins right inline-start edge (352 - 300 = 52px)
    rect = new DOMRect(-100, 100, 400, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("52px");

    // Missing window.getComputedStyle (e.g. SSR/minimal view) safely falls back to LTR clamping
    const origGetComputedStyle = Object.getOwnPropertyDescriptor(window, "getComputedStyle");
    Object.defineProperty(window, "getComputedStyle", {
      configurable: true,
      value: undefined,
    });
    registerCleanup(() => {
      if (origGetComputedStyle) {
        Object.defineProperty(window, "getComputedStyle", origGetComputedStyle);
      } else {
        Reflect.deleteProperty(window, "getComputedStyle");
      }
    });
    rect = new DOMRect(100, 100, 400, 40);
    window.dispatchEvent(new Event("resize"));
    expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-92px");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle(tip);
    expectOpenState(tip, btn, bubble, false, "plain");
  });
});

describe("kc-tooltip lifecycle and cleanup", () => {
  it("detaches all global listeners and clears data-open when text is cleared while open", async () => {
    const tip = await mountTooltip({ text: "Will be cleared" });
    const { btn } = getTooltipParts(tip);

    btn.click();
    await settle(tip);
    expect(tip.hasAttribute("data-open")).toBe(true);

    const docRemoveSpy = vi.spyOn(document, "removeEventListener");
    const winRemoveSpy = vi.spyOn(window, "removeEventListener");

    tip.text = "";
    await settle(tip);

    expect(tip.hasAttribute("data-open")).toBe(false);
    expect(tip.shadowRoot?.querySelector("button.kc-tip-btn")).toBeNull();
    expect(docRemoveSpy.mock.calls.map(([type]) => type)).toEqual([
      "pointerdown",
      "keydown",
      "scroll",
    ]);
    expect(winRemoveSpy.mock.calls.map(([type]) => type)).toEqual(["resize"]);

    // Subsequent Escape is no longer intercepted
    const escEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(false);
  });

  it("resets state and detaches all global listeners on disconnect and stays closed on reattach", async () => {
    const tip = await mountTooltip({ text: "Disconnect cleanup tooltip" });
    const { btn, bubble } = getTooltipParts(tip);

    btn.click();
    await settle(tip);
    expectOpenState(tip, btn, bubble, true, "plain");

    const docRemoveSpy = vi.spyOn(document, "removeEventListener");
    const winRemoveSpy = vi.spyOn(window, "removeEventListener");

    tip.remove();

    expect(tip.hasAttribute("data-open")).toBe(false);
    expect(docRemoveSpy.mock.calls.map(([type]) => type)).toEqual([
      "pointerdown",
      "keydown",
      "scroll",
    ]);
    expect(winRemoveSpy.mock.calls.map(([type]) => type)).toEqual(["resize"]);

    // Global Escape and pointerdown listeners are genuinely gone
    const escEv = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escEv);
    expect(escEv.defaultPrevented).toBe(false);

    // Re-attaching stays closed
    await mountCard(tip);
    const reattached = getTooltipParts(tip);
    expectOpenState(tip, reattached.btn, reattached.bubble, false, "plain");
  });

  it("invokes native Popover API, clamps via visualViewport, and dismisses when scrolled out of clipping view", async () => {
    const clipContainer = document.createElement("div");
    clipContainer.style.overflowY = "auto";
    const shadowHost = document.createElement("div");
    const shadow = shadowHost.attachShadow({ mode: "open" });
    const tip = document.createElement("kc-tooltip") as KrautControlTooltip;
    tip.label = "Popover tip";
    tip.text = "Top-layer popover content";
    shadow.appendChild(tip);
    clipContainer.appendChild(shadowHost);
    await mountCard(clipContainer);
    await settle(tip);

    const { btn, bubble } = getTooltipParts(tip);
    let nativeOpen = false;
    const showPopover = vi.fn(() => {
      nativeOpen = true;
    });
    const hidePopover = vi.fn(() => {
      nativeOpen = false;
    });
    (bubble as HTMLElement & { showPopover?: () => void }).showPopover = showPopover;
    (bubble as HTMLElement & { hidePopover?: () => void }).hidePopover = hidePopover;
    const origMatches = bubble.matches.bind(bubble);
    vi.spyOn(bubble, "matches").mockImplementation((sel: string) =>
      sel === ":popover-open" ? nativeOpen : origMatches(sel),
    );

    const vvListeners: Record<string, EventListener> = {};
    const origVV = Object.getOwnPropertyDescriptor(window, "visualViewport");
    Object.defineProperty(window, "visualViewport", {
      configurable: true,
      value: {
        width: 320,
        height: 500,
        offsetLeft: 20,
        offsetTop: 10,
        addEventListener: (type: string, fn: EventListener) => {
          vvListeners[type] = fn;
        },
        removeEventListener: (type: string) => {
          delete vvListeners[type];
        },
      },
    });

    try {
      let btnRect = new DOMRect(100, 120, 24, 24);
      let clipRect = new DOMRect(0, 50, 320, 400);
      mockElementRect(btn, () => btnRect);
      mockElementRect(clipContainer, () => clipRect);
      mockElementRect(bubble, () => new DOMRect(150, 60, 220, 40));

      btn.click();
      await settle(tip);
      expect(showPopover).toHaveBeenCalledTimes(1);
      expect(bubble.style.getPropertyValue("--kc-tip-vp-width")).toBe("320px");
      expect(bubble.style.getPropertyValue("--kc-tip-shift")).toBe("-38px");

      // Anchor scrolled above clipping container dismisses tooltip cleanly
      btnRect = new DOMRect(100, 10, 24, 24);
      shadow.dispatchEvent(new Event("scroll"));
      await settle(tip);
      expect(hidePopover).toHaveBeenCalledTimes(1);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Horizontal clipping container (overflowX: hidden) dismisses tooltip when anchor leaves X bounds
      clipContainer.style.overflowX = "hidden";
      btnRect = new DOMRect(100, 120, 24, 24);
      clipRect = new DOMRect(50, 50, 200, 400);
      btn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      // Duplicate resize while popover is already shown does not re-call showPopover
      const showCount = showPopover.mock.calls.length;
      vvListeners.resize?.(new Event("resize"));
      expect(showPopover).toHaveBeenCalledTimes(showCount);

      btnRect = new DOMRect(20, 120, 24, 24);
      shadow.dispatchEvent(new Event("scroll"));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Anchor scrolled below viewport bottom dismisses tooltip cleanly
      clipContainer.style.overflowX = "";
      btnRect = new DOMRect(100, 120, 24, 24);
      clipRect = new DOMRect(0, 0, 320, 500);
      btn.click();
      await settle(tip);
      btnRect = new DOMRect(100, 520, 24, 24);
      vvListeners.scroll?.(new Event("scroll"));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Anchor scrolled outside viewport X bounds dismisses tooltip cleanly
      btnRect = new DOMRect(100, 120, 24, 24);
      btn.click();
      await settle(tip);
      btnRect = new DOMRect(400, 120, 24, 24);
      vvListeners.scroll?.(new Event("scroll"));
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);

      // Throwing matches(":popover-open"), showPopover, and hidePopover degrade cleanly
      vi.spyOn(bubble, "matches").mockImplementationOnce(() => {
        throw new Error("SyntaxError");
      });
      showPopover.mockImplementationOnce(() => {
        throw new Error("InvalidStateError");
      });
      hidePopover.mockImplementationOnce(() => {
        throw new Error("InvalidStateError");
      });
      btnRect = new DOMRect(100, 120, 24, 24);
      btn.click();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(true);
      // Calling connectedCallback while already open refreshes listeners and viewport shift cleanly
      tip.connectedCallback();
      // Zero-size trigger button rect falls back to host rect during scroll check
      btnRect = new DOMRect(0, 0, 0, 0);
      mockElementRect(tip, () => new DOMRect(100, 120, 24, 24));
      vvListeners.scroll?.(new Event("scroll"));
      expect(tip.hasAttribute("data-open")).toBe(true);
      tip.close();
      await settle(tip);
      expect(tip.hasAttribute("data-open")).toBe(false);
    } finally {
      if (origVV) {
        Object.defineProperty(window, "visualViewport", origVV);
      } else {
        Reflect.deleteProperty(window, "visualViewport");
      }
    }
  });
});
