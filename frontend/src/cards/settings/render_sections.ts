/**
 * Focused topic-group detail pane, collapsible inactive contextual blocks,
 * compact Hardware & Integration sub-block, and unconfigured module renderers
 * for `custom:kraut-control-settings-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { SettingsGroupPayload, SettingsInactiveGroup, SettingsRowItem } from "../../types.ts";
import {
  type InactiveRowBucket,
  partitionGroupRows,
  type SettingsRenderEntry,
  type SettingsSubBlock,
} from "./helpers.ts";
import type { SettingsTranslate } from "./portability_controller.ts";
import {
  renderPairedSettingsRow,
  renderSettingsRow,
  type SettingsRowRenderContext,
} from "./render_controls.ts";

export interface RenderGroupOptions {
  breadcrumb?: string;
  forceOpenInactive?: boolean;
  hiddenExpertCount?: number;
  onEnableExpert?: () => void;
  sharedTents?: readonly string[];
  showGroupHeader?: boolean;
}

interface InactiveBucketSpec {
  readonly titleKey:
    | "inactive_manual_targets_title"
    | "inactive_phase_offsets_title"
    | "inactive_leaf_temp_offsets_title";
  readonly reasonKey:
    | "inactive_manual_targets_reason"
    | "inactive_phase_offsets_reason"
    | "inactive_leaf_temp_offsets_reason";
}

interface SafeDeepLinkOptions {
  rawHref: string | null | undefined;
  label: string;
  contextLabel: string;
  onDeepLinkClick: (ev: MouseEvent, path: string) => void;
}

interface TextSlot {
  readonly id: string;
  readonly text: string;
}

interface GroupHeaderRenderParams {
  icon: string;
  breadcrumb: TextSlot | null;
  title: TextSlot | null;
  sharedTentsBadge: TemplateResult | typeof nothing;
  headerEditLink: TemplateResult | typeof nothing;
}

const _SAFE_DOM_ID_RE = /^[a-zA-Z0-9_-]+$/;
const _URI_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

const _INACTIVE_BUCKET_SPECS: Readonly<Record<SettingsInactiveGroup, InactiveBucketSpec>> = {
  manual_targets: {
    titleKey: "inactive_manual_targets_title",
    reasonKey: "inactive_manual_targets_reason",
  },
  phase_offsets: {
    titleKey: "inactive_phase_offsets_title",
    reasonKey: "inactive_phase_offsets_reason",
  },
  leaf_temp_offsets: {
    titleKey: "inactive_leaf_temp_offsets_title",
    reasonKey: "inactive_leaf_temp_offsets_reason",
  },
};

function _cleanString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _safeNonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function _domIdToken(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "empty";
  if (_SAFE_DOM_ID_RE.test(trimmed)) return trimmed;
  const slug = trimmed.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "") || "id";
  // Deterministic FNV-1a suffix keeps distinct raw IDs collision-free after sanitization.
  let hash = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i += 1) {
    hash ^= trimmed.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${slug}-${(hash >>> 0).toString(36)}`;
}

function _safeDeepLinkHref(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("//") || _URI_SCHEME_RE.test(trimmed) || /\s/.test(trimmed)) {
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

function _normalizeSharedTents(tents: readonly string[] | null | undefined): string[] {
  if (!Array.isArray(tents)) return [];
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const tent of tents) {
    const trimmed = _cleanString(tent);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    cleaned.push(trimmed);
  }
  return cleaned;
}

function _hasMoreInfoButton(row: SettingsRowItem): boolean {
  const ctrl = row.entity_control;
  if (!ctrl || ctrl.disabled_in_registry) return false;
  return ctrl.domain === "switch" || ctrl.domain === "select" || ctrl.domain === "number";
}

function _firstRowEntryId(rows: readonly SettingsRowItem[]): string {
  for (const row of rows) {
    const entryId = _cleanString(row.entry_id);
    if (entryId) return entryId;
  }
  return "";
}

function _renderSafeDeepLink(opts: SafeDeepLinkOptions): TemplateResult | typeof nothing {
  const safeHref = _safeDeepLinkHref(opts.rawHref);
  if (!safeHref) return nothing;
  const cleanContext = opts.contextLabel.trim();
  // Prefix with the visible link text so WCAG 2.5.3 Label in Name holds while
  // disambiguating repeated integration links across groups and modules.
  const ariaLabel = cleanContext ? `${opts.label}: ${cleanContext}` : undefined;
  return html`
    <a
      class="kc-btn-secondary sh-link-btn"
      href=${safeHref}
      aria-label=${ariaLabel ?? nothing}
      @click=${(ev: MouseEvent) => opts.onDeepLinkClick(ev, safeHref)}
    >
      <ha-icon icon="mdi:open-in-new" aria-hidden="true"></ha-icon>
      <span>${opts.label}</span>
    </a>
  `;
}

function inactiveBucketCopy(
  id: SettingsInactiveGroup,
  count: number,
  t: SettingsTranslate,
): { title: string; reason: string } {
  const safeCount = _safeNonNegativeInt(count);
  if (typeof id === "string" && Object.hasOwn(_INACTIVE_BUCKET_SPECS, id)) {
    const spec = _INACTIVE_BUCKET_SPECS[id];
    return {
      title: t(spec.titleKey, { count: safeCount }),
      reason: t(spec.reasonKey),
    };
  }
  const fallbackName = _cleanString(id).replace(/[_-]+/g, " ").trim();
  return {
    title: fallbackName ? `${fallbackName} (${safeCount})` : `(${safeCount})`,
    reason: "",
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
  const reserveMoreInfoSlot = bucket.rows.some(_hasMoreInfoButton);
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
            ${reason ? html`<span class="sh-inactive-reason">${reason}</span>` : nothing}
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
  deepLink: string | null | undefined,
  rowCtx: SettingsRowRenderContext,
  headingLevel: "3" | "4",
  linkContext: string,
): TemplateResult | typeof nothing {
  if (rows.length === 0) return nothing;
  const hardwareTitle = rowCtx.t("hardware_section_title");
  return html`
    <div class="sh-hardware-block" data-hardware-section>
      <div class="sh-hardware-head">
        <span class="sh-hardware-title" role="heading" aria-level=${headingLevel}>
          <ha-icon icon="mdi:connection" aria-hidden="true"></ha-icon>
          <span>${hardwareTitle}</span>
        </span>
        ${_renderSafeDeepLink({
          rawHref: deepLink,
          label: rowCtx.t("edit_in_integration"),
          contextLabel: linkContext || hardwareTitle,
          onDeepLinkClick: rowCtx.onDeepLinkClick,
        })}
      </div>
      <div class="kc-divider-list">
        ${rows.map((row) => renderSettingsRow(rowCtx, row, { compactHardware: true }))}
      </div>
    </div>
  `;
}

function _renderGroupHeader(params: GroupHeaderRenderParams): TemplateResult {
  const { icon, breadcrumb, title, sharedTentsBadge, headerEditLink } = params;
  const hasHeaderRight = sharedTentsBadge !== nothing || headerEditLink !== nothing;
  return html`
    <div class="sh-group-head">
      <div class="sh-group-title-wrap">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
        <div class="sh-group-title-stack">
          ${breadcrumb ? html`<div id=${breadcrumb.id} class="sh-group-breadcrumb">${breadcrumb.text}</div>` : nothing}
          <div
            id=${title ? title.id : nothing}
            class="sh-group-title"
            role=${title ? "heading" : nothing}
            aria-level=${title ? "3" : nothing}
          >
            ${title ? title.text : ""}
          </div>
        </div>
      </div>
      ${
        hasHeaderRight
          ? html`
              <div class="sh-group-head-right">
                ${sharedTentsBadge}
                ${headerEditLink}
              </div>
            `
          : nothing
      }
    </div>
  `;
}

function _renderSubBlocks(
  subBlocks: readonly SettingsSubBlock[],
  rowCtx: SettingsRowRenderContext,
  headingLevel: "3" | "4",
): TemplateResult | typeof nothing {
  if (subBlocks.length === 0) return nothing;
  return html`
    <div class="kc-divider-list sh-subblocks-wrap">
      ${subBlocks.map((blk) => {
        const subReserveMoreInfo = blk.rows.some(_hasMoreInfoButton);
        return html`
          ${
            blk.label
              ? html`
                  <div
                    class="sh-subblock-head"
                    role="heading"
                    aria-level=${headingLevel}
                    data-subblock=${blk.id ?? ""}
                  >
                    <ha-icon icon="mdi:puzzle-outline" aria-hidden="true"></ha-icon>
                    <span>${blk.label}</span>
                  </div>
                `
              : nothing
          }
          ${blk.rows.map((row) =>
            renderSettingsRow(rowCtx, row, {
              compactHardware: true,
              reserveMoreInfoSlot: subReserveMoreInfo,
            }),
          )}
        `;
      })}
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

  const safeRows = Array.isArray(rows) ? rows : [];
  const rawGroupKey = typeof group.key === "string" ? group.key : "";
  const cleanGroupKey = rawGroupKey.trim();
  const cleanBreadcrumb = _cleanString(breadcrumb);
  const cleanGroupTitle = _cleanString(group.title) || cleanGroupKey;
  const groupIcon = _cleanString(group.icon) || "mdi:cog-outline";
  const safeHiddenExpertCount = _safeNonNegativeInt(hiddenExpertCount);

  const partitioned = partitionGroupRows(cleanGroupKey, safeRows);
  const reserveMoreInfoSlot = partitioned.editableEntries.some(
    (entry) => entry.kind === "row" && _hasMoreInfoButton(entry.row),
  );
  const hasInteractiveContent =
    partitioned.editableEntries.length > 0 || partitioned.inactiveBuckets.length > 0;
  const isPureReadOnly = !hasInteractiveContent && safeRows.length > 0;
  const normalizedSharedTents = _normalizeSharedTents(sharedTents ?? group.shared_tents);

  const groupToken = _domIdToken(
    [cleanGroupKey, cleanBreadcrumb, _firstRowEntryId(safeRows)].filter(Boolean).join(":"),
  );
  const breadcrumbSlot: TextSlot | null = cleanBreadcrumb
    ? { id: `sh-group-crumb-${groupToken}`, text: cleanBreadcrumb }
    : null;
  const titleSlot: TextSlot | null = cleanGroupTitle
    ? { id: `sh-group-title-${groupToken}`, text: cleanGroupTitle }
    : null;
  const expertNoticeId = `sh-expert-notice-${groupToken}`;
  const sectionLabelledBy = showGroupHeader
    ? [breadcrumbSlot?.id, titleSlot?.id].filter(Boolean).join(" ") || undefined
    : undefined;
  const sectionAriaLabel = !showGroupHeader
    ? [cleanBreadcrumb, cleanGroupTitle].filter(Boolean).join(": ") || undefined
    : undefined;
  const subHeadingLevel: "3" | "4" = showGroupHeader && titleSlot ? "4" : "3";
  const groupLinkContext = [cleanBreadcrumb, cleanGroupTitle].filter(Boolean).join(" — ");

  const sharedTentsBadge =
    normalizedSharedTents.length >= 2
      ? html`
          <span class="kc-chip is-compact" data-shared-tents-badge>
            ${rowCtx.t("shared_lung_room_note", {
              tents: normalizedSharedTents.join(", "),
            })}
          </span>
        `
      : nothing;
  const headerEditLink = isPureReadOnly
    ? _renderSafeDeepLink({
        rawHref: group.deep_link,
        label: rowCtx.t("edit_in_integration"),
        contextLabel: groupLinkContext,
        onDeepLinkClick: rowCtx.onDeepLinkClick,
      })
    : nothing;

  return html`
    <section
      class="sh-group"
      data-group-key=${rawGroupKey}
      aria-labelledby=${sectionLabelledBy ?? nothing}
      aria-label=${sectionAriaLabel ?? nothing}
    >
      ${
        showGroupHeader
          ? _renderGroupHeader({
              icon: groupIcon,
              breadcrumb: breadcrumbSlot,
              title: titleSlot,
              sharedTentsBadge,
              headerEditLink,
            })
          : nothing
      }

      ${
        safeRows.length === 0 && safeHiddenExpertCount > 0
          ? html`
              <div class="sh-expert-only-empty" data-expert-only-notice>
                <span id=${expertNoticeId}>
                  ${rowCtx.t("show_expert_aria", { count: safeHiddenExpertCount })}
                </span>
                ${
                  onEnableExpert
                    ? html`
                        <button
                          type="button"
                          class="kc-btn-secondary"
                          aria-describedby=${expertNoticeId}
                          data-enable-expert-inline
                          @click=${onEnableExpert}
                        >
                          <ha-icon icon="mdi:tune-vertical-variant" aria-hidden="true"></ha-icon>
                          <span>${rowCtx.t("show_expert_toggle", { count: safeHiddenExpertCount })}</span>
                        </button>
                      `
                    : nothing
                }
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
                renderInactiveBucket(bucket, rowCtx, Boolean(forceOpenInactive)),
              )}

              ${_renderSubBlocks(partitioned.subBlocks, rowCtx, subHeadingLevel)}

              ${
                hasInteractiveContent
                  ? renderHardwareBlock(
                      partitioned.hardwareRows,
                      group.deep_link,
                      rowCtx,
                      subHeadingLevel,
                      groupLinkContext,
                    )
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
  if (!Array.isArray(groups) || groups.length === 0) return nothing;
  const addLabel = t("add_in_integration");
  return html`
    <details class="sh-unconfigured" data-unconfigured-modules>
      <summary class="sh-unconfigured-summary">
        <span class="sh-unconfigured-head">
          <ha-icon icon="mdi:plus-circle-outline" aria-hidden="true"></ha-icon>
          <span>${t("unconfigured_heading", { count: groups.length })}</span>
        </span>
        <ha-icon class="sh-unconfigured-chevron" icon="mdi:chevron-down" aria-hidden="true"></ha-icon>
      </summary>
      <ul class="sh-unconfigured-list" role="list">
        ${groups.map((grp) => {
          const rawKey = typeof grp.key === "string" ? grp.key : "";
          const title = _cleanString(grp.title) || rawKey.trim();
          const icon = _cleanString(grp.icon) || "mdi:puzzle-outline";
          const addHint = _cleanString(grp.add_hint);
          return html`
            <li class="sh-unconfigured-item" data-unconfigured-group=${rawKey}>
              <div class="sh-unconfigured-info">
                <span class="sh-unconfigured-title">
                  <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
                  <span>${title}</span>
                </span>
                ${addHint ? html`<span class="sh-unconfigured-hint">${addHint}</span>` : nothing}
              </div>
              ${_renderSafeDeepLink({
                rawHref: grp.deep_link,
                label: addLabel,
                contextLabel: title,
                onDeepLinkClick,
              })}
            </li>
          `;
        })}
      </ul>
    </details>
  `;
}
