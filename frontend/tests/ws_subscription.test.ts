import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { test } from "vitest";

import { KrautControlActuatorsCard } from "../src/cards/actuators-card.ts";
import { KrautControlJournalCard } from "../src/cards/journal-card.ts";
import { KrautControlLightCycleCard } from "../src/cards/light-cycle-card.ts";
import { KrautControlNavCard } from "../src/cards/nav-card.ts";
import { WsSubscriptionController } from "../src/controllers/ws_subscription.ts";
import type { HomeAssistant } from "../src/types.ts";
import { settle } from "./dom_helper.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public updateCount = 0;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }
  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((c) => c !== controller);
  }
  requestUpdate(): void {
    this.updateCount += 1;
  }
  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

test("WsSubscriptionController subscribes via subscribeMessage, pushes updates, and cleans up on disconnect", async () => {
  const host = new FakeHost();
  const received: Array<{ count: number }> = [];
  const sub = new WsSubscriptionController<{ count: number }>(host, {
    subscribeType: "kraut_control/subscribe_nav_summary",
    fallbackType: "kraut_control/nav_summary",
    onData: (p) => received.push(p),
  });

  let pushCb: ((ev: { count: number }) => void) | null = null;
  let subscribeCalls = 0;
  let unsubCalls = 0;
  let fallbackCalls = 0;

  const hass: HomeAssistant = {
    connection: {
      subscribeMessage: async (cb) => {
        subscribeCalls += 1;
        pushCb = cb as (ev: { count: number }) => void;
        pushCb({ count: 1 });
        return () => {
          unsubCalls += 1;
        };
      },
    },
    callWS: async () => {
      fallbackCalls += 1;
      return { count: 99 } as never;
    },
  };

  sub.sync(hass, "tent-1|en", { growbox: "Tent 1", language: "en" });
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(subscribeCalls, 1);
  assert.equal(fallbackCalls, 0);
  assert.equal(sub.isSubscribed, true);
  assert.deepEqual(received, [{ count: 1 }]);

  // Identical key + new hass reference does NOT re-subscribe
  sub.sync({ ...hass }, "tent-1|en", { growbox: "Tent 1", language: "en" });
  await Promise.resolve();
  assert.equal(subscribeCalls, 1);

  // Server push arrives immediately
  pushCb!({ count: 2 });
  assert.deepEqual(received, [{ count: 1 }, { count: 2 }]);

  // Key change re-subscribes and unsubscribes previous stream
  sub.sync(hass, "tent-1|de", { growbox: "Tent 1", language: "de" });
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 2);
  assert.equal(unsubCalls, 1);

  // Disconnect tears down cleanly and ignores late pushes
  sub.hostDisconnected();
  assert.equal(sub.isSubscribed, false);
  assert.equal(unsubCalls, 2);
  pushCb!({ count: 999 });
  assert.equal(received.length, 3);

  // Reconnect re-establishes subscription
  sub.hostConnected();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(subscribeCalls, 3);
  assert.equal(sub.isSubscribed, true);
});

test("WsSubscriptionController falls back to callWS when subscribeMessage is missing or rejects", async () => {
  const host = new FakeHost();
  const received: Array<{ v: string }> = [];
  const errors: unknown[] = [];
  const sub = new WsSubscriptionController<{ v: string }>(host, {
    subscribeType: "kraut_control/subscribe_journal",
    fallbackType: "kraut_control/journal",
    onData: (p) => received.push(p),
    onError: (e) => errors.push(e),
  });

  // 1) subscribeMessage rejects -> transparent fallback to callWS
  const hassReject: HomeAssistant = {
    connection: {
      subscribeMessage: async () => {
        throw new Error("unknown_command");
      },
    },
    callWS: async (msg) => {
      assert.equal(msg.type, "kraut_control/journal");
      return { v: "fallback-ok" } as never;
    },
  };
  sub.sync(hassReject, "k1", { growbox: "Main" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sub.isSubscribed, false);
  assert.deepEqual(received, [{ v: "fallback-ok" }]);

  // 2) Explicit refresh() triggers onError if callWS rejects
  const hassFail: HomeAssistant = {
    callWS: async () => {
      throw new Error("ws-down");
    },
  };
  sub.sync(hassFail, "k2", { growbox: "Main" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(errors.length, 1);
  await sub.refresh();
  assert.equal(errors.length, 2);
});

test("Reactive cards activate push subscriptions when hass.connection.subscribeMessage is present", async () => {
  const subscribedTypes: string[] = [];
  const unsubCount = { value: 0 };

  const hass: HomeAssistant = {
    language: "en",
    connection: {
      subscribeMessage: async (cb, msg) => {
        const emit = cb as (payload: Record<string, unknown>) => void;
        const t = String(msg.type);
        subscribedTypes.push(t);
        if (t === "kraut_control/subscribe_nav_summary") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            journal_count: 3,
            snapshot_count: 5,
          });
        } else if (t === "kraut_control/subscribe_actuator_overview") {
          emit({ found: true, language: "en", growbox: "Tent 1", devices: [] });
        } else if (t === "kraut_control/subscribe_light_cycle") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            mode: "normal",
            hours_on: 18,
            hours_off: 6,
          });
        } else if (t === "kraut_control/subscribe_journal") {
          emit({
            found: true,
            language: "en",
            growbox: "Tent 1",
            runs: [],
            snapshots: [],
            timeline: [],
          });
        }
        return () => {
          unsubCount.value += 1;
        };
      },
    },
    callWS: async () => ({ found: false, language: "en" }) as never,
  };

  const nav = new KrautControlNavCard();
  nav.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(nav);
  nav.hass = hass;

  const act = new KrautControlActuatorsCard();
  act.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(act);
  act.hass = hass;

  const lc = new KrautControlLightCycleCard();
  lc.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(lc);
  lc.hass = hass;

  const jr = new KrautControlJournalCard();
  jr.setConfig({ growbox: "Tent 1" });
  document.body.appendChild(jr);
  jr.hass = hass;

  await settle(jr);

  assert.ok(subscribedTypes.includes("kraut_control/subscribe_nav_summary"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_actuator_overview"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_light_cycle"));
  assert.ok(subscribedTypes.includes("kraut_control/subscribe_journal"));

  nav.remove();
  act.remove();
  lc.remove();
  jr.remove();
  assert.equal(unsubCount.value, 4);
});
