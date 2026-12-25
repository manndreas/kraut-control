/**
 * Lit template renderer for the 2-axis My Setup & Hardware Advisor tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import { isSafeHttpUrl } from "../../../markdown.ts";
import { isGermanLang } from "../../../shared/format.ts";
import { matchesSearchTokens } from "../../../shared/search.ts";
import type {
  SetupAdvisorReport,
  SetupCapabilityItem,
  SetupRecommendationItem,
} from "../../../types.ts";
import { fmtNum, pctSuffix } from "../physics.ts";
import {
  extractHandbookChapterNum,
  findMatchingTent,
  renderExternalLink,
  renderInternalChapterLink,
  renderSearchBox,
} from "../primitives.ts";
import type { FieldGuideLocale, SettingsFinderItem, SettingsFinderSource } from "../types.ts";

export { SETUP_TAB_STYLES as TAB_STYLES } from "./styles_setup.ts";

export interface SetupTabCallbacks {
  onScrollToRecommendation: (elementId: string) => void;
  onToggleSettingsFinder: (open: boolean) => void;
  onSettingsQueryInput: (value: string) => void;
  onClearSettingsQuery: () => void;
  onSelectSettingsSource: (source: SettingsFinderSource | null) => void;
  onOpenSettingsHub?: () => void;
  onOpenChapter?: (chapterNum: string) => void;
}

export interface SetupTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  reports: readonly SetupAdvisorReport[];
  activeEntryId?: string | null;
  activeTentName?: string | null;
  highlightedRecId?: string | null;
  settingsFinderOpen?: boolean;
  settingsFinderQuery?: string;
  settingsFinderSource?: SettingsFinderSource | null;
  recipesUrl: string;
  docsUrl: (file: string) => string;
  callbacks: SetupTabCallbacks;
}

function setupTierBadgeClass(tier: string | undefined): string {
  if (tier === "variable") return "badge-tier-4";
  if (tier === "stepped") return "badge-tier-3";
  if (tier === "on_off") return "badge-tier-2";
  if (tier === "passive") return "badge-tier-1";
  return "badge-tier-0";
}

function setupPriorityBadgeClass(priority: string | undefined): string {
  if (priority === "P0") return "badge-danger";
  if (priority === "P1") return "badge-warn";
  if (priority === "P2") return "badge-info";
  return "badge-soft";
}

function setupImportanceClass(importance: string | undefined): string {
  if (importance === "core") return "imp-core";
  if (importance === "high") return "imp-high";
  if (importance === "situational") return "imp-situational";
  if (importance === "not_needed") return "imp-not-needed";
  return "imp-optional";
}

function setupStageBadgeClass(stage: string | undefined): string {
  if (stage === "full") return "badge-tier-4";
  if (stage === "precision") return "badge-tier-3";
  if (stage === "starter") return "badge-tier-2";
  return "badge-tier-0";
}

/**
 * Scope multi-tent setup reports to the selected header tent when matched
 * (matching `entry_id` first, falling back to case-insensitive growbox name
 * only when `entry_id` is absent).
 */
function resolveVisibleSetupReports(
  reports: readonly SetupAdvisorReport[],
  activeEntryId: string | null | undefined,
  activeTentName: string | null | undefined,
): readonly SetupAdvisorReport[] {
  if (reports.length <= 1) return reports;
  const match = findMatchingTent(reports, {
    entry_id: activeEntryId,
    name: activeTentName,
  });
  return match ? [match] : reports;
}

function renderImportanceIcon(importance: string | undefined): TemplateResult {
  if (importance === "core") {
    return html`<ha-icon class="imp-icon" icon="mdi:star" data-imp-icon="core" aria-hidden="true"></ha-icon>`;
  }
  if (importance === "high") {
    return html`<ha-icon class="imp-icon" icon="mdi:circle" data-imp-icon="high" aria-hidden="true"></ha-icon>`;
  }
  if (importance === "situational") {
    return html`<ha-icon class="imp-icon" icon="mdi:circle-half-full" data-imp-icon="situational" aria-hidden="true"></ha-icon>`;
  }
  if (importance === "not_needed") {
    return html`<ha-icon class="imp-icon" icon="mdi:minus" data-imp-icon="not_needed" aria-hidden="true"></ha-icon>`;
  }
  return html`<ha-icon class="imp-icon" icon="mdi:circle-outline" data-imp-icon="optional" aria-hidden="true"></ha-icon>`;
}

function settingsSourceMeta(source: SettingsFinderSource): {
  cls: string;
  icon: string;
  fallbackLabel: string;
} {
  if (source === "settings_hub") {
    return { cls: "src-hub", icon: "mdi:cog-outline", fallbackLabel: "Settings Hub" };
  }
  if (source === "live_control") {
    return { cls: "src-live", icon: "mdi:tune-variant", fallbackLabel: "Live control" };
  }
  if (source === "options") {
    return { cls: "src-options", icon: "mdi:tune", fallbackLabel: "Options" };
  }
  if (source === "reconfigure") {
    return {
      cls: "src-reconfigure",
      icon: "mdi:wrench-cog-outline",
      fallbackLabel: "Setup / Reconfigure",
    };
  }
  if (source === "subentry") {
    return { cls: "src-subentry", icon: "mdi:puzzle-outline", fallbackLabel: "Sub-entry" };
  }
  return { cls: "src-dashboard", icon: "mdi:view-dashboard-outline", fallbackLabel: "Dashboard" };
}

function filterSettingsFinderItems(
  items: readonly SettingsFinderItem[],
  query: string,
  sourceFilter: SettingsFinderSource | null,
  sourceLabels: Partial<Record<SettingsFinderSource, string>> | undefined,
): SettingsFinderItem[] {
  const bySource = sourceFilter ? items.filter((item) => item.source === sourceFilter) : [...items];
  if (!query.trim()) {
    return bySource;
  }
  return bySource.filter((item) => {
    const srcLabel = sourceLabels?.[item.source] || settingsSourceMeta(item.source).fallbackLabel;
    const haystack = [
      item.topic,
      item.path,
      item.examples,
      item.keywords || "",
      item.effect,
      srcLabel,
    ].join(" ");
    return matchesSearchTokens(haystack, query);
  });
}

export function renderSetupTab({
  loc,
  lang,
  reports,
  activeEntryId,
  activeTentName,
  highlightedRecId,
  settingsFinderOpen = false,
  settingsFinderQuery = "",
  settingsFinderSource = null,
  recipesUrl,
  docsUrl,
  callbacks,
}: SetupTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const pct = pctSuffix(sep);
  const allReports = Array.isArray(reports) ? reports : [];
  const list = resolveVisibleSetupReports(allReports, activeEntryId, activeTentName);
  const ch00File =
    (Array.isArray(loc.chapters) && loc.chapters[0]?.file) || "00-planning-and-setup-basics.md";

  const tierLabels = t.setup_tiers;
  const tierLegendItems = [
    { code: "T0", tier: "none", label: tierLabels.none },
    { code: "T1", tier: "passive", label: tierLabels.passive },
    { code: "T2", tier: "on_off", label: tierLabels.on_off },
    { code: "T3", tier: "stepped", label: tierLabels.stepped },
    { code: "T4", tier: "variable", label: tierLabels.variable },
  ];
  const seeRecLabel = t.setup_row_see_rec;

  return html`
    <div class="section-block setup-workspace">
      ${
        list.length === 0
          ? html`
            <div class="kc-empty-state">
              <ha-icon icon="mdi:wrench-outline" aria-hidden="true"></ha-icon>
              <span>${t.setup_empty}</span>
            </div>
          `
          : list.map((rep, repIdx) => {
              const i18nData = rep.i18n?.[lang] || rep.i18n?.en || rep;
              const caps: readonly SetupCapabilityItem[] = Array.isArray(i18nData.capabilities)
                ? i18nData.capabilities
                : [];
              const recs: readonly SetupRecommendationItem[] = Array.isArray(
                i18nData.recommendations,
              )
                ? i18nData.recommendations
                : [];
              const obsNum = Math.max(0, Number(rep.observed_hours || 0));
              const warmNum = Number(rep.warmup_hours || 72);
              const warmPct =
                warmNum > 0 ? Math.min(100, Math.max(0, Math.round((obsNum / warmNum) * 100))) : 0;
              const obsStr = fmtNum(obsNum, sep, 1);
              const obsIntStr = fmtNum(obsNum, sep, 0);
              const warmStr = fmtNum(warmNum, sep, 0);

              const recPriorityByCode = new Map<string, string>();
              for (const rec of recs) {
                if (rec.code) {
                  recPriorityByCode.set(rec.code, rec.priority || "");
                }
              }
              const hasP0 = recs.some((r) => r.priority === "P0");
              const hasP1 = recs.some((r) => r.priority === "P1");
              const recTone = hasP0 ? "is-danger" : hasP1 ? "is-warn" : "is-info";
              const recHeadIcon = hasP0
                ? "mdi:alert-circle-outline"
                : hasP1
                  ? "mdi:alert-outline"
                  : "mdi:lightbulb-on-outline";

              let statusBadge: TemplateResult;
              if (recs.length > 0) {
                const recsText =
                  recs.length === 1
                    ? t.setup_status_rec_one
                    : t.setup_status_recs.replace("{count}", String(recs.length));
                statusBadge = html`
                  <span class="kc-chip fg-tone-pill setup-pill ${hasP0 ? "badge-danger" : "badge-warn"}">
                    <ha-icon
                      icon=${hasP0 ? "mdi:alert-circle-outline" : "mdi:alert-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                    <span>${recsText}</span>
                  </span>
                `;
              } else if (!rep.warmup_complete) {
                statusBadge = html`
                  <span class="kc-chip fg-tone-pill setup-pill badge-soft">
                    <ha-icon icon="mdi:progress-clock" aria-hidden="true"></ha-icon>
                    <span>
                      ${t.setup_status_warmup
                        .replace("{observed}", obsStr)
                        .replace("{warmup}", warmStr)}
                    </span>
                  </span>
                `;
              } else {
                statusBadge = html`
                  <span class="kc-chip fg-tone-pill setup-pill badge-ok">
                    <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${t.setup_status_ok}</span>
                  </span>
                `;
              }

              const headingText = rep.growbox || t.setup_title;

              return html`
                <div class="setup-report">
                  <div class="setup-report-head">
                    <div class="setup-report-title">
                      <ha-icon icon="mdi:tune-variant" aria-hidden="true"></ha-icon>
                      <span>${headingText}</span>
                    </div>
                    <div class="setup-header-badges">
                      ${
                        i18nData.setup_stage_label
                          ? html`
                            <span
                              class="kc-chip setup-pill setup-stage-pill ${setupStageBadgeClass(rep.setup_stage)}"
                            >
                              <span class="setup-tier-dot" aria-hidden="true"></span>
                              <span>${i18nData.setup_stage_label}</span>
                            </span>
                          `
                          : nothing
                      }
                      ${statusBadge}
                    </div>
                  </div>

                  ${
                    recs.length > 0
                      ? html`
                        <div class="setup-callout setup-rec-box ${recTone}">
                          <div class="setup-callout-head">
                            <ha-icon icon=${recHeadIcon} aria-hidden="true"></ha-icon>
                            <span>${t.setup_rec_heading}</span>
                          </div>
                          <ul class="setup-rec-list">
                            ${recs.map((r) => {
                              const recId = `rec-${repIdx}-${r.code || ""}`;
                              const isHighlighted = highlightedRecId === recId;
                              return html`
                                <li
                                  class="setup-rec-item ${isHighlighted ? "is-highlighted" : ""}"
                                  id=${recId}
                                >
                                  <span
                                    class="kc-chip is-compact fg-tone-pill setup-prio-badge ${setupPriorityBadgeClass(r.priority)}"
                                  >
                                    ${r.priority || ""}
                                  </span>
                                  <div class="setup-rec-body">
                                    ${
                                      r.title
                                        ? html`<div class="setup-rec-title">${r.title}</div>`
                                        : nothing
                                    }
                                    ${
                                      r.reason
                                        ? html`<div class="setup-rec-reason">${r.reason}</div>`
                                        : nothing
                                    }
                                  </div>
                                </li>
                              `;
                            })}
                          </ul>
                        </div>
                      `
                      : nothing
                  }

                  ${
                    !rep.warmup_complete
                      ? html`
                        <div class="setup-callout setup-warmup-box">
                          <div class="setup-warmup-head">
                            <div class="setup-callout-head">
                              <ha-icon icon="mdi:progress-clock" aria-hidden="true"></ha-icon>
                              <span>${t.setup_warmup_title}</span>
                            </div>
                            <span class="setup-warmup-stat">
                              ${obsStr} / ${warmStr}${isGermanLang(lang) ? "\u00a0Std." : " h"} (${warmPct}${pct})
                            </span>
                          </div>
                          <div
                            class="setup-progress-track"
                            role="progressbar"
                            aria-label=${t.setup_warmup_title}
                            aria-valuenow=${warmPct}
                            aria-valuemin="0"
                            aria-valuemax="100"
                            aria-valuetext=${`${obsStr} / ${warmStr}${isGermanLang(lang) ? "\u00a0Std." : " h"} (${warmPct}${pct})`}
                          >
                            <div class="setup-progress-fill" style=${`width:${warmPct}%`}></div>
                          </div>
                          <div class="setup-callout-note">
                            ${t.setup_warmup_note
                              .replace("{observed}", obsStr)
                              .replaceAll("{warmup}", warmStr)}
                          </div>
                        </div>
                      `
                      : recs.length === 0
                        ? html`
                          <div class="setup-callout setup-ok-box">
                            <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                            <span class="setup-ok-text">
                              ${t.setup_all_good.replace("{observed}", obsIntStr)}
                            </span>
                          </div>
                        `
                        : nothing
                  }

                  <div class="table-wrap setup-table-wrap">
                    <table class="setup-table">
                      <thead>
                        <tr>
                          <th>${t.setup_col_importance}</th>
                          <th>${t.setup_col_subsystem}</th>
                          <th>${t.setup_col_tier}</th>
                          <th>${t.setup_col_details}</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${caps.map((c) => {
                          const isConfigured = Boolean(c.tier && c.tier !== "none");
                          const isNotNeeded = c.importance === "not_needed" && !isConfigured;
                          const isBottleneck =
                            c.advisor_status === "bottleneck" && Boolean(c.recommendation_code);
                          const isP0Bottleneck =
                            isBottleneck &&
                            recPriorityByCode.get(c.recommendation_code || "") === "P0";
                          const tierPrefix = c.tier_code ? `${c.tier_code} · ` : "";
                          const impLabel = c.importance_label || "—";

                          let rowStatus: TemplateResult | typeof nothing = nothing;
                          if (isBottleneck && c.recommendation_code) {
                            const targetId = `rec-${repIdx}-${c.recommendation_code}`;
                            rowStatus = html`
                              <button
                                type="button"
                                class="kc-chip is-compact setup-rec-link ${isP0Bottleneck ? "is-danger" : ""}"
                                data-scroll-rec=${targetId}
                                @click=${() => callbacks.onScrollToRecommendation(targetId)}
                              >
                                <ha-icon icon="mdi:arrow-up" aria-hidden="true"></ha-icon>
                                <span>${seeRecLabel}</span>
                              </button>
                            `;
                          } else if (c.advisor_status === "room_ok" && c.advisor_status_label) {
                            rowStatus = html`
                              <span class="setup-row-status setup-row-ok">
                                <ha-icon
                                  icon="mdi:check-circle-outline"
                                  aria-hidden="true"
                                ></ha-icon>
                                <span>${c.advisor_status_label}</span>
                              </span>
                            `;
                          } else if (c.advisor_status === "not_needed" && c.advisor_status_label) {
                            rowStatus = html`
                              <span class="setup-row-note">${c.advisor_status_label}</span>
                            `;
                          }

                          const hasDetails = Boolean(c.detail || rowStatus !== nothing);
                          const rowClasses = [
                            isBottleneck ? "setup-row-bottleneck" : "",
                            isP0Bottleneck ? "is-danger" : "",
                            isNotNeeded ? "setup-row-not-needed" : "",
                          ]
                            .filter(Boolean)
                            .join(" ");

                          return html`
                            <tr class=${rowClasses}>
                              <td class="setup-imp-cell ${setupImportanceClass(c.importance)}">
                                <span class="setup-imp-wrap">
                                  ${renderImportanceIcon(c.importance)}
                                  <span class="setup-imp-label">${impLabel}</span>
                                </span>
                              </td>
                              <td class="setup-sub-cell">
                                <strong class="setup-sub-name">
                                  ${c.label || c.subsystem || ""}
                                </strong>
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
                                        <span>${`${tierPrefix}${c.tier_label || c.tier || ""}`}</span>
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
                </div>
              `;
            })
      }

      <div class="tier-legend">
        <span class="tier-legend-title">${t.setup_legend_title}</span>
        ${tierLegendItems.map(
          (item) => html`
            <span class="tier-legend-item">
              <span
                class="setup-tier-dot ${setupTierBadgeClass(item.tier)}"
                aria-hidden="true"
              ></span>
              <span class="tier-legend-code">${item.code}</span>
              <span>${item.label}</span>
            </span>
          `,
        )}
      </div>

      ${
        t.setup_devices_hint_body
          ? html`
            <div class="tier-legend setup-devices-hint">
              <span class="tier-legend-title">${t.setup_devices_hint_title}</span>
              <span>${t.setup_devices_hint_body}</span>
            </div>
          `
          : nothing
      }

      ${(() => {
        const settingsMap = Array.isArray(loc.settings_map) ? loc.settings_map : [];
        if (settingsMap.length === 0) {
          return nothing;
        }
        const sourceLabels = t.setup_where_sources;
        const query = settingsFinderQuery || "";
        const hasQuery = query.length > 0;
        const activeSource = settingsFinderSource || null;
        const hasFilter = hasQuery || activeSource !== null;
        const presentSources = Array.from(new Set(settingsMap.map((item) => item.source)));
        const filtered = filterSettingsFinderItems(settingsMap, query, activeSource, sourceLabels);
        const title = t.setup_where_title;
        const intro = t.setup_where_intro;
        const placeholder = t.setup_where_search_placeholder;
        const clearLabel = t.setup_where_search_clear;
        const emptyMsg = t.setup_where_empty;
        const openHubLabel = t.setup_where_open_hub;
        const resetLabel = t.setup_where_reset;

        return html`
          <details class="fg-disclosure setup-where-box" ?open=${settingsFinderOpen}>
            <summary
              class="fg-disclosure-summary setup-where-summary"
              @click=${(ev: Event) => {
                ev.preventDefault();
                callbacks.onToggleSettingsFinder(!settingsFinderOpen);
              }}
            >
              <span class="fg-disclosure-head setup-where-head">
                <ha-icon
                  class="fg-disclosure-icon setup-where-icon"
                  icon="mdi:compass-outline"
                  aria-hidden="true"
                ></ha-icon>
                <span class="fg-disclosure-title setup-where-title">${title}</span>
                <span class="kc-chip is-compact setup-where-badge">${settingsMap.length}</span>
              </span>
              <ha-icon
                class="fg-disclosure-chevron setup-where-chevron"
                icon="mdi:chevron-down"
                aria-hidden="true"
              ></ha-icon>
            </summary>
            <div class="fg-disclosure-body setup-where-body">
              ${
                intro || callbacks.onOpenSettingsHub
                  ? html`
                    <div class="setup-where-intro-row">
                      ${intro ? html`<p class="setup-where-intro">${intro}</p>` : nothing}
                      ${
                        callbacks.onOpenSettingsHub
                          ? html`
                            <button
                              type="button"
                              class="kc-btn-secondary setup-where-hub-btn"
                              data-where-open-hub
                              @click=${() => callbacks.onOpenSettingsHub?.()}
                            >
                              <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
                              <span>${openHubLabel}</span>
                            </button>
                          `
                          : nothing
                      }
                    </div>
                  `
                  : nothing
              }
              ${renderSearchBox({
                id: "in-where-search",
                value: query,
                placeholder,
                clearLabel,
                rowClass: "setup-where-search-row",
                clearDataAttr: "where",
                countDataAttr: "where",
                countText: `${filtered.length} / ${settingsMap.length}`,
                onInput: callbacks.onSettingsQueryInput,
                onClear: callbacks.onClearSettingsQuery,
              })}
              ${
                presentSources.length > 1
                  ? html`
                    <div class="setup-where-filters" role="group" aria-label=${title}>
                      <button
                        type="button"
                        class="kc-chip is-filter setup-where-filter-chip ${activeSource === null ? "is-active" : ""}"
                        aria-pressed=${activeSource === null ? "true" : "false"}
                        data-where-source-filter="all"
                        @click=${() => callbacks.onSelectSettingsSource(null)}
                      >
                        ${t.glossary_cat_all}
                      </button>
                      ${presentSources.map((src) => {
                        const meta = settingsSourceMeta(src);
                        const label = sourceLabels?.[src] || meta.fallbackLabel;
                        const active = activeSource === src;
                        return html`
                          <button
                            type="button"
                            class="kc-chip is-filter setup-where-filter-chip ${meta.cls} ${active ? "is-active" : ""}"
                            aria-pressed=${active ? "true" : "false"}
                            data-where-source-filter=${src}
                            @click=${() => callbacks.onSelectSettingsSource(active ? null : src)}
                          >
                            <ha-icon icon=${meta.icon} aria-hidden="true"></ha-icon>
                            <span>${label}</span>
                          </button>
                        `;
                      })}
                    </div>
                  `
                  : nothing
              }

              ${
                filtered.length > 0
                  ? html`
                    <ul class="setup-where-list" data-where-results>
                      ${filtered.map((item) => {
                        const meta = settingsSourceMeta(item.source);
                        const srcLabel = sourceLabels?.[item.source] || meta.fallbackLabel;
                        return html`
                          <li class="setup-where-item" data-where-id=${item.id}>
                            <div class="setup-where-item-head">
                              <strong class="setup-where-topic">${item.topic}</strong>
                              <span class="kc-chip is-compact setup-where-source ${meta.cls}">
                                <ha-icon icon=${meta.icon} aria-hidden="true"></ha-icon>
                                <span>${srcLabel}</span>
                              </span>
                            </div>
                            <div class="setup-where-path">
                              <ha-icon
                                icon="mdi:subdirectory-arrow-right"
                                aria-hidden="true"
                              ></ha-icon>
                              <span>${item.path}</span>
                            </div>
                            <div class="setup-where-meta">
                              <span class="setup-where-examples">${item.examples}</span>
                              <span class="setup-where-effect">${item.effect}</span>
                            </div>
                          </li>
                        `;
                      })}
                    </ul>
                  `
                  : html`
                    <div class="kc-empty-state setup-where-empty">
                      <div class="setup-where-empty-msg">
                        <ha-icon icon="mdi:text-box-search-outline" aria-hidden="true"></ha-icon>
                        <span>${emptyMsg}</span>
                      </div>
                      ${
                        hasFilter
                          ? html`
                            <button
                              type="button"
                              class="kc-btn-secondary setup-where-reset-btn"
                              data-where-reset
                              @click=${() => {
                                callbacks.onSelectSettingsSource(null);
                                callbacks.onClearSettingsQuery();
                              }}
                            >
                              <ha-icon icon="mdi:filter-remove-outline" aria-hidden="true"></ha-icon>
                              <span>${resetLabel}</span>
                            </button>
                          `
                          : nothing
                      }
                    </div>
                  `
              }
            </div>
          </details>
        `;
      })()}

      <div class="result-footer setup-footer">
        ${
          isSafeHttpUrl(recipesUrl)
            ? renderExternalLink(recipesUrl, t.setup_recipes_link, {
                leadingIcon: "mdi:tools",
                className: "setup-ext-link",
                tailClass: "setup-link-tail",
                externalSuffix: t.external_link_suffix,
              })
            : nothing
        }
        ${(() => {
          const ch00Num = extractHandbookChapterNum(ch00File);
          if (callbacks.onOpenChapter && ch00Num) {
            return renderInternalChapterLink(ch00Num, t.setup_ch00_link, callbacks.onOpenChapter, {
              leadingIcon: "mdi:book-open-outline",
              className: "setup-ext-link",
              tailClass: "setup-link-tail",
            });
          }
          return renderExternalLink(docsUrl(ch00File), t.setup_ch00_link, {
            leadingIcon: "mdi:book-open-outline",
            className: "setup-ext-link",
            tailClass: "setup-link-tail",
            externalSuffix: t.external_link_suffix,
          });
        })()}
      </div>
    </div>
  `;
}
