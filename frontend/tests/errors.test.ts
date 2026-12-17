import assert from "node:assert/strict";
import test from "node:test";

import { extractHaErrorMessage } from "../src/errors.ts";

test("extractHaErrorMessage unwraps Home Assistant WS objects, Errors, and fallbacks", () => {
  // Standard Error instances
  assert.equal(extractHaErrorMessage(new Error("boom")), "boom");
  assert.equal(extractHaErrorMessage(new TypeError("")), "TypeError");

  // Home Assistant callWS / callService plain error objects (W-44: never "[object Object]")
  assert.equal(
    extractHaErrorMessage({
      code: "home_assistant_error",
      message: "OpenAI response incomplete: max output tokens reached",
    }),
    "OpenAI response incomplete: max output tokens reached",
  );
  assert.equal(
    extractHaErrorMessage({ error: { message: "Nested HA error" } }),
    "Nested HA error",
  );
  assert.equal(
    extractHaErrorMessage({ error: "Direct error string" }),
    "Direct error string",
  );
  assert.equal(
    extractHaErrorMessage({ code: "unauthorized" }),
    "unauthorized",
  );
  assert.equal(
    extractHaErrorMessage({ detail: 42 }),
    '{"detail":42}',
  );

  // Circular object falls back cleanly
  const circular: Record<string, unknown> = {};
  circular.self = circular;
  assert.equal(extractHaErrorMessage(circular, "Fallback"), "Fallback");

  // Primitives and empty values
  assert.equal(extractHaErrorMessage("  plain error  "), "plain error");
  assert.equal(extractHaErrorMessage("   "), "Unknown error");
  assert.equal(extractHaErrorMessage(null), "Unknown error");
  assert.equal(extractHaErrorMessage(undefined), "Unknown error");
  assert.equal(extractHaErrorMessage({}), "Unknown error");
});
