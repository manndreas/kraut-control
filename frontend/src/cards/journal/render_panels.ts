/**
 * Pure Lit template renderers for unified Grow Journal collapsible & modal panels:
 * - Edit Run Metadata panel (`renderEditRunPanel`)
 * - Unified New Journal Entry composer (`renderComposer`)
 * - Contextual Report Export drawer (`renderExportPanel`)
 * - Unified Full-screen Media Lightbox (`renderLightbox`)
 */

import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";

import { renderMediaLightbox } from "../../components/media_lightbox.ts";
import { CAMERA_CARD_I18N } from "../../generated/i18n/camera_card.ts";
import { JOURNAL_CARD_I18N, type JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import type {
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  RunMotherOption,
} from "../../types.ts";
import { renderDismissibleAlert } from "../shared.ts";
import type { JournalComposerController } from "./composer_controller.ts";
import { type JournalExportController, normalizeExportZipUrl } from "./export_controller.ts";
import {
  classifyPhotoRemoval,
  entryDraftHasContent,
  extractPlainMarkdownSummary,
  hasCuttingsTag,
  isMotherRunTypeBlocked,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_LINEAGE_LABEL_LENGTH,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalCuttingsCount,
  parseOptionalTrichomeDraft,
  runDisplayLabel,
  shouldPromoteCuttingsTag,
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

// Forbid whitespace, backslashes, HTML-breaking chars, and ASCII control chars so
// malformed URLs cannot forge external origins, active schemes, or break attributes.
// biome-ignore lint/suspicious/noControlCharactersInRegex: explicitly reject ASCII control chars including NUL and CRLF
const _UNSAFE_URL_CHARS_RE = /[\s\\<>"'`\u0000-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: reject raw or percent-encoded ASCII control chars
const _CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// Require http(s):// with a non-empty, userinfo-free authority to block credential URLs.
const _ABSOLUTE_HTTP_URL_RE = /^https?:\/\/[^/?#@]+(?:[/?#]|$)/i;
// Allow raster data URLs only; exclude image/svg+xml and text/html active content.
const _SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[A-Za-z0-9+/=]+$/i;

const _EMPTY_MEDIA_URLS: Readonly<Record<string, string>> = Object.freeze(
  Object.create(null) as Record<string, string>,
);

function _asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _nonEmptyAttr(value: string | null | undefined): string | typeof nothing {
  const trimmed = _trimStr(value);
  return trimmed || nothing;
}

function _hasValidArchivedRunId(runId: string | null | undefined): boolean {
  const clean = _trimStr(runId);
  return Boolean(clean && clean.toLowerCase() !== "current");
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
  if (typeof raw !== "string" || _CONTROL_CHARS_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (!trimmed || _UNSAFE_URL_CHARS_RE.test(trimmed)) return null;
  if (trimmed.startsWith("/")) {
    return _isSafeMediaPath(trimmed) ? trimmed : null;
  }
  if (/^blob:/i.test(trimmed) && trimmed.length > 5) return trimmed;
  if (_ABSOLUTE_HTTP_URL_RE.test(trimmed)) return trimmed;
  if (_SAFE_RASTER_DATA_URL_RE.test(trimmed)) return trimmed;
  return null;
}

interface SafeMediaLookup {
  readonly safePath: string | null;
  readonly safeSrc: string | undefined;
  readonly invalid: boolean;
}

function _lookupSafeMediaSrc(
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  rawPath: string | null | undefined,
): SafeMediaLookup {
  const cleanPath = _trimStr(rawPath);
  if (!cleanPath) {
    return { safePath: null, safeSrc: undefined, invalid: false };
  }
  if (!_isSafeMediaPath(cleanPath)) {
    return { safePath: null, safeSrc: undefined, invalid: true };
  }
  // Use Object.hasOwn so prototype keys never resolve as media URLs.
  if (!mediaUrls || !Object.hasOwn(mediaUrls, cleanPath)) {
    return { safePath: cleanPath, safeSrc: undefined, invalid: false };
  }
  const safeSrc = _resolveSafeMediaSrc(mediaUrls[cleanPath]);
  if (safeSrc === null) {
    return { safePath: cleanPath, safeSrc: undefined, invalid: true };
  }
  return { safePath: cleanPath, safeSrc, invalid: false };
}

function _buildSafeComposerMedia(
  snapshots: readonly JournalSnapshotItem[],
  mediaUrls: Readonly<Record<string, string>> | null | undefined,
  isMediaFailed?: (path: string | null | undefined) => boolean,
): {
  safeMediaUrls: Readonly<Record<string, string>>;
  isMediaFailed: (path: string | null | undefined) => boolean;
} {
  const safeMediaUrls = Object.create(null) as Record<string, string>;
  const failedPaths = new Set<string>();
  for (const snap of snapshots) {
    const rawUrl = snap?.image_url;
    if (typeof rawUrl !== "string" || !rawUrl.trim()) continue;
    const lookup = _lookupSafeMediaSrc(mediaUrls, rawUrl);
    if (lookup.invalid || rawUrl !== lookup.safePath || isMediaFailed?.(rawUrl)) {
      failedPaths.add(rawUrl);
    } else if (lookup.safeSrc) {
      safeMediaUrls[rawUrl] = lookup.safeSrc;
    }
  }
  return {
    safeMediaUrls,
    isMediaFailed: (path) =>
      Boolean(isMediaFailed?.(path)) || (typeof path === "string" && failedPaths.has(path)),
  };
}

function _countValidSnapshotPaths(paths: readonly string[]): number {
  const seen = new Set<string>();
  for (const raw of paths) {
    const clean = _trimStr(raw).replace(/^\/+/, "");
    // Mirror composer_controller.ts path validation so invalid paths never enable empty submits.
    if (!clean || clean.includes("\0") || clean.includes("\\") || clean.split("/").includes("..")) {
      continue;
    }
    seen.add(clean);
  }
  return seen.size;
}

function _resolveLightboxNav(
  snapshots: readonly JournalSnapshotItem[],
  snapshotIndex: number | null,
): { currentIndex: number; totalCount: number } | null {
  if (
    snapshotIndex === null ||
    !Number.isInteger(snapshotIndex) ||
    snapshotIndex < 0 ||
    snapshotIndex >= snapshots.length
  ) {
    return null;
  }
  const openableIndices: number[] = [];
  for (let i = 0; i < snapshots.length; i += 1) {
    const snap = snapshots[i];
    if (snap && _trimStr(snap.image_url)) {
      openableIndices.push(i);
    }
  }
  // Match lightbox_controller.ts: require >= 2 snapshots with non-empty image_url to navigate.
  if (openableIndices.length < 2) return null;
  const activePos = openableIndices.indexOf(snapshotIndex);
  return {
    currentIndex: Math.max(activePos, 0),
    totalCount: openableIndices.length,
  };
}

const _CUSTOM_MOTHER_OPTION = "__custom__";

export function renderEditRunPanel(
  composer: JournalComposerController,
  run: JournalRunSummary,
  L: JournalCardLabels,
  availableMothers: readonly RunMotherOption[] = [],
): TemplateResult | typeof nothing {
  if (!composer.editRunOpen || !composer.runDraft) return nothing;
  const d = composer.runDraft;
  const saving = Boolean(composer.savingRun);
  const runLabel = runDisplayLabel(run);
  const geneticsType =
    _trimStr(d.geneticsType).toLowerCase() === "autoflower" ? "autoflower" : "photoperiod";
  const harvestSlot =
    _trimStr(d.harvestSlotPreference).toLowerCase() === "end_of_dark_period"
      ? "end_of_dark_period"
      : "any_time";
  const runType = d.runType === "mother" ? "mother" : "standard";
  const isMotherRun = runType === "mother";
  const motherBlocked = !isMotherRun && isMotherRunTypeBlocked(run);
  const hasMothers = availableMothers.length > 0;
  const linkedMotherId = _trimStr(d.sourceMotherEntryId);
  const matchedMother = linkedMotherId
    ? availableMothers.find((m) => _trimStr(m.entry_id) === linkedMotherId)
    : undefined;
  const effectiveSourceMode =
    d.sourceMotherMode === "linked" && matchedMother
      ? "linked"
      : d.sourceMotherMode === "custom" ||
          (d.sourceMotherMode === "linked" &&
            !matchedMother &&
            Boolean(_trimStr(d.sourceMotherLabel)))
        ? "custom"
        : "none";
  const selectMotherVal =
    effectiveSourceMode === "linked" && matchedMother
      ? matchedMother.entry_id
      : effectiveSourceMode === "custom"
        ? _CUSTOM_MOTHER_OPTION
        : "";
  const motherOptions = hasMothers
    ? [
        { value: "", label: L.source_mother_none },
        ...availableMothers.map((mother) => ({ value: mother.entry_id, label: mother.label })),
        { value: _CUSTOM_MOTHER_OPTION, label: L.source_mother_custom },
      ]
    : [];
  const canSave = !saving && (run.status !== "completed" || _hasValidArchivedRunId(run.run_id));

  return html`
    <form
      id="jr-edit-run-panel"
      class="jr-panel"
      data-edit-run-panel="true"
      aria-labelledby="jr-edit-run-title"
      aria-busy=${saving ? "true" : nothing}
      @submit=${(ev: Event) => {
        void composer.saveRunMetadata(ev);
      }}
    >
      <div class="jr-panel-head">
        <span id="jr-edit-run-title" class="jr-panel-title">
          <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
          <span>${L.edit_run_btn}</span>
          ${
            runLabel
              ? html`<span class="jr-panel-sub" title=${_nonEmptyAttr(run.run_id)}>${runLabel}</span>`
              : nothing
          }
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          title=${_nonEmptyAttr(L.close)}
          @click=${() => composer.cancelEditRun(true)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <div class="jr-form-grid">
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-name">${L.run_name_label}</label>
          <input
            id="jr-meta-name"
            name="run_name"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${live(_asString(d.runName))}
            @input=${(ev: Event) =>
              composer.updateRunDraft({ runName: (ev.currentTarget as HTMLInputElement).value })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-cultivar">${L.cultivar_label}</label>
          <input
            id="jr-meta-cultivar"
            name="cultivar"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${live(_asString(d.cultivar))}
            @input=${(ev: Event) =>
              composer.updateRunDraft({ cultivar: (ev.currentTarget as HTMLInputElement).value })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-breeder">${L.breeder_label}</label>
          <input
            id="jr-meta-breeder"
            name="breeder"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${live(_asString(d.breeder))}
            @input=${(ev: Event) =>
              composer.updateRunDraft({ breeder: (ev.currentTarget as HTMLInputElement).value })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-genetics">${L.genetics_label}</label>
          <select
            id="jr-meta-genetics"
            name="genetics_type"
            class="kc-select jr-full-select"
            .value=${live(geneticsType)}
            @change=${(ev: Event) =>
              composer.updateRunDraft({
                geneticsType: (ev.currentTarget as HTMLSelectElement).value,
              })}
          >
            <option value="photoperiod" ?selected=${geneticsType === "photoperiod"}>
              ${L.genetics_photoperiod}
            </option>
            <option value="autoflower" ?selected=${geneticsType === "autoflower"}>
              ${L.genetics_autoflower}
            </option>
          </select>
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-run-type">${L.run_type_label}</label>
          <select
            id="jr-meta-run-type"
            name="run_type"
            class="kc-select jr-full-select"
            data-edit-run-type="true"
            aria-describedby=${motherBlocked ? "jr-meta-run-type-hint" : nothing}
            .value=${live(runType)}
            @change=${(ev: Event) => {
              const nextVal = (ev.currentTarget as HTMLSelectElement).value;
              const nextType = nextVal === "mother" && !motherBlocked ? "mother" : "standard";
              composer.updateRunDraft({ runType: nextType });
            }}
          >
            <option value="standard" ?selected=${!isMotherRun}>
              ${L.run_type_standard}
            </option>
            <option value="mother" ?selected=${isMotherRun} ?disabled=${motherBlocked}>
              ${L.run_type_mother}
            </option>
          </select>
          ${
            motherBlocked
              ? html`<span id="jr-meta-run-type-hint" class="jr-field-hint">${L.run_type_mother_veg_only_hint}</span>`
              : nothing
          }
        </div>
        ${
          hasMothers
            ? html`
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-meta-source-mother">${L.source_mother_label}</label>
                  <select
                    id="jr-meta-source-mother"
                    name="source_mother_entry_id"
                    class="kc-select jr-full-select"
                    data-edit-source-mother-select="true"
                    .value=${live(selectMotherVal)}
                    @change=${(ev: Event) => {
                      const nextVal = (ev.currentTarget as HTMLSelectElement).value;
                      if (!nextVal) {
                        composer.updateRunDraft({
                          sourceMotherMode: "none",
                          sourceMotherEntryId: "",
                          sourceMotherRunId: "",
                          sourceMotherLabel: "",
                        });
                      } else if (nextVal === _CUSTOM_MOTHER_OPTION) {
                        composer.updateRunDraft({
                          sourceMotherMode: "custom",
                          sourceMotherEntryId: "",
                          sourceMotherRunId: "",
                          sourceMotherLabel:
                            effectiveSourceMode === "linked" ? "" : _asString(d.sourceMotherLabel),
                        });
                      } else {
                        const chosen = availableMothers.find((m) => m.entry_id === nextVal);
                        composer.updateRunDraft({
                          sourceMotherMode: chosen ? "linked" : "none",
                          sourceMotherEntryId: chosen ? chosen.entry_id : "",
                          sourceMotherRunId: chosen ? chosen.run_id : "",
                          sourceMotherLabel: chosen ? chosen.label : "",
                        });
                      }
                    }}
                  >
                    ${motherOptions.map(
                      (opt) => html`
                        <option
                          value=${opt.value}
                          ?selected=${selectMotherVal === opt.value}
                        >
                          ${opt.label}
                        </option>
                      `,
                    )}
                  </select>
                </div>
                ${
                  effectiveSourceMode === "custom"
                    ? html`
                        <div class="jr-field">
                          <label class="kc-field-label" for="jr-meta-source-mother-custom">
                            ${L.source_mother_custom_label}
                          </label>
                          <input
                            id="jr-meta-source-mother-custom"
                            name="source_mother_label"
                            class="kc-input"
                            type="text"
                            maxlength=${MAX_LINEAGE_LABEL_LENGTH}
                            autocomplete="off"
                            data-edit-source-mother-custom="true"
                            placeholder=${_nonEmptyAttr(L.source_mother_custom_placeholder)}
                            .value=${live(_asString(d.sourceMotherLabel))}
                            @input=${(ev: Event) =>
                              composer.updateRunDraft({
                                sourceMotherMode: "custom",
                                sourceMotherLabel: (ev.currentTarget as HTMLInputElement).value,
                              })}
                          />
                        </div>
                      `
                    : nothing
                }
              `
            : html`
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-meta-source-mother-custom">
                    ${L.source_mother_label}
                  </label>
                  <input
                    id="jr-meta-source-mother-custom"
                    name="source_mother_label"
                    class="kc-input"
                    type="text"
                    maxlength=${MAX_LINEAGE_LABEL_LENGTH}
                    autocomplete="off"
                    data-edit-source-mother-custom="true"
                    placeholder=${_nonEmptyAttr(L.source_mother_custom_placeholder)}
                    .value=${live(_asString(d.sourceMotherLabel))}
                    @input=${(ev: Event) => {
                      const val = (ev.currentTarget as HTMLInputElement).value;
                      composer.updateRunDraft({
                        sourceMotherMode: val.trim() ? "custom" : "none",
                        sourceMotherEntryId: "",
                        sourceMotherRunId: "",
                        sourceMotherLabel: val,
                      });
                    }}
                  />
                </div>
              `
        }
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-plants">${L.plant_count_label}</label>
          <input
            id="jr-meta-plants"
            name="plant_count"
            class="kc-input"
            type="number"
            inputmode="numeric"
            min="0"
            max="500"
            step="1"
            .value=${live(_asString(d.plantCount))}
            @input=${(ev: Event) =>
              composer.updateRunDraft({ plantCount: (ev.currentTarget as HTMLInputElement).value })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-substrate">${L.substrate_note_label}</label>
          <input
            id="jr-meta-substrate"
            name="substrate_note"
            class="kc-input"
            type="text"
            maxlength="160"
            .value=${live(_asString(d.substrateNote))}
            @input=${(ev: Event) =>
              composer.updateRunDraft({
                substrateNote: (ev.currentTarget as HTMLInputElement).value,
              })}
          />
        </div>
        ${
          !isMotherRun
            ? html`
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-meta-yield">${L.dry_yield_label}</label>
                  <input
                    id="jr-meta-yield"
                    name="dry_yield_grams"
                    class="kc-input"
                    type="number"
                    inputmode="decimal"
                    min="0"
                    max="10000"
                    step="0.1"
                    .value=${live(_asString(d.dryYieldGrams))}
                    @input=${(ev: Event) =>
                      composer.updateRunDraft({
                        dryYieldGrams: (ev.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </div>
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-meta-harvest-day">${L.expected_harvest_day_label}</label>
                  <input
                    id="jr-meta-harvest-day"
                    name="expected_harvest_day"
                    class="kc-input"
                    type="number"
                    inputmode="numeric"
                    min="21"
                    max="240"
                    step="1"
                    .value=${live(_asString(d.expectedHarvestDay))}
                    @input=${(ev: Event) =>
                      composer.updateRunDraft({
                        expectedHarvestDay: (ev.currentTarget as HTMLInputElement).value,
                      })}
                  />
                </div>
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-meta-harvest-slot">${L.harvest_slot_label}</label>
                  <select
                    id="jr-meta-harvest-slot"
                    name="harvest_slot_preference"
                    class="kc-select jr-full-select"
                    .value=${live(harvestSlot)}
                    @change=${(ev: Event) =>
                      composer.updateRunDraft({
                        harvestSlotPreference: (ev.currentTarget as HTMLSelectElement).value,
                      })}
                  >
                    <option value="any_time" ?selected=${harvestSlot === "any_time"}>
                      ${L.harvest_slot_any_time}
                    </option>
                    <option value="end_of_dark_period" ?selected=${harvestSlot === "end_of_dark_period"}>
                      ${L.harvest_slot_end_of_dark}
                    </option>
                  </select>
                </div>
              `
            : nothing
        }
      </div>

      <div class="jr-composer-foot">
        <div class="jr-form-btns">
          <button
            type="button"
            class="kc-btn-secondary"
            @click=${() => composer.cancelEditRun(true)}
          >
            ${L.cancel_btn}
          </button>
          <button
            type="submit"
            class="kc-btn-tonal"
            data-save-run-meta="true"
            ?disabled=${!canSave}
          >
            <ha-icon
              class=${saving ? "jr-spin" : ""}
              icon=${saving ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${saving ? L.saving : L.save_changes_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

export interface ComposerProps {
  composer: JournalComposerController;
  payload: JournalPayload;
  run: JournalRunSummary;
  entityId: string | undefined;
  mediaUrls: Readonly<Record<string, string>>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  labels: JournalCardLabels;
}

function _renderComposerBackdateField(
  composer: JournalComposerController,
  timestampLocal: string,
  isArchived: boolean,
  L: JournalCardLabels,
): TemplateResult {
  return html`
    <div class="jr-field jr-backdate-box">
      <div class="jr-backdate-head">
        <label class="kc-field-label" for="jr-composer-ts">
          ${L.date_time_label}
        </label>
        ${
          !isArchived
            ? html`
              <button
                type="button"
                class="jr-link-btn"
                data-reset-backdate="true"
                @click=${() => {
                  composer.setComposerTimestamp("");
                  composer.toggleBackdate(false);
                }}
              >
                <ha-icon icon="mdi:clock-check-outline" aria-hidden="true"></ha-icon>
                ${L.backdate_reset}
              </button>
            `
            : nothing
        }
      </div>
      <input
        id="jr-composer-ts"
        name="timestamp"
        class="kc-input"
        type="datetime-local"
        data-composer-timestamp="true"
        aria-describedby="jr-composer-ts-hint"
        .value=${live(timestampLocal)}
        @input=${(ev: Event) =>
          composer.setComposerTimestamp((ev.currentTarget as HTMLInputElement).value)}
      />
      <span id="jr-composer-ts-hint" class="jr-field-hint">
        ${isArchived ? L.backdate_archived_hint : L.date_time_now_hint}
      </span>
    </div>
  `;
}

function _renderComposerFooter(opts: {
  composer: JournalComposerController;
  payload: JournalPayload;
  labels: JournalCardLabels;
  hasSnapshots: boolean;
  pickedPhotoCount: number;
  isArchived: boolean;
  showBackdateInput: boolean;
  canCapture: boolean;
  hasCamera: boolean;
  attachLivePhoto: boolean;
  submitDisabled: boolean;
}): TemplateResult {
  const { composer, payload, labels: L } = opts;
  const draft = composer.composerDraft;
  const submitting = Boolean(composer.submitting);

  return html`
    <div class="jr-composer-foot">
      <div class="jr-photo-opts">
        <button
          type="button"
          class="kc-btn-secondary ${draft.showTrichomes ? "is-active" : ""}"
          data-toggle-composer-trichomes="true"
          aria-pressed=${draft.showTrichomes ? "true" : "false"}
          @click=${() => composer.toggleComposerTrichomes()}
        >
          <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
          <span>${L.trichome_toggle_add}</span>
        </button>
        ${
          opts.hasSnapshots
            ? html`
              <button
                type="button"
                class="kc-btn-secondary ${draft.photoPickerOpen || opts.pickedPhotoCount > 0 ? "is-active" : ""}"
                data-toggle-photo-picker="true"
                aria-expanded=${draft.photoPickerOpen ? "true" : "false"}
                @click=${() => composer.toggleComposerPhotoPicker()}
              >
                <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                <span>
                  ${
                    opts.pickedPhotoCount > 0
                      ? `${L.pick_photos_btn} (${opts.pickedPhotoCount}/${MAX_JOURNAL_SNAPSHOT_PATHS})`
                      : L.pick_photos_btn
                  }
                </span>
              </button>
            `
            : nothing
        }
        ${
          !opts.isArchived && !opts.showBackdateInput
            ? html`
              <button
                type="button"
                class="kc-btn-secondary"
                data-toggle-backdate="true"
                @click=${() => composer.toggleBackdate(false)}
              >
                <ha-icon icon="mdi:clock-edit-outline" aria-hidden="true"></ha-icon>
                ${L.backdate_toggle}
              </button>
            `
            : nothing
        }
        ${
          opts.canCapture
            ? html`
              <button
                type="button"
                class="kc-btn-secondary ${opts.attachLivePhoto ? "is-active" : ""}"
                data-photo-mode="capture"
                aria-pressed=${opts.attachLivePhoto ? "true" : "false"}
                @click=${() => composer.setPhotoMode(opts.attachLivePhoto ? "none" : "capture")}
              >
                <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                ${L.attach_live_photo}
              </button>
            `
            : opts.hasCamera
              ? html`
                <span class="jr-guard-note" data-dark-guard="true">
                  <ha-icon icon="mdi:weather-night" aria-hidden="true"></ha-icon>
                  <span>
                    ${
                      payload.dark_period_light_leak_guard
                        ? L.dark_guard_flowering
                        : L.dark_guard_night
                    }
                  </span>
                </span>
              `
              : nothing
        }
      </div>

      <div class="jr-form-btns">
        <button
          type="button"
          class="kc-btn-secondary"
          @click=${() => composer.closePanels('[data-toggle-composer="true"]')}
        >
          ${L.cancel_btn}
        </button>
        <button type="submit" class="kc-btn-tonal" ?disabled=${opts.submitDisabled}>
          <ha-icon
            class=${submitting ? "jr-spin" : ""}
            icon=${submitting ? "mdi:loading" : "mdi:check"}
            aria-hidden="true"
          ></ha-icon>
          ${submitting ? L.saving : L.add_btn}
        </button>
      </div>
    </div>
  `;
}

export function renderComposer(props: ComposerProps): TemplateResult | typeof nothing {
  const { composer, payload, run, labels: L } = props;
  if (!composer.composerOpen) return nothing;
  const draft = composer.composerDraft;
  const presetTags = payload.preset_tags ?? [];
  const snapshots = payload.snapshots ?? [];
  const isArchived = run.status === "completed";
  const timestampLocal = _asString(draft.timestampLocal);
  const hasTimestamp = Boolean(timestampLocal.trim());
  const showBackdateInput = isArchived || composer.backdateOpen || hasTimestamp;
  const isBackdated = isArchived || hasTimestamp;
  // Fail closed during flowering dark-period light-leak guard even if payload flags drift.
  const darkPeriodGuardActive =
    payload.is_lights_on === false && Boolean(payload.dark_period_light_leak_guard);
  const canCapture =
    !isBackdated &&
    run.status === "active" &&
    Boolean(payload.can_capture_snapshot_now) &&
    !darkPeriodGuardActive;
  const hasCamera = !isBackdated && run.status === "active" && Boolean(payload.has_camera);
  const pickedPhotoCount = _countValidSnapshotPaths(draft.snapshotPaths);
  const attachLivePhoto =
    !isBackdated &&
    canCapture &&
    draft.snapshotPaths.length === 0 &&
    composer.photoMode === "capture";
  const triState = draft.showTrichomes
    ? parseOptionalTrichomeDraft(
        _asString(draft.trichomeClear),
        _asString(draft.trichomeCloudy),
        _asString(draft.trichomeAmber),
      )
    : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  const triInvalid = triState.provided && !triState.valid;
  const showCuttingsField = hasCuttingsTag(draft.tags);
  const cuttingsState = showCuttingsField
    ? parseOptionalCuttingsCount(_asString(draft.cuttingsCount))
    : { provided: false, valid: true, value: null };
  const hasContent = entryDraftHasContent({
    title: draft.title,
    content: draft.content,
    snapshotCount: pickedPhotoCount,
    attachLivePhoto,
    trichomesProvided: triState.provided,
    cuttingsCountProvided: cuttingsState.provided && cuttingsState.valid,
    tags: draft.tags,
  });
  const hasEntityId = Boolean(_trimStr(props.entityId));
  const hasValidRunTarget = !isArchived || _hasValidArchivedRunId(run.run_id);
  const busy = Boolean(composer.submitting || composer.updatingEntry);
  const submitDisabled =
    busy ||
    !hasContent ||
    !hasEntityId ||
    !hasValidRunTarget ||
    !triState.valid ||
    !cuttingsState.valid;

  const needsComposerMedia = draft.photoPickerOpen || draft.snapshotPaths.length > 0;
  const composerMedia = needsComposerMedia
    ? _buildSafeComposerMedia(snapshots, props.mediaUrls, props.isMediaFailed)
    : null;
  const safeMediaUrls = composerMedia ? composerMedia.safeMediaUrls : _EMPTY_MEDIA_URLS;
  const safeIsMediaFailed = composerMedia?.isMediaFailed;

  return html`
    <form
      id="jr-composer-panel"
      class="jr-panel jr-composer"
      aria-labelledby="jr-composer-title"
      aria-busy=${composer.submitting ? "true" : nothing}
      @submit=${(ev: Event) => {
        void composer.submitEntry(ev);
      }}
    >
      <div class="jr-panel-head">
        <span id="jr-composer-title" class="jr-panel-title">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${L.new_entry_btn}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          title=${_nonEmptyAttr(L.close)}
          @click=${() => composer.closePanels('[data-toggle-composer="true"]')}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      ${renderTitleContentFields({
        entryId: null,
        title: _asString(draft.title),
        content: _asString(draft.content),
        labels: L,
        onTitleInput: (title) => composer.updateComposerDraft({ title }),
        onContentInput: (content) => composer.updateComposerDraft({ content }),
      })}

      ${renderTagPicker({
        entryId: null,
        draft,
        presetTags,
        labels: L,
        promoteCuttings: shouldPromoteCuttingsTag(run),
        onToggleTag: (tagId) => composer.toggleDraftTag("composer", tagId),
        onToggleMoreTags: () => composer.updateComposerDraft({ showMoreTags: !draft.showMoreTags }),
        onCustomTagInput: (val) => composer.updateComposerDraft({ customTagInput: val }),
        onCommitCustomTag: () => composer.commitDraftCustomTag("composer"),
      })}

      ${
        showCuttingsField
          ? renderCuttingsCountField({
              entryId: null,
              value: _asString(draft.cuttingsCount),
              labels: L,
              onInput: (cuttingsCount) => composer.updateComposerDraft({ cuttingsCount }),
            })
          : nothing
      }

      ${
        draft.showTrichomes
          ? renderTrichomeFields({
              entryId: null,
              draft,
              triState,
              invalid: triInvalid,
              showSumHint: true,
              labels: L,
              onChange: (field, val) => composer.updateComposerDraft({ [field]: val }),
            })
          : nothing
      }

      ${
        showBackdateInput
          ? _renderComposerBackdateField(composer, timestampLocal, isArchived, L)
          : nothing
      }

      ${renderPhotoPicker({
        entryId: null,
        open: draft.photoPickerOpen,
        snapshots,
        selectedPaths: draft.snapshotPaths,
        visibleCount: draft.photoPickerVisibleCount,
        mediaUrls: safeMediaUrls,
        isMediaFailed: safeIsMediaFailed,
        labels: L,
        onTogglePhoto: (fp) => composer.toggleDraftPhoto("composer", fp),
        onLoadMore: () => {
          const baseVisible =
            Number.isFinite(draft.photoPickerVisibleCount) && draft.photoPickerVisibleCount >= 1
              ? Math.floor(draft.photoPickerVisibleCount)
              : PHOTO_PICKER_PAGE_SIZE;
          composer.updateComposerDraft({
            photoPickerVisibleCount: baseVisible + PHOTO_PICKER_PAGE_SIZE,
          });
        },
      })}

      ${renderPickedPhotos({
        entryId: null,
        snapshotPaths: draft.snapshotPaths,
        snapshots,
        mediaUrls: safeMediaUrls,
        isMediaFailed: safeIsMediaFailed,
        labels: L,
        onRemove: (fp) => composer.toggleDraftPhoto("composer", fp),
      })}

      ${_renderComposerFooter({
        composer,
        payload,
        labels: L,
        hasSnapshots: snapshots.length > 0,
        pickedPhotoCount,
        isArchived,
        showBackdateInput,
        canCapture,
        hasCamera,
        attachLivePhoto,
        submitDisabled,
      })}
    </form>
  `;
}

export interface ExportPanelProps {
  exportCtrl: JournalExportController;
  runsCount: number;
  exportDisabled: boolean;
  zipAvailable: boolean;
  zipUrl?: string | null;
  zipContentsText?: string;
  labels: JournalCardLabels;
}

export function renderExportPanel(props: ExportPanelProps): TemplateResult | typeof nothing {
  const { exportCtrl, labels: L } = props;
  if (!exportCtrl.open) return nothing;
  const downloading = Boolean(exportCtrl.downloading);
  const activeFormat = downloading ? exportCtrl.downloadingFormat : null;
  const hasMultipleRuns = Number.isFinite(props.runsCount) && Math.trunc(props.runsCount) > 1;
  const activeScope = exportCtrl.scope === "all" ? "all" : "run";
  const reportDisabled = Boolean(props.exportDisabled || downloading);
  const hasValidZip =
    Boolean(props.zipAvailable) &&
    (props.zipUrl === undefined || normalizeExportZipUrl(props.zipUrl) !== null);
  const zipTooltipText = _trimStr(props.zipContentsText) || L.export_zip_tooltip;

  return html`
    <div
      id="jr-export-panel"
      class="jr-panel"
      role="region"
      aria-labelledby="jr-export-title"
      aria-busy=${downloading ? "true" : nothing}
      data-export-panel="true"
    >
      <div class="jr-panel-head">
        <span id="jr-export-title" class="jr-panel-title">
          <ha-icon icon="mdi:download-outline" aria-hidden="true"></ha-icon>
          <span>${L.export_heading}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          title=${_nonEmptyAttr(L.close)}
          @click=${() => exportCtrl.close(true)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <label class="jr-export-toggle" for="jr-export-hourly">
        <input
          id="jr-export-hourly"
          name="include_hourly"
          type="checkbox"
          data-export-hourly="true"
          .checked=${live(Boolean(exportCtrl.includeHourly))}
          ?disabled=${downloading}
          @change=${(ev: Event) =>
            exportCtrl.setIncludeHourly((ev.currentTarget as HTMLInputElement).checked)}
        />
        <span>${L.export_hourly_toggle}</span>
      </label>

      <div class="jr-export-row">
        ${
          hasMultipleRuns
            ? html`
              <div class="jr-export-scope">
                <span class="jr-export-scope-label">${L.export_scope_label}</span>
                <div class="kc-segmented" role="group" aria-label=${L.export_scope_label}>
                  <button
                    type="button"
                    class="kc-seg-btn"
                    data-export-scope="run"
                    aria-pressed=${activeScope === "run" ? "true" : "false"}
                    ?disabled=${downloading}
                    @click=${() => exportCtrl.setScope("run")}
                  >
                    ${L.export_scope_run}
                  </button>
                  <button
                    type="button"
                    class="kc-seg-btn"
                    data-export-scope="all"
                    aria-pressed=${activeScope === "all" ? "true" : "false"}
                    ?disabled=${downloading}
                    @click=${() => exportCtrl.setScope("all")}
                  >
                    ${L.export_scope_all}
                  </button>
                </div>
              </div>
            `
            : nothing
        }

        <div class="jr-export-actions">
          <button
            type="button"
            class="kc-btn-tonal"
            data-journal-export="markdown"
            aria-busy=${activeFormat === "markdown" ? "true" : nothing}
            ?disabled=${reportDisabled}
            @click=${() => void exportCtrl.download("markdown")}
          >
            <ha-icon
              class=${activeFormat === "markdown" ? "jr-spin" : ""}
              icon=${activeFormat === "markdown" ? "mdi:loading" : "mdi:language-markdown-outline"}
              aria-hidden="true"
            ></ha-icon>
            ${L.export_md_btn}
          </button>
          <button
            type="button"
            class="kc-btn-secondary"
            data-journal-export="json"
            aria-busy=${activeFormat === "json" ? "true" : nothing}
            ?disabled=${reportDisabled}
            @click=${() => void exportCtrl.download("json")}
          >
            <ha-icon
              class=${activeFormat === "json" ? "jr-spin" : ""}
              icon=${activeFormat === "json" ? "mdi:loading" : "mdi:code-json"}
              aria-hidden="true"
            ></ha-icon>
            ${L.export_json_btn}
          </button>
          ${
            hasValidZip
              ? html`
                <span class="jr-zip-wrap">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-journal-export="zip"
                    aria-busy=${activeFormat === "zip" ? "true" : nothing}
                    ?disabled=${downloading}
                    @click=${() => void exportCtrl.download("zip")}
                  >
                    <ha-icon
                      class=${activeFormat === "zip" ? "jr-spin" : ""}
                      icon=${activeFormat === "zip" ? "mdi:loading" : "mdi:folder-zip-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                    ${L.export_zip_btn}
                  </button>
                  <kc-tooltip
                    data-zip-info-tooltip="true"
                    label=${L.export_zip_info_label}
                    text=${zipTooltipText}
                  ></kc-tooltip>
                </span>
              `
              : nothing
          }
        </div>
      </div>
    </div>
  `;
}

export interface LightboxProps {
  lightboxCtrl: JournalLightboxController;
  composerCtrl: JournalComposerController;
  timeline: readonly JournalTimelineItem[];
  mediaUrls: Readonly<Record<string, string>>;
  mediaFailed?: boolean;
  labels: JournalCardLabels;
  onEditFullEntry: (entryId: string) => void;
  onImageError: (path: string) => void;
  onRetryMedia?: (path: string) => void;
}

interface LightboxEditContext {
  readonly entryId: string;
  readonly filePath: string;
  readonly isStarred: boolean;
  readonly isCameraMedia: boolean;
  readonly isExcluded: boolean;
  readonly titleText: string;
  readonly savedNote: string;
  readonly isRichOrMultiline: boolean;
  readonly noteDraft: string;
  readonly noteChanged: boolean;
  readonly removalMode: ReturnType<typeof classifyPhotoRemoval>;
  readonly busy: boolean;
}

function _renderLightboxHeaderActions(
  edit: LightboxEditContext,
  lightboxCtrl: JournalLightboxController,
  composerCtrl: JournalComposerController,
  L: JournalCardLabels,
  onEditFullEntry: (entryId: string) => void,
): TemplateResult {
  const isUnlinkShared = edit.removalMode === "unlink_shared";
  const removeBtnLabel = isUnlinkShared ? L.unlink_snapshot_btn : L.delete_snapshot_btn;
  const removeBtnIcon = isUnlinkShared ? "mdi:link-variant-off" : "mdi:trash-can-outline";
  // Keep toggle aria-labels anchored to the pressed state so aria-pressed="true" never contradicts them.
  const starTitle = edit.isStarred ? L.unstar_entry : L.star_entry;
  const timelapseTitle = edit.isExcluded ? L.include_timelapse : L.exclude_timelapse;

  return html`
    <button
      type="button"
      class="kc-icon-btn jr-lb-icon-btn ${edit.isStarred ? "is-starred" : ""}"
      data-lightbox-star="true"
      aria-pressed=${edit.isStarred ? "true" : "false"}
      aria-label=${L.star_entry}
      title=${_nonEmptyAttr(starTitle)}
      ?disabled=${edit.busy}
      @click=${() => void composerCtrl.patchEntry(edit.entryId, { starred: !edit.isStarred })}
    >
      <ha-icon
        icon=${edit.isStarred ? "mdi:star" : "mdi:star-outline"}
        aria-hidden="true"
      ></ha-icon>
    </button>
    ${
      edit.isCameraMedia
        ? html`
          <button
            type="button"
            class="kc-icon-btn jr-lb-icon-btn ${edit.isExcluded ? "is-active" : ""}"
            data-lightbox-exclude="true"
            aria-pressed=${edit.isExcluded ? "true" : "false"}
            aria-label=${L.exclude_timelapse}
            title=${_nonEmptyAttr(timelapseTitle)}
            ?disabled=${edit.busy}
            @click=${() =>
              void composerCtrl.patchEntry(edit.entryId, {
                mediaExcludeFromTimelapse: { [edit.filePath]: !edit.isExcluded },
              })}
          >
            <ha-icon
              icon=${edit.isExcluded ? "mdi:movie-off-outline" : "mdi:movie-open-outline"}
              aria-hidden="true"
            ></ha-icon>
          </button>
        `
        : nothing
    }
    <button
      type="button"
      class="kc-btn-secondary jr-lb-note-btn"
      data-lightbox-edit-entry="true"
      ?disabled=${edit.busy}
      @click=${() => onEditFullEntry(edit.entryId)}
    >
      <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
      <span>${L.edit_full_entry}</span>
    </button>
    <button
      type="button"
      class="kc-icon-btn jr-lb-icon-btn ${isUnlinkShared ? "" : "is-danger"}"
      data-lightbox-delete="true"
      data-removal-mode=${edit.removalMode}
      aria-expanded=${lightboxCtrl.confirmDelete ? "true" : "false"}
      aria-label=${removeBtnLabel}
      title=${_nonEmptyAttr(removeBtnLabel)}
      ?disabled=${edit.busy}
      @click=${() => lightboxCtrl.toggleConfirmDelete()}
    >
      <ha-icon icon=${removeBtnIcon} aria-hidden="true"></ha-icon>
    </button>
  `;
}

function _renderLightboxTopSlot(
  actionError: string,
  edit: LightboxEditContext | null,
  lightboxCtrl: JournalLightboxController,
  composerCtrl: JournalComposerController,
  L: JournalCardLabels,
): TemplateResult | typeof nothing {
  const showConfirm = Boolean(edit && lightboxCtrl.confirmDelete);
  if (!actionError && !showConfirm) return nothing;

  let confirmTpl: TemplateResult | typeof nothing = nothing;
  if (edit && lightboxCtrl.confirmDelete) {
    const isUnlinkShared = edit.removalMode === "unlink_shared";
    const confirmRemoveText = isUnlinkShared
      ? L.confirm_unlink_shared_snapshot
      : edit.removalMode === "delete_keep_entry"
        ? L.confirm_unlink_snapshot_keep_entry
        : L.confirm_delete_snapshot;
    const confirmRemoveYesLabel = isUnlinkShared ? L.confirm_unlink_yes : L.confirm_yes;
    confirmTpl = html`
      <div class="jr-lightbox-confirm">
        <div
          class="kc-confirm-bar ${isUnlinkShared ? "is-warn" : "is-danger"} jr-confirm-bar"
          role="region"
          aria-label=${confirmRemoveText}
          aria-busy=${edit.busy ? "true" : nothing}
          data-confirm-lightbox-delete="true"
          data-removal-mode=${edit.removalMode}
        >
          <span>${confirmRemoveText}</span>
          <span class="kc-confirm-actions jr-confirm-actions">
            <button
              type="button"
              class="kc-btn-secondary"
              data-confirm-lightbox-cancel="true"
              ?disabled=${edit.busy}
              @click=${() => lightboxCtrl.cancelConfirmDelete()}
            >
              ${L.cancel_btn}
            </button>
            <button
              type="button"
              class="kc-btn-secondary ${isUnlinkShared ? "" : "is-danger"}"
              data-confirm-lightbox-yes="true"
              ?disabled=${edit.busy}
              @click=${() => void composerCtrl.removeMediaFromEntry(edit.entryId, edit.filePath)}
            >
              ${confirmRemoveYesLabel}
            </button>
          </span>
        </div>
      </div>
    `;
  }

  return html`
    ${
      actionError
        ? html`
          <div class="jr-lightbox-top-slot">
            ${renderDismissibleAlert({
              message: actionError,
              dismissLabel: L.close,
              onDismiss: () => lightboxCtrl.dismissActionError(),
              extraClass: "jr-lightbox-action-error",
              dataLightboxError: true,
              dismissLightboxError: true,
            })}
          </div>
        `
        : nothing
    }
    ${confirmTpl}
  `;
}

function _renderLightboxCaptionBar(
  edit: LightboxEditContext,
  lightboxCtrl: JournalLightboxController,
  composerCtrl: JournalComposerController,
  L: JournalCardLabels,
  onEditFullEntry: (entryId: string) => void,
): TemplateResult {
  if (edit.isRichOrMultiline) {
    const excerpt = extractPlainMarkdownSummary(edit.savedNote) || _trimStr(edit.savedNote);
    return html`
      <div
        class="jr-lightbox-caption-bar is-readonly"
        data-lightbox-caption-readonly="true"
        aria-label=${L.entry_note_label}
      >
        <div class="jr-lb-caption-preview">
          ${
            edit.titleText
              ? html`<span class="jr-lb-caption-title" data-lightbox-caption-title="true">${edit.titleText}</span>`
              : nothing
          }
          ${
            excerpt
              ? html`<span class="jr-lb-caption-excerpt" data-lightbox-caption-excerpt="true">${excerpt}</span>`
              : nothing
          }
        </div>
        <button
          type="button"
          class="kc-btn-secondary"
          data-lightbox-edit-caption="true"
          ?disabled=${edit.busy}
          @click=${() => onEditFullEntry(edit.entryId)}
        >
          <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
          <span>${L.edit_full_entry}</span>
        </button>
      </div>
    `;
  }

  const showTitleContext = Boolean(edit.titleText && !edit.savedNote.trim());
  const formTpl = html`
    <form
      class="jr-lightbox-caption-bar"
      data-lightbox-caption-form="true"
      aria-label=${L.entry_note_label}
      aria-busy=${edit.busy ? "true" : nothing}
      @submit=${(ev: Event) => {
        ev.preventDefault();
        if (edit.noteChanged && !edit.busy) {
          const nextContent = edit.noteDraft.trim();
          void composerCtrl.patchEntry(edit.entryId, { content: nextContent }, () => {
            lightboxCtrl.markNoteSaved(edit.entryId, nextContent);
          });
        }
      }}
    >
      <input
        type="text"
        name="entry_note"
        class="kc-input jr-lb-caption-input"
        maxlength="8000"
        enterkeyhint="done"
        data-lightbox-note-input="true"
        aria-label=${L.entry_note_label}
        placeholder=${L.entry_note_placeholder}
        .value=${live(edit.noteDraft)}
        ?disabled=${edit.busy}
        @input=${(ev: Event) =>
          lightboxCtrl.setNoteDraft((ev.currentTarget as HTMLInputElement).value)}
      />
      <button
        type="submit"
        class="kc-btn-tonal"
        data-lightbox-save-note="true"
        ?disabled=${edit.busy || !edit.noteChanged}
      >
        <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
        <span>${L.save_note_btn}</span>
      </button>
    </form>
  `;

  if (!showTitleContext) {
    return formTpl;
  }

  return html`
    <div class="jr-lightbox-caption-wrap">
      <div class="jr-lb-caption-title-ctx" data-lightbox-caption-title="true">
        ${edit.titleText}
      </div>
      ${formTpl}
    </div>
  `;
}

export function renderLightbox(props: LightboxProps): TemplateResult | typeof nothing {
  const { lightboxCtrl, composerCtrl, timeline, labels: L } = props;
  const lb = lightboxCtrl.media;
  if (!lb) return nothing;
  const snapshots = lightboxCtrl.activeSnapshots;
  const navState = _resolveLightboxNav(snapshots, lb.snapshotIndex);
  const fp = _trimStr(lb.filePath) || null;
  const entryId = _trimStr(lb.entryId) || null;
  const activeSnap = fp ? snapshots.find((s) => _trimStr(s?.file_path) === fp) : undefined;
  const owningEntry = entryId ? timeline.find((e) => _trimStr(e.entry_id) === entryId) : undefined;
  const entryMedia = fp ? owningEntry?.media?.find((m) => _trimStr(m.file_path) === fp) : undefined;
  const cameraLabel =
    _trimStr(entryMedia?.camera_label) ||
    _trimStr(activeSnap?.camera_label) ||
    _trimStr(lb.cameraLabel) ||
    null;

  let editCtx: LightboxEditContext | null = null;
  if (entryId && fp) {
    const noteDraft = _asString(lightboxCtrl.noteDraft);
    const savedNote = _asString(owningEntry?.content ?? activeSnap?.note);
    const titleText = _trimStr(owningEntry?.title);
    const isRichOrMultiline =
      /[\r\n]/.test(savedNote) ||
      Boolean(owningEntry?.ai_metadata && typeof owningEntry.ai_metadata === "object");
    const mediaSource = entryMedia?.source ?? activeSnap?.source ?? lb.source ?? "camera";
    editCtx = {
      entryId,
      filePath: fp,
      isStarred: Boolean(owningEntry?.starred ?? activeSnap?.starred),
      isCameraMedia: mediaSource === "camera",
      isExcluded: Boolean(entryMedia?.exclude_from_timelapse ?? activeSnap?.exclude_from_timelapse),
      titleText,
      savedNote,
      isRichOrMultiline,
      noteDraft,
      noteChanged: noteDraft.trim() !== savedNote.trim(),
      removalMode: classifyPhotoRemoval(timeline, entryId, fp),
      busy: Boolean(composerCtrl.submitting || composerCtrl.updatingEntry),
    };
  }

  const actionError = _trimStr(lightboxCtrl.actionError);
  const mediaLookup = _lookupSafeMediaSrc(props.mediaUrls, lb.path);
  const mediaFailed = Boolean(props.mediaFailed) || !mediaLookup.safePath || mediaLookup.invalid;
  const mediaSrc = mediaFailed ? undefined : mediaLookup.safeSrc;
  const safeMediaPath = mediaLookup.safePath;
  const isTimelapse = Boolean(lb.isTimelapse);
  const timelapseGeneratingText = isTimelapse
    ? ((L as Readonly<Record<string, string | undefined>>).timelapse_generating ??
      (L.timelapse_title === JOURNAL_CARD_I18N.de.timelapse_title
        ? CAMERA_CARD_I18N.de.timelapse_generating
        : CAMERA_CARD_I18N.en.timelapse_generating))
    : "";

  return renderMediaLightbox({
    dialogClass: "jr-lightbox-backdrop jr-lightbox-dialog",
    titleId: "jr-lb-title",
    title: _asString(lb.title),
    titleBadge: cameraLabel
      ? html`<span class="kc-chip is-compact is-muted jr-cam-pill" data-lightbox-camera="true">${cameraLabel}</span>`
      : nothing,
    subtitle: _trimStr(lb.subtitle) || null,
    subtitleClass: "jr-lightbox-sub",
    closeLabel: L.close,
    onClose: () => lightboxCtrl.close(),
    headerActions: editCtx
      ? _renderLightboxHeaderActions(editCtx, lightboxCtrl, composerCtrl, L, props.onEditFullEntry)
      : nothing,
    topSlot: _renderLightboxTopSlot(actionError, editCtx, lightboxCtrl, composerCtrl, L),
    mediaPath: safeMediaPath ?? "",
    mediaSrc,
    mediaFailed,
    mediaErrorLabel: L.media_load_error,
    retryLabel: L.retry,
    stageClass: "jr-lightbox-stage",
    placeholderIcon: isTimelapse ? "mdi:loading" : "mdi:camera-outline",
    placeholderSpin: isTimelapse,
    placeholderText: timelapseGeneratingText,
    onImageError: props.onImageError,
    onRetryMedia: safeMediaPath ? props.onRetryMedia : undefined,
    bottomSlot: editCtx
      ? _renderLightboxCaptionBar(editCtx, lightboxCtrl, composerCtrl, L, props.onEditFullEntry)
      : nothing,
    nav: navState
      ? {
          navClass: "jr-lightbox-nav",
          currentIndex: navState.currentIndex,
          totalCount: navState.totalCount,
          prevLabel: L.prev,
          nextLabel: L.next,
          onStep: (delta) => lightboxCtrl.step(delta),
        }
      : null,
  });
}
