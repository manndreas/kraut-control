import assert from "node:assert/strict";
import { test } from "vitest";

import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlTooltip } = await import("../src/components/tooltip.ts");

test("kc-tooltip links aria-describedby locally and supports hover, tap toggle, Escape, and outside dismiss", async () => {
  assert.ok(customElements.get("kc-tooltip"));

  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.label = "Pre-Dark Purge";
  tip.text = "Boosts exhaust before lights-off to reduce humidity spikes.";
  document.body.appendChild(tip);
  await settle(tip);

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
  tip.remove();
});

test("kc-tooltip supports keyboard focus/blur, second-click unpin, bottom position, empty text, inside pointerdown, and disconnect cleanup", async () => {
  const emptyTip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  document.body.appendChild(emptyTip);
  await settle(emptyTip);
  assert.equal(emptyTip.shadowRoot?.querySelector("button.kc-tip-btn"), null);
  emptyTip.remove();

  const tip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  tip.text = "Bottom tooltip copy";
  tip.position = "bottom";
  document.body.appendChild(tip);
  await settle(tip);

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
