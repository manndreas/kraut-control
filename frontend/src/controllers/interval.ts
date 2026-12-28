/**
 * Reusable Lit `ReactiveController` owning one `setInterval` handle.
 *
 * Replaces the per-card `_timerId` / `setInterval` / `unrefTimer` / `clearInterval` boilerplate:
 * the timer is unref'd under Node test runners, refuses to schedule while the host is
 * disconnected, clamps periods to the 32-bit timer limit, and always clears handles and
 * `visibilitychange` listeners on `stop()` / `hostDisconnected()`.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { unrefTimer } from "../shared/runtime.ts";

/** Maximum signed 32-bit timer delay in ms; larger values overflow to 1 ms in browsers and Node. */
export const MAX_INTERVAL_MS = 2_147_483_647;

export type IntervalHost = ReactiveControllerHost & {
  readonly isConnected?: boolean;
};

export interface IntervalOptions {
  /** Skip firing the interval callback while `document.hidden` is true. */
  pauseWhenHidden?: boolean;
  /** Invoked immediately when `document` becomes visible again while the interval is active. */
  onVisible?: () => void;
}

function _isDocumentHidden(): boolean {
  return (
    typeof document !== "undefined" &&
    (Boolean(document.hidden) || document.visibilityState === "hidden")
  );
}

function _isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    "then" in value &&
    typeof (value as { then: unknown }).then === "function"
  );
}

export class IntervalController implements ReactiveController {
  private readonly _host: IntervalHost;
  private _connected = true;
  private _id: ReturnType<typeof setInterval> | null = null;
  private _gen = 0;
  private _ms = 0;
  private _callback: (() => void) | null = null;
  private _pauseWhenHidden = false;
  private _onVisible: (() => void) | null = null;
  private _visibilityTarget: Document | null = null;

  constructor(host: IntervalHost) {
    this._host = host;
    host.addController(this);
  }

  /** True while an interval is scheduled. */
  get running(): boolean {
    return this._id !== null;
  }

  /** Period of the active interval in ms, or 0 when stopped. */
  get intervalMs(): number {
    return this._ms;
  }

  private _isHostConnected(): boolean {
    return this._connected && this._host.isConnected !== false;
  }

  private _invoke(fn: () => void): void {
    const result: unknown = (fn as () => unknown)();
    // Swallow rejected async callbacks so a transient async tick failure does not surface as
    // an unhandled rejection; synchronous throws propagate so caller/browser reporting stays intact.
    if (_isPromiseLike(result)) {
      void Promise.resolve(result).catch(() => undefined);
    }
  }

  private readonly _handleVisibilityChange = (): void => {
    if (!this._isHostConnected()) {
      this.stop();
      return;
    }
    if (!_isDocumentHidden()) {
      this._invoke(this._onVisible!);
    }
  };

  private _detachVisibilityListener(): void {
    if (this._visibilityTarget) {
      this._visibilityTarget.removeEventListener("visibilitychange", this._handleVisibilityChange);
      this._visibilityTarget = null;
    }
  }

  private _syncVisibilityListener(onVisible: (() => void) | null): void {
    this._onVisible = onVisible;
    const doc = typeof document !== "undefined" ? document : null;
    if (onVisible && doc) {
      if (this._visibilityTarget !== doc) {
        this._detachVisibilityListener();
        doc.addEventListener("visibilitychange", this._handleVisibilityChange);
        this._visibilityTarget = doc;
      }
    } else {
      this._detachVisibilityListener();
    }
  }

  /** Start `callback` every `ms`; updates callback/options in place when already running at the same period. */
  ensure(callback: () => void, ms: number, options?: IntervalOptions): void {
    if (!this._isHostConnected() || !Number.isFinite(ms) || ms <= 0) {
      this.stop();
      return;
    }
    const periodMs = Math.min(ms, MAX_INTERVAL_MS);
    const pauseWhenHidden = options?.pauseWhenHidden ?? false;
    const onVisible = options?.onVisible ?? null;
    if (this._id !== null && this._ms === periodMs) {
      this._callback = callback;
      this._pauseWhenHidden = pauseWhenHidden;
      this._syncVisibilityListener(onVisible);
      return;
    }
    this.stop();
    const gen = ++this._gen;
    const id = setInterval(() => {
      // Ignore late ticks from superseded or stopped handles.
      if (gen !== this._gen) {
        return;
      }
      if (!this._isHostConnected()) {
        this.stop();
        return;
      }
      if (this._pauseWhenHidden && _isDocumentHidden()) {
        return;
      }
      this._invoke(this._callback!);
    }, periodMs);
    this._id = id;
    this._ms = periodMs;
    this._callback = callback;
    this._pauseWhenHidden = pauseWhenHidden;
    unrefTimer(id);
    this._syncVisibilityListener(onVisible);
  }

  stop(): void {
    this._gen += 1;
    if (this._id !== null) {
      clearInterval(this._id);
      this._id = null;
    }
    this._ms = 0;
    this._callback = null;
    this._pauseWhenHidden = false;
    this._syncVisibilityListener(null);
  }

  hostConnected(): void {
    this._connected = true;
  }

  hostDisconnected(): void {
    this._connected = false;
    this.stop();
  }
}
