/**
 * Session-scoped deep-link handoff into `custom:kraut-control-field-guide-card`.
 *
 * Kept outside `cards/field_guide/` so shared components (such as
 * `<kc-priority-badge>`) can deep-link to a Field Guide chapter without
 * introducing a reverse dependency into the Field Guide card chunk.
 */

import type { FieldGuideTabKey } from "../types.ts";

export const FIELD_GUIDE_DEEPLINK_STORAGE_KEY = "kraut_control_field_guide_deeplink_v1";
const _DEEPLINK_TTL_MS = 30_000;
// Strictly two ASCII digits: interpolated into a [data-chapter-num="..."] selector.
const _CHAPTER_NUM_RE = /^\d{2}$/;
// Strict GitHub/Markdown heading anchor slug (no whitespace, control chars, schemes, or `..`).
const _SECTION_ANCHOR_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export type HandbookMode = "chapters" | "glossary";

export const VALID_FIELD_GUIDE_TABS: readonly FieldGuideTabKey[] = Object.freeze([
  "diagnostics",
  "ai_check",
  "calculators",
  "targets",
  "chapters",
  "setup",
]);

export interface FieldGuideDeepLink {
  tab: FieldGuideTabKey;
  handbookMode?: HandbookMode;
  chapterNum?: string;
  sectionAnchor?: string;
  entryId?: string;
  growbox?: string;
  symptomId?: string;
  calcKind?: string;
}

function _sessionStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? (window.sessionStorage ?? null) : null;
  } catch {
    return null;
  }
}

function _nonEmptyStr(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed || undefined;
}

function _sanitizeSectionAnchor(raw: unknown): string | undefined {
  const cleaned = _nonEmptyStr(raw)?.replace(/^#/, "");
  if (!cleaned || cleaned.includes("..") || !_SECTION_ANCHOR_RE.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

function _isExpired(ts: unknown): boolean {
  if (typeof ts !== "number" || !Number.isFinite(ts)) return true;
  // Reject both expired and far-future timestamps so clock jumps or crafted storage never bypass TTL.
  return Math.abs(Date.now() - ts) > _DEEPLINK_TTL_MS;
}

function _normalizeDeepLink(raw: unknown): FieldGuideDeepLink | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.tab !== "string" ||
    !VALID_FIELD_GUIDE_TABS.includes(obj.tab as FieldGuideTabKey)
  ) {
    return null;
  }
  const normalized: FieldGuideDeepLink = { tab: obj.tab as FieldGuideTabKey };
  if (obj.handbookMode === "chapters" || obj.handbookMode === "glossary") {
    normalized.handbookMode = obj.handbookMode;
  }
  const chapterNum = _nonEmptyStr(obj.chapterNum);
  if (chapterNum && _CHAPTER_NUM_RE.test(chapterNum)) {
    normalized.chapterNum = chapterNum;
  }
  const sectionAnchor = _sanitizeSectionAnchor(obj.sectionAnchor);
  if (sectionAnchor) {
    normalized.sectionAnchor = sectionAnchor;
  }
  const entryId = _nonEmptyStr(obj.entryId);
  if (entryId) normalized.entryId = entryId;
  const growbox = _nonEmptyStr(obj.growbox);
  if (growbox) normalized.growbox = growbox;
  const symptomId = _nonEmptyStr(obj.symptomId);
  if (symptomId) normalized.symptomId = symptomId;
  const calcKind = _nonEmptyStr(obj.calcKind);
  if (calcKind) normalized.calcKind = calcKind;
  return normalized;
}

/** Queue a one-shot deep-link handoff into `custom:kraut-control-field-guide-card`. */
export function requestFieldGuideDeepLink(link: FieldGuideDeepLink): void {
  const normalized = _normalizeDeepLink(link);
  if (!normalized) return;
  try {
    const storage = _sessionStorage();
    if (typeof storage?.setItem !== "function") return;
    storage.setItem(
      FIELD_GUIDE_DEEPLINK_STORAGE_KEY,
      JSON.stringify({ ...normalized, _ts: Date.now() }),
    );
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

/** Consume a pending `field-guide-card` deep-link handoff (valid within the 30 s TTL). */
export function consumeFieldGuideDeepLink(): FieldGuideDeepLink | null {
  try {
    const storage = _sessionStorage();
    if (typeof storage?.getItem !== "function") return null;
    const raw = storage.getItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY);
    if (!raw) return null;
    // Remove before parsing so malformed or expired payloads never stick in sessionStorage.
    storage.removeItem?.(FIELD_GUIDE_DEEPLINK_STORAGE_KEY);
    const parsed: unknown = JSON.parse(raw);
    const link = _normalizeDeepLink(parsed);
    if (!link || _isExpired((parsed as Record<string, unknown>)._ts)) return null;
    return link;
  } catch {
    return null;
  }
}
