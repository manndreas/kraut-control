/**
 * Unified Control Activity History Card (`custom:kraut-control-activity-card`).
 *
 * Home Assistant-native Material 3 chronological timeline backed by
 * `kraut_control/activity_history` and live `kraut_control/subscribe_activity_history`:
 * - Optional `.kc-card-header` (`show_header !== false`) with circular icon badge,
 *   scope subtitle, and 1 interactive `<kc-priority-badge>` legend trigger.
 * - Range segmented control (`6h` / `24h` / `7d`) and optional zone `<select>` using
 *   stale-while-revalidate (`aria-busy="true"`) on parameter switches.
 * - Mutually exclusive category filter chips with live counts from `payload.category_counts`.
 * - Day-grouped, `repeat()`-keyed timeline with lightweight static `.ah-prio` chips,
 *   non-nested row `more-info` click targets, scroll/focus-stable live-push buffering,
 *   and 50-item pagination.
 */

import { html, type TemplateResult } from "lit";

import {
  ACTIVITY_FILTERS,
  ACTIVITY_PAGE_SIZE,
  ACTIVITY_RANGES,
  type ActivityAnchorContext,
  type ActivityCardConfig,
  type ActivityFilterKey,
  type ActivityZoneSelection,
  buildZoneSelectOptions,
  countNewActivityItems,
  filterActivityItems,
  groupActivityItemsByDay,
  normalizeActivityRange,
  normalizeActivityScope,
  resolveActiveZoneValue,
} from "./helpers.ts";
import {
  type ActivityRenderContext,
  renderActivityBanners,
  renderActivityControls,
  renderActivityHeader,
  renderActivitySkeleton,
  renderActivityTimeline,
} from "./renderers.ts";
import { ACTIVITY_CARD_STYLES } from "./styles.ts";
import "../../components/priority_badge.ts";
import {
  ACTIVITY_CARD_I18N,
  type ActivityCardI18nKey,
  type ActivityCardLabels,
} from "../../generated/i18n/activity_card.ts";
import { defineElementOnce, registerCustomCard } from "../../registry.ts";
import { cleanString } from "../../shared/guards.ts";
import {
  KC_BUTTON_STYLES,
  KC_CARD_CHROME_STYLES,
  KC_CHIP_STYLES,
  KC_SEGMENTED_STYLES,
  KC_SELECT_STYLES,
  KC_TOKENS,
} from "../../styles/tokens.ts";
import type { ActivityHistoryPayload, ActivityHistoryRange } from "../../types.ts";
import {
  type ConfigResetAction,
  cleanConfigString,
  cleanOptionalBoolean,
  KrautWidgetCard,
} from "../base_card.ts";
import { renderPostLoadErrorBanner } from "../chrome.ts";
import { cardMeta } from "../meta.ts";
import {
  dispatchMoreInfo,
  focusAfterUpdate,
  handleRovingTabKeydown,
  renderCardEmptyState,
  renderCardErrorBox,
  resolveCardLabels,
  resolveCardLang,
  resolveFieldGuidePath,
  tCard,
} from "../shared.ts";

export class KrautControlActivityCard extends KrautWidgetCard<
  ActivityCardConfig,
  ActivityHistoryPayload
> {
  protected static override _meta = cardMeta("kraut-control-activity-card");

  static override styles = [
    KC_TOKENS,
    KC_CARD_CHROME_STYLES,
    KC_BUTTON_STYLES,
    KC_CHIP_STYLES,
    KC_SEGMENTED_STYLES,
    KC_SELECT_STYLES,
    ACTIVITY_CARD_STYLES,
  ];

  static override properties = {
    _config: { state: true },
    _range: { state: true },
    _filter: { state: true },
    _zoneOverride: { state: true },
    _visibleCount: { state: true },
    _pendingParamSwitch: { state: true },
    _displayedPayload: { state: true },
    _pendingPayload: { state: true },
    _pendingNewCount: { state: true },
  };

  declare private _range: ActivityHistoryRange;
  declare private _filter: ActivityFilterKey;
  declare private _zoneOverride: ActivityZoneSelection | null;
  declare private _visibleCount: number;
  declare private _pendingParamSwitch: boolean;
  declare private _displayedPayload: ActivityHistoryPayload | null;
  declare private _pendingPayload: ActivityHistoryPayload | null;
  declare private _pendingNewCount: number;

  private _anchor: ActivityAnchorContext = {
    entryId: null,
    growbox: null,
    roomKey: null,
    roomName: null,
  };

  constructor() {
    super({
      subscribeType: "kraut_control/subscribe_activity_history",
      fallbackType: "kraut_control/activity_history",
      initialConfig: {},
      retryCooldownMs: 15_000,
    });
    this._range = "24h";
    this._filter = "all";
    this._zoneOverride = null;
    this._visibleCount = ACTIVITY_PAGE_SIZE;
    this._pendingParamSwitch = false;
    this._displayedPayload = null;
    this._pendingPayload = null;
    this._pendingNewCount = 0;
  }

  protected override _normalizeConfig(raw: Record<string, unknown>): ActivityCardConfig {
    const scope = normalizeActivityScope(raw.scope);
    const growbox = cleanConfigString(raw.growbox);
    const room = cleanConfigString(raw.room);
    const entity = cleanConfigString(raw.entity);
    const includeLinked = cleanOptionalBoolean(raw.include_linked_lung_room);
    const defaultRange =
      raw.default_range !== undefined ? normalizeActivityRange(raw.default_range) : undefined;
    const showHeader = cleanOptionalBoolean(raw.show_header);
    const language = cleanConfigString(raw.language);
    let fieldGuidePath: string | null | undefined;
    if (raw.field_guide_path === null) {
      fieldGuidePath = null;
    } else if (typeof raw.field_guide_path === "string") {
      fieldGuidePath = raw.field_guide_path.trim() || null;
    }
    return {
      ...(typeof raw.type === "string" ? { type: raw.type } : {}),
      ...(scope !== undefined ? { scope } : {}),
      ...(growbox !== undefined ? { growbox } : {}),
      ...(room !== undefined ? { room } : {}),
      ...(entity !== undefined ? { entity } : {}),
      ...(includeLinked !== undefined ? { include_linked_lung_room: includeLinked } : {}),
      ...(defaultRange !== undefined ? { default_range: defaultRange } : {}),
      ...(showHeader !== undefined ? { show_header: showHeader } : {}),
      ...(fieldGuidePath !== undefined ? { field_guide_path: fieldGuidePath } : {}),
      ...(language !== undefined ? { language } : {}),
    };
  }

  private _isTargetChanged(
    prevConfig: ActivityCardConfig,
    nextConfig: ActivityCardConfig,
  ): boolean {
    return (
      (prevConfig.scope ?? "") !== (nextConfig.scope ?? "") ||
      (prevConfig.growbox ?? "") !== (nextConfig.growbox ?? "") ||
      (prevConfig.room ?? "") !== (nextConfig.room ?? "") ||
      (prevConfig.entity ?? "") !== (nextConfig.entity ?? "") ||
      prevConfig.include_linked_lung_room !== nextConfig.include_linked_lung_room ||
      (prevConfig.default_range ?? "24h") !== (nextConfig.default_range ?? "24h")
    );
  }

  protected override _configResetAction(
    prevConfig: ActivityCardConfig,
    nextConfig: ActivityCardConfig,
    hadConfig: boolean,
  ): ConfigResetAction {
    if (hadConfig && this._isTargetChanged(prevConfig, nextConfig)) {
      return "clear";
    }
    return resolveCardLang(this._hass, prevConfig.language) !==
      resolveCardLang(this._hass, nextConfig.language)
      ? "refetch"
      : "none";
  }

  protected override _onConfigChanged(
    prevConfig: ActivityCardConfig,
    nextConfig: ActivityCardConfig,
    hadConfig: boolean,
  ): void {
    const nextDefaultRange = nextConfig.default_range ?? "24h";
    if (!hadConfig) {
      this._range = nextDefaultRange;
      return;
    }
    if (this._isTargetChanged(prevConfig, nextConfig)) {
      this._range = nextDefaultRange;
      this._filter = "all";
      this._zoneOverride = null;
      this._visibleCount = ACTIVITY_PAGE_SIZE;
      this._pendingParamSwitch = false;
      this._displayedPayload = null;
      this._pendingPayload = null;
      this._pendingNewCount = 0;
      this._anchor = { entryId: null, growbox: null, roomKey: null, roomName: null };
    }
  }

  protected override _wsParams(): Record<string, unknown> {
    const params: Record<string, unknown> = {
      language: resolveCardLang(this._widget.hass ?? this._hass, this._config.language),
      range: this._range,
    };
    if (this._zoneOverride) {
      params.scope = this._zoneOverride.scope;
      if (this._zoneOverride.growbox) params.growbox = this._zoneOverride.growbox;
      if (this._zoneOverride.room) params.room = this._zoneOverride.room;
      params.include_linked_lung_room = this._zoneOverride.includeLinkedLungRoom;
      return params;
    }
    if (this._config.scope) params.scope = this._config.scope;
    if (this._config.growbox) params.growbox = this._config.growbox;
    if (this._config.room) params.room = this._config.room;
    if (this._config.entity) params.entity_id = this._config.entity;
    if (this._config.include_linked_lung_room !== undefined) {
      params.include_linked_lung_room = this._config.include_linked_lung_room;
    }
    return params;
  }

  protected override _onPayload(payload: ActivityHistoryPayload): void {
    const prev = this._displayedPayload;
    const queryChanged =
      prev !== null &&
      (prev.range !== payload.range ||
        prev.scope !== payload.scope ||
        (prev.entry_id ?? null) !== (payload.entry_id ?? null) ||
        (prev.room_key ?? null) !== (payload.room_key ?? null) ||
        prev.include_linked_lung_room !== payload.include_linked_lung_room ||
        prev.language !== payload.language);
    if (this._pendingParamSwitch || queryChanged || !prev || !payload.found || !prev.found) {
      this._displayedPayload = payload;
      this._pendingPayload = null;
      this._pendingNewCount = 0;
      this._pendingParamSwitch = false;
      this._visibleCount = ACTIVITY_PAGE_SIZE;
      if (
        payload.found &&
        payload.scope === "growbox" &&
        !this._zoneOverride &&
        cleanString(payload.growbox)
      ) {
        this._anchor = {
          entryId: cleanString(payload.entry_id) || null,
          growbox: cleanString(payload.growbox),
          roomKey: cleanString(payload.room_key) || null,
          roomName: cleanString(payload.room_name) || null,
        };
      }
      return;
    }

    const unseenCount = countNewActivityItems(prev.items, payload.items);
    if (unseenCount > 0 && this._shouldBufferLivePush()) {
      this._pendingPayload = payload;
      this._pendingNewCount = unseenCount;
      return;
    }
    this._displayedPayload = payload;
    this._pendingPayload = null;
    this._pendingNewCount = 0;
  }

  protected override willUpdate(): void {
    // Clear stale-while-revalidate indicator if a parameter switch failed without delivering data.
    if (this._pendingParamSwitch && !this._widget.isInFlight && this._widget.error !== null) {
      this._pendingParamSwitch = false;
    }
  }

  private _shouldBufferLivePush(): boolean {
    if (this._visibleCount > ACTIVITY_PAGE_SIZE) {
      return true;
    }
    const timeline = this.shadowRoot?.querySelector<HTMLElement>("[data-activity-timeline]");
    if (!timeline) {
      return false;
    }
    const active = this.shadowRoot?.activeElement;
    if (active instanceof Node && timeline.contains(active)) {
      return true;
    }
    const rect = timeline.getBoundingClientRect();
    return rect.height > 0 && rect.top < 0;
  }

  private _resolvedLabels(): ActivityCardLabels {
    return resolveCardLabels(ACTIVITY_CARD_I18N, this._lang());
  }

  private _t = (
    key: ActivityCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ): string => tCard(ACTIVITY_CARD_I18N, this._lang(), key, params);

  private _triggerParamSwitch(): void {
    this._pendingParamSwitch = true;
    this._pendingPayload = null;
    this._pendingNewCount = 0;
    const started = this._widget.sync(false);
    if (!started) {
      void this._widget.refresh();
    }
  }

  private _selectRange = (nextRange: ActivityHistoryRange): void => {
    if (nextRange === this._range) return;
    this._range = nextRange;
    this._triggerParamSwitch();
  };

  private _onRangeKeydown = (ev: KeyboardEvent, current: ActivityHistoryRange): void => {
    handleRovingTabKeydown(ev, ACTIVITY_RANGES, current, (nextRange) => {
      this._selectRange(nextRange);
      focusAfterUpdate(this, `[data-range="${nextRange}"]`);
    });
  };

  private _selectFilter = (nextFilter: ActivityFilterKey): void => {
    if (nextFilter === this._filter) return;
    this._filter = nextFilter;
    this._visibleCount = ACTIVITY_PAGE_SIZE;
  };

  private _onFilterKeydown = (ev: KeyboardEvent, current: ActivityFilterKey): void => {
    handleRovingTabKeydown(ev, ACTIVITY_FILTERS, current, (nextFilter) => {
      this._selectFilter(nextFilter);
      focusAfterUpdate(this, `[data-filter="${nextFilter}"]`);
    });
  };

  private _selectZone(
    rawValue: string,
    options: readonly ReturnType<typeof buildZoneSelectOptions>[number][],
  ): void {
    const matched = options.find((opt) => opt.value === rawValue);
    if (!matched || this._zoneOverride?.value === matched.value) return;
    this._zoneOverride = matched.selection;
    this._triggerParamSwitch();
  }

  private _applyPendingPayload = (): void => {
    const pending = this._pendingPayload;
    if (!pending) return;
    const focusWasOnPill =
      this.shadowRoot?.activeElement?.getAttribute("data-apply-pending") === "true";
    this._displayedPayload = pending;
    this._pendingPayload = null;
    this._pendingNewCount = 0;
    if (focusWasOnPill) {
      focusAfterUpdate(
        this,
        '.ah-row.is-clickable, .ah-filter-chip[tabindex="0"], .kc-seg-btn[tabindex="0"], button',
      );
    }
  };

  private _onLoadMore = (): void => {
    this._visibleCount += ACTIVITY_PAGE_SIZE;
  };

  private _openEntity = (entityId: string): void => {
    dispatchMoreInfo(this, entityId);
  };

  protected override render(): TemplateResult {
    const lang = this._lang();
    const labels = this._resolvedLabels();
    const payload = this._displayedPayload;
    const error = this._widget.error;

    if (!payload) {
      if (this._widget.loading) {
        return html`
          <ha-card class="is-chrome-state">
            ${renderActivitySkeleton(labels.loading)}
          </ha-card>
        `;
      }
      if (error) {
        return html`
          <ha-card class="is-chrome-state">
            ${renderCardErrorBox({
              message: `${labels.error_title} ${error}`,
              retryLabel: labels.retry,
              onRetry: this._widget.retry,
            })}
          </ha-card>
        `;
      }
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({ icon: "mdi:history", message: labels.empty_all })}
        </ha-card>
      `;
    }

    if (!payload.found) {
      return html`
        <ha-card class="is-chrome-state">
          ${renderCardEmptyState({
            icon: "mdi:history",
            message: cleanString(payload.empty_message) || labels.empty_all,
          })}
        </ha-card>
      `;
    }

    const showHeader = this._config.show_header !== false;
    const items = payload.items;
    const filteredItems = filterActivityItems(items, this._filter);
    const visibleItems = filteredItems.slice(0, this._visibleCount);
    const remainingCount = Math.max(0, filteredItems.length - visibleItems.length);
    const dayGroups = groupActivityItemsByDay(visibleItems, payload.server_now_utc, lang, labels);
    const zoneOptions = buildZoneSelectOptions(payload, this._anchor, labels);
    const activeZoneValue = resolveActiveZoneValue(zoneOptions, payload, this._zoneOverride);
    const fieldGuidePath = resolveFieldGuidePath(this._config);

    const ctx: ActivityRenderContext = {
      payload,
      lang,
      labels,
      t: this._t,
      showHeader,
      activeRange: this._range,
      activeFilter: this._filter,
      pendingParamSwitch: this._pendingParamSwitch,
      pendingNewCount: this._pendingNewCount,
      zoneOptions,
      activeZoneValue,
      dayGroups,
      totalFilteredCount: filteredItems.length,
      remainingCount,
      fieldGuidePath,
      onSelectRange: this._selectRange,
      onRangeKeydown: this._onRangeKeydown,
      onSelectFilter: this._selectFilter,
      onFilterKeydown: this._onFilterKeydown,
      onSelectZone: (value: string) => this._selectZone(value, zoneOptions),
      onApplyPending: this._applyPendingPayload,
      onLoadMore: this._onLoadMore,
      onOpenEntity: this._openEntity,
    };

    return html`
      <ha-card>
        <div class="ah-shell">
          ${renderActivityHeader(ctx)}
          ${renderPostLoadErrorBanner(
            error ? `${labels.error_title} ${error}` : null,
            labels.retry,
            this._widget.retry,
          )}
          ${renderActivityControls(ctx)}
          ${renderActivityBanners(ctx)}
          ${renderActivityTimeline(ctx)}
        </div>
      </ha-card>
    `;
  }
}

defineElementOnce("kraut-control-activity-card", KrautControlActivityCard);

registerCustomCard(cardMeta("kraut-control-activity-card").card);
