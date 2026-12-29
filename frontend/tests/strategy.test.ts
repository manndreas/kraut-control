import assert from "node:assert/strict";
import { afterEach, test } from "vitest";

import {
  KrautControlDashboardStrategy,
  KrautControlSectionStrategy,
  KrautControlViewStrategy,
} from "../src/strategy.ts";
import { createMockHass } from "./dom_helper.ts";

const originalDocLang = document.documentElement.lang;

afterEach(() => {
  document.documentElement.lang = originalDocLang;
});

function makeDashboardPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: "KrautControl",
    views: [
      {
        type: "sections",
        path: "overview",
        title: "Overview",
        icon: "mdi:view-dashboard",
        max_columns: 3,
        sections: [{ type: "grid", cards: [{ type: "custom:kraut-control-overview-card" }] }],
      },
      {
        type: "sections",
        path: "veg-tent",
        title: "Veg Tent",
        icon: "mdi:sprout",
        max_columns: 3,
        sections: [
          {
            type: "grid",
            cards: [{ type: "custom:kraut-control-status-card", growbox: "Veg Tent" }],
          },
        ],
      },
      {
        type: "sections",
        path: "flower-tent",
        title: "Flower Tent",
        icon: "mdi:flower",
        max_columns: 3,
        sections: [
          {
            type: "grid",
            cards: [{ type: "custom:kraut-control-status-card", growbox: "Flower Tent" }],
          },
        ],
      },
      {
        type: "sections",
        path: "settings",
        title: "Settings",
        icon: "mdi:cog",
        max_columns: 2,
        sections: [{ type: "grid", cards: [{ type: "custom:kraut-control-settings-card" }] }],
      },
    ],
    ...overrides,
  };
}

function makeViewPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "sections",
    title: "Flower Tent",
    icon: "mdi:sprout",
    max_columns: 3,
    sections: [
      {
        type: "grid",
        cards: [{ type: "custom:kraut-control-status-card", growbox: "Flower Tent" }],
      },
    ],
    ...overrides,
  };
}

function makeSectionPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: "grid",
    cards: [{ type: "custom:kraut-control-phase-tip-card", growbox: "Flower Tent" }],
    ...overrides,
  };
}

function expectedErrorDashboard(title: string, content: string): Record<string, unknown> {
  return {
    title,
    views: [
      {
        type: "sections",
        title,
        path: "kraut-control",
        icon: "mdi:alert-circle-outline",
        max_columns: 2,
        sections: [
          {
            type: "grid",
            cards: [
              {
                type: "markdown",
                content,
                grid_options: { columns: "full", rows: "auto" },
              },
            ],
          },
        ],
      },
    ],
  };
}

test("Custom strategy elements register exact exported classes", () => {
  assert.equal(
    customElements.get("ll-strategy-dashboard-kraut-control"),
    KrautControlDashboardStrategy,
  );
  assert.equal(customElements.get("ll-strategy-view-kraut-control"), KrautControlViewStrategy);
  assert.equal(
    customElements.get("ll-strategy-section-kraut-control"),
    KrautControlSectionStrategy,
  );
  assert.ok(KrautControlDashboardStrategy.prototype instanceof HTMLElement);
  assert.ok(KrautControlViewStrategy.prototype instanceof HTMLElement);
  assert.ok(KrautControlSectionStrategy.prototype instanceof HTMLElement);
});

test("Dashboard strategy dispatches WS config, preserves multi-tent views, and resolves title", async () => {
  const backendDashboard = makeDashboardPayload({ theme: "kraut-dark" });
  const originalViews = structuredClone(backendDashboard.views);

  const { hass, wsCalls } = createMockHass({
    language: undefined,
    locale: { language: "de-DE" },
    user: { is_admin: true },
    payload: backendDashboard,
  });

  const withOverride = await KrautControlDashboardStrategy.generate({ title: "  My Grow  " }, hass);
  assert.equal(wsCalls.length, 1);
  assert.deepEqual(wsCalls[0], {
    type: "kraut_control/dashboard_config",
    language: "de-DE",
  });
  assert.deepEqual(withOverride, {
    ...backendDashboard,
    title: "My Grow",
  });
  assert.equal(backendDashboard.title, "KrautControl");
  assert.deepEqual(backendDashboard.views, originalViews);

  // Omitting config.title uses the backend dashboard title.
  const withoutOverride = await KrautControlDashboardStrategy.generate(undefined, hass);
  assert.equal(wsCalls.length, 2);
  assert.deepEqual(withoutOverride, backendDashboard);

  // Missing both config.title and backend title falls back to "KrautControl".
  const untitledBackend = makeDashboardPayload({ title: "   " });
  const untitledMock = createMockHass({
    language: undefined,
    locale: undefined,
    payload: untitledBackend,
  });
  const untitledDash = await KrautControlDashboardStrategy.generate(undefined, untitledMock.hass);
  assert.deepEqual(untitledMock.wsCalls, [{ type: "kraut_control/dashboard_config" }]);
  assert.deepEqual(untitledDash, {
    ...untitledBackend,
    title: "KrautControl",
  });
});

test("Dashboard strategy filters settings views only for non-admin users and guards empty view lists", async () => {
  const overviewView = { type: "sections", path: "overview", title: "Overview", sections: [] };
  const vegView = { type: "sections", path: "veg-tent", title: "Veg Tent", sections: [] };
  const flowerView = { type: "sections", path: "flower-tent", title: "Flower Tent", sections: [] };
  const settingsView = { type: "sections", path: "settings", title: "Settings", sections: [] };
  const slashSettingsView = {
    type: "sections",
    path: "/SETTINGS",
    title: "Slash Settings",
    sections: [],
  };
  const backendViews = [overviewView, vegView, flowerView, settingsView, slashSettingsView];

  const nonAdmin = createMockHass({
    user: { is_admin: false },
    payload: { title: "KrautControl", views: backendViews },
  });
  const nonAdminDash = await KrautControlDashboardStrategy.generate({}, nonAdmin.hass);
  assert.deepEqual(nonAdminDash, {
    title: "KrautControl",
    views: [overviewView, vegView, flowerView],
  });
  // Source views array returned by WS is never mutated.
  assert.equal(backendViews.length, 5);

  const admin = createMockHass({
    user: { is_admin: true },
    payload: { title: "KrautControl", views: backendViews },
  });
  const adminDash = await KrautControlDashboardStrategy.generate({}, admin.hass);
  assert.deepEqual(adminDash.views, backendViews);

  // Undefined user or user without explicit `is_admin: false` keeps backend views intact.
  const noUser = createMockHass({
    payload: { title: "KrautControl", views: [overviewView, settingsView] },
  });
  const noUserDash = await KrautControlDashboardStrategy.generate({}, noUser.hass);
  assert.deepEqual(noUserDash.views, [overviewView, settingsView]);

  const unknownRoleUser = createMockHass({
    user: {},
    payload: { title: "KrautControl", views: [overviewView, settingsView] },
  });
  const unknownRoleDash = await KrautControlDashboardStrategy.generate({}, unknownRoleUser.hass);
  assert.deepEqual(unknownRoleDash.views, [overviewView, settingsView]);

  // Empty views array (zero tents/views) returns an error fallback rather than an empty dashboard.
  const invalidConfigEnMd =
    "## KrautControl\n\n**Dashboard could not be loaded.**\n\n" +
    "**Error:** Received an invalid configuration from KrautControl.\n\n" +
    "Reload the page or verify that the KrautControl integration is running in **Settings → Devices & services**.";
  const emptyViews = createMockHass({
    locale: { language: "en" },
    payload: { title: "Empty Setup", views: [] },
  });
  const emptyDash = await KrautControlDashboardStrategy.generate({}, emptyViews.hass);
  assert.deepEqual(emptyDash, expectedErrorDashboard("Empty Setup", invalidConfigEnMd));

  // Non-admin user whose only view is settings receives the same safe error fallback.
  const onlySettings = createMockHass({
    locale: { language: "en" },
    user: { is_admin: false },
    payload: { title: "KrautControl", views: [settingsView] },
  });
  const onlySettingsDash = await KrautControlDashboardStrategy.generate({}, onlySettings.hass);
  assert.deepEqual(onlySettingsDash, expectedErrorDashboard("KrautControl", invalidConfigEnMd));
});

test("View strategy dispatches all view modes, preserves layout structure, and applies overrides", async () => {
  const growboxPayload = makeViewPayload();
  const overviewPayload = makeViewPayload({
    title: "All Tents",
    icon: "mdi:view-dashboard",
    path: "overview",
  });
  const journalPayload = makeViewPayload({
    title: "Journal",
    icon: "mdi:notebook",
    sections: [
      {
        type: "grid",
        cards: [{ type: "custom:kraut-control-journal-card", growbox: "Flower Tent" }],
      },
    ],
  });
  const devicesPayload = {
    title: "Devices",
    icon: "mdi:devices",
    cards: [{ type: "custom:kraut-control-actuators-card", growbox: "Flower Tent" }],
  };

  const { hass, wsCalls } = createMockHass({
    language: undefined,
    locale: { language: "de-DE" },
    payload: (msg) => {
      if (msg.view === "overview") return overviewPayload;
      if (msg.view === "journal") return journalPayload;
      if (msg.view === "devices") return devicesPayload;
      return growboxPayload;
    },
  });

  const customGrowbox = await KrautControlViewStrategy.generate(
    {
      view: "growbox",
      growbox: "Flower Tent",
      title: "Custom Tab",
      icon: "mdi:leaf",
      path: "flower-tab",
    },
    hass,
  );
  assert.deepEqual(customGrowbox, {
    ...growboxPayload,
    title: "Custom Tab",
    icon: "mdi:leaf",
    path: "flower-tab",
  });
  // Backend view payload is not mutated.
  assert.equal(growboxPayload.title, "Flower Tent");
  assert.equal("path" in growboxPayload, false);

  const overview = await KrautControlViewStrategy.generate(
    { view: "overview", path: "kraut-overview", language: "de" },
    hass,
  );
  assert.deepEqual(overview, {
    ...overviewPayload,
    path: "kraut-overview",
  });

  const journal = await KrautControlViewStrategy.generate(
    { view: "journal", growbox: "Flower Tent" },
    hass,
  );
  assert.deepEqual(journal, journalPayload);

  // Classic card-based Lovelace views (`cards` array without `sections`) are accepted intact.
  const devices = await KrautControlViewStrategy.generate(
    { view: "devices", growbox: "Flower Tent" },
    hass,
  );
  assert.deepEqual(devices, devicesPayload);

  assert.deepEqual(wsCalls, [
    {
      type: "kraut_control/dashboard_config",
      view: "growbox",
      growbox: "Flower Tent",
      language: "de-DE",
    },
    {
      type: "kraut_control/dashboard_config",
      view: "overview",
      language: "de",
    },
    {
      type: "kraut_control/dashboard_config",
      view: "journal",
      growbox: "Flower Tent",
      language: "de-DE",
    },
    {
      type: "kraut_control/dashboard_config",
      view: "devices",
      growbox: "Flower Tent",
      language: "de-DE",
    },
  ]);

  // Undefined config defaults to `view: "growbox"` and does not inject undefined override keys.
  const defaultMock = createMockHass({
    language: undefined,
    locale: undefined,
    payload: growboxPayload,
  });
  const defaultView = await KrautControlViewStrategy.generate(undefined, defaultMock.hass);
  assert.deepEqual(defaultMock.wsCalls, [
    { type: "kraut_control/dashboard_config", view: "growbox" },
  ]);
  assert.deepEqual(defaultView, growboxPayload);
  assert.equal("path" in defaultView, false);
});

test("Section strategy dispatches growbox/room parameters, validates column_span bounds, and allows empty cards", async () => {
  const backendSection = makeSectionPayload();
  const emptyLungSection = { type: "grid", cards: [] };
  const backendWithSpan = makeSectionPayload({ column_span: 3 });

  const { hass, wsCalls } = createMockHass({
    language: undefined,
    locale: { language: "de-DE" },
    payload: (msg) => {
      if (msg.section === "lung_room") return emptyLungSection;
      if (msg.section === "with_backend_span") return backendWithSpan;
      return backendSection;
    },
  });

  // Valid column_span bounds (1, 2, 4) are forwarded over WS and applied to returned section.
  for (const span of [1, 2, 4]) {
    const sec = await KrautControlSectionStrategy.generate(
      { section: "phase_tip", growbox: "Flower Tent", column_span: span },
      hass,
    );
    assert.deepEqual(sec, { ...backendSection, column_span: span });
  }
  assert.equal("column_span" in backendSection, false);

  assert.deepEqual(wsCalls, [
    {
      type: "kraut_control/dashboard_config",
      section: "phase_tip",
      growbox: "Flower Tent",
      column_span: 1,
      language: "de-DE",
    },
    {
      type: "kraut_control/dashboard_config",
      section: "phase_tip",
      growbox: "Flower Tent",
      column_span: 2,
      language: "de-DE",
    },
    {
      type: "kraut_control/dashboard_config",
      section: "phase_tip",
      growbox: "Flower Tent",
      column_span: 4,
      language: "de-DE",
    },
  ]);

  // Missing config defaults to `section: "cockpit"` without extra keys.
  const defaultMock = createMockHass({
    language: undefined,
    locale: undefined,
    payload: backendSection,
  });
  const secDefault = await KrautControlSectionStrategy.generate(undefined, defaultMock.hass);
  assert.deepEqual(defaultMock.wsCalls, [
    { type: "kraut_control/dashboard_config", section: "cockpit" },
  ]);
  assert.deepEqual(secDefault, backendSection);
  assert.equal("column_span" in secDefault, false);

  // Room parameter is forwarded; empty `cards: []` is a valid section; invalid spans are omitted.
  const invalidMock = createMockHass({
    language: undefined,
    locale: undefined,
    payload: (msg) => (msg.section === "lung_room" ? emptyLungSection : backendWithSpan),
  });
  const secLungZero = await KrautControlSectionStrategy.generate(
    { section: "lung_room", room: "Basement", column_span: 0, language: "de" },
    invalidMock.hass,
  );
  assert.deepEqual(secLungZero, emptyLungSection);
  assert.equal("column_span" in secLungZero, false);

  for (const invalidSpan of [-2, 1.5, 5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const sec = await KrautControlSectionStrategy.generate(
      { section: "with_backend_span", column_span: invalidSpan },
      invalidMock.hass,
    );
    // Invalid override preserves backend column_span instead of overwriting with undefined.
    assert.deepEqual(sec, backendWithSpan);
  }

  assert.deepEqual(invalidMock.wsCalls, [
    {
      type: "kraut_control/dashboard_config",
      section: "lung_room",
      room: "Basement",
      language: "de",
    },
    { type: "kraut_control/dashboard_config", section: "with_backend_span" },
    { type: "kraut_control/dashboard_config", section: "with_backend_span" },
    { type: "kraut_control/dashboard_config", section: "with_backend_span" },
    { type: "kraut_control/dashboard_config", section: "with_backend_span" },
    { type: "kraut_control/dashboard_config", section: "with_backend_span" },
  ]);
});

test("Strategies resolve language in strict precedence: config > hass.locale > hass.language > omitted", async () => {
  const validDashboard = makeDashboardPayload();

  const fromConfig = createMockHass({
    locale: { language: "de" },
    language: "fr",
    payload: validDashboard,
  });
  const dashConfigLang = await KrautControlDashboardStrategy.generate(
    { language: "  en-GB  " },
    fromConfig.hass,
  );
  assert.deepEqual(fromConfig.wsCalls, [
    { type: "kraut_control/dashboard_config", language: "en-GB" },
  ]);
  assert.deepEqual(dashConfigLang, validDashboard);

  const fromLocale = createMockHass({
    locale: { language: "  de-AT  " },
    language: "en",
    payload: validDashboard,
  });
  const dashLocaleLang = await KrautControlDashboardStrategy.generate(
    { language: "   " },
    fromLocale.hass,
  );
  assert.deepEqual(fromLocale.wsCalls, [
    { type: "kraut_control/dashboard_config", language: "de-AT" },
  ]);
  assert.deepEqual(dashLocaleLang, validDashboard);

  const fromHassLang = createMockHass({
    locale: { language: "   " },
    language: "  en  ",
    payload: validDashboard,
  });
  const dashHassLang = await KrautControlDashboardStrategy.generate(undefined, fromHassLang.hass);
  assert.deepEqual(fromHassLang.wsCalls, [
    { type: "kraut_control/dashboard_config", language: "en" },
  ]);
  assert.deepEqual(dashHassLang, validDashboard);

  const blankAll = createMockHass({
    locale: undefined,
    language: "   ",
    payload: validDashboard,
  });
  const dashNoLang = await KrautControlDashboardStrategy.generate(
    { language: "   " },
    blankAll.hass,
  );
  assert.deepEqual(blankAll.wsCalls, [{ type: "kraut_control/dashboard_config" }]);
  assert.equal("language" in blankAll.wsCalls[0], false);
  assert.deepEqual(dashNoLang, validDashboard);
});

test("Strategies return exact localized Lovelace error fallbacks on WS failure, missing API, or invalid payload", async () => {
  // Dashboard fallback on WS rejection (EN) preserves title override.
  const failingHass = createMockHass({
    locale: { language: "en" },
    callWS: async () => {
      throw { code: "unknown_command", message: "Integration reloading" };
    },
  }).hass;
  const dashFallback = await KrautControlDashboardStrategy.generate(
    { title: "Grow Room" },
    failingHass,
  );
  assert.deepEqual(
    dashFallback,
    expectedErrorDashboard(
      "Grow Room",
      "## KrautControl\n\n**Dashboard could not be loaded.**\n\n" +
        "**Error:** Integration reloading\n\n" +
        "Reload the page or verify that the KrautControl integration is running in **Settings → Devices & services**.",
    ),
  );

  // View fallback when `hass.callWS` is missing uses document.documentElement.lang fallback (DE)
  // and applies title/icon/path overrides while omitting path when unset.
  document.documentElement.lang = "de-DE";
  const noCallWsHass = createMockHass({ language: undefined, locale: undefined }).hass;
  Reflect.deleteProperty(noCallWsHass, "callWS");

  const viewFallbackWithPath = await KrautControlViewStrategy.generate(
    { title: "Mein Zelt", icon: "mdi:leaf", path: "mein-zelt" },
    noCallWsHass,
  );
  assert.deepEqual(viewFallbackWithPath, {
    type: "sections",
    title: "Mein Zelt",
    icon: "mdi:leaf",
    path: "mein-zelt",
    max_columns: 2,
    sections: [
      {
        type: "grid",
        cards: [
          {
            type: "markdown",
            content:
              "## KrautControl\n\n**Ansicht konnte nicht geladen werden.**\n\n" +
              "**Fehler:** Home Assistant WebSocket-API ist nicht verfügbar.\n\n" +
              "Seite neu laden oder unter **Einstellungen → Geräte & Dienste** prüfen, ob die KrautControl-Integration aktiv ist.",
            grid_options: { columns: "full", rows: "auto" },
          },
        ],
      },
    ],
  });

  const viewFallbackNoPath = await KrautControlViewStrategy.generate(undefined, null);
  assert.equal("path" in viewFallbackNoPath, false);
  assert.equal(viewFallbackNoPath.title, "KrautControl");
  assert.equal(viewFallbackNoPath.icon, "mdi:alert-circle-outline");

  // Section fallback on invalid payload (missing `cards` array) preserves valid column_span and omits invalid ones.
  const invalidSectionHass = createMockHass({
    locale: { language: "de" },
    payload: { type: "sections", sections: [] },
  }).hass;
  const secFallbackWithSpan = await KrautControlSectionStrategy.generate(
    { section: "phase_tip", column_span: 2 },
    invalidSectionHass,
  );
  assert.deepEqual(secFallbackWithSpan, {
    type: "grid",
    column_span: 2,
    cards: [
      {
        type: "markdown",
        content:
          "## KrautControl\n\n**Abschnitt konnte nicht geladen werden.**\n\n" +
          "**Fehler:** Ungültige Konfiguration von KrautControl erhalten.\n\n" +
          "Seite neu laden oder unter **Einstellungen → Geräte & Dienste** prüfen, ob die KrautControl-Integration aktiv ist.",
        grid_options: { columns: "full", rows: "auto" },
      },
    ],
  });

  const secFallbackInvalidSpan = await KrautControlSectionStrategy.generate(
    { section: "phase_tip", column_span: 99 },
    invalidSectionHass,
  );
  assert.equal("column_span" in secFallbackInvalidSpan, false);
});

test("Strategies fetch fresh configuration on each invocation without stale caching", async () => {
  let revision = 0;
  const { hass, wsCalls } = createMockHass({
    locale: { language: "en" },
    payload: () => {
      revision += 1;
      if (revision === 1) {
        return {
          title: "KrautControl",
          views: [{ type: "sections", path: "tent-1", title: "Tent 1", sections: [] }],
        };
      }
      return {
        title: "KrautControl",
        views: [
          { type: "sections", path: "overview", title: "Overview", sections: [] },
          { type: "sections", path: "tent-1", title: "Tent 1", sections: [] },
          { type: "sections", path: "tent-2", title: "Tent 2", sections: [] },
        ],
      };
    },
  });

  const first = await KrautControlDashboardStrategy.generate({}, hass);
  const second = await KrautControlDashboardStrategy.generate({}, hass);

  assert.equal(wsCalls.length, 2);
  assert.deepEqual(first.views, [
    { type: "sections", path: "tent-1", title: "Tent 1", sections: [] },
  ]);
  assert.deepEqual(second.views, [
    { type: "sections", path: "overview", title: "Overview", sections: [] },
    { type: "sections", path: "tent-1", title: "Tent 1", sections: [] },
    { type: "sections", path: "tent-2", title: "Tent 2", sections: [] },
  ]);
});
