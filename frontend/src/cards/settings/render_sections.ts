/**
 * Focused topic-group detail pane, collapsible inactive contextual blocks,
 * compact Hardware & Integration sub-block, and unconfigured module renderers
 * for `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { SettingsGroupPayload, SettingsInactiveGroup, SettingsRowItem } from "../../types.ts";
import { type InactiveRowBucket, partitionGroupRows, type SettingsRenderEntry } from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";
import {
  renderPairedSettingsRow,
  renderSettingsRow,
  type SettingsRowRenderContext,
} from "./render_controls.ts";

interface RenderGroupOptions {
  breadcrumb?: string;
  forceOpenInactive?: boolean;
  hiddenExpertCount?: number;
  onEnableExpert?: () => void;
  sharedTents?: readonly string[];
  showGroupHeader?: boolean;
}

function inactiveBucketCopy(
  id: SettingsInactiveGroup,
  count: number,
  t: SettingsTranslate,
): { title: string; reason: string } {
  if (id === "manual_targets") {
    return {
      title: t("inactive_manual_targets_title", { count }),
      reason: t("inactive_manual_targets_reason"),
    };
  }
  if (id === "phase_offsets") {
    return {
      title: t("inactive_phase_offsets_title", { count }),
      reason: t("inactive_phase_offsets_reason"),
    };
  }
  return {
    title: t("inactive_leaf_temp_offsets_title", { count }),
    reason: t("inactive_leaf_temp_offsets_reason"),
  };
}

function renderEntry(
  rowCtx: SettingsRowRenderContext,
  entry: SettingsRenderEntry,
  reserveMoreInfoSlot: boolean,
): TemplateResult {
  if (entry.kind === "pair") {
    return renderPairedSettingsRow(rowCtx, entry.spec, entry.first, entry.second);
  }
  return renderSettingsRow(rowCtx, entry.row, { reserveMoreInfoSlot });
}

function renderInactiveBucket(
  bucket: InactiveRowBucket,
  rowCtx: SettingsRowRenderContext,
  forceOpen: boolean,
): TemplateResult {
  const { title, reason } = inactiveBucketCopy(bucket.id, bucket.rows.length, rowCtx.t);
  const reserveMoreInfoSlot = bucket.rows.some(
    (r) => Boolean(r.entity_control) && !r.entity_control?.disabled_in_registry,
  );
  return html`
    <details
      class="sh-inactive-block"
      data-inactive-group=${bucket.id}
      ?open=${forceOpen}
    >
      <summary class="sh-inactive-summary">
        <span class="sh-inactive-head">
          <ha-icon class="sh-inactive-chevron" icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
          <span class="sh-inactive-text">
            <span class="sh-inactive-title">${title}</span>
            <span class="sh-inactive-reason">${reason}</span>
          </span>
        </span>
      </summary>
      <div class="kc-divider-list sh-inactive-body">
        ${bucket.rows.map((row) =>
          renderSettingsRow(rowCtx, row, {
            suppressInactiveInfoHint: true,
            reserveMoreInfoSlot,
          }),
        )}
      </div>
    </details>
  `;
}

function renderHardwareBlock(
  rows: readonly SettingsRowItem[],
  deepLink: string,
  rowCtx: SettingsRowRenderContext,
): TemplateResult | typeof nothing {
  if (rows.length === 0) return nothing;
  return html`
    <div class="sh-hardware-block" data-hardware-section>
      <div class="sh-hardware-head">
        <span class="sh-hardware-title">
          <ha-icon icon="mdi:connection" aria-hidden="true"></ha-icon>
          <span>${rowCtx.t("hardware_section_title")}</span>
        </span>
        <a
          class="kc-btn-secondary sh-link-btn"
          href=${deepLink}
          @click=${(ev: MouseEvent) => rowCtx.onDeepLinkClick(ev, deepLink)}
        >
          <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
          <span>${rowCtx.t("edit_in_integration")}</span>
        </a>
      </div>
      <div class="kc-divider-list">
        ${rows.map((row) => renderSettingsRow(rowCtx, row, { compactHardware: true }))}
      </div>
    </div>
  `;
}

export function renderSettingsGroup(
  group: SettingsGroupPayload,
  rows: readonly SettingsRowItem[],
  rowCtx: SettingsRowRenderContext,
  opts: RenderGroupOptions = {},
): TemplateResult {
  const {
    breadcrumb,
    forceOpenInactive = false,
    hiddenExpertCount = 0,
    onEnableExpert,
    sharedTents,
    showGroupHeader = true,
  } = opts;

  const partitioned = partitionGroupRows(group.key, rows);
  const reserveMoreInfoSlot = partitioned.editableEntries.some(
    (entry) =>
      entry.kind === "row" &&
      Boolean(entry.row.entity_control) &&
      !entry.row.entity_control?.disabled_in_registry,
  );
  const hasInteractiveContent =
    partitioned.editableEntries.length > 0 || partitioned.inactiveBuckets.length > 0;
  const isPureReadOnly = !hasInteractiveContent && rows.length > 0;
  const effectiveSharedTents = sharedTents ?? group.shared_tents;

  return html`
    <section class="sh-group" data-group-key=${group.key}>
      ${
        showGroupHeader
          ? html`
              <div class="sh-group-head">
                <div class="sh-group-title-wrap">
                  <ha-icon icon=${group.icon} aria-hidden="true"></ha-icon>
                  <div class="sh-group-title-stack">
                    ${breadcrumb ? html`<div class="sh-group-breadcrumb">${breadcrumb}</div>` : nothing}
                    <div class="sh-group-title">${group.title}</div>
                  </div>
                </div>
                <div class="sh-group-head-right">
                  ${
                    effectiveSharedTents && effectiveSharedTents.length >= 2
                      ? html`
                          <span class="kc-chip is-compact" data-shared-tents-badge>
                            ${rowCtx.t("shared_lung_room_note", {
                              tents: effectiveSharedTents.join(", "),
                            })}
                          </span>
                        `
                      : nothing
                  }
                  ${
                    isPureReadOnly
                      ? html`
                          <a
                            class="kc-btn-secondary sh-link-btn"
                            href=${group.deep_link}
                            @click=${(ev: MouseEvent) =>
                              rowCtx.onDeepLinkClick(ev, group.deep_link)}
                          >
                            <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
                            <span>${rowCtx.t("edit_in_integration")}</span>
                          </a>
                        `
                      : nothing
                  }
                </div>
              </div>
            `
          : nothing
      }

      ${
        rows.length === 0 && hiddenExpertCount > 0 && onEnableExpert
          ? html`
              <div class="sh-expert-only-empty" data-expert-only-notice>
                <span>${rowCtx.t("show_expert_aria", { count: hiddenExpertCount })}</span>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-enable-expert-inline
                  @click=${onEnableExpert}
                >
                  <ha-icon icon="mdi:tune-vertical-variant" aria-hidden="true"></ha-icon>
                  <span>${rowCtx.t("show_expert_toggle", { count: hiddenExpertCount })}</span>
                </button>
              </div>
            `
          : html`
              ${
                partitioned.editableEntries.length > 0
                  ? html`
                      <div class="kc-divider-list">
                        ${partitioned.editableEntries.map((entry) =>
                          renderEntry(rowCtx, entry, reserveMoreInfoSlot),
                        )}
                      </div>
                    `
                  : nothing
              }

              ${partitioned.inactiveBuckets.map((bucket) =>
                renderInactiveBucket(bucket, rowCtx, forceOpenInactive),
              )}

              ${
                partitioned.subBlocks.length > 0
                  ? html`
                      <div class="kc-divider-list sh-subblocks-wrap">
                        ${partitioned.subBlocks.map(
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
                            ${blk.rows.map((row) =>
                              renderSettingsRow(rowCtx, row, { compactHardware: true }),
                            )}
                          `,
                        )}
                      </div>
                    `
                  : nothing
              }

              ${
                hasInteractiveContent
                  ? renderHardwareBlock(partitioned.hardwareRows, group.deep_link, rowCtx)
                  : partitioned.hardwareRows.length > 0
                    ? html`
                        <div class="kc-divider-list">
                          ${partitioned.hardwareRows.map((row) =>
                            renderSettingsRow(rowCtx, row, { compactHardware: true }),
                          )}
                        </div>
                      `
                    : nothing
              }
            `
      }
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
                class="kc-btn-secondary sh-link-btn"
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
