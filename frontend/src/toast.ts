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

export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastOptions {
  /** Auto-dismiss duration in milliseconds (default: 4000). */
  durationMs?: number;
  /** Optional Shadow-DOM or DOM element to dispatch `hass-notification` from. */
  host?: EventTarget | null;
  /** Semantic visual tone for the non-HA floating fallback banner. */
  kind?: ToastKind;
  /** Disable the floating fallback DOM element even when `<home-assistant>` is absent. */
  disableFallback?: boolean;
}

const DEFAULT_TOAST_DURATION_MS = 4000;
const FALLBACK_TOAST_ID = "kc-fallback-toast";

let _fallbackTimer: ReturnType<typeof setTimeout> | null = null;

function _hasHomeAssistantShell(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector("home-assistant"));
}

/** Remove any active non-HA fallback toast immediately (useful for cleanup/tests). */
export function dismissFallbackToast(): void {
  if (_fallbackTimer !== null) {
    clearTimeout(_fallbackTimer);
    _fallbackTimer = null;
  }
  if (typeof document !== "undefined") {
    document.getElementById(FALLBACK_TOAST_ID)?.remove();
  }
}

function _renderFallbackToast(message: string, kind: ToastKind, durationMs: number): void {
  if (typeof document === "undefined" || !document.body) return;
  dismissFallbackToast();

  const el = document.createElement("div");
  el.id = FALLBACK_TOAST_ID;
  el.className = `kc-fallback-toast is-${kind}`;
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.textContent = message;

  const accent =
    kind === "success"
      ? "var(--success-color, #2e7d32)"
      : kind === "warning"
        ? "var(--warning-color, #ed6c02)"
        : kind === "error"
          ? "var(--error-color, #d32f2f)"
          : "var(--primary-color, #03a9f4)";

  el.style.cssText = [
    "position: fixed",
    "bottom: 20px",
    "left: 50%",
    "transform: translateX(-50%)",
    "z-index: 9999",
    "max-width: min(92vw, 460px)",
    "padding: 10px 16px",
    "border-radius: 10px",
    "background: var(--card-background-color, #1f242c)",
    "color: var(--primary-text-color, #f5f5f5)",
    `border-left: 4px solid ${accent}`,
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
    const timerHandle = _fallbackTimer as unknown as { unref?: () => void };
    timerHandle.unref?.();
  }
}

/**
 * Show a transient notification via HA's native `hass-notification` snackbar
 * (with a non-blocking floating fallback outside HA's shell).
 */
export function showToast(message: string, options: ToastOptions = {}): void {
  const clean = String(message ?? "").trim();
  if (!clean) return;

  const durationMs =
    typeof options.durationMs === "number" &&
    Number.isFinite(options.durationMs) &&
    options.durationMs >= 0
      ? options.durationMs
      : DEFAULT_TOAST_DURATION_MS;
  const kind: ToastKind = options.kind ?? "info";

  const makeEvent = (): Event | null => {
    if (typeof CustomEvent === "undefined") return null;
    return new CustomEvent("hass-notification", {
      bubbles: true,
      composed: true,
      detail: {
        message: clean,
        duration: durationMs,
      },
    });
  };

  // Connected nodes bubble `composed: true` up to `<home-assistant>` / `window`;
  // only fall back to `window` if host is absent/disconnected to avoid double toasts.
  let dispatchedToWindow = false;
  const host = options.host;
  if (host && typeof host.dispatchEvent === "function") {
    const ev = makeEvent();
    if (ev) {
      host.dispatchEvent(ev);
      if (typeof Node !== "undefined" && host instanceof Node && host.isConnected) {
        dispatchedToWindow = true;
      }
    }
  }
  if (
    !dispatchedToWindow &&
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function"
  ) {
    const ev = makeEvent();
    if (ev) {
      window.dispatchEvent(ev);
    }
  }

  if (!options.disableFallback && !_hasHomeAssistantShell()) {
    _renderFallbackToast(clean, kind, durationMs);
  }
}
