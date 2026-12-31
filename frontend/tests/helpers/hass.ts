/**
 * Typed Home Assistant mocks and WebSocket connection/subscription helpers
 * shared across KrautControl frontend tests.
 *
 * Keep this module free of `node:*` imports so Vite can bundle it directly into
 * browser-mode suites as well as happy-dom unit tests.
 */

import { type Mock, vi } from "vitest";

import type {
  HassConnection,
  HassConnectionEvent,
  HassUnsubscribeFunc,
  HomeAssistant,
} from "../../src/types.ts";

export {
  createMockHass,
  type MockHassResult,
  type RecordedServiceCall,
} from "../fixtures/payloads.ts";

export {
  captureEvents,
  createDeferred,
  type Deferred,
  type EventCapture,
  flushMicrotasks,
  settle,
} from "./async.ts";

export type CallWSImpl = (msg: Readonly<Record<string, unknown>>) => unknown;

export type CallServiceImpl = (
  domain: string,
  service: string,
  serviceData?: Readonly<Record<string, unknown>>,
  target?: Readonly<Record<string, unknown>>,
  notifyOnError?: boolean,
  returnResponse?: boolean,
) => unknown;

export type MockCallWS = HomeAssistant["callWS"] &
  Mock<(msg: Readonly<Record<string, unknown>>) => Promise<unknown>>;

export type MockCallService = Mock<NonNullable<HomeAssistant["callService"]>>;

export type MockSubscribeMessage = NonNullable<HassConnection["subscribeMessage"]> &
  Mock<
    (
      callback: (event: unknown) => void,
      subscribeMessage: Readonly<Record<string, unknown>>,
      options?: { readonly resubscribe?: boolean },
    ) => Promise<HassUnsubscribeFunc>
  >;

export type MockUnsubscribe = Mock<HassUnsubscribeFunc>;

export interface MockHomeAssistant extends HomeAssistant {
  readonly callWS: MockCallWS;
  readonly callService?: MockCallService;
}

export interface SubHomeAssistant extends MockHomeAssistant {
  readonly connection: HassConnection;
  readonly callService: MockCallService;
}

export interface MockConnectionHandle {
  connection: HassConnection;
  addEventListener: Mock<NonNullable<HassConnection["addEventListener"]>>;
  removeEventListener: Mock<NonNullable<HassConnection["removeEventListener"]>>;
  /** Dispatch a HA connection lifecycle event (`"ready"`, `"disconnected"`, `"reconnect-error"`). */
  emit: (event: HassConnectionEvent) => void;
  /** Number of active listeners currently registered for `event`. */
  listenerCount: (event: HassConnectionEvent) => number;
}

/** Create a Vitest mock assignable to `HomeAssistant["callWS"]` with Promise normalization. */
export function mockCallWS(impl: CallWSImpl = async () => ({})): MockCallWS {
  const fn = vi.fn((msg: Readonly<Record<string, unknown>>): Promise<unknown> => {
    try {
      return Promise.resolve(impl(msg));
    } catch (err) {
      return Promise.reject(err);
    }
  });
  return fn as unknown as MockCallWS;
}

/** Create a Vitest mock assignable to `HomeAssistant["callService"]` with Promise normalization. */
export function mockCallService(impl: CallServiceImpl = async () => ({})): MockCallService {
  return vi.fn(
    (
      domain: string,
      service: string,
      serviceData?: Readonly<Record<string, unknown>>,
      target?: Readonly<Record<string, unknown>>,
      notifyOnError?: boolean,
      returnResponse?: boolean,
    ): Promise<unknown> => {
      try {
        return Promise.resolve(
          impl(domain, service, serviceData, target, notifyOnError, returnResponse),
        );
      } catch (err) {
        return Promise.reject(err);
      }
    },
  );
}

function _resolveMockCallWS(
  wsOpt: CallWSImpl | MockCallWS | undefined,
  fallback: CallWSImpl,
): MockCallWS {
  if (wsOpt && vi.isMockFunction(wsOpt)) {
    return wsOpt as unknown as MockCallWS;
  }
  return mockCallWS(wsOpt ?? fallback);
}

function _resolveMockCallService(svcOpt: CallServiceImpl | MockCallService): MockCallService {
  if (vi.isMockFunction(svcOpt)) {
    return svcOpt as unknown as MockCallService;
  }
  return mockCallService(svcOpt);
}

/**
 * Create a typed `HassConnection` stub with real `addEventListener`/`removeEventListener`
 * tracking and an `emit(event)` trigger for connection lifecycle events.
 */
export function makeMockConnection(overrides: Partial<HassConnection> = {}): MockConnectionHandle {
  const listeners = new Map<HassConnectionEvent, Set<() => void>>();
  const addEventListener = vi.fn((event: HassConnectionEvent, listener: () => void): void => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(listener);
  });
  const removeEventListener = vi.fn((event: HassConnectionEvent, listener: () => void): void => {
    listeners.get(event)?.delete(listener);
  });
  const emit = (event: HassConnectionEvent): void => {
    const set = listeners.get(event);
    if (!set) return;
    // Snapshot so listeners removing themselves or siblings during emit never skip or double-fire.
    for (const listener of [...set]) {
      if (set.has(listener)) {
        listener();
      }
    }
  };
  const listenerCount = (event: HassConnectionEvent): number => listeners.get(event)?.size ?? 0;

  return {
    connection: {
      addEventListener,
      removeEventListener,
      ...overrides,
    },
    addEventListener,
    removeEventListener,
    emit,
    listenerCount,
  };
}

export interface MockHassOptions extends Omit<Partial<HomeAssistant>, "callWS" | "callService"> {
  callWS?: CallWSImpl | MockCallWS;
  callService?: CallServiceImpl | MockCallService;
}

/** Build a strongly typed `HomeAssistant` stub with optional WS/service overrides. */
export function makeMockHass(options: MockHassOptions = {}): MockHomeAssistant {
  const { callWS: wsOpt, callService: svcOpt, ...rest } = options;
  const callWS = _resolveMockCallWS(wsOpt, async () => ({}));
  const callService = svcOpt === undefined ? undefined : _resolveMockCallService(svcOpt);
  return {
    language: "en",
    states: {},
    ...rest,
    callWS,
    ...(callService ? { callService } : {}),
  };
}

export interface SubHassOptions extends Omit<MockHassOptions, "connection"> {
  /** Extra fields to merge onto `hass.connection` (e.g. overriding `addEventListener`). */
  connectionExtra?: Partial<HassConnection>;
  /** Custom `unsubscribe` callback or mock invoked when a subscription tears down. */
  unsubscribe?: HassUnsubscribeFunc | Mock;
  /** Whether `subscribeMessage` pushes `initialPayload` immediately (default `true`). */
  emitInitial?: boolean;
}

export interface SubHassHandle<T> {
  hass: SubHomeAssistant;
  push: (next: T) => void;
  callWS: MockCallWS;
  callService: MockCallService;
  unsubscribe: MockUnsubscribe;
  subscribeMessage: MockSubscribeMessage;
  /** Number of active (non-unsubscribed) `subscribeMessage` listeners. */
  subscriberCount: () => number;
  /** Emit a HA connection lifecycle event (e.g. `"ready"`, `"disconnected"`). */
  emitConnectionEvent: (event: HassConnectionEvent) => void;
}

interface SubscriberEntry<T> {
  readonly cb: (payload: T) => void;
}

/**
 * Build a `HomeAssistant` mock wired with `connection.subscribeMessage` (supporting
 * multiple concurrent subscribers and real unsubscribe teardown) plus connection
 * lifecycle events (`addEventListener`/`removeEventListener`).
 */
export function makeSubHass<T>(initialPayload: T, options: SubHassOptions = {}): SubHassHandle<T> {
  const {
    callWS: wsOpt,
    callService: svcOpt,
    connectionExtra,
    unsubscribe: unsubOpt,
    emitInitial = true,
    ...rest
  } = options;
  let latest = initialPayload;
  const subscribers = new Set<SubscriberEntry<T>>();
  const unsubscribe: MockUnsubscribe = unsubOpt
    ? vi.isMockFunction(unsubOpt)
      ? (unsubOpt as unknown as MockUnsubscribe)
      : vi.fn<HassUnsubscribeFunc>(unsubOpt)
    : vi.fn<HassUnsubscribeFunc>();
  const subscribeMessage = vi.fn(
    async (
      cb: (event: unknown) => void,
      _msg: Readonly<Record<string, unknown>>,
      _options?: { readonly resubscribe?: boolean },
    ): Promise<HassUnsubscribeFunc> => {
      const entry: SubscriberEntry<T> = { cb: cb as (payload: T) => void };
      subscribers.add(entry);
      if (emitInitial) {
        try {
          entry.cb(latest);
        } catch (err) {
          subscribers.delete(entry);
          throw err;
        }
      }
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        subscribers.delete(entry);
        return unsubscribe();
      };
    },
  ) as unknown as MockSubscribeMessage;

  const connHandle = makeMockConnection({
    subscribeMessage,
    ...connectionExtra,
  });
  const callWS = _resolveMockCallWS(wsOpt, async () => latest);
  const callService = _resolveMockCallService(svcOpt ?? (async () => ({})));
  const initialLang =
    typeof initialPayload === "object" &&
    initialPayload !== null &&
    "language" in initialPayload &&
    typeof (initialPayload as { language?: unknown }).language === "string"
      ? (initialPayload as { language: string }).language
      : "en";
  const hass: SubHomeAssistant = {
    language: initialLang,
    states: {},
    ...rest,
    connection: connHandle.connection,
    callWS,
    callService,
  };
  return {
    hass,
    push: (next: T) => {
      latest = next;
      for (const entry of [...subscribers]) {
        if (subscribers.has(entry)) {
          entry.cb(next);
        }
      }
    },
    callWS,
    callService,
    unsubscribe,
    subscribeMessage,
    subscriberCount: () => subscribers.size,
    emitConnectionEvent: connHandle.emit,
  };
}
