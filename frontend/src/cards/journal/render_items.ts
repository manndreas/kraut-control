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
import type { JournalComposerController } from "./composer_controller.ts";
import {
  type EntryEditDraft,
  entryDraftHasContent,
  formatClimateContext,
  formatJournalTimestamp,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalTrichomeDraft,
  tagColor,
  tagIcon,
} from "./formatters.ts";
import type { JournalLightboxController } from "./lightbox_controller.ts";
import {
  renderBodyField,
  renderPhotoPicker,
  renderPickedPhotos,
  renderTagPicker,
  renderTrichomeFields,
} from "./render_form_parts.ts";
import type { TimelinePhaseGroup } from "./timeline.ts";

/** Shared per-render context constructed once in `journal-card.ts` and reused for every row. */
export interface TimelineRowContext {
  payload: JournalPayload;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  showCameraLabel: boolean;
  composer: JournalComposerController;
  lightbox: JournalLightboxController;
  openMenuEntryId: string | null;
  highlightedEntryKey?: string | null;
  expandedBodyIds: ReadonlySet<string>;
  onToggleBody: (entryId: string) => void;
  onToggleEntryMenu: (entryId: string) => void;
  onCloseEntryMenu: (restoreFocus?: boolean) => void;
  onMenuKeyDown: (ev: KeyboardEvent, entryId: string) => void;
  onImageError: (path: string | null | undefined) => void;
}

function _renderInlineEditForm(ctx: TimelineRowContext, draft: EntryEditDraft): TemplateResult {
  const { payload, composer, labels: L } = ctx;
  const entryId = draft.entryId;
  const presetTags = payload.preset_tags || [];
  const snapshots = payload.snapshots || [];

  const showTrichomes = draft.showTrichomes || draft.hadTrichomeReading;
  const editTri = parseOptionalTrichomeDraft(
    draft.trichomeClear,
    draft.trichomeCloudy,
    draft.trichomeAmber,
  );
  const editTriInvalid = showTrichomes && editTri.provided && !editTri.valid;
  const hasContent = entryDraftHasContent({
    text: draft.text,
    body: draft.body,
    snapshotCount: draft.snapshotPaths.length,
    trichomesProvided: showTrichomes && editTri.provided,
    tags: draft.tags,
  });
  const editTsId = `jr-edit-ts-${entryId}`;
  const actionBusy = Boolean(composer.submitting || composer.updatingEntry);

  return html`
    <form
      class="jr-panel jr-inline-edit"
      data-edit-entry-form=${entryId}
      @submit=${(ev: Event) => {
        void composer.saveEntryEdit(ev);
      }}
    >
      <textarea
        class="kc-textarea"
        data-edit-text=${entryId}
        aria-label=${L.note_placeholder}
        placeholder=${L.note_placeholder}
        maxlength="1000"
        .value=${draft.text}
        @input=${(ev: Event) =>
          composer.updateEditingEntry({ text: (ev.target as HTMLTextAreaElement).value })}
      ></textarea>

      ${renderTagPicker({
        entryId,
        draft,
        presetTags,
        labels: L,
        onToggleTag: (tagId) => composer.toggleDraftTag("edit", tagId),
        onToggleMoreTags: () => composer.updateEditingEntry({ showMoreTags: !draft.showMoreTags }),
        onCustomTagInput: (val) => composer.updateEditingEntry({ customTagInput: val }),
        onCommitCustomTag: () => composer.commitDraftCustomTag("edit"),
      })}

      ${
        draft.showBody
          ? renderBodyField({
              entryId,
              value: draft.body,
              labels: L,
              onInput: (body) => composer.updateEditingEntry({ body }),
            })
          : nothing
      }

      ${
        showTrichomes
          ? renderTrichomeFields({
              entryId,
              draft,
              triState: editTri,
              invalid: editTriInvalid,
              showSumHint: true,
              labels: L,
              onChange: (field, val) => composer.updateEditingEntry({ [field]: val }),
            })
          : nothing
      }

      ${renderPhotoPicker({
        entryId,
        open: draft.photoPickerOpen,
        snapshots,
        selectedPaths: draft.snapshotPaths,
        visibleCount: draft.photoPickerVisibleCount,
        mediaUrls: ctx.mediaUrls,
        isMediaFailed: ctx.isMediaFailed,
        labels: L,
        onTogglePhoto: (fp) => composer.toggleDraftPhoto("edit", fp),
        onLoadMore: () =>
          composer.updateEditingEntry({
            photoPickerVisibleCount: draft.photoPickerVisibleCount + PHOTO_PICKER_PAGE_SIZE,
          }),
      })}

      ${renderPickedPhotos({
        entryId,
        snapshotPaths: draft.snapshotPaths,
        snapshots,
        mediaUrls: ctx.mediaUrls,
        labels: L,
        mediaTimelapseExclusions: draft.mediaTimelapseExclusions,
        onToggleTimelapse: (fp) => composer.toggleEditMediaTimelapse(fp),
        onRemove: (fp) => composer.toggleDraftPhoto("edit", fp),
      })}

      <div class="jr-field">
        <label class="kc-field-label" for=${editTsId}>${L.date_time_label}</label>
        <input
          id=${editTsId}
          class="kc-input"
          type="datetime-local"
          data-edit-ts=${entryId}
          .value=${draft.timestampLocal}
          @input=${(ev: Event) =>
            composer.updateEditingEntry({
              timestampLocal: (ev.target as HTMLInputElement).value,
            })}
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
                  @click=${() => composer.updateEditingEntry({ showBody: true })}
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
                  @click=${() => composer.updateEditingEntry({ showTrichomes: true })}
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
                  @click=${() =>
                    composer.updateEditingEntry({ photoPickerOpen: !draft.photoPickerOpen })}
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
            @click=${() => composer.cancelEditEntry(true)}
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
              class=${composer.submitting ? "jr-spin" : ""}
              icon=${composer.submitting ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${composer.submitting ? L.saving : L.save_changes_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

function _renderDeleteConfirmBar(
  ctx: TimelineRowContext,
  entryId: string,
  confirmDelText: string,
  actionBusy: boolean,
): TemplateResult {
  const { composer, labels: L } = ctx;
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
          @click=${() => composer.cancelConfirmDeleteEntry()}
        >
          ${L.cancel_btn}
        </button>
        <button
          type="button"
          class="kc-btn-secondary is-danger"
          data-confirm-entry-yes=${entryId}
          ?disabled=${actionBusy}
          @click=${() => void composer.deleteEntry(entryId)}
        >
          ${L.confirm_yes}
        </button>
      </span>
    </div>
  `;
}

function _renderRowActionMenu(
  ctx: TimelineRowContext,
  item: JournalTimelineItem,
  entryContext: string,
  isEditing: boolean,
  actionBusy: boolean,
): TemplateResult {
  const { lang, composer, labels: L } = ctx;
  const entryId = item.entry_id;
  const isMenuOpen = ctx.openMenuEntryId === entryId;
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
          ctx.onToggleEntryMenu(entryId);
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
              @keydown=${(ev: KeyboardEvent) => ctx.onMenuKeyDown(ev, entryId)}
            >
              <button
                type="button"
                class="jr-row-menu-item ${item.starred ? "is-starred" : ""}"
                role="menuitemcheckbox"
                aria-checked=${item.starred ? "true" : "false"}
                data-star-entry=${entryId}
                ?disabled=${actionBusy}
                @click=${() => {
                  ctx.onCloseEntryMenu(false);
                  void composer.patchEntry(item.entry_id, { starred: !item.starred });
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
                  ctx.onCloseEntryMenu(false);
                  if (composer.editingEntry?.entryId === entryId) {
                    composer.cancelEditEntry(true);
                  } else {
                    composer.startEditEntry(item);
                  }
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
                  ctx.onCloseEntryMenu(false);
                  composer.toggleConfirmDeleteEntry(entryId);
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

export function renderPhaseGroupHeader(
  group: TimelinePhaseGroup,
  ctx: TimelineRowContext,
): TemplateResult | typeof nothing {
  const { composer, labels: L } = ctx;
  const headerEntry = group.headerEntry;
  if (!group.phaseLabel && !headerEntry) return nothing;

  const metaParts = [
    group.durationDays != null ? `${group.durationDays} ${L.days_unit}` : "",
    group.dateRange,
  ]
    .filter(Boolean)
    .join(" · ");

  if (headerEntry) {
    const entryId = headerEntry.entry_id;
    const isEditing = composer.editingEntry?.entryId === entryId;
    const isConfirmingDel = composer.confirmDeleteEntryId === entryId;
    const isMenuOpen = ctx.openMenuEntryId === entryId;
    const isHighlighted = ctx.highlightedEntryKey === entryId;
    const actionBusy = Boolean(composer.submitting || composer.updatingEntry);
    const title = group.phaseLabel || headerEntry.tag_labels?.[0] || L.tab_timeline;
    const entryContext = [title, `${L.day_prefix} ${headerEntry.run_day}`]
      .filter(Boolean)
      .join(", ");

    return html`
      <div
        class="jr-phase-head jr-item is-phase-header ${isEditing ? "is-editing" : ""} ${isMenuOpen ? "is-menu-open" : ""} ${isHighlighted ? "is-highlighted" : ""}"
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
          ${_renderRowActionMenu(ctx, headerEntry, entryContext, isEditing, actionBusy)}
        </div>
        ${
          isEditing && composer.editingEntry
            ? _renderInlineEditForm(ctx, composer.editingEntry)
            : nothing
        }
        ${
          isConfirmingDel
            ? _renderDeleteConfirmBar(ctx, entryId, L.confirm_delete_entry, actionBusy)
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

export function renderTimelineItem(
  item: JournalTimelineItem,
  ctx: TimelineRowContext,
): TemplateResult {
  const { lang, composer, lightbox, labels: L } = ctx;
  const ts = formatJournalTimestamp(item.timestamp_utc, lang);
  const dayPrefix = L.day_prefix;
  const climate = formatClimateContext(item, lang, L.rh_unit);
  const entryId = item.entry_id;
  const mediaList = item.media || [];
  const accent = tagColor(item.primary_tag, mediaList.length > 0);
  const icon = item.primary_icon || tagIcon(item.primary_tag);
  const isEditing = composer.editingEntry?.entryId === entryId;
  const isConfirmingDel = composer.confirmDeleteEntryId === entryId;
  const isMenuOpen = ctx.openMenuEntryId === entryId;
  const isHighlighted = ctx.highlightedEntryKey === entryId;
  const aiMeta = item.ai_metadata || null;
  const isAiEntry = Boolean(aiMeta);
  const hasBody = typeof item.body === "string" && item.body.trim().length > 0;
  const isBodyExpanded = ctx.expandedBodyIds.has(entryId);
  const tags = item.tags || [];
  const tagLabels = item.tag_labels || tags;
  const anyCameraExcluded = mediaList.some(
    (m) => m.source === "camera" && Boolean(m.exclude_from_timelapse),
  );
  const cameraLabels = ctx.showCameraLabel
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
  const actionBusy = Boolean(composer.submitting || composer.updatingEntry);

  return html`
    <div
      class="kc-divider-item jr-item ${isAiEntry ? "is-ai-check" : ""} ${isEditing ? "is-editing" : ""} ${isMenuOpen ? "is-menu-open" : ""} ${isHighlighted ? "is-highlighted" : ""}"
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
          isEditing && composer.editingEntry
            ? _renderInlineEditForm(ctx, composer.editingEntry)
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
                        @click=${() => ctx.onToggleBody(entryId)}
                      >
                        <ha-icon
                          icon=${isBodyExpanded ? "mdi:chevron-up" : "mdi:chevron-down"}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>${isBodyExpanded ? L.body_hide : L.body_show}</span>
                      </button>
                      ${
                        isBodyExpanded
                          ? html`<div class="kc-md jr-ai-body-md" data-body-content=${entryId}>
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

        ${isConfirmingDel ? _renderDeleteConfirmBar(ctx, entryId, confirmDelText, actionBusy) : nothing}
      </div>

      ${(() => {
        if (isEditing) return nothing;
        const urls = mediaList
          .map((m) => m.image_url)
          .filter((u): u is string => typeof u === "string" && u.length > 0);
        if (urls.length === 0) return nothing;
        const renderThumb = (u: string, label: string, extraCls = "") => {
          const src = ctx.mediaUrls[u];
          const failed = Boolean(ctx.isMediaFailed?.(u));
          return html`
            <button
              type="button"
              class="jr-inline-photo ${extraCls}"
              data-media-path=${u}
              aria-label=${label}
              @click=${() => lightbox.openPhotoUrl(item, u)}
            >
              ${
                src
                  ? html`<img
                    src=${src}
                    alt=${item.phase_label}
                    @error=${() => ctx.onImageError(u)}
                  />`
                  : html`<ha-icon
                    icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                    aria-hidden="true"
                  ></ha-icon>`
              }
            </button>
          `;
        };
        if (urls.length === 1) {
          return renderThumb(urls[0], `${L.open_photo}${formatDashSep(lang)}${entryContext}`);
        }
        return html`
          <div class="jr-inline-photos" data-multi-photo-strip="true">
            ${urls.map((u, idx) =>
              renderThumb(
                u,
                `${L.open_photo} ${idx + 1}/${urls.length}${formatDashSep(lang)}${entryContext}`,
                "is-multi",
              ),
            )}
          </div>
        `;
      })()}

      ${_renderRowActionMenu(ctx, item, entryContext, isEditing, actionBusy)}
    </div>
  `;
}
