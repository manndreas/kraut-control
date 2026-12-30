import { html, nothing, render } from "lit";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildStandardWsParams,
  callHaService,
  dispatchMoreInfo,
  escapeAttrValue,
  type FocusHost,
  focusAfterUpdate,
  focusFirstAvailable,
  handleRovingTabKeydown,
  navigateToLovelacePath,
  normalizeCardLocale,
  quantizePowerState,
  renderCardEmptyState,
  renderCardErrorBox,
  renderCardHeader,
  renderDismissibleAlert,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
  resolveNavigationPath,
  resolveNextTabIndex,
  tCard,
} from "../src/cards/shared.ts";
import type { CardI18nCatalog } from "../src/generated/i18n/locales.ts";
import type { HomeAssistant } from "../src/types.ts";

const TEST_CATALOG: CardI18nCatalog<"greeting" | "pair" | "plain"> = {
  en: {
    greeting: "Hello {name}!",
    pair: "{first} -> {second} ({missing})",
    plain: "Plain text",
  },
  de: {
    greeting: "Hallo {name}!",
    pair: "{first} -> {second} ({missing})",
    plain: "Klartext",
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("cards/shared locale, catalog, params, and quantization helpers", () => {
  it("trims language tags and skips blank entries across resolveCardLang fallbacks", () => {
    const hassLocaleOnly: HomeAssistant = {
      locale: { language: "  de-AT  " },
      language: "fr",
      callWS: async () => ({}) as never,
    };
    const hassBlankLocale: HomeAssistant = {
      locale: { language: "   " },
      language: " de_CH ",
      callWS: async () => ({}) as never,
    };
    const hassAllBlank: HomeAssistant = {
      locale: { language: " " },
      language: "\t\n",
      callWS: async () => ({}) as never,
    };

    expect(resolveCardLang(hassLocaleOnly, "  en-GB  ")).toBe("en-GB");
    expect(resolveCardLang(hassLocaleOnly, "   ")).toBe("de-AT");
    expect(resolveCardLang(hassLocaleOnly, null)).toBe("de-AT");
    expect(resolveCardLang(hassBlankLocale)).toBe("de_CH");
    expect(resolveCardLang(hassAllBlank)).toBe("en");
    expect(resolveCardLang(null, undefined)).toBe("en");
  });

  it("normalizes regional, padded, unsupported, and prototype-named locale tags safely", () => {
    expect(normalizeCardLocale("de-DE")).toBe("de");
    expect(normalizeCardLocale("de_AT")).toBe("de");
    expect(normalizeCardLocale("  DE-Latn-CH  ")).toBe("de");
    expect(normalizeCardLocale("en-US")).toBe("en");
    expect(normalizeCardLocale("fr-FR")).toBe("en");
    expect(normalizeCardLocale("   ")).toBe("en");
    expect(normalizeCardLocale("__proto__")).toBe("en");
    expect(normalizeCardLocale("constructor")).toBe("en");
    expect(normalizeCardLocale("toString")).toBe("en");
    expect(normalizeCardLocale(null)).toBe("en");
    expect(normalizeCardLocale(undefined)).toBe("en");
    expect(normalizeCardLocale(123 as unknown as string)).toBe("en");

    expect(resolveCardLabels(TEST_CATALOG, "de_AT")).toBe(TEST_CATALOG.de);
    expect(resolveCardLabels(TEST_CATALOG, "fr-CA")).toBe(TEST_CATALOG.en);
  });

  it("interpolates tCard placeholders in a single pass without $-pattern or prototype hazards", () => {
    expect(tCard(TEST_CATALOG, "de-DE", "plain")).toBe("Klartext");
    expect(tCard(TEST_CATALOG, "en", "greeting", { name: "Box $& $$ $'" })).toBe(
      "Hello Box $& $$ $'!",
    );
    // Replacement value containing another token name must not be re-expanded
    expect(
      tCard(TEST_CATALOG, "en", "pair", {
        first: "{second}",
        second: "OK",
      }),
    ).toBe("{second} -> OK ({missing})");
    // Inherited Object.prototype property names are not interpolated
    const protoCatalog: CardI18nCatalog<"proto"> = {
      en: { proto: "{toString}-{constructor}" },
      de: { proto: "{toString}-{constructor}" },
    };
    expect(tCard(protoCatalog, "en", "proto", {})).toBe("{toString}-{constructor}");
  });

  it("trims and omits blank growbox/entity values in buildStandardWsParams", () => {
    expect(buildStandardWsParams("de", { growbox: "   ", entity: "\t" })).toEqual({
      language: "de",
    });
    expect(buildStandardWsParams("en", { growbox: " Tent A ", entity: " sensor.a " })).toEqual({
      language: "en",
      growbox: "Tent A",
      entity_id: "sensor.a",
    });
  });

  it("normalizes field_guide_path across config, object fallbacks, and string fallbacks", () => {
    // Explicit undefined on config falls back to fallbackSource
    expect(resolveFieldGuidePath({ field_guide_path: undefined }, "  /kraut-control/guide  ")).toBe(
      "/kraut-control/guide",
    );
    expect(resolveFieldGuidePath({ field_guide_path: null }, "/fallback")).toBeNull();
    expect(resolveFieldGuidePath({ field_guide_path: "   " }, "/fallback")).toBeNull();
    expect(resolveFieldGuidePath({}, { field_guide_path: "  /sub/guide  " })).toBe("/sub/guide");
    expect(resolveFieldGuidePath({}, { field_guide_path: "   " })).toBeNull();
    expect(resolveFieldGuidePath({}, { field_guide_path: null })).toBeNull();
    expect(resolveFieldGuidePath({}, { field_guide_path: undefined })).toBeUndefined();
    expect(resolveFieldGuidePath({}, {})).toBeUndefined();
    expect(resolveFieldGuidePath({}, "   ")).toBeNull();
    expect(resolveFieldGuidePath({}, null)).toBeNull();
    expect(resolveFieldGuidePath({}, undefined)).toBeUndefined();
  });

  it("preserves blank and overflow values cleanly in quantizePowerState", () => {
    expect(quantizePowerState(undefined)).toBe("");
    expect(quantizePowerState("")).toBe("");
    expect(quantizePowerState("   ")).toBe("");
    expect(quantizePowerState(" 12.26 ")).toBe("12.5");
    expect(quantizePowerState("-0.1")).toBe("0");
    expect(quantizePowerState("1e308")).toBe("1e308");
    expect(quantizePowerState("unavailable")).toBe("unavailable");
  });
});

describe("cards/shared navigation security and SPA dispatch", () => {
  it("resolves safe relative/absolute paths and blocks open-redirect, XSS, control-char, and whitespace payloads", () => {
    expect(resolveNavigationPath("/kraut-control/tent-1", "field-guide")).toBe(
      "/kraut-control/field-guide",
    );
    expect(resolveNavigationPath("/kraut-control", "field-guide")).toBe(
      "/kraut-control/field-guide",
    );
    expect(resolveNavigationPath("/", "field-guide")).toBe("/field-guide");
    expect(resolveNavigationPath("kraut-control/tent-1", "journal")).toBe("/kraut-control/journal");
    expect(
      resolveNavigationPath(
        "/kraut-control/tent",
        "/config/integrations/integration/kraut_control?tab=1#entry",
      ),
    ).toBe("/config/integrations/integration/kraut_control?tab=1#entry");
    expect(resolveNavigationPath("/kraut-control/tent", "//evil.example/x")).toBe(
      "/evil.example/x",
    );

    const unsafeTargets = [
      "/\\evil.example/x",
      "\\/evil.example/x",
      "\\\\evil.example/x",
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "https://evil.example/phish",
      "http://evil.example",
      "blob:https://evil.example/id",
      "java\nscript:alert(1)",
      "/kraut-control/\x00tent",
      "/kraut-control/\x1ftent",
      "/kraut-control/\x7ftent",
      "/kraut-control/\u0085tent",
      "/kraut-control/my tent",
      "/kraut-control/a\u00a0b",
    ];
    for (const target of unsafeTargets) {
      expect(resolveNavigationPath("/kraut-control/tent", target)).toBe("/kraut-control/tent");
    }

    // Unsafe or non-string currentPathname falls back to "/"
    expect(resolveNavigationPath("/\\evil.example/x", "")).toBe("/");
    expect(resolveNavigationPath("javascript:alert(1)", "field-guide")).toBe("/field-guide");
    expect(resolveNavigationPath("//evil.example/x", "")).toBe("/evil.example/x");
    expect(resolveNavigationPath(null as unknown as string, null as unknown as string)).toBe("/");
  });

  it("navigates safe paths via pushState + location-changed and rejects unsafe targets without side effects", () => {
    const pushed: string[] = [];
    const events: CustomEvent<{ replace: boolean }>[] = [];
    const pushSpy = vi
      .spyOn(window.history, "pushState")
      .mockImplementation((_state, _title, url) => {
        pushed.push(String(url ?? ""));
      });
    const onLoc = (ev: Event): void => {
      events.push(ev as CustomEvent<{ replace: boolean }>);
    };
    window.addEventListener("location-changed", onLoc);
    try {
      navigateToLovelacePath("/kraut-control/tent-1");
      expect(pushed).toEqual(["/kraut-control/tent-1"]);
      expect(events).toHaveLength(1);
      expect(events[0].detail).toEqual({ replace: false });

      const blockedTargets: Array<string | null | undefined> = [
        undefined,
        null,
        "",
        "   ",
        "//evil.example/x",
        "///evil.example/x",
        "/\\evil.example/x",
        "javascript:alert(1)",
        "data:text/html,<h1>x</h1>",
        "https://evil.example/x",
        "/kraut-control/a\nb",
        "/kraut-control/a b",
      ];
      for (const target of blockedTargets) {
        navigateToLovelacePath(target);
      }
      expect(pushSpy).toHaveBeenCalledTimes(1);
      expect(events).toHaveLength(1);
    } finally {
      window.removeEventListener("location-changed", onLoc);
    }
  });

  it("handles missing window, missing location/history, throwing pushState, and missing CustomEvent safely", () => {
    // 1. Missing window
    vi.stubGlobal("window", undefined);
    expect(() => navigateToLovelacePath("/kraut-control/tent")).not.toThrow();
    vi.unstubAllGlobals();

    // 2. Throwing pushState swallows error and suppresses location-changed
    const onLoc = vi.fn();
    window.addEventListener("location-changed", onLoc);
    vi.spyOn(window.history, "pushState").mockImplementation(() => {
      throw new DOMException("Blocked", "SecurityError");
    });
    try {
      expect(() => navigateToLovelacePath("/kraut-control/tent")).not.toThrow();
      expect(onLoc).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("location-changed", onLoc);
      vi.restoreAllMocks();
    }

    // 3. Minimal window without location or history still dispatches location-changed
    const dispatched: Event[] = [];
    vi.stubGlobal("window", {
      dispatchEvent: (ev: Event) => {
        dispatched.push(ev);
        return true;
      },
    });
    expect(() => navigateToLovelacePath("field-guide")).not.toThrow();
    expect(dispatched).toHaveLength(1);

    // 4. Minimal window with non-function pushState and missing CustomEvent does not throw
    vi.stubGlobal("CustomEvent", undefined);
    vi.stubGlobal("window", {
      location: { pathname: "/kraut-control/tent" },
      history: { pushState: null },
      dispatchEvent: vi.fn(),
    });
    expect(() => navigateToLovelacePath("field-guide")).not.toThrow();
  });
});

describe("cards/shared more-info, service transport, and CSS attribute escaping", () => {
  it("trims entityId in dispatchMoreInfo and guards whitespace, missing CustomEvent, and invalid hosts", () => {
    const host = document.createElement("div");
    const received: Array<{ entityId: string; bubbles: boolean; composed: boolean }> = [];
    host.addEventListener("hass-more-info", (ev: Event) => {
      const custom = ev as CustomEvent<{ entityId: string }>;
      received.push({
        entityId: custom.detail.entityId,
        bubbles: custom.bubbles,
        composed: custom.composed,
      });
    });

    dispatchMoreInfo(host, "   ");
    dispatchMoreInfo(host, null);
    dispatchMoreInfo(host, undefined);
    dispatchMoreInfo(host, "  sensor.tent_vpd  ");
    expect(received).toEqual([{ entityId: "sensor.tent_vpd", bubbles: true, composed: true }]);

    expect(() => dispatchMoreInfo(null as unknown as EventTarget, "sensor.tent_vpd")).not.toThrow();
    vi.stubGlobal("CustomEvent", undefined);
    expect(() => dispatchMoreInfo(host, "sensor.tent_vpd")).not.toThrow();
    expect(received).toHaveLength(1);
  });

  it("handles callService with target, callWS without target, and null hass cleanly", async () => {
    const callService = vi.fn(async () => {});
    await callHaService(
      {
        callService,
        callWS: async () => ({}) as never,
      },
      "kraut_control",
      "pause",
      { minutes: 10 },
      { entity_id: "sensor.box" },
    );
    expect(callService).toHaveBeenCalledWith(
      "kraut_control",
      "pause",
      { minutes: 10 },
      { entity_id: "sensor.box" },
    );

    const callWS = vi.fn(async () => ({}) as never);
    await callHaService({ callWS }, "button", "press");
    expect(callWS).toHaveBeenCalledWith({
      type: "call_service",
      domain: "button",
      service: "press",
      service_data: {},
    });

    await expect(
      callHaService(null as unknown as HomeAssistant, "kraut_control", "pause"),
    ).rejects.toThrow("Home Assistant service transport unavailable.");
  });

  it("escapes CSS attribute values via CSS.escape and via spec-safe fallback when CSS.escape is absent", () => {
    const sample = 'a\\b"c\nd\re\ff';
    const cssEscaped = CSS.escape(sample);
    expect(escapeAttrValue(sample)).toBe(cssEscaped);

    vi.stubGlobal("CSS", undefined);
    expect(escapeAttrValue(sample)).toBe(cssEscaped);

    vi.stubGlobal("CSS", {});
    expect(escapeAttrValue('id"1\\2\n3\r4\f5')).toBe('id\\"1\\\\2\\a 3\\d 4\\c 5');
  });
});

describe("cards/shared focus and roving-tabindex helpers", () => {
  it("guards disconnected hosts, missing shadowRoot, missing focus method, and rejected updateComplete", async () => {
    const container = document.createElement("div");
    const shadow = container.attachShadow({ mode: "open" });
    const disabledBtn = document.createElement("button");
    disabledBtn.className = "disabled";
    disabledBtn.disabled = true;
    const noFocusEl = document.createElement("span");
    noFocusEl.className = "no-focus";
    Object.defineProperty(noFocusEl, "focus", { value: undefined, configurable: true });
    const goodBtn = document.createElement("button");
    goodBtn.className = "good";
    const focused: string[] = [];
    goodBtn.focus = () => focused.push("good");
    shadow.append(disabledBtn, noFocusEl, goodBtn);

    const makeHost = (overrides: Partial<FocusHost> = {}): FocusHost => ({
      isConnected: true,
      shadowRoot: shadow,
      addController() {},
      removeController() {},
      requestUpdate() {},
      updateComplete: Promise.resolve(true),
      ...overrides,
    });

    focusAfterUpdate(makeHost({ isConnected: false }), ".good");
    focusAfterUpdate(makeHost({ shadowRoot: null }), ".good");
    focusAfterUpdate(makeHost(), ".missing");
    focusAfterUpdate(makeHost(), ".no-focus");
    focusAfterUpdate(makeHost(), ".good", () => true);
    focusAfterUpdate(makeHost({ updateComplete: Promise.reject(new Error("render")) }), ".good");

    focusFirstAvailable(makeHost({ isConnected: false }), [".good"]);
    focusFirstAvailable(makeHost({ shadowRoot: null }), [".good"]);
    focusFirstAvailable(makeHost(), [".disabled", ".missing"]);
    focusFirstAvailable(makeHost(), [".no-focus", ".good"]);
    focusFirstAvailable(makeHost(), [".disabled", ".good"], () => true);
    focusFirstAvailable(makeHost({ updateComplete: Promise.reject(new Error("render")) }), [
      ".good",
    ]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(focused).toEqual(["good", "good"]);
  });

  it("validates count bounds in resolveNextTabIndex and detects RTL safely across DOM/non-DOM states", () => {
    expect(resolveNextTabIndex("ArrowRight", 0, Number.NaN)).toBeNull();
    expect(resolveNextTabIndex("ArrowRight", 0, Number.POSITIVE_INFINITY)).toBeNull();
    expect(resolveNextTabIndex("ArrowRight", 0, 2.5)).toBeNull();
    expect(resolveNextTabIndex("ArrowDown", -1, 3, "vertical")).toBe(0);
    expect(resolveNextTabIndex("ArrowUp", -1, 3, "vertical")).toBe(2);

    // Modifier keys abort roving navigation
    const picked: string[] = [];
    for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }]) {
      expect(
        handleRovingTabKeydown(
          new KeyboardEvent("keydown", { key: "ArrowRight", ...mod }),
          ["a", "b"],
          "a",
          (k) => picked.push(k),
        ),
      ).toBe(false);
    }
    expect(picked).toEqual([]);

    // Explicit dir="ltr" ancestor overrides documentElement.dir="rtl"; blank dir falls through
    const origDir = document.documentElement.dir;
    const origStyleDir = document.documentElement.style.direction;
    const ltrWrap = document.createElement("div");
    ltrWrap.setAttribute("dir", "ltr");
    const ltrBtn = document.createElement("button");
    ltrWrap.appendChild(ltrBtn);

    const blankWrap = document.createElement("div");
    blankWrap.setAttribute("dir", "   ");
    const blankBtn = document.createElement("button");
    blankWrap.appendChild(blankBtn);

    document.body.append(ltrWrap, blankWrap);
    try {
      document.documentElement.dir = "rtl";
      const ltrMoves: string[] = [];
      ltrBtn.addEventListener("keydown", (ev) => {
        handleRovingTabKeydown(ev, ["a", "b", "c"], "a", (k) => ltrMoves.push(k));
      });
      ltrBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
      expect(ltrMoves).toEqual(["b"]);

      // Blank dir falls through to documentElement.dir="rtl"
      const blankMoves: string[] = [];
      blankBtn.addEventListener("keydown", (ev) => {
        handleRovingTabKeydown(ev, ["a", "b", "c"], "a", (k) => blankMoves.push(k));
      });
      blankBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
      expect(blankMoves).toEqual(["b"]);

      // Computed style direction="rtl" on documentElement without dir attribute
      document.documentElement.dir = "";
      document.documentElement.style.direction = "rtl";
      const docStyleMoves: string[] = [];
      handleRovingTabKeydown(
        new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }),
        ["a", "b", "c"],
        "a",
        (k) => docStyleMoves.push(k),
      );
      expect(docStyleMoves).toEqual(["b"]);
    } finally {
      document.documentElement.dir = origDir;
      document.documentElement.style.direction = origStyleDir;
      ltrWrap.remove();
      blankWrap.remove();
    }

    // Missing Element / getComputedStyle / document fall back to LTR safely
    vi.stubGlobal("Element", undefined);
    vi.stubGlobal("getComputedStyle", undefined);
    vi.stubGlobal("document", undefined);
    const ssrMoves: string[] = [];
    const synthEv = {
      key: "ArrowRight",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      currentTarget: null,
      target: null,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent;
    expect(handleRovingTabKeydown(synthEv, ["a", "b"], "a", (k) => ssrMoves.push(k))).toBe(true);
    expect(ssrMoves).toEqual(["b"]);
  });
});

describe("cards/shared UI chrome template renderers", () => {
  it("renders renderCardHeader with badge precedence, nothing fallback, and whitespace trimming", () => {
    const host = document.createElement("div");

    // `badges: nothing` must still fall back to `growboxBadge` instead of rendering an empty container
    render(
      renderCardHeader({
        icon: "mdi:sprout",
        title: "Tent",
        badges: nothing,
        growboxBadge: "  Tent A  ",
      }),
      host,
    );
    expect(host.querySelector(".kc-card-title ha-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(host.querySelector(".kc-card-header-badges .kc-badge")?.textContent).toBe("Tent A");

    // Whitespace-only growboxBadge omits badge container completely
    render(renderCardHeader({ icon: "mdi:sprout", title: "Tent", growboxBadge: "   " }), host);
    expect(host.querySelector(".kc-card-header-badges")).toBeNull();

    // Custom badges take precedence over growboxBadge
    render(
      renderCardHeader({
        icon: "mdi:sprout",
        title: "Tent",
        growboxBadge: "Ignored",
        badges: html`<span class="custom-badge">Custom</span>`,
      }),
      host,
    );
    expect(host.querySelector(".custom-badge")?.textContent).toBe("Custom");
    expect(host.querySelector(".kc-badge")).toBeNull();
  });

  it("renders renderDismissibleAlert with proper ARIA roles, optional wrappers, and data attributes", () => {
    const host = document.createElement("div");
    const onDismiss = vi.fn();

    // Default error tone, all optional flags & actionsClass without extraActions
    render(
      renderDismissibleAlert({
        message: "Action failed",
        dismissLabel: "Dismiss error",
        onDismiss,
        icon: "   ",
        extraClass: " custom-alert ",
        actionsClass: " alert-actions ",
        dismissTitle: "Close banner",
        dismissActionError: true,
        dismissLightboxError: true,
        dataActionError: true,
        dataActionErrorScope: "zone-1",
        dataLightboxError: true,
        dataCameraToast: "error",
      }),
      host,
    );
    const alertEl = host.querySelector(".kc-alert");
    expect(alertEl?.className).toBe("kc-alert is-error custom-alert");
    expect(alertEl?.getAttribute("role")).toBe("alert");
    expect(alertEl?.hasAttribute("data-action-error")).toBe(true);
    expect(alertEl?.getAttribute("data-action-error-scope")).toBe("zone-1");
    expect(alertEl?.getAttribute("data-lightbox-action-error")).toBe("true");
    expect(alertEl?.getAttribute("data-camera-toast")).toBe("error");
    expect(alertEl?.querySelector(".kc-alert-body ha-icon")?.getAttribute("icon")).toBe(
      "mdi:alert-circle-outline",
    );
    expect(alertEl?.querySelector(".kc-alert-body ha-icon")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    const btn = alertEl?.querySelector<HTMLButtonElement>("span.alert-actions > button");
    expect(btn?.getAttribute("type")).toBe("button");
    expect(btn?.getAttribute("aria-label")).toBe("Dismiss error");
    expect(btn?.getAttribute("title")).toBe("Close banner");
    expect(btn?.getAttribute("data-dismiss-action-error")).toBe("true");
    expect(btn?.getAttribute("data-dismiss-lightbox-error")).toBe("true");
    expect(btn?.querySelector("ha-icon")?.getAttribute("aria-hidden")).toBe("true");
    btn?.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);

    // Custom icon + extraActions without actionsClass
    render(
      renderDismissibleAlert({
        message: "Saved",
        dismissLabel: "Close",
        onDismiss,
        tone: "ok",
        icon: "mdi:camera-check",
        extraActions: html`<button type="button" class="extra-btn">Open</button>`,
      }),
      host,
    );
    expect(host.querySelector(".kc-alert")?.getAttribute("role")).toBe("status");
    expect(host.querySelector(".kc-alert-body ha-icon")?.getAttribute("icon")).toBe(
      "mdi:camera-check",
    );
    expect(host.querySelector(".extra-btn")?.textContent).toBe("Open");
    expect(host.querySelector(".kc-alert-dismiss")?.hasAttribute("title")).toBe(false);
  });

  it("renders renderCardErrorBox and renderCardEmptyState with accessible attributes and variants", () => {
    const host = document.createElement("div");
    const onRetry = vi.fn();

    render(
      renderCardErrorBox({
        message: "Load failed",
        retryLabel: "Retry",
        onRetry,
        extraClass: " compact ",
        retryAction: "reload",
      }),
      host,
    );
    const errBox = host.querySelector(".kc-error-box");
    expect(errBox?.className).toBe("kc-error-box compact");
    expect(errBox?.getAttribute("role")).toBe("alert");
    const retryBtn = errBox?.querySelector<HTMLButtonElement>("button.kc-retry-btn");
    expect(retryBtn?.getAttribute("type")).toBe("button");
    expect(retryBtn?.getAttribute("data-retry")).toBe("true");
    expect(retryBtn?.getAttribute("data-action")).toBe("reload");
    expect(errBox?.querySelectorAll('ha-icon[aria-hidden="true"]')).toHaveLength(2);
    retryBtn?.click();
    expect(onRetry).toHaveBeenCalledTimes(1);

    render(
      renderCardErrorBox({
        message: "Offline",
        retryLabel: "Try again",
        onRetry,
        extraClass: "   ",
      }),
      host,
    );
    expect(host.querySelector(".kc-error-box")?.className).toBe("kc-error-box");
    expect(host.querySelector("button.kc-retry-btn")?.hasAttribute("data-action")).toBe(false);

    render(
      renderCardEmptyState({
        icon: "mdi:chart-line",
        message: "No data",
        boxed: true,
        extraClass: " dense ",
        dataState: "empty",
      }),
      host,
    );
    const boxedEl = host.querySelector(".kc-empty-box");
    expect(boxedEl?.className).toBe("kc-empty-box dense");
    expect(boxedEl?.getAttribute("role")).toBe("status");
    expect(boxedEl?.getAttribute("data-state")).toBe("empty");
    expect(boxedEl?.querySelector("ha-icon")?.getAttribute("aria-hidden")).toBe("true");
    expect(boxedEl?.querySelector("span")?.textContent).toBe("No data");

    render(
      renderCardEmptyState({
        icon: "mdi:leaf",
        message: "Waiting",
        extraClass: "   ",
      }),
      host,
    );
    const plainEl = host.querySelector(".kc-empty-state");
    expect(plainEl?.className).toBe("kc-empty-state");
    expect(plainEl?.getAttribute("role")).toBe("status");
    expect(plainEl?.hasAttribute("data-state")).toBe(false);
  });
});
