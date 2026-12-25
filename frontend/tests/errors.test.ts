import assert from "node:assert/strict";
import { test } from "vitest";

import { defaultErrorFallback, extractHaErrorMessage } from "../src/errors.ts";

test("extractHaErrorMessage unwraps Home Assistant WS objects, Errors, and fallbacks", () => {
  assert.equal(extractHaErrorMessage(new Error("boom")), "boom");
  assert.equal(extractHaErrorMessage(new TypeError("")), "TypeError");
  const namelessErr = new Error("   ");
  namelessErr.name = "";
  assert.equal(extractHaErrorMessage(namelessErr, "Custom fallback"), "Custom fallback");

  // Home Assistant callWS / callService plain error objects (never "[object Object]")
  assert.equal(
    extractHaErrorMessage({
      code: "home_assistant_error",
      message: "OpenAI response incomplete: max output tokens reached",
    }),
    "OpenAI response incomplete: max output tokens reached",
  );
  assert.equal(extractHaErrorMessage({ message: "   ", code: "rate_limited" }), "rate_limited");
  assert.equal(extractHaErrorMessage({ error: { message: "Nested HA error" } }), "Nested HA error");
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
  assert.equal(extractHaErrorMessage({ code: "   " }), '{"code":"   "}');
  assert.equal(extractHaErrorMessage({ detail: 42 }), '{"detail":42}');

  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(extractHaErrorMessage(circular, "Fallback"), "Fallback");

  assert.equal(extractHaErrorMessage("  plain error  "), "plain error");
  assert.equal(extractHaErrorMessage("   "), "Unknown error");
  assert.equal(extractHaErrorMessage(null), "Unknown error");
  assert.equal(extractHaErrorMessage(undefined), "Unknown error");
  assert.equal(extractHaErrorMessage(404), "Unknown error");
  assert.equal(extractHaErrorMessage({}), "Unknown error");

  // Localized fallback error labels
  assert.equal(defaultErrorFallback(), "Unknown error");
  assert.equal(defaultErrorFallback("en-US"), "Unknown error");
  assert.equal(defaultErrorFallback("de"), "Unbekannter Fehler");
  assert.equal(defaultErrorFallback("de-CH"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage(null, undefined, "de"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage("   ", undefined, "de-AT"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage(namelessErr, undefined, "de"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage(circular, undefined, "de"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage(404, undefined, "de"), "Unbekannter Fehler");
  assert.equal(extractHaErrorMessage({}, undefined, "en"), "Unknown error");
  assert.equal(extractHaErrorMessage(null, "Explicit fallback", "de"), "Explicit fallback");
});
