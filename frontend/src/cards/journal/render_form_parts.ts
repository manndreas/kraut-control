/**
 * Shared Lit form sub-renderers reused identically by both the New Entry
 * Composer (`render_panels.ts`) and the Inline Entry Editor (`render_items.ts`).
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import type { JournalSnapshotItem, JournalTagMeta } from "../../types.ts";
import {
  type JournalEntryDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  normalizeTagInput,
  type OptionalTrichomeDraftState,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalCuttingsCount,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  tagColor,
  tagIcon,
} from "./formatters.ts";

export type TrichomeFieldKey = "trichomeClear" | "trichomeCloudy" | "trichomeAmber";

export interface TagPickerOptions {
  /** `null` (or blank) for composer mode; entry ID for inline-edit mode. */
  entryId: string | null;
  draft: JournalEntryDraft;
  presetTags: readonly JournalTagMeta[];
  labels: JournalCardLabels;
  promoteCuttings?: boolean;
  onToggleTag: (tagId: string) => void;
  onToggleMoreTags: () => void;
  onCustomTagInput: (value: string) => void;
  onCommitCustomTag: () => void;
}

export interface TitleContentFieldsOptions {
  entryId: string | null;
  title: string;
  content: string;
  labels: JournalCardLabels;
  onTitleInput: (value: string) => void;
  onContentInput: (value: string) => void;
}

export interface TrichomeFieldsOptions {
  entryId: string | null;
  draft: JournalEntryDraft;
  triState: OptionalTrichomeDraftState;
  invalid: boolean;
  showSumHint?: boolean;
  labels: JournalCardLabels;
  onChange: (field: TrichomeFieldKey, value: string) => void;
}

export interface CuttingsCountFieldOptions {
  entryId: string | null;
  value: string;
  labels: JournalCardLabels;
  onInput: (value: string) => void;
}

export interface PickedPhotosOptions {
  entryId: string | null;
  snapshotPaths: readonly string[];
  snapshots: readonly JournalSnapshotItem[];
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  labels: JournalCardLabels;
  mediaTimelapseExclusions?: Readonly<Record<string, boolean>>;
  onToggleTimelapse?: (filePath: string) => void;
  onRemove: (filePath: string) => void;
}

export interface PhotoPickerOptions {
  entryId: string | null;
  open: boolean;
  snapshots: readonly JournalSnapshotItem[];
  selectedPaths: readonly string[];
  visibleCount: number;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  labels: JournalCardLabels;
  onTogglePhoto: (filePath: string) => void;
  onLoadMore: () => void;
}

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// malformed URLs cannot forge javascript:/data: schemes or break out of attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_MEDIA_SRC_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;
// Encode `%`, whitespace, and control chars so IDs remain valid single tokens in `aria-describedby`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly encode ASCII control chars in DOM id tokens
const _UNSAFE_DOM_ID_CHAR_RE = /[%\s\u0000-\u001f\u007f]/g;

function _resolveEditEntryId(entryId: string | null): string | null {
  if (typeof entryId !== "string") return null;
  const trimmed = entryId.trim();
  return trimmed || null;
}

function _toDomIdSuffix(entryId: string): string {
  return entryId.replace(
    _UNSAFE_DOM_ID_CHAR_RE,
    (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

function _nonEmptyAttr(value: string): string | typeof nothing {
  const trimmed = value.trim();
  return trimmed || nothing;
}

function _nonBlankString(value: string | null | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function _hasOwnKey(map: Readonly<Record<string, boolean>> | undefined, key: string): boolean {
  // Use Object.hasOwn so prototype keys like "toString"/"constructor" never match.
  return Boolean(map && Object.hasOwn(map, key));
}

function _getOwnBoolean(map: Readonly<Record<string, boolean>> | undefined, key: string): boolean {
  return Boolean(map && Object.hasOwn(map, key) && map[key]);
}

function _resolveSafeMediaPath(raw: string | null): string | null {
  if (!raw?.startsWith("/") || raw.startsWith("//") || _UNSAFE_MEDIA_SRC_RE.test(raw)) {
    return null;
  }
  return raw;
}

function _resolveSafeMediaSrc(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw || _UNSAFE_MEDIA_SRC_RE.test(raw)) {
    return null;
  }
  if (raw.startsWith("/") && !raw.startsWith("//")) return raw;
  if (/^blob:/i.test(raw) && raw.length > 5) return raw;
  if (_ABSOLUTE_HTTP_URL_RE.test(raw)) return raw;
  if (_SAFE_RASTER_DATA_URL_RE.test(raw)) return raw;
  return null;
}

interface ResolvedThumbState {
  safeMediaPath: string | null;
  thumbUrl: string | null;
  failed: boolean;
}

function _resolveThumbState(
  mediaUrls: Readonly<Record<string, string>>,
  rawImageUrl: string | null | undefined,
  isMediaFailed?: (path: string | null | undefined) => boolean,
): ResolvedThumbState {
  const imageUrl = _nonBlankString(rawImageUrl);
  const safeMediaPath = _resolveSafeMediaPath(imageUrl);
  let thumbUrl: string | null = null;
  let rejected = false;
  // Use Object.hasOwn so prototype keys never resolve as image URLs.
  if (imageUrl && Object.hasOwn(mediaUrls, imageUrl)) {
    thumbUrl = _resolveSafeMediaSrc(mediaUrls[imageUrl]);
    rejected = thumbUrl === null;
  }
  const failed =
    rejected || Boolean(imageUrl && !safeMediaPath) || Boolean(isMediaFailed?.(imageUrl));
  return { safeMediaPath, thumbUrl, failed };
}

function _formatFallbackFileName(filePath: string): string {
  const parts = filePath.split("/").filter((part) => part.trim().length > 0);
  const last = parts.at(-1);
  return last ? last.trim() : filePath.trim();
}

function _formatSnapshotLabel(snap: JournalSnapshotItem, labels: JournalCardLabels): string {
  const cameraLabel = snap.camera_label?.trim() ?? "";
  const dayPart =
    Number.isFinite(snap.run_day) && snap.run_day >= 0
      ? `${labels.day_prefix} ${Math.trunc(snap.run_day)}`
      : "";
  if (dayPart && cameraLabel) return `${dayPart} · ${cameraLabel}`;
  if (dayPart) return dayPart;
  if (cameraLabel) return cameraLabel;
  return _formatFallbackFileName(snap.file_path) || labels.filter_photos;
}

function _normalizeVisibleCount(visibleCount: number, total: number): number {
  if (visibleCount === Number.POSITIVE_INFINITY) return total;
  if (!Number.isFinite(visibleCount) || visibleCount < 1) {
    return Math.min(PHOTO_PICKER_PAGE_SIZE, total);
  }
  return Math.min(Math.floor(visibleCount), total);
}

/** Render preset tag pills, removable custom tags, "+ More tags" toggle, and custom-tag input. */
export function renderTagPicker(opts: TagPickerOptions): TemplateResult {
  const { draft, presetTags, labels: L } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const domId = isEdit ? _toDomIdSuffix(editEntryId) : "";

  const presetLowerSet = new Set<string>();
  for (const tag of presetTags) {
    const normalizedId = normalizeTagInput(tag.id).toLowerCase();
    if (normalizedId) presetLowerSet.add(normalizedId);
  }
  const selectedLowerSet = new Set<string>();
  const customTags: string[] = [];
  const seenCustomLower = new Set<string>();
  for (const rawTag of draft.tags) {
    const cleanTag = normalizeTagInput(rawTag);
    if (!cleanTag) continue;
    const lower = cleanTag.toLowerCase();
    selectedLowerSet.add(lower);
    if (!presetLowerSet.has(lower) && !seenCustomLower.has(lower)) {
      seenCustomLower.add(lower);
      customTags.push(cleanTag);
    }
  }

  const maxTagsReached = draft.tags.length >= MAX_JOURNAL_TAGS;
  const { visiblePresets, hiddenCount } = partitionPresetTags(
    presetTags,
    draft.tags,
    draft.showMoreTags,
    Boolean(opts.promoteCuttings),
  );
  const showMoreToggle = hiddenCount > 0 || !maxTagsReached || draft.showMoreTags;
  const customTagInputId = isEdit ? `jr-edit-tag-in-${domId}` : "jr-composer-custom-tag";

  return html`
    <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
      ${visiblePresets.map((tag) => {
        const color = tagColor(tag.id);
        const icon = tagIcon(tag.id, tag.icon);
        const selected = selectedLowerSet.has(normalizeTagInput(tag.id).toLowerCase());
        const tagLabel = tag.label.trim() || tag.id;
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
            <span class="kc-chip-truncate">${tagLabel}</span>
          </button>
        `;
      })}
      ${customTags.map((tag) => {
        const removeTagLabel = `${L.remove_tag_btn}: ${tag}`;
        return html`
          <button
            type="button"
            class="kc-chip is-filter jr-cat-pill is-selected"
            style="--cat-color: #607d8b"
            data-journal-tag=${!isEdit ? tag : nothing}
            data-edit-tag=${isEdit ? tag : nothing}
            aria-pressed="true"
            aria-label=${removeTagLabel}
            title=${_nonEmptyAttr(removeTagLabel)}
            @click=${() => opts.onToggleTag(tag)}
          >
            <ha-icon icon="mdi:tag-outline" aria-hidden="true"></ha-icon>
            <span class="kc-chip-truncate">${tag}</span>
            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
          </button>
        `;
      })}
      ${
        showMoreToggle
          ? html`
            <button
              type="button"
              class="kc-chip is-filter jr-more-tags-btn"
              data-toggle-composer-more-tags=${!isEdit ? "true" : nothing}
              data-edit-more-tags=${isEdit ? editEntryId : nothing}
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
              autocomplete="off"
              enterkeyhint="done"
              data-composer-custom-tag=${!isEdit ? "true" : nothing}
              data-edit-custom-tag=${isEdit ? editEntryId : nothing}
              aria-label=${L.custom_tag_placeholder}
              placeholder=${L.custom_tag_placeholder}
              .value=${draft.customTagInput}
              @input=${(ev: Event) =>
                opts.onCustomTagInput((ev.currentTarget as HTMLInputElement).value)}
              @keydown=${(ev: KeyboardEvent) => {
                // Respect IME composition and OS/browser shortcut chords before intercepting Enter/comma.
                if (ev.isComposing || ev.altKey || ev.ctrlKey || ev.metaKey) return;
                if (ev.key === "Enter" || ev.key === ",") {
                  ev.preventDefault();
                  if (
                    (ev.currentTarget as HTMLInputElement).value.trim() ||
                    draft.customTagInput.trim()
                  ) {
                    opts.onCommitCustomTag();
                  }
                }
              }}
            />
            <button
              type="button"
              class="kc-btn-secondary"
              data-composer-add-tag=${!isEdit ? "true" : nothing}
              data-edit-add-tag=${isEdit ? editEntryId : nothing}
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

/** Render the optional single-line title input and always-visible Markdown content textarea. */
export function renderTitleContentFields(opts: TitleContentFieldsOptions): TemplateResult {
  const { title, content, labels: L } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const domId = isEdit ? _toDomIdSuffix(editEntryId) : "";
  const titleId = isEdit ? `jr-edit-title-${domId}` : "jr-title-input";
  const contentId = isEdit ? `jr-edit-content-${domId}` : "jr-content-input";
  const contentHintId = !isEdit && L.markdown_supported_hint ? "jr-content-md-hint" : "";
  return html`
    <div class="jr-field">
      <label class="kc-field-label" for=${titleId}>${L.title_label}</label>
      <input
        id=${titleId}
        name="title"
        class="kc-input"
        type="text"
        maxlength="120"
        autocomplete="off"
        data-composer-title=${!isEdit ? "true" : nothing}
        data-edit-title=${isEdit ? editEntryId : nothing}
        placeholder=${_nonEmptyAttr(L.title_placeholder)}
        .value=${live(title)}
        @input=${(ev: Event) => opts.onTitleInput((ev.currentTarget as HTMLInputElement).value)}
      />
    </div>
    <div class="jr-field">
      <label class="kc-field-label" for=${contentId}>${L.content_label}</label>
      <textarea
        id=${contentId}
        name="content"
        class="kc-textarea jr-content-textarea"
        maxlength="8000"
        data-composer-content=${!isEdit ? "true" : nothing}
        data-edit-content=${isEdit ? editEntryId : nothing}
        aria-describedby=${contentHintId || nothing}
        placeholder=${_nonEmptyAttr(L.content_placeholder)}
        .value=${live(content)}
        @input=${(ev: Event) => opts.onContentInput((ev.currentTarget as HTMLTextAreaElement).value)}
      ></textarea>
      ${
        contentHintId
          ? html`<span id=${contentHintId} class="jr-field-hint" data-markdown-hint="true">${L.markdown_supported_hint}</span>`
          : nothing
      }
    </div>
  `;
}

/** Render the 3-column Clear / Cloudy / Amber trichome split inputs with validation feedback. */
export function renderTrichomeFields(opts: TrichomeFieldsOptions): TemplateResult {
  const { draft, triState, invalid, labels: L } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const domId = isEdit ? _toDomIdSuffix(editEntryId) : "";
  const errId = isEdit ? `jr-edit-tri-err-${domId}` : "jr-composer-tri-err";
  const hintId = isEdit ? `jr-edit-tri-sum-${domId}` : "jr-composer-tri-sum";

  // Re-validate raw draft strings and guard non-finite sums so stale callers never display NaN% or hide errors.
  const parsedTri = parseOptionalTrichomeDraft(
    draft.trichomeClear,
    draft.trichomeCloudy,
    draft.trichomeAmber,
  );
  const triSumFinite = Number.isFinite(triState.sum) && triState.sum >= 0;
  const triStateInvalid =
    !triSumFinite || (triState.provided && (!triState.valid || triState.sum !== 100));
  const isInvalid = invalid || triStateInvalid || (parsedTri.provided && !parsedTri.valid);
  const describedBy = isInvalid ? errId : opts.showSumHint ? hintId : nothing;

  const fields: ReadonlyArray<{
    key: "clear" | "cloudy" | "amber";
    draftKey: TrichomeFieldKey;
    id: string;
    label: string;
    value: string;
  }> = [
    {
      key: "clear",
      draftKey: "trichomeClear",
      id: isEdit ? `jr-edit-tri-clear-${domId}` : "jr-tri-clear",
      label: `${L.trichome_clear} (%)`,
      value: draft.trichomeClear,
    },
    {
      key: "cloudy",
      draftKey: "trichomeCloudy",
      id: isEdit ? `jr-edit-tri-cloudy-${domId}` : "jr-tri-cloudy",
      label: `${L.trichome_cloudy} (%)`,
      value: draft.trichomeCloudy,
    },
    {
      key: "amber",
      draftKey: "trichomeAmber",
      id: isEdit ? `jr-edit-tri-amber-${domId}` : "jr-tri-amber",
      label: `${L.trichome_amber} (%)`,
      value: draft.trichomeAmber,
    },
  ];

  return html`
    <div
      class="jr-trichome-box"
      role="group"
      aria-label=${L.trichome_toggle_add}
      data-composer-trichomes=${!isEdit ? "true" : nothing}
      data-edit-trichomes=${isEdit ? editEntryId : nothing}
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
                inputmode="numeric"
                min="0"
                max="100"
                step="1"
                data-composer-tri=${!isEdit ? f.key : nothing}
                data-edit-tri=${isEdit ? f.key : nothing}
                aria-invalid=${isInvalid ? "true" : "false"}
                aria-describedby=${describedBy}
                .value=${f.value}
                @input=${(ev: Event) =>
                  opts.onChange(f.draftKey, (ev.currentTarget as HTMLInputElement).value)}
              />
            </div>
          `,
        )}
      </div>
      ${
        isInvalid
          ? html`<span
            id=${errId}
            class="jr-trichome-err"
            role="alert"
            data-composer-tri-err=${!isEdit ? "true" : nothing}
            data-edit-tri-err=${isEdit ? editEntryId : nothing}
          >${L.trichome_sum_hint}</span>`
          : opts.showSumHint
            ? html`<span id=${hintId} class="jr-field-hint kc-tabular">${L.trichome_sum_label.replaceAll(
                "{sum}",
                () => String(parsedTri.provided ? parsedTri.sum : Math.trunc(triState.sum)),
              )}</span>`
            : nothing
      }
    </div>
  `;
}

/** Render the contextual cuttings-count integer input (1..500) with live validation feedback. */
export function renderCuttingsCountField(opts: CuttingsCountFieldOptions): TemplateResult {
  const { value, labels: L } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const domId = isEdit ? _toDomIdSuffix(editEntryId) : "";
  const inputId = isEdit ? `jr-edit-cuttings-${domId}` : "jr-composer-cuttings";
  const errId = isEdit ? `jr-edit-cuttings-err-${domId}` : "jr-composer-cuttings-err";
  const parsed = parseOptionalCuttingsCount(value);
  const isInvalid = parsed.provided && !parsed.valid;

  return html`
    <div class="jr-cuttings-box" data-cuttings-field=${isEdit ? editEntryId : "composer"}>
      <div class="jr-field">
        <label class="kc-field-label" for=${inputId}>${L.cuttings_count_label}</label>
        <input
          id=${inputId}
          name="cuttings_count"
          class="kc-input kc-tabular jr-cuttings-input"
          type="text"
          inputmode="numeric"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="none"
          spellcheck="false"
          enterkeyhint="done"
          data-cuttings-count-input="true"
          placeholder=${_nonEmptyAttr(L.cuttings_count_placeholder)}
          aria-invalid=${isInvalid ? "true" : "false"}
          aria-describedby=${isInvalid ? errId : nothing}
          .value=${live(value)}
          @input=${(ev: Event) => opts.onInput((ev.currentTarget as HTMLInputElement).value)}
        />
      </div>
      <div class="kc-live-region ${isInvalid ? "" : "is-empty"}" role="alert">
        ${
          isInvalid
            ? html`<span
                id=${errId}
                class="jr-trichome-err"
                data-cuttings-count-err="true"
              >${L.cuttings_count_range_error}</span>`
            : nothing
        }
      </div>
    </div>
  `;
}

/** Render the chip strip of snapshots currently linked to the entry draft. */
export function renderPickedPhotos(opts: PickedPhotosOptions): TemplateResult | typeof nothing {
  const uniquePaths: string[] = [];
  const seenPaths = new Set<string>();
  for (const fp of opts.snapshotPaths) {
    if (fp.trim() && !seenPaths.has(fp)) {
      seenPaths.add(fp);
      uniquePaths.push(fp);
    }
  }
  if (uniquePaths.length === 0) return nothing;

  const { snapshots, mediaUrls, labels: L, mediaTimelapseExclusions, onToggleTimelapse } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const snapByPath = new Map(snapshots.map((s) => [s.file_path, s]));

  return html`
    <div
      class="jr-picked-strip"
      role="group"
      aria-label=${L.filter_photos}
      data-picked-photos=${!isEdit ? "true" : nothing}
      data-edit-media-strip=${isEdit ? editEntryId : nothing}
    >
      ${uniquePaths.map((fp) => {
        const snap = snapByPath.get(fp);
        const { safeMediaPath, thumbUrl, failed } = _resolveThumbState(
          mediaUrls,
          snap?.image_url,
          opts.isMediaFailed,
        );
        const label = snap ? _formatSnapshotLabel(snap, L) : _formatFallbackFileName(fp);
        const isCamera =
          isEdit && (snap ? snap.source === "camera" : _hasOwnKey(mediaTimelapseExclusions, fp));
        const isExcluded = _getOwnBoolean(mediaTimelapseExclusions, fp);
        // Keep aria-label anchored to the pressed state so aria-pressed="true" never contradicts it.
        const timelapseAriaLabel = `${L.exclude_timelapse}: ${label}`;
        const timelapseTitle = isExcluded ? L.include_timelapse : L.exclude_timelapse;
        const removeLabel = `${L.remove_photo_link}: ${label}`;

        // Adjacent .jr-picked-label already names the photo; empty alt avoids duplicate readout.
        return html`
          <span
            class="kc-chip jr-picked-chip"
            data-picked-path=${!isEdit ? fp : nothing}
            data-edit-media-path=${isEdit ? fp : nothing}
            data-media-path=${safeMediaPath ?? nothing}
          >
            ${
              thumbUrl
                ? html`<img
                  class="jr-picked-thumb"
                  src=${thumbUrl}
                  alt=""
                  decoding="async"
                />`
                : html`<ha-icon
                  icon=${failed ? "mdi:image-broken-variant" : "mdi:image-outline"}
                  aria-hidden="true"
                ></ha-icon>`
            }
            <span class="jr-picked-label">${label}</span>
            ${
              isCamera && onToggleTimelapse
                ? html`
                  <button
                    type="button"
                    class="jr-picked-remove ${isExcluded ? "is-excluded" : ""}"
                    data-edit-toggle-timelapse=${fp}
                    aria-pressed=${isExcluded ? "true" : "false"}
                    aria-label=${timelapseAriaLabel}
                    title=${_nonEmptyAttr(timelapseTitle)}
                    @click=${() => onToggleTimelapse(fp)}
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
              aria-label=${removeLabel}
              title=${_nonEmptyAttr(removeLabel)}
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
export function renderPhotoPicker(opts: PhotoPickerOptions): TemplateResult | typeof nothing {
  if (!opts.open || opts.snapshots.length === 0) return nothing;
  const { snapshots, selectedPaths, visibleCount, mediaUrls, labels: L } = opts;
  const editEntryId = _resolveEditEntryId(opts.entryId);
  const isEdit = editEntryId !== null;
  const domId = isEdit ? _toDomIdSuffix(editEntryId) : "";
  const hintId = isEdit ? `jr-edit-photo-hint-${domId}` : "jr-composer-photo-hint";

  const selectedSet = new Set<string>();
  for (const fp of selectedPaths) {
    if (fp.trim()) selectedSet.add(fp);
  }
  const maxReached = selectedSet.size >= MAX_JOURNAL_SNAPSHOT_PATHS;
  const reversed = [...snapshots].reverse();
  const safeVisibleCount = _normalizeVisibleCount(visibleCount, reversed.length);
  const visible = reversed.slice(0, safeVisibleCount);
  const hasMore = reversed.length > visible.length;

  return html`
    <div
      class="jr-photo-picker"
      data-photo-picker=${!isEdit ? "true" : nothing}
      data-edit-photo-picker=${isEdit ? editEntryId : nothing}
    >
      <div id=${hintId} class="jr-photo-picker-hint" aria-live="polite">
        ${
          maxReached
            ? L.photo_picker_max_reached.replaceAll("{max}", () =>
                String(MAX_JOURNAL_SNAPSHOT_PATHS),
              )
            : L.photo_picker_hint.replaceAll("{max}", () => String(MAX_JOURNAL_SNAPSHOT_PATHS))
        }
      </div>
      <div
        class="jr-photo-picker-grid"
        role="group"
        aria-label=${L.pick_photos_btn}
        aria-describedby=${hintId}
      >
        ${visible.map((snap) => {
          const isSel = selectedSet.has(snap.file_path);
          const { safeMediaPath, thumbUrl, failed } = _resolveThumbState(
            mediaUrls,
            snap.image_url,
            opts.isMediaFailed,
          );
          const lbl = _formatSnapshotLabel(snap, L);
          return html`
            <button
              type="button"
              class="jr-picker-tile ${isSel ? "is-selected" : ""}"
              data-pick-snapshot=${!isEdit ? snap.file_path : nothing}
              data-edit-pick-snapshot=${isEdit ? snap.file_path : nothing}
              data-media-path=${safeMediaPath ?? nothing}
              aria-pressed=${isSel ? "true" : "false"}
              ?disabled=${!isSel && maxReached}
              @click=${() => opts.onTogglePhoto(snap.file_path)}
            >
              <span class="jr-picker-media">
                ${
                  thumbUrl
                    ? html`<img src=${thumbUrl} alt="" decoding="async" />`
                    : html`<ha-icon
                      icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
                      aria-hidden="true"
                    ></ha-icon>`
                }
                ${
                  isSel
                    ? html`<span class="jr-picker-check" aria-hidden="true">
                      <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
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
                  .replaceAll("{shown}", () => String(visible.length))
                  .replaceAll("{total}", () => String(reversed.length))}
              </span>
              <button
                type="button"
                class="kc-btn-secondary"
                data-picker-load-more=${!isEdit ? "true" : nothing}
                data-edit-picker-load-more=${isEdit ? editEntryId : nothing}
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
