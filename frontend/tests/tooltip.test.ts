import assert from "node:assert/strict";
import { test } from "vitest";

import "../src/components/tooltip.ts";
import type { KrautControlTooltip } from "../src/components/tooltip.ts";
import { mountCard, settle } from "./dom_helper.ts";

test("kc-tooltip links aria-describedby locally and supports hover, tap toggle, Escape, and outside dismiss", async () => {
  assert.ok(customElements.get("kc-tooltip"));

  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.label = "Pre-Dark Purge";
  tip.text = "Boosts exhaust before lights-off to reduce humidity spikes.";
  await mountCard(tip);

  const root = tip.shadowRoot!;
  const btn = root.querySelector("button.kc-tip-btn") as HTMLButtonElement | null;
  const bubble = root.querySelector("#kc-tip-bubble") as HTMLElement | null;
  assert.ok(btn);
  assert.ok(bubble);
  assert.equal(btn.getAttribute("aria-expanded"), "false");
  assert.equal(btn.getAttribute("aria-describedby"), null);
  assert.ok(!bubble.classList.contains("is-open"));

  // Desktop hover opens and wires Shadow-DOM-local aria-describedby
  btn.dispatchEvent(new Event("mouseenter"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  assert.equal(btn.getAttribute("aria-describedby"), "kc-tip-bubble");
  assert.ok(bubble.classList.contains("is-open"));

  // Leaving closes when not pinned by tap
  btn.dispatchEvent(new Event("mouseleave"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "false");

  // Touch/mobile tap pins open, and mouseleave does not close it
  btn.click();
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  btn.dispatchEvent(new Event("mouseleave"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "false");

  // Outside tap dismisses pinned tooltip
  btn.click();
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  const outside = document.createElement("div");
  document.body.appendChild(outside);
  outside.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "false");

  outside.remove();
});

test("kc-tooltip supports keyboard focus/blur, second-click unpin, bottom position, empty text, inside pointerdown, and disconnect cleanup", async () => {
  const emptyTip = await mountCard<KrautControlTooltip>("kc-tooltip", { settle: false });
  await settle(emptyTip);
  assert.equal(emptyTip.shadowRoot?.querySelector("button.kc-tip-btn"), null);
  emptyTip.remove();

  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.text = "Bottom tooltip copy";
  tip.position = "bottom";
  await mountCard(tip);

  const root = tip.shadowRoot!;
  const btn = root.querySelector("button.kc-tip-btn") as HTMLButtonElement;
  const bubble = root.querySelector("#kc-tip-bubble") as HTMLElement;
  assert.equal(btn.getAttribute("aria-label"), "Info");
  assert.ok(bubble.classList.contains("is-bottom"));

  // Focus opens tooltip; non-Escape key leaves it open; blur closes when unpinned
  btn.dispatchEvent(new Event("focus"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  // Re-opening while listeners already attached is idempotent
  btn.dispatchEvent(new Event("mouseenter"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  btn.dispatchEvent(new Event("blur"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "false");

  // Click pins tooltip open; blur does NOT close while pinned; inside pointerdown does NOT close
  btn.click();
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  btn.dispatchEvent(new Event("blur"));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  btn.dispatchEvent(new Event("pointerdown", { bubbles: true, composed: true }));
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");

  btn.click();
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "false");

  // Pointerdown event without composedPath closes open tooltip
  const capturedPointerDown: EventListener[] = [];
  const origAdd = document.addEventListener.bind(document);
  document.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => {
    if (type === "pointerdown" && typeof listener === "function") {
      capturedPointerDown.push(listener);
    }
    return origAdd(type, listener, options);
  }) as typeof document.addEventListener;
  try {
    btn.click();
    await settle(tip);
    assert.equal(btn.getAttribute("aria-expanded"), "true");
    assert.equal(capturedPointerDown.length, 1);
    capturedPointerDown[0]({} as Event);
    await settle(tip);
    assert.equal(btn.getAttribute("aria-expanded"), "false");
  } finally {
    document.addEventListener = origAdd;
  }

  // Removing while open cleans up global listeners cleanly
  btn.click();
  await settle(tip);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  tip.remove();
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
});

test("kc-tooltip cleans up listeners when text is cleared while open, stops Enter/Space propagation, and clamps viewport shift", async () => {
  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.text = "Edge tooltip";
  const host = document.createElement("div");
  let parentKeydowns = 0;
  host.addEventListener("keydown", () => {
    parentKeydowns += 1;
  });
  host.appendChild(tip);
  document.body.appendChild(host);
  await settle(tip);

  const btn = tip.shadowRoot!.querySelector("button.kc-tip-btn") as HTMLButtonElement;
  const bubble = tip.shadowRoot!.querySelector("#kc-tip-bubble") as HTMLElement;

  // Enter & Space on trigger do not bubble to parent interactive wrappers
  btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
  btn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, composed: true }));
  assert.equal(parentKeydowns, 0);

  // Viewport clamping shifts bubble inward horizontally AND flips vertically near top/bottom edges
  const origInnerWidth = window.innerWidth;
  const origInnerHeight = window.innerHeight;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 640 });
  const origGetRect = bubble.getBoundingClientRect.bind(bubble);
  try {
    bubble.getBoundingClientRect = () =>
      ({
        left: 220,
        right: 440,
        width: 220,
        height: 40,
        top: 20,
        bottom: 60,
        x: 220,
        y: 20,
        toJSON: () => ({}),
      }) as DOMRect;
    btn.click();
    await settle(tip);
    assert.equal(tip.hasAttribute("data-open"), true);
    assert.equal(bubble.style.getPropertyValue("--kc-tip-shift"), "-88px");
    assert.equal(bubble.classList.contains("is-top"), true);

    btn.click();
    await settle(tip);
    assert.equal(tip.hasAttribute("data-open"), false);
    // Top overflow (rect.top < 8) flips default top tooltip to .is-bottom
    bubble.getBoundingClientRect = () =>
      ({
        left: -40,
        right: 160,
        width: 200,
        height: 40,
        top: -12,
        bottom: 28,
        x: -40,
        y: -12,
        toJSON: () => ({}),
      }) as DOMRect;
    btn.click();
    await settle(tip);
    assert.equal(bubble.style.getPropertyValue("--kc-tip-shift"), "48px");
    assert.equal(bubble.classList.contains("is-bottom"), true);
    assert.equal(bubble.classList.contains("is-top"), false);

    // Bottom overflow (rect.bottom > innerHeight - 8) flips position="bottom" tooltip to .is-top
    btn.click();
    await settle(tip);
    tip.position = "bottom";
    await settle(tip);
    bubble.getBoundingClientRect = () =>
      ({
        left: 40,
        right: 240,
        width: 200,
        height: 50,
        top: 605,
        bottom: 655,
        x: 40,
        y: 605,
        toJSON: () => ({}),
      }) as DOMRect;
    btn.click();
    await settle(tip);
    assert.equal(bubble.classList.contains("is-top"), true);
    assert.equal(bubble.classList.contains("is-bottom"), false);
  } finally {
    bubble.getBoundingClientRect = origGetRect;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: origInnerWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: origInnerHeight });
  }

  // Clearing text while open closes tooltip and removes global listeners
  let removedListeners = 0;
  const origRemove = document.removeEventListener.bind(document);
  document.removeEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ) => {
    if (type === "pointerdown" || type === "keydown") {
      removedListeners += 1;
    }
    return origRemove(type, listener, options);
  }) as typeof document.removeEventListener;
  try {
    tip.text = "";
    await settle(tip);
    assert.equal(removedListeners, 2);
  } finally {
    document.removeEventListener = origRemove;
  }

  host.remove();
});

test("kc-tooltip supports hoverable plain bubbles, Tab/external-blur dismiss, resize re-clamp, disconnect reset, rich mode, and logical CSS", async () => {
  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.text = "Plain hoverable tooltip";
  tip.label = "Help";
  const externalBtn = document.createElement("button");
  document.body.append(tip, externalBtn);
  await settle(tip);

  const btn = tip.shadowRoot!.querySelector("button.kc-tip-btn") as HTMLButtonElement;
  const bubble = tip.shadowRoot!.querySelector("#kc-tip-bubble") as HTMLElement;

  // WCAG 1.4.13 Hoverable: moving from trigger into plain tooltip bubble keeps it open
  btn.dispatchEvent(new MouseEvent("mouseenter"));
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), true);
  btn.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: bubble }));
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), true);
  bubble.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: externalBtn }));
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), false);

  // Passive window.resize recalculates viewport clamping while open
  const origInnerWidth = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 360 });
  const origGetRect = bubble.getBoundingClientRect.bind(bubble);
  let mockRect = {
    left: 100,
    right: 260,
    width: 160,
    height: 40,
    top: 100,
    bottom: 140,
    x: 100,
    y: 100,
    toJSON: () => ({}),
  } as DOMRect;
  bubble.getBoundingClientRect = () => mockRect;
  try {
    btn.click();
    await settle(tip);
    assert.equal(bubble.style.getPropertyValue("--kc-tip-shift"), "0px");

    mockRect = { ...mockRect, left: 260, right: 400 } as DOMRect;
    window.dispatchEvent(new Event("resize"));
    assert.equal(bubble.style.getPropertyValue("--kc-tip-shift"), "-48px");
  } finally {
    bubble.getBoundingClientRect = origGetRect;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: origInnerWidth });
  }

  // Pinned non-rich tooltip dismisses on keyboard Tab
  btn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), false);

  // Pinned non-rich tooltip dismisses on blur to an external focusable control
  btn.click();
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), true);
  btn.dispatchEvent(new FocusEvent("blur", { relatedTarget: externalBtn }));
  await settle(tip);
  assert.equal(bubble.classList.contains("is-open"), false);

  // Disconnecting while open resets state & removes data-open so re-attaching stays closed
  btn.click();
  await settle(tip);
  assert.equal(tip.hasAttribute("data-open"), true);
  tip.remove();
  assert.equal(tip.hasAttribute("data-open"), false);
  document.body.appendChild(tip);
  await settle(tip);
  assert.equal(tip.hasAttribute("data-open"), false);
  assert.equal(bubble.classList.contains("is-open"), false);

  // Rich tooltip preserves interactive Tab entry and internal focus transfer
  const richTip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  richTip.rich = true;
  richTip.label = "Rich info";
  const slotLink = document.createElement("a");
  slotLink.slot = "content";
  slotLink.href = "#details";
  slotLink.textContent = "Details";
  richTip.appendChild(slotLink);
  document.body.appendChild(richTip);
  await settle(richTip);

  const richBtn = richTip.shadowRoot!.querySelector("button.kc-tip-btn") as HTMLButtonElement;
  const richBubble = richTip.shadowRoot!.querySelector("#kc-tip-bubble") as HTMLElement;
  assert.equal(richBubble.getAttribute("role"), "region");
  richBtn.click();
  await settle(richTip);
  richBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
  richBtn.dispatchEvent(new FocusEvent("blur", { relatedTarget: slotLink }));
  await settle(richTip);
  assert.equal(richBubble.classList.contains("is-open"), true);
  let parentClicks = 0;
  const onParentClick = () => {
    parentClicks += 1;
  };
  document.body.addEventListener("click", onParentClick);
  richBubble.click();
  document.body.removeEventListener("click", onParentClick);
  assert.equal(parentClicks, 0);
  richTip.close();
  await settle(richTip);
  assert.equal(richBubble.classList.contains("is-open"), false);

  // Styles use KC_TOKENS and logical directional properties
  const styles = (
    customElements.get("kc-tooltip") as unknown as {
      styles: Array<{ cssText: string }>;
    }
  ).styles;
  assert.ok(Array.isArray(styles) && styles.length === 2);
  const cssText = styles.map((s) => s.cssText).join("\n");
  assert.ok(cssText.includes("margin-inline-start"));
  assert.ok(cssText.includes("text-align: start"));
  assert.ok(!cssText.includes("margin-left"));
  assert.ok(!cssText.includes("text-align: left"));

  tip.remove();
  richTip.remove();
  externalBtn.remove();
});
