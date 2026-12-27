import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { describe, expectTypeOf, test } from "vitest";

import { WidgetDataController } from "../src/controllers/widget_data.ts";
import type {
  CustomCardRegistration,
  HassConnection,
  HassConnectionEvent,
  HassEntityState,
  HassUnsubscribeFunc,
  HassUser,
  HomeAssistant,
} from "../src/types.ts";

class StubControllerHost implements ReactiveControllerHost {
  updates = 0;
  readonly controllers: ReactiveController[] = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    const idx = this.controllers.indexOf(controller);
    if (idx >= 0) this.controllers.splice(idx, 1);
  }

  requestUpdate(): void {
    this.updates += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

describe("Home Assistant frontend type contracts", () => {
  test("HassConnection accepts real async HA unsubscribe handles, resubscribe options, and lifecycle listeners", async () => {
    interface RealHaConnectionShape {
      subscribeMessage<Result>(
        callback: (result: Result) => void,
        subscribeMessage: Record<string, unknown>,
        options?: { resubscribe?: boolean },
      ): Promise<() => Promise<void>>;
      addEventListener(
        eventType: "ready" | "disconnected" | "reconnect-error",
        callback: (conn: RealHaConnectionShape, eventData?: unknown) => void,
      ): void;
      removeEventListener(
        eventType: "ready" | "disconnected" | "reconnect-error",
        callback: (conn: RealHaConnectionShape, eventData?: unknown) => void,
      ): void;
    }

    expectTypeOf<RealHaConnectionShape>().toExtend<HassConnection>();
    expectTypeOf<() => void>().toExtend<HassUnsubscribeFunc>();
    expectTypeOf<() => Promise<void>>().toExtend<HassUnsubscribeFunc>();

    const listeners = new Map<HassConnectionEvent, Set<() => void>>();
    let unsubCount = 0;
    let subscribeAttempts = 0;

    const connection: HassConnection = {
      subscribeMessage: async (callback, _msg, _options) => {
        subscribeAttempts += 1;
        if (subscribeAttempts === 1) {
          throw new Error("reconnecting");
        }
        callback({ ok: true } as never);
        return async () => {
          unsubCount += 1;
        };
      },
      addEventListener: (eventType, callback) => {
        const bucket = listeners.get(eventType) ?? new Set<() => void>();
        bucket.add(callback);
        listeners.set(eventType, bucket);
      },
      removeEventListener: (eventType, callback) => {
        listeners.get(eventType)?.delete(callback);
      },
    };

    const hass: HomeAssistant = {
      locale: { language: "en" },
      connection,
      callWS: async () => ({ ok: false }) as never,
    };

    const host = new StubControllerHost();
    const controller = new WidgetDataController<{ ok: boolean }>(host, {
      subscribeType: "kraut_control/subscribe_test",
      fallbackType: "kraut_control/get_test",
      getParams: () => ({ growbox: "Tent 1" }),
      getWatchKey: () => "stable",
    });

    controller.setHass(hass);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(listeners.get("ready")?.size, 1);

    for (const listener of listeners.get("ready") ?? []) {
      listener();
    }
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(subscribeAttempts, 2);
    assert.equal(controller.isSubscribed, true);
    assert.deepEqual(controller.data, { ok: true });

    controller.hostDisconnected();
    await Promise.resolve();
    assert.equal(unsubCount, 1);
    assert.equal(listeners.get("ready")?.size ?? 0, 0);
  });

  test("HomeAssistant supports realistic entity states, 6-arg callService, and readonly snapshot guards", async () => {
    const stateObj: HassEntityState = {
      entity_id: "sensor.tent_status",
      state: "optimal",
      attributes: { is_lights_on: true },
      last_updated: "2026-12-27T12:00:00Z",
      last_changed: "2026-12-27T11:00:00Z",
    };

    const user: HassUser = {
      id: "user-1",
      name: "Grower",
      is_admin: true,
      is_owner: true,
    };

    const recordedArgs: unknown[][] = [];
    const hass: HomeAssistant = {
      language: "en",
      locale: { language: "en-US" },
      user,
      states: { "sensor.tent_status": stateObj },
      callWS: async <T = unknown>(_msg: Record<string, unknown>): Promise<T> => ({}) as T,
      callService: async (domain, service, serviceData, target, notifyOnError, returnResponse) => {
        recordedArgs.push([domain, service, serviceData, target, notifyOnError, returnResponse]);
        return { response: { ok: true } };
      },
      formatEntityState: (entity, overrideState) =>
        `${entity.entity_id ?? "unknown"}:${overrideState ?? entity.state}`,
    };

    assert.equal(hass.formatEntityState?.(stateObj), "sensor.tent_status:optimal");
    assert.equal(hass.formatEntityState?.(stateObj, "heating"), "sensor.tent_status:heating");
    await hass.callService?.(
      "kraut_control",
      "export_run_data",
      { format: "json" },
      { entity_id: "sensor.tent_status" },
      false,
      true,
    );
    assert.deepEqual(recordedArgs, [
      [
        "kraut_control",
        "export_run_data",
        { format: "json" },
        { entity_id: "sensor.tent_status" },
        false,
        true,
      ],
    ]);

    const card: CustomCardRegistration = {
      type: "kraut-control-status-card",
      name: "Status",
      description: "Controller status",
      preview: true,
      documentationURL: "https://example.invalid/docs",
    };
    assert.equal(card.type, "kraut-control-status-card");

    const checkImmutability = (
      s: HassEntityState,
      u: HassUser,
      h: HomeAssistant,
      c: CustomCardRegistration,
    ): void => {
      // @ts-expect-error HA entity state snapshots are readonly
      s.state = "mutated";
      if (s.attributes) {
        // @ts-expect-error HA entity attributes are readonly
        s.attributes.foo = "bar";
      }
      // @ts-expect-error HA user objects are readonly
      u.is_admin = false;
      if (h.states) {
        // @ts-expect-error HA state maps must not be mutated in place
        h.states["sensor.tent_status"] = s;
      }
      if (h.locale) {
        // @ts-expect-error HA locale objects are readonly
        h.locale.language = "de";
      }
      // @ts-expect-error Card registration entries are readonly
      c.type = "mutated";
    };
    assert.equal(typeof checkImmutability, "function");
  });

  test("ambient global declarations cover bundle version query and customCards without casts", () => {
    expectTypeOf<(typeof globalThis)["__kcBundleVersionQuery"]>().toEqualTypeOf<
      string | undefined
    >();
    const prevQuery = globalThis.__kcBundleVersionQuery;
    try {
      globalThis.__kcBundleVersionQuery = "?v=1.0.0";
      assert.equal(globalThis.__kcBundleVersionQuery, "?v=1.0.0");
    } finally {
      globalThis.__kcBundleVersionQuery = prevQuery;
    }

    expectTypeOf<Window["customCards"]>().toEqualTypeOf<CustomCardRegistration[] | undefined>();
  });
});
