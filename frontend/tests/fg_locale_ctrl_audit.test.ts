import assert from "node:assert/strict";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import { afterEach, describe, test, vi } from "vitest";

import {
  FieldGuideLocaleController,
  resolveLocaleVersionQuery,
  setLocaleVersionQuery,
} from "../src/cards/field_guide/locale_controller.ts";
import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";
import type { FieldGuideConfig } from "../src/types.ts";

class FakeHost implements ReactiveControllerHost {
  public controllers: ReactiveController[] = [];
  public updates = 0;
  public events: string[] = [];

  addController(controller: ReactiveController): void {
    this.controllers.push(controller);
  }

  removeController(controller: ReactiveController): void {
    this.controllers = this.controllers.filter((item) => item !== controller);
  }

  requestUpdate(): void {
    this.updates += 1;
    this.events.push("requestUpdate");
  }

  get updateComplete(): Promise<boolean> {
    return Promise.resolve(true);
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolveFn: ((value: T) => void) | undefined;
  let rejectFn: ((reason?: unknown) => void) | undefined;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return {
    promise,
    resolve: (value: T) => {
      resolveFn?.(value);
    },
    reject: (reason?: unknown) => {
      rejectFn?.(reason);
    },
  };
}

let _baseCounter = 0;
function uniqueBase(label: string): string {
  _baseCounter += 1;
  return `/__fg_locale_ctrl_audit_${label}_${_baseCounter}`;
}

function makeLocalePayload(tag: string): FieldGuideLocale {
  return {
    docs_lang: tag,
    ui: {} as FieldGuideLocale["ui"],
    triage_zones: [],
    chapters: [],
    glossary: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function requestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

const origFetch = globalThis.fetch;
const origBundleQuery = globalThis.__kcBundleVersionQuery;
const origBuildVersion = (globalThis as { __KC_BUILD_VERSION__?: string }).__KC_BUILD_VERSION__;

afterEach(() => {
  globalThis.fetch = origFetch;
  setLocaleVersionQuery(null);
  globalThis.__kcBundleVersionQuery = origBundleQuery;
  (globalThis as { __KC_BUILD_VERSION__?: string }).__KC_BUILD_VERSION__ = origBuildVersion;
  vi.restoreAllMocks();
});

describe("resolveLocaleVersionQuery and setLocaleVersionQuery", () => {
  test("follows override > own global entry query > build version > module URL precedence", () => {
    const g = globalThis as {
      __kcBundleVersionQuery?: unknown;
      __KC_BUILD_VERSION__?: unknown;
    };

    // Explicit override (including empty string) takes precedence over everything else.
    g.__kcBundleVersionQuery = "?v=entry-1";
    g.__KC_BUILD_VERSION__ = "build-1";
    setLocaleVersionQuery("?v=override-1");
    assert.equal(resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"), "?v=override-1");
    setLocaleVersionQuery("");
    assert.equal(resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"), "");

    // Clearing override falls through to own globalThis.__kcBundleVersionQuery.
    setLocaleVersionQuery(null);
    assert.equal(resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"), "?v=entry-1");

    // Non-string or empty entry query falls through to __KC_BUILD_VERSION__ with URL encoding.
    g.__kcBundleVersionQuery = "";
    g.__KC_BUILD_VERSION__ = "1.2.3+build 4";
    assert.equal(
      resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"),
      "?v=1.2.3%2Bbuild%204",
    );

    g.__kcBundleVersionQuery = 42;
    assert.equal(
      resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"),
      "?v=1.2.3%2Bbuild%204",
    );

    // Clearing build version falls through to moduleUrl search query.
    g.__KC_BUILD_VERSION__ = "";
    assert.equal(resolveLocaleVersionQuery("https://ha.local/fg.js?v=mod-1"), "?v=mod-1");
    assert.equal(
      resolveLocaleVersionQuery("https://ha.local/fg.js?hacstag=998877"),
      "?hacstag=998877",
    );

    // Malformed, empty, or omitted moduleUrl returns empty string cleanly.
    assert.equal(resolveLocaleVersionQuery("not a valid url"), "");
    assert.equal(resolveLocaleVersionQuery(""), "");
    assert.equal(typeof resolveLocaleVersionQuery(), "string");
  });

  test("ignores __kcBundleVersionQuery inherited from Object.prototype", () => {
    const g = globalThis as Record<string, unknown>;
    delete g.__kcBundleVersionQuery;
    g.__KC_BUILD_VERSION__ = undefined;
    setLocaleVersionQuery(null);

    Object.defineProperty(Object.prototype, "__kcBundleVersionQuery", {
      value: "?v=polluted",
      configurable: true,
      writable: true,
    });
    try {
      assert.equal(resolveLocaleVersionQuery(""), "");
    } finally {
      delete (Object.prototype as Record<string, unknown>).__kcBundleVersionQuery;
    }
  });
});

describe("FieldGuideLocaleController normalization, URL validation, and prototype safety", () => {
  test("sanitizes available_locales, deduplicates entries, and blocks invalid or inherited values", () => {
    const host = new FakeHost();
    let cfg: FieldGuideConfig = {};
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => cfg,
    });

    assert.equal(host.controllers.length, 1);
    assert.equal(ctrl.lang, "en");
    assert.equal(ctrl.loadedLang, null);
    assert.equal(ctrl.error, null);
    assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);

    // Mutating returned array does not affect subsequent calls.
    const first = ctrl.availableLocales();
    first.push("xx");
    assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);

    // Mixed case, underscores, whitespace, duplicates, non-strings, and unsafe tokens.
    cfg = {
      available_locales: [
        " EN ",
        "de",
        "DE",
        "pt_BR",
        "zh_Hans_CN",
        "",
        "   ",
        "../secret",
        "__proto__",
        "constructor",
        "en?foo=bar",
        "a/b",
        null as unknown as string,
        123 as unknown as string,
      ],
    };
    assert.deepEqual(ctrl.availableLocales(), ["en", "de", "pt-br", "zh-hans-cn"]);

    // All-invalid or empty available_locales falls back to default ["en", "de"].
    cfg = { available_locales: ["", "   ", "../evil", "__proto__", "constructor"] };
    assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);

    cfg = { available_locales: [] };
    assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);

    // Null/non-object config degrades safely to defaults.
    cfg = null as unknown as FieldGuideConfig;
    assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);

    // Inherited available_locales on Object.prototype is ignored via Object.hasOwn.
    cfg = {};
    Object.defineProperty(Object.prototype, "available_locales", {
      value: ["fr", "es"],
      configurable: true,
      writable: true,
    });
    try {
      assert.deepEqual(ctrl.availableLocales(), ["en", "de"]);
    } finally {
      delete (Object.prototype as Record<string, unknown>).available_locales;
    }
  });

  test("normalizes language codes consistently including regional subtags, multiple underscores, and whitespace", () => {
    const host = new FakeHost();
    let cfg: FieldGuideConfig = { available_locales: ["de", "en", "pt-br"] };
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => cfg,
    });

    assert.equal(ctrl.normalizeLang("de-DE"), "de");
    assert.equal(ctrl.normalizeLang("de_AT"), "de");
    assert.equal(ctrl.normalizeLang("DE_CH_1996"), "de");
    assert.equal(ctrl.normalizeLang("pt_BR"), "pt-br");
    assert.equal(ctrl.normalizeLang("  pt-BR  "), "pt-br");
    assert.equal(ctrl.normalizeLang("en-US"), "en");
    // Empty, nullish, or whitespace-only inputs resolve identically to "en" when available.
    assert.equal(ctrl.normalizeLang(null), "en");
    assert.equal(ctrl.normalizeLang(undefined), "en");
    assert.equal(ctrl.normalizeLang(""), "en");
    assert.equal(ctrl.normalizeLang("   "), "en");
    assert.equal(ctrl.normalizeLang(42 as unknown as string), "en");
    // Unsupported, malformed, leading-delimiter, and prototype keys fall back to avail[0].
    assert.equal(ctrl.normalizeLang("fr-FR"), "de");
    assert.equal(ctrl.normalizeLang("-de"), "de");
    assert.equal(ctrl.normalizeLang("_de"), "de");
    assert.equal(ctrl.normalizeLang("__proto__"), "de");
    assert.equal(ctrl.normalizeLang("constructor"), "de");

    // When "en" is absent from available_locales, nullish input falls back to avail[0].
    cfg = { available_locales: ["de"] };
    assert.equal(ctrl.normalizeLang(null), "de");

    // Defensive fallback to "en" if availableLocales() is ever overridden to return empty.
    vi.spyOn(ctrl, "availableLocales").mockReturnValue([]);
    assert.equal(ctrl.normalizeLang("fr"), "en");
  });

  test("validates localeBaseUrl, strips trailing slashes, and rejects unsafe or inherited URLs", () => {
    const host = new FakeHost();
    let cfg: FieldGuideConfig = {};
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => cfg,
    });

    const defaultBase = "/kraut_control_static/field_guide_locale";
    assert.equal(ctrl.localeBaseUrl(), defaultBase);

    // Valid relative paths and http(s) URLs.
    cfg = { locale_base_url: "  /custom/v1.2/locales///  " };
    assert.equal(ctrl.localeBaseUrl(), "/custom/v1.2/locales");

    cfg = { locale_base_url: "https://ha.local:8123/kraut_control_static/field_guide_locale/" };
    assert.equal(
      ctrl.localeBaseUrl(),
      "https://ha.local:8123/kraut_control_static/field_guide_locale",
    );

    cfg = { locale_base_url: "http://127.0.0.1:8123/locales" };
    assert.equal(ctrl.localeBaseUrl(), "http://127.0.0.1:8123/locales");

    // Unsafe, empty, malformed, dot-segment, credentialed, query/hash, and non-string URLs.
    const invalidBases: unknown[] = [
      "",
      "   ",
      "/",
      "///",
      "//evil.example/locales",
      "/locales/../secret",
      "/locales/./sub",
      "/locales/..",
      "/locales?foo=bar",
      "/locales#frag",
      "/locales\nheader",
      "/locales\\back",
      "/locales with space",
      "relative/no-leading-slash",
      "javascript:alert(1)",
      "data:application/json,{}",
      "file:///etc/passwd",
      "https://user:pass@ha.local/locales",
      "https://ha.local/locales?v=1",
      "https://ha.local/locales#hash",
      "https://ha.local/a/../secret",
      123,
    ];
    for (const candidate of invalidBases) {
      cfg = { locale_base_url: candidate as string };
      assert.equal(ctrl.localeBaseUrl(), defaultBase, `expected default for ${String(candidate)}`);
    }

    // Inherited locale_base_url on Object.prototype is ignored via Object.hasOwn.
    cfg = {};
    Object.defineProperty(Object.prototype, "locale_base_url", {
      value: "/polluted/base",
      configurable: true,
      writable: true,
    });
    try {
      assert.equal(ctrl.localeBaseUrl(), defaultBase);
    } finally {
      delete (Object.prototype as Record<string, unknown>).locale_base_url;
    }
  });
});

describe("FieldGuideLocaleController fallback deduplication and cache resolution", () => {
  test("deduplicates concurrent en.json fallback fetches across failing non-English locales", async () => {
    const base = uniqueBase("dedup_en_fallback");
    const enDeferred = createDeferred<Response>();
    const fetchCounts = new Map<string, number>();

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      fetchCounts.set(url, (fetchCounts.get(url) ?? 0) + 1);
      if (url.endsWith("/de.json") || url.endsWith("/fr.json")) {
        return jsonResponse({}, 404);
      }
      if (url.endsWith("/en.json")) {
        return enDeferred.promise;
      }
      return jsonResponse({}, 500);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const hostA = new FakeHost();
    const hostB = new FakeHost();
    const loadedA: string[] = [];
    const loadedB: string[] = [];

    const ctrlA = new FieldGuideLocaleController(hostA, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de", "fr"] }),
      onLoaded: (lang) => {
        hostA.events.push(`onLoaded:${lang}`);
        loadedA.push(lang);
      },
    });
    const ctrlB = new FieldGuideLocaleController(hostB, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de", "fr"] }),
      onLoaded: (lang) => {
        hostB.events.push(`onLoaded:${lang}`);
        loadedB.push(lang);
      },
    });

    ctrlA.setLang("de");
    ctrlB.setLang("fr");
    hostA.events.length = 0;
    hostB.events.length = 0;

    ctrlA.ensure();
    ctrlB.ensure();
    await flushMicrotasks();

    assert.equal(fetchCounts.get(`${base}/de.json`), 1);
    assert.equal(fetchCounts.get(`${base}/fr.json`), 1);
    assert.equal(fetchCounts.get(`${base}/en.json`), 1);

    const enPayload = makeLocalePayload("en");
    enDeferred.resolve(jsonResponse(enPayload));
    await flushMicrotasks();

    assert.equal(fetchCounts.get(`${base}/en.json`), 1);
    assert.equal(ctrlA.loadedLang, "en");
    assert.equal(ctrlB.loadedLang, "en");
    assert.equal(ctrlA.error, null);
    assert.equal(ctrlB.error, null);
    assert.deepEqual(ctrlA.data(), enPayload);
    assert.deepEqual(ctrlB.data(), enPayload);
    assert.deepEqual(loadedA, ["en"]);
    assert.deepEqual(loadedB, ["en"]);
    assert.deepEqual(hostA.events, ["requestUpdate", "onLoaded:en"]);
    assert.deepEqual(hostB.events, ["requestUpdate", "onLoaded:en"]);

    // Subsequent failing locale reuses the already cached en.json with zero extra en.json fetches.
    const hostC = new FakeHost();
    const ctrlC = new FieldGuideLocaleController(hostC, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "es"] }),
    });
    ctrlC.setLang("es");
    ctrlC.ensure();
    await flushMicrotasks();
    assert.equal(fetchCounts.get(`${base}/en.json`), 1);
    assert.equal(ctrlC.loadedLang, "en");
    assert.deepEqual(ctrlC.data(), enPayload);
  });

  test("shares an already in-flight en.json fetch when another controller fails and falls back", async () => {
    const base = uniqueBase("share_inflight_en");
    const enDeferred = createDeferred<Response>();
    let enFetches = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/en.json")) {
        enFetches += 1;
        return enDeferred.promise;
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const enCtrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de"] }),
    });
    const deCtrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de"] }),
    });

    enCtrl.ensure();
    deCtrl.setLang("de");
    deCtrl.ensure();
    await flushMicrotasks();

    assert.equal(enFetches, 1);

    enDeferred.resolve(jsonResponse(makeLocalePayload("en")));
    await flushMicrotasks();

    assert.equal(enFetches, 1);
    assert.equal(enCtrl.loadedLang, "en");
    assert.equal(deCtrl.loadedLang, "en");
    assert.equal(enCtrl.data()?.docs_lang, "en");
    assert.equal(deCtrl.data()?.docs_lang, "en");
  });

  test("skips redundant update/onLoaded when fallback resolves to an already active English fallback", async () => {
    const base = uniqueBase("redundant_fallback");
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/en.json")) {
        return jsonResponse(makeLocalePayload("en"));
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const loaded: string[] = [];
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de"] }),
      onLoaded: (lang) => {
        host.events.push(`onLoaded:${lang}`);
        loaded.push(lang);
      },
    });

    ctrl.ensure();
    await flushMicrotasks();
    assert.deepEqual(loaded, ["en"]);

    ctrl.setLang("de");
    const updatesAfterSetLang = host.updates;
    ctrl.ensure();
    await flushMicrotasks();

    assert.equal(ctrl.loadedLang, "en");
    assert.equal(ctrl.error, null);
    assert.equal(host.updates, updatesAfterSetLang);
    assert.deepEqual(loaded, ["en"]);
  });

  test("resolves data() precedence via current lang -> loadedLang -> en -> null", async () => {
    const base = uniqueBase("data_precedence");
    const deDeferred = createDeferred<Response>();
    const frDeferred = createDeferred<Response>();

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/en.json")) return jsonResponse(makeLocalePayload("en"));
      if (url.endsWith("/de.json")) return deDeferred.promise;
      if (url.endsWith("/fr.json")) return frDeferred.promise;
      return jsonResponse({}, 404);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de", "fr"] }),
    });

    // 1. Nothing cached -> null.
    assert.equal(ctrl.data(), null);

    // 2. Load "en" directly -> hits current lang.
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.data()?.docs_lang, "en");

    // 3. Switch to "de" and load it -> hits current lang "de".
    ctrl.setLang("de");
    ctrl.ensure();
    assert.equal(ctrl.data()?.docs_lang, "en");
    deDeferred.resolve(jsonResponse(makeLocalePayload("de")));
    await flushMicrotasks();
    assert.equal(ctrl.data()?.docs_lang, "de");
    assert.equal(ctrl.loadedLang, "de");

    // 4. Switch to "fr" while uncached -> data() serves previously loadedLang ("de") smoothly.
    ctrl.setLang("fr");
    assert.equal(ctrl.data()?.docs_lang, "de");

    // 5. A fresh controller on "fr" with loadedLang === null falls back to cached "en".
    const freshCtrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de", "fr"] }),
    });
    freshCtrl.setLang("fr");
    assert.equal(freshCtrl.loadedLang, null);
    assert.equal(freshCtrl.data()?.docs_lang, "en");

    // Clean up deferred.
    frDeferred.resolve(jsonResponse(makeLocalePayload("fr")));
  });

  test("rejects non-object JSON payloads (null, array, primitive) instead of poisoning the cache", async () => {
    const badBodies: unknown[] = [null, [], "raw-string", 123, false];

    for (const body of badBodies) {
      const base = uniqueBase("bad_json");
      let calls = 0;
      globalThis.fetch = (async () => {
        calls += 1;
        return jsonResponse(body, 200);
      }) as typeof fetch;

      setLocaleVersionQuery("");
      const ctrl = new FieldGuideLocaleController(new FakeHost(), {
        getConfig: () => ({ locale_base_url: base }),
      });

      ctrl.ensure();
      await flushMicrotasks();

      assert.equal(calls, 1);
      assert.equal(ctrl.data(), null);
      assert.equal(ctrl.loadedLang, null);
      assert.ok(ctrl.error?.includes("Invalid locale payload (en.json)"));
    }

    // Non-EN invalid JSON payload falls back cleanly to valid EN payload.
    const fallbackBase = uniqueBase("bad_json_fallback");
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/de.json")) return jsonResponse(null, 200);
      return jsonResponse(makeLocalePayload("en"), 200);
    }) as typeof fetch;

    const fbCtrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: fallbackBase, available_locales: ["en", "de"] }),
    });
    fbCtrl.setLang("de");
    fbCtrl.ensure();
    await flushMicrotasks();
    assert.equal(fbCtrl.loadedLang, "en");
    assert.equal(fbCtrl.error, null);
    assert.equal(fbCtrl.data()?.docs_lang, "en");
  });
});

describe("FieldGuideLocaleController concurrency, stale response races, and lifecycle", () => {
  test("guards rapid language switches (A -> B -> A) against stale resolutions, stale errors, and duplicate callbacks", async () => {
    const base = uniqueBase("rapid_aba");
    const deDeferred = createDeferred<Response>();
    const frDeferred = createDeferred<Response>();
    let deFetches = 0;
    let frFetches = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/de.json")) {
        deFetches += 1;
        return deDeferred.promise;
      }
      if (url.endsWith("/fr.json")) {
        frFetches += 1;
        return frDeferred.promise;
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const loaded: string[] = [];
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de", "fr"] }),
      onLoaded: (lang) => {
        host.events.push(`onLoaded:${lang}`);
        loaded.push(lang);
      },
    });

    // Start A ("de"), call ensure() repeatedly while in-flight -> single fetch & handler.
    assert.equal(ctrl.setLang("de"), true);
    assert.equal(ctrl.setLang("DE-de"), false);
    ctrl.ensure();
    ctrl.ensure("de-DE");
    ctrl.ensure();
    assert.equal(deFetches, 1);

    // Switch to B ("fr"), then rapidly back to A ("de") before either settles.
    ctrl.setLang("fr");
    ctrl.ensure();
    assert.equal(frFetches, 1);

    ctrl.setLang("de");
    ctrl.ensure();
    assert.equal(deFetches, 1);

    const updatesBeforeSettle = host.updates;

    // Stale B ("fr") resolves -> must be completely ignored.
    frDeferred.resolve(jsonResponse(makeLocalePayload("fr")));
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, null);
    assert.deepEqual(loaded, []);
    assert.equal(host.updates, updatesBeforeSettle);

    // Current A ("de") resolves -> must fire requestUpdate and onLoaded EXACTLY ONCE.
    deDeferred.resolve(jsonResponse(makeLocalePayload("de")));
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "de");
    assert.equal(ctrl.error, null);
    assert.deepEqual(loaded, ["de"]);
    assert.equal(host.updates, updatesBeforeSettle + 1);

    // Calling ensure() again once cached with no state change is a no-op.
    const updatesAfterLoaded = host.updates;
    ctrl.ensure();
    assert.equal(host.updates, updatesAfterLoaded);
    assert.deepEqual(loaded, ["de"]);

    // Switching to already-cached "fr" updates immediately on cache hit.
    ctrl.setLang("fr");
    host.events.length = 0;
    ctrl.ensure();
    assert.equal(ctrl.loadedLang, "fr");
    assert.deepEqual(host.events, ["requestUpdate", "onLoaded:fr"]);
  });

  test("ignores stale rejections after switching away and avoids poisoning _failedKeys", async () => {
    const base = uniqueBase("stale_reject");
    const enDeferred = createDeferred<Response>();
    const deDeferred = createDeferred<Response>();
    let enFetches = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/en.json")) {
        enFetches += 1;
        return enFetches === 1 ? enDeferred.promise : jsonResponse(makeLocalePayload("en"));
      }
      if (url.endsWith("/de.json")) {
        return deDeferred.promise;
      }
      return jsonResponse({}, 404);
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de"] }),
    });

    // Start "en", switch to "de" before "en" rejects.
    ctrl.ensure();
    ctrl.setLang("de");
    ctrl.ensure();

    enDeferred.reject(new Error("transient en outage"));
    await flushMicrotasks();
    assert.equal(ctrl.error, null);

    deDeferred.resolve(jsonResponse(makeLocalePayload("de")));
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "de");
    assert.equal(ctrl.error, null);

    // Switching back to "en" succeeds immediately without being blocked by the stale failure.
    ctrl.setLang("en");
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(enFetches, 2);
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(ctrl.error, null);
  });

  test("handles locale_base_url drift mid-flight on both resolve and reject without leaking _activeKey", async () => {
    const base1 = uniqueBase("drift_1");
    const base2 = uniqueBase("drift_2");
    const base1Resolve = createDeferred<Response>();
    const base1Reject = createDeferred<Response>();
    let currentBase = base1;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.startsWith(base1)) {
        return base1Resolve.promise;
      }
      return jsonResponse(makeLocalePayload("en-b2"));
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const loaded: string[] = [];
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: currentBase }),
      onLoaded: (lang) => {
        host.events.push(`onLoaded:${lang}`);
        loaded.push(lang);
      },
    });

    // 1. Drift base1 -> base2 while base1|en is pending, then resolve base1|en -> ignored.
    ctrl.ensure();
    currentBase = base2;
    const updatesBefore = host.updates;
    base1Resolve.resolve(jsonResponse(makeLocalePayload("en-b1")));
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, null);
    assert.equal(host.updates, updatesBefore);
    assert.deepEqual(loaded, []);

    // 2. Drift on reject using a second controller on a fresh base URL so base1|de isn't cached.
    const driftRejectBase1 = uniqueBase("drift_rej_1");
    const driftRejectBase2 = uniqueBase("drift_rej_2");
    let rejBase = driftRejectBase1;
    let rejAttempts = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.startsWith(driftRejectBase1)) {
        rejAttempts += 1;
        if (rejAttempts === 1) return base1Reject.promise;
        return jsonResponse(makeLocalePayload("en-recovered"));
      }
      return jsonResponse(makeLocalePayload("en-b2"));
    }) as typeof fetch;

    const ctrl2 = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: rejBase }),
    });
    ctrl2.ensure();
    rejBase = driftRejectBase2;
    base1Reject.reject(new Error("base1 network error"));
    await flushMicrotasks();
    assert.equal(ctrl2.error, null);

    // Switching back to driftRejectBase1 must NOT be blocked by a leaked _activeKey.
    rejBase = driftRejectBase1;
    ctrl2.ensure();
    await flushMicrotasks();
    assert.equal(rejAttempts, 2);
    assert.equal(ctrl2.loadedLang, "en");
    assert.equal(ctrl2.data()?.docs_lang, "en-recovered");
  });

  test("handles disconnect/reconnect mid-fetch without duplicate fetches or duplicate callbacks", async () => {
    const base = uniqueBase("disconnect_reconnect");
    const pending = createDeferred<Response>();
    let fetchCount = 0;

    globalThis.fetch = (async () => {
      fetchCount += 1;
      return pending.promise;
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const loaded: string[] = [];
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base }),
      onLoaded: (lang) => {
        host.events.push(`onLoaded:${lang}`);
        loaded.push(lang);
      },
    });

    ctrl.ensure();
    assert.equal(fetchCount, 1);

    // Disconnect invalidates the pre-disconnect handler; ensure() while disconnected is a no-op.
    ctrl.hostDisconnected();
    ctrl.ensure();
    assert.equal(fetchCount, 1);

    // Reconnect before fetch settles joins the in-flight request with zero extra fetch.
    ctrl.hostConnected();
    assert.equal(fetchCount, 1);

    const updatesBefore = host.updates;
    pending.resolve(jsonResponse(makeLocalePayload("en")));
    await flushMicrotasks();

    assert.equal(ctrl.loadedLang, "en");
    assert.deepEqual(loaded, ["en"]);
    assert.equal(host.updates, updatesBefore + 1);

    // Reconnecting when already loaded and cached is a no-op.
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    assert.equal(fetchCount, 1);
    assert.deepEqual(loaded, ["en"]);
  });

  test("reloads target language on hostConnected when resolved while disconnected, when switching while en is cached, or after LRU eviction", async () => {
    const base = uniqueBase("reconnect_recovery");
    const deDeferred = createDeferred<Response>();
    let deFetches = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith("/en.json")) return jsonResponse(makeLocalePayload("en"));
      if (url.endsWith("/de.json")) {
        deFetches += 1;
        return deDeferred.promise;
      }
      return jsonResponse(makeLocalePayload("other"));
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const loaded: string[] = [];
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: base, available_locales: ["en", "de"] }),
      onLoaded: (lang) => {
        host.events.push(`onLoaded:${lang}`);
        loaded.push(lang);
      },
    });

    // Load "en", then switch to "de" and disconnect before "de" finishes.
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "en");

    ctrl.setLang("de");
    ctrl.ensure();
    assert.equal(deFetches, 1);
    ctrl.hostDisconnected();

    // "de" finishes while disconnected -> cached in loader, but controller does not update yet.
    const updatesWhileDisconnected = host.updates;
    deDeferred.resolve(jsonResponse(makeLocalePayload("de")));
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(host.updates, updatesWhileDisconnected);

    // On hostConnected(), even though data() was truthy via cached "en"/"de", _loadedKey !== expectedKey triggers cache hit.
    ctrl.hostConnected();
    assert.equal(deFetches, 1);
    assert.equal(ctrl.loadedLang, "de");
    assert.deepEqual(loaded, ["en", "de"]);

    // Evict this controller's cached "de" entry by loading 65 distinct base URLs (AsyncCacheLoader cap = 64).
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url === `${base}/de.json`) {
        deFetches += 1;
        return jsonResponse(makeLocalePayload("de-reloaded"));
      }
      return jsonResponse(makeLocalePayload("evictor"));
    }) as typeof fetch;

    for (let i = 0; i < 65; i += 1) {
      const evictCtrl = new FieldGuideLocaleController(new FakeHost(), {
        getConfig: () => ({ locale_base_url: uniqueBase(`evict_${i}`) }),
      });
      evictCtrl.ensure();
    }
    await flushMicrotasks();

    // Reconnecting detects !_LOCALE_LOADER.has(expectedKey) even though _loadedKey === expectedKey.
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    await flushMicrotasks();
    assert.equal(deFetches, 2);
    assert.equal(ctrl.data()?.docs_lang, "de-reloaded");
  });
});

describe("FieldGuideLocaleController error, retry, and edge-case recovery", () => {
  test("avoids deadlock when switching between failed languages, supports manual retry, and recovers via shared cache", async () => {
    const base1 = uniqueBase("retry_base1");
    const base2 = uniqueBase("retry_base2");
    let currentBase = base1;
    let shouldFail = true;
    const attempts: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = requestUrl(input);
      attempts.push(url);
      if (shouldFail) {
        return jsonResponse({}, 503);
      }
      return jsonResponse(makeLocalePayload(url.includes("/de.json") ? "de" : "en"));
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const host = new FakeHost();
    const ctrl = new FieldGuideLocaleController(host, {
      getConfig: () => ({ locale_base_url: currentBase, available_locales: ["en", "de"] }),
    });

    // 1. Fail "en" -> _failedKeys blocks repeated auto-ensure().
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.error, "HTTP 503 (en.json)");
    assert.equal(attempts.length, 1);

    ctrl.ensure();
    assert.equal(attempts.length, 1);

    // 2. Disconnect & reconnect preserves error state without auto-retrying.
    ctrl.hostDisconnected();
    ctrl.hostConnected();
    assert.equal(attempts.length, 1);
    assert.equal(ctrl.error, "HTTP 503 (en.json)");

    // 3. Switch to "de" (also fails), then switch back to "en" -> must retry "en", never deadlock!
    ctrl.setLang("de");
    assert.equal(ctrl.error, null);
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.error, "HTTP 503 (en.json)");

    shouldFail = false;
    ctrl.setLang("en");
    assert.equal(ctrl.error, null);
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(ctrl.error, null);
    assert.equal(ctrl.data()?.docs_lang, "en");

    // 4. Fail on base2, then manually forceRetry clears error immediately and recovers.
    currentBase = base2;
    shouldFail = true;
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.error, "HTTP 503 (en.json)");

    shouldFail = false;
    const updatesBeforeRetry = host.updates;
    ctrl.ensure("en", true);
    assert.equal(ctrl.error, null);
    assert.equal(host.updates, updatesBeforeRetry + 1);
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(ctrl.error, null);

    // 5. Changing base URL after a failure clears stale error even on non-forced ensure().
    const base3 = uniqueBase("retry_base3");
    const base4 = uniqueBase("retry_base4");
    currentBase = base3;
    shouldFail = true;
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.error, "HTTP 503 (en.json)");

    currentBase = base4;
    shouldFail = false;
    ctrl.ensure();
    assert.equal(ctrl.error, null);
    await flushMicrotasks();
    assert.equal(ctrl.loadedLang, "en");
    assert.equal(ctrl.data()?.docs_lang, "en");

    // 6. If another controller populates the cache after this controller errored, cache hit clears error.
    const base5 = uniqueBase("retry_base5");
    currentBase = base5;
    shouldFail = true;
    ctrl.ensure();
    await flushMicrotasks();
    assert.equal(ctrl.error, "HTTP 503 (en.json)");

    shouldFail = false;
    const helperCtrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base5 }),
    });
    helperCtrl.ensure();
    await flushMicrotasks();
    assert.equal(helperCtrl.loadedLang, "en");

    // Recovering from an error via a cache hit clears _error and fires requestUpdate before onLoaded.
    const loadedOnHit: string[] = [];
    const errCtrlHost = new FakeHost();
    const base6 = uniqueBase("retry_base6");
    let errCtrlBase = base6;
    const errCtrl = new FieldGuideLocaleController(errCtrlHost, {
      getConfig: () => ({ locale_base_url: errCtrlBase }),
      onLoaded: (lang) => {
        errCtrlHost.events.push(`onLoaded:${lang}`);
        loadedOnHit.push(lang);
      },
    });
    shouldFail = true;
    errCtrl.ensure();
    await flushMicrotasks();
    assert.equal(errCtrl.error, "HTTP 503 (en.json)");
    errCtrlHost.events.length = 0;
    errCtrlBase = base5;
    errCtrl.ensure();
    assert.equal(errCtrl.error, null);
    assert.equal(errCtrl.loadedLang, "en");
    assert.deepEqual(loadedOnHit, ["en"]);
    assert.deepEqual(errCtrlHost.events, ["requestUpdate", "onLoaded:en"]);

    // Original ctrl also recovers via cache hit on base5.
    ctrl.ensure();
    assert.equal(ctrl.error, null);
    assert.equal(ctrl.loadedLang, "en");
  });

  test("ignores stale explicit ensure(otherLang) calls while still allowing ensure(ctrl.lang) when en is absent from available_locales", async () => {
    const base = uniqueBase("explicit_lang_guard");
    const fetched: string[] = [];

    globalThis.fetch = (async (input: string | URL | Request) => {
      fetched.push(requestUrl(input));
      return jsonResponse(makeLocalePayload("en"));
    }) as typeof fetch;

    setLocaleVersionQuery("");
    const ctrl = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base, available_locales: ["de"] }),
    });

    // Stale explicit request for a non-current language does not fetch or mutate state.
    ctrl.ensure("de", true);
    assert.deepEqual(fetched, []);
    assert.equal(ctrl.loadedLang, null);

    // Explicit ensure(ctrl.lang, true) still succeeds even though available_locales omits "en".
    ctrl.ensure("en", true);
    await flushMicrotasks();
    assert.deepEqual(fetched, [`${base}/en.json`]);
    assert.equal(ctrl.loadedLang, "en");

    // Cache hit with omitted onLoaded callback does not throw.
    const ctrlNoCb = new FieldGuideLocaleController(new FakeHost(), {
      getConfig: () => ({ locale_base_url: base, available_locales: ["de"] }),
    });
    ctrlNoCb.ensure("en");
    assert.equal(ctrlNoCb.loadedLang, "en");
  });
});
