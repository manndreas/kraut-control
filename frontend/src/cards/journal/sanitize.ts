/**
 * Shared journal payload sanitizers for tags, snapshot paths, run metadata enums,
 * and prototype-safe own-property assignment.
 */

import { cleanString } from "../../shared/guards.ts";
import {
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  normalizeTagInput,
  TAG_COLORS,
} from "./formatters.ts";

export type RunGeneticsType = "photoperiod" | "autoflower";
export type HarvestSlotPreference = "any_time" | "end_of_dark_period";

/** Normalize a run genetics value to the allowlisted `"photoperiod"` / `"autoflower"` union. */
export function normalizeGeneticsType(raw: unknown): RunGeneticsType {
  return cleanString(raw).toLowerCase() === "autoflower" ? "autoflower" : "photoperiod";
}

/** Normalize a harvest slot preference to `"any_time"` or `"end_of_dark_period"`. */
export function normalizeHarvestSlotPreference(raw: unknown): HarvestSlotPreference {
  return cleanString(raw).toLowerCase() === "end_of_dark_period"
    ? "end_of_dark_period"
    : "any_time";
}

/**
 * Validate and strip leading slashes from a journal snapshot path.
 * Returns `null` for blank inputs or unsafe traversal/NUL/backslash paths.
 */
export function normalizeSnapshotPath(raw: unknown): string | null {
  const trimmed = cleanString(raw);
  if (!trimmed) return null;
  const clean = trimmed.replace(/^\/+/, "");
  // Match backend media path validation: reject slash-only, NUL, backslash, and ".." traversal.
  if (!clean || clean.includes("\0") || clean.includes("\\") || clean.split("/").includes("..")) {
    return null;
  }
  return clean;
}

/**
 * Validate a snapshot path strictly for service mutations: returns `null` for blank inputs,
 * throws for non-blank unsafe paths, and returns the cleaned relative path otherwise.
 */
export function requireValidSnapshotPath(raw: unknown): string | null {
  const trimmed = cleanString(raw);
  if (!trimmed) return null;
  const clean = normalizeSnapshotPath(trimmed);
  if (!clean) {
    throw new Error(`Invalid snapshot path: ${trimmed}`);
  }
  return clean;
}

/** Deduplicate and cap journal snapshot paths, either dropping or throwing on invalid paths. */
export function sanitizeSnapshotPaths(
  paths: readonly string[],
  options: { readonly strict?: boolean } = {},
): string[] {
  const normalize = options.strict ? requireValidSnapshotPath : normalizeSnapshotPath;
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const clean = normalize(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_JOURNAL_SNAPSHOT_PATHS) break;
  }
  return result;
}

/** Deduplicate, canonicalize preset IDs, and cap journal entry tags. */
export function sanitizeJournalTags(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = normalizeTagInput(raw);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    // Canonicalize preset IDs via null-prototype TAG_COLORS to match backend tag normalization.
    result.push(Object.hasOwn(TAG_COLORS, lower) ? lower : clean);
    if (result.length >= MAX_JOURNAL_TAGS) break;
  }
  return result;
}

/** Assign an enumerable own data property safely even when `key === "__proto__"`. */
export function setOwnPlainProp<T>(target: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
