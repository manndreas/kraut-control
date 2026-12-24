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
  const handle = timer as { unref?: () => void } | null;
  handle?.unref?.();
}
