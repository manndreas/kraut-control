/**
 * Lit `ReactiveController` managing unified Grow Journal mutations and editor forms:
 * - Add-entry composer (tags, text, Markdown body, trichomes, backdate timestamp, photo attach)
 * - Run-metadata editor drawer
 * - Unified inline entry edit (every field on every entry) & delete confirmation states
 * - 1-click Star toggle, Lightbox quick-edit/remove, and immediate camera snapshot capture
 */

import type { ReactiveController, ReactiveControllerHost } from "lit";

import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../../types.ts";
import {
  addJournalEntryService,
  captureSnapshotService,
  deleteJournalEntryService,
  patchJournalEntryService,
  saveRunMetadataService,
  updateJournalEntryService,
} from "./actions.ts";
import {
  addTagsToList,
  classifyPhotoRemoval,
  type EntryEditDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  PHOTO_PICKER_PAGE_SIZE,
  type PhotoAttachMode,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
  toggleTagInList,
} from "./formatters.ts";
import { isoToDatetimeLocal } from "./timeline.ts";

export interface JournalComposerOptions {
  getHass: () => HomeAssistant | null;
  getPayload: () => JournalPayload | null;
  getFallbackEntity: () => string | undefined;
  getLabels: () => Readonly<Record<JournalCardI18nKey, string>>;
  getActionGen?: () => number;
  isActiveMutationTarget: (runSelector: string, actionGen?: number) => boolean;
  reloadRun: (runSelector: string) => Promise<void>;
  setFeedback: (text: string, kind: "" | "is-ok" | "is-warn" | "is-error") => void;
  isLightboxOpen?: () => boolean;
  setLightboxActionError?: (message: string) => void;
  onPanelOpen: () => void;
  onMediaRemoved: (filePath: string) => void;
}

function _escapeAttr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

export class JournalComposerController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & HTMLElement;
  private readonly _options: JournalComposerOptions;
  private readonly _deleteConfirm: ConfirmActionController<string>;
  private _resetGen = 0;

  public composerOpen = false;
  public backdateOpen = false;
  public moreTagsOpen = false;
  public tags: string[] = ["note"];
  public customTagInput = "";
  public noteText = "";
  public bodyText = "";
  public showBody = false;
  public noteTimestamp = "";
  public trichomeClear = "";
  public trichomeCloudy = "";
  public trichomeAmber = "";
  public showTrichomes = false;
  public photoMode: PhotoAttachMode = "none";
  public selectedSnapshotPaths: string[] = [];
  public photoPickerOpen = false;
  public photoPickerVisibleCount = PHOTO_PICKER_PAGE_SIZE;

  public editRunOpen = false;
  public runDraft: RunMetadataDraft | null = null;
  public savingRun = false;

  public editingEntry: EntryEditDraft | null = null;
  public capturingSnapshot = false;
  public updatingEntry = false;
  public submitting = false;

  constructor(host: ReactiveControllerHost & HTMLElement, options: JournalComposerOptions) {
    this._host = host;
    this._options = options;
    this._deleteConfirm = new ConfirmActionController<string>(host, {
      isEqual: (a, b) => a === b,
      restoreFocusOnToggle: true,
      requireConnected: false,
      isBusy: () => this.submitting || this.updatingEntry,
    });
    host.addController(this);
  }

  private _isCurrentGen(actionGen: number | undefined, resetGen: number): boolean {
    if (resetGen !== this._resetGen) return false;
    if (actionGen === undefined || this._options.getActionGen === undefined) return true;
    return actionGen === this._options.getActionGen();
  }

  hostConnected(): void {}

  hostDisconnected(): void {}

  get confirmDeleteEntryId(): string | null {
    return this._deleteConfirm.pending;
  }

  /** Forward card-level Escape keydown to active inline delete confirmations. */
  handleConfirmKeydown = (ev: KeyboardEvent): void => {
    this._deleteConfirm.handleKeydown(ev);
  };

  private _focusSelectorAfterUpdate(selector: string, guard?: () => boolean): void {
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected) return;
      if (guard && !guard()) return;
      this._host.shadowRoot?.querySelector<HTMLElement>(selector)?.focus?.();
    });
  }

  closePanels(restoreFocusSelector?: string): void {
    if (!this.composerOpen && !this.editRunOpen) return;
    this.composerOpen = false;
    this.editRunOpen = false;
    this._host.requestUpdate();
    if (restoreFocusSelector) {
      this._focusSelectorAfterUpdate(restoreFocusSelector);
    }
  }

  reset(): void {
    this._resetGen += 1;
    this.composerOpen = false;
    this.backdateOpen = false;
    this.moreTagsOpen = false;
    this.tags = ["note"];
    this.customTagInput = "";
    this.noteText = "";
    this.bodyText = "";
    this.showBody = false;
    this.noteTimestamp = "";
    this.trichomeClear = "";
    this.trichomeCloudy = "";
    this.trichomeAmber = "";
    this.showTrichomes = false;
    this.photoMode = "none";
    this.selectedSnapshotPaths = [];
    this.photoPickerOpen = false;
    this.photoPickerVisibleCount = PHOTO_PICKER_PAGE_SIZE;
    this.editRunOpen = false;
    this.runDraft = null;
    this.savingRun = false;
    this.editingEntry = null;
    this.capturingSnapshot = false;
    this.updatingEntry = false;
    this.submitting = false;
    this._deleteConfirm.close(false);
    this._host.requestUpdate();
  }

  reconcilePhotoMode(payload: JournalPayload): void {
    let changed = false;
    if (!payload.can_capture_snapshot_now && this.photoMode === "capture") {
      this.photoMode = "none";
      changed = true;
    }
    if (!payload.has_latest_snapshot && this.photoMode === "latest") {
      this.photoMode = "none";
      changed = true;
    }
    if (changed) this._host.requestUpdate();
  }

  reconcile(
    snapshots: readonly JournalSnapshotItem[],
    timeline: readonly JournalTimelineItem[],
  ): void {
    let changed = false;
    if (
      this.editingEntry &&
      !timeline.some((item) => item.entry_id === this.editingEntry?.entryId)
    ) {
      this.editingEntry = null;
      changed = true;
    }
    const validPaths = new Set(snapshots.map((snap) => snap.file_path));
    if (this.selectedSnapshotPaths.some((fp) => !validPaths.has(fp))) {
      this.selectedSnapshotPaths = this.selectedSnapshotPaths.filter((fp) => validPaths.has(fp));
      changed = true;
    }
    if (this.editingEntry?.snapshotPaths.some((fp) => !validPaths.has(fp))) {
      this.editingEntry = {
        ...this.editingEntry,
        snapshotPaths: this.editingEntry.snapshotPaths.filter((fp) => validPaths.has(fp)),
      };
      changed = true;
    }
    this._deleteConfirm.reconcile((entryId) => timeline.some((item) => item.entry_id === entryId));
    if (changed) this._host.requestUpdate();
  }

  toggleComposer(run: JournalRunSummary): void {
    this.composerOpen = !this.composerOpen;
    if (this.composerOpen) {
      this.editRunOpen = false;
      this._options.onPanelOpen();
      this.backdateOpen = false;
      this.moreTagsOpen = false;
      this.photoPickerOpen = false;
      this.photoPickerVisibleCount = PHOTO_PICKER_PAGE_SIZE;
      this.noteTimestamp =
        run.status === "completed" ? isoToDatetimeLocal(run.finished_at || run.started_at) : "";
      if (run.status === "completed") {
        this.photoMode = "none";
      }
      this._focusSelectorAfterUpdate("#jr-note-input", () => this.composerOpen);
    }
    this._host.requestUpdate();
  }

  togglePhotoPicker(): void {
    this.photoPickerOpen = !this.photoPickerOpen;
    if (this.photoPickerOpen) {
      this.photoPickerVisibleCount = PHOTO_PICKER_PAGE_SIZE;
    }
    this._host.requestUpdate();
  }

  loadMorePickerPhotos(): void {
    this.photoPickerVisibleCount += PHOTO_PICKER_PAGE_SIZE;
    this._host.requestUpdate();
  }

  toggleSnapshotSelection(filePath: string): void {
    const clean = filePath.trim();
    if (!clean) return;
    if (this.selectedSnapshotPaths.includes(clean)) {
      this.selectedSnapshotPaths = this.selectedSnapshotPaths.filter((fp) => fp !== clean);
    } else if (this.selectedSnapshotPaths.length < MAX_JOURNAL_SNAPSHOT_PATHS) {
      this.selectedSnapshotPaths = [...this.selectedSnapshotPaths, clean];
      this.photoMode = "none";
    }
    this._host.requestUpdate();
  }

  removeSelectedSnapshot(filePath: string): void {
    this.selectedSnapshotPaths = this.selectedSnapshotPaths.filter((fp) => fp !== filePath);
    this._host.requestUpdate();
  }

  toggleEditRun(run: JournalRunSummary): void {
    this.editRunOpen = !this.editRunOpen;
    if (this.editRunOpen) {
      this.composerOpen = false;
      this._options.onPanelOpen();
      this.runDraft = {
        runName: run.run_name || "",
        cultivar: run.cultivar || "",
        breeder: run.breeder || "",
        geneticsType: run.genetics_type || "photoperiod",
        plantCount: run.plant_count != null ? String(run.plant_count) : "",
        substrateNote: run.substrate_note || "",
        dryYieldGrams: run.dry_yield_grams != null ? String(run.dry_yield_grams) : "",
        expectedHarvestDay:
          run.expected_harvest_day != null ? String(run.expected_harvest_day) : "",
        harvestSlotPreference: run.harvest_slot_preference || "any_time",
      };
      this._focusSelectorAfterUpdate("#jr-meta-name", () => this.editRunOpen);
    }
    this._host.requestUpdate();
  }

  updateRunDraft(patch: Partial<RunMetadataDraft>): void {
    if (!this.runDraft) return;
    this.runDraft = { ...this.runDraft, ...patch };
    this._host.requestUpdate();
  }

  cancelEditRun(restoreFocus = false): void {
    this.editRunOpen = false;
    this.runDraft = null;
    this._host.requestUpdate();
    if (restoreFocus) {
      this._focusSelectorAfterUpdate('[data-toggle-edit-run="true"]');
    }
  }

  toggleComposerMoreTags(): void {
    this.moreTagsOpen = !this.moreTagsOpen;
    this._host.requestUpdate();
  }

  toggleComposerTag(tagId: string): void {
    const wasSelected = this.tags.some((t) => t.toLowerCase() === tagId.toLowerCase());
    this.tags = toggleTagInList(this.tags, tagId);
    if (!wasSelected && tagId === "trichome_check") {
      this.showTrichomes = true;
      if (!this.trichomeClear && !this.trichomeCloudy && !this.trichomeAmber) {
        this.trichomeClear = "10";
        this.trichomeCloudy = "75";
        this.trichomeAmber = "15";
      }
    }
    this._host.requestUpdate();
  }

  setComposerCustomTagInput(value: string): void {
    this.customTagInput = value;
    this._host.requestUpdate();
  }

  commitComposerCustomTag(): void {
    const raw = this.customTagInput.trim();
    if (!raw) return;
    this.tags = addTagsToList(this.tags, raw, this._options.getPayload()?.preset_tags);
    this.customTagInput = "";
    this._host.requestUpdate();
  }

  toggleComposerBody(): void {
    this.showBody = !this.showBody;
    this._host.requestUpdate();
  }

  setBodyText(value: string): void {
    this.bodyText = value;
    this._host.requestUpdate();
  }

  toggleComposerTrichomes(): void {
    this.showTrichomes = !this.showTrichomes;
    if (this.showTrichomes && !this.trichomeClear && !this.trichomeCloudy && !this.trichomeAmber) {
      this.trichomeClear = "10";
      this.trichomeCloudy = "75";
      this.trichomeAmber = "15";
    }
    this._host.requestUpdate();
  }

  setTrichomeField(field: "clear" | "cloudy" | "amber", value: string): void {
    if (field === "clear") this.trichomeClear = value;
    else if (field === "cloudy") this.trichomeCloudy = value;
    else this.trichomeAmber = value;
    this._host.requestUpdate();
  }

  setNoteText(value: string): void {
    this.noteText = value;
    this._host.requestUpdate();
  }

  setNoteTimestamp(value: string): void {
    this.noteTimestamp = value;
    this._host.requestUpdate();
  }

  toggleBackdate(clearTimestampOnClose: boolean): void {
    this.backdateOpen = !this.backdateOpen;
    if (!this.backdateOpen && clearTimestampOnClose) {
      this.noteTimestamp = "";
    }
    this._host.requestUpdate();
  }

  setPhotoMode(mode: PhotoAttachMode): void {
    this.photoMode = mode;
    if (mode !== "none") {
      this.selectedSnapshotPaths = [];
      this.photoPickerOpen = false;
    }
    this._host.requestUpdate();
  }

  startEditEntry(item: JournalTimelineItem): void {
    if (!item.entry_id) return;
    this._deleteConfirm.close(false);
    const entryId = item.entry_id;
    const mediaExcl: Record<string, boolean> = {};
    const snapPaths: string[] = [];
    for (const m of item.media || []) {
      snapPaths.push(m.file_path);
      if (m.source === "camera") {
        mediaExcl[m.file_path] = Boolean(m.exclude_from_timelapse);
      }
    }
    const timestampLocal = isoToDatetimeLocal(item.timestamp_utc);
    this.editingEntry = {
      entryId,
      tags: [...(item.tags || [])],
      customTagInput: "",
      showMoreTags: false,
      text: item.text || "",
      body: item.body || "",
      showBody: Boolean(item.body?.trim()),
      timestampLocal,
      initialTimestampLocal: timestampLocal,
      trichomeClear: item.trichome_reading != null ? String(item.trichome_reading.clear_pct) : "",
      trichomeCloudy: item.trichome_reading != null ? String(item.trichome_reading.cloudy_pct) : "",
      trichomeAmber: item.trichome_reading != null ? String(item.trichome_reading.amber_pct) : "",
      showTrichomes:
        item.trichome_reading != null || Boolean(item.tags?.includes("trichome_check")),
      hadTrichomeReading: item.trichome_reading != null,
      snapshotPaths: snapPaths,
      mediaTimelapseExclusions: mediaExcl,
      photoPickerOpen: false,
      photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
    };
    this._host.requestUpdate();
    const esc = _escapeAttr(entryId);
    this._focusSelectorAfterUpdate(
      `[data-edit-text="${esc}"]`,
      () => this.editingEntry?.entryId === entryId,
    );
  }

  updateEditingEntry(patch: Partial<EntryEditDraft>): void {
    if (!this.editingEntry) return;
    this.editingEntry = { ...this.editingEntry, ...patch };
    this._host.requestUpdate();
  }

  toggleEditTag(tagId: string): void {
    if (!this.editingEntry) return;
    const wasSelected = this.editingEntry.tags.some((t) => t.toLowerCase() === tagId.toLowerCase());
    const nextTags = toggleTagInList(this.editingEntry.tags, tagId);
    const patch: Partial<EntryEditDraft> = { tags: nextTags };
    if (!wasSelected && tagId === "trichome_check") {
      patch.showTrichomes = true;
    }
    this.updateEditingEntry(patch);
  }

  commitEditCustomTag(): void {
    if (!this.editingEntry) return;
    const raw = this.editingEntry.customTagInput.trim();
    if (!raw) return;
    const nextTags = addTagsToList(
      this.editingEntry.tags,
      raw,
      this._options.getPayload()?.preset_tags,
    );
    this.updateEditingEntry({ tags: nextTags, customTagInput: "" });
  }

  toggleEditPhoto(filePath: string): void {
    if (!this.editingEntry) return;
    const clean = filePath.trim();
    if (!clean) return;
    const cur = this.editingEntry.snapshotPaths;
    if (cur.includes(clean)) {
      this.updateEditingEntry({ snapshotPaths: cur.filter((fp) => fp !== clean) });
    } else if (cur.length < MAX_JOURNAL_SNAPSHOT_PATHS) {
      const snaps = this._options.getPayload()?.snapshots || [];
      const matched = snaps.find((s) => s.file_path === clean);
      const nextExcl = { ...this.editingEntry.mediaTimelapseExclusions };
      if (matched && matched.source === "camera" && !(clean in nextExcl)) {
        nextExcl[clean] = Boolean(matched.exclude_from_timelapse);
      }
      this.updateEditingEntry({
        snapshotPaths: [...cur, clean],
        mediaTimelapseExclusions: nextExcl,
      });
    }
  }

  toggleEditMediaTimelapse(filePath: string): void {
    if (!this.editingEntry) return;
    const prev = Boolean(this.editingEntry.mediaTimelapseExclusions[filePath]);
    this.updateEditingEntry({
      mediaTimelapseExclusions: {
        ...this.editingEntry.mediaTimelapseExclusions,
        [filePath]: !prev,
      },
    });
  }

  cancelEditEntry(restoreFocus = false): void {
    const prevId = this.editingEntry?.entryId;
    this.editingEntry = null;
    this._host.requestUpdate();
    if (restoreFocus && prevId) {
      const esc = _escapeAttr(prevId);
      this._focusSelectorAfterUpdate(
        `[data-entry-menu-toggle="${esc}"], [data-edit-entry="${esc}"]`,
      );
    }
  }

  toggleConfirmDeleteEntry(entryId: string): void {
    this.editingEntry = null;
    const esc = _escapeAttr(entryId);
    this._deleteConfirm.open(entryId, {
      open: `[data-confirm-entry-cancel="${esc}"]`,
      returnPrimary: `[data-entry-menu-toggle="${esc}"]`,
      returnFallback: "#jr-run-select",
    });
  }

  cancelConfirmDeleteEntry(): void {
    if (this._deleteConfirm.pending !== null) {
      this._deleteConfirm.cancel();
    }
  }

  async saveRunMetadata(ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const draft = this.runDraft;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !draft || this.savingRun) return;

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.savingRun = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      const targetRunId = run.status === "completed" ? run.run_id : "current";
      await saveRunMetadataService(hass, entityId, targetRunId, draft);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.run_updated, { host: this._host, kind: "success" });
      this.editRunOpen = false;
      this.runDraft = null;
      this._host.requestUpdate();
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      this._options.setFeedback(`${L.save_error} ${msg}`, "is-error");
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.savingRun = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async submitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const text = this.noteText.trim();
    const body = this.bodyText.trim();
    const L = this._options.getLabels();
    const finalTags = this.customTagInput.trim()
      ? addTagsToList(this.tags, this.customTagInput, payload?.preset_tags)
      : this.tags;
    const tri = this.showTrichomes
      ? parseOptionalTrichomeDraft(this.trichomeClear, this.trichomeCloudy, this.trichomeAmber)
      : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
    const hasMedia = this.photoMode !== "none" || this.selectedSnapshotPaths.length > 0;
    const hasContent = Boolean(
      text || body || hasMedia || tri.provided || finalTags.includes("phase_change"),
    );
    if (!hass || !entityId || !run || !hasContent || !tri.valid || this.submitting) return;

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.submitting = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      const { snapshotStatus: snapStatus, isoTimestamp: isoTs } = await addJournalEntryService(
        hass,
        entityId,
        {
          runId: run.run_id,
          isArchivedRun: run.status === "completed",
          text,
          body,
          tags: finalTags,
          noteTimestamp: this.noteTimestamp,
          photoMode: this.photoMode,
          snapshotPaths: this.selectedSnapshotPaths,
          trichomeReading: tri.provided
            ? { clear: tri.clear, cloudy: tri.cloudy, amber: tri.amber }
            : null,
        },
      );

      if (!this._host.isConnected) return;
      const stillActiveRun = this._options.isActiveMutationTarget(run.selector, actionGen);
      if (stillActiveRun) {
        this.tags = ["note"];
        this.moreTagsOpen = false;
        this.noteText = "";
        this.bodyText = "";
        this.showBody = false;
        this.customTagInput = "";
        this.noteTimestamp = "";
        this.trichomeClear = "";
        this.trichomeCloudy = "";
        this.trichomeAmber = "";
        this.showTrichomes = false;
        this.backdateOpen = false;
        this.photoMode = "none";
        this.selectedSnapshotPaths = [];
        this.photoPickerOpen = false;
        this.photoPickerVisibleCount = PHOTO_PICKER_PAGE_SIZE;
        this.composerOpen = false;
        this._host.requestUpdate();
      }

      if (snapStatus === "dark_period_flowering_guard") {
        const warnMsg = L.saved_photo_blocked_flower;
        if (stillActiveRun) {
          this._options.setFeedback(warnMsg, "is-warn");
          showToast(warnMsg, { host: this._host, kind: "warning", durationMs: 5500 });
        }
      } else if (snapStatus === "dark_period_guard") {
        const warnMsg = L.saved_photo_blocked_dark;
        if (stillActiveRun) {
          this._options.setFeedback(warnMsg, "is-warn");
          showToast(warnMsg, { host: this._host, kind: "warning", durationMs: 5500 });
        }
      } else if (stillActiveRun) {
        if (snapStatus === "captured") {
          showToast(L.saved_with_photo, { host: this._host, kind: "success" });
        } else if (snapStatus === "skipped_backdated" || isoTs) {
          showToast(L.saved_backdated, { host: this._host, kind: "success" });
        } else {
          showToast(L.saved_ok, { host: this._host, kind: "success" });
        }
      }

      if (stillActiveRun) {
        await this._options.reloadRun(run.selector);
      }
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      this._options.setFeedback(`${L.save_error} ${msg}`, "is-error");
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.submitting = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async saveEntryEdit(ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const rawDraft = this.editingEntry;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !rawDraft || this.submitting || this.updatingEntry) return;
    const draft: EntryEditDraft = rawDraft.customTagInput.trim()
      ? {
          ...rawDraft,
          tags: addTagsToList(rawDraft.tags, rawDraft.customTagInput, payload?.preset_tags),
          customTagInput: "",
        }
      : rawDraft;
    const trimmed = draft.text.trim();
    const showTrichomes = draft.showTrichomes || draft.hadTrichomeReading;
    const tri = parseOptionalTrichomeDraft(
      draft.trichomeClear,
      draft.trichomeCloudy,
      draft.trichomeAmber,
    );
    const hasContent = Boolean(
      trimmed ||
        draft.body.trim() ||
        draft.snapshotPaths.length > 0 ||
        (showTrichomes && tri.provided) ||
        draft.tags.includes("phase_change"),
    );
    if (!hasContent || (showTrichomes && !tri.valid)) return;

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.submitting = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      await updateJournalEntryService(hass, entityId, run.run_id, draft, trimmed);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.entry_updated, { host: this._host, kind: "success" });
      this.editingEntry = null;
      this._host.requestUpdate();
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      this._options.setFeedback(`${L.save_error} ${msg}`, "is-error");
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.submitting = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async deleteEntry(entryId: string, toastMessage?: string): Promise<boolean> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || this.submitting || this.updatingEntry) return false;

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.submitting = true;
    this._options.setFeedback("", "");
    this._options.setLightboxActionError?.("");
    this._host.requestUpdate();
    try {
      await deleteJournalEntryService(hass, entityId, run.run_id, entryId);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return false;
      showToast(toastMessage ?? L.entry_deleted, { host: this._host, kind: "success" });
      this._deleteConfirm.close(false);
      if (this.editingEntry?.entryId === entryId) {
        this.editingEntry = null;
      }
      this._host.requestUpdate();
      await this._options.reloadRun(run.selector);
      return true;
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return false;
      const msg = extractHaErrorMessage(err);
      const errText = `${L.delete_error} ${msg}`;
      if (this._options.isLightboxOpen?.() && this._options.setLightboxActionError) {
        this._options.setLightboxActionError(errText);
      } else {
        this._options.setFeedback(errText, "is-error");
      }
      return false;
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.submitting = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async patchEntry(
    entryId: string,
    patch: {
      text?: string;
      starred?: boolean;
      snapshotPaths?: readonly string[];
      mediaExcludeFromTimelapse?: Readonly<Record<string, boolean>>;
    },
    onSuccess?: () => void,
    toastMessage?: string,
  ): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !entryId || this.updatingEntry || this.submitting) {
      return;
    }

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.updatingEntry = true;
    this._options.setFeedback("", "");
    this._options.setLightboxActionError?.("");
    this._host.requestUpdate();
    try {
      await patchJournalEntryService(hass, entityId, run.run_id, entryId, patch);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(toastMessage ?? L.entry_updated, { host: this._host, kind: "success" });
      onSuccess?.();
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      const errText = `${L.save_error} ${msg}`;
      if (this._options.isLightboxOpen?.() && this._options.setLightboxActionError) {
        this._options.setLightboxActionError(errText);
      } else {
        this._options.setFeedback(errText, "is-error");
      }
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.updatingEntry = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  /** Remove one photo from an entry (or delete the whole entry if it had no other content). */
  async removeMediaFromEntry(entryId: string, filePath: string): Promise<void> {
    if (this.submitting || this.updatingEntry) return;
    const payload = this._options.getPayload();
    const timeline = payload?.timeline || [];
    const entry = timeline.find((item) => item.entry_id === entryId);
    const L = this._options.getLabels();
    const removalMode = classifyPhotoRemoval(timeline, entryId, filePath);
    const toastMessage = removalMode === "unlink_shared" ? L.snapshot_unlinked : L.snapshot_deleted;
    if (!entry) {
      if (await this.deleteEntry(entryId, toastMessage)) {
        this._options.onMediaRemoved(filePath);
      }
      return;
    }
    const remainingPaths = (entry.media || [])
      .map((m) => m.file_path)
      .filter((fp) => fp !== filePath);
    const hasOtherContent = Boolean(
      remainingPaths.length > 0 ||
        entry.text?.trim() ||
        entry.body?.trim() ||
        entry.trichome_reading ||
        entry.tags?.includes("phase_change"),
    );
    if (!hasOtherContent) {
      if (await this.deleteEntry(entryId, toastMessage)) {
        this._options.onMediaRemoved(filePath);
      }
      return;
    }
    await this.patchEntry(
      entryId,
      { snapshotPaths: remainingPaths },
      () => this._options.onMediaRemoved(filePath),
      toastMessage,
    );
  }

  async captureSnapshotNow(cameraEntityId?: string | null): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (
      !hass ||
      !entityId ||
      !run ||
      !payload?.can_capture_snapshot_now ||
      this.capturingSnapshot
    ) {
      return;
    }

    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this.capturingSnapshot = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      await captureSnapshotService(hass, entityId, cameraEntityId);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.snapshot_captured, { host: this._host, kind: "success" });
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      this._options.setFeedback(`${L.snapshot_capture_error} ${msg}`, "is-error");
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this.capturingSnapshot = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }
}
