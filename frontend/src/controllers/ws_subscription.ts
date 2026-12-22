/**
 * Reusable Lit `ReactiveController` for Home Assistant WebSocket push subscriptions.
 *
 * Uses `hass.connection.subscribeMessage(...)` when available so cards receive
 * instant multi-client updates without `setInterval` polling, and falls back
 * transparently to one-shot `hass.callWS(...)` when running against legacy
 * connections or `callWS`-only unit test mocks.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import type { HassConnection, HomeAssistant } from "../types.ts";

export interface WsSubscriptionOptions<T> {
  subscribeType: string;
  fallbackType: string;
  onData: (payload: T) => void;
  onError?: (err: unknown) => void;
  /** Cooldown in ms between automatic fallback `callWS` retries (default `15_000`). */
  fallbackRetryCooldownMs?: number;
}

// Rate-limit fallback `callWS` refreshes since cards invoke `sync()` on every `hass` tick.
const _FALLBACK_RETRY_COOLDOWN_MS = 15_000;

type SubscriptionState = "idle" | "subscribing" | "subscribed" | "fallback";

export class WsSubscriptionController<T> implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: WsSubscriptionOptions<T>;
  private _hass: HomeAssistant | null = null;
  private _connection: HassConnection | null = null;
  private _key = "";
  private _params: Record<string, unknown> | null = null;
  private _unsub: (() => void) | null = null;
  private _gen = 0;
  private _refreshSeq = 0;
  private _fallbackSeq = 0;
  private _state: SubscriptionState = "idle";
  private _fallbackInFlight = false;
  private _retryAfterMs = 0;
  private _cachedLabels: Record<string, string> | null = null;
  // Default true so `sync()` works before `connectedCallback` or in non-DOM test hosts;
  // `hostDisconnected()` flips it false to block late callbacks until re-attached.
  private _connected = true;

  constructor(host: ReactiveControllerHost, options: WsSubscriptionOptions<T>) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  /** True when a live HA `subscribeMessage` push stream is active. */
  get isSubscribed(): boolean {
    return this._state === "subscribed";
  }

  /** True while a subscription handshake or fallback fetch is currently in flight. */
  get isInFlight(): boolean {
    return this._state === "subscribing" || this._fallbackInFlight;
  }

  /** Epoch ms until automatic fallback retries are suppressed (0 when idle/subscribed). */
  get retryAfterMs(): number {
    return this._retryAfterMs;
  }

  private _fallbackCooldownMs(): number {
    return this._options.fallbackRetryCooldownMs ?? _FALLBACK_RETRY_COOLDOWN_MS;
  }

  hostConnected(): void {
    this._connected = true;
    if (
      this._hass &&
      this._params &&
      this._state !== "subscribed" &&
      this._state !== "subscribing"
    ) {
      void this._start(this._hass, this._params);
    }
  }

  hostDisconnected(): void {
    this._connected = false;
    this._teardown();
  }

  /**
   * Synchronize subscription parameters. No-ops when the serialized `key` and
   * underlying `hass.connection` match an active or in-flight subscription (or
   * a recently completed fallback within its retry cooldown). Returns `true`
   * when a new subscription or fallback fetch was initiated.
   */
  sync(
    hass: HomeAssistant | null | undefined,
    key: string,
    params: Record<string, unknown>,
  ): boolean {
    if (!hass) {
      this._hass = null;
      this._key = "";
      this._params = null;
      this._teardown();
      return false;
    }
    const prevKey = this._key;
    const nextConnection = hass.connection ?? null;
    const connectionChanged = nextConnection !== this._connection;
    const keyChanged = key !== prevKey;

    this._hass = hass;
    this._key = key;
    this._params = params;

    if (!this._connected) {
      return false;
    }

    const hasTransport =
      typeof hass.connection?.subscribeMessage === "function" || typeof hass.callWS === "function";
    if (!hasTransport) {
      // Do not enter fallback cooldown on a transport-less stub hass; start immediately once WS attaches.
      this._teardown();
      return false;
    }

    if (!keyChanged && !connectionChanged) {
      if (this._state === "subscribed" || this._state === "subscribing") {
        // Same connection & params (active or in-flight); avoid tearing down or storming
        return false;
      }
      if (this._state === "fallback") {
        if (this._fallbackInFlight || Date.now() < this._retryAfterMs) {
          return false;
        }
      }
    }

    void this._start(hass, params);
    return true;
  }

  /** Force an immediate one-shot refresh via `callWS`. */
  async refresh(): Promise<void> {
    if (!this._hass || !this._params || typeof this._hass.callWS !== "function") {
      return;
    }
    const gen = this._gen;
    const refreshSeq = ++this._refreshSeq;
    try {
      const data = await this._hass.callWS<T>({
        type: this._options.fallbackType,
        ...this._params,
      });
      if (gen === this._gen && refreshSeq === this._refreshSeq && this._connected) {
        if (this._state === "fallback") {
          this._retryAfterMs = Date.now() + this._fallbackCooldownMs();
        }
        this._options.onData(this._hydrateLabels(data));
        this._host.requestUpdate();
      }
    } catch (err) {
      if (gen === this._gen && refreshSeq === this._refreshSeq && this._connected) {
        if (this._state === "fallback") {
          this._retryAfterMs = Date.now() + this._fallbackCooldownMs();
        }
        this._options.onError?.(err);
      }
    }
  }

  private _teardown(): void {
    this._gen += 1;
    this._state = "idle";
    this._connection = null;
    this._fallbackInFlight = false;
    this._retryAfterMs = 0;
    this._cachedLabels = null;
    const unsub = this._unsub;
    this._unsub = null;
    if (unsub) {
      try {
        unsub();
      } catch {
        // Ignore disconnect teardown races
      }
    }
  }

  private _hydrateLabels(payload: unknown): T {
    if (payload && typeof payload === "object" && !Array.isArray(payload)) {
      const record = payload as Record<string, unknown>;
      if (record.labels && typeof record.labels === "object") {
        this._cachedLabels = record.labels as Record<string, string>;
      } else if (this._cachedLabels !== null && !("labels" in record)) {
        // Backend sends static labels once per subscription; reattach them transparently.
        return { ...record, labels: this._cachedLabels } as T;
      }
    }
    return payload as T;
  }

  private async _start(hass: HomeAssistant, params: Record<string, unknown>): Promise<void> {
    this._teardown();
    const gen = this._gen;
    this._connection = hass.connection ?? null;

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
              this._retryAfterMs = 0;
            }
            this._options.onData(this._hydrateLabels(payload));
            this._host.requestUpdate();
          },
          { type: this._options.subscribeType, ...params },
        );
        if (gen !== this._gen || !this._connected) {
          try {
            unsub();
          } catch {
            // Stale subscription resolved after teardown
          }
          return;
        }
        this._unsub = unsub;
        this._state = "subscribed";
        this._retryAfterMs = 0;
        return;
      } catch {
        // Fall through to one-shot callWS if backend lacks subscribe command
        if (gen !== this._gen || !this._connected) return;
      }
    }

    this._state = "fallback";
    if (typeof hass.callWS !== "function") {
      this._retryAfterMs = Date.now() + this._fallbackCooldownMs();
      return;
    }
    this._fallbackInFlight = true;
    // Track fallback completion independently from manual refresh() so an overlapping refresh
    // cannot prevent clearing _fallbackInFlight and permanently block future subscribe retries.
    const fallbackSeq = ++this._fallbackSeq;
    const refreshSeq = ++this._refreshSeq;
    try {
      const data = await hass.callWS<T>({
        type: this._options.fallbackType,
        ...params,
      });
      if (gen === this._gen && refreshSeq === this._refreshSeq && this._connected) {
        this._retryAfterMs = Date.now() + this._fallbackCooldownMs();
        this._options.onData(this._hydrateLabels(data));
        this._host.requestUpdate();
      }
    } catch (err) {
      if (gen === this._gen && refreshSeq === this._refreshSeq && this._connected) {
        this._retryAfterMs = Date.now() + this._fallbackCooldownMs();
        this._options.onError?.(err);
      }
    } finally {
      if (gen === this._gen && fallbackSeq === this._fallbackSeq) {
        this._fallbackInFlight = false;
      }
    }
  }
}
