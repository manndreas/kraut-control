import assert from "node:assert/strict";
import { test } from "vitest";

import type { HomeAssistant } from "../src/types.ts";
import { setupDom } from "./dom_helper.ts";

setupDom();

const { KrautControlDashboardStrategy, KrautControlSectionStrategy, KrautControlViewStrategy } =
  await import("../src/strategy.ts");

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
    language: "de-DE",
  });

  // Subview views ("journal" and "devices") pass through cleanly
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
  const makeHass = (extra: Partial<HomeAssistant> = {}): HomeAssistant => ({
    ...extra,
    callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
      calls.push(msg);
      return { title: "Default Title", type: "sections", sections: [] } as T;
    },
  });

  // Dashboard: undefined config and no language on hass -> omits language and returns dashboard verbatim
  const dashNoConfig = await KrautControlDashboardStrategy.generate(undefined, makeHass());
  assert.equal(dashNoConfig.title, "Default Title");
  assert.deepEqual(calls[0], { type: "kraut_control/dashboard_config" });

  // Dashboard: config.language takes precedence and trims whitespace
  await KrautControlDashboardStrategy.generate(
    { language: "  en-GB  " },
    makeHass({ locale: { language: "de" }, language: "fr" }),
  );
  assert.deepEqual(calls[1], {
    type: "kraut_control/dashboard_config",
    language: "en-GB",
  });

  // Dashboard: falls back to hass.language when locale is absent; whitespace-only language is ignored
  await KrautControlDashboardStrategy.generate(undefined, makeHass({ language: "en" }));
  assert.deepEqual(calls[2], {
    type: "kraut_control/dashboard_config",
    language: "en",
  });

  await KrautControlDashboardStrategy.generate({ language: "   " }, makeHass({ language: "   " }));
  assert.deepEqual(calls[3], { type: "kraut_control/dashboard_config" });

  // View: undefined config defaults view to "growbox", omits growbox & language & overrides
  const viewDefault = await KrautControlViewStrategy.generate(undefined, makeHass());
  assert.equal(viewDefault.title, "Default Title");
  assert.equal(viewDefault.path, undefined);
  assert.equal(viewDefault.icon, undefined);
  assert.deepEqual(calls[4], {
    type: "kraut_control/dashboard_config",
    view: "growbox",
  });

  // View: path override is applied
  const viewWithPath = await KrautControlViewStrategy.generate(
    { view: "overview", path: "kraut-overview", language: "de" },
    makeHass(),
  );
  assert.equal(viewWithPath.path, "kraut-overview");
  assert.deepEqual(calls[5], {
    type: "kraut_control/dashboard_config",
    view: "overview",
    language: "de",
  });

  // Section: undefined config defaults section to "cockpit", omits growbox/room/language, returns section verbatim
  const secDefault = await KrautControlSectionStrategy.generate(undefined, makeHass());
  assert.equal(secDefault.column_span, undefined);
  assert.deepEqual(calls[6], {
    type: "kraut_control/dashboard_config",
    section: "cockpit",
  });

  // Section: room parameter passed, and non-positive or non-integer column_span ignored
  const secRoomZero = await KrautControlSectionStrategy.generate(
    { section: "lung_room", room: "Basement", column_span: 0, language: "de" },
    makeHass(),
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
    makeHass(),
  );
  assert.equal(secFloat.column_span, undefined);

  const secNeg = await KrautControlSectionStrategy.generate(
    { section: "cockpit", column_span: -2 },
    makeHass(),
  );
  assert.equal(secNeg.column_span, undefined);
});
