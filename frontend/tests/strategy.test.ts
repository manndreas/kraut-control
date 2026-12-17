import assert from "node:assert/strict";
import test from "node:test";

import type { HomeAssistant } from "../src/types.ts";
import { setupDom } from "./dom_helper.ts";

setupDom();

const {
  KrautControlDashboardStrategy,
  KrautControlSectionStrategy,
  KrautControlViewStrategy,
} = await import("../src/strategy.ts");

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

  const dash = await KrautControlDashboardStrategy.generate(
    { title: "My Grow" },
    mockHass,
  );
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

  // Subview views ("journal" and "devices") pass through cleanly (W-51)
  await KrautControlViewStrategy.generate(
    { view: "journal", growbox: "Flower Tent" },
    mockHass,
  );
  assert.deepEqual(calls[3], {
    type: "kraut_control/dashboard_config",
    view: "journal",
    growbox: "Flower Tent",
    language: "de-DE",
  });

  await KrautControlViewStrategy.generate(
    { view: "devices", growbox: "Flower Tent" },
    mockHass,
  );
  assert.deepEqual(calls[4], {
    type: "kraut_control/dashboard_config",
    view: "devices",
    growbox: "Flower Tent",
    language: "de-DE",
  });
});
