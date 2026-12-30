/**
 * Header, scope switcher, global search + expert toggle bar, Tier-1 Active Limits
 * banner, desktop vertical category rail, and mobile category switcher for
 * `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import { isGermanLang } from "../../shared/format.ts";
import type { SettingsGroupPayload, SettingsGrowboxPayload } from "../../types.ts";
import {
  handleRovingTabKeydown,
  type MenuItemOption,
  renderChromeCardHeader,
  renderMenuPanel,
} from "../shared.ts";
import {
  type ActiveLimitJumpItem,
  findSharedLungRoomForGroup,
  isRowActiveLimit,
  orderGroupsIntoBuckets,
  type RailBucketSpec,
  type SettingsScopeOption,
  type SharedLungRoomScope,
} from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";
import { portabilityDrawerId } from "./render_portability.ts";
import { renderUnconfiguredGroups } from "./render_sections.ts";

export interface TopChromeContext {
  showHeader: boolean;
  lang?: string;
  integrationUrl?: string | null;
  scopeOptions: readonly SettingsScopeOption[];
  activeScopeId: string;
  activeGrowbox: SettingsGrowboxPayload | null;
  drawerOpen: boolean;
  reportingIssue?: boolean;
  overflowOpen?: boolean;
  hasResettableFilters?: boolean;
  t: SettingsTranslate;
  onSelectScope: (scopeId: string) => void;
  onTogglePortability: (box: SettingsGrowboxPayload) => void;
  onDeepLinkClick: (ev: MouseEvent, path: string) => void;
  onReportIssue?: () => void;
  onToggleOverflow?: (focusFirstItem?: boolean) => void;
  onCloseOverflow?: () => void;
  onResetFilters?: () => void;
  getOverflowTrigger?: () => HTMLElement | null;
}

export interface SearchToolbarContext {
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
    bucket: RailBucketSpec;
    groups: SettingsGroupPayload[];
  }[];
  sharedLungRoomJump: SharedLungRoomScope | null;
  tabIds: string[];
}

export interface CategoryRailContext {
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

const _SAFE_DOM_ID_RE = /^[a-zA-Z0-9_-]+$/;
const _RESERVED_NAV_KEYS: ReadonlySet<string> = new Set(["limits", "changed"]);

function _cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _safeNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function _fnv1a32(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Build the stable, token-safe DOM id for a category rail tab (`aria-labelledby` target
 * for `#sh-detail-panel`). Preserves `sh-nav-tab-<key>` for safe non-reserved keys.
 */
export function navTabDomId(navId: string): string {
  if (navId === "limits") return "sh-nav-tab-limits";
  if (navId === "changed") return "sh-nav-tab-changed";
  const rawKey =
    typeof navId === "string" ? (navId.startsWith("group:") ? navId.slice(6) : navId) : "";
  if (_SAFE_DOM_ID_RE.test(rawKey) && !_RESERVED_NAV_KEYS.has(rawKey)) {
    return `sh-nav-tab-${rawKey}`;
  }
  // Hash raw untrimmed key so distinct unsafe/reserved keys stay collision-free single tokens.
  const slug = rawKey.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "group";
  return `sh-nav-tab-grp-${slug}-${_fnv1a32(rawKey)}`;
}

function _safeIntegrationUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  // Fail closed to root-relative HA paths (`/...`), rejecting schemes, protocol-relative `//`, and whitespace.
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || /\s/.test(trimmed)) {
    return null;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    // Reject C0/DEL/C1 control chars and backslashes (`/\` protocol-relative open redirect).
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f) || code === 0x5c) {
      return null;
    }
  }
  return trimmed;
}

function _sharedJumpLabel(jump: SharedLungRoomScope | null): string {
  if (!jump) return "";
  return _cleanString(jump.name) || _cleanString(jump.roomKey) || jump.scopeId;
}

function _buildTabIds(
  navBuckets: readonly RailData["navBuckets"][number][],
  showLimitsTab: boolean,
): string[] {
  const tabIds: string[] = [];
  if (showLimitsTab) tabIds.push("limits");
  tabIds.push("changed");
  for (const { groups } of navBuckets) {
    for (const grp of groups) {
      const rawKey = typeof grp.key === "string" ? grp.key : "";
      tabIds.push(`group:${rawKey}`);
    }
  }
  return tabIds;
}

function _handleRailKeydown(
  ev: KeyboardEvent,
  navIds: readonly string[],
  activeNavId: string,
  onSelectNav: (navId: string) => void,
): void {
  const focusedNavId =
    (ev.target as Element).closest<HTMLElement>('[role="tab"]')?.getAttribute("data-nav-tab") ?? "";
  const currentKey = navIds.includes(focusedNavId)
    ? focusedNavId
    : navIds.includes(activeNavId)
      ? activeNavId
      : navIds[0];
  const tablist = ev.currentTarget as HTMLElement;
  handleRovingTabKeydown(
    ev,
    navIds,
    currentKey,
    (nextId, nextIdx) => {
      onSelectNav(nextId);
      tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx]?.focus();
    },
    "both",
  );
}

function _renderPortabilityToggle(
  box: SettingsGrowboxPayload,
  drawerOpen: boolean,
  t: SettingsTranslate,
  onTogglePortability: (box: SettingsGrowboxPayload) => void,
): TemplateResult {
  const entryId = typeof box.entry_id === "string" ? box.entry_id : "";
  const boxName = _cleanString(box.name);
  const ariaLabel = boxName
    ? drawerOpen
      ? t("export_import_close_for", { growbox: boxName })
      : t("export_import_for", { growbox: boxName })
    : undefined;
  return html`
    <button
      type="button"
      class="kc-btn-secondary sh-link-btn ${drawerOpen ? "is-active" : ""}"
      aria-expanded=${drawerOpen ? "true" : "false"}
      aria-controls=${drawerOpen ? portabilityDrawerId(entryId) : nothing}
      aria-label=${ariaLabel ?? nothing}
      data-portability-toggle=${entryId}
      @click=${() => onTogglePortability(box)}
    >
      <ha-icon icon="mdi:swap-vertical" aria-hidden="true"></ha-icon>
      <span>${drawerOpen ? t("export_import_close") : t("export_import_btn")}</span>
    </button>
  `;
}

function _buildOverflowMenuItems(
  ctx: TopChromeContext,
  safeIntegrationUrl: string | null,
): (MenuItemOption | "divider")[] {
  const {
    activeGrowbox,
    drawerOpen,
    reportingIssue = false,
    hasResettableFilters = false,
    t,
    onTogglePortability,
    onDeepLinkClick,
    onReportIssue,
    onCloseOverflow,
    onResetFilters,
  } = ctx;
  const items: (MenuItemOption | "divider")[] = [];

  if (activeGrowbox) {
    items.push({
      label: drawerOpen ? t("export_import_close") : t("export_import_btn"),
      icon: "mdi:swap-vertical",
      role: "menuitem",
      active: drawerOpen ? true : undefined,
      onSelect: () => {
        onCloseOverflow?.();
        onTogglePortability(activeGrowbox);
      },
    });
  }

  if (hasResettableFilters && onResetFilters) {
    items.push({
      label: t("reset_filters"),
      icon: "mdi:filter-remove-outline",
      role: "menuitem",
      onSelect: () => {
        onCloseOverflow?.();
        onResetFilters();
      },
    });
  }

  if (onReportIssue) {
    items.push({
      label: reportingIssue ? t("report_issue_loading") : t("report_issue_btn"),
      icon: "mdi:bug-outline",
      role: "menuitem",
      disabled: reportingIssue,
      onSelect: () => {
        onCloseOverflow?.();
        onReportIssue();
      },
    });
  }

  if (safeIntegrationUrl) {
    if (items.length > 0) {
      items.push("divider");
    }
    items.push({
      label: t("open_integration_short"),
      icon: "mdi:open-in-new",
      role: "menuitem",
      href: safeIntegrationUrl,
      onSelect: (ev: Event) => {
        onCloseOverflow?.();
        onDeepLinkClick(ev as MouseEvent, safeIntegrationUrl);
      },
    });
  }

  return items;
}

function _renderOverflowMenu(
  ctx: TopChromeContext,
  safeIntegrationUrl: string | null,
): TemplateResult | typeof nothing {
  const items = _buildOverflowMenuItems(ctx, safeIntegrationUrl);
  if (items.length === 0) return nothing;
  const open = Boolean(ctx.overflowOpen);
  const moreLabel = isGermanLang(ctx.lang) ? "Weitere Aktionen" : "More actions";
  const handleTriggerKeydown = (ev: KeyboardEvent): void => {
    if (ev.key === "ArrowDown" && !ev.altKey && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      ev.stopPropagation();
      if (!open) {
        ctx.onToggleOverflow?.(true);
      } else {
        const anchor = (ev.currentTarget as HTMLElement).closest(".kc-menu-anchor");
        anchor?.querySelector<HTMLElement>(".kc-menu-item:not(:disabled)")?.focus();
      }
    } else if (ev.key === "Escape" && open) {
      ev.preventDefault();
      ev.stopPropagation();
      ctx.onCloseOverflow?.();
    }
  };

  return html`
    <div class="kc-menu-anchor sh-overflow-anchor">
      <button
        type="button"
        class="kc-icon-btn sh-overflow-btn ${open ? "is-active" : ""}"
        aria-haspopup="menu"
        aria-expanded=${open ? "true" : "false"}
        aria-label=${moreLabel}
        title=${moreLabel}
        data-overflow-menu-toggle
        @click=${(ev: MouseEvent) => ctx.onToggleOverflow?.(ev.detail === 0)}
        @keydown=${handleTriggerKeydown}
      >
        <ha-icon icon="mdi:dots-horizontal" aria-hidden="true"></ha-icon>
      </button>
      ${renderMenuPanel({
        open,
        items,
        ariaLabel: moreLabel,
        align: "end",
        extraClass: "sh-overflow-menu",
        onClose: ctx.onCloseOverflow ?? null,
        restoreFocusTo: ctx.getOverflowTrigger?.() ?? null,
      })}
    </div>
  `;
}

function _renderScopeActions(
  ctx: TopChromeContext,
  scopeOptions: readonly SettingsScopeOption[],
  safeIntegrationUrl: string | null,
): TemplateResult {
  const {
    activeScopeId,
    activeGrowbox,
    drawerOpen,
    reportingIssue = false,
    t,
    onSelectScope,
    onTogglePortability,
    onDeepLinkClick,
    onReportIssue,
  } = ctx;
  const hasSecondary = Boolean(activeGrowbox || onReportIssue || safeIntegrationUrl);
  return html`
    <div class="sh-header-actions">
      ${
        scopeOptions.length >= 2
          ? html`
              <select
                class="kc-select sh-scope-select"
                aria-label=${t("scope_selector_label")}
                data-scope-select
                .value=${live(activeScopeId)}
                @change=${(ev: Event) => onSelectScope((ev.currentTarget as HTMLSelectElement).value)}
              >
                ${scopeOptions.map((opt) => {
                  const modifiedCount = _safeNonNegativeInt(opt.modifiedCount);
                  const label = _cleanString(opt.label) || opt.id;
                  return html`
                    <option value=${opt.id} ?selected=${opt.id === activeScopeId}>
                      ${modifiedCount > 0 ? `${label} (${modifiedCount})` : label}
                    </option>
                  `;
                })}
              </select>
            `
          : nothing
      }
      ${
        hasSecondary
          ? html`
              <div class="sh-header-secondary-actions">
                ${
                  activeGrowbox
                    ? _renderPortabilityToggle(activeGrowbox, drawerOpen, t, onTogglePortability)
                    : nothing
                }
                ${
                  onReportIssue
                    ? html`
                        <button
                          type="button"
                          class="kc-btn-secondary sh-link-btn"
                          data-report-issue
                          aria-label=${reportingIssue ? nothing : t("report_issue_aria")}
                          aria-busy=${reportingIssue ? "true" : nothing}
                          ?disabled=${reportingIssue}
                          @click=${onReportIssue}
                        >
                          <ha-icon icon="mdi:bug-outline" aria-hidden="true"></ha-icon>
                          <span>${reportingIssue ? t("report_issue_loading") : t("report_issue_btn")}</span>
                        </button>
                      `
                    : nothing
                }
                ${
                  safeIntegrationUrl
                    ? html`
                        <a
                          class="kc-btn-secondary sh-link-btn"
                          href=${safeIntegrationUrl}
                          @click=${(ev: MouseEvent) => onDeepLinkClick(ev, safeIntegrationUrl)}
                        >
                          <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                          <span>${t("open_integration_short")}</span>
                        </a>
                      `
                    : nothing
                }
              </div>
              ${_renderOverflowMenu(ctx, safeIntegrationUrl)}
            `
          : nothing
      }
    </div>
  `;
}

export function renderTopChrome(ctx: TopChromeContext): TemplateResult | typeof nothing {
  const scopeOptions = Array.isArray(ctx.scopeOptions) ? ctx.scopeOptions : [];
  const safeIntegrationUrl = _safeIntegrationUrl(ctx.integrationUrl);
  const hasCompactControls =
    scopeOptions.length >= 2 || Boolean(ctx.activeGrowbox) || Boolean(ctx.onReportIssue);
  if (!ctx.showHeader) {
    if (!hasCompactControls) return nothing;
    return html`<div class="sh-compact-actions">${_renderScopeActions(ctx, scopeOptions, safeIntegrationUrl)}</div>`;
  }
  const hasActions = hasCompactControls || Boolean(safeIntegrationUrl);
  return renderChromeCardHeader({
    icon: "mdi:cog-outline",
    badgeTone: "primary",
    title: ctx.t("heading"),
    trailing: hasActions ? _renderScopeActions(ctx, scopeOptions, safeIntegrationUrl) : nothing,
  });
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
  const safeQuery = typeof query === "string" ? query : "";
  const hasQuery = safeQuery.length > 0;
  const isSearching = safeQuery.trim().length > 0;
  const safeHiddenExpertCount = _safeNonNegativeInt(hiddenExpertCount);
  const safeShownCount = _safeNonNegativeInt(shownCount);
  const safeTotalCount = _safeNonNegativeInt(totalCount);
  const showExpertBtn = safeHiddenExpertCount > 0 || showExpert;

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
            autocomplete="off"
            spellcheck="false"
            data-settings-search
            .value=${live(safeQuery)}
            @input=${(ev: Event) => onQueryChange((ev.currentTarget as HTMLInputElement).value)}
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
                  aria-describedby="sh-expert-toggle-desc"
                  ?disabled=${isSearching}
                  data-expert-toggle
                  @click=${onToggleExpert}
                >
                  <ha-icon icon="mdi:tune-vertical-variant" aria-hidden="true"></ha-icon>
                  <span>${t("show_expert_toggle", { count: safeHiddenExpertCount })}</span>
                </button>
                <span id="sh-expert-toggle-desc" class="kc-sr-only">
                  ${t("show_expert_aria", { count: safeHiddenExpertCount })}
                </span>
              `
            : nothing
        }
        <span
          class="sh-count-pill ${isSearching ? "is-searching" : ""}"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          data-match-count
        >
          ${t("search_results", { shown: safeShownCount, total: safeTotalCount })}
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
  if (!Array.isArray(items) || items.length === 0) return nothing;
  const heading =
    items.length === 1
      ? t("active_limits_banner_one")
      : t("active_limits_banner_many", { count: items.length });
  const disambiguateScope = new Set(items.map((item) => item.scopeId)).size > 1;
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
            ${items.map((item) => {
              const label = _cleanString(item.row.label) || _cleanString(item.row.key);
              const valueDisplay = _cleanString(item.row.value_display);
              const chipText = valueDisplay ? `${label} (${valueDisplay})` : label;
              const scopeLabel = disambiguateScope ? _cleanString(item.scopeLabel) : "";
              // Prefix with visible chip text so WCAG 2.5.3 holds when disambiguating cross-scope chips.
              const ariaLabel = scopeLabel ? `${chipText} — ${scopeLabel}` : undefined;
              return html`
                <button
                  type="button"
                  class="kc-chip is-compact is-warn sh-limit-jump"
                  aria-label=${ariaLabel ?? nothing}
                  data-jump-limit=${item.row.key}
                  @click=${() => onJump(item)}
                >
                  <span>${chipText}</span>
                  <ha-icon class="kc-drill-icon" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              `;
            })}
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
  const safeGroups = Array.isArray(growbox.groups) ? growbox.groups : [];
  const safeSharedLungRooms = Array.isArray(sharedLungRooms) ? sharedLungRooms : [];
  const buckets = orderGroupsIntoBuckets(safeGroups);
  let sharedLungRoomJump: SharedLungRoomScope | null = null;
  const navBuckets: RailData["navBuckets"] = [];
  for (const { bucket, groups } of buckets) {
    const ownGroups: SettingsGroupPayload[] = [];
    for (const grp of groups) {
      const sharedLr = findSharedLungRoomForGroup(grp, safeSharedLungRooms);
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

  const showLimitsTab = _safeNonNegativeInt(scopeActiveLimitCount) > 0 || forceShowLimitsTab;
  return {
    navBuckets,
    sharedLungRoomJump,
    tabIds: _buildTabIds(navBuckets, showLimitsTab),
  };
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
  const navBuckets = Array.isArray(railData.navBuckets) ? railData.navBuckets : [];
  const sharedLungRoomJump = railData.sharedLungRoomJump ?? null;
  const safeModifiedCount = _safeNonNegativeInt(scopeModifiedCount);
  const safeActiveLimitCount = _safeNonNegativeInt(scopeActiveLimitCount);
  const showLimitsTab = safeActiveLimitCount > 0 || forceShowLimitsTab;
  // Derive roving tab order from the actually rendered tabs so DOM indices never drift.
  const renderedTabIds = _buildTabIds(navBuckets, showLimitsTab);
  const focusTabId = renderedTabIds.includes(activeNavId) ? activeNavId : renderedTabIds[0];
  const sharedJumpName = _sharedJumpLabel(sharedLungRoomJump);

  return html`
    <aside class="sh-rail" aria-label=${t("nav_categories_label")}>
      <div
        class="sh-rail-list"
        role="tablist"
        aria-orientation="vertical"
        aria-label=${t("nav_categories_label")}
        @keydown=${(ev: KeyboardEvent) => _handleRailKeydown(ev, renderedTabIds, activeNavId, onSelectNav)}
      >
        <div class="sh-rail-section-label" aria-hidden="true">${t("nav_section_overview")}</div>
        ${
          showLimitsTab
            ? html`
                <button
                  type="button"
                  id=${navTabDomId("limits")}
                  role="tab"
                  tabindex=${focusTabId === "limits" ? "0" : "-1"}
                  aria-selected=${activeNavId === "limits" ? "true" : "false"}
                  aria-controls="sh-detail-panel"
                  class="sh-rail-item ${safeActiveLimitCount > 0 ? "is-warn" : ""} ${activeNavId === "limits" ? "is-active" : ""}"
                  data-nav-tab="limits"
                  @click=${() => onSelectNav("limits")}
                >
                  <ha-icon icon="mdi:alert-outline" aria-hidden="true"></ha-icon>
                  <span class="sh-rail-label">${t("nav_active_limits")}</span>
                  ${
                    safeActiveLimitCount > 0
                      ? html`<span class="kc-chip is-compact is-warn sh-rail-count">${safeActiveLimitCount}</span>`
                      : nothing
                  }
                </button>
              `
            : nothing
        }
        <button
          type="button"
          id=${navTabDomId("changed")}
          role="tab"
          tabindex=${focusTabId === "changed" ? "0" : "-1"}
          aria-selected=${activeNavId === "changed" ? "true" : "false"}
          aria-controls="sh-detail-panel"
          class="sh-rail-item ${activeNavId === "changed" ? "is-active" : ""}"
          data-nav-tab="changed"
          @click=${() => onSelectNav("changed")}
        >
          <ha-icon icon="mdi:delta" aria-hidden="true"></ha-icon>
          <span class="sh-rail-label">${t("nav_changed")}</span>
          ${
            safeModifiedCount > 0
              ? html`<span class="kc-chip is-compact sh-rail-count">${safeModifiedCount}</span>`
              : nothing
          }
        </button>

        ${navBuckets.map(
          ({ bucket, groups }) => html`
            <div class="sh-rail-section-label" aria-hidden="true">${t(bucket.labelKey)}</div>
            ${groups.map((grp) => {
              const rawKey = typeof grp.key === "string" ? grp.key : "";
              const navId = `group:${rawKey}`;
              const title = _cleanString(grp.title) || rawKey.trim();
              const icon = _cleanString(grp.icon) || "mdi:cog-outline";
              const rows = Array.isArray(grp.rows) ? grp.rows : [];
              const limitCount = rows.filter((r) => isRowActiveLimit(r)).length;
              const modifiedCount = _safeNonNegativeInt(grp.modified_count);
              return html`
                <button
                  type="button"
                  id=${navTabDomId(navId)}
                  role="tab"
                  tabindex=${focusTabId === navId ? "0" : "-1"}
                  aria-selected=${activeNavId === navId ? "true" : "false"}
                  aria-controls="sh-detail-panel"
                  class="sh-rail-item ${activeNavId === navId ? "is-active" : ""}"
                  data-nav-tab=${navId}
                  @click=${() => onSelectNav(navId)}
                >
                  <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  <span class="sh-rail-label">${title}</span>
                  ${
                    limitCount > 0
                      ? html`<span class="kc-chip is-compact is-warn sh-rail-count">${limitCount}</span>`
                      : modifiedCount > 0
                        ? html`<span class="kc-chip is-compact sh-rail-count">${modifiedCount}</span>`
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
                    ${t("open_shared_lung_room", { name: sharedJumpName })}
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
  const navBuckets = Array.isArray(railData.navBuckets) ? railData.navBuckets : [];
  const sharedLungRoomJump = railData.sharedLungRoomJump ?? null;
  const safeModifiedCount = _safeNonNegativeInt(scopeModifiedCount);
  const safeActiveLimitCount = _safeNonNegativeInt(scopeActiveLimitCount);
  const showLimitsOption = safeActiveLimitCount > 0 || forceShowLimitsTab;
  const sharedJumpName = _sharedJumpLabel(sharedLungRoomJump);

  return html`
    <div class="sh-mobile-nav">
      <div class="sh-mobile-nav-row">
        <select
          class="kc-select sh-mobile-cat-select"
          aria-label=${t("nav_categories_label")}
          data-mobile-category-select
          .value=${live(activeNavId)}
          @change=${(ev: Event) => onSelectNav((ev.currentTarget as HTMLSelectElement).value)}
        >
          <optgroup label=${t("nav_section_overview")}>
            ${
              showLimitsOption
                ? html`
                    <option value="limits" ?selected=${activeNavId === "limits"}>
                      ${
                        safeActiveLimitCount > 0
                          ? `${t("nav_active_limits")} (${safeActiveLimitCount})`
                          : t("nav_active_limits")
                      }
                    </option>
                  `
                : nothing
            }
            <option value="changed" ?selected=${activeNavId === "changed"}>
              ${
                safeModifiedCount > 0
                  ? `${t("nav_changed")} (${safeModifiedCount})`
                  : t("nav_changed")
              }
            </option>
          </optgroup>
          ${navBuckets.map(
            ({ bucket, groups }) => html`
              <optgroup label=${t(bucket.labelKey)}>
                ${groups.map((grp) => {
                  const rawKey = typeof grp.key === "string" ? grp.key : "";
                  const navId = `group:${rawKey}`;
                  const title = _cleanString(grp.title) || rawKey.trim();
                  const modifiedCount = _safeNonNegativeInt(grp.modified_count);
                  return html`
                    <option value=${navId} ?selected=${activeNavId === navId}>
                      ${modifiedCount > 0 ? `${title} (${modifiedCount})` : title}
                    </option>
                  `;
                })}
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
                  aria-label=${t("open_shared_lung_room", { name: sharedJumpName })}
                  data-jump-scope=${sharedLungRoomJump.scopeId}
                  @click=${() => onSelectScope(sharedLungRoomJump.scopeId)}
                >
                  <ha-icon icon="mdi:home-thermometer-outline" aria-hidden="true"></ha-icon>
                  <span>${sharedJumpName}</span>
                </button>
              `
            : nothing
        }
      </div>
    </div>
  `;
}
