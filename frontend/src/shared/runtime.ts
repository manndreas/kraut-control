/**
 * Tiny Lit-free runtime utilities shared by both non-Lit helpers
 * (`export_client.ts`, `toast.ts`) and Lit controllers/cards.
 */

/**
 * Call `.unref()` on a timer handle when running under Node's test runner so
 * long-lived card polling intervals or blob-revocation timeouts never block
 * test process exit.
 */
export function unrefTimer(timer: unknown): void {
  if (typeof timer !== "object" || timer === null) {
    return;
  }
  try {
    const unref: unknown = Reflect.get(timer, "unref");
    if (typeof unref === "function") {
      Reflect.apply(unref, timer, []);
    }
  } catch {
    // Best-effort Node timer hint; never disrupt browser timers, downloads, or toasts.
  }
}
