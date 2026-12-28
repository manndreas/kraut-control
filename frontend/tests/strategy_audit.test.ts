import assert from "node:assert/strict";
import { afterEach, test } from "vitest";

import {
  type DashboardStrategyConfig,
  KrautControlDashboardStrategy,
  KrautControlSectionStrategy,
  KrautControlViewStrategy,
  type SectionStrategyConfig,
  type ViewStrategyConfig,
} from "../src/strategy.ts";
import type { HomeAssistant } from "../src/types.ts";

const originalDocLang = document.documentElement.lang;

afterEach(() => {
  document.documentElement.lang = originalDocLang;
});

function extractFallbackMarkdown(
  result: Record<string, unknown>,
  kind: "dashboard" | "view" | "section",
): string {
  if (kind === "section") {
    assert.equal(result.type, "grid");
    const cards = result.cards as Array<Record<string, unknown>>;
    assert.equal(cards.length, 1);
    assert.equal(cards[0].type, "markdown");
    assert.deepEqual(cards[0].grid_options, { columns: "full", rows: "auto" });
    return String(cards[0].content);
  }
  const view =
    kind === "dashboard"
      ? ((result.views as Array<Record<string, unknown>>)[0] as Record<string, unknown>)
      : result;
  assert.equal(view.type, "sections");
  const sections = view.sections as Array<Record<string, unknown>>;
  assert.equal(sections.length, 1);
  return extractFallbackMarkdown(sections[0], "section");
}

test("Strategies handle null, non-object, blank, and malformed config fields cleanly", async () => {
  const calls: Array<Record<string, unknown>> = [];
  let capturedThis: unknown;
  const hass: HomeAssistant = {
    locale: { language: "de-DE" },
    language: "en-US",
    user: { is_admin: true },
    async callWS<T = unknown>(msg: Record<string, unknown>): Promise<T> {
      capturedThis = this;
      calls.push(msg);
      if ("section" in msg) {
        return { type: "grid", cards: [{ type: "tile", entity: "sensor.vpd" }] } as T;
      }
      if ("view" in msg) {
        return {
          type: "sections",
          title: "Backend View",
          icon: "mdi:greenhouse",
          path: "tent-1",
          sections: [],
        } as T;
      }
      return {
        views: [{ type: "sections", path: "overview", sections: [] }],
      } as T;
    },
  };

  // Dashboard: null config and missing backend title fall back cleanly; callWS preserves `this`.
  const dashFromNull = await KrautControlDashboardStrategy.generate(null, hass);
  assert.equal(capturedThis, hass);
  assert.equal(dashFromNull.title, "KrautControl");
  assert.equal((dashFromNull.views as unknown[]).length, 1);
  assert.deepEqual(calls[0], {
    type: "kraut_control/dashboard_config",
    language: "de-DE",
  });

  // Dashboard: array config and blank language fall back to hass.locale.language.
  const dashFromArray = await KrautControlDashboardStrategy.generate(
    [] as unknown as DashboardStrategyConfig,
    hass,
  );
  assert.equal(dashFromArray.title, "KrautControl");

  await KrautControlDashboardStrategy.generate({ language: "   ", title: "   " }, hass);
  assert.deepEqual(calls[2], {
    type: "kraut_control/dashboard_config",
    language: "de-DE",
  });

  // Malformed hass.locale falls back cleanly to hass.language.
  const malformedLocaleHass = {
    locale: "not-an-object",
    language: "en-GB",
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      calls.push(msg);
      return {
        title: "My Tent",
        views: [{ type: "sections", path: "overview", sections: [] }],
      } as T;
    },
  } as unknown as HomeAssistant;
  const dashFallbackLang = await KrautControlDashboardStrategy.generate(
    { language: 123 as unknown as string, title: "  Custom Title  " },
    malformedLocaleHass,
  );
  assert.equal(dashFallbackLang.title, "Custom Title");
  assert.deepEqual(calls[3], {
    type: "kraut_control/dashboard_config",
    language: "en-GB",
  });

  // View: whitespace-only view/growbox/overrides fall back to defaults without clobbering.
  const viewFromBlank = await KrautControlViewStrategy.generate(
    {
      view: "   ",
      growbox: "   ",
      title: "   ",
      icon: "   ",
      path: "   ",
      language: "   ",
    },
    hass,
  );
  assert.deepEqual(calls[4], {
    type: "kraut_control/dashboard_config",
    view: "growbox",
    language: "de-DE",
  });
  assert.equal(viewFromBlank.title, "Backend View");
  assert.equal(viewFromBlank.icon, "mdi:greenhouse");
  assert.equal(viewFromBlank.path, "tent-1");

  // View: accepts classic card-based Lovelace views (`cards` array without `sections`).
  const cardsViewHass: HomeAssistant = {
    callWS: async <T = unknown>(): Promise<T> =>
      ({ title: "Classic View", cards: [{ type: "markdown", content: "ok" }] }) as T,
  };
  const classicView = await KrautControlViewStrategy.generate(
    null as unknown as ViewStrategyConfig,
    cardsViewHass,
  );
  assert.equal(classicView.title, "Classic View");
  assert.equal((classicView.cards as unknown[]).length, 1);

  // Section: blank section falls back to "cockpit"; column_span > 4 is ignored to match ws_api.py.
  const secOverMax = await KrautControlSectionStrategy.generate(
    {
      section: "   ",
      growbox: "   ",
      room: "   ",
      column_span: 5,
    },
    hass,
  );
  assert.deepEqual(calls[5], {
    type: "kraut_control/dashboard_config",
    section: "cockpit",
    language: "de-DE",
  });
  assert.equal(secOverMax.column_span, undefined);
  assert.equal((secOverMax.cards as unknown[]).length, 1);

  // Section: upper bound column_span=4 is accepted and forwarded.
  const secMax = await KrautControlSectionStrategy.generate(
    {
      section: "  actuators  ",
      growbox: "  Flower Tent  ",
      room: "  Basement  ",
      column_span: 4,
    },
    hass,
  );
  assert.deepEqual(calls[6], {
    type: "kraut_control/dashboard_config",
    section: "actuators",
    growbox: "Flower Tent",
    room: "Basement",
    column_span: 4,
    language: "de-DE",
  });
  assert.equal(secMax.column_span, 4);

  // Section: null config and non-number / non-finite column_span do not throw.
  const secFromNull = await KrautControlSectionStrategy.generate(
    null as unknown as SectionStrategyConfig,
    hass,
  );
  assert.equal(secFromNull.type, "grid");
  assert.equal(secFromNull.column_span, undefined);

  const secBadSpan = await KrautControlSectionStrategy.generate(
    { section: "cockpit", column_span: Number.NaN },
    hass,
  );
  assert.equal(secBadSpan.column_span, undefined);
});

test("Strategies return honest localized fallbacks when hass or callWS is missing", async () => {
  document.documentElement.lang = "en";
  const dashNoHass = await KrautControlDashboardStrategy.generate(undefined, undefined);
  assert.equal(dashNoHass.title, "KrautControl");
  const enDashMd = extractFallbackMarkdown(dashNoHass, "dashboard");
  assert.ok(enDashMd.includes("Dashboard could not be loaded."));
  assert.ok(enDashMd.includes("Home Assistant WebSocket API is unavailable."));

  document.documentElement.lang = "de-DE";
  const viewNoCallWS = await KrautControlViewStrategy.generate(
    { title: "Mein Zelt", icon: "mdi:leaf", path: "mein-zelt" },
    { language: "" } as unknown as HomeAssistant,
  );
  assert.equal(viewNoCallWS.title, "Mein Zelt");
  assert.equal(viewNoCallWS.icon, "mdi:leaf");
  assert.equal(viewNoCallWS.path, "mein-zelt");
  const deViewMd = extractFallbackMarkdown(viewNoCallWS, "view");
  assert.ok(deViewMd.includes("Ansicht konnte nicht geladen werden."));
  assert.ok(deViewMd.includes("Home Assistant WebSocket-API ist nicht verfügbar."));

  const secNoHass = await KrautControlSectionStrategy.generate(
    { section: "cockpit", column_span: 2, language: "en" },
    null,
  );
  assert.equal(secNoHass.column_span, 2);
  const enSecMd = extractFallbackMarkdown(secNoHass, "section");
  assert.ok(enSecMd.includes("Section could not be loaded."));
  assert.ok(enSecMd.includes("Home Assistant WebSocket API is unavailable."));
});

test("Strategies handle WS rejections, HA error objects, and invalid WS payloads safely", async () => {
  // HA WebSocket plain error object `{ code, message }` in German.
  const rejectingDeHass: HomeAssistant = {
    locale: { language: "de" },
    callWS: async () => {
      throw { code: "unknown_command", message: "Backend startet neu" };
    },
  };
  const dashErr = await KrautControlDashboardStrategy.generate(
    { title: "Growbox" },
    rejectingDeHass,
  );
  assert.equal(dashErr.title, "Growbox");
  const dashErrMd = extractFallbackMarkdown(dashErr, "dashboard");
  assert.ok(dashErrMd.includes("Dashboard konnte nicht geladen werden."));
  assert.ok(dashErrMd.includes("**Fehler:** Backend startet neu"));

  // Synchronous throw inside callWS is caught and converted to an honest fallback.
  const syncThrowHass: HomeAssistant = {
    locale: { language: "en" },
    callWS: () => {
      throw new Error("Socket closed");
    },
  };
  const syncErr = await KrautControlSectionStrategy.generate({ section: "cockpit" }, syncThrowHass);
  assert.ok(extractFallbackMarkdown(syncErr, "section").includes("**Error:** Socket closed"));

  // Non-object WS responses (null, primitive, array) produce honest invalid-config fallbacks.
  for (const badResponse of [null, "oops", 42, []]) {
    const badHass: HomeAssistant = {
      locale: { language: "en" },
      callWS: async <T = unknown>(): Promise<T> => badResponse as T,
    };
    const dashBad = await KrautControlDashboardStrategy.generate(undefined, badHass);
    assert.ok(
      extractFallbackMarkdown(dashBad, "dashboard").includes(
        "Received an invalid configuration from KrautControl.",
      ),
    );
    const viewBad = await KrautControlViewStrategy.generate(undefined, badHass);
    assert.ok(
      extractFallbackMarkdown(viewBad, "view").includes(
        "Received an invalid configuration from KrautControl.",
      ),
    );
    const secBad = await KrautControlSectionStrategy.generate(undefined, badHass);
    assert.ok(
      extractFallbackMarkdown(secBad, "section").includes(
        "Received an invalid configuration from KrautControl.",
      ),
    );
  }

  // View strategy rejects a dashboard-shaped response (missing both `sections` and `cards`).
  const wrongShapeViewHass: HomeAssistant = {
    locale: { language: "de" },
    callWS: async <T = unknown>(): Promise<T> => ({ title: "Falsche Struktur", views: [] }) as T,
  };
  const viewWrongShape = await KrautControlViewStrategy.generate({}, wrongShapeViewHass);
  assert.equal(viewWrongShape.title, "Falsche Struktur");
  assert.equal(viewWrongShape.icon, "mdi:alert-circle-outline");
  assert.equal(viewWrongShape.path, undefined);
  assert.ok(
    extractFallbackMarkdown(viewWrongShape, "view").includes(
      "Ungültige Konfiguration von KrautControl erhalten.",
    ),
  );

  // Dashboard strategy rejects empty `views: []`, strips non-record views, and normalizes settings paths.
  const emptyViewsHass: HomeAssistant = {
    locale: { language: "en" },
    callWS: async <T = unknown>(): Promise<T> => ({ title: "Empty", views: [] }) as T,
  };
  const dashEmptyViews = await KrautControlDashboardStrategy.generate({}, emptyViewsHass);
  assert.equal(dashEmptyViews.title, "Empty");
  assert.ok(
    extractFallbackMarkdown(dashEmptyViews, "dashboard").includes(
      "Received an invalid configuration from KrautControl.",
    ),
  );

  // Non-admin user: drops non-record views, filters `/settings` and `  SETTINGS  `, preserves untitled/pathless views.
  const mixedViews = [
    null,
    "corrupt",
    { path: "overview", title: "Overview" },
    { path: "/settings", title: "Settings Slash" },
    { path: "  SETTINGS  ", title: "Settings Upper" },
    { title: "Pathless View" },
  ];
  const nonAdminMixedHass: HomeAssistant = {
    user: { is_admin: false },
    callWS: async <T = unknown>(): Promise<T> =>
      ({ title: "KrautControl", views: mixedViews }) as T,
  };
  const filteredDash = await KrautControlDashboardStrategy.generate({}, nonAdminMixedHass);
  assert.deepEqual(filteredDash.views, [
    { path: "overview", title: "Overview" },
    { title: "Pathless View" },
  ]);
  // Original array returned by WS is never mutated in place.
  assert.equal(mixedViews.length, 6);

  // Non-admin user whose only returned view is settings gets a safe fallback instead of empty `views: []`.
  const onlySettingsHass: HomeAssistant = {
    locale: { language: "en" },
    user: { is_admin: false },
    callWS: async <T = unknown>(): Promise<T> =>
      ({ views: [{ path: "settings", title: "Settings" }] }) as T,
  };
  const onlySettingsDash = await KrautControlDashboardStrategy.generate({}, onlySettingsHass);
  assert.equal(onlySettingsDash.title, "KrautControl");
  assert.ok(
    extractFallbackMarkdown(onlySettingsDash, "dashboard").includes(
      "Received an invalid configuration from KrautControl.",
    ),
  );
});

test("Error fallback neutralizes XSS, Markdown, autolink, Jinja2 injection, control chars, and long messages", async () => {
  const adversarialPayload = [
    "<script>alert(1)</script>",
    '<img src=x onerror="alert(1)">',
    "[Click here](https://evil.example/phish)",
    "![tracker](http://evil.example/p.png)",
    "www.evil.example",
    "admin@evil.example",
    "{{ states('sensor.secret') }}",
    "{% for x in states %}",
    "{# comment #}",
    "`code` **bold** _em_ ~~del~~ # h1 | col \\ esc",
    "---",
    "- bullet",
    "> quote",
  ].join("\n");

  const adversarialHass: HomeAssistant = {
    locale: { language: "en" },
    callWS: async () => {
      throw new Error(adversarialPayload);
    },
  };
  const dash = await KrautControlDashboardStrategy.generate({}, adversarialHass);
  const md = extractFallbackMarkdown(dash, "dashboard");
  const detailLine = md.split("\n").find((line) => line.startsWith("**Error:** "));
  assert.ok(detailLine, "Expected a dedicated single-line error detail row");

  const detailValue = detailLine.slice("**Error:** ".length);
  // Bounded to <= 240 raw chars (+ ellipsis), single line, and stripped of active syntax.
  assert.ok(detailValue.endsWith("…"));
  assert.equal(detailValue.includes("<"), false);
  assert.equal(detailValue.includes(">"), false);
  assert.equal(detailValue.includes("{{"), false);
  assert.equal(detailValue.includes("{%"), false);
  assert.equal(detailValue.includes("{#"), false);
  assert.equal(detailValue.includes("["), false);
  assert.equal(detailValue.includes("]"), false);
  assert.equal(detailValue.includes("("), false);
  assert.equal(detailValue.includes(")"), false);
  assert.equal(detailValue.includes("://"), false);
  assert.equal(detailValue.includes("www."), false);
  assert.equal(detailValue.includes("@"), false);
  assert.equal(detailValue.includes("`"), false);
  assert.equal(detailValue.includes("\\"), false);
  assert.equal(detailValue.includes("|"), false);

  // Verify the entire markdown content never triggers HA Jinja2 template evaluation.
  assert.equal(md.includes("{{"), false);
  assert.equal(md.includes("{%"), false);
  assert.equal(md.includes("{#"), false);

  // Short adversarial payload verifies characters past the 240-char truncation point are also escaped.
  const shortAdversarialHass: HomeAssistant = {
    locale: { language: "en" },
    callWS: async () => {
      throw {
        message: "www.evil.test user@evil.test {{ x }} `c` **b** _i_ ~~s~~ # h | p \\ q & ' \"",
      };
    },
  };
  const viewErr = await KrautControlViewStrategy.generate({}, shortAdversarialHass);
  const shortMd = extractFallbackMarkdown(viewErr, "view");
  const shortLine = shortMd.split("\n").find((line) => line.startsWith("**Error:** "));
  assert.ok(shortLine);
  const shortVal = shortLine.slice("**Error:** ".length);
  assert.equal(shortVal.includes("www."), false);
  assert.equal(shortVal.includes("@"), false);
  assert.equal(shortVal.includes("{{"), false);
  assert.equal(shortVal.includes("`"), false);
  assert.equal(shortVal.includes("*"), false);
  assert.equal(shortVal.includes("_"), false);
  assert.equal(shortVal.includes("~"), false);
  assert.equal(shortVal.includes("# h"), false);
  assert.equal(shortVal.includes("|"), false);
  assert.equal(shortVal.includes("\\"), false);
  assert.ok(shortVal.includes("&amp;"));
  assert.ok(shortVal.includes("&#39;"));
  assert.ok(shortVal.includes("&quot;"));
  assert.ok(shortVal.includes("www&#46;evil.test"));
  assert.ok(shortVal.includes("user&#64;evil.test"));

  // Control-character-only errors fall back cleanly to the localized default error label.
  const controlOnlyHass: HomeAssistant = {
    locale: { language: "de-DE" },
    callWS: async () => {
      throw "\u0000\u0007\u001f\u007f";
    },
  };
  const secErr = await KrautControlSectionStrategy.generate({}, controlOnlyHass);
  const secMd = extractFallbackMarkdown(secErr, "section");
  assert.ok(secMd.includes("**Fehler:** Unbekannter Fehler"));
});
