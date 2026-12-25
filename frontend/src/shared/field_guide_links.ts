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

export type HandbookMode = "chapters" | "glossary";

export const VALID_FIELD_GUIDE_TABS: readonly FieldGuideTabKey[] = [
  "diagnostics",
  "ai_check",
  "calculators",
  "targets",
  "chapters",
  "setup",
];

export interface FieldGuideDeepLink {
  tab: FieldGuideTabKey;
  handbookMode?: HandbookMode;
  chapterNum?: string;
  entryId?: string;
  growbox?: string;
  symptomId?: string;
  calcKind?: string;
}

function _nonEmptyStr(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  return trimmed || undefined;
}

export function requestFieldGuideDeepLink(link: FieldGuideDeepLink): void {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    if (!storage?.setItem) return;
    if (!VALID_FIELD_GUIDE_TABS.includes(link.tab)) return;
    const record: Record<string, unknown> = { tab: link.tab, _ts: Date.now() };
    if (link.handbookMode === "chapters" || link.handbookMode === "glossary") {
      record.handbookMode = link.handbookMode;
    }
    const chapterNum = _nonEmptyStr(link.chapterNum);
    if (chapterNum && /^\d{2}$/.test(chapterNum)) {
      record.chapterNum = chapterNum;
    }
    const entryId = _nonEmptyStr(link.entryId);
    if (entryId) record.entryId = entryId;
    const growbox = _nonEmptyStr(link.growbox);
    if (growbox) record.growbox = growbox;
    const symptomId = _nonEmptyStr(link.symptomId);
    if (symptomId) record.symptomId = symptomId;
    const calcKind = _nonEmptyStr(link.calcKind);
    if (calcKind) record.calcKind = calcKind;
    storage.setItem(FIELD_GUIDE_DEEPLINK_STORAGE_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

export function consumeFieldGuideDeepLink(): FieldGuideDeepLink | null {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    const raw = storage?.getItem?.(FIELD_GUIDE_DEEPLINK_STORAGE_KEY);
    if (!raw) return null;
    storage?.removeItem?.(FIELD_GUIDE_DEEPLINK_STORAGE_KEY);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (
      typeof parsed._ts !== "number" ||
      !Number.isFinite(parsed._ts) ||
      Date.now() - parsed._ts > _DEEPLINK_TTL_MS
    ) {
      return null;
    }
    if (
      typeof parsed.tab !== "string" ||
      !VALID_FIELD_GUIDE_TABS.includes(parsed.tab as FieldGuideTabKey)
    ) {
      return null;
    }
    const result: FieldGuideDeepLink = { tab: parsed.tab as FieldGuideTabKey };
    if (parsed.handbookMode === "chapters" || parsed.handbookMode === "glossary") {
      result.handbookMode = parsed.handbookMode;
    }
    const chapterNum = _nonEmptyStr(parsed.chapterNum);
    if (chapterNum && /^\d{2}$/.test(chapterNum)) {
      result.chapterNum = chapterNum;
    }
    const entryId = _nonEmptyStr(parsed.entryId);
    if (entryId) result.entryId = entryId;
    const growbox = _nonEmptyStr(parsed.growbox);
    if (growbox) result.growbox = growbox;
    const symptomId = _nonEmptyStr(parsed.symptomId);
    if (symptomId) result.symptomId = symptomId;
    const calcKind = _nonEmptyStr(parsed.calcKind);
    if (calcKind) result.calcKind = calcKind;
    return result;
  } catch {
    return null;
  }
}
