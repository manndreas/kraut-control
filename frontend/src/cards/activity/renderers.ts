/**
 * Lit template renderers for `custom:kraut-control-activity-card`.
 *
 * Keeps row rendering keyed via `repeat()` and avoids nested `<button>`s or
 * per-row interactive `<kc-priority-badge>` instances (1 interactive legend
 * badge lives in the card chrome; timeline rows render static `.ah-prio` chips).
 */

import { html, nothing, type TemplateResult } from "lit";
import { repeat } from "lit/directives/repeat.js";

import type {
  ActivityCardI18nKey,
  ActivityCardLabels,
} from "../../generated/i18n/activity_card.ts";
import { STATUS_CARD_I18N } from "../../generated/i18n/status_card.ts";
import { formatDashSep } from "../../shared/format.ts";
import { cleanString } from "../../shared/guards.ts";
import type {
  ActivityEventItemPayload,
  ActivityHistoryPayload,
  ActivityHistoryRange,
} from "../../types.ts";
import { renderCardHeader, renderCardSkeleton } from "../chrome.ts";
import { renderCardEmptyState, tCard } from "../shared.ts";
import {
  ACTIVITY_FILTERS,
  ACTIVITY_RANGES,
  type ActivityDayGroup,
  type ActivityFilterKey,
  type ActivityZoneSelectOption,
  formatActivityTime,
  resolveActivityItemTone,
  resolveHeaderBadgeTone,
  resolveHeaderPriority,
  resolveHeaderSubtitle,
  resolveRowTargetEntity,
  resolveStaticPriorityMeta,
  type StaticPriorityMeta,
  shouldShowRowZoneTag,
} from "./helpers.ts";

export interface ActivityRenderContext {
  readonly payload: ActivityHistoryPayload;
  readonly lang: string;
  readonly labels: ActivityCardLabels;
  readonly t: (
    key: ActivityCardI18nKey,
    params?: Readonly<Record<string, string | number>>,
  ) => string;
  readonly showHeader: boolean;
  readonly activeRange: ActivityHistoryRange;
  readonly activeFilter: ActivityFilterKey;
  readonly pendingParamSwitch: boolean;
  readonly pendingNewCount: number;
  readonly zoneOptions: readonly ActivityZoneSelectOption[];
  readonly activeZoneValue: string;
  readonly dayGroups: readonly ActivityDayGroup[];
  readonly totalFilteredCount: number;
  readonly remainingCount: number;
  readonly fieldGuidePath: string | null | undefined;
  readonly onSelectRange: (range: ActivityHistoryRange) => void;
  readonly onRangeKeydown: (ev: KeyboardEvent, current: ActivityHistoryRange) => void;
  readonly onSelectFilter: (filter: ActivityFilterKey) => void;
  readonly onFilterKeydown: (ev: KeyboardEvent, current: ActivityFilterKey) => void;
  readonly onSelectZone: (value: string) => void;
  readonly onApplyPending: () => void;
  readonly onLoadMore: () => void;
  readonly onOpenEntity: (entityId: string) => void;
}

const _RANGE_LABEL_KEY: Readonly<Record<ActivityHistoryRange, ActivityCardI18nKey>> = Object.freeze(
  {
    "6h": "range_6h",
    "24h": "range_24h",
    "7d": "range_7d",
  },
);

const _FILTER_LABEL_KEY: Readonly<Record<ActivityFilterKey, ActivityCardI18nKey>> = Object.freeze({
  all: "filter_all",
  safety: "filter_safety",
  climate: "filter_climate",
  irrigation: "filter_irrigation",
  manual_lifecycle: "filter_manual",
});

/** Render the zero-CLS loading skeleton matching the activity card's header, controls, and 3 timeline rows. */
export function renderActivitySkeleton(loadingLabel: string): TemplateResult {
  return renderCardSkeleton([28, 34, 48, 48, 48], loadingLabel);
}

function _renderPriorityLegendBadge(
  priority: StaticPriorityMeta["code"],
  ctx: ActivityRenderContext,
): TemplateResult {
  return html`
    <kc-priority-badge
      priority=${priority}
      lang=${ctx.lang}
      position="bottom"
      .fieldGuidePath=${ctx.fieldGuidePath}
      entryId=${ctx.payload.entry_id || nothing}
    ></kc-priority-badge>
  `;
}

/** Render the optional Material 3 card header with circular icon badge, subtitle chip, and 1 priority legend badge. */
export function renderActivityHeader(ctx: ActivityRenderContext): TemplateResult | typeof nothing {
  if (!ctx.showHeader) return nothing;
  const headerPriority = resolveHeaderPriority(ctx.payload.items);
  const badgeTone = resolveHeaderBadgeTone(ctx.payload.items, headerPriority);
  const subtitle = resolveHeaderSubtitle(ctx.payload, ctx.labels);
  return renderCardHeader({
    icon: "mdi:history",
    badgeTone,
    title: ctx.labels.title,
    titleSuffix: subtitle ? html`<span class="kc-badge">${subtitle}</span>` : nothing,
    trailing: html`
      <div class="ah-header-trailing">
        ${_renderPriorityLegendBadge(headerPriority, ctx)}
      </div>
    `,
  });
}

/** Render the range segmented control, optional zone `<select>`, and category filter chips with live counts. */
export function renderActivityControls(ctx: ActivityRenderContext): TemplateResult {
  const headerPriority = resolveHeaderPriority(ctx.payload.items);
  const counts = ctx.payload.category_counts;
  return html`
    <div class="ah-controls">
      <div class="ah-controls-start">
        <div class="kc-segmented ah-range-group" role="group" aria-label=${ctx.labels.range_aria}>
          ${ACTIVITY_RANGES.map((range) => {
            const active = ctx.activeRange === range;
            return html`
              <button
                type="button"
                class="kc-seg-btn ${active ? "is-active" : ""}"
                data-range=${range}
                aria-pressed=${active ? "true" : "false"}
                tabindex=${active ? "0" : "-1"}
                @click=${() => ctx.onSelectRange(range)}
                @keydown=${(ev: KeyboardEvent) => ctx.onRangeKeydown(ev, range)}
              >
                <span>${ctx.labels[_RANGE_LABEL_KEY[range]]}</span>
              </button>
            `;
          })}
        </div>
        ${
          ctx.zoneOptions.length > 0
            ? html`
              <select
                class="kc-select ah-zone-select"
                data-zone-select="true"
                aria-label=${ctx.labels.zone_label}
                .value=${ctx.activeZoneValue}
                @change=${(ev: Event) => {
                  ctx.onSelectZone((ev.currentTarget as HTMLSelectElement).value);
                }}
              >
                ${ctx.zoneOptions.map(
                  (opt) => html`
                    <option value=${opt.value} ?selected=${opt.value === ctx.activeZoneValue}>
                      ${opt.label}
                    </option>
                  `,
                )}
              </select>
            `
            : nothing
        }
      </div>
      ${
        !ctx.showHeader
          ? html`
            <div class="ah-controls-end">
              ${_renderPriorityLegendBadge(headerPriority, ctx)}
            </div>
          `
          : nothing
      }
    </div>
    <div class="ah-filters" role="group" aria-label=${ctx.labels.filter_aria}>
      ${ACTIVITY_FILTERS.map((filterKey) => {
        const active = ctx.activeFilter === filterKey;
        const count = counts[filterKey];
        return html`
          <button
            type="button"
            class="kc-chip is-filter ah-filter-chip ${active ? "is-active" : ""}"
            data-filter=${filterKey}
            aria-pressed=${active ? "true" : "false"}
            tabindex=${active ? "0" : "-1"}
            @click=${() => ctx.onSelectFilter(filterKey)}
            @keydown=${(ev: KeyboardEvent) => ctx.onFilterKeydown(ev, filterKey)}
          >
            <span>${ctx.labels[_FILTER_LABEL_KEY[filterKey]]}</span>
            <span class="ah-filter-count kc-tabular">${count}</span>
          </button>
        `;
      })}
    </div>
  `;
}

/** Render calm non-error banners for Recorder unavailability, truncation, and buffered live updates. */
export function renderActivityBanners(ctx: ActivityRenderContext): TemplateResult | typeof nothing {
  const showRecorderBanner = ctx.payload.recorder_unavailable === true;
  const showTruncatedBanner = ctx.payload.truncated === true && ctx.payload.items.length > 0;
  const showPendingPill = ctx.pendingNewCount > 0;
  if (!showRecorderBanner && !showTruncatedBanner && !showPendingPill) {
    return nothing;
  }
  const pendingLabel =
    ctx.pendingNewCount === 1
      ? ctx.labels.new_events_singular
      : ctx.t("new_events_plural", { count: ctx.pendingNewCount });
  return html`
    <div class="ah-banners">
      ${
        showRecorderBanner
          ? html`
            <div class="ah-banner is-warn" role="status" data-banner="recorder-unavailable">
              <ha-icon icon="mdi:database-off-outline" aria-hidden="true"></ha-icon>
              <span>${ctx.labels.recorder_unavailable}</span>
            </div>
          `
          : nothing
      }
      ${
        showTruncatedBanner
          ? html`
            <div class="ah-banner" role="status" data-banner="truncated">
              <ha-icon icon="mdi:information-outline" aria-hidden="true"></ha-icon>
              <span>${ctx.t("truncated_hint", { count: ctx.payload.items.length })}</span>
            </div>
          `
          : nothing
      }
      ${
        showPendingPill
          ? html`
            <div class="ah-new-wrap">
              <button
                type="button"
                class="kc-btn-tonal ah-new-btn"
                data-apply-pending="true"
                @click=${ctx.onApplyPending}
              >
                <ha-icon icon="mdi:arrow-up-circle-outline" aria-hidden="true"></ha-icon>
                <span>${pendingLabel}</span>
              </button>
            </div>
          `
          : nothing
      }
    </div>
  `;
}

function _renderStaticPriorityChip(
  item: ActivityEventItemPayload,
  lang: string,
): TemplateResult | typeof nothing {
  const meta = resolveStaticPriorityMeta(item.priority);
  if (!meta) return nothing;
  const shortLabel = tCard(STATUS_CARD_I18N, lang, meta.shortKey);
  const fullTitle = `${meta.code}${formatDashSep(lang)}${shortLabel}`;
  return html`
    <span class="ah-prio ${meta.cls}" title=${fullTitle}>
      <span class="ah-prio-dot" aria-hidden="true"></span>
      <span>${meta.code}</span>
      <span class="kc-sr-only"> ${shortLabel}</span>
    </span>
  `;
}

function _renderActivityRow(
  item: ActivityEventItemPayload,
  showZoneTag: boolean,
  ctx: ActivityRenderContext,
): TemplateResult {
  const timeLabel = formatActivityTime(item.timestamp_utc, ctx.lang);
  const tone = resolveActivityItemTone(item);
  const targetEntityId = resolveRowTargetEntity(item);
  const prioChip = _renderStaticPriorityChip(item, ctx.lang);
  const zoneTag =
    showZoneTag && item.zone_name.trim()
      ? html`<span class="ah-zone-tag">${item.zone_name}</span>`
      : nothing;
  const hasMeta = prioChip !== nothing || zoneTag !== nothing;
  const body = html`
    <time class="ah-time kc-tabular" datetime=${item.timestamp_utc}>${timeLabel}</time>
    <span class="ah-icon is-${tone}" aria-hidden="true">
      <ha-icon icon=${cleanString(item.icon) || "mdi:history"} aria-hidden="true"></ha-icon>
    </span>
    <span class="ah-main">
      <span class="ah-msg">${item.message}</span>
      ${hasMeta ? html`<span class="ah-meta">${prioChip}${zoneTag}</span>` : nothing}
    </span>
    ${
      targetEntityId
        ? html`<ha-icon class="kc-drill-icon ah-row-drill" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>`
        : nothing
    }
  `;

  if (targetEntityId) {
    return html`
      <li class="ah-row-item">
        <button
          type="button"
          class="ah-row is-clickable"
          data-event-id=${item.id}
          data-entity-id=${targetEntityId}
          title=${ctx.labels.open_entity_details}
          @click=${() => ctx.onOpenEntity(targetEntityId)}
        >
          ${body}
        </button>
      </li>
    `;
  }
  return html`
    <li class="ah-row-item">
      <div class="ah-row" data-event-id=${item.id}>
        ${body}
      </div>
    </li>
  `;
}

function _renderDayHeading(label: string, showHeader: boolean): TemplateResult {
  return showHeader
    ? html`<h3 class="ah-day-heading">${label}</h3>`
    : html`<h2 class="ah-day-heading">${label}</h2>`;
}

/** Render the day-grouped, keyed timeline (or calm empty state) plus 50-item pagination footer. */
export function renderActivityTimeline(ctx: ActivityRenderContext): TemplateResult {
  if (ctx.payload.items.length === 0) {
    return renderCardEmptyState({
      icon: "mdi:history",
      message: ctx.labels.empty_all,
      boxed: true,
      dataState: "empty-all",
    });
  }
  if (ctx.totalFilteredCount === 0) {
    return renderCardEmptyState({
      icon: "mdi:filter-off-outline",
      message: ctx.labels.empty_filtered,
      boxed: true,
      dataState: "empty-filtered",
    });
  }

  const showZoneTag = shouldShowRowZoneTag(ctx.payload);
  return html`
    <div
      class="ah-timeline ${ctx.pendingParamSwitch ? "is-busy" : ""}"
      data-activity-timeline="true"
      aria-busy=${ctx.pendingParamSwitch ? "true" : nothing}
    >
      ${ctx.dayGroups.map(
        (group) => html`
          <section class="ah-day-group" data-day-key=${group.dayKey}>
            ${_renderDayHeading(group.label, ctx.showHeader)}
            <ol class="ah-list" role="list">
              ${repeat(
                group.items,
                (item) => item.id,
                (item) => _renderActivityRow(item, showZoneTag, ctx),
              )}
            </ol>
          </section>
        `,
      )}
      ${
        ctx.remainingCount > 0
          ? html`
            <div class="ah-more-wrap">
              <button
                type="button"
                class="kc-btn-secondary ah-more-btn"
                data-load-more="true"
                @click=${ctx.onLoadMore}
              >
                <ha-icon icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
                <span>${ctx.t("load_more", { remaining: ctx.remainingCount })}</span>
              </button>
            </div>
          `
          : nothing
      }
    </div>
  `;
}
