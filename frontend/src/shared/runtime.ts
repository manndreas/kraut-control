/**
 * Tiny Lit-free runtime utilities shared by both non-Lit helpers
 * (`export_client.ts`, `toast.ts`), shared card chrome (`cards/chrome.ts`),
 * and Lit controllers/cards.
 */

/**
 * Call `.unref()` on a timer handle when running under Node's test runner so
 * long-lived card polling intervals or blob-revocation timeouts never block
 * test process exit. Returns the original timer handle for inline assignment.
 */
export function unrefTimer<T>(timer: T): T {
  if (typeof timer !== "object" || timer === null) {
    return timer;
  }
  try {
    const unref: unknown = Reflect.get(timer, "unref");
    if (typeof unref === "function") {
      Reflect.apply(unref, timer, []);
    }
  } catch {
    // Best-effort Node timer hint; never disrupt browser timers, downloads, or toasts.
  }
  return timer;
}

/** Open Home Assistant's native more-info dialog for an entity from a card host. */
export function dispatchMoreInfo(host: EventTarget, entityId: string | null | undefined): void {
  const cleanEntityId = typeof entityId === "string" ? entityId.trim() : "";
  if (
    !cleanEntityId ||
    typeof CustomEvent !== "function" ||
    typeof host?.dispatchEvent !== "function"
  ) {
    return;
  }
  host.dispatchEvent(
    new CustomEvent("hass-more-info", {
      detail: { entityId: cleanEntityId },
      bubbles: true,
      // Must be composed so the event crosses Shadow DOM up to HA's root listener.
      composed: true,
    }),
  );
}
