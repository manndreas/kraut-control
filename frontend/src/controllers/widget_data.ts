/**
 * Reusable Lit `ReactiveController` for KrautControl WebSocket widget cards.
 *
 * Uses `hass.connection.subscribeMessage(...)` when available so cards receive
 * instant multi-client updates without `setInterval` polling, and falls back
 * transparently to one-shot `hass.callWS(...)` when running against legacy
 * connections or `callWS`-only unit test mocks.
 *
 * Manages the full per-card data lifecycle in a single controller with a single
 * `requestUpdate()` per payload: `hass` reference, `data` / `loading` / `error`
 * state, serialized one-shot `refresh()` coalescing, error & fallback retry
 * cooldowns, HA connection `"ready"` reconnect recovery, server-clock offset
 * (`server_now_utc`), entity watch-key diffing, boundary-expiry refreshes,
 * explicit Retry recovery, and config-change resets.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import type { HassConnection, HassUnsubscribeFunc, HomeAssistant } from "../types.ts";

const _DEFAULT_RETRY_COOLDOWN_MS = 30_000;
const _DEFAULT_BOUNDARY_COOLDOWN_MS = 60_000;

type SubscriptionState = "idle" | "subscribing" | "subscribed" | "fallback";

export type WidgetDataParams = Readonly<Record<string, unknown>>;

export type WidgetDataHost = ReactiveControllerHost & {
  readonly isConnected?: boolean;
};

export interface ResetForConfigOptions {
  readonly resync?: boolean;
}

/**
 * Equality check for flat WS param bags; compares primitives directly without
 * allocating and falls back to `JSON.stringify` only for nested object values.
 */
function _paramsEqual(prev: WidgetDataParams | null, next: WidgetDataParams): boolean {
  if (!prev) return false;
  const prevKeys = Object.keys(prev);
  const nextKeys = Object.keys(next);
  if (prevKeys.length !== nextKeys.length) return false;
  for (let i = 0; i < prevKeys.length; i += 1) {
    const key = prevKeys[i];
    if (!Object.hasOwn(next, key)) return false;
    const prevVal = prev[key];
    const nextVal = next[key];
    if (Object.is(prevVal, nextVal)) continue;
    if (
      typeof prevVal === "object" &&
      prevVal !== null &&
      typeof nextVal === "object" &&
      nextVal !== null
    ) {
      try {
        if (JSON.stringify(prevVal) === JSON.stringify(nextVal)) continue;
      } catch {
        return false;
      }
    }
    return false;
  }
  return true;
}

export interface WidgetDataOptions<T> {
  readonly subscribeType: string;
  readonly fallbackType: string;
  /** Build the current WS subscription/query parameters. */
  readonly getParams: () => WidgetDataParams;
  /** Compute a watched-entity signature for fallback polling and live re-renders. */
  readonly getWatchKey: () => string;
  /** Error & fallback retry backoff in ms (default `30_000`). */
  readonly retryCooldownMs?: number;
  /** Called whenever a new payload arrives (after `requestUpdate()`, before `getWatchKey` is snapshotted). */
  readonly onData?: (payload: T, receivedAtMs: number) => void;
  /**
   * Optional override invoked on `setHass` when live push is already active and
   * subscription params did not change (e.g. camera-only watch diff in Overview).
   */
  readonly onSubscribedHass?: () => void;
  /**
   * Optional override invoked on `setHass` when push is NOT active and params did
   * not change (e.g. power-sensor debounce in Actuators). Return `true` if handled.
   */
  readonly onFallbackHass?: (hass: HomeAssistant) => boolean;
  /** Called whenever `getWatchKey()` changes during a `setHass` tick. */
  readonly onWatchChange?: () => void;
}

export class WidgetDataController<T> implements ReactiveController {
  private readonly _host: WidgetDataHost;
  private readonly _options: WidgetDataOptions<T>;

  private _hass: HomeAssistant | null = null;
  private _connection: HassConnection | null = null;
  private _readyConn: HassConnection | null = null;
  private _params: WidgetDataParams | null = null;
  private _unsub: HassUnsubscribeFunc | null = null;
  private _gen = 0;
  private _refreshSeq = 0;
  private _state: SubscriptionState = "idle";
  private _refreshInFlight: Promise<void> | null = null;
  private _refreshQueued = false;
  private _fallbackRetryAfterMs = 0;
  private _connected: boolean;

  private _data: T | null = null;
  private _loading = false;
  private _error: string | null = null;
  private _errorRetryAfterMs = 0;
  private _clockOffsetMs = 0;
  private _lastWatchKey = "";
  private _lastIsAdmin: boolean | null = null;
  private _lastBoundaryRefreshKey = "";
  private _lastBoundaryRefreshAtMs = 0;

  private readonly _onConnectionReady = (): void => {
    if (!this._connected || !this._hass) return;
    if (this._error || this._state === "fallback" || this._state === "idle") {
      this._errorRetryAfterMs = 0;
      this._fallbackRetryAfterMs = 0;
      // Tear down stale error/fallback state on reconnect so a live push subscription
      // starts immediately even if a previous fallback callWS is still in flight.
      if (
        this._error ||
        (this._state === "fallback" &&
          typeof this._hass.connection?.subscribeMessage === "function")
      ) {
        this._teardown(this._readyConn);
      }
      this.sync(false);
    }
  };

  constructor(host: WidgetDataHost, options: WidgetDataOptions<T>) {
    this._host = host;
    this._options = options;
    this._connected = typeof host.isConnected === "boolean" ? host.isConnected : true;
    host.addController(this);
  }

  get hass(): HomeAssistant | null {
    return this._hass;
  }

  get data(): T | null {
    return this._data;
  }

  get loading(): boolean {
    return this._loading;
  }

  get error(): string | null {
    return this._error;
  }

  /** True when a live HA `subscribeMessage` push stream is active. */
  get isSubscribed(): boolean {
    return this._state === "subscribed";
  }

  /** True while a subscription handshake, fallback fetch, or manual refresh is in flight. */
  get isInFlight(): boolean {
    return this._state === "subscribing" || this._refreshInFlight !== null;
  }

  /** Epoch ms until automatic error retries/boundary refreshes are suppressed (0 when healthy). */
  get retryAfterMs(): number {
    return this._errorRetryAfterMs;
  }

  get clockOffsetMs(): number {
    return this._clockOffsetMs;
  }

  /** Return estimated server epoch ms adjusted by the latest `server_now_utc` offset. */
  serverNowMs(clientNowMs = Date.now()): number {
    return clientNowMs + this._clockOffsetMs;
  }

  private _cooldownMs(): number {
    const configured = this._options.retryCooldownMs;
    if (configured === undefined) return _DEFAULT_RETRY_COOLDOWN_MS;
    return Number.isFinite(configured) && configured >= 0 ? configured : _DEFAULT_RETRY_COOLDOWN_MS;
  }

  private _refreshTarget(): {
    hass: HomeAssistant;
    params: WidgetDataParams;
  } | null {
    const hass = this._hass;
    const params = this._params;
    if (!this._connected || !hass || !params || typeof hass.callWS !== "function") {
      return null;
    }
    return { hass, params };
  }

  private _detachReadyListener(): void {
    if (this._readyConn && typeof this._readyConn.removeEventListener === "function") {
      this._readyConn.removeEventListener("ready", this._onConnectionReady);
    }
    this._readyConn = null;
  }

  // Callers guarantee _connected === true before attaching a reconnect listener.
  private _attachReadyListener(conn: HassConnection | null): void {
    if (this._readyConn === conn) return;
    this._detachReadyListener();
    if (conn && typeof conn.addEventListener === "function") {
      conn.addEventListener("ready", this._onConnectionReady);
      this._readyConn = conn;
    }
  }

  private _safeUnsub(unsub: HassUnsubscribeFunc | null | undefined): void {
    if (typeof unsub !== "function") return;
    try {
      void Promise.resolve(unsub()).catch(() => undefined);
    } catch {
      // Ignore disconnect teardown races
    }
  }

  hostConnected(): void {
    this._connected = true;
    if (this._hass) {
      this._lastIsAdmin = this._hass.user?.is_admin !== false;
      this._attachReadyListener(this._hass.connection ?? null);
      this.sync(false);
    }
  }

  hostDisconnected(): void {
    this._connected = false;
    this._loading = false;
    this._errorRetryAfterMs = 0;
    this._teardown();
  }

  /** Update `hass` from the host's `set hass(hass)` property and sync/refresh as needed. */
  setHass(hass: HomeAssistant | null | undefined): void {
    const prevHass = this._hass;
    const prevCallWS = prevHass?.callWS;
    this._hass = hass || null;
    if (!this._hass) {
      if (!prevHass) return;
      this._params = null;
      this._lastWatchKey = "";
      this._lastIsAdmin = null;
      this._lastBoundaryRefreshKey = "";
      this._lastBoundaryRefreshAtMs = 0;
      this._loading = false;
      this._errorRetryAfterMs = 0;
      this._teardown();
      this._host.requestUpdate();
      return;
    }
    if (!this._connected) {
      return;
    }
    const nextIsAdmin = this._hass.user?.is_admin !== false;
    const adminChanged = this._lastIsAdmin !== null && this._lastIsAdmin !== nextIsAdmin;
    this._lastIsAdmin = nextIsAdmin;
    this._attachReadyListener(this._hass.connection ?? null);
    if (!this._data) {
      if (this._loading) {
        // Keep initial load single-flight across entity state ticks, while still re-fetching if
        // params, connection, or callWS transport changed mid-flight.
        const started = this.sync(false);
        if (!started && this._state === "fallback" && this._hass.callWS !== prevCallWS) {
          this._gen += 1;
          this._refreshInFlight = null;
          this._refreshQueued = false;
          void this.refresh();
        }
        return;
      }
      if (Date.now() < this._errorRetryAfterMs) {
        // Still allow immediate recovery on HA reconnect or language/param change.
        const nextConn = this._hass.connection ?? null;
        const nextParams = this._options.getParams();
        if (nextConn === this._connection && _paramsEqual(this._params, nextParams)) {
          return;
        }
        this._errorRetryAfterMs = 0;
        this._fallbackRetryAfterMs = 0;
      }
      this.sync(false);
      return;
    }
    if (adminChanged) {
      this._host.requestUpdate();
    }
    const syncStarted = this.sync(false);
    if (syncStarted) {
      return;
    }
    if (this.isSubscribed) {
      this._options.onSubscribedHass?.();
      return;
    }
    // Skip fallback polling while a push handshake is still in flight or transport is absent.
    if (this._state !== "fallback") {
      return;
    }
    if (this._options.onFallbackHass?.(this._hass)) {
      return;
    }
    const watchKey = this._options.getWatchKey();
    if (watchKey !== this._lastWatchKey) {
      this._lastWatchKey = watchKey;
      this._options.onWatchChange?.();
      void this.refresh();
    }
  }

  /** Synchronize WS params; returns `true` when a new subscription or fallback fetch started. */
  sync(forceRefresh = false): boolean {
    if (!this._hass || !this._connected) return false;
    const params = this._options.getParams();
    const paramsChanged = !_paramsEqual(this._params, params);
    const nextConnection = this._hass.connection ?? null;
    const connectionChanged = nextConnection !== this._connection;

    if (paramsChanged) {
      this._params = { ...params };
    }

    const hasTransport =
      typeof this._hass.connection?.subscribeMessage === "function" ||
      typeof this._hass.callWS === "function";
    if (!hasTransport) {
      // Do not enter fallback cooldown on a transport-less stub hass; start immediately once WS attaches.
      const gen = this._teardown(nextConnection);
      if (gen !== this._gen) {
        return false;
      }
      this._attachReadyListener(nextConnection);
      this._errorRetryAfterMs = 0;
      if (this._loading) {
        this._loading = false;
        this._host.requestUpdate();
      }
      return false;
    }

    let started = false;
    const alreadyCovered =
      !paramsChanged &&
      !connectionChanged &&
      (this._state === "subscribed" ||
        this._state === "subscribing" ||
        (this._state === "fallback" &&
          (this._refreshInFlight !== null || Date.now() < this._fallbackRetryAfterMs)));
    if (!alreadyCovered) {
      void this._start(this._hass, params);
      started = true;
    }

    // Only show a loading skeleton when a request is genuinely in flight so a
    // disconnected host, synchronous failure, or active cooldown never traps a card.
    if (!this._data && this.isInFlight && !this._loading) {
      this._loading = true;
      this._host.requestUpdate();
    }
    // Avoid double-fetching when sync() just initiated a new subscription/fallback or push is active.
    if (forceRefresh && !started && this._state === "fallback") {
      if (this._refreshTarget()) {
        if (!this._data && !this._loading) {
          this._loading = true;
          this._host.requestUpdate();
        }
        void this.refresh();
      }
    }
    return started;
  }

  /** Force a serialized one-shot `callWS` refresh (coalesces overlapping calls to one trailing fetch). */
  refresh(): Promise<void> {
    const target = this._refreshTarget();
    if (!target) {
      return Promise.resolve();
    }
    if (this._refreshInFlight) {
      this._refreshQueued = true;
      return this._refreshInFlight;
    }
    let settled = false;
    const run = this._runRefreshLoop(target, () => {
      settled = true;
    });
    if (!settled) {
      this._refreshInFlight = run;
    }
    return run;
  }

  private async _runRefreshLoop(
    initialTarget: {
      hass: HomeAssistant;
      params: WidgetDataParams;
    },
    onSettled: () => void,
  ): Promise<void> {
    const gen = this._gen;
    let target = initialTarget;
    try {
      for (;;) {
        const refreshSeq = ++this._refreshSeq;
        try {
          const data = await target.hass.callWS<T>({
            ...target.params,
            type: this._options.fallbackType,
          });
          if (gen === this._gen && refreshSeq === this._refreshSeq && this._connected) {
            if (this._state === "fallback") {
              this._fallbackRetryAfterMs = Date.now() + this._cooldownMs();
            }
            this._handleData(data);
          }
        } catch (err) {
          if (
            gen === this._gen &&
            refreshSeq === this._refreshSeq &&
            this._connected &&
            (!this._refreshQueued || !this._refreshTarget())
          ) {
            if (this._state === "fallback") {
              this._fallbackRetryAfterMs = Date.now() + this._cooldownMs();
            }
            this._handleError(err);
          }
        }
        if (gen !== this._gen || !this._refreshQueued) {
          return;
        }
        const nextTarget = this._refreshTarget();
        if (!nextTarget) {
          return;
        }
        this._refreshQueued = false;
        target = nextTarget;
      }
    } finally {
      onSettled();
      if (gen === this._gen) {
        this._refreshInFlight = null;
      }
    }
  }

  /**
   * Trigger a deduplicated one-shot refresh once a timed deadline expires
   * (e.g. actuator pause/hold, irrigation pulse/soak, or light-cycle switch).
   * Returns `true` when a refresh was dispatched.
   */
  refreshIfBoundaryExpired(
    expiredKey: string | null,
    cooldownMs = _DEFAULT_BOUNDARY_COOLDOWN_MS,
    nowMs = Date.now(),
  ): boolean {
    if (!expiredKey || !this._data || !this._refreshTarget() || nowMs < this._errorRetryAfterMs) {
      return false;
    }
    const effectiveCooldown =
      Number.isFinite(cooldownMs) && cooldownMs >= 0 ? cooldownMs : _DEFAULT_BOUNDARY_COOLDOWN_MS;
    if (
      expiredKey === this._lastBoundaryRefreshKey &&
      nowMs >= this._lastBoundaryRefreshAtMs &&
      nowMs - this._lastBoundaryRefreshAtMs < effectiveCooldown
    ) {
      return false;
    }
    this._lastBoundaryRefreshKey = expiredKey;
    this._lastBoundaryRefreshAtMs = nowMs;
    void this.refresh();
    return true;
  }

  /** Clear error state and backoff, reset subscription state, and immediately re-subscribe. */
  readonly retry = (): void => {
    this._error = null;
    this._errorRetryAfterMs = 0;
    this._params = null;
    this._lastWatchKey = "";
    this._lastBoundaryRefreshKey = "";
    this._lastBoundaryRefreshAtMs = 0;
    this._teardown(this._connected ? (this._hass?.connection ?? null) : null);
    const wasLoading = this._loading;
    this.sync(false);
    if (wasLoading === this._loading) {
      this._host.requestUpdate();
    }
  };

  /** Reset cached state on `setConfig()`; clears `data` when the growbox/entity target changed. */
  resetForConfig(
    targetChanged: boolean,
    forceRefresh = false,
    options?: ResetForConfigOptions,
  ): void {
    const shouldResync = options?.resync ?? true;
    if (targetChanged) {
      this._data = null;
      this._clockOffsetMs = 0;
      this._loading = false;
      this._params = null;
      this._lastBoundaryRefreshKey = "";
      this._lastBoundaryRefreshAtMs = 0;
      // Tear down any previous growbox's push stream immediately so late events cannot leak in.
      this._teardown(shouldResync ? (this._hass?.connection ?? null) : null);
    }
    if (targetChanged || shouldResync) {
      this._lastWatchKey = "";
      this._error = null;
      this._errorRetryAfterMs = 0;
    }
    if (this._hass && shouldResync) {
      this.sync(forceRefresh);
    }
    this._host.requestUpdate();
  }

  /** Clear cached watch key so the next `hass` tick or background poll re-evaluates cleanly. */
  invalidateWatchKey(): void {
    this._lastWatchKey = "";
  }

  private _teardown(keepReadyConn: HassConnection | null = null): number {
    const gen = ++this._gen;
    this._state = "idle";
    this._connection = null;
    if (!keepReadyConn || this._readyConn !== keepReadyConn) {
      this._detachReadyListener();
    }
    this._refreshInFlight = null;
    this._refreshQueued = false;
    this._fallbackRetryAfterMs = 0;
    const unsub = this._unsub;
    this._unsub = null;
    this._safeUnsub(unsub);
    return gen;
  }

  private _handleData(rawPayload: unknown): void {
    const gen = this._gen;
    const payload = rawPayload as T;
    const nowClient = Date.now();
    const serverUtc =
      payload && typeof payload === "object" && "server_now_utc" in payload
        ? (payload as { server_now_utc?: unknown }).server_now_utc
        : undefined;
    const serverMs = typeof serverUtc === "string" ? Date.parse(serverUtc) : Number.NaN;
    this._clockOffsetMs = Number.isFinite(serverMs) ? serverMs - nowClient : 0;
    this._data = payload;
    this._loading = false;
    this._error = null;
    this._errorRetryAfterMs = 0;
    // Schedule the Lit update before onData so callbacks awaiting host.updateComplete
    // (e.g. cold-start same-tab scroll handoffs) wait for the new payload render.
    this._host.requestUpdate();
    this._options.onData?.(payload, nowClient);
    if (gen !== this._gen) {
      return;
    }
    this._lastWatchKey = this._options.getWatchKey();
  }

  private _handleError(err: unknown): void {
    this._loading = false;
    const paramLang = typeof this._params?.language === "string" ? this._params.language : "";
    const lang = paramLang || this._hass?.locale?.language || this._hass?.language;
    this._error = extractHaErrorMessage(err, undefined, lang);
    this._errorRetryAfterMs = Math.max(Date.now() + this._cooldownMs(), this._fallbackRetryAfterMs);
    this._host.requestUpdate();
  }

  private async _start(hass: HomeAssistant, params: WidgetDataParams): Promise<void> {
    const nextConn = hass.connection ?? null;
    const gen = this._teardown(nextConn);
    // Re-entrant unsub() callbacks may disconnect the host or start a newer generation.
    if (gen !== this._gen || !this._connected) return;
    this._connection = nextConn;
    this._attachReadyListener(this._connection);

    let activeHass: HomeAssistant = hass;
    let subscribeErr: unknown;
    const subscribeFn = hass.connection?.subscribeMessage;
    if (typeof subscribeFn === "function") {
      this._state = "subscribing";
      try {
        const unsub = await subscribeFn.call(
          hass.connection,
          (payload: unknown) => {
            if (gen !== this._gen || !this._connected) return;
            // HA delivers the initial push before subscribeMessage() resolves; promote state
            // immediately so onData callbacks and first renders see isSubscribed === true.
            if (this._state === "subscribing") {
              this._state = "subscribed";
              this._fallbackRetryAfterMs = 0;
            }
            this._refreshSeq += 1;
            this._handleData(payload);
          },
          { ...params, type: this._options.subscribeType },
        );
        if (gen !== this._gen || !this._connected) {
          this._safeUnsub(unsub);
          return;
        }
        this._unsub = unsub;
        this._state = "subscribed";
        this._fallbackRetryAfterMs = 0;
        return;
      } catch (err) {
        // Fall through to one-shot callWS if backend lacks subscribe command.
        // Pick up any newer same-connection hass instance; setHass(null) clears _hass and bumps _gen.
        const currentHass = this._hass;
        if (!currentHass || gen !== this._gen || !this._connected) return;
        activeHass = currentHass;
        subscribeErr = err;
      }
    }

    this._state = "fallback";
    if (typeof activeHass.callWS !== "function") {
      this._fallbackRetryAfterMs = Date.now() + this._cooldownMs();
      this._handleError(subscribeErr);
      return;
    }
    if (!this._refreshInFlight) {
      await this.refresh();
    }
  }
}
