/**
 * Unit tests for FieldGuideHydrationController: offline fallback singleton
 * preservation, config/WS payload sanitization, prototype safety, stale-request
 * and disconnect/reconnect races, connection recovery, and live signature diffing.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";
import { describe, expect, it } from "vitest";

import { FALLBACK_PHASES, FALLBACK_SUBSTRATES } from "../src/cards/field_guide/fallbacks.ts";
import {
  type FieldGuideHydrationCallbacks,
  FieldGuideHydrationController,
} from "../src/cards/field_guide/hydration_controller.ts";
import type {
  FieldGuideConfig,
  HassConnection,
  HassConnectionEvent,
  HomeAssistant,
  PhaseReference,
  SubstrateReference,
  TentContext,
} from "../src/types.ts";
import { createMockHass } from "./dom_helper.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public updates = 0;

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(): void {}

  requestUpdate(): void {
    this.updates += 1;
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeConnection implements HassConnection {
  public readonly listeners = new Map<HassConnectionEvent, Set<() => void>>();
  public addCalls = 0;
  public removeCalls = 0;

  addEventListener(eventType: HassConnectionEvent, callback: () => void): void {
    this.addCalls += 1;
    let bucket = this.listeners.get(eventType);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(eventType, bucket);
    }
    bucket.add(callback);
  }

  removeEventListener(eventType: HassConnectionEvent, callback: () => void): void {
    this.removeCalls += 1;
    this.listeners.get(eventType)?.delete(callback);
  }

  emit(eventType: HassConnectionEvent): void {
    for (const cb of [...(this.listeners.get(eventType) ?? [])]) {
      cb();
    }
  }

  listenerCount(eventType: HassConnectionEvent): number {
    return this.listeners.get(eventType)?.size ?? 0;
  }
}

function createController(overrides: Partial<FieldGuideHydrationCallbacks> = {}) {
  const host = new FakeHost();
  const events: string[] = [];
  const appliedConfigs: Array<{ config: FieldGuideConfig; raw: FieldGuideConfig }> = [];
  const langCalls: string[] = [];
  let langChangeResult = false;

  const ctrl = new FieldGuideHydrationController(host, {
    onScopeChanged: () => {
      events.push("scope");
      overrides.onScopeChanged?.();
    },
    onConfigApplied: (config, rawConfig) => {
      events.push("config");
      appliedConfigs.push({ config, raw: rawConfig });
      overrides.onConfigApplied?.(config, rawConfig);
    },
    onLanguageChanged: (lang) => {
      events.push(`lang:${lang}`);
      langCalls.push(lang);
      return overrides.onLanguageChanged ? overrides.onLanguageChanged(lang) : langChangeResult;
    },
    onLiveChanged: () => {
      events.push("live");
      overrides.onLiveChanged?.();
    },
  });

  return {
    host,
    ctrl,
    events,
    appliedConfigs,
    langCalls,
    setLangChangeResult: (val: boolean) => {
      langChangeResult = val;
    },
  };
}

function makeSampleTent(overrides: Partial<TentContext> = {}): TentContext {
  return {
    entry_id: "entry_1",
    name: "Flower Tent",
    phase: "early_flower",
    genetics: "photoperiod",
    entities: {
      status: "sensor.tent_status",
      phase: "sensor.tent_phase",
      temp: "sensor.tent_temp",
      rh: "sensor.tent_rh",
    },
    ...overrides,
  };
}

describe("FieldGuideHydrationController fallback singletons and config sanitization", () => {
  it("preserves deeply frozen offline fallback singletons without mutating them", () => {
    const { host, ctrl } = createController();
    expect(host.controllers).toContain(ctrl);
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);
    expect(ctrl.tentContexts()).toEqual([]);
    expect(Object.isFrozen(ctrl.tentContexts())).toBe(true);
    expect(ctrl.disconnected).toBe(false);
    expect(ctrl.isHydrating).toBe(false);
    expect(ctrl.hass).toBeNull();
    expect(ctrl.liveTick).toBe(0);

    // Passing the frozen fallback singletons directly preserves identity and never mutates them.
    ctrl.setConfig({
      phases: FALLBACK_PHASES as unknown as PhaseReference[],
      substrates: FALLBACK_SUBSTRATES as unknown as SubstrateReference[],
    });
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);
    expect(Object.isFrozen(FALLBACK_PHASES)).toBe(true);
    expect(Object.isFrozen(FALLBACK_SUBSTRATES)).toBe(true);
    expect(Object.getPrototypeOf(FALLBACK_PHASES[0].names)).toBeNull();
    expect(Object.getPrototypeOf(FALLBACK_SUBSTRATES[0].i18n)).toBeNull();
  });

  it("validates needsConfigHydration across malformed, empty, and populated inputs", () => {
    const { ctrl } = createController();
    expect(ctrl.needsConfigHydration(null as unknown as FieldGuideConfig)).toBe(true);
    expect(ctrl.needsConfigHydration(undefined as unknown as FieldGuideConfig)).toBe(true);
    expect(ctrl.needsConfigHydration("bad" as unknown as FieldGuideConfig)).toBe(true);
    expect(ctrl.needsConfigHydration([] as unknown as FieldGuideConfig)).toBe(true);
    expect(ctrl.needsConfigHydration({})).toBe(true);
    expect(
      ctrl.needsConfigHydration({
        tent_contexts: [null, 42, "bad"] as unknown as TentContext[],
        phases: [null, {}, { phase: "   " }] as unknown as PhaseReference[],
      }),
    ).toBe(true);
    expect(ctrl.needsConfigHydration({ tent_contexts: [makeSampleTent()] })).toBe(false);
    expect(
      ctrl.needsConfigHydration({
        phases: FALLBACK_PHASES as unknown as PhaseReference[],
      }),
    ).toBe(false);
  });

  it("sanitizes unsafe prototype keys, invalid array fields, and snapshots rawConfig against external mutation", () => {
    const { ctrl } = createController();
    const rawFromJson = JSON.parse(
      JSON.stringify({
        growbox: "Tent Alpha",
        language: "   ",
        docs_base_url: null,
        hardware_recipes_url: undefined,
        tent_contexts: [null, 123, { entry_id: "t1", name: "Tent Alpha" }],
        phases: [null, { phase: "" }, { phase: "early_veg", photoperiod_h: 18 }],
        substrates: [null, { substrate: "  " }, { substrate: "living_soil" }],
        setup_advisor: [null, { growbox: "Tent Alpha" }],
        active_entries: "not-an-array",
        available_locales: ["en", "", 42, "de"],
        live_telemetry: ["invalid-array"],
      }),
    ) as Record<string, unknown>;
    Object.defineProperty(rawFromJson, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(rawFromJson, "constructor", {
      value: "evil",
      enumerable: true,
      configurable: true,
    });
    rawFromJson.prototype = "evil";

    ctrl.setConfig(rawFromJson as unknown as FieldGuideConfig);

    // External mutation after setConfig must not leak into rawConfig or config.
    rawFromJson.growbox = "Mutated Externally";

    expect(ctrl.rawConfig.growbox).toBe("Tent Alpha");
    expect(ctrl.config.growbox).toBe("Tent Alpha");
    expect(Object.hasOwn(ctrl.config, "__proto__")).toBe(false);
    expect(Object.hasOwn(ctrl.config, "constructor")).toBe(false);
    expect(Object.hasOwn(ctrl.config, "prototype")).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(ctrl.config.language).toBeUndefined();
    expect(ctrl.config.docs_base_url).toBeUndefined();
    expect(ctrl.tentContexts()).toHaveLength(1);
    expect(ctrl.phases()).toHaveLength(1);
    expect(ctrl.substrates()).toHaveLength(1);
    expect(ctrl.config.setup_advisor).toHaveLength(1);
    expect(ctrl.config.active_entries).toBeUndefined();
    expect(ctrl.config.available_locales).toEqual(["en", "de"]);
    expect(ctrl.config.live_telemetry).toBeUndefined();

    // Non-array phases/substrates/tent_contexts/available_locales and empty invalid arrays fall back cleanly.
    ctrl.setConfig({
      tent_contexts: "bad" as unknown as TentContext[],
      phases: [null, { phase: "" }] as unknown as PhaseReference[],
      substrates: "bad" as unknown as SubstrateReference[],
      setup_advisor: [],
      available_locales: ["   ", 99] as unknown as string[],
      live_telemetry: { air_temp_c: 24 },
    });
    expect(ctrl.tentContexts()).toEqual([]);
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);
    expect(ctrl.config.setup_advisor).toEqual([]);
    expect(ctrl.config.available_locales).toBeUndefined();
    expect(ctrl.config.live_telemetry).toEqual({ air_temp_c: 24 });

    // Non-object setConfig input resets safely to empty config.
    ctrl.setConfig(null as unknown as FieldGuideConfig);
    expect(ctrl.config).toEqual({});
    expect(ctrl.rawConfig).toEqual({});
  });

  it("handles null-prototype config objects and calls onScopeChanged after assigning rawConfig", () => {
    let seenGrowboxInScopeCb: string | undefined;
    const { ctrl, events } = createController({
      onScopeChanged: () => {
        seenGrowboxInScopeCb = ctrl.rawConfig.growbox;
      },
    });

    const nullProtoCfg = Object.create(null) as Record<string, unknown>;
    nullProtoCfg.growbox = "  Box Null  ";
    nullProtoCfg.phases = FALLBACK_PHASES;
    ctrl.setConfig(nullProtoCfg as FieldGuideConfig);

    expect(seenGrowboxInScopeCb).toBe("  Box Null  ");
    expect(events).toEqual(["scope", "config"]);
  });
});

describe("FieldGuideHydrationController WS hydration, payload validation, and merging", () => {
  it("hydrates cleanly, trims WS params, clears isHydrating before onConfigApplied, and merges YAML overrides", async () => {
    const wsMsgs: Array<Record<string, unknown>> = [];
    const hydratingStatesAtApply: boolean[] = [];
    const deferred = makeDeferred<FieldGuideConfig>();

    const { host, ctrl } = createController({
      onConfigApplied: () => {
        hydratingStatesAtApply.push(ctrl.isHydrating);
      },
    });

    // Whitespace-only YAML language falls back to hass.locale.language; empty arrays do not block hydration.
    ctrl.setConfig({
      type: "custom:kraut-control-field-guide-card",
      growbox: "  Flower Tent  ",
      language: "   ",
      initial_tab: "calculators",
      tent_contexts: [],
      phases: [],
      substrates: [],
      setup_advisor: [],
    });
    expect(host.updates).toBe(1);

    const hass: HomeAssistant = {
      locale: { language: "  de-DE  " },
      language: "en",
      states: {
        "sensor.tent_status": { state: "optimal", attributes: { is_lights_on: true } },
        "sensor.tent_temp": { state: "24.5", attributes: {} },
      },
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return (await deferred.promise) as T;
      },
    };

    ctrl.setHass(hass);
    expect(ctrl.isHydrating).toBe(true);
    // Starting hydration and syncing initial live sig emits only a single requestUpdate.
    expect(host.updates).toBe(2);
    expect(wsMsgs).toEqual([
      {
        type: "kraut_control/field_guide_config",
        language: "de-DE",
        growbox: "Flower Tent",
      },
    ]);

    const nullProtoPayload = Object.create(null) as Record<string, unknown>;
    nullProtoPayload.language = "de";
    nullProtoPayload.locale_base_url = "/static/fg";
    nullProtoPayload.settings_view_path = "/kraut/settings";
    nullProtoPayload.tent_contexts = [makeSampleTent()];
    nullProtoPayload.phases = [FALLBACK_PHASES[0]];
    nullProtoPayload.substrates = [FALLBACK_SUBSTRATES[0]];
    nullProtoPayload.setup_advisor = [{ growbox: "Flower Tent" }];

    deferred.resolve(nullProtoPayload as FieldGuideConfig);
    await Promise.resolve();
    await Promise.resolve();

    expect(ctrl.isHydrating).toBe(false);
    // Exactly one requestUpdate on hydration completion (no duplicate finally update).
    expect(host.updates).toBe(3);
    // onConfigApplied saw isHydrating === false once hydration completed.
    expect(hydratingStatesAtApply).toEqual([false, false]);
    // Hydrated defaults filled in, while explicit YAML fields (initial_tab, setup_advisor: []) won.
    expect(ctrl.config.language).toBe("de");
    expect(ctrl.config.locale_base_url).toBe("/static/fg");
    expect(ctrl.config.settings_view_path).toBe("/kraut/settings");
    expect(ctrl.config.initial_tab).toBe("calculators");
    expect(ctrl.config.setup_advisor).toEqual([]);
    expect(ctrl.tentContexts()).toHaveLength(1);
    expect(ctrl.phases()).toHaveLength(1);
    expect(ctrl.substrates()).toHaveLength(1);

    // Subsequent unrelated hass tick must NOT trigger a redundant re-render because _lastLiveSig was refreshed.
    const updatesAfterHydrate = host.updates;
    ctrl.setHass({
      ...hass,
      states: {
        ...hass.states,
        "sensor.unrelated_clock": { state: "12:00", attributes: {} },
      },
    });
    expect(host.updates).toBe(updatesAfterHydrate);

    // Display-only setConfig edit with same trimmed scope and language preserves hydrated payload without WS call.
    ctrl.setConfig({
      type: "custom:kraut-control-field-guide-card",
      growbox: "Flower Tent",
      initial_tab: "targets",
    });
    expect(wsMsgs).toHaveLength(1);
    expect(ctrl.config.initial_tab).toBe("targets");
    expect(ctrl.tentContexts()).toHaveLength(1);
    expect(ctrl.config.setup_advisor).toEqual([{ growbox: "Flower Tent" }]);
    expect(host.updates).toBe(updatesAfterHydrate + 1);

    // Changing YAML language forces fresh re-hydration with single requestUpdate on setConfig.
    const updatesBeforeLangEdit = host.updates;
    ctrl.setConfig({
      type: "custom:kraut-control-field-guide-card",
      growbox: "Flower Tent",
      language: "en",
    });
    expect(wsMsgs).toHaveLength(2);
    expect(wsMsgs[1]).toEqual({
      type: "kraut_control/field_guide_config",
      language: "en",
      growbox: "Flower Tent",
    });
    expect(host.updates).toBe(updatesBeforeLangEdit + 1);
  });

  it("omits language and growbox when absent and accepts valid empty object WS responses", async () => {
    const wsMsgs: Array<Record<string, unknown>> = [];
    const { ctrl } = createController();
    ctrl.setHass({
      states: {},
      callWS: async <T = unknown>(msg: Record<string, unknown>): Promise<T> => {
        wsMsgs.push(msg);
        return {} as T;
      },
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(wsMsgs).toEqual([{ type: "kraut_control/field_guide_config" }]);
    expect(ctrl.isHydrating).toBe(false);
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);

    // Already hydrated -> direct hydrateFromBackend() is a no-op.
    await ctrl.hydrateFromBackend();
    expect(wsMsgs).toHaveLength(1);
  });

  it("treats null, primitive, and array WS payloads as failed hydration with clean offline fallback and retryability", async () => {
    const malformedPayloads: unknown[] = [null, undefined, "oops", 42, true, []];

    for (const badPayload of malformedPayloads) {
      let calls = 0;
      const { host, ctrl } = createController();
      const hass: HomeAssistant = {
        language: "en",
        states: {},
        callWS: async <T = unknown>(): Promise<T> => {
          calls += 1;
          if (calls === 1) return badPayload as T;
          return { tent_contexts: [makeSampleTent()] } as T;
        },
      };

      ctrl.setHass(hass);
      await Promise.resolve();
      await Promise.resolve();

      expect(calls).toBe(1);
      expect(ctrl.isHydrating).toBe(false);
      expect(ctrl.phases()).toBe(FALLBACK_PHASES);
      expect(ctrl.substrates()).toBe(FALLBACK_SUBSTRATES);
      expect(ctrl.tentContexts()).toEqual([]);

      // Failure latch blocks spam retries on subsequent hass ticks.
      const updatesBeforeTick = host.updates;
      ctrl.setHass({ ...hass, states: { "sensor.other": { state: "1" } } });
      expect(calls).toBe(1);
      expect(host.updates).toBe(updatesBeforeTick);

      // Explicit retry via hydrateFromBackend() recovers cleanly because malformed response did not set _hydrated.
      await ctrl.hydrateFromBackend();
      expect(calls).toBe(2);
      expect(ctrl.tentContexts()).toHaveLength(1);
    }
  });

  it("catches synchronous callWS throws cleanly and skips hydration when callWS is unavailable", async () => {
    const { host, ctrl } = createController();
    // Missing callWS: hydrateFromBackend is a safe no-op without setting failure latch.
    ctrl.setHass({ states: {} } as unknown as HomeAssistant);
    expect(ctrl.isHydrating).toBe(false);

    // Providing a synchronously throwing callWS triggers clean failure handling.
    let attempts = 0;
    const syncThrowHass: HomeAssistant = {
      states: {},
      callWS: () => {
        attempts += 1;
        throw new Error("sync transport crash");
      },
    };
    const updatesBefore = host.updates;
    ctrl.setHass(syncThrowHass);
    await Promise.resolve();
    expect(attempts).toBe(1);
    expect(ctrl.isHydrating).toBe(false);
    expect(ctrl.phases()).toBe(FALLBACK_PHASES);
    expect(host.updates).toBeGreaterThan(updatesBefore);
  });
});

describe("FieldGuideHydrationController races, disconnect/reconnect lifecycle, and connection recovery", () => {
  it("guards disconnect/reconnect lifecycle, defers updates while detached, and drops stale WS settlements", async () => {
    const d1 = makeDeferred<FieldGuideConfig>();
    const d2 = makeDeferred<FieldGuideConfig>();
    let wsCalls = 0;
    const { host, ctrl, events } = createController();

    const conn = new FakeConnection();
    const hass: HomeAssistant = {
      connection: conn,
      locale: { language: "en" },
      states: { "sensor.tent_temp": { state: "20.0", attributes: {} } },
      callWS: async <T = unknown>(): Promise<T> => {
        wsCalls += 1;
        return (await (wsCalls === 1 ? d1.promise : d2.promise)) as T;
      },
    };

    ctrl.setHass(hass);
    expect(wsCalls).toBe(1);
    expect(ctrl.isHydrating).toBe(true);
    expect(conn.listenerCount("ready")).toBe(1);

    // Disconnect mid-flight cancels hydration and detaches connection listener.
    ctrl.hostDisconnected();
    expect(ctrl.disconnected).toBe(true);
    expect(ctrl.isHydrating).toBe(false);
    expect(conn.listenerCount("ready")).toBe(0);

    // Direct hydrateFromBackend while disconnected is a strict no-op.
    const updatesWhileDisconnected = host.updates;
    await ctrl.hydrateFromBackend();
    expect(wsCalls).toBe(1);
    expect(host.updates).toBe(updatesWhileDisconnected);

    // Late resolution of pre-disconnect request is completely ignored.
    d1.resolve({ tent_contexts: [makeSampleTent({ name: "Stale" })] });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.tentContexts()).toEqual([]);
    expect(host.updates).toBe(updatesWhileDisconnected);

    // setHass while disconnected stores latest hass without firing callbacks, WS calls, or requestUpdate.
    const eventsBeforeDetachedHass = events.length;
    ctrl.setHass({
      ...hass,
      locale: { language: "de" },
      states: { "sensor.tent_temp": { state: "25.0", attributes: {} } },
    });
    expect(wsCalls).toBe(1);
    expect(events).toHaveLength(eventsBeforeDetachedHass);
    expect(host.updates).toBe(updatesWhileDisconnected);
    expect(conn.listenerCount("ready")).toBe(0);

    // setConfig while disconnected updates config/callbacks without starting WS hydration or requestUpdate.
    ctrl.setConfig({ growbox: "Box Detached" });
    expect(wsCalls).toBe(1);
    expect(host.updates).toBe(updatesWhileDisconnected);

    // Reconnect re-attaches listener, starts hydration #2, and syncs hass live state cleanly.
    ctrl.hostConnected();
    expect(ctrl.disconnected).toBe(false);
    expect(conn.listenerCount("ready")).toBe(1);
    expect(wsCalls).toBe(2);
    expect(ctrl.isHydrating).toBe(true);
    expect(host.updates).toBe(updatesWhileDisconnected + 1);

    // Disconnect + reject #2 -> stale rejection must also be ignored with zero updates.
    const updatesBeforeDisconnect2 = host.updates;
    ctrl.hostDisconnected();
    d2.reject(new Error("late disconnect failure"));
    await Promise.resolve();
    await Promise.resolve();
    expect(host.updates).toBe(updatesBeforeDisconnect2);
  });

  it("flushes deferred updates on hostConnected for both null-hass and already-hydrated configs without redundant churn", () => {
    const { host, ctrl } = createController();

    // Clean initial hostConnected with no hass and no dirty state is a no-op.
    ctrl.hostConnected();
    expect(host.updates).toBe(0);

    // Disconnect, edit config while hass is null, then reconnect -> exactly one update.
    ctrl.hostDisconnected();
    ctrl.setConfig({
      phases: FALLBACK_PHASES as unknown as PhaseReference[],
      initial_tab: "setup",
    });
    expect(host.updates).toBe(0);
    ctrl.hostConnected();
    expect(host.updates).toBe(1);

    // Hydrated with hass: disconnect -> no changes -> reconnect emits zero extra updates.
    const tent = makeSampleTent();
    ctrl.setConfig({ tent_contexts: [tent] });
    const hass: HomeAssistant = {
      states: { "sensor.tent_temp": { state: "21.0", attributes: {} } },
      callWS: async <T = unknown>() => ({}) as T,
    };
    ctrl.setHass(hass);
    const updatesAfterHass = host.updates;
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesAfterHass);

    // Hydrated with hass: disconnect -> setConfig (same live sig) -> reconnect flushes dirty update once.
    ctrl.hostDisconnected();
    ctrl.setConfig({ tent_contexts: [tent], initial_tab: "targets" });
    expect(host.updates).toBe(updatesAfterHass);
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesAfterHass + 1);

    // Hydrated with hass: disconnect -> live state changes -> reconnect syncs live tick once.
    const updatesBeforeLiveDiff = host.updates;
    const tickBeforeLiveDiff = ctrl.liveTick;
    ctrl.hostDisconnected();
    ctrl.setHass({
      ...hass,
      states: { "sensor.tent_temp": { state: "26.5", attributes: {} } },
    });
    expect(host.updates).toBe(updatesBeforeLiveDiff);
    ctrl.hostConnected();
    expect(ctrl.liveTick).toBe(tickBeforeLiveDiff + 1);
    expect(host.updates).toBe(updatesBeforeLiveDiff + 1);
  });

  it("does not cancel an already-in-flight hydration when hostConnected runs after pre-mount setHass", async () => {
    const deferred = makeDeferred<FieldGuideConfig>();
    let wsCalls = 0;
    const { ctrl } = createController();
    const hass: HomeAssistant = {
      states: {},
      callWS: async <T = unknown>() => {
        wsCalls += 1;
        return (await deferred.promise) as T;
      },
    };

    ctrl.setHass(hass);
    expect(wsCalls).toBe(1);
    expect(ctrl.isHydrating).toBe(true);

    ctrl.hostConnected();
    expect(wsCalls).toBe(1);
    expect(ctrl.isHydrating).toBe(true);

    deferred.resolve({ tent_contexts: [makeSampleTent()] });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.tentContexts()).toHaveLength(1);
  });

  it("recovers from WS errors and hung requests on new hass.connection or connection ready event", async () => {
    const d1 = makeDeferred<FieldGuideConfig>();
    const d2 = makeDeferred<FieldGuideConfig>();
    const d3 = makeDeferred<FieldGuideConfig>();
    const d4 = makeDeferred<FieldGuideConfig>();
    let attempt = 0;

    const { host, ctrl } = createController();
    const conn1 = new FakeConnection();
    const conn2 = new FakeConnection();
    const connNoEvents: HassConnection = {};

    const makeHass = (connection?: HassConnection): HomeAssistant =>
      createMockHass({
        connection,
        states: {},
        callWS: () => {
          attempt += 1;
          if (attempt === 1) return d1.promise;
          if (attempt === 2) return d2.promise;
          if (attempt === 3) return d3.promise;
          return d4.promise;
        },
      }).hass;

    // Attempt #1 fails on conn1.
    ctrl.setHass(makeHass(conn1));
    expect(attempt).toBe(1);
    expect(conn1.listenerCount("ready")).toBe(1);
    d1.reject(new Error("ws down"));
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.isHydrating).toBe(false);

    // Same conn1 on next hass tick does NOT retry.
    ctrl.setHass(makeHass(conn1));
    expect(attempt).toBe(1);

    // New conn2 clears failure latch, moves listener to conn2, and starts attempt #2.
    ctrl.setHass(makeHass(conn2));
    expect(attempt).toBe(2);
    expect(conn1.listenerCount("ready")).toBe(0);
    expect(conn2.listenerCount("ready")).toBe(1);
    expect(ctrl.isHydrating).toBe(true);

    // Same conn2 while #2 is in-flight does NOT supersede #2.
    ctrl.setHass(makeHass(conn2));
    expect(attempt).toBe(2);

    // conn2 fires "ready" while #2 is hung -> supersedes with attempt #3 without duplicate requestUpdate.
    const updatesBeforeReady = host.updates;
    conn2.emit("ready");
    expect(attempt).toBe(3);
    expect(ctrl.isHydrating).toBe(true);
    expect(host.updates).toBe(updatesBeforeReady);

    // Settling stale hung #2 is ignored.
    d2.resolve({ tent_contexts: [makeSampleTent({ name: "Hung Stale" })] });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.tentContexts()).toEqual([]);
    expect(ctrl.isHydrating).toBe(true);

    // Swapping to a new connection (even without event methods) while #3 is hung supersedes with attempt #4.
    ctrl.setHass(makeHass(connNoEvents));
    expect(attempt).toBe(4);
    expect(conn2.listenerCount("ready")).toBe(0);

    // Resolving #4 hydrates cleanly; later ready on reattached conn2 is ignored because already hydrated.
    d4.resolve({ tent_contexts: [makeSampleTent({ name: "Recovered Tent" })] });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.tentContexts().map((t) => t.name)).toEqual(["Recovered Tent"]);

    ctrl.setHass(makeHass(conn2));
    conn2.emit("ready");
    expect(attempt).toBe(4);

    // Dropping connection to undefined detaches ready listener cleanly.
    ctrl.setHass(makeHass(undefined));
    expect(conn2.listenerCount("ready")).toBe(0);
  });

  it("handles setHass(null/undefined) across idle, hydrating, and disconnected states", async () => {
    const { host, ctrl, events } = createController();

    // Calling setHass(null/undefined) before any hass was ever set is a clean no-op.
    ctrl.setHass(null);
    ctrl.setHass(undefined);
    expect(host.updates).toBe(0);
    expect(events).toEqual([]);

    // Active hydration cancelled by setHass(null): clears isHydrating, detaches listener, requests update.
    const pending = makeDeferred<FieldGuideConfig>();
    const conn = new FakeConnection();
    let calls = 0;
    const hass: HomeAssistant = {
      connection: conn,
      states: {},
      callWS: async <T = unknown>() => {
        calls += 1;
        if (calls === 1) return (await pending.promise) as T;
        return { tent_contexts: [makeSampleTent()] } as T;
      },
    };
    ctrl.setHass(hass);
    expect(ctrl.isHydrating).toBe(true);
    expect(conn.listenerCount("ready")).toBe(1);

    const updatesBeforeNull = host.updates;
    const ticksBeforeNull = ctrl.liveTick;
    ctrl.setHass(null);
    expect(ctrl.hass).toBeNull();
    expect(ctrl.isHydrating).toBe(false);
    expect(conn.listenerCount("ready")).toBe(0);
    expect(ctrl.liveTick).toBe(ticksBeforeNull + 1);
    expect(host.updates).toBe(updatesBeforeNull + 1);
    expect(events.at(-1)).toBe("live");

    // Late resolution of cancelled call is ignored.
    pending.resolve({ tent_contexts: [makeSampleTent({ name: "Cancelled" })] });
    await Promise.resolve();
    await Promise.resolve();
    expect(ctrl.tentContexts()).toEqual([]);

    // Setting hass again after null recovers and hydrates cleanly.
    ctrl.setHass(hass);
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toBe(2);
    expect(ctrl.tentContexts()).toHaveLength(1);

    // Calling setHass(null) while disconnected defers requestUpdate until hostConnected.
    const updatesBeforeDetachedNull = host.updates;
    const eventsBeforeDetachedNull = events.length;
    ctrl.hostDisconnected();
    ctrl.setHass(null);
    expect(host.updates).toBe(updatesBeforeDetachedNull);
    expect(events).toHaveLength(eventsBeforeDetachedNull);
    ctrl.hostConnected();
    expect(host.updates).toBe(updatesBeforeDetachedNull + 1);
  });

  it("ignores re-entrant hydration start inside onConfigApplied during setConfig", () => {
    let wsCalls = 0;
    let triggerReentrant = false;
    const { ctrl } = createController({
      onConfigApplied: () => {
        if (triggerReentrant) {
          triggerReentrant = false;
          void ctrl.hydrateFromBackend();
        }
      },
    });
    const hass: HomeAssistant = {
      states: {},
      callWS: async <T = unknown>() => {
        wsCalls += 1;
        return (await makeDeferred<FieldGuideConfig>().promise) as T;
      },
    };
    ctrl.setConfig({ phases: FALLBACK_PHASES as unknown as PhaseReference[] });
    ctrl.setHass(hass);
    expect(wsCalls).toBe(0);

    triggerReentrant = true;
    ctrl.setConfig({ growbox: "Reentrant Box" });
    expect(wsCalls).toBe(1);
    expect(ctrl.isHydrating).toBe(true);
  });

  it("handles connection ready firing defensively if invoked while disconnected or without hass", () => {
    const captured: { ready: (() => void) | null } = { ready: null };
    const leakyConn: HassConnection = {
      addEventListener: (_ev, cb) => {
        captured.ready = cb;
      },
      // Intentionally omit removeEventListener to exercise defensive guard in _onConnectionReady.
    };
    let wsCalls = 0;
    const { ctrl } = createController();
    ctrl.setHass({
      connection: leakyConn,
      states: {},
      callWS: async <T = unknown>(): Promise<T> => {
        wsCalls += 1;
        throw new Error("initial fail");
      },
    });
    expect(wsCalls).toBe(1);
    expect(captured.ready).not.toBeNull();

    // Invoking captured callback while disconnected is ignored.
    ctrl.hostDisconnected();
    captured.ready?.();
    expect(wsCalls).toBe(1);

    // Invoking captured callback after reconnecting with hass=null is ignored.
    ctrl.setHass(null);
    ctrl.hostConnected();
    captured.ready?.();
    expect(wsCalls).toBe(1);
  });
});

describe("FieldGuideHydrationController prototype safety, withLivePhase, and live signature diffing", () => {
  it("resolves withLivePhase safely across live states, unavailable/unknown, null-prototype maps, and prototype keys", () => {
    const { ctrl } = createController();
    const frozenCtx = Object.freeze(makeSampleTent({ phase: "early_veg" }));

    // No hass -> returns original reference.
    expect(ctrl.withLivePhase(frozenCtx)).toBe(frozenCtx);

    // Null-prototype states map with valid live phase returns new object without mutating frozen ctx.
    const nullProtoStates = Object.create(null) as Record<string, unknown>;
    nullProtoStates["sensor.tent_phase"] = { state: "late_flower" };
    ctrl.setConfig({ tent_contexts: [frozenCtx] });
    ctrl.setHass({
      states: nullProtoStates as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    });
    const updated = ctrl.withLivePhase(frozenCtx);
    expect(updated).not.toBe(frozenCtx);
    expect(updated.phase).toBe("late_flower");
    expect(frozenCtx.phase).toBe("early_veg");

    // Same phase, unavailable, unknown, whitespace, non-string, missing state, and non-record state return original ctx.
    for (const badState of [
      { state: "early_veg" },
      { state: "unavailable" },
      { state: "unknown" },
      { state: "   " },
      { state: 123 },
      {},
      null,
    ]) {
      ctrl.setHass({
        states: { "sensor.tent_phase": badState } as unknown as HomeAssistant["states"],
        callWS: async <T = unknown>() => ({}) as T,
      });
      expect(ctrl.withLivePhase(frozenCtx)).toBe(frozenCtx);
    }

    // Prototype keys as phase entity ID must never read Object.prototype.
    const protoCtx: TentContext = {
      name: "Proto Tent",
      phase: "early_veg",
      entities: { phase: "toString" },
    };
    ctrl.setHass({
      states: {},
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.withLivePhase(protoCtx)).toBe(protoCtx);

    // Non-record entities, missing phase key, and inherited entities.phase return original ctx.
    expect(ctrl.withLivePhase({ name: "No Entities" })).toEqual({ name: "No Entities" });
    expect(
      ctrl.withLivePhase({
        name: "Bad Entities",
        entities: "invalid" as unknown as TentContext["entities"],
      }),
    ).toMatchObject({ name: "Bad Entities" });
    const inheritedEntities = Object.create({ phase: "sensor.tent_phase" }) as Record<
      string,
      unknown
    >;
    const inheritedCtx: TentContext = {
      name: "Inherited",
      phase: "early_veg",
      entities: inheritedEntities as unknown as TentContext["entities"],
    };
    ctrl.setHass({
      states: { "sensor.tent_phase": { state: "late_flower" } },
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.withLivePhase(inheritedCtx)).toBe(inheritedCtx);

    // Non-record hass.states returns original ctx safely.
    ctrl.setHass({
      states: "bad" as unknown as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.withLivePhase(frozenCtx)).toBe(frozenCtx);
  });

  it("computes prototype-safe live signatures covering scalar, zone, jar, status lights, and malformed entries", () => {
    const { ctrl } = createController();
    expect(ctrl.computeLiveSignature(null)).toBe("");
    expect(ctrl.computeLiveSignature({ user: { is_admin: true } } as HomeAssistant)).toBe(
      "admin=1",
    );
    expect(ctrl.computeLiveSignature({ user: { is_admin: false } } as HomeAssistant)).toBe(
      "admin=0",
    );
    expect(
      ctrl.computeLiveSignature({
        user: { is_admin: true },
        states: "bad",
      } as unknown as HomeAssistant),
    ).toBe("admin=1");

    const fullTent: TentContext = {
      name: "Full Tent",
      entities: {
        status: "sensor.status",
        phase: "sensor.phase",
        temp: "sensor.temp",
        rh: "sensor.rh",
        vpd: "sensor.vpd",
        dp_spread: "sensor.dp",
        condensation_risk: "binary_sensor.cond",
        dli: "sensor.dli",
        ppfd: "sensor.ppfd",
        drying_eq: "binary_sensor.eq",
        room_temp: "sensor.room_t",
        room_rh: "sensor.room_rh",
        zones: [
          null as unknown as NonNullable<NonNullable<TentContext["entities"]>["zones"]>[number],
          {
            name: "Z1",
            substrate: "coco_rockwool",
            vwc: "sensor.z1_vwc",
            ec: "sensor.z1_ec",
            ph: "sensor.z1_ph",
            water_temp: "sensor.z1_wt",
          },
          Object.create({ vwc: "sensor.inherited_vwc" }) as NonNullable<
            NonNullable<TentContext["entities"]>["zones"]
          >[number],
        ],
        jars: [
          null as unknown as NonNullable<NonNullable<TentContext["entities"]>["jars"]>[number],
          { name: "Jar 1", rh: "sensor.jar1_rh" },
          Object.create({ rh: "sensor.inherited_jar" }) as NonNullable<
            NonNullable<TentContext["entities"]>["jars"]
          >[number],
        ],
      },
    };
    const protoTent: TentContext = {
      name: "Proto Tent",
      entities: {
        status: "toString",
        temp: "constructor",
        rh: "",
      },
    };
    const noStatusTent: TentContext = {
      name: "Temp Only Tent",
      entities: {
        temp: "sensor.temp",
      },
    };
    const noEntitiesTent: TentContext = { name: "Bare Tent" };

    ctrl.setConfig({ tent_contexts: [fullTent, protoTent, noStatusTent, noEntitiesTent] });

    const states = Object.create(null) as Record<string, unknown>;
    const attrs = Object.create(null) as Record<string, unknown>;
    attrs.is_lights_on = false;
    states["sensor.status"] = { state: "optimal", attributes: attrs };
    states["sensor.phase"] = { state: "early_flower" };
    states["sensor.temp"] = { state: "24.0" };
    states["sensor.rh"] = { state: null };
    states["sensor.vpd"] = null;
    states["sensor.z1_vwc"] = { state: "48.2" };
    states["sensor.jar1_rh"] = { state: "61.5" };

    const sig1 = ctrl.computeLiveSignature({
      user: { is_admin: true },
      states: states as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    });

    expect(sig1).toContain("sensor.status=optimal:false");
    expect(sig1).toContain("sensor.phase=early_flower:");
    expect(sig1).toContain("sensor.temp=24.0:");
    expect(sig1).toContain("sensor.rh=:");
    expect(sig1).toContain("sensor.vpd=:");
    expect(sig1).toContain("sensor.z1_vwc=48.2:");
    expect(sig1).toContain("sensor.jar1_rh=61.5:");
    expect(sig1).toContain("toString=:");
    expect(sig1).toContain("constructor=:");
    expect(sig1).not.toContain("native code");
    expect(sig1).not.toContain("sensor.inherited_vwc");
    expect(sig1).not.toContain("sensor.inherited_jar");

    // Status without is_lights_on or with null is_lights_on produces empty lights suffix.
    states["sensor.status"] = { state: "optimal", attributes: { is_lights_on: null } };
    const sigNullLights = ctrl.computeLiveSignature({
      states: states as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(sigNullLights).toContain("sensor.status=optimal:");

    states["sensor.status"] = { state: "optimal", attributes: {} };
    const sigMissingLights = ctrl.computeLiveSignature({
      states: states as HomeAssistant["states"],
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(sigMissingLights).toContain("sensor.status=optimal:");
  });

  it("handles language-change short-circuit and live-signature change notifications in setHass", () => {
    const { host, ctrl, langCalls, events, setLangChangeResult } = createController();
    ctrl.setConfig({ tent_contexts: [makeSampleTent()] });
    const updatesAfterConfig = host.updates;

    // Language change accepted by host callback updates _lastLiveSig without firing onLiveChanged.
    setLangChangeResult(true);
    ctrl.setHass({
      locale: { language: "  " },
      language: "  de  ",
      states: { "sensor.tent_temp": { state: "20.0" } },
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(langCalls).toEqual(["de"]);
    expect(ctrl.liveTick).toBe(0);
    expect(host.updates).toBe(updatesAfterConfig);
    expect(events.at(-1)).toBe("lang:de");

    // Same live signature when language callback returns false -> zero updates.
    setLangChangeResult(false);
    ctrl.setHass({
      language: "de",
      states: { "sensor.tent_temp": { state: "20.0" } },
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.liveTick).toBe(0);
    expect(host.updates).toBe(updatesAfterConfig);

    // Changing status is_lights_on attribute triggers liveTick, onLiveChanged, and requestUpdate.
    ctrl.setHass({
      language: "de",
      states: {
        "sensor.tent_temp": { state: "20.0" },
        "sensor.tent_status": { state: "optimal", attributes: { is_lights_on: false } },
      },
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.liveTick).toBe(1);
    expect(host.updates).toBe(updatesAfterConfig + 1);
    expect(events.at(-1)).toBe("live");

    // Changing admin flag triggers liveTick even with identical entity states.
    ctrl.setHass({
      language: "de",
      user: { is_admin: false },
      states: {
        "sensor.tent_temp": { state: "20.0" },
        "sensor.tent_status": { state: "optimal", attributes: { is_lights_on: false } },
      },
      callWS: async <T = unknown>() => ({}) as T,
    });
    expect(ctrl.liveTick).toBe(2);
    expect(host.updates).toBe(updatesAfterConfig + 2);
  });

  it("refreshFromBackend updates setup_advisor and tent_contexts in place without toggling loading skeleton", async () => {
    const { host, ctrl } = createController();

    // No-op when hass/callWS is absent or while disconnected.
    expect(await ctrl.refreshFromBackend()).toBe(false);

    const d1 = makeDeferred<FieldGuideConfig>();
    let wsCalls = 0;
    const hass: HomeAssistant = {
      language: "de",
      states: {},
      callWS: async <T = unknown>(): Promise<T> => {
        wsCalls += 1;
        if (wsCalls === 1) {
          return (await d1.promise) as T;
        }
        return {
          setup_advisor: [{ entry_id: "e1", growbox: "Tent 1", observed_hours: 0 }],
          tent_contexts: [makeSampleTent({ entry_id: "e1", name: "Tent 1 Refreshed" })],
          active_entries: [{ entry_id: "e1", name: "Tent 1", phase: "flowering" }],
        } as T;
      },
    };
    ctrl.setConfig({
      growbox: "Tent 1",
      setup_advisor: [{ entry_id: "e1", growbox: "Tent 1", observed_hours: 96 }],
      tent_contexts: [makeSampleTent({ entry_id: "e1", name: "Tent 1" })],
      active_entries: [{ entry_id: "e1", name: "Tent 1", phase: "vegetative" }],
    });
    ctrl.setHass(hass);
    expect(wsCalls).toBe(0);

    // Trigger refreshFromBackend #1 (stays non-hydrating so UI does not flash skeleton)
    const p1 = ctrl.refreshFromBackend();
    expect(ctrl.isHydrating).toBe(false);
    expect(wsCalls).toBe(1);

    // Supersede with refreshFromBackend #2 before #1 resolves
    const updatesBefore = host.updates;
    const ok2 = await ctrl.refreshFromBackend();
    expect(ok2).toBe(true);
    expect(ctrl.isHydrating).toBe(false);
    expect(ctrl.config.setup_advisor?.[0]?.observed_hours).toBe(0);
    expect(ctrl.tentContexts()[0]?.name).toBe("Tent 1 Refreshed");
    expect(ctrl.config.active_entries?.[0]?.phase).toBe("flowering");
    expect(host.updates).toBeGreaterThan(updatesBefore);

    // Late resolution of superseded #1 is ignored and returns false
    d1.resolve({ setup_advisor: [{ entry_id: "e1", growbox: "Tent 1", observed_hours: 999 }] });
    expect(await p1).toBe(false);
    expect(ctrl.config.setup_advisor?.[0]?.observed_hours).toBe(0);

    // Error or malformed payload returns false cleanly without throwing
    ctrl.setHass({
      language: "de",
      states: {},
      callWS: async () => {
        throw new Error("ws fail");
      },
    });
    expect(await ctrl.refreshFromBackend()).toBe(false);

    ctrl.setHass({
      language: "de",
      states: {},
      callWS: async <T = unknown>() => null as T,
    });
    expect(await ctrl.refreshFromBackend()).toBe(false);

    // Disconnected host returns false without invoking WS
    let disconnectedWsCalls = 0;
    ctrl.setHass({
      language: "de",
      states: {},
      callWS: async <T = unknown>() => {
        disconnectedWsCalls += 1;
        return {} as T;
      },
    });
    ctrl.hostDisconnected();
    expect(await ctrl.refreshFromBackend()).toBe(false);
    expect(disconnectedWsCalls).toBe(0);
  });
});
