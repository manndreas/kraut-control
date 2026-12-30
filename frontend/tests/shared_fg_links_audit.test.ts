import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  consumeFieldGuideDeepLink,
  FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
  type FieldGuideDeepLink,
  type HandbookMode,
  requestFieldGuideDeepLink,
  VALID_FIELD_GUIDE_TABS,
} from "../src/shared/field_guide_links.ts";
import type { FieldGuideTabKey } from "../src/types.ts";

describe("field_guide_links deep-link handoff", () => {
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

  it("freezes VALID_FIELD_GUIDE_TABS and round-trips every valid tab and handbook mode", () => {
    expect(Object.isFrozen(VALID_FIELD_GUIDE_TABS)).toBe(true);
    expect(() => {
      (VALID_FIELD_GUIDE_TABS as FieldGuideTabKey[]).push("chapters");
    }).toThrow(TypeError);

    for (const tab of VALID_FIELD_GUIDE_TABS) {
      requestFieldGuideDeepLink({ tab });
      expect(consumeFieldGuideDeepLink()).toEqual({ tab });
      expect(consumeFieldGuideDeepLink()).toBeNull();
    }

    for (const handbookMode of ["chapters", "glossary"] as const) {
      requestFieldGuideDeepLink({ tab: "chapters", handbookMode });
      expect(consumeFieldGuideDeepLink()).toEqual({ tab: "chapters", handbookMode });
    }
  });

  it("trims optional strings, strips whitespace-only fields, and validates two-digit chapterNum strictly", () => {
    requestFieldGuideDeepLink({
      tab: "chapters",
      handbookMode: "glossary",
      chapterNum: " 03 ",
      entryId: "  tent_1  ",
      growbox: "  Flower Tent  ",
      symptomId: "  n_def  ",
      calcKind: "  vpd  ",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      handbookMode: "glossary",
      chapterNum: "03",
      entryId: "tent_1",
      growbox: "Flower Tent",
      symptomId: "n_def",
      calcKind: "vpd",
    });

    requestFieldGuideDeepLink({
      tab: "diagnostics",
      handbookMode: "invalid" as HandbookMode,
      chapterNum: "   ",
      entryId: " \t\n ",
      growbox: "",
      symptomId: "   ",
      calcKind: "  ",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "diagnostics" });

    // Reject single-digit, 3-digit, non-ASCII digit, selector-injection, and URL-scheme chapterNum values
    const badChapterNums = [
      "3",
      "010",
      "-1",
      "٠٣",
      '10"][data-x="1',
      "javascript:alert(1)",
      "data:text/html,01",
      "//evil.example/01",
    ];
    for (const bad of badChapterNums) {
      requestFieldGuideDeepLink({ tab: "chapters", chapterNum: bad });
      expect(consumeFieldGuideDeepLink()).toEqual({ tab: "chapters" });
    }
  });

  it("ignores invalid tab or non-object link payloads without clobbering a queued handoff", () => {
    requestFieldGuideDeepLink({ tab: "targets", entryId: "tent_keep" });

    requestFieldGuideDeepLink({ tab: "nonexistent" as FieldGuideTabKey, entryId: "tent_drop" });
    requestFieldGuideDeepLink(null as unknown as FieldGuideDeepLink);
    requestFieldGuideDeepLink(undefined as unknown as FieldGuideDeepLink);
    requestFieldGuideDeepLink(["chapters"] as unknown as FieldGuideDeepLink);
    requestFieldGuideDeepLink({ tab: 42 as unknown as FieldGuideTabKey });

    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "targets", entryId: "tent_keep" });
  });

  it("enforces exact 30 s TTL bounds and rejects far-future or non-finite timestamps", () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000_000);

    // Exact 30 s boundary remains valid
    requestFieldGuideDeepLink({ tab: "calculators", calcKind: "dli" });
    vi.advanceTimersByTime(30_000);
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "calculators", calcKind: "dli" });

    // 1 ms past 30 s expires and removes the stored entry
    requestFieldGuideDeepLink({ tab: "calculators", calcKind: "ec" });
    vi.advanceTimersByTime(30_001);
    expect(consumeFieldGuideDeepLink()).toBeNull();
    expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();

    // Minor backward NTP clock skew within 30 s still works
    window.sessionStorage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      JSON.stringify({ tab: "setup", _ts: Date.now() + 5_000 }),
    );
    expect(consumeFieldGuideDeepLink()).toEqual({ tab: "setup" });

    // Far-future timestamps cannot bypass the 30 s TTL
    for (const futureTs of [Date.now() + 30_001, Number.MAX_SAFE_INTEGER]) {
      window.sessionStorage.setItem(
        FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
        JSON.stringify({ tab: "chapters", chapterNum: "10", _ts: futureTs }),
      );
      expect(consumeFieldGuideDeepLink()).toBeNull();
      expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
    }

    // Non-finite or non-numeric timestamps are rejected (including JSON float64 overflow -> Infinity)
    for (const badRaw of [
      JSON.stringify({ tab: "targets" }),
      JSON.stringify({ tab: "targets", _ts: null }),
      JSON.stringify({ tab: "targets", _ts: "10000000" }),
      JSON.stringify({ tab: "targets", _ts: {} }),
      '{"tab":"targets","_ts":1e309}',
      '{"tab":"targets","_ts":-1e309}',
    ]) {
      window.sessionStorage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, badRaw);
      expect(consumeFieldGuideDeepLink()).toBeNull();
    }
  });

  it("cleans up malformed, non-object, and extra-property JSON payloads from sessionStorage", () => {
    vi.useFakeTimers();
    vi.setSystemTime(20_000_000);

    for (const raw of ["{broken", "null", "42", '"chapters"', "[]", "   "]) {
      window.sessionStorage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, raw);
      expect(consumeFieldGuideDeepLink()).toBeNull();
      expect(window.sessionStorage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY)).toBeNull();
    }

    // Strips unexpected keys and invalid optional field types on read
    window.sessionStorage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      '{"_ts":20000000,"tab":"chapters","chapterNum":"07","entryId":123,"growbox":"  ","href":"javascript:alert(1)","__proto__":{"polluted":true}}',
    );
    const consumed = consumeFieldGuideDeepLink();
    expect(consumed).toEqual({ tab: "chapters", chapterNum: "07" });
    expect("href" in (consumed ?? {})).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("normalizes valid sectionAnchor slugs and rejects unsafe or overlong anchors", () => {
    vi.useFakeTimers();
    vi.setSystemTime(25_000_000);

    requestFieldGuideDeepLink({
      tab: "chapters",
      chapterNum: "15",
      sectionAnchor: " #Deterministic-P0P4-Priority-Stack--Lung-Room-Arbitration ",
    });
    expect(consumeFieldGuideDeepLink()).toEqual({
      tab: "chapters",
      chapterNum: "15",
      sectionAnchor: "Deterministic-P0P4-Priority-Stack--Lung-Room-Arbitration",
    });

    for (const badAnchor of [
      "",
      "   ",
      "#",
      "../escape",
      "has space",
      "a/b",
      "javascript:alert(1)",
      "a".repeat(130),
    ]) {
      requestFieldGuideDeepLink({
        tab: "chapters",
        chapterNum: "15",
        sectionAnchor: badAnchor,
      });
      expect(consumeFieldGuideDeepLink()).toEqual({
        tab: "chapters",
        chapterNum: "15",
      });
    }
  });

  it("handles missing window, nullish or throwing sessionStorage, and partial storage stubs safely", () => {
    vi.useFakeTimers();
    vi.setSystemTime(30_000_000);

    // SSR / no window global
    vi.stubGlobal("window", undefined);
    expect(() => requestFieldGuideDeepLink({ tab: "chapters", chapterNum: "10" })).not.toThrow();
    expect(consumeFieldGuideDeepLink()).toBeNull();
    vi.unstubAllGlobals();

    const origDesc = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    try {
      // Nullish window.sessionStorage
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: null,
      });
      expect(() => requestFieldGuideDeepLink({ tab: "targets" })).not.toThrow();
      expect(consumeFieldGuideDeepLink()).toBeNull();

      // Getter throws SecurityError (sandboxed iframe / restricted privacy mode)
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new DOMException("Storage access denied", "SecurityError");
        },
      });
      expect(() => requestFieldGuideDeepLink({ tab: "targets" })).not.toThrow();
      expect(consumeFieldGuideDeepLink()).toBeNull();

      // Partial stub without setItem / getItem
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {},
      });
      expect(() => requestFieldGuideDeepLink({ tab: "targets" })).not.toThrow();
      expect(consumeFieldGuideDeepLink()).toBeNull();

      // Partial stub with getItem but no removeItem still parses cleanly
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
          getItem: () => JSON.stringify({ tab: "ai_check", _ts: Date.now() }),
        },
      });
      expect(consumeFieldGuideDeepLink()).toEqual({ tab: "ai_check" });

      // Throwing removeItem fails closed instead of looping forever
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        value: {
          getItem: () => JSON.stringify({ tab: "ai_check", _ts: Date.now() }),
          removeItem: () => {
            throw new DOMException("Read-only", "SecurityError");
          },
        },
      });
      expect(consumeFieldGuideDeepLink()).toBeNull();
    } finally {
      if (origDesc) {
        Object.defineProperty(window, "sessionStorage", origDesc);
      }
    }
  });
});
