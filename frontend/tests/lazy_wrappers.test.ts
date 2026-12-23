import assert from "node:assert/strict";
import { test, vi } from "vitest";

import {
  createLazyCardClass,
  type LovelaceCardElement,
  registerAllLazyCards,
} from "../src/cards/lazy_wrappers.ts";
import { cardMeta } from "../src/cards/meta.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle, setupDom, waitFor } from "./dom_helper.ts";

setupDom();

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

test("createLazyCardClass handles concurrent loads, non-Error throws, minimal inner cards, hass-before-mount, and reconnect", async () => {
  class MinimalInnerCard extends HTMLElement {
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
  }

  let loadCount = 0;
  let releaseLoad!: (ctor: CustomElementConstructor) => void;
  const tag = "kc-test-lazy-card-concurrent";
  const LazyCtor = createLazyCardClass({
    tagName: tag,
    card: { type: tag, name: "Concurrent Lazy", description: "desc" },
    stubConfig: () => ({ type: `custom:${tag}` }),
    cardSize: 5,
    gridOptions: { columns: 8, rows: "auto" },
    load: () => {
      loadCount += 1;
      return new Promise<CustomElementConstructor>((resolve) => {
        releaseLoad = resolve;
      });
    },
  });
  customElements.define(tag, LazyCtor);

  const elA = document.createElement(tag) as LovelaceCardElement;
  const elB = document.createElement(tag) as LovelaceCardElement;
  const hass: HomeAssistant = { language: "en", callWS: async () => ({}) as never };

  // Trigger mount via hass setter on elA and connectedCallback on elB concurrently
  elA.hass = hass;
  document.body.appendChild(elA);
  document.body.appendChild(elB);
  assert.equal(loadCount, 1);

  releaseLoad(MinimalInnerCard);
  await settle();

  assert.equal(loadCount, 1);
  // MinimalInnerCard omits getCardSize/getGridOptions -> falls back to spec defaults
  assert.equal(elA.getCardSize?.(), 5);
  assert.deepEqual(elA.getGridOptions?.(), { columns: 8, rows: "auto" });
  assert.equal((elA.firstElementChild as unknown as MinimalInnerCard).receivedHass, hass);
  assert.ok(elB.firstElementChild);

  // Reconnecting an already-mounted card keeps the existing inner element
  const existingInner = elA.firstElementChild;
  elA.remove();
  document.body.appendChild(elA);
  await settle();
  assert.equal(elA.firstElementChild, existingInner);

  elA.remove();
  elB.remove();

  // Non-Error rejection stringifies cleanly
  const strErrTag = "kc-test-lazy-card-str-err";
  const StrErrCtor = createLazyCardClass({
    tagName: strErrTag,
    card: { type: strErrTag, name: "Str Err", description: "desc" },
    stubConfig: () => ({ type: `custom:${strErrTag}` }),
    cardSize: 1,
    gridOptions: { columns: 6 },
    load: async () => {
      throw "offline-string-reason";
    },
  });
  customElements.define(strErrTag, StrErrCtor);
  const elErr = document.createElement(strErrTag) as LovelaceCardElement;
  document.body.appendChild(elErr);
  await settle();
  assert.ok(
    (elErr.querySelector(".kc-lazy-error")?.textContent || "").includes("offline-string-reason"),
  );
  elErr.remove();
});

test("registerAllLazyCards registers all 14 KrautControl cards, guards double registration, exposes stubs, and lazy-loads every wrapper", async () => {
  registerAllLazyCards();
  const countAfterFirst = (window.customCards || []).length;
  // Double-registration guard must not throw or duplicate entries
  registerAllLazyCards();
  assert.equal((window.customCards || []).length, countAfterFirst);

  const expected: Array<{ tag: string; size: number }> = [
    { tag: "kraut-control-status-card", size: 2 },
    { tag: "kraut-control-nav-card", size: 2 },
    { tag: "kraut-control-climate-chart-card", size: 7 },
    { tag: "kraut-control-field-guide-card", size: 7 },
    { tag: "kraut-control-phase-tip-card", size: 4 },
    { tag: "kraut-control-light-cycle-card", size: 6 },
    { tag: "kraut-control-actuators-card", size: 3 },
    { tag: "kraut-control-journal-card", size: 6 },
    { tag: "kraut-control-irrigation-card", size: 3 },
    { tag: "kraut-control-curing-card", size: 3 },
    { tag: "kraut-control-run-card", size: 4 },
    { tag: "kraut-control-overview-card", size: 5 },
    { tag: "kraut-control-settings-card", size: 6 },
    { tag: "kraut-control-camera-card", size: 5 },
  ];

  // Removed redundant report-download-card must no longer be registered
  assert.equal(customElements.get("kraut-control-report-download-card"), undefined);
  assert.equal(
    (window.customCards || []).some((c) => c.type === "kraut-control-report-download-card"),
    false,
  );

  const mockHass: HomeAssistant = {
    language: "en",
    locale: { language: "en" },
    states: {},
    callWS: async () => ({ found: false, language: "en" }) as never,
  };

  for (const { tag, size } of expected) {
    const ctor = customElements.get(tag) as
      | (CustomElementConstructor & {
          getStubConfig?: () => Record<string, unknown>;
          getConfigForm?: () => {
            schema: Array<{ name: string }>;
            computeLabel: (s: { name: string }) => string;
          };
        })
      | undefined;
    assert.ok(ctor, `Missing customElement ${tag}`);
    assert.ok(
      (window.customCards || []).some((c) => c.type === tag),
      `Missing customCards entry ${tag}`,
    );

    const stub = ctor.getStubConfig?.();
    assert.equal(stub?.type, `custom:${tag}`);
    const wrapperForm = ctor.getConfigForm?.() as
      | {
          schema: Array<{ name: string; selector?: { entity?: { integration?: string } } }>;
          computeLabel: (s: { name: string }) => string;
        }
      | undefined;
    assert.ok(wrapperForm && Array.isArray(wrapperForm.schema), `Missing getConfigForm on ${tag}`);
    const wrapperEntField = wrapperForm.schema.find((f) => f.name === "entity");
    if (wrapperEntField) {
      assert.equal(wrapperEntField.selector?.entity?.integration, "kraut_control");
    }
    assert.ok(
      typeof cardMeta(tag).card.documentationURL === "string" &&
        cardMeta(tag).card.documentationURL!.startsWith(
          "https://github.com/manndreas/kraut-control/",
        ),
      `Invalid documentationURL on ${tag}: ${cardMeta(tag).card.documentationURL}`,
    );

    if (tag === "kraut-control-overview-card") {
      const form = ctor.getConfigForm?.() as
        | {
            schema: Array<{ name: string; selector?: { entity?: { integration?: string } } }>;
            computeLabel: (s: { name: string }) => string;
          }
        | undefined;
      assert.ok(form && Array.isArray(form.schema) && form.schema.length >= 3);
      const entField = form.schema.find((f) => f.name === "entity");
      assert.equal(entField?.selector?.entity?.integration, "kraut_control");
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "show_camera" }), "Show camera preview");
      assert.equal(form.computeLabel({ name: "unknown_field" }), "unknown_field");
      document.documentElement.lang = "de";
      assert.equal(form.computeLabel({ name: "show_camera" }), "Kamera-Vorschau anzeigen");
      assert.equal(form.computeLabel({ name: "growbox" }), "Growbox-Name (optional)");
      document.documentElement.lang = "en";
    }
    if (tag === "kraut-control-curing-card") {
      const form = ctor.getConfigForm?.();
      assert.ok(form && Array.isArray(form.schema) && form.schema.length >= 4);
      document.documentElement.lang = "en";
      assert.equal(
        form.computeLabel({ name: "journal_path" }),
        "Journal navigation path (optional)",
      );
      document.documentElement.lang = "de";
      assert.equal(
        form.computeLabel({ name: "journal_path" }),
        "Journal-Navigationspfad (optional)",
      );
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "unknown_field" }), "unknown_field");
    }
    if (tag === "kraut-control-irrigation-card") {
      const form = ctor.getConfigForm?.();
      assert.ok(form && Array.isArray(form.schema) && form.schema.length >= 3);
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "show_header" }), "Show card header");
      document.documentElement.lang = "de";
      assert.equal(form.computeLabel({ name: "show_header" }), "Kartenkopf anzeigen");
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "unknown_field" }), "unknown_field");
    }
    if (tag === "kraut-control-run-card") {
      const form = ctor.getConfigForm?.();
      assert.ok(form && Array.isArray(form.schema) && form.schema.length >= 3);
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "show_header" }), "Show card header");
      document.documentElement.lang = "de";
      assert.equal(form.computeLabel({ name: "show_header" }), "Kartenkopf anzeigen");
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "unknown_field" }), "unknown_field");
    }
    if (tag === "kraut-control-settings-card") {
      const form = ctor.getConfigForm?.();
      assert.ok(form && Array.isArray(form.schema) && form.schema.length >= 3);
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "scope" }), "Scope");
      document.documentElement.lang = "de";
      assert.equal(form.computeLabel({ name: "scope" }), "Bereich");
      document.documentElement.lang = "en";
      assert.equal(form.computeLabel({ name: "unknown_field" }), "unknown_field");
    }

    const el = document.createElement(tag) as LovelaceCardElement;
    assert.equal(el.getCardSize?.(), size);
    const grid = el.getGridOptions?.();
    assert.ok(grid && "columns" in grid);

    el.setConfig(stub || { type: `custom:${tag}` });
    el.hass = mockHass;
    document.body.appendChild(el);
    // Dynamic ESM imports for large cards (e.g. field-guide-card) compile on demand on first load
    await waitFor(() => Boolean(el.firstElementChild), undefined, 5000);

    assert.ok(customElements.get(`${tag}-impl`), `Expected lazy impl ${tag}-impl to be registered`);
    assert.equal(el.querySelector(".kc-lazy-error"), null, `Unexpected lazy load error for ${tag}`);
    const inner = el.firstElementChild as LovelaceCardElement | null;
    assert.ok(inner, `Expected mounted inner element for ${tag}`);
    // Verify loaded card class grid options and configForm stay 1:1 with central cardMeta
    assert.deepEqual(inner.getGridOptions?.(), cardMeta(tag).gridOptions);
    const implCtor = customElements.get(`${tag}-impl`) as
      | (CustomElementConstructor & {
          getConfigForm?: () => { schema: Array<{ name: string }> };
        })
      | undefined;
    assert.ok(
      Array.isArray(implCtor?.getConfigForm?.()?.schema),
      `Expected static getConfigForm() on ${tag}-impl`,
    );
    el.remove();
  }
});

test("createLazyCardClass prevents zombie mounts on disconnect-before-resolve and throttles chunk errors with Retry button", async () => {
  // 1) Disconnect before chunk resolves must NOT instantiate inner card or forward hass/config
  let innerConstructed = 0;
  class TrackedInnerCard extends HTMLElement {
    constructor() {
      super();
      innerConstructed += 1;
    }
    setConfig(): void {}
    set hass(_v: HomeAssistant) {}
  }

  let releaseZombie!: (ctor: CustomElementConstructor) => void;
  const zombieTag = "kc-test-lazy-zombie-guard";
  customElements.define(
    zombieTag,
    createLazyCardClass({
      tagName: zombieTag,
      card: { type: zombieTag, name: "Zombie Guard", description: "desc" },
      stubConfig: () => ({ type: `custom:${zombieTag}` }),
      cardSize: 2,
      gridOptions: { columns: 12, rows: "auto" },
      load: () =>
        new Promise<CustomElementConstructor>((resolve) => {
          releaseZombie = resolve;
        }),
    }),
  );

  const zEl = document.createElement(zombieTag) as LovelaceCardElement;
  document.body.appendChild(zEl);
  zEl.setConfig({ type: `custom:${zombieTag}` });
  zEl.hass = { language: "en", callWS: async () => ({}) as never };
  zEl.remove();
  releaseZombie(TrackedInnerCard);
  await settle();
  assert.equal(innerConstructed, 0, "disconnected wrapper must not mount zombie inner card");
  assert.equal(zEl.firstElementChild, null);

  // Reconnecting later mounts immediately from the already-registered impl
  document.body.appendChild(zEl);
  await settle();
  assert.equal(innerConstructed, 1);
  assert.ok(zEl.firstElementChild);
  zEl.remove();

  // 2) Chunk load failure shows role="alert" + Retry button and throttles repeated hass ticks
  const fakeNow = 500_000;
  const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => fakeNow);
  try {
    let attempts = 0;
    const retryTag = "kc-test-lazy-retry-btn";
    customElements.define(
      retryTag,
      createLazyCardClass({
        tagName: retryTag,
        card: { type: retryTag, name: "Retry Btn", description: "desc" },
        stubConfig: () => ({ type: `custom:${retryTag}` }),
        cardSize: 2,
        gridOptions: { columns: 12, rows: "auto" },
        load: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error("stale chunk hash");
          }
          return FakeInnerCard;
        },
      }),
    );

    const rEl = document.createElement(retryTag) as LovelaceCardElement;
    document.body.appendChild(rEl);
    await settle();
    assert.equal(attempts, 1);

    const errBox = rEl.querySelector('.kc-lazy-error[role="alert"]');
    assert.ok(errBox, "expected alert role on lazy error box");
    const retryBtn = errBox.querySelector("button.kc-lazy-retry") as HTMLButtonElement | null;
    assert.ok(retryBtn, "expected Retry button in lazy error box");

    // Repeated hass updates within 15s cooldown must NOT storm chunk fetches
    rEl.hass = { language: "en", callWS: async () => ({}) as never };
    rEl.hass = { language: "en", callWS: async () => ({}) as never };
    await settle();
    assert.equal(attempts, 1);

    // Clicking Retry immediately clears backoff and mounts inner card
    retryBtn.click();
    await settle();
    assert.equal(attempts, 2);
    assert.equal(rEl.querySelector(".kc-lazy-error"), null);
    assert.ok(rEl.firstElementChild);
    rEl.remove();

    // German document language localizes lazy error text and Retry button label
    const prevLang = document.documentElement.lang;
    document.documentElement.lang = "de";
    try {
      const deErrTag = "kc-test-lazy-de-err";
      customElements.define(
        deErrTag,
        createLazyCardClass({
          tagName: deErrTag,
          card: { type: deErrTag, name: "DE Err", description: "desc" },
          stubConfig: () => ({ type: `custom:${deErrTag}` }),
          cardSize: 2,
          gridOptions: { columns: 12, rows: "auto" },
          load: async () => {
            throw new Error("netzwerkfehler");
          },
        }),
      );
      const deEl = document.createElement(deErrTag) as LovelaceCardElement;
      document.body.appendChild(deEl);
      await settle();
      const deBox = deEl.querySelector('.kc-lazy-error[role="alert"]');
      assert.ok(deBox?.textContent?.includes("konnte nicht geladen werden"));
      assert.equal(deBox?.querySelector("button.kc-lazy-retry")?.textContent, "Erneut versuchen");
      deEl.remove();
    } finally {
      document.documentElement.lang = prevLang;
    }

    // Explicit config.language or hass.locale.language overrides English document.lang on chunk error
    const cfgLangTag = "kc-test-lazy-cfg-lang";
    customElements.define(
      cfgLangTag,
      createLazyCardClass({
        tagName: cfgLangTag,
        card: { type: cfgLangTag, name: "Cfg Lang Err", description: "desc" },
        stubConfig: () => ({ type: `custom:${cfgLangTag}` }),
        cardSize: 2,
        gridOptions: { columns: 12, rows: "auto" },
        load: async () => {
          throw new Error("chunk 404");
        },
      }),
    );
    const cfgLangEl = document.createElement(cfgLangTag) as LovelaceCardElement;
    cfgLangEl.setConfig({ type: `custom:${cfgLangTag}`, language: "de" });
    document.body.appendChild(cfgLangEl);
    await settle();
    assert.equal(cfgLangEl.querySelector("button.kc-lazy-retry")?.textContent, "Erneut versuchen");
    cfgLangEl.remove();
  } finally {
    nowSpy.mockRestore();
  }
});
