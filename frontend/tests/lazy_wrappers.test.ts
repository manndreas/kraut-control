import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";

import {
  createLazyCardClass,
  type LovelaceCardElement,
  registerAllLazyCards,
} from "../src/cards/lazy_wrappers.ts";
import { cardMeta, isDocumentGerman } from "../src/cards/meta.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle, waitFor } from "./dom_helper.ts";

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

  // Blank/non-string rejection falls back to localized DE/EN "Unbekannter Fehler" / "Unknown error"
  const blankErrTag = "kc-test-lazy-card-blank-err";
  const BlankErrCtor = createLazyCardClass({
    tagName: blankErrTag,
    card: { type: blankErrTag, name: "Blank Err", description: "desc" },
    stubConfig: () => ({ type: `custom:${blankErrTag}` }),
    cardSize: 1,
    gridOptions: { columns: 6 },
    load: async () => {
      throw { opaque: true };
    },
  });
  customElements.define(blankErrTag, BlankErrCtor);

  const elDeErr = document.createElement(blankErrTag) as LovelaceCardElement;
  elDeErr.setConfig({ language: "de" });
  document.body.appendChild(elDeErr);
  await settle();
  assert.ok(
    (elDeErr.querySelector(".kc-lazy-error")?.textContent || "").includes("Unbekannter Fehler"),
  );
  elDeErr.remove();

  const elEnErr = document.createElement(blankErrTag) as LovelaceCardElement;
  elEnErr.setConfig({ language: "en" });
  document.body.appendChild(elEnErr);
  await settle();
  assert.ok((elEnErr.querySelector(".kc-lazy-error")?.textContent || "").includes("Unknown error"));
  elEnErr.remove();
});

describe("registerAllLazyCards", () => {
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
  type CardMetadataExpectation = {
    tag: string;
    size: number;
    fields: string[];
    enLabels?: Record<string, string>;
    deLabels?: Record<string, string>;
    enSelects?: Record<string, Record<string, string>>;
    deSelects?: Record<string, Record<string, string>>;
  };

  const EXPECTED_CARDS: CardMetadataExpectation[] = [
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
      for (const [k, v] of Object.entries(spec.enLabels ?? {})) {
        assert.equal(enForm.computeLabel({ name: k }), v, `EN label ${k} on ${label}`);
      }
      for (const [field, opts] of Object.entries(spec.enSelects ?? {})) {
        const selectOpts: Array<{ value: string; label: string }> | undefined = enForm.schema.find(
          (f) => f.name === field,
        )?.selector?.select?.options;
        for (const [val, expectedLabel] of Object.entries(opts)) {
          assert.equal(
            selectOpts?.find((o) => o.value === val)?.label,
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
      for (const [k, v] of Object.entries(spec.deLabels ?? {})) {
        assert.equal(deForm.computeLabel({ name: k }), v, `DE label ${k} on ${label}`);
      }
      for (const [field, opts] of Object.entries(spec.deSelects ?? {})) {
        const selectOpts: Array<{ value: string; label: string }> | undefined = deForm.schema.find(
          (f) => f.name === field,
        )?.selector?.select?.options;
        for (const [val, expectedLabel] of Object.entries(opts)) {
          assert.equal(
            selectOpts?.find((o) => o.value === val)?.label,
            expectedLabel,
            `DE option ${field}=${val} on ${label}`,
          );
        }
      }
    } finally {
      document.documentElement.lang = origLang;
    }
  };

  test("registers all 14 KrautControl cards once, excludes removed report card, and exposes wrapper metadata", () => {
    registerAllLazyCards();
    const countAfterFirst = (window.customCards || []).length;
    // Double-registration guard must not throw or duplicate entries
    registerAllLazyCards();
    assert.equal((window.customCards || []).length, countAfterFirst);

    // Removed redundant report-download-card must no longer be registered
    assert.equal(customElements.get("kraut-control-report-download-card"), undefined);
    assert.equal(
      (window.customCards || []).some((c) => c.type === "kraut-control-report-download-card"),
      false,
    );

    for (const spec of EXPECTED_CARDS) {
      const { tag, size } = spec;
      const ctor = customElements.get(tag) as
        | (CustomElementConstructor & {
            getStubConfig?: () => Record<string, unknown>;
            getConfigForm?: () => ConfigForm;
          })
        | undefined;
      assert.ok(ctor, `Missing customElement ${tag}`);
      assert.ok(
        (window.customCards || []).some((c) => c.type === tag),
        `Missing customCards entry ${tag}`,
      );

      const expectedStub = cardMeta(tag).stubConfig();
      const stub = ctor.getStubConfig?.();
      assert.deepEqual(stub, expectedStub, `Stub mismatch on wrapper ${tag}`);
      assertConfigForm(spec, ctor.getConfigForm, tag);
      assert.ok(
        typeof cardMeta(tag).card.documentationURL === "string" &&
          cardMeta(tag).card.documentationURL!.startsWith(
            "https://github.com/manndreas/kraut-control/",
          ),
        `Invalid documentationURL on ${tag}: ${cardMeta(tag).card.documentationURL}`,
      );

      const el = document.createElement(tag) as LovelaceCardElement;
      assert.equal(el.getCardSize?.(), size);
      assert.deepEqual(el.getGridOptions?.(), cardMeta(tag).gridOptions);
    }
  });

  test("lazy-loads every card wrapper and keeps loaded impl metadata in 1:1 parity with cardMeta", async () => {
    registerAllLazyCards();
    const mockHass: HomeAssistant = {
      language: "en",
      locale: { language: "en" },
      states: {},
      callWS: async () => ({ found: false, language: "en" }) as never,
    };

    for (const spec of EXPECTED_CARDS) {
      const { tag } = spec;
      const expectedStub = cardMeta(tag).stubConfig();
      const el = document.createElement(tag) as LovelaceCardElement;

      el.setConfig(expectedStub || { type: `custom:${tag}` });
      el.hass = mockHass;
      document.body.appendChild(el);
      // Dynamic ESM imports for large cards (e.g. field-guide-card) compile on demand on first load
      await waitFor(() => Boolean(el.firstElementChild), undefined, 5000);

      assert.ok(
        customElements.get(`${tag}-impl`),
        `Expected lazy impl ${tag}-impl to be registered`,
      );
      assert.equal(
        el.querySelector(".kc-lazy-error"),
        null,
        `Unexpected lazy load error for ${tag}`,
      );
      const inner = el.firstElementChild as LovelaceCardElement | null;
      assert.ok(inner, `Expected mounted inner element for ${tag}`);
      // Verify loaded card class stubConfig, gridOptions and configForm stay 1:1 with central cardMeta
      assert.deepEqual(inner.getGridOptions?.(), cardMeta(tag).gridOptions);
      const implCtor = customElements.get(`${tag}-impl`) as
        | (CustomElementConstructor & {
            getStubConfig?: () => Record<string, unknown>;
            getConfigForm?: () => ConfigForm;
          })
        | undefined;
      assert.deepEqual(
        implCtor?.getStubConfig?.(),
        expectedStub,
        `Stub mismatch on loaded class ${tag}-impl`,
      );
      assertConfigForm(spec, implCtor?.getConfigForm, `${tag}-impl`);
      el.remove();
    }
  });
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

    const errBox = rEl.querySelector('.kc-lazy-error[role="alert"]') as HTMLElement | null;
    assert.ok(errBox, "expected alert role on lazy error box");
    assert.ok(errBox.style.cssText.includes("border-inline-start"));
    assert.ok(!errBox.style.cssText.includes("border-left"));
    const errTextSpan = errBox.querySelector("span") as HTMLElement | null;
    assert.ok(errTextSpan?.style.cssText.includes("overflow-wrap: anywhere"));
    const styleText = rEl.querySelector("style")?.textContent ?? "";
    assert.ok(styleText.includes(".kc-lazy-retry:hover"));
    assert.ok(styleText.includes(".kc-lazy-retry:focus-visible"));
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

test("isDocumentGerman prioritizes <home-assistant>.hass locale over document.lang and navigator.language", () => {
  const prevDocLang = document.documentElement.lang;
  const origNavLang = Object.getOwnPropertyDescriptor(navigator, "language");
  const haEl = document.createElement("home-assistant") as HTMLElement & {
    hass?: { locale?: { language?: string }; language?: string };
  };
  try {
    // 1) <home-assistant>.hass.locale.language takes precedence over documentElement.lang
    document.documentElement.lang = "en";
    haEl.hass = { locale: { language: "de-CH" } };
    document.body.appendChild(haEl);
    assert.equal(isDocumentGerman(), true);

    haEl.hass = { locale: { language: "en-US" } };
    document.documentElement.lang = "de";
    assert.equal(isDocumentGerman(), false);

    // 2) <home-assistant>.hass.language fallback when locale is absent
    haEl.hass = { language: "de_AT" };
    document.documentElement.lang = "en";
    assert.equal(isDocumentGerman(), true);

    // 3) Falls back to documentElement.lang when <home-assistant> has no hass
    haEl.remove();
    document.documentElement.lang = "de-DE";
    assert.equal(isDocumentGerman(), true);
    document.documentElement.lang = "deu";
    assert.equal(isDocumentGerman(), false);

    // 4) Falls back to navigator.language when documentElement.lang is empty
    document.documentElement.lang = "";
    Object.defineProperty(navigator, "language", { configurable: true, value: "de-DE" });
    assert.equal(isDocumentGerman(), true);
    Object.defineProperty(navigator, "language", { configurable: true, value: "en-GB" });
    assert.equal(isDocumentGerman(), false);
  } finally {
    haEl.remove();
    document.documentElement.lang = prevDocLang;
    if (origNavLang) {
      Object.defineProperty(navigator, "language", origNavLang);
    }
  }
});
