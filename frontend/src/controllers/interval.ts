/**
 * Reusable Lit `ReactiveController` owning one `setInterval` handle.
 *
 * Replaces the per-card `_timerId` / `setInterval` / `unrefTimer` / `clearInterval` boilerplate:
 * the timer is unref'd under Node test runners and always cleared when the host disconnects.
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { unrefTimer } from "../cards/shared.ts";

export class IntervalController implements ReactiveController {
  private _id: ReturnType<typeof setInterval> | null = null;
  private _ms = 0;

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

  /** Start `callback` every `ms`; no-op when already running at the same period. */
  ensure(callback: () => void, ms: number): void {
    if (this._id !== null && this._ms === ms) return;
    this.stop();
    this._id = setInterval(callback, ms);
    this._ms = ms;
    unrefTimer(this._id);
  }

  stop(): void {
    if (this._id !== null) {
      clearInterval(this._id);
      this._id = null;
    }
    this._ms = 0;
  }

  hostDisconnected(): void {
    this.stop();
  }
}
