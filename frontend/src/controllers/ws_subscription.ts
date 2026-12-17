/**
 * Reusable Lit `ReactiveController` for Home Assistant WebSocket push subscriptions.
 *
 * Uses `hass.connection.subscribeMessage(...)` when available so cards receive
 * instant multi-client updates without `setInterval` polling, and falls back
 * transparently to one-shot `hass.callWS(...)` when running against legacy
 * connections or `callWS`-only unit test mocks.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import type { HomeAssistant } from "../types.ts";

export interface WsSubscriptionOptions<T> {
  subscribeType: string;
  fallbackType: string;
  onData: (payload: T) => void;
  onError?: (err: unknown) => void;
}

export class WsSubscriptionController<T> implements ReactiveController {
  private readonly _host: ReactiveControllerHost;
  private readonly _options: WsSubscriptionOptions<T>;
  private _hass: HomeAssistant | null = null;
  private _key = "";
  private _params: Record<string, unknown> | null = null;
  private _unsub: (() => void) | null = null;
  private _gen = 0;
  private _subscribed = false;
  private _connected = true;

  constructor(host: ReactiveControllerHost, options: WsSubscriptionOptions<T>) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  /** True when a live HA `subscribeMessage` push stream is active. */
  get isSubscribed(): boolean {
    return this._subscribed;
  }

  hostConnected(): void {
    this._connected = true;
    if (this._hass && this._params && !this._subscribed) {
      void this._start(this._hass, this._params);
    }
  }

  hostDisconnected(): void {
    this._connected = false;
    this._teardown();
  }

  /**
   * Synchronize subscription parameters. No-ops when the serialized `key`
   * matches the active subscription (and a live stream is already running).
   */
  sync(hass: HomeAssistant | null | undefined, key: string, params: Record<string, unknown>): void {
    if (!hass) {
      this._hass = null;
      this._teardown();
      return;
    }
    const prevKey = this._key;
    const hassChanged = this._hass !== hass;
    this._hass = hass;
    this._key = key;
    this._params = params;

    if (this._subscribed && key === prevKey && !hassChanged) {
      return;
    }
    if (this._subscribed && key === prevKey && hass.connection?.subscribeMessage) {
      // Same connection & params; HA pushes updates without re-subscribing
      return;
    }
    if (!this._connected) {
      return;
    }
    void this._start(hass, params);
  }

  /** Force an immediate one-shot refresh via `callWS`. */
  async refresh(): Promise<void> {
    if (!this._hass || !this._params || typeof this._hass.callWS !== "function") {
      return;
    }
    const gen = this._gen;
    try {
      const data = await this._hass.callWS<T>({
        type: this._options.fallbackType,
        ...this._params,
      });
      if (gen === this._gen && this._connected) {
        this._options.onData(data);
        this._host.requestUpdate();
      }
    } catch (err) {
      if (gen === this._gen && this._connected) {
        this._options.onError?.(err);
      }
    }
  }

  private _teardown(): void {
    this._gen += 1;
    this._subscribed = false;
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

  private async _start(hass: HomeAssistant, params: Record<string, unknown>): Promise<void> {
    this._teardown();
    const gen = this._gen;

    const subscribeFn = hass.connection?.subscribeMessage;
    if (typeof subscribeFn === "function") {
      try {
        const unsub = await subscribeFn.call(
          hass.connection,
          (payload: unknown) => {
            if (gen !== this._gen || !this._connected) return;
            this._options.onData(payload as T);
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
        this._subscribed = true;
        return;
      } catch {
        // Fall through to one-shot callWS if backend lacks subscribe command
        if (gen !== this._gen || !this._connected) return;
      }
    }

    if (typeof hass.callWS !== "function") return;
    try {
      const data = await hass.callWS<T>({
        type: this._options.fallbackType,
        ...params,
      });
      if (gen === this._gen && this._connected) {
        this._options.onData(data);
        this._host.requestUpdate();
      }
    } catch (err) {
      if (gen === this._gen && this._connected) {
        this._options.onError?.(err);
      }
    }
  }
}
