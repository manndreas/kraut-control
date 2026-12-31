/**
 * Shared DOM, locale, and Lit settle helpers for KrautControl Vitest suites.
 */

import fs from "node:fs";
import path from "node:path";

import type { FieldGuideLocale } from "../src/cards/field_guide/types.ts";
import type { HomeAssistant } from "../src/types.ts";

export {
  createMockHass,
  type MockHassOptions,
  type MockHassResult,
  type RecordedServiceCall,
} from "./fixtures/payloads.ts";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const LOCALE_DIR = path.join(REPO_ROOT, "custom_components/kraut_control/locale/field_guide");
const SAFE_LOCALE_FILENAME_RE = /^[a-z0-9_-]+\.json$/i;
const localeRawCache = new Map<string, string>();

// Capture native Response and scheduling/clock primitives before any test installs
// fake timers or global stubs so settle(), waitFor(), and locale fetches stay deterministic.
const NativeResponse = globalThis.Response;
const nativeSetImmediate =
  typeof globalThis.setImmediate === "function" ? globalThis.setImmediate.bind(globalThis) : null;
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
const nativeNow =
  typeof globalThis.performance?.now === "function"
    ? globalThis.performance.now.bind(globalThis.performance)
    : Date.now.bind(Date);

function readLocaleRaw(file: string): string | null {
  const cached = localeRawCache.get(file);
  if (cached !== undefined) {
    return cached;
  }
  if (!SAFE_LOCALE_FILENAME_RE.test(file)) {
    return null;
  }
  const resolved = path.join(LOCALE_DIR, file);
  try {
    const raw = fs.readFileSync(resolved, "utf8");
    localeRawCache.set(file, raw);
    return raw;
  } catch {
    return null;
  }
}

export function loadFieldGuideLocale(lang: "en" | "de"): FieldGuideLocale {
  const raw = readLocaleRaw(`${lang}.json`);
  if (raw === null) {
    throw new Error(`Field Guide locale file not found: ${lang}.json`);
  }
  // Parse from the cached UTF-8 text so each caller receives an isolated object graph.
  return JSON.parse(raw) as FieldGuideLocale;
}

function extractFetchUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

const localeFetchMock: typeof fetch = async (
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> => {
  const signal =
    init?.signal ?? (typeof input === "string" || input instanceof URL ? undefined : input.signal);
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
  }
  const url = extractFetchUrl(input);
  const pathname = url.split(/[?#]/, 1)[0] ?? "";
  const file = pathname.slice(pathname.lastIndexOf("/") + 1);
  const raw = readLocaleRaw(file);
  if (raw === null) {
    return new NativeResponse(null, {
      status: 404,
      statusText: "Not Found",
    });
  }
  return new NativeResponse(raw, {
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json; charset=utf-8" },
  });
};

/**
 * Install the local Field Guide locale `fetch` mock on `globalThis.fetch` and
 * return an idempotent restore handle.
 */
export function installLocaleFetchMock(): () => void {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = localeFetchMock;
  let restored = false;
  return () => {
    if (restored) return;
    restored = true;
    if (globalThis.fetch === localeFetchMock) {
      globalThis.fetch = prevFetch;
    }
  };
}

type UpdateableElement = { updateComplete?: Promise<boolean> };

async function flushMicrotasks(el?: UpdateableElement | null): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
    if (el?.updateComplete) {
      await el.updateComplete;
    }
  }
}

export async function settle(el?: UpdateableElement | null): Promise<void> {
  await flushMicrotasks(el);
  await new Promise<void>((resolve) => {
    if (nativeSetImmediate) {
      nativeSetImmediate(resolve);
    } else {
      nativeSetTimeout(resolve, 0);
    }
  });
  await flushMicrotasks(el);
}

/**
 * Wait deterministically for an async condition (such as Vite on-demand dynamic ESM
 * `import()` or queued `fetchWithAuth` waves) without arbitrary blind `setTimeout` sleeps.
 * Throws a descriptive timeout error if `predicate` remains false past `timeoutMs`.
 */
export async function waitFor(
  predicate: () => boolean,
  el?: UpdateableElement | null,
  timeoutMs = 3000,
): Promise<void> {
  await settle(el);
  if (predicate()) return;
  const safeTimeoutMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 0;
  const deadline = nativeNow() + safeTimeoutMs;
  while (nativeNow() < deadline) {
    await new Promise<void>((resolve) => {
      nativeSetTimeout(resolve, 4);
    });
    await flushMicrotasks(el);
    if (predicate()) return;
  }
  const preview = predicate.toString().replace(/\s+/g, " ").trim().slice(0, 120);
  throw new Error(`waitFor timed out after ${safeTimeoutMs}ms waiting for condition: ${preview}`);
}

// ---------------------------------------------------------------------------
// Auto-cleaned DOM mounting & URL.createObjectURL stubbing helpers
// ---------------------------------------------------------------------------

const trackedNodes = new Set<Node>();
const activeCleanups = new Set<() => void>();

/** Remove all nodes mounted via `mountCard` and restore all active `stubObjectUrls` shims. */
export function cleanupDom(): void {
  const nodes = Array.from(trackedNodes).reverse();
  trackedNodes.clear();
  const cleanups = Array.from(activeCleanups).reverse();
  activeCleanups.clear();

  let hasErr = false;
  let firstErr: unknown;
  // Unmount tracked nodes in LIFO order BEFORE restoring global stubs so
  // disconnectedCallback() runs against the test's active URL/DOM shims.
  for (const node of nodes) {
    try {
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
    } catch (err) {
      if (!hasErr) {
        hasErr = true;
        firstErr = err;
      }
    }
  }
  for (const restore of cleanups) {
    try {
      restore();
    } catch (err) {
      if (!hasErr) {
        hasErr = true;
        firstErr = err;
      }
    }
  }
  if (hasErr) {
    throw firstErr;
  }
}

export interface MountCardOptions<TConfig = Record<string, unknown>> {
  config?: TConfig;
  hass?: HomeAssistant | null;
  /** Set `false` to skip the initial `settle(card)` wait. Defaults to `true`. */
  settle?: boolean;
  /** Optional `clientWidth` override for responsive/width-dependent cards. */
  clientWidth?: number;
}

type CardCtor<T extends HTMLElement> = new () => T;

type MountableCard = HTMLElement & {
  updateComplete?: Promise<boolean>;
  setConfig?: (config: never) => void;
  hass?: HomeAssistant | null;
};

type CardConfigOf<T> = T extends { setConfig: (config: infer C) => void }
  ? C
  : Record<string, unknown>;

/**
 * Instantiate (or reuse) a card/custom element, optionally apply `setConfig`,
 * append it to `document.body` with automatic `afterEach` cleanup, optionally
 * assign `hass`, and await `settle(card)`.
 */
export async function mountCard<T extends MountableCard, TConfig = CardConfigOf<T>>(
  target: T | CardCtor<T> | string,
  options: MountCardOptions<TConfig> & { hass: HomeAssistant },
): Promise<T & { hass: HomeAssistant }>;
export async function mountCard<T extends MountableCard, TConfig = CardConfigOf<T>>(
  target: T | CardCtor<T> | string,
  options?: MountCardOptions<TConfig>,
): Promise<T>;
export async function mountCard<T extends MountableCard, TConfig = CardConfigOf<T>>(
  target: T | CardCtor<T> | string,
  options: MountCardOptions<TConfig> = {},
): Promise<T> {
  const el: T =
    typeof target === "string"
      ? (document.createElement(target) as T)
      : typeof target === "function"
        ? new target()
        : target;
  if (options.clientWidth !== undefined) {
    Object.defineProperty(el, "clientWidth", {
      configurable: true,
      value: options.clientWidth,
    });
  }
  if (options.config !== undefined && typeof el.setConfig === "function") {
    (el.setConfig as (cfg: TConfig) => void)(options.config);
  }
  // Track before appending so a throwing connectedCallback still gets cleaned up in LIFO order.
  trackedNodes.delete(el);
  trackedNodes.add(el);
  document.body.appendChild(el);
  if ("hass" in options) {
    el.hass = options.hass;
  }
  if (options.settle !== false) {
    await settle(el);
  }
  return el;
}

export function shadowRootOf(el: Element, context?: string): ShadowRoot {
  const root = el.shadowRoot;
  if (!root) {
    const ctx = context ?? `<${el.tagName.toLowerCase()}>`;
    throw new Error(`Expected shadowRoot to be attached on ${ctx}`);
  }
  return root;
}

export interface ObjectUrlStub {
  created: string[];
  revoked: string[];
  restore: () => void;
}

interface ObjectUrlStubEntry {
  create: typeof URL.createObjectURL;
  revoke: typeof URL.revokeObjectURL;
}

const objectUrlStubStack: ObjectUrlStubEntry[] = [];
let baseObjectUrlOriginals: ObjectUrlStubEntry | null = null;

/**
 * Stub `URL.createObjectURL` and `URL.revokeObjectURL` with deterministic tracking
 * and automatic `afterEach` restoration (idempotent `restore()` may also be called early,
 * including out of order across nested stubs).
 */
export function stubObjectUrls(
  prefixOrFactory: string | ((obj: Blob | MediaSource, seq: number) => string) = "blob:test-",
): ObjectUrlStub {
  if (objectUrlStubStack.length === 0) {
    baseObjectUrlOriginals = {
      create: URL.createObjectURL,
      revoke: URL.revokeObjectURL,
    };
  }
  const created: string[] = [];
  const revoked: string[] = [];
  let seq = 0;
  let restored = false;

  const entry: ObjectUrlStubEntry = {
    create: (obj: Blob | MediaSource): string => {
      seq += 1;
      const url =
        typeof prefixOrFactory === "function"
          ? prefixOrFactory(obj, seq)
          : `${prefixOrFactory}${seq}`;
      created.push(url);
      return url;
    },
    revoke: (url: string): void => {
      revoked.push(url);
    },
  };

  objectUrlStubStack.push(entry);
  URL.createObjectURL = entry.create;
  URL.revokeObjectURL = entry.revoke;

  const restore = (): void => {
    if (restored) return;
    restored = true;
    activeCleanups.delete(restore);
    const idx = objectUrlStubStack.lastIndexOf(entry);
    const wasTop = idx === objectUrlStubStack.length - 1;
    if (idx !== -1) {
      objectUrlStubStack.splice(idx, 1);
    }
    if (wasTop) {
      const next = objectUrlStubStack[objectUrlStubStack.length - 1] ?? baseObjectUrlOriginals;
      if (next) {
        URL.createObjectURL = next.create;
        URL.revokeObjectURL = next.revoke;
      }
    }
    if (objectUrlStubStack.length === 0) {
      baseObjectUrlOriginals = null;
    }
  };
  activeCleanups.add(restore);

  return { created, revoked, restore };
}
