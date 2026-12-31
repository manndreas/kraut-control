/**
 * Shared AI Grow Check payload sanitizers used across `ai_controller.ts`,
 * `session_state.ts`, and `tabs/ai_check*.ts`.
 */

import { cleanString, isPlainRecord } from "../../shared/guards.ts";
import { AI_MAX_PHOTOS, AI_MAX_TURNS } from "./constants.ts";
import type { AiAnalysisResult } from "./types.ts";

export type CameraSkippedReason =
  "disabled" | "no_camera" | "dark_period_guard" | "camera_unavailable";

const _UNSAFE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

const _CAMERA_SKIPPED_REASON_MAP = Object.freeze({
  disabled: true,
  no_camera: true,
  dark_period_guard: true,
  camera_unavailable: true,
} as const satisfies Readonly<Record<CameraSkippedReason, true>>);

const _DEFAULT_STRING_KEYS = [
  "growbox",
  "ai_task_entity",
  "language",
  "focus",
  "generated_at",
  "context_markdown",
  "analysis",
] as const;

type AnalysisStringField = (typeof _DEFAULT_STRING_KEYS)[number];

type MutableAiAnalysisResult = {
  -readonly [K in keyof AiAnalysisResult]: AiAnalysisResult[K];
};

export interface SanitizeSectionListOptions {
  readonly maxItems?: number;
  readonly maxScan?: number;
  readonly maxTokenLength?: number;
}

export interface SanitizeAnalysisResultOptions {
  readonly stringLimits?: ReadonlyArray<readonly [AnalysisStringField, number]>;
  readonly maxCameraCount?: number;
  readonly maxTokenLength?: number;
  readonly sectionOptions?: SanitizeSectionListOptions;
  readonly rejectEmpty?: boolean;
}

/** Read an own property from a record safely without invoking inherited getters or throwing. */
export function readOwnProp(record: Record<string, unknown>, key: string): unknown {
  if (!Object.hasOwn(record, key)) return undefined;
  try {
    return record[key];
  } catch {
    return undefined;
  }
}

/** Read an own array index safely without hitting prototype slots or throwing getters. */
export function readArrayItem(arr: readonly unknown[], index: number): unknown {
  if (!Object.hasOwn(arr, index)) return undefined;
  try {
    return arr[index];
  } catch {
    return undefined;
  }
}

/** Clamp a string to `maxLength` without splitting a trailing UTF-16 high surrogate. */
export function clampString(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  let end = maxLength;
  const lastCode = value.charCodeAt(end - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return value.slice(0, end);
}

/** Parse a finite integer >= `min`, clamped to `max` (normalizing `-0` to `+0`). */
export function parseBoundedInt(
  value: unknown,
  min = 0,
  max = Number.MAX_SAFE_INTEGER,
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < min
  ) {
    return null;
  }
  // Adding +0 normalizes -0 to +0 for strict equality assertions and JSON serialization.
  return Math.min(value, max) + 0;
}

/** Normalize an untrusted `camera_skipped_reason` token to the allowlisted union. */
export function normalizeCameraSkippedReason(
  raw: unknown,
  maxLength?: number,
): CameraSkippedReason | undefined {
  const cleaned = cleanString(raw);
  if (!cleaned || (maxLength !== undefined && cleaned.length > maxLength)) {
    return undefined;
  }
  const lowered = cleaned.toLowerCase();
  return Object.hasOwn(_CAMERA_SKIPPED_REASON_MAP, lowered)
    ? (lowered as CameraSkippedReason)
    : undefined;
}

/** Validate and deduplicate a list of AI context section keys. */
export function sanitizeSectionList(
  raw: unknown,
  options: SanitizeSectionListOptions = {},
): string[] | null {
  if (!Array.isArray(raw)) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  const scanLimit =
    options.maxScan !== undefined ? Math.min(raw.length, options.maxScan) : raw.length;
  const maxItems = options.maxItems ?? Number.MAX_SAFE_INTEGER;
  for (let i = 0; i < scanLimit && out.length < maxItems; i += 1) {
    const trimmed = cleanString(readArrayItem(raw, i));
    if (
      !trimmed ||
      (options.maxTokenLength !== undefined && trimmed.length > options.maxTokenLength) ||
      trimmed in Object.prototype
    ) {
      continue;
    }
    const token = trimmed.toLowerCase();
    if (_UNSAFE_KEYS.has(token) || seen.has(token)) {
      continue;
    }
    seen.add(token);
    out.push(token);
  }
  return out;
}

/** Sanitize an untrusted `AiAnalysisResult` object from WS responses or sessionStorage. */
export function sanitizeAnalysisResult(
  raw: unknown,
  options: SanitizeAnalysisResultOptions = {},
): AiAnalysisResult | null {
  if (!isPlainRecord(raw)) return null;
  const out: MutableAiAnalysisResult = {};

  if (options.stringLimits) {
    for (const [key, maxLen] of options.stringLimits) {
      const val = readOwnProp(raw, key);
      if (typeof val === "string") {
        out[key] = clampString(val, maxLen);
      }
    }
  } else {
    for (const key of _DEFAULT_STRING_KEYS) {
      const val = readOwnProp(raw, key);
      if (typeof val === "string") {
        out[key] = val;
      }
    }
  }

  for (const key of ["context_refreshed", "camera_attached"] as const) {
    const val = readOwnProp(raw, key);
    if (typeof val === "boolean") {
      out[key] = val;
    }
  }

  const maxTurns = parseBoundedInt(readOwnProp(raw, "max_turns"), 1, AI_MAX_TURNS);
  if (maxTurns !== null) {
    out.max_turns = maxTurns;
  }

  const turnNumber = parseBoundedInt(readOwnProp(raw, "turn_number"), 1, maxTurns ?? AI_MAX_TURNS);
  if (turnNumber !== null) {
    out.turn_number = turnNumber;
  }

  const camCount = parseBoundedInt(
    readOwnProp(raw, "camera_count_attached"),
    0,
    options.maxCameraCount ?? Number.MAX_SAFE_INTEGER,
  );
  if (camCount !== null) {
    out.camera_count_attached = out.camera_attached === false ? 0 : camCount;
  }

  const userPhotos = parseBoundedInt(readOwnProp(raw, "user_photos_attached"), 0, AI_MAX_PHOTOS);
  if (userPhotos !== null) {
    out.user_photos_attached = userPhotos;
  }

  const rawScope = readOwnProp(raw, "camera_scope");
  if (rawScope === "primary" || rawScope === "all") {
    out.camera_scope = rawScope;
  }

  if (out.camera_attached !== true) {
    const skipped = normalizeCameraSkippedReason(
      readOwnProp(raw, "camera_skipped_reason"),
      options.maxTokenLength,
    );
    if (skipped !== undefined) {
      out.camera_skipped_reason = skipped;
    }
  }

  const sections = sanitizeSectionList(
    readOwnProp(raw, "included_sections"),
    options.sectionOptions,
  );
  if (sections !== null) {
    out.included_sections = sections;
  }

  if (options.rejectEmpty && Object.keys(out).length === 0) {
    return null;
  }
  return out;
}
