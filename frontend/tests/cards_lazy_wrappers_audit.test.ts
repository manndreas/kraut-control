import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  createLazyCardClass,
  type LovelaceCardElement,
  registerAllLazyCards,
} from "../src/cards/lazy_wrappers.ts";
import { CARD_METAS } from "../src/cards/meta.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle } from "./dom_helper.ts";

function makeHass(overrides: Partial<HomeAssistant> = {}): HomeAssistant {
  return {
    language: "en",
    callWS: async () => ({}) as never,
    ...overrides,
  };
}

class BasicInnerCard extends HTMLElement {
  public events: string[] = [];
  public receivedConfig: Record<string, unknown> | null = null;
  public receivedHass: HomeAssistant | undefined;

  setConfig(config: Record<string, unknown>): void {
    this.events.push("setConfig");
    this.receivedConfig = config;
  }

  set hass(value: HomeAssistant | undefined) {
    this.events.push("hass");
    this.receivedHass = value;
  }

  get hass(): HomeAssistant | undefined {
    return this.receivedHass;
  }

  connectedCallback(): void {
    this.events.push("connected");
  }

  getCardSize(): number {
    return 6;
  }

  getGridOptions(): Record<string, unknown> {
    return { columns: 6, rows: 3 };
  }
}

describe("lazy_wrappers lifecycle, races, security, and parity", () => {
  test("buffers config and hass while detached without fetching until connected", async () => {
    let loadCount = 0;
    const tag = "kc-audit-detached-buffer";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Detached Buffer", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 0,
        gridOptions: { columns: "full", rows: "auto" },
        load: async () => {
          loadCount += 1;
          return BasicInnerCard;
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    const h1 = makeHass({ language: "de" });
    el.setConfig({ type: `custom:${tag}`, growbox: "Tent 1" });
    el.hass = h1;
    assert.equal(el.hass, h1);
    el.hass = undefined;
    assert.equal(el.hass, undefined);
    el.hass = h1;
    await settle();
    assert.equal(loadCount, 0, "detached element must not trigger chunk import");
    assert.equal(el.firstElementChild, null);

    document.body.appendChild(el);
    // cardSize <= 0 skips minHeight reservation
    assert.equal(el.style.minHeight, "");
    await settle();
    assert.equal(loadCount, 1);

    const inner = el.firstElementChild as unknown as BasicInnerCard;
    assert.ok(inner);
    assert.deepEqual(inner.events, ["setConfig", "hass", "connected"]);
    assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "Tent 1" });
    assert.equal(inner.receivedHass, h1);
    el.remove();
  });

  test("ignores rejection after disconnect, clears cached promise, and recovers on reconnect", async () => {
    let attempts = 0;
    let rejectFirst!: (reason: unknown) => void;
    const tag = "kc-audit-disconnect-reject";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Disconnect Reject", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 3,
        gridOptions: { columns: 12, rows: "auto" },
        load: () => {
          attempts += 1;
          if (attempts === 1) {
            return new Promise<CustomElementConstructor>((_resolve, reject) => {
              rejectFirst = reject;
            });
          }
          return Promise.resolve(BasicInnerCard);
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);
    assert.equal(el.getAttribute("aria-busy"), "true");
    assert.equal(el.style.minHeight, "132px");
    assert.equal(attempts, 1);

    // Detach before first chunk import rejects
    el.remove();
    assert.equal(el.getAttribute("aria-busy"), null);
    rejectFirst(new Error("transient offline"));
    await settle();
    assert.equal(el.querySelector(".kc-lazy-error"), null);
    assert.equal(el.firstElementChild, null);

    // Trailing config/hass updates while detached must not trigger network loads
    el.setConfig({ type: `custom:${tag}`, growbox: "After Detach" });
    el.hass = makeHass();
    await settle();
    assert.equal(attempts, 1);

    // Reconnecting retries cleanly because rejected promise was evicted
    document.body.appendChild(el);
    await settle();
    assert.equal(attempts, 2);
    assert.equal(el.getAttribute("aria-busy"), null);
    assert.equal(el.style.minHeight, "");
    const inner = el.firstElementChild as unknown as BasicInnerCard;
    assert.ok(inner);
    assert.deepEqual(inner.receivedConfig, { type: `custom:${tag}`, growbox: "After Detach" });
    el.remove();
  });

  test("shares single chunk fetch across disconnect-then-reconnect while in-flight without double mount", async () => {
    let loadCount = 0;
    let innerConstructed = 0;
    class CountedInnerCard extends HTMLElement {
      constructor() {
        super();
        innerConstructed += 1;
      }
      setConfig(): void {}
      set hass(_v: HomeAssistant | undefined) {}
    }

    let resolveLoad!: (ctor: CustomElementConstructor) => void;
    const tag = "kc-audit-reconnect-inflight";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Reconnect Inflight", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: () => {
          loadCount += 1;
          return new Promise<CustomElementConstructor>((resolve) => {
            resolveLoad = resolve;
          });
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);
    el.remove();
    document.body.appendChild(el);
    assert.equal(loadCount, 1);

    resolveLoad(CountedInnerCard);
    await settle();
    assert.equal(loadCount, 1);
    assert.equal(innerConstructed, 1);
    assert.equal(el.children.length, 1);
    el.remove();
  });

  test("handles external registration of -impl tag while chunk load is in-flight", async () => {
    class PreRegisteredCard extends HTMLElement {
      public readonly marker = "pre-registered";
      setConfig(): void {}
      set hass(_v: HomeAssistant | undefined) {}
    }

    let resolveLoad!: (ctor: CustomElementConstructor) => void;
    const tag = "kc-audit-external-impl";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "External Impl", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: () =>
          new Promise<CustomElementConstructor>((resolve) => {
            resolveLoad = resolve;
          }),
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);

    // Simulate another module registering `${tag}-impl` before `spec.load()` resolves
    customElements.define(`${tag}-impl`, PreRegisteredCard);
    resolveLoad(BasicInnerCard);
    await settle();

    const inner = el.firstElementChild as unknown as PreRegisteredCard | null;
    assert.ok(inner);
    assert.equal(inner.marker, "pre-registered");
    el.remove();
  });

  test("rejects non-constructor chunk exports without poisoning customElements and recovers on retry", async () => {
    let attempt = 0;
    const tag = "kc-audit-invalid-export";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Invalid Export", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: async () => {
          attempt += 1;
          if (attempt === 1) {
            return null as unknown as CustomElementConstructor;
          }
          if (attempt === 2) {
            throw new Error("sync-like failure");
          }
          return BasicInnerCard;
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);
    await settle();

    assert.equal(
      customElements.get(`${tag}-impl`),
      undefined,
      "invalid export must not register a broken custom element",
    );
    assert.ok(
      (el.querySelector(".kc-lazy-error")?.textContent ?? "").includes("did not export a card"),
    );

    // Retry attempt 2 fails too; attempt 3 succeeds cleanly
    (el.querySelector("button.kc-lazy-retry") as HTMLButtonElement).click();
    await settle();
    assert.equal(attempt, 2);
    assert.ok(
      (el.querySelector(".kc-lazy-error")?.textContent ?? "").includes("sync-like failure"),
    );

    (el.querySelector("button.kc-lazy-retry") as HTMLButtonElement).click();
    await settle();
    assert.equal(attempt, 3);
    assert.equal(el.querySelector(".kc-lazy-error"), null);
    assert.ok(el.firstElementChild instanceof BasicInnerCard);
    el.remove();
  });

  test("catches synchronous throw from spec.load without poisoning retries", async () => {
    let attempt = 0;
    const tag = "kc-audit-sync-throw";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Sync Throw", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: () => {
          attempt += 1;
          if (attempt === 1) {
            throw new Error("sync boom");
          }
          return Promise.resolve(BasicInnerCard);
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    document.body.appendChild(el);
    await settle();
    assert.ok((el.querySelector(".kc-lazy-error")?.textContent ?? "").includes("sync boom"));

    (el.querySelector("button.kc-lazy-retry") as HTMLButtonElement).click();
    await settle();
    assert.equal(attempt, 2);
    assert.equal(el.querySelector(".kc-lazy-error"), null);
    assert.ok(el.firstElementChild instanceof BasicInnerCard);
    el.remove();
  });

  test("assigns inner and clears cold-load chrome before attach so re-entrant connectedCallback delegates", async () => {
    const tag = "kc-audit-reentrant-connect";
    const reentrantCfg = { type: `custom:${tag}`, growbox: "Reentrant" };
    const reentrantHass = makeHass({ language: "de" });

    let observedMinHeight: string | null = null;
    let observedAriaBusy: string | null = "unset";
    let observedCardSize = -1;
    let observedGrid: Record<string, unknown> | undefined;

    class ReentrantInnerCard extends HTMLElement {
      public configs: Array<Record<string, unknown>> = [];
      public hassHistory: Array<HomeAssistant | undefined> = [];

      setConfig(cfg: Record<string, unknown>): void {
        this.configs.push(cfg);
      }

      set hass(value: HomeAssistant | undefined) {
        this.hassHistory.push(value);
      }

      getCardSize(): number {
        return 8;
      }

      getGridOptions(): Record<string, unknown> {
        return { columns: 4, rows: 2 };
      }

      connectedCallback(): void {
        const host = this.parentElement as LovelaceCardElement | null;
        if (!host) return;
        observedMinHeight = host.style.minHeight;
        observedAriaBusy = host.getAttribute("aria-busy");
        observedCardSize = host.getCardSize?.() ?? -1;
        observedGrid = host.getGridOptions?.();
        host.setConfig(reentrantCfg);
        host.hass = reentrantHass;
      }
    }

    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "Reentrant", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: async () => ReentrantInnerCard,
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    el.setConfig({ type: `custom:${tag}`, growbox: "Initial" });
    document.body.appendChild(el);
    await settle();

    const inner = el.firstElementChild as unknown as ReentrantInnerCard;
    assert.ok(inner);
    assert.equal(observedMinHeight, "");
    assert.equal(observedAriaBusy, null);
    assert.equal(observedCardSize, 8);
    assert.deepEqual(observedGrid, { columns: 4, rows: 2 });
    assert.equal(inner.configs.length, 2);
    assert.deepEqual(inner.configs[1], reentrantCfg);
    assert.equal(inner.hassHistory.at(-1), reentrantHass);
    el.remove();
  });

  test("retries automatically on hass tick after cooldown expires and ignores undefined hass", async () => {
    let now = 1_000_000;
    const nowSpy = vi.spyOn(Date, "now").mockImplementation(() => now);
    try {
      let attempts = 0;
      const tag = "kc-audit-cooldown-auto-retry";
      customElements.define(
        tag,
        createLazyCardClass({
          tagName: tag,
          card: { type: tag, name: "Cooldown Retry", description: "desc" },
          stubConfig: () => ({ type: `custom:${tag}` }),
          cardSize: 2,
          gridOptions: { columns: "full", rows: "auto" },
          load: async () => {
            attempts += 1;
            if (attempts === 1) {
              throw new Error("temporary 503");
            }
            return BasicInnerCard;
          },
        }),
      );

      const el = document.createElement(tag) as LovelaceCardElement;
      document.body.appendChild(el);
      await settle();
      assert.equal(attempts, 1);

      // Clearing hass on an unmounted error card must not trigger retry
      el.hass = undefined;
      await settle();
      assert.equal(attempts, 1);

      // Still inside 15s backoff window
      now += 14_999;
      el.hass = makeHass();
      await settle();
      assert.equal(attempts, 1);

      // Cooldown expired -> next hass tick retries automatically
      now += 1;
      el.hass = makeHass();
      await settle();
      assert.equal(attempts, 2);
      assert.equal(el.querySelector(".kc-lazy-error"), null);
      assert.ok(el.firstElementChild instanceof BasicInnerCard);
      el.remove();
    } finally {
      nowSpy.mockRestore();
    }
  });

  test("escapes XSS payloads via textContent, resolves BCP-47 languages strictly, and preserves Retry focus & a11y", async () => {
    let attempt = 0;
    let rejectSecond!: (err: unknown) => void;
    const xssPayload = '<img src=x onerror="alert(1)"><script>window.__xss=1</script>';
    const tag = "kc-audit-xss-a11y";
    customElements.define(
      tag,
      createLazyCardClass({
        tagName: tag,
        card: { type: tag, name: "   ", description: "desc" },
        stubConfig: () => ({ type: `custom:${tag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: () => {
          attempt += 1;
          if (attempt === 1) {
            return Promise.reject(new Error(xssPayload));
          }
          if (attempt === 2) {
            return new Promise<CustomElementConstructor>((_resolve, reject) => {
              rejectSecond = reject;
            });
          }
          return Promise.resolve(BasicInnerCard);
        },
      }),
    );

    const el = document.createElement(tag) as LovelaceCardElement;
    // Whitespace-only config/locale fall through to trimmed hass.language " de_AT "
    el.setConfig({ type: `custom:${tag}`, language: "   " });
    el.hass = makeHass({ locale: { language: "   " }, language: " de_AT " });
    document.body.appendChild(el);
    await settle();

    // XSS payload must stay inert text, never parsed into DOM nodes
    assert.equal(el.querySelector("img"), null);
    assert.equal(el.querySelector("script"), null);
    const errText = el.querySelector('.kc-lazy-error[role="alert"] span')?.textContent ?? "";
    assert.ok(errText.includes("konnte nicht geladen werden"));
    assert.ok(errText.includes(xssPayload));

    // Blank card.name falls back to tagName in scoped Retry aria-label (Label-in-Name)
    const firstRetry = el.querySelector("button.kc-lazy-retry") as HTMLButtonElement;
    assert.equal(firstRetry.textContent, "Erneut versuchen");
    assert.equal(firstRetry.getAttribute("aria-label"), `Erneut versuchen: ${tag}`);

    // Focus Retry, trigger second attempt -> button reports aria-disabled/aria-busy and blocks double click
    firstRetry.focus();
    assert.equal(document.activeElement, firstRetry);
    firstRetry.click();
    assert.equal(firstRetry.getAttribute("aria-disabled"), "true");
    assert.equal(firstRetry.getAttribute("aria-busy"), "true");
    assert.equal(el.getAttribute("aria-busy"), "true");
    firstRetry.click();
    assert.equal(
      attempt,
      2,
      "repeated click during in-flight reload must not spawn duplicate load",
    );

    // Failing again while Retry had focus restores focus to the replacement Retry button
    rejectSecond(new Error("still offline"));
    await settle();
    const secondRetry = el.querySelector("button.kc-lazy-retry") as HTMLButtonElement;
    assert.ok(secondRetry && secondRetry !== firstRetry);
    assert.equal(document.activeElement, secondRetry);
    assert.equal(el.getAttribute("aria-busy"), null);
    el.remove();

    // Non-German "deu" prefix must resolve to English (parity with meta.ts) and ShadowRoot focus works
    const shadowTag = "kc-audit-shadow-lang";
    customElements.define(
      shadowTag,
      createLazyCardClass({
        tagName: shadowTag,
        card: { type: shadowTag, name: "Shadow Card", description: "desc" },
        stubConfig: () => ({ type: `custom:${shadowTag}` }),
        cardSize: 2,
        gridOptions: { columns: "full", rows: "auto" },
        load: async () => {
          throw new Error("shadow fail");
        },
      }),
    );
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "open" });
    document.body.appendChild(host);

    const shadowCard = document.createElement(shadowTag) as LovelaceCardElement;
    shadowCard.setConfig({ type: `custom:${shadowTag}`, language: "deu" });
    shadow.appendChild(shadowCard);
    await settle();

    const shadowRetry = shadowCard.querySelector("button.kc-lazy-retry") as HTMLButtonElement;
    assert.equal(shadowRetry.textContent, "Retry");
    assert.equal(shadowRetry.getAttribute("aria-label"), "Retry: Shadow Card");
    assert.notEqual(shadow.activeElement, shadowRetry);

    // Focusing Retry inside a ShadowRoot restores focus to the new Retry button on repeat failure
    shadowRetry.focus();
    shadowRetry.click();
    await settle();
    const nextShadowRetry = shadowCard.querySelector("button.kc-lazy-retry") as HTMLButtonElement;
    assert.ok(nextShadowRetry && nextShadowRetry !== shadowRetry);
    assert.equal(shadow.activeElement, nextShadowRetry);
    host.remove();
  });

  test("keeps all 14 CARD_METAS registered in parity with defensive getGridOptions copies", () => {
    registerAllLazyCards();
    assert.equal(CARD_METAS.length, 14);
    for (const meta of CARD_METAS) {
      assert.ok(customElements.get(meta.tagName), `missing wrapper for ${meta.tagName}`);
      const matches = (window.customCards ?? []).filter((entry) => entry.type === meta.tagName);
      assert.equal(matches.length, 1, `expected single customCards entry for ${meta.tagName}`);
      const el = document.createElement(meta.tagName) as LovelaceCardElement;
      const grid = el.getGridOptions?.();
      assert.deepEqual(grid, meta.gridOptions);
      if (grid) {
        grid.columns = 1;
        assert.notDeepEqual(el.getGridOptions?.(), grid);
      }
    }
  });
});
