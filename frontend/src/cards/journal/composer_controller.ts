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
import { escapeAttrValue, focusAfterUpdate } from "../shared.ts";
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
  createDefaultComposerDraft,
  type EntryEditDraft,
  entryDraftHasContent,
  type JournalEntryDraft,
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
  getLang?: () => string;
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

type MutationBusyFlag = "savingRun" | "submitting" | "updatingEntry" | "capturingSnapshot";

export class JournalComposerController implements ReactiveController {
  private readonly _host: ReactiveControllerHost & HTMLElement;
  private readonly _options: JournalComposerOptions;
  private readonly _deleteConfirm: ConfirmActionController<string>;
  private _resetGen = 0;

  public composerOpen = false;
  public backdateOpen = false;
  public photoMode: PhotoAttachMode = "none";
  public composerDraft: JournalEntryDraft = createDefaultComposerDraft();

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

  closePanels(restoreFocusSelector?: string): void {
    if (!this.composerOpen && !this.editRunOpen) return;
    this.composerOpen = false;
    this.editRunOpen = false;
    this._host.requestUpdate();
    if (restoreFocusSelector) {
      focusAfterUpdate(this._host, restoreFocusSelector);
    }
  }

  reset(): void {
    this._resetGen += 1;
    this.composerOpen = false;
    this.backdateOpen = false;
    this.photoMode = "none";
    this.composerDraft = createDefaultComposerDraft();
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
    if (!payload.can_capture_snapshot_now && this.photoMode === "capture") {
      this.photoMode = "none";
      this._host.requestUpdate();
    }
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
    if (this.composerDraft.snapshotPaths.some((fp) => !validPaths.has(fp))) {
      this.composerDraft = {
        ...this.composerDraft,
        snapshotPaths: this.composerDraft.snapshotPaths.filter((fp) => validPaths.has(fp)),
      };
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
      this.composerDraft = {
        ...this.composerDraft,
        showMoreTags: false,
        photoPickerOpen: false,
        photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
        timestampLocal:
          run.status === "completed" ? isoToDatetimeLocal(run.finished_at || run.started_at) : "",
      };
      if (run.status === "completed") {
        this.photoMode = "none";
      }
      focusAfterUpdate(this._host, "#jr-note-input", () => this.composerOpen);
    }
    this._host.requestUpdate();
  }

  updateComposerDraft(patch: Partial<JournalEntryDraft>): void {
    this.composerDraft = { ...this.composerDraft, ...patch };
    this._host.requestUpdate();
  }

  toggleComposerPhotoPicker(): void {
    const nextOpen = !this.composerDraft.photoPickerOpen;
    this.updateComposerDraft({
      photoPickerOpen: nextOpen,
      photoPickerVisibleCount: nextOpen
        ? PHOTO_PICKER_PAGE_SIZE
        : this.composerDraft.photoPickerVisibleCount,
    });
  }

  toggleComposerTrichomes(): void {
    const nextShow = !this.composerDraft.showTrichomes;
    const patch: Partial<JournalEntryDraft> = { showTrichomes: nextShow };
    if (
      nextShow &&
      !this.composerDraft.trichomeClear &&
      !this.composerDraft.trichomeCloudy &&
      !this.composerDraft.trichomeAmber
    ) {
      patch.trichomeClear = "10";
      patch.trichomeCloudy = "75";
      patch.trichomeAmber = "15";
    }
    this.updateComposerDraft(patch);
  }

  setComposerTimestamp(value: string): void {
    this.composerDraft = { ...this.composerDraft, timestampLocal: value };
    if (value.trim()) {
      this.photoMode = "none";
    }
    this._host.requestUpdate();
  }

  toggleBackdate(clearTimestampOnClose: boolean): void {
    this.backdateOpen = !this.backdateOpen;
    if (!this.backdateOpen && clearTimestampOnClose) {
      this.composerDraft = { ...this.composerDraft, timestampLocal: "" };
    }
    this._host.requestUpdate();
  }

  setPhotoMode(mode: PhotoAttachMode): void {
    this.photoMode = mode;
    if (mode !== "none") {
      this.composerDraft = {
        ...this.composerDraft,
        snapshotPaths: [],
        photoPickerOpen: false,
      };
    }
    this._host.requestUpdate();
  }

  toggleDraftTag(target: "composer" | "edit", tagId: string): void {
    const draft = target === "composer" ? this.composerDraft : this.editingEntry;
    if (!draft) return;
    const wasSelected = draft.tags.some((t) => t.toLowerCase() === tagId.toLowerCase());
    const patch: Partial<JournalEntryDraft> = { tags: toggleTagInList(draft.tags, tagId) };
    if (!wasSelected && tagId === "trichome_check") {
      patch.showTrichomes = true;
      if (
        target === "composer" &&
        !draft.trichomeClear &&
        !draft.trichomeCloudy &&
        !draft.trichomeAmber
      ) {
        patch.trichomeClear = "10";
        patch.trichomeCloudy = "75";
        patch.trichomeAmber = "15";
      }
    }
    if (target === "composer") {
      this.updateComposerDraft(patch);
    } else {
      this.updateEditingEntry(patch);
    }
  }

  commitDraftCustomTag(target: "composer" | "edit"): void {
    const draft = target === "composer" ? this.composerDraft : this.editingEntry;
    if (!draft) return;
    const raw = draft.customTagInput.trim();
    if (!raw) return;
    const patch: Partial<JournalEntryDraft> = {
      tags: addTagsToList(draft.tags, raw, this._options.getPayload()?.preset_tags),
      customTagInput: "",
    };
    if (target === "composer") {
      this.updateComposerDraft(patch);
    } else {
      this.updateEditingEntry(patch);
    }
  }

  toggleDraftPhoto(target: "composer" | "edit", filePath: string): void {
    const clean = filePath.trim();
    if (!clean) return;
    if (target === "composer") {
      const cur = this.composerDraft.snapshotPaths;
      if (cur.includes(clean)) {
        this.updateComposerDraft({ snapshotPaths: cur.filter((fp) => fp !== clean) });
      } else if (cur.length < MAX_JOURNAL_SNAPSHOT_PATHS) {
        this.photoMode = "none";
        this.updateComposerDraft({ snapshotPaths: [...cur, clean] });
      }
      return;
    }
    if (!this.editingEntry) return;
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
      focusAfterUpdate(this._host, "#jr-meta-name", () => this.editRunOpen);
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
      focusAfterUpdate(this._host, '[data-toggle-edit-run="true"]');
    }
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
    const esc = escapeAttrValue(entryId);
    focusAfterUpdate(
      this._host,
      `[data-edit-text="${esc}"]`,
      () => this.editingEntry?.entryId === entryId,
    );
  }

  updateEditingEntry(patch: Partial<EntryEditDraft>): void {
    if (!this.editingEntry) return;
    this.editingEntry = { ...this.editingEntry, ...patch };
    this._host.requestUpdate();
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
      const esc = escapeAttrValue(prevId);
      focusAfterUpdate(this._host, `[data-entry-menu-toggle="${esc}"], [data-edit-entry="${esc}"]`);
    }
  }

  toggleConfirmDeleteEntry(entryId: string): void {
    this.editingEntry = null;
    const esc = escapeAttrValue(entryId);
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

  private _resolveContext(): {
    hass: HomeAssistant;
    payload: JournalPayload;
    run: JournalRunSummary;
    entityId: string;
    L: Readonly<Record<JournalCardI18nKey, string>>;
  } | null {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload?.selected_run;
    const entityId = payload?.status_entity_id || this._options.getFallbackEntity();
    if (!hass || !payload || !run || !entityId) return null;
    return { hass, payload, run, entityId, L: this._options.getLabels() };
  }

  private async _runMutation<T = void>(opts: {
    busyFlag: MutationBusyFlag;
    runSelector: string;
    errorPrefix: string;
    routeErrorToLightbox?: boolean;
    execute: () => Promise<T>;
    onSuccess: (result: T) => void;
  }): Promise<boolean> {
    const actionGen = this._options.getActionGen?.();
    const resetGen = this._resetGen;
    this[opts.busyFlag] = true;
    this._options.setFeedback("", "");
    if (opts.routeErrorToLightbox) {
      this._options.setLightboxActionError?.("");
    }
    this._host.requestUpdate();
    try {
      const result = await opts.execute();
      if (!this._options.isActiveMutationTarget(opts.runSelector, actionGen)) return false;
      opts.onSuccess(result);
      await this._options.reloadRun(opts.runSelector);
      return true;
    } catch (err) {
      if (!this._options.isActiveMutationTarget(opts.runSelector, actionGen)) return false;
      const lang = this._options.getLang?.() ?? this._options.getHass()?.locale?.language;
      const errText = `${opts.errorPrefix} ${extractHaErrorMessage(err, undefined, lang)}`;
      if (
        opts.routeErrorToLightbox &&
        this._options.isLightboxOpen?.() &&
        this._options.setLightboxActionError
      ) {
        this._options.setLightboxActionError(errText);
      } else {
        this._options.setFeedback(errText, "is-error");
      }
      return false;
    } finally {
      if (this._isCurrentGen(actionGen, resetGen)) {
        this[opts.busyFlag] = false;
        if (this._host.isConnected) {
          this._host.requestUpdate();
        }
      }
    }
  }

  async saveRunMetadata(ev: Event): Promise<void> {
    ev.preventDefault();
    const ctx = this._resolveContext();
    const draft = this.runDraft;
    if (!ctx || !draft || this.savingRun) return;
    await this._runMutation({
      busyFlag: "savingRun",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.save_error,
      execute: () =>
        saveRunMetadataService(
          ctx.hass,
          ctx.entityId,
          ctx.run.status === "completed" ? ctx.run.run_id : "current",
          draft,
        ),
      onSuccess: () => {
        showToast(ctx.L.run_updated, { host: this._host, kind: "success" });
        this.editRunOpen = false;
        this.runDraft = null;
        this._host.requestUpdate();
      },
    });
  }

  async submitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const ctx = this._resolveContext();
    if (!ctx || this.submitting) return;
    const d = this.composerDraft;
    const text = d.text.trim();
    const body = d.body.trim();
    const finalTags = d.customTagInput.trim()
      ? addTagsToList(d.tags, d.customTagInput, ctx.payload.preset_tags)
      : d.tags;
    const tri = d.showTrichomes
      ? parseOptionalTrichomeDraft(d.trichomeClear, d.trichomeCloudy, d.trichomeAmber)
      : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
    const hasContent = entryDraftHasContent({
      text,
      body,
      snapshotCount: d.snapshotPaths.length,
      attachLivePhoto: this.photoMode !== "none",
      trichomesProvided: tri.provided,
      tags: finalTags,
    });
    if (!hasContent || !tri.valid) return;

    await this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.save_error,
      execute: () =>
        addJournalEntryService(ctx.hass, ctx.entityId, {
          runId: ctx.run.run_id,
          isArchivedRun: ctx.run.status === "completed",
          text,
          body,
          tags: finalTags,
          noteTimestamp: d.timestampLocal,
          photoMode: this.photoMode,
          snapshotPaths: d.snapshotPaths,
          trichomeReading: tri.provided
            ? { clear: tri.clear, cloudy: tri.cloudy, amber: tri.amber }
            : null,
        }),
      onSuccess: ({ snapshotStatus: snapStatus, isoTimestamp: isoTs }) => {
        this.composerDraft = createDefaultComposerDraft();
        this.backdateOpen = false;
        this.photoMode = "none";
        this.composerOpen = false;
        this._host.requestUpdate();

        if (snapStatus === "dark_period_flowering_guard" || snapStatus === "dark_period_guard") {
          const warnMsg =
            snapStatus === "dark_period_flowering_guard"
              ? ctx.L.saved_photo_blocked_flower
              : ctx.L.saved_photo_blocked_dark;
          this._options.setFeedback(warnMsg, "is-warn");
          showToast(warnMsg, { host: this._host, kind: "warning", durationMs: 5500 });
        } else if (snapStatus === "captured") {
          showToast(ctx.L.saved_with_photo, { host: this._host, kind: "success" });
        } else if (snapStatus === "skipped_backdated" || isoTs) {
          showToast(ctx.L.saved_backdated, { host: this._host, kind: "success" });
        } else {
          showToast(ctx.L.saved_ok, { host: this._host, kind: "success" });
        }
      },
    });
  }

  async saveEntryEdit(ev: Event): Promise<void> {
    ev.preventDefault();
    const ctx = this._resolveContext();
    const rawDraft = this.editingEntry;
    if (!ctx || !rawDraft || this.submitting || this.updatingEntry) return;
    const draft: EntryEditDraft = rawDraft.customTagInput.trim()
      ? {
          ...rawDraft,
          tags: addTagsToList(rawDraft.tags, rawDraft.customTagInput, ctx.payload.preset_tags),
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
    const hasContent = entryDraftHasContent({
      text: trimmed,
      body: draft.body,
      snapshotCount: draft.snapshotPaths.length,
      trichomesProvided: showTrichomes && tri.provided,
      tags: draft.tags,
    });
    if (!hasContent || (showTrichomes && !tri.valid)) return;

    await this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.save_error,
      execute: () =>
        updateJournalEntryService(ctx.hass, ctx.entityId, ctx.run.run_id, draft, trimmed),
      onSuccess: () => {
        showToast(ctx.L.entry_updated, { host: this._host, kind: "success" });
        this.editingEntry = null;
        this._host.requestUpdate();
      },
    });
  }

  async deleteEntry(entryId: string, toastMessage?: string): Promise<boolean> {
    const ctx = this._resolveContext();
    if (!ctx || this.submitting || this.updatingEntry) return false;
    return this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.delete_error,
      routeErrorToLightbox: true,
      execute: () => deleteJournalEntryService(ctx.hass, ctx.entityId, ctx.run.run_id, entryId),
      onSuccess: () => {
        showToast(toastMessage ?? ctx.L.entry_deleted, { host: this._host, kind: "success" });
        this._deleteConfirm.close(false);
        if (this.editingEntry?.entryId === entryId) {
          this.editingEntry = null;
        }
        this._host.requestUpdate();
      },
    });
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
    const ctx = this._resolveContext();
    if (!ctx || !entryId || this.updatingEntry || this.submitting) return;
    await this._runMutation({
      busyFlag: "updatingEntry",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.save_error,
      routeErrorToLightbox: true,
      execute: () =>
        patchJournalEntryService(ctx.hass, ctx.entityId, ctx.run.run_id, entryId, patch),
      onSuccess: () => {
        showToast(toastMessage ?? ctx.L.entry_updated, { host: this._host, kind: "success" });
        onSuccess?.();
      },
    });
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
    const remainingPaths = (entry?.media || [])
      .map((m) => m.file_path)
      .filter((fp) => fp !== filePath);
    const hasOtherContent = Boolean(
      entry &&
        entryDraftHasContent({
          text: entry.text,
          body: entry.body,
          snapshotCount: remainingPaths.length,
          trichomesProvided: Boolean(entry.trichome_reading),
          tags: entry.tags,
        }),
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
    const ctx = this._resolveContext();
    if (!ctx?.payload.can_capture_snapshot_now || this.capturingSnapshot) return;
    await this._runMutation({
      busyFlag: "capturingSnapshot",
      runSelector: ctx.run.selector,
      errorPrefix: ctx.L.snapshot_capture_error,
      execute: () => captureSnapshotService(ctx.hass, ctx.entityId, cameraEntityId),
      onSuccess: () => {
        showToast(ctx.L.snapshot_captured, { host: this._host, kind: "success" });
      },
    });
  }
}
