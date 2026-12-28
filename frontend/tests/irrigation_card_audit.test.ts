import assert from "node:assert/strict";
import { afterEach, describe, test, vi } from "vitest";

import { KrautControlIrrigationCard } from "../src/cards/irrigation/irrigation-card.ts";
import type { IrrigationConfirmAction } from "../src/cards/irrigation/render_zone.ts";
import { dismissFallbackToast } from "../src/toast.ts";
import type {
  HomeAssistant,
  IrrigationOverviewPayload,
  IrrigationZonePayload,
} from "../src/types.ts";
import { createMockHass, mountCard, settle } from "./dom_helper.ts";
import {
  makeIrrigationPayload as makePayload,
  makeIrrigationZone as makeZone,
} from "./fixtures/payloads.ts";

interface CardInternals {
  _busyActions: ReadonlyMap<string, IrrigationConfirmAction>;
  _openConfirm: (zoneId: string, action: IrrigationConfirmAction) => void;
  _executeConfirmedAction: (
    zone: IrrigationZonePayload,
    action: IrrigationConfirmAction,
  ) => Promise<void>;
  _syncCountdownTimer: () => void;
  _maybeBoundaryRefresh: () => void;
}

function internals(card: KrautControlIrrigationCard): CardInternals {
  return card as unknown as CardInternals;
}

afterEach(() => {
  vi.useRealTimers();
  dismissFallbackToast();
});

describe("KrautControlIrrigationCard static metadata, sizing, and config normalization", () => {
  test("exposes stub config, config form, grid options, hass getter, and clamped card sizes", async () => {
    const stub1 = KrautControlIrrigationCard.getStubConfig();
    const stub2 = KrautControlIrrigationCard.getStubConfig();
    assert.equal(stub1.type, "custom:kraut-control-irrigation-card");
    assert.equal(stub1.show_header, true);
    assert.notEqual(stub1, stub2);

    const form = KrautControlIrrigationCard.getConfigForm();
    assert.ok(Array.isArray(form.schema));
    assert.equal(typeof form.computeLabel, "function");

    const card = await mountCard(KrautControlIrrigationCard, { settle: false });
    assert.equal(card.hass, null);
    assert.equal(card.getCardSize(), 3);
    assert.deepEqual(card.getGridOptions(), { columns: "full", rows: "auto" });

    // Non-object and non-string YAML inputs normalize cleanly without throwing
    card.setConfig(null as unknown as Record<string, unknown>);
    card.setConfig({
      growbox: 123 as unknown as string,
      entity: null as unknown as string,
      language: "   ",
    });

    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    card.hass = hass;
    assert.equal(card.hass, hass);
    await settle(card);

    // Malformed non-array zones and 0..5 zones clamp getCardSize() to [2, 8]
    pushEvent({
      ...makePayload(),
      zones: null as unknown as IrrigationZonePayload[],
    });
    await settle(card);
    assert.equal(card.getCardSize(), 2);

    pushEvent(makePayload({ zones: [] }));
    await settle(card);
    assert.equal(card.getCardSize(), 2);

    pushEvent(makePayload({ zones: [makeZone({ zone_id: "z1" }), makeZone({ zone_id: "z2" })] }));
    await settle(card);
    assert.equal(card.getCardSize(), 5);

    pushEvent(
      makePayload({
        zones: Array.from({ length: 5 }, (_, idx) => makeZone({ zone_id: `z${idx}` })),
      }),
    );
    await settle(card);
    assert.equal(card.getCardSize(), 8);
  });

  test("normalizes whitespace targets to avoid redundant resyncs and clears stale errors on language change", async () => {
    let wsCalls = 0;
    let failService = true;
    const { hass } = createMockHass({
      callWS: () => {
        wsCalls += 1;
        return makePayload({ growbox: "Tent Alpha" });
      },
      callService: async () => {
        if (failService) throw new Error("pump busy");
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "  Tent Alpha  ", entity: "  ", language: "en" },
      hass,
    });
    assert.equal(wsCalls, 1);

    // Trimmed-equivalent target & display toggle must not refetch
    card.setConfig({ growbox: "Tent Alpha", entity: undefined, language: "en", show_header: true });
    await settle(card);
    assert.equal(wsCalls, 1);

    // Trigger an action error, then switch language only -> error clears & resyncs without losing data
    const root = card.shadowRoot!;
    root.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="zone_1"]')?.click();
    await settle(card);
    assert.ok(root.querySelector("[data-action-error]"));

    failService = false;
    card.setConfig({ growbox: "Tent Alpha", language: "de" });
    await settle(card);
    assert.equal(root.querySelector("[data-action-error]"), null);
    assert.equal(wsCalls, 2);
  });
});

describe("KrautControlIrrigationCard prototype safety and watched-entity fallback reactivity", () => {
  test("handles prototype-colliding and CSS-special zone IDs safely across busy tracking, confirms, and focus", async () => {
    const notifications: string[] = [];
    const svc: { resolve: (() => void) | null } = { resolve: null };
    const { hass, serviceCalls, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
      callService: async () =>
        await new Promise<void>((res) => {
          svc.resolve = res;
        }),
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Proto Tent", language: "en" },
      hass,
    });
    const onNotif = (ev: Event): void => {
      notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    card.addEventListener("hass-notification", onNotif);

    try {
      const protoIds = ["__proto__", "constructor", "toString", "zone_1-a.b"] as const;
      pushEvent(
        makePayload({
          growbox: "Proto Tent",
          zones: protoIds.map((zoneId, idx) =>
            makeZone({
              zone_id: zoneId,
              name: idx === 0 ? "   " : `Bed ${idx}`,
              can_water_now: true,
              entities: {
                status: `sensor.z_${idx}_status`,
                water_now: `  button.z_${idx}_water  `,
              },
            }),
          ),
        }),
      );
      await settle(card);
      const root = card.shadowRoot!;

      // None of the prototype-named zones may be falsely disabled as busy on initial render
      for (const zoneId of protoIds) {
        const escaped = CSS.escape(zoneId);
        const btn = root.querySelector<HTMLButtonElement>(`[data-water-now="${escaped}"]`);
        assert.ok(btn, `expected water button for ${zoneId}`);
        assert.equal(btn.disabled, false);
      }

      // Open & confirm "__proto__" zone: verify Escape is blocked while busy, trimmed entity_id sent,
      // blank name falls back to zone_id in host-dispatched toast, and Object.prototype stays clean
      const protoBtn = root.querySelector<HTMLButtonElement>(
        `[data-water-now="${CSS.escape("__proto__")}"]`,
      )!;
      protoBtn.click();
      await settle(card);
      assert.ok(root.querySelector(`[data-confirm-water="${CSS.escape("__proto__")}"]`));

      const yesBtn = root.querySelector<HTMLButtonElement>(
        `[data-confirm-water-yes="${CSS.escape("__proto__")}"]`,
      )!;
      yesBtn.click();
      await settle(card);

      // Escape cannot dismiss while busy
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(card);
      assert.ok(root.querySelector(`[data-confirm-water="${CSS.escape("__proto__")}"]`));

      // Concurrent duplicate click while busy is ignored (single button.press call)
      await internals(card)._executeConfirmedAction(
        makeZone({ zone_id: "__proto__", entities: { water_now: "button.z_0_water" } }),
        "water_now",
      );
      assert.equal(serviceCalls.length, 1);
      assert.deepEqual(serviceCalls[0].serviceData, { entity_id: "button.z_0_water" });

      // Opening another zone ("constructor") while "__proto__" is busy allows Escape on "constructor"
      root
        .querySelector<HTMLButtonElement>(`[data-water-now="${CSS.escape("constructor")}"]`)
        ?.click();
      await settle(card);
      assert.ok(root.querySelector(`[data-confirm-water="${CSS.escape("constructor")}"]`));
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await settle(card);
      assert.equal(root.querySelector(`[data-confirm-water="${CSS.escape("constructor")}"]`), null);

      svc.resolve?.();
      await settle(card);
      assert.equal(notifications.length, 1);
      assert.ok(notifications[0].includes("__proto__"));
      assert.equal(internals(card)._busyActions.size, 0);
      assert.equal(Object.hasOwn(Object.prototype, "__proto__"), true);
      assert.equal(({} as Record<string, unknown>).water_now, undefined);

      // Escaped special characters in zone_id open, focus cancel, and cancel cleanly
      const specialEsc = CSS.escape("zone_1-a.b");
      root.querySelector<HTMLButtonElement>(`[data-water-now="${specialEsc}"]`)?.click();
      await settle(card);
      assert.equal(root.activeElement?.hasAttribute("data-confirm-cancel"), true);
      root.querySelector<HTMLButtonElement>("[data-confirm-cancel]")?.click();
      await settle(card);
      assert.equal(root.querySelector(`[data-confirm-water="${specialEsc}"]`), null);
    } finally {
      card.removeEventListener("hass-notification", onNotif);
    }
  });

  test("guards watched entity states against prototype keys and missing entities in fallback mode", async () => {
    let wsCalls = 0;
    const payload = makePayload({
      operating_mode_entity_id: "select.mode",
      phase_entity_id: "  ",
      zones: [
        makeZone({
          zone_id: "z_proto_watch",
          entities: {
            status: "toString",
            soil_moisture: "sensor.vwc",
            daily_runtime: null,
            lockout: undefined,
            nutrient_drift: "   ",
            actuator: "switch.pump",
            water_now: "button.w",
            reset_lockout: "button.r",
          },
          ec: {
            value: 1.5,
            min: 0.5,
            max: 2.5,
            unit: "mS/cm",
            status: "ok",
            entity_id: "constructor",
          },
          ph: null,
          water_temp: null,
        }),
        {
          ...makeZone({ zone_id: "z_missing_entities" }),
          entities: undefined as unknown as IrrigationZonePayload["entities"],
        },
      ],
    });

    const { hass } = createMockHass({
      states: {
        "select.mode": { state: "autopilot" },
        "sensor.vwc": { state: "45" },
        "switch.pump": { state: "off" },
      },
      callWS: () => {
        wsCalls += 1;
        return payload;
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Watch Tent", entity: "sensor.growbox_status" },
      hass,
    });
    assert.equal(wsCalls, 1);

    // Unrelated state change does not trigger fallback refresh
    card.hass = {
      ...hass,
      states: {
        ...hass.states,
        "sensor.unrelated": { state: "99" },
      },
    };
    await settle(card);
    assert.equal(wsCalls, 1);

    // Watched state change (including explicit undefined entity state) triggers fallback refresh and onWatchChange
    card.hass = {
      ...hass,
      states: {
        ...hass.states,
        "select.mode": { state: "advisor" },
        "sensor.vwc": undefined,
      },
    };
    await settle(card);
    assert.equal(wsCalls, 2);

    // Null states object in hass does not throw during watch-key evaluation
    card.hass = { ...hass, states: undefined };
    await settle(card);
    assert.ok(card.shadowRoot?.querySelector(".irr-zones"));
  });
});

describe("KrautControlIrrigationCard P0 fail-closed confirm reconciliation, execution, and alert banners", () => {
  test("cancels pending water_now confirms on every P0 blocker even if can_water_now lags as true", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Safety Tent", language: "en" },
      hass,
    });
    const root = card.shadowRoot!;

    const blockers: ReadonlyArray<{
      label: string;
      payload: IrrigationOverviewPayload;
    }> = [
      {
        label: "live leak",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, leak_detected: true })],
        }),
      },
      {
        label: "leak sensor unavailable boolean",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, leak_sensor_unavailable: true })],
        }),
      },
      {
        label: "leak sensor unavailable status",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, status: "leak_sensor_unavailable" })],
        }),
      },
      {
        label: "is_locked boolean",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, is_locked: true })],
        }),
      },
      {
        label: "unknown status locked_*",
        payload: makePayload({
          zones: [
            makeZone({ can_water_now: true, is_locked: false, status: "  locked_future_fault  " }),
          ],
        }),
      },
      {
        label: "is_pulsing",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, is_pulsing: true })],
        }),
      },
      {
        label: "reservoir empty",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, reservoir_empty: true })],
        }),
      },
      {
        label: "actuator unavailable",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, actuator_unavailable: true })],
        }),
      },
      {
        label: "actuator excluded",
        payload: makePayload({
          zones: [makeZone({ can_water_now: true, actuator_excluded: true })],
        }),
      },
      {
        label: "advisor mode",
        payload: makePayload({
          operating_mode: "advisor",
          zones: [makeZone({ can_water_now: true })],
        }),
      },
      {
        label: "missing water_now entity",
        payload: makePayload({
          zones: [
            makeZone({ can_water_now: true, entities: { status: "sensor.st", water_now: "  " } }),
          ],
        }),
      },
      {
        label: "vanished zone",
        payload: makePayload({
          zones: [makeZone({ zone_id: "zone_other" })],
        }),
      },
      {
        label: "not found payload",
        payload: { found: false, language: "en", zones: [] },
      },
    ];

    for (const item of blockers) {
      pushEvent(makePayload({ zones: [makeZone({ can_water_now: true })] }));
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-water-now="zone_1"]')?.click();
      await settle(card);
      assert.ok(
        root.querySelector('[data-confirm-water="zone_1"]'),
        `expected confirm open before ${item.label}`,
      );

      // Fault arrives -> reconciles and cancels pending confirm
      pushEvent(item.payload);
      await settle(card);
      assert.equal(
        root.querySelector('[data-confirm-water="zone_1"]'),
        null,
        `expected confirm closed on ${item.label}`,
      );

      // Fault clears -> confirm bar must NOT zombie-reopen
      pushEvent(makePayload({ zones: [makeZone({ can_water_now: true })] }));
      await settle(card);
      assert.equal(
        root.querySelector('[data-confirm-water="zone_1"]'),
        null,
        `confirm must not zombie-reopen after ${item.label}`,
      );
    }
  });

  test("cancels pending reset_lockout confirms on active safety faults even if can_reset_lockout lags as true", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Safety Tent", language: "en" },
      hass,
    });
    const root = card.shadowRoot!;

    const resettableZone = makeZone({
      is_locked: true,
      status: "locked_leak",
      lockout_reason: "water leak detected",
      can_water_now: false,
      can_reset_lockout: true,
    });

    const resetBlockers: ReadonlyArray<{
      label: string;
      payload: IrrigationOverviewPayload;
    }> = [
      {
        label: "live leak detected",
        payload: makePayload({
          zones: [{ ...resettableZone, leak_detected: true, can_reset_lockout: true }],
        }),
      },
      {
        label: "lockout_condition_active",
        payload: makePayload({
          zones: [{ ...resettableZone, lockout_condition_active: true, can_reset_lockout: true }],
        }),
      },
      {
        label: "locked_leak with offline leak sensor",
        payload: makePayload({
          zones: [{ ...resettableZone, leak_sensor_unavailable: true, can_reset_lockout: true }],
        }),
      },
      {
        label: "locked_empty_reservoir with empty reservoir",
        payload: makePayload({
          zones: [
            {
              ...resettableZone,
              status: "locked_empty_reservoir",
              reservoir_empty: true,
              can_reset_lockout: true,
            },
          ],
        }),
      },
      {
        label: "zone unlocked",
        payload: makePayload({
          zones: [makeZone({ is_locked: false, status: "idle", can_reset_lockout: true })],
        }),
      },
      {
        label: "missing reset_lockout entity",
        payload: makePayload({
          zones: [
            {
              ...resettableZone,
              entities: { ...resettableZone.entities, reset_lockout: "  " },
              can_reset_lockout: true,
            },
          ],
        }),
      },
    ];

    for (const item of resetBlockers) {
      pushEvent(makePayload({ zones: [resettableZone] }));
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-reset-lockout="zone_1"]')?.click();
      await settle(card);
      assert.ok(
        root.querySelector('[data-confirm-reset="zone_1"]'),
        `expected reset confirm open before ${item.label}`,
      );

      pushEvent(item.payload);
      await settle(card);
      assert.equal(
        root.querySelector('[data-confirm-reset="zone_1"]'),
        null,
        `expected reset confirm closed on ${item.label}`,
      );

      pushEvent(makePayload({ zones: [resettableZone] }));
      await settle(card);
      assert.equal(
        root.querySelector('[data-confirm-reset="zone_1"]'),
        null,
        `reset confirm must not zombie-reopen after ${item.label}`,
      );
    }
  });

  test("fails closed on programmatic _openConfirm and _executeConfirmedAction when detached, unfound, or unsafe", async () => {
    const { hass, serviceCalls, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Guard Tent", language: "en" },
      hass,
    });
    const api = internals(card);
    const addDocListenerSpy = vi.spyOn(document, "addEventListener");

    try {
      // No data yet
      api._openConfirm("zone_1", "water_now");
      await api._executeConfirmedAction(makeZone(), "water_now");
      assert.equal(serviceCalls.length, 0);

      // found: false
      pushEvent({ found: false, language: "en", zones: [] });
      await settle(card);
      api._openConfirm("zone_1", "water_now");
      await api._executeConfirmedAction(makeZone(), "water_now");
      assert.equal(serviceCalls.length, 0);

      // P0 leak blocks both open and execute even if stale zone object claims can_water_now: true
      pushEvent(
        makePayload({
          zones: [makeZone({ zone_id: "zone_1", can_water_now: true, leak_detected: true })],
        }),
      );
      await settle(card);
      api._openConfirm("zone_1", "water_now");
      api._openConfirm("missing_zone", "water_now");
      await api._executeConfirmedAction(
        makeZone({ zone_id: "zone_1", can_water_now: true }),
        "water_now",
      );
      await api._executeConfirmedAction(
        makeZone({ zone_id: "missing_zone", can_water_now: true }),
        "water_now",
      );
      assert.equal(serviceCalls.length, 0);

      // Valid zone while detached: _openConfirm does not leak document Escape listener and _executeConfirmedAction aborts
      pushEvent(makePayload({ zones: [makeZone({ zone_id: "zone_1", can_water_now: true })] }));
      await settle(card);
      addDocListenerSpy.mockClear();
      card.remove();
      api._openConfirm("zone_1", "water_now");
      assert.equal(
        addDocListenerSpy.mock.calls.filter(([type]) => type === "keydown").length,
        0,
        "detached card must not attach document keydown listener",
      );
      await api._executeConfirmedAction(
        makeZone({ zone_id: "zone_1", can_water_now: true }),
        "water_now",
      );
      assert.equal(serviceCalls.length, 0);
    } finally {
      addDocListenerSpy.mockRestore();
    }
  });

  test("handles unknown locked_* and status-only leak_sensor_unavailable fail-closed in card alerts", async () => {
    const { hass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
    });
    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Alert Tent", language: "en" },
      hass,
    });
    const root = card.shadowRoot!;

    // Unknown locked_* with is_locked: false fails closed as locked (no duplicate top leak-offline banner)
    pushEvent(
      makePayload({
        zones: [
          makeZone({
            is_locked: false,
            status: "  locked_future_safety  ",
            leak_sensor_unavailable: true,
          }),
        ],
      }),
    );
    await settle(card);
    assert.ok(root.querySelector('[data-lockout-banner="zone_1"]'));
    assert.equal(root.querySelector('[data-leak-offline="true"]'), null);

    // Status-only leak_sensor_unavailable (boolean false) still surfaces fail-safe role="alert" banner
    pushEvent(
      makePayload({
        zones: [
          makeZone({
            is_locked: false,
            status: "  leak_sensor_unavailable  ",
            leak_sensor_unavailable: false,
          }),
        ],
      }),
    );
    await settle(card);
    const banner = root.querySelector('[data-leak-offline="true"]');
    assert.ok(banner);
    assert.equal(banner.getAttribute("role"), "alert");
  });
});

describe("KrautControlIrrigationCard refresh errors, fallback refresh, hass lifecycle, timers, and a11y", () => {
  test("surfaces stale-data WS refresh errors with Retry in populated, empty-zones, and not-found states", async () => {
    let mode: "ok_zones" | "ok_empty" | "ok_not_found" | "fail" = "ok_zones";
    const { hass } = createMockHass({
      states: { "sensor.coco_drip_status": { state: "idle" } },
      callWS: () => {
        if (mode === "fail") throw new Error("bridge offline");
        if (mode === "ok_empty") return makePayload({ zones: [] });
        if (mode === "ok_not_found")
          return { found: false, language: "en", zones: [], empty_message: "   " };
        return makePayload({
          zones: [
            makeZone({ entities: { status: "sensor.coco_drip_status", water_now: "button.w" } }),
          ],
        });
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Refresh Tent" },
      hass,
    });
    const root = card.shadowRoot!;
    assert.equal(root.querySelector(".kc-error-box"), null);

    // Refresh fails while zones are populated -> error box renders inside .irr-card-alerts alongside stale zones
    mode = "fail";
    card.hass = { ...hass, states: { "sensor.coco_drip_status": { state: "pulsing" } } };
    await settle(card);
    assert.ok(root.querySelector(".irr-card-alerts .kc-error-box"));
    assert.ok(root.querySelector(".irr-zones"));

    // Retry recovers into empty zones
    mode = "ok_empty";
    root.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    await settle(card);
    assert.equal(root.querySelector(".kc-error-box"), null);
    assert.ok(root.querySelector(".kc-empty-state"));

    // Refresh fails while empty zones are shown -> error box renders above empty state
    mode = "fail";
    card.hass = { ...hass, language: "de", locale: { language: "de" } };
    await settle(card);
    assert.ok(root.querySelector(".irr-card-alerts .kc-error-box"));
    assert.ok(root.querySelector(".kc-empty-state"));

    // Recover to found: false with whitespace empty_message -> falls back to localized empty_growbox
    mode = "ok_not_found";
    root.querySelector<HTMLButtonElement>(".kc-retry-btn")?.click();
    await settle(card);
    assert.ok(root.querySelector(".kc-empty-state")?.textContent?.includes("Keine aktive"));

    // Refresh fails while found: false -> full card error box with Retry
    mode = "fail";
    card.hass = { ...hass, language: "en", locale: { language: "en" } };
    await settle(card);
    assert.ok(root.querySelector(".kc-error-box"));
  });

  test("triggers fallback refresh after service success and aborts post-toast refresh if detached mid-toast", async () => {
    let wsCalls = 0;
    const { hass } = createMockHass({
      callWS: () => {
        wsCalls += 1;
        return makePayload({
          zones: [makeZone({ zone_id: "z1", name: "Bed 1", can_water_now: true })],
        });
      },
      callService: async () => undefined,
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Fallback Tent", language: "en" },
      hass,
    });
    const root = card.shadowRoot!;
    assert.equal(wsCalls, 1);

    // Successful action in non-subscribed fallback mode calls refresh()
    root.querySelector<HTMLButtonElement>('[data-water-now="z1"]')?.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z1"]')?.click();
    await settle(card);
    assert.equal(wsCalls, 2);

    // Detaching synchronously during hass-notification skips both finally busy update and post-toast refresh
    const onNotif = (): void => {
      card.remove();
    };
    card.addEventListener("hass-notification", onNotif);
    try {
      root.querySelector<HTMLButtonElement>('[data-water-now="z1"]')?.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z1"]')?.click();
      await settle(card);
      assert.equal(wsCalls, 2);
      assert.equal(card.isConnected, false);
    } finally {
      card.removeEventListener("hass-notification", onNotif);
    }
  });

  test("resets timers, confirms, and in-flight state when hass clears and restores timers when hass returns", async () => {
    vi.useFakeTimers();
    const baseMs = Date.parse("2026-12-18T20:00:00Z");
    vi.setSystemTime(baseMs);

    let wsCalls = 0;
    const svc: { resolve: (() => void) | null } = { resolve: null };
    const notifications: string[] = [];
    const { hass } = createMockHass({
      callWS: () => {
        wsCalls += 1;
        return makePayload({
          server_now_utc: new Date(Date.now()).toISOString(),
          zones: [
            makeZone({
              zone_id: "z1",
              can_water_now: true,
              last_watered_iso: new Date(Date.now() - 300_000).toISOString(),
            }),
          ],
        });
      },
      callService: async () =>
        await new Promise<void>((res) => {
          svc.resolve = res;
        }),
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Hass Tent", language: "en" },
      settle: false,
    });
    const onNotif = (ev: Event): void => {
      notifications.push((ev as CustomEvent<{ message: string }>).detail.message);
    };
    card.addEventListener("hass-notification", onNotif);

    try {
      // Clearing hass before it was ever set is a safe no-op
      card.hass = undefined;
      assert.equal(card.hass, null);

      card.hass = hass;
      await settle(card);
      assert.equal(wsCalls, 1);

      // Start an in-flight service call, then clear hass -> suppresses toast and stops timers
      const root = card.shadowRoot!;
      root.querySelector<HTMLButtonElement>('[data-water-now="z1"]')?.click();
      await settle(card);
      root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z1"]')?.click();
      await settle(card);
      assert.equal(internals(card)._busyActions.size, 1);

      card.hass = undefined;
      await settle(card);
      assert.equal(internals(card)._busyActions.size, 0);
      assert.ok(root.querySelector(".kc-empty-state")?.textContent?.includes("Waiting"));

      svc.resolve?.();
      await settle(card);
      assert.equal(notifications.length, 0);

      // Re-attaching hass while cached data exists resumes timers and boundary checks cleanly
      card.hass = hass;
      await settle(card);
      assert.ok(root.querySelector('[data-zone-id="z1"]'));
    } finally {
      card.removeEventListener("hass-notification", onNotif);
    }
  });

  test("steps countdown timer through active pulse, 2s boundary grace window, boundary refresh, and idle cleanup", async () => {
    vi.useFakeTimers();
    const baseMs = Date.parse("2026-12-18T20:00:00Z");
    vi.setSystemTime(baseMs);

    let wsCalls = 0;
    let activePayload = makePayload({
      server_now_utc: new Date(baseMs).toISOString(),
      zones: [
        makeZone({
          zone_id: "z_pulse",
          status: "pulsing",
          is_pulsing: true,
          pulse_ends_at_iso: new Date(baseMs + 1500).toISOString(),
          last_watered_iso: null,
          can_water_now: false,
        }),
      ],
    });

    const { hass } = createMockHass({
      callWS: () => {
        wsCalls += 1;
        return activePayload;
      },
    });

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "Timer Tent", language: "en" },
      hass,
    });
    assert.equal(wsCalls, 1);

    // +1s: still live active (< 1.5s deadline)
    vi.advanceTimersByTime(1000);
    await settle(card);
    assert.equal(wsCalls, 1);

    // Tab returning to visible triggers onVisible tick immediately
    document.dispatchEvent(new Event("visibilitychange"));
    await settle(card);
    assert.equal(wsCalls, 1);

    // +1s (t=2s): past deadline (1.5s) but within 2s grace window (deadline + 2s = 3.5s) -> pendingBoundaryGrace keeps 1s tick
    vi.advanceTimersByTime(1000);
    await settle(card);
    assert.equal(wsCalls, 1);

    // +2s (t=4s): past deadline + 2s grace -> triggers boundary refresh and transitions to idle with no relative timestamp
    activePayload = makePayload({
      server_now_utc: new Date(baseMs + 4000).toISOString(),
      zones: [
        makeZone({
          zone_id: "z_pulse",
          status: "idle",
          is_pulsing: false,
          pulse_ends_at_iso: null,
          last_watered_iso: null,
        }),
      ],
    });
    vi.advanceTimersByTime(2000);
    await settle(card);
    assert.equal(wsCalls, 2);

    // Calling timer/boundary sync while detached stops safely
    card.remove();
    internals(card)._syncCountdownTimer();
    internals(card)._maybeBoundaryRefresh();
    assert.equal(wsCalls, 2);
  });

  test("renders accessible loading/waiting chrome and restores focus cleanly when dismissing orphan errors", async () => {
    const { hass: transportlessHass } = createMockHass();
    const stubHass: HomeAssistant = {
      ...transportlessHass,
      connection: undefined,
      callWS: undefined as unknown as HomeAssistant["callWS"],
    };

    const card = await mountCard(KrautControlIrrigationCard, {
      config: { growbox: "A11y Tent", language: "en" },
      hass: stubHass,
    });
    const root = card.shadowRoot!;
    // Transport-less hass shows waiting state rather than false "not found"
    assert.ok(root.querySelector(".kc-empty-state")?.textContent?.includes("Waiting"));

    // Pending WS load exposes role="status", aria-busy="true", and aria-hidden="true" on skeleton bars
    let resolveLoad!: (p: IrrigationOverviewPayload) => void;
    const { hass: loadingHass } = createMockHass({
      callWS: () =>
        new Promise<IrrigationOverviewPayload>((res) => {
          resolveLoad = res;
        }),
      callService: async () => {
        throw new Error("valve fault");
      },
    });
    card.hass = loadingHass;
    await settle(card);
    const loadingCard = root.querySelector("ha-card");
    assert.equal(loadingCard?.getAttribute("role"), "status");
    assert.equal(loadingCard?.getAttribute("aria-busy"), "true");
    assert.equal(root.querySelector(".kc-skeleton")?.getAttribute("aria-hidden"), "true");

    // Resolve with push-capable hass so we can test orphan error dismiss focus and stale focus guard
    resolveLoad(makePayload());
    await settle(card);

    const { hass: pushHass, pushEvent } = createMockHass<IrrigationOverviewPayload>({
      subscribe: "manual",
      callService: async () => {
        throw new Error("valve fault");
      },
    });
    card.hass = pushHass;
    await settle(card);

    pushEvent(
      makePayload({ zones: [makeZone({ zone_id: "z1", name: "Zone 1", can_water_now: true })] }),
    );
    await settle(card);

    // Trigger action error on z1, then replace zones with z2 -> orphan error appears
    root.querySelector<HTMLButtonElement>('[data-water-now="z1"]')?.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z1"]')?.click();
    await settle(card);

    pushEvent(
      makePayload({ zones: [makeZone({ zone_id: "z2", name: "Zone 2", can_water_now: true })] }),
    );
    await settle(card);
    const orphanDismiss = root.querySelector<HTMLButtonElement>(
      ".irr-orphan-error .kc-alert-dismiss",
    );
    assert.ok(orphanDismiss);

    // Dismissing orphan error moves focus to the first available zone control
    orphanDismiss.click();
    await settle(card);
    assert.equal(root.querySelector(".irr-orphan-error"), null);
    assert.equal(root.activeElement?.getAttribute("data-water-now"), "z2");

    // Stale focus guard: switching target before updateComplete resolves suppresses old zone focus restoration
    root.querySelector<HTMLButtonElement>('[data-water-now="z2"]')?.click();
    await settle(card);
    root.querySelector<HTMLButtonElement>('[data-confirm-water-yes="z2"]')?.click();
    await settle(card);
    const scopedDismiss = root.querySelector<HTMLButtonElement>(
      '[data-zone-id="z2"] .kc-alert-dismiss',
    );
    assert.ok(scopedDismiss);
    scopedDismiss.click();
    card.setConfig({ growbox: "Other Tent", language: "en" });
    await settle(card);
    assert.equal(root.querySelector("[data-action-error]"), null);
  });
});
