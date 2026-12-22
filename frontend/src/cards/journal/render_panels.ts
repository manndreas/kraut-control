/**
 * Pure Lit template renderers for Grow Journal collapsible & modal panels:
 * - Edit Run Metadata panel (`renderEditRunPanel`)
 * - New Journal Entry composer (`renderComposer`)
 * - Contextual Report Export drawer (`renderExportPanel`)
 * - Full-screen Media Lightbox (`renderLightbox`)
 */

import { html, nothing, type TemplateResult } from "lit";

import type { JournalCardI18nKey } from "../../generated/card_i18n.ts";
import type {
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  ReportFormat,
} from "../../types.ts";
import {
  CAT_COLORS,
  categoryIcon,
  type ExportScope,
  type LightboxMedia,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  type PhotoAttachMode,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
  runDisplayLabel,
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
  category: string;
  noteText: string;
  noteTimestamp: string;
  trichomeClear: string;
  trichomeCloudy: string;
  trichomeAmber: string;
  backdateOpen: boolean;
  photoMode: PhotoAttachMode;
  selectedSnapshotPaths: readonly string[];
  photoPickerOpen: boolean;
  photoPickerVisibleCount?: number;
  mediaUrls: Record<string, string>;
  submitting: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onCategoryChange: (catId: string) => void;
  onNoteTextChange: (text: string) => void;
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
  const categories = payload.categories || [];
  const snapshots = payload.snapshots || [];
  const snapByPath = new Map(snapshots.map((s) => [s.file_path, s]));
  const selectedSet = new Set(props.selectedSnapshotPaths);
  const maxReached = props.selectedSnapshotPaths.length >= MAX_JOURNAL_SNAPSHOT_PATHS;
  // Archived runs and backdated notes cannot attach live/latest photos (which reflect "now",
  // not the historical timestamp), so suppress camera capture and dark-guard UI for them.
  const isArchived = run.status === "completed";
  const showBackdateInput = isArchived || props.backdateOpen || Boolean(props.noteTimestamp.trim());
  const isBackdated = isArchived || Boolean(props.noteTimestamp.trim());
  const canCapture = !isBackdated && Boolean(payload.can_capture_snapshot_now);
  const hasCamera = !isBackdated && Boolean(payload.has_camera);
  const hasLatest = !isBackdated && Boolean(payload.has_latest_snapshot);
  const showTrichomeInputs = props.category === "trichome_check";
  const triState = showTrichomeInputs
    ? parseOptionalTrichomeDraft(props.trichomeClear, props.trichomeCloudy, props.trichomeAmber)
    : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  const submitDisabled =
    props.submitting || !props.noteText.trim() || !props.entityId || !triState.valid;

  return html`
    <form class="jr-panel jr-composer" @submit=${props.onSubmit}>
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

      <div class="jr-cat-pills" role="group" aria-label=${L.category_label}>
        ${categories.map((cat) => {
          const color = CAT_COLORS[cat.id] || "#607d8b";
          const icon = categoryIcon(cat.id, cat.icon);
          const selected = props.category === cat.id;
          return html`
            <button
              type="button"
              class="jr-cat-pill ${selected ? "is-selected" : ""}"
              style="--cat-color: ${color}"
              data-journal-cat=${cat.id}
              aria-pressed=${selected ? "true" : "false"}
              @click=${() => props.onCategoryChange(cat.id)}
            >
              <ha-icon icon=${icon} aria-hidden="true"></ha-icon>
              <span>${cat.label}</span>
            </button>
          `;
        })}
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

      ${
        showTrichomeInputs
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
                    .value=${props.trichomeAmber}
                    @input=${(ev: Event) =>
                      props.onTrichomeChange("amber", (ev.target as HTMLInputElement).value)}
                  />
                </div>
              </div>
              ${
                triState.provided && !triState.valid
                  ? html`<span class="jr-trichome-err" data-composer-tri-err="true">${L.trichome_sum_hint}</span>`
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
                    class="jr-picked-chip"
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
                                : html`<ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>`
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
            hasLatest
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
    <div class="jr-panel jr-export-panel" data-export-panel="true">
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
  mediaUrls: Record<string, string>;
  mediaFailed?: boolean;
  confirmDelete: boolean;
  captionDraft: string;
  updatingSnapshot: boolean;
  submitting: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onClose: () => void;
  onToggleStar: (filePath: string, nextStarred: boolean) => void;
  onToggleExcludeTimelapse: (filePath: string, nextExcluded: boolean) => void;
  onCaptionInput: (value: string) => void;
  onSaveCaption: (filePath: string) => void;
  onAddNoteForPhoto: (filePath: string, capturedAt?: string | null) => void;
  onToggleConfirmDelete: () => void;
  onCancelDelete: () => void;
  onConfirmDelete: (filePath: string) => void;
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
  const canEditSnapshot = Boolean(fp);
  const activeSnap = fp ? props.snapshots.find((s) => s.file_path === fp) : undefined;
  const isStarred = Boolean(activeSnap?.starred);
  const isExcluded = Boolean(activeSnap?.exclude_from_timelapse);
  const savedCaption = activeSnap?.note || "";
  const captionChanged = props.captionDraft.trim() !== savedCaption.trim();
  const cameraLabel = activeSnap?.camera_label || lb.cameraLabel || null;
  const busy = props.submitting || props.updatingSnapshot;

  return html`
    <div
      class="jr-lightbox-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="jr-lb-title"
      @click=${(ev: Event) => {
        if (ev.target === ev.currentTarget) props.onClose();
      }}
    >
      <div class="jr-lightbox-dialog">
        <div class="jr-lightbox-head">
          <div class="jr-lightbox-title-wrap">
            <div class="jr-lightbox-title" id="jr-lb-title">
              <span>${lb.title}</span>
              ${
                cameraLabel
                  ? html`<span class="jr-cam-pill" data-lightbox-camera="true">${cameraLabel}</span>`
                  : nothing
              }
            </div>
            ${lb.subtitle ? html`<div class="jr-lightbox-sub">${lb.subtitle}</div>` : nothing}
          </div>
          <div class="jr-lightbox-head-actions">
            ${
              canEditSnapshot && fp
                ? html`
                  <button
                    type="button"
                    class="kc-icon-btn jr-lb-icon-btn ${isStarred ? "is-starred" : ""}"
                    data-lightbox-star="true"
                    aria-pressed=${isStarred ? "true" : "false"}
                    aria-label=${isStarred ? L.unstar_photo : L.star_photo}
                    title=${isStarred ? L.unstar_photo : L.star_photo}
                    ?disabled=${busy}
                    @click=${() => props.onToggleStar(fp, !isStarred)}
                  >
                    <ha-icon
                      icon=${isStarred ? "mdi:star" : "mdi:star-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="kc-icon-btn jr-lb-icon-btn ${isExcluded ? "is-active" : ""}"
                    data-lightbox-exclude="true"
                    aria-pressed=${isExcluded ? "true" : "false"}
                    aria-label=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                    title=${isExcluded ? L.include_timelapse : L.exclude_timelapse}
                    ?disabled=${busy}
                    @click=${() => props.onToggleExcludeTimelapse(fp, !isExcluded)}
                  >
                    <ha-icon
                      icon=${isExcluded ? "mdi:movie-off-outline" : "mdi:movie-open-outline"}
                      aria-hidden="true"
                    ></ha-icon>
                  </button>
                  <button
                    type="button"
                    class="kc-btn-secondary jr-lb-note-btn"
                    data-lightbox-add-note="true"
                    ?disabled=${busy}
                    @click=${() => props.onAddNoteForPhoto(fp, activeSnap?.captured_at || lb.capturedAt)}
                  >
                    <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
                    <span>${L.add_note_for_photo}</span>
                  </button>
                  <button
                    type="button"
                    class="kc-icon-btn jr-lb-icon-btn is-danger"
                    data-lightbox-delete="true"
                    aria-label=${L.delete_snapshot_btn}
                    title=${L.delete_snapshot_btn}
                    ?disabled=${busy}
                    @click=${props.onToggleConfirmDelete}
                  >
                    <ha-icon icon="mdi:trash-can-outline" aria-hidden="true"></ha-icon>
                  </button>
                `
                : nothing
            }
            <button
              type="button"
              class="kc-btn-secondary"
              data-close-lightbox="true"
              @click=${props.onClose}
            >
              <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
              ${L.close}
            </button>
          </div>
        </div>

        ${
          canEditSnapshot && props.confirmDelete
            ? html`
              <div class="jr-lightbox-confirm">
                <div
                  class="kc-confirm-bar is-danger jr-confirm-bar"
                  role="region"
                  aria-label=${L.confirm_delete_snapshot}
                  data-confirm-lightbox-delete="true"
                >
                  <span>${L.confirm_delete_snapshot}</span>
                  <span class="kc-confirm-actions jr-confirm-actions">
                    <button
                      type="button"
                      class="kc-btn-secondary"
                      ?disabled=${props.submitting}
                      @click=${props.onCancelDelete}
                    >
                      ${L.cancel_btn}
                    </button>
                    <button
                      type="button"
                      class="kc-btn-secondary is-danger"
                      data-confirm-lightbox-yes="true"
                      ?disabled=${props.submitting}
                      @click=${() => {
                        if (fp) props.onConfirmDelete(fp);
                      }}
                    >
                      ${L.confirm_yes}
                    </button>
                  </span>
                </div>
              </div>
            `
            : nothing
        }

        <div class="jr-lightbox-stage">
          ${
            props.mediaFailed
              ? html`<div class="jr-lightbox-error" role="alert" data-lightbox-error="true">
                <ha-icon icon="mdi:image-broken-variant" aria-hidden="true"></ha-icon>
                <span>${L.media_load_error}</span>
                ${
                  props.onRetryMedia
                    ? html`<button
                      type="button"
                      class="kc-btn-secondary"
                      data-lightbox-retry="true"
                      @click=${() => props.onRetryMedia?.(lb.path)}
                    >
                      <ha-icon icon="mdi:refresh" aria-hidden="true"></ha-icon>
                      <span>${L.retry}</span>
                    </button>`
                    : nothing
                }
              </div>`
              : props.mediaUrls[lb.path]
                ? html`<img
                  src=${props.mediaUrls[lb.path]}
                  alt=${lb.title}
                  @error=${() => props.onImageError(lb.path)}
                />`
                : html`<div class="jr-thumb-placeholder">
                  <ha-icon icon="mdi:camera-outline" aria-hidden="true"></ha-icon>
                </div>`
          }
        </div>
        ${
          canEditSnapshot && fp
            ? html`
              <form
                class="jr-lightbox-caption-bar"
                data-lightbox-caption-form="true"
                @submit=${(ev: Event) => {
                  ev.preventDefault();
                  if (captionChanged && !busy) props.onSaveCaption(fp);
                }}
              >
                <input
                  type="text"
                  class="kc-input jr-lb-caption-input"
                  maxlength="500"
                  data-lightbox-note-input="true"
                  aria-label=${L.photo_caption_label}
                  placeholder=${L.photo_caption_placeholder}
                  .value=${props.captionDraft}
                  ?disabled=${busy}
                  @input=${(ev: Event) =>
                    props.onCaptionInput((ev.target as HTMLInputElement).value)}
                />
                <button
                  type="submit"
                  class="kc-btn-tonal"
                  data-lightbox-save-note="true"
                  ?disabled=${busy || !captionChanged}
                >
                  <ha-icon icon="mdi:check" aria-hidden="true"></ha-icon>
                  <span>${L.save_caption_btn}</span>
                </button>
              </form>
            `
            : nothing
        }
        ${
          canNav
            ? html`
              <div class="jr-lightbox-nav">
                <button
                  type="button"
                  class="kc-btn-secondary"
                  @click=${() => props.onStep(-1)}
                >
                  <ha-icon icon="mdi:chevron-left" aria-hidden="true"></ha-icon>
                  ${L.prev}
                </button>
                <span class="jr-lightbox-sub kc-tabular">
                  ${(lb.snapshotIndex ?? 0) + 1} / ${props.snapshots.length}
                </span>
                <button
                  type="button"
                  class="kc-btn-secondary"
                  @click=${() => props.onStep(1)}
                >
                  ${L.next}
                  <ha-icon icon="mdi:chevron-right" aria-hidden="true"></ha-icon>
                </button>
              </div>
            `
            : nothing
        }
      </div>
    </div>
  `;
}
