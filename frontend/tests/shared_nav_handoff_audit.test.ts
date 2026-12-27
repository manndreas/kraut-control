import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeJournalHandoff,
  consumeRunHandoff,
  consumeSettingsHandoff,
  dispatchScrollToRun,
  HANDOFF_TTL_MS,
  hasFullRunCard,
  JOURNAL_HANDOFF_STORAGE_KEY,
  type JournalHandoff,
  type JournalHandoffTab,
  KC_SCROLL_TO_RUN_EVENT,
  RUN_CARD_REGISTRY_EVENT,
  RUN_HANDOFF_STORAGE_KEY,
  type RunHandoff,
  type RunHandoffSection,
  type RunHandoffTab,
  readLastActiveGrowbox,
  readSettingsViewState,
  registerFullRunCard,
  rememberActiveGrowbox,
  requestJournalHandoff,
  requestRunHandoff,
  requestSettingsHandoff,
  SETTINGS_HANDOFF_STORAGE_KEY,
  SETTINGS_VIEW_STATE_STORAGE_KEY,
  type SettingsHandoff,
  type SettingsViewState,
  saveSettingsViewState,
  VALID_JOURNAL_TABS,
  VALID_RUN_SECTIONS,
  VALID_RUN_TABS,
} from "../src/shared/nav_handoff.ts";

describe("nav_handoff hardening, allowlists, TTL bounds, and environment guards", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage?.clear?.();
      } catch {
        // Ignore restored-mock cleanup issues.
      }
    }
  });

  it("freezes run and journal allowlists and round-trips every valid enum value", () => {
    expect(Object.isFrozen(VALID_RUN_TABS)).toBe(true);
    expect(Object.isFrozen(VALID_RUN_SECTIONS)).toBe(true);
    expect(Object.isFrozen(VALID_JOURNAL_TABS)).toBe(true);

    expect(() => {
      (VALID_RUN_TABS as RunHandoffTab[]).push("plan");
    }).toThrow(TypeError);
    expect(() => {
      (VALID_RUN_SECTIONS as RunHandoffSection[]).push("akf");
    }).toThrow(TypeError);
    expect(() => {
      (VALID_JOURNAL_TABS as JournalHandoffTab[]).push("all");
    }).toThrow(TypeError);

    for (const tab of VALID_RUN_TABS) {
      requestRunHandoff({ entryId: "  tent_1  ", tab });
      expect(consumeRunHandoff("tent_1")).toEqual({ entryId: "tent_1", tab });
      expect(consumeRunHandoff("tent_1")).toBeNull();
    }

    for (const scrollTo of VALID_RUN_SECTIONS) {
      requestRunHandoff({ scrollTo });
      expect(consumeRunHandoff("tent_1")).toEqual({ scrollTo });
    }

    for (const tab of VALID_JOURNAL_TABS) {
      requestJournalHandoff({ entryId: " tent_2 ", tab });
      expect(consumeJournalHandoff("tent_2")).toEqual({ entryId: "tent_2", tab });
    }
  });

  it("enforces exact 30 s TTL bounds and rejects far-future or non-finite timestamps across handoffs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);

    // Exact 30 s boundary remains valid
    requestRunHandoff({ entryId: "tent_1", tab: "plan" });
    requestJournalHandoff({ entryId: "tent_1", tab: "photos" });
    requestSettingsHandoff({ openLimits: true });
    vi.advanceTimersByTime(HANDOFF_TTL_MS);
    expect(consumeRunHandoff("tent_1")).toEqual({ entryId: "tent_1", tab: "plan" });
    expect(consumeJournalHandoff("tent_1")).toEqual({ entryId: "tent_1", tab: "photos" });
    expect(consumeSettingsHandoff()).toEqual({ openLimits: true });

    // 1 ms past 30 s expires and removes the stored entries
    requestRunHandoff({ entryId: "tent_1", tab: "energy" });
    requestJournalHandoff({ entryId: "tent_1", tag: "mold" });
    requestSettingsHandoff({ query: "vpd" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeRunHandoff("tent_1")).toBeNull();
    expect(consumeJournalHandoff("tent_1")).toBeNull();
    expect(consumeSettingsHandoff()).toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

    // Minor backward NTP clock skew within 30 s still works
    const skewTs = Date.now() + 5_000;
    window.sessionStorage.setItem(
      RUN_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: skewTs, tab: "overview" }),
    );
    window.sessionStorage.setItem(
      JOURNAL_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: skewTs, cameraId: "camera.top" }),
    );
    window.sessionStorage.setItem(
      SETTINGS_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: skewTs, scopeId: "tent_1" }),
    );
    expect(consumeRunHandoff("tent_1")).toEqual({ tab: "overview" });
    expect(consumeJournalHandoff("tent_1")).toEqual({ cameraId: "camera.top" });
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "tent_1" });

    // Far-future timestamps cannot bypass the 30 s TTL and are cleaned up
    for (const futureTs of [Date.now() + HANDOFF_TTL_MS + 1, Number.MAX_SAFE_INTEGER]) {
      window.sessionStorage.setItem(
        RUN_HANDOFF_STORAGE_KEY,
        JSON.stringify({ _ts: futureTs, entryId: "tent_1", tab: "plan" }),
      );
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        JOURNAL_HANDOFF_STORAGE_KEY,
        JSON.stringify({ _ts: futureTs, entryId: "tent_1", tab: "photos" }),
      );
      expect(consumeJournalHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        SETTINGS_HANDOFF_STORAGE_KEY,
        JSON.stringify({ _ts: futureTs, openLimits: true }),
      );
      expect(consumeSettingsHandoff()).toBeNull();
      expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();
    }

    // JSON float64 overflow (+/-Infinity) is rejected and cleaned up
    for (const raw of [
      '{"_ts":1e309,"tab":"plan"}',
      '{"_ts":-1e309,"tab":"plan"}',
      '{"_ts":1e309,"tab":"photos"}',
      '{"_ts":1e309,"openLimits":true}',
    ]) {
      window.sessionStorage.setItem(RUN_HANDOFF_STORAGE_KEY, raw);
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(JOURNAL_HANDOFF_STORAGE_KEY, raw);
      expect(consumeJournalHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(SETTINGS_HANDOFF_STORAGE_KEY, raw);
      expect(consumeSettingsHandoff()).toBeNull();
      expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();
    }
  });

  it("ignores invalid or empty request payloads without clobbering queued handoffs or saved state", () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000_000);

    requestRunHandoff({ entryId: "tent_keep", tab: "plan", scrollTo: "harvest" });
    requestRunHandoff(null as unknown as RunHandoff);
    requestRunHandoff(undefined as unknown as RunHandoff);
    requestRunHandoff(["plan"] as unknown as RunHandoff);
    requestRunHandoff({ entryId: "tent_drop" });
    requestRunHandoff({ tab: "bogus" as RunHandoffTab, scrollTo: "invalid" as RunHandoffSection });
    expect(consumeRunHandoff("tent_keep")).toEqual({
      entryId: "tent_keep",
      tab: "plan",
      scrollTo: "harvest",
    });

    requestJournalHandoff({ entryId: "tent_keep", tag: "trichomes" });
    requestJournalHandoff(null as unknown as JournalHandoff);
    requestJournalHandoff([] as unknown as JournalHandoff);
    requestJournalHandoff({ entryId: "tent_drop" });
    requestJournalHandoff({
      tab: "bogus" as JournalHandoffTab,
      cameraId: "   ",
      tag: "",
      entryKey: " \t ",
    });
    expect(consumeJournalHandoff("tent_keep")).toEqual({
      entryId: "tent_keep",
      tag: "trichomes",
    });

    requestSettingsHandoff({ scopeId: "tent_keep", openLimits: true });
    requestSettingsHandoff(null as unknown as SettingsHandoff);
    requestSettingsHandoff([] as unknown as SettingsHandoff);
    requestSettingsHandoff({
      scopeId: "  ",
      groupKey: "",
      rowKey: "   ",
      query: "\n",
      openLimits: false,
    });
    expect(consumeSettingsHandoff()).toEqual({ scopeId: "tent_keep", openLimits: true });

    saveSettingsViewState({
      scopeId: "  tent_keep  ",
      navKey: "  group:exhaust  ",
      showExpert: true,
    });
    saveSettingsViewState(null as unknown as SettingsViewState);
    saveSettingsViewState([] as unknown as SettingsViewState);
    expect(readSettingsViewState()).toEqual({
      scopeId: "tent_keep",
      navKey: "group:exhaust",
      showExpert: true,
    });

    // Whitespace-only scopeId and navKey normalize to null on save
    saveSettingsViewState({ scopeId: "   ", navKey: "\t", showExpert: false });
    expect(readSettingsViewState()).toEqual({
      scopeId: null,
      navKey: null,
      showExpert: false,
    });
  });

  it("cleans up corrupt, non-object, whitespace, and empty persistent or handoff entries and strips extra keys", () => {
    vi.useFakeTimers();
    vi.setSystemTime(30_000_000);

    // Persistent active-growbox memory cleans up malformed or missing-entryId values
    for (const badRaw of [
      "{broken",
      "   ",
      "null",
      "[]",
      "42",
      JSON.stringify({}),
      JSON.stringify({ entryId: "   ", growbox: "Tent" }),
    ]) {
      window.sessionStorage.setItem(ACTIVE_GROWBOX_STORAGE_KEY, badRaw);
      expect(readLastActiveGrowbox()).toBeNull();
      expect(window.sessionStorage.getItem(ACTIVE_GROWBOX_STORAGE_KEY)).toBeNull();
    }

    // Persistent settings view state cleans up malformed or all-invalid-field records
    for (const badRaw of [
      "{broken",
      "   ",
      "null",
      "[]",
      JSON.stringify({}),
      JSON.stringify({ scopeId: "   ", navKey: 123, showExpert: "yes" }),
    ]) {
      window.sessionStorage.setItem(SETTINGS_VIEW_STATE_STORAGE_KEY, badRaw);
      expect(readSettingsViewState()).toBeNull();
      expect(window.sessionStorage.getItem(SETTINGS_VIEW_STATE_STORAGE_KEY)).toBeNull();
    }

    // Partial persisted settings view states preserve only valid fields
    window.sessionStorage.setItem(
      SETTINGS_VIEW_STATE_STORAGE_KEY,
      JSON.stringify({ scopeId: "  tent_1  ", navKey: "  ", showExpert: "no" }),
    );
    expect(readSettingsViewState()).toEqual({ scopeId: "tent_1" });

    window.sessionStorage.setItem(
      SETTINGS_VIEW_STATE_STORAGE_KEY,
      JSON.stringify({ navKey: "limits" }),
    );
    expect(readSettingsViewState()).toEqual({ navKey: "limits" });

    window.sessionStorage.setItem(
      SETTINGS_VIEW_STATE_STORAGE_KEY,
      JSON.stringify({ showExpert: false }),
    );
    expect(readSettingsViewState()).toEqual({ showExpert: false });

    // Extra keys and __proto__ payloads are never copied onto consumed objects
    window.sessionStorage.setItem(
      RUN_HANDOFF_STORAGE_KEY,
      '{"_ts":30000000,"entryId":"tent_1","tab":"plan","scrollTo":"toString","href":"javascript:alert(1)","__proto__":{"polluted":true}}',
    );
    const runHandoff = consumeRunHandoff("tent_1");
    expect(runHandoff).toEqual({ entryId: "tent_1", tab: "plan" });
    expect("href" in (runHandoff ?? {})).toBe(false);

    window.sessionStorage.setItem(
      JOURNAL_HANDOFF_STORAGE_KEY,
      '{"_ts":30000000,"tab":"photos","cameraId":"  camera.top  ","tag":42,"entryKey":"  k_9  ","__proto__":{"polluted":true}}',
    );
    expect(consumeJournalHandoff("tent_1")).toEqual({
      tab: "photos",
      cameraId: "camera.top",
      entryKey: "k_9",
    });

    window.sessionStorage.setItem(
      SETTINGS_HANDOFF_STORAGE_KEY,
      '{"_ts":30000000,"scopeId":"  tent_1  ","openLimits":"true","extra":"drop","__proto__":{"polluted":true}}',
    );
    const settingsHandoff = consumeSettingsHandoff();
    expect(settingsHandoff).toEqual({ scopeId: "tent_1" });
    expect("extra" in (settingsHandoff ?? {})).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("handles missing window, nullish or throwing sessionStorage, partial stubs, and read-only removeItem safely", () => {
    vi.useFakeTimers();
    vi.setSystemTime(40_000_000);

    // SSR / missing window global
    vi.stubGlobal("window", undefined);
    expect(() => rememberActiveGrowbox("tent_1", "Tent 1")).not.toThrow();
    expect(readLastActiveGrowbox()).toBeNull();
    expect(() => requestRunHandoff({ tab: "plan" })).not.toThrow();
    expect(consumeRunHandoff("tent_1")).toBeNull();
    expect(() => requestJournalHandoff({ tab: "photos" })).not.toThrow();
    expect(consumeJournalHandoff("tent_1")).toBeNull();
    expect(() => requestSettingsHandoff({ openLimits: true })).not.toThrow();
    expect(consumeSettingsHandoff()).toBeNull();
    expect(() => saveSettingsViewState({ scopeId: "tent_1" })).not.toThrow();
    expect(readSettingsViewState()).toBeNull();
    vi.unstubAllGlobals();

    const origDesc = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    try {
      // Nullish window.sessionStorage
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: null,
      });
      expect(() => rememberActiveGrowbox("tent_1")).not.toThrow();
      expect(readLastActiveGrowbox()).toBeNull();
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(consumeSettingsHandoff()).toBeNull();
      expect(readSettingsViewState()).toBeNull();

      // Getter throws SecurityError (sandboxed iframe / restricted privacy mode)
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new DOMException("Storage access denied", "SecurityError");
        },
      });
      expect(() => requestRunHandoff({ tab: "plan" })).not.toThrow();
      expect(readLastActiveGrowbox()).toBeNull();
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(consumeJournalHandoff("tent_1")).toBeNull();
      expect(consumeSettingsHandoff()).toBeNull();
      expect(readSettingsViewState()).toBeNull();

      // Partial stub without setItem / getItem
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {},
      });
      expect(() => rememberActiveGrowbox("tent_1")).not.toThrow();
      expect(readLastActiveGrowbox()).toBeNull();
      expect(consumeSettingsHandoff()).toBeNull();

      // Partial stub with getItem but no removeItem still consumes valid handoffs
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
          getItem: (key: string) => {
            if (key === RUN_HANDOFF_STORAGE_KEY) {
              return JSON.stringify({ _ts: Date.now(), entryId: "tent_1", tab: "plan" });
            }
            if (key === SETTINGS_HANDOFF_STORAGE_KEY) {
              return JSON.stringify({ _ts: Date.now(), openLimits: true });
            }
            return null;
          },
        },
      });
      expect(consumeRunHandoff("tent_1")).toEqual({ entryId: "tent_1", tab: "plan" });
      expect(consumeSettingsHandoff()).toEqual({ openLimits: true });

      // Throwing removeItem fails closed on one-shot handoffs instead of looping forever
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
          getItem: (key: string) => {
            if (key === RUN_HANDOFF_STORAGE_KEY) {
              return JSON.stringify({ _ts: Date.now(), entryId: "tent_1", tab: "plan" });
            }
            if (key === SETTINGS_HANDOFF_STORAGE_KEY) {
              return JSON.stringify({ _ts: Date.now(), openLimits: true });
            }
            return "{broken";
          },
          removeItem: () => {
            throw new DOMException("Read-only", "SecurityError");
          },
        },
      });
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(consumeSettingsHandoff()).toBeNull();
      expect(readLastActiveGrowbox()).toBeNull();
      expect(readSettingsViewState()).toBeNull();
    } finally {
      if (origDesc) {
        Object.defineProperty(window, "sessionStorage", origDesc);
      }
    }
  });

  it("guards CustomEvent dispatch in SSR or restricted windows without leaking full run-card registrations", () => {
    // Trims whitespace-padded entryId on dispatchScrollToRun and clears whitespace-only values
    const received: Array<{ entryId?: string }> = [];
    const onScroll = (ev: Event) => {
      received.push((ev as CustomEvent<{ entryId?: string }>).detail);
    };
    window.addEventListener(KC_SCROLL_TO_RUN_EVENT, onScroll);
    try {
      dispatchScrollToRun("  tent_9  ");
      dispatchScrollToRun("   ");
      expect(received).toEqual([{ entryId: "tent_9" }, {}]);
    } finally {
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, onScroll);
    }

    // Missing window global
    vi.stubGlobal("window", undefined);
    expect(() => dispatchScrollToRun("tent_ssr")).not.toThrow();
    const unregSsr = registerFullRunCard("tent_ssr");
    expect(hasFullRunCard("tent_ssr")).toBe(true);
    unregSsr();
    expect(hasFullRunCard("tent_ssr")).toBe(false);
    vi.unstubAllGlobals();

    // Window stub without dispatchEvent function
    vi.stubGlobal("window", {});
    expect(() => dispatchScrollToRun("tent_no_dispatch")).not.toThrow();
    const unregNoDispatch = registerFullRunCard("tent_no_dispatch");
    expect(hasFullRunCard("tent_no_dispatch")).toBe(true);
    unregNoDispatch();
    expect(hasFullRunCard("tent_no_dispatch")).toBe(false);
    vi.unstubAllGlobals();

    // Missing CustomEvent constructor
    vi.stubGlobal("CustomEvent", undefined);
    expect(() => dispatchScrollToRun("tent_no_ce")).not.toThrow();
    const unregNoCe = registerFullRunCard("tent_no_ce");
    expect(hasFullRunCard("tent_no_ce")).toBe(true);
    unregNoCe();
    expect(hasFullRunCard("tent_no_ce")).toBe(false);
    vi.unstubAllGlobals();

    // Throwing window.dispatchEvent does not crash or leak the ref-counted registry
    const dispatchSpy = vi.spyOn(window, "dispatchEvent").mockImplementation(() => {
      throw new Error("dispatch blocked");
    });
    expect(() => dispatchScrollToRun("tent_throw")).not.toThrow();
    const unregThrow = registerFullRunCard("tent_throw");
    expect(hasFullRunCard("tent_throw")).toBe(true);
    expect(() => unregThrow()).not.toThrow();
    expect(hasFullRunCard("tent_throw")).toBe(false);
    dispatchSpy.mockRestore();

    // Re-registering after unregister is unaffected by stale idempotent cleanup calls,
    // and prototype-property entryIds are isolated inside Map storage.
    const unregFirst = registerFullRunCard("__proto__");
    expect(hasFullRunCard("__proto__")).toBe(true);
    unregFirst();
    expect(hasFullRunCard("__proto__")).toBe(false);

    const unregSecond = registerFullRunCard("__proto__");
    unregFirst();
    expect(hasFullRunCard("__proto__")).toBe(true);
    unregSecond();
    expect(hasFullRunCard("__proto__")).toBe(false);

    // Ensure registry emits expected event when healthy
    let count = 0;
    const onReg = () => {
      count += 1;
    };
    window.addEventListener(RUN_CARD_REGISTRY_EVENT, onReg);
    const unregHealthy = registerFullRunCard("tent_ok");
    unregHealthy();
    window.removeEventListener(RUN_CARD_REGISTRY_EVENT, onReg);
    expect(count).toBe(2);
  });
});
