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
  private _gen = 0;
  private _active: {
    readonly id: ReturnType<typeof setInterval>;
    readonly ms: number;
    readonly tick: { callback: () => void; pauseWhenHidden: boolean };
  } | null = null;
  private _visibility: {
    readonly doc: Document;
    readonly listener: () => void;
    onVisible: () => void;
  } | null = null;

  constructor(host: IntervalHost) {
    this._host = host;
    host.addController(this);
  }

  /** True while an interval is scheduled. */
  get running(): boolean {
    return this._active !== null;
  }

  /** Period of the active interval in ms, or 0 when stopped. */
  get intervalMs(): number {
    return this._active ? this._active.ms : 0;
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

  private _detachVisibilityListener(): void {
    if (this._visibility) {
      this._visibility.doc.removeEventListener("visibilitychange", this._visibility.listener);
      this._visibility = null;
    }
  }

  private _syncVisibilityListener(onVisible: (() => void) | null): void {
    const doc = typeof document !== "undefined" ? document : null;
    if (onVisible && doc) {
      if (this._visibility?.doc === doc) {
        this._visibility.onVisible = onVisible;
        return;
      }
      this._detachVisibilityListener();
      const binding = {
        doc,
        onVisible,
        listener: (): void => {
          if (!this._isHostConnected()) {
            this.stop();
            return;
          }
          if (!_isDocumentHidden()) {
            this._invoke(binding.onVisible);
          }
        },
      };
      doc.addEventListener("visibilitychange", binding.listener);
      this._visibility = binding;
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
    if (this._active !== null && this._active.ms === periodMs) {
      this._active.tick.callback = callback;
      this._active.tick.pauseWhenHidden = pauseWhenHidden;
      this._syncVisibilityListener(onVisible);
      return;
    }
    this.stop();
    const gen = ++this._gen;
    const tick = { callback, pauseWhenHidden };
    const id = setInterval(() => {
      // Ignore late ticks from superseded or stopped handles.
      if (gen !== this._gen) {
        return;
      }
      if (!this._isHostConnected()) {
        this.stop();
        return;
      }
      if (tick.pauseWhenHidden && _isDocumentHidden()) {
        return;
      }
      this._invoke(tick.callback);
    }, periodMs);
    this._active = { id, ms: periodMs, tick };
    unrefTimer(id);
    this._syncVisibilityListener(onVisible);
  }

  stop(): void {
    this._gen += 1;
    if (this._active !== null) {
      clearInterval(this._active.id);
      this._active = null;
    }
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
