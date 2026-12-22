/**
 * Lit template renderer for the 2-axis My Setup & Hardware Advisor tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import type {
  FieldGuideLocale,
  SettingsFinderItem,
  SettingsFinderSource,
  SetupAdvisorReport,
  SetupCapabilityItem,
  SetupRecommendationItem,
} from "../../../types.ts";
import { fmtNum } from "../physics.ts";
import { matchesSearchTokens } from "../search.ts";

export { SETUP_TAB_STYLES as TAB_STYLES } from "./styles_setup.ts";

export interface SetupTabCallbacks {
  onScrollToRecommendation: (elementId: string) => void;
  onToggleSettingsFinder?: (open: boolean) => void;
  onSettingsQueryInput?: (value: string) => void;
  onClearSettingsQuery?: () => void;
  onOpenSettingsHub?: () => void;
}

export interface SetupTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  reports: readonly SetupAdvisorReport[];
  activeTentName?: string | null;
  highlightedRecId?: string | null;
  settingsFinderOpen?: boolean;
  settingsFinderQuery?: string;
  recipesUrl: string;
  docsUrl: (file: string) => string;
  callbacks: SetupTabCallbacks;
}

export function setupTierBadgeClass(tier: string | undefined): string {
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

export function setupImportanceClass(importance: string | undefined): string {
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
 * Strip legacy leading Unicode symbols (`★`, `●`, `◐`, `○`, `—`) so labels
 * render cleanly beside uniform MDI icons.
 */
export function cleanImportanceLabel(raw: string | undefined): string {
  return (
    String(raw || "—")
      .replace(/^[★●◐○—–-]\s*/u, "")
      .trim() || "—"
  );
}

/**
 * Strip legacy trailing checkmarks or directional arrows (`✓`, `✔`, `↓`, `↑`)
 * when paired with native MDI `<ha-icon>` indicators in the card UI.
 */
export function cleanStatusLabel(raw: string | undefined): string {
  return String(raw || "")
    .replace(/\s*[✓✔↓↑]+\s*$/u, "")
    .trim();
}

/**
 * Scope multi-tent setup reports to the selected header tent when matched,
 * falling back cleanly to all reports for single-tent or standalone configs.
 */
export function resolveVisibleSetupReports(
  reports: readonly SetupAdvisorReport[],
  activeTentName: string | null | undefined,
): readonly SetupAdvisorReport[] {
  if (!activeTentName || reports.length <= 1) {
    return reports;
  }
  const needle = activeTentName.trim().toLowerCase();
  if (!needle) {
    return reports;
  }
  const match = reports.find(
    (rep) =>
      String(rep.growbox || "")
        .trim()
        .toLowerCase() === needle,
  );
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

/**
 * Wrap-safe external link binding the final word and `mdi:open-in-new` icon
 * together so 2-line wraps on narrow screens never orphan the trailing icon.
 */
function renderExternalLink(href: string, icon: string, label: string): TemplateResult {
  const trimmed = label.trim();
  const splitIdx = trimmed.lastIndexOf(" ");
  const head = splitIdx > 0 ? `${trimmed.slice(0, splitIdx)} ` : "";
  const tail = splitIdx > 0 ? trimmed.slice(splitIdx + 1) : trimmed;
  return html`
    <a class="setup-ext-link" href=${href} target="_blank" rel="noopener noreferrer">
      <ha-icon class="setup-link-icon" icon=${icon} aria-hidden="true"></ha-icon>
      ${head}<span class="setup-link-tail">${tail}<ha-icon class="setup-ext-icon" icon="mdi:open-in-new" aria-hidden="true"></ha-icon></span>
    </a>
  `;
}

function settingsSourceMeta(source: SettingsFinderSource): {
  cls: string;
  icon: string;
  fallbackLabel: string;
} {
  if (source === "live_control") {
    return { cls: "src-live", icon: "mdi:tune-variant", fallbackLabel: "Live control" };
  }
  if (source === "options") {
    return { cls: "src-options", icon: "mdi:cog-outline", fallbackLabel: "Options" };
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

export function filterSettingsFinderItems(
  items: readonly SettingsFinderItem[],
  query: string,
  sourceLabels: Partial<Record<SettingsFinderSource, string>> | undefined,
): SettingsFinderItem[] {
  if (!query.trim()) {
    return [...items];
  }
  return items.filter((item) => {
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
  activeTentName,
  highlightedRecId,
  settingsFinderOpen = false,
  settingsFinderQuery = "",
  recipesUrl,
  docsUrl,
  callbacks,
}: SetupTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const allReports = Array.isArray(reports) ? reports : [];
  const list = resolveVisibleSetupReports(allReports, activeTentName);
  const ch00File =
    (Array.isArray(loc.chapters) && loc.chapters[0]?.file) || "00-planning-and-setup-basics.md";

  const tierLabels = t.setup_tiers || {};
  const tierLegendItems = [
    { code: "T0", tier: "none", label: tierLabels.none || "Not configured" },
    { code: "T1", tier: "passive", label: tierLabels.passive || "Monitor only" },
    { code: "T2", tier: "on_off", label: tierLabels.on_off || "On / Off" },
    { code: "T3", tier: "stepped", label: tierLabels.stepped || "Stepped" },
    { code: "T4", tier: "variable", label: tierLabels.variable || "Variable / Loop" },
  ];
  const seeRecLabel = cleanStatusLabel(t.setup_row_see_rec) || "See recommendation";

  return html`
    <div class="section-block setup-workspace">
      ${
        list.length === 0
          ? html`
            <div class="kc-empty-state">
              <ha-icon icon="mdi:wrench-outline" aria-hidden="true"></ha-icon>
              <span>${t.setup_empty || "No setup analysis available yet."}</span>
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
                  recs.length === 1 && t.setup_status_rec_one
                    ? t.setup_status_rec_one
                    : t.setup_status_recs.replace("{count}", String(recs.length));
                statusBadge = html`
                  <span class="setup-pill ${hasP0 ? "badge-danger" : "badge-warn"}">
                    <ha-icon
                      icon=${hasP0 ? "mdi:alert-circle-outline" : "mdi:alert-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                    <span>${recsText}</span>
                  </span>
                `;
              } else if (!rep.warmup_complete) {
                statusBadge = html`
                  <span class="setup-pill badge-soft">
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
                  <span class="setup-pill badge-ok">
                    <ha-icon icon="mdi:check-circle-outline" aria-hidden="true"></ha-icon>
                    <span>${cleanStatusLabel(t.setup_status_ok) || "Optimal"}</span>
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
                              class="setup-pill setup-stage-pill ${setupStageBadgeClass(rep.setup_stage)}"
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
                                    class="setup-prio-badge ${setupPriorityBadgeClass(r.priority)}"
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
                              <span>${t.setup_warmup_title || t.setup_status_warmup}</span>
                            </div>
                            <span class="setup-warmup-stat">
                              ${obsStr} / ${warmStr} h (${warmPct}%)
                            </span>
                          </div>
                          <div
                            class="setup-progress-track"
                            role="progressbar"
                            aria-valuenow=${warmPct}
                            aria-valuemin="0"
                            aria-valuemax="100"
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
                              ${cleanStatusLabel(t.setup_all_good.replace("{observed}", obsIntStr))}
                            </span>
                          </div>
                        `
                        : nothing
                  }

                  <div class="table-wrap setup-table-wrap">
                    <table class="setup-table">
                      <thead>
                        <tr>
                          <th>${t.setup_col_importance || "Importance"}</th>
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
                          const impLabel = cleanImportanceLabel(c.importance_label);

                          let rowStatus: TemplateResult | typeof nothing = nothing;
                          if (isBottleneck && c.recommendation_code) {
                            const targetId = `rec-${repIdx}-${c.recommendation_code}`;
                            rowStatus = html`
                              <button
                                type="button"
                                class="setup-rec-link ${isP0Bottleneck ? "is-danger" : ""}"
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
                                <span>${cleanStatusLabel(c.advisor_status_label)}</span>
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
                            !isConfigured && !isBottleneck ? "setup-row-muted" : "",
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
                                      <span class="setup-tier-badge badge-tier-0 is-not-needed">
                                        <span>${impLabel}</span>
                                      </span>
                                    `
                                    : html`
                                      <span
                                        class="setup-tier-badge ${setupTierBadgeClass(c.tier)}"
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

      <div class="tier-legend" aria-label=${t.setup_legend_title || "Control tiers"}>
        <span class="tier-legend-title">${t.setup_legend_title || "Control tiers:"}</span>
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
              <span class="tier-legend-title">${t.setup_devices_hint_title || ""}</span>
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
        const filtered = filterSettingsFinderItems(settingsMap, query, sourceLabels);
        const title = t.setup_where_title || "Where is each setting?";
        const intro = t.setup_where_intro || "";
        const placeholder = t.setup_where_search_placeholder || "Search settings…";
        const clearLabel = t.setup_where_search_clear || "Clear search";
        const emptyMsg = t.setup_where_empty || "No matching settings found.";
        const openHubLabel = t.setup_where_open_hub || "Open Settings Hub";
        const resetLabel = t.setup_where_reset || "Reset search";

        return html`
          <details class="setup-where-box" ?open=${settingsFinderOpen}>
            <summary
              class="setup-where-summary"
              @click=${(ev: Event) => {
                if (!callbacks.onToggleSettingsFinder) return;
                ev.preventDefault();
                callbacks.onToggleSettingsFinder(!settingsFinderOpen);
              }}
            >
              <span class="setup-where-head">
                <ha-icon
                  class="setup-where-icon"
                  icon="mdi:compass-outline"
                  aria-hidden="true"
                ></ha-icon>
                <span class="setup-where-title">${title}</span>
                <span class="setup-where-badge">${settingsMap.length}</span>
              </span>
              <ha-icon
                class="setup-where-chevron"
                icon="mdi:chevron-down"
                aria-hidden="true"
              ></ha-icon>
            </summary>
            <div class="setup-where-body">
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
              <div class="setup-where-search-row">
                <div class="setup-where-search-wrap">
                  <ha-icon
                    class="setup-where-search-icon"
                    icon="mdi:magnify"
                    aria-hidden="true"
                  ></ha-icon>
                  <input
                    id="in-where-search"
                    type="search"
                    class="kc-input setup-where-input ${hasQuery ? "has-clear" : ""}"
                    placeholder=${placeholder}
                    aria-label=${placeholder}
                    .value=${query}
                    @input=${(ev: Event) =>
                      callbacks.onSettingsQueryInput?.((ev.target as HTMLInputElement).value)}
                  />
                  ${
                    hasQuery
                      ? html`
                        <button
                          type="button"
                          class="setup-where-clear"
                          data-where-clear
                          aria-label=${clearLabel}
                          title=${clearLabel}
                          @click=${() => callbacks.onClearSettingsQuery?.()}
                        >
                          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                        </button>
                      `
                      : nothing
                  }
                </div>
                <span class="setup-where-count" data-where-count>
                  ${filtered.length} / ${settingsMap.length}
                </span>
              </div>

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
                              <span class="setup-where-source ${meta.cls}">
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
                        hasQuery
                          ? html`
                            <button
                              type="button"
                              class="kc-btn-secondary setup-where-reset-btn"
                              data-where-reset
                              @click=${() => callbacks.onClearSettingsQuery?.()}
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
          /^https?:\/\//i.test(recipesUrl)
            ? renderExternalLink(recipesUrl, "mdi:tools", t.setup_recipes_link)
            : nothing
        }
        ${renderExternalLink(docsUrl(ch00File), "mdi:book-open-outline", t.setup_ch00_link)}
      </div>
    </div>
  `;
}
