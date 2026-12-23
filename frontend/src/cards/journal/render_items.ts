/**
 * Pure Lit template renderer for individual Grow Journal timeline rows
 * (quiet phase chapter dividers, standalone snapshots, and journal notes
 * with consistent left-aligned timestamps, full-height photo thumbnails,
 * MDI category icons, inline edit, and delete confirmation).
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { renderSafeMarkdownHtml } from "../../markdown.ts";
import { formatDashSep } from "../../shared/format.ts";
import { renderTrichomeBar } from "../../shared/trichome.ts";
import type { JournalPayload, JournalTimelineItem } from "../../types.ts";
import {
  CAT_COLORS,
  categoryIcon,
  type EntryEditDraft,
  formatClimateContext,
  formatJournalTimestamp,
  parseOptionalTrichomeDraft,
} from "./formatters.ts";
import { phaseColor } from "./timeline.ts";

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
  confirmDeleteSnapshotPath: string | null;
  expandedAiBodyIds?: ReadonlySet<string>;
  submitting: boolean;
  onToggleAiBody?: (entryId: string) => void;
  onToggleConfirmDeleteSnapshot: (filePath: string) => void;
  onCancelDeleteSnapshot: () => void;
  onConfirmDeleteSnapshot: (filePath: string) => void;
  onAddNoteForSnapshot: (item: JournalTimelineItem) => void;
  onToggleEditEntry: (item: JournalTimelineItem) => void;
  onCancelEditEntry: () => void;
  onUpdateEditField: <K extends keyof EntryEditDraft>(key: K, value: EntryEditDraft[K]) => void;
  onSubmitEditEntry: (ev: Event) => void;
  onToggleConfirmDeleteEntry: (entryId: string) => void;
  onCancelDeleteEntry: () => void;
  onConfirmDeleteEntry: (entryId: string) => void;
  onOpenPhotoLightbox: (item: JournalTimelineItem, specificUrl?: string | null) => void;
  onImageError: (path: string | null | undefined) => void;
}

export function renderTimelineItem(props: TimelineItemProps): TemplateResult {
  const { item, payload, lang, labels: L } = props;
  const ts = formatJournalTimestamp(item.timestamp_utc, lang);
  const dayPrefix = L.day_prefix;
  const climate = formatClimateContext(item, lang, L.rh_unit);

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
          <div class="jr-item-meta">
            <span class="jr-item-title">${item.phase_label}</span>
            <span class="jr-item-sub kc-tabular"> · ${durText}</span>
            ${
              item.custom_recipe_name
                ? html`<span class="jr-item-sub"> · ${L.recipe_label}: ${item.custom_recipe_name}</span>`
                : nothing
            }
          </div>
          ${ts ? html`<div class="jr-item-footer kc-tabular">${ts}</div>` : nothing}
        </div>
      </div>
    `;
  }

  if (item.kind === "snapshot") {
    const fp = item.file_path || "";
    const isConfirmingSnap = Boolean(fp) && props.confirmDeleteSnapshotPath === fp;
    const footerParts = [ts, climate].filter(Boolean).join(" · ");
    const snapContext = `${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}`;
    // Thumbnail buttons expose data-media-path so JournalMediaLoader can lazy-hydrate mediaUrls.
    const thumbSrc = item.image_url ? props.mediaUrls[item.image_url] : null;
    const thumbFailed = Boolean(props.isMediaFailed?.(item.image_url));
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
          <div class="jr-item-meta">
            <span class="jr-item-title kc-tabular">${dayPrefix} ${item.run_day ?? 1}</span>
            <span class="jr-item-sub"> · ${item.phase_label}</span>
            ${
              item.starred
                ? html`<ha-icon
                  class="jr-inline-star"
                  icon="mdi:star"
                  role="img"
                  title=${L.filter_starred}
                  aria-label=${L.filter_starred}
                ></ha-icon>`
                : nothing
            }
            ${
              props.showCameraLabel && item.camera_label
                ? html`<span class="kc-chip is-compact is-muted jr-cam-pill">${item.camera_label}</span>`
                : nothing
            }
            ${
              item.exclude_from_timelapse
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
          ${item.note ? html`<div class="jr-item-text">${item.note}</div>` : nothing}
          ${footerParts ? html`<div class="jr-item-footer kc-tabular">${footerParts}</div>` : nothing}
          ${
            isConfirmingSnap
              ? html`
                <div
                  class="kc-confirm-bar is-danger jr-confirm-bar"
                  role="region"
                  aria-label=${L.confirm_delete_snapshot}
                  data-confirm-delete-snapshot=${fp}
                >
                  <span>${L.confirm_delete_snapshot}</span>
                  <span class="kc-confirm-actions jr-confirm-actions">
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      data-confirm-snapshot-cancel=${fp}
                      ?disabled=${props.submitting}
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
                aria-label=${`${L.open_photo}${formatDashSep(lang)}${snapContext}`}
                @click=${() => props.onOpenPhotoLightbox(item)}
              >
                ${
                  thumbSrc
                    ? html`<img
                      src=${thumbSrc}
                      alt=${item.phase_label}
                      @error=${() => props.onImageError(item.image_url)}
                    />`
                    : html`<ha-icon
                      icon=${thumbFailed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                      aria-hidden="true"
                    ></ha-icon>`
                }
              </button>
            `
            : nothing
        }
        ${
          fp
            ? html`
              <div class="jr-item-actions">
                <button
                  type="button"
                  class="kc-icon-btn jr-row-icon-btn"
                  data-note-for-snapshot=${fp}
                  aria-label=${`${L.add_note_for_photo}${formatDashSep(lang)}${snapContext}`}
                  title=${L.add_note_for_photo}
                  @click=${() => props.onAddNoteForSnapshot(item)}
                >
                  <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                </button>
                <button
                  type="button"
                  class="kc-icon-btn jr-row-icon-btn is-danger"
                  data-delete-snapshot=${fp}
                  aria-label=${`${L.delete_snapshot_btn}${formatDashSep(lang)}${snapContext}`}
                  title=${L.delete_snapshot_btn}
                  @click=${() => props.onToggleConfirmDeleteSnapshot(fp)}
                >
                  <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                </button>
              </div>
            `
            : nothing
        }
      </div>
    `;
  }

  const catColor = CAT_COLORS[item.category || "note"] || "#607d8b";
  const catIcon = categoryIcon(item.category, item.category_icon);
  const entryId = item.entry_id || "";
  const isEditing = Boolean(entryId) && props.editingEntry?.entryId === entryId;
  const isConfirmingDel = Boolean(entryId) && props.confirmDeleteEntryId === entryId;
  const isAiEntry = item.category === "ai_check" || Boolean(item.ai_metadata);
  const hasAiBody = typeof item.body === "string" && item.body.trim().length > 0;
  const isAiBodyExpanded = Boolean(entryId && props.expandedAiBodyIds?.has(entryId));
  const aiMeta = item.ai_metadata || null;
  const categories = payload.categories || [];
  const editTsId = `jr-edit-ts-${entryId}`;
  const entryContext = [item.category_label || item.category, `${dayPrefix} ${item.run_day ?? 1}`]
    .filter(Boolean)
    .join(", ");
  const footerParts = [ts, climate].filter(Boolean).join(" · ");

  return html`
    <div
      class="kc-divider-item jr-item is-journal ${isAiEntry ? "is-ai-check" : ""} ${isEditing ? "is-editing" : ""}"
      style="--item-accent: ${catColor}"
      data-timeline-kind="journal"
      data-entry-id=${entryId || nothing}
      data-ai-entry=${isAiEntry ? "true" : nothing}
    >
      <div class="jr-item-icon" aria-hidden="true">
        <ha-icon icon=${catIcon}></ha-icon>
      </div>
      <div class="jr-item-body">
        <div class="jr-item-meta">
          <span class="jr-item-title">${item.category_label || item.category}</span>
          ${
            isAiEntry
              ? html`<span class="kc-chip is-compact jr-ai-badge" data-ai-badge="true">
                <ha-icon icon="mdi:creation" aria-hidden="true"></ha-icon>
                <span>${L.ai_generated_badge}</span>
              </span>`
              : nothing
          }
          <span class="jr-item-sub kc-tabular">
            · ${dayPrefix} ${item.run_day ?? 1} · ${item.phase_label}
          </span>
        </div>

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
                        class="kc-chip is-filter jr-cat-pill ${sel ? "is-selected" : ""}"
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
                ${
                  props.editingEntry.category === "trichome_check" ||
                  props.editingEntry.hadTrichomeReading
                    ? (
                        () => {
                          const editTri = parseOptionalTrichomeDraft(
                            props.editingEntry.trichomeClear,
                            props.editingEntry.trichomeCloudy,
                            props.editingEntry.trichomeAmber,
                          );
                          const editTriInvalid = editTri.provided && !editTri.valid;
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
                                  .value=${props.editingEntry.trichomeClear}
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
                                  .value=${props.editingEntry.trichomeCloudy}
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
                                  .value=${props.editingEntry.trichomeAmber}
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
                      ?disabled=${
                        props.submitting ||
                        !props.editingEntry.text.trim() ||
                        ((props.editingEntry.category === "trichome_check" ||
                          props.editingEntry.hadTrichomeReading) &&
                          !parseOptionalTrichomeDraft(
                            props.editingEntry.trichomeClear,
                            props.editingEntry.trichomeCloudy,
                            props.editingEntry.trichomeAmber,
                          ).valid)
                      }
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
              <div class="jr-item-text">${item.text}</div>
              ${
                hasAiBody
                  ? html`
                    <div class="jr-ai-body-wrap">
                      <button
                        type="button"
                        class="jr-link-btn jr-ai-body-toggle"
                        data-toggle-ai-body=${entryId}
                        aria-expanded=${isAiBodyExpanded ? "true" : "false"}
                        @click=${() => props.onToggleAiBody?.(entryId)}
                      >
                        <ha-icon
                          icon=${isAiBodyExpanded ? "mdi:chevron-up" : "mdi:chevron-down"}
                          aria-hidden="true"
                        ></ha-icon>
                        <span>${isAiBodyExpanded ? L.ai_body_hide : L.ai_body_show}</span>
                      </button>
                      ${
                        isAiBodyExpanded
                          ? html`<div class="jr-ai-body-md" data-ai-body-content=${entryId}>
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

        ${footerParts ? html`<div class="jr-item-footer kc-tabular">${footerParts}</div>` : nothing}

        ${
          isConfirmingDel
            ? html`
              <div
                class="kc-confirm-bar is-danger jr-confirm-bar"
                role="region"
                aria-label=${L.confirm_delete_entry}
                data-confirm-delete-entry=${entryId}
              >
                <span>${L.confirm_delete_entry}</span>
                <span class="kc-confirm-actions jr-confirm-actions">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-confirm-entry-cancel=${entryId}
                    ?disabled=${props.submitting}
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
      ${(() => {
        if (isEditing) return nothing;
        const urls = item.image_urls ?? [];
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
      ${
        entryId
          ? html`
            <div class="jr-item-actions">
              <button
                type="button"
                class="kc-icon-btn jr-row-icon-btn"
                data-edit-entry=${entryId}
                aria-label=${`${L.edit_entry_btn}${formatDashSep(lang)}${entryContext}`}
                title=${L.edit_entry_btn}
                @click=${() => props.onToggleEditEntry(item)}
              >
                <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
              </button>
              <button
                type="button"
                class="kc-icon-btn jr-row-icon-btn is-danger"
                data-delete-entry=${entryId}
                aria-label=${`${L.delete_entry_btn}${formatDashSep(lang)}${entryContext}`}
                title=${L.delete_entry_btn}
                @click=${() => props.onToggleConfirmDeleteEntry(entryId)}
              >
                <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
              </button>
            </div>
          `
          : nothing
      }
    </div>
  `;
}
