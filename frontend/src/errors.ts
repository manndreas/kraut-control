import { isGermanLang } from "./shared/format.ts";

// Bound recursion and list fan-out so adversarial error graphs cannot stall or overflow the stack.
const _MAX_EXTRACT_DEPTH = 8;
const _MAX_LIST_ITEMS = 10;
const _NESTED_ERROR_KEYS = ["message", "error", "errors", "cause"] as const;

/** Return a localized fallback error label when an error carries no message. */
export function defaultErrorFallback(lang?: string | null): string {
  return isGermanLang(lang) ? "Unbekannter Fehler" : "Unknown error";
}

function _normalizeText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === "[object Object]") return null;
  return trimmed;
}

function _safeRead(obj: object, key: string): unknown {
  try {
    return (obj as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function _isArraySafe(value: object): value is readonly unknown[] {
  try {
    return Array.isArray(value);
  } catch {
    return false;
  }
}

// Cross-realm Errors and non-Error DOMExceptions fail instanceof Error; fall back to toStringTag.
function _isErrorLike(value: object): boolean {
  try {
    if (value instanceof Error) return true;
    const tag = Object.prototype.toString.call(value);
    return tag === "[object Error]" || tag === "[object DOMException]";
  } catch {
    return false;
  }
}

function _extractFromArray(
  items: readonly unknown[],
  seen: WeakSet<object>,
  depth: number,
): string | null {
  const rawLen = _safeRead(items, "length");
  const limit = typeof rawLen === "number" && rawLen > 0 ? Math.min(rawLen, _MAX_LIST_ITEMS) : 0;
  const parts: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    const extracted = _extractStructured(_safeRead(items, String(i)), seen, depth);
    if (extracted && !parts.includes(extracted)) {
      parts.push(extracted);
    }
  }
  return parts.length > 0 ? parts.join("; ") : null;
}

function _extractStructured(value: unknown, seen: WeakSet<object>, depth: number): string | null {
  if (typeof value === "string") return _normalizeText(value);
  if (!value || typeof value !== "object") return null;
  if (depth > _MAX_EXTRACT_DEPTH || seen.has(value)) return null;
  seen.add(value);

  if (_isArraySafe(value)) {
    return _extractFromArray(value, seen, depth + 1);
  }

  for (const key of _NESTED_ERROR_KEYS) {
    const nested = _safeRead(value, key);
    if (nested !== undefined) {
      const extracted = _extractStructured(nested, seen, depth + 1);
      if (extracted) return extracted;
    }
  }

  const code = _normalizeText(_safeRead(value, "code"));
  if (code) return code;

  if (_isErrorLike(value)) {
    const name = _normalizeText(_safeRead(value, "name"));
    if (name) return name;
  }

  return null;
}

function _serializeFallback(value: object): string | null {
  try {
    const serialized = JSON.stringify(value);
    if (
      !serialized ||
      serialized === "{}" ||
      serialized === "[]" ||
      serialized === "null" ||
      serialized.includes("[object Object]")
    ) {
      return null;
    }
    if (serialized.startsWith('"')) {
      return _normalizeText(JSON.parse(serialized));
    }
    return serialized;
  } catch {
    // Circular, BigInt, or hostile-getter error object — fall through to fallback.
    return null;
  }
}

/**
 * Extract a human-readable error message from Home Assistant WebSocket,
 * service-call, or native JavaScript error values.
 *
 * Home Assistant's `hass.callWS()` / `hass.callService()` often rejects with a
 * plain object `{ code: "home_assistant_error", message: "..." }` instead of
 * an `Error` instance, which naive `String(err)` turns into `"[object Object]"`.
 */
export function extractHaErrorMessage(
  err: unknown,
  fallback?: string,
  lang?: string | null,
): string {
  const resolvedFallback = _normalizeText(fallback) ?? defaultErrorFallback(lang);
  const extracted = _extractStructured(err, new WeakSet<object>(), 0);
  if (extracted) return extracted;
  // Cleared Error.name becomes an own enumerable property; skip JSON fallback for Error/Array values.
  if (err && typeof err === "object" && !_isErrorLike(err) && !_isArraySafe(err)) {
    const serialized = _serializeFallback(err);
    if (serialized) return serialized;
  }
  return resolvedFallback;
}
