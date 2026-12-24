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
import type { JournalPayload, JournalRunSummary, JournalTimelineItem } from "../../types.ts";
import { renderDismissibleAlert } from "../shared.ts";
import type { JournalComposerController } from "./composer_controller.ts";
import type { JournalExportController } from "./export_controller.ts";
import {
  classifyPhotoRemoval,
  entryDraftHasContent,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  PHOTO_PICKER_PAGE_SIZE,
  parseOptionalTrichomeDraft,
  runDisplayLabel,
} from "./formatters.ts";
import type { JournalLightboxController } from "./lightbox_controller.ts";
import {
  renderBodyField,
  renderPhotoPicker,
  renderPickedPhotos,
  renderTagPicker,
  renderTrichomeFields,
} from "./render_form_parts.ts";

export function renderEditRunPanel(
  composer: JournalComposerController,
  run: JournalRunSummary,
  L: Readonly<Record<JournalCardI18nKey, string>>,
): TemplateResult | typeof nothing {
  if (!composer.editRunOpen || !composer.runDraft) return nothing;
  const d = composer.runDraft;

  return html`
    <form
      id="jr-edit-run-panel"
      class="jr-panel"
      data-edit-run-panel="true"
      @submit=${(ev: Event) => {
        void composer.saveRunMetadata(ev);
      }}
    >
      <div class="jr-panel-head">
        <span class="jr-panel-title">
          <ha-icon icon="mdi:pencil-outline" aria-hidden="true"></ha-icon>
          <span>${L.edit_run_btn}</span>
          <span class="jr-panel-sub" title=${run.run_id}>${runDisplayLabel(run)}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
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
            class="kc-input"
            type="text"
            maxlength="120"
            .value=${d.runName}
            @input=${(ev: Event) =>
              composer.updateRunDraft({ runName: (ev.target as HTMLInputElement).value })}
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
              composer.updateRunDraft({ cultivar: (ev.target as HTMLInputElement).value })}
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
              composer.updateRunDraft({ breeder: (ev.target as HTMLInputElement).value })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-genetics">${L.genetics_label}</label>
          <select
            id="jr-meta-genetics"
            class="kc-select jr-full-select"
            .value=${d.geneticsType}
            @change=${(ev: Event) =>
              composer.updateRunDraft({ geneticsType: (ev.target as HTMLSelectElement).value })}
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
              composer.updateRunDraft({ plantCount: (ev.target as HTMLInputElement).value })}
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
              composer.updateRunDraft({ substrateNote: (ev.target as HTMLInputElement).value })}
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
              composer.updateRunDraft({ dryYieldGrams: (ev.target as HTMLInputElement).value })}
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
              composer.updateRunDraft({
                expectedHarvestDay: (ev.target as HTMLInputElement).value,
              })}
          />
        </div>
        <div class="jr-field">
          <label class="kc-field-label" for="jr-meta-harvest-slot">${L.harvest_slot_label}</label>
          <select
            id="jr-meta-harvest-slot"
            class="kc-select jr-full-select"
            .value=${d.harvestSlotPreference}
            @change=${(ev: Event) =>
              composer.updateRunDraft({
                harvestSlotPreference: (ev.target as HTMLSelectElement).value,
              })}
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
            @click=${() => composer.cancelEditRun(true)}
          >
            ${L.cancel_btn}
          </button>
          <button
            type="submit"
            class="kc-btn-tonal"
            data-save-run-meta="true"
            ?disabled=${composer.savingRun}
          >
            <ha-icon
              class=${composer.savingRun ? "jr-spin" : ""}
              icon=${composer.savingRun ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${composer.savingRun ? L.saving : L.save_changes_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

interface ComposerProps {
  composer: JournalComposerController;
  payload: JournalPayload;
  run: JournalRunSummary;
  entityId: string | undefined;
  mediaUrls: Record<string, string>;
  isMediaFailed?: (path: string | null | undefined) => boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
}

export function renderComposer(props: ComposerProps): TemplateResult | typeof nothing {
  const { composer, payload, run, labels: L } = props;
  if (!composer.composerOpen) return nothing;
  const draft = composer.composerDraft;
  const presetTags = payload.preset_tags || [];
  const snapshots = payload.snapshots || [];
  const isArchived = run.status === "completed";
  const showBackdateInput =
    isArchived || composer.backdateOpen || Boolean(draft.timestampLocal.trim());
  const isBackdated = isArchived || Boolean(draft.timestampLocal.trim());
  const canCapture = !isBackdated && Boolean(payload.can_capture_snapshot_now);
  const hasCamera = !isBackdated && Boolean(payload.has_camera);
  const triState = draft.showTrichomes
    ? parseOptionalTrichomeDraft(draft.trichomeClear, draft.trichomeCloudy, draft.trichomeAmber)
    : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
  const triInvalid = triState.provided && !triState.valid;
  const hasContent = entryDraftHasContent({
    text: draft.text,
    body: draft.body,
    snapshotCount: draft.snapshotPaths.length,
    attachLivePhoto: composer.photoMode !== "none",
    trichomesProvided: triState.provided,
    tags: draft.tags,
  });
  const submitDisabled = composer.submitting || !hasContent || !props.entityId || !triState.valid;

  return html`
    <form
      id="jr-composer-panel"
      class="jr-panel jr-composer"
      @submit=${(ev: Event) => {
        void composer.submitEntry(ev);
      }}
    >
      <div class="jr-panel-head">
        <span class="jr-panel-title">
          <ha-icon icon="mdi:notebook-plus-outline" aria-hidden="true"></ha-icon>
          <span>${L.new_entry_btn}</span>
        </span>
        <button
          type="button"
          class="kc-icon-btn jr-panel-close"
          aria-label=${L.close}
          @click=${() => composer.closePanels('[data-toggle-composer="true"]')}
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
        .value=${draft.text}
        @input=${(ev: Event) =>
          composer.updateComposerDraft({ text: (ev.target as HTMLTextAreaElement)?.value || "" })}
      ></textarea>

      ${renderTagPicker({
        entryId: null,
        draft,
        presetTags,
        labels: L,
        onToggleTag: (tagId) => composer.toggleDraftTag("composer", tagId),
        onToggleMoreTags: () => composer.updateComposerDraft({ showMoreTags: !draft.showMoreTags }),
        onCustomTagInput: (val) => composer.updateComposerDraft({ customTagInput: val }),
        onCommitCustomTag: () => composer.commitDraftCustomTag("composer"),
      })}

      ${
        draft.showBody
          ? renderBodyField({
              entryId: null,
              value: draft.body,
              labels: L,
              onInput: (body) => composer.updateComposerDraft({ body }),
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
                class="kc-input"
                type="datetime-local"
                data-composer-timestamp="true"
                .value=${draft.timestampLocal}
                @input=${(ev: Event) =>
                  composer.setComposerTimestamp((ev.target as HTMLInputElement)?.value || "")}
              />
              <span class="jr-field-hint">
                ${isArchived ? L.backdate_archived_hint : L.date_time_now_hint}
              </span>
            </div>
          `
          : nothing
      }

      ${renderPickedPhotos({
        entryId: null,
        snapshotPaths: draft.snapshotPaths,
        snapshots,
        mediaUrls: props.mediaUrls,
        labels: L,
        onRemove: (fp) => composer.toggleDraftPhoto("composer", fp),
      })}

      ${renderPhotoPicker({
        entryId: null,
        open: draft.photoPickerOpen,
        snapshots,
        selectedPaths: draft.snapshotPaths,
        visibleCount: draft.photoPickerVisibleCount,
        mediaUrls: props.mediaUrls,
        isMediaFailed: props.isMediaFailed,
        labels: L,
        onTogglePhoto: (fp) => composer.toggleDraftPhoto("composer", fp),
        onLoadMore: () =>
          composer.updateComposerDraft({
            photoPickerVisibleCount: draft.photoPickerVisibleCount + PHOTO_PICKER_PAGE_SIZE,
          }),
      })}

      <div class="jr-composer-foot">
        <div class="jr-photo-opts">
          <button
            type="button"
            class="kc-btn-secondary ${draft.showBody ? "is-active" : ""}"
            data-toggle-composer-body="true"
            aria-pressed=${draft.showBody ? "true" : "false"}
            @click=${() => composer.updateComposerDraft({ showBody: !draft.showBody })}
          >
            <ha-icon icon="mdi:text-long" aria-hidden="true"></ha-icon>
            <span>${L.body_toggle_add}</span>
          </button>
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
            snapshots.length > 0
              ? html`
                <button
                  type="button"
                  class="kc-btn-secondary ${draft.photoPickerOpen || draft.snapshotPaths.length > 0 ? "is-active" : ""}"
                  data-toggle-photo-picker="true"
                  aria-expanded=${draft.photoPickerOpen ? "true" : "false"}
                  @click=${() => composer.toggleComposerPhotoPicker()}
                >
                  <ha-icon icon="mdi:image-multiple-outline" aria-hidden="true"></ha-icon>
                  <span>
                    ${
                      draft.snapshotPaths.length > 0
                        ? `${L.pick_photos_btn} (${draft.snapshotPaths.length}/${MAX_JOURNAL_SNAPSHOT_PATHS})`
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
                  @click=${() => composer.toggleBackdate(false)}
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
                  class="kc-btn-secondary ${composer.photoMode === "capture" ? "is-active" : ""}"
                  data-photo-mode="capture"
                  aria-pressed=${composer.photoMode === "capture" ? "true" : "false"}
                  @click=${() =>
                    composer.setPhotoMode(composer.photoMode === "capture" ? "none" : "capture")}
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
        </div>

        <div class="jr-form-btns">
          <button
            type="button"
            class="kc-btn-secondary"
            @click=${() => composer.closePanels('[data-toggle-composer="true"]')}
          >
            ${L.cancel_btn}
          </button>
          <button type="submit" class="kc-btn-tonal" ?disabled=${submitDisabled}>
            <ha-icon
              class=${composer.submitting ? "jr-spin" : ""}
              icon=${composer.submitting ? "mdi:loading" : "mdi:check"}
              aria-hidden="true"
            ></ha-icon>
            ${composer.submitting ? L.saving : L.add_btn}
          </button>
        </div>
      </div>
    </form>
  `;
}

interface ExportPanelProps {
  exportCtrl: JournalExportController;
  runsCount: number;
  exportDisabled: boolean;
  zipAvailable: boolean;
  zipContentsText?: string;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
}

export function renderExportPanel(props: ExportPanelProps): TemplateResult | typeof nothing {
  const { exportCtrl, labels: L } = props;
  if (!exportCtrl.open) return nothing;
  const downloading = exportCtrl.downloading;
  const downloadingFormat = exportCtrl.downloadingFormat;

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
          @click=${() => exportCtrl.close(true)}
        >
          <ha-icon icon="mdi:close" aria-hidden="true"></ha-icon>
        </button>
      </div>

      <label class="jr-export-toggle">
        <input
          type="checkbox"
          data-export-hourly="true"
          .checked=${exportCtrl.includeHourly}
          ?disabled=${downloading}
          @change=${(ev: Event) =>
            exportCtrl.setIncludeHourly((ev.target as HTMLInputElement).checked)}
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
                    aria-pressed=${exportCtrl.scope === "run" ? "true" : "false"}
                    ?disabled=${downloading}
                    @click=${() => exportCtrl.setScope("run")}
                  >
                    ${L.export_scope_run}
                  </button>
                  <button
                    type="button"
                    class="kc-seg-btn"
                    data-export-scope="all"
                    aria-pressed=${exportCtrl.scope === "all" ? "true" : "false"}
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
            ?disabled=${props.exportDisabled}
            @click=${() => void exportCtrl.download("markdown")}
          >
            <ha-icon
              class=${downloadingFormat === "markdown" ? "jr-spin" : ""}
              icon=${
                downloadingFormat === "markdown" ? "mdi:loading" : "mdi:language-markdown-outline"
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
            @click=${() => void exportCtrl.download("json")}
          >
            <ha-icon
              class=${downloadingFormat === "json" ? "jr-spin" : ""}
              icon=${downloadingFormat === "json" ? "mdi:loading" : "mdi:code-json"}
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
                    ?disabled=${downloading}
                    @click=${() => void exportCtrl.download("zip")}
                  >
                    <ha-icon
                      class=${downloadingFormat === "zip" ? "jr-spin" : ""}
                      icon=${downloadingFormat === "zip" ? "mdi:loading" : "mdi:folder-zip-outline"}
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

interface LightboxProps {
  lightboxCtrl: JournalLightboxController;
  composerCtrl: JournalComposerController;
  timeline: readonly JournalTimelineItem[];
  mediaUrls: Record<string, string>;
  mediaFailed?: boolean;
  labels: Readonly<Record<JournalCardI18nKey, string>>;
  onEditFullEntry: (entryId: string) => void;
  onImageError: (path: string) => void;
  onRetryMedia?: (path: string) => void;
}

export function renderLightbox(props: LightboxProps): TemplateResult | typeof nothing {
  const { lightboxCtrl, composerCtrl, timeline, labels: L } = props;
  const lb = lightboxCtrl.media;
  if (!lb) return nothing;
  const snapshots = lightboxCtrl.activeSnapshots;
  const canNav = lb.snapshotIndex != null && snapshots.length > 1;
  const fp = lb.filePath;
  const entryId = lb.entryId;
  const canEditEntry = Boolean(entryId && fp);
  const activeSnap = fp ? snapshots.find((s) => s.file_path === fp) : undefined;
  const owningEntry = entryId ? timeline.find((e) => e.entry_id === entryId) : undefined;
  const entryMedia = fp ? owningEntry?.media?.find((m) => m.file_path === fp) : undefined;
  const isStarred = Boolean(owningEntry?.starred ?? activeSnap?.starred);
  const mediaSource = entryMedia?.source ?? activeSnap?.source ?? lb.source ?? "camera";
  const isCameraMedia = mediaSource === "camera";
  const isExcluded = Boolean(
    entryMedia?.exclude_from_timelapse ?? activeSnap?.exclude_from_timelapse,
  );
  const savedNote = owningEntry?.text ?? activeSnap?.note ?? "";
  const noteChanged = lightboxCtrl.noteDraft.trim() !== savedNote.trim();
  const cameraLabel =
    entryMedia?.camera_label || activeSnap?.camera_label || lb.cameraLabel || null;
  const busy = composerCtrl.submitting || composerCtrl.updatingEntry;
  const removalMode = classifyPhotoRemoval(timeline, entryId, fp);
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
    onClose: () => lightboxCtrl.close(),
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
            @click=${() => void composerCtrl.patchEntry(entryId, { starred: !isStarred })}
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
                  @click=${() =>
                    void composerCtrl.patchEntry(entryId, {
                      mediaExcludeFromTimelapse: { [fp]: !isExcluded },
                    })}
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
            @click=${() => lightboxCtrl.toggleConfirmDelete()}
          >
            <ha-icon icon=${removeBtnIcon} aria-hidden="true"></ha-icon>
          </button>
        `
        : nothing,
    topSlot:
      lightboxCtrl.actionError || (canEditEntry && lightboxCtrl.confirmDelete)
        ? html`
          ${
            lightboxCtrl.actionError
              ? html`
                <div class="jr-lightbox-top-slot">
                  ${renderDismissibleAlert({
                    message: lightboxCtrl.actionError,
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
          ${
            canEditEntry && lightboxCtrl.confirmDelete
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
                        @click=${() => lightboxCtrl.cancelConfirmDelete()}
                      >
                        ${L.cancel_btn}
                      </button>
                      <button
                        type="button"
                        class="kc-btn-secondary ${isUnlinkShared ? "" : "is-danger"}"
                        data-confirm-lightbox-yes="true"
                        ?disabled=${busy}
                        @click=${() => {
                          if (entryId && fp) void composerCtrl.removeMediaFromEntry(entryId, fp);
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
              if (noteChanged && !busy) {
                const nextText = lightboxCtrl.noteDraft.trim();
                void composerCtrl.patchEntry(entryId, { text: nextText }, () => {
                  lightboxCtrl.markNoteSaved(entryId, nextText);
                });
              }
            }}
          >
            <input
              type="text"
              class="kc-input jr-lb-caption-input"
              maxlength="1000"
              data-lightbox-note-input="true"
              aria-label=${L.entry_note_label}
              placeholder=${L.entry_note_placeholder}
              .value=${lightboxCtrl.noteDraft}
              ?disabled=${busy}
              @input=${(ev: Event) =>
                lightboxCtrl.setNoteDraft((ev.target as HTMLInputElement).value)}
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
          totalCount: snapshots.length,
          prevLabel: L.prev,
          nextLabel: L.next,
          onStep: (delta) => lightboxCtrl.step(delta),
        }
      : null,
  });
}
