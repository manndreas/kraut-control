/**
 * Pure Lit template renderers for unified Grow Journal collapsible & modal panels:
 * - Edit Run Metadata panel (`renderEditRunPanel`)
 * - Unified New Journal Entry composer (`renderComposer`)
 * - Contextual Report Export drawer (`renderExportPanel`)
 * - Unified Full-screen Media Lightbox (`renderLightbox`)
 */

import { html, nothing, type TemplateResult } from "lit";

import { renderMediaLightbox } from "../../components/media_lightbox.ts";
import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import type {
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
  ReportFormat,
} from "../../types.ts";
import {
  classifyPhotoRemoval,
  type ExportScope,
  type LightboxMedia,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  type PhotoAttachMode,
  parseOptionalTrichomeDraft,
  partitionPresetTags,
  type RunMetadataDraft,
  runDisplayLabel,
  tagColor,
  tagIcon,
} from "./formatters.ts";

export interface EditRunPanelProps {
  open: boolean;
  draft: RunMetadataDraft | null;
  saving: boolean;
  run: JournalRunSummary;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onUpdateField: <K extends keyof RunMetadataDraft>(key: K, value: RunMetadataDraft[K]) => void;
  onSubmit: (ev: Event) => void;
}

export function renderEditRunPanel(props: EditRunPanelProps): TemplateResult | typeof nothing {
  if (!props.open || !props.draft) return nothing;
  const d = props.draft;
  const L = props.labels;

  return html`
    <form
      id="jr-edit-run-panel"
      class="jr-panel"
      data-edit-run-panel="true"
      @submit=${props.onSubmit}
    >
      <div class="jr-panel-head">
        <span class="jr-panel-title">
          <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
          <span>${L.edit_run_btn}</span>
          <span class="jr-panel-sub" title=${props.run.run_id}>${runDisplayLabel(props.run)}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          @click=${props.onClose}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <div class="jr-form-grid">
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-name">${L.run_name_label}</label>
          <input
            id="jr-meta-name"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${d.runName}
            @input=${(ev: Event) =>
              props.onUpdateField("runName", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-cultivar">${L.cultivar_label}</label>
          <input
            id="jr-meta-cultivar"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${d.cultivar}
            @input=${(ev: Event) =>
              props.onUpdateField("cultivar", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-breeder">${L.breeder_label}</label>
          <input
            id="jr-meta-breeder"
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${d.breeder}
            @input=${(ev: Event) =>
              props.onUpdateField("breeder", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-genetics">${L.genetics_label}</label>
          <select
            id="jr-meta-genetics"
            class="kc-select jr-full-select"
            .value=${d.geneticsType}
            @change=${(ev: Event) =>
              props.onUpdateField("geneticsType", (ev.target as HTMLSelectElement).value)}
          >
            <option value="photoperiod" ?selected=${d.geneticsType === "photoperiod"}>
              ${L.genetics_photoperiod}
            </option>
            <option value="autoflower" ?selected=${d.geneticsType === "autoflower"}>
              ${L.genetics_autoflower}
            </option>
          </select>
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-plants">${L.plant_count_label}</label>
          <input
            id="jr-meta-plants"
            class="kc-input"
            type="number"
            min="0"
            max="500"
            step="1"
            .value=${d.plantCount}
            @input=${(ev: Event) =>
              props.onUpdateField("plantCount", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-substrate">${L.substrate_note_label}</label>
          <input
            id="jr-meta-substrate"
            class="kc-input"
            type="text"
            maxlength="160"
            .value=${d.substrateNote}
            @input=${(ev: Event) =>
              props.onUpdateField("substrateNote", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-yield">${L.dry_yield_label}</label>
          <input
            id="jr-meta-yield"
            class="kc-input"
            type="number"
            min="0"
            max="10000"
            step="0.1"
            .value=${d.dryYieldGrams}
            @input=${(ev: Event) =>
              props.onUpdateField("dryYieldGrams", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-harvest-day">${L.expected_harvest_day_label}</label>
          <input
            id="jr-meta-harvest-day"
            class="kc-input"
            type="number"
            min="21"
            max="240"
            step="1"
            .value=${d.expectedHarvestDay}
            @input=${(ev: Event) =>
              props.onUpdateField("expectedHarvestDay", (ev.target as HTMLInputElement).value)}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-harvest-slot">${L.harvest_slot_label}</label>
          <select
            id="jr-meta-harvest-slot"
            class="kc-select jr-full-select"
            .value=${d.harvestSlotPreference}
            @change=${(ev: Event) =>
              props.onUpdateField("harvestSlotPreference", (ev.target as HTMLSelectElement).value)}
          >
            <option value="any_time" ?selected=${d.harvestSlotPreference !== "end_of_dark_period"}>
              ${L.harvest_slot_any_time}
            </option>
            <option
              value="end_of_dark_period"
              ?selected=${d.harvestSlotPreference === "end_of_dark_period"}
            >
              ${L.harvest_slot_end_of_dark}
            </option>
          </select>
        </div>
      </div>

      <div class="jr-composer-foot">
        <div class="jr-form-btns">
          <button
            type="button"
            class="kc-btn-secondary"
            @click=${props.onClose}
          >
            ${L.cancel_btn}
          </button>
          <button
            type="submit"
            class="kc-btn-tonal"
            data-save-run-meta="true"
            ?disabled=${props.saving}
          >
            <ha-icon
              class=${props.saving ? "jr-spin" : ""}
              icon=${props.saving ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${props.saving ? L.saving : L.save_changes_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

export interface ComposerProps {
  open: boolean;
  payload: JournalPayload;
  run: JournalRunSummary;
  entityId: string | undefined;
  tags: readonly string[];
  customTagInput: string;
  moreTagsOpen: boolean;
  noteText: string;
  bodyText: string;
  showBody: boolean;
  noteTimestamp: string;
  trichomeClear: string;
  trichomeCloudy: string;
  trichomeAmber: string;
  showTrichomes: boolean;
  backdateOpen: boolean;
  photoMode: PhotoAttachMode;
  selectedSnapshotPaths: readonly string[];
  photoPickerOpen: boolean;
  photoPickerVisibleCount?: number;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  submitting: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onToggleTag: (tagId: string) => void;
  onToggleMoreTags: () => void;
  onCustomTagInputChange: (val: string) => void;
  onCommitCustomTag: () => void;
  onNoteTextChange: (text: string) => void;
  onToggleBody: () => void;
  onBodyTextChange: (body: string) => void;
  onToggleTrichomes: () => void;
  onTrichomeChange: (field: "clear" | "cloudy" | "amber", value: string) => void;
  onToggleBackdate: () => void;
  onNoteTimestampChange: (ts: string) => void;
  onPhotoModeToggle: (mode: "capture" | "latest") => void;
  onTogglePhotoPicker: () => void;
  onLoadMorePickerPhotos?: () => void;
  onToggleSnapshotPath: (filePath: string) => void;
  onRemoveSnapshotPath: (filePath: string) => void;
  onSubmit: (ev: Event) => void;
}

export function renderComposer(props: ComposerProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const { payload, run } = props;
  const L = props.labels;
  const presetTags = payload.preset_tags || [];
  const presetLowerSet = new Set(presetTags.map((t) => t.id.toLowerCase()));
  const customTags = props.tags.filter((t) => !presetLowerSet.has(t.toLowerCase()));
  const maxTagsReached = props.tags.length >= MAX_JOURNAL_TAGS;
  const snapshots = payload.snapshots || [];
  const snapByPath = new Map(snapshots.map((s) => [s.file_path, s]));
  const selectedSet = new Set(props.selectedSnapshotPaths);
  const maxReached = props.selectedSnapshotPaths.length >= MAX_JOURNAL_SNAPSHOT_PATHS;
  const isArchived = run.status === "completed";
  const showBackdateInput = isArchived || props.backdateOpen || Boolean(props.noteTimestamp.trim());
  const isBackdated = isArchived || Boolean(props.noteTimestamp.trim());
  const canCapture = !isBackdated && Boolean(payload.can_capture_snapshot_now);
  const hasCamera = !isBackdated && Boolean(payload.has_camera);
  const hasLatest = !isBackdated && Boolean(payload.has_latest_snapshot);
  const triState = props.showTrichomes
    ? parseOptionalTrichomeDraft(props.trichomeClear, props.trichomeCloudy, props.trichomeAmber)
    : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  const triInvalid = triState.provided && !triState.valid;
  const hasMedia = props.photoMode !== "none" || props.selectedSnapshotPaths.length > 0;
  const hasContent = Boolean(
    props.noteText.trim() ||
      props.bodyText.trim() ||
      hasMedia ||
      triState.provided ||
      props.tags.includes("phase_change"),
  );
  const submitDisabled = props.submitting || !hasContent || !props.entityId || !triState.valid;
  const { visiblePresets, hiddenCount } = partitionPresetTags(
    presetTags,
    props.tags,
    props.moreTagsOpen,
  );
  const showMoreToggle = hiddenCount > 0 || !maxTagsReached || props.moreTagsOpen;

  return html`
    <form id="jr-composer-panel" class="jr-panel jr-composer" @submit=${props.onSubmit}>
      <div class="jr-panel-head">
        <span class="jr-panel-title">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${L.new_entry_btn}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          @click=${props.onClose}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <textarea
        class="kc-textarea"
        id="jr-note-input"
        aria-label=${L.note_placeholder}
        maxlength="1000"
        placeholder=${L.note_placeholder}
        .value=${props.noteText}
        @input=${(ev: Event) =>
          props.onNoteTextChange((ev.target as HTMLTextAreaElement)?.value || "")}
      ></textarea>

      <div class="jr-cat-pills" role="group" aria-label=${L.tags_label}>
        ${visiblePresets.map((tag) => {
          const color = tagColor(tag.id);
          const icon = tagIcon(tag.id, tag.icon);
          const selected = props.tags.some((t) => t.toLowerCase() === tag.id.toLowerCase());
          return html`
            <button
              type="button"
              class="kc-chip is-filter jr-cat-pill ${selected ? "is-selected" : ""}"
              style="--cat-color: ${color}"
              data-journal-tag=${tag.id}
              aria-pressed=${selected ? "true" : "false"}
              ?disabled=${!selected && maxTagsReached}
              @click=${() => props.onToggleTag(tag.id)}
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
              data-journal-tag=${tag}
              aria-pressed="true"
              aria-label=${`${L.remove_tag_btn}: ${tag}`}
              title=${`${L.remove_tag_btn}: ${tag}`}
              @click=${() => props.onToggleTag(tag)}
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
                data-toggle-composer-more-tags="true"
                aria-expanded=${props.moreTagsOpen ? "true" : "false"}
                @click=${props.onToggleMoreTags}
              >
                <ha-icon
                  icon=${props.moreTagsOpen ? "mdi:chevron-up" : "mdi:plus"}
                  aria-hidden="true"
                ></ha-icon>
                <span>${props.moreTagsOpen ? L.fewer_tags_btn : L.more_tags_btn}</span>
              </button>
            `
            : nothing
        }
      </div>

      ${
        props.moreTagsOpen && !maxTagsReached
          ? html`
            <div class="jr-custom-tag-row">
              <input
                id="jr-composer-custom-tag"
                class="kc-input jr-custom-tag-input"
                type="text"
                maxlength="32"
                data-composer-custom-tag="true"
                aria-label=${L.custom_tag_placeholder}
                placeholder=${L.custom_tag_placeholder}
                .value=${props.customTagInput}
                @input=${(ev: Event) =>
                  props.onCustomTagInputChange((ev.target as HTMLInputElement)?.value || "")}
                @keydown=${(ev: KeyboardEvent) => {
                  if (ev.key === "Enter" || ev.key === ",") {
                    ev.preventDefault();
                    props.onCommitCustomTag();
                  }
                }}
              />
              <button
                type="button"
                class="kc-btn-secondary"
                data-composer-add-tag="true"
                ?disabled=${!props.customTagInput.trim()}
                @click=${props.onCommitCustomTag}
              >
                <ha-icon icon="mdi:plus" aria-hidden="true"></ha-icon>
                <span>${L.add_tag_btn}</span>
              </button>
            </div>
          `
          : nothing
      }

      ${
        props.showBody
          ? html`
            <div class="jr-field">
              <label class="kc-field-label" for="jr-composer-body">${L.body_label}</label>
              <textarea
                id="jr-composer-body"
                class="kc-textarea jr-body-textarea"
                data-composer-body="true"
                maxlength="8000"
                placeholder=${L.body_placeholder}
                .value=${props.bodyText}
                @input=${(ev: Event) =>
                  props.onBodyTextChange((ev.target as HTMLTextAreaElement)?.value || "")}
              ></textarea>
            </div>
          `
          : nothing
      }

      ${
        props.showTrichomes
          ? html`
            <div class="jr-trichome-box" data-composer-trichomes="true">
              <div class="jr-trichome-grid">
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-tri-clear">${L.trichome_clear} (%)</label>
                  <input
                    id="jr-tri-clear"
                    class="kc-input kc-tabular"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    data-composer-tri="clear"
                    aria-invalid=${triInvalid ? "true" : nothing}
                    aria-describedby=${triInvalid ? "jr-composer-tri-err" : nothing}
                    .value=${props.trichomeClear}
                    @input=${(ev: Event) =>
                      props.onTrichomeChange("clear", (ev.target as HTMLInputElement).value)}
                  />
                </div>
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-tri-cloudy">${L.trichome_cloudy} (%)</label>
                  <input
                    id="jr-tri-cloudy"
                    class="kc-input kc-tabular"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    data-composer-tri="cloudy"
                    aria-invalid=${triInvalid ? "true" : nothing}
                    aria-describedby=${triInvalid ? "jr-composer-tri-err" : nothing}
                    .value=${props.trichomeCloudy}
                    @input=${(ev: Event) =>
                      props.onTrichomeChange("cloudy", (ev.target as HTMLInputElement).value)}
                  />
                </div>
                <div class="jr-field">
                  <label class="kc-field-label" for="jr-tri-amber">${L.trichome_amber} (%)</label>
                  <input
                    id="jr-tri-amber"
                    class="kc-input kc-tabular"
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    data-composer-tri="amber"
                    aria-invalid=${triInvalid ? "true" : nothing}
                    aria-describedby=${triInvalid ? "jr-composer-tri-err" : nothing}
                    .value=${props.trichomeAmber}
                    @input=${(ev: Event) =>
                      props.onTrichomeChange("amber", (ev.target as HTMLInputElement).value)}
                  />
                </div>
              </div>
              ${
                triInvalid
                  ? html`<span id="jr-composer-tri-err" class="jr-trichome-err" role="alert" data-composer-tri-err="true">${L.trichome_sum_hint}</span>`
                  : html`<span class="jr-field-hint kc-tabular">${L.trichome_sum_label.replace("{sum}", String(triState.sum))}</span>`
              }
            </div>
          `
          : nothing
      }

      ${
        showBackdateInput
          ? html`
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
                          props.onNoteTimestampChange("");
                          props.onToggleBackdate();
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
                class="kc-input"
                type="datetime-local"
                data-composer-timestamp="true"
                .value=${props.noteTimestamp}
                @input=${(ev: Event) =>
                  props.onNoteTimestampChange((ev.target as HTMLInputElement)?.value || "")}
              />
              <span class="jr-field-hint">
                ${isArchived ? L.backdate_archived_hint : L.date_time_now_hint}
              </span>
            </div>
          `
          : nothing
      }

      ${
        props.selectedSnapshotPaths.length > 0
          ? html`
            <div class="jr-picked-strip" data-picked-photos="true">
              ${props.selectedSnapshotPaths.map((fp) => {
                const snap = snapByPath.get(fp);
                const thumbUrl = snap?.image_url ? props.mediaUrls[snap.image_url] : null;
                const label = snap
                  ? `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`
                  : fp.split("/").pop() || fp;
                return html`
                  <span
                    class="kc-chip jr-picked-chip"
                    data-picked-path=${fp}
                    data-media-path=${snap?.image_url || nothing}
                  >
                    ${
                      thumbUrl
                        ? html`<img class="jr-picked-thumb" src=${thumbUrl} alt=${label} />`
                        : html`<ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>`
                    }
                    <span class="jr-picked-label">${label}</span>
                    <button
                      type="button"
                      class="jr-picked-remove"
                      data-remove-picked-photo=${fp}
                      aria-label=${L.remove_photo_link}
                      @click=${() => props.onRemoveSnapshotPath(fp)}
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
        props.photoPickerOpen && snapshots.length > 0
          ? (
              () => {
                const reversedSnapshots = [...snapshots].reverse();
                const visibleLimit = props.photoPickerVisibleCount ?? reversedSnapshots.length;
                const visiblePickerSnaps = reversedSnapshots.slice(0, visibleLimit);
                const hasMorePicker = reversedSnapshots.length > visiblePickerSnaps.length;
                return html`
                <div class="jr-photo-picker" data-photo-picker="true">
                  <div class="jr-photo-picker-hint">
                    ${
                      maxReached
                        ? L.photo_picker_max_reached.replace(
                            "{max}",
                            String(MAX_JOURNAL_SNAPSHOT_PATHS),
                          )
                        : L.photo_picker_hint.replace("{max}", String(MAX_JOURNAL_SNAPSHOT_PATHS))
                    }
                  </div>
                  <div class="jr-photo-picker-grid">
                    ${visiblePickerSnaps.map((snap) => {
                      const isSel = selectedSet.has(snap.file_path);
                      const thumb = snap.image_url ? props.mediaUrls[snap.image_url] : null;
                      const lbl = `${L.day_prefix} ${snap.run_day}${snap.camera_label ? ` · ${snap.camera_label}` : ""}`;
                      return html`
                        <button
                          type="button"
                          class="jr-picker-tile ${isSel ? "is-selected" : ""}"
                          data-pick-snapshot=${snap.file_path}
                          data-media-path=${snap.image_url || nothing}
                          aria-pressed=${isSel ? "true" : "false"}
                          ?disabled=${!isSel && maxReached}
                          @click=${() => props.onToggleSnapshotPath(snap.file_path)}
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
                    hasMorePicker && props.onLoadMorePickerPhotos
                      ? html`
                        <div class="jr-picker-more">
                          <span class="kc-tabular">
                            ${L.showing_count
                              .replace("{shown}", String(visiblePickerSnaps.length))
                              .replace("{total}", String(reversedSnapshots.length))}
                          </span>
                          <button
                            type="button"
                            class="kc-btn-secondary"
                            data-picker-load-more="true"
                            @click=${props.onLoadMorePickerPhotos}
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

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          <button
            type="button"
            class="kc-btn-secondary ${props.showBody ? "is-active" : ""}"
            data-toggle-composer-body="true"
            aria-pressed=${props.showBody ? "true" : "false"}
            @click=${props.onToggleBody}
          >
            <ha-icon icon="mdi:text-long" aria-hidden="true"></ha-icon>
            <span>${L.body_toggle_add}</span>
          </button>
          <button
            type="button"
            class="kc-btn-secondary ${props.showTrichomes ? "is-active" : ""}"
            data-toggle-composer-trichomes="true"
            aria-pressed=${props.showTrichomes ? "true" : "false"}
            @click=${props.onToggleTrichomes}
          >
            <ha-icon icon="mdi:magnify" aria-hidden="true"></ha-icon>
            <span>${L.trichome_toggle_add}</span>
          </button>
          ${
            snapshots.length > 0
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ${props.photoPickerOpen || props.selectedSnapshotPaths.length > 0 ? "is-active" : ""}"
                  data-toggle-photo-picker="true"
                  aria-expanded=${props.photoPickerOpen ? "true" : "false"}
                  @click=${props.onTogglePhotoPicker}
                >
                  <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${
                      props.selectedSnapshotPaths.length > 0
                        ? `${L.pick_photos_btn} (${props.selectedSnapshotPaths.length}/${MAX_JOURNAL_SNAPSHOT_PATHS})`
                        : L.pick_photos_btn
                    }
                  </span>
                </button>
              `
              : nothing
          }
          ${
            !isArchived && !showBackdateInput
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary"
                  data-toggle-backdate="true"
                  @click=${props.onToggleBackdate}
                >
                  <ha-icon icon="mdi:clock-edit-outline" aria-hidden="true"></ha-icon>
                  ${L.backdate_toggle}
                </button>
              `
              : nothing
          }
          ${
            canCapture
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ${props.photoMode === "capture" ? "is-active" : ""}"
                  data-photo-mode="capture"
                  aria-pressed=${props.photoMode === "capture" ? "true" : "false"}
                  @click=${() => props.onPhotoModeToggle("capture")}
                >
                  <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                  ${L.attach_live_photo}
                </button>
              `
              : hasCamera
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
          ${
            hasLatest && snapshots.length === 0
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ${props.photoMode === "latest" ? "is-active" : ""}"
                  data-photo-mode="latest"
                  aria-pressed=${props.photoMode === "latest" ? "true" : "false"}
                  @click=${() => props.onPhotoModeToggle("latest")}
                >
                  <ha-icon icon="mdi:image-outline" aria-hidden="true"></ha-icon>
                  ${L.link_latest_photo}
                </button>
              `
              : nothing
          }
        </div>

        <div class="jr-form-btns">
          <button
            type="button"
            class="kc-btn-secondary"
            @click=${props.onClose}
          >
            ${L.cancel_btn}
          </button>
          <button type="submit" class="kc-btn-tonal" ?disabled=${submitDisabled}>
            <ha-icon
              class=${props.submitting ? "jr-spin" : ""}
              icon=${props.submitting ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${props.submitting ? L.saving : L.add_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

export interface ExportPanelProps {
  open: boolean;
  runsCount: number;
  exportScope: ExportScope;
  includeHourly: boolean;
  exportDisabled: boolean;
  zipAvailable: boolean;
  zipContentsText?: string;
  downloading: boolean;
  downloadingFormat: ReportFormat | "zip" | null;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onScopeChange: (scope: ExportScope) => void;
  onIncludeHourlyChange: (includeHourly: boolean) => void;
  onDownload: (format: ReportFormat | "zip") => void;
}

export function renderExportPanel(props: ExportPanelProps): TemplateResult | typeof nothing {
  if (!props.open) return nothing;
  const L = props.labels;

  return html`
    <div id="jr-export-panel" class="jr-panel" data-export-panel="true">
      <div class="jr-panel-head">
        <span class="jr-panel-title">
          <ha-icon icon="mdi:download-outline" aria-hidden="true"></ha-icon>
          <span>${L.export_heading}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          @click=${props.onClose}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <label class="jr-export-toggle">
        <input
          type="checkbox"
          data-export-hourly="true"
          .checked=${props.includeHourly}
          ?disabled=${props.downloading}
          @change=${(ev: Event) =>
            props.onIncludeHourlyChange((ev.target as HTMLInputElement).checked)}
        />
        <span>${L.export_hourly_toggle}</span>
      </label>

      <div class="jr-export-row">
        ${
          props.runsCount > 1
            ? html`
              <div class="jr-export-scope">
                <span class="jr-export-scope-label">${L.export_scope_label}</span>
                <div class="kc-segmented" role="group" aria-label=${L.export_scope_label}>
                  <button
                    type="button"
                    class="kc-seg-btn"
                    data-export-scope="run"
                    aria-pressed=${props.exportScope === "run" ? "true" : "false"}
                    ?disabled=${props.downloading}
                    @click=${() => props.onScopeChange("run")}
                  >
                    ${L.export_scope_run}
                  </button>
                  <button
                    type="button"
                    class="kc-seg-btn"
                    data-export-scope="all"
                    aria-pressed=${props.exportScope === "all" ? "true" : "false"}
                    ?disabled=${props.downloading}
                    @click=${() => props.onScopeChange("all")}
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
            ?disabled=${props.exportDisabled}
            @click=${() => props.onDownload("markdown")}
          >
            <ha-icon
              class=${props.downloadingFormat === "markdown" ? "jr-spin" : ""}
              icon=${
                props.downloadingFormat === "markdown"
                  ? "mdi:loading"
                  : "mdi:language-markdown-outline"
              }
              aria-hidden="true"
            ></ha-icon>
            ${L.export_md_btn}
          </button>
          <button
            type="button"
            class="kc-btn-secondary"
            data-journal-export="json"
            ?disabled=${props.exportDisabled}
            @click=${() => props.onDownload("json")}
          >
            <ha-icon
              class=${props.downloadingFormat === "json" ? "jr-spin" : ""}
              icon=${props.downloadingFormat === "json" ? "mdi:loading" : "mdi:code-json"}
              aria-hidden="true"
            ></ha-icon>
            ${L.export_json_btn}
          </button>
          ${
            props.zipAvailable
              ? html`
                <span class="jr-zip-wrap">
                  <button
                    type="button"
                    class="kc-btn-secondary"
                    data-journal-export="zip"
                    ?disabled=${props.downloading}
                    @click=${() => props.onDownload("zip")}
                  >
                    <ha-icon
                      class=${props.downloadingFormat === "zip" ? "jr-spin" : ""}
                      icon=${
                        props.downloadingFormat === "zip" ? "mdi:loading" : "mdi:folder-zip-outline"
                      }
                      aria-hidden="true"
                    ></ha-icon>
                    ${L.export_zip_btn}
                  </button>
                  <kc-tooltip
                    data-zip-info-tooltip="true"
                    label=${L.export_zip_info_label}
                    text=${props.zipContentsText || L.export_zip_tooltip}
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
  lightbox: LightboxMedia | null;
  snapshots: readonly JournalSnapshotItem[];
  timeline: readonly JournalTimelineItem[];
  mediaUrls: Record<string, string>;
  mediaFailed?: boolean;
  actionError?: string;
  confirmDelete: boolean;
  noteDraft: string;
  updatingEntry: boolean;
  submitting: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onDismissActionError?: () => void;
  onToggleStar: (entryId: string, nextStarred: boolean) => void;
  onToggleExcludeTimelapse: (entryId: string, filePath: string, nextExcluded: boolean) => void;
  onNoteInput: (value: string) => void;
  onSaveNote: (entryId: string) => void;
  onEditFullEntry: (entryId: string) => void;
  onToggleConfirmDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: (entryId: string, filePath: string) => void;
  onStep: (delta: number) => void;
  onImageError: (path: string) => void;
  onRetryMedia?: (path: string) => void;
}

export function renderLightbox(props: LightboxProps): TemplateResult | typeof nothing {
  const lb = props.lightbox;
  if (!lb) return nothing;
  const L = props.labels;
  const canNav = lb.snapshotIndex != null && props.snapshots.length > 1;
  const fp = lb.filePath;
  const entryId = lb.entryId;
  const canEditEntry = Boolean(entryId && fp);
  const activeSnap = fp ? props.snapshots.find((s) => s.file_path === fp) : undefined;
  const owningEntry = entryId ? props.timeline.find((e) => e.entry_id === entryId) : undefined;
  const entryMedia = fp ? owningEntry?.media?.find((m) => m.file_path === fp) : undefined;
  const isStarred = Boolean(owningEntry?.starred ?? activeSnap?.starred);
  const mediaSource = entryMedia?.source ?? activeSnap?.source ?? lb.source ?? "camera";
  const isCameraMedia = mediaSource === "camera";
  const isExcluded = Boolean(
    entryMedia?.exclude_from_timelapse ?? activeSnap?.exclude_from_timelapse,
  );
  const savedNote = owningEntry?.text ?? activeSnap?.note ?? "";
  const noteChanged = props.noteDraft.trim() !== savedNote.trim();
  const cameraLabel =
    entryMedia?.camera_label || activeSnap?.camera_label || lb.cameraLabel || null;
  const busy = props.submitting || props.updatingEntry;
  const removalMode = classifyPhotoRemoval(props.timeline, entryId, fp);
  const isUnlinkShared = removalMode === "unlink_shared";
  const removeBtnLabel = isUnlinkShared ? L.unlink_snapshot_btn : L.delete_snapshot_btn;
  const removeBtnIcon = isUnlinkShared ? "mdi:link-variant-off" : "mdi:trash-can-outline";
  const confirmRemoveText = isUnlinkShared
    ? L.confirm_unlink_shared_snapshot
    : removalMode === "delete_keep_entry"
      ? L.confirm_unlink_snapshot_keep_entry
      : L.confirm_delete_snapshot;
  const confirmRemoveYesLabel = isUnlinkShared ? L.confirm_unlink_yes : L.confirm_yes;

  return renderMediaLightbox({
    dialogClass: "jr-lightbox-backdrop jr-lightbox-dialog",
    titleId: "jr-lb-title",
    title: lb.title,
    titleBadge: cameraLabel
      ? html`<span class="kc-chip is-compact is-muted jr-cam-pill" data-lightbox-camera="true">${cameraLabel}</span>`
      : nothing,
    subtitle: lb.subtitle || null,
    subtitleClass: "jr-lightbox-sub",
    closeLabel: L.close,
    onClose: props.onClose,
    headerActions:
      canEditEntry && entryId && fp
        ? html`
          <button
            type="button"
            class="kc-icon-btn jr-lb-icon-btn ${isStarred ? "is-starred" : ""}"
            data-lightbox-star="true"
            aria-pressed=${isStarred ? "true" : "false"}
            aria-label=${isStarred ? L.unstar_entry : L.star_entry}
            title=${isStarred ? L.unstar_entry : L.star_entry}
            ?disabled=${busy}
            @click=${() => props.onToggleStar(entryId, !isStarred)}
          >
            <ha-icon
              icon=${isStarred ? "mdi:star" : "mdi:star-outline"}
              aria-hidden="true"
            ></ha-icon>
          </button>
          ${
            isCameraMedia
              ? html`
                <button
                  type="button"
                  class="kc-icon-btn jr-lb-icon-btn ${isExcluded ? "is-active" : ""}"
                  data-lightbox-exclude="true"
                  aria-pressed=${isExcluded ? "true" : "false"}
                  aria-label=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                  title=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                  ?disabled=${busy}
                  @click=${() => props.onToggleExcludeTimelapse(entryId, fp, !isExcluded)}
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
            class="kc-btn-secondary jr-lb-note-btn"
            data-lightbox-edit-entry="true"
            ?disabled=${busy}
            @click=${() => props.onEditFullEntry(entryId)}
          >
            <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
            <span>${L.edit_full_entry}</span>
          </button>
          <button
            type="button"
            class="kc-icon-btn jr-lb-icon-btn ${isUnlinkShared ? "" : "is-danger"}"
            data-lightbox-delete="true"
            data-removal-mode=${removalMode}
            aria-label=${removeBtnLabel}
            title=${removeBtnLabel}
            ?disabled=${busy}
            @click=${props.onToggleConfirmDelete}
          >
            <ha-icon icon=${removeBtnIcon} aria-hidden="true"></ha-icon>
          </button>
        `
        : nothing,
    topSlot:
      props.actionError || (canEditEntry && props.confirmDelete)
        ? html`
          ${
            props.actionError
              ? html`
                <div class="jr-lightbox-top-slot">
                  <div
                    class="kc-alert is-error jr-lightbox-action-error"
                    role="alert"
                    data-lightbox-action-error="true"
                  >
                    <span class="kc-alert-body">
                      <ha-icon icon="mdi:alert-circle-outline" aria-hidden="true"></ha-icon>
                      <span>${props.actionError}</span>
                    </span>
                    ${
                      props.onDismissActionError
                        ? html`
                          <button
                            type="button"
                            class="kc-alert-dismiss"
                            data-dismiss-lightbox-error="true"
                            aria-label=${L.close}
                            @click=${props.onDismissActionError}
                          >
                            <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
                          </button>
                        `
                        : nothing
                    }
                  </div>
                </div>
              `
              : nothing
          }
          ${
            canEditEntry && props.confirmDelete
              ? html`
                <div class="jr-lightbox-confirm">
                  <div
                    class="kc-confirm-bar ${isUnlinkShared ? "is-warn" : "is-danger"} jr-confirm-bar"
                    role="region"
                    aria-label=${confirmRemoveText}
                    data-confirm-lightbox-delete="true"
                    data-removal-mode=${removalMode}
                  >
                    <span>${confirmRemoveText}</span>
                    <span class="kc-confirm-actions jr-confirm-actions">
                      <button
                        type="button"
                        class="kc-btn-secondary"
                        data-confirm-lightbox-cancel="true"
                        ?disabled=${busy}
                        @click=${props.onCancelDelete}
                      >
                        ${L.cancel_btn}
                      </button>
                      <button
                        type="button"
                        class="kc-btn-secondary ${isUnlinkShared ? "" : "is-danger"}"
                        data-confirm-lightbox-yes="true"
                        ?disabled=${busy}
                        @click=${() => {
                          if (entryId && fp) props.onConfirmDelete(entryId, fp);
                        }}
                      >
                        ${confirmRemoveYesLabel}
                      </button>
                    </span>
                  </div>
                </div>
              `
              : nothing
          }
        `
        : nothing,
    mediaPath: lb.path,
    mediaSrc: props.mediaUrls[lb.path],
    mediaFailed: Boolean(props.mediaFailed),
    mediaErrorLabel: L.media_load_error,
    retryLabel: L.retry,
    stageClass: "jr-lightbox-stage",
    onImageError: props.onImageError,
    onRetryMedia: props.onRetryMedia,
    bottomSlot:
      canEditEntry && entryId
        ? html`
          <form
            class="jr-lightbox-caption-bar"
            data-lightbox-caption-form="true"
            @submit=${(ev: Event) => {
              ev.preventDefault();
              if (noteChanged && !busy) props.onSaveNote(entryId);
            }}
          >
            <input
              type="text"
              class="kc-input jr-lb-caption-input"
              maxlength="1000"
              data-lightbox-note-input="true"
              aria-label=${L.entry_note_label}
              placeholder=${L.entry_note_placeholder}
              .value=${props.noteDraft}
              ?disabled=${busy}
              @input=${(ev: Event) => props.onNoteInput((ev.target as HTMLInputElement).value)}
            />
            <button
              type="submit"
              class="kc-btn-tonal"
              data-lightbox-save-note="true"
              ?disabled=${busy || !noteChanged}
            >
              <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
              <span>${L.save_note_btn}</span>
            </button>
          </form>
        `
        : nothing,
    nav: canNav
      ? {
          navClass: "jr-lightbox-nav",
          currentIndex: lb.snapshotIndex ?? 0,
          totalCount: props.snapshots.length,
          prevLabel: L.prev,
          nextLabel: L.next,
          onStep: props.onStep,
        }
      : null,
  });
}
