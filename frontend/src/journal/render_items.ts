/**
 * Pure Lit template renderer for individual Grow Journal timeline rows
 * (quiet phase chapter dividers, standalone snapshots, and journal notes
 * with MDI category icons, inline edit, and delete confirmation).
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../generated/card_i18n.ts";
import type { JournalPayload, JournalTimelineItem } from "../types.ts";
import {
  CAT_COLORS,
  categoryIcon,
  type EntryEditDraft,
  formatClimateContext,
  formatJournalTimestamp,
} from "./formatters.ts";
import { phaseColor } from "./timeline.ts";

export interface TimelineItemProps {
  item: JournalTimelineItem;
  payload: JournalPayload;
  lang: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  mediaUrls: Record<string, string>;
  editingEntry: EntryEditDraft | null;
  confirmDeleteEntryId: string | null;
  confirmDeleteSnapshotPath: string | null;
  submitting: boolean;
  onToggleConfirmDeleteSnapshot: (filePath: string) => void;
  onCancelDeleteSnapshot: () => void;
  onConfirmDeleteSnapshot: (filePath: string) => void;
  onToggleEditEntry: (item: JournalTimelineItem) => void;
  onCancelEditEntry: () => void;
  onUpdateEditField: <K extends keyof EntryEditDraft>(key: K, value: EntryEditDraft[K]) => void;
  onSubmitEditEntry: (ev: Event) => void;
  onToggleConfirmDeleteEntry: (entryId: string) => void;
  onCancelDeleteEntry: () => void;
  onConfirmDeleteEntry: (entryId: string) => void;
  onOpenPhotoLightbox: (item: JournalTimelineItem) => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderTimelineItem(props: TimelineItemProps): TemplateResult {
  const { item, payload, lang, labels: L } = props;
  const ts = formatJournalTimestamp(item.timestamp_utc, lang);
  const dayPrefix = L.day_prefix;
  const climate = formatClimateContext(item);
  // Thumbnail buttons expose data-media-path so JournalMediaLoader can lazy-hydrate mediaUrls.
  const thumbSrc = item.image_url ? props.mediaUrls[item.image_url] : null;

  if (item.kind === "phase") {
    const durText =
      item.duration_days != null ? `${item.duration_days} ${L.days_unit}` : L.phase_ongoing;
    const pColor = phaseColor(item.phase);
    return html`
      <div
        class="kc-divider-item jr-item is-phase"
        style="--item-accent: ${pColor}"
        data-timeline-kind="phase"
      >
        <div class="jr-phase-icon" aria-hidden="true">
          <ha-icon icon="mdi:sprout-outline"></ha-icon>
        </div>
        <div class="jr-item-body">
          <div class="jr-item-top">
            <div class="jr-item-meta">
              <span class="jr-item-title">${item.phase_label}</span>
              <span class="jr-item-sub jr-tabular">${durText}</span>
              ${
                item.custom_recipe_name
                  ? html`<span class="jr-item-sub">${L.recipe_label}: ${item.custom_recipe_name}</span>`
                  : nothing
              }
            </div>
            <span class="jr-item-ts jr-tabular">${ts}</span>
          </div>
        </div>
      </div>
    `;
  }

  if (item.kind === "snapshot") {
    const fp = item.file_path || "";
    const isConfirmingSnap = Boolean(fp) && props.confirmDeleteSnapshotPath === fp;
    return html`
      <div
        class="kc-divider-item jr-item is-snapshot"
        style="--item-accent: #00acc1"
        data-timeline-kind="snapshot"
      >
        <div class="jr-item-icon" aria-hidden="true">
          <ha-icon icon="mdi:camera-outline"></ha-icon>
        </div>
        <div class="jr-item-body">
          <div class="jr-item-top">
            <div class="jr-item-meta">
              <span class="jr-item-title jr-tabular">${dayPrefix} ${item.run_day ?? 1}</span>
              <span class="jr-item-sub">${item.phase_label}</span>
            </div>
            <div class="jr-item-right">
              <span class="jr-item-ts jr-tabular">${ts}</span>
              ${
                fp
                  ? html`
                    <button
                      type="button"
                      class="kc-icon-btn jr-row-icon-btn is-danger"
                      data-delete-snapshot=${fp}
                      aria-label=${L.delete_snapshot_btn}
                      title=${L.delete_snapshot_btn}
                      @click=${() => props.onToggleConfirmDeleteSnapshot(fp)}
                    >
                      <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                    </button>
                  `
                  : nothing
              }
            </div>
          </div>
          <div class="jr-item-main">
            <div class="jr-item-content">
              ${climate ? html`<div class="jr-climate-line jr-tabular">${climate}</div>` : nothing}
              ${
                isConfirmingSnap
                  ? html`
                    <div class="jr-confirm-bar" data-confirm-delete-snapshot=${fp}>
                      <span>${L.confirm_delete_snapshot}</span>
                      <span class="jr-confirm-actions">
                        <button
                          type="button"
                          class="kc-btn-secondary"
                          @click=${props.onCancelDeleteSnapshot}
                        >
                          ${L.cancel_btn}
                        </button>
                        <button
                          type="button"
                          class="kc-btn-secondary is-danger"
                          data-confirm-snapshot-yes=${fp}
                          ?disabled=${props.submitting}
                          @click=${() => props.onConfirmDeleteSnapshot(fp)}
                        >
                          ${L.confirm_yes}
                        </button>
                      </span>
                    </div>
                  `
                  : nothing
              }
            </div>
            ${
              item.image_url
                ? html`
                  <button
                    type="button"
                    class="jr-inline-photo"
                    data-media-path=${item.image_url}
                    aria-label=${L.open_photo}
                    @click=${() => props.onOpenPhotoLightbox(item)}
                  >
                    ${
                      thumbSrc
                        ? html`<img
                          src=${thumbSrc}
                          alt=${item.phase_label}
                          @error=${() => props.onImageError(item.image_url)}
                        />`
                        : html`<ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>`
                    }
                  </button>
                `
                : nothing
            }
          </div>
        </div>
      </div>
    `;
  }

  const catColor = CAT_COLORS[item.category || "note"] || "#607d8b";
  const catIcon = categoryIcon(item.category, item.category_icon);
  const entryId = item.entry_id || "";
  const isEditing = Boolean(entryId) && props.editingEntry?.entryId === entryId;
  const isConfirmingDel = Boolean(entryId) && props.confirmDeleteEntryId === entryId;
  const categories = payload.categories || [];
  const editTsId = `jr-edit-ts-${entryId}`;

  return html`
    <div
      class="kc-divider-item jr-item is-journal"
      style="--item-accent: ${catColor}"
      data-timeline-kind="journal"
      data-entry-id=${entryId || nothing}
    >
      <div class="jr-item-icon" aria-hidden="true">
        <ha-icon icon=${catIcon}></ha-icon>
      </div>
      <div class="jr-item-body">
        <div class="jr-item-top">
          <div class="jr-item-meta">
            <span class="jr-item-title">${item.category_label || item.category}</span>
            <span class="jr-item-sub jr-tabular">
              ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
            </span>
          </div>
          <div class="jr-item-right">
            <span class="jr-item-ts jr-tabular">${ts}</span>
            ${
              entryId
                ? html`
                  <button
                    type="button"
                    class="kc-icon-btn jr-row-icon-btn"
                    data-edit-entry=${entryId}
                    aria-label=${L.edit_entry_btn}
                    title=${L.edit_entry_btn}
                    @click=${() => props.onToggleEditEntry(item)}
                  >
                    <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="kc-icon-btn jr-row-icon-btn is-danger"
                    data-delete-entry=${entryId}
                    aria-label=${L.delete_entry_btn}
                    title=${L.delete_entry_btn}
                    @click=${() => props.onToggleConfirmDeleteEntry(entryId)}
                  >
                    <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
          </div>
        </div>

        <div class="jr-item-main">
          <div class="jr-item-content">
            ${
              isEditing && props.editingEntry
                ? html`
                  <form
                    class="jr-panel jr-inline-edit"
                    data-edit-entry-form=${entryId}
                    @submit=${props.onSubmitEditEntry}
                  >
                    <div
                      class="jr-cat-pills"
                      role="group"
                      aria-label=${L.category_label}
                    >
                      ${categories.map((cat) => {
                        const cColor = CAT_COLORS[cat.id] || "#607d8b";
                        const cIcon = categoryIcon(cat.id, cat.icon);
                        const sel = props.editingEntry?.category === cat.id;
                        return html`
                          <button
                            type="button"
                            class="jr-cat-pill ${sel ? "is-selected" : ""}"
                            style="--cat-color: ${cColor}"
                            data-edit-cat=${cat.id}
                            aria-pressed=${sel ? "true" : "false"}
                            @click=${() => props.onUpdateEditField("category", cat.id)}
                          >
                            <ha-icon icon=${cIcon} aria-hidden="true"></ha-icon>
                            <span>${cat.label}</span>
                          </button>
                        `;
                      })}
                    </div>
                    <textarea
                      class="kc-textarea"
                      data-edit-text=${entryId}
                      aria-label=${L.note_placeholder}
                      maxlength="1000"
                      .value=${props.editingEntry.text}
                      @input=${(ev: Event) =>
                        props.onUpdateEditField("text", (ev.target as HTMLTextAreaElement).value)}
                    ></textarea>
                    <div class="jr-field">
                      <label class="kc-field-label" for=${editTsId}>${L.date_time_label}</label>
                      <input
                        id=${editTsId}
                        class="kc-input"
                        type="datetime-local"
                        data-edit-ts=${entryId}
                        .value=${props.editingEntry.timestampLocal}
                        @input=${(ev: Event) =>
                          props.onUpdateEditField(
                            "timestampLocal",
                            (ev.target as HTMLInputElement).value,
                          )}
                      />
                    </div>
                    <div class="jr-composer-foot">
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
                          ?disabled=${props.submitting || !props.editingEntry.text.trim()}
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
                `
                : html`<div class="jr-item-text">${item.text}</div>`
            }

            ${climate ? html`<div class="jr-climate-line jr-tabular">${climate}</div>` : nothing}

            ${
              isConfirmingDel
                ? html`
                  <div class="jr-confirm-bar" data-confirm-delete-entry=${entryId}>
                    <span>${L.confirm_delete_entry}</span>
                    <span class="jr-confirm-actions">
                      <button
                        type="button"
                        class="kc-btn-secondary"
                        @click=${props.onCancelDeleteEntry}
                      >
                        ${L.cancel_btn}
                      </button>
                      <button
                        type="button"
                        class="kc-btn-secondary is-danger"
                        data-confirm-entry-yes=${entryId}
                        ?disabled=${props.submitting}
                        @click=${() => props.onConfirmDeleteEntry(entryId)}
                      >
                        ${L.confirm_yes}
                      </button>
                    </span>
                  </div>
                `
                : nothing
            }
          </div>
          ${
            item.image_url && !isEditing
              ? html`
                <button
                  type="button"
                  class="jr-inline-photo"
                  data-media-path=${item.image_url}
                  aria-label=${L.open_photo}
                  @click=${() => props.onOpenPhotoLightbox(item)}
                >
                  ${
                    thumbSrc
                      ? html`<img
                        src=${thumbSrc}
                        alt=${item.phase_label}
                        @error=${() => props.onImageError(item.image_url)}
                      />`
                      : html`<ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>`
                  }
                </button>
              `
              : nothing
          }
        </div>
      </div>
    </div>
  `;
}
