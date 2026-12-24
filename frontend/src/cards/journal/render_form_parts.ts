/**
 * Shared Lit form sub-renderers reused identically by both the New Entry
 * Composer (`render_panels.ts`) and the Inline Entry Editor (`render_items.ts`).
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import type { JournalSnapshotItem, JournalTagMeta } from "../../types.ts";
import {
  type JournalEntryDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  type OptionalTrichomeDraftState,
  partitionPresetTags,
  tagColor,
  tagIcon,
} from "./formatters.ts";

interface TagPickerOptions {
  /** Empty string for composer mode; entry ID for inline-edit mode. */
  entryId: string | null;
  draft: JournalEntryDraft;
  presetTags: readonly JournalTagMeta[];
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onToggleTag: (tagId: string) => void;
  onToggleMoreTags: () => void;
  onCustomTagInput: (value: string) => void;
  onCommitCustomTag: () => void;
}

/** Render preset tag pills, removable custom tags, "+ More tags" toggle, and custom-tag input. */
export function renderTagPicker(opts: TagPickerOptions): TemplateResult {
  const { entryId, draft, presetTags, labels: L } = opts;
  const isEdit = entryId !== null;
  const presetLowerSet = new Set(presetTags.map((t) => t.id.toLowerCase()));
  const customTags = draft.tags.filter((t) => !presetLowerSet.has(t.toLowerCase()));
  const maxTagsReached = draft.tags.length >= MAX_JOURNAL_TAGS;
  const { visiblePresets, hiddenCount } = partitionPresetTags(
    presetTags,
    draft.tags,
    draft.showMoreTags,
  );
  const showMoreToggle = hiddenCount > 0 || !maxTagsReached || draft.showMoreTags;
  const customTagInputId = isEdit ? `jr-edit-tag-in-${entryId}` : "jr-composer-custom-tag";

  return html`
    <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
      ${visiblePresets.map((tag) => {
        const color = tagColor(tag.id);
        const icon = tagIcon(tag.id, tag.icon);
        const selected = draft.tags.some((t) => t.toLowerCase() === tag.id.toLowerCase());
        return html`
          <button
            type="button"
            class="kc-chip is-filter jr-cat-pill ${selected ? "is-selected" : ""}"
            style="--cat-color: ${color}"
            data-journal-tag=${!isEdit ? tag.id : nothing}
            data-edit-tag=${isEdit ? tag.id : nothing}
            aria-pressed=${selected ? "true" : "false"}
            ?disabled=${!selected && maxTagsReached}
            @click=${() => opts.onToggleTag(tag.id)}
          >
            <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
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
            data-journal-tag=${!isEdit ? tag : nothing}
            data-edit-tag=${isEdit ? tag : nothing}
            aria-pressed="true"
            aria-label=${`${L.remove_tag_btn}: ${tag}`}
            title=${`${L.remove_tag_btn}: ${tag}`}
            @click=${() => opts.onToggleTag(tag)}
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
              data-toggle-composer-more-tags=${!isEdit ? "true" : nothing}
              data-edit-more-tags=${isEdit ? entryId : nothing}
              aria-expanded=${draft.showMoreTags ? "true" : "false"}
              @click=${opts.onToggleMoreTags}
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
              id=${customTagInputId}
              class="kc-input jr-custom-tag-input"
              type="text"
              maxlength="32"
              data-composer-custom-tag=${!isEdit ? "true" : nothing}
              data-edit-custom-tag=${isEdit ? entryId : nothing}
              aria-label=${L.custom_tag_placeholder}
              placeholder=${L.custom_tag_placeholder}
              .value=${draft.customTagInput}
              @input=${(ev: Event) =>
                opts.onCustomTagInput((ev.target as HTMLInputElement)?.value || "")}
              @keydown=${(ev: KeyboardEvent) => {
                if (ev.key === "Enter" || ev.key === ",") {
                  ev.preventDefault();
                  opts.onCommitCustomTag();
                }
              }}
            />
            <button
              type="button"
              class="kc-btn-secondary"
              data-composer-add-tag=${!isEdit ? "true" : nothing}
              data-edit-add-tag=${isEdit ? entryId : nothing}
              ?disabled=${!draft.customTagInput.trim()}
              @click=${opts.onCommitCustomTag}
            >
              <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
              <span>${L.add_tag_btn}</span>
            </button>
          </div>
        `
        : nothing
    }
  `;
}

/** Render the optional extended Markdown body textarea. */
export function renderBodyField(opts: {
  entryId: string | null;
  value: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onInput: (value: string) => void;
}): TemplateResult {
  const { entryId, value, labels: L } = opts;
  const isEdit = entryId !== null;
  const fieldId = isEdit ? `jr-edit-body-${entryId}` : "jr-composer-body";
  return html`
    <div class="jr-field">
      <label class="kc-field-label" for=${fieldId}>${L.body_label}</label>
      <textarea
        id=${fieldId}
        class="kc-textarea jr-body-textarea"
        data-composer-body=${!isEdit ? "true" : nothing}
        data-edit-body=${isEdit ? entryId : nothing}
        maxlength="8000"
        placeholder=${L.body_placeholder}
        .value=${value}
        @input=${(ev: Event) => opts.onInput((ev.target as HTMLTextAreaElement)?.value || "")}
      ></textarea>
    </div>
  `;
}

/** Render the 3-column Clear / Cloudy / Amber trichome split inputs with validation feedback. */
export function renderTrichomeFields(opts: {
  entryId: string | null;
  draft: JournalEntryDraft;
  triState: OptionalTrichomeDraftState;
  invalid: boolean;
  showSumHint?: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onChange: (field: "trichomeClear" | "trichomeCloudy" | "trichomeAmber", value: string) => void;
}): TemplateResult {
  const { entryId, draft, triState, invalid, labels: L } = opts;
  const isEdit = entryId !== null;
  const errId = isEdit ? `jr-edit-tri-err-${entryId}` : "jr-composer-tri-err";
  const fields: ReadonlyArray<{
    key: "clear" | "cloudy" | "amber";
    draftKey: "trichomeClear" | "trichomeCloudy" | "trichomeAmber";
    id: string;
    label: string;
    value: string;
  }> = [
    {
      key: "clear",
      draftKey: "trichomeClear",
      id: isEdit ? `jr-edit-tri-clear-${entryId}` : "jr-tri-clear",
      label: `${L.trichome_clear} (%)`,
      value: draft.trichomeClear,
    },
    {
      key: "cloudy",
      draftKey: "trichomeCloudy",
      id: isEdit ? `jr-edit-tri-cloudy-${entryId}` : "jr-tri-cloudy",
      label: `${L.trichome_cloudy} (%)`,
      value: draft.trichomeCloudy,
    },
    {
      key: "amber",
      draftKey: "trichomeAmber",
      id: isEdit ? `jr-edit-tri-amber-${entryId}` : "jr-tri-amber",
      label: `${L.trichome_amber} (%)`,
      value: draft.trichomeAmber,
    },
  ];

  return html`
    <div
      class="jr-trichome-box"
      data-composer-trichomes=${!isEdit ? "true" : nothing}
      data-edit-trichomes=${isEdit ? entryId : nothing}
    >
      <div class="jr-trichome-grid">
        ${fields.map(
          (f) => html`
            <div class="jr-field">
              <label class="kc-field-label" for=${f.id}>${f.label}</label>
              <input
                id=${f.id}
                class="kc-input kc-tabular"
                type="number"
                min="0"
                max="100"
                step="1"
                data-composer-tri=${!isEdit ? f.key : nothing}
                data-edit-tri=${isEdit ? f.key : nothing}
                aria-invalid=${invalid ? "true" : nothing}
                aria-describedby=${invalid ? errId : nothing}
                .value=${f.value}
                @input=${(ev: Event) =>
                  opts.onChange(f.draftKey, (ev.target as HTMLInputElement).value)}
              />
            </div>
          `,
        )}
      </div>
      ${
        invalid
          ? html`<span
            id=${errId}
            class="jr-trichome-err"
            role="alert"
            data-composer-tri-err=${!isEdit ? "true" : nothing}
          >${L.trichome_sum_hint}</span>`
          : opts.showSumHint
            ? html`<span class="jr-field-hint kc-tabular">${L.trichome_sum_label.replace("{sum}", String(triState.sum))}</span>`
            : nothing
      }
    </div>
  `;
}

/** Render the chip strip of snapshots currently linked to the entry draft. */
export function renderPickedPhotos(opts: {
  entryId: string | null;
  snapshotPaths: readonly string[];
  snapshots: readonly JournalSnapshotItem[];
  mediaUrls: Record<string, string>;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  mediaTimelapseExclusions?: Readonly<Record<string, boolean>>;
  onToggleTimelapse?: (filePath: string) => void;
  onRemove: (filePath: string) => void;
}): TemplateResult | typeof nothing {
  if (opts.snapshotPaths.length === 0) return nothing;
  const { entryId, snapshots, mediaUrls, labels: L, mediaTimelapseExclusions } = opts;
  const isEdit = entryId !== null;
  const snapByPath = new Map(snapshots.map((s) => [s.file_path, s]));

  return html`
    <div
      class="jr-picked-strip"
      data-picked-photos=${!isEdit ? "true" : nothing}
      data-edit-media-strip=${isEdit ? entryId : nothing}
    >
      ${opts.snapshotPaths.map((fp) => {
        const snap = snapByPath.get(fp);
        const thumbUrl = snap?.image_url ? mediaUrls[snap.image_url] : null;
        const label = snap
          ? `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`
          : fp.split("/").pop() || fp;
        const isCamera =
          isEdit &&
          (snap
            ? snap.source === "camera"
            : Boolean(mediaTimelapseExclusions && fp in mediaTimelapseExclusions));
        const isExcluded = Boolean(mediaTimelapseExclusions?.[fp]);
        return html`
          <span
            class="kc-chip jr-picked-chip"
            data-picked-path=${!isEdit ? fp : nothing}
            data-edit-media-path=${isEdit ? fp : nothing}
            data-media-path=${snap?.image_url || nothing}
          >
            ${
              thumbUrl
                ? html`<img class="jr-picked-thumb" src=${thumbUrl} alt=${label} />`
                : html`<ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>`
            }
            <span class="jr-picked-label">${label}</span>
            ${
              isCamera && opts.onToggleTimelapse
                ? html`
                  <button
                    type="button"
                    class="jr-picked-remove ${isExcluded ? "is-excluded" : ""}"
                    data-edit-toggle-timelapse=${fp}
                    aria-pressed=${isExcluded ? "true" : "false"}
                    aria-label=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                    title=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                    @click=${() => opts.onToggleTimelapse!(fp)}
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
              data-remove-picked-photo=${!isEdit ? fp : nothing}
              data-edit-remove-photo=${isEdit ? fp : nothing}
              aria-label=${L.remove_photo_link}
              @click=${() => opts.onRemove(fp)}
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
            </button>
          </span>
        `;
      })}
    </div>
  `;
}

/** Render the reversed paginated run-snapshot picker grid. */
export function renderPhotoPicker(opts: {
  entryId: string | null;
  open: boolean;
  snapshots: readonly JournalSnapshotItem[];
  selectedPaths: readonly string[];
  visibleCount: number;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onTogglePhoto: (filePath: string) => void;
  onLoadMore: () => void;
}): TemplateResult | typeof nothing {
  if (!opts.open || opts.snapshots.length === 0) return nothing;
  const { entryId, snapshots, selectedPaths, visibleCount, mediaUrls, labels: L } = opts;
  const isEdit = entryId !== null;
  const selectedSet = new Set(selectedPaths);
  const maxReached = selectedPaths.length >= MAX_JOURNAL_SNAPSHOT_PATHS;
  const reversed = [...snapshots].reverse();
  const visible = reversed.slice(0, visibleCount);
  const hasMore = reversed.length > visible.length;

  return html`
    <div
      class="jr-photo-picker"
      data-photo-picker=${!isEdit ? "true" : nothing}
      data-edit-photo-picker=${isEdit ? entryId : nothing}
    >
      <div class="jr-photo-picker-hint">
        ${
          maxReached
            ? L.photo_picker_max_reached.replace("{max}", String(MAX_JOURNAL_SNAPSHOT_PATHS))
            : L.photo_picker_hint.replace("{max}", String(MAX_JOURNAL_SNAPSHOT_PATHS))
        }
      </div>
      <div class="jr-photo-picker-grid">
        ${visible.map((snap) => {
          const isSel = selectedSet.has(snap.file_path);
          const thumb = snap.image_url ? mediaUrls[snap.image_url] : null;
          const lbl = `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`;
          return html`
            <button
              type="button"
              class="jr-picker-tile ${isSel ? "is-selected" : ""}"
              data-pick-snapshot=${!isEdit ? snap.file_path : nothing}
              data-edit-pick-snapshot=${isEdit ? snap.file_path : nothing}
              data-media-path=${snap.image_url || nothing}
              aria-pressed=${isSel ? "true" : "false"}
              ?disabled=${!isSel && maxReached}
              @click=${() => opts.onTogglePhoto(snap.file_path)}
            >
              <span class="jr-picker-media">
                ${
                  thumb
                    ? html`<img src=${thumb} alt=${lbl} />`
                    : html`<ha-icon
                      icon=${
                        opts.isMediaFailed?.(snap.image_url)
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
                data-picker-load-more=${!isEdit ? "true" : nothing}
                data-edit-picker-load-more=${isEdit ? entryId : nothing}
                @click=${opts.onLoadMore}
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
