import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import {
  createLazyCardClass,
  type LazyCardSpec,
  type LovelaceCardElement,
  registerAllLazyCards,
} from "../src/cards/lazy_wrappers.ts";
import { CARD_METAS, cardMeta, isDocumentGerman } from "../src/cards/meta.ts";
import type { HomeAssistant } from "../src/types.ts";
import { createMockHass, settle, waitFor } from "./dom_helper.ts";
import { createDeferred } from "./helpers/async.ts";

type ConfigForm = {
  schema: Array<{
    name: string;
    selector?: {
      entity?: { integration?: string };
      select?: { options?: Array<{ value: string; label: string }> };
    };
  }>;
  computeLabel: (s: { name: string }) => string;
};

type LazyCardStaticMeta = CustomElementConstructor & {
  getStubConfig?: () => Record<string, unknown>;
  getConfigForm?: () => ConfigForm;
};

function getLazyStaticMeta(ctor: CustomElementConstructor | undefined): LazyCardStaticMeta {
  assert.ok(typeof ctor === "function", "Expected custom element constructor");
  return ctor as LazyCardStaticMeta;
}

function getFirstChild(el: Element): Element | null {
  return el.firstElementChild;
}

let testTagCounter = 0;
function nextTag(suffix: string): string {
  testTagCounter += 1;
  return `kc-test-lazy-${suffix}-${testTagCounter}`;
}

function defineLazyCard(
  suffix: string,
  overrides: Partial<Omit<LazyCardSpec, "tagName">> & Pick<LazyCardSpec, "load">,
): { tag: string; ctor: LazyCardStaticMeta } {
  const tag = nextTag(suffix);
  const ctor = createLazyCardClass({
    tagName: tag,
    card: overrides.card ?? { type: tag, name: `Test ${suffix}`, description: "desc" },
    cardName: overrides.cardName,
    stubConfig: overrides.stubConfig ?? (() => ({ type: `custom:${tag}` })),
    configForm: overrides.configForm,
    cardSize: overrides.cardSize ?? 2,
    gridOptions: overrides.gridOptions ?? { columns: 12, rows: "auto" },
    load: overrides.load,
  });
  customElements.define(tag, ctor);
  return { tag, ctor: getLazyStaticMeta(ctor) };
}

const INITIAL_DOC_LANG = document.documentElement.lang;
const INITIAL_NAV_LANG_DESC = Object.getOwnPropertyDescriptor(navigator, "language");

afterEach(() => {
  document.documentElement.lang = INITIAL_DOC_LANG;
  if (INITIAL_NAV_LANG_DESC) {
    Object.defineProperty(navigator, "language", INITIAL_NAV_LANG_DESC);
  } else {
    // Delete any own-property override so navigator.language falls back to Navigator.prototype.
    Reflect.deleteProperty(navigator, "language");
  }
});

class FakeInnerCard extends HTMLElement {
  public callOrder: string[] = [];
  public receivedConfig: Record<string, unknown> | null = null;
  public receivedHass: HomeAssistant | undefined;

  setConfig(config: Record<string, unknown>): void {
    this.callOrder.push("setConfig");
    this.receivedConfig = config;
  }

  set hass(value: HomeAssistant | undefined) {
    this.callOrder.push("hass");
    this.receivedHass = value;
  }

  get hass(): HomeAssistant | undefined {
    return this.receivedHass;
  }

  connectedCallback(): void {
    this.callOrder.push("connected");
  }

  getCardSize(): number {
    return 9;
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: 6, rows: 4 };
  }
}

class MinimalInnerCard extends HTMLElement {
  public receivedConfig: Record<string, unknown> | null = null;
  public receivedHass: HomeAssistant | undefined;

  setConfig(config: Record<string, unknown>): void {
    this.receivedConfig = config;
  }

  set hass(value: HomeAssistant | undefined) {
    this.receivedHass = value;
  }

  get hass(): HomeAssistant | undefined {
    return this.receivedHass;
  }
}

describe("createLazyCardClass", () => {
  test("exposes stubConfig, optional configForm, and defensive pre-mount sizing defaults", () => {
    const withForm = defineLazyCard("with-form", {
      stubConfig: () => ({ type: "custom:with-form", foo: 1 }),
      configForm: () => ({
        schema: [{ name: "growbox" }],
        computeLabel: (field: { name: string }) => field.name,
      }),
      cardSize: 3,
      gridOptions: { columns: "full", rows: "auto" },
      load: async () => FakeInnerCard,
    });

    assert.equal(typeof withForm.ctor.getStubConfig, "function");
    assert.deepEqual(withForm.ctor.getStubConfig?.(), { type: "custom:with-form", foo: 1 });
    assert.equal(typeof withForm.ctor.getConfigForm, "function");
    assert.deepEqual(
      withForm.ctor.getConfigForm?.().schema.map((f) => f.name),
      ["growbox"],
    );

    const el = document.createElement(withForm.tag) as LovelaceCardElement;
    assert.equal(el.getCardSize?.(), 3);
    const grid = el.getGridOptions?.();
    assert.deepEqual(grid, { columns: "full", rows: "auto" });
    if (grid) {
      grid.columns = "mutated";
    }
    assert.deepEqual(el.getGridOptions?.(), { columns: "full", rows: "auto" });

    const withoutForm = defineLazyCard("no-form", {
      cardSize: 4,
      load: async () => FakeInnerCard,
    });
    assert.equal(withoutForm.ctor.getConfigForm, undefined);
  });

  test("buffers detached props, preserves Lovelace upgrade order, delegates after mount, and reuses loaded impl", async () => {
    let loadCount = 0;
    const deferred = createDeferred<CustomElementConstructor>();
    const { tag } = defineLazyCard("ok", {
      stubConfig: () => ({ type: "custom:lazy-ok", foo: 1 }),
      cardSize: 3,
      gridOptions: { columns: "full", rows: "auto" },
      load: () => {
        loadCount += 1;
        return deferred.promise;
      },
    });

    const el = document.createElement(tag) as LovelaceCardElement;
    const fakeHass = createMockHass({ language: "de" }).hass;
    el.setConfig({ type: `custom:${tag}`, growbox: "Tent A" });
    el.hass = fakeHass;
    assert.equal(el.hass, fakeHass);
    await settle();
    assert.equal(loadCount, 0, "detached element must buffer props without loading");
    assert.equal(el.firstElementChild, null);

    document.body.appendChild(el);
    assert.equal(el.style.display, "block");
    assert.equal(el.style.minHeight, "132px");
    assert.equal(el.getAttribute("aria-busy"), "true");
    assert.equal(loadCount, 1);

    deferred.resolve(FakeInnerCard);
    await settle();

    assert.equal(loadCount, 1);
    assert.equal(el.style.minHeight, "");
    assert.equal(el.getAttribute("aria-busy"), null);
    assert.equal(el.getCardSize?.(), 9);
    assert.deepEqual(el.getGridOptions?.(), { columns: 6, rows: 4 });

    const inner = getFirstChild(el);
    assert.ok(inner instanceof FakeInnerCard);
    assert.deepEqual(inner.callOrder, ["setConfig", "hass", "connected"]);
    assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Tent A" });
    assert.equal(inner.receivedHass, fakeHass);

    const nextHass = createMockHass({ language: "en" }).hass;
    el.setConfig({ type: `custom:${tag}`, growbox: "Tent B" });
    el.hass = nextHass;
    assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Tent B" });
    assert.equal(inner.receivedHass, nextHass);
    assert.equal(el.hass, nextHass);

    el.hass = undefined;
    assert.equal(inner.receivedHass, undefined);
    assert.equal(el.hass, undefined);

    // Second instance reuses already-registered impl without re-calling load()
    const el2 = document.createElement(tag) as LovelaceCardElement;
    const secondHass = createMockHass({ language: "de" }).hass;
    el2.setConfig({ type: `custom:${tag}`, growbox: "Tent C" });
    el2.hass = secondHass;
    document.body.appendChild(el2);
    await settle();

    assert.equal(loadCount, 1);
    const inner2 = el2.firstElementChild;
    assert.ok(inner2 instanceof FakeInnerCard);
    assert.notEqual(inner2, inner);
    assert.deepEqual(inner2.callOrder, ["setConfig", "hass", "connected"]);
    assert.deepEqual(inner2.receivedConfig, { type: `custom:${tag}`, growbox: "Tent C" });
    assert.equal(inner2.receivedHass, secondHass);
    assert.equal(el2.getCardSize?.(), 9);
  });

  test("shows inline alert error on chunk load failure and recovers on setConfig retry", async () => {
    let attempt = 0;
    const { tag } = defineLazyCard("fail", {
      card: { type: "fail-card", name: "Fail Lazy", description: "desc" },
      load: async () => {
        attempt += 1;
        if (attempt === 1) {
          throw new Error("chunk network error");
        }
        return FakeInnerCard;
      },
    });

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);
    await settle();

    assert.equal(el.getAttribute("aria-busy"), null);
    assert.equal(el.style.minHeight, "");
    const errEl = el.querySelector('.kc-lazy-error[role="alert"]');
    assert.ok(errEl);
    assert.equal(
      errEl.querySelector("span")?.textContent,
      "Failed to load Fail Lazy: chunk network error",
    );
    const retryBtn = errEl.querySelector("button.kc-lazy-retry");
    assert.ok(retryBtn instanceof HTMLButtonElement);
    assert.equal(retryBtn.type, "button");
    assert.equal(retryBtn.getAttribute("aria-label"), "Retry: Fail Lazy");

    // Retry succeeds because pendingLoad was cleared on error and setConfig resets backoff
    el.setConfig({ type: `custom:${tag}`, growbox: "Recovered Tent" });
    await settle();
    assert.equal(attempt, 2);
    assert.equal(el.querySelector(".kc-lazy-error"), null);
    const inner = getFirstChild(el);
    assert.ok(inner instanceof FakeInnerCard);
    assert.deepEqual(inner.receivedConfig, {
      type: `custom:${tag}`,
      growbox: "Recovered Tent",
    });
  });

  test("deduplicates concurrent mounts, falls back on minimal inner cards, and preserves inner across reconnect", async () => {
    let loadCount = 0;
    const deferred = createDeferred<CustomElementConstructor>();
    const { tag } = defineLazyCard("concurrent", {
      cardSize: 5,
      gridOptions: { columns: 8, rows: "auto" },
      load: () => {
        loadCount += 1;
        return deferred.promise;
      },
    });

    const elA = document.createElement(tag) as LovelaceCardElement;
    const elB = document.createElement(tag) as LovelaceCardElement;
    const hassA = createMockHass({ language: "en" }).hass;
    const hassB = createMockHass({ language: "de" }).hass;

    elA.setConfig({ type: `custom:${tag}`, growbox: "A" });
    elA.hass = hassA;
    assert.equal(loadCount, 0, "setting hass while detached must not start chunk import");

    elB.setConfig({ type: `custom:${tag}`, growbox: "B" });
    elB.hass = hassB;
    document.body.appendChild(elA);
    document.body.appendChild(elB);
    assert.equal(loadCount, 1);

    deferred.resolve(MinimalInnerCard);
    await settle();

    assert.equal(loadCount, 1);
    const innerA = elA.firstElementChild;
    const innerB = elB.firstElementChild;
    assert.ok(innerA instanceof MinimalInnerCard);
    assert.ok(innerB instanceof MinimalInnerCard);
    assert.notEqual(innerA, innerB);
    assert.deepEqual(innerA.receivedConfig, { type: `custom:${tag}`, growbox: "A" });
    assert.equal(innerA.receivedHass, hassA);
    assert.deepEqual(innerB.receivedConfig, { type: `custom:${tag}`, growbox: "B" });
    assert.equal(innerB.receivedHass, hassB);

    // MinimalInnerCard omits getCardSize/getGridOptions -> falls back to spec defaults
    assert.equal(elA.getCardSize?.(), 5);
    assert.deepEqual(elA.getGridOptions?.(), { columns: 8, rows: "auto" });

    // Reconnecting an already-mounted card keeps the existing inner element
    elA.remove();
    document.body.appendChild(elA);
    await settle();
    assert.equal(elA.firstElementChild, innerA);
    assert.equal(loadCount, 1);
  });

  test("propagates a shared in-flight rejection to concurrent instances and allows both to recover", async () => {
    let attempts = 0;
    const firstLoad = createDeferred<CustomElementConstructor>();
    const { tag } = defineLazyCard("concurrent-fail", {
      load: () => {
        attempts += 1;
        if (attempts === 1) {
          return firstLoad.promise;
        }
        return Promise.resolve(FakeInnerCard);
      },
    });

    const elA = document.createElement(tag) as LovelaceCardElement;
    const elB = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(elA);
    document.body.appendChild(elB);
    assert.equal(attempts, 1);

    firstLoad.reject(new Error("shared chunk timeout"));
    await settle();

    assert.ok(
      (elA.querySelector(".kc-lazy-error")?.textContent ?? "").includes("shared chunk timeout"),
    );
    assert.ok(
      (elB.querySelector(".kc-lazy-error")?.textContent ?? "").includes("shared chunk timeout"),
    );

    // Retrying elA triggers attempt 2 and registers -impl; elB then mounts without a 3rd load
    elA.setConfig({ type: `custom:${tag}`, growbox: "A" });
    await settle();
    assert.equal(attempts, 2);
    assert.ok(elA.firstElementChild instanceof FakeInnerCard);

    const retryB = elB.querySelector("button.kc-lazy-retry");
    assert.ok(retryB instanceof HTMLButtonElement);
    retryB.click();
    await settle();
    assert.equal(attempts, 2);
    assert.ok(elB.firstElementChild instanceof FakeInnerCard);
  });

  test("stringifies non-Error throws and localizes opaque error fallbacks in DE and EN", async () => {
    const strErr = defineLazyCard("str-err", {
      cardSize: 1,
      gridOptions: { columns: 6 },
      load: async () => {
        throw "offline-string-reason";
      },
    });
    const elStr = document.createElement(strErr.tag) as LovelaceCardElement;
    document.body.appendChild(elStr);
    await settle();
    assert.equal(
      elStr.querySelector(".kc-lazy-error span")?.textContent,
      "Failed to load Test str-err: offline-string-reason",
    );

    const blankErr = defineLazyCard("blank-err", {
      cardSize: 1,
      gridOptions: { columns: 6 },
      load: async () => {
        throw {};
      },
    });

    const elDe = document.createElement(blankErr.tag) as LovelaceCardElement;
    elDe.setConfig({ language: "de" });
    document.body.appendChild(elDe);
    await settle();
    assert.equal(
      elDe.querySelector(".kc-lazy-error span")?.textContent,
      "Karte Test blank-err konnte nicht geladen werden: Unbekannter Fehler",
    );
    assert.equal(elDe.querySelector("button.kc-lazy-retry")?.textContent, "Erneut versuchen");

    const elEn = document.createElement(blankErr.tag) as LovelaceCardElement;
    elEn.setConfig({ language: "en" });
    document.body.appendChild(elEn);
    await settle();
    assert.equal(
      elEn.querySelector(".kc-lazy-error span")?.textContent,
      "Failed to load Test blank-err: Unknown error",
    );
    assert.equal(elEn.querySelector("button.kc-lazy-retry")?.textContent, "Retry");
  });

  test("prevents zombie mounts on disconnect-before-resolve and mounts cleanly on reconnect", async () => {
    let innerConstructed = 0;
    class TrackedInnerCard extends HTMLElement {
      public receivedConfig: Record<string, unknown> | null = null;
      public receivedHass: HomeAssistant | undefined;
      constructor() {
        super();
        innerConstructed += 1;
      }
      setConfig(config: Record<string, unknown>): void {
        this.receivedConfig = config;
      }
      set hass(v: HomeAssistant | undefined) {
        this.receivedHass = v;
      }
    }

    const deferred = createDeferred<CustomElementConstructor>();
    const { tag } = defineLazyCard("zombie-guard", {
      load: () => deferred.promise,
    });

    const zEl = document.createElement(tag) as LovelaceCardElement;
    const hass = createMockHass({ language: "en" }).hass;
    document.body.appendChild(zEl);
    zEl.setConfig({ type: `custom:${tag}`, growbox: "Buffered" });
    zEl.hass = hass;
    zEl.remove();
    assert.equal(zEl.getAttribute("aria-busy"), null);

    deferred.resolve(TrackedInnerCard);
    await settle();
    assert.equal(innerConstructed, 0, "disconnected wrapper must not mount zombie inner card");
    assert.equal(zEl.firstElementChild, null);

    // Reconnecting later mounts immediately from the already-registered impl with buffered props
    document.body.appendChild(zEl);
    await settle();
    assert.equal(innerConstructed, 1);
    const inner = getFirstChild(zEl);
    assert.ok(inner instanceof TrackedInnerCard);
    assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Buffered" });
    assert.equal(inner.receivedHass, hass);
  });

  test("throttles hass retries during 15s cooldown, auto-retries after expiry, and supports immediate Retry button", async () => {
    let fakeNow = 500_000;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    let attempts = 0;
    const { tag } = defineLazyCard("retry-cooldown", {
      load: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("stale chunk hash");
        }
        return FakeInnerCard;
      },
    });

    const rEl = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(rEl);
    await settle();
    assert.equal(attempts, 1);

    const errBox = rEl.querySelector('.kc-lazy-error[role="alert"]');
    assert.ok(errBox instanceof HTMLElement, "expected alert role on lazy error box");
    assert.ok(errBox.style.cssText.includes("border-inline-start"));
    assert.ok(!errBox.style.cssText.includes("border-left"));
    const errTextSpan = errBox.querySelector("span");
    assert.ok(errTextSpan instanceof HTMLElement);
    assert.ok(errTextSpan.style.cssText.includes("overflow-wrap: anywhere"));
    const styleText = rEl.querySelector("style")?.textContent ?? "";
    assert.ok(styleText.includes(".kc-lazy-retry:hover"));
    assert.ok(styleText.includes(".kc-lazy-retry:focus-visible"));
    const retryBtn = errBox.querySelector("button.kc-lazy-retry");
    assert.ok(retryBtn instanceof HTMLButtonElement, "expected Retry button in lazy error box");

    // Repeated hass updates within 15s cooldown must NOT storm chunk fetches
    rEl.hass = createMockHass({ language: "en" }).hass;
    fakeNow += 14_999;
    rEl.hass = createMockHass({ language: "en" }).hass;
    await settle();
    assert.equal(attempts, 1);

    // Clicking Retry immediately clears backoff and mounts inner card
    retryBtn.click();
    assert.equal(retryBtn.getAttribute("aria-disabled"), "true");
    assert.equal(retryBtn.getAttribute("aria-busy"), "true");
    retryBtn.click();
    await settle();
    assert.equal(attempts, 2);
    assert.equal(rEl.querySelector(".kc-lazy-error"), null);
    assert.ok(rEl.firstElementChild instanceof FakeInnerCard);

    // Verify automatic hass-driven retry once the 15s cooldown expires
    let autoAttempts = 0;
    const autoCard = defineLazyCard("auto-cooldown", {
      load: async () => {
        autoAttempts += 1;
        if (autoAttempts === 1) {
          throw new Error("transient 502");
        }
        return FakeInnerCard;
      },
    });
    const autoEl = document.createElement(autoCard.tag) as LovelaceCardElement;
    document.body.appendChild(autoEl);
    await settle();
    assert.equal(autoAttempts, 1);

    fakeNow += 14_999;
    autoEl.hass = createMockHass({ language: "en" }).hass;
    await settle();
    assert.equal(autoAttempts, 1);

    fakeNow += 1;
    autoEl.hass = createMockHass({ language: "en" }).hass;
    await settle();
    assert.equal(autoAttempts, 2);
    assert.ok(autoEl.firstElementChild instanceof FakeInnerCard);
  });

  test("localizes lazy error UI from document lang, config.language, and hass.locale.language", async () => {
    document.documentElement.lang = "de";
    const deDocCard = defineLazyCard("de-doc-err", {
      load: async () => {
        throw new Error("netzwerkfehler");
      },
    });
    const deEl = document.createElement(deDocCard.tag) as LovelaceCardElement;
    document.body.appendChild(deEl);
    await settle();
    const deBox = deEl.querySelector('.kc-lazy-error[role="alert"]');
    assert.ok(deBox?.textContent?.includes("konnte nicht geladen werden"));
    assert.equal(deBox?.querySelector("button.kc-lazy-retry")?.textContent, "Erneut versuchen");

    // Explicit config.language overrides English document.lang on chunk error
    document.documentElement.lang = "en";
    const cfgLangCard = defineLazyCard("cfg-lang-err", {
      load: async () => {
        throw new Error("chunk 404");
      },
    });
    const cfgLangEl = document.createElement(cfgLangCard.tag) as LovelaceCardElement;
    cfgLangEl.setConfig({ type: `custom:${cfgLangCard.tag}`, language: "de" });
    document.body.appendChild(cfgLangEl);
    await settle();
    assert.equal(cfgLangEl.querySelector("button.kc-lazy-retry")?.textContent, "Erneut versuchen");

    // Explicit hass.locale.language overrides English document.lang on chunk error
    const hassLocaleCard = defineLazyCard("hass-locale-err", {
      load: async () => {
        throw new Error("chunk 503");
      },
    });
    const hassLocaleEl = document.createElement(hassLocaleCard.tag) as LovelaceCardElement;
    hassLocaleEl.hass = createMockHass({ locale: { language: "de-AT" }, language: "en" }).hass;
    document.body.appendChild(hassLocaleEl);
    await settle();
    assert.ok(
      hassLocaleEl.querySelector(".kc-lazy-error")?.textContent?.includes("konnte nicht geladen"),
    );
    assert.equal(
      hassLocaleEl.querySelector("button.kc-lazy-retry")?.textContent,
      "Erneut versuchen",
    );
  });
});

describe("registerAllLazyCards", () => {
  type CardMetadataExpectation = {
    tag: string;
    size: number;
    fields: string[];
    enLabels?: Record<string, string>;
    deLabels?: Record<string, string>;
    enSelects?: Record<string, Record<string, string>>;
    deSelects?: Record<string, Record<string, string>>;
  };

  const EXPECTED_CARDS: readonly CardMetadataExpectation[] = [
    {
      tag: "kraut-control-status-card",
      size: 2,
      fields: ["growbox", "name", "show_telemetry", "lung_room_path", "entity"],
      enLabels: {
        name: "Card title (optional)",
        show_telemetry: "Show live telemetry & active control",
        lung_room_path: "Lung Room navigation path (optional)",
      },
      deLabels: {
        growbox: "Growbox-Name (optional)",
        name: "Kartentitel (optional)",
        show_telemetry: "Live-Telemetrie & aktive Regelung anzeigen",
        lung_room_path: "Lung-Room-Navigationspfad (optional)",
      },
    },
    {
      tag: "kraut-control-nav-card",
      size: 2,
      fields: ["growbox", "journal_path", "devices_path", "show_journal", "show_devices", "entity"],
      enLabels: {
        show_journal: "Show Run & Journal row",
        show_devices: "Show Devices & Control row",
      },
      deLabels: {
        show_journal: "Zeile „Durchgang & Tagebuch“ anzeigen",
        show_devices: "Zeile „Geräte & Regelung“ anzeigen",
      },
    },
    {
      tag: "kraut-control-climate-chart-card",
      size: 7,
      fields: ["growbox", "show_header", "default_metric", "default_range", "entity"],
      enSelects: { default_metric: { vpd: "Leaf VPD" }, default_range: { "7d": "7 d" } },
      deSelects: { default_metric: { vpd: "Blatt-VPD" }, default_range: { "7d": "7\u00a0Tage" } },
    },
    {
      tag: "kraut-control-field-guide-card",
      size: 7,
      fields: ["growbox", "initial_tab"],
      enSelects: {
        initial_tab: { diagnostics: "Diagnostics", ai_check: "AI Check" },
      },
      deSelects: {
        initial_tab: { diagnostics: "Diagnose", ai_check: "KI-Check", calculators: "Rechner" },
      },
    },
    {
      tag: "kraut-control-phase-tip-card",
      size: 4,
      fields: ["growbox", "show_header", "field_guide_path", "entity"],
      enLabels: { field_guide_path: "Field Guide navigation path (optional)" },
      deLabels: { field_guide_path: "Kraut-Guide-Navigationspfad (optional)" },
    },
    {
      tag: "kraut-control-light-cycle-card",
      size: 6,
      fields: ["growbox", "show_header", "entity"],
    },
    {
      tag: "kraut-control-actuators-card",
      size: 3,
      fields: ["growbox", "show_header", "scope", "entity"],
      enSelects: { scope: { all: "All" } },
      deSelects: { scope: { all: "Alle" } },
    },
    {
      tag: "kraut-control-journal-card",
      size: 6,
      fields: ["growbox", "show_header", "entity"],
      enLabels: { growbox: "Growbox name (optional)", entity: "Growbox entity (optional)" },
      deLabels: { show_header: "Kartenkopf anzeigen", growbox: "Growbox-Name (optional)" },
    },
    {
      tag: "kraut-control-irrigation-card",
      size: 3,
      fields: ["growbox", "show_header", "entity"],
      enLabels: { show_header: "Show card header", growbox: "Growbox name (optional)" },
      deLabels: { show_header: "Kartenkopf anzeigen" },
    },
    {
      tag: "kraut-control-curing-card",
      size: 3,
      fields: ["growbox", "show_header", "journal_path", "entity"],
      enLabels: { journal_path: "Journal navigation path (optional)" },
      deLabels: { journal_path: "Tagebuch-Navigationspfad (optional)" },
    },
    {
      tag: "kraut-control-run-card",
      size: 4,
      fields: ["growbox", "show_header", "compact", "navigation_path", "initial_tab", "entity"],
      enLabels: {
        show_header: "Show card header",
        compact: "Compact summary mode (read-only)",
        navigation_path: "Navigation path in compact mode (optional)",
        initial_tab: "Initial tab",
      },
      deLabels: {
        show_header: "Kartenkopf anzeigen",
        compact: "Kompaktmodus (nur Übersicht)",
        navigation_path: "Navigationspfad im Kompaktmodus (optional)",
      },
      enSelects: { initial_tab: { overview: "Overview", plan: "Plan & Harvest" } },
      deSelects: { initial_tab: { overview: "Übersicht", plan: "Plan & Ernte" } },
    },
    {
      tag: "kraut-control-overview-card",
      size: 5,
      fields: ["growbox", "show_camera", "navigation_path", "entity"],
      enLabels: { show_camera: "Show camera preview", growbox: "Growbox name (optional)" },
      deLabels: { show_camera: "Kameravorschau anzeigen", growbox: "Growbox-Name (optional)" },
    },
    {
      tag: "kraut-control-settings-card",
      size: 6,
      fields: ["scope", "growbox", "show_header"],
      enLabels: { scope: "Scope" },
      deLabels: { scope: "Bereich" },
      enSelects: { scope: { all: "All (Global + Growboxes)" } },
      deSelects: { scope: { all: "Alle (Global + Growboxen)", quiet_hours: "Nachtruhe" } },
    },
    {
      tag: "kraut-control-camera-card",
      size: 5,
      fields: ["growbox", "show_header", "journal_path", "entity"],
      enLabels: {
        show_header: "Show card header",
        journal_path: "Journal navigation path (optional)",
      },
      deLabels: { journal_path: "Tagebuch-Navigationspfad (optional)" },
    },
    {
      tag: "kraut-control-activity-card",
      size: 5,
      fields: [
        "growbox",
        "show_header",
        "scope",
        "default_range",
        "room",
        "include_linked_lung_room",
        "field_guide_path",
        "entity",
      ],
      enLabels: {
        scope: "Scope",
        default_range: "Default time range",
        room: "Lung Room name or key (optional)",
        include_linked_lung_room: "Include linked Lung Room",
        field_guide_path: "Field Guide navigation path (optional)",
      },
      deLabels: {
        scope: "Bereich",
        default_range: "Standard-Zeitraum",
        room: "Lung-Room-Name oder -Schlüssel (optional)",
        include_linked_lung_room: "Verknüpften Lung Room einschließen",
        field_guide_path: "Kraut-Guide-Navigationspfad (optional)",
      },
      enSelects: {
        scope: { all: "All zones", growbox: "Growbox", lung_room: "Lung Room" },
        default_range: { "6h": "6 h", "24h": "24 h", "7d": "7 d" },
      },
      deSelects: {
        scope: { all: "Alle Bereiche", growbox: "Growbox", lung_room: "Lung Room" },
        default_range: { "6h": "6\u00a0Std.", "24h": "24\u00a0Std.", "7d": "7\u00a0Tage" },
      },
    },
  ];

  const assertConfigForm = (
    spec: CardMetadataExpectation,
    getForm: (() => ConfigForm) | undefined,
    label: string,
  ): void => {
    const origLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "en";
      const enForm = getForm?.();
      if (!enForm || !Array.isArray(enForm.schema)) {
        throw new Error(`Missing getConfigForm on ${label}`);
      }
      assert.deepEqual(
        enForm.schema.map((f) => f.name),
        spec.fields,
        `Schema mismatch on ${label}`,
      );
      const entField = enForm.schema.find((f) => f.name === "entity");
      if (entField) {
        assert.equal(entField.selector?.entity?.integration, "kraut_control");
      }
      assert.equal(enForm.computeLabel({ name: "unknown_field" }), "unknown_field");
      assert.equal(enForm.computeLabel({ name: "constructor" }), "constructor");
      for (const [k, v] of Object.entries(spec.enLabels ?? {})) {
        assert.equal(enForm.computeLabel({ name: k }), v, `EN label ${k} on ${label}`);
      }
      for (const [field, opts] of Object.entries(spec.enSelects ?? {})) {
        const selectOpts: Array<{ value: string; label: string }> | undefined = enForm.schema.find(
          (f) => f.name === field,
        )?.selector?.select?.options;
        assert.ok(Array.isArray(selectOpts), `Missing EN select options for ${field} on ${label}`);
        for (const [val, expectedLabel] of Object.entries(opts)) {
          assert.equal(
            selectOpts.find((o) => o.value === val)?.label,
            expectedLabel,
            `EN option ${field}=${val} on ${label}`,
          );
        }
      }

      document.documentElement.lang = "de";
      const deForm = getForm?.();
      if (!deForm || !Array.isArray(deForm.schema)) {
        throw new Error(`Missing DE getConfigForm on ${label}`);
      }
      assert.deepEqual(
        deForm.schema.map((f) => f.name),
        spec.fields,
        `DE schema mismatch on ${label}`,
      );
      assert.equal(deForm.computeLabel({ name: "unknown_field" }), "unknown_field");
      for (const [k, v] of Object.entries(spec.deLabels ?? {})) {
        assert.equal(deForm.computeLabel({ name: k }), v, `DE label ${k} on ${label}`);
      }
      for (const [field, opts] of Object.entries(spec.deSelects ?? {})) {
        const selectOpts: Array<{ value: string; label: string }> | undefined = deForm.schema.find(
          (f) => f.name === field,
        )?.selector?.select?.options;
        assert.ok(Array.isArray(selectOpts), `Missing DE select options for ${field} on ${label}`);
        for (const [val, expectedLabel] of Object.entries(opts)) {
          assert.equal(
            selectOpts.find((o) => o.value === val)?.label,
            expectedLabel,
            `DE option ${field}=${val} on ${label}`,
          );
        }
      }
    } finally {
      document.documentElement.lang = origLang;
    }
  };

  test("registers all 15 KrautControl cards once, matches CARD_METAS, excludes removed report card, and exposes wrapper metadata", () => {
    // Keep test expectations locked 1:1 to CARD_METAS so new cards cannot bypass coverage
    assert.deepEqual(
      EXPECTED_CARDS.map((c) => c.tag).sort(),
      CARD_METAS.map((m) => m.tagName).sort(),
    );

    registerAllLazyCards();
    const countAfterFirst = (window.customCards ?? []).length;
    // Double-registration guard must not throw or duplicate entries
    registerAllLazyCards();
    const customCards = window.customCards ?? [];
    assert.equal(customCards.length, countAfterFirst);

    // Removed redundant report-download-card must no longer be registered
    assert.equal(customElements.get("kraut-control-report-download-card"), undefined);
    assert.equal(
      customCards.some((c) => c.type === "kraut-control-report-download-card"),
      false,
    );

    for (const spec of EXPECTED_CARDS) {
      const { tag, size } = spec;
      const meta = cardMeta(tag);
      const ctor = getLazyStaticMeta(customElements.get(tag));

      const registeredEntries = customCards.filter((c) => c.type === tag);
      assert.equal(registeredEntries.length, 1, `Expected single customCards entry for ${tag}`);
      assert.deepEqual(registeredEntries[0], meta.card, `Card Picker entry mismatch for ${tag}`);

      const expectedStub = meta.stubConfig();
      assert.deepEqual(ctor.getStubConfig?.(), expectedStub, `Stub mismatch on wrapper ${tag}`);
      assertConfigForm(spec, ctor.getConfigForm, tag);

      const docUrl = meta.card.documentationURL;
      assert.ok(
        typeof docUrl === "string" &&
          docUrl.startsWith("https://github.com/manndreas/kraut-control/"),
        `Invalid documentationURL on ${tag}: ${String(docUrl)}`,
      );

      const el = document.createElement(tag) as LovelaceCardElement;
      assert.equal(el.getCardSize?.(), size);
      assert.equal(meta.cardSize, size);
      assert.deepEqual(el.getGridOptions?.(), meta.gridOptions);
    }
  });

  test("lazy-loads every card wrapper and keeps loaded impl metadata and delegation in 1:1 parity with cardMeta", async () => {
    registerAllLazyCards();
    const mockHass = createMockHass({
      language: "en",
      locale: { language: "en" },
      states: {},
      payload: { found: false, language: "en" },
    }).hass;

    for (const spec of EXPECTED_CARDS) {
      const { tag } = spec;
      const meta = cardMeta(tag);
      const expectedStub = meta.stubConfig();
      const el = document.createElement(tag) as LovelaceCardElement;

      el.setConfig(expectedStub);
      el.hass = mockHass;
      document.body.appendChild(el);
      // Dynamic ESM imports for large cards (e.g. field-guide-card) compile on demand on first load
      await waitFor(() => Boolean(el.firstElementChild), undefined, 5000);

      const implTag = `${tag}-impl`;
      const implCtor = getLazyStaticMeta(customElements.get(implTag));
      assert.equal(
        el.querySelector(".kc-lazy-error"),
        null,
        `Unexpected lazy load error for ${tag}`,
      );
      const inner = el.firstElementChild as LovelaceCardElement | null;
      assert.ok(inner, `Expected mounted inner element for ${tag}`);
      assert.equal(inner.tagName.toLowerCase(), implTag);

      // Verify loaded card class sizing, gridOptions, stubConfig, and configForm stay 1:1 with cardMeta
      assert.equal(typeof inner.getCardSize, "function", `Missing getCardSize on ${implTag}`);
      assert.equal(
        el.getCardSize?.(),
        inner.getCardSize?.(),
        `getCardSize delegation mismatch on ${tag}`,
      );
      assert.deepEqual(inner.getGridOptions?.(), meta.gridOptions);
      assert.deepEqual(el.getGridOptions?.(), meta.gridOptions);
      assert.deepEqual(
        implCtor.getStubConfig?.(),
        expectedStub,
        `Stub mismatch on loaded class ${implTag}`,
      );
      assertConfigForm(spec, implCtor.getConfigForm?.bind(implCtor), implTag);
      assert.ok((meta.cardName?.("en") ?? "").length > 0);
      assert.ok((meta.cardName?.("de") ?? "").length > 0);
      el.remove();
    }
  });

  test("supports dynamic cardSize/gridOptions functions, localized cardName errors, and null hass forwarding", async () => {
    const dyn = defineLazyCard("dynamic-spec", {
      cardName: (lang) => (lang === "de" ? "Dynamische Karte" : "Dynamic Card"),
      cardSize: (cfg) => (cfg?.compact ? 2 : 5),
      gridOptions: (cfg) => ({ columns: cfg?.compact ? 6 : 12, rows: "auto" }),
      load: async () => {
        throw new Error("chunk failed");
      },
    });
    const el = document.createElement(dyn.tag) as LovelaceCardElement;
    assert.equal(el.getCardSize?.(), 5);
    assert.deepEqual(el.getGridOptions?.(), { columns: 12, rows: "auto" });
    el.setConfig({ compact: true, language: "de" });
    assert.equal(el.getCardSize?.(), 2);
    assert.deepEqual(el.getGridOptions?.(), { columns: 6, rows: "auto" });

    // Null hass while unmounted/failed must not trigger extra mount attempts
    el.hass = null;
    document.body.appendChild(el);
    await settle();
    assert.equal(
      el.querySelector(".kc-lazy-error span")?.textContent,
      "Karte Dynamische Karte konnte nicht geladen werden: chunk failed",
    );
    el.remove();
  });
});

describe("isDocumentGerman", () => {
  test("prioritizes <home-assistant>.hass locale over document.lang and navigator.language", () => {
    const haEl = document.createElement("home-assistant") as HTMLElement & {
      hass?: { locale?: { language?: string }; language?: string };
    };

    // 1) <home-assistant>.hass.locale.language takes precedence over documentElement.lang
    document.documentElement.lang = "en";
    haEl.hass = { locale: { language: "de-CH" } };
    document.body.appendChild(haEl);
    assert.equal(isDocumentGerman(), true);

    haEl.hass = { locale: { language: "en-US" } };
    document.documentElement.lang = "de";
    assert.equal(isDocumentGerman(), false);

    // 2) <home-assistant>.hass.language fallback when locale is absent or whitespace-only
    haEl.hass = { locale: { language: "   " }, language: "de_AT" };
    document.documentElement.lang = "en";
    assert.equal(isDocumentGerman(), true);

    // 3) Falls back to documentElement.lang when <home-assistant> has no hass
    haEl.remove();
    document.documentElement.lang = "de-DE";
    assert.equal(isDocumentGerman(), true);
    document.documentElement.lang = "deu";
    assert.equal(isDocumentGerman(), false);

    // 4) Falls back to navigator.language when documentElement.lang is empty or whitespace
    document.documentElement.lang = "   ";
    Object.defineProperty(navigator, "language", { configurable: true, value: "de-DE" });
    assert.equal(isDocumentGerman(), true);
    Object.defineProperty(navigator, "language", { configurable: true, value: "en-GB" });
    assert.equal(isDocumentGerman(), false);
  });
});
