/**
 * Lit `ReactiveController` managing the unified Grow Journal Lightbox dialog:
 * photo/timelapse opening, delete-confirmation sub-state, quick-caption draft,
 * and live push reconciliation when entries/media change. Delegates modal
 * keyboard handling (`Escape`, `Tab` focus trap, `ArrowLeft`/`ArrowRight`) and
 * focus restoration to the shared `MediaLightboxController`.
 */

import type { ReactiveController } from "lit";

import {
  MediaLightboxController,
  type MediaLightboxHost,
} from "../../controllers/media_lightbox.ts";
import type { JournalCardI18nKey } from "../../generated/i18n/journal_card.ts";
import { cleanString } from "../../shared/guards.ts";
import type {
  JournalCameraMeta,
  JournalMediaItem,
  JournalMediaSource,
  JournalPayload,
  JournalRunSummary,
  JournalSnapshotItem,
  JournalTimelineItem,
} from "../../types.ts";
import {
  formatClimateContext,
  formatJournalTimestamp,
  type LightboxMedia,
  runDisplayLabel,
} from "./formatters.ts";

export type JournalLightboxHost = MediaLightboxHost;

export interface JournalLightboxOptions {
  getPayload: () => JournalPayload | null;
  getLang: () => string;
  getLabels: () => Readonly<Record<JournalCardI18nKey, string>>;
  enqueueMediaFetch: (path: string, opts?: { priority?: boolean; forceRefresh?: boolean }) => void;
}

type ReconciledSource =
  | { snap: JournalSnapshotItem; entry?: JournalTimelineItem }
  | { snap?: undefined; entry: JournalTimelineItem };

interface ReconciledMediaFields {
  metaSource: JournalTimelineItem | JournalSnapshotItem;
  capturedAt: string | null;
  path: string;
  source: JournalMediaSource | undefined;
  cameraLabel: string | null;
}

const _CLOSE_SELECTOR = '[data-close-lightbox="true"]';
const _DELETE_BTN_SELECTOR = '[data-lightbox-delete="true"]';
const _CONFIRM_CANCEL_SELECTOR = '[data-confirm-lightbox-cancel="true"]';
const _CONFIRM_BAR_SELECTOR = '[data-confirm-lightbox-delete="true"]';
const _ACTION_ERROR_SELECTOR = '[data-lightbox-action-error="true"]';
const _NAV_BAR_SELECTOR = ".jr-lightbox-nav";
const _EDIT_CONTROLS_SELECTOR =
  '[data-lightbox-star="true"], [data-lightbox-exclude="true"], [data-lightbox-edit-entry="true"], [data-lightbox-delete="true"], [data-lightbox-caption-form="true"]';

function _formatTimelapseSubtitle(
  count: number | null | undefined,
  template: string | undefined,
  unitFallback: string | undefined,
): string {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return "";
  const cleanCount = String(Math.trunc(count));
  const cleanTemplate = cleanString(template);
  if (cleanTemplate) {
    return cleanTemplate.replaceAll("{count}", () => cleanCount);
  }
  const cleanUnit = cleanString(unitFallback);
  return cleanUnit ? `${cleanCount} ${cleanUnit}` : cleanCount;
}

function _buildEntryTitle(
  runDay: number | null | undefined,
  phaseLabel: string | null | undefined,
  L: Readonly<Record<JournalCardI18nKey, string>>,
): string {
  const dayPart =
    typeof runDay === "number" && Number.isFinite(runDay)
      ? `${cleanString(L.day_prefix)} ${Math.trunc(runDay)}`.trim()
      : "";
  const phasePart = cleanString(phaseLabel);
  return [dayPart, phasePart].filter(Boolean).join(" · ");
}

function _buildEntrySubtitle(
  capturedAt: string | null | undefined,
  climateSource: {
    canopy_temp_c?: number | null;
    canopy_rh_pct?: number | null;
    leaf_vpd_kpa?: number | null;
  },
  lang: string,
  L: Readonly<Record<JournalCardI18nKey, string>>,
): string {
  const climate = formatClimateContext(climateSource, lang, L.rh_unit);
  const ts = formatJournalTimestamp(capturedAt, lang);
  return [ts, climate].filter(Boolean).join(" · ");
}

function _resolveReconciledFields(
  lb: LightboxMedia,
  source: ReconciledSource,
  entryMedia: JournalMediaItem | undefined,
  entryId: string | null,
  snapEntryId: string | null,
): ReconciledMediaFields {
  if (source.snap) {
    const snap = source.snap;
    if (source.entry && entryId !== snapEntryId) {
      return {
        metaSource: source.entry,
        capturedAt:
          cleanString(entryMedia?.captured_at) || cleanString(source.entry.timestamp_utc) || null,
        path: cleanString(entryMedia?.image_url) || cleanString(snap.image_url) || lb.path,
        source: entryMedia?.source ?? snap.source,
        cameraLabel:
          cleanString(entryMedia?.camera_label) || cleanString(snap.camera_label) || null,
      };
    }
    return {
      metaSource: snap,
      capturedAt: cleanString(snap.captured_at) || null,
      path: cleanString(snap.image_url) || lb.path,
      source: snap.source,
      cameraLabel: cleanString(snap.camera_label) || cleanString(entryMedia?.camera_label) || null,
    };
  }
  const entry = source.entry;
  return {
    metaSource: entry,
    capturedAt: cleanString(entryMedia?.captured_at) || cleanString(entry.timestamp_utc) || null,
    path: cleanString(entryMedia?.image_url) || lb.path,
    source: entryMedia?.source ?? lb.source,
    cameraLabel: cleanString(entryMedia?.camera_label) || null,
  };
}

function _hasLightboxMediaChanged(prev: LightboxMedia, next: LightboxMedia): boolean {
  return (
    next.snapshotIndex !== prev.snapshotIndex ||
    next.entryId !== prev.entryId ||
    next.title !== prev.title ||
    next.subtitle !== prev.subtitle ||
    next.cameraLabel !== (prev.cameraLabel ?? null) ||
    next.capturedAt !== (prev.capturedAt ?? null) ||
    next.source !== prev.source ||
    next.path !== prev.path ||
    next.filePath !== prev.filePath
  );
}

export class JournalLightboxController implements ReactiveController {
  private readonly _host: JournalLightboxHost;
  private readonly _options: JournalLightboxOptions;
  private readonly _dialog: MediaLightboxController<LightboxMedia>;
  private _snapshotList: JournalSnapshotItem[] | null = null;
  private _confirmDelete = false;
  private _actionError = "";
  private _noteDraft = "";
  private _noteDirty = false;

  constructor(host: JournalLightboxHost, options: JournalLightboxOptions) {
    this._host = host;
    this._options = options;
    this._dialog = new MediaLightboxController<LightboxMedia>(host, {
      dialogSelector: ".jr-lightbox-dialog",
      closeSelector: _CLOSE_SELECTOR,
      returnFallbackSelector:
        '[data-capture-snapshot="true"], #jr-run-select, [data-toggle-composer="true"]',
      canStep: (m) => m.snapshotIndex != null && this._hasSteppableSibling(m.snapshotIndex),
      onStep: (delta) => this.step(delta),
      onEscape: () => {
        if (this._confirmDelete) {
          this.cancelConfirmDelete(true);
          return true;
        }
        return false;
      },
      onClose: () => {
        this._clearState();
      },
    });
    host.addController(this);
  }

  get media(): LightboxMedia | null {
    return this._dialog.media;
  }

  get activeSnapshots(): readonly JournalSnapshotItem[] {
    return this._snapshotList ?? this._options.getPayload()?.snapshots ?? [];
  }

  get confirmDelete(): boolean {
    return this._confirmDelete;
  }

  get actionError(): string {
    return this._actionError;
  }

  get noteDraft(): string {
    return this._noteDraft;
  }

  setActionError(message: string): void {
    const next = cleanString(message);
    if (!this._dialog.isOpen || next === this._actionError) return;
    const shouldRecoverFocus = !next && this._isActiveElementInside(_ACTION_ERROR_SELECTOR);
    this._actionError = next;
    this._host.requestUpdate();
    if (shouldRecoverFocus) {
      this._dialog.focusWhileOpen(_CLOSE_SELECTOR);
    }
  }

  dismissActionError(): void {
    if (!this._actionError) return;
    this._actionError = "";
    this._host.requestUpdate();
    this._dialog.focusWhileOpen(_CLOSE_SELECTOR);
  }

  setNoteDraft(value: string): void {
    if (!this._canEditCurrentMedia()) return;
    if (value === this._noteDraft && this._noteDirty) return;
    this._noteDraft = value;
    this._noteDirty = true;
    this._host.requestUpdate();
  }

  markNoteSaved(entryId: string, value: string): void {
    const cleanEntryId = cleanString(entryId);
    if (!cleanEntryId || this._dialog.media?.entryId !== cleanEntryId) return;
    // Do not clobber a newer unsaved edit on the same entry if an older save resolves late.
    if (this._noteDirty && this._noteDraft.trim() !== value.trim()) return;
    this._noteDraft = value;
    this._noteDirty = false;
    this._host.requestUpdate();
  }

  hostConnected(): void {
    // Forward explicitly for standalone unit callers; MediaLightboxController.hostConnected is idempotent.
    this._dialog.hostConnected();
  }

  hostDisconnected(): void {
    // Forward explicitly so direct lifecycle teardown always detaches window key listeners.
    this._dialog.hostDisconnected();
  }

  toggleConfirmDelete(): void {
    if (!this._canEditCurrentMedia()) return;
    this._confirmDelete = !this._confirmDelete;
    const targetSelector = this._confirmDelete ? _CONFIRM_CANCEL_SELECTOR : _DELETE_BTN_SELECTOR;
    this._host.requestUpdate();
    this._dialog.focusWhileOpen(targetSelector);
  }

  cancelConfirmDelete(restoreFocus = true): void {
    if (!this._confirmDelete) return;
    this._confirmDelete = false;
    this._host.requestUpdate();
    if (restoreFocus) {
      this._dialog.focusWhileOpen(_DELETE_BTN_SELECTOR);
    }
  }

  /** Reset state silently without focus restoration (e.g. on run switch). */
  reset(): void {
    this._clearState();
    this._dialog.reset();
  }

  openSnapshot(index: number): void {
    const snaps = this._options.getPayload()?.snapshots ?? [];
    const target = this._resolveOpenableSnapshot(snaps, index);
    if (!target) return;
    this._snapshotList = null;
    this._openSnapshot(target.snap, target.imageUrl, index);
  }

  openSnapshotFromList(snapshots: readonly JournalSnapshotItem[], index: number): void {
    const target = this._resolveOpenableSnapshot(snapshots, index);
    if (!target) return;
    this._snapshotList = [...snapshots];
    this._openSnapshot(target.snap, target.imageUrl, index);
  }

  openPhotoUrl(item: JournalTimelineItem, specificUrl?: string | null): void {
    const mediaList = item.media ?? [];
    const cleanSpecific = cleanString(specificUrl);
    const matchedMedia = cleanSpecific
      ? mediaList.find((m) => cleanString(m.image_url) === cleanSpecific)
      : mediaList.find((m) => Boolean(cleanString(m.image_url)));
    const targetUrl = cleanSpecific || cleanString(matchedMedia?.image_url);
    if (!targetUrl) return;
    const snaps = this._options.getPayload()?.snapshots ?? [];
    const itemEntryId = cleanString(item.entry_id) || null;
    const matchedFilePath = cleanString(matchedMedia?.file_path) || null;
    const matchIdx = snaps.findIndex(
      (s) =>
        Boolean(cleanString(s.image_url)) &&
        (cleanString(s.image_url) === targetUrl ||
          (matchedFilePath !== null && cleanString(s.file_path) === matchedFilePath)),
    );
    if (
      matchIdx >= 0 &&
      itemEntryId !== null &&
      cleanString(snaps[matchIdx].entry_id) === itemEntryId
    ) {
      this.openSnapshot(matchIdx);
      return;
    }
    this._snapshotList = null;
    this._options.enqueueMediaFetch(targetUrl, { priority: true });
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const capturedAt =
      cleanString(matchedMedia?.captured_at) || cleanString(item.timestamp_utc) || null;
    this._noteDraft = item.content || "";
    this._noteDirty = false;
    this._openMedia({
      path: targetUrl,
      entryId: itemEntryId,
      filePath: matchedFilePath,
      source: matchedMedia?.source,
      title: _buildEntryTitle(item.run_day, item.phase_label, L),
      subtitle: _buildEntrySubtitle(capturedAt, item, lang, L),
      snapshotIndex: matchIdx >= 0 ? matchIdx : null,
      cameraLabel: cleanString(matchedMedia?.camera_label) || null,
      capturedAt,
    });
  }

  openTimelapse(run: JournalRunSummary): void {
    this._openTimelapseMedia(run, runDisplayLabel(run), []);
  }

  openCameraTimelapse(run: JournalRunSummary, camera: JournalCameraMeta): void {
    this._openTimelapseMedia(camera, cleanString(camera.label), [runDisplayLabel(run)]);
  }

  private _openTimelapseMedia(
    source: {
      timelapse_url?: string | null;
      timelapse_generate_url?: string | null;
      snapshot_count?: number | null;
    },
    titleSubject: string,
    subtitlePrefix: readonly string[],
  ): void {
    const timelapseEnabled = this._options.getPayload()?.timelapse_enabled !== false;
    const tlUrl =
      cleanString(source.timelapse_url) ||
      (timelapseEnabled ? cleanString(source.timelapse_generate_url) : "");
    if (!tlUrl) return;
    this._snapshotList = null;
    this._options.enqueueMediaFetch(tlUrl, { priority: true, forceRefresh: true });
    const L = this._options.getLabels();
    const countText = _formatTimelapseSubtitle(
      source.snapshot_count,
      L.timelapse_pacing_subtitle,
      L.photos_unit,
    );
    this._noteDraft = "";
    this._noteDirty = false;
    this._openMedia({
      path: tlUrl,
      entryId: null,
      filePath: null,
      title: [cleanString(L.timelapse_title), titleSubject].filter(Boolean).join(" · "),
      subtitle: [...subtitlePrefix, countText].filter(Boolean).join(" · "),
      snapshotIndex: null,
      isTimelapse: true,
    });
  }

  step(delta: number): void {
    const cur = this._dialog.media;
    const snaps = this.activeSnapshots;
    if (!cur || cur.snapshotIndex == null || snaps.length < 2) return;
    if (!Number.isFinite(delta)) return;
    const stepDelta = Math.trunc(delta);
    if (stepDelta === 0) return;
    const dir = stepDelta > 0 ? 1 : -1;
    const len = snaps.length;
    const startIdx = (((cur.snapshotIndex + stepDelta) % len) + len) % len;
    // Probe in the step direction so snapshots without an image URL do not stall navigation.
    for (let offset = 0; offset < len; offset += 1) {
      const candidateIdx = (((startIdx + offset * dir) % len) + len) % len;
      if (candidateIdx === cur.snapshotIndex) continue;
      const target = this._resolveOpenableSnapshot(snaps, candidateIdx);
      if (target) {
        this._openSnapshot(target.snap, target.imageUrl, candidateIdx);
        return;
      }
    }
  }

  close(restoreFocus = true): void {
    this._dialog.close(restoreFocus);
  }

  /** Re-index or close open Lightbox after a live payload update shifts/removes entries or photos. */
  reconcile(
    snapshots: readonly JournalSnapshotItem[],
    timeline: readonly JournalTimelineItem[],
  ): void {
    const lb = this._dialog.media;
    if (!lb) return;
    let listChanged = false;
    if (this._snapshotList) {
      const reconciled = this._reconcileSnapshotList(this._snapshotList, snapshots);
      listChanged = reconciled.changed;
      this._snapshotList = reconciled.list;
    }
    const activeList = this._snapshotList ?? snapshots;

    if (lb.snapshotIndex != null) {
      const nextIdx = this._findSnapshotIndex(activeList, lb);
      if (nextIdx < 0) {
        this.close();
        return;
      }
      const matchedSnap = activeList[nextIdx];
      const matchedEntry = this._findReconciledEntry(
        timeline,
        lb.entryId,
        cleanString(matchedSnap.file_path) || lb.filePath,
        cleanString(matchedSnap.entry_id) || null,
      );
      this._syncReconciledMedia(
        lb,
        nextIdx,
        { snap: matchedSnap, entry: matchedEntry },
        { listChanged, hasNav: activeList.length > 1 },
      );
    } else if (lb.filePath) {
      const matchedSnap = snapshots.find((snap) => cleanString(snap.file_path) === lb.filePath);
      const matchedEntry = this._findReconciledEntry(
        timeline,
        lb.entryId,
        lb.filePath,
        cleanString(matchedSnap?.entry_id) || null,
      );
      if (matchedSnap) {
        this._syncReconciledMedia(lb, null, { snap: matchedSnap, entry: matchedEntry });
      } else if (matchedEntry) {
        this._syncReconciledMedia(lb, null, { entry: matchedEntry });
      } else {
        this.close();
      }
    } else if (lb.entryId) {
      const matchedEntry = timeline.find((entry) => cleanString(entry.entry_id) === lb.entryId);
      if (!matchedEntry) {
        this.close();
        return;
      }
      this._syncReconciledMedia(lb, null, { entry: matchedEntry });
    }
  }

  private _clearState(): void {
    this._snapshotList = null;
    this._confirmDelete = false;
    this._actionError = "";
    this._noteDraft = "";
    this._noteDirty = false;
  }

  private _canEditCurrentMedia(): boolean {
    const media = this._dialog.media;
    return Boolean(media?.entryId && media.filePath);
  }

  private _resolveOpenableSnapshot(
    snaps: readonly JournalSnapshotItem[],
    index: number,
  ): { snap: JournalSnapshotItem; imageUrl: string } | null {
    if (!Number.isInteger(index) || index < 0 || index >= snaps.length) return null;
    const snap = snaps[index];
    const imageUrl = cleanString(snap.image_url);
    if (!imageUrl) return null;
    return { snap, imageUrl };
  }

  private _hasSteppableSibling(currentIndex: number): boolean {
    const snaps = this.activeSnapshots;
    if (snaps.length < 2) return false;
    for (let i = 0; i < snaps.length; i += 1) {
      if (i !== currentIndex && cleanString(snaps[i].image_url)) {
        return true;
      }
    }
    return false;
  }

  private _openSnapshot(snap: JournalSnapshotItem, imageUrl: string, index: number): void {
    this._options.enqueueMediaFetch(imageUrl, { priority: true });
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const entryId = cleanString(snap.entry_id) || null;
    const filePath = cleanString(snap.file_path) || null;
    const owningEntry = entryId
      ? (this._options.getPayload()?.timeline ?? []).find(
          (e) => cleanString(e.entry_id) === entryId,
        )
      : undefined;
    this._noteDraft = owningEntry?.content ?? snap.note ?? "";
    this._noteDirty = false;
    this._openMedia({
      path: imageUrl,
      entryId,
      filePath,
      source: snap.source,
      title: _buildEntryTitle(snap.run_day, snap.phase_label, L),
      subtitle: _buildEntrySubtitle(snap.captured_at, snap, lang, L),
      snapshotIndex: index,
      cameraLabel: cleanString(snap.camera_label) || null,
      capturedAt: cleanString(snap.captured_at) || null,
    });
  }

  private _reconcileSnapshotList(
    currentList: readonly JournalSnapshotItem[],
    snapshots: readonly JournalSnapshotItem[],
  ): { list: JournalSnapshotItem[]; changed: boolean } {
    const byFilePath = new Map<string, JournalSnapshotItem>();
    const byUrl = new Map<string, JournalSnapshotItem>();
    for (const snap of snapshots) {
      const fp = cleanString(snap.file_path);
      if (fp && !byFilePath.has(fp)) byFilePath.set(fp, snap);
      const url = cleanString(snap.image_url);
      if (url && !byUrl.has(url)) byUrl.set(url, snap);
    }
    const nextList: JournalSnapshotItem[] = [];
    const seen = new Set<JournalSnapshotItem>();
    for (const item of currentList) {
      const fp = cleanString(item.file_path);
      const url = cleanString(item.image_url);
      const matched = (fp ? byFilePath.get(fp) : undefined) ?? (url ? byUrl.get(url) : undefined);
      if (matched && !seen.has(matched)) {
        seen.add(matched);
        nextList.push(matched);
      }
    }
    const changed =
      nextList.length !== currentList.length ||
      nextList.some((snap, idx) => snap !== currentList[idx]);
    return { list: nextList, changed };
  }

  private _findSnapshotIndex(list: readonly JournalSnapshotItem[], lb: LightboxMedia): number {
    if (lb.filePath) {
      const byPathIdx = list.findIndex((snap) => cleanString(snap.file_path) === lb.filePath);
      if (byPathIdx >= 0) return byPathIdx;
    }
    return list.findIndex((snap) => {
      const url = cleanString(snap.image_url);
      return Boolean(url && url === lb.path);
    });
  }

  private _findReconciledEntry(
    timeline: readonly JournalTimelineItem[],
    currentEntryId: string | null,
    filePath: string | null,
    canonicalEntryId?: string | null,
  ): JournalTimelineItem | undefined {
    const ownsFile = (entry: JournalTimelineItem): boolean =>
      !filePath || Boolean(entry.media?.some((m) => cleanString(m.file_path) === filePath));
    if (currentEntryId) {
      const current = timeline.find((e) => cleanString(e.entry_id) === currentEntryId);
      if (current && ownsFile(current)) return current;
    }
    const canonical = canonicalEntryId
      ? timeline.find((e) => cleanString(e.entry_id) === canonicalEntryId)
      : undefined;
    if (canonical && ownsFile(canonical)) return canonical;
    const fileOwner = filePath ? timeline.find((e) => ownsFile(e)) : undefined;
    return fileOwner ?? canonical;
  }

  private _syncReconciledMedia(
    lb: LightboxMedia,
    nextIndex: number | null,
    source: ReconciledSource,
    opts: { listChanged?: boolean; hasNav?: boolean } = {},
  ): void {
    const { snap, entry } = source;
    const fp = cleanString(snap?.file_path) || lb.filePath || null;
    const snapEntryId = cleanString(snap?.entry_id) || null;
    const entryId = cleanString(entry?.entry_id) || null;
    const entryMedia = fp
      ? entry?.media?.find((m) => cleanString(m.file_path) === fp)
      : entry?.media?.find((m) => cleanString(m.image_url) === lb.path);
    const nextEntryId = entryId ?? snapEntryId;
    const resolved = _resolveReconciledFields(lb, source, entryMedia, entryId, snapEntryId);
    const L = this._options.getLabels();
    const lang = this._options.getLang();
    const nextMedia: LightboxMedia = {
      path: resolved.path,
      entryId: nextEntryId,
      filePath: fp,
      source: resolved.source,
      title: _buildEntryTitle(resolved.metaSource.run_day, resolved.metaSource.phase_label, L),
      subtitle: _buildEntrySubtitle(resolved.capturedAt, resolved.metaSource, lang, L),
      snapshotIndex: nextIndex,
      cameraLabel: resolved.cameraLabel,
      capturedAt: resolved.capturedAt,
    };

    const entryChanged = nextEntryId !== lb.entryId;
    const pathChanged = nextMedia.path !== lb.path;
    const mediaChanged = _hasLightboxMediaChanged(lb, nextMedia);
    const shouldRecoverFocus = this._shouldRecoverFocus({
      clearingConfirm: entryChanged && this._confirmDelete,
      clearingError: entryChanged && Boolean(this._actionError),
      nextEditable: Boolean(nextMedia.entryId && nextMedia.filePath),
      hasNav: Boolean(opts.hasNav),
    });

    if (entryChanged) {
      this._noteDirty = false;
      this._confirmDelete = false;
      this._actionError = "";
    }

    if (pathChanged) {
      this._options.enqueueMediaFetch(nextMedia.path, { priority: true });
    }

    const serverText = entry?.content ?? snap?.note ?? "";
    const noteChanged = !this._noteDirty && serverText !== this._noteDraft;
    if (noteChanged) {
      this._noteDraft = serverText;
    }

    if (mediaChanged) {
      this._dialog.update(nextMedia);
    } else if (noteChanged || opts.listChanged) {
      this._host.requestUpdate();
    }

    if (shouldRecoverFocus) {
      this._dialog.focusWhileOpen(_CLOSE_SELECTOR);
    }
  }

  private _openMedia(media: LightboxMedia): void {
    const wasOpen = this._dialog.isOpen;
    // Recover focus only if an active sub-control is unmounted while transitioning open media.
    const shouldRecoverFocus =
      wasOpen &&
      this._shouldRecoverFocus({
        clearingConfirm: this._confirmDelete,
        clearingError: Boolean(this._actionError),
        nextEditable: Boolean(media.entryId && media.filePath),
        hasNav: media.snapshotIndex != null && this.activeSnapshots.length > 1,
      });
    this._confirmDelete = false;
    this._actionError = "";
    this._dialog.open(media);
    if (shouldRecoverFocus) {
      this._dialog.focusWhileOpen(_CLOSE_SELECTOR);
    }
  }

  private _shouldRecoverFocus(opts: {
    clearingConfirm: boolean;
    clearingError: boolean;
    nextEditable: boolean;
    hasNav: boolean;
  }): boolean {
    if (opts.clearingConfirm && this._isActiveElementInside(_CONFIRM_BAR_SELECTOR)) {
      return true;
    }
    if (opts.clearingError && this._isActiveElementInside(_ACTION_ERROR_SELECTOR)) {
      return true;
    }
    if (!opts.nextEditable && this._isActiveElementInside(_EDIT_CONTROLS_SELECTOR)) {
      return true;
    }
    if (!opts.hasNav && this._isActiveElementInside(_NAV_BAR_SELECTOR)) {
      return true;
    }
    return false;
  }

  private _isActiveElementInside(selector: string): boolean {
    const root = this._host.shadowRoot;
    if (!root) return false;
    let active: Element | null = null;
    try {
      active = root.activeElement;
    } catch {
      return false;
    }
    if (!active) return false;
    for (const container of root.querySelectorAll(selector)) {
      if (container === active || container.contains(active)) return true;
    }
    return false;
  }
}
