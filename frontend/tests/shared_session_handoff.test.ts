import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_HANDOFF_TTL_MS,
  getSessionStorage,
  isHandoffExpired,
  nonEmptyString,
} from "../src/shared/session_handoff.ts";

describe("shared/session_handoff", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns window.sessionStorage when available and null when absent or throwing", () => {
    expect(getSessionStorage()).toBe(window.sessionStorage);

    const origDescriptor = Object.getOwnPropertyDescriptor(window, "sessionStorage");
    try {
      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          return undefined;
        },
      });
      expect(getSessionStorage()).toBeNull();

      Object.defineProperty(window, "sessionStorage", {
        configurable: true,
        get() {
          throw new DOMException("SecurityError");
        },
      });
      expect(getSessionStorage()).toBeNull();
    } finally {
      if (origDescriptor) {
        Object.defineProperty(window, "sessionStorage", origDescriptor);
      }
    }

    vi.stubGlobal("window", undefined);
    try {
      expect(getSessionStorage()).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("trims non-empty strings and rejects blank or non-string values", () => {
    expect(nonEmptyString("  abc  ")).toBe("abc");
    expect(nonEmptyString("   ")).toBeUndefined();
    expect(nonEmptyString("")).toBeUndefined();
    expect(nonEmptyString(null)).toBeUndefined();
    expect(nonEmptyString(42)).toBeUndefined();
  });

  it("evaluates handoff timestamp expiration symmetrically against TTL", () => {
    const now = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);

    expect(DEFAULT_HANDOFF_TTL_MS).toBe(30_000);
    expect(isHandoffExpired(now)).toBe(false);
    expect(isHandoffExpired(now - 30_000)).toBe(false);
    expect(isHandoffExpired(now + 30_000)).toBe(false);
    expect(isHandoffExpired(now - 30_001)).toBe(true);
    expect(isHandoffExpired(now + 30_001)).toBe(true);
    expect(isHandoffExpired(now - 500, 1_000)).toBe(false);
    expect(isHandoffExpired(now - 1_500, 1_000)).toBe(true);
    expect(isHandoffExpired("1700000000000")).toBe(true);
    expect(isHandoffExpired(Number.NaN)).toBe(true);
    expect(isHandoffExpired(Number.POSITIVE_INFINITY)).toBe(true);
    expect(isHandoffExpired(now, -1)).toBe(true);
    expect(isHandoffExpired(now, Number.NaN)).toBe(true);
  });
});
