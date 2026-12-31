/**
 * Low-level browser `sessionStorage` and TTL helpers shared by
 * `field_guide_links.ts` and `nav_handoff.ts`.
 */

export const DEFAULT_HANDOFF_TTL_MS = 30_000;

/** Safely access `window.sessionStorage`, returning `null` in SSR or restricted environments. */
export function getSessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? (window.sessionStorage ?? null) : null;
  } catch {
    return null;
  }
}

/** Return a trimmed non-empty string, or `undefined` when missing, non-string, or blank. */
export function nonEmptyString(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed || undefined;
}

/**
 * Return `true` when a persisted handoff timestamp is missing, non-finite, or
 * outside `±ttlMs` of `Date.now()` so stale clicks or clock skew never bypass TTL.
 */
export function isHandoffExpired(ts: unknown, ttlMs = DEFAULT_HANDOFF_TTL_MS): boolean {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
  if (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs < 0) return true;
  return Math.abs(Date.now() - ts) > ttlMs;
}
