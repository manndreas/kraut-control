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

export function loadFieldGuideLocale(lang: "en" | "de"): FieldGuideLocale {
  return JSON.parse(
    fs.readFileSync(path.join(LOCALE_DIR, `${lang}.json`), "utf8"),
  ) as FieldGuideLocale;
}

const localeFetchMock = (async (input: string | URL | Request) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const file = url.split("/").pop()?.split("?")[0] ?? "";
  const p = path.join(LOCALE_DIR, file);
  if (!fs.existsSync(p)) {
    return { ok: false, status: 404 } as Response;
  }
  return {
    ok: true,
    status: 200,
    json: async () => JSON.parse(fs.readFileSync(p, "utf8")) as unknown,
  } as Response;
}) as typeof fetch;

export function installLocaleFetchMock(): void {
  globalThis.fetch = localeFetchMock;
}

// Capture Node's native scheduling and clock primitives before any test installs vi.useFakeTimers(),
// so settle() and waitFor() never deadlock under fake timers.
const nativeSetImmediate =
  typeof globalThis.setImmediate === "function" ? globalThis.setImmediate.bind(globalThis) : null;
const nativeSetTimeout = globalThis.setTimeout.bind(globalThis);
const nativeDateNow = Date.now.bind(Date);

async function flushMicrotasks(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
    if (el?.updateComplete) {
      await el.updateComplete;
    }
  }
}

export async function settle(el?: { updateComplete?: Promise<boolean> } | null): Promise<void> {
  await flushMicrotasks(el);
  if (nativeSetImmediate) {
    await new Promise<void>((resolve) => {
      nativeSetImmediate(resolve);
    });
  }
  await flushMicrotasks(el);
}

/**
 * Wait deterministically for an async condition (such as Vite on-demand dynamic ESM
 * `import()` or queued `fetchWithAuth` waves) without arbitrary blind `setTimeout` sleeps.
 */
export async function waitFor(
  predicate: () => boolean,
  el?: { updateComplete?: Promise<boolean> } | null,
  timeoutMs = 3000,
): Promise<void> {
  await settle(el);
  if (predicate()) return;
  const deadline = nativeDateNow() + timeoutMs;
  while (!predicate() && nativeDateNow() < deadline) {
    await new Promise<void>((resolve) => {
      nativeSetTimeout(resolve, 4);
    });
    await flushMicrotasks(el);
  }
}

// ---------------------------------------------------------------------------
// Auto-cleaned DOM mounting & URL.createObjectURL stubbing helpers
// ---------------------------------------------------------------------------

const trackedNodes = new Set<Node>();
const activeCleanups = new Set<() => void>();

/** Remove all nodes mounted via `mountCard` and restore all active `stubObjectUrls` shims. */
export function cleanupDom(): void {
  const nodes = Array.from(trackedNodes);
  trackedNodes.clear();
  const cleanups = Array.from(activeCleanups).reverse();
  activeCleanups.clear();

  let firstErr: unknown;
  // Unmount tracked nodes BEFORE restoring global stubs so disconnectedCallback() runs
  // against the test's active URL/DOM shims (proper LIFO teardown).
  for (const node of nodes) {
    try {
      if (node.parentNode) {
        node.parentNode.removeChild(node);
      }
    } catch (err) {
      firstErr ??= err;
    }
  }
  for (const restore of cleanups) {
    try {
      restore();
    } catch (err) {
      firstErr ??= err;
    }
  }
  if (firstErr !== undefined) {
    throw firstErr;
  }
}

interface MountCardOptions<TConfig = Record<string, unknown>> {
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
  document.body.appendChild(el);
  trackedNodes.add(el);
  if ("hass" in options) {
    el.hass = options.hass;
  }
  if (options.settle !== false) {
    await settle(el);
  }
  return el;
}

interface ObjectUrlStub {
  created: string[];
  revoked: string[];
  restore: () => void;
}

/**
 * Stub `URL.createObjectURL` and `URL.revokeObjectURL` with deterministic tracking
 * and automatic `afterEach` restoration (idempotent `restore()` may also be called early).
 */
export function stubObjectUrls(
  prefixOrFactory: string | ((obj: Blob | MediaSource, seq: number) => string) = "blob:test-",
): ObjectUrlStub {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  const created: string[] = [];
  const revoked: string[] = [];
  let seq = 0;
  let restored = false;

  URL.createObjectURL = (obj: Blob | MediaSource): string => {
    seq += 1;
    const url =
      typeof prefixOrFactory === "function"
        ? prefixOrFactory(obj, seq)
        : `${prefixOrFactory}${seq}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string): void => {
    revoked.push(url);
  };

  const restore = (): void => {
    if (restored) return;
    restored = true;
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    activeCleanups.delete(restore);
  };
  activeCleanups.add(restore);

  return { created, revoked, restore };
}
