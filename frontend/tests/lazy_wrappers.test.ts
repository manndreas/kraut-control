import assert from "node:assert/strict";
import { test } from "vitest";

import {
  createLazyCardClass,
  type LovelaceCardElement,
  registerAllLazyCards,
} from "../src/cards/lazy_wrappers.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle } from "./dom_helper.ts";

class FakeInnerCard extends HTMLElement {
  public receivedConfig: Record<string, unknown> | null = null;
  public receivedHass: HomeAssistant | null = null;

  setConfig(config: Record<string, unknown>): void {
    this.receivedConfig = config;
  }

  set hass(value: HomeAssistant) {
    this.receivedHass = value;
  }

  get hass(): HomeAssistant | null {
    return this.receivedHass;
  }

  getCardSize(): number {
    return 9;
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: 6, rows: 4 };
  }
}

test("createLazyCardClass forwards config, hass, sizing, and delegates after lazy mount", async () => {
  let loadCount = 0;
  const tag = "kc-test-lazy-card-ok";
  const LazyCtor = createLazyCardClass({
    tagName: tag,
    card: { type: tag, name: "Test Lazy", description: "desc" },
    stubConfig: () => ({ type: `custom:${tag}`, foo: 1 }),
    cardSize: 3,
    gridOptions: { columns: "full", rows: "auto" },
    load: async () => {
      loadCount += 1;
      await Promise.resolve();
      return FakeInnerCard;
    },
  });
  customElements.define(tag, LazyCtor);

  const stub = (
    LazyCtor as unknown as { getStubConfig(): Record<string, unknown> }
  ).getStubConfig();
  assert.deepEqual(stub, { type: `custom:${tag}`, foo: 1 });

  const el = document.createElement(tag) as LovelaceCardElement;
  assert.equal(el.getCardSize?.(), 3);
  assert.deepEqual(el.getGridOptions?.(), { columns: "full", rows: "auto" });

  const fakeHass: HomeAssistant = {
    language: "de",
    callWS: async () => ({}) as never,
  };
  el.setConfig({ type: `custom:${tag}`, growbox: "Tent A" });
  el.hass = fakeHass;
  assert.equal(el.hass, fakeHass);
  document.body.appendChild(el);
  await settle();

  assert.equal(loadCount, 1);
  assert.equal(el.style.display, "block");
  assert.equal(el.getCardSize?.(), 9);
  assert.deepEqual(el.getGridOptions?.(), { columns: 6, rows: 4 });

  const inner = el.firstElementChild as unknown as FakeInnerCard;
  assert.ok(inner);
  assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Tent A" });
  assert.equal(inner.receivedHass, fakeHass);

  // Subsequent updates forward directly to the mounted inner card
  const nextHass: HomeAssistant = { language: "en", callWS: async () => ({}) as never };
  el.setConfig({ type: `custom:${tag}`, growbox: "Tent B" });
  el.hass = nextHass;
  assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Tent B" });
  assert.equal(inner.receivedHass, nextHass);
  assert.equal(el.hass, nextHass);

  // Second instance reuses already-registered impl without re-calling load()
  const el2 = document.createElement(tag) as LovelaceCardElement;
  document.body.appendChild(el2);
  await settle();
  assert.equal(loadCount, 1);
  assert.ok(el2.firstElementChild);

  el.remove();
  el2.remove();
});

test("createLazyCardClass shows inline error on chunk load failure and recovers on retry", async () => {
  let attempt = 0;
  const tag = "kc-test-lazy-card-fail";
  const LazyCtor = createLazyCardClass({
    tagName: tag,
    card: { type: tag, name: "Fail Lazy", description: "desc" },
    stubConfig: () => ({ type: `custom:${tag}` }),
    cardSize: 2,
    gridOptions: { columns: 12, rows: "auto" },
    load: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("chunk network error");
      }
      return FakeInnerCard;
    },
  });
  customElements.define(tag, LazyCtor);

  const el = document.createElement(tag) as LovelaceCardElement;
  document.body.appendChild(el);
  await settle();

  const errEl = el.querySelector(".kc-lazy-error");
  assert.ok(errEl);
  assert.ok((errEl.textContent || "").includes("chunk network error"));

  // Retry succeeds because pendingLoad was cleared on error
  el.setConfig({ type: `custom:${tag}` });
  await settle();
  assert.equal(attempt, 2);
  assert.equal(el.querySelector(".kc-lazy-error"), null);
  assert.ok(el.firstElementChild);
  el.remove();
});

test("registerAllLazyCards registers all 9 KrautControl cards in customCards and customElements", () => {
  registerAllLazyCards();
  const expected = [
    "kraut-control-status-card",
    "kraut-control-nav-card",
    "kraut-control-climate-chart-card",
    "kraut-control-field-guide-card",
    "kraut-control-phase-tip-card",
    "kraut-control-light-cycle-card",
    "kraut-control-actuators-card",
    "kraut-control-journal-card",
    "kraut-control-report-download-card",
  ];
  for (const tag of expected) {
    assert.ok(customElements.get(tag), `Missing customElement ${tag}`);
    assert.ok(
      (window.customCards || []).some((c) => c.type === tag),
      `Missing customCards entry ${tag}`,
    );
  }
});
