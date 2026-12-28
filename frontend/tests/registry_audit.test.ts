import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defineElementOnce, registerCustomCard } from "../src/registry.ts";
import type { CustomCardRegistration } from "../src/types.ts";

describe("defineElementOnce", () => {
  it("registers a tag once and skips customElements.define on duplicate calls", () => {
    const tag = "kc-registry-once-check";
    class FirstEl extends HTMLElement {}
    class SecondEl extends HTMLElement {}

    const defineSpy = vi.spyOn(customElements, "define");
    defineElementOnce(tag, FirstEl);
    expect(customElements.get(tag)).toBe(FirstEl);
    expect(defineSpy).toHaveBeenCalledTimes(1);

    defineElementOnce(tag, SecondEl);
    expect(customElements.get(tag)).toBe(FirstEl);
    expect(defineSpy).toHaveBeenCalledTimes(1);
  });

  it("no-ops when customElements is absent, null, primitive, or incomplete", () => {
    class SsrEl extends HTMLElement {}
    const defineSpy = vi.fn();

    for (const invalidRegistry of [
      undefined,
      null,
      "unavailable",
      {},
      { define: defineSpy },
      { get: () => undefined },
    ]) {
      vi.stubGlobal("customElements", invalidRegistry);
      expect(() => defineElementOnce("kc-registry-invalid-env", SsrEl)).not.toThrow();
    }
    expect(defineSpy).not.toHaveBeenCalled();
  });

  it("tolerates a concurrent registration race when customElements.define throws after the tag is registered", () => {
    const tag = "kc-registry-race-tag";
    class WinnerEl extends HTMLElement {}
    class LoserEl extends HTMLElement {}

    const registered = new Map<string, CustomElementConstructor>();
    const racingRegistry = {
      get: vi.fn((name: string) => registered.get(name)),
      define: vi.fn((name: string, _ctor: CustomElementConstructor) => {
        // Simulate a concurrent bundle load registering the tag before this define completes.
        registered.set(name, WinnerEl);
        throw new DOMException(
          `Failed to execute 'define' on 'CustomElementRegistry': the name "${name}" has already been used`,
          "NotSupportedError",
        );
      }),
    };

    vi.stubGlobal("customElements", racingRegistry);
    expect(() => defineElementOnce(tag, LoserEl)).not.toThrow();
    expect(racingRegistry.define).toHaveBeenCalledTimes(1);
    expect(registered.get(tag)).toBe(WinnerEl);
  });

  it("rethrows genuine define errors for invalid tag names and reused constructors", () => {
    class InvalidTagEl extends HTMLElement {}
    expect(() => defineElementOnce("invalidtag", InvalidTagEl)).toThrow(DOMException);

    class SharedCtorEl extends HTMLElement {}
    defineElementOnce("kc-registry-shared-a", SharedCtorEl);
    expect(() => defineElementOnce("kc-registry-shared-b", SharedCtorEl)).toThrow(DOMException);
    expect(customElements.get("kc-registry-shared-b")).toBeUndefined();
  });
});

describe("registerCustomCard", () => {
  let savedCustomCards: CustomCardRegistration[] | undefined;

  beforeEach(() => {
    savedCustomCards = window.customCards;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.customCards = savedCustomCards;
  });

  it("no-ops when window is undefined or null", () => {
    const card: CustomCardRegistration = {
      type: "kc-registry-ssr-card",
      name: "SSR Card",
      description: "Non-browser environment",
    };

    vi.stubGlobal("window", undefined);
    expect(() => registerCustomCard(card)).not.toThrow();

    vi.stubGlobal("window", null);
    expect(() => registerCustomCard(card)).not.toThrow();
  });

  it("ignores cards with empty or whitespace-only type without mutating window.customCards", () => {
    const initial: CustomCardRegistration[] = [];
    window.customCards = initial;

    registerCustomCard({ type: "", name: "Empty", description: "Empty type" });
    registerCustomCard({ type: "   ", name: "Blank", description: "Whitespace type" });

    expect(window.customCards).toBe(initial);
    expect(window.customCards).toHaveLength(0);
  });

  it("reinitializes window.customCards when uninitialized or corrupted to a non-array value", () => {
    const card: CustomCardRegistration = {
      type: "kc-registry-recovery-card",
      name: "Recovery Card",
      description: "Recovers from non-array window.customCards",
    };

    const windowRecord = window as unknown as { customCards?: unknown };
    for (const invalidValue of [undefined, null, {}, "corrupt", 42, true]) {
      windowRecord.customCards = invalidValue;
      expect(() => registerCustomCard(card)).not.toThrow();
      expect(Array.isArray(window.customCards)).toBe(true);
      expect(window.customCards).toEqual([card]);
    }
  });

  it("survives malformed entries and sparse holes in shared window.customCards", () => {
    const otherCard: CustomCardRegistration = {
      type: "third-party-card",
      name: "Third Party",
      description: "Existing external card",
    };
    const nullProtoObj = Object.create(null) as Record<string, unknown>;
    const messyCards: unknown[] = [null, undefined, "broken", 123, {}, nullProtoObj, otherCard];
    // Add a sparse array hole to mirror exotic mutations by third-party scripts.
    messyCards.length = messyCards.length + 1;
    (window as unknown as { customCards?: unknown }).customCards = messyCards;

    const kcCard: CustomCardRegistration = {
      type: "kc-registry-resilient-card",
      name: "Resilient Card",
      description: "Appended safely",
      preview: true,
    };

    expect(() => registerCustomCard(kcCard)).not.toThrow();
    expect(window.customCards).toBe(messyCards);
    expect(window.customCards?.[window.customCards.length - 1]).toEqual(kcCard);
    expect(window.customCards).toContain(otherCard);
  });

  it("prunes pre-existing duplicate entries for the registered type while preserving first entry and unrelated cards", () => {
    const firstEntry: CustomCardRegistration = {
      type: "kc-registry-dup-card",
      name: "Original Title",
      description: "First registration wins",
    };
    const dupOne: CustomCardRegistration = {
      type: "kc-registry-dup-card",
      name: "Duplicate 1",
      description: "Should be removed",
    };
    const dupTwo: CustomCardRegistration = {
      type: "kc-registry-dup-card",
      name: "Duplicate 2",
      description: "Consecutive duplicate should also be removed",
    };
    const otherA: CustomCardRegistration = {
      type: "other-card",
      name: "Other A",
      description: "Untouched",
    };
    const otherB: CustomCardRegistration = {
      type: "other-card",
      name: "Other B",
      description: "Unrelated duplicate stays untouched",
    };

    const existing = [otherA, firstEntry, dupOne, dupTwo, otherB];
    window.customCards = existing;

    registerCustomCard({
      type: "kc-registry-dup-card",
      name: "Incoming Title",
      description: "Ignored because first entry already exists",
    });

    expect(window.customCards).toBe(existing);
    expect(window.customCards).toEqual([otherA, firstEntry, otherB]);
  });

  it("pushes a shallow copy so external mutation of window.customCards does not mutate static descriptors", () => {
    window.customCards = [];
    const descriptor: Readonly<CustomCardRegistration> = {
      type: "kc-registry-immutable-card",
      name: "Immutable Card",
      description: "Protected descriptor",
      preview: true,
    };

    registerCustomCard(descriptor);
    expect(window.customCards).toHaveLength(1);
    expect(window.customCards[0]).toEqual(descriptor);
    expect(window.customCards[0]).not.toBe(descriptor);

    (window.customCards[0] as { name: string }).name = "Mutated By External Script";
    expect(descriptor.name).toBe("Immutable Card");
  });
});
