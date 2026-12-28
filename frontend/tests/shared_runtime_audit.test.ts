import { clearTimeout as nodeClearTimeout, setTimeout as nodeSetTimeout } from "node:timers";
import { describe, expect, it, vi } from "vitest";

import { unrefTimer } from "../src/shared/runtime.ts";

describe("shared/runtime unrefTimer", () => {
  it("invokes .unref() with preserved receiver binding on plain, prototype, and null-prototype handles", () => {
    const receivers: unknown[] = [];
    const plain = {
      unref(this: unknown): void {
        receivers.push(this);
      },
    };
    unrefTimer(plain);
    expect(receivers).toEqual([plain]);

    class FakeTimer {
      #refed = true;
      get refed(): boolean {
        return this.#refed;
      }
      unref(): this {
        this.#refed = false;
        return this;
      }
    }
    const instance = new FakeTimer();
    unrefTimer(instance);
    expect(instance.refed).toBe(false);

    const nullProto = Object.create(null) as { unref: () => void };
    const nullProtoUnref = vi.fn();
    nullProto.unref = nullProtoUnref;
    unrefTimer(nullProto);
    expect(nullProtoUnref).toHaveBeenCalledTimes(1);
    expect(nullProtoUnref.mock.contexts[0]).toBe(nullProto);
  });

  it("unrefs real Node timers and safely handles DOM environment timer handles", () => {
    const nodeHandle = nodeSetTimeout(() => {}, 60_000);
    try {
      expect(nodeHandle.hasRef()).toBe(true);
      unrefTimer(nodeHandle);
      expect(nodeHandle.hasRef()).toBe(false);
    } finally {
      nodeClearTimeout(nodeHandle);
    }

    const envHandle = setTimeout(() => {}, 60_000);
    try {
      expect(() => unrefTimer(envHandle)).not.toThrow();
    } finally {
      clearTimeout(envHandle);
    }
  });

  it("reads an unref getter only once and ignores shadowed .call properties", () => {
    let reads = 0;
    let invoked = 0;
    const fn = Object.assign(
      function (this: unknown): void {
        invoked += 1;
        expect(this).toBe(handle);
      },
      {
        call: () => {
          throw new Error("should not invoke shadowed .call");
        },
      },
    );
    const handle = {
      get unref() {
        reads += 1;
        return fn;
      },
    };

    unrefTimer(handle);
    expect(reads).toBe(1);
    expect(invoked).toBe(1);
  });

  it("ignores primitive, nullish, callable, and non-callable .unref values without throwing", () => {
    const primitives: unknown[] = [
      null,
      undefined,
      0,
      42,
      Number.NaN,
      "",
      "timer-1",
      false,
      true,
      Symbol("timer"),
      1n,
      () => {},
    ];
    for (const value of primitives) {
      expect(() => unrefTimer(value)).not.toThrow();
    }

    const nonCallableHandles: unknown[] = [
      {},
      { unref: undefined },
      { unref: null },
      { unref: false },
      { unref: true },
      { unref: 0 },
      { unref: 123 },
      { unref: "unref" },
      { unref: {} },
      [],
    ];
    for (const value of nonCallableHandles) {
      expect(() => unrefTimer(value)).not.toThrow();
    }
  });

  it("swallows errors from throwing getters, throwing .unref() methods, and revoked proxies", () => {
    const throwingGetter = {
      get unref(): never {
        throw new Error("getter denied");
      },
    };
    expect(() => unrefTimer(throwingGetter)).not.toThrow();

    const throwingMethod = {
      unref(): never {
        throw new Error("unref unsupported");
      },
    };
    expect(() => unrefTimer(throwingMethod)).not.toThrow();

    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(() => unrefTimer(proxy)).not.toThrow();
  });
});
