/**
 * Lit template renderer for the 2-axis My Setup & Hardware Advisor tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import { isSafeHttpUrl } from "../../../markdown.ts";
import { formatDashSep, isGermanLang } from "../../../shared/format.ts";
import type { SetupAdvisorLocaleData, SetupAdvisorReport } from "../../../types.ts";
import { renderDismissibleErrorBox, renderLiveRegion } from "../../chrome.ts";
import { fmtNum, pctSuffix } from "../physics.ts";
import {
  clamp,
  extractHandbookChapterNum,
  findMatchingTent,
  renderExternalLink,
  renderInternalChapterLink,
  sanitizeSafeHref,
} from "../primitives.ts";
import type { FieldGuideLocale, FieldGuideUiStrings } from "../types.ts";

export { SETUP_TAB_STYLES as TAB_STYLES } from "./styles_setup.ts";

export interface SetupResetTargetPayload {
  readonly key: string;
  readonly entryId?: string;
  readonly growbox?: string;
  readonly statusEntityId?: string;
}

export interface SetupResetViewState {
  readonly canReset: boolean;
  readonly pendingKey: string | null;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface SetupTabCallbacks {
  onScrollToRecommendation: (elementId: string) => void;
  onOpenSettingsHub?: () => void;
  onOpenChapter?: (chapterNum: string) => void;
  onRequestReset?: (targetKey: string, triggerId: string) => void;
  onCancelReset?: () => void;
  onConfirmReset?: (target: SetupResetTargetPayload) => void;
  onDismissResetError?: () => void;
}

export interface SetupTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  reports: readonly SetupAdvisorReport[];
  activeEntryId?: string | null;
  activeStatusEntityId?: string | null;
  activeTentName?: string | null;
  highlightedRecId?: string | null;
  resetState?: SetupResetViewState;
  recipesUrl: string;
  docsUrl: (file: string) => string;
  callbacks: SetupTabCallbacks;
}

interface NormalizedCapability {
  readonly subsystem: string;
  readonly label: string;
  readonly tier: string;
  readonly tierCode: string;
  readonly tierLabel: string;
  readonly importance: string;
  readonly importanceLabel: string;
  readonly detail: string;
  readonly advisorStatus: string;
  readonly advisorStatusLabel: string;
  readonly recommendationCode: string;
}

interface NormalizedRecommendation {
  readonly code: string;
  readonly priority: string;
  readonly title: string;
  readonly reason: string;
}

interface RecommendationMeta {
  readonly id: string;
  readonly priority: string;
  readonly title: string;
}

type TierKey = keyof FieldGuideUiStrings["setup_tiers"];

const DEFAULT_WARMUP_HOURS = 72;
const DEFAULT_CH00_FILE = "00-planning-and-setup-basics.md";

// Relative handbook doc path only: alphanumeric-leading segments with optional `#anchor` so
// `..` traversal, leading `/`, `//`, URL schemes, `%`-encoding, backslashes, query strings,
// whitespace, and control chars fail closed before `docsUrl` builds a link.
const SAFE_DOC_FILE_RE =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*(?:#[A-Za-z0-9._-]+)?$/;
const DOTDOT_SEGMENT_RE = /(?:^|\/)\.\.(?:\/|$|[?#])/;

const SETUP_RESET_LABELS = Object.freeze({
  en: Object.freeze({
    btn: "Reset recommendations",
    confirmMsg:
      "Reset Setup Advisor observation counters for {growbox}? Climate-based recommendations will restart after the warmup period.",
    confirmMsgGeneric:
      "Reset Setup Advisor observation counters? Climate-based recommendations will restart after the warmup period.",
    confirmYes: "Reset counters",
    cancel: "Cancel",
    resetting: "Resetting…",
    closeError: "Close",
  }),
  de: Object.freeze({
    btn: "Empfehlungen zurücksetzen",
    confirmMsg:
      "Beobachtungszähler des Setup-Beraters für {growbox} zurücksetzen? Klimabasierte Empfehlungen starten nach der Lernphase neu.",
    confirmMsgGeneric:
      "Beobachtungszähler des Setup-Beraters zurücksetzen? Klimabasierte Empfehlungen starten nach der Lernphase neu.",
    confirmYes: "Zähler zurücksetzen",
    cancel: "Abbrechen",
    resetting: "Wird zurückgesetzt …",
    closeError: "Schließen",
  }),
});

type SetupResetLabels = (typeof SETUP_RESET_LABELS)["en" | "de"];

const TIER_BADGE_CLASSES: Readonly<Record<string, string>> = {
  variable: "badge-tier-4",
  stepped: "badge-tier-3",
  on_off: "badge-tier-2",
  passive: "badge-tier-1",
};

const DEFAULT_TIER_LABELS: Readonly<Record<TierKey, string>> = {
  none: "Not configured",
  passive: "Monitor only",
  on_off: "On / Off",
  stepped: "Stepped",
  variable: "Variable / Loop",
};

const TIER_LEGEND_ORDER: ReadonlyArray<{ readonly code: string; readonly tier: TierKey }> = [
  { code: "T0", tier: "none" },
  { code: "T1", tier: "passive" },
  { code: "T2", tier: "on_off" },
  { code: "T3", tier: "stepped" },
  { code: "T4", tier: "variable" },
];

const PRIORITY_BADGE_CLASSES: Readonly<Record<string, string>> = {
  P0: "badge-danger",
  P1: "badge-warn",
  P2: "badge-info",
};

const IMPORTANCE_CLASSES: Readonly<Record<string, string>> = {
  core: "imp-core",
  high: "imp-high",
  situational: "imp-situational",
  not_needed: "imp-not-needed",
};

const IMPORTANCE_ICONS: Readonly<Record<string, { readonly icon: string; readonly key: string }>> =
  {
    core: { icon: "mdi:star", key: "core" },
    high: { icon: "mdi:circle", key: "high" },
    situational: { icon: "mdi:circle-half-full", key: "situational" },
    not_needed: { icon: "mdi:minus", key: "not_needed" },
  };

const DEFAULT_IMPORTANCE_ICON = { icon: "mdi:circle-outline", key: "optional" } as const;

const STAGE_BADGE_CLASSES: Readonly<Record<string, string>> = {
  full: "badge-tier-4",
  precision: "badge-tier-3",
  starter: "badge-tier-2",
};

function cleanText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function uiText(value: unknown, fallback: string): string {
  return cleanText(value) || fallback;
}

function normalizeMatch(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function ownLookup<T>(map: Readonly<Record<string, T>>, key: string, fallback: T): T {
  return Object.hasOwn(map, key) ? map[key] : fallback;
}

function interpolate(template: string, values: Readonly<Record<string, string>>): string {
  // Single-pass own-property lookup avoids `$`-pattern expansion and cross-placeholder injection.
  return template.replace(/\{([a-z0-9_]+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key] : match,
  );
}

function parseNonNegativeFinite(value: unknown, fallback: number): number {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? (value === 0 ? 0 : value) : fallback;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed >= 0 ? (parsed === 0 ? 0 : parsed) : fallback;
  }
  return fallback;
}

function setupTierBadgeClass(tier: string): string {
  return ownLookup(TIER_BADGE_CLASSES, tier, "badge-tier-0");
}

function setupPriorityBadgeClass(priority: string): string {
  return ownLookup(PRIORITY_BADGE_CLASSES, priority, "badge-soft");
}

function setupImportanceClass(importance: string): string {
  return ownLookup(IMPORTANCE_CLASSES, importance, "imp-optional");
}

function setupStageBadgeClass(stage: string): string {
  return ownLookup(STAGE_BADGE_CLASSES, stage, "badge-tier-0");
}

function resolveTierLabel(tierLabels: unknown, tier: TierKey): string {
  if (isPlainRecord(tierLabels) && Object.hasOwn(tierLabels, tier)) {
    const custom = cleanText(tierLabels[tier]);
    if (custom) return custom;
  }
  return DEFAULT_TIER_LABELS[tier];
}

function resolveCapabilityTierFallback(tierLabels: unknown, tier: string): string {
  if (Object.hasOwn(DEFAULT_TIER_LABELS, tier)) {
    return resolveTierLabel(tierLabels, tier as TierKey);
  }
  return tier || "—";
}

function resolveReportLocaleData(rep: SetupAdvisorReport, lang: string): SetupAdvisorLocaleData {
  const i18n = rep.i18n;
  if (isPlainRecord(i18n)) {
    const candidates: string[] = [];
    if (lang) {
      candidates.push(lang);
      const lower = lang.toLowerCase();
      if (lower !== lang) candidates.push(lower);
      const base = lower.replaceAll("_", "-").split("-")[0];
      if (base && base !== lower) candidates.push(base);
    }
    candidates.push("en");

    for (const key of candidates) {
      if (Object.hasOwn(i18n, key)) {
        const entry = i18n[key];
        if (isPlainRecord(entry)) {
          return entry as SetupAdvisorLocaleData;
        }
      }
    }
  }
  return rep;
}

function normalizeCapabilities(raw: unknown): NormalizedCapability[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedCapability[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const subsystem = cleanText(item.subsystem);
    const label = cleanText(item.label);
    const tier = cleanText(item.tier);
    const tierLabel = cleanText(item.tier_label);
    const detail = cleanText(item.detail);
    if (!subsystem && !label && !tier && !tierLabel && !detail) continue;
    out.push({
      subsystem,
      label,
      tier,
      tierCode: cleanText(item.tier_code),
      tierLabel,
      importance: cleanText(item.importance),
      importanceLabel: cleanText(item.importance_label),
      detail,
      advisorStatus: cleanText(item.advisor_status),
      advisorStatusLabel: cleanText(item.advisor_status_label),
      recommendationCode: cleanText(item.recommendation_code),
    });
  }
  return out;
}

function normalizeRecommendations(raw: unknown): NormalizedRecommendation[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedRecommendation[] = [];
  for (const item of raw) {
    if (!isPlainRecord(item)) continue;
    const code = cleanText(item.code);
    const priority = cleanText(item.priority);
    const title = cleanText(item.title);
    const reason = cleanText(item.reason);
    if (!code && !priority && !title && !reason) continue;
    out.push({ code, priority, title, reason });
  }
  return out;
}

function resolveSafeExternalHttpHref(rawUrl: unknown): string | null {
  if (typeof rawUrl !== "string") return null;
  const safe = sanitizeSafeHref(rawUrl);
  if (!safe || !isSafeHttpUrl(safe) || DOTDOT_SEGMENT_RE.test(safe)) {
    return null;
  }
  return safe;
}

function resolveSafeDocHref(
  docsUrl: ((file: string) => string) | undefined,
  safeFile: string,
): string | null {
  if (typeof docsUrl !== "function") {
    return null;
  }
  try {
    const safe = sanitizeSafeHref(docsUrl(safeFile));
    return safe && !DOTDOT_SEGMENT_RE.test(safe) ? safe : null;
  } catch {
    return null;
  }
}

function resolveCh00File(loc: FieldGuideLocale | undefined): string {
  if (Array.isArray(loc?.chapters) && loc.chapters.length > 0) {
    const first = loc.chapters[0];
    if (isPlainRecord(first)) {
      const custom = cleanText(first.file);
      if (custom) return custom;
    }
  }
  return DEFAULT_CH00_FILE;
}

/**
 * Scope multi-tent setup reports to the selected header tent when matched
 * (priority: `entry_id`, then `status_entity_id`, then case-insensitive growbox name).
 */
function resolveVisibleSetupReports(
  reports: readonly SetupAdvisorReport[],
  activeEntryId: string | null | undefined,
  activeStatusEntityId: string | null | undefined,
  activeTentName: string | null | undefined,
): readonly SetupAdvisorReport[] {
  if (reports.length <= 1) return reports;
  const match = findMatchingTent(reports, {
    entry_id: activeEntryId,
    status_entity_id: activeStatusEntityId,
    name: activeTentName,
  });
  return match ? [match] : reports;
}

function buildRecLinkAriaLabel(
  seeRecLabel: string,
  subName: string,
  recTitle: string,
  dashSep: string,
): string | typeof nothing {
  let context = "";
  if (subName && recTitle && normalizeMatch(subName) !== normalizeMatch(recTitle)) {
    context = `${subName}: ${recTitle}`;
  } else {
    context = subName || recTitle;
  }
  // Keep visible link text as a prefix (WCAG 2.5.3 Label in Name) while disambiguating rows.
  return context ? `${seeRecLabel}${dashSep}${context}` : nothing;
}

function renderImportanceIcon(importance: string): TemplateResult {
  const entry = ownLookup(IMPORTANCE_ICONS, importance, DEFAULT_IMPORTANCE_ICON);
  return html`
    <ha-icon
      class="imp-icon"
      icon=${entry.icon}
      data-imp-icon=${entry.key}
      aria-hidden="true"
    ></ha-icon>
  `;
}

function renderReportStatusBadge(args: {
  recCount: number;
  hasP0: boolean;
  hasP1: boolean;
  warmupComplete: boolean;
  obsStr: string;
  warmStr: string;
  ui: Partial<FieldGuideUiStrings>;
}): TemplateResult {
  if (args.recCount > 0) {
    const recsText =
      args.recCount === 1
        ? uiText(args.ui.setup_status_rec_one, "1 recommendation")
        : interpolate(uiText(args.ui.setup_status_recs, "{count} recommendations"), {
            count: String(args.recCount),
          });
    const toneCls = args.hasP0 ? "badge-danger" : args.hasP1 ? "badge-warn" : "badge-info";
    const icon = args.hasP0
      ? "mdi:alert-circle-outline"
      : args.hasP1
        ? "mdi:alert-outline"
        : "mdi:lightbulb-on-outline";
    return html`
      <span class="kc-chip fg-tone-pill setup-pill ${toneCls}">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <span>${recsText}</span>
      </span>
    `;
  }
  if (!args.warmupComplete) {
    const warmupText = interpolate(
      uiText(args.ui.setup_status_warmup, "Warming up ({observed}/{warmup} h)"),
      { observed: args.obsStr, warmup: args.warmStr },
    );
    return html`
      <span class="kc-chip fg-tone-pill setup-pill badge-soft">
        <ha-icon icon="mdi:progress-clock" aria-hidden="true"></ha-icon>
        <span>${warmupText}</span>
      </span>
    `;
  }
  return html`
    <span class="kc-chip fg-tone-pill setup-pill badge-ok">
      <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
      <span>${uiText(args.ui.setup_status_ok, "Covered")}</span>
    </span>
  `;
}

function renderRecommendationsBox(args: {
  recs: readonly NormalizedRecommendation[];
  recIds: readonly string[];
  hasP0: boolean;
  hasP1: boolean;
  highlightedRecId: string | null | undefined;
  ui: Partial<FieldGuideUiStrings>;
}): TemplateResult | typeof nothing {
  if (args.recs.length === 0) return nothing;
  const recTone = args.hasP0 ? "is-danger" : args.hasP1 ? "is-warn" : "is-info";
  const recHeadIcon = args.hasP0
    ? "mdi:alert-circle-outline"
    : args.hasP1
      ? "mdi:alert-outline"
      : "mdi:lightbulb-on-outline";
  const recHeading = uiText(args.ui.setup_rec_heading, "Evidence-based upgrade recommendations");

  return html`
    <div class="setup-callout setup-rec-box ${recTone}">
      <div class="setup-callout-head" role="heading" aria-level="4">
        <ha-icon icon=${recHeadIcon} aria-hidden="true"></ha-icon>
        <span>${recHeading}</span>
      </div>
      <ul class="setup-rec-list" role="list">
        ${args.recs.map((r, idx) => {
          const recId = args.recIds[idx];
          const isHighlighted = args.highlightedRecId === recId;
          return html`
            <li class="setup-rec-item ${isHighlighted ? "is-highlighted" : ""}" id=${recId}>
              ${
                r.priority
                  ? html`
                    <span
                      class="kc-chip is-compact fg-tone-pill setup-prio-badge ${setupPriorityBadgeClass(r.priority)}"
                    >
                      <span>${r.priority}</span>
                    </span>
                  `
                  : nothing
              }
              <div class="setup-rec-body">
                ${r.title ? html`<div class="setup-rec-title">${r.title}</div>` : nothing}
                ${r.reason ? html`<div class="setup-rec-reason">${r.reason}</div>` : nothing}
              </div>
            </li>
          `;
        })}
      </ul>
    </div>
  `;
}

function renderWarmupOrOkBanner(args: {
  warmupComplete: boolean;
  recCount: number;
  obsStr: string;
  obsIntStr: string;
  warmStr: string;
  warmPct: number;
  pct: string;
  isDe: boolean;
  ui: Partial<FieldGuideUiStrings>;
}): TemplateResult | typeof nothing {
  if (!args.warmupComplete) {
    const warmupTitle = uiText(args.ui.setup_warmup_title, "Climate analysis warming up");
    const statText = `${args.obsStr} / ${args.warmStr}${args.isDe ? "\u00a0Std." : " h"} (${args.warmPct}${args.pct})`;
    const warmupNote = interpolate(
      uiText(
        args.ui.setup_warmup_note,
        "Excluding tending and door-open periods — climate-driven hardware recommendations unlock after {warmup} h of telemetry.",
      ),
      { observed: args.obsStr, warmup: args.warmStr },
    );
    return html`
      <div class="setup-callout setup-warmup-box">
        <div class="setup-warmup-head">
          <div class="setup-callout-head" role="heading" aria-level="4">
            <ha-icon icon="mdi:progress-clock" aria-hidden="true"></ha-icon>
            <span>${warmupTitle}</span>
          </div>
          <span class="setup-warmup-stat">${statText}</span>
        </div>
        <div
          class="setup-progress-track"
          role="progressbar"
          aria-label=${warmupTitle}
          aria-valuenow=${args.warmPct}
          aria-valuemin="0"
          aria-valuemax="100"
          aria-valuetext=${statText}
        >
          <div class="setup-progress-fill" style=${`width:${args.warmPct}%`}></div>
        </div>
        <div class="setup-callout-note">${warmupNote}</div>
      </div>
    `;
  }
  if (args.recCount === 0) {
    const allGoodText = interpolate(
      uiText(
        args.ui.setup_all_good,
        "Your current setup covers your room environment well ({observed} h observed) — no hardware upgrade needed",
      ),
      { observed: args.obsIntStr },
    );
    return html`
      <div class="setup-callout setup-ok-box">
        <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
        <span class="setup-ok-text">${allGoodText}</span>
      </div>
    `;
  }
  return nothing;
}

function renderCapabilityTable(args: {
  caps: readonly NormalizedCapability[];
  recMetaByCode: ReadonlyMap<string, RecommendationMeta>;
  captionText: string;
  tierLabels: unknown;
  seeRecLabel: string;
  dashSep: string;
  ui: Partial<FieldGuideUiStrings>;
  onScrollToRecommendation: (elementId: string) => void;
}): TemplateResult | typeof nothing {
  if (args.caps.length === 0) return nothing;
  const colImportance = uiText(args.ui.setup_col_importance, "Importance");
  const colSubsystem = uiText(args.ui.setup_col_subsystem, "Subsystem");
  const colTier = uiText(args.ui.setup_col_tier, "Control tier");
  const colDetails = uiText(args.ui.setup_col_details, "Details");

  return html`
    <div class="table-wrap setup-table-wrap">
      <table class="setup-table">
        <caption class="kc-sr-only">${args.captionText}</caption>
        <thead>
          <tr>
            <th scope="col">${colImportance}</th>
            <th scope="col">${colSubsystem}</th>
            <th scope="col">${colTier}</th>
            <th scope="col">${colDetails}</th>
          </tr>
        </thead>
        <tbody>
          ${args.caps.map((c) => {
            const isConfigured = Boolean(c.tier && c.tier !== "none");
            const isNotNeeded = c.importance === "not_needed" && !isConfigured;
            const matchedRec = c.recommendationCode
              ? args.recMetaByCode.get(c.recommendationCode)
              : undefined;
            const hasRecTarget = c.advisorStatus === "bottleneck" && matchedRec !== undefined;
            const isBottleneck =
              c.advisorStatus === "bottleneck" && (hasRecTarget || Boolean(c.advisorStatusLabel));
            const isP0Bottleneck = hasRecTarget && matchedRec.priority === "P0";
            const tierPrefix = c.tierCode ? `${c.tierCode} · ` : "";
            const tierDisplay =
              c.tierLabel || resolveCapabilityTierFallback(args.tierLabels, c.tier);
            const impLabel = c.importanceLabel || "—";
            const subName = c.label || c.subsystem;

            let rowStatus: TemplateResult | typeof nothing = nothing;
            if (hasRecTarget) {
              const targetId = matchedRec.id;
              const recAriaLabel = buildRecLinkAriaLabel(
                args.seeRecLabel,
                subName,
                matchedRec.title,
                args.dashSep,
              );
              rowStatus = html`
                <button
                  type="button"
                  class="kc-chip is-compact setup-rec-link ${isP0Bottleneck ? "is-danger" : ""}"
                  data-scroll-rec=${targetId}
                  aria-label=${recAriaLabel}
                  @click=${() => args.onScrollToRecommendation(targetId)}
                >
                  <ha-icon icon="mdi:arrow-up" aria-hidden="true"></ha-icon>
                  <span>${args.seeRecLabel}</span>
                </button>
              `;
            } else if (c.advisorStatus === "room_ok" && c.advisorStatusLabel) {
              rowStatus = html`
                <span class="setup-row-status setup-row-ok">
                  <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                  <span>${c.advisorStatusLabel}</span>
                </span>
              `;
            } else if (
              (c.advisorStatus === "not_needed" || c.advisorStatus === "bottleneck") &&
              c.advisorStatusLabel
            ) {
              rowStatus = html`<span class="setup-row-note">${c.advisorStatusLabel}</span>`;
            }

            const hasDetails = Boolean(c.detail || rowStatus !== nothing);
            const rowClasses = [
              isBottleneck ? "setup-row-bottleneck" : "",
              isP0Bottleneck ? "is-danger" : "",
              isNotNeeded ? "setup-row-not-needed" : "",
            ]
              .filter(Boolean)
              .join(" ");

            // Keep `<td role="rowheader">` instead of `<th scope="row">` so `styles_setup.ts`
            // mobile `td.setup-sub-cell` grid placement and last-row `td` rules remain intact.
            return html`
              <tr class=${rowClasses}>
                <td class="setup-imp-cell ${setupImportanceClass(c.importance)}">
                  <span class="setup-imp-wrap">
                    ${renderImportanceIcon(c.importance)}
                    <span class="setup-imp-label">${impLabel}</span>
                  </span>
                </td>
                <td class="setup-sub-cell" role="rowheader">
                  <strong class="setup-sub-name">${subName}</strong>
                </td>
                <td class="setup-tier-cell">
                  ${
                    isNotNeeded
                      ? html`
                        <span class="kc-chip is-compact setup-tier-badge badge-tier-0 is-not-needed">
                          <span>${impLabel}</span>
                        </span>
                      `
                      : html`
                        <span
                          class="kc-chip is-compact setup-tier-badge ${setupTierBadgeClass(c.tier)}"
                        >
                          <span class="setup-tier-dot" aria-hidden="true"></span>
                          <span>${`${tierPrefix}${tierDisplay}`}</span>
                        </span>
                      `
                  }
                </td>
                <td class="setup-detail-cell ${hasDetails ? "" : "is-empty"}">
                  ${
                    hasDetails
                      ? html`
                        <div class="setup-detail-wrap">
                          ${
                            c.detail
                              ? html`<span class="setup-detail-text">${c.detail}</span>`
                              : nothing
                          }
                          ${rowStatus}
                        </div>
                      `
                      : html`<span class="setup-detail-empty" aria-hidden="true">—</span>`
                  }
                </td>
              </tr>
            `;
          })}
        </tbody>
      </table>
    </div>
  `;
}

function renderResetConfirmBar(args: {
  target: SetupResetTargetPayload;
  growboxName: string;
  busy: boolean;
  resetLabels: SetupResetLabels;
  onCancelReset?: () => void;
  onConfirmReset?: (target: SetupResetTargetPayload) => void;
}): TemplateResult {
  const confirmText = args.growboxName
    ? interpolate(args.resetLabels.confirmMsg, { growbox: args.growboxName })
    : args.resetLabels.confirmMsgGeneric;
  return html`
    <div
      class="kc-confirm-bar is-warn setup-reset-confirm"
      role="region"
      aria-label=${args.resetLabels.btn}
      data-setup-reset-confirm-bar=${args.target.key}
    >
      <span class="kc-confirm-text">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <span>${confirmText}</span>
      </span>
      <span class="kc-confirm-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-setup-reset-cancel
          ?disabled=${args.busy}
          @click=${() => args.onCancelReset?.()}
        >
          <span>${args.resetLabels.cancel}</span>
        </button>
        <button
          type="button"
          class="kc-btn-tonal"
          data-setup-reset-confirm
          aria-busy=${args.busy ? "true" : nothing}
          ?disabled=${args.busy}
          @click=${() => args.onConfirmReset?.(args.target)}
        >
          <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
          <span>${args.busy ? args.resetLabels.resetting : args.resetLabels.confirmYes}</span>
        </button>
      </span>
    </div>
  `;
}

function renderSetupReport(args: {
  rep: SetupAdvisorReport;
  repIdx: number;
  lang: string;
  isDe: boolean;
  sep: string;
  pct: string;
  dashSep: string;
  setupTitle: string;
  seeRecLabel: string;
  tierLabels: unknown;
  ui: Partial<FieldGuideUiStrings>;
  resetLabels: SetupResetLabels;
  resetState?: SetupResetViewState;
  highlightedRecId: string | null | undefined;
  callbacks: SetupTabCallbacks;
}): TemplateResult {
  const { rep, repIdx } = args;
  const i18nData = resolveReportLocaleData(rep, args.lang);
  const caps = normalizeCapabilities(i18nData.capabilities);
  const recs = normalizeRecommendations(i18nData.recommendations);
  const obsNum = parseNonNegativeFinite(rep.observed_hours, 0);
  const warmNum = parseNonNegativeFinite(rep.warmup_hours, DEFAULT_WARMUP_HOURS);
  const warmPct = warmNum > 0 ? clamp(Math.round((obsNum / warmNum) * 100), 0, 100) : 0;
  const obsStr = fmtNum(obsNum, args.sep, 1);
  const obsIntStr = fmtNum(obsNum, args.sep, 0);
  const warmStr = fmtNum(warmNum, args.sep, 0);
  const warmupComplete = rep.warmup_complete === true;

  const recIds: string[] = [];
  const recMetaByCode = new Map<string, RecommendationMeta>();
  const seenIds = new Set<string>();
  for (let idx = 0; idx < recs.length; idx += 1) {
    const rec = recs[idx];
    const safeCode = rec.code.replace(/\s+/g, "_");
    const baseId = safeCode ? `rec-${repIdx}-${safeCode}` : `rec-${repIdx}-item-${idx}`;
    const recId = seenIds.has(baseId) ? `${baseId}-${idx}` : baseId;
    seenIds.add(recId);
    recIds.push(recId);
    if (rec.code && !recMetaByCode.has(rec.code)) {
      recMetaByCode.set(rec.code, { id: recId, priority: rec.priority, title: rec.title });
    }
  }

  const hasP0 = recs.some((r) => r.priority === "P0");
  const hasP1 = recs.some((r) => r.priority === "P1");
  const growboxName = cleanText(rep.growbox);
  const entryId = cleanText(rep.entry_id);
  const statusEntityId = cleanText(rep.status_entity_id);
  const headingText = growboxName || args.setupTitle;
  const reportHeadingId = `setup-report-heading-${repIdx}`;
  const stageLabel = cleanText(i18nData.setup_stage_label);
  const stageKey = cleanText(rep.setup_stage);
  const captionText =
    growboxName && normalizeMatch(growboxName) !== normalizeMatch(args.setupTitle)
      ? `${growboxName}${args.dashSep}${args.setupTitle}`
      : args.setupTitle;

  const resetTargetKey = entryId || statusEntityId || growboxName || `report-${repIdx}`;
  const resetBtnId = `setup-reset-btn-${repIdx}`;
  const canReset = Boolean(args.resetState?.canReset && args.callbacks.onRequestReset);
  const isConfirmingReset = Boolean(canReset && args.resetState?.pendingKey === resetTargetKey);
  const resetBusy = Boolean(args.resetState?.busy);

  // `role="heading"` avoids native heading UA margins incompatible with `styles_setup.ts`
  // `.setup-report-head` and `.setup-warmup-head` flex alignment.
  return html`
    <article class="setup-report" aria-labelledby=${reportHeadingId}>
      <div class="setup-report-head">
        <div id=${reportHeadingId} class="setup-report-title" role="heading" aria-level="3">
          <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
          <span>${headingText}</span>
        </div>
        <div class="setup-header-badges">
          ${
            stageLabel
              ? html`
                <span class="kc-chip setup-pill setup-stage-pill ${setupStageBadgeClass(stageKey)}">
                  <span class="setup-tier-dot" aria-hidden="true"></span>
                  <span>${stageLabel}</span>
                </span>
              `
              : nothing
          }
          ${renderReportStatusBadge({
            recCount: recs.length,
            hasP0,
            hasP1,
            warmupComplete,
            obsStr,
            warmStr,
            ui: args.ui,
          })}
          ${
            canReset
              ? html`
                <button
                  type="button"
                  id=${resetBtnId}
                  class="kc-btn-secondary setup-reset-btn"
                  data-setup-reset-btn=${resetTargetKey}
                  aria-expanded=${isConfirmingReset ? "true" : "false"}
                  ?disabled=${resetBusy}
                  @click=${() => args.callbacks.onRequestReset?.(resetTargetKey, resetBtnId)}
                >
                  <ha-icon icon="mdi:restore" aria-hidden="true"></ha-icon>
                  <span>${args.resetLabels.btn}</span>
                </button>
              `
              : nothing
          }
        </div>
      </div>

      ${
        isConfirmingReset
          ? renderResetConfirmBar({
              target: {
                key: resetTargetKey,
                ...(entryId ? { entryId } : {}),
                ...(growboxName ? { growbox: growboxName } : {}),
                ...(statusEntityId ? { statusEntityId } : {}),
              },
              growboxName,
              busy: resetBusy,
              resetLabels: args.resetLabels,
              onCancelReset: args.callbacks.onCancelReset,
              onConfirmReset: args.callbacks.onConfirmReset,
            })
          : nothing
      }

      ${renderRecommendationsBox({
        recs,
        recIds,
        hasP0,
        hasP1,
        highlightedRecId: args.highlightedRecId,
        ui: args.ui,
      })}

      ${renderWarmupOrOkBanner({
        warmupComplete,
        recCount: recs.length,
        obsStr,
        obsIntStr,
        warmStr,
        warmPct,
        pct: args.pct,
        isDe: args.isDe,
        ui: args.ui,
      })}

      ${renderCapabilityTable({
        caps,
        recMetaByCode,
        captionText,
        tierLabels: args.tierLabels,
        seeRecLabel: args.seeRecLabel,
        dashSep: args.dashSep,
        ui: args.ui,
        onScrollToRecommendation: args.callbacks.onScrollToRecommendation,
      })}
    </article>
  `;
}

function renderSetupFooter(args: {
  recipesUrl: string;
  ch00File: string;
  docsUrl: ((file: string) => string) | undefined;
  ui: Partial<FieldGuideUiStrings>;
  onOpenChapter?: (chapterNum: string) => void;
  onOpenSettingsHub?: () => void;
}): TemplateResult | typeof nothing {
  const externalSuffix = cleanText(args.ui.external_link_suffix);
  const recipesLabel = uiText(args.ui.setup_recipes_link, "Brand-neutral Hardware Recipes");
  const ch00Label = uiText(args.ui.setup_ch00_link, "Chapter 00 — Planning & Setup Basics");
  const openHubLabel = uiText(args.ui.setup_where_open_hub, "Open Settings Hub");

  const safeRecipesHref = resolveSafeExternalHttpHref(args.recipesUrl);
  const recipesLink = safeRecipesHref
    ? renderExternalLink(safeRecipesHref, recipesLabel, {
        leadingIcon: "mdi:tools",
        className: "setup-ext-link",
        tailClass: "setup-link-tail",
        externalSuffix,
      })
    : nothing;

  let ch00Link: TemplateResult | typeof nothing = nothing;
  if (SAFE_DOC_FILE_RE.test(args.ch00File)) {
    const ch00Num = extractHandbookChapterNum(args.ch00File);
    if (args.onOpenChapter && ch00Num) {
      ch00Link = renderInternalChapterLink(ch00Num, ch00Label, args.onOpenChapter, {
        leadingIcon: "mdi:book-open-outline",
        className: "setup-ext-link",
        tailClass: "setup-link-tail",
      });
    } else {
      const safeDocHref = resolveSafeDocHref(args.docsUrl, args.ch00File);
      if (safeDocHref) {
        ch00Link = renderExternalLink(safeDocHref, ch00Label, {
          leadingIcon: "mdi:book-open-outline",
          className: "setup-ext-link",
          tailClass: "setup-link-tail",
          externalSuffix,
        });
      }
    }
  }

  const openHub = args.onOpenSettingsHub;
  const openHubBtn = openHub
    ? html`
      <button
        type="button"
        class="kc-btn-secondary setup-hub-btn"
        data-open-settings-hub
        @click=${() => openHub()}
      >
        <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
        <span>${openHubLabel}</span>
      </button>
    `
    : nothing;

  if (recipesLink === nothing && ch00Link === nothing && openHubBtn === nothing) {
    return nothing;
  }

  return html`
    <footer class="result-footer setup-footer">${recipesLink}${ch00Link}${openHubBtn}</footer>
  `;
}

export function renderSetupTab({
  loc,
  lang,
  reports,
  activeEntryId,
  activeStatusEntityId,
  activeTentName,
  highlightedRecId,
  resetState,
  recipesUrl,
  docsUrl,
  callbacks,
}: SetupTabArgs): TemplateResult {
  const safeLoc = isPlainRecord(loc) ? (loc as FieldGuideLocale) : undefined;
  const ui: Partial<FieldGuideUiStrings> = isPlainRecord(safeLoc?.ui)
    ? (safeLoc.ui as Partial<FieldGuideUiStrings>)
    : {};
  const safeLang = cleanText(lang);
  const effectiveLang =
    safeLang || cleanText(safeLoc?.docs_lang) || cleanText(safeLoc?.number_locale);
  const isDe = isGermanLang(effectiveLang);
  const sep = cleanText(safeLoc?.decimal_sep) || (isDe ? "," : ".");
  const pct = pctSuffix(sep);
  const dashSep = formatDashSep(effectiveLang);
  const allReports: SetupAdvisorReport[] = Array.isArray(reports)
    ? reports.filter((r): r is SetupAdvisorReport => isPlainRecord(r))
    : [];
  const list = resolveVisibleSetupReports(
    allReports,
    activeEntryId,
    activeStatusEntityId,
    activeTentName,
  );
  const ch00File = resolveCh00File(safeLoc);
  const setupTitle = uiText(ui.setup_title, "My Setup & Hardware Advisor");
  const setupEmpty = uiText(ui.setup_empty, "No setup analysis available yet.");
  const seeRecLabel = uiText(ui.setup_row_see_rec, "See recommendation");
  const legendTitle = uiText(ui.setup_legend_title, "Control tiers:");
  const tierLabels = ui.setup_tiers;
  const resetLabels = isDe ? SETUP_RESET_LABELS.de : SETUP_RESET_LABELS.en;
  const resetError = cleanText(resetState?.error);

  return html`
    <section class="section-block setup-workspace">
      ${renderLiveRegion({
        content: resetError
          ? renderDismissibleErrorBox(
              resetError,
              resetLabels.closeError,
              callbacks.onDismissResetError ?? null,
              null,
            )
          : nothing,
        role: "alert",
        politeness: "assertive",
        extraClass: "setup-reset-error-region",
      })}

      ${
        list.length === 0
          ? html`
            <div class="kc-empty-state" role="status">
              <ha-icon icon="mdi:wrench-outline" aria-hidden="true"></ha-icon>
              <span>${setupEmpty}</span>
            </div>
          `
          : list.map((rep, repIdx) =>
              renderSetupReport({
                rep,
                repIdx,
                lang: effectiveLang,
                isDe,
                sep,
                pct,
                dashSep,
                setupTitle,
                seeRecLabel,
                tierLabels,
                ui,
                resetLabels,
                resetState,
                highlightedRecId,
                callbacks,
              }),
            )
      }

      <div class="tier-legend">
        <span class="tier-legend-title">${legendTitle}</span>
        ${TIER_LEGEND_ORDER.map(
          (item) => html`
            <span class="tier-legend-item">
              <span
                class="setup-tier-dot ${setupTierBadgeClass(item.tier)}"
                aria-hidden="true"
              ></span>
              <span class="tier-legend-code">${item.code}</span>
              <span>${resolveTierLabel(tierLabels, item.tier)}</span>
            </span>
          `,
        )}
      </div>

      ${renderSetupFooter({
        recipesUrl,
        ch00File,
        docsUrl,
        ui,
        onOpenChapter: callbacks.onOpenChapter,
        onOpenSettingsHub: callbacks.onOpenSettingsHub,
      })}
    </section>
  `;
}
