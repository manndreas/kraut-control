/**
 * Pure Lit template renderer for unified Grow Journal timeline rows.
 *
 * Every entry — whether manual note, camera snapshot, trichome check, AI Grow
 * Check, or phase change — uses the exact same visual anatomy, inline editor,
 * star toggle, and delete confirmation.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { renderSafeMarkdownHtml } from "../../markdown.ts";
import { formatDashSep } from "../../shared/format.ts";
import { renderTrichomeBar } from "../../shared/trichome.ts";
import type { JournalPayload, JournalTimelineItem } from "../../types.ts";
import {
  type EntryEditDraft,
  formatClimateContext,
  formatJournalTimestamp,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  tagColor,
  tagIcon,
} from "./formatters.ts";
import type { TimelinePhaseGroup } from "./timeline.ts";

export interface TimelineItemProps {
  item: JournalTimelineItem;
  payload: JournalPayload;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  showCameraLabel: boolean;
  editingEntry: EntryEditDraft | null;
  confirmDeleteEntryId: string | null;
  openMenuEntryId: string | null;
  expandedBodyIds?: ReadonlySet<string>;
  submitting: boolean;
  updatingEntry?: boolean;
  onToggleBody?: (entryId: string) => void;
  onToggleEntryMenu: (entryId: string) => void;
  onCloseEntryMenu: (restoreFocus?: boolean) => void;
  onMenuKeyDown: (ev: KeyboardEvent, entryId: string) => void;
  onToggleStarEntry: (item: JournalTimelineItem) => void;
  onToggleEditEntry: (item: JournalTimelineItem) => void;
  onCancelEditEntry: () => void;
  onUpdateEditField: <K extends keyof EntryEditDraft>(key: K, value: EntryEditDraft[K]) => void;
  onToggleEditTag: (tagId: string) => void;
  onCommitEditCustomTag: () => void;
  onToggleEditPhoto: (filePath: string) => void;
  onToggleEditMediaTimelapse: (filePath: string) => void;
  onSubmitEditEntry: (ev: Event) => void;
  onToggleConfirmDeleteEntry: (entryId: string) => void;
  onCancelDeleteEntry: () => void;
  onConfirmDeleteEntry: (entryId: string) => void;
  onOpenPhotoLightbox: (item: JournalTimelineItem, specificUrl?: string | null) => void;
  onImageError: (path: string | null | undefined) => void;
}

function _renderInlineEditForm(props: TimelineItemProps, draft: EntryEditDraft): TemplateResult {
  const { payload, labels: L } = props;
  const entryId = draft.entryId;
  const presetTags = payload.preset_tags || [];
  const presetLowerSet = new Set(presetTags.map((t) => t.id.toLowerCase()));
  const customTags = draft.tags.filter((t) => !presetLowerSet.has(t.toLowerCase()));
  const snapshots = payload.snapshots || [];
  const snapByPath = new Map(snapshots.map((s) => [s.file_path, s]));
  const selectedPhotoSet = new Set(draft.snapshotPaths);
  const maxPhotosReached = draft.snapshotPaths.length >= MAX_JOURNAL_SNAPSHOT_PATHS;
  const maxTagsReached = draft.tags.length >= MAX_JOURNAL_TAGS;

  const showTrichomes = draft.showTrichomes || draft.hadTrichomeReading;
  const editTri = parseOptionalTrichomeDraft(
    draft.trichomeClear,
    draft.trichomeCloudy,
    draft.trichomeAmber,
  );
  const editTriInvalid = showTrichomes && editTri.provided && !editTri.valid;
  const hasContent = Boolean(
    draft.text.trim() ||
      draft.body.trim() ||
      draft.snapshotPaths.length > 0 ||
      (showTrichomes && editTri.provided) ||
      draft.tags.includes("phase_change"),
  );
  const editTsId = `jr-edit-ts-${entryId}`;
  const editBodyId = `jr-edit-body-${entryId}`;
  const editCustomTagId = `jr-edit-tag-in-${entryId}`;
  const actionBusy = Boolean(props.submitting || props.updatingEntry);
  const { visiblePresets, hiddenCount } = partitionPresetTags(
    presetTags,
    draft.tags,
    draft.showMoreTags,
  );
  const showMoreToggle = hiddenCount > 0 || !maxTagsReached || draft.showMoreTags;

  return html`
    <form
      class="jr-panel jr-inline-edit"
      data-edit-entry-form=${entryId}
      @submit=${props.onSubmitEditEntry}
    >
      <textarea
        class="kc-textarea"
        data-edit-text=${entryId}
        aria-label=${L.note_placeholder}
        placeholder=${L.note_placeholder}
        maxlength="1000"
        .value=${draft.text}
        @input=${(ev: Event) =>
          props.onUpdateEditField("text", (ev.target as HTMLTextAreaElement).value)}
      ></textarea>

      <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
        ${visiblePresets.map((tag) => {
          const cColor = tagColor(tag.id);
          const cIcon = tagIcon(tag.id, tag.icon);
          const sel = draft.tags.some((t) => t.toLowerCase() === tag.id.toLowerCase());
          return html`
            <button
              type="button"
              class="kc-chip is-filter jr-cat-pill ${sel ? "is-selected" : ""}"
              style="--cat-color: ${cColor}"
              data-edit-tag=${tag.id}
              aria-pressed=${sel ? "true" : "false"}
              ?disabled=${!sel && maxTagsReached}
              @click=${() => props.onToggleEditTag(tag.id)}
            >
              <ha-icon icon=${cIcon} aria-hidden="true"></ha-icon>
              <span class="kc-chip-truncate">${tag.label}</span>
            </button>
          `;
        })}
        ${customTags.map(
          (tag) => html`
            <button
              type="button"
              class="kc-chip is-filter jr-cat-pill is-selected"
              style="--cat-color: #607d8b"
              data-edit-tag=${tag}
              aria-pressed="true"
              aria-label=${`${L.remove_tag_btn}: ${tag}`}
              title=${`${L.remove_tag_btn}: ${tag}`}
              @click=${() => props.onToggleEditTag(tag)}
            >
              <ha-icon icon="mdi:tag-outline" aria-hidden="true"></ha-icon>
              <span class="kc-chip-truncate">${tag}</span>
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          `,
        )}
        ${
          showMoreToggle
            ? html`
              <button
                type="button"
                class="kc-chip is-filter jr-more-tags-btn"
                data-edit-more-tags=${entryId}
                aria-expanded=${draft.showMoreTags ? "true" : "false"}
                @click=${() => props.onUpdateEditField("showMoreTags", !draft.showMoreTags)}
              >
                <ha-icon
                  icon=${draft.showMoreTags ? "mdi:chevron-up" : "mdi:plus"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${draft.showMoreTags ? L.fewer_tags_btn : L.more_tags_btn}</span>
              </button>
            `
            : nothing
        }
      </div>

      ${
        draft.showMoreTags && !maxTagsReached
          ? html`
            <div class="jr-custom-tag-row">
              <input
                id=${editCustomTagId}
                class="kc-input jr-custom-tag-input"
                type="text"
                maxlength="32"
                data-edit-custom-tag=${entryId}
                aria-label=${L.custom_tag_placeholder}
                placeholder=${L.custom_tag_placeholder}
                .value=${draft.customTagInput}
                @input=${(ev: Event) =>
                  props.onUpdateEditField("customTagInput", (ev.target as HTMLInputElement).value)}
                @keydown=${(ev: KeyboardEvent) => {
                  if (ev.key === "Enter" || ev.key === ",") {
                    ev.preventDefault();
                    props.onCommitEditCustomTag();
                  }
                }}
              />
              <button
                type="button"
                class="kc-btn-secondary"
                data-edit-add-tag=${entryId}
                ?disabled=${!draft.customTagInput.trim()}
                @click=${props.onCommitEditCustomTag}
              >
                <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                <span>${L.add_tag_btn}</span>
              </button>
            </div>
          `
          : nothing
      }

      ${
        draft.showBody
          ? html`
            <div class="jr-field">
              <label class="kc-field-label" for=${editBodyId}>${L.body_label}</label>
              <textarea
                id=${editBodyId}
                class="kc-textarea jr-body-textarea"
                data-edit-body=${entryId}
                maxlength="8000"
                placeholder=${L.body_placeholder}
                .value=${draft.body}
                @input=${(ev: Event) =>
                  props.onUpdateEditField("body", (ev.target as HTMLTextAreaElement).value)}
              ></textarea>
            </div>
          `
          : nothing
      }

      ${
        showTrichomes
          ? (
              () => {
                const clearId = `jr-edit-tri-clear-${entryId}`;
                const cloudyId = `jr-edit-tri-cloudy-${entryId}`;
                const amberId = `jr-edit-tri-amber-${entryId}`;
                const errId = `jr-edit-tri-err-${entryId}`;
                return html`
                <div class="jr-trichome-box" data-edit-trichomes=${entryId}>
                  <div class="jr-trichome-grid">
                    <div class="jr-field">
                      <label class="kc-field-label" for=${clearId}>${L.trichome_clear} (%)</label>
                      <input
                        id=${clearId}
                        class="kc-input kc-tabular"
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        data-edit-tri="clear"
                        aria-invalid=${editTriInvalid ? "true" : nothing}
                        aria-describedby=${editTriInvalid ? errId : nothing}
                        .value=${draft.trichomeClear}
                        @input=${(ev: Event) =>
                          props.onUpdateEditField(
                            "trichomeClear",
                            (ev.target as HTMLInputElement).value,
                          )}
                      />
                    </div>
                    <div class="jr-field">
                      <label class="kc-field-label" for=${cloudyId}>${L.trichome_cloudy} (%)</label>
                      <input
                        id=${cloudyId}
                        class="kc-input kc-tabular"
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        data-edit-tri="cloudy"
                        aria-invalid=${editTriInvalid ? "true" : nothing}
                        aria-describedby=${editTriInvalid ? errId : nothing}
                        .value=${draft.trichomeCloudy}
                        @input=${(ev: Event) =>
                          props.onUpdateEditField(
                            "trichomeCloudy",
                            (ev.target as HTMLInputElement).value,
                          )}
                      />
                    </div>
                    <div class="jr-field">
                      <label class="kc-field-label" for=${amberId}>${L.trichome_amber} (%)</label>
                      <input
                        id=${amberId}
                        class="kc-input kc-tabular"
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        data-edit-tri="amber"
                        aria-invalid=${editTriInvalid ? "true" : nothing}
                        aria-describedby=${editTriInvalid ? errId : nothing}
                        .value=${draft.trichomeAmber}
                        @input=${(ev: Event) =>
                          props.onUpdateEditField(
                            "trichomeAmber",
                            (ev.target as HTMLInputElement).value,
                          )}
                      />
                    </div>
                  </div>
                  ${
                    editTriInvalid
                      ? html`<span id=${errId} class="jr-trichome-err" role="alert">${L.trichome_sum_hint}</span>`
                      : nothing
                  }
                </div>
              `;
              }
            )()
          : nothing
      }

      ${
        draft.snapshotPaths.length > 0
          ? html`
            <div class="jr-picked-strip" data-edit-media-strip=${entryId}>
              ${draft.snapshotPaths.map((fp) => {
                const snap = snapByPath.get(fp);
                const thumbUrl = snap?.image_url ? props.mediaUrls[snap.image_url] : null;
                const label = snap
                  ? `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`
                  : fp.split("/").pop() || fp;
                const isCamera = snap
                  ? snap.source === "camera"
                  : fp in draft.mediaTimelapseExclusions;
                const isExcluded = Boolean(draft.mediaTimelapseExclusions[fp]);
                return html`
                  <span
                    class="kc-chip jr-picked-chip"
                    data-edit-media-path=${fp}
                    data-media-path=${snap?.image_url || nothing}
                  >
                    ${
                      thumbUrl
                        ? html`<img class="jr-picked-thumb" src=${thumbUrl} alt=${label} />`
                        : html`<ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>`
                    }
                    <span class="jr-picked-label">${label}</span>
                    ${
                      isCamera
                        ? html`
                          <button
                            type="button"
                            class="jr-picked-remove ${isExcluded ? "is-excluded" : ""}"
                            data-edit-toggle-timelapse=${fp}
                            aria-pressed=${isExcluded ? "true" : "false"}
                            aria-label=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                            title=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                            @click=${() => props.onToggleEditMediaTimelapse(fp)}
                          >
                            <ha-icon
                              icon=${isExcluded ? "mdi:movie-off-outline" : "mdi:movie-open-outline"}
                              aria-hidden="true"
                            ></ha-icon>
                          </button>
                        `
                        : nothing
                    }
                    <button
                      type="button"
                      class="jr-picked-remove"
                      data-edit-remove-photo=${fp}
                      aria-label=${L.remove_photo_link}
                      @click=${() => props.onToggleEditPhoto(fp)}
                    >
                      <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                    </button>
                  </span>
                `;
              })}
            </div>
          `
          : nothing
      }

      ${
        draft.photoPickerOpen && snapshots.length > 0
          ? (
              () => {
                const reversed = [...snapshots].reverse();
                const visible = reversed.slice(0, draft.photoPickerVisibleCount);
                const hasMore = reversed.length > visible.length;
                return html`
                <div class="jr-photo-picker" data-edit-photo-picker=${entryId}>
                  <div class="jr-photo-picker-hint">
                    ${
                      maxPhotosReached
                        ? L.photo_picker_max_reached.replace(
                            "{max}",
                            String(MAX_JOURNAL_SNAPSHOT_PATHS),
                          )
                        : L.photo_picker_hint.replace("{max}", String(MAX_JOURNAL_SNAPSHOT_PATHS))
                    }
                  </div>
                  <div class="jr-photo-picker-grid">
                    ${visible.map((snap) => {
                      const isSel = selectedPhotoSet.has(snap.file_path);
                      const thumb = snap.image_url ? props.mediaUrls[snap.image_url] : null;
                      const lbl = `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`;
                      return html`
                        <button
                          type="button"
                          class="jr-picker-tile ${isSel ? "is-selected" : ""}"
                          data-edit-pick-snapshot=${snap.file_path}
                          data-media-path=${snap.image_url || nothing}
                          aria-pressed=${isSel ? "true" : "false"}
                          ?disabled=${!isSel && maxPhotosReached}
                          @click=${() => props.onToggleEditPhoto(snap.file_path)}
                        >
                          <span class="jr-picker-media">
                            ${
                              thumb
                                ? html`<img src=${thumb} alt=${lbl} />`
                                : html`<ha-icon
                                  icon=${
                                    props.isMediaFailed?.(snap.image_url)
                                      ? "mdi:image-broken-variant"
                                      : "mdi:camera-outline"
                                  }
                                  aria-hidden="true"
                                ></ha-icon>`
                            }
                            ${
                              isSel
                                ? html`<span class="jr-picker-check" aria-hidden="true">
                                  <ha-icon icon="mdi:check"></ha-icon>
                                </span>`
                                : nothing
                            }
                          </span>
                          <span class="jr-picker-caption kc-tabular">${lbl}</span>
                        </button>
                      `;
                    })}
                  </div>
                  ${
                    hasMore
                      ? html`
                        <div class="jr-picker-more">
                          <span class="kc-tabular">
                            ${L.showing_count
                              .replace("{shown}", String(visible.length))
                              .replace("{total}", String(reversed.length))}
                          </span>
                          <button
                            type="button"
                            class="kc-btn-secondary"
                            data-edit-picker-load-more=${entryId}
                            @click=${() =>
                              props.onUpdateEditField(
                                "photoPickerVisibleCount",
                                draft.photoPickerVisibleCount + PHOTO_PICKER_PAGE_SIZE,
                              )}
                          >
                            ${L.load_more}
                          </button>
                        </div>
                      `
                      : nothing
                  }
                </div>
              `;
              }
            )()
          : nothing
      }

      <div class="jr-field">
        <label class="kc-field-label" for=${editTsId}>${L.date_time_label}</label>
        <input
          id=${editTsId}
          class="kc-input"
          type="datetime-local"
          data-edit-ts=${entryId}
          .value=${draft.timestampLocal}
          @input=${(ev: Event) =>
            props.onUpdateEditField("timestampLocal", (ev.target as HTMLInputElement).value)}
        />
      </div>

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          ${
            !draft.showBody
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-edit-toggle-body=${entryId}
                  @click=${() => props.onUpdateEditField("showBody", true)}
                >
                  <ha-icon icon="mdi:text-long" aria-hidden="true"></ha-icon>
                  <span>${L.body_toggle_add}</span>
                </button>
              `
              : nothing
          }
          ${
            !showTrichomes
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-edit-toggle-trichomes=${entryId}
                  @click=${() => props.onUpdateEditField("showTrichomes", true)}
                >
                  <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
                  <span>${L.trichome_toggle_add}</span>
                </button>
              `
              : nothing
          }
          ${
            snapshots.length > 0
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ${draft.photoPickerOpen ? "is-active" : ""}"
                  data-edit-toggle-photos=${entryId}
                  aria-expanded=${draft.photoPickerOpen ? "true" : "false"}
                  @click=${() => props.onUpdateEditField("photoPickerOpen", !draft.photoPickerOpen)}
                >
                  <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                  <span>${L.pick_photos_btn}</span>
                </button>
              `
              : nothing
          }
        </div>
        <div class="jr-form-btns">
          <button
            type="button"
            class="kc-btn-secondary"
            @click=${props.onCancelEditEntry}
          >
            ${L.cancel_btn}
          </button>
          <button
            type="submit"
            class="kc-btn-tonal"
            data-save-entry-edit=${entryId}
            ?disabled=${actionBusy || !hasContent || editTriInvalid}
          >
            <ha-icon
              class=${props.submitting ? "jr-spin" : ""}
              icon=${props.submitting ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${props.submitting ? L.saving : L.save_changes_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

function _renderDeleteConfirmBar(
  props: TimelineItemProps,
  entryId: string,
  confirmDelText: string,
  actionBusy: boolean,
): TemplateResult {
  const L = props.labels;
  return html`
    <div
      class="kc-confirm-bar is-danger jr-confirm-bar"
      role="region"
      aria-label=${confirmDelText}
      data-confirm-delete-entry=${entryId}
    >
      <span>${confirmDelText}</span>
      <span class="kc-confirm-actions jr-confirm-actions">
        <button
          type="button"
          class="kc-btn-secondary"
          data-confirm-entry-cancel=${entryId}
          ?disabled=${actionBusy}
          @click=${props.onCancelDeleteEntry}
        >
          ${L.cancel_btn}
        </button>
        <button
          type="button"
          class="kc-btn-secondary is-danger"
          data-confirm-entry-yes=${entryId}
          ?disabled=${actionBusy}
          @click=${() => props.onConfirmDeleteEntry(entryId)}
        >
          ${L.confirm_yes}
        </button>
      </span>
    </div>
  `;
}

function _renderRowActionMenu(
  props: TimelineItemProps,
  item: JournalTimelineItem,
  entryContext: string,
  isEditing: boolean,
  actionBusy: boolean,
): TemplateResult {
  const { lang, labels: L } = props;
  const entryId = item.entry_id;
  const isMenuOpen = props.openMenuEntryId === entryId;
  const menuLabel = `${L.entry_actions_btn}${formatDashSep(lang)}${entryContext}`;

  return html`
    <div class="jr-item-menu-wrap ${isMenuOpen ? "is-open" : ""}">
      <button
        type="button"
        class="kc-icon-btn jr-row-menu-btn ${isMenuOpen ? "is-active" : ""}"
        data-entry-menu-toggle=${entryId}
        aria-haspopup="menu"
        aria-expanded=${isMenuOpen ? "true" : "false"}
        aria-label=${menuLabel}
        title=${L.entry_actions_btn}
        @click=${(ev: Event) => {
          ev.stopPropagation();
          props.onToggleEntryMenu(entryId);
        }}
      >
        <ha-icon icon="mdi:dots-vertical" aria-hidden="true"></ha-icon>
      </button>
      ${
        isMenuOpen
          ? html`
            <div
              class="jr-row-menu"
              role="menu"
              data-entry-menu=${entryId}
              aria-label=${menuLabel}
              @click=${(ev: Event) => ev.stopPropagation()}
              @keydown=${(ev: KeyboardEvent) => props.onMenuKeyDown(ev, entryId)}
            >
              <button
                type="button"
                class="jr-row-menu-item ${item.starred ? "is-starred" : ""}"
                role="menuitemcheckbox"
                aria-checked=${item.starred ? "true" : "false"}
                data-star-entry=${entryId}
                ?disabled=${actionBusy}
                @click=${() => {
                  props.onCloseEntryMenu(false);
                  props.onToggleStarEntry(item);
                }}
              >
                <ha-icon
                  icon=${item.starred ? "mdi:star" : "mdi:star-outline"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${item.starred ? L.unstar_entry : L.star_entry}</span>
              </button>
              <button
                type="button"
                class="jr-row-menu-item"
                role="menuitem"
                data-edit-entry=${entryId}
                aria-expanded=${isEditing ? "true" : "false"}
                @click=${() => {
                  props.onCloseEntryMenu(false);
                  props.onToggleEditEntry(item);
                }}
              >
                <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
                <span>${L.edit_entry_btn}</span>
              </button>
              <button
                type="button"
                class="jr-row-menu-item is-danger"
                role="menuitem"
                data-delete-entry=${entryId}
                @click=${() => {
                  props.onCloseEntryMenu(false);
                  props.onToggleConfirmDeleteEntry(entryId);
                }}
              >
                <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                <span>${L.delete_entry_btn}</span>
              </button>
            </div>
          `
          : nothing
      }
    </div>
  `;
}

export interface PhaseGroupHeaderProps {
  group: TimelinePhaseGroup;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  headerItemProps?: TimelineItemProps | null;
}

export function renderPhaseGroupHeader(
  props: PhaseGroupHeaderProps,
): TemplateResult | typeof nothing {
  const { group, labels: L, headerItemProps } = props;
  const headerEntry = group.headerEntry;
  if (!group.phaseLabel && !headerEntry) return nothing;

  const metaParts = [
    group.durationDays != null ? `${group.durationDays} ${L.days_unit}` : "",
    group.dateRange,
  ]
    .filter(Boolean)
    .join(" · ");

  if (headerEntry && headerItemProps) {
    const entryId = headerEntry.entry_id;
    const isEditing = headerItemProps.editingEntry?.entryId === entryId;
    const isConfirmingDel = headerItemProps.confirmDeleteEntryId === entryId;
    const isMenuOpen = headerItemProps.openMenuEntryId === entryId;
    const actionBusy = Boolean(headerItemProps.submitting || headerItemProps.updatingEntry);
    const title = group.phaseLabel || headerEntry.tag_labels?.[0] || L.tab_timeline;
    const entryContext = [title, `${L.day_prefix} ${headerEntry.run_day}`]
      .filter(Boolean)
      .join(", ");

    return html`
      <div
        class="jr-phase-head jr-item is-phase-header ${isEditing ? "is-editing" : ""} ${isMenuOpen ? "is-menu-open" : ""}"
        data-phase-group=${group.phase || nothing}
        data-entry-id=${entryId}
      >
        <div class="jr-phase-head-row">
          <div class="jr-phase-head-info">
            <span class="jr-phase-dot" style="--phase-color: ${group.color}" aria-hidden="true"></span>
            <span class="jr-phase-title">${title}</span>
            ${
              headerEntry.starred
                ? html`<ha-icon
                  class="jr-starred-mark"
                  icon="mdi:star"
                  role="img"
                  aria-label=${L.filter_starred}
                  title=${L.filter_starred}
                ></ha-icon>`
                : nothing
            }
            ${
              metaParts
                ? html`<span class="jr-phase-meta kc-tabular">· ${metaParts}</span>`
                : nothing
            }
            ${
              headerEntry.text && !isEditing
                ? html`<span class="jr-phase-note">· ${headerEntry.text}</span>`
                : nothing
            }
          </div>
          ${_renderRowActionMenu(headerItemProps, headerEntry, entryContext, isEditing, actionBusy)}
        </div>
        ${
          isEditing && headerItemProps.editingEntry
            ? _renderInlineEditForm(headerItemProps, headerItemProps.editingEntry)
            : nothing
        }
        ${
          isConfirmingDel
            ? _renderDeleteConfirmBar(headerItemProps, entryId, L.confirm_delete_entry, actionBusy)
            : nothing
        }
      </div>
    `;
  }

  return html`
    <div class="jr-phase-head" data-phase-group=${group.phase || nothing}>
      <div class="jr-phase-head-row">
        <div class="jr-phase-head-info">
          <span class="jr-phase-dot" style="--phase-color: ${group.color}" aria-hidden="true"></span>
          <span class="jr-phase-title">${group.phaseLabel}</span>
          ${metaParts ? html`<span class="jr-phase-meta kc-tabular">· ${metaParts}</span>` : nothing}
        </div>
      </div>
    </div>
  `;
}

export function renderTimelineItem(props: TimelineItemProps): TemplateResult {
  const { item, lang, labels: L } = props;
  const ts = formatJournalTimestamp(item.timestamp_utc, lang);
  const dayPrefix = L.day_prefix;
  const climate = formatClimateContext(item, lang, L.rh_unit);
  const entryId = item.entry_id;
  const mediaList = item.media || [];
  const accent = tagColor(item.primary_tag, mediaList.length > 0);
  const icon = item.primary_icon || tagIcon(item.primary_tag);
  const isEditing = props.editingEntry?.entryId === entryId;
  const isConfirmingDel = props.confirmDeleteEntryId === entryId;
  const isMenuOpen = props.openMenuEntryId === entryId;
  const aiMeta = item.ai_metadata || null;
  const isAiEntry = Boolean(aiMeta);
  const hasBody = typeof item.body === "string" && item.body.trim().length > 0;
  const isBodyExpanded = Boolean(props.expandedBodyIds?.has(entryId));
  const tags = item.tags || [];
  const tagLabels = item.tag_labels || tags;
  const anyCameraExcluded = mediaList.some(
    (m) => m.source === "camera" && Boolean(m.exclude_from_timelapse),
  );
  const cameraLabels = props.showCameraLabel
    ? [...new Set(mediaList.map((m) => m.camera_label).filter(Boolean) as string[])]
    : [];
  const primaryTitle = tagLabels[0] || `${dayPrefix} ${item.run_day}`;
  const entryContext = [primaryTitle, `${dayPrefix} ${item.run_day}`, item.phase_label]
    .filter(Boolean)
    .join(", ");
  const whenParts = [tags.length > 0 ? `${dayPrefix} ${item.run_day}` : "", ts]
    .filter(Boolean)
    .join(" · ");
  const confirmDelText =
    mediaList.length > 0 ? L.confirm_delete_entry_with_photos : L.confirm_delete_entry;
  const actionBusy = Boolean(props.submitting || props.updatingEntry);

  return html`
    <div
      class="kc-divider-item jr-item ${isAiEntry ? "is-ai-check" : ""} ${isEditing ? "is-editing" : ""} ${isMenuOpen ? "is-menu-open" : ""}"
      style="--item-accent: ${accent}"
      data-entry-id=${entryId}
      data-ai-entry=${isAiEntry ? "true" : nothing}
    >
      <div class="jr-item-icon" aria-hidden="true">
        <ha-icon icon=${icon}></ha-icon>
      </div>
      <div class="jr-item-body">
        <div class="jr-item-head">
          <div class="jr-item-meta">
            ${
              tags.length > 0
                ? html`
                  <span class="jr-item-title">${tagLabels[0]}</span>
                  ${tags.slice(1).map((t, idx) => {
                    const lbl = tagLabels[idx + 1] || t;
                    return html`<span class="kc-chip is-compact is-muted jr-extra-tag-pill" data-entry-tag=${t}><span class="kc-chip-truncate">${lbl}</span></span>`;
                  })}
                `
                : html`<span class="jr-item-title kc-tabular">${dayPrefix} ${item.run_day}</span>`
            }
            ${
              item.starred
                ? html`<ha-icon
                  class="jr-starred-mark"
                  icon="mdi:star"
                  role="img"
                  aria-label=${L.filter_starred}
                  title=${L.filter_starred}
                ></ha-icon>`
                : nothing
            }
            ${
              isAiEntry
                ? html`<span class="kc-chip is-compact jr-ai-badge" data-ai-badge="true">
                  <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
                  <span>${L.ai_generated_badge}</span>
                </span>`
                : nothing
            }
            ${cameraLabels.map(
              (camLabel) =>
                html`<span class="kc-chip is-compact is-muted jr-cam-pill"><span class="kc-chip-truncate">${camLabel}</span></span>`,
            )}
            ${
              anyCameraExcluded
                ? html`<ha-icon
                  class="jr-inline-excluded"
                  icon="mdi:movie-off-outline"
                  role="img"
                  title=${L.excluded_from_timelapse_badge}
                  aria-label=${L.excluded_from_timelapse_badge}
                ></ha-icon>`
                : nothing
            }
          </div>
          ${whenParts ? html`<span class="jr-item-when kc-tabular">${whenParts}</span>` : nothing}
        </div>

        ${
          isEditing && props.editingEntry
            ? _renderInlineEditForm(props, props.editingEntry)
            : html`
              ${
                item.trichome_reading
                  ? html`
                    <div class="jr-trichome-readout" data-trichome-reading=${entryId}>
                      ${renderTrichomeBar({
                        clearPct: item.trichome_reading.clear_pct,
                        cloudyPct: item.trichome_reading.cloudy_pct,
                        amberPct: item.trichome_reading.amber_pct,
                        barClass: "jr-trichome-bar",
                      })}
                      <span class="jr-trichome-summary kc-tabular">
                        ${L.trichome_summary
                          .replace("{clear}", String(item.trichome_reading.clear_pct))
                          .replace("{cloudy}", String(item.trichome_reading.cloudy_pct))
                          .replace("{amber}", String(item.trichome_reading.amber_pct))}
                      </span>
                    </div>
                  `
                  : nothing
              }
              ${item.text ? html`<div class="jr-item-text">${item.text}</div>` : nothing}
              ${
                hasBody
                  ? html`
                    <div class="jr-ai-body-wrap">
                      <button
                        type="button"
                        class="jr-link-btn jr-ai-body-toggle"
                        data-toggle-body=${entryId}
                        aria-expanded=${isBodyExpanded ? "true" : "false"}
                        @click=${() => props.onToggleBody?.(entryId)}
                      >
                        <ha-icon
                          icon=${isBodyExpanded ? "mdi:chevron-up" : "mdi:chevron-down"}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>${isBodyExpanded ? L.body_hide : L.body_show}</span>
                      </button>
                      ${
                        isBodyExpanded
                          ? html`<div class="jr-ai-body-md" data-body-content=${entryId}>
                            ${unsafeHTML(renderSafeMarkdownHtml(item.body || ""))}
                          </div>`
                          : nothing
                      }
                    </div>
                  `
                  : nothing
              }
              ${
                aiMeta
                  ? html`
                    <details class="jr-ai-provenance" data-ai-provenance=${entryId}>
                      <summary>${L.ai_provenance_toggle}</summary>
                      <dl class="jr-ai-prov-list">
                        ${
                          aiMeta.ai_task_entity
                            ? html`<dt>${L.ai_prov_model}</dt><dd><code>${aiMeta.ai_task_entity}</code></dd>`
                            : nothing
                        }
                        ${
                          aiMeta.focus
                            ? html`<dt>${L.ai_prov_focus}</dt><dd>${aiMeta.focus}</dd>`
                            : nothing
                        }
                        ${
                          Array.isArray(aiMeta.included_sections) &&
                          aiMeta.included_sections.length > 0
                            ? html`<dt>${L.ai_prov_sections}</dt><dd>${aiMeta.included_sections.join(", ")}</dd>`
                            : nothing
                        }
                        ${
                          aiMeta.language
                            ? html`<dt>${L.ai_prov_language}</dt><dd>${aiMeta.language}</dd>`
                            : nothing
                        }
                        ${
                          aiMeta.camera_attached
                            ? html`<dt>${L.ai_prov_camera}</dt><dd>${L.ai_prov_camera_yes}</dd>`
                            : nothing
                        }
                        ${
                          typeof aiMeta.turn_count === "number" && aiMeta.turn_count > 1
                            ? html`<dt>${L.ai_prov_turns}</dt><dd>${aiMeta.turn_count}</dd>`
                            : nothing
                        }
                      </dl>
                    </details>
                  `
                  : nothing
              }
            `
        }

        ${climate ? html`<div class="jr-item-climate kc-tabular">${climate}</div>` : nothing}

        ${isConfirmingDel ? _renderDeleteConfirmBar(props, entryId, confirmDelText, actionBusy) : nothing}
      </div>

      ${(() => {
        if (isEditing) return nothing;
        const urls = mediaList
          .map((m) => m.image_url)
          .filter((u): u is string => typeof u === "string" && u.length > 0);
        if (urls.length === 0) return nothing;
        if (urls.length === 1) {
          const u = urls[0];
          const src = props.mediaUrls[u];
          const failed = Boolean(props.isMediaFailed?.(u));
          return html`
            <button
              type="button"
              class="jr-inline-photo"
              data-media-path=${u}
              aria-label=${`${L.open_photo}${formatDashSep(lang)}${entryContext}`}
              @click=${() => props.onOpenPhotoLightbox(item, u)}
            >
              ${
                src
                  ? html`<img
                    src=${src}
                    alt=${item.phase_label}
                    @error=${() => props.onImageError(u)}
                  />`
                  : html`<ha-icon
                    icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                    aria-hidden="true"
                  ></ha-icon>`
              }
            </button>
          `;
        }
        return html`
          <div class="jr-inline-photos" data-multi-photo-strip="true">
            ${urls.map((u, idx) => {
              const src = props.mediaUrls[u];
              const failed = Boolean(props.isMediaFailed?.(u));
              return html`
                <button
                  type="button"
                  class="jr-inline-photo is-multi"
                  data-media-path=${u}
                  aria-label=${`${L.open_photo} ${idx + 1}/${urls.length}${formatDashSep(lang)}${entryContext}`}
                  @click=${() => props.onOpenPhotoLightbox(item, u)}
                >
                  ${
                    src
                      ? html`<img
                        src=${src}
                        alt=${item.phase_label}
                        @error=${() => props.onImageError(u)}
                      />`
                      : html`<ha-icon
                        icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                        aria-hidden="true"
                      ></ha-icon>`
                  }
                </button>
              `;
            })}
          </div>
        `;
      })()}

      ${_renderRowActionMenu(props, item, entryContext, isEditing, actionBusy)}
    </div>
  `;
}
