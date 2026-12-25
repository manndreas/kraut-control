import assert from "node:assert/strict";
import { test } from "vitest";

import {
  KrautControlDashboardStrategy,
  KrautControlSectionStrategy,
  KrautControlViewStrategy,
} from "../src/strategy.ts";
import type { HomeAssistant } from "../src/types.ts";
import { createMockHass } from "./dom_helper.ts";

test("Dashboard, View, and Section Strategies dispatch kraut_control/dashboard_config properly", async () => {
  assert.ok(customElements.get("ll-strategy-dashboard-kraut-control"));
  assert.ok(customElements.get("ll-strategy-view-kraut-control"));
  assert.ok(customElements.get("ll-strategy-section-kraut-control"));

  const calls: Array<Record<string, unknown>> = [];
  const mockHass: HomeAssistant = {
    locale: { language: "de-DE" },
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      calls.push(msg);
      return { title: "KrautControl", type: "sections", sections: [] } as T;
    },
  };

  const dash = await KrautControlDashboardStrategy.generate({ title: "My Grow" }, mockHass);
  assert.equal(dash.title, "My Grow");
  assert.deepEqual(calls[0], {
    type: "kraut_control/dashboard_config",
    language: "de-DE",
  });

  const view = await KrautControlViewStrategy.generate(
    { view: "growbox", growbox: "Flower Tent", title: "Custom Tab", icon: "mdi:leaf" },
    mockHass,
  );
  assert.equal(view.title, "Custom Tab");
  assert.equal(view.icon, "mdi:leaf");
  assert.deepEqual(calls[1], {
    type: "kraut_control/dashboard_config",
    view: "growbox",
    growbox: "Flower Tent",
    language: "de-DE",
  });

  const sec = await KrautControlSectionStrategy.generate(
    { section: "phase_tip", growbox: "Flower Tent", column_span: 2 },
    mockHass,
  );
  assert.equal(sec.column_span, 2);
  assert.deepEqual(calls[2], {
    type: "kraut_control/dashboard_config",
    section: "phase_tip",
    growbox: "Flower Tent",
    column_span: 2,
    language: "de-DE",
  });

  await KrautControlViewStrategy.generate({ view: "journal", growbox: "Flower Tent" }, mockHass);
  assert.deepEqual(calls[3], {
    type: "kraut_control/dashboard_config",
    view: "journal",
    growbox: "Flower Tent",
    language: "de-DE",
  });

  await KrautControlViewStrategy.generate({ view: "devices", growbox: "Flower Tent" }, mockHass);
  assert.deepEqual(calls[4], {
    type: "kraut_control/dashboard_config",
    view: "devices",
    growbox: "Flower Tent",
    language: "de-DE",
  });
});

test("Strategies handle missing config, language fallbacks, path/room overrides, and invalid column_span", async () => {
  const calls: Array<Record<string, unknown>> = [];
  const buildHass = (extra: Partial<HomeAssistant> = {}): HomeAssistant =>
    createMockHass({
      language: extra.language,
      locale: extra.locale,
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        calls.push(msg);
        return { title: "Default Title", type: "sections", sections: [] } as T;
      },
    }).hass;

  // Dashboard: missing config and hass language omits language key
  const dashNoConfig = await KrautControlDashboardStrategy.generate(undefined, buildHass());
  assert.equal(dashNoConfig.title, "Default Title");
  assert.deepEqual(calls[0], { type: "kraut_control/dashboard_config" });

  // Dashboard: config.language takes precedence and trims whitespace
  await KrautControlDashboardStrategy.generate(
    { language: "  en-GB  " },
    buildHass({ locale: { language: "de" }, language: "fr" }),
  );
  assert.deepEqual(calls[1], {
    type: "kraut_control/dashboard_config",
    language: "en-GB",
  });

  // Dashboard: falls back to hass.language without locale; ignores blank language
  await KrautControlDashboardStrategy.generate(undefined, buildHass({ language: "en" }));
  assert.deepEqual(calls[2], {
    type: "kraut_control/dashboard_config",
    language: "en",
  });

  await KrautControlDashboardStrategy.generate({ language: "   " }, buildHass({ language: "   " }));
  assert.deepEqual(calls[3], { type: "kraut_control/dashboard_config" });

  // View: undefined config defaults view to "growbox", omits growbox & language & overrides
  const viewDefault = await KrautControlViewStrategy.generate(undefined, buildHass());
  assert.equal(viewDefault.title, "Default Title");
  assert.equal(viewDefault.path, undefined);
  assert.equal(viewDefault.icon, undefined);
  assert.deepEqual(calls[4], {
    type: "kraut_control/dashboard_config",
    view: "growbox",
  });

  const viewWithPath = await KrautControlViewStrategy.generate(
    { view: "overview", path: "kraut-overview", language: "de" },
    buildHass(),
  );
  assert.equal(viewWithPath.path, "kraut-overview");
  assert.deepEqual(calls[5], {
    type: "kraut_control/dashboard_config",
    view: "overview",
    language: "de",
  });

  // Section: missing config defaults section to "cockpit" without extra keys
  const secDefault = await KrautControlSectionStrategy.generate(undefined, buildHass());
  assert.equal(secDefault.column_span, undefined);
  assert.deepEqual(calls[6], {
    type: "kraut_control/dashboard_config",
    section: "cockpit",
  });

  // Section: room parameter passed, and non-positive or non-integer column_span ignored
  const secRoomZero = await KrautControlSectionStrategy.generate(
    { section: "lung_room", room: "Basement", column_span: 0, language: "de" },
    buildHass(),
  );
  assert.equal(secRoomZero.column_span, undefined);
  assert.deepEqual(calls[7], {
    type: "kraut_control/dashboard_config",
    section: "lung_room",
    room: "Basement",
    language: "de",
  });

  const secFloat = await KrautControlSectionStrategy.generate(
    { section: "cockpit", column_span: 1.5 },
    buildHass(),
  );
  assert.equal(secFloat.column_span, undefined);

  const secNeg = await KrautControlSectionStrategy.generate(
    { section: "cockpit", column_span: -2 },
    buildHass(),
  );
  assert.equal(secNeg.column_span, undefined);
});

test("Dashboard strategy defensively filters settings view for non-admin users", async () => {
  const backendDashboard = {
    title: "KrautControl",
    views: [
      { path: "overview", title: "Overview" },
      { path: "flower-tent", title: "Flower Tent" },
      { path: "settings", title: "Settings" },
    ],
  };

  const nonAdminHass: HomeAssistant = {
    user: { is_admin: false },
    callWS: async <T = unknown>(): Promise<T> => ({ ...backendDashboard }) as T,
  };
  const nonAdminDash = await KrautControlDashboardStrategy.generate({}, nonAdminHass);
  assert.deepEqual(
    (nonAdminDash.views as Array<{ path: string }>).map((v) => v.path),
    ["overview", "flower-tent"],
  );

  const adminHass: HomeAssistant = {
    user: { is_admin: true },
    callWS: async <T = unknown>(): Promise<T> => ({ ...backendDashboard }) as T,
  };
  const adminDash = await KrautControlDashboardStrategy.generate({}, adminHass);
  assert.deepEqual(
    (adminDash.views as Array<{ path: string }>).map((v) => v.path),
    ["overview", "flower-tent", "settings"],
  );
});
