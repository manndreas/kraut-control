/**
 * Deferred promise, CustomEvent capture, and Lit update settling utilities
 * shared across KrautControl frontend tests.
 *
 * Keep this module free of `node:*` imports so Vite can bundle it directly into
 * browser-mode suites as well as happy-dom unit tests.
 */

import { onTestFinished } from "vitest";

export interface EventCapture<T = unknown> {
  events: T[];
  rawEvents: CustomEvent<T>[];
  /** Clear both `events` and `rawEvents` buffers together. */
  clear: () => void;
  /** Detach the event listener (idempotent; also auto-cleaned when the current test finishes). */
  stop: () => void;
}

/**
 * Capture CustomEvent details (e.g. `hass-more-info`, `location-changed`, `hass-notification`).
 * Automatically detaches on test finish via `onTestFinished` so failing assertions never leak
 * listeners onto `window` or `document`.
 */
export function captureEvents<T = unknown>(
  target: EventTarget,
  eventType: string,
  options?: boolean | AddEventListenerOptions,
): EventCapture<T> {
  const events: T[] = [];
  const rawEvents: CustomEvent<T>[] = [];
  const listener = (ev: Event): void => {
    const custom = ev as CustomEvent<T>;
    rawEvents.push(custom);
    events.push(custom.detail);
  };
  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    target.removeEventListener(eventType, listener, options);
  };
  target.addEventListener(eventType, listener, options);
  try {
    onTestFinished(stop);
  } catch {
    // Invoked outside a running test (e.g. beforeEach/beforeAll); caller owns stop().
  }
  return {
    events,
    rawEvents,
    clear: () => {
      events.length = 0;
      rawEvents.length = 0;
    },
    stop,
  };
}

export interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T | PromiseLike<T>) => void;
  readonly reject: (reason?: unknown) => void;
}

/** Create a manually resolvable/rejectable Promise (ES2023-compatible `Promise.withResolvers`). */
export function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Capture native scheduling primitives before any test installs vi.useFakeTimers(),
// so settle() flushes microtasks and one real macrotask turn without deadlocking.
const _nativeSetImmediate =
  typeof globalThis.setImmediate === "function" ? globalThis.setImmediate.bind(globalThis) : null;
const _nativeSetTimeout = globalThis.setTimeout.bind(globalThis);

function _nextMacrotask(): Promise<void> {
  return new Promise<void>((resolve) => {
    if (_nativeSetImmediate) {
      _nativeSetImmediate(resolve);
    } else {
      _nativeSetTimeout(resolve, 0);
    }
  });
}

/** Drain pending microtasks across `rounds` resolved promise turns (default 8). */
export async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

/** Wait for pending microtasks, Lit `updateComplete` cycles, and one real macrotask turn. */
export async function settle(
  el?: { updateComplete?: Promise<unknown> } | null,
  ticks = 2,
): Promise<void> {
  const flush = async (): Promise<void> => {
    for (let i = 0; i < ticks; i += 1) {
      await Promise.resolve();
      if (el?.updateComplete) {
        await el.updateComplete;
      }
    }
  };
  await flush();
  await _nextMacrotask();
  await flush();
}
