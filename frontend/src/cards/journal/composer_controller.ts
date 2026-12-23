/**
 * Lit `ReactiveController` managing Grow Journal mutations and editor forms:
 * - Add-note composer (category, text, backdate timestamp, photo attach mode)
 * - Run-metadata editor drawer
 * - Inline entry edit and entry/snapshot delete confirmation states
 * - Immediate camera snapshot capture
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
  deleteSnapshotService,
  saveRunMetadataService,
  updateJournalEntryService,
  updateSnapshotService,
} from "./actions.ts";
import {
  type EntryEditDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  type PhotoAttachMode,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
} from "./formatters.ts";
import { isoToDatetimeLocal } from "./timeline.ts";

export const COMPOSER_PICKER_PAGE_SIZE = 24;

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
  onSnapshotDeleted: (filePath: string) => void;
}

type JournalDeleteConfirm = { kind: "entry"; id: string } | { kind: "snapshot"; filePath: string };

function _escapeAttr(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, "\\$&");
}

export class JournalComposerController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & HTMLElement;
  private readonly _options: JournalComposerOptions;
  private readonly _deleteConfirm: ConfirmActionController<JournalDeleteConfirm>;

  public composerOpen = false;
  public backdateOpen = false;
  public category = "note";
  public noteText = "";
  public noteTimestamp = "";
  public trichomeClear = "";
  public trichomeCloudy = "";
  public trichomeAmber = "";
  public photoMode: PhotoAttachMode = "none";
  public selectedSnapshotPaths: string[] = [];
  public photoPickerOpen = false;
  public photoPickerVisibleCount = COMPOSER_PICKER_PAGE_SIZE;

  public editRunOpen = false;
  public runDraft: RunMetadataDraft | null = null;
  public savingRun = false;

  public editingEntry: EntryEditDraft | null = null;
  public capturingSnapshot = false;
  public updatingSnapshot = false;
  public submitting = false;

  constructor(host: ReactiveControllerHost & HTMLElement, options: JournalComposerOptions) {
    this._host = host;
    this._options = options;
    this._deleteConfirm = new ConfirmActionController<JournalDeleteConfirm>(host, {
      isEqual: (a, b) =>
        a.kind === b.kind &&
        (a.kind === "entry"
          ? a.id === (b as { kind: "entry"; id: string }).id
          : a.filePath === (b as { kind: "snapshot"; filePath: string }).filePath),
      restoreFocusOnToggle: true,
      requireConnected: false,
      isBusy: () => this.submitting,
    });
    host.addController(this);
  }

  hostConnected(): void {}

  hostDisconnected(): void {}

  get confirmDeleteEntryId(): string | null {
    const pending = this._deleteConfirm.pending;
    return pending?.kind === "entry" ? pending.id : null;
  }

  get confirmDeleteSnapshotPath(): string | null {
    const pending = this._deleteConfirm.pending;
    return pending?.kind === "snapshot" ? pending.filePath : null;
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
    this.composerOpen = false;
    this.backdateOpen = false;
    this.noteText = "";
    this.noteTimestamp = "";
    this.trichomeClear = "";
    this.trichomeCloudy = "";
    this.trichomeAmber = "";
    this.photoMode = "none";
    this.selectedSnapshotPaths = [];
    this.photoPickerOpen = false;
    this.photoPickerVisibleCount = COMPOSER_PICKER_PAGE_SIZE;
    this.editRunOpen = false;
    this.runDraft = null;
    this.editingEntry = null;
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
      !timeline.some(
        (item) => item.kind === "journal" && item.entry_id === this.editingEntry?.entryId,
      )
    ) {
      this.editingEntry = null;
      changed = true;
    }
    const validPaths = new Set(snapshots.map((snap) => snap.file_path));
    if (this.selectedSnapshotPaths.some((fp) => !validPaths.has(fp))) {
      this.selectedSnapshotPaths = this.selectedSnapshotPaths.filter((fp) => validPaths.has(fp));
      changed = true;
    }
    this._deleteConfirm.reconcile((pending) =>
      pending.kind === "entry"
        ? timeline.some((item) => item.kind === "journal" && item.entry_id === pending.id)
        : snapshots.some((snap) => snap.file_path === pending.filePath) ||
          timeline.some((item) => item.file_path === pending.filePath),
    );
    if (changed) this._host.requestUpdate();
  }

  toggleComposer(run: JournalRunSummary): void {
    this.composerOpen = !this.composerOpen;
    if (this.composerOpen) {
      this.editRunOpen = false;
      this._options.onPanelOpen();
      this.backdateOpen = false;
      this.photoPickerOpen = false;
      this.photoPickerVisibleCount = COMPOSER_PICKER_PAGE_SIZE;
      this.noteTimestamp =
        run.status === "completed" ? isoToDatetimeLocal(run.finished_at || run.started_at) : "";
      if (run.status === "completed") {
        this.photoMode = "none";
      }
      this._focusSelectorAfterUpdate("#jr-note-input", () => this.composerOpen);
    }
    this._host.requestUpdate();
  }

  openComposerForSnapshot(
    run: JournalRunSummary,
    filePath: string,
    capturedAt?: string | null,
  ): void {
    const clean = filePath.trim();
    if (!clean) return;
    this.composerOpen = true;
    this.editRunOpen = false;
    this._options.onPanelOpen();
    this.backdateOpen = false;
    this.photoPickerOpen = false;
    this.photoMode = "none";
    if (!this.selectedSnapshotPaths.includes(clean)) {
      this.selectedSnapshotPaths = [clean, ...this.selectedSnapshotPaths].slice(
        0,
        MAX_JOURNAL_SNAPSHOT_PATHS,
      );
    }
    this.noteTimestamp =
      run.status === "completed"
        ? isoToDatetimeLocal(capturedAt || run.finished_at || run.started_at)
        : "";
    this._host.requestUpdate();
    void this._host.updateComplete.then(() => {
      if (!this._host.isConnected || !this.composerOpen) return;
      const input = this._host.shadowRoot?.getElementById("jr-note-input");
      if (input && typeof input.focus === "function") {
        input.focus();
      }
    });
  }

  togglePhotoPicker(): void {
    this.photoPickerOpen = !this.photoPickerOpen;
    if (this.photoPickerOpen) {
      this.photoPickerVisibleCount = COMPOSER_PICKER_PAGE_SIZE;
    }
    this._host.requestUpdate();
  }

  loadMorePickerPhotos(): void {
    this.photoPickerVisibleCount += COMPOSER_PICKER_PAGE_SIZE;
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

  setCategory(value: string): void {
    this.category = value;
    if (
      value === "trichome_check" &&
      !this.trichomeClear &&
      !this.trichomeCloudy &&
      !this.trichomeAmber
    ) {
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
    this.editingEntry = {
      entryId,
      category: item.category || "note",
      text: item.text || "",
      timestampLocal: isoToDatetimeLocal(item.timestamp_utc),
      trichomeClear: item.trichome_reading != null ? String(item.trichome_reading.clear_pct) : "",
      trichomeCloudy: item.trichome_reading != null ? String(item.trichome_reading.cloudy_pct) : "",
      trichomeAmber: item.trichome_reading != null ? String(item.trichome_reading.amber_pct) : "",
      hadTrichomeReading: item.trichome_reading != null,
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

  cancelEditEntry(restoreFocus = false): void {
    const prevId = this.editingEntry?.entryId;
    this.editingEntry = null;
    this._host.requestUpdate();
    if (restoreFocus && prevId) {
      this._focusSelectorAfterUpdate(`[data-edit-entry="${_escapeAttr(prevId)}"]`);
    }
  }

  toggleConfirmDeleteEntry(entryId: string): void {
    this.editingEntry = null;
    const esc = _escapeAttr(entryId);
    this._deleteConfirm.open(
      { kind: "entry", id: entryId },
      {
        open: `[data-confirm-entry-cancel="${esc}"]`,
        returnPrimary: `[data-delete-entry="${esc}"]`,
        returnFallback: "#jr-run-select",
      },
    );
  }

  cancelConfirmDeleteEntry(): void {
    if (this._deleteConfirm.pending?.kind === "entry") {
      this._deleteConfirm.cancel();
    }
  }

  toggleConfirmDeleteSnapshot(filePath: string): void {
    const esc = _escapeAttr(filePath);
    this._deleteConfirm.open(
      { kind: "snapshot", filePath },
      {
        open: `[data-confirm-snapshot-cancel="${esc}"]`,
        returnPrimary: `[data-delete-snapshot="${esc}"]`,
        returnFallback: "#jr-run-select",
      },
    );
  }

  cancelConfirmDeleteSnapshot(): void {
    if (this._deleteConfirm.pending?.kind === "snapshot") {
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
    this.savingRun = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      await saveRunMetadataService(hass, entityId, run.run_id, draft);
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
      this.savingRun = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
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
    const L = this._options.getLabels();
    const tri =
      this.category === "trichome_check"
        ? parseOptionalTrichomeDraft(this.trichomeClear, this.trichomeCloudy, this.trichomeAmber)
        : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
    if (!hass || !entityId || !run || !text || !tri.valid || this.submitting) return;

    const actionGen = this._options.getActionGen?.();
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
          category: this.category,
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
        this.noteText = "";
        this.noteTimestamp = "";
        this.trichomeClear = "";
        this.trichomeCloudy = "";
        this.trichomeAmber = "";
        this.backdateOpen = false;
        this.photoMode = "none";
        this.selectedSnapshotPaths = [];
        this.photoPickerOpen = false;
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
      this.submitting = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
  }

  async saveEntryEdit(ev: Event): Promise<void> {
    ev.preventDefault();
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const draft = this.editingEntry;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !draft || this.submitting) return;
    const trimmed = draft.text.trim();
    const showTrichomes = draft.category === "trichome_check" || draft.hadTrichomeReading;
    const tri = parseOptionalTrichomeDraft(
      draft.trichomeClear,
      draft.trichomeCloudy,
      draft.trichomeAmber,
    );
    if (!trimmed || (showTrichomes && !tri.valid)) return;

    const actionGen = this._options.getActionGen?.();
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
      this.submitting = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
  }

  async deleteEntry(entryId: string): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || this.submitting) return;

    const actionGen = this._options.getActionGen?.();
    this.submitting = true;
    this._options.setFeedback("", "");
    this._host.requestUpdate();
    try {
      await deleteJournalEntryService(hass, entityId, run.run_id, entryId);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.entry_deleted, { host: this._host, kind: "success" });
      this._deleteConfirm.close(false);
      if (this.editingEntry?.entryId === entryId) {
        this.editingEntry = null;
      }
      this._host.requestUpdate();
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      this._options.setFeedback(`${L.delete_error} ${msg}`, "is-error");
    } finally {
      this.submitting = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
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
      this.capturingSnapshot = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
  }

  async updateSnapshot(
    filePath: string,
    patch: { note?: string; starred?: boolean; excludeFromTimelapse?: boolean },
    onSuccess?: () => void,
  ): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !filePath || this.updatingSnapshot || this.submitting) {
      return;
    }

    const actionGen = this._options.getActionGen?.();
    this.updatingSnapshot = true;
    this._options.setFeedback("", "");
    this._options.setLightboxActionError?.("");
    this._host.requestUpdate();
    try {
      await updateSnapshotService(hass, entityId, run.run_id, filePath, patch);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.snapshot_updated, { host: this._host, kind: "success" });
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
      this.updatingSnapshot = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
  }

  async deleteSnapshot(filePath: string): Promise<void> {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    const L = this._options.getLabels();
    if (!hass || !entityId || !run || !filePath || this.submitting) return;

    const actionGen = this._options.getActionGen?.();
    this.submitting = true;
    this._options.setFeedback("", "");
    this._options.setLightboxActionError?.("");
    this._host.requestUpdate();
    try {
      await deleteSnapshotService(hass, entityId, run.run_id, filePath);
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      showToast(L.snapshot_deleted, { host: this._host, kind: "success" });
      this._deleteConfirm.close(false);
      this._options.onSnapshotDeleted(filePath);
      this._host.requestUpdate();
      await this._options.reloadRun(run.selector);
    } catch (err) {
      if (!this._options.isActiveMutationTarget(run.selector, actionGen)) return;
      const msg = extractHaErrorMessage(err);
      const errText = `${L.delete_error} ${msg}`;
      if (this._options.isLightboxOpen?.() && this._options.setLightboxActionError) {
        this._options.setLightboxActionError(errText);
      } else {
        this._options.setFeedback(errText, "is-error");
      }
    } finally {
      this.submitting = false;
      if (this._host.isConnected) {
        this._host.requestUpdate();
      }
    }
  }
}
