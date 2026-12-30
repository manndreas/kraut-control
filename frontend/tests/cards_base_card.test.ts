import { html } from "lit";
import { afterEach, describe, expect, it } from "vitest";

import {
  asConfigRecord,
  cleanConfigString,
  cleanOptionalBoolean,
  KrautWidgetCard,
  type WidgetCardBaseConfig,
} from "../src/cards/base_card.ts";
import type { CardMeta } from "../src/cards/meta.ts";
import type { HomeAssistant } from "../src/types.ts";
import { cleanupDom, createMockHass, settle } from "./dom_helper.ts";

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

interface DummyConfig extends WidgetCardBaseConfig {
  readonly compact?: boolean;
}

interface DummyPayload {
  readonly value: number;
  readonly language?: string | null;
}

const DUMMY_META = {
  tagName: "kraut-control-status-card",
  card: {
    type: "custom:kc-test-base-widget-card",
    name: "Test Base Widget",
    description: "Test widget card",
  },
  cardName: (lang?: string) => (lang === "de" ? "Test-Widget" : "Test Base Widget"),
  stubConfig: () => ({ type: "custom:kc-test-base-widget-card", growbox: "Tent" }),
  configForm: () => ({ schema: [{ name: "growbox", selector: { text: {} } }] }),
  cardSize: 3,
  gridOptions: { columns: 6, rows: "auto" },
} as unknown as CardMeta<object>;

class TestBaseWidgetCard extends KrautWidgetCard<DummyConfig, DummyPayload> {
  protected static override _meta = DUMMY_META;

  public payloadLog: DummyPayload[] = [];
  public configChangeCount = 0;
  public hassChangeCount = 0;
  public subscribedHassCount = 0;
  public watchChangeCount = 0;
  public blockWidgetFeed = false;
  public reactivityKey = "a";

  constructor() {
    super({
      subscribeType: "kraut_control/sub_test_base",
      fallbackType: "kraut_control/get_test_base",
      initialConfig: {},
    });
  }

  public get exposedLang(): string {
    return this._lang();
  }

  public get widgetData(): DummyPayload | null {
    return this._widget.data;
  }

  protected override _normalizeConfig(raw: Record<string, unknown>): DummyConfig {
    return {
      type: cleanConfigString(raw.type),
      growbox: cleanConfigString(raw.growbox),
      entity: cleanConfigString(raw.entity),
      language: cleanConfigString(raw.language),
      compact: cleanOptionalBoolean(raw.compact),
    };
  }

  protected override _onPayload(payload: DummyPayload, _receivedAtMs: number): void {
    this.payloadLog.push(payload);
  }

  protected override _onConfigChanged(): void {
    this.configChangeCount += 1;
  }

  protected override _onHassChanged(): void {
    this.hassChangeCount += 1;
  }

  protected override _onSubscribedHass(): void {
    this.subscribedHassCount += 1;
  }

  protected override _onWatchChange(): void {
    this.watchChangeCount += 1;
  }

  protected override _shouldFeedWidget(_hass: HomeAssistant): boolean {
    return !this.blockWidgetFeed;
  }

  protected override _hassReactivitySignature(
    hass: HomeAssistant | null | undefined,
  ): string | null {
    return hass ? `${this.reactivityKey}:${hass.language ?? ""}` : null;
  }

  protected override render() {
    return html`<ha-card>${this._widget.data?.value ?? "empty"}</ha-card>`;
  }
}

class MinimalBaseWidgetCard extends KrautWidgetCard<WidgetCardBaseConfig, DummyPayload> {
  protected static override _meta = DUMMY_META;

  constructor() {
    super({
      subscribeType: "kraut_control/sub_min_base",
      fallbackType: "kraut_control/get_min_base",
      initialConfig: {},
    });
  }

  public get exposedLang(): string {
    return this._lang();
  }

  protected override _normalizeConfig(raw: Record<string, unknown>): WidgetCardBaseConfig {
    return {
      growbox: cleanConfigString(raw.growbox),
      entity: cleanConfigString(raw.entity),
      language: cleanConfigString(raw.language),
    };
  }

  protected override render() {
    return html`<ha-card>${this._widget.data?.value ?? "min"}</ha-card>`;
  }
}

if (!customElements.get("kc-test-base-widget-card")) {
  customElements.define("kc-test-base-widget-card", TestBaseWidgetCard);
}
if (!customElements.get("kc-test-min-base-widget-card")) {
  customElements.define("kc-test-min-base-widget-card", MinimalBaseWidgetCard);
}

afterEach(() => {
  cleanupDom();
});

describe("base_card config normalization helpers", () => {
  it("normalizes records, strings, and optional booleans defensively", () => {
    expect(asConfigRecord(null)).toEqual({});
    expect(asConfigRecord(undefined)).toEqual({});
    expect(asConfigRecord("bad")).toEqual({});
    expect(asConfigRecord(["a"])).toEqual({});
    expect(asConfigRecord({ growbox: "Tent" })).toEqual({ growbox: "Tent" });

    expect(cleanConfigString("  Tent A  ")).toBe("Tent A");
    expect(cleanConfigString("   ")).toBeUndefined();
    expect(cleanConfigString(42)).toBeUndefined();

    expect(cleanOptionalBoolean(true)).toBe(true);
    expect(cleanOptionalBoolean(false)).toBe(false);
    expect(cleanOptionalBoolean("true")).toBeUndefined();
    expect(cleanOptionalBoolean(null)).toBeUndefined();
  });
});

describe("KrautWidgetCard base lifecycle, sizing, config resets, and language resolution", () => {
  it("exposes static metadata, card sizing, config reset actions, and hass feeding controls", async () => {
    expect(TestBaseWidgetCard.getStubConfig()).toEqual({
      type: "custom:kc-test-base-widget-card",
      growbox: "Tent",
    });
    expect(TestBaseWidgetCard.getConfigForm()).toEqual({
      schema: [{ name: "growbox", selector: { text: {} } }],
    });

    const card = document.createElement("kc-test-base-widget-card") as TestBaseWidgetCard;
    document.body.appendChild(card);
    await settle(card);

    expect(card.hass).toBeNull();
    expect(card.getCardSize()).toBe(3);
    expect(card.getGridOptions()).toEqual({ columns: 6, rows: "auto" });
    expect(card.exposedLang).toBe("en");

    card.setConfig({ growbox: "Tent A", compact: true });
    expect(card.configChangeCount).toBe(1);

    const mock = createMockHass({
      language: "de",
      callWS: async () => ({ value: 7, language: "de" }),
    });
    card.hass = mock.hass;
    await flushMicrotasks();
    await settle(card);
    expect(card.hass).toBe(mock.hass);
    expect(card.payloadLog).toEqual([{ value: 7, language: "de" }]);
    expect(card.exposedLang).toBe("de");

    // Changing language triggers "refetch" without clearing data first
    card.setConfig({ growbox: "Tent A", language: "en" });
    expect(card.exposedLang).toBe("en");
    expect(card.widgetData).toEqual({ value: 7, language: "de" });

    // Changing growbox/entity triggers "clear"
    card.setConfig({ growbox: "Tent B", language: "en" });
    expect(card.widgetData).toBeNull();

    // Blocking widget feed detaches hass from controller cleanly
    card.blockWidgetFeed = true;
    card.reactivityKey = "b";
    card.hass = { ...mock.hass };
    expect(card.hassChangeCount).toBeGreaterThanOrEqual(2);

    // Null hass clears controller cleanly
    card.hass = null;
    expect(card.hass).toBeNull();
  });

  it("exercises default no-op hooks and payload language fallback on minimal subclass", async () => {
    const card = document.createElement("kc-test-min-base-widget-card") as MinimalBaseWidgetCard;
    document.body.appendChild(card);
    await settle(card);

    card.setConfig(null);
    let pushCb: ((payload: DummyPayload) => void) | null = null;
    const subHass: HomeAssistant = {
      callWS: async () => ({ value: 0 }) as never,
      connection: {
        subscribeMessage: async (cb) => {
          pushCb = cb as (payload: DummyPayload) => void;
          pushCb({ value: 42, language: "de" });
          return () => {};
        },
      },
    };
    card.hass = subHass;
    await flushMicrotasks();
    await settle(card);

    // Fallback to payload language when neither config nor hass sets language
    expect(card.exposedLang).toBe("de");

    // Second hass tick exercises default _onSubscribedHass and _hassReactivitySignature
    card.hass = { ...subHass };

    // Fallback watch-key & onFallbackHass defaults via callWS-only hass
    const fallbackHass: HomeAssistant = {
      callWS: async () => ({ value: 99, language: "en" }) as never,
    };
    card.setConfig({ entity: "sensor.growbox_status" });
    card.hass = fallbackHass;
    await flushMicrotasks();
    card.hass = { ...fallbackHass };
    await flushMicrotasks();
    expect(card.exposedLang).toBe("en");
  });
});
