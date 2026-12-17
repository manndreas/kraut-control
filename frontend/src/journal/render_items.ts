/**
 * Pure Lit template renderer for individual Grow Journal timeline rows
 * (phase milestones, standalone snapshots, and journal notes with inline edit
 * and delete confirmation) used by `custom:kraut-control-journal-card`.
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalPayload, JournalTimelineItem } from "../types.ts";
import {
  CAT_COLORS,
  type EntryEditDraft,
  formatClimateContext,
  formatJournalTimestamp,
} from "./formatters.ts";

export interface TimelineItemProps {
  item: JournalTimelineItem;
  payload: JournalPayload;
  lang: string;
  labels: Record<string, string>;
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
  const dayPrefix = L.day_prefix || "Day";
  const climate = formatClimateContext(item);
  const thumbSrc = item.image_url ? props.mediaUrls[item.image_url] : null;

  if (item.kind === "phase") {
    const durText =
      item.duration_days != null
        ? `${item.duration_days} ${L.days_unit || "d"}`
        : L.phase_ongoing || "ongoing";
    return html`
      <div class="jr-item is-phase" data-timeline-kind="phase">
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <ha-icon icon="mdi:sprout-outline"></ha-icon>
              ${item.phase_label} · ${durText}
            </span>
            <span>${ts}</span>
          </div>
          ${
            item.custom_recipe_name
              ? html`<div class="jr-climate-line">
                ${L.recipe_label || "Recipe"}: ${item.custom_recipe_name}
              </div>`
              : nothing
          }
        </div>
      </div>
    `;
  }

  if (item.kind === "snapshot") {
    const fp = item.file_path || "";
    const isConfirmingSnap = Boolean(fp) && props.confirmDeleteSnapshotPath === fp;
    return html`
      <div class="jr-item is-snapshot" data-timeline-kind="snapshot">
        <div class="jr-item-body">
          <div class="jr-item-top">
            <span class="jr-badge">
              <ha-icon icon="mdi:camera-outline"></ha-icon>
              ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
            </span>
            <span class="jr-item-right">
              <span>${ts}</span>
              ${
                fp
                  ? html`
                    <button
                      type="button"
                      class="jr-icon-btn is-danger"
                      data-delete-snapshot=${fp}
                      aria-label=${L.delete_snapshot_btn || "Delete photo"}
                      title=${L.delete_snapshot_btn || "Delete photo"}
                      @click=${() => props.onToggleConfirmDeleteSnapshot(fp)}
                    >
                      <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                    </button>
                  `
                  : nothing
              }
            </span>
          </div>
          ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}
          ${
            isConfirmingSnap
              ? html`
                <div class="jr-confirm-bar" data-confirm-delete-snapshot=${fp}>
                  <span>${L.confirm_delete_snapshot || "Delete this photo permanently?"}</span>
                  <span class="jr-confirm-actions">
                    <button
                      type="button"
                      class="jr-chip-btn"
                      @click=${props.onCancelDeleteSnapshot}
                    >
                      ${L.cancel_btn || "Cancel"}
                    </button>
                    <button
                      type="button"
                      class="jr-chip-btn is-danger"
                      data-confirm-snapshot-yes=${fp}
                      ?disabled=${props.submitting}
                      @click=${() => props.onConfirmDeleteSnapshot(fp)}
                    >
                      ${L.confirm_yes || "Delete"}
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
                aria-label=${L.open_photo || "Open photo"}
                @click=${() => props.onOpenPhotoLightbox(item)}
              >
                ${
                  thumbSrc
                    ? html`<img
                      src=${thumbSrc}
                      alt=${item.phase_label}
                      @error=${() => props.onImageError(item.image_url)}
                    />`
                    : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`
                }
              </button>
            `
            : nothing
        }
      </div>
    `;
  }

  const catColor = CAT_COLORS[item.category || "note"] || "#607d8b";
  const entryId = item.entry_id || "";
  const isEditing = Boolean(entryId) && props.editingEntry?.entryId === entryId;
  const isConfirmingDel = Boolean(entryId) && props.confirmDeleteEntryId === entryId;
  const categories = payload.categories || [];
  const editTsId = `jr-edit-ts-${entryId}`;

  return html`
    <div
      class="jr-item is-journal"
      style="--cat-color: ${catColor}"
      data-timeline-kind="journal"
      data-entry-id=${entryId || nothing}
    >
      <div class="jr-item-body">
        <div class="jr-item-top">
          <span class="jr-badge">
            <span class="jr-dot" style="--cat-color: ${catColor}"></span>
            ${item.category_label || item.category} · ${dayPrefix} ${item.run_day ?? 1} ·
            ${item.phase_label}
          </span>
          <span class="jr-item-right">
            <span>${ts}</span>
            ${
              entryId
                ? html`
                  <button
                    type="button"
                    class="jr-icon-btn"
                    data-edit-entry=${entryId}
                    aria-label=${L.edit_entry_btn || "Edit entry"}
                    title=${L.edit_entry_btn || "Edit entry"}
                    @click=${() => props.onToggleEditEntry(item)}
                  >
                    <ha-icon icon="mdi:pencil-outline"></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="jr-icon-btn is-danger"
                    data-delete-entry=${entryId}
                    aria-label=${L.delete_entry_btn || "Delete entry"}
                    title=${L.delete_entry_btn || "Delete entry"}
                    @click=${() => props.onToggleConfirmDeleteEntry(entryId)}
                  >
                    <ha-icon icon="mdi:trash-can-outline"></ha-icon>
                  </button>
                `
                : nothing
            }
          </span>
        </div>

        ${
          isEditing && props.editingEntry
            ? html`
              <form
                class="jr-panel"
                data-edit-entry-form=${entryId}
                @submit=${props.onSubmitEditEntry}
              >
                <div
                  class="jr-cat-pills"
                  role="group"
                  aria-label=${L.category_label || "Category"}
                >
                  ${categories.map((cat) => {
                    const cColor = CAT_COLORS[cat.id] || "#607d8b";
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
                        <span class="jr-dot"></span>
                        ${cat.label}
                      </button>
                    `;
                  })}
                </div>
                <textarea
                  class="jr-textarea"
                  data-edit-text=${entryId}
                  aria-label=${L.note_placeholder || "Grow journal note"}
                  maxlength="1000"
                  .value=${props.editingEntry.text}
                  @input=${(ev: Event) =>
                    props.onUpdateEditField("text", (ev.target as HTMLTextAreaElement).value)}
                ></textarea>
                <div class="jr-field">
                  <label for=${editTsId}>${L.date_time_label || "Date & time"}</label>
                  <input
                    id=${editTsId}
                    class="jr-input"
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
                      class="jr-chip-btn"
                      @click=${props.onCancelEditEntry}
                    >
                      ${L.cancel_btn || "Cancel"}
                    </button>
                    <button
                      type="submit"
                      class="jr-submit-btn"
                      data-save-entry-edit=${entryId}
                      ?disabled=${props.submitting || !props.editingEntry.text.trim()}
                    >
                      ${
                        props.submitting
                          ? L.saving || "Saving…"
                          : L.save_changes_btn || "Save changes"
                      }
                    </button>
                  </div>
                </div>
              </form>
            `
            : html`<div class="jr-item-text">${item.text}</div>`
        }

        ${climate ? html`<div class="jr-climate-line">${climate}</div>` : nothing}

        ${
          isConfirmingDel
            ? html`
              <div class="jr-confirm-bar" data-confirm-delete-entry=${entryId}>
                <span>${L.confirm_delete_entry || "Delete this journal entry?"}</span>
                <span class="jr-confirm-actions">
                  <button
                    type="button"
                    class="jr-chip-btn"
                    @click=${props.onCancelDeleteEntry}
                  >
                    ${L.cancel_btn || "Cancel"}
                  </button>
                  <button
                    type="button"
                    class="jr-chip-btn is-danger"
                    data-confirm-entry-yes=${entryId}
                    ?disabled=${props.submitting}
                    @click=${() => props.onConfirmDeleteEntry(entryId)}
                  >
                    ${L.confirm_yes || "Delete"}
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
              aria-label=${L.open_photo || "Open photo"}
              @click=${() => props.onOpenPhotoLightbox(item)}
            >
              ${
                thumbSrc
                  ? html`<img
                    src=${thumbSrc}
                    alt=${item.phase_label}
                    @error=${() => props.onImageError(item.image_url)}
                  />`
                  : html`<ha-icon icon="mdi:camera-outline"></ha-icon>`
              }
            </button>
          `
          : nothing
      }
    </div>
  `;
}
