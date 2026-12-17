/**
 * Lit template renderer for the 2-axis My Setup & Hardware Advisor tab.
 */

import { html, nothing, type TemplateResult } from "lit";

import type {
  FieldGuideLocale,
  ReportDownloadUiState,
  ReportFormat,
  ReportRunSelection,
  SetupAdvisorReport,
  SetupCapabilityItem,
  SetupRecommendationItem,
} from "../../types.ts";
import { fmtNum } from "../physics.ts";

export interface SetupTabCallbacks {
  onScrollToRecommendation: (elementId: string) => void;
  onChangeReportScope: (entityId: string, scope: ReportRunSelection) => void;
  onDownloadReport: (
    entityId: string,
    growboxName: string,
    format: ReportFormat,
  ) => void;
}

export interface SetupTabArgs {
  loc: FieldGuideLocale;
  lang: string;
  reports: readonly SetupAdvisorReport[];
  recipesUrl: string;
  docsUrl: (file: string) => string;
  reportStateByEntity: Record<string, ReportDownloadUiState>;
  callbacks: SetupTabCallbacks;
}

function setupTierBadgeClass(tier: string | undefined): string {
  if (tier === "variable") return "badge-ok";
  if (tier === "stepped" || tier === "on_off") return "badge-info";
  if (tier === "passive") return "badge-accent";
  return "badge-soft";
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
  if (stage === "full") return "badge-ok";
  if (stage === "precision") return "badge-info";
  if (stage === "starter") return "badge-accent";
  return "badge-soft";
}

export function renderSetupTab({
  loc,
  lang,
  reports,
  recipesUrl,
  docsUrl,
  reportStateByEntity,
  callbacks,
}: SetupTabArgs): TemplateResult {
  const t = loc.ui;
  const sep = loc.decimal_sep || ".";
  const list = Array.isArray(reports) ? reports : [];
  const multi = list.length > 1;
  const ch00File =
    (Array.isArray(loc.chapters) && loc.chapters[0]?.file) ||
    "00-planning-and-setup-basics.md";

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
        const caps: readonly SetupCapabilityItem[] = Array.isArray(
          i18nData.capabilities,
        )
          ? i18nData.capabilities
          : [];
        const recs: readonly SetupRecommendationItem[] = Array.isArray(
          i18nData.recommendations,
        )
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
            ${t.setup_status_warmup
              .replace("{observed}", obsStr)
              .replace("{warmup}", warmStr)}
          </span>`;
        } else {
          statusBadge = html`<span class="badge badge-ok">${t.setup_status_ok}</span>`;
        }

        const headingText = multi ? rep.growbox : t.setup_title;
        const entityId = rep.status_entity_id || "";
        const dlState: ReportDownloadUiState = (entityId &&
          reportStateByEntity[entityId]) || {
          scope: "current",
          busy: false,
          statusText: "",
          statusKind: "",
        };

        return html`
          <div class="setup-report">
            <div class="targets-bar">
              <div class="panel-title" style="margin-bottom: 0;">${headingText}</div>
              <div class="setup-header-badges">
                ${i18nData.setup_stage_label
                  ? html`<span class="badge ${setupStageBadgeClass(rep.setup_stage)}">
                      ${i18nData.setup_stage_label}
                    </span>`
                  : nothing}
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
                    const isNotNeeded =
                      c.importance === "not_needed" && !isConfigured;
                    const tierPrefix = c.tier_code ? `${c.tier_code} · ` : "";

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
                    } else if (
                      c.advisor_status === "room_ok" &&
                      c.advisor_status_label
                    ) {
                      rowStatus = html`<span class="setup-row-status setup-row-ok">
                        ${c.advisor_status_label}
                      </span>`;
                    } else if (
                      c.advisor_status === "not_needed" &&
                      c.advisor_status_label
                    ) {
                      rowStatus = html`<span class="hint">
                        ${c.advisor_status_label}
                      </span>`;
                    }

                    return html`
                      <tr class=${isConfigured ? "" : "setup-row-muted"}>
                        <td class="setup-imp-cell ${setupImportanceClass(c.importance)}">
                          ${c.importance_label || "—"}
                        </td>
                        <td><strong>${c.label || c.subsystem || ""}</strong></td>
                        <td>
                          ${isNotNeeded
                            ? html`<span class="badge badge-soft">
                                ${c.importance_label || "—"}
                              </span>`
                            : html`<span class="badge ${setupTierBadgeClass(c.tier)}">
                                ${`${tierPrefix}${c.tier_label || c.tier || ""}`}
                              </span>`}
                        </td>
                        <td class="setup-detail-cell">
                          ${c.detail || rowStatus !== nothing
                            ? html`${c.detail || ""}${rowStatus}`
                            : html`<span class="hint">—</span>`}
                        </td>
                      </tr>
                    `;
                  })}
                </tbody>
              </table>
            </div>

            ${recs.length > 0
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
              : nothing}

            ${!rep.warmup_complete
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
                : nothing}

            ${entityId
              ? html`
                  <div class="setup-download-bar">
                    <div class="panel-title" style="margin-bottom: 8px;">
                      ⬇ ${t.setup_report_title || "Download grow report"}
                    </div>
                    <div class="setup-download-controls">
                      <select
                        class="setup-download-select kc-select"
                        data-setup-report-scope=${entityId}
                        aria-label=${t.setup_report_scope_label || "Run scope"}
                        ?disabled=${dlState.busy}
                        .value=${dlState.scope}
                        @change=${(ev: Event) => {
                          const sel = ev.target as HTMLSelectElement | null;
                          const val = sel?.value;
                          if (
                            val === "current" ||
                            val === "latest" ||
                            val === "all"
                          ) {
                            callbacks.onChangeReportScope(entityId, val);
                          }
                        }}
                      >
                        <option
                          value="current"
                          ?selected=${dlState.scope === "current"}
                        >
                          ${t.setup_report_scope_current || "Current run (interim)"}
                        </option>
                        <option
                          value="latest"
                          ?selected=${dlState.scope === "latest"}
                        >
                          ${t.setup_report_scope_latest || "Latest finished"}
                        </option>
                        <option value="all" ?selected=${dlState.scope === "all"}>
                          ${t.setup_report_scope_all || "All runs"}
                        </option>
                      </select>
                      ${(["markdown", "json", "csv"] as const).map((fmt) => {
                        const btnLabel =
                          fmt === "markdown"
                            ? "Markdown"
                            : fmt === "json"
                              ? "JSON"
                              : "CSV";
                        return html`
                          <button
                            type="button"
                            class="mini-btn"
                            data-setup-report-format=${fmt}
                            data-setup-report-entity=${entityId}
                            data-setup-report-name=${rep.growbox}
                            ?disabled=${dlState.busy}
                            @click=${() =>
                              callbacks.onDownloadReport(
                                entityId,
                                rep.growbox,
                                fmt,
                              )}
                          >
                            ⬇ ${btnLabel}
                          </button>
                        `;
                      })}
                    </div>
                    ${dlState.statusText
                      ? html`<div
                          class="setup-download-status ${dlState.statusKind}"
                          role="status"
                        >
                          ${dlState.statusText}
                        </div>`
                      : nothing}
                  </div>
                `
              : nothing}
          </div>
        `;
      })}

      <div class="result-footer">
        ${/^https?:\/\//i.test(recipesUrl)
          ? html`<a
              class="link-btn"
              href=${recipesUrl}
              target="_blank"
              rel="noopener noreferrer"
              >${t.setup_recipes_link} ↗</a
            >`
          : nothing}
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
