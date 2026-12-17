import assert from "node:assert/strict";
import test from "node:test";

import { settle, setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlTooltip } = await import("../src/components/tooltip.ts");

test("kc-tooltip links aria-describedby locally and supports hover, tap toggle, Escape, and outside dismiss", async () => {
  assert.ok(customElements.get("kc-tooltip"));

  const tip = document.createElement("kc-tooltip") as InstanceType<
    typeof KrautControlTooltip
  >;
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
