/**
 * Dependency-free runtime type, prototype-safe state/attribute, numeric, and
 * DOM-ID guards shared across KrautControl cards and controllers.
 */

import type { HassEntityState } from "../types.ts";

// Encode `%`, whitespace, and ASCII control chars so arbitrary IDs stay valid single tokens in `aria-controls` / `for`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly encode ASCII control chars in DOM id tokens
const _UNSAFE_DOM_ID_CHAR_RE = /[%\s\u0000-\u001f\u007f]/g;

/** Return a trimmed string for string inputs, or `""` for all non-string values. */
export function cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Return a trimmed non-empty string, or `null` when missing, non-string, or blank. */
export function optText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/** Return `true` when `value` is a non-null, non-array object record. */
export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Look up a Home Assistant entity state via `Object.hasOwn` so prototype keys
 * (`"toString"`, `"constructor"`, etc.) never resolve as entity states.
 */
export function lookupOwnState(
  states: Readonly<Record<string, HassEntityState | undefined>> | null | undefined,
  entityId: string | null | undefined,
): HassEntityState | undefined {
  const cleanId = cleanString(entityId);
  if (!cleanId || !states || typeof states !== "object" || !Object.hasOwn(states, cleanId)) {
    return undefined;
  }
  return states[cleanId];
}

/**
 * Read an own property from a state `attributes` bag and stringify it safely,
 * returning `""` for missing, inherited, `null`, or `undefined` values.
 */
export function ownAttrString(
  attrs: Readonly<Record<string, unknown>> | null | undefined,
  key: string,
): string {
  if (!attrs || typeof attrs !== "object" || !Object.hasOwn(attrs, key)) {
    return "";
  }
  const val = attrs[key];
  return val === null || val === undefined ? "" : String(val);
}

/** Coerce finite positive numbers to a truncated non-negative integer; otherwise return `0`. */
export function safeNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.trunc(value);
}

/** Clamp a numeric percentage into `[0, 100]` (normalizing `-0` and non-finite inputs to `0`). */
export function clampPercent(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return 100;
  return value;
}

/** Percent-encode `%`, whitespace, and ASCII control chars so arbitrary IDs remain safe DOM ID suffixes. */
export function toDomIdSuffix(raw: string): string {
  return raw.replace(
    _UNSAFE_DOM_ID_CHAR_RE,
    (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}
