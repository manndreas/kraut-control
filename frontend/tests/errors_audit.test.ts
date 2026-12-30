import assert from "node:assert/strict";
import vm from "node:vm";
import { describe, test } from "vitest";

import { defaultErrorFallback, extractHaErrorMessage } from "../src/errors.ts";

describe("defaultErrorFallback", () => {
  test("handles empty, padded, underscore, and non-German language tags", () => {
    assert.equal(defaultErrorFallback(null), "Unknown error");
    assert.equal(defaultErrorFallback(""), "Unknown error");
    assert.equal(defaultErrorFallback("   "), "Unknown error");
    assert.equal(defaultErrorFallback("fr-FR"), "Unknown error");
    assert.equal(defaultErrorFallback("DE_AT"), "Unbekannter Fehler");
    assert.equal(defaultErrorFallback("  de-de  "), "Unbekannter Fehler");
  });
});

describe("extractHaErrorMessage fallback and whitespace handling", () => {
  test("trims explicit fallback and replaces blank or placeholder fallbacks with localized default", () => {
    assert.equal(extractHaErrorMessage(null, "  Custom fallback  "), "Custom fallback");
    assert.equal(extractHaErrorMessage(null, ""), "Unknown error");
    assert.equal(extractHaErrorMessage(null, "   ", "de"), "Unbekannter Fehler");
    assert.equal(extractHaErrorMessage(null, "\t\n\u00a0", "en"), "Unknown error");
    assert.equal(extractHaErrorMessage(null, "[object Object]", "de"), "Unbekannter Fehler");
    assert.equal(extractHaErrorMessage("\r\n\t \u00a0 ", undefined, "de"), "Unbekannter Fehler");
  });

  test("rejects [object Object] leaks across strings, Errors, plain objects, and toJSON", () => {
    assert.equal(extractHaErrorMessage("[object Object]"), "Unknown error");
    assert.equal(
      extractHaErrorMessage("  [object Object]  ", undefined, "de"),
      "Unbekannter Fehler",
    );
    assert.equal(extractHaErrorMessage({ message: "[object Object]" }), "Unknown error");
    assert.equal(
      extractHaErrorMessage({ message: "[object Object]", code: "unauthorized" }),
      "Unauthorized",
    );
    assert.equal(
      extractHaErrorMessage({ error: "[object Object]", code: "service_error" }),
      "service_error",
    );
    assert.equal(extractHaErrorMessage({ toJSON: () => "[object Object]" }), "Unknown error");
    assert.equal(extractHaErrorMessage(new Error("[object Object]")), "Error");
    assert.equal(
      extractHaErrorMessage(new Error("[object Object]", { cause: "Real cause" })),
      "Real cause",
    );
    const nameless = new Error("[object Object]");
    nameless.name = "   ";
    assert.equal(extractHaErrorMessage(nameless), "Unknown error");
  });
});

describe("extractHaErrorMessage Error, DOMException, cause, and AggregateError", () => {
  test("handles DOMException and cross-realm Error/DOMException instances", () => {
    assert.equal(
      extractHaErrorMessage(new DOMException("The operation was aborted", "AbortError")),
      "The operation was aborted",
    );
    assert.equal(extractHaErrorMessage(new DOMException("", "AbortError")), "AbortError");
    assert.equal(
      extractHaErrorMessage(new DOMException("   ", "NotAllowedError")),
      "NotAllowedError",
    );

    const crossRealmTypeError = vm.runInNewContext('new TypeError("")');
    assert.equal(crossRealmTypeError instanceof Error, false);
    assert.equal(extractHaErrorMessage(crossRealmTypeError), "TypeError");

    const crossRealmWithMsg = vm.runInNewContext('new Error("  cross realm  ")');
    assert.equal(extractHaErrorMessage(crossRealmWithMsg), "cross realm");

    const domExceptionLike = {
      [Symbol.toStringTag]: "DOMException",
      name: "QuotaExceededError",
      message: "",
      code: 22,
    };
    assert.equal(extractHaErrorMessage(domExceptionLike), "QuotaExceededError");
  });

  test("handles malformed Error message and name fields without crashing", () => {
    const trimmedNameErr = new Error("   ");
    trimmedNameErr.name = "  CustomError  ";
    assert.equal(extractHaErrorMessage(trimmedNameErr), "CustomError");

    const blankNameErr = new Error("   ");
    blankNameErr.name = "   ";
    assert.equal(extractHaErrorMessage(blankNameErr, "Fallback"), "Fallback");

    const mutatedErr = new Error("initial");
    Object.defineProperty(mutatedErr, "message", { value: 123 });
    assert.equal(extractHaErrorMessage(mutatedErr), "Error");

    const nonStringNameErr = new Error("");
    Object.defineProperty(nonStringNameErr, "name", { value: 404 });
    assert.equal(extractHaErrorMessage(nonStringNameErr, "Fallback"), "Fallback");

    const codedErr = Object.assign(new Error(""), { code: "ECONNREFUSED" });
    assert.equal(extractHaErrorMessage(codedErr), "ECONNREFUSED");
  });

  test("unwraps nested Error.cause chains when outer message is blank", () => {
    assert.equal(
      extractHaErrorMessage(new Error("", { cause: new Error("Network down") })),
      "Network down",
    );
    assert.equal(
      extractHaErrorMessage(
        new Error("   ", { cause: { code: "unauthorized", message: "Token expired" } }),
      ),
      "Token expired",
    );
    assert.equal(
      extractHaErrorMessage(new Error("", { cause: new Error("", { cause: "Deep root cause" }) })),
      "Deep root cause",
    );
    assert.equal(
      extractHaErrorMessage(new Error("Primary message", { cause: new Error("Secondary") })),
      "Primary message",
    );
    assert.equal(extractHaErrorMessage(new Error("", { cause: null })), "Error");

    const cyclicCause = new Error("");
    (cyclicCause as { cause?: unknown }).cause = cyclicCause;
    assert.equal(extractHaErrorMessage(cyclicCause), "Error");
  });

  test("unwraps AggregateError entries and deduplicates messages", () => {
    assert.equal(
      extractHaErrorMessage(new AggregateError([new Error("disk full"), new Error("timeout")])),
      "disk full; timeout",
    );
    assert.equal(
      extractHaErrorMessage(new AggregateError([new Error("same"), new Error("same")])),
      "same",
    );
    assert.equal(
      extractHaErrorMessage(new AggregateError([null, { code: "rate_limited" }])),
      "rate_limited",
    );
    assert.equal(
      extractHaErrorMessage(new AggregateError([new Error("inner")], "Summary failure")),
      "Summary failure",
    );
    assert.equal(extractHaErrorMessage(new AggregateError([])), "AggregateError");
    assert.equal(
      extractHaErrorMessage(new AggregateError([], "", { cause: "Underlying cause" })),
      "Underlying cause",
    );

    const cyclicAgg = new AggregateError([]);
    (cyclicAgg.errors as unknown[]).push(cyclicAgg);
    assert.equal(extractHaErrorMessage(cyclicAgg), "AggregateError");
  });
});

describe("extractHaErrorMessage nested objects, arrays, primitives, and serialization", () => {
  test("extracts nested HA error structures, non-string fields, and null-prototype objects", () => {
    assert.equal(extractHaErrorMessage({ error: { code: "unauthorized" } }), "Unauthorized");
    assert.equal(
      extractHaErrorMessage({ error: { error: { message: "Deeply nested" } } }),
      "Deeply nested",
    );
    assert.equal(extractHaErrorMessage({ error: new TypeError("") }), "TypeError");
    assert.equal(
      extractHaErrorMessage({ message: 42, code: "invalid_format" }),
      "Invalid request format",
    );
    assert.equal(extractHaErrorMessage({ message: new Error("Wrapped error") }), "Wrapped error");
    assert.equal(
      extractHaErrorMessage({ message: ["Field A invalid", "Field B invalid"] }),
      "Field A invalid; Field B invalid",
    );
    assert.equal(extractHaErrorMessage({ code: 500, message: "" }), '{"code":500,"message":""}');

    const nullProtoEmpty = Object.create(null) as Record<string, unknown>;
    assert.equal(extractHaErrorMessage(nullProtoEmpty), "Unknown error");

    const nullProtoWithMsg = Object.create(null) as Record<string, unknown>;
    nullProtoWithMsg.message = "  null proto message  ";
    assert.equal(extractHaErrorMessage(nullProtoWithMsg), "null proto message");
  });

  test("handles arrays, bounded fan-out, primitives, and toJSON edge cases", () => {
    assert.equal(extractHaErrorMessage([]), "Unknown error");
    assert.equal(extractHaErrorMessage([null, undefined, {}]), "Unknown error");
    assert.equal(extractHaErrorMessage([new Error("first"), "  second  "]), "first; second");

    const hugeSparse = new Array<unknown>(1_000_000);
    hugeSparse[0] = "early";
    assert.equal(extractHaErrorMessage(hugeSparse), "early");

    assert.equal(extractHaErrorMessage(false), "Unknown error");
    assert.equal(extractHaErrorMessage(true), "Unknown error");
    assert.equal(extractHaErrorMessage(0), "Unknown error");
    assert.equal(extractHaErrorMessage(Number.NaN), "Unknown error");
    assert.equal(extractHaErrorMessage(123n), "Unknown error");
    assert.equal(extractHaErrorMessage(Symbol("err")), "Unknown error");
    assert.equal(
      extractHaErrorMessage(() => "ignored"),
      "Unknown error",
    );

    assert.equal(extractHaErrorMessage(new Date(Number.NaN)), "Unknown error");
    assert.equal(extractHaErrorMessage({ toJSON: () => undefined }), "Unknown error");
    assert.equal(extractHaErrorMessage({ toJSON: () => null }), "Unknown error");
    assert.equal(extractHaErrorMessage({ toJSON: () => [] }), "Unknown error");
    assert.equal(extractHaErrorMessage({ toJSON: () => "   " }), "Unknown error");
    assert.equal(extractHaErrorMessage({ toJSON: () => "  from toJSON  " }), "from toJSON");
    assert.equal(extractHaErrorMessage(new String("  boxed string  ")), "boxed string");
    assert.equal(extractHaErrorMessage(new String("   ")), "Unknown error");
    assert.equal(extractHaErrorMessage({ count: 10n }, "BigInt fallback"), "BigInt fallback");
    assert.equal(extractHaErrorMessage({ message: "ok", count: 10n }), "ok");
  });
});

describe("extractHaErrorMessage hostile, cyclic, and deeply nested inputs", () => {
  test("never throws on throwing getters, stateful getters, hostile Proxies, or revoked Proxies", () => {
    const throwingMessageWithCode = {
      get message() {
        throw new Error("getter failure");
      },
      code: "safe_code",
    };
    assert.equal(extractHaErrorMessage(throwingMessageWithCode), "safe_code");

    const throwingTag = {
      get [Symbol.toStringTag]() {
        throw new Error("tag failure");
      },
      get toJSON() {
        throw new Error("toJSON failure");
      },
    };
    assert.equal(extractHaErrorMessage(throwingTag, "Safe fallback"), "Safe fallback");

    let readCount = 0;
    const oneShotGetter = {
      get message() {
        readCount += 1;
        return readCount === 1 ? "  read once  " : "";
      },
    };
    assert.equal(extractHaErrorMessage(oneShotGetter), "read once");
    assert.equal(readCount, 1);

    const hostileProxy = new Proxy(
      {},
      {
        get() {
          throw new Error("get trap");
        },
        getPrototypeOf() {
          throw new Error("proto trap");
        },
        ownKeys() {
          throw new Error("keys trap");
        },
      },
    );
    assert.equal(extractHaErrorMessage(hostileProxy, "Proxy fallback"), "Proxy fallback");

    const revocableObj = Proxy.revocable({}, {});
    revocableObj.revoke();
    assert.equal(extractHaErrorMessage(revocableObj.proxy, "Revoked obj"), "Revoked obj");

    const revocableArr = Proxy.revocable<unknown[]>([], {});
    revocableArr.revoke();
    assert.equal(extractHaErrorMessage(revocableArr.proxy, "Revoked arr"), "Revoked arr");

    const throwingIndexArr: unknown[] = [];
    Object.defineProperty(throwingIndexArr, 0, {
      get() {
        throw new Error("index 0 boom");
      },
      enumerable: true,
    });
    throwingIndexArr[1] = "recovered item";
    assert.equal(extractHaErrorMessage(throwingIndexArr), "recovered item");

    const hostileLenArrayProxy = new Proxy<unknown[]>([], {
      get(_target, prop) {
        if (prop === "length") {
          throw new Error("length boom");
        }
        return undefined;
      },
    });
    assert.equal(
      extractHaErrorMessage(hostileLenArrayProxy, "Arr len fallback"),
      "Arr len fallback",
    );
  });

  test("guards against cyclic graphs and excessive nesting depth", () => {
    const cyclicError: Record<string, unknown> = {};
    cyclicError.error = cyclicError;
    assert.equal(extractHaErrorMessage(cyclicError, "Cyclic fallback"), "Cyclic fallback");

    const cyclicArr: unknown[] = [];
    cyclicArr.push(cyclicArr);
    assert.equal(extractHaErrorMessage(cyclicArr, "Cyclic arr"), "Cyclic arr");

    let deepObj: Record<string, unknown> = { message: "too deep" };
    for (let i = 0; i < 20; i += 1) {
      deepObj = { error: deepObj };
    }
    assert.equal(extractHaErrorMessage(deepObj), JSON.stringify(deepObj));

    let deepCause: Error = new Error("hidden root");
    for (let i = 0; i < 20; i += 1) {
      deepCause = new Error("", { cause: deepCause });
    }
    assert.equal(extractHaErrorMessage(deepCause), "Error");
  });
});
