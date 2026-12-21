/**
 * Reusable Lit `ReactiveController` for a document-level `Escape` handler that is only attached
 * while the host is connected and `isActive()` (e.g. an inline confirm bar or picker is open).
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

export interface EscapeKeyOptions {
  /** True while Escape should be handled (panel/confirm open). */
  isActive: () => boolean;
  /** Called on Escape; propagation is stopped first so enclosing HA dialogs stay open. */
  onEscape: () => void;
  /** Attach only while the host is connected (default true). */
  requireConnected?: boolean;
}

export class EscapeKeyController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & { isConnected: boolean };
  private readonly _options: EscapeKeyOptions;
  private _attached = false;

  constructor(host: ReactiveControllerHost & { isConnected: boolean }, options: EscapeKeyOptions) {
    this._host = host;
    this._options = options;
    host.addController(this);
  }

  private readonly _onKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "Escape" && this._options.isActive()) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      this._options.onEscape();
    }
  };

  hostConnected(): void {
    this.sync();
  }

  /** Attach or detach the listener to match the host's connection and active state. */
  sync(): void {
    if (typeof document === "undefined") return;
    const connectedOk = this._options.requireConnected === false || this._host.isConnected;
    const shouldAttach = connectedOk && this._options.isActive();
    if (shouldAttach && !this._attached) {
      document.addEventListener("keydown", this._onKeydown);
      this._attached = true;
    } else if (!shouldAttach && this._attached) {
      this.detach();
    }
  }

  detach(): void {
    if (this._attached && typeof document !== "undefined") {
      document.removeEventListener("keydown", this._onKeydown);
    }
    this._attached = false;
  }

  hostDisconnected(): void {
    this.detach();
  }
}
