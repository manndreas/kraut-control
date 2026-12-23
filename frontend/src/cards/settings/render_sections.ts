/**
 * Toolbar (tier switcher, search, filter chips), topic group, and unconfigured
 * module renderers for `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { SettingsCatalogPayload, SettingsGroupPayload, SettingsRowItem } from "../../types.ts";
import { countSettingsRows, groupRowsBySubBlock, type SettingsFilterMode } from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";
import { renderSettingsRow, type SettingsRowRenderContext } from "./render_controls.ts";

export interface RenderToolbarContext {
  data: SettingsCatalogPayload;
  allScopeRows: readonly SettingsRowItem[];
  shownCount: number;
  activeTier: string;
  query: string;
  filterMode: SettingsFilterMode;
  t: SettingsTranslate;
  onSelectTier: (tier: string) => void;
  onQueryChange: (query: string) => void;
  onClearSearch: () => void;
  onSelectFilter: (mode: SettingsFilterMode) => void;
}

function handleTierTabKeydown(
  ev: KeyboardEvent,
  tierIds: readonly string[],
  activeTier: string,
  onSelectTier: (tier: string) => void,
): void {
  if (ev.altKey || ev.ctrlKey || ev.metaKey || tierIds.length === 0) return;
  const idx = tierIds.indexOf(activeTier);
  const current = Math.max(idx, 0);
  let nextIdx = -1;
  if (ev.key === "ArrowRight") {
    nextIdx = (current + 1) % tierIds.length;
  } else if (ev.key === "ArrowLeft") {
    nextIdx = (current - 1 + tierIds.length) % tierIds.length;
  } else if (ev.key === "Home") {
    nextIdx = 0;
  } else if (ev.key === "End") {
    nextIdx = tierIds.length - 1;
  } else {
    return;
  }
  ev.preventDefault();
  const nextId = tierIds[nextIdx];
  onSelectTier(nextId);
  const tablist = ev.currentTarget as HTMLElement | null;
  const targetBtn = tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx];
  targetBtn?.focus();
}

export function renderSettingsToolbar(ctx: RenderToolbarContext): TemplateResult {
  const {
    data,
    allScopeRows,
    shownCount,
    activeTier,
    query,
    filterMode,
    t,
    onSelectTier,
    onQueryChange,
    onClearSearch,
    onSelectFilter,
  } = ctx;
  const counts = countSettingsRows(allScopeRows);
  const hasQuery = query.length > 0;
  const showTierBar =
    data.scope === "all" && Boolean(data.global_group) && data.growboxes.length >= 1;
  const tierIds = showTierBar ? ["all", "global", ...data.growboxes.map((b) => b.entry_id)] : [];
  const globalModCount = data.global_group?.modified_count ?? 0;

  return html`
    <div class="sh-toolbar">
      ${
        showTierBar
          ? html`
              <div
                class="sh-tier-bar"
                role="tablist"
                aria-label=${t("growbox_switcher_label")}
                @keydown=${(ev: KeyboardEvent) =>
                  handleTierTabKeydown(ev, tierIds, activeTier, onSelectTier)}
              >
                <button
                  type="button"
                  id="sh-tier-tab-all"
                  role="tab"
                  tabindex=${activeTier === "all" ? "0" : "-1"}
                  aria-selected=${activeTier === "all" ? "true" : "false"}
                  aria-controls="sh-tier-panel"
                  class="kc-btn-secondary sh-tier-btn ${activeTier === "all" ? "is-active" : ""}"
                  data-tier-tab="all"
                  @click=${() => onSelectTier("all")}
                >
                  <ha-icon icon="mdi:view-grid-outline" aria-hidden="true"></ha-icon>
                  <span class="sh-tier-name">${t("scope_all")}</span>
                </button>
                <button
                  type="button"
                  id="sh-tier-tab-global"
                  role="tab"
                  tabindex=${activeTier === "global" ? "0" : "-1"}
                  aria-selected=${activeTier === "global" ? "true" : "false"}
                  aria-controls="sh-tier-panel"
                  aria-label=${
                    globalModCount > 0
                      ? t("tier_modified_aria", { name: t("scope_global"), count: globalModCount })
                      : nothing
                  }
                  class="kc-btn-secondary sh-tier-btn ${activeTier === "global" ? "is-active" : ""}"
                  data-tier-tab="global"
                  @click=${() => onSelectTier("global")}
                >
                  <ha-icon icon="mdi:earth" aria-hidden="true"></ha-icon>
                  <span class="sh-tier-name">${t("scope_global")}</span>
                  ${
                    globalModCount > 0
                      ? html`<span class="kc-chip is-compact sh-tier-count" aria-hidden="true">${globalModCount}</span>`
                      : nothing
                  }
                </button>
                ${data.growboxes.map(
                  (box) => html`
                    <button
                      type="button"
                      id=${`sh-tier-tab-${box.entry_id}`}
                      role="tab"
                      tabindex=${activeTier === box.entry_id ? "0" : "-1"}
                      aria-selected=${activeTier === box.entry_id ? "true" : "false"}
                      aria-controls="sh-tier-panel"
                      aria-label=${
                        box.modified_count > 0
                          ? t("tier_modified_aria", { name: box.name, count: box.modified_count })
                          : nothing
                      }
                      class="kc-btn-secondary sh-tier-btn ${activeTier === box.entry_id ? "is-active" : ""}"
                      data-tier-tab=${box.entry_id}
                      @click=${() => onSelectTier(box.entry_id)}
                    >
                      <ha-icon icon="mdi:greenhouse" aria-hidden="true"></ha-icon>
                      <span class="sh-tier-name">${box.name}</span>
                      ${
                        box.modified_count > 0
                          ? html`<span class="kc-chip is-compact sh-tier-count" aria-hidden="true">${box.modified_count}</span>`
                          : nothing
                      }
                    </button>
                  `,
                )}
              </div>
            `
          : nothing
      }

      <div class="sh-search-row">
        <div class="sh-search-wrap">
          <ha-icon class="sh-search-icon" icon="mdi:magnify" aria-hidden="true"></ha-icon>
          <input
            type="search"
            class="kc-input sh-search-input ${hasQuery ? "has-clear" : ""}"
            placeholder=${t("search_placeholder")}
            aria-label=${t("search_placeholder")}
            data-settings-search
            .value=${query}
            @input=${(ev: Event) => onQueryChange((ev.target as HTMLInputElement).value)}
          />
          ${
            hasQuery
              ? html`
                  <button
                    type="button"
                    class="sh-search-clear"
                    data-search-clear
                    aria-label=${t("search_clear")}
                    title=${t("search_clear")}
                    @click=${onClearSearch}
                  >
                    <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                  </button>
                `
              : nothing
          }
        </div>
        <span class="sh-count-pill" role="status" aria-live="polite" data-match-count>
          ${t("search_results", { shown: shownCount, total: counts.total })}
        </span>
      </div>

      <div class="sh-filter-bar">
        ${(
          [
            ["all", t("filter_all")],
            ["modified", t("filter_modified", { count: counts.modified })],
            ["live", t("filter_live", { count: counts.live })],
            ["expert", t("filter_expert", { count: counts.expert })],
          ] as const
        ).map(
          ([mode, label]) => html`
            <button
              type="button"
              class="kc-chip is-filter sh-filter-chip ${filterMode === mode ? "is-active" : ""}"
              data-filter-chip=${mode}
              aria-pressed=${filterMode === mode ? "true" : "false"}
              @click=${() => onSelectFilter(mode)}
            >
              ${label}
            </button>
          `,
        )}
      </div>
    </div>
  `;
}

export function renderSettingsGroup(
  group: SettingsGroupPayload,
  rows: readonly SettingsRowItem[],
  rowCtx: SettingsRowRenderContext,
  breadcrumb?: string,
): TemplateResult {
  const blocks = groupRowsBySubBlock(rows);
  return html`
    <section class="sh-group" data-group-key=${group.key}>
      <div class="sh-group-head">
        <div class="sh-group-title-wrap">
          <ha-icon icon=${group.icon} aria-hidden="true"></ha-icon>
          <div>
            ${breadcrumb ? html`<div class="sh-group-breadcrumb">${breadcrumb}</div>` : nothing}
            <div class="sh-group-title">${group.title}</div>
          </div>
        </div>
      </div>
      <div class="kc-divider-list">
        ${blocks.map(
          (blk) => html`
            ${
              blk.label
                ? html`
                    <div class="sh-subblock-head" data-subblock=${blk.id || ""}>
                      <ha-icon icon="mdi:puzzle-outline" aria-hidden="true"></ha-icon>
                      <span>${blk.label}</span>
                    </div>
                  `
                : nothing
            }
            ${blk.rows.map((row) => renderSettingsRow(rowCtx, row))}
          `,
        )}
      </div>
    </section>
  `;
}

export function renderUnconfiguredGroups(
  groups: readonly SettingsGroupPayload[],
  t: SettingsTranslate,
  onDeepLinkClick: (ev: MouseEvent, path: string) => void,
): TemplateResult | typeof nothing {
  if (groups.length === 0) return nothing;
  return html`
    <details class="sh-unconfigured" data-unconfigured-modules>
      <summary class="sh-unconfigured-summary">
        <span class="sh-unconfigured-head">
          <ha-icon icon="mdi:plus-circle-outline" aria-hidden="true"></ha-icon>
          <span>${t("unconfigured_heading", { count: groups.length })}</span>
        </span>
        <ha-icon class="sh-unconfigured-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
      </summary>
      <ul class="sh-unconfigured-list">
        ${groups.map(
          (grp) => html`
            <li class="sh-unconfigured-item" data-unconfigured-group=${grp.key}>
              <div class="sh-unconfigured-info">
                <span class="sh-unconfigured-title">
                  <ha-icon icon=${grp.icon} aria-hidden="true"></ha-icon>
                  <span>${grp.title}</span>
                </span>
                ${grp.add_hint ? html`<span class="sh-unconfigured-hint">${grp.add_hint}</span>` : nothing}
              </div>
              <a
                class="sh-link-btn"
                href=${grp.deep_link}
                @click=${(ev: MouseEvent) => onDeepLinkClick(ev, grp.deep_link)}
              >
                <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                <span>${t("add_in_integration")}</span>
              </a>
            </li>
          `,
        )}
      </ul>
    </details>
  `;
}
