/**
 * Session-scoped deep-link handoff into `custom:kraut-control-field-guide-card`.
 *
 * Kept outside `cards/field_guide/` so shared components (such as
 * `<kc-priority-badge>`) can deep-link to a Field Guide chapter without
 * introducing a reverse dependency into the Field Guide card chunk.
 */

import type { FieldGuideTabKey } from "../types.ts";

const _DEEPLINK_KEY = "kraut_control_field_guide_deeplink_v1";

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
}

export function requestFieldGuideDeepLink(link: FieldGuideDeepLink): void {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    if (!storage?.setItem) return;
    storage.setItem(_DEEPLINK_KEY, JSON.stringify(link));
  } catch {
    // Ignore storage quota or private-browsing exceptions.
  }
}

export function consumeFieldGuideDeepLink(): FieldGuideDeepLink | null {
  try {
    const storage = typeof window !== "undefined" ? window.sessionStorage : null;
    const raw = storage?.getItem?.(_DEEPLINK_KEY);
    if (!raw) return null;
    storage?.removeItem?.(_DEEPLINK_KEY);
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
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
    if (typeof parsed.chapterNum === "string" && /^\d{2}$/.test(parsed.chapterNum)) {
      result.chapterNum = parsed.chapterNum;
    }
    return result;
  } catch {
    return null;
  }
}
