/**
 * Shared Toast / Snackbar Notification Helper.
 *
 * Primarily dispatches Home Assistant's native `hass-notification` event so
 * download, save, and snapshot confirmations appear in HA's own snackbar and
 * auto-dismiss after ~4 seconds instead of sticking permanently inside cards.
 *
 * Outside Home Assistant's shell (e.g., standalone previews or tests without
 * `<home-assistant>`), renders a lightweight floating toast banner in
 * `document.body` that automatically dismisses after `durationMs`.
 */

import { unrefTimer } from "./shared/runtime.ts";

export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastOptions {
  /** Auto-dismiss duration in milliseconds (default: 4000; 0 keeps toast sticky). */
  durationMs?: number;
  /** Optional Shadow-DOM or DOM element to dispatch `hass-notification` from. */
  host?: EventTarget | null;
  /** Semantic visual tone for the non-HA floating fallback banner. */
  kind?: ToastKind;
  /** Disable the floating fallback DOM element even when `<home-assistant>` is absent. */
  disableFallback?: boolean;
}

const DEFAULT_TOAST_DURATION_MS = 4000;
// Clamp delays to the signed 32-bit timer ceiling so setTimeout never overflows to 1 ms.
const MAX_TOAST_DURATION_MS = 2_147_483_647;
const FALLBACK_TOAST_ID = "kc-fallback-toast";

const TOAST_ACCENTS: Readonly<Record<ToastKind, string>> = {
  info: "var(--primary-color, #03a9f4)",
  success: "var(--success-color, #2e7d32)",
  warning: "var(--warning-color, #ed6c02)",
  error: "var(--error-color, #d32f2f)",
};

let _fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let _toastGeneration = 0;

function _resolveToastKind(kind: unknown): ToastKind {
  if (typeof kind === "string" && Object.hasOwn(TOAST_ACCENTS, kind)) {
    return kind as ToastKind;
  }
  return "info";
}

function _hasHomeAssistantShell(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector("home-assistant"));
}

/** Remove any active non-HA fallback toast immediately (useful for cleanup/tests). */
export function dismissFallbackToast(): void {
  _toastGeneration += 1;
  if (_fallbackTimer !== null) {
    const timer = _fallbackTimer;
    _fallbackTimer = null;
    clearTimeout(timer);
  }
  if (typeof document !== "undefined") {
    document.getElementById(FALLBACK_TOAST_ID)?.remove();
  }
}

function _renderFallbackToast(message: string, kind: ToastKind, durationMs: number): void {
  dismissFallbackToast();
  if (typeof document === "undefined" || !document.body) return;

  const isError = kind === "error";
  const el = document.createElement("div");
  el.id = FALLBACK_TOAST_ID;
  el.className = `kc-fallback-toast is-${kind}`;
  el.setAttribute("role", isError ? "alert" : "status");
  el.setAttribute("aria-live", isError ? "assertive" : "polite");
  el.setAttribute("aria-atomic", "true");
  el.textContent = message;

  el.style.cssText = [
    "position: fixed",
    "bottom: 20px",
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 9999",
    "box-sizing: border-box",
    "max-width: min(92vw, 460px)",
    "overflow-wrap: anywhere",
    "padding: 10px 16px",
    "border-radius: 10px",
    "background: var(--card-background-color, #1f242c)",
    "color: var(--primary-text-color, #f5f5f5)",
    `border-inline-start: 4px solid ${TOAST_ACCENTS[kind]}`,
    "box-shadow: 0 6px 20px rgba(0, 0, 0, 0.28)",
    "font-size: 0.875rem",
    "line-height: 1.4",
    "pointer-events: auto",
  ].join("; ");

  document.body.appendChild(el);

  if (durationMs > 0 && typeof setTimeout === "function") {
    _fallbackTimer = setTimeout(() => {
      _fallbackTimer = null;
      el.remove();
    }, durationMs);
    // Avoid keeping Node.js test processes alive for pending UI timers
    unrefTimer(_fallbackTimer);
  }
}

/**
 * Show a transient notification via HA's native `hass-notification` snackbar
 * (with a non-blocking floating fallback outside HA's shell).
 */
export function showToast(message: string, options?: ToastOptions | null): void {
  const clean = String(message ?? "").trim();
  if (!clean) return;

  const opts = options ?? {};
  const durationMs =
    typeof opts.durationMs === "number" && Number.isFinite(opts.durationMs) && opts.durationMs >= 0
      ? Math.min(opts.durationMs, MAX_TOAST_DURATION_MS) || 0
      : DEFAULT_TOAST_DURATION_MS;
  const kind = _resolveToastKind(opts.kind);
  // Snapshot generation before dispatch so re-entrant listener toasts or dismissals win.
  const generation = ++_toastGeneration;

  if (typeof CustomEvent === "function") {
    const createEvent = (): CustomEvent<{ message: string; duration: number }> =>
      new CustomEvent("hass-notification", {
        bubbles: true,
        composed: true,
        detail: {
          message: clean,
          duration: durationMs,
        },
      });

    // Connected nodes bubble `composed: true` up to `<home-assistant>` / `window`;
    // snapshot connectivity before dispatch in case a listener detaches `host`.
    let dispatchedToWindow = false;
    const host = opts.host;
    if (host && typeof host.dispatchEvent === "function") {
      const willBubbleToWindow =
        (typeof window !== "undefined" && host === window) ||
        (typeof Node !== "undefined" && host instanceof Node && host.isConnected);
      host.dispatchEvent(createEvent());
      dispatchedToWindow = willBubbleToWindow;
    }
    if (
      !dispatchedToWindow &&
      typeof window !== "undefined" &&
      typeof window.dispatchEvent === "function"
    ) {
      window.dispatchEvent(createEvent());
    }
  }

  if (generation === _toastGeneration && !opts.disableFallback && !_hasHomeAssistantShell()) {
    _renderFallbackToast(clean, kind, durationMs);
  }
}
