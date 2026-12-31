import { describe, expect, it } from "vitest";

import {
  clampPercent,
  cleanString,
  isPlainRecord,
  lookupOwnState,
  optText,
  ownAttrString,
  safeNonNegativeInt,
  toDomIdSuffix,
} from "../src/shared/guards.ts";
import type { HassEntityState } from "../src/types.ts";

describe("shared/guards", () => {
  it("normalizes strings with cleanString and optText", () => {
    expect(cleanString("  hello  ")).toBe("hello");
    expect(cleanString("   ")).toBe("");
    expect(cleanString(null)).toBe("");
    expect(cleanString(undefined)).toBe("");
    expect(cleanString(42)).toBe("");

    expect(optText("  world  ")).toBe("world");
    expect(optText("   ")).toBeNull();
    expect(optText("")).toBeNull();
    expect(optText(null)).toBeNull();
    expect(optText(123)).toBeNull();
  });

  it("distinguishes plain object records from primitives, null, and arrays", () => {
    expect(isPlainRecord({})).toBe(true);
    expect(isPlainRecord({ a: 1 })).toBe(true);
    expect(isPlainRecord(Object.create(null))).toBe(true);
    expect(isPlainRecord(null)).toBe(false);
    expect(isPlainRecord(undefined)).toBe(false);
    expect(isPlainRecord([])).toBe(false);
    expect(isPlainRecord("text")).toBe(false);
    expect(isPlainRecord(0)).toBe(false);
  });

  it("reads own HA entity states and attribute strings without prototype leakage", () => {
    const stateObj: HassEntityState = { state: "on", attributes: { brightness: 128 } };
    const states: Record<string, HassEntityState | undefined> = {
      "light.tent": stateObj,
    };

    expect(lookupOwnState(states, " light.tent ")).toBe(stateObj);
    expect(lookupOwnState(states, "toString")).toBeUndefined();
    expect(lookupOwnState(states, "constructor")).toBeUndefined();
    expect(lookupOwnState(states, "   ")).toBeUndefined();
    expect(lookupOwnState(states, null)).toBeUndefined();
    expect(lookupOwnState(undefined, "light.tent")).toBeUndefined();
    expect(lookupOwnState(null, "light.tent")).toBeUndefined();

    const attrs: Record<string, unknown> = {
      mode: "autopilot",
      count: 3,
      flag: false,
      empty: null,
      missing: undefined,
    };
    expect(ownAttrString(attrs, "mode")).toBe("autopilot");
    expect(ownAttrString(attrs, "count")).toBe("3");
    expect(ownAttrString(attrs, "flag")).toBe("false");
    expect(ownAttrString(attrs, "empty")).toBe("");
    expect(ownAttrString(attrs, "missing")).toBe("");
    expect(ownAttrString(attrs, "toString")).toBe("");
    expect(ownAttrString(undefined, "mode")).toBe("");
    expect(ownAttrString(null, "mode")).toBe("");
  });

  it("normalizes non-negative ints, percentages, and DOM ID suffixes safely", () => {
    expect(safeNonNegativeInt(5.9)).toBe(5);
    expect(safeNonNegativeInt(1)).toBe(1);
    expect(safeNonNegativeInt(0)).toBe(0);
    expect(safeNonNegativeInt(-4)).toBe(0);
    expect(safeNonNegativeInt(Number.NaN)).toBe(0);
    expect(safeNonNegativeInt(Number.POSITIVE_INFINITY)).toBe(0);
    expect(safeNonNegativeInt("5")).toBe(0);

    expect(clampPercent(-10)).toBe(0);
    expect(clampPercent(-0)).toBe(0);
    expect(Object.is(clampPercent(-0), 0)).toBe(true);
    expect(clampPercent(Number.NaN)).toBe(0);
    expect(clampPercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampPercent(42.5)).toBe(42.5);
    expect(clampPercent(100)).toBe(100);
    expect(clampPercent(140)).toBe(100);

    expect(toDomIdSuffix("entry-42_ok")).toBe("entry-42_ok");
    expect(toDomIdSuffix("a b%c\n\u0000\u007f")).toBe("a%20b%25c%0a%00%7f");
  });
});
