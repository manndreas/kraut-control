/**
 * Lit `ReactiveController` managing unified Grow Journal mutations and editor forms:
 * - Add-entry composer (tags, optional title, Markdown content, trichomes, backdate timestamp, photo attach)
 * - Run-metadata editor drawer
 * - Unified inline entry edit (every field on every entry) & delete confirmation states
 * - 1-click Star toggle, Lightbox quick-edit/remove, and immediate camera snapshot capture
 */

import type { ReactiveController } from "lit";

import { ConfirmActionController } from "../../controllers/confirm_action.ts";
import { extractHaErrorMessage } from "../../errors.ts";
import type { JournalCardLabels } from "../../generated/i18n/journal_card.ts";
import { showToast } from "../../toast.ts";
import type {
  HomeAssistant,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTagMeta,
  JournalTimelineItem,
} from "../../types.ts";
import { escapeAttrValue, type FocusHost, focusAfterUpdate, resolveCardLang } from "../shared.ts";
import {
  addJournalEntryService,
  captureSnapshotService,
  deleteJournalEntryService,
  type JournalEntryPatch,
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
  hasCuttingsTag,
  type JournalEntryDraft,
  MAX_JOURNAL_SNAPSHOT_PATHS,
  MAX_JOURNAL_TAGS,
  normalizeTagInput,
  PHOTO_PICKER_PAGE_SIZE,
  type PhotoAttachMode,
  parseOptionalCuttingsCount,
  parseOptionalTrichomeDraft,
  type RunMetadataDraft,
  TAG_COLORS,
  toggleTagInList,
} from "./formatters.ts";
import { isoToDatetimeLocal } from "./timeline.ts";

export type JournalComposerHost = FocusHost & EventTarget;

export interface JournalComposerOptions {
  getHass: () => HomeAssistant | null;
  getPayload: () => JournalPayload | null;
  getFallbackEntity: () => string | undefined;
  getLang?: () => string;
  getLabels: () => JournalCardLabels;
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

const _BUSY_FLAGS: readonly MutationBusyFlag[] = [
  "savingRun",
  "submitting",
  "updatingEntry",
  "capturingSnapshot",
];

function _trimStr(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function _formatOptionalNumberInput(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function _normalizeSnapshotPath(raw: unknown): string | null {
  const trimmed = _trimStr(raw);
  if (!trimmed) return null;
  const clean = trimmed.replace(/^\/+/, "");
  // Match actions.ts / backend media path validation: reject slash-only, NUL, backslash, and ".." traversal.
  if (!clean || clean.includes("\0") || clean.includes("\\") || clean.split("/").includes("..")) {
    return null;
  }
  return clean;
}

function _sanitizeSnapshotPaths(paths: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of paths) {
    const clean = _normalizeSnapshotPath(raw);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_JOURNAL_SNAPSHOT_PATHS) break;
  }
  return result;
}

function _sanitizeTags(tags: readonly string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const clean = normalizeTagInput(raw);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.push(Object.hasOwn(TAG_COLORS, lower) ? lower : clean);
    if (result.length >= MAX_JOURNAL_TAGS) break;
  }
  return result;
}

function _mergeAndSanitizeTags(
  tags: readonly string[],
  customTagInput: string,
  presetTags?: readonly JournalTagMeta[],
): string[] {
  const baseTags = _sanitizeTags(tags);
  const rawCustom = _trimStr(customTagInput);
  if (!rawCustom) return baseTags;
  return _sanitizeTags(addTagsToList(baseTags, rawCustom, presetTags));
}

function _hasTrichomeCheckTag(tags: readonly string[] | null | undefined): boolean {
  return Boolean(tags?.some((tag) => normalizeTagInput(tag).toLowerCase() === "trichome_check"));
}

function _defaultTrichomeSplitPatch(draft: JournalEntryDraft): Partial<JournalEntryDraft> {
  if (
    _trimStr(draft.trichomeClear) ||
    _trimStr(draft.trichomeCloudy) ||
    _trimStr(draft.trichomeAmber)
  ) {
    return {};
  }
  return { trichomeClear: "10", trichomeCloudy: "75", trichomeAmber: "15" };
}

function _parseDraftTrichomes(draft: JournalEntryDraft, enabled: boolean) {
  return enabled
    ? parseOptionalTrichomeDraft(
        _trimStr(draft.trichomeClear),
        _trimStr(draft.trichomeCloudy),
        _trimStr(draft.trichomeAmber),
      )
    : { provided: false, valid: true, sum: 0, clear: 0, cloudy: 0, amber: 0 };
}

function _setOwnPlainProp<T>(target: Record<string, T>, key: string, value: T): void {
  // Use defineProperty so even a literal "__proto__" key creates an own data property safely.
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function _normalizeGeneticsType(raw: unknown): "photoperiod" | "autoflower" {
  return _trimStr(raw).toLowerCase() === "autoflower" ? "autoflower" : "photoperiod";
}

function _normalizeHarvestSlotPreference(raw: unknown): "any_time" | "end_of_dark_period" {
  return _trimStr(raw).toLowerCase() === "end_of_dark_period" ? "end_of_dark_period" : "any_time";
}

function _canCaptureLiveNow(payload: JournalPayload | null | undefined): boolean {
  // Fail closed during flowering dark-period light-leak guard even if payload flags drift.
  return Boolean(
    payload?.can_capture_snapshot_now &&
      !(payload.is_lights_on === false && payload.dark_period_light_leak_guard) &&
      payload.selected_run?.status === "active",
  );
}

function _resolveEntryRunId(run: JournalRunSummary): string | null {
  const cleanRunId = _trimStr(run.run_id);
  if (run.status === "completed") {
    // Backend routes blank or "current" run_id to the active run; reject it for archived mutations.
    return cleanRunId && cleanRunId.toLowerCase() !== "current" ? cleanRunId : null;
  }
  return cleanRunId;
}

function _hasEffectivePatch(patch: JournalEntryPatch): boolean {
  if (
    patch.title !== undefined ||
    patch.content !== undefined ||
    patch.starred !== undefined ||
    patch.snapshotPaths !== undefined
  ) {
    return true;
  }
  if (patch.mediaExcludeFromTimelapse !== undefined) {
    return Object.keys(patch.mediaExcludeFromTimelapse).some((key) => Boolean(_trimStr(key)));
  }
  return false;
}

export class JournalComposerController implements ReactiveController {
  private readonly _host: JournalComposerHost;
  private readonly _options: JournalComposerOptions;
  private readonly _deleteConfirm: ConfirmActionController<string>;
  private _focusSeq = 0;
  private _needsReconnectUpdate = false;
  private readonly _mutationSeq: Record<MutationBusyFlag, number> = {
    savingRun: 0,
    submitting: 0,
    updatingEntry: 0,
    capturingSnapshot: 0,
  };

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

  constructor(host: JournalComposerHost, options: JournalComposerOptions) {
    this._host = host;
    this._options = options;
    this._deleteConfirm = new ConfirmActionController<string>(host, {
      restoreFocusOnToggle: true,
      isBusy: () => this.submitting || this.updatingEntry,
    });
    host.addController(this);
  }

  private _bumpAllMutationSeqs(): void {
    for (const flag of _BUSY_FLAGS) {
      this._mutationSeq[flag] += 1;
    }
  }

  private _isCurrentActionGen(actionGen: number | undefined): boolean {
    const getActionGen = this._options.getActionGen;
    if (!getActionGen) return true;
    // Object.is handles NaN actionGen values consistently instead of failing self-equality.
    return Object.is(actionGen, getActionGen());
  }

  private _isActiveMutation(
    runSelector: string,
    busyFlag: MutationBusyFlag,
    seq: number,
    actionGen: number | undefined,
  ): boolean {
    if (!this._host.isConnected || seq !== this._mutationSeq[busyFlag]) return false;
    if (!this._isCurrentActionGen(actionGen)) return false;
    return this._options.isActiveMutationTarget(runSelector, actionGen);
  }

  private _trichomeExpansionPatch(
    target: "composer" | "edit",
    draft: JournalEntryDraft,
    nextTags: readonly string[],
  ): Partial<JournalEntryDraft> {
    if (_hasTrichomeCheckTag(draft.tags) || !_hasTrichomeCheckTag(nextTags)) {
      return {};
    }
    return {
      showTrichomes: true,
      ...(target === "composer" ? _defaultTrichomeSplitPatch(draft) : {}),
    };
  }

  hostConnected(): void {
    this._deleteConfirm.hostConnected();
    if (this._needsReconnectUpdate) {
      this._needsReconnectUpdate = false;
      this._host.requestUpdate();
    }
  }

  hostDisconnected(): void {
    // Invalidate in-flight mutations and queued focus restoration across DOM detachment.
    this._focusSeq += 1;
    this._bumpAllMutationSeqs();
    this._deleteConfirm.hostDisconnected();
    let clearedBusy = false;
    for (const flag of _BUSY_FLAGS) {
      if (this[flag]) {
        this[flag] = false;
        clearedBusy = true;
      }
    }
    if (clearedBusy) {
      this._needsReconnectUpdate = true;
    }
  }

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
    this.runDraft = null;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    const cleanSelector = _trimStr(restoreFocusSelector);
    if (cleanSelector) {
      focusAfterUpdate(
        this._host,
        cleanSelector,
        () => !this.composerOpen && !this.editRunOpen && focusSeq === this._focusSeq,
      );
    }
  }

  reset(): void {
    this._focusSeq += 1;
    this._needsReconnectUpdate = false;
    this._bumpAllMutationSeqs();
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
    if (this.photoMode === "capture" && !_canCaptureLiveNow(payload)) {
      this.photoMode = "none";
      this._host.requestUpdate();
    }
  }

  reconcile(
    snapshots: readonly JournalSnapshotItem[],
    timeline: readonly JournalTimelineItem[],
  ): void {
    let changed = false;
    const validSnapshotPaths = new Set<string>();
    for (const snap of snapshots) {
      const fp = _normalizeSnapshotPath(snap.file_path);
      if (fp) validSnapshotPaths.add(fp);
    }
    let matchedEditingItem: JournalTimelineItem | undefined;
    if (this.editingEntry) {
      const editingId = this.editingEntry.entryId;
      matchedEditingItem = timeline.find((item) => _trimStr(item.entry_id) === editingId);
      if (!matchedEditingItem) {
        this.editingEntry = null;
        this._focusSeq += 1;
        changed = true;
      }
    }
    if (this.composerDraft.snapshotPaths.some((fp) => !validSnapshotPaths.has(fp))) {
      this.composerDraft = {
        ...this.composerDraft,
        snapshotPaths: this.composerDraft.snapshotPaths.filter((fp) => validSnapshotPaths.has(fp)),
      };
      changed = true;
    }
    if (this.editingEntry && matchedEditingItem) {
      // Preserve paths still in run snapshots or still attached to this entry (e.g. uploads).
      const validEditPaths = new Set(validSnapshotPaths);
      for (const media of matchedEditingItem.media ?? []) {
        const fp = _normalizeSnapshotPath(media.file_path);
        if (fp) validEditPaths.add(fp);
      }
      if (this.editingEntry.snapshotPaths.some((fp) => !validEditPaths.has(fp))) {
        const nextExcl: Record<string, boolean> = {};
        for (const [key, val] of Object.entries(this.editingEntry.mediaTimelapseExclusions)) {
          if (validEditPaths.has(key)) {
            _setOwnPlainProp(nextExcl, key, Boolean(val));
          }
        }
        this.editingEntry = {
          ...this.editingEntry,
          snapshotPaths: this.editingEntry.snapshotPaths.filter((fp) => validEditPaths.has(fp)),
          mediaTimelapseExclusions: nextExcl,
        };
        changed = true;
      }
    }
    this._deleteConfirm.reconcile((entryId) =>
      timeline.some((item) => _trimStr(item.entry_id) === entryId),
    );
    if (this.runDraft?.sourceMotherMode === "linked") {
      const linkedId = _trimStr(this.runDraft.sourceMotherEntryId);
      const mothers = this._options.getPayload()?.available_mothers ?? [];
      const stillPresent =
        Boolean(linkedId) && mothers.some((m) => _trimStr(m.entry_id) === linkedId);
      if (!stillPresent) {
        const fallbackLabel = _trimStr(this.runDraft.sourceMotherLabel);
        this.runDraft = {
          ...this.runDraft,
          sourceMotherMode: fallbackLabel ? "custom" : "none",
          sourceMotherEntryId: "",
          sourceMotherRunId: "",
        };
        changed = true;
      }
    }
    if (changed) this._host.requestUpdate();
  }

  toggleComposer(run: JournalRunSummary): void {
    this.composerOpen = !this.composerOpen;
    const focusSeq = ++this._focusSeq;
    try {
      if (this.composerOpen) {
        this.editRunOpen = false;
        this.runDraft = null;
        this.backdateOpen = false;
        this.composerDraft = {
          ...this.composerDraft,
          showMoreTags: false,
          photoPickerOpen: false,
          photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
          timestampLocal:
            run.status === "completed" ? isoToDatetimeLocal(run.finished_at || run.started_at) : "",
        };
        if (run.status === "completed" || !_canCaptureLiveNow(this._options.getPayload())) {
          this.photoMode = "none";
        }
        this._options.onPanelOpen();
        focusAfterUpdate(
          this._host,
          "#jr-content-input",
          () => this.composerOpen && focusSeq === this._focusSeq,
        );
      }
    } finally {
      this._host.requestUpdate();
    }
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
    this.updateComposerDraft({
      showTrichomes: nextShow,
      ...(nextShow ? _defaultTrichomeSplitPatch(this.composerDraft) : {}),
    });
  }

  setComposerTimestamp(value: string): void {
    this.composerDraft = { ...this.composerDraft, timestampLocal: value };
    if (_trimStr(value)) {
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
    if (mode !== "none" && mode !== "capture") return;
    if (
      mode === "capture" &&
      (!_canCaptureLiveNow(this._options.getPayload()) ||
        Boolean(_trimStr(this.composerDraft.timestampLocal)))
    ) {
      if (this.photoMode !== "none") {
        this.photoMode = "none";
        this._host.requestUpdate();
      }
      return;
    }
    if (mode === "none" && this.photoMode === "none") return;
    this.photoMode = mode;
    if (mode === "capture") {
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
    const cleanTag = normalizeTagInput(tagId);
    if (!draft || !cleanTag) return;
    const nextTags = toggleTagInList(draft.tags, cleanTag);
    if (
      nextTags.length === draft.tags.length &&
      nextTags.every((tag, idx) => tag === draft.tags[idx])
    ) {
      return;
    }
    const patch: Partial<JournalEntryDraft> = {
      tags: nextTags,
      ...this._trichomeExpansionPatch(target, draft, nextTags),
    };
    if (target === "composer") {
      this.updateComposerDraft(patch);
    } else {
      this.updateEditingEntry(patch);
    }
  }

  commitDraftCustomTag(target: "composer" | "edit"): void {
    const draft = target === "composer" ? this.composerDraft : this.editingEntry;
    if (!draft) return;
    const raw = _trimStr(draft.customTagInput);
    if (!raw) return;
    const nextTags = addTagsToList(draft.tags, raw, this._options.getPayload()?.preset_tags);
    const patch: Partial<JournalEntryDraft> = {
      tags: nextTags,
      customTagInput: "",
      ...this._trichomeExpansionPatch(target, draft, nextTags),
    };
    if (target === "composer") {
      this.updateComposerDraft(patch);
    } else {
      this.updateEditingEntry(patch);
    }
  }

  toggleDraftPhoto(target: "composer" | "edit", filePath: string): void {
    const clean = _normalizeSnapshotPath(filePath);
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
      const matched = snaps.find((s) => _normalizeSnapshotPath(s.file_path) === clean);
      const nextExcl = { ...this.editingEntry.mediaTimelapseExclusions };
      if (matched && matched.source === "camera" && !Object.hasOwn(nextExcl, clean)) {
        _setOwnPlainProp(nextExcl, clean, Boolean(matched.exclude_from_timelapse));
      }
      this.updateEditingEntry({
        snapshotPaths: [...cur, clean],
        mediaTimelapseExclusions: nextExcl,
      });
    }
  }

  toggleEditRun(run: JournalRunSummary): void {
    this.editRunOpen = !this.editRunOpen;
    const focusSeq = ++this._focusSeq;
    try {
      if (this.editRunOpen) {
        this.composerOpen = false;
        const initialRunType = run.run_type === "mother" ? "mother" : "standard";
        const mothers = this._options.getPayload()?.available_mothers ?? [];
        const existingEntryId = _trimStr(run.source_mother_entry_id);
        const existingRunId = _trimStr(run.source_mother_run_id);
        const existingLabel = _trimStr(run.source_mother_label);
        const matchedMother = existingEntryId
          ? mothers.find((m) => _trimStr(m.entry_id) === existingEntryId)
          : undefined;
        const sourceMotherMode = matchedMother
          ? "linked"
          : existingLabel || existingEntryId
            ? "custom"
            : "none";
        this.runDraft = {
          runName: run.run_name || "",
          cultivar: run.cultivar || "",
          breeder: run.breeder || "",
          geneticsType: _normalizeGeneticsType(run.genetics_type),
          plantCount: _formatOptionalNumberInput(run.plant_count),
          substrateNote: run.substrate_note || "",
          dryYieldGrams: _formatOptionalNumberInput(run.dry_yield_grams),
          expectedHarvestDay: _formatOptionalNumberInput(run.expected_harvest_day),
          harvestSlotPreference: _normalizeHarvestSlotPreference(run.harvest_slot_preference),
          runType: initialRunType,
          initialRunType,
          sourceMotherMode,
          sourceMotherEntryId: matchedMother ? matchedMother.entry_id : "",
          sourceMotherRunId: matchedMother ? matchedMother.run_id : "",
          sourceMotherLabel: matchedMother ? matchedMother.label : existingLabel || existingEntryId,
          hadSourceMother: Boolean(existingEntryId || existingRunId || existingLabel),
        };
        this._options.onPanelOpen();
        focusAfterUpdate(
          this._host,
          "#jr-meta-name",
          () => this.editRunOpen && focusSeq === this._focusSeq,
        );
      } else {
        this.runDraft = null;
      }
    } finally {
      this._host.requestUpdate();
    }
  }

  updateRunDraft(patch: Partial<RunMetadataDraft>): void {
    if (!this.runDraft) return;
    this.runDraft = { ...this.runDraft, ...patch };
    this._host.requestUpdate();
  }

  cancelEditRun(restoreFocus = false): void {
    if (!this.editRunOpen && this.runDraft === null) return;
    this.editRunOpen = false;
    this.runDraft = null;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    if (restoreFocus) {
      focusAfterUpdate(
        this._host,
        '[data-toggle-edit-run="true"]',
        () => !this.editRunOpen && focusSeq === this._focusSeq,
      );
    }
  }

  startEditEntry(item: JournalTimelineItem): void {
    const entryId = _trimStr(item.entry_id);
    if (!entryId) return;
    this._deleteConfirm.close(false);
    const mediaExcl: Record<string, boolean> = {};
    const snapPaths: string[] = [];
    const seenPaths = new Set<string>();
    for (const m of item.media || []) {
      const fp = _normalizeSnapshotPath(m.file_path);
      if (!fp || seenPaths.has(fp)) continue;
      seenPaths.add(fp);
      snapPaths.push(fp);
      if (m.source === "camera") {
        _setOwnPlainProp(mediaExcl, fp, Boolean(m.exclude_from_timelapse));
      }
    }
    const timestampLocal = isoToDatetimeLocal(item.timestamp_utc);
    const hasTrichomeReading = item.trichome_reading != null;
    const hasCuttingsCount =
      typeof item.cuttings_count === "number" &&
      Number.isFinite(item.cuttings_count) &&
      item.cuttings_count > 0;
    this.editingEntry = {
      entryId,
      tags: [...(item.tags || [])],
      customTagInput: "",
      showMoreTags: false,
      title: item.title || "",
      content: item.content || "",
      timestampLocal,
      initialTimestampLocal: timestampLocal,
      trichomeClear: _formatOptionalNumberInput(item.trichome_reading?.clear_pct),
      trichomeCloudy: _formatOptionalNumberInput(item.trichome_reading?.cloudy_pct),
      trichomeAmber: _formatOptionalNumberInput(item.trichome_reading?.amber_pct),
      showTrichomes: hasTrichomeReading || _hasTrichomeCheckTag(item.tags),
      hadTrichomeReading: hasTrichomeReading,
      cuttingsCount: hasCuttingsCount ? String(Math.trunc(item.cuttings_count as number)) : "",
      hadCuttingsCount: hasCuttingsCount,
      snapshotPaths: snapPaths,
      mediaTimelapseExclusions: mediaExcl,
      photoPickerOpen: false,
      photoPickerVisibleCount: PHOTO_PICKER_PAGE_SIZE,
    };
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    const esc = escapeAttrValue(entryId);
    focusAfterUpdate(
      this._host,
      `[data-edit-content="${esc}"]`,
      () => this.editingEntry?.entryId === entryId && focusSeq === this._focusSeq,
    );
  }

  updateEditingEntry(patch: Partial<EntryEditDraft>): void {
    if (!this.editingEntry) return;
    this.editingEntry = { ...this.editingEntry, ...patch };
    this._host.requestUpdate();
  }

  toggleEditMediaTimelapse(filePath: string): void {
    const clean = _normalizeSnapshotPath(filePath);
    if (!this.editingEntry || !clean) return;
    const prev =
      Object.hasOwn(this.editingEntry.mediaTimelapseExclusions, clean) &&
      Boolean(this.editingEntry.mediaTimelapseExclusions[clean]);
    const nextExcl = { ...this.editingEntry.mediaTimelapseExclusions };
    _setOwnPlainProp(nextExcl, clean, !prev);
    this.updateEditingEntry({
      mediaTimelapseExclusions: nextExcl,
    });
  }

  cancelEditEntry(restoreFocus = false): void {
    const prevId = this.editingEntry?.entryId;
    if (!prevId) return;
    this.editingEntry = null;
    const focusSeq = ++this._focusSeq;
    this._host.requestUpdate();
    if (restoreFocus) {
      const esc = escapeAttrValue(prevId);
      focusAfterUpdate(
        this._host,
        `[data-entry-menu-toggle="${esc}"], [data-edit-entry="${esc}"]`,
        () => this.editingEntry === null && focusSeq === this._focusSeq,
      );
    }
  }

  toggleConfirmDeleteEntry(entryId: string): void {
    const cleanEntryId = _trimStr(entryId);
    if (!cleanEntryId) return;
    if (this.editingEntry) {
      this.editingEntry = null;
      this._focusSeq += 1;
    }
    const esc = escapeAttrValue(cleanEntryId);
    this._deleteConfirm.open(cleanEntryId, {
      open: `[data-confirm-entry-cancel="${esc}"]`,
      returnPrimary: `[data-entry-menu-toggle="${esc}"]`,
      returnFallback: "#jr-run-select",
    });
  }

  cancelConfirmDeleteEntry(): void {
    this._deleteConfirm.cancel();
  }

  private _resolveContext(): {
    hass: HomeAssistant;
    payload: JournalPayload;
    run: JournalRunSummary;
    runSelector: string;
    entityId: string;
    L: JournalCardLabels;
  } | null {
    const hass = this._options.getHass();
    const payload = this._options.getPayload();
    const run = payload && typeof payload === "object" ? payload.selected_run : null;
    if (!hass || !payload || !run || typeof run !== "object") return null;
    const entityId =
      _trimStr(payload.status_entity_id) || _trimStr(this._options.getFallbackEntity());
    if (!entityId) return null;
    const runSelector = _trimStr(run.selector) || _trimStr(run.run_id);
    return { hass, payload, run, runSelector, entityId, L: this._options.getLabels() };
  }

  private async _runMutation<T = void>(opts: {
    busyFlag: MutationBusyFlag;
    runSelector: string;
    errorPrefix: string;
    routeErrorToLightbox?: boolean;
    execute: () => Promise<T>;
    onSuccess: (result: T) => void;
  }): Promise<boolean> {
    if (!this._host.isConnected) return false;
    const actionGen = this._options.getActionGen?.();
    if (!this._options.isActiveMutationTarget(opts.runSelector, actionGen)) return false;

    const seq = ++this._mutationSeq[opts.busyFlag];
    let result: T;
    try {
      this[opts.busyFlag] = true;
      this._options.setFeedback("", "");
      if (opts.routeErrorToLightbox) {
        this._options.setLightboxActionError?.("");
      }
      this._host.requestUpdate();
      if (!this._isActiveMutation(opts.runSelector, opts.busyFlag, seq, actionGen)) {
        return false;
      }
      try {
        result = await opts.execute();
      } catch (err) {
        if (!this._isActiveMutation(opts.runSelector, opts.busyFlag, seq, actionGen)) {
          return false;
        }
        const lang = resolveCardLang(this._options.getHass(), this._options.getLang?.());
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
      }
      if (!this._isActiveMutation(opts.runSelector, opts.busyFlag, seq, actionGen)) {
        return false;
      }
      opts.onSuccess(result);
      if (this._isActiveMutation(opts.runSelector, opts.busyFlag, seq, actionGen)) {
        try {
          await this._options.reloadRun(opts.runSelector);
        } catch {
          // Mutation already persisted; leave reload failure handling to the data controller.
        }
      }
      return true;
    } finally {
      if (seq === this._mutationSeq[opts.busyFlag]) {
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
    const targetRunId = ctx.run.status === "completed" ? _resolveEntryRunId(ctx.run) : "current";
    if (targetRunId === null) return;
    await this._runMutation({
      busyFlag: "savingRun",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.save_error,
      execute: () => saveRunMetadataService(ctx.hass, ctx.entityId, targetRunId, draft),
      onSuccess: () => {
        showToast(ctx.L.run_updated, { host: this._host, kind: "success" });
        this.editRunOpen = false;
        this.runDraft = null;
        this._focusSeq += 1;
        this._host.requestUpdate();
      },
    });
  }

  async submitEntry(ev: Event): Promise<void> {
    ev.preventDefault();
    const ctx = this._resolveContext();
    if (!ctx || this.submitting || this.updatingEntry) return;
    const isArchivedRun = ctx.run.status === "completed";
    const targetRunId = _resolveEntryRunId(ctx.run);
    if (targetRunId === null) return;

    const d = this.composerDraft;
    const title = _trimStr(d.title);
    const content = _trimStr(d.content);
    const finalTags = _mergeAndSanitizeTags(d.tags, d.customTagInput, ctx.payload.preset_tags);
    const snapshotPaths = _sanitizeSnapshotPaths(d.snapshotPaths);
    const rawTimestamp = _trimStr(d.timestampLocal);
    const effectivePhotoMode: PhotoAttachMode =
      !isArchivedRun &&
      !rawTimestamp &&
      snapshotPaths.length === 0 &&
      _canCaptureLiveNow(ctx.payload) &&
      this.photoMode === "capture"
        ? "capture"
        : "none";
    const tri = _parseDraftTrichomes(d, d.showTrichomes);
    const cuttings = hasCuttingsTag(finalTags)
      ? parseOptionalCuttingsCount(d.cuttingsCount)
      : { provided: false, valid: true, value: null };
    const hasContent = entryDraftHasContent({
      title,
      content,
      snapshotCount: snapshotPaths.length,
      attachLivePhoto: effectivePhotoMode === "capture",
      trichomesProvided: tri.provided,
      cuttingsCountProvided: cuttings.provided && cuttings.valid,
      tags: finalTags,
    });
    if (!hasContent || !tri.valid || !cuttings.valid) return;

    await this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.save_error,
      execute: () =>
        addJournalEntryService(ctx.hass, ctx.entityId, {
          runId: targetRunId,
          isArchivedRun,
          title,
          content,
          tags: finalTags,
          noteTimestamp: rawTimestamp,
          photoMode: effectivePhotoMode,
          snapshotPaths,
          trichomeReading: tri.provided
            ? { clear: tri.clear, cloudy: tri.cloudy, amber: tri.amber }
            : null,
          cuttingsCount: cuttings.provided ? cuttings.value : null,
        }),
      onSuccess: ({ snapshotStatus: snapStatus, isoTimestamp: isoTs }) => {
        this.composerDraft = createDefaultComposerDraft();
        this.backdateOpen = false;
        this.photoMode = "none";
        this.composerOpen = false;
        this._focusSeq += 1;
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
    const cleanEntryId = _trimStr(rawDraft.entryId);
    const targetRunId = _resolveEntryRunId(ctx.run);
    if (!cleanEntryId || targetRunId === null) return;

    const finalTags = _mergeAndSanitizeTags(
      rawDraft.tags,
      rawDraft.customTagInput,
      ctx.payload.preset_tags,
    );
    const snapshotPaths = _sanitizeSnapshotPaths(rawDraft.snapshotPaths);
    const draft: EntryEditDraft = {
      ...rawDraft,
      entryId: cleanEntryId,
      tags: finalTags,
      customTagInput: "",
      snapshotPaths,
    };
    const trimmedTitle = _trimStr(draft.title);
    const trimmedContent = _trimStr(draft.content);
    // Preserve entered trichome values even when the user collapses the section before saving.
    const tri = _parseDraftTrichomes(draft, true);
    const cuttings = hasCuttingsTag(finalTags)
      ? parseOptionalCuttingsCount(draft.cuttingsCount)
      : { provided: false, valid: true, value: null };
    const hasContent = entryDraftHasContent({
      title: trimmedTitle,
      content: trimmedContent,
      snapshotCount: snapshotPaths.length,
      trichomesProvided: tri.provided,
      cuttingsCountProvided: cuttings.provided && cuttings.valid,
      tags: finalTags,
    });
    if (!hasContent || !tri.valid || !cuttings.valid) return;

    await this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.save_error,
      execute: () =>
        updateJournalEntryService(ctx.hass, ctx.entityId, targetRunId, draft, trimmedContent),
      onSuccess: () => {
        showToast(ctx.L.entry_updated, { host: this._host, kind: "success" });
        this.editingEntry = null;
        this._focusSeq += 1;
        this._host.requestUpdate();
      },
    });
  }

  async deleteEntry(
    entryId: string,
    toastMessage?: string,
    onSuccess?: () => void,
  ): Promise<boolean> {
    const ctx = this._resolveContext();
    const cleanEntryId = _trimStr(entryId);
    if (!ctx || !cleanEntryId || this.submitting || this.updatingEntry) return false;
    const targetRunId = _resolveEntryRunId(ctx.run);
    if (targetRunId === null) return false;
    return this._runMutation({
      busyFlag: "submitting",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.delete_error,
      routeErrorToLightbox: true,
      execute: () => deleteJournalEntryService(ctx.hass, ctx.entityId, targetRunId, cleanEntryId),
      onSuccess: () => {
        showToast(_trimStr(toastMessage) || ctx.L.entry_deleted, {
          host: this._host,
          kind: "success",
        });
        this._deleteConfirm.close(false);
        if (this.editingEntry?.entryId === cleanEntryId) {
          this.editingEntry = null;
          this._focusSeq += 1;
        }
        onSuccess?.();
        this._host.requestUpdate();
      },
    });
  }

  async patchEntry(
    entryId: string,
    patch: JournalEntryPatch,
    onSuccess?: () => void,
    toastMessage?: string,
  ): Promise<void> {
    const ctx = this._resolveContext();
    const cleanEntryId = _trimStr(entryId);
    if (
      !ctx ||
      !cleanEntryId ||
      !_hasEffectivePatch(patch) ||
      this.updatingEntry ||
      this.submitting
    ) {
      return;
    }
    const targetRunId = _resolveEntryRunId(ctx.run);
    if (targetRunId === null) return;
    await this._runMutation({
      busyFlag: "updatingEntry",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.save_error,
      routeErrorToLightbox: true,
      execute: () =>
        patchJournalEntryService(ctx.hass, ctx.entityId, targetRunId, cleanEntryId, patch),
      onSuccess: () => {
        showToast(_trimStr(toastMessage) || ctx.L.entry_updated, {
          host: this._host,
          kind: "success",
        });
        onSuccess?.();
      },
    });
  }

  /** Remove one photo from an entry (or delete the whole entry if it had no other content). */
  async removeMediaFromEntry(entryId: string, filePath: string): Promise<void> {
    const cleanEntryId = _trimStr(entryId);
    const cleanFilePath = _normalizeSnapshotPath(filePath);
    if (!cleanEntryId || !cleanFilePath || this.submitting || this.updatingEntry) return;
    const payload = this._options.getPayload();
    const timeline = payload?.timeline ?? [];
    const entry = timeline.find((item) => _trimStr(item.entry_id) === cleanEntryId);
    const L = this._options.getLabels();
    const removalMode = classifyPhotoRemoval(timeline, cleanEntryId, cleanFilePath);
    const toastMessage = removalMode === "unlink_shared" ? L.snapshot_unlinked : L.snapshot_deleted;
    if (
      !entry ||
      removalMode === "delete_permanent" ||
      (removalMode === "unlink_shared" &&
        classifyPhotoRemoval([entry], cleanEntryId, cleanFilePath) !== "delete_keep_entry")
    ) {
      await this.deleteEntry(cleanEntryId, toastMessage, () => {
        this._options.onMediaRemoved(cleanFilePath);
      });
      return;
    }
    const remainingPaths = _sanitizeSnapshotPaths(
      (entry.media ?? [])
        .map((media) => media.file_path)
        .filter((fp) => _normalizeSnapshotPath(fp) !== cleanFilePath),
    );
    await this.patchEntry(
      cleanEntryId,
      { snapshotPaths: remainingPaths },
      () => this._options.onMediaRemoved(cleanFilePath),
      toastMessage,
    );
  }

  async captureSnapshotNow(cameraEntityId?: string | null): Promise<void> {
    const ctx = this._resolveContext();
    if (!ctx || !_canCaptureLiveNow(ctx.payload) || this.capturingSnapshot) return;
    await this._runMutation({
      busyFlag: "capturingSnapshot",
      runSelector: ctx.runSelector,
      errorPrefix: ctx.L.snapshot_capture_error,
      execute: () => captureSnapshotService(ctx.hass, ctx.entityId, cameraEntityId),
      onSuccess: () => {
        showToast(ctx.L.snapshot_captured, { host: this._host, kind: "success" });
      },
    });
  }
}
