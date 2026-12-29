import assert from "node:assert/strict";
import { describe, test } from "vitest";

import { defaultErrorFallback, extractHaErrorMessage } from "../src/errors.ts";

describe("defaultErrorFallback", () => {
  test("returns localized fallback labels for default, English, and German locale tags", () => {
    assert.equal(defaultErrorFallback(), "Unknown error");
    assert.equal(defaultErrorFallback("en-US"), "Unknown error");
    assert.equal(defaultErrorFallback("de"), "Unbekannter Fehler");
    assert.equal(defaultErrorFallback("de-CH"), "Unbekannter Fehler");
  });
});

describe("extractHaErrorMessage", () => {
  test("unwraps native Error messages, name fallbacks, and nameless errors", () => {
    assert.equal(extractHaErrorMessage(new Error("boom")), "boom");
    assert.equal(extractHaErrorMessage(new TypeError("")), "TypeError");

    const namelessErr = new Error("   ");
    namelessErr.name = "";
    assert.equal(extractHaErrorMessage(namelessErr, "Custom fallback"), "Custom fallback");
    assert.equal(extractHaErrorMessage(namelessErr, undefined, "de"), "Unbekannter Fehler");
  });

  test("unwraps Home Assistant WS/service plain objects and respects nested key precedence", () => {
    // Home Assistant callWS / callService plain error objects must never stringify to "[object Object]".
    assert.equal(
      extractHaErrorMessage({
        code: "home_assistant_error",
        message: "OpenAI response incomplete: max output tokens reached",
      }),
      "OpenAI response incomplete: max output tokens reached",
    );
    assert.equal(extractHaErrorMessage({ message: "   ", code: "rate_limited" }), "rate_limited");
    assert.equal(
      extractHaErrorMessage({ error: { message: "Nested HA error" } }),
      "Nested HA error",
    );
    assert.equal(
      extractHaErrorMessage({ error: { message: "   " }, code: "nested_blank" }),
      "nested_blank",
    );
    assert.equal(
      extractHaErrorMessage({ error: { detail: "no message" }, code: "nested_nonstring" }),
      "nested_nonstring",
    );
    assert.equal(extractHaErrorMessage({ error: "Direct error string" }), "Direct error string");
    assert.equal(
      extractHaErrorMessage({ error: "   ", code: "blank_nested_str" }),
      "blank_nested_str",
    );
    assert.equal(extractHaErrorMessage({ code: "unauthorized" }), "unauthorized");

    // Precedence across structured error keys: message > error > errors > cause > code.
    assert.equal(
      extractHaErrorMessage({
        message: "Top message",
        error: "Nested error",
        errors: ["List error"],
        cause: "Root cause",
        code: "err_code",
      }),
      "Top message",
    );
    assert.equal(
      extractHaErrorMessage({
        message: "   ",
        error: "Nested error",
        errors: ["List error"],
        cause: "Root cause",
        code: "err_code",
      }),
      "Nested error",
    );
    assert.equal(
      extractHaErrorMessage({
        error: "   ",
        errors: ["First issue", "Second issue"],
        cause: "Root cause",
        code: "err_code",
      }),
      "First issue; Second issue",
    );
    assert.equal(
      extractHaErrorMessage({
        errors: [],
        cause: "Root cause",
        code: "err_code",
      }),
      "Root cause",
    );
    assert.equal(extractHaErrorMessage({ cause: "   ", code: "err_code" }), "err_code");
  });

  test("falls back to JSON serialization for unrecognized objects and guards circular graphs", () => {
    assert.equal(extractHaErrorMessage({ code: "   " }), '{"code":"   "}');
    assert.equal(extractHaErrorMessage({ detail: 42 }), '{"detail":42}');

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    assert.equal(extractHaErrorMessage(circular, "Fallback"), "Fallback");
    assert.equal(extractHaErrorMessage(circular, undefined, "de"), "Unbekannter Fehler");
  });

  test("handles strings, primitives, empty objects, localized fallbacks, and bounded array fan-out", () => {
    assert.equal(extractHaErrorMessage("  plain error  "), "plain error");
    assert.equal(extractHaErrorMessage("   "), "Unknown error");
    assert.equal(extractHaErrorMessage(null), "Unknown error");
    assert.equal(extractHaErrorMessage(undefined), "Unknown error");
    assert.equal(extractHaErrorMessage(404), "Unknown error");
    assert.equal(extractHaErrorMessage({}), "Unknown error");

    assert.equal(extractHaErrorMessage(null, undefined, "de"), "Unbekannter Fehler");
    assert.equal(extractHaErrorMessage("   ", undefined, "de-AT"), "Unbekannter Fehler");
    assert.equal(extractHaErrorMessage(404, undefined, "de"), "Unbekannter Fehler");
    assert.equal(extractHaErrorMessage({}, undefined, "en"), "Unknown error");
    assert.equal(extractHaErrorMessage(null, "Explicit fallback", "de"), "Explicit fallback");

    // Array extraction caps fan-out at 10 entries to prevent oversized error banners.
    const twelveItems = Array.from({ length: 12 }, (_, idx) => `item-${idx + 1}`);
    assert.equal(
      extractHaErrorMessage(twelveItems),
      "item-1; item-2; item-3; item-4; item-5; item-6; item-7; item-8; item-9; item-10",
    );
  });
});
