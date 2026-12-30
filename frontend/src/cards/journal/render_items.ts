/**
 * Pure Lit template renderer for unified Grow Journal timeline rows.
 *
 * Every entry — whether manual note, camera snapshot, trichome check, AI Grow
 * Check, or phase change — uses the exact same visual anatomy, inline editor,
 * star toggle, and delete confirmation.
 */

import { html, nothing, type TemplateResult } from "lit";
import { unsafeHTML } from "lit/directives/unsafe-html.js";

import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import { renderSafeMarkdownHtml } from "../../markdown.ts";
import { formatDashSep } from "../../shared/format.ts";
import { renderTrichomeBar } from "../../shared/trichome.ts";
import type {
  JournalAiMetadata,
  JournalMediaItem,
  JournalPayload,
  JournalTimelineItem,
  JournalTrichomeReading,
} from "../../types.ts";
import type { JournalComposerController } from "./composer_controller.ts";
import {
  type EntryEditDraft,
  entryDraftHasContent,
  extractPlainMarkdownSummary,
  formatClimateContext,
  formatJournalTimestamp,
  hasCuttingsTag,
  isLongJournalContent,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalCuttingsCount,
  parseOptionalTrichomeDraft,
  shouldPromoteCuttingsTag,
  tagColor,
  tagIcon,
} from "./formatters.ts";
import type { JournalLightboxController } from "./lightbox_controller.ts";
import {
  renderCuttingsCountField,
  renderPhotoPicker,
  renderPickedPhotos,
  renderTagPicker,
  renderTitleContentFields,
  renderTrichomeFields,
} from "./render_form_parts.ts";
import type { TimelinePhaseGroup } from "./timeline.ts";

/** Shared per-render context constructed once in `journal-card.ts` and reused for every row. */
export interface TimelineRowContext {
  payload: JournalPayload;
  lang: string;
  labels: JournalCardLabels;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  showCameraLabel: boolean;
  composer: JournalComposerController;
  lightbox: JournalLightboxController;
  openMenuEntryId: string | null;
  highlightedEntryKey?: string | null;
  expandedContentIds: ReadonlySet<string>;
  onToggleContent: (entryId: string) => void;
  onToggleEntryMenu: (entryId: string) => void;
  onCloseEntryMenu: (restoreFocus?: boolean) => void;
  onMenuKeyDown: (ev: KeyboardEvent, entryId: string) => void;
  onImageError: (path: string | null | undefined) => void;
}

const _DEFAULT_PHASE_COLOR = "#64748b";
const _HEX_COLOR_RE = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const _FUNC_COLOR_RE = /^(?:rgba?|hsla?)\(\s*[0-9.%\s,/-]+\)$/i;
const _CSS_VAR_COLOR_RE =
  /^var\(\s*--[a-z0-9_-]+(?:\s*,\s*#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8}))?\s*\)$/i;
const _SAFE_HA_ICON_RE = /^(?:mdi|hass|phu|si|fa[srb]?):[a-z0-9][a-z0-9_-]*$/i;

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// malformed URLs cannot forge external origins, inject schemes, or break attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject percent-encoded ASCII control chars after path decoding
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// Accept browser Object URLs (e.g. `blob:https://ha.local/uuid`) while rejecting `blob://` and nested active schemes.
const _SAFE_BLOB_URL_RE = /^blob:(?!\/\/)(?!(?:javascript|data|vbscript):).+$/i;
// Encode `%`, whitespace, and control chars so IDs remain valid single tokens in `aria-controls` / `for`.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly encode ASCII control chars in DOM id tokens
const _UNSAFE_DOM_ID_CHAR_RE = /[%\s\u0000-\u001f\u007f]/g;

interface ResolvedInlineMedia {
  safeMediaPath: string | null;
  src: string | null;
  failed: boolean;
}

interface NormalizedTrichomeReading {
  clear: number;
  cloudy: number;
  amber: number;
}

interface TagEntry {
  id: string;
  label: string;
}

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _nonEmptyAttr(value: string | null | undefined): string | typeof nothing {
  const trimmed = _trimStr(value);
  return trimmed || nothing;
}

function _joinClasses(...parts: ReadonlyArray<string | false | null | undefined>): string {
  return parts
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join(" ");
}

function _toDomIdSuffix(entryId: string): string {
  return entryId.replace(
    _UNSAFE_DOM_ID_CHAR_RE,
    (ch) => `%${ch.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

function _sanitizeCssColor(raw: string | null | undefined, fallback: string): string {
  const trimmed = _trimStr(raw);
  if (
    trimmed &&
    (_HEX_COLOR_RE.test(trimmed) || _FUNC_COLOR_RE.test(trimmed) || _CSS_VAR_COLOR_RE.test(trimmed))
  ) {
    return trimmed;
  }
  return fallback;
}

function _resolveItemIcon(item: JournalTimelineItem, primaryTag: string): string {
  const explicit = _trimStr(item.primary_icon);
  if (explicit && _SAFE_HA_ICON_RE.test(explicit)) {
    return explicit;
  }
  return tagIcon(primaryTag);
}

function _isSafeMediaPath(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || _UNSAFE_URL_CHARS_RE.test(raw)) {
    return false;
  }
  const queryOrHashIdx = raw.search(/[?#]/);
  const rawPath = queryOrHashIdx === -1 ? raw : raw.slice(0, queryOrHashIdx);
  if (rawPath.length < 2) {
    return false;
  }
  for (const segment of rawPath.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      return false;
    }
    if (
      _CONTROL_CHARS_RE.test(decoded) ||
      decoded.split(/[/\\]/).some((part) => part === "." || part === "..")
    ) {
      return false;
    }
  }
  return true;
}

function _resolveSafeMediaSrc(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw || _UNSAFE_URL_CHARS_RE.test(raw)) {
    return null;
  }
  if (raw.startsWith("/")) {
    return _isSafeMediaPath(raw) ? raw : null;
  }
  if (_SAFE_BLOB_URL_RE.test(raw)) {
    return raw;
  }
  return null;
}

function _getOwnMediaSrc(
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  path: string,
): string | null {
  // Use Object.hasOwn so prototype keys like "toString"/"constructor" never resolve as media URLs.
  if (!mediaUrls || typeof mediaUrls !== "object" || !Object.hasOwn(mediaUrls, path)) {
    return null;
  }
  const raw = mediaUrls[path];
  return typeof raw === "string" ? raw : null;
}

function _resolveInlineMedia(
  rawUrl: string,
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  isMediaFailed?: (path: string | null | undefined) => boolean,
): ResolvedInlineMedia {
  const safeMediaPath = _isSafeMediaPath(rawUrl) ? rawUrl : null;
  const rawSrc = safeMediaPath ? _getOwnMediaSrc(mediaUrls, safeMediaPath) : null;
  const hasNonBlankSrc = rawSrc !== null && rawSrc.trim().length > 0;
  const safeSrc = hasNonBlankSrc ? _resolveSafeMediaSrc(rawSrc) : null;
  const invalidPath = safeMediaPath === null;
  const invalidSrc = hasNonBlankSrc && safeSrc === null;
  const failed = invalidPath || invalidSrc || Boolean(isMediaFailed?.(safeMediaPath));
  return {
    safeMediaPath,
    src: failed ? null : safeSrc,
    failed,
  };
}

function _buildSafeEditMediaProps(ctx: TimelineRowContext): {
  mediaUrls: Record<string, string>;
  isMediaFailed: (path: string | null | undefined) => boolean;
} {
  const safeUrls = Object.create(null) as Record<string, string>;
  const rejectedPaths = new Set<string>();
  const rawMap = ctx.mediaUrls;
  if (rawMap && typeof rawMap === "object") {
    for (const key of Object.keys(rawMap)) {
      if (!_isSafeMediaPath(key)) continue;
      // Omit failed paths from the hydrated map so stale cached URLs never mask broken-media icons.
      if (ctx.isMediaFailed?.(key)) continue;
      const val = rawMap[key];
      if (typeof val !== "string" || !val.trim()) continue;
      const safeSrc = _resolveSafeMediaSrc(val);
      if (safeSrc) {
        safeUrls[key] = safeSrc;
      } else {
        rejectedPaths.add(key);
      }
    }
  }
  const isMediaFailed = (path: string | null | undefined): boolean =>
    (typeof path === "string" && rejectedPaths.has(path)) || Boolean(ctx.isMediaFailed?.(path));
  return { mediaUrls: safeUrls, isMediaFailed };
}

function _formatRunDay(runDay: number | null | undefined, dayPrefix: string): string {
  if (typeof runDay !== "number" || !Number.isFinite(runDay) || runDay < 0) return "";
  const prefix = _trimStr(dayPrefix);
  const day = Math.trunc(runDay);
  return prefix ? `${prefix} ${day}` : String(day);
}

function _formatDurationDays(durationDays: number | null | undefined, daysUnit: string): string {
  if (typeof durationDays !== "number" || !Number.isFinite(durationDays) || durationDays <= 0) {
    return "";
  }
  const unit = _trimStr(daysUnit);
  const days = Math.max(1, Math.round(durationDays));
  return unit ? `${days} ${unit}` : String(days);
}

function _formatContextualLabel(actionLabel: string, context: string, lang: string): string {
  const action = _trimStr(actionLabel);
  const ctxText = _trimStr(context);
  if (!action) return ctxText;
  if (!ctxText) return action;
  return `${action}${formatDashSep(lang)}${ctxText}`;
}

function _isValidTrichomePct(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100;
}

function _normalizeTrichomeReading(
  reading: JournalTrichomeReading | null | undefined,
): NormalizedTrichomeReading | null {
  if (!reading || typeof reading !== "object") return null;
  const { clear_pct, cloudy_pct, amber_pct } = reading;
  if (
    !_isValidTrichomePct(clear_pct) ||
    !_isValidTrichomePct(cloudy_pct) ||
    !_isValidTrichomePct(amber_pct)
  ) {
    return null;
  }
  const clear = Math.round(clear_pct) + 0;
  const cloudy = Math.round(cloudy_pct) + 0;
  const amber = Math.round(amber_pct) + 0;
  if (clear + cloudy + amber <= 0) return null;
  return { clear, cloudy, amber };
}

function _extractTagEntries(item: JournalTimelineItem): TagEntry[] {
  const rawTags = Array.isArray(item.tags) ? item.tags : [];
  const rawLabels = Array.isArray(item.tag_labels) ? item.tag_labels : [];
  const entries: TagEntry[] = [];
  for (let i = 0; i < rawTags.length; i += 1) {
    const id = _trimStr(rawTags[i]);
    if (!id) continue;
    const label = _trimStr(rawLabels[i]) || id;
    entries.push({ id, label });
  }
  return entries;
}

function _extractCameraLabels(mediaList: readonly JournalMediaItem[]): string[] {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const media of mediaList) {
    const label = _trimStr(media.camera_label);
    if (label && !seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels;
}

function _renderInlineEditForm(
  ctx: TimelineRowContext,
  entryId: string,
  draft: EntryEditDraft,
): TemplateResult {
  const { payload, composer, labels: L } = ctx;
  const presetTags = Array.isArray(payload.preset_tags) ? payload.preset_tags : [];
  const snapshots = Array.isArray(payload.snapshots) ? payload.snapshots : [];
  const snapshotPaths = Array.isArray(draft.snapshotPaths) ? draft.snapshotPaths : [];
  const draftTags = Array.isArray(draft.tags) ? draft.tags : [];
  const titleValue = typeof draft.title === "string" ? draft.title : "";
  const contentValue = typeof draft.content === "string" ? draft.content : "";
  const tsValue = typeof draft.timestampLocal === "string" ? draft.timestampLocal : "";
  const safeDraft: EntryEditDraft = {
    ...draft,
    tags: draftTags,
    snapshotPaths,
    title: titleValue,
    content: contentValue,
    timestampLocal: tsValue,
  };
  const safeEditMedia = _buildSafeEditMediaProps(ctx);

  const showTrichomes = Boolean(draft.showTrichomes);
  const editTri = parseOptionalTrichomeDraft(
    draft.trichomeClear,
    draft.trichomeCloudy,
    draft.trichomeAmber,
  );
  const editTriInvalid = editTri.provided && !editTri.valid;
  const cuttingsValue = typeof draft.cuttingsCount === "string" ? draft.cuttingsCount : "";
  const showCuttingsField = hasCuttingsTag(draftTags);
  const editCuttings = showCuttingsField
    ? parseOptionalCuttingsCount(cuttingsValue)
    : { provided: false, valid: true, value: null };
  const editCuttingsInvalid = editCuttings.provided && !editCuttings.valid;
  const nonBlankSnapshotCount = snapshotPaths.filter((fp) => fp.trim().length > 0).length;
  const hasContent = entryDraftHasContent({
    title: titleValue,
    content: contentValue,
    snapshotCount: nonBlankSnapshotCount,
    trichomesProvided: editTri.provided,
    cuttingsCountProvided: editCuttings.provided && editCuttings.valid,
    tags: draftTags,
  });
  const domId = _toDomIdSuffix(entryId);
  const editFormId = `jr-edit-form-${domId}`;
  const editTsId = `jr-edit-ts-${domId}`;
  const actionBusy = Boolean(composer.submitting || composer.updatingEntry);
  const safeVisibleCount =
    draft.photoPickerVisibleCount === Number.POSITIVE_INFINITY
      ? snapshots.length
      : Number.isFinite(draft.photoPickerVisibleCount) && draft.photoPickerVisibleCount >= 1
        ? Math.floor(draft.photoPickerVisibleCount)
        : PHOTO_PICKER_PAGE_SIZE;

  return html`
    <form
      id=${editFormId}
      class="jr-panel jr-inline-edit"
      data-edit-entry-form=${entryId}
      aria-busy=${actionBusy ? "true" : nothing}
      @submit=${(ev: Event) => {
        void composer.saveEntryEdit(ev);
      }}
    >
      ${renderTitleContentFields({
        entryId,
        title: titleValue,
        content: contentValue,
        labels: L,
        onTitleInput: (title) => composer.updateEditingEntry({ title }),
        onContentInput: (content) => composer.updateEditingEntry({ content }),
      })}

      ${renderTagPicker({
        entryId,
        draft: safeDraft,
        presetTags,
        labels: L,
        promoteCuttings: shouldPromoteCuttingsTag(payload.selected_run),
        onToggleTag: (tagId) => composer.toggleDraftTag("edit", tagId),
        onToggleMoreTags: () => composer.updateEditingEntry({ showMoreTags: !draft.showMoreTags }),
        onCustomTagInput: (val) => composer.updateEditingEntry({ customTagInput: val }),
        onCommitCustomTag: () => composer.commitDraftCustomTag("edit"),
      })}

      ${
        showCuttingsField
          ? renderCuttingsCountField({
              entryId,
              value: cuttingsValue,
              labels: L,
              onInput: (cuttingsCount) => composer.updateEditingEntry({ cuttingsCount }),
            })
          : nothing
      }

      ${
        showTrichomes
          ? renderTrichomeFields({
              entryId,
              draft: safeDraft,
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
        selectedPaths: snapshotPaths,
        visibleCount: safeVisibleCount,
        mediaUrls: safeEditMedia.mediaUrls,
        isMediaFailed: safeEditMedia.isMediaFailed,
        labels: L,
        onTogglePhoto: (fp) => composer.toggleDraftPhoto("edit", fp),
        onLoadMore: () =>
          composer.updateEditingEntry({
            photoPickerVisibleCount: safeVisibleCount + PHOTO_PICKER_PAGE_SIZE,
          }),
      })}

      ${renderPickedPhotos({
        entryId,
        snapshotPaths,
        snapshots,
        mediaUrls: safeEditMedia.mediaUrls,
        isMediaFailed: safeEditMedia.isMediaFailed,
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
          .value=${tsValue}
          @input=${(ev: Event) =>
            composer.updateEditingEntry({
              timestampLocal: (ev.currentTarget as HTMLInputElement).value,
            })}
        />
      </div>

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          <button
            type="button"
            class=${_joinClasses("kc-btn-secondary", showTrichomes && "is-active")}
            data-edit-toggle-trichomes=${entryId}
            aria-expanded=${showTrichomes ? "true" : "false"}
            @click=${() => composer.updateEditingEntry({ showTrichomes: !showTrichomes })}
          >
            <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <span>${L.trichome_toggle_add}</span>
          </button>
          ${
            snapshots.length > 0
              ? html`
                <button
                  type="button"
                  class=${_joinClasses("kc-btn-secondary", draft.photoPickerOpen && "is-active")}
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
            aria-busy=${composer.submitting ? "true" : nothing}
            ?disabled=${actionBusy || !hasContent || editTriInvalid || editCuttingsInvalid}
          >
            <ha-icon
              class=${composer.submitting ? "jr-spin" : nothing}
              icon=${composer.submitting ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            <span>${composer.submitting ? L.saving : L.save_changes_btn}</span>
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
  const confirmDelId = `jr-confirm-del-${_toDomIdSuffix(entryId)}`;
  return html`
    <div
      id=${confirmDelId}
      class="kc-confirm-bar is-danger jr-confirm-bar"
      role="region"
      aria-label=${_nonEmptyAttr(confirmDelText)}
      aria-busy=${actionBusy ? "true" : nothing}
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
          aria-busy=${actionBusy ? "true" : nothing}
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
  entryId: string,
  entryContext: string,
  isMenuOpen: boolean,
  isEditing: boolean,
  isConfirmingDel: boolean,
  actionBusy: boolean,
): TemplateResult | typeof nothing {
  if (!entryId) return nothing;
  const { lang, composer, labels: L } = ctx;
  const domId = _toDomIdSuffix(entryId);
  const menuId = `jr-entry-menu-${domId}`;
  const editFormId = `jr-edit-form-${domId}`;
  const confirmDelId = `jr-confirm-del-${domId}`;
  const menuLabel = _formatContextualLabel(L.entry_actions_btn, entryContext, lang);

  return html`
    <div class=${_joinClasses("jr-item-menu-wrap", isMenuOpen && "is-open")}>
      <button
        type="button"
        class=${_joinClasses("kc-icon-btn", "jr-row-menu-btn", isMenuOpen && "is-active")}
        data-entry-menu-toggle=${entryId}
        aria-haspopup="menu"
        aria-expanded=${isMenuOpen ? "true" : "false"}
        aria-controls=${isMenuOpen ? menuId : nothing}
        aria-label=${menuLabel || nothing}
        title=${_nonEmptyAttr(L.entry_actions_btn)}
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
              id=${menuId}
              class="jr-row-menu"
              role="menu"
              data-entry-menu=${entryId}
              aria-label=${menuLabel || nothing}
              @click=${(ev: Event) => ev.stopPropagation()}
              @keydown=${(ev: KeyboardEvent) => ctx.onMenuKeyDown(ev, entryId)}
            >
              <button
                type="button"
                class=${_joinClasses("jr-row-menu-item", item.starred && "is-starred")}
                role="menuitemcheckbox"
                aria-checked=${item.starred ? "true" : "false"}
                data-star-entry=${entryId}
                ?disabled=${actionBusy}
                @click=${() => {
                  ctx.onCloseEntryMenu(false);
                  void composer.patchEntry(entryId, { starred: !item.starred });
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
                aria-controls=${isEditing ? editFormId : nothing}
                @click=${() => {
                  ctx.onCloseEntryMenu(false);
                  if (isEditing) {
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
                aria-expanded=${isConfirmingDel ? "true" : "false"}
                aria-controls=${isConfirmingDel ? confirmDelId : nothing}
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

function _renderTrichomeReadout(
  entryId: string,
  reading: JournalTrichomeReading | null | undefined,
  labels: JournalCardLabels,
): TemplateResult | typeof nothing {
  const tri = _normalizeTrichomeReading(reading);
  if (!tri) return nothing;
  const summaryText = labels.trichome_summary
    .replaceAll("{clear}", () => String(tri.clear))
    .replaceAll("{cloudy}", () => String(tri.cloudy))
    .replaceAll("{amber}", () => String(tri.amber));

  return html`
    <div class="jr-trichome-readout" data-trichome-reading=${entryId || nothing}>
      ${renderTrichomeBar({
        clearPct: tri.clear,
        cloudyPct: tri.cloudy,
        amberPct: tri.amber,
        barClass: "jr-trichome-bar",
      })}
      <span class="jr-trichome-summary kc-tabular">${summaryText}</span>
    </div>
  `;
}

function _renderContentBlock(
  ctx: TimelineRowContext,
  entryId: string,
  entryContext: string,
  content: string | null | undefined,
  isExpanded: boolean,
): TemplateResult | typeof nothing {
  if (typeof content !== "string" || !content.trim()) return nothing;
  const { lang, labels: L } = ctx;
  const isLong = isLongJournalContent(content);
  const isClamped = isLong && !isExpanded;
  const contentId = entryId ? `jr-item-content-${_toDomIdSuffix(entryId)}` : "";
  const toggleText = isExpanded ? L.content_show_less : L.content_show_more;
  // Keep visible text first in aria-label so WCAG 2.5.3 Label-in-Name holds while disambiguating rows.
  const toggleAriaLabel = _formatContextualLabel(toggleText, entryContext, lang);

  return html`
    <div class="jr-item-content-wrap">
      <div
        id=${contentId || nothing}
        class=${_joinClasses("kc-md", "jr-item-content", isClamped && "is-clamped")}
        data-entry-content=${entryId || nothing}
      >
        ${unsafeHTML(renderSafeMarkdownHtml(content))}
      </div>
      ${
        isLong
          ? html`
            <button
              type="button"
              class="jr-link-btn jr-content-toggle"
              data-toggle-content=${entryId || nothing}
              aria-expanded=${isExpanded ? "true" : "false"}
              aria-controls=${contentId || nothing}
              aria-label=${toggleAriaLabel || nothing}
              ?disabled=${!entryId}
              @click=${() => ctx.onToggleContent(entryId)}
            >
              <ha-icon
                icon=${isExpanded ? "mdi:chevron-up" : "mdi:chevron-down"}
                aria-hidden="true"
              ></ha-icon>
              <span>${toggleText}</span>
            </button>
          `
          : nothing
      }
    </div>
  `;
}

function _renderAiProvenance(
  entryId: string,
  aiMeta: JournalAiMetadata | null | undefined,
  labels: JournalCardLabels,
): TemplateResult | typeof nothing {
  if (!aiMeta || typeof aiMeta !== "object") return nothing;
  const aiTaskEntity = _trimStr(aiMeta.ai_task_entity);
  const focus = _trimStr(aiMeta.focus);
  const includedSections = Array.isArray(aiMeta.included_sections)
    ? aiMeta.included_sections.map((section) => _trimStr(section)).filter(Boolean)
    : [];
  const language = _trimStr(aiMeta.language);
  const cameraAttached = Boolean(aiMeta.camera_attached);
  const turnCount =
    typeof aiMeta.turn_count === "number" &&
    Number.isFinite(aiMeta.turn_count) &&
    Math.trunc(aiMeta.turn_count) > 1
      ? Math.trunc(aiMeta.turn_count)
      : null;

  if (
    !aiTaskEntity &&
    !focus &&
    includedSections.length === 0 &&
    !language &&
    !cameraAttached &&
    turnCount === null
  ) {
    return nothing;
  }

  return html`
    <details class="jr-ai-provenance" data-ai-provenance=${entryId || nothing}>
      <summary>${labels.ai_provenance_toggle}</summary>
      <dl class="jr-ai-prov-list">
        ${
          aiTaskEntity
            ? html`<dt>${labels.ai_prov_model}</dt><dd><code dir="ltr">${aiTaskEntity}</code></dd>`
            : nothing
        }
        ${focus ? html`<dt>${labels.ai_prov_focus}</dt><dd>${focus}</dd>` : nothing}
        ${
          includedSections.length > 0
            ? html`<dt>${labels.ai_prov_sections}</dt><dd>${includedSections.join(", ")}</dd>`
            : nothing
        }
        ${language ? html`<dt>${labels.ai_prov_language}</dt><dd>${language}</dd>` : nothing}
        ${
          cameraAttached
            ? html`<dt>${labels.ai_prov_camera}</dt><dd>${labels.ai_prov_camera_yes}</dd>`
            : nothing
        }
        ${
          turnCount !== null
            ? html`<dt>${labels.ai_prov_turns}</dt><dd class="kc-tabular">${turnCount}</dd>`
            : nothing
        }
      </dl>
    </details>
  `;
}

function _renderInlineMediaStrip(
  ctx: TimelineRowContext,
  item: JournalTimelineItem,
  mediaList: readonly JournalMediaItem[],
  entryContext: string,
): TemplateResult | typeof nothing {
  const { lang, lightbox, labels: L } = ctx;
  const rawUrls = mediaList
    .map((m) => (typeof m.image_url === "string" ? m.image_url : ""))
    .filter((u) => u.trim().length > 0);
  if (rawUrls.length === 0) return nothing;

  const renderThumb = (rawUrl: string, baseLabel: string, extraCls = ""): TemplateResult => {
    const { safeMediaPath, src, failed } = _resolveInlineMedia(
      rawUrl,
      ctx.mediaUrls,
      ctx.isMediaFailed,
    );
    const ariaLabel = failed
      ? _formatContextualLabel(baseLabel, L.media_load_error, lang)
      : baseLabel;
    const isPending = safeMediaPath !== null && src === null && !failed;
    return html`
      <button
        type="button"
        class=${_joinClasses("jr-inline-photo", extraCls)}
        data-media-path=${safeMediaPath ?? nothing}
        data-media-failed=${failed ? "true" : nothing}
        aria-label=${ariaLabel || nothing}
        aria-busy=${isPending ? "true" : nothing}
        title=${failed ? _nonEmptyAttr(L.media_load_error) : nothing}
        ?disabled=${safeMediaPath === null}
        @click=${() => {
          if (safeMediaPath) {
            lightbox.openPhotoUrl(item, safeMediaPath);
          }
        }}
      >
        ${
          src
            ? html`<img
              src=${src}
              alt=""
              decoding="async"
              @error=${() => ctx.onImageError(safeMediaPath)}
            />`
            : html`<ha-icon
              icon=${failed ? "mdi:image-broken-variant" : "mdi:camera-outline"}
              aria-hidden="true"
            ></ha-icon>`
        }
      </button>
    `;
  };

  if (rawUrls.length === 1) {
    return renderThumb(rawUrls[0], _formatContextualLabel(L.open_photo, entryContext, lang));
  }
  const stripLabel = _formatContextualLabel(L.filter_photos, entryContext, lang);
  return html`
    <div
      class="jr-inline-photos"
      role="group"
      aria-label=${stripLabel || nothing}
      data-multi-photo-strip="true"
    >
      ${rawUrls.map((u, idx) =>
        renderThumb(
          u,
          _formatContextualLabel(
            `${L.open_photo} ${idx + 1}/${rawUrls.length}`,
            entryContext,
            lang,
          ),
          "is-multi",
        ),
      )}
    </div>
  `;
}

export function renderPhaseGroupHeader(
  group: TimelinePhaseGroup,
  ctx: TimelineRowContext,
): TemplateResult | typeof nothing {
  const { composer, labels: L } = ctx;
  const phaseLabel = _trimStr(group.phaseLabel);
  const headerEntry = group.headerEntry;
  if (!phaseLabel && !headerEntry) return nothing;

  const phaseAttr = _nonEmptyAttr(group.phase);
  const phaseColor = _sanitizeCssColor(group.color, _DEFAULT_PHASE_COLOR);
  const metaParts = [
    _formatDurationDays(group.durationDays, L.days_unit),
    _trimStr(group.dateRange),
  ]
    .filter(Boolean)
    .join(" · ");

  if (headerEntry) {
    const entryId = _trimStr(headerEntry.entry_id);
    const editingDraft =
      entryId && composer.editingEntry && _trimStr(composer.editingEntry.entryId) === entryId
        ? composer.editingEntry
        : null;
    const isEditing = editingDraft !== null;
    const isConfirmingDel = Boolean(entryId && _trimStr(composer.confirmDeleteEntryId) === entryId);
    const isMenuOpen = Boolean(entryId && _trimStr(ctx.openMenuEntryId) === entryId);
    const isHighlighted = Boolean(entryId && _trimStr(ctx.highlightedEntryKey) === entryId);
    const actionBusy = Boolean(composer.submitting || composer.updatingEntry);
    const headerTags = _extractTagEntries(headerEntry);
    const title = phaseLabel || headerTags[0]?.label || L.tab_timeline;
    const dayLabel = _formatRunDay(headerEntry.run_day, L.day_prefix);
    const entryContext = [title, dayLabel].filter(Boolean).join(", ");
    const headerNote =
      _trimStr(headerEntry.title) || extractPlainMarkdownSummary(headerEntry.content);
    const headerMediaCount = Array.isArray(headerEntry.media) ? headerEntry.media.length : 0;
    const confirmDelText =
      headerMediaCount > 0 ? L.confirm_delete_entry_with_photos : L.confirm_delete_entry;
    const rowClass = _joinClasses(
      "jr-phase-head",
      "jr-item",
      "is-phase-header",
      isEditing && "is-editing",
      isMenuOpen && "is-menu-open",
      isHighlighted && "is-highlighted",
    );

    return html`
      <div
        class=${rowClass}
        data-phase-group=${phaseAttr}
        data-entry-id=${entryId || nothing}
      >
        <div class="jr-phase-head-row">
          <div class="jr-phase-head-info">
            <span class="jr-phase-dot" style="--phase-color: ${phaseColor}" aria-hidden="true"></span>
            <span class="jr-phase-title">${title}</span>
            ${
              headerEntry.starred
                ? html`<ha-icon
                  class="jr-starred-mark"
                  icon="mdi:star"
                  role="img"
                  aria-label=${_nonEmptyAttr(L.filter_starred)}
                  title=${_nonEmptyAttr(L.filter_starred)}
                ></ha-icon>`
                : nothing
            }
            ${
              metaParts
                ? html`<span class="jr-phase-meta kc-tabular">· ${metaParts}</span>`
                : nothing
            }
            ${
              headerNote && !isEditing
                ? html`<span class="jr-phase-note">· ${headerNote}</span>`
                : nothing
            }
          </div>
          ${_renderRowActionMenu(
            ctx,
            headerEntry,
            entryId,
            entryContext,
            isMenuOpen,
            isEditing,
            isConfirmingDel,
            actionBusy,
          )}
        </div>
        ${editingDraft ? _renderInlineEditForm(ctx, entryId, editingDraft) : nothing}
        ${
          isConfirmingDel
            ? _renderDeleteConfirmBar(ctx, entryId, confirmDelText, actionBusy)
            : nothing
        }
      </div>
    `;
  }

  return html`
    <div class="jr-phase-head" data-phase-group=${phaseAttr}>
      <div class="jr-phase-head-row">
        <div class="jr-phase-head-info">
          <span class="jr-phase-dot" style="--phase-color: ${phaseColor}" aria-hidden="true"></span>
          <span class="jr-phase-title">${phaseLabel}</span>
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
  const { lang, composer, labels: L } = ctx;
  const ts = formatJournalTimestamp(item.timestamp_utc, lang);
  const climate = formatClimateContext(item, lang, L.rh_unit);
  const entryId = _trimStr(item.entry_id);
  const mediaList = Array.isArray(item.media) ? item.media : [];
  const tagEntries = _extractTagEntries(item);
  const primaryTag = _trimStr(item.primary_tag) || tagEntries[0]?.id || "";
  const accent = tagColor(primaryTag, mediaList.length > 0);
  const icon = _resolveItemIcon(item, primaryTag);
  const editingDraft =
    entryId && composer.editingEntry && _trimStr(composer.editingEntry.entryId) === entryId
      ? composer.editingEntry
      : null;
  const isEditing = editingDraft !== null;
  const isConfirmingDel = Boolean(entryId && _trimStr(composer.confirmDeleteEntryId) === entryId);
  const isMenuOpen = Boolean(entryId && _trimStr(ctx.openMenuEntryId) === entryId);
  const isHighlighted = Boolean(entryId && _trimStr(ctx.highlightedEntryKey) === entryId);
  const aiMeta = item.ai_metadata && typeof item.ai_metadata === "object" ? item.ai_metadata : null;
  const isAiEntry = aiMeta !== null;
  const isContentExpanded = Boolean(entryId && ctx.expandedContentIds.has(entryId));
  const anyCameraExcluded = mediaList.some(
    (m) => m.source === "camera" && Boolean(m.exclude_from_timelapse),
  );
  const cameraLabels = ctx.showCameraLabel ? _extractCameraLabels(mediaList) : [];
  const dayLabel = _formatRunDay(item.run_day, L.day_prefix);
  const phaseLabel = _trimStr(item.phase_label);
  const explicitTitle = _trimStr(item.title);
  const primaryTitle =
    explicitTitle || tagEntries[0]?.label || dayLabel || phaseLabel || L.tab_timeline;
  const hasHeadlineOrTag = Boolean(explicitTitle || tagEntries.length > 0);
  const entryContext = [
    primaryTitle,
    hasHeadlineOrTag ? dayLabel : "",
    phaseLabel && phaseLabel !== primaryTitle ? phaseLabel : "",
  ]
    .filter(Boolean)
    .join(", ");
  const headDay = hasHeadlineOrTag ? dayLabel : "";
  const confirmDelText =
    mediaList.length > 0 ? L.confirm_delete_entry_with_photos : L.confirm_delete_entry;
  const actionBusy = Boolean(composer.submitting || composer.updatingEntry);
  const rowClass = _joinClasses(
    "kc-divider-item",
    "jr-item",
    isAiEntry && "is-ai-check",
    isEditing && "is-editing",
    isMenuOpen && "is-menu-open",
    isHighlighted && "is-highlighted",
  );

  return html`
    <div
      class=${rowClass}
      style="--item-accent: ${accent}"
      data-entry-id=${entryId || nothing}
      data-ai-entry=${isAiEntry ? "true" : nothing}
    >
      <div class="jr-item-icon" aria-hidden="true">
        <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
      </div>
      <div class="jr-item-body">
        <div class="jr-item-head">
          <div class="jr-item-meta">
            ${
              explicitTitle
                ? html`
                  <span class="jr-item-title">${explicitTitle}</span>
                  ${tagEntries.map(
                    (tag) =>
                      html`<span class="kc-chip is-compact is-muted jr-extra-tag-pill" data-entry-tag=${tag.id}><span class="kc-chip-truncate">${tag.label}</span></span>`,
                  )}
                `
                : tagEntries.length > 0
                  ? html`
                    <span class="jr-item-title">${tagEntries[0].label}</span>
                    ${tagEntries
                      .slice(1)
                      .map(
                        (tag) =>
                          html`<span class="kc-chip is-compact is-muted jr-extra-tag-pill" data-entry-tag=${tag.id}><span class="kc-chip-truncate">${tag.label}</span></span>`,
                      )}
                  `
                  : html`<span class="jr-item-title kc-tabular">${primaryTitle}</span>`
            }
            ${
              item.starred
                ? html`<ha-icon
                  class="jr-starred-mark"
                  icon="mdi:star"
                  role="img"
                  aria-label=${_nonEmptyAttr(L.filter_starred)}
                  title=${_nonEmptyAttr(L.filter_starred)}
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
            ${
              typeof item.cuttings_count === "number" &&
              Number.isFinite(item.cuttings_count) &&
              item.cuttings_count > 0
                ? html`<span
                  class="kc-chip is-compact jr-cuttings-badge kc-tabular"
                  data-cuttings-badge="true"
                >
                  <ha-icon icon="mdi:sprout" aria-hidden="true"></ha-icon>
                  <span>${
                    Math.trunc(item.cuttings_count) === 1
                      ? L.cuttings_count_badge_one
                      : L.cuttings_count_badge.replaceAll("{count}", () =>
                          String(Math.trunc(item.cuttings_count as number)),
                        )
                  }</span>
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
                  title=${_nonEmptyAttr(L.excluded_from_timelapse_badge)}
                  aria-label=${_nonEmptyAttr(L.excluded_from_timelapse_badge)}
                ></ha-icon>`
                : nothing
            }
          </div>
          ${headDay ? html`<span class="jr-item-when kc-tabular">${headDay}</span>` : nothing}
        </div>

        ${
          editingDraft
            ? _renderInlineEditForm(ctx, entryId, editingDraft)
            : html`
              ${_renderTrichomeReadout(entryId, item.trichome_reading, L)}
              ${_renderContentBlock(ctx, entryId, entryContext, item.content, isContentExpanded)}
              ${_renderAiProvenance(entryId, aiMeta, L)}
            `
        }

        ${
          ts || climate
            ? html`
              <div class="jr-item-context kc-tabular">
                ${ts ? html`<span class="jr-item-ts">${ts}</span>` : nothing}
                ${ts && climate ? html`<span class="jr-meta-sep" aria-hidden="true">·</span>` : nothing}
                ${climate ? html`<span class="jr-item-climate">${climate}</span>` : nothing}
              </div>
            `
            : nothing
        }

        ${isConfirmingDel ? _renderDeleteConfirmBar(ctx, entryId, confirmDelText, actionBusy) : nothing}
      </div>

      ${!isEditing ? _renderInlineMediaStrip(ctx, item, mediaList, entryContext) : nothing}

      ${_renderRowActionMenu(
        ctx,
        item,
        entryId,
        entryContext,
        isMenuOpen,
        isEditing,
        isConfirmingDel,
        actionBusy,
      )}
    </div>
  `;
}
