/**
 * Reusable Lit `ReactiveController` owning one `setInterval` handle.
 *
 * Replaces the per-card `_timerId` / `setInterval` / `unrefTimer` / `clearInterval` boilerplate:
 * the timer is unref'd under Node test runners and always cleared when the host disconnects.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { unrefTimer } from "../shared/runtime.ts";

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

export class IntervalController implements ReactiveController {
  private _id: ReturnType<typeof setInterval> | null = null;
  private _ms = 0;
  private _onVisible: (() => void) | null = null;
  private _listeningVisibility = false;

  constructor(host: ReactiveControllerHost) {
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

  private readonly _handleVisibilityChange = (): void => {
    if (!_isDocumentHidden()) {
      this._onVisible?.();
    }
  };

  /** Start `callback` every `ms`; no-op when already running at the same period. */
  ensure(callback: () => void, ms: number, options?: IntervalOptions): void {
    if (this._id !== null && this._ms === ms) return;
    this.stop();
    const pauseWhenHidden = options?.pauseWhenHidden ?? false;
    this._id = setInterval(() => {
      if (pauseWhenHidden && _isDocumentHidden()) {
        return;
      }
      callback();
    }, ms);
    this._ms = ms;
    unrefTimer(this._id);
    if (options?.onVisible && typeof document !== "undefined") {
      this._onVisible = options.onVisible;
      this._listeningVisibility = true;
      document.addEventListener("visibilitychange", this._handleVisibilityChange);
    }
  }

  stop(): void {
    if (this._id !== null) {
      clearInterval(this._id);
      this._id = null;
    }
    this._ms = 0;
    this._onVisible = null;
    if (this._listeningVisibility && typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this._handleVisibilityChange);
      this._listeningVisibility = false;
    }
  }

  hostDisconnected(): void {
    this.stop();
  }
}
