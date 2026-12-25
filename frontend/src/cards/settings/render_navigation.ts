/**
 * Header, scope switcher, global search + expert toggle bar, Tier-1 Active Limits
 * banner, desktop vertical category rail, and mobile category switcher for
 * `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { SettingsGroupPayload, SettingsGrowboxPayload } from "../../types.ts";
import { handleRovingTabKeydown } from "../shared.ts";
import {
  type ActiveLimitJumpItem,
  findSharedLungRoomForGroup,
  isRowActiveLimit,
  orderGroupsIntoBuckets,
  type SettingsScopeOption,
  type SharedLungRoomScope,
} from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";
import { renderUnconfiguredGroups } from "./render_sections.ts";

interface TopChromeContext {
  showHeader: boolean;
  integrationUrl?: string;
  scopeOptions: readonly SettingsScopeOption[];
  activeScopeId: string;
  activeGrowbox: SettingsGrowboxPayload | null;
  drawerOpen: boolean;
  t: SettingsTranslate;
  onSelectScope: (scopeId: string) => void;
  onTogglePortability: (box: SettingsGrowboxPayload) => void;
  onDeepLinkClick: (ev: MouseEvent, path: string) => void;
}

interface SearchToolbarContext {
  query: string;
  showExpert: boolean;
  hiddenExpertCount: number;
  shownCount: number;
  totalCount: number;
  t: SettingsTranslate;
  onQueryChange: (query: string) => void;
  onClearSearch: () => void;
  onToggleExpert: () => void;
}

export interface RailData {
  navBuckets: {
    bucket: ReturnType<typeof orderGroupsIntoBuckets>[number]["bucket"];
    groups: SettingsGroupPayload[];
  }[];
  sharedLungRoomJump: SharedLungRoomScope | null;
  tabIds: string[];
}

interface CategoryRailContext {
  railData: RailData;
  activeNavId: string;
  scopeModifiedCount: number;
  scopeActiveLimitCount: number;
  forceShowLimitsTab?: boolean;
  unconfiguredGroups: readonly SettingsGroupPayload[];
  t: SettingsTranslate;
  onSelectNav: (navId: string) => void;
  onSelectScope: (scopeId: string) => void;
  onDeepLinkClick: (ev: MouseEvent, path: string) => void;
}

function handleRailKeydown(
  ev: KeyboardEvent,
  navIds: readonly string[],
  activeNavId: string,
  onSelectNav: (navId: string) => void,
): void {
  const currentKey = navIds.includes(activeNavId) ? activeNavId : navIds[0];
  if (!currentKey) return;
  const tablist = ev.currentTarget as HTMLElement | null;
  handleRovingTabKeydown(
    ev,
    navIds,
    currentKey,
    (nextId, nextIdx) => {
      onSelectNav(nextId);
      tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus();
    },
    "both",
  );
}

function renderScopeActions(ctx: TopChromeContext): TemplateResult {
  const {
    scopeOptions,
    activeScopeId,
    activeGrowbox,
    drawerOpen,
    integrationUrl,
    t,
    onSelectScope,
    onTogglePortability,
    onDeepLinkClick,
  } = ctx;
  return html`
    <div class="sh-header-actions">
      ${
        scopeOptions.length >= 2
          ? html`
              <select
                class="kc-select sh-scope-select"
                aria-label=${t("scope_selector_label")}
                data-scope-select
                .value=${activeScopeId}
                @change=${(ev: Event) => onSelectScope((ev.target as HTMLSelectElement).value)}
              >
                ${scopeOptions.map(
                  (opt) => html`
                    <option value=${opt.id} ?selected=${opt.id === activeScopeId}>
                      ${opt.modifiedCount > 0 ? `${opt.label} (${opt.modifiedCount})` : opt.label}
                    </option>
                  `,
                )}
              </select>
            `
          : nothing
      }
      ${
        activeGrowbox
          ? html`
              <button
                type="button"
                class="kc-btn-secondary sh-link-btn ${drawerOpen ? "is-active" : ""}"
                aria-expanded=${drawerOpen ? "true" : "false"}
                aria-controls=${drawerOpen ? `sh-drawer-${activeGrowbox.entry_id}` : nothing}
                aria-label=${
                  drawerOpen
                    ? t("export_import_close_for", { growbox: activeGrowbox.name })
                    : t("export_import_for", { growbox: activeGrowbox.name })
                }
                data-portability-toggle=${activeGrowbox.entry_id}
                @click=${() => onTogglePortability(activeGrowbox)}
              >
                <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
                <span>${drawerOpen ? t("export_import_close") : t("export_import_btn")}</span>
              </button>
            `
          : nothing
      }
      ${
        integrationUrl
          ? html`
              <a
                class="kc-btn-secondary sh-link-btn"
                href=${integrationUrl}
                @click=${(ev: MouseEvent) => onDeepLinkClick(ev, integrationUrl)}
              >
                <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                <span>${t("open_integration_short")}</span>
              </a>
            `
          : nothing
      }
    </div>
  `;
}

export function renderTopChrome(ctx: TopChromeContext): TemplateResult | typeof nothing {
  if (!ctx.showHeader) {
    if (ctx.scopeOptions.length < 2 && !ctx.activeGrowbox) return nothing;
    return html`<div class="sh-compact-actions">${renderScopeActions(ctx)}</div>`;
  }
  return html`
    <div class="kc-card-header sh-card-header">
      <div class="sh-header-main">
        <div class="kc-card-title">
          <ha-icon icon="mdi:cog-outline" aria-hidden="true"></ha-icon>
          <span>${ctx.t("heading")}</span>
        </div>
      </div>
      ${renderScopeActions(ctx)}
    </div>
  `;
}

export function renderSearchAndExpertBar(ctx: SearchToolbarContext): TemplateResult {
  const {
    query,
    showExpert,
    hiddenExpertCount,
    shownCount,
    totalCount,
    t,
    onQueryChange,
    onClearSearch,
    onToggleExpert,
  } = ctx;
  const hasQuery = query.length > 0;
  const showExpertBtn = hiddenExpertCount > 0 || showExpert;

  return html`
    <div class="sh-toolbar">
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
        ${
          showExpertBtn
            ? html`
                <button
                  type="button"
                  class="kc-chip is-filter sh-expert-toggle ${showExpert ? "is-active" : ""}"
                  aria-pressed=${showExpert ? "true" : "false"}
                  aria-label=${t("show_expert_aria", { count: hiddenExpertCount })}
                  ?disabled=${hasQuery}
                  data-expert-toggle
                  @click=${onToggleExpert}
                >
                  <ha-icon icon="mdi:tune-vertical-variant" aria-hidden="true"></ha-icon>
                  <span>${t("show_expert_toggle", { count: hiddenExpertCount })}</span>
                </button>
              `
            : nothing
        }
        <span class="sh-count-pill" role="status" aria-live="polite" data-match-count>
          ${t("search_results", { shown: shownCount, total: totalCount })}
        </span>
      </div>
    </div>
  `;
}

export function renderActiveLimitsBanner(
  items: readonly ActiveLimitJumpItem[],
  t: SettingsTranslate,
  onJump: (item: ActiveLimitJumpItem) => void,
): TemplateResult | typeof nothing {
  if (items.length === 0) return nothing;
  const heading =
    items.length === 1
      ? t("active_limits_banner_one")
      : t("active_limits_banner_many", { count: items.length });
  return html`
    <div
      class="kc-alert is-warn sh-limits-banner"
      role="region"
      aria-label=${t("nav_active_limits")}
      data-active-limits-banner
    >
      <div class="kc-alert-body sh-limits-body">
        <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
        <div class="sh-limits-content">
          <span class="sh-limits-heading">${heading}</span>
          <div class="sh-limits-chips">
            ${items.map(
              (item) => html`
                <button
                  type="button"
                  class="kc-chip is-compact is-warn sh-limit-jump"
                  data-jump-limit=${item.row.key}
                  @click=${() => onJump(item)}
                >
                  <span>${item.row.label} (${item.row.value_display})</span>
                  <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              `,
            )}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function collectRailData(
  growbox: SettingsGrowboxPayload,
  sharedLungRooms: readonly SharedLungRoomScope[],
  scopeActiveLimitCount: number,
  forceShowLimitsTab = false,
): RailData {
  const buckets = orderGroupsIntoBuckets(growbox.groups);
  let sharedLungRoomJump: SharedLungRoomScope | null = null;
  const navBuckets: RailData["navBuckets"] = [];
  for (const { bucket, groups } of buckets) {
    const ownGroups: SettingsGroupPayload[] = [];
    for (const grp of groups) {
      const sharedLr = findSharedLungRoomForGroup(grp, sharedLungRooms);
      if (sharedLr) {
        sharedLungRoomJump = sharedLr;
      } else {
        ownGroups.push(grp);
      }
    }
    if (ownGroups.length > 0) {
      navBuckets.push({ bucket, groups: ownGroups });
    }
  }

  const tabIds: string[] = [];
  if (scopeActiveLimitCount > 0 || forceShowLimitsTab) tabIds.push("limits");
  tabIds.push("changed");
  for (const { groups } of navBuckets) {
    for (const grp of groups) {
      tabIds.push(`group:${grp.key}`);
    }
  }
  return { navBuckets, sharedLungRoomJump, tabIds };
}

export function renderCategoryRail(ctx: CategoryRailContext): TemplateResult {
  const {
    t,
    railData,
    activeNavId,
    scopeModifiedCount,
    scopeActiveLimitCount,
    forceShowLimitsTab = false,
    onSelectNav,
    onSelectScope,
  } = ctx;
  const { navBuckets, sharedLungRoomJump, tabIds } = railData;
  const showLimitsTab = scopeActiveLimitCount > 0 || forceShowLimitsTab;

  return html`
    <aside class="sh-rail" aria-label=${t("nav_categories_label")}>
      <div
        class="sh-rail-list"
        role="tablist"
        aria-orientation="vertical"
        aria-label=${t("nav_categories_label")}
        @keydown=${(ev: KeyboardEvent) => handleRailKeydown(ev, tabIds, activeNavId, onSelectNav)}
      >
        <div class="sh-rail-section-label">${t("nav_section_overview")}</div>
        ${
          showLimitsTab
            ? html`
                <button
                  type="button"
                  id="sh-nav-tab-limits"
                  role="tab"
                  tabindex=${activeNavId === "limits" ? "0" : "-1"}
                  aria-selected=${activeNavId === "limits" ? "true" : "false"}
                  aria-controls="sh-detail-panel"
                  class="sh-rail-item ${scopeActiveLimitCount > 0 ? "is-warn" : ""} ${activeNavId === "limits" ? "is-active" : ""}"
                  data-nav-tab="limits"
                  @click=${() => onSelectNav("limits")}
                >
                  <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                  <span class="sh-rail-label">${t("nav_active_limits")}</span>
                  ${
                    scopeActiveLimitCount > 0
                      ? html`<span class="kc-chip is-compact is-warn sh-rail-count">${scopeActiveLimitCount}</span>`
                      : nothing
                  }
                </button>
              `
            : nothing
        }
        <button
          type="button"
          id="sh-nav-tab-changed"
          role="tab"
          tabindex=${activeNavId === "changed" ? "0" : "-1"}
          aria-selected=${activeNavId === "changed" ? "true" : "false"}
          aria-controls="sh-detail-panel"
          class="sh-rail-item ${activeNavId === "changed" ? "is-active" : ""}"
          data-nav-tab="changed"
          @click=${() => onSelectNav("changed")}
        >
          <ha-icon icon="mdi:delta" aria-hidden="true"></ha-icon>
          <span class="sh-rail-label">${t("nav_changed")}</span>
          ${
            scopeModifiedCount > 0
              ? html`<span class="kc-chip is-compact sh-rail-count">${scopeModifiedCount}</span>`
              : nothing
          }
        </button>

        ${navBuckets.map(
          ({ bucket, groups }) => html`
            <div class="sh-rail-section-label">${t(bucket.labelKey)}</div>
            ${groups.map((grp) => {
              const navId = `group:${grp.key}`;
              const limitCount = grp.rows.filter((r) => isRowActiveLimit(r)).length;
              return html`
                <button
                  type="button"
                  id=${`sh-nav-tab-${grp.key}`}
                  role="tab"
                  tabindex=${activeNavId === navId ? "0" : "-1"}
                  aria-selected=${activeNavId === navId ? "true" : "false"}
                  aria-controls="sh-detail-panel"
                  class="sh-rail-item ${activeNavId === navId ? "is-active" : ""}"
                  data-nav-tab=${navId}
                  @click=${() => onSelectNav(navId)}
                >
                  <ha-icon icon=${grp.icon} aria-hidden="true"></ha-icon>
                  <span class="sh-rail-label">${grp.title}</span>
                  ${
                    limitCount > 0
                      ? html`<span class="kc-chip is-compact is-warn sh-rail-count">${limitCount}</span>`
                      : grp.modified_count > 0
                        ? html`<span class="kc-chip is-compact sh-rail-count">${grp.modified_count}</span>`
                        : nothing
                  }
                </button>
              `;
            })}
          `,
        )}
      </div>

      ${
        sharedLungRoomJump
          ? html`
              <div class="sh-rail-related">
                <button
                  type="button"
                  class="sh-rail-jump"
                  data-jump-scope=${sharedLungRoomJump.scopeId}
                  @click=${() => onSelectScope(sharedLungRoomJump.scopeId)}
                >
                  <ha-icon icon="mdi:home-thermometer-outline" aria-hidden="true"></ha-icon>
                  <span class="sh-rail-label">
                    ${t("open_shared_lung_room", { name: sharedLungRoomJump.name })}
                  </span>
                  <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              </div>
            `
          : nothing
      }

      ${renderUnconfiguredGroups(ctx.unconfiguredGroups, t, ctx.onDeepLinkClick)}
    </aside>
  `;
}

export function renderMobileCategoryBar(ctx: CategoryRailContext): TemplateResult {
  const {
    t,
    railData,
    activeNavId,
    scopeModifiedCount,
    scopeActiveLimitCount,
    forceShowLimitsTab = false,
    onSelectNav,
    onSelectScope,
  } = ctx;
  const { navBuckets, sharedLungRoomJump } = railData;
  const showLimitsOption = scopeActiveLimitCount > 0 || forceShowLimitsTab;

  return html`
    <div class="sh-mobile-nav">
      <div class="sh-mobile-nav-row">
        <select
          class="kc-select sh-mobile-cat-select"
          aria-label=${t("nav_categories_label")}
          data-mobile-category-select
          .value=${activeNavId}
          @change=${(ev: Event) => onSelectNav((ev.target as HTMLSelectElement).value)}
        >
          <optgroup label=${t("nav_section_overview")}>
            ${
              showLimitsOption
                ? html`
                    <option value="limits" ?selected=${activeNavId === "limits"}>
                      ${
                        scopeActiveLimitCount > 0
                          ? `${t("nav_active_limits")} (${scopeActiveLimitCount})`
                          : t("nav_active_limits")
                      }
                    </option>
                  `
                : nothing
            }
            <option value="changed" ?selected=${activeNavId === "changed"}>
              ${
                scopeModifiedCount > 0
                  ? `${t("nav_changed")} (${scopeModifiedCount})`
                  : t("nav_changed")
              }
            </option>
          </optgroup>
          ${navBuckets.map(
            ({ bucket, groups }) => html`
              <optgroup label=${t(bucket.labelKey)}>
                ${groups.map(
                  (grp) => html`
                    <option
                      value=${`group:${grp.key}`}
                      ?selected=${activeNavId === `group:${grp.key}`}
                    >
                      ${grp.modified_count > 0 ? `${grp.title} (${grp.modified_count})` : grp.title}
                    </option>
                  `,
                )}
              </optgroup>
            `,
          )}
        </select>
        ${
          sharedLungRoomJump
            ? html`
                <button
                  type="button"
                  class="kc-btn-secondary sh-link-btn"
                  data-jump-scope=${sharedLungRoomJump.scopeId}
                  @click=${() => onSelectScope(sharedLungRoomJump.scopeId)}
                >
                  <ha-icon icon="mdi:home-thermometer-outline" aria-hidden="true"></ha-icon>
                  <span>${sharedLungRoomJump.name}</span>
                </button>
              `
            : nothing
        }
      </div>
    </div>
  `;
}
