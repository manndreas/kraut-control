/**
 * Reusable Lit `ReactiveController` for KrautControl WebSocket widget cards.
 *
 * Composes `WsSubscriptionController` with the standard per-card data lifecycle:
 * `hass` reference management, `data` / `loading` / `error` state, error retry
 * cooldown, server-clock offset (`server_now_utc`), entity watch-key fallback
 * diffing, explicit Retry recovery, and config-change resets.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { extractHaErrorMessage } from "../errors.ts";
import type { HassConnection, HomeAssistant } from "../types.ts";
import { WsSubscriptionController } from "./ws_subscription.ts";

const _DEFAULT_RETRY_COOLDOWN_MS = 30_000;

export interface WidgetDataOptions<T> {
  subscribeType: string;
  fallbackType: string;
  /** Build the current WS subscription/query parameters. */
  getParams: () => Record<string, unknown>;
  /** Compute a watched-entity signature for fallback polling and live re-renders. */
  getWatchKey: () => string;
  /** Error retry backoff in ms (default `30_000`). */
  retryCooldownMs?: number;
  /** Called whenever a new payload arrives (before `getWatchKey` is snapshotted). */
  onData?: (payload: T, receivedAtMs: number) => void;
  /**
   * Optional override invoked on `setHass` when live push is already active and
   * subscription params did not change (e.g. camera-only watch diff in Overview).
   */
  onSubscribedHass?: () => void;
  /**
   * Optional override invoked on `setHass` when push is NOT active and params did
   * not change (e.g. power-sensor debounce in Actuators). Return `true` if handled.
   */
  onFallbackHass?: (hass: HomeAssistant) => boolean;
  /** Called whenever `getWatchKey()` changes during a `setHass` tick. */
  onWatchChange?: () => void;
}

export class WidgetDataController<T> implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: WidgetDataOptions<T>;
  private readonly _wsSub: WsSubscriptionController<T>;

  private _hass: HomeAssistant | null = null;
  private _data: T | null = null;
  private _loading = false;
  private _error: string | null = null;
  private _retryAfterMs = 0;
  private _clockOffsetMs = 0;
  private _lastWatchKey = "";
  private _lastSubKey = "";
  private _lastConnection: HassConnection | null = null;

  constructor(host: ReactiveControllerHost, options: WidgetDataOptions<T>) {
    this._host = host;
    this._options = options;
    const retryCooldownMs = options.retryCooldownMs ?? _DEFAULT_RETRY_COOLDOWN_MS;
    // Register WsSubscriptionController first so its hostConnected() flips `_connected = true`
    // before our hostConnected() calls `sync(false)`.
    this._wsSub = new WsSubscriptionController<T>(host, {
      subscribeType: options.subscribeType,
      fallbackType: options.fallbackType,
      fallbackRetryCooldownMs: retryCooldownMs,
      onData: (payload) => {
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
        this._retryAfterMs = 0;
        this._options.onData?.(payload, nowClient);
        this._lastWatchKey = this._options.getWatchKey();
        this._host.requestUpdate();
      },
      onError: (err) => {
        this._loading = false;
        this._error = extractHaErrorMessage(err);
        this._retryAfterMs = Math.max(Date.now() + retryCooldownMs, this._wsSub.retryAfterMs);
        this._host.requestUpdate();
      },
    });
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

  get isSubscribed(): boolean {
    return this._wsSub.isSubscribed;
  }

  get retryAfterMs(): number {
    return this._retryAfterMs;
  }

  get clockOffsetMs(): number {
    return this._clockOffsetMs;
  }

  /** Return estimated server epoch ms adjusted by the latest `server_now_utc` offset. */
  serverNowMs(clientNowMs = Date.now()): number {
    return clientNowMs + this._clockOffsetMs;
  }

  hostConnected(): void {
    if (this._hass) {
      this.sync(false);
    }
  }

  hostDisconnected(): void {
    this._loading = false;
  }

  /** Update `hass` from the host's `set hass(hass)` property and sync/refresh as needed. */
  setHass(hass: HomeAssistant | null | undefined): void {
    const prevCallWS = this._hass?.callWS;
    this._hass = hass || null;
    if (!this._hass) {
      this._lastSubKey = "";
      this._lastConnection = null;
      this._loading = false;
      this._wsSub.sync(null, "", {});
      this._host.requestUpdate();
      return;
    }
    if (!this._data) {
      if (this._loading) {
        // Keep initial load single-flight across entity state ticks, while still re-fetching if
        // params, connection, or callWS transport changed mid-flight.
        const started = this.sync(false);
        if (!started && this._hass.callWS !== prevCallWS && !this._wsSub.isSubscribed) {
          void this._wsSub.refresh();
        }
        return;
      }
      if (Date.now() < this._retryAfterMs) {
        // Still allow immediate recovery on HA reconnect or language/param change.
        const nextConn = this._hass.connection ?? null;
        const nextKey = JSON.stringify(this._options.getParams());
        if (nextConn === this._lastConnection && nextKey === this._lastSubKey) {
          return;
        }
        this._retryAfterMs = 0;
      }
      this.sync(false);
      return;
    }
    const paramsChanged = this.sync(false);
    if (paramsChanged) {
      return;
    }
    if (this._wsSub.isSubscribed) {
      this._options.onSubscribedHass?.();
      return;
    }
    if (this._options.onFallbackHass) {
      if (this._options.onFallbackHass(this._hass)) {
        return;
      }
    }
    const watchKey = this._options.getWatchKey();
    if (watchKey !== this._lastWatchKey) {
      this._lastWatchKey = watchKey;
      this._options.onWatchChange?.();
      void this._wsSub.refresh();
    }
  }

  /** Synchronize WS params; returns `true` when a new subscription or fallback fetch started. */
  sync(forceRefresh = false): boolean {
    if (!this._hass) return false;
    const params = this._options.getParams();
    const key = JSON.stringify(params);
    const keyChanged = key !== this._lastSubKey;
    this._lastSubKey = key;
    this._lastConnection = this._hass.connection ?? null;
    const canFetch =
      typeof this._hass.connection?.subscribeMessage === "function" ||
      typeof this._hass.callWS === "function";
    const started = this._wsSub.sync(this._hass, key, params);
    // Only show a loading skeleton when a request actually started or is in flight so a
    // disconnected host or active fallback cooldown never traps a card in an infinite skeleton.
    if (!this._data && canFetch && (started || this._wsSub.isInFlight)) {
      this._loading = true;
      this._host.requestUpdate();
    }
    // Avoid double-fetching when sync() just initiated a new subscription/fallback.
    if (forceRefresh && !keyChanged && !started && !this._wsSub.isSubscribed) {
      void this._wsSub.refresh();
    }
    return keyChanged || started;
  }

  /** Force an immediate one-shot `callWS` refresh. */
  refresh(): Promise<void> {
    return this._wsSub.refresh();
  }

  /** Clear error state and backoff, reset subscription state, and immediately re-subscribe. */
  retry = (): void => {
    this._error = null;
    this._retryAfterMs = 0;
    this._lastSubKey = "";
    this._lastConnection = null;
    this._lastWatchKey = "";
    this._wsSub.sync(null, "", {});
    this.sync(false);
    this._host.requestUpdate();
  };

  /** Reset cached state on `setConfig()`; clears `data` when the growbox/entity target changed. */
  resetForConfig(
    targetChanged: boolean,
    forceRefresh = false,
    options?: { resync?: boolean },
  ): void {
    if (targetChanged) {
      this._data = null;
      this._clockOffsetMs = 0;
      this._loading = false;
      this._lastSubKey = "";
      this._lastConnection = null;
      // Tear down any previous growbox's push stream immediately so late events cannot leak in.
      this._wsSub.sync(null, "", {});
    }
    const shouldResync = options?.resync ?? true;
    if (targetChanged || shouldResync) {
      this._lastWatchKey = "";
      this._error = null;
      this._retryAfterMs = 0;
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
}
