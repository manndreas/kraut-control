import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_GROWBOX_STORAGE_KEY,
  consumeFieldGuideDeepLink,
  consumeJournalHandoff,
  consumeRunHandoff,
  consumeSettingsHandoff,
  dispatchScrollToRun,
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  HANDOFF_TTL_MS,
  hasFullRunCard,
  JOURNAL_HANDOFF_STORAGE_KEY,
  KC_SCROLL_TO_RUN_EVENT,
  RUN_CARD_REGISTRY_EVENT,
  RUN_HANDOFF_STORAGE_KEY,
  type RunHandoffSection,
  type RunHandoffTab,
  readLastActiveGrowbox,
  readSettingsViewState,
  registerFullRunCard,
  rememberActiveGrowbox,
  requestFieldGuideDeepLink,
  requestJournalHandoff,
  requestRunHandoff,
  requestSettingsHandoff,
  type ScrollToRunDetail,
  SETTINGS_HANDOFF_STORAGE_KEY,
  SETTINGS_VIEW_STATE_STORAGE_KEY,
  saveSettingsViewState,
} from "../src/shared/nav_handoff.ts";

describe("nav_handoff session bus and active-growbox memory", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("remembers and reads the last active growbox cleanly", () => {
    expect(readLastActiveGrowbox()).toBeNull();
    rememberActiveGrowbox("  entry_tent_a  ", "  Flower Tent  ");
    expect(readLastActiveGrowbox()).toEqual({
      entryId: "entry_tent_a",
      growbox: "Flower Tent",
    });
    // Persistent across repeated reads (not one-shot)
    expect(readLastActiveGrowbox()).toEqual({
      entryId: "entry_tent_a",
      growbox: "Flower Tent",
    });

    rememberActiveGrowbox("entry_tent_b", null);
    expect(readLastActiveGrowbox()).toEqual({
      entryId: "entry_tent_b",
    });

    // Whitespace-only growbox name is omitted rather than persisted
    rememberActiveGrowbox("entry_tent_c", "   ");
    expect(readLastActiveGrowbox()).toEqual({
      entryId: "entry_tent_c",
    });

    // Empty or nullish entryId is ignored without clobbering existing active growbox
    rememberActiveGrowbox("   ", "Ignored");
    rememberActiveGrowbox(null, "Ignored");
    rememberActiveGrowbox(undefined, "Ignored");
    expect(readLastActiveGrowbox()).toEqual({ entryId: "entry_tent_c" });
  });

  it("handles one-shot run-card handoffs with entryId scoping and 30s TTL expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);

    requestRunHandoff({ entryId: "tent_1", tab: "plan", scrollTo: "harvest" });

    // Mismatched tent does NOT steal tent_1's handoff
    expect(consumeRunHandoff("tent_2")).toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).not.toBeNull();
    // Matching tent (including surrounding whitespace) consumes it once
    expect(consumeRunHandoff("  tent_1  ")).toEqual({
      entryId: "tent_1",
      tab: "plan",
      scrollTo: "harvest",
    });
    expect(consumeRunHandoff("tent_1")).toBeNull();

    // TTL expiry (30s) drops and cleans up stale handoffs
    requestRunHandoff({ entryId: "tent_1", tab: "energy", scrollTo: "energy" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeRunHandoff("tent_1")).toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    // Expired targeted handoffs are also cleaned up when polled by another tent
    requestRunHandoff({ entryId: "tent_1", tab: "energy" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeRunHandoff("tent_2")).toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    // Unscoped handoff matches any tent
    requestRunHandoff({ tab: "overview", scrollTo: "akf" });
    expect(consumeRunHandoff("tent_2")).toEqual({
      tab: "overview",
      scrollTo: "akf",
    });

    // scrollTo: "plan" is accepted cleanly
    requestRunHandoff({ entryId: "tent_1", tab: "plan", scrollTo: "plan" });
    expect(consumeRunHandoff("tent_1")).toEqual({
      entryId: "tent_1",
      tab: "plan",
      scrollTo: "plan",
    });
  });

  it("enforces strict entryId scoping so unhydrated callers never steal targeted handoffs", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_500_000);

    requestRunHandoff({ entryId: "tent_1", tab: "plan", scrollTo: "plan" });
    expect(consumeRunHandoff()).toBeNull();
    expect(consumeRunHandoff(null)).toBeNull();
    expect(consumeRunHandoff("   ")).toBeNull();
    // Stored handoff remains intact for tent_1
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).not.toBeNull();
    expect(consumeRunHandoff("tent_1")).toEqual({
      entryId: "tent_1",
      tab: "plan",
      scrollTo: "plan",
    });

    // Unscoped run handoff is consumable even by an unhydrated caller
    requestRunHandoff({ tab: "overview" });
    expect(consumeRunHandoff()).toEqual({ tab: "overview" });
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

    requestJournalHandoff({ entryId: "tent_a", tab: "photos", entryKey: "k_1" });
    expect(consumeJournalHandoff()).toBeNull();
    expect(consumeJournalHandoff(null)).toBeNull();
    expect(consumeJournalHandoff("   ")).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).not.toBeNull();
    expect(consumeJournalHandoff("tent_a")).toEqual({
      entryId: "tent_a",
      tab: "photos",
      entryKey: "k_1",
    });

    // Unscoped journal handoff is consumable even by an unhydrated caller
    requestJournalHandoff({ tab: "all" });
    expect(consumeJournalHandoff(null)).toEqual({ tab: "all" });
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();
  });

  it("rejects corrupted JSON, invalid enums, missing/non-numeric _ts, and empty handoffs cleanly", () => {
    vi.useFakeTimers();
    vi.setSystemTime(5_000_000);

    // Corrupted JSON never throws and cleans up corrupted storage entries
    window.sessionStorage.setItem(ACTIVE_GROWBOX_STORAGE_KEY, "{broken");
    window.sessionStorage.setItem(RUN_HANDOFF_STORAGE_KEY, "{broken");
    window.sessionStorage.setItem(JOURNAL_HANDOFF_STORAGE_KEY, "not-json");
    window.sessionStorage.setItem(SETTINGS_HANDOFF_STORAGE_KEY, "[unclosed");
    window.sessionStorage.setItem(SETTINGS_VIEW_STATE_STORAGE_KEY, "{broken");
    window.sessionStorage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, "{broken");

    expect(readLastActiveGrowbox()).toBeNull();
    expect(window.sessionStorage.getItem(ACTIVE_GROWBOX_STORAGE_KEY)).toBeNull();
    expect(consumeRunHandoff("tent_1")).toBeNull();
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(consumeJournalHandoff("tent_1")).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(consumeSettingsHandoff()).toBeNull();
    expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(readSettingsViewState()).toBeNull();
    expect(window.sessionStorage.getItem(SETTINGS_VIEW_STATE_STORAGE_KEY)).toBeNull();
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();

    // Missing, non-numeric, or non-finite _ts is treated as invalid/expired and cleaned up
    const badTimestamps: unknown[] = [undefined, null, "5000000", true, {}];
    for (const badTs of badTimestamps) {
      const base = badTs === undefined ? {} : { _ts: badTs };
      window.sessionStorage.setItem(
        RUN_HANDOFF_STORAGE_KEY,
        JSON.stringify({ ...base, tab: "plan" }),
      );
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        JOURNAL_HANDOFF_STORAGE_KEY,
        JSON.stringify({ ...base, tab: "photos" }),
      );
      expect(consumeJournalHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        SETTINGS_HANDOFF_STORAGE_KEY,
        JSON.stringify({ ...base, openLimits: true }),
      );
      expect(consumeSettingsHandoff()).toBeNull();
      expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
        JSON.stringify({ ...base, tab: "chapters", chapterNum: "10" }),
      );
      expect(consumeFieldGuideDeepLink()).toBeNull();
      expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
    }

    // Non-finite numeric _ts (JSON float64 overflow -> +/-Infinity) is rejected and cleaned up
    for (const overflowTs of ["1e309", "-1e309"]) {
      window.sessionStorage.setItem(RUN_HANDOFF_STORAGE_KEY, `{"_ts":${overflowTs},"tab":"plan"}`);
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(
        FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
        `{"_ts":${overflowTs},"tab":"chapters","chapterNum":"10"}`,
      );
      expect(consumeFieldGuideDeepLink()).toBeNull();
      expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
    }

    // Invalid enum values are not written on request and are stripped/rejected on read
    requestRunHandoff({
      tab: "bogus" as RunHandoffTab,
      scrollTo: "invalid" as RunHandoffSection,
    });
    expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();
    expect(consumeRunHandoff("tent_1")).toBeNull();

    window.sessionStorage.setItem(
      RUN_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: Date.now(), tab: "bogus", scrollTo: "plan" }),
    );
    expect(consumeRunHandoff("tent_1")).toEqual({ scrollTo: "plan" });

    window.sessionStorage.setItem(
      RUN_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: Date.now(), tab: "energy", scrollTo: "invalid" }),
    );
    expect(consumeRunHandoff("tent_1")).toEqual({ tab: "energy" });

    window.sessionStorage.setItem(
      JOURNAL_HANDOFF_STORAGE_KEY,
      JSON.stringify({ _ts: Date.now(), tab: "bogus" }),
    );
    expect(consumeJournalHandoff("tent_1")).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

    window.sessionStorage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      JSON.stringify({
        _ts: Date.now(),
        tab: "chapters",
        handbookMode: "bogus",
        chapterNum: "abc",
      }),
    );
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "chapters" });

    // Empty handoff objects & JSON arrays return null and clean up storage
    for (const emptyPayload of [{ _ts: Date.now() }, { _ts: Date.now(), entryId: "tent_1" }, []]) {
      window.sessionStorage.setItem(RUN_HANDOFF_STORAGE_KEY, JSON.stringify(emptyPayload));
      expect(consumeRunHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(RUN_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(JOURNAL_HANDOFF_STORAGE_KEY, JSON.stringify(emptyPayload));
      expect(consumeJournalHandoff("tent_1")).toBeNull();
      expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(SETTINGS_HANDOFF_STORAGE_KEY, JSON.stringify(emptyPayload));
      expect(consumeSettingsHandoff()).toBeNull();
      expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

      window.sessionStorage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, JSON.stringify(emptyPayload));
      expect(consumeFieldGuideDeepLink()).toBeNull();
      expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
    }
  });

  it("tracks mounted non-compact run-cards with reference counting, idempotent unregister, and change events", () => {
    let eventCount = 0;
    const onChanged = () => {
      eventCount += 1;
    };
    window.addEventListener(RUN_CARD_REGISTRY_EVENT, onChanged);

    const cleanups: Array<() => void> = [];
    try {
      expect(hasFullRunCard()).toBe(false);
      expect(hasFullRunCard("tent_1")).toBe(false);

      // Register first full run-card for tent_1 (with surrounding whitespace)
      const unreg1 = registerFullRunCard("  tent_1  ");
      cleanups.push(unreg1);
      expect(eventCount).toBe(1);
      expect(hasFullRunCard()).toBe(true);
      expect(hasFullRunCard("tent_1")).toBe(true);
      expect(hasFullRunCard(" tent_1 ")).toBe(true);
      expect(hasFullRunCard("tent_2")).toBe(false);

      // Register second full run-card for tent_1 (ref-count = 2)
      const unreg2 = registerFullRunCard("tent_1");
      cleanups.push(unreg2);
      expect(eventCount).toBe(2);
      expect(hasFullRunCard("tent_1")).toBe(true);

      // Register a card for tent_2
      const unregTent2 = registerFullRunCard("tent_2");
      cleanups.push(unregTent2);
      expect(eventCount).toBe(3);
      expect(hasFullRunCard("tent_2")).toBe(true);

      // Unregister first tent_1 card: tent_1 stays registered (ref-count = 1)
      unreg1();
      expect(eventCount).toBe(4);
      expect(hasFullRunCard("tent_1")).toBe(true);

      // Calling unreg1() again is idempotent (no double-decrement, no duplicate event)
      unreg1();
      expect(eventCount).toBe(4);
      expect(hasFullRunCard("tent_1")).toBe(true);

      // Unregister second tent_1 card: tent_1 clears, tent_2 stays registered
      unreg2();
      expect(eventCount).toBe(5);
      expect(hasFullRunCard("tent_1")).toBe(false);
      expect(hasFullRunCard("tent_2")).toBe(true);
      expect(hasFullRunCard()).toBe(true);

      // Unregister tent_2 card: registry is now empty
      unregTent2();
      expect(eventCount).toBe(6);
      expect(hasFullRunCard("tent_2")).toBe(false);
      expect(hasFullRunCard()).toBe(false);

      // Unscoped registrations (undefined/null/whitespace) share one ref-counted bucket
      const unregUnscoped1 = registerFullRunCard(undefined);
      const unregUnscoped2 = registerFullRunCard("   ");
      cleanups.push(unregUnscoped1, unregUnscoped2);
      expect(eventCount).toBe(8);
      expect(hasFullRunCard()).toBe(true);
      expect(hasFullRunCard(null)).toBe(true);
      expect(hasFullRunCard("   ")).toBe(true);
      expect(hasFullRunCard("tent_1")).toBe(false);

      unregUnscoped1();
      expect(eventCount).toBe(9);
      expect(hasFullRunCard()).toBe(true);

      unregUnscoped2();
      expect(eventCount).toBe(10);
      expect(hasFullRunCard()).toBe(false);
    } finally {
      for (const cleanup of cleanups) cleanup();
      window.removeEventListener(RUN_CARD_REGISTRY_EVENT, onChanged);
    }
  });

  it("handles one-shot journal-card handoffs with entryId scoping and TTL expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000_000);

    requestJournalHandoff({
      entryId: "tent_a",
      tab: "photos",
      cameraId: "camera.tent_top",
      tag: "trichomes",
      entryKey: "entry_42",
    });

    expect(consumeJournalHandoff("tent_b")).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).not.toBeNull();
    expect(consumeJournalHandoff("  tent_a  ")).toEqual({
      entryId: "tent_a",
      tab: "photos",
      cameraId: "camera.tent_top",
      tag: "trichomes",
      entryKey: "entry_42",
    });
    expect(consumeJournalHandoff("tent_a")).toBeNull();

    // TTL expiry drops and cleans up stale handoffs (even when polled by another tent)
    requestJournalHandoff({ entryId: "tent_a", tab: "all" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeJournalHandoff("tent_b")).toBeNull();
    expect(window.sessionStorage.getItem(JOURNAL_HANDOFF_STORAGE_KEY)).toBeNull();

    // Unscoped journal handoff matches any tent
    requestJournalHandoff({ tab: "photos", tag: "deficiency" });
    expect(consumeJournalHandoff("tent_b")).toEqual({ tab: "photos", tag: "deficiency" });
    expect(consumeJournalHandoff("tent_b")).toBeNull();
  });

  it("handles one-shot settings-card handoffs and persistent settings view state", () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000_000);

    requestSettingsHandoff({
      scopeId: "tent_1",
      groupKey: "auxiliary_safety",
      rowKey: "electricity_price_per_kwh",
      query: "tariff",
      openLimits: true,
    });
    expect(consumeSettingsHandoff()).toEqual({
      scopeId: "tent_1",
      groupKey: "auxiliary_safety",
      rowKey: "electricity_price_per_kwh",
      query: "tariff",
      openLimits: true,
    });
    expect(consumeSettingsHandoff()).toBeNull();

    requestSettingsHandoff({ openLimits: true });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeSettingsHandoff()).toBeNull();
    expect(window.sessionStorage.getItem(SETTINGS_HANDOFF_STORAGE_KEY)).toBeNull();

    expect(readSettingsViewState()).toBeNull();
    saveSettingsViewState({
      scopeId: "tent_1",
      navKey: "group:climate_targets",
      showExpert: true,
    });
    expect(readSettingsViewState()).toEqual({
      scopeId: "tent_1",
      navKey: "group:climate_targets",
      showExpert: true,
    });
    // Persistent view state survives repeated reads and outlives the 30s handoff TTL
    vi.advanceTimersByTime(HANDOFF_TTL_MS * 2);
    expect(readSettingsViewState()).toEqual({
      scopeId: "tent_1",
      navKey: "group:climate_targets",
      showExpert: true,
    });
  });

  it("preserves backwards compatibility and TTL on extended field_guide_links deep links", () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000_000);

    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "10",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      handbookMode: "chapters",
      chapterNum: "10",
    });
    expect(consumeFieldGuideDeepLink()).toBeNull();

    requestFieldGuideDeepLink({
      tab: "diagnostics",
      entryId: "tent_2",
      growbox: "Veg Tent",
      symptomId: "n_def",
      calcKind: "vpd",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "diagnostics",
      entryId: "tent_2",
      growbox: "Veg Tent",
      symptomId: "n_def",
      calcKind: "vpd",
    });
    expect(consumeFieldGuideDeepLink()).toBeNull();

    requestFieldGuideDeepLink({ tab: "targets", entryId: "tent_2" });
    vi.advanceTimersByTime(HANDOFF_TTL_MS + 1);
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
  });

  it("dispatches kc-scroll-to-run window event with optional entryId detail", () => {
    const received: ScrollToRunDetail[] = [];
    const onScroll = (ev: Event) => {
      received.push((ev as CustomEvent<ScrollToRunDetail>).detail);
    };
    window.addEventListener(KC_SCROLL_TO_RUN_EVENT, onScroll);
    try {
      dispatchScrollToRun("  tent_7  ");
      dispatchScrollToRun();
      dispatchScrollToRun(null);
      dispatchScrollToRun("   ");
      expect(received).toEqual([{ entryId: "tent_7" }, {}, {}, {}]);
    } finally {
      window.removeEventListener(KC_SCROLL_TO_RUN_EVENT, onScroll);
    }
  });

  it("swallows private-browsing sessionStorage exceptions safely", () => {
    const getSpy = vi.spyOn(window.sessionStorage, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const setSpy = vi.spyOn(window.sessionStorage, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "QuotaExceededError");
    });

    expect(() => rememberActiveGrowbox("tent_1", "Tent 1")).not.toThrow();
    expect(readLastActiveGrowbox()).toBeNull();
    expect(() => requestRunHandoff({ tab: "plan" })).not.toThrow();
    expect(consumeRunHandoff("tent_1")).toBeNull();
    expect(() => requestJournalHandoff({ tab: "photos" })).not.toThrow();
    expect(consumeJournalHandoff("tent_1")).toBeNull();
    expect(() => requestSettingsHandoff({ openLimits: true })).not.toThrow();
    expect(consumeSettingsHandoff()).toBeNull();
    expect(() =>
      saveSettingsViewState({ scopeId: "tent_1", navKey: "changed", showExpert: false }),
    ).not.toThrow();
    expect(readSettingsViewState()).toBeNull();
    expect(() => requestFieldGuideDeepLink({ tab: "targets" })).not.toThrow();
    expect(consumeFieldGuideDeepLink()).toBeNull();

    // Verify every write/read actually hit the throwing storage stub
    expect(setSpy).toHaveBeenCalledTimes(6);
    expect(getSpy).toHaveBeenCalledTimes(6);
  });
});
