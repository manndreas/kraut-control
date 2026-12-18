/**
 * Lit template renderer for the 2-axis My Setup & Hardware Advisor tab.
 */

import { html, nothing, svg, type TemplateResult } from "lit";

import type {
  FieldGuideLocale,
  SetupAdvisorReport,
  SetupCapabilityItem,
  SetupRecommendationItem,
} from "../../types.ts";
import { fmtNum } from "../physics.ts";

export interface SetupTabCallbacks {
  onScrollToRecommendation: (elementId: string) => void;
}

export interface SetupTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  reports: readonly SetupAdvisorReport[];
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
 * render cleanly beside our uniform 14x14 inline SVG icons.
 */
export function cleanImportanceLabel(raw: string | undefined): string {
  return (
    String(raw || "—")
      .replace(/^[★●◐○—–-]\s*/u, "")
      .trim() || "—"
  );
}

function renderImportanceIcon(importance: string | undefined): TemplateResult {
  if (importance === "core") {
    return html`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="core"
      >
        ${svg`<path d="M8 1.6l1.9 3.85 4.25.62-3.08 3 .73 4.23L8 11.3l-3.8 2 .73-4.23-3.08-3 4.25-.62z" fill="currentColor" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" />`}
      </svg>
    `;
  }
  if (importance === "high") {
    return html`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="high"
      >
        ${svg`<circle cx="8" cy="8" r="5" fill="currentColor" stroke="currentColor" stroke-width="1.8" />`}
      </svg>
    `;
  }
  if (importance === "situational") {
    return html`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="situational"
      >
        ${svg`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" /><path d="M8 3a5 5 0 0 0 0 10z" fill="currentColor" />`}
      </svg>
    `;
  }
  if (importance === "not_needed") {
    return html`
      <svg
        class="imp-icon"
        width="14"
        height="14"
        viewBox="0 0 16 16"
        aria-hidden="true"
        data-imp-icon="not_needed"
      >
        ${svg`<line x1="3.5" y1="8" x2="12.5" y2="8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />`}
      </svg>
    `;
  }
  return html`
    <svg
      class="imp-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      aria-hidden="true"
      data-imp-icon="optional"
    >
      ${svg`<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.8" />`}
    </svg>
  `;
}

export function renderSetupTab({
  loc,
  lang,
  reports,
  recipesUrl,
  docsUrl,
  callbacks,
}: SetupTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const list = Array.isArray(reports) ? reports : [];
  const multi = list.length > 1;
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

  return html`
    <div class="section-block">
      ${multi ? html`<div class="panel-title">${t.setup_title}</div>` : nothing}
      <div class="tier-legend" aria-label=${t.setup_legend_title || "Control tiers"}>
        <span class="tier-legend-title">
          ${t.setup_legend_title || "Control tiers:"}
        </span>
        ${tierLegendItems.map(
          (item) => html`
            <span class="tier-legend-item">
              <span class="badge ${setupTierBadgeClass(item.tier)}">${item.code}</span>
              ${item.label}
            </span>
          `,
        )}
      </div>

      ${list.map((rep, repIdx) => {
        const i18nData = rep.i18n?.[lang] || rep.i18n?.en || rep;
        const caps: readonly SetupCapabilityItem[] = Array.isArray(i18nData.capabilities)
          ? i18nData.capabilities
          : [];
        const recs: readonly SetupRecommendationItem[] = Array.isArray(i18nData.recommendations)
          ? i18nData.recommendations
          : [];
        const obsStr = fmtNum(Number(rep.observed_hours || 0), sep, 1);
        const obsIntStr = fmtNum(Number(rep.observed_hours || 0), sep, 0);
        const warmStr = fmtNum(Number(rep.warmup_hours || 72), sep, 0);

        let statusBadge: TemplateResult;
        if (recs.length > 0) {
          statusBadge = html`<span class="badge badge-warn">
            ${t.setup_status_recs.replace("{count}", String(recs.length))}
          </span>`;
        } else if (!rep.warmup_complete) {
          statusBadge = html`<span class="badge badge-soft">
            ${t.setup_status_warmup.replace("{observed}", obsStr).replace("{warmup}", warmStr)}
          </span>`;
        } else {
          statusBadge = html`<span class="badge badge-ok">${t.setup_status_ok}</span>`;
        }

        const headingText = multi ? rep.growbox : t.setup_title;

        return html`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${headingText}</div>
              <div class="setup-header-badges">
                ${
                  i18nData.setup_stage_label
                    ? html`<span class="badge ${setupStageBadgeClass(rep.setup_stage)}">
                      ${i18nData.setup_stage_label}
                    </span>`
                    : nothing
                }
                ${statusBadge}
              </div>
            </div>

            <div class="table-wrap">
              <table>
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
                    const tierPrefix = c.tier_code ? `${c.tier_code} · ` : "";
                    const impLabel = cleanImportanceLabel(c.importance_label);

                    let rowStatus: TemplateResult | typeof nothing = nothing;
                    if (c.advisor_status === "bottleneck" && c.recommendation_code) {
                      const targetId = `rec-${repIdx}-${c.recommendation_code}`;
                      rowStatus = html`<button
                        type="button"
                        class="setup-rec-link"
                        data-scroll-rec=${targetId}
                        @click=${() => callbacks.onScrollToRecommendation(targetId)}
                      >
                        ${t.setup_row_see_rec || "See recommendation ↓"}
                      </button>`;
                    } else if (c.advisor_status === "room_ok" && c.advisor_status_label) {
                      rowStatus = html`<span class="setup-row-status setup-row-ok">
                        ${c.advisor_status_label}
                      </span>`;
                    } else if (c.advisor_status === "not_needed" && c.advisor_status_label) {
                      rowStatus = html`<span class="hint">
                        ${c.advisor_status_label}
                      </span>`;
                    }

                    return html`
                      <tr class=${isConfigured ? "" : "setup-row-muted"}>
                        <td class="setup-imp-cell ${setupImportanceClass(c.importance)}">
                          <span class="setup-imp-wrap">
                            ${renderImportanceIcon(c.importance)}
                            <span>${impLabel}</span>
                          </span>
                        </td>
                        <td><strong>${c.label || c.subsystem || ""}</strong></td>
                        <td>
                          ${
                            isNotNeeded
                              ? html`<span class="badge badge-tier-0">
                                ${impLabel}
                              </span>`
                              : html`<span class="badge ${setupTierBadgeClass(c.tier)}">
                                ${`${tierPrefix}${c.tier_label || c.tier || ""}`}
                              </span>`
                          }
                        </td>
                        <td class="setup-detail-cell">
                          ${
                            c.detail || rowStatus !== nothing
                              ? html`${c.detail || ""}${rowStatus}`
                              : html`<span class="hint">—</span>`
                          }
                        </td>
                      </tr>
                    `;
                  })}
                </tbody>
              </table>
            </div>

            ${
              recs.length > 0
                ? html`
                  <div class="panel-card" style="margin-top: 12px;">
                    <div class="panel-title">${t.setup_rec_heading}</div>
                    <ul class="setup-rec-list">
                      ${recs.map(
                        (r) => html`
                          <li
                            class="setup-rec-item"
                            id=${`rec-${repIdx}-${r.code || ""}`}
                          >
                            <span class="badge ${setupPriorityBadgeClass(r.priority)}">
                              ${r.priority || ""}
                            </span>
                            <div>
                              <strong>${r.title || ""}:</strong>
                              <span>${r.reason || ""}</span>
                            </div>
                          </li>
                        `,
                      )}
                    </ul>
                  </div>
                `
                : nothing
            }

            ${
              !rep.warmup_complete
                ? html`
                  <div class="checklist-box">
                    <span class="hint">
                      ${t.setup_warmup_note
                        .replace("{observed}", obsStr)
                        .replaceAll("{warmup}", warmStr)}
                    </span>
                  </div>
                `
                : recs.length === 0
                  ? html`
                    <div class="checklist-box">
                      <span class="badge badge-ok">
                        ${t.setup_all_good.replace("{observed}", obsIntStr)}
                      </span>
                    </div>
                  `
                  : nothing
            }
          </div>
        `;
      })}

      <div class="result-footer">
        ${
          /^https?:\/\//i.test(recipesUrl)
            ? html`<a
              class="link-btn"
              href=${recipesUrl}
              target="_blank"
              rel="noopener noreferrer"
              >${t.setup_recipes_link} ↗</a
            >`
            : nothing
        }
        <a
          class="link-btn"
          href=${docsUrl(ch00File)}
          target="_blank"
          rel="noopener noreferrer"
          >${t.setup_ch00_link} ↗</a
        >
      </div>
    </div>
  `;
}
