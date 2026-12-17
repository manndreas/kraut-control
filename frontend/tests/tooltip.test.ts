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

  // Escape dismisses tooltip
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
  // Empty text renders nothing
  const emptyTip = document.createElement("kc-tooltip") as InstanceType<typeof KrautControlTooltip>;
  document.body.appendChild(emptyTip);
  await settle(emptyTip);
  assert.equal(emptyTip.shadowRoot?.querySelector("button.kc-tip-btn"), null);
  emptyTip.remove();

  // Default label ("Info") and bottom positioning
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

  // Second click unpins and closes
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
  // Dispatching global events after removal should not throw
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
});
